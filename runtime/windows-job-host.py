"""Private stdio process guardian. No child output or configuration is logged."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
import queue
import subprocess
import sys
import threading
import time


class BASIC(c.Structure):
    _fields_ = [('per_process', c.c_longlong), ('per_job', c.c_longlong),
                ('flags', w.DWORD), ('minimum', c.c_size_t), ('maximum', c.c_size_t),
                ('active_limit', w.DWORD), ('affinity', c.c_size_t),
                ('priority', w.DWORD), ('scheduling', w.DWORD)]


class IO(c.Structure):
    _fields_ = [(name, c.c_ulonglong) for name in ['read_ops', 'write_ops', 'other_ops', 'read_bytes', 'write_bytes', 'other_bytes']]


class LIMIT(c.Structure):
    _fields_ = [('basic', BASIC), ('io', IO), ('process_memory', c.c_size_t),
                ('job_memory', c.c_size_t), ('peak_process', c.c_size_t), ('peak_job', c.c_size_t)]


class ACCOUNTING(c.Structure):
    _fields_ = [('user', c.c_longlong), ('kernel', c.c_longlong), ('period_user', c.c_longlong),
                ('period_kernel', c.c_longlong), ('page_faults', w.DWORD), ('total', w.DWORD),
                ('active', w.DWORD), ('terminated', w.DWORD)]


class STARTUP(c.Structure):
    _fields_ = [('cb', w.DWORD), ('reserved', w.LPWSTR), ('desktop', w.LPWSTR),
                ('title', w.LPWSTR), ('x', w.DWORD), ('y', w.DWORD), ('xs', w.DWORD),
                ('ys', w.DWORD), ('xc', w.DWORD), ('yc', w.DWORD), ('fill', w.DWORD),
                ('flags', w.DWORD), ('show', w.WORD), ('reserved2_size', w.WORD),
                ('reserved2', c.c_void_p), ('stdin', w.HANDLE), ('stdout', w.HANDLE), ('stderr', w.HANDLE)]


class PROCESS(c.Structure):
    _fields_ = [('process', w.HANDLE), ('thread', w.HANDLE), ('pid', w.DWORD), ('tid', w.DWORD)]


def emit(value):
    print(json.dumps(value), flush=True)


def main():
    if os.name != 'nt':
        raise RuntimeError('WINDOWS_REQUIRED')
    k = c.WinDLL('kernel32', use_last_error=True)
    signatures = {
        'CreateJobObjectW': ([c.c_void_p, w.LPCWSTR], w.HANDLE),
        'CreateMutexW': ([c.c_void_p, w.BOOL, w.LPCWSTR], w.HANDLE),
        'SetInformationJobObject': ([w.HANDLE, c.c_int, c.c_void_p, w.DWORD], w.BOOL),
        'QueryInformationJobObject': ([w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.c_void_p], w.BOOL),
        'AssignProcessToJobObject': ([w.HANDLE, w.HANDLE], w.BOOL),
        'TerminateJobObject': ([w.HANDLE, w.UINT], w.BOOL),
        'CreateProcessW': ([w.LPCWSTR, w.LPWSTR, c.c_void_p, c.c_void_p, w.BOOL, w.DWORD, c.c_void_p, w.LPCWSTR, c.POINTER(STARTUP), c.POINTER(PROCESS)], w.BOOL),
        'ResumeThread': ([w.HANDLE], w.DWORD),
        'WaitForSingleObject': ([w.HANDLE, w.DWORD], w.DWORD),
        'GetExitCodeProcess': ([w.HANDLE, c.POINTER(w.DWORD)], w.BOOL),
        'TerminateProcess': ([w.HANDLE, w.UINT], w.BOOL),
        'CloseHandle': ([w.HANDLE], w.BOOL),
    }
    for name, (args, result) in signatures.items():
        f = getattr(k, name)
        f.argtypes, f.restype = args, result
    request = json.loads(sys.stdin.readline(262145))
    mutex = k.CreateMutexW(None, True, request['mutex'])
    if not mutex:
        raise RuntimeError('MUTEX_FAILED')
    if c.get_last_error() == 183:
        k.CloseHandle(mutex)
        emit({'event': 'error', 'code': 'RUNTIME_BUSY'})
        return 2
    job, info = None, PROCESS()
    assigned = False
    try:
        job = k.CreateJobObjectW(None, None)
        limits = LIMIT()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; no breakaway.
        if not job or not k.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)):
            raise RuntimeError('JOB_CREATE_FAILED')
        env = c.create_unicode_buffer('\0'.join(key + '=' + value for key, value in sorted(request['env'].items(), key=lambda x: x[0].upper())) + '\0\0')
        startup = STARTUP()
        startup.cb = c.sizeof(startup)
        command = c.create_unicode_buffer(subprocess.list2cmdline([request['command']] + request['args']))
        # Never inherit guardian stdin/stdout, mutex, or job handles into children.
        if not k.CreateProcessW(request['command'], command, None, None, False,
                                0x08000000 | 0x00000400 | 0x00000004, env,
                                request['cwd'], c.byref(startup), c.byref(info)):
            raise RuntimeError('PROCESS_CREATE_FAILED')
        if not k.AssignProcessToJobObject(job, info.process):
            raise RuntimeError('JOB_ASSIGN_FAILED')
        assigned = True
        if k.ResumeThread(info.thread) == 0xFFFFFFFF:
            raise RuntimeError('PROCESS_RESUME_FAILED')
        k.CloseHandle(info.thread)
        info.thread = None
        emit({'event': 'started', 'pid': info.pid})
        commands = queue.Queue()

        def read_commands():
            try:
                for line in sys.stdin:
                    if line.strip():
                        commands.put('stop')
                        return
            finally:
                commands.put('parent_closed')

        threading.Thread(target=read_commands, daemon=True).start()
        reason, exit_code = 'requested', None
        while True:
            if k.WaitForSingleObject(info.process, 0) == 0:
                value = w.DWORD()
                k.GetExitCodeProcess(info.process, c.byref(value))
                exit_code, reason = value.value, 'root_exited'
                break
            try:
                reason = commands.get(timeout=0.1)
                break
            except queue.Empty:
                pass
        # Root may have exited while leaving helpers. Terminate and query the JOB,
        # not a PID tree whose parent may no longer exist.
        if not k.TerminateJobObject(job, 1):
            raise RuntimeError('JOB_TERMINATE_FAILED')
        deadline = time.monotonic() + 8
        accounting = ACCOUNTING()
        while True:
            if not k.QueryInformationJobObject(job, 1, c.byref(accounting), c.sizeof(accounting), None):
                raise RuntimeError('JOB_QUERY_FAILED')
            if accounting.active == 0:
                break
            if time.monotonic() >= deadline:
                raise RuntimeError('JOB_CLEANUP_TIMEOUT')
            time.sleep(0.05)
        emit({'event': 'stopped', 'pid': info.pid, 'activeProcesses': 0, 'reason': reason, 'exitCode': exit_code})
        return 0
    finally:
        if info.process and not assigned:
            k.TerminateProcess(info.process, 1)  # Still suspended: never ran unowned.
        if job:
            k.CloseHandle(job)
        if info.thread:
            k.CloseHandle(info.thread)
        if info.process:
            k.CloseHandle(info.process)
        k.CloseHandle(mutex)


if __name__ == '__main__':
    try:
        result = main()
    except Exception:
        # No exception/config/command text: it may contain a private path or key.
        emit({'event': 'error', 'code': 'JOB_HOST_FAILED'})
        result = 1
    # The stdin watcher may still be blocked. All native handles were already
    # closed in main's finally; avoid Python shutdown waiting for its read lock.
    os._exit(result or 0)

import path from 'node:path';

// Shared by internal and external executors once their admission is connected.
// This is scheduling, not an OS filesystem sandbox or an inter-process lock.
export class WorkspaceCoordinator {
  #leases = new Map();
  #quarantines = new Map();
  constructor({ limit = 3 } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('任务并发限制无效');
    this.limit = limit;
  }
  tryAcquire(id, roots) {
    if (typeof id !== 'string' || !id || !Array.isArray(roots) || !roots.length || roots.some(p => typeof p !== 'string' || !path.isAbsolute(p))) throw new Error('任务目录租约无效');
    if (this.#leases.has(id)) throw new Error('任务已占用目录租约');
    const canonical = roots.map(p => { const value = path.resolve(p); return process.platform === 'win32' ? value.toLowerCase() : value; });
    const contains = (a,b) => { const rel = path.relative(a,b); return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)); };
    if (this.#leases.size + this.#quarantines.size >= this.limit || [...this.#leases.values(), ...this.#quarantines.values()].some(other => other.some(a => canonical.some(b => contains(a,b) || contains(b,a))))) return null;
    const token = canonical; this.#leases.set(id, token);
    let released = false;
    return () => { if (!released && this.#leases.get(id) === token) { released = true; this.#leases.delete(id); } };
  }
  quarantine(id, roots) {
    if (!Array.isArray(roots) || !roots.length || roots.some(p => typeof p !== 'string' || !path.isAbsolute(p))) throw new Error('中断任务隔离目录无效');
    const token = roots.map(p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    if (this.#quarantines.has(id)) throw new Error('中断任务目录已隔离');
    this.#quarantines.set(id, token);
    return () => { if (this.#quarantines.get(id) === token) this.#quarantines.delete(id); };
  }
  get active() { return this.#leases.size; }
  get quarantined() { return this.#quarantines.size; }
}

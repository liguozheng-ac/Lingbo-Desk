import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const pending = new Map<string, Promise<void>>()

// Queue by destination, not temporary filename. Only retry the same rename;
// never remove the destination or fall back to an in-place partial overwrite.
export function writeConfig(file: string, content: () => string, before?: () => Promise<void>) {
  const task = (pending.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true })
    await before?.()
    const temp = `${file}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, content(), { flag: 'wx' })
      for (let attempt = 0; ; attempt++) {
        try { await rename(temp, file); break }
        catch (error) {
          if (attempt >= 3 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw error
          await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt))
        }
      }
    }
    finally { await rm(temp, { force: true }).catch(() => {}) }
  })
  pending.set(file, task)
  void task.finally(() => { if (pending.get(file) === task) pending.delete(file) }).catch(() => {})
  return task
}

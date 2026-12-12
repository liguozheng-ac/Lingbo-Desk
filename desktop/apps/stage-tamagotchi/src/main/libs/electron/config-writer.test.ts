import { beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules(); vi.restoreAllMocks() })
async function fixture(failures: string[] = []) {
  const files = new Map([['/test/config', 'old']])
  let active = 0
  let maxActive = 0
  const rename = vi.fn(async (from: string, to: string) => {
    active++; maxActive = Math.max(active, maxActive)
    try {
      await new Promise(resolve => setTimeout(resolve, 1))
      const code = failures.shift()
      if (code)
        throw Object.assign(new Error(code), { code })
      files.set(to, files.get(from)!); files.delete(from)
    }
    finally { active-- }
  })
  vi.doMock('node:fs/promises', () => ({
    mkdir: vi.fn(async () => {}), rename,
    writeFile: vi.fn(async (file: string, text: string) => { files.set(file, text) }),
    rm: vi.fn(async (file: string) => { files.delete(file) }),
  }))
  const { writeConfig } = await import('./config-writer')
  return { files, rename, writeConfig, concurrency: () => maxActive }
}
it('serializes writes to one destination and reads the newest queued state', async () => {
  const f = await fixture()
  const a = f.writeConfig('/test/config', () => 'first')
  const b = f.writeConfig('/test/config', () => 'latest')
  await Promise.all([a, b])
  expect(f.concurrency()).toBe(1)
  expect(f.files.get('/test/config')).toBe('latest')
  expect(f.files.size).toBe(1)
})
it('retries a bounded transient rename without deleting the old destination', async () => {
  const f = await fixture(['EPERM', 'EBUSY'])
  await f.writeConfig('/test/config', () => 'new')
  expect(f.rename).toHaveBeenCalledTimes(3)
  expect(f.files.get('/test/config')).toBe('new')
  expect(f.files.size).toBe(1)
})
it('preserves the destination on permanent failure and lets a later write recover', async () => {
  const f = await fixture(['EIO'])
  await expect(f.writeConfig('/test/config', () => 'bad')).rejects.toThrow('EIO')
  expect(f.files.get('/test/config')).toBe('old')
  expect(f.files.size).toBe(1)
  await f.writeConfig('/test/config', () => 'recovered')
  expect(f.files.get('/test/config')).toBe('recovered')
})
it('does not retry indefinitely when a lock remains', async () => {
  const f = await fixture(['EPERM', 'EPERM', 'EPERM', 'EPERM', 'EPERM'])
  await expect(f.writeConfig('/test/config', () => 'bad')).rejects.toThrow('EPERM')
  expect(f.rename).toHaveBeenCalledTimes(4)
  expect(f.files.get('/test/config')).toBe('old')
  expect(f.files.size).toBe(1)
})

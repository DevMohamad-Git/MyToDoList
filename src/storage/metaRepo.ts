import { apiDelete, apiGet, apiGetOptional, apiPut, runBatched } from '@/api/client'
import { db } from '@/database/db'
import { isServerStorage } from '@/storage/driver'

export interface MetaEntry {
  key: string
  value: unknown
}

export const metaRepo = {
  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (isServerStorage()) {
      const row = await apiGetOptional<MetaEntry>(`/api/meta/${encodeURIComponent(key)}`)
      return row?.value as T | undefined
    }
    const row = await db.meta.get(key)
    return row?.value as T | undefined
  },

  async set(key: string, value: unknown): Promise<void> {
    if (isServerStorage()) {
      await apiPut<MetaEntry>(`/api/meta/${encodeURIComponent(key)}`, { value })
      return
    }
    await db.meta.put({ key, value })
  },

  async remove(key: string): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/meta/${encodeURIComponent(key)}`)
      return
    }
    await db.meta.delete(key)
  },

  async listAll(): Promise<MetaEntry[]> {
    if (isServerStorage()) {
      return apiGet<MetaEntry[]>('/api/meta')
    }
    return db.meta.toArray()
  },

  async listByPrefix(prefix: string): Promise<MetaEntry[]> {
    const all = await metaRepo.listAll()
    return all.filter((row) => row.key.startsWith(prefix))
  },

  async bulkDelete(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    if (isServerStorage()) {
      await runBatched(keys, (key) => apiDelete(`/api/meta/${encodeURIComponent(key)}`))
      return
    }
    await db.meta.bulkDelete(keys)
  },
}

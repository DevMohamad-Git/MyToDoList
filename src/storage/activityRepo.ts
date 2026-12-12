import { apiDelete, apiGet, apiPost, runBatched } from '@/api/client'
import { db } from '@/database/db'
import { isServerStorage } from '@/storage/driver'
import type { ActivityRecord, ActivityType, EntityKind, ID } from '@/types'
import { nowISO, toDayKey } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Activity log. Summaries are rendered at write time so the history feed never
 * needs to join against records that may since have been deleted — a deleted
 * project's completion still reads correctly a month later.
 */
export async function logActivity(
  workspaceId: ID,
  type: ActivityType,
  entityKind: EntityKind,
  entityId: ID,
  summary: string,
  meta: ActivityRecord['meta'] = {},
): Promise<void> {
  if (isServerStorage()) {
    await apiPost(`/api/workspaces/${encodeURIComponent(workspaceId)}/activity`, {
      type,
      entityKind,
      entityId,
      summary,
      meta,
    })
    return
  }
  const createdAt = nowISO()
  await db.activity.add({
    id: newId(),
    workspaceId,
    type,
    entityKind,
    entityId,
    summary,
    meta,
    createdAt,
    day: toDayKey(createdAt),
  })
}

export const activityRepo = {
  async forEntity(workspaceId: ID, entityId: ID): Promise<ActivityRecord[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ActivityRecord[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/activity?entityId=${encodeURIComponent(entityId)}&limit=1000`,
      )
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    }
    const rows = await db.activity.where('[workspaceId+entityId]').equals([workspaceId, entityId]).toArray()
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  async recent(workspaceId: ID, limit = 50): Promise<ActivityRecord[]> {
    if (isServerStorage()) {
      return apiGet<ActivityRecord[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/activity?limit=${encodeURIComponent(String(Math.min(limit, 1000)))}`,
      )
    }
    try {
      return await db.activity
        .where('[workspaceId+createdAt]')
        .between([workspaceId, ''], [workspaceId, '\uffff'], true, true)
        .reverse()
        .limit(limit)
        .toArray()
    } catch {
      const rows = await db.activity.where('workspaceId').equals(workspaceId).toArray()
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit)
    }
  },

  async between(workspaceId: ID, startDay: string, endDay: string): Promise<ActivityRecord[]> {
    if (isServerStorage()) {
      return apiGet<ActivityRecord[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/activity?startDay=${encodeURIComponent(startDay)}&endDay=${encodeURIComponent(endDay)}&limit=1000`,
      )
    }
    return db.activity
      .where('[workspaceId+day]')
      .between([workspaceId, startDay], [workspaceId, endDay], true, true)
      .toArray()
  },

  async clearForWorkspace(workspaceId: ID): Promise<void> {
    if (isServerStorage()) {
      while (true) {
        const batch = await apiGet<ActivityRecord[]>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/activity?limit=1000`,
        )
        if (batch.length === 0) break
        await runBatched(batch, (row) => apiDelete(`/api/activity/${encodeURIComponent(row.id)}`))
        if (batch.length < 1000) break
      }
      return
    }
    await db.activity.where('workspaceId').equals(workspaceId).delete()
  },

  /** Delete activity rows older than N days. */
  async pruneOlderThan(workspaceId: ID, days: number): Promise<number> {
    const cutoffISO = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
    if (isServerStorage()) {
      let deleted = 0
      const rows = await apiGet<ActivityRecord[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/activity?limit=1000`,
      )
      const expired = rows.filter((act) => act.createdAt < cutoffISO)
      if (expired.length > 0) {
        await runBatched(expired, (act) => apiDelete(`/api/activity/${encodeURIComponent(act.id)}`))
        deleted = expired.length
      }
      return deleted
    }
    try {
      const toDelete = await db.activity
        .where('[workspaceId+createdAt]')
        .between([workspaceId, ''], [workspaceId, cutoffISO], true, true)
        .primaryKeys()
      await db.activity.bulkDelete(toDelete)
      return toDelete.length
    } catch {
      const rows = await db.activity
        .where('workspaceId')
        .equals(workspaceId)
        .filter((act) => act.createdAt < cutoffISO)
        .primaryKeys()
      await db.activity.bulkDelete(rows)
      return rows.length
    }
  },
}

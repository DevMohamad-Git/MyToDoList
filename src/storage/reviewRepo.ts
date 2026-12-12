import { apiDelete, apiGet, apiPostWithStatus, apiPut, runBatched } from '@/api/client'
import { db } from '@/database/db'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import type { DailyReview, DayKey, EarnedAchievement, ID, WeeklyReview } from '@/types'
import { nowISO } from '@/utils/date'
import { newId } from '@/utils/id'

export const reviewRepo = {
  async dailyFor(workspaceId: ID, day: DayKey): Promise<DailyReview | undefined> {
    if (isServerStorage()) {
      const rows = await apiGet<DailyReview[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/daily-reviews?day=${encodeURIComponent(day)}`,
      )
      return rows[0]
    }
    return db.dailyReviews.where('[workspaceId+day]').equals([workspaceId, day]).first()
  },

  async allDaily(workspaceId: ID): Promise<DailyReview[]> {
    if (isServerStorage()) {
      return apiGet<DailyReview[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/daily-reviews`)
    }
    return db.dailyReviews.where('workspaceId').equals(workspaceId).toArray()
  },

  async dailyBetween(workspaceId: ID, startDay: DayKey, endDay: DayKey): Promise<DailyReview[]> {
    if (isServerStorage()) {
      return apiGet<DailyReview[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/daily-reviews?startDay=${encodeURIComponent(startDay)}&endDay=${encodeURIComponent(endDay)}`,
      )
    }
    return db.dailyReviews
      .where('[workspaceId+day]')
      .between([workspaceId, startDay], [workspaceId, endDay], true, true)
      .toArray()
  },

  /** Upsert keyed on (workspace, day) so re-reviewing a day edits it in place. */
  async saveDaily(
    workspaceId: ID,
    day: DayKey,
    input: Omit<DailyReview, 'id' | 'workspaceId' | 'day' | 'createdAt' | 'updatedAt'>,
  ): Promise<DailyReview> {
    if (isServerStorage()) {
      return apiPut<DailyReview>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/daily-reviews/${encodeURIComponent(day)}`,
        input,
      )
    }
    const existing = await reviewRepo.dailyFor(workspaceId, day)
    const record: DailyReview = existing
      ? { ...existing, ...input, updatedAt: nowISO() }
      : { id: newId(), workspaceId, day, ...input, createdAt: nowISO(), updatedAt: nowISO() }
    await db.dailyReviews.put(record)
    await logActivity(
      workspaceId,
      'review_saved',
      'review',
      record.id,
      `${existing ? 'Updated' : 'Completed'} daily review for ${day}`,
      { score: record.score, selfRating: record.selfRating },
    )
    return record
  },

  async removeDaily(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/daily-reviews/${encodeURIComponent(id)}`)
      return
    }
    await db.dailyReviews.delete(id)
  },

  async weeklyFor(workspaceId: ID, weekStart: DayKey): Promise<WeeklyReview | undefined> {
    if (isServerStorage()) {
      const rows = await apiGet<WeeklyReview[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/weekly-reviews?weekStart=${encodeURIComponent(weekStart)}`,
      )
      return rows[0]
    }
    return db.weeklyReviews.where('[workspaceId+weekStart]').equals([workspaceId, weekStart]).first()
  },

  async allWeekly(workspaceId: ID): Promise<WeeklyReview[]> {
    if (isServerStorage()) {
      return apiGet<WeeklyReview[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/weekly-reviews`)
    }
    return db.weeklyReviews.where('workspaceId').equals(workspaceId).toArray()
  },

  async saveWeekly(
    workspaceId: ID,
    weekStart: DayKey,
    input: Omit<WeeklyReview, 'id' | 'workspaceId' | 'weekStart' | 'createdAt' | 'updatedAt'>,
  ): Promise<WeeklyReview> {
    if (isServerStorage()) {
      return apiPut<WeeklyReview>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/weekly-reviews/${encodeURIComponent(weekStart)}`,
        input,
      )
    }
    const existing = await reviewRepo.weeklyFor(workspaceId, weekStart)
    const record: WeeklyReview = existing
      ? { ...existing, ...input, updatedAt: nowISO() }
      : { id: newId(), workspaceId, weekStart, ...input, createdAt: nowISO(), updatedAt: nowISO() }
    await db.weeklyReviews.put(record)
    await logActivity(
      workspaceId,
      'review_saved',
      'review',
      record.id,
      `${existing ? 'Updated' : 'Completed'} weekly review for week of ${weekStart}`,
      { score: record.score },
    )
    return record
  },

  async removeWeekly(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/weekly-reviews/${encodeURIComponent(id)}`)
      return
    }
    await db.weeklyReviews.delete(id)
  },
}

export const achievementRepo = {
  async list(workspaceId: ID): Promise<EarnedAchievement[]> {
    if (isServerStorage()) {
      return apiGet<EarnedAchievement[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/achievements`)
    }
    return db.achievements.where('workspaceId').equals(workspaceId).toArray()
  },

  /** Idempotent: an achievement is only ever earned once per workspace. */
  async award(workspaceId: ID, achievementKey: string, value: number, title: string): Promise<EarnedAchievement | null> {
    if (isServerStorage()) {
      const { status, data } = await apiPostWithStatus<EarnedAchievement>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/achievements`,
        { achievementKey, value, title },
      )
      return status === 201 ? data : null
    }
    const existing = await db.achievements
      .where('[workspaceId+achievementKey]')
      .equals([workspaceId, achievementKey])
      .first()
    if (existing) return null
    const record: EarnedAchievement = {
      id: newId(),
      workspaceId,
      achievementKey,
      earnedAt: nowISO(),
      value,
    }
    await db.achievements.add(record)
    await logActivity(
      workspaceId,
      'achievement_earned',
      'workspace',
      record.id,
      `Earned achievement “${title}”`,
      { key: achievementKey, value },
    )
    return record
  },

  /**
   * Atomic batch synchronization:
   * Inspects existing achievements in a single indexed read and bulk-adds
   * only the newly unlocked items in a single transaction.
   * Returns only newly earned records.
   */
  async syncUnlocked(
    workspaceId: ID,
    unlockedItems: Array<{ key: string; value: number; title: string }>,
  ): Promise<EarnedAchievement[]> {
    if (unlockedItems.length === 0) return []

    if (isServerStorage()) {
      const existingList = await achievementRepo.list(workspaceId)
      const existingKeys = new Set(existingList.map((a) => a.achievementKey))
      const newlyEarned: EarnedAchievement[] = []
      for (const item of unlockedItems) {
        if (existingKeys.has(item.key)) continue
        const awarded = await achievementRepo.award(workspaceId, item.key, item.value, item.title)
        if (awarded) {
          existingKeys.add(item.key)
          newlyEarned.push(awarded)
        }
      }
      return newlyEarned
    }

    const existingList = await db.achievements.where('workspaceId').equals(workspaceId).toArray()
    const existingKeys = new Set(existingList.map((a) => a.achievementKey))

    const newlyEarned: EarnedAchievement[] = []
    const now = nowISO()

    for (const item of unlockedItems) {
      if (!existingKeys.has(item.key)) {
        newlyEarned.push({
          id: newId(),
          workspaceId,
          achievementKey: item.key,
          earnedAt: now,
          value: item.value,
        })
      }
    }

    if (newlyEarned.length > 0) {
      await db.transaction('rw', [db.achievements, db.activity], async () => {
        await db.achievements.bulkAdd(newlyEarned)
        for (const record of newlyEarned) {
          const item = unlockedItems.find((u) => u.key === record.achievementKey)
          const title = item?.title ?? record.achievementKey
          await logActivity(
            workspaceId,
            'achievement_earned',
            'workspace',
            record.id,
            `Earned achievement “${title}”`,
            { key: record.achievementKey, value: record.value },
          )
        }
      })
    }

    return newlyEarned
  },

  async reset(workspaceId: ID): Promise<void> {
    if (isServerStorage()) {
      const existing = await achievementRepo.list(workspaceId)
      await runBatched(existing, (item) => apiDelete(`/api/achievements/${encodeURIComponent(item.id)}`))
      return
    }
    await db.achievements.where('workspaceId').equals(workspaceId).delete()
  },
}

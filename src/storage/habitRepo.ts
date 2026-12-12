import { apiDelete, apiGet, apiGetOptional, apiPatchOptional, apiPost, runBatched } from '@/api/client'
import { db } from '@/database/db'
import { createHabit } from '@/database/factories'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import { workspaceRepo } from '@/storage/workspaceRepo'
import type { DayKey, Habit, HabitEntry, ID } from '@/types'
import { nowISO } from '@/utils/date'
import { newId } from '@/utils/id'
import { byOrderThenCreated } from '@/utils/math'

async function resolveHabitWorkspaceId(habitId: ID): Promise<ID | null> {
  const habit = await apiGetOptional<Habit>(`/api/habits/${encodeURIComponent(habitId)}`)
  if (habit) return habit.workspaceId
  const activeId = await workspaceRepo.getActiveId()
  return activeId
}

export const habitRepo = {
  async get(id: ID): Promise<Habit | undefined> {
    if (isServerStorage()) {
      return apiGetOptional<Habit>(`/api/habits/${encodeURIComponent(id)}`)
    }
    return db.habits.get(id)
  },

  async list(workspaceId: ID, includeArchived = false): Promise<Habit[]> {
    if (isServerStorage()) {
      const rows = await apiGet<Habit[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/habits?includeArchived=${includeArchived ? 'true' : 'false'}`,
      )
      return rows.sort(byOrderThenCreated)
    }
    const rows = await db.habits.where('workspaceId').equals(workspaceId).toArray()
    return rows.filter((h) => includeArchived || !h.archived).sort(byOrderThenCreated)
  },

  async create(workspaceId: ID, input: Partial<Habit> = {}): Promise<Habit> {
    const habit = createHabit(workspaceId, input)
    if (isServerStorage()) {
      return apiPost<Habit>(`/api/workspaces/${encodeURIComponent(workspaceId)}/habits`, habit)
    }
    await db.habits.add(habit)
    await logActivity(workspaceId, 'habit_created', 'habit', habit.id, `Created habit “${habit.title}”`)
    return habit
  },

  async update(id: ID, patch: Partial<Habit>): Promise<Habit | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<Habit>(`/api/habits/${encodeURIComponent(id)}`, patch)
    }
    const before = await db.habits.get(id)
    if (!before) return undefined
    const next = { ...before, ...patch, updatedAt: nowISO() }
    await db.habits.put(next)
    return next
  },

  async remove(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/habits/${encodeURIComponent(id)}`)
      return
    }
    const habit = await db.habits.get(id)
    if (!habit) return
    await db.habitEntries.where('habitId').equals(id).delete()
    await db.habits.delete(id)
  },

  async entries(workspaceId: ID): Promise<HabitEntry[]> {
    if (isServerStorage()) {
      return apiGet<HabitEntry[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries`)
    }
    return db.habitEntries.where('workspaceId').equals(workspaceId).toArray()
  },

  async entriesForHabit(habitId: ID): Promise<HabitEntry[]> {
    if (isServerStorage()) {
      const wsId = await resolveHabitWorkspaceId(habitId)
      if (!wsId) return []
      return apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(wsId)}/habit-entries?habitId=${encodeURIComponent(habitId)}`,
      )
    }
    return db.habitEntries.where('habitId').equals(habitId).toArray()
  },

  async entriesBetween(workspaceId: ID, startDay: DayKey, endDay: DayKey): Promise<HabitEntry[]> {
    if (isServerStorage()) {
      return apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries?startDay=${encodeURIComponent(startDay)}&endDay=${encodeURIComponent(endDay)}`,
      )
    }
    return db.habitEntries
      .where('[workspaceId+day]')
      .between([workspaceId, startDay], [workspaceId, endDay], true, true)
      .toArray()
  },

  async entryFor(habitId: ID, day: DayKey): Promise<HabitEntry | undefined> {
    if (isServerStorage()) {
      const wsId = await resolveHabitWorkspaceId(habitId)
      if (!wsId) return undefined
      const rows = await apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(wsId)}/habit-entries?habitId=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`,
      )
      return rows[0]
    }
    return db.habitEntries.where('[habitId+day]').equals([habitId, day]).first()
  },

  /**
   * Increment a habit's count for a day, wrapping back to zero once the target
   * is met. One control handles log / add-another / undo, which is what makes
   * the habit grid usable with a single click per cell.
   */
  async cycle(workspaceId: ID, habitId: ID, day: DayKey, target: number): Promise<number> {
    if (isServerStorage()) {
      const rows = await apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries?habitId=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`,
      )
      const existing = rows[0]
      const nextCount = existing ? (existing.count >= target ? 0 : existing.count + 1) : 1
      if (nextCount === 0 && existing) {
        await apiDelete(`/api/habit-entries/${encodeURIComponent(existing.id)}`)
        return 0
      }
      if (existing) {
        await apiPatchOptional(`/api/habit-entries/${encodeURIComponent(existing.id)}`, { count: nextCount })
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries`, {
          id: newId(),
          habitId,
          day,
          count: nextCount,
          note: '',
          createdAt: nowISO(),
        })
      }
      return nextCount
    }

    const existing = await habitRepo.entryFor(habitId, day)
    const nextCount = existing ? (existing.count >= target ? 0 : existing.count + 1) : 1

    if (nextCount === 0 && existing) {
      await db.habitEntries.delete(existing.id)
      return 0
    }
    if (existing) {
      await db.habitEntries.update(existing.id, { count: nextCount })
    } else {
      await db.habitEntries.add({
        id: newId(),
        workspaceId,
        habitId,
        day,
        count: nextCount,
        note: '',
        createdAt: nowISO(),
      })
      const habit = await db.habits.get(habitId)
      if (habit) {
        await logActivity(workspaceId, 'habit_logged', 'habit', habitId, `Logged “${habit.title}”`, { day })
      }
    }
    return nextCount
  },

  async setCount(workspaceId: ID, habitId: ID, day: DayKey, count: number): Promise<void> {
    if (isServerStorage()) {
      const rows = await apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries?habitId=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`,
      )
      const existing = rows[0]
      if (count <= 0) {
        if (existing) await apiDelete(`/api/habit-entries/${encodeURIComponent(existing.id)}`)
        return
      }
      if (existing) {
        await apiPatchOptional(`/api/habit-entries/${encodeURIComponent(existing.id)}`, { count })
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries`, {
          id: newId(),
          habitId,
          day,
          count,
          note: '',
          createdAt: nowISO(),
        })
      }
      return
    }

    const existing = await habitRepo.entryFor(habitId, day)
    if (count <= 0) {
      if (existing) await db.habitEntries.delete(existing.id)
      return
    }
    if (existing) await db.habitEntries.update(existing.id, { count })
    else
      await db.habitEntries.add({
        id: newId(),
        workspaceId,
        habitId,
        day,
        count,
        note: '',
        createdAt: nowISO(),
      })
  },

  async reorder(ids: ID[]): Promise<void> {
    if (isServerStorage()) {
      await runBatched(ids, (id, i) =>
        apiPatchOptional(`/api/habits/${encodeURIComponent(id)}`, { order: i }),
      )
      return
    }
    await db.transaction('rw', db.habits, async () => {
      for (let i = 0; i < ids.length; i++) {
        await db.habits.update(ids[i], { order: i, updatedAt: nowISO() })
      }
    })
  },

  async setEntryNote(workspaceId: ID, habitId: ID, day: DayKey, note: string): Promise<void> {
    if (isServerStorage()) {
      const rows = await apiGet<HabitEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries?habitId=${encodeURIComponent(habitId)}&day=${encodeURIComponent(day)}`,
      )
      const existing = rows[0]
      if (existing) {
        await apiPatchOptional(`/api/habit-entries/${encodeURIComponent(existing.id)}`, { note })
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(workspaceId)}/habit-entries`, {
          id: newId(),
          habitId,
          day,
          count: 0,
          note,
          createdAt: nowISO(),
        })
      }
      return
    }

    const existing = await habitRepo.entryFor(habitId, day)
    if (existing) {
      await db.habitEntries.update(existing.id, { note })
    } else {
      await db.habitEntries.add({
        id: newId(),
        workspaceId,
        habitId,
        day,
        count: 0,
        note,
        createdAt: nowISO(),
      })
    }
  },

  async move(workspaceId: ID, habitId: ID, direction: 'up' | 'down'): Promise<void> {
    const all = await habitRepo.list(workspaceId, true)
    const index = all.findIndex((h) => h.id === habitId)
    if (index === -1) return
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (targetIndex < 0 || targetIndex >= all.length) return
    const reordered = [...all]
    const [moved] = reordered.splice(index, 1)
    reordered.splice(targetIndex, 0, moved)
    await habitRepo.reorder(reordered.map((h) => h.id))
  },

  async restoreRaw(habit: Habit): Promise<void> {
    if (isServerStorage()) {
      const existing = await habitRepo.get(habit.id)
      if (existing) {
        await apiPatchOptional(`/api/habits/${encodeURIComponent(habit.id)}`, habit)
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(habit.workspaceId)}/habits`, habit)
      }
      return
    }
    await db.habits.put(habit)
  },
}

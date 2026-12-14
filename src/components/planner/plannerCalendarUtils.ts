import { CLOSED_TASK_STATUSES, PRIORITY_WEIGHT } from '@/config/constants'
import type { DayKey, Task } from '@/types'
import { minutesIntoDay, toDayKey } from '@/utils/date'

/**
 * Buckets non-archived, non-cancelled tasks onto the visible calendar `days`
 * based on scheduled `startDate` or `dueDate` (deduplicated per day) and sorts
 * each day's list with open/timed work first.
 */
export function groupTasksByCalendarDays(
  tasks: Task[],
  days: DayKey[],
): Map<DayKey, Task[]> {
  const map = new Map<DayKey, Task[]>()
  for (const d of days) {
    map.set(d, [])
  }

  for (const task of tasks) {
    if (task.archived || task.status === 'cancelled') continue
    const startDay = task.startDate ? toDayKey(task.startDate) : null
    const dueDay = task.dueDate ? toDayKey(task.dueDate) : null

    if (startDay && map.has(startDay)) {
      map.get(startDay)!.push(task)
    }
    if (dueDay && dueDay !== startDay && map.has(dueDay)) {
      map.get(dueDay)!.push(task)
    }
  }

  for (const [day, list] of map) {
    list.sort((a, b) => {
      const aClosed = CLOSED_TASK_STATUSES.includes(a.status) ? 1 : 0
      const bClosed = CLOSED_TASK_STATUSES.includes(b.status) ? 1 : 0
      if (aClosed !== bClosed) return aClosed - bClosed

      const aScheduled = a.startDate && toDayKey(a.startDate) === day
      const bScheduled = b.startDate && toDayKey(b.startDate) === day
      if (aScheduled && bScheduled) {
        return minutesIntoDay(a.startDate!) - minutesIntoDay(b.startDate!)
      }
      if (aScheduled !== bScheduled) return aScheduled ? -1 : 1

      const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]
      if (pDiff !== 0) return pDiff

      return a.title.localeCompare(b.title)
    })
  }

  return map
}

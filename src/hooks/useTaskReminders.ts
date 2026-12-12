import { useEffect } from 'react'
import { toast } from '@/components/ui'
import { CLOSED_TASK_STATUSES } from '@/config/constants'
import { useT } from '@/i18n'
import {
  createWorkerTicker,
  getAlertedTaskIdsToday,
  isPlannerNotificationsEnabled,
  markTaskAlertedToday,
  playNotificationChime,
  sendDesktopNotification,
} from '@/services/notifications'
import { refreshCurrentDay } from '@/hooks/useCurrentDay'
import { taskRepo } from '@/storage/taskRepo'
import type { ID } from '@/types'
import { dayRange, toDayKey, toISO } from '@/utils/date'

/**
 * Global background task reminder hook.
 *
 * Runs continuously at the application shell level (AppShell) using an unthrottled Web Worker ticker
 * so notifications fire accurately even if the tab is inactive or in the background while the user
 * is in another app or watching YouTube.
 */
export function useTaskReminders(workspaceId: ID) {
  const t = useT()

  useEffect(() => {
    if (!workspaceId) return

    async function checkReminders() {
      refreshCurrentDay()
      if (!isPlannerNotificationsEnabled()) return

      const now = new Date()
      const currentDay = toDayKey(now)
      const { start, end } = dayRange(currentDay)

      try {
        const scheduled = await taskRepo.scheduledBetween(
          workspaceId,
          toISO(start),
          toISO(end),
        )
        const alertedToday = getAlertedTaskIdsToday(currentDay)

        for (const task of scheduled) {
          if (CLOSED_TASK_STATUSES.includes(task.status) || !task.startDate) continue

          const startTime = new Date(task.startDate).getTime()
          const nowTime = now.getTime()
          const diffMinutes = (nowTime - startTime) / 60_000

          // Trigger if current time has reached or entered within the first 15 minutes of the task
          if (diffMinutes >= 0 && diffMinutes <= 15) {
            if (!alertedToday.has(task.id) && markTaskAlertedToday(currentDay, task.id)) {
              alertedToday.add(task.id)
              playNotificationChime()

              const title = t('plannerTransitionTitle', { title: task.title })
              const body = t('plannerTransitionDesc', { title: task.title })

              void sendDesktopNotification({
                title,
                body,
                tag: `task-${task.id}`,
              })

              toast.info(title)
            }
          }
        }
      } catch (err) {
        console.error('Failed checking scheduled task reminders:', err)
      }
    }

    // Run immediate check on mount
    void checkReminders()

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void checkReminders()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResume)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleResume)
    }

    // Unthrottled worker ticker every 15s to bypass Chrome background tab suspension
    const stopTicker = createWorkerTicker(() => {
      void checkReminders()
    }, 15_000)

    return () => {
      stopTicker()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResume)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResume)
      }
    }
  }, [workspaceId, t])
}

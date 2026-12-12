import { apiDelete, apiGet, apiGetOptional, apiPatchOptional, apiPost } from '@/api/client'
import { db } from '@/database/db'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import { taskRepo } from '@/storage/taskRepo'
import { workspaceRepo } from '@/storage/workspaceRepo'
import type { DayKey, FocusMode, FocusReflection, FocusSession, ID, Project, SessionType, TimeEntry } from '@/types'
import { nowISO, toDayKey, toISO } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Time and focus persistence.
 *
 * `TimeEntry` is the ledger that answers "how long did this take" — it is what
 * `task.actualDuration`, project time totals and the time-efficiency score read.
 * `FocusSession` records *behaviour* (pomodoro cycles, interruptions) and feeds
 * the focus-time score and session history. A pomodoro produces both: one focus
 * session and one time entry, so neither view is missing data.
 */

export interface LogTimeInput {
  workspaceId: ID
  taskId: ID | null
  projectId?: ID | null
  start: Date
  end: Date
  sessionType?: SessionType
  note?: string
}

async function resolveWorkspaceForTask(taskId: ID): Promise<ID | null> {
  const task = await taskRepo.get(taskId)
  if (task) return task.workspaceId
  return workspaceRepo.getActiveId()
}

export const timeRepo = {
  /** Append a time entry and refresh the owning task's denormalised total. */
  async log(input: LogTimeInput): Promise<TimeEntry> {
    const duration = Math.max(0, Math.round((input.end.getTime() - input.start.getTime()) / 60_000))
    // If the task belongs to a project, inherit it so project totals work even
    // when the caller did not supply one.
    let projectId = input.projectId ?? null
    if (!projectId && input.taskId) {
      const task = await taskRepo.get(input.taskId)
      projectId = task?.projectId ?? null
    }

    const entry: TimeEntry = {
      id: newId(),
      workspaceId: input.workspaceId,
      taskId: input.taskId,
      projectId,
      startTime: toISO(input.start),
      endTime: toISO(input.end),
      duration,
      sessionType: input.sessionType ?? 'focus',
      note: input.note ?? '',
      day: toDayKey(input.start),
      createdAt: nowISO(),
    }

    if (isServerStorage()) {
      return apiPost<TimeEntry>(`/api/workspaces/${encodeURIComponent(input.workspaceId)}/time-entries`, entry)
    }

    await db.timeEntries.add(entry)
    if (entry.taskId) await taskRepo.syncActualDuration(entry.taskId)
    await logActivity(
      input.workspaceId,
      'time_logged',
      'task',
      entry.taskId ?? entry.id,
      `Logged ${duration}m of work`,
      { duration, sessionType: entry.sessionType },
    )
    return entry
  },

  async update(id: ID, patch: Partial<TimeEntry>): Promise<void> {
    if (isServerStorage()) {
      await apiPatchOptional(`/api/time-entries/${encodeURIComponent(id)}`, patch)
      return
    }
    const before = await db.timeEntries.get(id)
    if (!before) return
    const next: TimeEntry = { ...before, ...patch }
    // Keep duration and the day bucket consistent with the timestamps.
    if (patch.startTime || patch.endTime) {
      next.duration = Math.max(
        0,
        Math.round((new Date(next.endTime).getTime() - new Date(next.startTime).getTime()) / 60_000),
      )
      next.day = toDayKey(next.startTime)
    }
    await db.timeEntries.put(next)
    if (next.taskId) await taskRepo.syncActualDuration(next.taskId)
    if (before.taskId && before.taskId !== next.taskId) await taskRepo.syncActualDuration(before.taskId)
  },

  async updateReflection(id: ID, reflection: FocusReflection): Promise<FocusSession | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<FocusSession>(`/api/focus-sessions/${encodeURIComponent(id)}`, { reflection })
    }
    const existing = await db.focusSessions.get(id)
    if (!existing) return undefined
    const next: FocusSession = { ...existing, reflection }
    await db.focusSessions.put(next)
    return next
  },

  async remove(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/time-entries/${encodeURIComponent(id)}`)
      return
    }
    const entry = await db.timeEntries.get(id)
    if (!entry) return
    await db.timeEntries.delete(id)
    if (entry.taskId) await taskRepo.syncActualDuration(entry.taskId)
  },

  async forTask(taskId: ID): Promise<TimeEntry[]> {
    if (isServerStorage()) {
      const wsId = await resolveWorkspaceForTask(taskId)
      if (!wsId) return []
      return apiGet<TimeEntry[]>(
        `/api/workspaces/${encodeURIComponent(wsId)}/time-entries?taskId=${encodeURIComponent(taskId)}`,
      )
    }
    return db.timeEntries.where('taskId').equals(taskId).toArray()
  },

  async forWorkspace(workspaceId: ID): Promise<TimeEntry[]> {
    if (isServerStorage()) {
      return apiGet<TimeEntry[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/time-entries`)
    }
    return db.timeEntries.where('workspaceId').equals(workspaceId).toArray()
  },

  async forDay(workspaceId: ID, day: DayKey): Promise<TimeEntry[]> {
    if (isServerStorage()) {
      return apiGet<TimeEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/time-entries?day=${encodeURIComponent(day)}`,
      )
    }
    return db.timeEntries.where('[workspaceId+day]').equals([workspaceId, day]).toArray()
  },

  async between(workspaceId: ID, startDay: DayKey, endDay: DayKey): Promise<TimeEntry[]> {
    if (isServerStorage()) {
      return apiGet<TimeEntry[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/time-entries?startDay=${encodeURIComponent(startDay)}&endDay=${encodeURIComponent(endDay)}`,
      )
    }
    return db.timeEntries
      .where('[workspaceId+day]')
      .between([workspaceId, startDay], [workspaceId, endDay], true, true)
      .toArray()
  },

  async totalForProject(projectId: ID): Promise<number> {
    if (isServerStorage()) {
      const project = await apiGetOptional<Project>(`/api/projects/${encodeURIComponent(projectId)}`)
      const wsId = project?.workspaceId ?? (await workspaceRepo.getActiveId())
      if (!wsId) return 0
      const rows = await timeRepo.forWorkspace(wsId)
      return rows.filter((r) => r.projectId === projectId).reduce((acc, r) => acc + r.duration, 0)
    }
    const rows = await db.timeEntries.where('projectId').equals(projectId).toArray()
    return rows.reduce((acc, r) => acc + r.duration, 0)
  },
}

export interface SaveFocusInput {
  workspaceId: ID
  taskId: ID | null
  projectId?: ID | null
  start: Date
  end: Date
  mode: FocusMode
  plannedDuration: number
  /** Focused minutes excluding pauses. */
  focusedMinutes: number
  pomodoroCycle: number | null
  completed: boolean
  interruptions: number
}

export const focusRepo = {
  /**
   * Persist a finished focus interval. Also writes the matching time entry so
   * focus work counts toward the task's actual duration without double entry.
   */
  async save(input: SaveFocusInput): Promise<FocusSession> {
    let projectId = input.projectId ?? null
    if (!projectId && input.taskId) {
      const task = await taskRepo.get(input.taskId)
      projectId = task?.projectId ?? null
    }

    const session: FocusSession = {
      id: newId(),
      workspaceId: input.workspaceId,
      taskId: input.taskId,
      projectId,
      startTime: toISO(input.start),
      endTime: toISO(input.end),
      duration: Math.max(0, Math.round(input.focusedMinutes)),
      mode: input.mode,
      pomodoroCycle: input.pomodoroCycle,
      plannedDuration: input.plannedDuration,
      completed: input.completed,
      interruptions: input.interruptions,
      reflection: null,
      day: toDayKey(input.start),
      createdAt: nowISO(),
    }

    if (isServerStorage()) {
      const saved = await apiPost<FocusSession>(
        `/api/workspaces/${encodeURIComponent(input.workspaceId)}/focus-sessions`,
        session,
      )
      if (saved.duration > 0) {
        await apiPost<TimeEntry>(`/api/workspaces/${encodeURIComponent(input.workspaceId)}/time-entries`, {
          id: newId(),
          workspaceId: input.workspaceId,
          taskId: input.taskId,
          projectId,
          startTime: saved.startTime,
          endTime: saved.endTime,
          duration: saved.duration,
          sessionType: 'focus',
          note: input.mode === 'pomodoro' ? `Pomodoro cycle ${input.pomodoroCycle ?? 1}` : 'Focus session',
          day: saved.day,
          createdAt: nowISO(),
        })
      }
      return saved
    }

    await db.focusSessions.add(session)

    if (session.duration > 0) {
      const entry: TimeEntry = {
        id: newId(),
        workspaceId: input.workspaceId,
        taskId: input.taskId,
        projectId,
        startTime: session.startTime,
        endTime: session.endTime,
        duration: session.duration,
        sessionType: 'focus',
        note: input.mode === 'pomodoro' ? `Pomodoro cycle ${input.pomodoroCycle ?? 1}` : 'Focus session',
        day: session.day,
        createdAt: nowISO(),
      }
      await db.timeEntries.add(entry)
      if (input.taskId) await taskRepo.syncActualDuration(input.taskId)
    }

    await logActivity(
      input.workspaceId,
      'focus_completed',
      'focus',
      session.id,
      `${input.completed ? 'Completed' : 'Ended'} a ${session.duration}m focus session`,
      { mode: session.mode, duration: session.duration, completed: session.completed },
    )
    return session
  },

  async forWorkspace(workspaceId: ID): Promise<FocusSession[]> {
    if (isServerStorage()) {
      return apiGet<FocusSession[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/focus-sessions`)
    }
    return db.focusSessions.where('workspaceId').equals(workspaceId).toArray()
  },

  async forDay(workspaceId: ID, day: DayKey): Promise<FocusSession[]> {
    if (isServerStorage()) {
      return apiGet<FocusSession[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/focus-sessions?day=${encodeURIComponent(day)}`,
      )
    }
    return db.focusSessions.where('[workspaceId+day]').equals([workspaceId, day]).toArray()
  },

  async between(workspaceId: ID, startDay: DayKey, endDay: DayKey): Promise<FocusSession[]> {
    if (isServerStorage()) {
      return apiGet<FocusSession[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/focus-sessions?startDay=${encodeURIComponent(startDay)}&endDay=${encodeURIComponent(endDay)}`,
      )
    }
    return db.focusSessions
      .where('[workspaceId+day]')
      .between([workspaceId, startDay], [workspaceId, endDay], true, true)
      .toArray()
  },

  async recent(workspaceId: ID, limit = 20): Promise<FocusSession[]> {
    if (isServerStorage()) {
      const rows = await focusRepo.forWorkspace(workspaceId)
      return rows.sort((a, b) => b.startTime.localeCompare(a.startTime)).slice(0, limit)
    }
    try {
      return await db.focusSessions
        .where('[workspaceId+startTime]')
        .between([workspaceId, ''], [workspaceId, '\uffff'], true, true)
        .reverse()
        .limit(limit)
        .toArray()
    } catch {
      const rows = await db.focusSessions.where('workspaceId').equals(workspaceId).toArray()
      return rows.sort((a, b) => b.startTime.localeCompare(a.startTime)).slice(0, limit)
    }
  },

  async forTask(taskId: ID): Promise<FocusSession[]> {
    if (isServerStorage()) {
      const wsId = await resolveWorkspaceForTask(taskId)
      if (!wsId) return []
      return apiGet<FocusSession[]>(
        `/api/workspaces/${encodeURIComponent(wsId)}/focus-sessions?taskId=${encodeURIComponent(taskId)}`,
      )
    }
    return db.focusSessions.where('taskId').equals(taskId).toArray()
  },

  async updateReflection(id: ID, reflection: FocusReflection): Promise<FocusSession | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<FocusSession>(`/api/focus-sessions/${encodeURIComponent(id)}`, { reflection })
    }
    const existing = await db.focusSessions.get(id)
    if (!existing) return undefined
    const next: FocusSession = { ...existing, reflection }
    await db.focusSessions.put(next)
    return next
  },

  async remove(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/focus-sessions/${encodeURIComponent(id)}`)
      return
    }
    await db.focusSessions.delete(id)
  },
}

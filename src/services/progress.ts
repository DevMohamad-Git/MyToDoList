import { CLOSED_TASK_STATUSES } from '@/config/constants'
import type { Goal, Project, Task } from '@/types'
import { ratio, toPercent } from '@/utils/math'

/**
 * Progress derivation.
 *
 * Progress is *derived* rather than stored wherever possible, so it can never
 * disagree with the underlying work. A manual override is honoured when the user
 * sets one explicitly (`manualProgress`), because sometimes real-world progress
 * is not expressible as a task count.
 *
 * These functions are pure and take their inputs explicitly — that is what makes
 * the whole scoring/analytics stack testable without a database.
 */

/**
 * Pre-group tasks by `parentTaskId` in a single O(N) pass so deep subtask
 * progress rollups never rescan the task list per task.
 */
export function buildChildrenByParentMap(tasks: Task[]): Map<string, Task[]> {
  const map = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!t.parentTaskId) continue
    let list = map.get(t.parentTaskId)
    if (!list) {
      list = []
      map.set(t.parentTaskId, list)
    }
    list.push(t)
  }
  return map
}

/**
 * Task progress. Precedence:
 *  1. terminal status → 100 (completed) / 0 (cancelled)
 *  2. explicit manual override
 *  3. weighted subtask completion (a subtask with subtasks of its own counts by
 *     its own derived progress, so deep trees roll up correctly)
 *  4. status heuristic: in_progress reads as 50%, anything else 0%
 */
export function taskProgress(
  task: Task,
  subtasks: Task[] = [],
  allTasks?: Task[],
  childrenByParent?: Map<string, Task[]>,
): number {
  if (task.status === 'completed') return 100
  if (task.status === 'cancelled') return 0
  if (task.manualProgress != null) return toPercent(task.manualProgress)

  const map = childrenByParent ?? (allTasks ? buildChildrenByParentMap(allTasks) : undefined)
  const children =
    map && (!allTasks || subtasks === allTasks)
      ? (map.get(task.id) ?? [])
      : subtasks.filter((s) => s.parentTaskId === task.id)

  if (children.length > 0) {
    let total = 0
    for (const child of children) {
      const grandChildren = map ? (map.get(child.id) ?? []) : []
      total += taskProgress(child, grandChildren, allTasks, map)
    }
    return toPercent(total / children.length)
  }

  return task.status === 'in_progress' ? 50 : 0
}

export interface ProjectStats {
  totalTasks: number
  completedTasks: number
  openTasks: number
  cancelledTasks: number
  overdueTasks: number
  blockedTasks: number
  progress: number
  milestoneProgress: number
  totalMilestones: number
  completedMilestones: number
  estimatedMinutes: number
  /** Estimate remaining on open tasks only. */
  remainingEstimateMinutes: number
  actualMinutes: number
  /** `actual / estimated` for completed work; `null` when there is nothing to compare. */
  estimateAccuracy: number | null
  nextDeadline: string | null
  health: ProjectHealth
}

export type ProjectHealth = 'on_track' | 'at_risk' | 'off_track' | 'done' | 'idle'

/**
 * Project progress blends task completion with milestone completion. Tasks carry
 * most of the signal; milestones exist because a project can be 80% done by task
 * count while still missing a defining deliverable, and the blend surfaces that.
 */
export function projectStats(
  project: Project,
  tasks: Task[],
  actualMinutes: number,
  now: Date = new Date(),
): ProjectStats {
  const own: Task[] = []
  for (const t of tasks) {
    if (t.projectId === project.id && !t.archived) own.push(t)
  }

  // Pre-group subtask hierarchy once in O(N) instead of O(N^2) scans inside taskProgress
  const childrenByParent = buildChildrenByParentMap(own)

  let topLevelCount = 0
  let completedTasks = 0
  let cancelledTasks = 0
  let countableCount = 0
  let blockedTasks = 0
  let overdueTasks = 0
  let weightedProgressSum = 0
  let estimatedMinutes = 0
  let remainingEstimateMinutes = 0
  let accuracySum = 0
  let accuracyCount = 0
  let nextDeadline: string | null = null

  for (const t of own) {
    const isClosed = CLOSED_TASK_STATUSES.includes(t.status)
    const est = t.estimatedDuration ?? 0
    estimatedMinutes += est
    if (!isClosed) {
      remainingEstimateMinutes += est
      if (t.dueDate) {
        if (new Date(t.dueDate) < now) overdueTasks += 1
        if (nextDeadline === null || t.dueDate < nextDeadline) nextDeadline = t.dueDate
      }
    }
    if (t.status === 'completed' && est > 0 && t.actualDuration > 0) {
      accuracySum += t.actualDuration / (t.estimatedDuration ?? 1)
      accuracyCount += 1
    }

    // Only count top-level tasks toward completion so a task with five subtasks
    // does not outweigh five standalone tasks.
    if (!t.parentTaskId) {
      topLevelCount += 1
      if (t.status === 'completed') completedTasks += 1
      if (t.status === 'cancelled') {
        cancelledTasks += 1
      } else {
        countableCount += 1
        weightedProgressSum += taskProgress(t, own, own, childrenByParent)
      }
      if (t.status === 'blocked') blockedTasks += 1
    }
  }

  const openTasks = countableCount - completedTasks
  const weightedProgress = countableCount === 0 ? 0 : weightedProgressSum / countableCount

  const milestones = Array.isArray(project.milestones) ? project.milestones : []
  const totalMilestones = milestones.length
  let completedMilestones = 0
  for (const m of milestones) {
    if (m.completed) completedMilestones += 1
  }
  const milestoneProgress =
    totalMilestones === 0 ? 0 : toPercent(ratio(completedMilestones, totalMilestones) * 100)

  let progress: number
  if (project.manualProgress != null) {
    progress = toPercent(project.manualProgress)
  } else if (project.status === 'completed') {
    progress = 100
  } else if (totalMilestones > 0 && countableCount > 0) {
    progress = toPercent(weightedProgress * 0.7 + milestoneProgress * 0.3)
  } else if (totalMilestones > 0) {
    progress = milestoneProgress
  } else {
    progress = toPercent(weightedProgress)
  }

  const estimateAccuracy = accuracyCount === 0 ? null : accuracySum / accuracyCount

  return {
    totalTasks: topLevelCount,
    completedTasks,
    openTasks,
    cancelledTasks,
    overdueTasks,
    blockedTasks,
    progress,
    milestoneProgress,
    totalMilestones,
    completedMilestones,
    estimatedMinutes,
    remainingEstimateMinutes,
    actualMinutes,
    estimateAccuracy,
    nextDeadline,
    health: projectHealth(project, progress, overdueTasks, countableCount, now),
  }
}

/**
 * Project health compares elapsed schedule against delivered progress. A project
 * that is 40% through its calendar but 10% done is off track, which is a much
 * more useful signal than raw percentage.
 */
export function projectHealth(
  project: Project,
  progress: number,
  overdueTasks: number,
  taskCount: number,
  now: Date = new Date(),
): ProjectHealth {
  if (project.status === 'completed') return 'done'
  if (project.status === 'archived' || project.status === 'on_hold') return 'idle'
  if (taskCount === 0) return 'idle'

  if (!project.deadline) {
    if (overdueTasks >= 3) return 'off_track'
    if (overdueTasks > 0) return 'at_risk'
    return 'on_track'
  }

  const deadline = new Date(project.deadline).getTime()
  const start = project.startDate
    ? new Date(project.startDate).getTime()
    : project.createdAt
      ? new Date(project.createdAt).getTime()
      : now.getTime()
  const span = deadline - start
  if (span <= 0) return now.getTime() > deadline && progress < 100 ? 'off_track' : 'on_track'

  const elapsed = (now.getTime() - start) / span
  if (elapsed > 1 && progress < 100) return 'off_track'

  // Allow a 15-point grace band before flagging: real projects are not linear.
  const expected = Math.max(0, Math.min(1, elapsed)) * 100
  const gap = expected - progress
  if (gap > 30 || overdueTasks >= 3) return 'off_track'
  if (gap > 15 || overdueTasks > 0) return 'at_risk'
  return 'on_track'
}

export interface GoalStats {
  progress: number
  totalMilestones: number
  completedMilestones: number
  linkedProjects: number
  linkedTasks: number
  completedLinkedTasks: number
  linkedHabits: number
  daysRemaining: number | null
  onTrack: boolean
}

/**
 * Goal progress combines its own milestones with the real work linked to it —
 * linked projects' progress, linked tasks' completion, linked habits' consistency,
 * or financial/metric amount.
 */
export function goalStats(
  goal: Goal,
  linkedProjects: Project[],
  linkedTasks: Task[],
  projectProgressById: Map<string, number>,
  now: Date = new Date(),
  habitConsistencyById?: Map<string, number>,
): GoalStats {
  const totalMilestones = goal.milestones.length
  const completedMilestones = goal.milestones.filter((m) => m.completed).length
  const milestonePct = totalMilestones ? ratio(completedMilestones, totalMilestones) * 100 : null

  const relevantProjects = linkedProjects.filter((p) => goal.linkedProjectIds?.includes(p.id))
  const projectPct = relevantProjects.length
    ? relevantProjects.reduce((acc, p) => acc + (projectProgressById.get(p.id) ?? 0), 0) / relevantProjects.length
    : null

  const ownTasks = linkedTasks.filter((t) => t.goalId === goal.id && !t.archived && t.status !== 'cancelled')
  const completedLinkedTasks = ownTasks.filter((t) => t.status === 'completed').length
  const taskPct = ownTasks.length ? ratio(completedLinkedTasks, ownTasks.length) * 100 : null

  const linkedHabitIds = goal.linkedHabitIds ?? []
  const relevantHabitIds = habitConsistencyById
    ? linkedHabitIds.filter((id) => habitConsistencyById.has(id))
    : []
  const habitPct =
    relevantHabitIds.length > 0
      ? relevantHabitIds.reduce((acc, id) => acc + (habitConsistencyById!.get(id) ?? 0), 0) /
        relevantHabitIds.length
      : null

  let progress: number
  if (goal.manualProgress != null) {
    progress = toPercent(goal.manualProgress)
  } else if (goal.status === 'achieved') {
    progress = 100
  } else if ((goal.targetType === 'financial' || goal.targetType === 'metric') && goal.targetAmount && goal.targetAmount > 0) {
    const amountPct = Math.min(100, Math.max(0, ((goal.currentAmount ?? 0) / goal.targetAmount) * 100))
    // If milestones also exist, average them; otherwise amount progress is the single source of truth
    if (milestonePct !== null) {
      progress = toPercent((amountPct + milestonePct) / 2)
    } else {
      progress = toPercent(amountPct)
    }
  } else {
    // Average whichever signals actually exist, so an unused dimension does not
    // drag the number toward zero.
    const parts = [milestonePct, projectPct, taskPct, habitPct].filter(
      (p): p is number => p !== null,
    )
    progress = parts.length === 0 ? 0 : toPercent(parts.reduce((a, b) => a + b, 0) / parts.length)
  }

  const daysRemaining = goal.deadline
    ? Math.ceil((new Date(goal.deadline).getTime() - now.getTime()) / 86_400_000)
    : null

  // "On track" = progress keeping pace with elapsed time toward the deadline.
  let onTrack = true
  if (goal.deadline && goal.status === 'active') {
    const start = new Date(goal.createdAt).getTime()
    const end = new Date(goal.deadline).getTime()
    const span = end - start
    if (span > 0) {
      const elapsed = Math.max(0, Math.min(1, (now.getTime() - start) / span)) * 100
      onTrack = progress >= elapsed - 15
    } else {
      onTrack = progress >= 100
    }
  }

  return {
    progress,
    totalMilestones,
    completedMilestones,
    linkedProjects: relevantProjects.length,
    linkedTasks: ownTasks.length,
    completedLinkedTasks,
    linkedHabits: habitConsistencyById ? relevantHabitIds.length : linkedHabitIds.length,
    daysRemaining,
    onTrack,
  }
}

/**
 * A task is blocked by dependencies when any prerequisite is still open. Used by
 * the planner (to avoid scheduling unstartable work) and the task list (to
 * explain why something cannot begin).
 */
export function blockingDependencies(task: Task, byId: Map<string, Task>): Task[] {
  return task.dependencies
    .map((id) => byId.get(id))
    .filter((dep): dep is Task => Boolean(dep) && !CLOSED_TASK_STATUSES.includes(dep!.status))
}

export function isTaskOverdue(task: Task, now: Date = new Date()): boolean {
  if (!task.dueDate || CLOSED_TASK_STATUSES.includes(task.status)) return false
  return new Date(task.dueDate) < now
}

export function isTaskOpen(task: Task): boolean {
  return !task.archived && !CLOSED_TASK_STATUSES.includes(task.status)
}

import { useMemo } from 'react'
import { useCurrentDay } from '@/hooks/useCurrentDay'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { goalStats, projectStats, type GoalStats } from '@/services/progress'
import { habitStreak } from '@/services/streaks'
import { goalRepo } from '@/storage/goalRepo'
import { habitRepo } from '@/storage/habitRepo'
import { projectRepo } from '@/storage/projectRepo'
import { taskRepo } from '@/storage/taskRepo'
import { useSettings } from '@/stores/workspace'
import { fromDayKey } from '@/utils/date'
import type { Goal, Habit, HabitEntry, ID, Project, Task } from '@/types'

export interface GoalsPortfolioSummary {
  total: number
  active: number
  achieved: number
  onTrack: number
  offTrack: number
  avgProgress: number
  totalMilestones: number
  completedMilestones: number
  totalTasks: number
  completedTasks: number
}

export interface GoalsData {
  goals: Goal[]
  projects: Project[]
  tasks: Task[]
  habits: Habit[]
  projectsById: Map<ID, Project>
  tasksByGoalId: Map<ID, Task[]>
  habitsById: Map<ID, Habit>
  statsById: Map<ID, GoalStats>
  portfolioSummary: GoalsPortfolioSummary
}

const GOALS_DATA_ENTITIES = ['goal', 'project', 'task', 'habit', 'habitEntry'] as const

/**
 * High-performance, isolated reactive data hook for goals.
 *
 * Instead of loading the entire workspace snapshot (which queries 8 tables),
 * this hook queries the tables relevant to goals (goals, projects, tasks, habits).
 * It pre-indexes tasks, computes project progress for rollup in O(N),
 * and derives real-time portfolio summaries for top render speed.
 */
export function useGoalsData(workspaceId: ID): {
  loading: boolean
  data: GoalsData | null
} {
  const weekStartsOn = useSettings().planning.weekStartsOn
  const today = useCurrentDay()

  const raw = useReactiveQuery(
    async () => {
      if (!workspaceId) return null
      const [goals, projects, tasks, habits, habitEntries] = await Promise.all([
        goalRepo.list(workspaceId),
        projectRepo.list(workspaceId),
        taskRepo.allForWorkspace(workspaceId),
        habitRepo.list(workspaceId, false),
        habitRepo.entries(workspaceId),
      ])

      return {
        goals,
        projects,
        tasks,
        habits,
        habitEntries,
      }
    },
    [workspaceId],
    undefined,
    { entities: GOALS_DATA_ENTITIES, workspaceId },
  )

  const data = useMemo<GoalsData | null>(() => {
    if (!raw) return null
    const liveNow = new Date()
    const now =
      liveNow.getFullYear() === fromDayKey(today).getFullYear() &&
      liveNow.getMonth() === fromDayKey(today).getMonth() &&
      liveNow.getDate() === fromDayKey(today).getDate()
        ? liveNow
        : fromDayKey(today)

    // 1. Group tasks by projectId for project progress derivation
    const tasksByProjectId = new Map<ID, Task[]>()
    // 2. Group tasks by goalId
    const tasksByGoalId = new Map<ID, Task[]>()

    for (const task of raw.tasks) {
      if (task.projectId && !task.archived) {
        let pList = tasksByProjectId.get(task.projectId)
        if (!pList) {
          pList = []
          tasksByProjectId.set(task.projectId, pList)
        }
        pList.push(task)
      }

      if (task.goalId && !task.archived) {
        let gList = tasksByGoalId.get(task.goalId)
        if (!gList) {
          gList = []
          tasksByGoalId.set(task.goalId, gList)
        }
        gList.push(task)
      }
    }

    // 3. Precompute project progress in O(Projects)
    const projectProgressById = new Map<ID, number>()
    const projectsById = new Map<ID, Project>()
    for (const project of raw.projects) {
      projectsById.set(project.id, project)
      const pTasks = tasksByProjectId.get(project.id) ?? []
      const pStats = projectStats(project, pTasks, 0, now)
      projectProgressById.set(project.id, pStats.progress)
    }

    // 3b. Precompute habit consistency in O(Habits + Entries)
    const entriesByHabitId = new Map<ID, HabitEntry[]>()
    for (const entry of raw.habitEntries) {
      let list = entriesByHabitId.get(entry.habitId)
      if (!list) {
        list = []
        entriesByHabitId.set(entry.habitId, list)
      }
      list.push(entry)
    }

    const habitsById = new Map<ID, Habit>()
    const habitConsistencyById = new Map<ID, number>()
    for (const habit of raw.habits) {
      habitsById.set(habit.id, habit)
      const hEntries = entriesByHabitId.get(habit.id) ?? []
      habitConsistencyById.set(
        habit.id,
        habitStreak(habit, hEntries, now, weekStartsOn).consistency,
      )
    }

    // 4. Derive stats and portfolio rollup per goal in O(Goals)
    const statsById = new Map<ID, GoalStats>()
    let onTrack = 0
    let offTrack = 0
    let totalProgress = 0
    let totalMilestones = 0
    let completedMilestones = 0
    let totalTasks = 0
    let completedTasks = 0

    for (const goal of raw.goals) {
      const stats = goalStats(
        goal,
        raw.projects,
        raw.tasks,
        projectProgressById,
        now,
        habitConsistencyById,
      )
      statsById.set(goal.id, stats)

      totalMilestones += stats.totalMilestones
      completedMilestones += stats.completedMilestones
      totalTasks += stats.linkedTasks
      completedTasks += stats.completedLinkedTasks

      if (goal.status === 'active') {
        if (stats.onTrack) onTrack++
        else offTrack++
        totalProgress += stats.progress
      }
    }

    const activeCount = raw.goals.filter((g) => g.status === 'active').length
    const achievedCount = raw.goals.filter((g) => g.status === 'achieved').length

    return {
      goals: raw.goals,
      projects: raw.projects,
      tasks: raw.tasks,
      habits: raw.habits,
      projectsById,
      tasksByGoalId,
      habitsById,
      statsById,
      portfolioSummary: {
        total: raw.goals.length,
        active: activeCount,
        achieved: achievedCount,
        onTrack,
        offTrack,
        avgProgress: activeCount > 0 ? Math.round(totalProgress / activeCount) : 0,
        totalMilestones,
        completedMilestones,
        totalTasks,
        completedTasks,
      },
    }
  }, [raw, weekStartsOn, today])

  return {
    loading: raw === undefined,
    data,
  }
}

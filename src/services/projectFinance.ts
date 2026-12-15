import { differenceInCalendarDays } from 'date-fns'
import type { Project, ProjectExpense, ProjectInstallment, TimeEntry } from '@/types'

export const UPCOMING_INSTALLMENT_WINDOW_DAYS = 7

export interface ContractMismatchInfo {
  hasMismatch: boolean
  difference: number
  absDifference: number
  totalInstallmentsAmount: number
  contractAmount: number | null
}

export interface ProjectFinanceSummary {
  contractAmount: number | null
  receivedAmount: number
  pendingAmount: number
  totalInstallmentsAmount: number
  remainingAmount: number
  surplusAmount: number
  totalExpenses: number
  netProfit: number
  projectedProfit: number | null
  contractMismatch: ContractMismatchInfo
}

/**
 * Pure finance summary for a single project (all amounts in integer Toman).
 */
export function computeProjectFinanceSummary(
  project: Pick<Project, 'contractAmount'>,
  installments: readonly ProjectInstallment[],
  expenses: readonly ProjectExpense[],
): ProjectFinanceSummary {
  const contractAmount =
    project.contractAmount !== undefined && project.contractAmount !== null
      ? project.contractAmount
      : null

  let receivedAmount = 0
  let pendingAmount = 0
  let totalInstallmentsAmount = 0

  for (const inst of installments) {
    const amt = Math.max(0, Math.round(Number(inst.amount || 0)))
    totalInstallmentsAmount += amt
    if (inst.status === 'received') {
      receivedAmount += amt
    } else {
      pendingAmount += amt
    }
  }

  let totalExpenses = 0
  for (const exp of expenses) {
    totalExpenses += Math.max(0, Math.round(Number(exp.amount || 0)))
  }

  const remainingAmount =
    contractAmount !== null ? Math.max(0, contractAmount - receivedAmount) : 0
  const surplusAmount =
    contractAmount !== null && receivedAmount > contractAmount ? receivedAmount - contractAmount : 0
  const netProfit = receivedAmount - totalExpenses
  const projectedProfit = contractAmount !== null ? contractAmount - totalExpenses : null

  const hasMismatch =
    contractAmount !== null &&
    installments.length > 0 &&
    totalInstallmentsAmount !== contractAmount
  const difference = contractAmount !== null ? totalInstallmentsAmount - contractAmount : 0

  return {
    contractAmount,
    receivedAmount,
    pendingAmount,
    totalInstallmentsAmount,
    remainingAmount,
    surplusAmount,
    totalExpenses,
    netProfit,
    projectedProfit,
    contractMismatch: {
      hasMismatch,
      difference,
      absDifference: Math.abs(difference),
      totalInstallmentsAmount,
      contractAmount,
    },
  }
}

/**
 * Determine whether a pending installment is past its due calendar day.
 */
export function isInstallmentOverdue(
  installment: Pick<ProjectInstallment, 'status' | 'dueDate'>,
  now: Date = new Date(),
): boolean {
  if (installment.status !== 'pending' || !installment.dueDate) return false
  return differenceInCalendarDays(new Date(installment.dueDate), now) < 0
}

export interface WorkspaceInstallmentReminder {
  installment: ProjectInstallment
  project: Project
  diffDays: number
  isOverdue: boolean
}

export interface WorkspaceInstallmentsSummary {
  overdue: WorkspaceInstallmentReminder[]
  upcoming: WorkspaceInstallmentReminder[]
  all: WorkspaceInstallmentReminder[]
}

/**
 * Summarize pending installments for active finance-enabled projects:
 * - Overdue (`diffDays < 0`) are always included.
 * - Upcoming (`0 <= diffDays <= 7`) within the 7-day reminder window are included.
 */
export function summarizeWorkspaceInstallments(
  projects: readonly Project[],
  installments: readonly ProjectInstallment[],
  now: Date = new Date(),
): WorkspaceInstallmentsSummary {
  const activeFinanceProjects = new Map<string, Project>()
  for (const project of projects) {
    if (!project || !project.hasFinance) continue
    if (project.status === 'archived' || (project.status as string) === 'cancelled') continue
    activeFinanceProjects.set(project.id, project)
  }

  const overdue: WorkspaceInstallmentReminder[] = []
  const upcoming: WorkspaceInstallmentReminder[] = []

  for (const inst of installments) {
    if (!inst || inst.status !== 'pending' || !inst.dueDate) continue
    const project = activeFinanceProjects.get(inst.projectId)
    if (!project) continue

    const diffDays = differenceInCalendarDays(new Date(inst.dueDate), now)
    if (diffDays < 0) {
      overdue.push({ installment: inst, project, diffDays, isOverdue: true })
    } else if (diffDays <= UPCOMING_INSTALLMENT_WINDOW_DAYS) {
      upcoming.push({ installment: inst, project, diffDays, isOverdue: false })
    }
  }

  overdue.sort((a, b) => a.diffDays - b.diffDays || b.installment.amount - a.installment.amount)
  upcoming.sort((a, b) => a.diffDays - b.diffDays || b.installment.amount - a.installment.amount)

  return {
    overdue,
    upcoming,
    all: [...overdue, ...upcoming],
  }
}

/* ------------------------------------------- deduplicated time & hourly rate */

/**
 * Collect unique `TimeEntry` records belonging to a project: either tagged
 * directly with `entry.projectId === projectId` OR linked to any task in
 * `projectTaskIds`. Deduplicates by `entry.id` so moved tasks or dual-tagged
 * entries are never double-counted. Never sums from `focusSessions`.
 */
export function collectProjectTimeEntries(
  projectId: string,
  projectTaskIds: ReadonlySet<string> | readonly string[],
  workspaceTimeEntries: readonly TimeEntry[],
): TimeEntry[] {
  const taskIdSet =
    projectTaskIds instanceof Set ? projectTaskIds : new Set<string>(projectTaskIds)
  const seenIds = new Set<string>()
  const result: TimeEntry[] = []

  for (const entry of workspaceTimeEntries) {
    if (!entry || !entry.id || seenIds.has(entry.id)) continue
    const matchesProject =
      entry.projectId === projectId ||
      (entry.taskId != null && taskIdSet.has(entry.taskId))
    if (!matchesProject) continue
    seenIds.add(entry.id)
    result.push(entry)
  }

  return result
}

function resolveTimeEntryMinutes(entry: TimeEntry): number {
  if (typeof entry.duration === 'number' && Number.isFinite(entry.duration)) {
    return Math.max(0, Math.round(entry.duration))
  }
  if (entry.startTime && entry.endTime) {
    const ms = new Date(entry.endTime).getTime() - new Date(entry.startTime).getTime()
    if (Number.isFinite(ms)) {
      return Math.max(0, Math.round(ms / 60_000))
    }
  }
  return 0
}

/**
 * Sum total minutes across a list of `TimeEntry` records.
 */
export function sumTimeEntryMinutes(entries: readonly TimeEntry[]): number {
  let total = 0
  for (const entry of entries) {
    total += resolveTimeEntryMinutes(entry)
  }
  return total
}

/**
 * Compute deduplicated total actual minutes for a project from workspace time entries.
 */
export function calculateProjectActualMinutes(
  projectId: string,
  projectTaskIds: ReadonlySet<string> | readonly string[],
  workspaceTimeEntries: readonly TimeEntry[],
): number {
  const uniqueEntries = collectProjectTimeEntries(projectId, projectTaskIds, workspaceTimeEntries)
  return sumTimeEntryMinutes(uniqueEntries)
}

export type HourlyRateStatus = 'no_time' | 'too_short' | 'ready'

export interface ProjectHourlyRates {
  status: HourlyRateStatus
  actualMinutes: number
  actualHours: number
  grossHourlyRate: number | null
  netHourlyRate: number | null
}

export const MIN_HOURLY_RATE_MINUTES = 15

/**
 * Compute actual gross and net hourly rates (Toman/hour) from received payments,
 * expenses, and deduplicated actual minutes.
 */
export function calculateProjectHourlyRates(
  receivedAmount: number,
  totalExpenses: number,
  actualMinutes: number,
): ProjectHourlyRates {
  const mins = Number.isFinite(actualMinutes) ? Math.max(0, actualMinutes) : 0
  if (mins <= 0) {
    return {
      status: 'no_time',
      actualMinutes: 0,
      actualHours: 0,
      grossHourlyRate: null,
      netHourlyRate: null,
    }
  }
  const actualHours = mins / 60
  if (mins < MIN_HOURLY_RATE_MINUTES) {
    return {
      status: 'too_short',
      actualMinutes: mins,
      actualHours,
      grossHourlyRate: null,
      netHourlyRate: null,
    }
  }

  return {
    status: 'ready',
    actualMinutes: mins,
    actualHours,
    grossHourlyRate: Math.round(receivedAmount / actualHours),
    netHourlyRate: Math.round((receivedAmount - totalExpenses) / actualHours),
  }
}

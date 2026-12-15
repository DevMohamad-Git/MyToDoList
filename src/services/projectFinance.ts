import { differenceInCalendarDays } from 'date-fns'
import type { Project, ProjectExpense, ProjectInstallment } from '@/types'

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

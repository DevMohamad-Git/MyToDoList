import { apiDelete, apiGet, apiPatchOptional, apiPost } from '@/api/client'
import { db } from '@/database/db'
import { createProjectExpense, createProjectInstallment } from '@/database/factories'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import type {
  ExpenseCategory,
  ID,
  ISODateTime,
  InstallmentStatus,
  ProjectExpense,
  ProjectInstallment,
} from '@/types'
import { nowISO } from '@/utils/date'

function normalizeTomanInt(raw: number | undefined): number {
  const n = Math.round(Number(raw ?? 0))
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error('Amount must be a non-negative integer')
  }
  return n
}

export const projectFinanceRepo = {
  /* ----------------------------------------------------------- installments -- */

  async listInstallmentsForWorkspace(
    workspaceId: ID,
    filters?: { status?: InstallmentStatus; projectId?: ID },
  ): Promise<ProjectInstallment[]> {
    if (isServerStorage()) {
      const qs = new URLSearchParams()
      if (filters?.status) qs.set('status', filters.status)
      if (filters?.projectId) qs.set('projectId', filters.projectId)
      const qStr = qs.toString() ? `?${qs.toString()}` : ''
      const rows = await apiGet<ProjectInstallment[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/installments${qStr}`,
      )
      return rows.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
    }
    let rows = await db.projectInstallments.where('workspaceId').equals(workspaceId).toArray()
    if (filters?.status) rows = rows.filter((r) => r.status === filters.status)
    if (filters?.projectId) rows = rows.filter((r) => r.projectId === filters.projectId)
    return rows.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
  },

  async listInstallments(workspaceId: ID, projectId: ID): Promise<ProjectInstallment[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ProjectInstallment[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/installments`,
      )
      return rows.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
    }
    const rows = await db.projectInstallments
      .where('[workspaceId+projectId]')
      .equals([workspaceId, projectId])
      .toArray()
    return rows.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
  },

  async createInstallment(
    workspaceId: ID,
    projectId: ID,
    input: {
      id?: ID
      title: string
      amount: number
      dueDate?: ISODateTime | null
      status?: InstallmentStatus
      receivedAt?: ISODateTime | null
      milestoneId?: ID | null
      note?: string
      order?: number
    },
  ): Promise<ProjectInstallment> {
    const amount = normalizeTomanInt(input.amount)
    const status: InstallmentStatus = input.status === 'received' ? 'received' : 'pending'
    const receivedAt = status === 'received' ? (input.receivedAt ?? nowISO()) : (input.receivedAt ?? null)
    const record = createProjectInstallment(workspaceId, projectId, {
      ...input,
      title: input.title.trim(),
      amount,
      status,
      receivedAt,
      milestoneId: input.milestoneId ?? null,
      note: input.note ?? '',
    })

    if (isServerStorage()) {
      return apiPost<ProjectInstallment>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/installments`,
        record,
      )
    }

    await db.projectInstallments.add(record)
    await logActivity(
      workspaceId,
      record.status === 'received' ? 'installment_received' : 'installment_added',
      'project',
      projectId,
      `ثبت قسط «${record.title}» (${record.amount})`,
      { installmentId: record.id, amount: record.amount, status: record.status },
    )
    return record
  },

  async updateInstallment(
    id: ID,
    patch: Partial<Omit<ProjectInstallment, 'id' | 'workspaceId' | 'projectId' | 'createdAt'>>,
  ): Promise<ProjectInstallment | undefined> {
    const normalizedPatch = { ...patch }
    if (normalizedPatch.amount !== undefined) {
      normalizedPatch.amount = normalizeTomanInt(normalizedPatch.amount)
    }
    if (normalizedPatch.title !== undefined) {
      normalizedPatch.title = normalizedPatch.title.trim()
    }

    if (isServerStorage()) {
      return apiPatchOptional<ProjectInstallment>(
        `/api/installments/${encodeURIComponent(id)}`,
        normalizedPatch,
      )
    }

    const before = await db.projectInstallments.get(id)
    if (!before) return undefined
    const nextStatus = normalizedPatch.status ?? before.status
    let receivedAt =
      normalizedPatch.receivedAt !== undefined ? normalizedPatch.receivedAt : before.receivedAt
    if (nextStatus === 'received' && before.status !== 'received' && normalizedPatch.receivedAt === undefined) {
      receivedAt = nowISO()
    } else if (nextStatus === 'pending' && normalizedPatch.receivedAt === undefined) {
      receivedAt = null
    }

    const next: ProjectInstallment = {
      ...before,
      ...normalizedPatch,
      status: nextStatus,
      receivedAt,
      updatedAt: nowISO(),
    }
    await db.projectInstallments.put(next)
    const becomingReceived = before.status !== 'received' && next.status === 'received'
    await logActivity(
      next.workspaceId,
      becomingReceived ? 'installment_received' : 'project_updated',
      'project',
      next.projectId,
      becomingReceived
        ? `دریافت قسط «${next.title}» (${next.amount})`
        : `به‌روزرسانی قسط «${next.title}»`,
      { installmentId: id, amount: next.amount, status: next.status },
    )
    return next
  },

  async markInstallmentReceived(id: ID, receivedAt?: ISODateTime): Promise<ProjectInstallment | undefined> {
    return projectFinanceRepo.updateInstallment(id, {
      status: 'received',
      receivedAt: receivedAt ?? nowISO(),
    })
  },

  async markInstallmentPending(id: ID): Promise<ProjectInstallment | undefined> {
    return projectFinanceRepo.updateInstallment(id, {
      status: 'pending',
      receivedAt: null,
    })
  },

  async removeInstallment(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/installments/${encodeURIComponent(id)}`)
      return
    }
    const before = await db.projectInstallments.get(id)
    if (!before) return
    await db.projectInstallments.delete(id)
    await logActivity(
      before.workspaceId,
      'project_updated',
      'project',
      before.projectId,
      `حذف قسط «${before.title}»`,
      { installmentId: id },
    )
  },

  /* --------------------------------------------------------------- expenses -- */

  async listExpensesForWorkspace(workspaceId: ID): Promise<ProjectExpense[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ProjectExpense[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/expenses`,
      )
      return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    }
    const rows = await db.projectExpenses.where('workspaceId').equals(workspaceId).toArray()
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  },

  async listExpenses(workspaceId: ID, projectId: ID): Promise<ProjectExpense[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ProjectExpense[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/expenses`,
      )
      return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    }
    const rows = await db.projectExpenses
      .where('[workspaceId+projectId]')
      .equals([workspaceId, projectId])
      .toArray()
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  },

  async createExpense(
    workspaceId: ID,
    projectId: ID,
    input: {
      id?: ID
      amount: number
      date: ISODateTime
      description?: string
      category: ExpenseCategory
    },
  ): Promise<ProjectExpense> {
    const amount = normalizeTomanInt(input.amount)
    const record = createProjectExpense(workspaceId, projectId, {
      ...input,
      amount,
      description: input.description?.trim() ?? '',
    })

    if (isServerStorage()) {
      return apiPost<ProjectExpense>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/expenses`,
        record,
      )
    }

    await db.projectExpenses.add(record)
    await logActivity(
      workspaceId,
      'expense_added',
      'project',
      projectId,
      `ثبت هزینه «${record.description || record.category}» (${record.amount})`,
      { expenseId: record.id, amount: record.amount, category: record.category },
    )
    return record
  },

  async updateExpense(
    id: ID,
    patch: Partial<Omit<ProjectExpense, 'id' | 'workspaceId' | 'projectId' | 'createdAt'>>,
  ): Promise<ProjectExpense | undefined> {
    const normalizedPatch = { ...patch }
    if (normalizedPatch.amount !== undefined) {
      normalizedPatch.amount = normalizeTomanInt(normalizedPatch.amount)
    }
    if (normalizedPatch.description !== undefined) {
      normalizedPatch.description = normalizedPatch.description.trim()
    }

    if (isServerStorage()) {
      return apiPatchOptional<ProjectExpense>(`/api/expenses/${encodeURIComponent(id)}`, normalizedPatch)
    }

    const before = await db.projectExpenses.get(id)
    if (!before) return undefined
    const next: ProjectExpense = {
      ...before,
      ...normalizedPatch,
      updatedAt: nowISO(),
    }
    await db.projectExpenses.put(next)
    await logActivity(
      next.workspaceId,
      'project_updated',
      'project',
      next.projectId,
      `به‌روزرسانی هزینه «${next.description || next.category}»`,
      { expenseId: id, amount: next.amount },
    )
    return next
  },

  async removeExpense(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/expenses/${encodeURIComponent(id)}`)
      return
    }
    const before = await db.projectExpenses.get(id)
    if (!before) return
    await db.projectExpenses.delete(id)
    await logActivity(
      before.workspaceId,
      'project_updated',
      'project',
      before.projectId,
      `حذف هزینه «${before.description || before.category}»`,
      { expenseId: id },
    )
  },
}

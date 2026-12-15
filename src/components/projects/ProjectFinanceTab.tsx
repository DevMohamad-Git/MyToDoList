import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle,
  Clock,
  CurrencyDollar,
  Flag,
  PencilSimple,
  Plus,
  Receipt,
  Trash,
  Warning,
} from '@phosphor-icons/react'
import { differenceInCalendarDays } from 'date-fns'
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DEFAULT_TOMAN_QUICK_AMOUNTS,
  EmptyState,
  Field,
  IconButton,
  Input,
  JalaliDatePicker,
  LoadingState,
  Modal,
  Select,
  StatTile,
  TomanInput,
  toast,
} from '@/components/ui'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { expenseCategoryLabel, useI18n, useT } from '@/i18n'
import {
  calculateProjectActualMinutes,
  calculateProjectHourlyRates,
  computeProjectFinanceSummary,
  isInstallmentOverdue,
} from '@/services/projectFinance'
import { projectFinanceRepo } from '@/storage/projectFinanceRepo'
import { projectRepo } from '@/storage/projectRepo'
import { taskRepo } from '@/storage/taskRepo'
import { timeRepo } from '@/storage/timeRepo'
import {
  EXPENSE_CATEGORIES,
  INSTALLMENT_STATUSES,
  type ExpenseCategory,
  type InstallmentStatus,
  type Milestone,
  type Project,
  type ProjectExpense,
  type ProjectInstallment,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatToman, parseTomanInt } from '@/utils/currency'
import { formatDate, fromDateInput, toDayKey, toPersianDigits, todayKey } from '@/utils/date'

const FINANCE_ENTITIES = ['projectInstallment', 'projectExpense'] as const

function safeToDayKey(value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback
  try {
    const key = toDayKey(value)
    return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : fallback
  } catch {
    return fallback
  }
}

export function ProjectFinanceTab({
  project,
  actualMinutes,
}: {
  project: Project
  actualMinutes?: number
}) {
  const t = useT()
  const language = useI18n((s) => s.language)

  const formatNum = (n: number | string) =>
    language === 'fa' ? toPersianDigits(n) : String(n)

  const financeData = useReactiveQuery(
    async () => {
      const [installments, expenses] = await Promise.all([
        projectFinanceRepo.listInstallments(project.workspaceId, project.id),
        projectFinanceRepo.listExpenses(project.workspaceId, project.id),
      ])
      return { installments, expenses }
    },
    [project.workspaceId, project.id],
    undefined,
    { entities: FINANCE_ENTITIES, workspaceId: project.workspaceId },
  )

  const [contractModalOpen, setContractModalOpen] = useState(false)
  const [contractInput, setContractInput] = useState('')
  const [contractBusy, setContractBusy] = useState(false)

  const [instModalOpen, setInstModalOpen] = useState(false)
  const [editingInst, setEditingInst] = useState<ProjectInstallment | null>(null)
  const [deletingInst, setDeletingInst] = useState<ProjectInstallment | null>(null)

  const [expModalOpen, setExpModalOpen] = useState(false)
  const [editingExp, setEditingExp] = useState<ProjectExpense | null>(null)
  const [deletingExp, setDeletingExp] = useState<ProjectExpense | null>(null)

  const installments = useMemo(() => financeData?.installments ?? [], [financeData])
  const expenses = useMemo(() => financeData?.expenses ?? [], [financeData])

  const summary = useMemo(
    () => computeProjectFinanceSummary(project, installments, expenses),
    [project, installments, expenses],
  )

  const fallbackMinutes = useReactiveQuery(
    async () => {
      if (actualMinutes !== undefined) return actualMinutes
      const [tasks, workspaceTime] = await Promise.all([
        taskRepo.byProject(project.workspaceId, project.id),
        timeRepo.forWorkspace(project.workspaceId),
      ])
      return calculateProjectActualMinutes(
        project.id,
        tasks.map((task) => task.id),
        workspaceTime,
      )
    },
    [project.workspaceId, project.id, actualMinutes],
    actualMinutes ?? 0,
    { entities: ['timeEntry', 'task'], workspaceId: project.workspaceId },
  )
  const effectiveMinutes = actualMinutes !== undefined ? actualMinutes : (fallbackMinutes ?? 0)
  const hourlyRates = useMemo(
    () => calculateProjectHourlyRates(summary.receivedAmount, summary.totalExpenses, effectiveMinutes),
    [summary.receivedAmount, summary.totalExpenses, effectiveMinutes],
  )

  const milestonesMap = useMemo(() => {
    const map = new Map<string, Milestone>()
    for (const m of project.milestones ?? []) {
      map.set(m.id, m)
    }
    return map
  }, [project.milestones])

  function openContractModal() {
    setContractInput(
      project.contractAmount != null ? project.contractAmount.toLocaleString('en-US') : '',
    )
    setContractModalOpen(true)
  }

  async function saveContractAmount(nextAmount: number | null) {
    setContractBusy(true)
    try {
      await projectRepo.update(project.id, { contractAmount: nextAmount })
      toast.success(t('projectFinanceContractSaved'))
      setContractModalOpen(false)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setContractBusy(false)
    }
  }

  function handleSaveContractSubmit() {
    if (!contractInput.trim()) {
      void saveContractAmount(null)
      return
    }
    const parsed = parseTomanInt(contractInput)
    if (parsed === null) {
      toast.error(t('projectFinanceInvalidAmount'))
      return
    }
    void saveContractAmount(parsed)
  }

  async function toggleInstallmentReceived(inst: ProjectInstallment) {
    try {
      if (inst.status === 'received') {
        await projectFinanceRepo.markInstallmentPending(inst.id)
      } else {
        await projectFinanceRepo.markInstallmentReceived(inst.id)
      }
      toast.success(t('projectFinanceSavedToast'))
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function confirmDeleteInstallment() {
    if (!deletingInst) return
    try {
      await projectFinanceRepo.removeInstallment(deletingInst.id)
      toast.success(t('projectFinanceDeletedToast'))
      setDeletingInst(null)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function confirmDeleteExpense() {
    if (!deletingExp) return
    try {
      await projectFinanceRepo.removeExpense(deletingExp.id)
      toast.success(t('projectFinanceDeletedToast'))
      setDeletingExp(null)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const closeContractModal = useCallback(() => {
    if (!contractBusy) setContractModalOpen(false)
  }, [contractBusy])

  const closeInstModal = useCallback(() => setInstModalOpen(false), [])
  const closeExpModal = useCallback(() => setExpModalOpen(false), [])

  if (financeData === undefined) {
    return <LoadingState label={t('projectDetailLoading')} />
  }

  const now = new Date()

  return (
    <div className="space-y-4">
      {/* Contract Amount Card */}
      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
              <CurrencyDollar className="size-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{t('projectFinanceContractTitle')}</div>
              <div className="mt-0.5 text-base font-bold tabular-nums" dir="ltr">
                {summary.contractAmount != null
                  ? formatToman(summary.contractAmount, { withUnit: true })
                  : t('projectFinanceContractUnset')}
              </div>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={openContractModal}>
            <PencilSimple className="size-3.5" />
            {summary.contractAmount != null
              ? t('projectFinanceContractEdit')
              : t('projectFinanceContractSet')}
          </Button>
        </CardBody>
      </Card>

      {/* 5 Summary StatTiles */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatTile
          label={t('projectFinanceStatContract')}
          value={
            <span dir="ltr">
              {summary.contractAmount != null
                ? formatToman(summary.contractAmount, { withUnit: true })
                : '—'}
            </span>
          }
        />
        <StatTile
          label={t('projectFinanceStatReceived')}
          value={<span dir="ltr">{formatToman(summary.receivedAmount, { withUnit: true })}</span>}
          tone="accent"
        />
        <StatTile
          label={t('projectFinanceStatRemaining')}
          value={
            <span dir="ltr">
              {summary.contractAmount != null
                ? formatToman(summary.remainingAmount, { withUnit: true })
                : '—'}
            </span>
          }
          hint={
            summary.surplusAmount > 0
              ? t('projectFinanceStatSurplusHint', {
                  amount: formatToman(summary.surplusAmount, { withUnit: true }),
                })
              : undefined
          }
        />
        <StatTile
          label={t('projectFinanceStatExpenses')}
          value={<span dir="ltr">{formatToman(summary.totalExpenses, { withUnit: true })}</span>}
        />
        <StatTile
          label={t('projectFinanceStatNetProfit')}
          value={<span dir="ltr">{formatToman(summary.netProfit, { withUnit: true })}</span>}
          tone={summary.netProfit < 0 ? 'danger' : summary.netProfit > 0 ? 'accent' : 'default'}
          hint={
            summary.projectedProfit != null
              ? t('projectFinanceStatProjectedProfitHint', {
                  amount: formatToman(summary.projectedProfit, { withUnit: true }),
                })
              : undefined
          }
        />
      </div>

      {/* Actual Hourly Rate Block */}
      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
              <Clock className="size-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-muted-foreground">
                {t('projectFinanceHourlyRateTitle')}
              </div>
              {hourlyRates.status === 'ready' &&
              hourlyRates.grossHourlyRate !== null &&
              hourlyRates.netHourlyRate !== null ? (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xs text-muted-foreground">
                        {t('projectFinanceGrossHourlyRate')}:
                      </span>
                      <span className="text-base font-bold text-foreground tabular-nums" dir="ltr">
                        {t('projectFinanceHourlyRateUnit', {
                          amount: formatToman(hourlyRates.grossHourlyRate, { withUnit: true }),
                        })}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xs text-muted-foreground">
                        {t('projectFinanceNetHourlyRate')}:
                      </span>
                      <span
                        className={cn(
                          'text-sm font-semibold tabular-nums',
                          hourlyRates.netHourlyRate < 0
                            ? 'text-rose-500'
                            : hourlyRates.netHourlyRate > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-foreground',
                        )}
                        dir="ltr"
                      >
                        {t('projectFinanceHourlyRateUnit', {
                          amount: formatToman(hourlyRates.netHourlyRate, { withUnit: true }),
                        })}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t('projectFinanceHourlyRateHint')}
                  </p>
                </>
              ) : hourlyRates.status === 'too_short' ? (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {t('projectFinanceHourlyRateTooShort')}
                </p>
              ) : (
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-base font-bold text-muted-foreground">—</span>
                  <span className="text-xs text-muted-foreground">
                    {t('projectFinanceHourlyRateNoTime')}
                  </span>
                </div>
              )}
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Non-blocking Contract vs Installments Mismatch Warning */}
      {summary.contractMismatch.hasMismatch ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <Warning className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{t('projectFinanceMismatchTitle')}</div>
            <div className="mt-0.5 opacity-90">
              {t('projectFinanceMismatchDesc', {
                diff: formatToman(summary.contractMismatch.absDifference, { withUnit: true }),
                detail:
                  summary.contractMismatch.difference > 0
                    ? t('projectFinanceMismatchOver', {
                        diff: formatToman(summary.contractMismatch.absDifference, { withUnit: true }),
                      })
                    : t('projectFinanceMismatchUnder', {
                        diff: formatToman(summary.contractMismatch.absDifference, { withUnit: true }),
                      }),
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Installments + Expenses Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Installments */}
        <Card>
          <CardHeader
            title={t('projectFinanceInstallmentsTitle')}
            description={t('projectFinanceInstallmentsSubtitle')}
            icon={<CurrencyDollar className="size-4" />}
            actions={
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingInst(null)
                  setInstModalOpen(true)
                }}
              >
                <Plus className="size-3.5" />
                {t('projectFinanceInstallmentAdd')}
              </Button>
            }
          />
          {installments.length === 0 ? (
            <CardBody>
              <EmptyState
                icon={<CurrencyDollar className="size-6" />}
                title={t('projectFinanceInstallmentsEmpty')}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingInst(null)
                      setInstModalOpen(true)
                    }}
                  >
                    <Plus className="size-3.5" />
                    {t('projectFinanceInstallmentAdd')}
                  </Button>
                }
              />
            </CardBody>
          ) : (
            <div className="divide-y divide-border">
              {installments.map((inst) => {
                const overdue = isInstallmentOverdue(inst, now)
                const overdueDays =
                  overdue && inst.dueDate
                    ? Math.abs(differenceInCalendarDays(new Date(inst.dueDate), now))
                    : 0
                const linkedMilestone = inst.milestoneId ? milestonesMap.get(inst.milestoneId) : undefined

                return (
                  <div
                    key={inst.id}
                    className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-foreground">{inst.title}</span>
                        <Badge
                          className={
                            inst.status === 'received'
                              ? 'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'border-border/70 bg-muted/65 text-muted-foreground'
                          }
                        >
                          {inst.status === 'received'
                            ? t('projectFinanceInstallmentStatusReceived')
                            : t('projectFinanceInstallmentStatusPending')}
                        </Badge>
                        {overdue ? (
                          <Badge className="border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300">
                            {t('projectFinanceInstallmentOverdueBadge', { n: formatNum(overdueDays) })}
                          </Badge>
                        ) : null}
                        {linkedMilestone ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {linkedMilestone.completed ? (
                              <CheckCircle className="size-3 text-emerald-500" />
                            ) : (
                              <Flag className="size-3 text-accent" />
                            )}
                            <span className="max-w-[120px] truncate">{linkedMilestone.title}</span>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-mono font-semibold text-foreground tabular-nums" dir="ltr">
                          {formatToman(inst.amount, { withUnit: true })}
                        </span>
                        {inst.dueDate ? (
                          <span>
                            · {t('projectFinanceInstallmentDueDate')}: {formatDate(inst.dueDate)}
                          </span>
                        ) : null}
                        {inst.status === 'received' && inst.receivedAt ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            · {t('projectFinanceInstallmentReceivedAt')}: {formatDate(inst.receivedAt)}
                          </span>
                        ) : null}
                      </div>
                      {inst.note ? (
                        <p className="text-xs text-muted-foreground">{inst.note}</p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant={inst.status === 'received' ? 'ghost' : 'secondary'}
                        size="sm"
                        onClick={() => void toggleInstallmentReceived(inst)}
                      >
                        {inst.status === 'received'
                          ? t('projectFinanceInstallmentMarkPending')
                          : t('projectFinanceInstallmentMarkReceived')}
                      </Button>
                      <IconButton
                        label={t('projectFinanceInstallmentEdit')}
                        onClick={() => {
                          setEditingInst(inst)
                          setInstModalOpen(true)
                        }}
                      >
                        <PencilSimple className="size-3.5" />
                      </IconButton>
                      <IconButton
                        label={t('cDelete')}
                        onClick={() => setDeletingInst(inst)}
                      >
                        <Trash className="size-3.5 text-rose-400" />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>

        {/* Expenses */}
        <Card>
          <CardHeader
            title={t('projectFinanceExpensesTitle')}
            description={t('projectFinanceExpensesSubtitle')}
            icon={<Receipt className="size-4" />}
            actions={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingExp(null)
                  setExpModalOpen(true)
                }}
              >
                <Plus className="size-3.5" />
                {t('projectFinanceExpenseAdd')}
              </Button>
            }
          />
          {expenses.length === 0 ? (
            <CardBody>
              <EmptyState
                icon={<Receipt className="size-6" />}
                title={t('projectFinanceExpensesEmpty')}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingExp(null)
                      setExpModalOpen(true)
                    }}
                  >
                    <Plus className="size-3.5" />
                    {t('projectFinanceExpenseAdd')}
                  </Button>
                }
              />
            </CardBody>
          ) : (
            <div className="divide-y divide-border">
              {expenses.map((exp) => (
                <div
                  key={exp.id}
                  className="flex items-center justify-between gap-2.5 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="border-border/70 bg-muted/60 text-foreground">
                        {expenseCategoryLabel(exp.category)}
                      </Badge>
                      <span className="truncate text-sm font-medium text-foreground">
                        {exp.description || expenseCategoryLabel(exp.category)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono font-semibold text-foreground tabular-nums" dir="ltr">
                        {formatToman(exp.amount, { withUnit: true })}
                      </span>
                      <span>· {formatDate(exp.date)}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      label={t('projectFinanceExpenseEdit')}
                      onClick={() => {
                        setEditingExp(exp)
                        setExpModalOpen(true)
                      }}
                    >
                      <PencilSimple className="size-3.5" />
                    </IconButton>
                    <IconButton
                      label={t('cDelete')}
                      onClick={() => setDeletingExp(exp)}
                    >
                      <Trash className="size-3.5 text-rose-400" />
                    </IconButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Contract Amount Modal */}
      <Modal
        open={contractModalOpen}
        onClose={closeContractModal}
        title={t('projectFinanceContractTitle')}
        footer={
          <>
            {project.contractAmount != null ? (
              <Button
                variant="ghost"
                className="me-auto text-rose-400 hover:text-rose-300"
                disabled={contractBusy}
                onClick={() => void saveContractAmount(null)}
              >
                {t('projectFinanceContractClear')}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              disabled={contractBusy}
              onClick={() => setContractModalOpen(false)}
            >
              {t('cCancel')}
            </Button>
            <Button
              variant="primary"
              disabled={contractBusy}
              onClick={handleSaveContractSubmit}
            >
              {t('cSave')}
            </Button>
          </>
        }
      >
        <Field label={t('projectFinanceContractLabel')} htmlFor="pf-contract-amount">
          <TomanInput
            id="pf-contract-amount"
            autoFocus
            value={contractInput}
            onValueChange={setContractInput}
            quickAmounts={DEFAULT_TOMAN_QUICK_AMOUNTS}
            quickAmountMode="add"
            placeholder="0"
          />
        </Field>
      </Modal>

      {/* Installment Modal */}
      <InstallmentModal
        open={instModalOpen}
        onClose={closeInstModal}
        project={project}
        editing={editingInst}
      />

      {/* Expense Modal */}
      <ExpenseModal
        open={expModalOpen}
        onClose={closeExpModal}
        project={project}
        editing={editingExp}
      />

      {/* Delete Confirmations */}
      <ConfirmDialog
        open={deletingInst != null}
        onClose={() => setDeletingInst(null)}
        onConfirm={confirmDeleteInstallment}
        title={t('projectFinanceInstallmentDeleteTitle')}
        message={
          deletingInst
            ? t('projectFinanceInstallmentDeleteMsg', {
                title: deletingInst.title,
                amount: formatToman(deletingInst.amount, { withUnit: true }),
              })
            : null
        }
      />

      <ConfirmDialog
        open={deletingExp != null}
        onClose={() => setDeletingExp(null)}
        onConfirm={confirmDeleteExpense}
        title={t('projectFinanceExpenseDeleteTitle')}
        message={
          deletingExp
            ? t('projectFinanceExpenseDeleteMsg', {
                amount: formatToman(deletingExp.amount, { withUnit: true }),
              })
            : null
        }
      />
    </div>
  )
}

function InstallmentModal({
  open,
  onClose,
  project,
  editing,
}: {
  open: boolean
  onClose: () => void
  project: Project
  editing: ProjectInstallment | null
}) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [status, setStatus] = useState<InstallmentStatus>('pending')
  const [receivedAt, setReceivedAt] = useState('')
  const [milestoneId, setMilestoneId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  // Reset form state whenever opened for create vs edit
  useEffect(() => {
    if (!open) return
    if (editing) {
      setTitle(editing.title)
      setAmount(editing.amount.toLocaleString('en-US'))
      setDueDate(safeToDayKey(editing.dueDate))
      setStatus(editing.status)
      setReceivedAt(safeToDayKey(editing.receivedAt, todayKey()))
      setMilestoneId(editing.milestoneId ?? '')
      setNote(editing.note ?? '')
    } else {
      setTitle('')
      setAmount('')
      setDueDate('')
      setStatus('pending')
      setReceivedAt(todayKey())
      setMilestoneId('')
      setNote('')
    }
  }, [open, editing])

  const handleClose = useCallback(() => {
    if (!busy) onClose()
  }, [busy, onClose])

  function handleStatusChange(nextStatus: InstallmentStatus) {
    setStatus(nextStatus)
    if (nextStatus === 'received' && !receivedAt) {
      setReceivedAt(todayKey())
    }
  }

  async function submit() {
    if (!title.trim()) return
    const parsedAmount = parseTomanInt(amount)
    if (parsedAmount === null) {
      toast.error(t('projectFinanceInvalidAmount'))
      return
    }
    setBusy(true)
    try {
      const payload = {
        title: title.trim(),
        amount: parsedAmount,
        dueDate: dueDate ? fromDateInput(dueDate) : null,
        status,
        receivedAt:
          status === 'received'
            ? receivedAt
              ? fromDateInput(receivedAt)
              : new Date().toISOString()
            : null,
        milestoneId: milestoneId || null,
        note: note.trim(),
      }
      if (editing) {
        await projectFinanceRepo.updateInstallment(editing.id, payload)
      } else {
        await projectFinanceRepo.createInstallment(project.workspaceId, project.id, payload)
      }
      toast.success(t('projectFinanceSavedToast'))
      onClose()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const milestones = Array.isArray(project.milestones) ? project.milestones : []

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={editing ? t('projectFinanceInstallmentEdit') : t('projectFinanceInstallmentAdd')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={handleClose}>
            {t('cCancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !title.trim() || !amount.trim()}
            onClick={() => void submit()}
          >
            {t('cSave')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('projectFinanceInstallmentTitleField')} required htmlFor="inst-title">
          <Input
            id="inst-title"
            autoFocus
            value={title}
            placeholder={t('projectFinanceInstallmentTitlePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>

        <Field label={t('projectFinanceInstallmentAmount')} required htmlFor="inst-amount">
          <TomanInput
            id="inst-amount"
            value={amount}
            onValueChange={setAmount}
            quickAmounts={DEFAULT_TOMAN_QUICK_AMOUNTS}
            quickAmountMode="add"
            placeholder="0"
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('projectFinanceInstallmentDueDate')}>
            <JalaliDatePicker value={dueDate} onChange={setDueDate} />
          </Field>
          <Field label={t('projectFinanceInstallmentStatus')} htmlFor="inst-status">
            <Select
              id="inst-status"
              value={status}
              onChange={(e) => handleStatusChange(e.target.value as InstallmentStatus)}
            >
              {INSTALLMENT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st === 'received'
                    ? t('projectFinanceInstallmentStatusReceived')
                    : t('projectFinanceInstallmentStatusPending')}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {status === 'received' ? (
          <Field label={t('projectFinanceInstallmentReceivedAt')}>
            <JalaliDatePicker value={receivedAt} onChange={setReceivedAt} />
          </Field>
        ) : null}

        {milestones.length > 0 ? (
          <Field label={t('projectFinanceInstallmentMilestone')} htmlFor="inst-milestone">
            <Select
              id="inst-milestone"
              value={milestoneId}
              onChange={(e) => setMilestoneId(e.target.value)}
            >
              <option value="">{t('projectFinanceInstallmentMilestoneNone')}</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <Field label={t('projectFinanceInstallmentNote')} htmlFor="inst-note">
          <Input
            id="inst-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={cn('text-xs')}
          />
        </Field>
      </div>
    </Modal>
  )
}

function ExpenseModal({
  open,
  onClose,
  project,
  editing,
}: {
  open: boolean
  onClose: () => void
  project: Project
  editing: ProjectExpense | null
}) {
  const t = useT()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayKey())
  const [category, setCategory] = useState<ExpenseCategory>('commute_misc')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    if (editing) {
      setAmount(editing.amount.toLocaleString('en-US'))
      setDate(safeToDayKey(editing.date, todayKey()))
      setCategory(editing.category)
      setDescription(editing.description ?? '')
    } else {
      setAmount('')
      setDate(todayKey())
      setCategory('commute_misc')
      setDescription('')
    }
  }, [open, editing])

  const handleClose = useCallback(() => {
    if (!busy) onClose()
  }, [busy, onClose])

  async function submit() {
    const parsedAmount = parseTomanInt(amount)
    if (parsedAmount === null) {
      toast.error(t('projectFinanceInvalidAmount'))
      return
    }
    setBusy(true)
    try {
      const payload = {
        amount: parsedAmount,
        date: (date ? fromDateInput(date) : null) ?? new Date().toISOString(),
        category,
        description: description.trim(),
      }
      if (editing) {
        await projectFinanceRepo.updateExpense(editing.id, payload)
      } else {
        await projectFinanceRepo.createExpense(project.workspaceId, project.id, payload)
      }
      toast.success(t('projectFinanceSavedToast'))
      onClose()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={editing ? t('projectFinanceExpenseEdit') : t('projectFinanceExpenseAdd')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={handleClose}>
            {t('cCancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !amount.trim()}
            onClick={() => void submit()}
          >
            {t('cSave')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('projectFinanceExpenseAmount')} required htmlFor="exp-amount">
          <TomanInput
            id="exp-amount"
            autoFocus
            value={amount}
            onValueChange={setAmount}
            placeholder="0"
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('projectFinanceExpenseCategory')} htmlFor="exp-category">
            <Select
              id="exp-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {expenseCategoryLabel(cat)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('projectFinanceExpenseDate')}>
            <JalaliDatePicker value={date} onChange={setDate} />
          </Field>
        </div>

        <Field label={t('projectFinanceExpenseDesc')} htmlFor="exp-desc">
          <Input
            id="exp-desc"
            value={description}
            placeholder={t('projectFinanceExpenseDescPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays, subDays } from 'date-fns'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const store: Record<string, string> = {}
const mockStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = String(value)
  },
  removeItem: (key: string) => {
    delete store[key]
  },
  clear: () => {
    for (const k of Object.keys(store)) delete store[k]
  },
  get length() {
    return Object.keys(store).length
  },
  key: (index: number) => Object.keys(store)[index] ?? null,
}

Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true, writable: true })
Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true, writable: true })

describe('Project Hub Stage 2: finance tab, contract mismatch, 7-day reminders, export/import, and delete', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let projectFinanceRepo: typeof import('@/storage/projectFinanceRepo').projectFinanceRepo
  let financeSvc: typeof import('@/services/projectFinance')
  let importExport: typeof import('@/services/importExport')
  let buildRecommendations: typeof import('@/services/recommendations').buildRecommendations
  let loadSnapshot: typeof import('@/services/analytics').loadSnapshot
  let ProjectFinanceTab: typeof import('@/components/projects/ProjectFinanceTab').ProjectFinanceTab
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let DashboardInstallmentsCard: typeof import('@/components/projects/DashboardInstallmentsCard').DashboardInstallmentsCard
  let DeleteProjectDialog: typeof import('@/components/projects/DeleteProjectDialog').DeleteProjectDialog
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ projectFinanceRepo } = await import('@/storage/projectFinanceRepo'))
    financeSvc = await import('@/services/projectFinance')
    importExport = await import('@/services/importExport')
    ;({ buildRecommendations } = await import('@/services/recommendations'))
    ;({ loadSnapshot } = await import('@/services/analytics'))
    ;({ ProjectFinanceTab } = await import('@/components/projects/ProjectFinanceTab'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
    ;({ DashboardInstallmentsCard } = await import('@/components/projects/DashboardInstallmentsCard'))
    ;({ DeleteProjectDialog } = await import('@/components/projects/DeleteProjectDialog'))
    ;({ Toaster } = await import('@/components/ui'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    useI18n.getState().setLanguage('fa')
    await Promise.all([
      db.workspaces.clear(),
      db.projects.clear(),
      db.projectInstallments.clear(),
      db.projectExpenses.clear(),
      db.tasks.clear(),
      db.attachments.clear(),
      db.blobs.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.goals.clear(),
      db.habits.clear(),
      db.habitEntries.clear(),
      db.dailyReviews.clear(),
      db.weeklyReviews.clear(),
      db.achievements.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = factories.createWorkspace({ id: 'ws_hub_s2', name: 'Hub S2 WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('computes finance summary, surplus, net profit, and contract mismatch accurately', () => {
    const project = factories.createProject('ws_hub_s2', {
      projectType: 'client',
      contractAmount: 50_000_000,
    })
    const installments = [
      factories.createProjectInstallment('ws_hub_s2', project.id, {
        title: 'Advance',
        amount: 20_000_000,
        status: 'received',
      }),
      factories.createProjectInstallment('ws_hub_s2', project.id, {
        title: 'Phase 2',
        amount: 25_000_000,
        status: 'pending',
      }),
    ]
    const expenses = [
      factories.createProjectExpense('ws_hub_s2', project.id, {
        amount: 5_000_000,
        category: 'server_domain',
      }),
    ]

    const summary = financeSvc.computeProjectFinanceSummary(project, installments, expenses)
    expect(summary.contractAmount).toBe(50_000_000)
    expect(summary.receivedAmount).toBe(20_000_000)
    expect(summary.remainingAmount).toBe(30_000_000)
    expect(summary.surplusAmount).toBe(0)
    expect(summary.totalExpenses).toBe(5_000_000)
    expect(summary.netProfit).toBe(15_000_000)
    expect(summary.projectedProfit).toBe(45_000_000)
    expect(summary.contractMismatch.hasMismatch).toBe(true)
    expect(summary.contractMismatch.difference).toBe(-5_000_000)
    expect(summary.contractMismatch.absDifference).toBe(5_000_000)

    // Matching total clears mismatch
    const matched = financeSvc.computeProjectFinanceSummary(
      project,
      [
        ...installments,
        factories.createProjectInstallment('ws_hub_s2', project.id, {
          title: 'Final',
          amount: 5_000_000,
          status: 'received',
        }),
      ],
      expenses,
    )
    expect(matched.contractMismatch.hasMismatch).toBe(false)

    // Surplus when received > contract
    const surplusSummary = financeSvc.computeProjectFinanceSummary(
      { contractAmount: 10_000_000 },
      [
        factories.createProjectInstallment('ws_hub_s2', project.id, {
          amount: 12_000_000,
          status: 'received',
        }),
      ],
      [],
    )
    expect(surplusSummary.remainingAmount).toBe(0)
    expect(surplusSummary.surplusAmount).toBe(2_000_000)
  })

  it('filters dashboard installment reminders strictly to overdue + next 7 days on active finance projects', () => {
    const now = new Date('2026-12-15T10:00:00.000Z')
    const activeClient = factories.createProject('ws_hub_s2', {
      id: 'p_active',
      name: 'Active Client',
      status: 'active',
      hasFinance: true,
    })
    const noFinance = factories.createProject('ws_hub_s2', {
      id: 'p_nofin',
      name: 'No Finance',
      status: 'active',
      hasFinance: false,
    })
    const archivedProj = factories.createProject('ws_hub_s2', {
      id: 'p_arch',
      name: 'Archived',
      status: 'archived',
      hasFinance: true,
    })

    const installments = [
      factories.createProjectInstallment('ws_hub_s2', activeClient.id, {
        id: 'i_overdue',
        title: 'Late 2d',
        dueDate: subDays(now, 2).toISOString(),
        status: 'pending',
      }),
      factories.createProjectInstallment('ws_hub_s2', activeClient.id, {
        id: 'i_day7',
        title: 'Day 7',
        dueDate: addDays(now, 7).toISOString(),
        status: 'pending',
      }),
      factories.createProjectInstallment('ws_hub_s2', activeClient.id, {
        id: 'i_day8',
        title: 'Day 8 (excluded)',
        dueDate: addDays(now, 8).toISOString(),
        status: 'pending',
      }),
      factories.createProjectInstallment('ws_hub_s2', activeClient.id, {
        id: 'i_received',
        title: 'Already Received',
        dueDate: subDays(now, 1).toISOString(),
        status: 'received',
      }),
      factories.createProjectInstallment('ws_hub_s2', noFinance.id, {
        id: 'i_nofin',
        title: 'Hidden finance',
        dueDate: addDays(now, 1).toISOString(),
        status: 'pending',
      }),
      factories.createProjectInstallment('ws_hub_s2', archivedProj.id, {
        id: 'i_arch',
        title: 'Archived finance',
        dueDate: addDays(now, 1).toISOString(),
        status: 'pending',
      }),
    ]

    const res = financeSvc.summarizeWorkspaceInstallments(
      [activeClient, noFinance, archivedProj],
      installments,
      now,
    )
    expect(res.overdue.map((x) => x.installment.id)).toEqual(['i_overdue'])
    expect(res.upcoming.map((x) => x.installment.id)).toEqual(['i_day7'])
    expect(res.all).toHaveLength(2)
  })

  it('renders ProjectFinanceTab with mismatch warning, one-click receive, expense CRUD, and DashboardInstallmentsCard link', async () => {
    const project = await projectRepo.create('ws_hub_s2', {
      name: 'Client App',
      projectType: 'client',
      hasFinance: true,
      contractAmount: 50_000_000,
    })

    const now = new Date()
    await projectFinanceRepo.createInstallment('ws_hub_s2', project.id, {
      title: 'قسط اول',
      amount: 20_000_000,
      dueDate: subDays(now, 1).toISOString(),
      status: 'pending',
    })
    await projectFinanceRepo.createInstallment('ws_hub_s2', project.id, {
      title: 'قسط دوم',
      amount: 10_000_000,
      dueDate: addDays(now, 3).toISOString(),
      status: 'pending',
    })
    await projectFinanceRepo.createExpense('ws_hub_s2', project.id, {
      amount: 2_000_000,
      date: now.toISOString(),
      description: 'خرید دامنه',
      category: 'server_domain',
    })

    const { unmount } = render(
      <MemoryRouter>
        <ProjectFinanceTab project={project} />
        <Toaster />
      </MemoryRouter>,
    )

    // Mismatch warning appears because 30M != 50M
    expect(await screen.findByText(t('projectFinanceMismatchTitle'))).toBeInTheDocument()
    expect(screen.getByText('قسط اول')).toBeInTheDocument()
    expect(screen.getByText('خرید دامنه')).toBeInTheDocument()

    // One-click receive on first installment
    const receiveButtons = screen.getAllByRole('button', {
      name: t('projectFinanceInstallmentMarkReceived'),
    })
    fireEvent.click(receiveButtons[0])

    await waitFor(async () => {
      const list = await projectFinanceRepo.listInstallments('ws_hub_s2', project.id)
      const received = list.find((i) => i.title === 'قسط اول')
      expect(received?.status).toBe('received')
      expect(received?.receivedAt).toBeTruthy()
    })

    unmount()

    // DashboardInstallmentsCard shows only remaining pending installment (قسط دوم) and links to ?tab=finance
    const allInstallments = await projectFinanceRepo.listInstallmentsForWorkspace('ws_hub_s2')
    const { container } = render(
      <MemoryRouter>
        <DashboardInstallmentsCard projects={[project]} installments={allInstallments} now={now} />
      </MemoryRouter>,
    )

    expect(screen.getByText(t('dashInstallmentsTitle'))).toBeInTheDocument()
    expect(screen.getByText(/قسط دوم/)).toBeInTheDocument()
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe(`/projects/${project.id}?tab=finance`)

    // Recommendations include the upcoming installment
    const ws = (await db.workspaces.get('ws_hub_s2'))!
    const snapshot = await loadSnapshot(ws)
    const recs = buildRecommendations(snapshot, now)
    expect(recs.some((r) => r.id.startsWith('installment_upcoming_'))).toBe(true)
  })

  it('exports & imports installments/expenses with milestoneId remapping and deletes finance data atomically with DeleteProjectDialog', async () => {
    const project = await projectRepo.create('ws_hub_s2', {
      name: 'Remap Project',
      projectType: 'client',
      hasFinance: true,
      contractAmount: 30_000_000,
      milestones: [
        { id: 'old_ms_1', title: 'MVP', completed: false, dueDate: null, completedAt: null, order: 0 },
      ],
    })
    await projectFinanceRepo.createInstallment('ws_hub_s2', project.id, {
      title: 'MVP Payment',
      amount: 30_000_000,
      status: 'pending',
      milestoneId: 'old_ms_1',
    })
    await projectFinanceRepo.createExpense('ws_hub_s2', project.id, {
      amount: 1_000_000,
      date: new Date().toISOString(),
      description: 'Hosting',
      category: 'server_domain',
    })

    // Removing milestone clears milestoneId
    const bundle = await importExport.exportWorkspace('ws_hub_s2')
    expect(bundle.projectInstallments).toHaveLength(1)
    expect(bundle.projectExpenses).toHaveLength(1)

    const validation = importExport.validateBundle(bundle)
    expect(validation.valid).toBe(true)

    const imported = await importExport.importBundle(validation.bundle!, 'new_workspace')
    expect(imported.counts.projectInstallments).toBe(1)
    expect(imported.counts.projectExpenses).toBe(1)

    const importedProjects = await projectRepo.list(imported.workspaceId)
    const importedInstallments = await projectFinanceRepo.listInstallmentsForWorkspace(
      imported.workspaceId,
    )
    expect(importedProjects).toHaveLength(1)
    expect(importedInstallments).toHaveLength(1)
    expect(importedInstallments[0].projectId).toBe(importedProjects[0].id)
    expect(importedInstallments[0].milestoneId).toBe(importedProjects[0].milestones[0].id)
    expect(importedInstallments[0].milestoneId).not.toBe('old_ms_1')

    // Clearing milestone on imported project clears milestoneId on installment
    await projectRepo.setMilestones(importedProjects[0].id, [])
    const afterMilestoneRemoved = await projectFinanceRepo.listInstallmentsForWorkspace(
      imported.workspaceId,
    )
    expect(afterMilestoneRemoved[0].milestoneId).toBeNull()

    // DeleteProjectDialog displays installment & expense counts and deletes them atomically
    render(
      <MemoryRouter>
        <Routes>
          <Route
            path="*"
            element={<DeleteProjectDialog project={project} taskCount={0} open onClose={() => {}} />}
          />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const dialog = await screen.findByRole('dialog', { name: t('projectsDeleteProject') })
    await waitFor(() => {
      expect(within(dialog).getByText(new RegExp(t('projectsDeleteImpactInstallments', { n: 1 })))).toBeInTheDocument()
      expect(within(dialog).getByText(new RegExp(t('projectsDeleteImpactExpenses', { n: 1 })))).toBeInTheDocument()
    })

    fireEvent.click(within(dialog).getByRole('button', { name: t('cDelete') }))
    await waitFor(async () => {
      expect(await projectRepo.get(project.id)).toBeUndefined()
      expect(await projectFinanceRepo.listInstallmentsForWorkspace('ws_hub_s2')).toHaveLength(0)
      expect(await projectFinanceRepo.listExpensesForWorkspace('ws_hub_s2')).toHaveLength(0)
    })
  })

  it('keeps contract and installment modals open during typing (including spaces/Persian digits), quick-amount clicks, and Jalali date selection, then saves cleanly', async () => {
    const user = userEvent.setup()
    const project = await projectRepo.create('ws_hub_s2', {
      name: 'Manual QA Finance Project',
      projectType: 'client',
      hasFinance: true,
      contractAmount: null,
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${project.id}?tab=finance`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    // Clear labels & subtitles are visible
    expect(await screen.findByText(t('projectFinanceInstallmentsTitle'))).toBeInTheDocument()
    expect(screen.getByText(t('projectFinanceInstallmentsSubtitle'))).toBeInTheDocument()
    expect(screen.getByText(t('projectFinanceExpensesSubtitle'))).toBeInTheDocument()

    // 1. Contract Amount Modal: open, keep focus in TomanInput, type Persian digits, click +5M chip, save
    await user.click(screen.getByRole('button', { name: t('projectFinanceContractSet') }))
    const contractDialog = await screen.findByRole('dialog', {
      name: t('projectFinanceContractTitle'),
    })
    const contractInput = within(contractDialog).getByLabelText(t('projectFinanceContractLabel'))
    expect(contractInput).toHaveFocus()

    await user.type(contractInput, '۲۵۰۰۰۰۰۰')
    expect(contractDialog).toBeInTheDocument()
    expect(contractInput).toHaveFocus()
    expect(contractInput).toHaveValue('25,000,000')

    await user.click(
      within(contractDialog).getByRole('button', {
        name: t('currencyQuickMillions', { n: '۵' }),
      }),
    )
    expect(contractDialog).toBeInTheDocument()
    expect(contractInput).toHaveValue('30,000,000')

    await user.click(within(contractDialog).getByRole('button', { name: t('cSave') }))
    await waitFor(async () => {
      expect(screen.queryByRole('dialog', { name: t('projectFinanceContractTitle') })).not.toBeInTheDocument()
      const saved = await projectRepo.get(project.id)
      expect(saved?.contractAmount).toBe(30_000_000)
    })

    // 2. Installment Modal: open, type title with space, enter amount, click +5M chip, pick Jalali date, save
    const addInstButtons = screen.getAllByRole('button', {
      name: t('projectFinanceInstallmentAdd'),
    })
    await user.click(addInstButtons[0])

    const instDialog = await screen.findByRole('dialog', {
      name: t('projectFinanceInstallmentAdd'),
    })
    const titleInput = within(instDialog).getByLabelText(
      new RegExp(t('projectFinanceInstallmentTitleField')),
    )
    expect(titleInput).toHaveFocus()

    await user.type(titleInput, 'پیش پرداخت')
    expect(instDialog).toBeInTheDocument()
    expect(titleInput).toHaveFocus()
    expect(titleInput).toHaveValue('پیش پرداخت')

    const amountInput = within(instDialog).getByLabelText(
      (content) => content.startsWith(t('projectFinanceInstallmentAmount')),
    )
    await user.click(amountInput)
    await user.type(amountInput, '1000000')
    expect(instDialog).toBeInTheDocument()
    expect(amountInput).toHaveFocus()
    expect(amountInput).toHaveValue('1,000,000')

    await user.click(
      within(instDialog).getByRole('button', {
        name: t('currencyQuickMillions', { n: '۵' }),
      }),
    )
    expect(instDialog).toBeInTheDocument()
    expect(amountInput).toHaveValue('6,000,000')

    await user.click(within(instDialog).getByRole('button', { name: /انتخاب تاریخ/ }))
    await user.click(within(instDialog).getByRole('button', { name: 'امروز' }))
    expect(instDialog).toBeInTheDocument()

    await user.click(within(instDialog).getByRole('button', { name: t('cSave') }))
    await waitFor(async () => {
      expect(screen.queryByRole('dialog', { name: t('projectFinanceInstallmentAdd') })).not.toBeInTheDocument()
      const list = await projectFinanceRepo.listInstallments('ws_hub_s2', project.id)
      expect(list).toHaveLength(1)
      expect(list[0].title).toBe('پیش پرداخت')
      expect(list[0].amount).toBe(6_000_000)
      expect(list[0].dueDate).toBeTruthy()
    })
    expect(screen.getByText('پیش پرداخت')).toBeInTheDocument()
  })
})

// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

describe('Project Hub Stage 6: ProjectOverviewTab, deduplicated time, and actual hourly rates', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let projectFinanceRepo: typeof import('@/storage/projectFinanceRepo').projectFinanceRepo
  let projectDocsRepo: typeof import('@/storage/projectDocsRepo').projectDocsRepo
  let activityRepo: typeof import('@/storage/activityRepo')
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ projectFinanceRepo } = await import('@/storage/projectFinanceRepo'))
    ;({ projectDocsRepo } = await import('@/storage/projectDocsRepo'))
    activityRepo = await import('@/storage/activityRepo')
    ;({ Toaster } = await import('@/components/ui'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    await Promise.all([
      db.workspaces.clear(),
      db.projects.clear(),
      db.tasks.clear(),
      db.timeEntries.clear(),
      db.projectInstallments.clear(),
      db.projectExpenses.clear(),
      db.projectLinks.clear(),
      db.activity.clear(),
    ])
    useI18n.getState().setLanguage('fa')
  })

  function renderProjectDetail(projectId: string) {
    return render(
      <MemoryRouter initialEntries={[`/projects/${projectId}`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )
  }

  it('renders full ProjectOverviewTab Bento cards, deduplicated time, hourly rates, and navigates to finance tab', async () => {
    const user = userEvent.setup()
    const ws = factories.createWorkspace({ name: 'Stage 6 WS' })
    await db.workspaces.add(ws)
    useWorkspaceStore.setState({ workspaces: [ws], activeId: ws.id })

    const project = factories.createProject(ws.id, {
      name: 'فروشگاه آنلاین',
      projectType: 'client',
      hasFinance: true,
      contractAmount: 10_000_000,
      deadline: '2026-12-30T12:00:00.000Z',
      milestones: [
        { id: 'ms-1', title: 'تحویل طراحی UI', completed: true, completedAt: null, dueDate: null, order: 0 },
        { id: 'ms-2', title: 'اتصال درگاه بانکی', completed: false, completedAt: null, dueDate: '2026-12-25T12:00:00.000Z', order: 1 },
      ],
    })
    await db.projects.add(project)

    const task1 = factories.createTask(ws.id, {
      projectId: project.id,
      title: 'طراحی صفحه اصلی',
      status: 'completed',
      estimatedDuration: 120,
      actualDuration: 60,
    })
    const task2 = factories.createTask(ws.id, {
      projectId: project.id,
      title: 'توسعه سبد خرید',
      status: 'in_progress',
      estimatedDuration: 180,
    })
    await db.tasks.bulkAdd([task1, task2])

    // Time entry 1: tagged with both projectId and task1.id (60m)
    // Time entry 2: tagged only with task2.id (60m) -> total = 120m (2 hours)
    await db.timeEntries.bulkAdd([
      {
        id: 'te-1',
        workspaceId: ws.id,
        projectId: project.id,
        taskId: task1.id,
        startTime: '2026-12-10T09:00:00.000Z',
        endTime: '2026-12-10T10:00:00.000Z',
        duration: 60,
        sessionType: 'focus',
        note: '',
        day: '2026-12-10',
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        id: 'te-2',
        workspaceId: ws.id,
        projectId: null,
        taskId: task2.id,
        startTime: '2026-12-11T09:00:00.000Z',
        endTime: '2026-12-11T10:00:00.000Z',
        duration: 60,
        sessionType: 'focus',
        note: '',
        day: '2026-12-11',
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ])

    await projectFinanceRepo.createInstallment(ws.id, project.id, {
      title: 'پیش‌پرداخت',
      amount: 4_000_000,
      status: 'received',
    })
    await projectFinanceRepo.createInstallment(ws.id, project.id, {
      title: 'قسط دوم تحویل',
      amount: 6_000_000,
      status: 'pending',
      dueDate: '2026-12-26T12:00:00.000Z',
    })
    await projectFinanceRepo.createExpense(ws.id, project.id, {
      amount: 1_000_000,
      category: 'server_domain',
      description: 'هاست و دامنه',
      date: '2026-12-12T12:00:00.000Z',
    })

    await projectDocsRepo.createLink(ws.id, project.id, {
      title: 'طرح فیگما',
      url: 'https://figma.com/file/demo',
      icon: 'figma',
    })

    await activityRepo.logActivity(
      ws.id,
      'task_completed',
      'task',
      task1.id,
      'تکمیل تسک طراحی صفحه اصلی',
    )

    renderProjectDetail(project.id)

    // 1. Status, Progress & Health card + async Bento cards
    await waitFor(() => {
      expect(screen.getByText(t('projectOverviewStatusTitle'))).toBeInTheDocument()
      expect(screen.getByText('قسط دوم تحویل')).toBeInTheDocument()
      expect(screen.getByText(/۲,۰۰۰,۰۰۰/)).toBeInTheDocument()
      expect(screen.getByText(/۱,۵۰۰,۰۰۰/)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /طرح فیگما/ })).toHaveAttribute(
        'href',
        'https://figma.com/file/demo',
      )
      expect(screen.getByText('تکمیل تسک طراحی صفحه اصلی')).toBeInTheDocument()
    })
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByText(t('projectOverviewFinanceTitle'))).toBeInTheDocument()
    expect(screen.getByText(t('projectOverviewTimeTitle'))).toBeInTheDocument()
    expect(screen.getByText(/اتصال درگاه بانکی/)).toBeInTheDocument()

    // Clicking "Manage Finance / Record Payment" switches to the finance tab & shows hourly rate card
    await user.click(screen.getByRole('button', { name: t('projectOverviewManageFinanceBtn') }))
    await waitFor(() => {
      expect(screen.getByText(t('projectFinanceInstallmentsTitle'))).toBeInTheDocument()
    })
    expect(screen.getByText(t('projectFinanceHourlyRateTitle'))).toBeInTheDocument()
  })

  it('hides finance overview card when project.hasFinance is false', async () => {
    const ws = factories.createWorkspace({ name: 'Non-Finance WS' })
    await db.workspaces.add(ws)
    useWorkspaceStore.setState({ workspaces: [ws], activeId: ws.id })

    const project = factories.createProject(ws.id, {
      name: 'پروژه شخصی',
      projectType: 'personal',
      hasFinance: false,
    })
    await db.projects.add(project)

    renderProjectDetail(project.id)

    await waitFor(() => {
      expect(screen.getByText(t('projectOverviewStatusTitle'))).toBeInTheDocument()
    })
    expect(screen.queryByText(t('projectOverviewFinanceTitle'))).not.toBeInTheDocument()
    expect(screen.queryByText(t('projectFinanceHourlyRateTitle'))).not.toBeInTheDocument()
  })
})

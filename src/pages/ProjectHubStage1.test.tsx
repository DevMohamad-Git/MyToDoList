// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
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

describe('Project Hub Stage 1: projectType, hasFinance switch, and ProjectDetailPage tabs', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let CreateProjectModal: typeof import('@/pages/ProjectsPage').CreateProjectModal
  let ProjectsPage: typeof import('@/pages/ProjectsPage').ProjectsPage
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ CreateProjectModal, ProjectsPage } = await import('@/pages/ProjectsPage'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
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
      db.tasks.clear(),
      db.attachments.clear(),
      db.blobs.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.goals.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = factories.createWorkspace({ id: 'ws_hub_s1', name: 'Hub Test WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('defaults hasFinance to true for client projects and false for personal/university unless explicitly set', () => {
    const personal = factories.createProject('ws_hub_s1', { name: 'P1' })
    expect(personal.projectType).toBe('personal')
    expect(personal.hasFinance).toBe(false)

    const university = factories.createProject('ws_hub_s1', { name: 'U1', projectType: 'university' })
    expect(university.projectType).toBe('university')
    expect(university.hasFinance).toBe(false)

    const clientDefault = factories.createProject('ws_hub_s1', {
      name: 'C1',
      projectType: 'client',
      hasFinance: undefined,
    })
    expect(clientDefault.projectType).toBe('client')
    expect(clientDefault.hasFinance).toBe(true)

    const clientNoFinance = factories.createProject('ws_hub_s1', {
      name: 'C2',
      projectType: 'client',
      hasFinance: false,
    })
    expect(clientNoFinance.hasFinance).toBe(false)
  })

  it('auto-syncs hasFinance toggle in CreateProjectModal unless manually changed', async () => {
    render(
      <MemoryRouter>
        <CreateProjectModal open onClose={() => {}} goals={[]} />
        <Toaster />
      </MemoryRouter>,
    )

    const financeSwitch = screen.getByRole('switch', { name: t('projectsFieldHasFinance') })
    expect(financeSwitch).toHaveAttribute('aria-checked', 'false')

    // Choosing client auto-turns on hasFinance
    fireEvent.click(screen.getByRole('button', { name: t('projectTypeClient') }))
    expect(financeSwitch).toHaveAttribute('aria-checked', 'true')

    // Choosing university auto-turns off hasFinance
    fireEvent.click(screen.getByRole('button', { name: t('projectTypeUniversity') }))
    expect(financeSwitch).toHaveAttribute('aria-checked', 'false')

    // Manual override stops automatic changes
    fireEvent.click(financeSwitch)
    expect(financeSwitch).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: t('projectTypePersonal') }))
    expect(financeSwitch).toHaveAttribute('aria-checked', 'true')

    fireEvent.change(screen.getByLabelText(/نام پروژه/), { target: { value: 'پروژه شخصی با مالی' } })
    fireEvent.click(screen.getByRole('button', { name: t('projectsCreateProject') }))

    await waitFor(async () => {
      const list = await projectRepo.list('ws_hub_s1')
      expect(list).toHaveLength(1)
      expect(list[0].projectType).toBe('personal')
      expect(list[0].hasFinance).toBe(true)
    })
  })

  it('filters projects by projectType and renders type badges on ProjectCard', async () => {
    await projectRepo.create('ws_hub_s1', { name: 'Client App', projectType: 'client', status: 'active' })
    await projectRepo.create('ws_hub_s1', { name: 'Uni Paper', projectType: 'university', status: 'active' })

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Client App')).toBeInTheDocument()
    expect(screen.getByText('Uni Paper')).toBeInTheDocument()

    const typeSelect = screen.getByLabelText(t('projectsFieldType'))
    fireEvent.change(typeSelect, { target: { value: 'client' } })

    expect(screen.getByText('Client App')).toBeInTheDocument()
    expect(screen.queryByText('Uni Paper')).not.toBeInTheDocument()
  })

  it('conditionally shows Finance tab when hasFinance=true, redirects ?tab=finance when false, and syncs ?tab=tasks', async () => {
    const noFinProj = await projectRepo.create('ws_hub_s1', {
      name: 'Personal Study',
      projectType: 'personal',
      hasFinance: false,
    })
    await taskRepo.create('ws_hub_s1', { title: 'Read chapter 1', projectId: noFinProj.id })

    function LocationProbe() {
      const loc = useLocation()
      return <div data-testid="loc-search">{loc.search}</div>
    }

    const { unmount } = render(
      <MemoryRouter initialEntries={[`/projects/${noFinProj.id}?tab=finance`]}>
        <Routes>
          <Route
            path="/projects/:projectId"
            element={
              <>
                <ProjectDetailPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    // Should NOT render Finance tab, and should redirect ?tab=finance -> ?tab=overview
    await screen.findByText('Personal Study')
    expect(screen.queryByRole('tab', { name: t('projectTabFinance') })).toBeNull()
    await waitFor(() => {
      expect(screen.getByTestId('loc-search').textContent).toBe('?tab=overview')
    })

    // Clicking Tasks tab shows task list and updates query param
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(t('projectTabTasks')) }))
    expect(await screen.findByText('Read chapter 1')).toBeInTheDocument()
    expect(screen.getByTestId('loc-search').textContent).toBe('?tab=tasks')

    unmount()

    // Now test project with hasFinance = true
    const finProj = await projectRepo.create('ws_hub_s1', {
      name: 'Client Portal',
      projectType: 'client',
      hasFinance: true,
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${finProj.id}`]}>
        <Routes>
          <Route
            path="/projects/:projectId"
            element={
              <>
                <ProjectDetailPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const finTab = await screen.findByRole('tab', { name: t('projectTabFinance') })
    expect(finTab).toBeInTheDocument()
    fireEvent.click(finTab)
    expect(screen.getByTestId('loc-search').textContent).toBe('?tab=finance')

    // Turn off hasFinance in Edit modal -> shows hint, hides Finance tab, falls back to overview
    fireEvent.click(screen.getByRole('button', { name: t('projectDetailEdit') }))
    const dialog = await screen.findByRole('dialog', { name: t('projectsEditProject') })
    const editSwitch = within(dialog).getByRole('switch', { name: t('projectsFieldHasFinance') })
    fireEvent.click(editSwitch)
    expect(within(dialog).getByText(t('projectsFieldHasFinanceHiddenHint'))).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t('projectsSaveProject') }))

    await waitFor(() => {
      expect(screen.queryByRole('tab', { name: t('projectTabFinance') })).toBeNull()
      expect(screen.getByTestId('loc-search').textContent).toBe('?tab=overview')
    })
  })

  it('renders ProjectTasksTab tasks in Excel table without duplicate Project column and supports quick toggle and inline status change', async () => {
    const proj = await projectRepo.create('ws_hub_s1', {
      name: 'Excel Tab Project',
      projectType: 'personal',
      hasFinance: false,
    })
    const task = await taskRepo.create('ws_hub_s1', {
      title: 'طراحی جدول پروژه',
      projectId: proj.id,
      status: 'planned',
      priority: 'medium',
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=tasks`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const table = await screen.findByRole('table')
    expect(within(table).getByRole('button', { name: 'طراحی جدول پروژه' })).toBeInTheDocument()
    // Duplicate Project column must be hidden inside ProjectTasksTab
    expect(within(table).queryByRole('columnheader', { name: t('tasksTableColProject') })).toBeNull()

    // Inline status change
    const statusSelect = within(table).getByLabelText(/تغییر وضعیت.*طراحی جدول پروژه/)
    fireEvent.change(statusSelect, { target: { value: 'in_progress' } })
    await waitFor(async () => {
      expect((await taskRepo.get(task.id))?.status).toBe('in_progress')
    })

    // Quick completion toggle
    const checkbox = within(table).getByRole('checkbox', { name: /^انجام.*طراحی جدول پروژه/ })
    fireEvent.click(checkbox)
    await waitFor(async () => {
      expect((await taskRepo.get(task.id))?.status).toBe('completed')
    })

    // Project tab bar is centered horizontally with max-w-full overflow-x-auto
    const overviewTab = screen.getByRole('tab', { name: t('projectTabOverview') })
    const tabBar = overviewTab.parentElement!
    expect(tabBar).toHaveClass('max-w-full', 'overflow-x-auto')
    expect(tabBar.parentElement).toHaveClass('flex', 'justify-center')
  })

  it('opens Milestones slide-over drawer from ProjectTasksTab toolbar, manages milestones, and closes on Escape or backdrop click', async () => {
    const proj = await projectRepo.create('ws_hub_s1', {
      name: 'Drawer Project',
      projectType: 'personal',
      hasFinance: false,
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=tasks`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const milestonesBtn = await screen.findByRole('button', {
      name: new RegExp(t('projectDetailMilestonesTitle')),
    })
    expect(milestonesBtn).toHaveClass('fixed', 'left-0', 'top-1/2')
    expect(milestonesBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog', { name: t('projectDetailMilestonesTitle') })).toBeNull()
    expect(screen.queryByTestId('milestones-compact-bar')).toBeNull()

    // Open drawer
    fireEvent.click(milestonesBtn)
    expect(milestonesBtn).toHaveAttribute('aria-expanded', 'true')
    const drawer = screen.getByRole('dialog', { name: t('projectDetailMilestonesTitle') })
    expect(drawer).toHaveClass('translate-x-0')

    // Add milestone inside drawer
    const input = within(drawer).getByPlaceholderText(t('projectDetailMilestonePlaceholder'))
    fireEvent.change(input, { target: { value: 'نسخه اول' } })
    fireEvent.click(within(drawer).getByRole('button', { name: t('projectDetailMilestoneAddBtn') }))

    expect(await within(drawer).findByText('نسخه اول')).toBeInTheDocument()
    // Compact milestone chip bar also appears above the table
    const compactBar = await screen.findByTestId('milestones-compact-bar')
    expect(within(compactBar).getByText('نسخه اول')).toBeInTheDocument()

    // Toggle milestone completion
    fireEvent.click(
      within(drawer).getByRole('button', { name: t('projectDetailMilestoneCompleteAria') }),
    )
    await waitFor(async () => {
      const updated = await projectRepo.get(proj.id)
      expect(updated?.milestones[0]?.completed).toBe(true)
    })

    // Close on Escape
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: t('projectDetailMilestonesTitle') })).toBeNull()
    expect(milestonesBtn).toHaveAttribute('aria-expanded', 'false')

    // Re-open and close on backdrop click
    fireEvent.click(milestonesBtn)
    expect(screen.getByRole('dialog', { name: t('projectDetailMilestonesTitle') })).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('milestones-drawer-backdrop'))
    expect(screen.queryByRole('dialog', { name: t('projectDetailMilestonesTitle') })).toBeNull()
  })
})

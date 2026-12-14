// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

describe('Project deletion UI (ProjectsPage & ProjectDetailPage)', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let ProjectsPage: typeof import('@/pages/ProjectsPage').ProjectsPage
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ ProjectsPage } = await import('@/pages/ProjectsPage'))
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
    const ws = createWorkspace({ id: 'ws_proj_del', name: 'Test WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  async function openProjectDeleteDialogFromCard(projectName: string) {
    const actionsBtn = await screen.findByRole('button', {
      name: t('projectsActionsAria', { name: projectName }),
    })
    fireEvent.click(actionsBtn)
    const deleteMenuItem = await screen.findByRole('menuitem', { name: t('cDelete') })
    fireEvent.click(deleteMenuItem)
    return screen.findByRole('dialog', { name: t('projectsDeleteProject') })
  }

  it('shows simple confirmation without checkbox when project has 0 tasks in ProjectsPage', async () => {
    const emptyProj = await projectRepo.create('ws_proj_del', { name: 'Empty Project', status: 'active' })

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
        <Toaster />
      </MemoryRouter>,
    )

    const dialog = await openProjectDeleteDialogFromCard('Empty Project')
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(within(dialog).getByText(/Empty Project/)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف' }))

    await waitFor(async () => {
      expect(await projectRepo.get(emptyProj.id)).toBeUndefined()
    })
  })

  it('shows unchecked checkbox with task count, resets on reopen, and detaches tasks when unchecked in ProjectsPage', async () => {
    const proj = await projectRepo.create('ws_proj_del', { name: 'Detachable Project', status: 'active' })
    const t1 = await taskRepo.create('ws_proj_del', { title: 'Task One', projectId: proj.id })
    const t2 = await taskRepo.create('ws_proj_del', { title: 'Task Two', projectId: proj.id })

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
        <Toaster />
      </MemoryRouter>,
    )

    let dialog = await openProjectDeleteDialogFromCard('Detachable Project')
    let checkbox = within(dialog).getByRole('checkbox') as HTMLInputElement
    expect(checkbox).not.toBeChecked()
    expect(within(dialog).getByText(t('projectsDeleteTasksCheckbox', { count: 2 }))).toBeInTheDocument()
    expect(within(dialog).getByText(t('projectsDeleteTasksHint'))).toBeInTheDocument()

    // Check it, then cancel and reopen -> must reset to false
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()
    fireEvent.click(within(dialog).getByRole('button', { name: t('cCancel') }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('projectsDeleteProject') })).toBeNull()
    })

    dialog = await openProjectDeleteDialogFromCard('Detachable Project')
    checkbox = within(dialog).getByRole('checkbox') as HTMLInputElement
    expect(checkbox).not.toBeChecked()

    // Confirm while unchecked -> project deleted, tasks kept without projectId
    fireEvent.click(within(dialog).getByRole('button', { name: t('cDelete') }))

    await waitFor(async () => {
      expect(await projectRepo.get(proj.id)).toBeUndefined()
    })
    const remaining1 = await taskRepo.get(t1.id)
    const remaining2 = await taskRepo.get(t2.id)
    expect(remaining1).toBeDefined()
    expect(remaining1?.projectId).toBeNull()
    expect(remaining2).toBeDefined()
    expect(remaining2?.projectId).toBeNull()
  })

  it('deletes project and all its tasks when checkbox is checked in ProjectsPage', async () => {
    const proj = await projectRepo.create('ws_proj_del', { name: 'Cascade Project', status: 'active' })
    const t1 = await taskRepo.create('ws_proj_del', { title: 'Delete Task 1', projectId: proj.id })
    const t2 = await taskRepo.create('ws_proj_del', { title: 'Delete Task 2', projectId: proj.id })

    render(
      <MemoryRouter initialEntries={['/projects']}>
        <ProjectsPage />
        <Toaster />
      </MemoryRouter>,
    )

    const dialog = await openProjectDeleteDialogFromCard('Cascade Project')
    const checkbox = within(dialog).getByRole('checkbox') as HTMLInputElement
    expect(checkbox).not.toBeChecked()
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()

    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف' }))

    await waitFor(async () => {
      expect(await projectRepo.get(proj.id)).toBeUndefined()
    })
    expect(await taskRepo.get(t1.id)).toBeUndefined()
    expect(await taskRepo.get(t2.id)).toBeUndefined()
  })

  it('supports deleteTasks checkbox in ProjectDetailPage and resets on close/reopen', async () => {
    const proj = await projectRepo.create('ws_proj_del', { name: 'Detail Project', status: 'active' })
    const t1 = await taskRepo.create('ws_proj_del', { title: 'Detail Task 1', projectId: proj.id })

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
          <Route path="/projects" element={<div data-testid="projects-index">Projects</div>} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const editBtns = await screen.findAllByRole('button', { name: t('projectDetailEdit') })
    fireEvent.click(editBtns[0])

    const editDialog = await screen.findByRole('dialog', { name: t('projectsEditProject') })
    fireEvent.click(within(editDialog).getByRole('button', { name: t('cDelete') }))

    let confirmDialog = await screen.findByRole('dialog', { name: t('projectsDeleteProject') })
    let checkbox = within(confirmDialog).getByRole('checkbox') as HTMLInputElement
    expect(checkbox).not.toBeChecked()
    expect(within(confirmDialog).getByText(t('projectsDeleteTasksCheckbox', { count: 1 }))).toBeInTheDocument()

    // Check then cancel -> reopen must be unchecked
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()
    fireEvent.click(within(confirmDialog).getByRole('button', { name: t('cCancel') }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('projectsDeleteProject') })).toBeNull()
    })

    fireEvent.click(within(editDialog).getByRole('button', { name: t('cDelete') }))
    confirmDialog = await screen.findByRole('dialog', { name: t('projectsDeleteProject') })
    checkbox = within(confirmDialog).getByRole('checkbox') as HTMLInputElement
    expect(checkbox).not.toBeChecked()

    // Now check and confirm -> project and task both deleted, navigated to /projects
    fireEvent.click(checkbox)
    fireEvent.click(within(confirmDialog).getByRole('button', { name: t('cDelete') }))

    await waitFor(() => {
      expect(screen.getByTestId('projects-index')).toBeInTheDocument()
    })
    expect(await projectRepo.get(proj.id)).toBeUndefined()
    expect(await taskRepo.get(t1.id)).toBeUndefined()
  })
})

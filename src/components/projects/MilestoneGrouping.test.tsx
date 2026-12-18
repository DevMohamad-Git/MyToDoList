// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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

describe('Milestone Grouping UI & Export/Import', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let factories: typeof import('@/database/factories')
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let TaskEditorModal: typeof import('@/components/tasks/TaskEditorModal').TaskEditorModal
  let Toaster: typeof import('@/components/ui').Toaster
  let exportWorkspace: typeof import('@/services/importExport').exportWorkspace
  let importBundle: typeof import('@/services/importExport').importBundle
  let parseAndValidate: typeof import('@/services/importExport').parseAndValidate
  let confettiModule: typeof import('@/utils/confetti')

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    factories = await import('@/database/factories')
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
    ;({ TaskEditorModal } = await import('@/components/tasks/TaskEditorModal'))
    ;({ Toaster } = await import('@/components/ui'))
    ;({ exportWorkspace, importBundle, parseAndValidate } = await import('@/services/importExport'))
    confettiModule = await import('@/utils/confetti')
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    await db.open()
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
    useI18n.getState().setLanguage('fa')
    const ws = factories.createWorkspace({ id: 'ws_ms', name: 'فضای کاری تست' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({ phase: 'ready', activeId: 'ws_ms', workspaces: [ws] })
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
    vi.restoreAllMocks()
  })

  it('groups open and completed tasks by milestone in full-width table, supports collapse/edit/delete, D&D, and confetti on 100%', async () => {
    const confettiSpy = vi.spyOn(confettiModule, 'fireConfetti').mockImplementation(() => {})

    const proj = await projectRepo.create('ws_ms', {
      name: 'پروژه طراحی',
      color: '#6366f1',
      milestones: [
        {
          id: 'ms-a',
          title: 'فاز یک',
          description: 'زیرساخت و طراحی اولیه',
          color: '#ec4899',
          completed: false,
          dueDate: '2026-12-30T12:00:00.000Z',
          completedAt: null,
          order: 0,
        },
        {
          id: 'ms-legacy',
          title: 'wfwf',
          completed: false,
          dueDate: null,
          completedAt: null,
          order: 1,
        },
      ],
    })

    const t1 = await taskRepo.create('ws_ms', {
      title: 'تسک اول فاز یک',
      projectId: proj.id,
      milestoneId: 'ms-a',
      status: 'completed',
      completedAt: new Date().toISOString(),
    })
    const t2 = await taskRepo.create('ws_ms', {
      title: 'تسک دوم فاز یک',
      projectId: proj.id,
      milestoneId: 'ms-a',
      status: 'planned',
    })
    const t3 = await taskRepo.create('ws_ms', {
      title: 'تسک بدون نقطه عطف',
      projectId: proj.id,
      milestoneId: null,
      status: 'planned',
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=tasks`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    // Switch to Milestone grouped mode
    const milestoneTab = await screen.findByRole('button', {
      name: t('projectDetailTasksViewMilestone'),
      pressed: false,
    })
    fireEvent.click(milestoneTab)

    // Verify single shared table contains milestone headers, descriptions, and unassigned group
    const table = await screen.findByRole('table')
    expect(within(table).getByText('فاز یک')).toBeInTheDocument()
    expect(within(table).getByText('زیرساخت و طراحی اولیه')).toBeInTheDocument()
    expect(within(table).getByText('wfwf')).toBeInTheDocument()
    expect(within(table).getByText(t('projectDetailMilestoneUnassigned'))).toBeInTheDocument()

    // In milestone mode both completed (t1) and open (t2, t3) tasks are shown
    expect(within(table).getByText(t1.title)).toBeInTheDocument()
    expect(within(table).getByText(t2.title)).toBeInTheDocument()
    expect(within(table).getByText(t3.title)).toBeInTheDocument()

    // Confetti must NOT fire on initial load
    expect(confettiSpy).not.toHaveBeenCalled()

    // Completing the last remaining open task (t2) in ms-a reaches 100% and triggers confetti
    const completeT2 = within(table).getByRole('checkbox', {
      name: new RegExp(`^انجام.*${t2.title}`),
    })
    fireEvent.click(completeT2)
    await waitFor(() => {
      expect(confettiSpy).toHaveBeenCalledTimes(1)
    })

    // Collapse & expand milestone group without opening edit modal
    const msHeaderRow = table.querySelector('tr[data-group-header="ms-a"]') as HTMLElement
    const msHeaderBtn = within(msHeaderRow).getByRole('button', { expanded: true })
    fireEvent.click(msHeaderBtn)
    expect(within(table).queryByText(t2.title)).not.toBeInTheDocument()
    fireEvent.click(msHeaderBtn)
    expect(within(table).getByText(t2.title)).toBeInTheDocument()

    // Drag & drop t3 from "بدون نقطه عطف" onto "wfwf" milestone
    const t3Row = within(table).getByText(t3.title).closest('tr')!
    const wfwfHeaderRow = table.querySelector('tr[data-group-header="ms-legacy"]')!
    const dataStore: Record<string, string> = {}
    const dataTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: (type: string, val: string) => {
        dataStore[type] = val
      },
      getData: (type: string) => dataStore[type] ?? '',
    }
    fireEvent.dragStart(t3Row, { dataTransfer })
    fireEvent.dragOver(wfwfHeaderRow, { dataTransfer })
    fireEvent.drop(wfwfHeaderRow, { dataTransfer })

    await waitFor(async () => {
      const updated = await taskRepo.get(t3.id)
      expect(updated?.milestoneId).toBe('ms-legacy')
    })

    // Open edit modal via the corner edit button and delete "wfwf" -> t3 becomes unassigned
    const editButtons = within(table).getAllByRole('button', {
      name: t('projectDetailMilestoneEditAria'),
    })
    fireEvent.click(editButtons[1])

    const editModal = await screen.findByRole('dialog')
    const deleteBtn = within(editModal).getByRole('button', { name: t('cDelete') })
    fireEvent.click(deleteBtn)
    const confirmDeleteTitle = await screen.findByText(t('projectDetailMilestoneDeleteTitle'))
    const confirmDialog = confirmDeleteTitle.closest('[role="dialog"]') as HTMLElement
    fireEvent.click(within(confirmDialog).getByRole('button', { name: t('cDelete') }))

    await waitFor(async () => {
      const updatedProj = await projectRepo.get(proj.id)
      expect(updatedProj?.milestones.map((m) => m.id)).toEqual(['ms-a'])
      const updatedT3 = await taskRepo.get(t3.id)
      expect(updatedT3?.milestoneId).toBeNull()
    })
  })

  it('lets TaskEditorModal select a milestone and clears milestoneId when project changes', async () => {
    const p1 = await projectRepo.create('ws_ms', {
      name: 'پروژه اول',
      milestones: [
        {
          id: 'ms-p1',
          title: 'مرحله الف',
          completed: false,
          dueDate: null,
          completedAt: null,
          order: 0,
        },
      ],
    })
    const p2 = await projectRepo.create('ws_ms', {
      name: 'پروژه دوم',
      milestones: [],
    })
    const task = await taskRepo.create('ws_ms', {
      title: 'تسک قابل ویرایش',
      projectId: p1.id,
      milestoneId: null,
    })

    const onClose = vi.fn()
    render(
      <>
        <TaskEditorModal taskId={task.id} open onClose={onClose} />
        <Toaster />
      </>,
    )

    const msSelect = (await screen.findByLabelText(t('teMilestone'))) as HTMLSelectElement
    fireEvent.change(msSelect, { target: { value: 'ms-p1' } })
    fireEvent.click(screen.getByRole('button', { name: t('teSaveChanges') }))

    await waitFor(async () => {
      expect((await taskRepo.get(task.id))?.milestoneId).toBe('ms-p1')
    })

    // Re-open and change project to p2 -> milestone selector disappears and milestoneId clears on save
    render(
      <>
        <TaskEditorModal taskId={task.id} open onClose={onClose} />
      </>,
    )

    const projectSelects = await screen.findAllByLabelText(t('qaProject'))
    fireEvent.change(projectSelects[0], { target: { value: p2.id } })
    const saveButtons = screen.getAllByRole('button', { name: t('teSaveChanges') })
    fireEvent.click(saveButtons[0])

    await waitFor(async () => {
      const updated = await taskRepo.get(task.id)
      expect(updated?.projectId).toBe(p2.id)
      expect(updated?.milestoneId).toBeNull()
    })
  })

  it('preserves task.milestoneId and milestone description/color across export and import (new_workspace and replace)', async () => {
    const proj = await projectRepo.create('ws_ms', {
      name: 'Export Project',
      milestones: [
        {
          id: 'ms-exp-1',
          title: 'Release v1',
          description: 'Ship core milestone grouping',
          color: '#14b8a6',
          completed: false,
          dueDate: null,
          completedAt: null,
          order: 0,
        },
      ],
    })
    await taskRepo.create('ws_ms', {
      title: 'Exported Task',
      projectId: proj.id,
      milestoneId: 'ms-exp-1',
    })

    const bundle = await exportWorkspace('ws_ms', { includeAttachments: false })
    expect(bundle.projects[0].milestones[0].description).toBe('Ship core milestone grouping')
    expect(bundle.projects[0].milestones[0].color).toBe('#14b8a6')
    expect(bundle.tasks[0].milestoneId).toBe('ms-exp-1')

    const parsed = parseAndValidate(JSON.stringify(bundle))
    expect(parsed.valid).toBe(true)

    // Import into a new workspace
    const newWsRes = await importBundle(parsed.bundle!, 'new_workspace')
    const newProjects = await projectRepo.list(newWsRes.workspaceId)
    const newTasks = await taskRepo.allForWorkspace(newWsRes.workspaceId)
    expect(newProjects[0].milestones[0].description).toBe('Ship core milestone grouping')
    expect(newProjects[0].milestones[0].color).toBe('#14b8a6')
    expect(newTasks[0].milestoneId).toBe(newProjects[0].milestones[0].id)
    expect(newTasks[0].milestoneId).not.toBe('ms-exp-1')

    // Import in replace mode into existing workspace
    const replaceRes = await importBundle(parsed.bundle!, 'replace', 'ws_ms')
    const replacedProjects = await projectRepo.list(replaceRes.workspaceId)
    const replacedTasks = await taskRepo.allForWorkspace(replaceRes.workspaceId)
    expect(replacedProjects[0].milestones[0].description).toBe('Ship core milestone grouping')
    expect(replacedProjects[0].milestones[0].color).toBe('#14b8a6')
    expect(replacedTasks[0].milestoneId).toBe(replacedProjects[0].milestones[0].id)
    expect(replacedTasks[0].milestoneId).not.toBe('ms-exp-1')
  })

  it('renders >60 tasks and milestone groups in ProjectTasksTab without virtualization and uses separate project-tasks storageKey', async () => {
    const proj = await projectRepo.create('ws_ms', {
      name: 'پروژه پرکار',
      milestones: [
        {
          id: 'ms-big-1',
          title: 'مرحله یک',
          completed: false,
          dueDate: null,
          completedAt: null,
          order: 0,
        },
      ],
    })

    for (let i = 0; i < 65; i++) {
      await taskRepo.create('ws_ms', {
        title: `تسک پروژه ${i + 1}`,
        projectId: proj.id,
        milestoneId: i < 40 ? 'ms-big-1' : null,
        status: 'planned',
        order: i,
      })
    }

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=tasks`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const milestoneTab = await screen.findByRole('button', {
      name: t('projectDetailTasksViewMilestone'),
    })
    fireEvent.click(milestoneTab)

    const table = await screen.findByRole('table')
    await waitFor(() => {
      expect(within(table).getByRole('button', { name: 'تسک پروژه 65' })).toBeInTheDocument()
    })

    // Virtualization is completely disabled in ProjectTasksTab: all 65 rows render in DOM
    const tbody = table.querySelector('tbody')!
    expect(tbody.querySelector('tr[data-virtual-spacer]')).toBeNull()
    expect(table.parentElement).not.toHaveClass('max-h-[72vh]')
    expect(within(tbody).getAllByRole('checkbox')).toHaveLength(65)
    expect(within(table).getByRole('button', { name: 'تسک پروژه 1' })).toBeInTheDocument()

    // Resize writes only to project-tasks storageKey, isolated from tasks-page
    const titleHeader = within(table).getByRole('columnheader', { name: t('tasksTableColTitle') })
    const resizer = within(titleHeader).getByRole('separator')
    fireEvent(
      resizer,
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 500 }),
    )
    fireEvent(
      window,
      new MouseEvent('pointermove', { bubbles: true, cancelable: true, button: 0, clientX: 440 }),
    )
    fireEvent(
      window,
      new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }),
    )

    expect(mockStorage.getItem('flowos.taskTable.widths.project-tasks')).toBeTruthy()
    expect(mockStorage.getItem('flowos.taskTable.widths.tasks-page')).toBeNull()
  })
})

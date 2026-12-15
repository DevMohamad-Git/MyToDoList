// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

describe('Project Hub Stage 4: ProjectFilesTab, clientVisible toggle, delete confirm, and task attachments', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let attachmentRepo: typeof import('@/storage/attachmentRepo').attachmentRepo
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ attachmentRepo } = await import('@/storage/attachmentRepo'))
    ;({ Toaster } = await import('@/components/ui'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
    vi.restoreAllMocks()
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
      db.projectLinks.clear(),
      db.projectNotes.clear(),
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
    ])
  })

  it('uploads project files, updates tab count & total size, toggles clientVisible, deletes via ConfirmDialog, and shows read-only task attachments', async () => {
    const ws = factories.createWorkspace({ name: 'Test WS' })
    const proj = factories.createProject(ws.id, {
      name: 'وب‌سایت فروشگاهی',
      projectType: 'client',
    })
    const task = factories.createTask(ws.id, {
      projectId: proj.id,
      title: 'طراحی صفحه اصلی',
    })
    await db.workspaces.add(ws)
    await db.projects.add(proj)
    await db.tasks.add(task)

    // Seed one task attachment (read-only in ProjectFilesTab)
    const taskFile = new File(['task-bytes'], 'wireframe.png', { type: 'image/png' })
    await attachmentRepo.add(ws.id, { taskId: task.id }, taskFile)

    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      activeId: ws.id,
      workspaces: [ws],
    })

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=files`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const user = userEvent.setup()

    // Empty state for direct project files
    await waitFor(() => {
      expect(screen.getByText(t('projectFilesEmptyTitle'))).toBeInTheDocument()
    })

    // Task attachments collapsible section should exist and be closed by default
    const collapseBtn = await waitFor(() =>
      screen.getByRole('button', { name: /پیوست‌های تسک‌های این پروژه/ }),
    )
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('wireframe.png')).not.toBeInTheDocument()

    // Expand task attachments section
    await user.click(collapseBtn)
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('wireframe.png')).toBeInTheDocument()
    expect(screen.getByText(/طراحی صفحه اصلی/)).toBeInTheDocument()

    // Upload a direct project file
    const input = screen.getByTestId('project-files-input') as HTMLInputElement
    const projFile = new File(['hello world!'], 'contract-draft.pdf', { type: 'application/pdf' })
    await user.upload(input, projFile)

    await waitFor(() => {
      expect(screen.getByText('contract-draft.pdf')).toBeInTheDocument()
    })

    // Tab count should update to 1
    const filesTab = screen.getByRole('tab', { name: /فایل‌ها/ })
    expect(filesTab).toHaveTextContent('1')

    // Toggle clientVisible on
    const clientSwitch = screen.getByRole('switch', { name: t('projectFilesClientVisibleLabel') })
    expect(clientSwitch).toHaveAttribute('aria-checked', 'false')
    await user.click(clientSwitch)

    await waitFor(async () => {
      const list = await attachmentRepo.forProject(proj.id)
      expect(list).toHaveLength(1)
      expect(list[0].clientVisible).toBe(true)
      expect(screen.getByText(t('projectFilesClientVisibleBadge'))).toBeInTheDocument()
    })

    // Delete via ConfirmDialog
    const deleteBtn = screen.getByRole('button', { name: t('projectFilesDeleteBtn') })
    await user.click(deleteBtn)

    await waitFor(() => {
      expect(screen.getByText(t('projectFilesDeleteTitle'))).toBeInTheDocument()
    })
    const dialog = screen.getByRole('dialog')
    const confirmBtn = within(dialog).getByRole('button', { name: t('cDelete') })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(screen.queryByText('contract-draft.pdf')).not.toBeInTheDocument()
      expect(screen.getByText(t('projectFilesEmptyTitle'))).toBeInTheDocument()
    })
    expect(await attachmentRepo.forProject(proj.id)).toHaveLength(0)
  })
})

// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequestProviderCompletion = vi.fn()

vi.mock('@/services/ai/aiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/ai/aiClient')>()
  return {
    ...actual,
    requestProviderCompletion: (...args: Parameters<typeof actual.requestProviderCompletion>) =>
      mockRequestProviderCompletion(...args),
  }
})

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

describe('Project Hub Stage 5: ProjectReportTab, AI numeric guard, and export/print', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useAssistantStore: typeof import('@/stores/assistantStore').useAssistantStore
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
    ;({ useAssistantStore } = await import('@/stores/assistantStore'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ attachmentRepo } = await import('@/storage/attachmentRepo'))
    ;({ Toaster } = await import('@/components/ui'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
    mockRequestProviderCompletion.mockReset()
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

  async function seedProjectInDb() {
    const ws = factories.createWorkspace({ name: 'Test WS' })
    const proj = factories.createProject(ws.id, {
      name: 'پروژه طراحی سایت',
      projectType: 'client',
      hasFinance: true,
      contractAmount: 10_000_000,
    })
    const inst = factories.createProjectInstallment(ws.id, proj.id, {
      title: 'قسط اول',
      amount: 4_000_000,
      status: 'received',
    })
    const exp = factories.createProjectExpense(ws.id, proj.id, {
      amount: 1_200_000,
      category: 'software_license',
      description: 'هزینه هاست مخفی',
    })
    const note = factories.createProjectNote(ws.id, proj.id, {
      title: 'یادداشت داخلی تیم',
      content: 'توضیح محرمانه',
      noteType: 'normal',
    })
    await db.workspaces.add(ws)
    await db.projects.add(proj)
    await db.projectInstallments.add(inst)
    await db.projectExpenses.add(exp)
    await db.projectNotes.add(note)

    const clientFile = new File(['abc'], 'client-deliverable.pdf', { type: 'application/pdf' })
    const privateFile = new File(['xyz'], 'secret-budget.xlsx', { type: 'application/octet-stream' })
    const res1 = await attachmentRepo.add(ws.id, { projectId: proj.id }, clientFile)
    if (res1.ok) {
      await attachmentRepo.update(res1.attachment.id, { clientVisible: true })
    }
    await attachmentRepo.add(ws.id, { projectId: proj.id }, privateFile)

    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      activeId: ws.id,
      workspaces: [ws],
    })

    // Configure an active AI provider key for AI polishing tests
    const currSettings = useAssistantStore.getState().settings
    useAssistantStore.setState({
      settings: {
        ...currSettings,
        activeProviderId: 'openrouter',
        providers: {
          ...currSettings.providers,
          openrouter: {
            ...currSettings.providers.openrouter,
            apiKey: 'test-key-123',
          },
        },
      },
    })

    return { ws, proj }
  }

  it('switches between client and personal reports, hides private data in client report, and regenerates after manual edits', async () => {
    const { proj } = await seedProjectInDb()

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=report`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const user = userEvent.setup()

    const editor = await screen.findByPlaceholderText(t('projectReportEditorPlaceholder'))
    await waitFor(() => {
      const val = (editor as HTMLTextAreaElement).value
      expect(val).toContain('۱۰,۰۰۰,۰۰۰')
      expect(val).toContain('client-deliverable.pdf')
    })

    const clientVal = (editor as HTMLTextAreaElement).value
    expect(clientVal).not.toContain('هزینه هاست مخفی')
    expect(clientVal).not.toContain('۱,۲۰۰,۰۰۰')
    expect(clientVal).not.toContain('یادداشت داخلی تیم')
    expect(clientVal).not.toContain('secret-budget.xlsx')

    // Switch to Personal report
    await user.click(screen.getByRole('button', { name: t('projectReportKindPersonal') }))
    await waitFor(() => {
      const personalVal = (editor as HTMLTextAreaElement).value
      expect(personalVal).toContain('هزینه هاست مخفی')
      expect(personalVal).toContain('۱,۲۰۰,۰۰۰')
      expect(personalVal).toContain('یادداشت داخلی تیم')
      expect(personalVal).toContain('secret-budget.xlsx')
    })

    // Manual edit + Regenerate from template
    await user.clear(editor)
    await user.type(editor, 'متن دستی تست')
    expect((editor as HTMLTextAreaElement).value).toBe('متن دستی تست')

    await user.click(screen.getByRole('button', { name: t('projectReportRegenerateBtn') }))
    await waitFor(() => {
      expect((editor as HTMLTextAreaElement).value).toContain('هزینه هاست مخفی')
    })
  })

  it('shows numeric guard warning when AI alters numbers and reverts cleanly, and preserves text on AI error', async () => {
    const { proj } = await seedProjectInDb()

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=report`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const user = userEvent.setup()
    const editor = (await screen.findByPlaceholderText(
      t('projectReportEditorPlaceholder'),
    )) as HTMLTextAreaElement

    await waitFor(() => {
      expect(editor.value).toContain('۱۰,۰۰۰,۰۰۰')
      expect(editor.value).toContain('۴,۰۰۰,۰۰۰')
      expect(editor.value).toContain('client-deliverable.pdf')
    })
    const originalText = editor.value

    // Scenario 1: AI alters a number
    mockRequestProviderCompletion.mockResolvedValueOnce(
      originalText.replace('۱۰,۰۰۰,۰۰۰', '۹,۹۹۹,۰۰۰'),
    )
    await user.click(screen.getByRole('button', { name: t('projectReportPolishAiBtn') }))

    await waitFor(() => {
      expect(screen.getByText(t('projectReportAiNumericWarningTitle'))).toBeInTheDocument()
    })
    expect(editor.value).toContain('۹,۹۹۹,۰۰۰')

    // Revert to pre-AI version
    const revertButtons = screen.getAllByRole('button', { name: t('projectReportRevertAiBtn') })
    await user.click(revertButtons[0])

    await waitFor(() => {
      expect(editor.value).toBe(originalText)
      expect(screen.queryByText(t('projectReportAiNumericWarningTitle'))).not.toBeInTheDocument()
    })

    // Scenario 2: AI network error preserves template text without crashing
    mockRequestProviderCompletion.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await user.click(screen.getByRole('button', { name: t('projectReportPolishAiBtn') }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Failed to fetch')
    })
    expect(editor.value).toBe(originalText)
  })

  it('triggers clipboard copy and window.print cleanly', async () => {
    const { proj } = await seedProjectInDb()

    const printMock = vi.spyOn(window, 'print').mockImplementation(() => {})

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=report`]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>,
    )

    const user = userEvent.setup()
    const writeTextMock = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    const editor = (await screen.findByPlaceholderText(
      t('projectReportEditorPlaceholder'),
    )) as HTMLTextAreaElement

    await waitFor(() => {
      expect(editor.value).toContain('۱۰,۰۰۰,۰۰۰')
      expect(editor.value).toContain('۴,۰۰۰,۰۰۰')
      expect(editor.value).toContain('client-deliverable.pdf')
    })

    await user.click(screen.getByRole('button', { name: t('projectReportCopyBtn') }))
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(editor.value)
    })

    await user.click(screen.getByRole('button', { name: t('projectReportPrintBtn') }))
    expect(printMock).toHaveBeenCalledTimes(1)
  })
})

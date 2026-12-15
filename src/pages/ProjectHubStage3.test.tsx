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

describe('Project Hub Stage 3: MarkdownPreview, ProjectDocsTab, URL validation, export/import, and delete', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let t: typeof import('@/i18n').t
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let projectDocsRepo: typeof import('@/storage/projectDocsRepo').projectDocsRepo
  let importExport: typeof import('@/services/importExport')
  let MarkdownPreview: typeof import('@/components/ui').MarkdownPreview
  let ProjectDetailPage: typeof import('@/pages/ProjectDetailPage').ProjectDetailPage
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, t } = await import('@/i18n'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ projectDocsRepo } = await import('@/storage/projectDocsRepo'))
    importExport = await import('@/services/importExport')
    ;({ MarkdownPreview, Toaster } = await import('@/components/ui'))
    ;({ ProjectDetailPage } = await import('@/pages/ProjectDetailPage'))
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

  it('renders safe Markdown in MarkdownPreview and neutralizes unsafe javascript: links', () => {
    const md = [
      '# عنوان اصلی',
      'متن با **بولد** و `inlineCode` و [لینک امن](https://example.com) و [لینک خطرناک](javascript:alert(1))',
      '> نقل‌قول مهم',
      '- مورد اول',
      '1. گام یکم',
    ].join('\n')

    render(<MarkdownPreview content={md} />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('عنوان اصلی')
    expect(screen.getByText('بولد').tagName).toBe('STRONG')
    expect(screen.getByText('inlineCode').tagName).toBe('CODE')
    const safeLink = screen.getByRole('link', { name: 'لینک امن' })
    expect(safeLink).toHaveAttribute('href', 'https://example.com/')
    expect(screen.queryByRole('link', { name: 'لینک خطرناک' })).not.toBeInTheDocument()
    expect(screen.getByText('لینک خطرناک')).toBeInTheDocument()
    expect(screen.getByText('نقل‌قول مهم')).toBeInTheDocument()
    expect(screen.getByText('مورد اول')).toBeInTheDocument()
    expect(screen.getByText('گام یکم')).toBeInTheDocument()
  })

  it('renders ProjectDocsTab in ProjectDetailPage with security banner, client card, links CRUD + URL validation, and notes CRUD + decision filter', async () => {
    const ws = factories.createWorkspace({ name: 'Docs WS' })
    await db.workspaces.add(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      activeId: ws.id,
      workspaces: [ws],
    })

    const proj = factories.createProject(ws.id, {
      name: 'Web Redesign',
      projectType: 'client',
      clientName: 'شرکت نمونه',
      clientContact: '@sample_client',
    })
    await db.projects.add(proj)

    const user = userEvent.setup()

    render(
      <MemoryRouter initialEntries={[`/projects/${proj.id}?tab=docs`]}>
        <Toaster />
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // 1. Security banner & client info card
    await waitFor(() => {
      expect(screen.getByText(t('projectDocsSecurityWarningTitle'))).toBeInTheDocument()
    })
    expect(screen.getByText('شرکت نمونه')).toBeInTheDocument()
    expect(screen.getByText('@sample_client')).toBeInTheDocument()

    // 2. Add link: reject invalid URL first, then save valid URL without scheme
    await user.click(screen.getByRole('button', { name: t('projectDocsLinkAddBtn') }))
    await user.type(screen.getByPlaceholderText(t('projectDocsLinkTitlePlaceholder')), 'مخزن گیت‌هاب')
    await user.type(screen.getByPlaceholderText(t('projectDocsLinkUrlPlaceholder')), 'javascript:alert(1)')
    await user.click(screen.getByRole('button', { name: t('cSave') }))

    expect(screen.getByText(t('projectDocsLinkInvalidUrl'))).toBeInTheDocument()

    const urlInput = screen.getByPlaceholderText(t('projectDocsLinkUrlPlaceholder'))
    await user.clear(urlInput)
    await user.type(urlInput, 'github.com/acme/redesign')
    await user.click(screen.getByRole('button', { name: t('cSave') }))

    await waitFor(() => {
      const linkEl = screen.getByRole('link', { name: /مخزن گیت‌هاب/i })
      expect(linkEl).toHaveAttribute('href', 'https://github.com/acme/redesign')
    })

    // 3. Create normal note and decision note, then filter decisions
    await user.click(screen.getAllByRole('button', { name: t('projectDocsNoteAddBtn') })[0])
    await user.type(screen.getByPlaceholderText(t('projectDocsNoteTitlePlaceholder')), 'یادداشت جلسه اول')
    await user.type(screen.getByPlaceholderText(t('projectDocsNoteContentPlaceholder')), '## نکات\n- بررسی رنگ‌ها')
    await user.click(screen.getByRole('button', { name: t('cSave') }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'نکات' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: t('projectDocsNoteAddBtn') }))
    await user.type(screen.getByPlaceholderText(t('projectDocsNoteTitlePlaceholder')), 'توافق نهایی فاز ۱')
    await user.click(screen.getByRole('button', { name: t('projectDocsNoteTypeDecision') }))
    await user.type(screen.getByPlaceholderText(t('projectDocsNoteContentPlaceholder')), '**تایید شد**')
    await user.click(screen.getByRole('button', { name: t('cSave') }))

    await waitFor(() => {
      expect(screen.getAllByText('توافق نهایی فاز ۱').length).toBeGreaterThanOrEqual(1)
    })

    // Filter to decisions only
    await user.click(screen.getByRole('button', { name: t('projectDocsNoteFilterDecisions') }))
    expect(screen.getAllByText('توافق نهایی فاز ۱').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('یادداشت جلسه اول')).not.toBeInTheDocument()
  })

  it('exports/imports projectLinks & projectNotes with remapped projectIds and deletes them with project', async () => {
    const ws = factories.createWorkspace({ name: 'Backup WS' })
    await db.workspaces.add(ws)

    const proj = factories.createProject(ws.id, { name: 'Alpha', projectType: 'personal' })
    await db.projects.add(proj)

    await projectDocsRepo.createLink(ws.id, proj.id, {
      title: 'Docs',
      url: 'docs.example.com/guide',
      icon: 'docs',
    })
    await projectDocsRepo.createNote(ws.id, proj.id, {
      title: 'Architecture Decision',
      content: 'Use SQLite',
      noteType: 'decision',
      pinned: true,
    })

    const impact = await projectRepo.deletionImpact(proj.id)
    expect(impact.links).toBe(1)
    expect(impact.notes).toBe(1)

    const bundle = await importExport.exportWorkspace(ws.id)
    expect(bundle.projectLinks?.length).toBe(1)
    expect(bundle.projectNotes?.length).toBe(1)

    const validation = importExport.validateBundle(bundle)
    expect(validation.valid).toBe(true)

    const imported = await importExport.importBundle(validation.bundle!, 'new_workspace')
    expect(imported.counts.projectLinks).toBe(1)
    expect(imported.counts.projectNotes).toBe(1)

    const importedLinks = await projectDocsRepo.listLinksForWorkspace(imported.workspaceId)
    const importedNotes = await projectDocsRepo.listNotesForWorkspace(imported.workspaceId)
    expect(importedLinks[0].url).toBe('https://docs.example.com/guide')
    expect(importedNotes[0].noteType).toBe('decision')
    expect(importedNotes[0].pinned).toBe(true)

    // Delete original project and verify links & notes are removed
    await projectRepo.remove(proj.id)
    expect(await projectDocsRepo.listLinks(ws.id, proj.id)).toEqual([])
    expect(await projectDocsRepo.listNotes(ws.id, proj.id)).toEqual([])
  })
})

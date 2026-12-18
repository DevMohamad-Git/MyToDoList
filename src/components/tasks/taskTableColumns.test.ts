// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColumnWidthMeasureContext, TaskTableColumnId } from '@/components/tasks/taskTableColumns'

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

describe('taskTableColumns helpers', () => {
  let ALL_TASK_TABLE_COLUMN_IDS: TaskTableColumnId[]
  let TASK_TABLE_COLUMN_SPECS: typeof import('@/components/tasks/taskTableColumns').TASK_TABLE_COLUMN_SPECS
  let clearSavedColumnWidths: typeof import('@/components/tasks/taskTableColumns').clearSavedColumnWidths
  let computeColumnAutoFitWidth: typeof import('@/components/tasks/taskTableColumns').computeColumnAutoFitWidth
  let computeInitialColumnWidths: typeof import('@/components/tasks/taskTableColumns').computeInitialColumnWidths
  let loadSavedColumnWidths: typeof import('@/components/tasks/taskTableColumns').loadSavedColumnWidths
  let saveColumnWidths: typeof import('@/components/tasks/taskTableColumns').saveColumnWidths
  let createProject: typeof import('@/database/factories').createProject
  let createTask: typeof import('@/database/factories').createTask
  let useI18n: typeof import('@/i18n').useI18n

  beforeAll(async () => {
    ;({
      ALL_TASK_TABLE_COLUMN_IDS,
      TASK_TABLE_COLUMN_SPECS,
      clearSavedColumnWidths,
      computeColumnAutoFitWidth,
      computeInitialColumnWidths,
      loadSavedColumnWidths,
      saveColumnWidths,
    } = await import('@/components/tasks/taskTableColumns'))
    ;({ createProject, createTask } = await import('@/database/factories'))
    ;({ useI18n } = await import('@/i18n'))
  })

  beforeEach(() => {
    mockStorage.clear()
    useI18n.getState().setLanguage('fa')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function makeMeasureContext(overrides?: Partial<ColumnWidthMeasureContext>): ColumnWidthMeasureContext {
    return {
      headers: {
        select: 'انتخاب',
        done: 'انجام',
        title: 'عنوان کار',
        subtasks: 'زیرکارها',
        status: 'وضعیت',
        priority: 'اولویت',
        project: 'پروژه',
        dueDate: 'سررسید',
        tags: 'برچسب‌ها',
        estimate: 'مدت تخمینی',
        actions: 'عملیات',
      },
      tasks: [],
      projectById: new Map(),
      subtasksByParent: new Map(),
      language: 'fa',
      hasDelete: true,
      formatSubtasksMore: (n) => `+${n} مورد دیگر`,
      ...overrides,
    }
  }

  it('enforces safe minimum widths for status and priority and distributes remaining width across title and subtasks', () => {
    const project = createProject('ws_1', { id: 'p_1', name: 'پروژه کوتاه' })
    const task = createTask('ws_1', { id: 't_1', title: 'کار کوتاه', projectId: project.id })
    const ctx = makeMeasureContext({
      tasks: [task],
      projectById: new Map([[project.id, project]]),
    })

    const base = computeInitialColumnWidths(ALL_TASK_TABLE_COLUMN_IDS, ctx, 0)
    expect(base.status).toBeGreaterThanOrEqual(TASK_TABLE_COLUMN_SPECS.status.minWidth)
    expect(base.status).toBeGreaterThanOrEqual(148)
    expect(base.priority).toBeGreaterThanOrEqual(TASK_TABLE_COLUMN_SPECS.priority.minWidth)
    expect(base.priority).toBeGreaterThanOrEqual(96)

    const baseTotal = ALL_TASK_TABLE_COLUMN_IDS.reduce((s, col) => s + base[col], 0)
    const expanded = computeInitialColumnWidths(ALL_TASK_TABLE_COLUMN_IDS, ctx, baseTotal + 200)
    expect(expanded.title - base.title).toBe(120)
    expect(expanded.subtasks - base.subtasks).toBe(80)
    expect(expanded.status).toBe(base.status)
    expect(expanded.priority).toBe(base.priority)
  })

  it('auto-fits a column to its longest content up to maxWidth', () => {
    const longTask = createTask('ws_1', {
      id: 't_long',
      title: 'این یک عنوان بسیار طولانی برای تست تنظیم خودکار عرض ستون در جدول اکسل‌مانند است تا مطمئن شویم عرض ستون تا حد مجاز باز می‌شود',
    })
    const ctx = makeMeasureContext({ tasks: [longTask] })
    const fitted = computeColumnAutoFitWidth('title', ctx)
    expect(fitted).toBeGreaterThan(TASK_TABLE_COLUMN_SPECS.title.initialMaxWidth)
    expect(fitted).toBeLessThanOrEqual(TASK_TABLE_COLUMN_SPECS.title.maxWidth)
  })

  it('handles localStorage read/write/clear safely even when storage throws', () => {
    const base = computeInitialColumnWidths(ALL_TASK_TABLE_COLUMN_IDS, makeMeasureContext(), 0)
    saveColumnWidths('test-page', { ...base, title: 310 })
    const loaded = loadSavedColumnWidths('test-page')
    expect(loaded?.title).toBe(310)

    clearSavedColumnWidths('test-page')
    expect(loadSavedColumnWidths('test-page')).toBeNull()

    vi.spyOn(mockStorage, 'getItem').mockImplementation(() => {
      throw new Error('Quota/security error')
    })
    vi.spyOn(mockStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(mockStorage, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })

    expect(() => loadSavedColumnWidths('test-page')).not.toThrow()
    expect(loadSavedColumnWidths('test-page')).toBeNull()
    expect(() => saveColumnWidths('test-page', base)).not.toThrow()
    expect(() => clearSavedColumnWidths('test-page')).not.toThrow()
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import {
  createProject,
  createProjectExpense,
  createProjectInstallment,
  createProjectNote,
  createTask,
} from '@/database/factories'
import { useI18n } from '@/i18n'
import {
  buildProjectReportMarkdown,
  extractReportNumbers,
  verifyReportNumbersPreserved,
} from '@/services/projectReport'
import type { Attachment, TimeEntry } from '@/types'

describe('projectReport service', () => {
  beforeEach(() => {
    useI18n.getState().setLanguage('fa')
  })

  function seedRichProject() {
    const wsId = 'ws-test-1'
    const project = createProject(wsId, {
      name: 'پروژه طراحی پورتال',
      projectType: 'client',
      hasFinance: true,
      contractAmount: 10_000_000,
      clientName: 'شرکت آلفا',
      deadline: '2026-12-30T12:00:00.000Z',
      milestones: [
        {
          id: 'ms-1',
          title: 'تحویل وایرفریم',
          completed: true,
          dueDate: null,
          completedAt: '2026-12-05T10:00:00.000Z',
          order: 0,
        },
        {
          id: 'ms-2',
          title: 'استقرار نهایی',
          completed: false,
          dueDate: '2026-12-28T12:00:00.000Z',
          completedAt: null,
          order: 1,
        },
      ],
    })

    const tasks = [
      createTask(wsId, {
        projectId: project.id,
        title: 'طراحی صفحه اصلی',
        status: 'completed',
        estimatedDuration: 120,
        actualDuration: 100,
      }),
      createTask(wsId, {
        projectId: project.id,
        title: 'پیاده‌سازی درگاه پرداخت',
        status: 'in_progress',
        estimatedDuration: 180,
      }),
    ]

    const timeEntries: TimeEntry[] = [
      {
        id: 'te-1',
        workspaceId: wsId,
        taskId: tasks[0].id,
        projectId: project.id,
        startTime: '2026-12-10T09:00:00.000Z',
        endTime: '2026-12-10T10:40:00.000Z',
        duration: 100,
        sessionType: 'focus',
        note: '',
        day: '2026-12-10',
        createdAt: '2026-12-10T10:40:00.000Z',
      },
    ]

    const installments = [
      createProjectInstallment(wsId, project.id, {
        title: 'پیش‌پرداخت اول',
        amount: 4_000_000,
        status: 'received',
        receivedAt: '2026-12-02T10:00:00.000Z',
        order: 0,
      }),
      createProjectInstallment(wsId, project.id, {
        title: 'قسط تحویل نهایی',
        amount: 6_000_000,
        status: 'pending',
        dueDate: '2026-12-29T12:00:00.000Z',
        order: 1,
      }),
    ]

    const expenses = [
      createProjectExpense(wsId, project.id, {
        amount: 1_250_000,
        category: 'software_license',
        description: 'لایسنس سرور مخفی',
        date: '2026-12-04T12:00:00.000Z',
      }),
    ]

    const notes = [
      createProjectNote(wsId, project.id, {
        title: 'یادداشت محرمانه داخلی',
        content: 'محتوای خصوصی تیم درباره حاشیه سود',
        noteType: 'normal',
      }),
    ]

    const attachments: Attachment[] = [
      {
        id: 'att-1',
        workspaceId: wsId,
        taskId: null,
        projectId: project.id,
        filename: 'client-proposal.pdf',
        mimeType: 'application/pdf',
        size: 2048,
        storage: 'indexeddb',
        blobKey: 'blob-1',
        filePath: null,
        clientVisible: true,
        createdAt: '2026-12-06T10:00:00.000Z',
      },
      {
        id: 'att-2',
        workspaceId: wsId,
        taskId: null,
        projectId: project.id,
        filename: 'internal-cost-sheet.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 4096,
        storage: 'indexeddb',
        blobKey: 'blob-2',
        filePath: null,
        clientVisible: false,
        createdAt: '2026-12-07T10:00:00.000Z',
      },
    ]

    return { project, tasks, timeEntries, installments, expenses, notes, attachments }
  }

  it('never leaks expenses, net profit, normal notes, or non-clientVisible files in client report', () => {
    const data = seedRichProject()
    const report = buildProjectReportMarkdown({
      ...data,
      kind: 'client',
      language: 'fa',
    })

    // Must contain client-safe contract, installments, milestones, and clientVisible file
    expect(report).toContain('۱۰,۰۰۰,۰۰۰')
    expect(report).toContain('۴,۰۰۰,۰۰۰')
    expect(report).toContain('۶,۰۰۰,۰۰۰')
    expect(report).toContain('پیش‌پرداخت اول')
    expect(report).toContain('client-proposal.pdf')
    expect(report).toContain('تحویل وایرفریم')
    expect(report).toContain('طراحی صفحه اصلی')

    // Must NEVER contain expenses, net profit, internal notes, or private files
    expect(report).not.toContain('۱,۲۵۰,۰۰۰')
    expect(report).not.toContain('1250000')
    expect(report).not.toContain('لایسنس سرور مخفی')
    expect(report).not.toContain('۲,۷۵۰,۰۰۰')
    expect(report).not.toContain('سود خالص')
    expect(report).not.toContain('یادداشت محرمانه داخلی')
    expect(report).not.toContain('محتوای خصوصی تیم')
    expect(report).not.toContain('internal-cost-sheet.xlsx')
  })

  it('includes expenses, net profit, time comparison, notes, and all files in personal report', () => {
    const data = seedRichProject()
    const report = buildProjectReportMarkdown({
      ...data,
      kind: 'personal',
      language: 'fa',
    })

    expect(report).toContain('۱,۲۵۰,۰۰۰')
    expect(report).toContain('لایسنس سرور مخفی')
    expect(report).toContain('۲,۷۵۰,۰۰۰')
    expect(report).toContain('سود خالص')
    expect(report).toContain('مقایسه زمان برآوردشده و زمان واقعی')
    expect(report).toContain('یادداشت محرمانه داخلی')
    expect(report).toContain('محتوای خصوصی تیم درباره حاشیه سود')
    expect(report).toContain('client-proposal.pdf')
    expect(report).toContain('internal-cost-sheet.xlsx')
  })

  it('omits individual task titles in client report when includeTaskDetails is false', () => {
    const data = seedRichProject()
    const report = buildProjectReportMarkdown({
      ...data,
      kind: 'client',
      language: 'fa',
      includeTaskDetails: false,
    })

    expect(report).not.toContain('طراحی صفحه اصلی')
    expect(report).not.toContain('پیاده‌سازی درگاه پرداخت')
    expect(report).toContain('۱۰,۰۰۰,۰۰۰')
  })

  it('verifies preserved numbers across Persian/English digits and flags altered or removed numbers', () => {
    const original = 'مبلغ قرارداد: ۱۰,۰۰۰,۰۰۰ تومان و پیشرفت ۷۵٪ در تاریخ ۱۴۰۵/۰۹/۲۵.'
    const validPolished = 'مبلغ کل قرارداد معادل 10,000,000 تومان با پیشرفت 75% در تاریخ 1405/09/25 است.'
    const invalidChanged = 'مبلغ کل قرارداد معادل 9,500,000 تومان با پیشرفت 80% در تاریخ 1405/09/25 است.'
    const invalidRemoved = 'مبلغ کل قرارداد با پیشرفت 75% در تاریخ 1405/09/25 است.'

    expect(extractReportNumbers('۱۰,۰۰۰,۰۰۰ و ۷۵٪')).toEqual(['10000000', '75'])

    expect(verifyReportNumbersPreserved(original, validPolished)).toEqual({
      ok: true,
      missing: [],
      added: [],
    })

    const changedCheck = verifyReportNumbersPreserved(original, invalidChanged)
    expect(changedCheck.ok).toBe(false)
    expect(changedCheck.missing).toContain('10000000')
    expect(changedCheck.missing).toContain('75')
    expect(changedCheck.added).toContain('9500000')
    expect(changedCheck.added).toContain('80')

    const removedCheck = verifyReportNumbersPreserved(original, invalidRemoved)
    expect(removedCheck.ok).toBe(false)
    expect(removedCheck.missing).toContain('10000000')
  })

  it('includes actual hourly rates in personal report and NEVER in client report', () => {
    const data = seedRichProject()
    // receivedAmount = 4,000,000; totalExpenses = 1,250,000; actualMinutes = 120 (2 hours)
    // grossHourlyRate = 2,000,000; netHourlyRate = 1,375,000
    const personal = buildProjectReportMarkdown({
      ...data,
      actualMinutes: 120,
      kind: 'personal',
      language: 'fa',
    })
    expect(personal).toContain('درآمد ساعتی واقعی')
    expect(personal).toContain('۲,۰۰۰,۰۰۰')
    expect(personal).toContain('سود ساعتی واقعی')
    expect(personal).toContain('۱,۳۷۵,۰۰۰')

    const client = buildProjectReportMarkdown({
      ...data,
      actualMinutes: 120,
      kind: 'client',
      language: 'fa',
    })
    expect(client).not.toContain('درآمد ساعتی')
    expect(client).not.toContain('سود ساعتی')
    expect(client).not.toContain('نرخ ساعتی')
    expect(client).not.toContain('۲,۰۰۰,۰۰۰')
    expect(client).not.toContain('۱,۳۷۵,۰۰۰')
  })
})

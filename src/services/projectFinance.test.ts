import { describe, expect, it } from 'vitest'
import {
  calculateProjectActualMinutes,
  calculateProjectHourlyRates,
  collectProjectTimeEntries,
} from '@/services/projectFinance'
import type { TimeEntry } from '@/types'

function makeEntry(overrides: Partial<TimeEntry> & { id: string }): TimeEntry {
  return {
    workspaceId: 'ws-1',
    taskId: null,
    projectId: null,
    startTime: '2026-12-10T09:00:00.000Z',
    endTime: '2026-12-10T10:00:00.000Z',
    duration: 60,
    sessionType: 'focus',
    note: '',
    day: '2026-12-10',
    createdAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  }
}

describe('projectFinance: deduplicated time & actual hourly rates', () => {
  it('deduplicates timeEntries matching both projectId and projectTaskIds and includes moved-task entries', () => {
    const projectId = 'proj-1'
    const taskIds = new Set(['task-a', 'task-b'])

    const entries: TimeEntry[] = [
      // Matches both projectId and taskId — must only be counted once (45m)
      makeEntry({ id: 'e-both', projectId, taskId: 'task-a', duration: 45 }),
      // Duplicate array item with same id — must be ignored
      makeEntry({ id: 'e-both', projectId, taskId: 'task-a', duration: 45 }),
      // Task was moved to project later so entry.projectId is null, only taskId matches (30m)
      makeEntry({ id: 'e-task-only', projectId: null, taskId: 'task-b', duration: 30 }),
      // Direct project entry without taskId (15m)
      makeEntry({ id: 'e-proj-only', projectId, taskId: null, duration: 15 }),
      // Unrelated project/task — must be excluded
      makeEntry({ id: 'e-other', projectId: 'proj-other', taskId: 'task-other', duration: 120 }),
    ]

    const collected = collectProjectTimeEntries(projectId, taskIds, entries)
    expect(collected.map((e) => e.id)).toEqual(['e-both', 'e-task-only', 'e-proj-only'])

    const totalMinutes = calculateProjectActualMinutes(projectId, taskIds, entries)
    expect(totalMinutes).toBe(90)
  })

  it('computes hourly rates for no_time (0m), too_short (10m), and ready (120m)', () => {
    expect(calculateProjectHourlyRates(4_000_000, 1_000_000, 0)).toEqual({
      status: 'no_time',
      actualMinutes: 0,
      actualHours: 0,
      grossHourlyRate: null,
      netHourlyRate: null,
    })

    expect(calculateProjectHourlyRates(4_000_000, 1_000_000, 10)).toEqual({
      status: 'too_short',
      actualMinutes: 10,
      actualHours: 10 / 60,
      grossHourlyRate: null,
      netHourlyRate: null,
    })

    expect(calculateProjectHourlyRates(4_000_000, 1_000_000, 120)).toEqual({
      status: 'ready',
      actualMinutes: 120,
      actualHours: 2,
      grossHourlyRate: 2_000_000,
      netHourlyRate: 1_500_000,
    })
  })
})

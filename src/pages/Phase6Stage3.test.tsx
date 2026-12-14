// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

describe('Phase 6 Step 6-3: TaskTableView virtualization, focus tick isolation, leak cleanup, and O(N) analytics', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useFocusStore: typeof import('@/stores/focusStore').useFocusStore
  let useI18n: typeof import('@/i18n').useI18n
  let TaskTableView: typeof import('@/components/tasks/TaskTableView').TaskTableView
  let VirtualTaskList: typeof import('@/components/tasks/VirtualTaskList').VirtualTaskList
  let AppShell: typeof import('@/components/layout/AppShell').AppShell
  let DashboardPage: typeof import('@/pages/DashboardPage').DashboardPage
  let PlannerPage: typeof import('@/pages/PlannerPage').PlannerPage
  let analytics: typeof import('@/services/analytics')
  let progress: typeof import('@/services/progress')
  let recommendations: typeof import('@/services/recommendations')

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useFocusStore } = await import('@/stores/focusStore'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ TaskTableView } = await import('@/components/tasks/TaskTableView'))
    ;({ VirtualTaskList } = await import('@/components/tasks/VirtualTaskList'))
    ;({ AppShell } = await import('@/components/layout/AppShell'))
    ;({ DashboardPage } = await import('@/pages/DashboardPage'))
    ;({ PlannerPage } = await import('@/pages/PlannerPage'))
    analytics = await import('@/services/analytics')
    progress = await import('@/services/progress')
    recommendations = await import('@/services/recommendations')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    cleanup()
    useFocusStore.getState().reset()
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
      db.goals.clear(),
      db.habits.clear(),
      db.habitEntries.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.dailyReviews.clear(),
      db.attachments.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = factories.createWorkspace({ id: 'ws_p6s3', name: 'Phase 6-3 WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('virtualizes TaskTableView for 320 tasks and preserves inline toggle and status change', async () => {
    const project = factories.createProject('ws_p6s3', { id: 'p_tbl', name: 'پروژه بزرگ' })
    const tasks = Array.from({ length: 320 }, (_, i) =>
      factories.createTask('ws_p6s3', {
        id: `t_v_${i}`,
        projectId: project.id,
        title: `تسک شماره ${i}`,
        status: 'planned',
        priority: 'medium',
        order: i,
      }),
    )

    const onToggle = vi.fn()
    const onStatusChange = vi.fn()
    const onPriorityChange = vi.fn()
    const onOpen = vi.fn()
    const onDelete = vi.fn()

    const { container } = render(
      <TaskTableView
        groups={[
          { key: 'g1', label: 'گروه اول', count: 160, tasks: tasks.slice(0, 160) },
          { key: 'g2', label: 'گروه دوم', count: 160, tasks: tasks.slice(160) },
        ]}
        collapsedGroups={new Set()}
        onToggleGroupCollapse={vi.fn()}
        projectById={new Map([[project.id, project]])}
        onToggle={onToggle}
        onStatusChange={onStatusChange}
        onPriorityChange={onPriorityChange}
        onOpen={onOpen}
        onDelete={onDelete}
      />,
    )

    const tbody = container.querySelector('tbody')!
    const renderedTaskCheckboxes = within(tbody).getAllByRole('checkbox')
    // Only visible window + overscan should be in DOM, far fewer than 320
    expect(renderedTaskCheckboxes.length).toBeGreaterThan(0)
    expect(renderedTaskCheckboxes.length).toBeLessThan(40)
    expect(tbody.querySelector('tr[data-virtual-spacer="bottom"]')).toBeInTheDocument()
    expect(within(tbody).getByRole('button', { name: 'تسک شماره 0' })).toBeInTheDocument()
    expect(within(tbody).queryByRole('button', { name: 'تسک شماره 319' })).not.toBeInTheDocument()

    // Inline toggle & status change still work in virtualized rows
    fireEvent.click(within(tbody).getByRole('checkbox', { name: /انجام.*تسک شماره 0/ }))
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 't_v_0' }))

    const statusSelect = within(tbody).getByLabelText(/تغییر وضعیت.*تسک شماره 0/)
    fireEvent.change(statusSelect, { target: { value: 'in_progress' } })
    expect(onStatusChange).toHaveBeenCalledWith(expect.objectContaining({ id: 't_v_0' }), 'in_progress')

    // Scroll to bottom -> bottom tasks render and top spacer grows
    const scrollContainer = container.firstElementChild as HTMLElement
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 560, configurable: true })
    scrollContainer.scrollTop = 15_000
    fireEvent.scroll(scrollContainer)

    await waitFor(() => {
      expect(within(tbody).getByRole('button', { name: 'تسک شماره 319' })).toBeInTheDocument()
    })
    expect(tbody.querySelector('tr[data-virtual-spacer="top"]')).toBeInTheDocument()
    expect(within(tbody).queryByRole('button', { name: 'تسک شماره 0' })).not.toBeInTheDocument()
  })

  it('isolates 1-second focus timer ticks from AppShell and DashboardPage and clears interval on pause', async () => {
    const ws = useWorkspaceStore.getState().workspaces[0]
    await db.tasks.put(
      factories.createTask(ws.id, {
        id: 't_dash_1',
        title: 'کار داشبورد',
        status: 'planned',
        startDate: new Date().toISOString(),
      }),
    )

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })

    let outletRenderCount = 0
    function OutletRenderProbe() {
      outletRenderCount += 1
      return <div data-testid="outlet-probe">probe</div>
    }

    const shellRender = render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<OutletRenderProbe />} />
            <Route path="/focus" element={<div>Focus</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const initialOutletRenders = outletRenderCount
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval')

    act(() => {
      useFocusStore.getState().start(ws.id, ws.settings)
    })
    expect(setIntervalSpy).toHaveBeenCalledTimes(1)

    // Advance 4 seconds -> FocusTimerPill updates, AppShell Outlet does NOT re-render per tick
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    expect(useFocusStore.getState().elapsedSeconds).toBe(4)
    expect(outletRenderCount).toBe(initialOutletRenders)
    expect(screen.getByText('24:56')).toBeInTheDocument()

    // Pausing MUST clear the interval and stop advancing elapsedSeconds
    act(() => {
      useFocusStore.getState().pause()
    })
    expect(clearIntervalSpy).toHaveBeenCalled()
    expect(useFocusStore.getState().running).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(useFocusStore.getState().elapsedSeconds).toBe(4)

    // Countdown completion also clears interval
    act(() => {
      useFocusStore.getState().reset()
      useFocusStore.setState({ mode: 'countdown', countdownMinutes: 5 })
      useFocusStore.getState().start(ws.id, ws.settings)
    })
    const clearCountBeforeCountdownEnd = clearIntervalSpy.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000)
    })
    expect(useFocusStore.getState().running).toBe(false)
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(clearCountBeforeCountdownEnd)

    // Verify DashboardPage body doesn't re-render on 1s ticks (only ActiveFocusBanner does)
    shellRender.unmount()
    const summarySpy = vi.spyOn(analytics, 'buildDashboardSummary')

    vi.useRealTimers()
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('کار داشبورد')).toBeInTheDocument()
    })

    const summaryCallsAfterLoad = summarySpy.mock.calls.length

    act(() => {
      useFocusStore.setState({ mode: 'pomodoro', running: true, elapsedSeconds: 10 })
    })
    act(() => {
      useFocusStore.setState({ elapsedSeconds: 15 })
    })
    act(() => {
      useFocusStore.setState({ elapsedSeconds: 16 })
    })
    act(() => {
      useFocusStore.setState({ elapsedSeconds: 17 })
    })

    // Isolated ActiveFocusBanner renders the updated time while DashboardPage memoized data never re-runs
    expect(screen.getByText('24:43')).toBeInTheDocument()
    expect(summarySpy.mock.calls.length).toBe(summaryCallsAfterLoad)
  })

  it('cleans up PlannerPage window pointer listeners on unmount mid-drag and prunes VirtualTaskList items cleanly', async () => {
    const today = new Date()
    const startIso = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      10,
      0,
      0,
      0,
    ).toISOString()

    await db.tasks.put(
      factories.createTask('ws_p6s3', {
        id: 't_drag_1',
        title: 'بلوک تایم‌لاین تستی',
        status: 'planned',
        startDate: startIso,
        estimatedDuration: 60,
      }),
    )

    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const { unmount } = render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    const blockTitle = await screen.findByText('بلوک تایم‌لاین تستی')
    const blockEl = blockTitle.closest('[draggable="true"]') as HTMLElement
    expect(blockEl).toBeTruthy()

    const pointerDownEv = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    })
    fireEvent(blockEl, pointerDownEv)
    const addedPointerMove = addSpy.mock.calls.some(([type]) => type === 'pointermove')
    const addedPointerUp = addSpy.mock.calls.some(([type]) => type === 'pointerup')
    expect(addedPointerMove).toBe(true)
    expect(addedPointerUp).toBe(true)

    // Unmount mid-drag without pointerup -> cleanup effect must remove both window listeners
    unmount()
    const removedPointerMove = removeSpy.mock.calls.some(([type]) => type === 'pointermove')
    const removedPointerUp = removeSpy.mock.calls.some(([type]) => type === 'pointerup')
    expect(removedPointerMove).toBe(true)
    expect(removedPointerUp).toBe(true)

    // VirtualTaskList shrinks cleanly without errors
    const fullItems = Array.from({ length: 40 }, (_, i) => ({ id: `vt_${i}`, title: `Item ${i}` }))
    const { rerender } = render(
      <VirtualTaskList
        items={fullItems}
        getItemKey={(item) => item.id}
        renderItem={(item) => <div key={item.id}>{item.title}</div>}
      />,
    )
    rerender(
      <VirtualTaskList
        items={fullItems.slice(0, 5)}
        getItemKey={(item) => item.id}
        renderItem={(item) => <div key={item.id}>{item.title}</div>}
      />,
    )
    expect(screen.getByText('Item 0')).toBeInTheDocument()
    expect(screen.queryByText('Item 10')).not.toBeInTheDocument()
  })

  it('computes identical O(N) rollups across taskProgress, projectStats, goalStatsMap, habitStatsMap, buildDashboardSummary, and buildRecommendations', () => {
    const now = new Date('2026-12-14T12:00:00.000Z')
    const ws = factories.createWorkspace({ id: 'ws_perf', name: 'Perf WS' })
    const proj1 = factories.createProject(ws.id, {
      id: 'proj_1',
      name: 'پروژه الف',
      status: 'active',
      milestones: [
        { id: 'm1', title: 'M1', completed: true, dueDate: null, completedAt: null, order: 0 },
        { id: 'm2', title: 'M2', completed: false, dueDate: null, completedAt: null, order: 1 },
      ],
    })

    const parentTask = factories.createTask(ws.id, {
      id: 't_parent',
      projectId: proj1.id,
      title: 'والد',
      status: 'in_progress',
      estimatedDuration: 60,
    })
    const childDone = factories.createTask(ws.id, {
      id: 't_child_1',
      projectId: proj1.id,
      parentTaskId: parentTask.id,
      title: 'فرزند ۱',
      status: 'completed',
      completedAt: '2026-12-14T09:00:00.000Z',
    })
    const childTree = factories.createTask(ws.id, {
      id: 't_child_2',
      projectId: proj1.id,
      parentTaskId: parentTask.id,
      title: 'فرزند ۲',
      status: 'planned',
    })
    const grandChild1 = factories.createTask(ws.id, {
      id: 't_grand_1',
      projectId: proj1.id,
      parentTaskId: childTree.id,
      title: 'نوه ۱',
      status: 'completed',
      completedAt: '2026-12-14T09:30:00.000Z',
    })
    const grandChild2 = factories.createTask(ws.id, {
      id: 't_grand_2',
      projectId: proj1.id,
      parentTaskId: childTree.id,
      title: 'نوه ۲',
      status: 'in_progress',
    })
    const overdueGoalTask = factories.createTask(ws.id, {
      id: 't_overdue',
      projectId: proj1.id,
      goalId: 'goal_1',
      title: 'کار هدف عقب‌افتاده',
      status: 'planned',
      dueDate: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z',
    })
    const scheduledTodayTask = factories.createTask(ws.id, {
      id: 't_sched_today',
      projectId: proj1.id,
      title: 'برنامه‌ریزی امروز',
      status: 'planned',
      startDate: '2026-12-14T08:00:00.000Z',
      estimatedDuration: 90,
    })

    const habit1 = factories.createHabit(ws.id, {
      id: 'hab_1',
      title: 'مطالعه',
      frequency: 'daily',
      target: 1,
      createdAt: '2026-12-10T00:00:00.000Z',
    })
    const goal1 = factories.createGoal(ws.id, {
      id: 'goal_1',
      title: 'هدف اول',
      status: 'active',
      linkedProjectIds: [proj1.id],
      linkedHabitIds: [habit1.id],
      deadline: '2026-12-20T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
    })

    const allTasks = [
      parentTask,
      childDone,
      childTree,
      grandChild1,
      grandChild2,
      overdueGoalTask,
      scheduledTodayTask,
    ]
    const snapshot: import('@/services/analytics').WorkspaceSnapshot = {
      workspaceId: ws.id,
      settings: ws.settings,
      tasks: allTasks,
      projects: [proj1],
      goals: [goal1],
      habits: [habit1],
      habitEntries: [
        {
          id: 'he_1',
          workspaceId: ws.id,
          habitId: habit1.id,
          day: '2026-12-13',
          count: 1,
          note: '',
          createdAt: '2026-12-13T10:00:00.000Z',
        },
        {
          id: 'he_2',
          workspaceId: ws.id,
          habitId: habit1.id,
          day: '2026-12-14',
          count: 1,
          note: '',
          createdAt: '2026-12-14T10:00:00.000Z',
        },
      ],
      timeEntries: [
        {
          id: 'te_1',
          workspaceId: ws.id,
          taskId: parentTask.id,
          projectId: proj1.id,
          startTime: '2026-12-14T08:00:00.000Z',
          endTime: '2026-12-14T08:45:00.000Z',
          duration: 45,
          sessionType: 'focus',
          note: '',
          day: '2026-12-14',
          createdAt: '2026-12-14T08:45:00.000Z',
        },
      ],
      focusSessions: [
        {
          id: 'fs_1',
          workspaceId: ws.id,
          taskId: parentTask.id,
          projectId: proj1.id,
          startTime: '2026-12-14T09:00:00.000Z',
          endTime: '2026-12-14T09:25:00.000Z',
          duration: 25,
          mode: 'pomodoro',
          pomodoroCycle: 1,
          plannedDuration: 25,
          completed: true,
          interruptions: 0,
          reflection: null,
          day: '2026-12-14',
          createdAt: '2026-12-14T09:25:00.000Z',
        },
      ],
      dailyReviews: [],
      loadedAt: now.getTime(),
    }

    // Nested taskProgress: grandChild1=100, grandChild2=50 -> childTree=75; childDone=100 -> parentTask=Math.round((100+75)/2)=88
    expect(progress.taskProgress(parentTask, allTasks, allTasks)).toBe(88)

    const ctx = analytics.buildAnalyticsIndex(snapshot)
    const pMapWithCtx = analytics.projectStatsMap(snapshot, now, ctx)
    const pMapDirect = analytics.projectStatsMap(snapshot, now)
    expect(pMapWithCtx.get(proj1.id)).toEqual(pMapDirect.get(proj1.id))
    expect(pMapWithCtx.get(proj1.id)?.totalTasks).toBe(3)
    expect(pMapWithCtx.get(proj1.id)?.overdueTasks).toBe(1)

    const hMapWithCtx = analytics.habitStatsMap(snapshot, now, ctx)
    const hMapDirect = analytics.habitStatsMap(snapshot, now)
    expect(hMapWithCtx.get(habit1.id)).toEqual(hMapDirect.get(habit1.id))
    expect(hMapWithCtx.get(habit1.id)?.current).toBe(2)

    const gMapWithCtx = analytics.goalStatsMap(snapshot, now, ctx)
    const gMapDirect = analytics.goalStatsMap(snapshot, now)
    expect(gMapWithCtx.get(goal1.id)).toEqual(gMapDirect.get(goal1.id))

    const summaryWithCtx = analytics.buildDashboardSummary(snapshot, now, ctx)
    const summaryDirect = analytics.buildDashboardSummary(snapshot, now)
    expect(summaryWithCtx).toEqual(summaryDirect)
    expect(summaryWithCtx.habitsToday[0].count).toBe(1)
    expect(summaryWithCtx.overdue.map((t) => t.id)).toEqual(['t_overdue'])

    const recsWithCtx = recommendations.buildRecommendations(snapshot, now, ctx)
    const recsDirect = recommendations.buildRecommendations(snapshot, now)
    expect(recsWithCtx).toEqual(recsDirect)
    expect(recsWithCtx.some((r) => r.id === 'overdue')).toBe(true)
  })
})

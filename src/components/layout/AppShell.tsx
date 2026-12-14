import {
  Bell,
  CaretDown,
  Desktop,
  GearSix,
  List,
  MagnifyingGlass,
  Moon,
  Plus,
  SidebarSimple,
  Sun,
  Timer,
  UserCircle,
  X,
} from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { QuickSearchModal } from '@/components/layout/QuickSearchModal'
import { WorkspaceSwitcher } from '@/components/layout/WorkspaceSwitcher'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { Button, Menu } from '@/components/ui'
import {
  MORE_NAV_ITEMS,
  PRIMARY_NAV_ITEMS,
  UTILITY_NAV_ITEMS,
  type NavItem,
} from '@/config/navigation'
import { useTaskReminders } from '@/hooks/useTaskReminders'
import { useT } from '@/i18n'
import { useAppearance } from '@/stores/appearance'
import { getPhaseMinutes, useFocusStore } from '@/stores/focusStore'
import { useSettings, useWorkspaceId } from '@/stores/workspace'
import { cn } from '@/utils/cn'
import { formatTimer } from '@/utils/date'

const MORE_OPEN_STORAGE_KEY = 'flowos.sidebar.moreOpen'
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'flowos.sidebar.collapsed'
const NAV_MODULES_STORAGE_KEY = 'flowos.navigation_modules'

function readMoreOpenPreference(): boolean {
  try {
    return localStorage.getItem(MORE_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function readCollapsedPreference(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function readHiddenNavKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(NAV_MODULES_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as Record<string, boolean>
    if (!parsed || typeof parsed !== 'object') return new Set()
    return new Set(
      Object.entries(parsed)
        .filter(([, visible]) => visible === false)
        .map(([key]) => key),
    )
  } catch {
    return new Set()
  }
}

/**
 * Isolated header timer badge so 1-second focus ticks only re-render this small
 * capsule instead of the entire AppShell navigation tree or Outlet.
 */
function FocusTimerBadge() {
  const t = useT()
  const settings = useSettings()
  const running = useFocusStore((s) => s.running)
  const elapsedSeconds = useFocusStore((s) => s.elapsedSeconds)
  const mode = useFocusStore((s) => s.mode)
  const phase = useFocusStore((s) => s.phase)
  const countdownMinutes = useFocusStore((s) => s.countdownMinutes)

  if (!running) {
    return (
      <Link
        to="/focus"
        title={t('dashStartFocus')}
        aria-label={t('dashStartFocus')}
        className="liquid-glass-pill inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground transition-all duration-150 hover:bg-white/85 dark:hover:bg-white/14"
      >
        <Timer weight="regular" className="size-4 shrink-0 text-[#8499C6]" />
        <span className="hidden md:inline">{t('dashStartFocus')}</span>
      </Link>
    )
  }

  const total = getPhaseMinutes(mode, phase, countdownMinutes, settings.pomodoro) * 60
  const remaining = mode === 'stopwatch' ? elapsedSeconds : Math.max(0, total - elapsedSeconds)

  return (
    <Link
      to="/focus"
      title={t('dashActiveFocusSession')}
      className="liquid-glass-focus inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold tabular-nums transition-all duration-150 hover:brightness-105"
    >
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-white" />
      <Timer weight="duotone" className="size-4 shrink-0" />
      <span dir="ltr">{formatTimer(remaining)}</span>
    </Link>
  )
}

/** Subscribes only to `running` boolean so 1s ticks never touch the sidebar. */
function FocusRunningDot() {
  const running = useFocusStore((s) => s.running)
  if (!running) return null
  return <span className="ms-auto size-2 shrink-0 animate-pulse rounded-full bg-[#8499C6]" />
}

/**
 * Persistent Liquid Glass shell: floating smoked-glass dual-container sidebar,
 * airy top header bar with workspace & quick controls, and the routed page.
 */
export function AppShell() {
  const t = useT()
  const navigate = useNavigate()
  const [navOpen, setNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedPreference)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickSearchOpen, setQuickSearchOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState<boolean>(readMoreOpenPreference)
  const location = useLocation()
  const workspaceId = useWorkspaceId()
  const settings = useSettings()
  const theme = useAppearance((s) => s.theme)
  const setTheme = useAppearance((s) => s.setTheme)

  // Continuous background task reminders across all pages
  useTaskReminders(workspaceId)

  const hiddenKeys = readHiddenNavKeys()
  const primaryItems = PRIMARY_NAV_ITEMS.filter((item) => !hiddenKeys.has(item.key))
  const moreItems = MORE_NAV_ITEMS.filter((item) => !hiddenKeys.has(item.key))
  const utilityItems = UTILITY_NAV_ITEMS.filter((item) => !hiddenKeys.has(item.key))

  const toggleMore = () => {
    setMoreOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(MORE_OPEN_STORAGE_KEY, String(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }

  const isMoreRouteActive = moreItems.some((item) => location.pathname === item.to)
  const isAssistantRoute =
    location.pathname === '/assistant' || location.pathname.startsWith('/assistant/')

  // Shell-level focus context synchronization (isolated FocusTimerBadge handles 1s timer ticks)
  const syncContext = useFocusStore((s) => s.syncContext)

  useEffect(() => {
    syncContext(workspaceId, settings)
  }, [workspaceId, settings, syncContext])

  // Close the mobile drawer whenever the route changes.
  useEffect(() => setNavOpen(false), [location.pathname])

  // Global shortcuts: Ctrl/Cmd+K opens quick search, `n` opens quick-add.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setQuickSearchOpen((prev) => !prev)
        return
      }

      const target = event.target as HTMLElement | null
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === 'n') {
        event.preventDefault()
        setQuickAddOpen(true)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const isRailCompact = collapsed && !navOpen

  const renderNavItem = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      title={isRailCompact ? t(item.label) : undefined}
      className={({ isActive }) =>
        cn(
          'mb-1 flex items-center gap-3 rounded-full py-2.5 text-sm transition-all duration-150',
          isRailCompact ? 'justify-center px-2.5' : 'px-3.5',
          isActive
            ? 'bg-white font-semibold text-[#1E1E20] shadow-sm'
            : 'font-medium text-white/75 hover:bg-white/10 hover:text-white',
        )
      }
    >
      {({ isActive }) => (
        <>
          <item.icon
            weight={isActive ? 'duotone' : 'regular'}
            className={cn('size-[18px] shrink-0', isActive ? 'text-[#1E1E20]' : 'text-current')}
          />
          {!isRailCompact ? <span className="truncate">{t(item.label)}</span> : null}
          {!isRailCompact && item.to === '/focus' ? <FocusRunningDot /> : null}
        </>
      )}
    </NavLink>
  )

  return (
    <div className="flex h-full overflow-hidden">
      {/* Mobile drawer backdrop */}
      {navOpen ? (
        <div
          className="fixed inset-0 z-30 bg-black/45 backdrop-blur-xs lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      {/* Floating Smoked Liquid Glass Sidebar (2 separate vertical containers) */}
      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-40 flex shrink-0 flex-col gap-3 transition-all duration-200 max-lg:w-68 max-lg:p-3 lg:static lg:!translate-x-0 lg:p-3 lg:pe-0',
          isRailCompact ? 'lg:w-[88px]' : 'lg:w-64',
          // Off-canvas only below `lg`. Hide-transforms are max-lg-scoped so they
          // cannot override desktop placement (rtl: variants otherwise win and shove
          // the rail off-screen in Persian).
          navOpen ? 'translate-x-0' : 'max-lg:-translate-x-full max-lg:rtl:translate-x-full',
        )}
      >
        {/* Top floating container: Main navigation */}
        <div className="liquid-glass-dark flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] p-2.5">
          {/* Sidebar rail header: brand badge + collapse / mobile close */}
          <div
            className={cn(
              'mb-2 flex items-center px-1.5 pt-1',
              isRailCompact ? 'justify-center' : 'justify-between',
            )}
          >
            {!isRailCompact ? (
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-[#8499C6] to-[#DF8A7E] text-xs font-bold text-white shadow-xs">
                  F
                </span>
                <span className="text-sm font-bold tracking-tight text-white">FlowOS</span>
              </div>
            ) : null}

            <button
              type="button"
              aria-label={isRailCompact ? t('shellExpandNav') : t('shellCollapseNav')}
              title={isRailCompact ? t('shellExpandNav') : t('shellCollapseNav')}
              onClick={toggleCollapsed}
              className="hidden size-8 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white lg:inline-flex"
            >
              <SidebarSimple weight="regular" className="size-4" />
            </button>

            <button
              type="button"
              aria-label={t('shellCloseNav')}
              onClick={() => setNavOpen(false)}
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white lg:hidden"
            >
              <X weight="regular" className="size-4" />
            </button>
          </div>

          <nav className="no-scrollbar flex flex-1 flex-col overflow-y-auto px-0.5 py-1">
            <div>{primaryItems.map(renderNavItem)}</div>

            {moreItems.length > 0 ? (
              <div className="mt-2 border-t border-white/10 pt-2">
                <button
                  type="button"
                  onClick={toggleMore}
                  aria-expanded={moreOpen}
                  aria-label={t('shellMore')}
                  title={isRailCompact ? t('shellMore') : undefined}
                  className={cn(
                    'mb-1 flex w-full cursor-pointer items-center gap-3 rounded-full py-2.5 text-sm font-medium transition-all duration-150',
                    isRailCompact ? 'justify-center px-2.5' : 'px-3.5',
                    isMoreRouteActive && !moreOpen
                      ? 'bg-white/12 text-white'
                      : 'text-white/70 hover:bg-white/10 hover:text-white',
                  )}
                >
                  <CaretDown
                    weight="regular"
                    className={cn(
                      'size-4 shrink-0 transition-transform duration-150',
                      !moreOpen && '-rotate-90 rtl:rotate-90',
                    )}
                  />
                  {!isRailCompact ? <span>{t('shellMore')}</span> : null}
                  {!isRailCompact && isMoreRouteActive && !moreOpen ? (
                    <span className="ms-auto size-1.5 rounded-full bg-[#8499C6]" />
                  ) : null}
                </button>

                {moreOpen ? <div className="mt-0.5">{moreItems.map(renderNavItem)}</div> : null}
              </div>
            ) : null}
          </nav>
        </div>

        {/* Bottom floating container: Utility tools (Assistant & Settings) */}
        <div className="liquid-glass-dark shrink-0 rounded-[28px] p-2.5">
          <div>{utilityItems.map(renderNavItem)}</div>
          {!isRailCompact ? (
            <div className="mt-1 border-t border-white/10 px-3 pt-2 text-[11px] text-white/50">
              {t('shellFooter')}
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Airy Top Liquid Glass Header Bar */}
        <header className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2 sm:px-6">
          {/* Start side: Mobile nav trigger + Brand + Workspace switcher capsule */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              aria-label={t('shellOpenNav')}
              onClick={() => setNavOpen(true)}
              className="liquid-glass-pill inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-all hover:bg-white/85 dark:hover:bg-white/14 lg:hidden"
            >
              <List weight="regular" className="size-4" />
            </button>

            <Link
              to="/"
              className="flex shrink-0 items-center gap-2 rounded-full pe-1 transition-opacity hover:opacity-85 lg:hidden"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-[#8499C6] to-[#DF8A7E] text-xs font-bold text-white shadow-xs">
                F
              </span>
              <span className="hidden text-sm font-bold tracking-tight sm:inline">FlowOS</span>
            </Link>

            <WorkspaceSwitcher />
          </div>

          {/* End side: Pill controls (Search, Quick Create, Focus Badge, Status, Quick Settings) */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setQuickSearchOpen(true)}
              aria-label={t('shellQuickSearch')}
              title={`${t('shellQuickSearch')} (Ctrl+K)`}
              className="liquid-glass-pill inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-3 text-xs font-medium text-muted-foreground transition-all duration-150 hover:bg-white/85 hover:text-foreground dark:hover:bg-white/14"
            >
              <MagnifyingGlass weight="regular" className="size-4 shrink-0" />
              <span className="hidden md:inline">{t('shellQuickSearch')}</span>
              <kbd
                className="hidden rounded-full border border-border/60 bg-muted/60 px-1.5 py-0.5 text-[10px] font-normal lg:inline"
                dir="ltr"
              >
                Ctrl+K
              </kbd>
            </button>

            <Button
              variant="primary"
              size="sm"
              aria-label={t('shellNewTask')}
              onClick={() => setQuickAddOpen(true)}
              className="h-9 gap-1.5 px-3 sm:px-3.5"
            >
              <Plus weight="bold" className="size-4 shrink-0" />
              <span className="hidden sm:inline">{t('shellNewTask')}</span>
              <kbd
                className="hidden rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-normal xl:inline"
                dir="ltr"
              >
                N
              </kbd>
            </Button>

            <FocusTimerBadge />

            <Menu
              align="right"
              trigger={
                <button
                  type="button"
                  aria-label={t('shellStatusTitle')}
                  title={t('shellStatusTitle')}
                  className="liquid-glass-pill inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-foreground transition-all duration-150 hover:bg-white/85 dark:hover:bg-white/14"
                >
                  <Bell weight="regular" className="size-4" />
                </button>
              }
              items={[
                {
                  label: t('shellLocalStorageActive'),
                  disabled: true,
                  onSelect: () => {},
                },
                {
                  separated: true,
                  label: t('dashOverdue'),
                  onSelect: () => navigate('/tasks?filter=overdue'),
                },
                {
                  label: t('navReviews'),
                  onSelect: () => navigate('/reviews'),
                },
              ]}
            />

            <Menu
              align="right"
              trigger={
                <button
                  type="button"
                  aria-label={t('shellQuickSettings')}
                  title={t('shellQuickSettings')}
                  className="liquid-glass-pill inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-foreground transition-all duration-150 hover:bg-white/85 dark:hover:bg-white/14"
                >
                  <UserCircle weight="duotone" className="size-5 text-[#8499C6]" />
                </button>
              }
              items={[
                {
                  label: t('shellThemeLight'),
                  icon: <Sun weight={theme === 'light' ? 'duotone' : 'regular'} className="size-4" />,
                  onSelect: () => setTheme('light'),
                },
                {
                  label: t('shellThemeDark'),
                  icon: <Moon weight={theme === 'dark' ? 'duotone' : 'regular'} className="size-4" />,
                  onSelect: () => setTheme('dark'),
                },
                {
                  label: t('shellThemeSystem'),
                  icon: <Desktop weight={theme === 'system' ? 'duotone' : 'regular'} className="size-4" />,
                  onSelect: () => setTheme('system'),
                },
                {
                  separated: true,
                  label: t('navSettings'),
                  icon: <GearSix weight="regular" className="size-4" />,
                  onSelect: () => navigate('/settings'),
                },
              ]}
            />
          </div>
        </header>

        <main
          className={cn(
            'min-h-0 min-w-0 flex-1',
            isAssistantRoute ? 'overflow-hidden' : 'overflow-y-auto',
          )}
        >
          <div
            className={cn(
              'mx-auto w-full max-w-[1600px]',
              isAssistantRoute ? 'h-full' : 'p-4 pt-2 sm:p-6 sm:pt-3',
            )}
          >
            <Outlet />
          </div>
        </main>
      </div>

      <QuickAddDialog open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
      <QuickSearchModal open={quickSearchOpen} onClose={() => setQuickSearchOpen(false)} />
    </div>
  )
}

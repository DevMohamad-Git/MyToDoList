import { ChevronDown, Menu as MenuIcon, Plus, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { QuickSearchModal } from '@/components/layout/QuickSearchModal'
import { WorkspaceSwitcher } from '@/components/layout/WorkspaceSwitcher'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { Button } from '@/components/ui'
import {
  MORE_NAV_ITEMS,
  PRIMARY_NAV_ITEMS,
  UTILITY_NAV_ITEMS,
  type NavItem,
} from '@/config/navigation'
import { useTaskReminders } from '@/hooks/useTaskReminders'
import { useT } from '@/i18n'
import { getPhaseMinutes, useFocusStore } from '@/stores/focusStore'
import { useSettings, useWorkspaceId } from '@/stores/workspace'
import { cn } from '@/utils/cn'
import { formatTimer } from '@/utils/date'

const MORE_OPEN_STORAGE_KEY = 'flowos.sidebar.moreOpen'

function readMoreOpenPreference(): boolean {
  try {
    return localStorage.getItem(MORE_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

/**
 * Isolated sidebar timer pill so 1-second focus ticks only re-render this small badge
 * instead of the entire AppShell navigation tree.
 */
function FocusTimerPill() {
  const settings = useSettings()
  const running = useFocusStore((s) => s.running)
  const elapsedSeconds = useFocusStore((s) => s.elapsedSeconds)
  const mode = useFocusStore((s) => s.mode)
  const phase = useFocusStore((s) => s.phase)
  const countdownMinutes = useFocusStore((s) => s.countdownMinutes)

  if (!running) return null

  const total = getPhaseMinutes(mode, phase, countdownMinutes, settings.pomodoro) * 60
  const remaining = mode === 'stopwatch' ? elapsedSeconds : Math.max(0, total - elapsedSeconds)

  return (
    <span className="ms-auto flex items-center gap-1.5 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-accent">
      <span className="size-1.5 rounded-full bg-accent animate-ping" />
      {formatTimer(remaining)}
    </span>
  )
}

/**
 * Persistent shell: workspace switcher, navigation, and the routed page.
 *
 * The sidebar is a fixed rail on desktop and a slide-over on narrow screens, so
 * the same navigation serves both without a second component tree.
 */
export function AppShell() {
  const t = useT()
  const [navOpen, setNavOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickSearchOpen, setQuickSearchOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState<boolean>(readMoreOpenPreference)
  const location = useLocation()
  const workspaceId = useWorkspaceId()
  const settings = useSettings()

  // Continuous background task reminders across all pages
  useTaskReminders(workspaceId)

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

  const isMoreRouteActive = MORE_NAV_ITEMS.some((item) => location.pathname === item.to)
  const isAssistantRoute =
    location.pathname === '/assistant' || location.pathname.startsWith('/assistant/')

  // Shell-level focus context synchronization (isolated FocusTimerPill handles 1s timer ticks)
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

  const renderNavItem = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
          isActive
            ? 'bg-accent/12 text-accent'
            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        )
      }
    >
      <item.icon className="size-4 shrink-0" />
      <span>{t(item.label)}</span>
      {item.to === '/focus' ? <FocusTimerPill /> : null}
    </NavLink>
  )

  return (
    <div className="flex h-full overflow-hidden bg-background">
      {/* Mobile drawer backdrop */}
      {navOpen ? (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-40 flex w-60 shrink-0 flex-col border-e border-border bg-card shadow-xl transition-transform lg:static lg:!translate-x-0 lg:shadow-none',
          // Off-canvas only below `lg`. Hide-transforms are max-lg-scoped so they
          // cannot override desktop placement (rtl: variants otherwise win and shove
          // the rail off-screen in Persian).
          navOpen ? 'translate-x-0' : 'max-lg:-translate-x-full max-lg:rtl:translate-x-full',
        )}
      >
        <div className="flex items-center justify-between gap-2 px-3 py-3">
          <WorkspaceSwitcher />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('shellCloseNav')}
            className="lg:hidden"
            onClick={() => setNavOpen(false)}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="space-y-1.5 px-3 pb-2">
          <Button variant="primary" className="w-full" onClick={() => setQuickAddOpen(true)}>
            <Plus className="size-4" />
            {t('shellNewTask')}
            <kbd className="ms-auto rounded bg-black/20 px-1 text-[10px] font-normal">N</kbd>
          </Button>
          <button
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            className="flex w-full items-center gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
          >
            <Search className="size-3.5 shrink-0" />
            <span className="truncate">{t('shellQuickSearch')}</span>
            <kbd className="ms-auto rounded border border-border/70 bg-muted/60 px-1 text-[10px] font-normal" dir="ltr">
              Ctrl+K
            </kbd>
          </button>
        </div>

        <nav className="flex flex-1 flex-col overflow-y-auto px-2 py-2">
          <div>{PRIMARY_NAV_ITEMS.map(renderNavItem)}</div>

          <div className="mt-2 border-t border-border/60 pt-2">
            <button
              type="button"
              onClick={toggleMore}
              aria-expanded={moreOpen}
              className={cn(
                'mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors cursor-pointer',
                isMoreRouteActive && !moreOpen
                  ? 'text-accent hover:bg-muted/60'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              <ChevronDown
                className={cn('size-4 shrink-0 transition-transform', !moreOpen && '-rotate-90 rtl:rotate-90')}
              />
              <span>{t('shellMore')}</span>
              {isMoreRouteActive && !moreOpen ? (
                <span className="ms-auto size-1.5 rounded-full bg-accent" />
              ) : null}
            </button>

            {moreOpen ? <div className="mt-0.5">{MORE_NAV_ITEMS.map(renderNavItem)}</div> : null}
          </div>

          <div className="mt-auto border-t border-border/60 pt-2">
            {UTILITY_NAV_ITEMS.map(renderNavItem)}
          </div>
        </nav>

        <div className="border-t border-border px-3 py-2.5 text-[11px] text-muted-foreground">
          {t('shellFooter')}
        </div>
      </aside>

      <div className="flex min-w-0 min-h-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2 lg:hidden">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('shellOpenNav')}
            className="shrink-0"
            onClick={() => setNavOpen(true)}
          >
            <MenuIcon className="size-4" />
          </Button>
          <span className="text-sm font-semibold">FlowOS</span>
          <div className="ms-auto flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('shellQuickSearch')}
              onClick={() => setQuickSearchOpen(true)}
            >
              <Search className="size-4" />
            </Button>
            <Button
              variant="primary"
              size="icon-sm"
              aria-label={t('shellNewTask')}
              onClick={() => setQuickAddOpen(true)}
            >
              <Plus className="size-4" />
            </Button>
          </div>
        </header>

        <main
          className={cn(
            'min-w-0 flex-1 min-h-0',
            isAssistantRoute ? 'overflow-hidden' : 'overflow-y-auto',
          )}
        >
          <div
            className={cn(
              'mx-auto w-full max-w-[1600px]',
              isAssistantRoute ? 'h-full' : 'p-4 sm:p-6',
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

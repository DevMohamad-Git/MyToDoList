import { ArrowElbowDownLeft, CheckCircle, Circle, MagnifyingGlass } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Input, Modal } from '@/components/ui'
import { PRIORITY_DOT } from '@/config/constants'
import { ALL_NAV_ITEMS, type NavItem } from '@/config/navigation'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { taskStatusLabel, useT } from '@/i18n'
import { taskRepo } from '@/storage/taskRepo'
import { useWorkspaceId } from '@/stores/workspace'
import type { Task } from '@/types'
import { cn } from '@/utils/cn'

type SearchResultItem =
  | { kind: 'page'; id: string; item: NavItem }
  | { kind: 'task'; id: string; task: Task }

export function QuickSearchModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const workspaceId = useWorkspaceId()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const tasks = useReactiveQuery(
    () => (open ? taskRepo.allForWorkspace(workspaceId) : Promise.resolve([] as Task[])),
    [workspaceId, open],
    [] as Task[],
    { entities: ['task'], workspaceId },
  )

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
    }
  }, [open])

  const normalized = query.trim().toLowerCase()

  const matchedPages = useMemo(() => {
    if (!normalized) return ALL_NAV_ITEMS
    return ALL_NAV_ITEMS.filter((item) => {
      const label = t(item.label).toLowerCase()
      const path = item.to.toLowerCase()
      const kw = item.keywords?.some((k) => k.toLowerCase().includes(normalized))
      return label.includes(normalized) || path.includes(normalized) || Boolean(kw)
    })
  }, [normalized, t])

  const matchedTasks = useMemo(() => {
    const pool = (tasks ?? []).filter((task) => !task.archived)
    if (!normalized) {
      return pool
        .filter((task) => task.status !== 'completed' && task.status !== 'cancelled')
        .slice(0, 8)
    }
    return pool
      .filter((task) => {
        const title = task.title.toLowerCase()
        const desc = task.description?.toLowerCase() ?? ''
        const tags = task.tags?.some((tag) => tag.toLowerCase().includes(normalized))
        return title.includes(normalized) || desc.includes(normalized) || Boolean(tags)
      })
      .slice(0, 15)
  }, [tasks, normalized])

  const results = useMemo<SearchResultItem[]>(() => {
    const out: SearchResultItem[] = []
    for (const item of matchedPages) {
      out.push({ kind: 'page', id: `page:${item.key}`, item })
    }
    for (const task of matchedTasks) {
      out.push({ kind: 'task', id: `task:${task.id}`, task })
    }
    return out
  }, [matchedPages, matchedTasks])

  useEffect(() => {
    setActiveIndex(0)
  }, [normalized])

  function selectResult(entry: SearchResultItem) {
    if (entry.kind === 'page') {
      navigate(entry.item.to)
    } else {
      navigate(`/tasks?task=${encodeURIComponent(entry.task.id)}`)
    }
    onClose()
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const current = results[activeIndex] ?? results[0]
      if (current) selectResult(current)
    }
  }

  let runningIndex = -1

  return (
    <Modal open={open} onClose={onClose} size="md">
      <div className="flex flex-col gap-3" onKeyDown={handleKeyDown}>
        <div className="relative flex items-center">
          <MagnifyingGlass
            weight="regular"
            className="pointer-events-none absolute start-3.5 size-4 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('quickSearchPlaceholder')}
            className="ps-10"
            aria-label={t('shellQuickSearch')}
          />
        </div>

        <div className="max-h-[55vh] space-y-3 overflow-y-auto">
          {results.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{t('quickSearchEmpty')}</p>
          ) : null}

          {matchedPages.length > 0 && (
            <div>
              <p className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">
                {t('quickSearchPages')}
              </p>
              <div className="space-y-0.5">
                {matchedPages.map((item) => {
                  runningIndex += 1
                  const idx = runningIndex
                  const active = idx === activeIndex
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectResult({ kind: 'page', id: `page:${item.key}`, item })}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2 text-start text-sm transition-colors',
                        active
                          ? 'bg-accent/14 text-accent'
                          : 'text-foreground hover:bg-muted/65',
                      )}
                    >
                      <item.icon weight={active ? 'duotone' : 'regular'} className="size-4 shrink-0" />
                      <span className="truncate font-medium">{t(item.label)}</span>
                      {active && (
                        <ArrowElbowDownLeft weight="regular" className="ms-auto size-3.5 opacity-70" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {matchedTasks.length > 0 && (
            <div>
              <p className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">
                {t('quickSearchTasks')}
              </p>
              <div className="space-y-0.5">
                {matchedTasks.map((task) => {
                  runningIndex += 1
                  const idx = runningIndex
                  const active = idx === activeIndex
                  const done = task.status === 'completed'
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectResult({ kind: 'task', id: `task:${task.id}`, task })}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2 text-start text-sm transition-colors',
                        active
                          ? 'bg-accent/14 text-accent'
                          : 'text-foreground hover:bg-muted/65',
                      )}
                    >
                      {done ? (
                        <CheckCircle weight="duotone" className="size-4 shrink-0 text-emerald-500" />
                      ) : (
                        <Circle weight="regular" className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className={cn('min-w-0 flex-1 truncate', done && 'text-muted-foreground line-through')}>
                        {task.title}
                      </span>
                      <span className={cn('size-2 shrink-0 rounded-full', PRIORITY_DOT[task.priority])} />
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {taskStatusLabel(task.status)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
          {t('quickSearchHint')}
        </div>
      </div>
    </Modal>
  )
}

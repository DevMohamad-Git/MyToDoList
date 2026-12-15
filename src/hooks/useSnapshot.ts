import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { loadSnapshot, type WorkspaceSnapshot } from '@/services/analytics'
import { useWorkspace } from '@/stores/workspace'

const SNAPSHOT_ENTITIES = [
  'task',
  'project',
  'projectInstallment',
  'goal',
  'habit',
  'habitEntry',
  'timeEntry',
  'focusSession',
  'dailyReview',
] as const

/**
 * Reactive workspace snapshot.
 *
 * `loadSnapshot` issues its reads through the active storage layer, so wrapping
 * it in `useReactiveQuery` keeps the whole analytics layer automatically in sync
 * via Dexie liveQuery in browser mode or SSE/mutation events in server mode.
 *
 * Returns `undefined` on the first render while the read is in flight.
 */
export function useSnapshot(): WorkspaceSnapshot | undefined {
  const workspace = useWorkspace()
  return useReactiveQuery(
    () => loadSnapshot(workspace),
    // `updatedAt` changes when settings change, which every derivation depends on.
    [workspace.id, workspace.updatedAt],
    undefined,
    { entities: SNAPSHOT_ENTITIES, workspaceId: workspace.id },
  )
}

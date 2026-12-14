import { ArrowsClockwise, Warning } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ErrorBoundary } from '@/components/layout/ErrorBoundary'
import { MigrationWizardModal } from '@/components/migration/MigrationWizardModal'
import { Button, Card, Toaster } from '@/components/ui'
import { useI18n, useT } from '@/i18n'
import { AchievementsPage } from '@/pages/AchievementsPage'
import { AssistantPage } from '@/pages/AssistantPage'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { FocusPage } from '@/pages/FocusPage'
import { GoalsPage } from '@/pages/GoalsPage'
import { HabitsPage } from '@/pages/HabitsPage'
import { PlannerPage } from '@/pages/PlannerPage'
import { ProjectDetailPage } from '@/pages/ProjectDetailPage'
import { ProjectsPage } from '@/pages/ProjectsPage'
import { ReviewsPage } from '@/pages/ReviewsPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { TasksPage } from '@/pages/TasksPage'
import { clearServerConnectionError, useStorageRuntimeStore } from '@/storage/driver'
import { useAssistantStore } from '@/stores/assistantStore'
import { useWorkspaceStore } from '@/stores/workspace'
import { detectStartupStorageState, type MigrationCounts } from '@/services/migration'

/**
 * Application root.
 *
 * Rendering is gated on `bootstrap()` because every page assumes an active
 * workspace exists; resolving that once here keeps the null-check out of all
 * eleven routes.
 */
export function App() {
  const phase = useWorkspaceStore((s) => s.phase)
  const error = useWorkspaceStore((s) => s.error)
  const bootstrap = useWorkspaceStore((s) => s.bootstrap)
  const language = useI18n((s) => s.language)
  const serverConnectionError = useStorageRuntimeStore((s) => s.serverConnectionError)
  const [migrationPrompt, setMigrationPrompt] = useState<{
    open: boolean
    dataDir?: string
    counts?: MigrationCounts | null
  }>({ open: false })

  useEffect(() => {
    if (typeof window !== 'undefined' && window.history?.replaceState && window.location.search) {
      try {
        const url = new URL(window.location.href)
        if (url.searchParams.has('launch')) {
          url.searchParams.delete('launch')
          const cleanUrl = `${url.pathname}${url.search}${url.hash}`
          window.history.replaceState(null, '', cleanUrl)
        }
      } catch {
        // Ignore URL cleanup errors
      }
    }
  }, [])

  const runStartup = useCallback(
    async (isCancelled?: () => boolean) => {
      const resolution = await detectStartupStorageState()
      if (isCancelled?.()) return
      if (resolution.action === 'needs_migration') {
        setMigrationPrompt({
          open: true,
          dataDir: resolution.dataDir,
          counts: resolution.browserCounts,
        })
        return
      }
      await bootstrap()
      void useAssistantStore.getState().syncSecretsOnStartup()
    },
    [bootstrap],
  )

  useEffect(() => {
    let cancelled = false
    void runStartup(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [runStartup])

  // Keep the browser tab title in the active language.
  useEffect(() => {
    document.title =
      language === 'fa' ? 'FlowOS — سیستم بهره‌وری شخصی' : 'FlowOS'
  }, [language])

  const migrationModal = (
    <MigrationWizardModal
      open={migrationPrompt.open}
      dataDir={migrationPrompt.dataDir}
      initialCounts={migrationPrompt.counts}
      onClose={() => {
        setMigrationPrompt((prev) => ({ ...prev, open: false }))
        if (useWorkspaceStore.getState().phase === 'loading') {
          void bootstrap()
        }
      }}
      onCompleted={async () => {
        clearServerConnectionError()
        await bootstrap()
        void useAssistantStore.getState().syncSecretsOnStartup()
      }}
    />
  )

  if (phase === 'error' || serverConnectionError) {
    return (
      <StartupError
        message={serverConnectionError ?? error ?? 'FlowOS could not start.'}
        onRetry={() => {
          clearServerConnectionError()
          useWorkspaceStore.setState({ phase: 'loading', error: null })
          void runStartup()
        }}
      />
    )
  }

  if (phase === 'loading') {
    return (
      <>
        <SplashScreen />
        {migrationModal}
        <Toaster />
      </>
    )
  }

  return (
    <BrowserRouter>
      <ErrorBoundary fallbackTitle="خطایی در بارگذاری این صفحه رخ داده است">
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="planner" element={<PlannerPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:projectId" element={<ProjectDetailPage />} />
            <Route path="goals" element={<GoalsPage />} />
            <Route path="habits" element={<HabitsPage />} />
            <Route path="focus" element={<FocusPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="reviews" element={<ReviewsPage />} />
            <Route path="achievements" element={<AchievementsPage />} />
            <Route path="assistant" element={<AssistantPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </ErrorBoundary>
      {migrationModal}
      <Toaster />
    </BrowserRouter>
  )
}

function SplashScreen() {
  return (
    <div className="flex h-full items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-3">
        <div className="size-8 animate-spin rounded-full border-2 border-muted border-t-accent" />
        <p className="text-sm text-muted-foreground">Opening your workspace…</p>
      </div>
    </div>
  )
}

function StartupError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  const t = useT()
  return (
    <div className="flex h-full items-center justify-center bg-background p-6">
      <Card className="max-w-md p-6">
        <div className="flex items-start gap-3">
          <Warning weight="duotone" className="mt-0.5 size-5 shrink-0 text-rose-500 dark:text-rose-400" />
          <div>
            <h1 className="text-sm font-semibold">{t('serverUnavailableTitle')}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">{message}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={onRetry}>
                <ArrowsClockwise weight="regular" className="size-4" />
                {t('serverRetryBtn')}
              </Button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

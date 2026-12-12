import { AlertTriangle, HardDrive, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ErrorBoundary } from '@/components/layout/ErrorBoundary'
import { MigrationWizardModal } from '@/components/migration/MigrationWizardModal'
import { Button, Card, Toaster } from '@/components/ui'
import { useI18n, useT } from '@/i18n'
import { requestPersistentStorage } from '@/database/db'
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
import {
  clearServerConnectionError,
  isServerStorage,
  switchToBrowserMode,
  useStorageDriver,
  useStorageRuntimeStore,
} from '@/storage/driver'
import { useWorkspaceStore } from '@/stores/workspace'
import { initAutoBackup } from '@/services/autoBackup'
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
  const driver = useStorageDriver()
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

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const resolution = await detectStartupStorageState()
      if (cancelled) return
      await bootstrap()
      if (cancelled) return
      if (!isServerStorage()) {
        // Ask once; a local-first app that gets evicted under disk pressure loses data.
        void requestPersistentStorage()
      }
      if (resolution.action === 'needs_migration') {
        setMigrationPrompt({
          open: true,
          dataDir: resolution.dataDir,
          counts: resolution.browserCounts,
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bootstrap])

  useEffect(() => {
    if (phase !== 'ready' || driver === 'server') return
    return initAutoBackup()
  }, [phase, driver])

  // Keep the browser tab title in the active language.
  useEffect(() => {
    document.title =
      language === 'fa' ? 'FlowOS — سیستم بهره‌وری شخصی' : 'FlowOS'
  }, [language])

  if (phase === 'loading') return <SplashScreen />
  if (phase === 'error' || (driver === 'server' && serverConnectionError)) {
    return (
      <StartupError
        message={
          (driver === 'server' ? serverConnectionError : null) ??
          error ??
          'FlowOS could not start.'
        }
        isServerMode={driver === 'server'}
        onRetry={() => {
          clearServerConnectionError()
          void bootstrap()
        }}
        onReturnToBrowser={() => {
          switchToBrowserMode()
          void bootstrap()
        }}
      />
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
      <MigrationWizardModal
        open={migrationPrompt.open}
        dataDir={migrationPrompt.dataDir}
        initialCounts={migrationPrompt.counts}
        onClose={() => setMigrationPrompt((prev) => ({ ...prev, open: false }))}
        onCompleted={async () => {
          clearServerConnectionError()
          await bootstrap()
        }}
      />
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
  isServerMode,
  onRetry,
  onReturnToBrowser,
}: {
  message: string
  isServerMode: boolean
  onRetry: () => void
  onReturnToBrowser: () => void
}) {
  const t = useT()
  return (
    <div className="flex h-full items-center justify-center bg-background p-6">
      <Card className="max-w-md p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-400" />
          <div>
            <h1 className="text-sm font-semibold">
              {isServerMode ? t('serverUnavailableTitle') : 'FlowOS could not start'}
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">{message}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={onRetry}>
                <RefreshCw className="size-4" />
                {isServerMode ? t('serverRetryBtn') : 'Reload'}
              </Button>
              {isServerMode && (
                <Button variant="outline" onClick={onReturnToBrowser}>
                  <HardDrive className="size-4" />
                  {t('serverReturnToBrowser')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import {
  Archive,
  ArrowCounterClockwise,
  ArrowsClockwise,
  Bell,
  CaretDown,
  CaretUp,
  Check,
  CheckCircle,
  Clock,
  ClockCounterClockwise,
  Coffee,
  Database,
  DownloadSimple,
  Eye,
  EyeSlash,
  Flame,
  FloppyDisk,
  FolderOpen,
  GearSix,
  HardDrive,
  Hourglass,
  Laptop,
  Lightning,
  Medal,
  Moon,
  Palette,
  Paperclip,
  Scales,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  Sun,
  Target,
  Timer,
  Translate,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  JalaliTimePicker,
  Modal,
  PageHeader,
  SegmentedControl,
  Select,
  Slider,
  StatTile,
  Toggle,
  toast,
} from '@/components/ui'
import {
  ACCENT_COLORS,
  DEFAULT_SCORING_WEIGHTS,
  SCHEMA_VERSION,
} from '@/config/constants'
import { LANGUAGES, t, useI18n, useT, type TranslationKey } from '@/i18n'
import { seedDemoWorkspace } from '@/database/seed'
import {
  exportFilename,
  exportWorkspace,
  importBundle,
  parseAndValidate,
  serializeBundle,
  type ExportBundle,
  type ExportOptions,
  type ValidationResult,
} from '@/services/importExport'
import { normalizeScoringWeights } from '@/services/scoring'
import {
  diagnoseWorkspace,
  optimizeAndVacuumWorkspace,
  createLocalSnapshot,
  listSnapshots,
  restoreFromSnapshot,
  deleteSnapshot,
  clearAllSnapshots,
  type DatabaseDiagnostics,
  type LocalSnapshotMeta,
} from '@/services/dbMaintenance'
import { isServerStorage } from '@/storage/driver'
import { downloadBlob, pickTextFile } from '@/storage/fileSystem'
import {
  serverStorageRepo,
  type ServerAttachmentItem,
  type ServerBackupItem,
  type ServerStorageOverview,
} from '@/storage/serverStorageRepo'
import { workspaceRepo, type DeepPartial } from '@/storage/workspaceRepo'
import { achievementRepo } from '@/storage/reviewRepo'
import { AssistantSettingsCard } from '@/components/assistant/AssistantSettingsCard'
import {
  DEFAULT_FONT_SIZE,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  useAppearance,
} from '@/stores/appearance'
import { useFocusStore } from '@/stores/focusStore'
import { useWorkspace, useWorkspaceStore } from '@/stores/workspace'
import type { ScoringWeights, WeekDay, WorkspaceSettings } from '@/types'
import { cn } from '@/utils/cn'
import { formatBytes } from '@/utils/date'

interface ScoringPreset {
  id: string
  titleKey: TranslationKey
  descKey: TranslationKey
  icon: typeof Medal
  weights: ScoringWeights
}

const SCORING_PRESETS: ScoringPreset[] = [
  {
    id: 'balanced',
    titleKey: 'setPresetBalanced',
    descKey: 'setPresetBalancedDesc',
    icon: Scales,
    weights: {
      taskCompletion: 30,
      priorityCompletion: 25,
      deadlineDiscipline: 15,
      timeEfficiency: 10,
      focusTime: 10,
      consistency: 10,
    },
  },
  {
    id: 'deadlines',
    titleKey: 'setPresetDeadlines',
    descKey: 'setPresetDeadlinesDesc',
    icon: Target,
    weights: {
      taskCompletion: 20,
      priorityCompletion: 35,
      deadlineDiscipline: 30,
      timeEfficiency: 5,
      focusTime: 5,
      consistency: 5,
    },
  },
  {
    id: 'deepWork',
    titleKey: 'setPresetDeepWork',
    descKey: 'setPresetDeepWorkDesc',
    icon: Flame,
    weights: {
      taskCompletion: 15,
      priorityCompletion: 15,
      deadlineDiscipline: 10,
      timeEfficiency: 10,
      focusTime: 40,
      consistency: 10,
    },
  },
  {
    id: 'simple',
    titleKey: 'setPresetSimple',
    descKey: 'setPresetSimpleDesc',
    icon: CheckCircle,
    weights: {
      taskCompletion: 60,
      priorityCompletion: 15,
      deadlineDiscipline: 15,
      timeEfficiency: 0,
      focusTime: 0,
      consistency: 10,
    },
  },
]

const SCORING_COMPONENTS = [
  {
    key: 'taskCompletion',
    labelKey: 'compTaskCompletion',
    descKey: 'compTaskCompletionHelp',
  },
  {
    key: 'priorityCompletion',
    labelKey: 'compPriorityCompletion',
    descKey: 'compPriorityCompletionHelp',
  },
  {
    key: 'deadlineDiscipline',
    labelKey: 'compDeadlineDiscipline',
    descKey: 'compDeadlineDisciplineHelp',
  },
  {
    key: 'timeEfficiency',
    labelKey: 'compTimeEfficiency',
    descKey: 'compTimeEfficiencyHelp',
  },
  {
    key: 'focusTime',
    labelKey: 'compFocusTime',
    descKey: 'compFocusTimeHelp',
  },
  {
    key: 'consistency',
    labelKey: 'compConsistency',
    descKey: 'compConsistencyHelp',
  },
] as const

function isPresetActive(current: ScoringWeights, target: ScoringWeights): boolean {
  return (
    current.taskCompletion === target.taskCompletion &&
    current.priorityCompletion === target.priorityCompletion &&
    current.deadlineDiscipline === target.deadlineDiscipline &&
    current.timeEfficiency === target.timeEfficiency &&
    current.focusTime === target.focusTime &&
    current.consistency === target.consistency
  )
}

/**
 * Settings: workspace identity, planning and scoring configuration, appearance,
 * database health & vacuum, performance & retention policy, and data lifecycle.
 */
type SettingsTab = 'general' | 'planning' | 'scoring' | 'assistant' | 'data'

const FONT_SIZE_PRESETS = [
  { value: 14, labelKey: 'setFontSmall' as const },
  { value: 16, labelKey: 'setFontStandard' as const },
  { value: 18, labelKey: 'setFontLarge' as const },
  { value: 20, labelKey: 'setFontHuge' as const },
]

export function SettingsPage() {
  const t = useT()
  const language = useI18n((s) => s.language)
  const setLanguage = useI18n((s) => s.setLanguage)
  const workspace = useWorkspace()
  const updateActive = useWorkspaceStore((s) => s.updateActive)
  const updateSettings = useWorkspaceStore((s) => s.updateSettings)
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActive)
  const refresh = useWorkspaceStore((s) => s.refresh)

  const [activeTab, setActiveTab] = useState<SettingsTab>(() => {
    if (typeof window === 'undefined') return 'general'
    const param = new URLSearchParams(window.location.search).get('tab')
    if (
      param === 'general' ||
      param === 'planning' ||
      param === 'scoring' ||
      param === 'assistant' ||
      param === 'data'
    ) {
      return param
    }
    return 'general'
  })
  const [name, setName] = useState(workspace.name)
  const [description, setDescription] = useState(workspace.description)
  const [busy, setBusy] = useState(false)
  const [creatingDemo, setCreatingDemo] = useState(false)

  useEffect(() => {
    setName(workspace.name)
    setDescription(workspace.description)
  }, [workspace.id, workspace.name, workspace.description])

  const appearance = useAppearance()
  const [exportOptions, setExportOptions] = useState<Required<ExportOptions>>({
    includeAttachments: false,
    includeActivity: true,
  })
  const [clearOpen, setClearOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [resetAchievementsOpen, setResetAchievementsOpen] = useState(false)
  const [resetSettingsOpen, setResetSettingsOpen] = useState(false)
  const [snapshots, setSnapshots] = useState<LocalSnapshotMeta[]>([])
  const [snapshotsModalOpen, setSnapshotsModalOpen] = useState(false)
  const [clearAllSnapshotsOpen, setClearAllSnapshotsOpen] = useState(false)
  const [snapshotToRestore, setSnapshotToRestore] = useState<LocalSnapshotMeta | null>(null)
  const [snapshotToDelete, setSnapshotToDelete] = useState<LocalSnapshotMeta | null>(null)
  const [lastExportName, setLastExportName] = useState<string | null>(null)
  const [pendingImport, setPendingImport] = useState<{
    bundle: ExportBundle
    summary: NonNullable<ValidationResult['summary']>
    issues: ValidationResult['issues']
  } | null>(null)
  const [importMode, setImportMode] = useState<'new_workspace' | 'merge'>('new_workspace')

  // Database health, vacuum & server storage state
  const serverMode = isServerStorage()
  const [diagnostics, setDiagnostics] = useState<DatabaseDiagnostics | null>(null)
  const [diagLoading, setDiagLoading] = useState(false)
  const [optimizing, setOptimizing] = useState(false)
  const [storageOverview, setStorageOverview] = useState<ServerStorageOverview | null>(null)
  const [statsRefreshing, setStatsRefreshing] = useState(false)
  const [backingUpNow, setBackingUpNow] = useState(false)
  const [folderActionBusy, setFolderActionBusy] = useState(false)
  const [backupToDelete, setBackupToDelete] = useState<ServerBackupItem | null>(null)
  const [attachmentToDelete, setAttachmentToDelete] = useState<ServerAttachmentItem | null>(null)
  const [showAdvancedScoring, setShowAdvancedScoring] = useState(false)

  const runDiagnostics = useCallback(async () => {
    setDiagLoading(true)
    try {
      const diag = await diagnoseWorkspace(workspace.id)
      setDiagnostics(diag)
    } catch {
      // Ignore
    } finally {
      setDiagLoading(false)
    }
  }, [workspace.id])

  const refreshSnapshots = useCallback(async () => {
    try {
      const list = await listSnapshots(workspace.id)
      setSnapshots(list)
    } catch {
      // Ignore
    }
  }, [workspace.id])

  const refreshStorageOverview = useCallback(async () => {
    if (!serverMode) {
      setStorageOverview(null)
      return
    }
    try {
      const overview = await serverStorageRepo.getOverview(workspace.id)
      setStorageOverview(overview)
    } catch {
      // Ignore transient connection error during background refresh
    }
  }, [serverMode, workspace.id])

  useEffect(() => {
    void runDiagnostics()
    void refreshSnapshots()
    void refreshStorageOverview()
  }, [workspace.id, lastExportName, runDiagnostics, refreshSnapshots, refreshStorageOverview])

  async function saveIdentity() {
    if (!name.trim()) {
      toast.error(t('toastWsNeedsName'))
      return
    }
    await updateActive({ name: name.trim(), description })
    toast.success(t('toastWsUpdated'))
  }

  async function patchSettings(patch: DeepPartial<WorkspaceSettings>, message?: string) {
    await updateSettings(patch)
    if (message) toast.success(message)
  }

  async function handleOptimize() {
    setOptimizing(true)
    try {
      const res = await optimizeAndVacuumWorkspace(workspace.id, {
        purgeOrphanBlobs: true,
        fixDanglingReferences: true,
        resyncDurations: true,
        archiveCompletedDays: null,
      })
      await Promise.all([runDiagnostics(), refresh(), refreshStorageOverview()])
      toast.success(
        t('setOptimizationSuccess', {
          bytes: formatBytes(res.freedBytes),
          blobs: res.removedOrphanBlobs,
          durations: res.resyncedDurations,
        }),
      )
    } catch (error) {
      toast.error((error as Error).message || 'Optimization failed')
    } finally {
      setOptimizing(false)
    }
  }

  async function handleRefreshAllStats() {
    setStatsRefreshing(true)
    try {
      await Promise.all([runDiagnostics(), refreshSnapshots(), refreshStorageOverview()])
    } finally {
      setStatsRefreshing(false)
    }
  }

  async function handleRunBackupNow() {
    setBackingUpNow(true)
    try {
      const res = await serverStorageRepo.runBackupNow(workspace.id)
      await refreshStorageOverview()
      toast.success(
        res.result.status === 'unchanged' ? t('setServerBackupUnchanged') : t('setServerBackupDone'),
      )
    } catch (error) {
      toast.error((error as Error).message || 'Backup failed')
    } finally {
      setBackingUpNow(false)
    }
  }

  async function handleDeleteBackup(backup: ServerBackupItem) {
    setBusy(true)
    try {
      await serverStorageRepo.deleteBackup(backup.filename)
      await Promise.all([refreshStorageOverview(), runDiagnostics()])
      setBackupToDelete(null)
      toast.success(t('setBackupDeletedToast'))
    } catch (error) {
      toast.error((error as Error).message || 'Delete backup failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteAttachmentItem(att: ServerAttachmentItem) {
    setBusy(true)
    try {
      await serverStorageRepo.deleteAttachment(att.id)
      await Promise.all([refreshStorageOverview(), runDiagnostics()])
      setAttachmentToDelete(null)
      toast.success(t('setAttachmentDeletedToast', { size: formatBytes(att.size) }))
    } catch (error) {
      toast.error((error as Error).message || 'Delete attachment failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleShowDataDir() {
    setFolderActionBusy(true)
    try {
      const res = await serverStorageRepo.showDataDir()
      setStorageOverview((prev) =>
        prev ? { ...prev, dataDir: res.dataDir, exists: res.exists, hidden: res.hidden, system: res.system } : prev,
      )
      toast.success(t('setDataDirShownToast'))
    } catch (error) {
      toast.error((error as Error).message || 'Could not show data folder')
    } finally {
      setFolderActionBusy(false)
    }
  }

  async function handleHideDataDir() {
    setFolderActionBusy(true)
    try {
      const res = await serverStorageRepo.hideDataDir()
      setStorageOverview((prev) =>
        prev ? { ...prev, dataDir: res.dataDir, exists: res.exists, hidden: res.hidden, system: res.system } : prev,
      )
      toast.success(t('setDataDirHiddenToast'))
    } catch (error) {
      toast.error((error as Error).message || 'Could not hide data folder')
    } finally {
      setFolderActionBusy(false)
    }
  }

  async function handleOpenDataDir() {
    setFolderActionBusy(true)
    try {
      const res = await serverStorageRepo.openDataDir()
      if (res.ok) {
        toast.success(t('setDataDirOpenedToast'))
      } else {
        toast.error(res.error || 'Could not open data folder')
      }
    } catch (error) {
      toast.error((error as Error).message || 'Could not open data folder')
    } finally {
      setFolderActionBusy(false)
    }
  }

  async function handleCreateSnapshot() {
    setBusy(true)
    try {
      const meta = await createLocalSnapshot(workspace.id)
      await refreshSnapshots()
      toast.success(t('setSnapshotSaved', { size: formatBytes(meta.sizeBytes) }))
    } catch (error) {
      toast.error((error as Error).message || 'Snapshot failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleRestoreSnapshot(meta: LocalSnapshotMeta) {
    setBusy(true)
    try {
      const ok = await restoreFromSnapshot(workspace.id, meta.id)
      if (ok) {
        await refresh()
        await runDiagnostics()
        await refreshSnapshots()
        setSnapshotToRestore(null)
        setSnapshotsModalOpen(false)
        toast.success(t('setSnapshotRestored'))
      } else {
        toast.error('Could not restore snapshot')
      }
    } catch (error) {
      toast.error((error as Error).message || 'Restore failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteSnapshot(meta: LocalSnapshotMeta) {
    setBusy(true)
    try {
      await deleteSnapshot(workspace.id, meta.id)
      await refreshSnapshots()
      setSnapshotToDelete(null)
      toast.success(t('setSnapshotDeleted'))
    } catch (error) {
      toast.error((error as Error).message || 'Delete failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleClearAllSnapshots() {
    setBusy(true)
    try {
      const count = await clearAllSnapshots(workspace.id)
      await refreshSnapshots()
      setClearAllSnapshotsOpen(false)
      setSnapshotsModalOpen(false)
      toast.success(t('setAllSnapshotsCleared', { count }))
    } catch (error) {
      toast.error((error as Error).message || 'Clear failed')
    } finally {
      setBusy(false)
    }
  }

  async function doExport() {
    setBusy(true)
    try {
      const bundle = await exportWorkspace(workspace.id, exportOptions)
      const filename = exportFilename(workspace.name)
      downloadBlob(new Blob([serializeBundle(bundle)], { type: 'application/json' }), filename)
      setLastExportName(filename)
      toast.success(t('toastExported', { name: filename }))
    } catch (error) {
      toast.error((error as Error).message || t('toastExportFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function doImport() {
    setBusy(true)
    try {
      const file = await pickTextFile()
      if (!file) return
      const text = await file.text()
      const result = parseAndValidate(text)
      if (!result.valid || !result.bundle || !result.summary) {
        toast.error(t('toastInvalidFile', { msg: result.issues[0]?.message ?? 'unknown problem' }))
        return
      }
      setImportMode('new_workspace')
      setPendingImport({
        bundle: result.bundle,
        summary: result.summary,
        issues: result.issues,
      })
    } catch (error) {
      toast.error((error as Error).message || t('toastImportFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function confirmImport() {
    if (!pendingImport) return
    setBusy(true)
    try {
      const imported = await importBundle(
        pendingImport.bundle,
        importMode,
        importMode === 'merge' ? workspace.id : undefined,
      )
      await refresh()
      await runDiagnostics()
      if (importMode === 'merge') {
        toast.success(
          t('toastImportedMerged', {
            name: imported.workspaceName,
            tasks: imported.counts.tasks ?? 0,
            projects: imported.counts.projects ?? 0,
            habits: imported.counts.habits ?? 0,
          }),
        )
      } else {
        toast.success(
          t('toastImported', {
            name: imported.workspaceName,
            tasks: imported.counts.tasks ?? 0,
            projects: imported.counts.projects ?? 0,
          }),
        )
      }
      setPendingImport(null)
    } catch (error) {
      toast.error((error as Error).message || t('toastImportFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateSampleWorkspace() {
    setCreatingDemo(true)
    try {
      const demo = await seedDemoWorkspace(t('wsDemoName'))
      await refresh()
      await setActiveWorkspace(demo.id)
      toast.success(t('wsDemoCreated'))
    } catch (error) {
      toast.error((error as Error).message || t('wsDemoFailed'))
    } finally {
      setCreatingDemo(false)
    }
  }

  const breakdownTotal = diagnostics
    ? (diagnostics.breakdown.tasksCount +
        diagnostics.breakdown.projectsCount +
        diagnostics.breakdown.attachmentsCount +
        diagnostics.breakdown.timeEntriesCount +
        diagnostics.breakdown.habitsCount +
        diagnostics.breakdown.activityLogsCount) || 1
    : 1

  const tasksPct = diagnostics
    ? Math.max(
        2,
        Math.round(
          ((diagnostics.breakdown.tasksCount + diagnostics.breakdown.projectsCount) / breakdownTotal) * 100,
        ),
      )
    : 25
  const filesPct = diagnostics
    ? Math.max(2, Math.round((diagnostics.breakdown.attachmentsCount / breakdownTotal) * 100))
    : 25
  const timePct = diagnostics
    ? Math.max(
        2,
        Math.round(
          ((diagnostics.breakdown.timeEntriesCount + diagnostics.breakdown.habitsCount) / breakdownTotal) * 100,
        ),
      )
    : 25
  const actPct = diagnostics
    ? Math.max(2, Math.round((diagnostics.breakdown.activityLogsCount / breakdownTotal) * 100))
    : 25

  const totalAnomalies = diagnostics
    ? diagnostics.anomalies.orphanedBlobsCount +
      diagnostics.anomalies.brokenAttachmentsCount +
      diagnostics.anomalies.danglingParentTasksCount +
      diagnostics.anomalies.brokenDependenciesCount +
      diagnostics.anomalies.desyncedDurationsCount +
      diagnostics.anomalies.orphanedHabitEntriesCount +
      diagnostics.anomalies.orphanedTimeEntriesCount
    : 0

  const settingsTabs: { id: SettingsTab; label: string; icon: typeof GearSix }[] = [
    { id: 'general', label: t('setTabGeneral'), icon: Palette },
    { id: 'planning', label: t('setTabPlanning'), icon: Timer },
    { id: 'scoring', label: t('setTabScoring'), icon: Medal },
    { id: 'assistant', label: t('setTabAssistant'), icon: Sparkle },
    { id: 'data', label: t('setTabData'), icon: Database },
  ]

  return (
    <>
      <PageHeader title={t('setTitle')} description={t('setDesc')} />

      <div className="mb-4 flex flex-wrap gap-1 rounded-lg border border-border bg-muted/40 p-1">
        {settingsTabs.map((item) => {
          const Icon = item.icon
          const selected = activeTab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(item.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer',
                selected
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-col gap-4">
        {activeTab === 'general' && (
          <>
            {/* ------------------------------------------------------- identity -- */}
            <Card>
              <CardHeader
                title={t('setWorkspace')}
                description={t('setIdentityDesc')}
                icon={<GearSix className="size-4" />}
              />
              <CardBody className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('setName')} required htmlFor="ws-name">
                    <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <Field label={t('setDescription')} htmlFor="ws-desc">
                    <Input
                      id="ws-desc"
                      value={description}
                      placeholder={t('setOptional')}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </Field>
                </div>
                <div>
                  <Button variant="primary" size="sm" onClick={() => void saveIdentity()}>
                    <FloppyDisk className="size-3.5" />
                    {t('setSaveWorkspace')}
                  </Button>
                </div>
              </CardBody>
            </Card>

            {/* ------------------------------------------------------ appearance & perf -- */}
            <Card>
              <CardHeader
                title={t('setAppearance')}
                description={t('setAppearanceDesc')}
                icon={<Palette className="size-4" />}
              />
              <CardBody className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('setTheme')}</p>
                    <SegmentedControl
                      value={appearance.theme}
                      size="md"
                      options={[
                        {
                          value: 'system',
                          label: (
                            <span className="inline-flex items-center gap-1.5">
                              <Laptop className="size-3.5" />
                              {t('setSystem')}
                            </span>
                          ),
                        },
                        {
                          value: 'light',
                          label: (
                            <span className="inline-flex items-center gap-1.5">
                              <Sun className="size-3.5" />
                              {t('setLight')}
                            </span>
                          ),
                        },
                        {
                          value: 'dark',
                          label: (
                            <span className="inline-flex items-center gap-1.5">
                              <Moon className="size-3.5" />
                              {t('setDark')}
                            </span>
                          ),
                        },
                      ]}
                      onChange={appearance.setTheme}
                    />
                  </div>
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('setAccent')}</p>
                    <div className="flex gap-1.5">
                      {ACCENT_COLORS.map((a) => (
                        <button
                          key={a.key}
                          type="button"
                          title={a.label}
                          aria-label={`Accent ${a.label}`}
                          aria-pressed={appearance.accent === a.key}
                          onClick={() => appearance.setAccent(a.key)}
                          className="flex size-7 items-center justify-center rounded-full border-2 transition-transform hover:scale-110"
                          style={{
                            backgroundColor: `hsl(${a.hue})`,
                            borderColor:
                              appearance.accent === a.key ? 'var(--color-foreground)' : 'transparent',
                          }}
                        >
                          {appearance.accent === a.key ? <Check className="size-3.5 text-white stroke-[2.5]" /> : null}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Font Size Control */}
                <div className="flex flex-col gap-3 border-t border-border/40 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-foreground">{t('setFontSize')}</p>
                      <p className="text-2xs text-muted-foreground">{t('setFontSizeDesc')}</p>
                    </div>
                    {appearance.fontSize !== DEFAULT_FONT_SIZE && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => appearance.setFontSize(DEFAULT_FONT_SIZE)}
                      >
                        <ArrowCounterClockwise className="size-3.5" />
                        {t('setFontReset')}
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {FONT_SIZE_PRESETS.map((preset) => {
                      const active = appearance.fontSize === preset.value
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => appearance.setFontSize(preset.value)}
                          className={cn(
                            'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                            active
                              ? 'border-accent bg-accent/15 text-accent'
                              : 'border-border bg-card text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {t(preset.labelKey)} ({preset.value}
                          {t('unitPixels')})
                        </button>
                      )
                    })}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 items-center">
                    <div>
                      <Slider
                        label={t('setFontManual')}
                        suffix={t('unitPixels')}
                        min={MIN_FONT_SIZE}
                        max={MAX_FONT_SIZE}
                        step={1}
                        value={appearance.fontSize}
                        onChange={appearance.setFontSize}
                      />
                      <p className="mt-1 text-2xs text-muted-foreground">{t('setFontManualHint')}</p>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                      <p className="text-[10px] font-medium text-muted-foreground mb-1">{t('setFontPreview')}</p>
                      <p className="font-semibold text-foreground" style={{ fontSize: `${appearance.fontSize}px` }}>
                        {t('setFontPreviewTitle')}
                      </p>
                      <p className="text-muted-foreground mt-0.5" style={{ fontSize: `${Math.max(11, appearance.fontSize - 2)}px` }}>
                        {t('setFontPreviewText')}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Performance and Motion Options */}
                <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-border/40">
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={appearance.reducedMotion}
                      onChange={appearance.setReducedMotion}
                      label={t('setReducedMotion')}
                      description={t('setReducedMotionDesc')}
                      icon={<Lightning className="size-4 text-accent" />}
                    />
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={appearance.highPerformance}
                      onChange={appearance.setHighPerformance}
                      label={t('setHighPerfMode')}
                      description={t('setHighPerfModeDesc')}
                      icon={<ShieldCheck className="size-4 text-accent" />}
                    />
                  </div>
                </div>
              </CardBody>
            </Card>

            {/* -------------------------------------------------------- language -- */}
            <Card>
              <CardHeader
                title={t('setLanguage')}
                description={t('setLanguageDesc')}
                icon={<Translate className="size-4" />}
              />
              <CardBody>
                <SegmentedControl
                  value={language}
                  size="md"
                  options={LANGUAGES.map((l) => ({ value: l.value, label: l.label }))}
                  onChange={setLanguage}
                />
              </CardBody>
            </Card>
          </>
        )}

        {activeTab === 'assistant' && <AssistantSettingsCard workspaceId={workspace.id} />}

        {activeTab === 'planning' && (
          <>
            {/* -------------------------------------------------------- planning -- */}
            <Card>
              <CardHeader
                title={t('setPlanning')}
                description={t('setPlanningDesc')}
                icon={<Timer className="size-4" />}
              />
              <CardBody className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label={t('setWorkStarts')}>
                    <JalaliTimePicker
                      className="w-full"
                      value={minutesToTime(workspace.settings.planning.workingHours.start)}
                      onChange={(v) =>
                        void patchSettings({
                          planning: { workingHours: { start: timeToMinutes(v) } },
                        })
                      }
                    />
                  </Field>
                  <Field label={t('setWorkEnds')}>
                    <JalaliTimePicker
                      className="w-full"
                      value={minutesToTime(workspace.settings.planning.workingHours.end)}
                      onChange={(v) =>
                        void patchSettings({
                          planning: { workingHours: { end: timeToMinutes(v) } },
                        })
                      }
                    />
                  </Field>
                  <Field label={t('setWeekStartsOn')}>
                    <Select
                      value={String(workspace.settings.planning.weekStartsOn)}
                      onChange={(e) =>
                        void patchSettings({
                          planning: { weekStartsOn: Number(e.target.value) as WeekDay },
                        })
                      }
                    >
                      <option value="0">{t('setSunday')}</option>
                      <option value="1">{t('setMonday')}</option>
                      <option value="6">{t('setSaturday')}</option>
                    </Select>
                  </Field>
                  <Field label={t('setWorkdays')}>
                    <WorkdayPicker
                      days={workspace.settings.planning.workingHours.days}
                      onChange={(days) => void patchSettings({ planning: { workingHours: { days } } })}
                      weekStartsOn={workspace.settings.planning.weekStartsOn}
                      language={language}
                    />
                  </Field>
                </div>
                {workspace.settings.planning.workingHours.start >= workspace.settings.planning.workingHours.end && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                    <span>⚠️</span>
                    <span>{t('setWorkingHoursInvalid')}</span>
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-3">
                  <Slider
                    label={t('setDailyCapacity')}
                    suffix={t('unitMinutes')}
                    min={60}
                    max={720}
                    step={30}
                    value={workspace.settings.planning.dailyCapacityMinutes}
                    onChange={(v) => void patchSettings({ planning: { dailyCapacityMinutes: v } })}
                  />
                  <Slider
                    label={t('setDailyFocusTarget')}
                    suffix={t('unitMinutes')}
                    min={0}
                    max={480}
                    step={15}
                    value={workspace.settings.planning.dailyFocusTarget}
                    onChange={(v) => void patchSettings({ planning: { dailyFocusTarget: v } })}
                  />
                  <Slider
                    label={t('setDefaultDuration')}
                    suffix={t('unitMinutes')}
                    min={5}
                    max={240}
                    step={5}
                    value={workspace.settings.planning.defaultTaskDuration}
                    onChange={(v) => void patchSettings({ planning: { defaultTaskDuration: v } })}
                  />
                </div>
              </CardBody>
            </Card>

            {/* -------------------------------------------------------- pomodoro -- */}
            <Card>
              <CardHeader
                title={t('setFocusTimer')}
                description={t('setFocusTimerDesc')}
                icon={<Hourglass className="size-4 text-accent" />}
              />
              <CardBody className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Slider
                    label={t('setWork')}
                    suffix={t('unitMinutes')}
                    min={5}
                    max={90}
                    step={5}
                    value={workspace.settings.pomodoro.workMinutes}
                    onChange={(v) => void patchSettings({ pomodoro: { workMinutes: v } })}
                  />
                  <Slider
                    label={t('setShortBreak')}
                    suffix={t('unitMinutes')}
                    min={1}
                    max={30}
                    value={workspace.settings.pomodoro.shortBreakMinutes}
                    onChange={(v) => void patchSettings({ pomodoro: { shortBreakMinutes: v } })}
                  />
                  <Slider
                    label={t('setLongBreak')}
                    suffix={t('unitMinutes')}
                    min={5}
                    max={60}
                    step={5}
                    value={workspace.settings.pomodoro.longBreakMinutes}
                    onChange={(v) => void patchSettings({ pomodoro: { longBreakMinutes: v } })}
                  />
                  <Slider
                    label={t('setCycles')}
                    min={2}
                    max={8}
                    value={workspace.settings.pomodoro.cyclesBeforeLongBreak}
                    onChange={(v) => void patchSettings({ pomodoro: { cyclesBeforeLongBreak: v } })}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={workspace.settings.pomodoro.autoStartBreaks}
                      onChange={(v) => void patchSettings({ pomodoro: { autoStartBreaks: v } })}
                      label={t('setAutoBreaks')}
                      icon={<Coffee className="size-4 text-accent" />}
                    />
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={workspace.settings.pomodoro.autoStartNextWork}
                      onChange={(v) => void patchSettings({ pomodoro: { autoStartNextWork: v } })}
                      label={t('setAutoNext')}
                      icon={<Lightning className="size-4 text-accent" />}
                    />
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={workspace.settings.pomodoro.soundEnabled}
                      onChange={(v) => {
                        useFocusStore.setState({ sound: v })
                        void patchSettings({ pomodoro: { soundEnabled: v } })
                      }}
                      label={t('setChime')}
                      icon={<Bell className="size-4 text-accent" />}
                    />
                  </div>
                </div>
              </CardBody>
            </Card>
          </>
        )}

        {activeTab === 'scoring' &&
          (() => {
            const activeScoringPreset = SCORING_PRESETS.find((p) =>
              isPresetActive(workspace.settings.scoring.weights, p.weights),
            )
            const totalWeights = Object.values(workspace.settings.scoring.weights).reduce(
              (a, b) => a + b,
              0,
            )
            return (
              <Card>
                <CardHeader
                  title={t('setDailyScore')}
                  description={t('setScoreDesc')}
                  icon={<Medal className="size-4 text-accent" />}
                  actions={
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void patchSettings(
                          { scoring: { weights: { ...DEFAULT_SCORING_WEIGHTS } } },
                          t('toastWsUpdated'),
                        )
                      }
                    >
                      <ArrowCounterClockwise className="size-3.5" />
                      {t('setResetWeights')}
                    </Button>
                  }
                />
                <CardBody className="flex flex-col gap-4">
                  {/* Weight Sum Status & Normalize Action */}
                  <div
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs',
                      totalWeights === 100
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-500',
                    )}
                  >
                    <div className="flex flex-col gap-0.5">
                      <span className="font-semibold tabular-nums">
                        {t('setScoreTotalExact', { total: totalWeights })}
                      </span>
                      {totalWeights !== 100 && (
                        <span className="text-[11px]">{t('setScoreWeightWarning', { total: totalWeights })}</span>
                      )}
                    </div>
                    {totalWeights !== 100 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const normalized = normalizeScoringWeights(workspace.settings.scoring.weights)
                          void patchSettings(
                            { scoring: { weights: normalized } },
                            t('toastWeightsNormalized'),
                          )
                        }}
                      >
                        <Scales className="size-3.5" />
                        {t('setNormalizeWeights')}
                      </Button>
                    )}
                  </div>

                  {/* Presets Grid */}
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">
                        {t('setScorePresetsTitle')}
                      </span>
                      {activeScoringPreset ? (
                        <span className="text-[11px] text-muted-foreground">
                          {t('setActive')}:{' '}
                          <strong className="text-foreground">{t(activeScoringPreset.titleKey)}</strong>
                        </span>
                      ) : (
                        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                          {t('setPresetCustom')}
                        </span>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {SCORING_PRESETS.map((preset) => {
                        const isSelected = activeScoringPreset?.id === preset.id
                        const PresetIcon = preset.icon
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              void patchSettings(
                                { scoring: { weights: { ...preset.weights } } },
                                t('toastWsUpdated'),
                              )
                            }}
                            className={cn(
                              'group flex flex-col justify-between rounded-xl border p-3.5 text-start transition-all cursor-pointer',
                              'hover:border-accent/60 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              isSelected
                                ? 'border-accent bg-accent/10 shadow-xs ring-1 ring-accent/30'
                                : 'border-border/60 bg-card/40',
                            )}
                          >
                            <div className="flex w-full items-center justify-between mb-2">
                              <div
                                className={cn(
                                  'flex size-7 items-center justify-center rounded-lg transition-colors',
                                  isSelected
                                    ? 'bg-accent text-accent-foreground'
                                    : 'bg-muted text-muted-foreground group-hover:text-foreground',
                                )}
                              >
                                <PresetIcon className="size-3.5" />
                              </div>
                              {isSelected ? (
                                <span className="flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accent">
                                  <Check className="size-2.5" />
                                  {t('setActive')}
                                </span>
                              ) : null}
                            </div>
                            <div>
                              <div className="text-xs font-semibold text-foreground">
                                {t(preset.titleKey)}
                              </div>
                              <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                                {t(preset.descKey)}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Collapsible Accordion Toggle */}
                  <div className="border-t border-border/40 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedScoring((prev) => !prev)}
                      className="flex w-full items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3.5 py-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="size-3.5 text-accent" />
                        <span>{t('setManualWeightsTitle')}</span>
                        {!activeScoringPreset && (
                          <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                            {t('setPresetCustom')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-muted-foreground text-[11px]">
                        <span>{showAdvancedScoring ? t('setHideDetails') : t('setShowDetails')}</span>
                        {showAdvancedScoring ? <CaretUp className="size-3.5" /> : <CaretDown className="size-3.5" />}
                      </div>
                    </button>
                  </div>

                  {/* Collapsible Sliders Content */}
                  {showAdvancedScoring && (
                    <div className="flex flex-col gap-3 pt-1">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {SCORING_COMPONENTS.map(({ key, labelKey, descKey }) => (
                          <div
                            key={key}
                            className="flex flex-col justify-between rounded-lg border border-border/50 bg-card/60 p-3 shadow-2xs"
                          >
                            <Slider
                              label={t(labelKey)}
                              suffix="%"
                              min={0}
                              max={100}
                              value={workspace.settings.scoring.weights[key]}
                              onChange={(v) =>
                                void patchSettings({
                                  scoring: {
                                    weights: {
                                      ...workspace.settings.scoring.weights,
                                      [key]: v,
                                    },
                                  },
                                })
                              }
                            />
                            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                              {t(descKey)}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardBody>
              </Card>
            )
          })()}

        {activeTab === 'data' && (
          <>
            {/* ------------------------------------------------------------ data & backup -- */}
            <Card>
              <CardHeader
                title={t('setData')}
                description={t('setDataDesc')}
                icon={<Database className="size-4" />}
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={statsRefreshing || diagLoading}
                    onClick={() => void handleRefreshAllStats()}
                  >
                    <ArrowsClockwise
                      className={cn('size-3.5', (statsRefreshing || diagLoading) && 'animate-spin')}
                    />
                    {t('setRefreshStats')}
                  </Button>
                }
              />
              <CardBody className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <StatTile
                    label={t('setDbSizeTile')}
                    value={
                      storageOverview
                        ? formatBytes(storageOverview.database.totalBytes)
                        : diagnostics?.storageEstimate
                          ? formatBytes(diagnostics.storageEstimate.usage)
                          : '—'
                    }
                    hint={
                      storageOverview
                        ? t('setWalLabel', {
                            db: formatBytes(storageOverview.database.sizeBytes),
                            wal: formatBytes(storageOverview.database.walSizeBytes),
                          })
                        : 'SQLite'
                    }
                    icon={<Database className="size-4" />}
                  />
                  <StatTile
                    label={t('setAttachmentsSizeTile')}
                    value={
                      storageOverview
                        ? formatBytes(storageOverview.attachments.totalBytes)
                        : formatBytes(diagnostics?.breakdown.blobsTotalBytes ?? 0)
                    }
                    hint={t('setFilesCount', {
                      count: storageOverview
                        ? storageOverview.attachments.fileCount
                        : (diagnostics?.breakdown.attachmentsCount ?? 0),
                    })}
                    icon={<Paperclip className="size-4" />}
                  />
                  <StatTile
                    label={t('setBackupsSizeTile')}
                    value={storageOverview ? formatBytes(storageOverview.backups.totalBytes) : '—'}
                    hint={t('setFilesCount', {
                      count: storageOverview ? storageOverview.backups.fileCount : 0,
                    })}
                    icon={<Archive className="size-4" />}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <StatTile
                    label={t('setSchemaVersion')}
                    value={`v${SCHEMA_VERSION}`}
                    hint="SQLite"
                    icon={<HardDrive className="size-4" />}
                  />
                  <StatTile
                    label={t('setLastExport')}
                    value={lastExportName ? t('setDone') : '—'}
                    hint={lastExportName ?? t('setNoExportYet')}
                    icon={<DownloadSimple className="size-4" />}
                  />
                </div>

                {/* Local Snapshot / Restore Point */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <Clock className="size-4 text-accent shrink-0" />
                    <div>
                      <p className="text-xs font-medium text-foreground">{t('setLocalSnapshot')}</p>
                      <p className="text-2xs text-muted-foreground">
                        {snapshots.length > 0
                          ? `${t('setSnapshotsCount', { count: snapshots.length })} (${formatBytes(snapshots.reduce((acc, s) => acc + s.sizeBytes, 0))})`
                          : t('setNoSnapshot')}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => void handleCreateSnapshot()} disabled={busy}>
                      <FloppyDisk className="size-3.5" />
                      {t('setCreateSnapshot')}
                    </Button>
                    {snapshots.length > 0 && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setSnapshotsModalOpen(true)}
                        >
                          <ClockCounterClockwise className="size-3.5" />
                          {t('setViewSnapshots')}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setClearAllSnapshotsOpen(true)}
                          disabled={busy}
                        >
                          <Trash className="size-3.5" />
                          {t('setClearAllSnapshots')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <Button variant="primary" onClick={() => void doExport()} disabled={busy}>
                    <DownloadSimple className="size-4" />
                    {t('setExportWs')}
                  </Button>
                  <Button variant="secondary" onClick={() => void doImport()} disabled={busy}>
                    <UploadSimple className="size-4" />
                    {t('setImportFile')}
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={exportOptions.includeAttachments}
                      onChange={(v) => setExportOptions((o) => ({ ...o, includeAttachments: v }))}
                      label={t('setIncludeAttachments')}
                      description={t('setAttachDesc')}
                      icon={<Paperclip className="size-4 text-accent" />}
                    />
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                    <Toggle
                      checked={exportOptions.includeActivity}
                      onChange={(v) => setExportOptions((o) => ({ ...o, includeActivity: v }))}
                      label={t('setIncludeActivity')}
                      icon={<ClockCounterClockwise className="size-4 text-accent" />}
                    />
                  </div>
                </div>

                {/* Create Sample Workspace */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <Sparkle className="size-4 text-accent shrink-0" />
                    <div>
                      <p className="text-xs font-medium text-foreground">{t('setSampleWsTitle')}</p>
                      <p className="text-2xs text-muted-foreground">{t('setSampleWsDesc')}</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={creatingDemo}
                    onClick={() => void handleCreateSampleWorkspace()}
                  >
                    <Sparkle className="size-3.5" />
                    {t('setCreateSampleWs')}
                  </Button>
                </div>
              </CardBody>
            </Card>

            {serverMode && (
              <>
                {/* ------------------------------------------------ server auto-backup -- */}
                <Card>
                  <CardHeader
                    title={t('setServerAutoBackupTitle')}
                    description={t('setServerAutoBackupDesc')}
                    icon={<Archive className="size-4 text-accent" />}
                    actions={
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={backingUpNow || busy}
                        onClick={() => void handleRunBackupNow()}
                      >
                        <FloppyDisk className="size-3.5" />
                        {backingUpNow ? t('setBackingUp') : t('setBackupNowBtn')}
                      </Button>
                    }
                  />
                  <CardBody className="flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-xs">
                      <div className="flex items-center gap-2">
                        <Clock className="size-4 text-accent shrink-0" />
                        <span className="font-medium text-foreground">
                          {storageOverview?.autoBackup?.lastBackupAt
                            ? t('setLastAutoBackup', {
                                time: new Date(storageOverview.autoBackup.lastBackupAt).toLocaleString(),
                              })
                            : t('setNoAutoBackupYet')}
                        </span>
                      </div>
                      {storageOverview?.backups.dir && (
                        <code
                          dir="ltr"
                          className="rounded bg-card px-2 py-0.5 text-[11px] text-muted-foreground border border-border/50 truncate max-w-full"
                        >
                          {storageOverview.backups.dir}
                        </code>
                      )}
                    </div>

                    <div>
                      <p className="mb-2 text-xs font-medium text-foreground">
                        {t('setServerBackupsListTitle')}
                      </p>
                      {!storageOverview || storageOverview.backupsList.length === 0 ? (
                        <p className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs text-muted-foreground">
                          {t('setNoBackupsFound')}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
                          {storageOverview.backupsList.map((backup) => {
                            const badgeLabel =
                              backup.kind === 'latest'
                                ? t('setBackupLatestBadge')
                                : backup.kind === 'daily-json'
                                  ? t('setBackupDailyJsonBadge')
                                  : backup.kind === 'daily-db'
                                    ? t('setBackupDailyDbBadge')
                                    : backup.kind === 'pre-migration'
                                      ? t('setBackupPreMigrationBadge')
                                      : null
                            return (
                              <div
                                key={backup.filename}
                                className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span dir="ltr" className="font-mono font-medium text-foreground truncate">
                                      {backup.filename}
                                    </span>
                                    {badgeLabel && (
                                      <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent border border-accent/20">
                                        {badgeLabel}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                                    <span>{new Date(backup.modifiedAt).toLocaleString()}</span>
                                    <span>·</span>
                                    <span>{formatBytes(backup.sizeBytes)}</span>
                                  </div>
                                </div>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  aria-label={`${t('setDeleteBackupConfirmTitle')} ${backup.filename}`}
                                  onClick={() => setBackupToDelete(backup)}
                                  className="text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 shrink-0"
                                >
                                  <Trash className="size-3.5" />
                                </Button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </CardBody>
                </Card>

                {/* --------------------------------------------- large attachments list -- */}
                <Card>
                  <CardHeader
                    title={t('setLargeAttachmentsTitle')}
                    description={t('setLargeAttachmentsDesc')}
                    icon={<Paperclip className="size-4 text-accent" />}
                  />
                  <CardBody>
                    {!storageOverview || storageOverview.attachmentsList.length === 0 ? (
                      <p className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs text-muted-foreground">
                        {t('setNoAttachmentsFound')}
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
                        {storageOverview.attachmentsList.map((att) => (
                          <div
                            key={att.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground truncate">{att.filename}</span>
                                <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent border border-accent/20 tabular-nums">
                                  {formatBytes(att.size)}
                                </span>
                                {!att.blobExists && (
                                  <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-500 border border-amber-500/20">
                                    {t('setAttachmentMissingBlob')}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                                {(att.taskTitle || att.projectName || att.taskId || att.projectId) && (
                                  <span className="truncate">
                                    {att.taskTitle || att.projectName || att.taskId || att.projectId}
                                  </span>
                                )}
                                <span className="tabular-nums">{new Date(att.createdAt).toLocaleDateString()}</span>
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              aria-label={`${t('setDeleteAttachmentConfirmTitle')} ${att.filename}`}
                              onClick={() => setAttachmentToDelete(att)}
                              className="text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 shrink-0"
                            >
                              <Trash className="size-3.5" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardBody>
                </Card>

                {/* ------------------------------------------------ data folder controls -- */}
                <Card>
                  <CardHeader
                    title={t('setDataDirTitle')}
                    description={t('setDataDirDesc')}
                    icon={<FolderOpen className="size-4 text-accent" />}
                  />
                  <CardBody className="flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
                      <div className="min-w-0">
                        <p className="text-2xs text-muted-foreground">{t('setDataDirPathLabel')}</p>
                        <code dir="ltr" className="mt-0.5 block font-mono text-xs font-medium text-foreground break-all">
                          {storageOverview?.dataDir ?? '—'}
                        </code>
                      </div>
                      {storageOverview && (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 self-start sm:self-center rounded-full px-2.5 py-0.5 text-[11px] font-medium border shrink-0',
                            storageOverview.hidden
                              ? 'bg-muted text-muted-foreground border-border/60'
                              : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
                          )}
                        >
                          {storageOverview.hidden ? <EyeSlash className="size-3" /> : <Eye className="size-3" />}
                          <span>
                            {storageOverview.hidden ? t('setDataDirStatusHidden') : t('setDataDirStatusVisible')}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={folderActionBusy}
                        onClick={() => void handleShowDataDir()}
                      >
                        <Eye className="size-3.5" />
                        {t('setShowDataDirBtn')}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={folderActionBusy}
                        onClick={() => void handleHideDataDir()}
                      >
                        <EyeSlash className="size-3.5" />
                        {t('setHideDataDirBtn')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={folderActionBusy}
                        onClick={() => void handleOpenDataDir()}
                      >
                        <FolderOpen className="size-3.5" />
                        {t('setOpenDataDirBtn')}
                      </Button>
                    </div>
                  </CardBody>
                </Card>
              </>
            )}

            {/* ------------------------------ database health & maintenance -- */}
            <Card className="border-accent/30 shadow-xs">
              <CardHeader
                title={t('setDbHealth')}
                description={t('setDbHealthDesc')}
                icon={<Sparkle className="size-4 text-accent" />}
                actions={
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={diagLoading}
                      onClick={() => void runDiagnostics()}
                    >
                      <ArrowCounterClockwise className={`size-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
                      {t('setScanDb')}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={optimizing}
                      onClick={() => void handleOptimize()}
                    >
                      <Sparkle className="size-3.5" />
                      {optimizing ? t('setOptimizing') : t('setOptimizeDb')}
                    </Button>
                  </div>
                }
              />
              <CardBody className="flex flex-col gap-4">
                {/* Health Score Overview */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-border/60 bg-muted/30 p-4">
                  <div className="flex items-center gap-3.5">
                    <div
                      className={`flex size-13 shrink-0 items-center justify-center rounded-2xl font-bold text-lg tabular-nums border ${
                        diagnostics && diagnostics.healthScore >= 90
                          ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-500'
                          : diagnostics && diagnostics.healthScore >= 75
                            ? 'border-amber-500/30 bg-amber-500/15 text-amber-500'
                            : 'border-rose-500/30 bg-rose-500/15 text-rose-500'
                      }`}
                    >
                      {diagnostics ? `${diagnostics.healthScore}%` : '—'}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-foreground text-sm">{t('setHealthScore')}</h4>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                            diagnostics && diagnostics.healthScore >= 90
                              ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                              : diagnostics && diagnostics.healthScore >= 75
                                ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                                : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                          }`}
                        >
                          {diagnostics && diagnostics.healthScore >= 90
                            ? t('setHealthOptimal')
                            : diagnostics && diagnostics.healthScore >= 75
                              ? t('setHealthGood')
                              : t('setHealthNeedsAttention')}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {totalAnomalies === 0
                          ? t('setNoAnomalies')
                          : t('setAnomaliesDetected', { count: totalAnomalies })}
                      </p>
                    </div>
                  </div>

                  {/* Quick Anomaly Badges */}
                  <div className="flex flex-wrap gap-1.5 sm:justify-end">
                    {diagnostics && diagnostics.anomalies.orphanedBlobsCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-1 text-2xs font-medium text-amber-500 border border-amber-500/20">
                        <span>{diagnostics.anomalies.orphanedBlobsCount}</span>
                        <span>{t('setOrphanBlobs')}</span>
                      </span>
                    ) : null}
                    {diagnostics &&
                    diagnostics.anomalies.danglingParentTasksCount + diagnostics.anomalies.brokenDependenciesCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-1 text-2xs font-medium text-rose-500 border border-rose-500/20">
                        <span>
                          {diagnostics.anomalies.danglingParentTasksCount + diagnostics.anomalies.brokenDependenciesCount}
                        </span>
                        <span>{t('setBrokenRefs')}</span>
                      </span>
                    ) : null}
                    {diagnostics && diagnostics.anomalies.desyncedDurationsCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-1 text-2xs font-medium text-amber-500 border border-amber-500/20">
                        <span>{diagnostics.anomalies.desyncedDurationsCount}</span>
                        <span>{t('setDesyncedDurations')}</span>
                      </span>
                    ) : null}
                    {totalAnomalies === 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-500 border border-emerald-500/20">
                        <CheckCircle className="size-3.5" />
                        <span>100% OK</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Storage Breakdown Multi-segment bar */}
                <div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
                    <span className="font-medium text-foreground">{t('setStorageBreakdown')}</span>
                    <span>
                      {diagnostics?.storageEstimate
                        ? formatBytes(diagnostics.storageEstimate.usage)
                        : '—'}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted/60 flex gap-0.5">
                    <div
                      style={{ width: `${tasksPct}%` }}
                      className="bg-indigo-500 h-full transition-all rounded-s-full"
                      title={`${t('setTasksAndProjects')}: ${diagnostics?.breakdown.tasksCount ?? 0}`}
                    />
                    <div
                      style={{ width: `${filesPct}%` }}
                      className="bg-emerald-500 h-full transition-all"
                      title={`${t('setFilesAndBlobs')}: ${diagnostics?.breakdown.attachmentsCount ?? 0}`}
                    />
                    <div
                      style={{ width: `${timePct}%` }}
                      className="bg-amber-500 h-full transition-all"
                      title={`${t('setTimeAndHabits')}: ${diagnostics?.breakdown.timeEntriesCount ?? 0}`}
                    />
                    <div
                      style={{ width: `${actPct}%` }}
                      className="bg-sky-500 h-full transition-all rounded-e-full"
                      title={`${t('setActivityLogs')}: ${diagnostics?.breakdown.activityLogsCount ?? 0}`}
                    />
                  </div>

                  {/* Legend Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3 text-xs">
                    <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1.5">
                      <span className="size-2 rounded-full bg-indigo-500 shrink-0" />
                      <div className="truncate">
                        <p className="text-2xs text-muted-foreground truncate">{t('setTasksAndProjects')}</p>
                        <p className="font-semibold text-foreground tabular-nums">
                          {(diagnostics?.breakdown.tasksCount ?? 0) + (diagnostics?.breakdown.projectsCount ?? 0)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1.5">
                      <span className="size-2 rounded-full bg-emerald-500 shrink-0" />
                      <div className="truncate">
                        <p className="text-2xs text-muted-foreground truncate">{t('setFilesAndBlobs')}</p>
                        <p className="font-semibold text-foreground tabular-nums">
                          {diagnostics?.breakdown.attachmentsCount ?? 0} (
                          {diagnostics ? formatBytes(diagnostics.breakdown.blobsTotalBytes) : '0'})
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1.5">
                      <span className="size-2 rounded-full bg-amber-500 shrink-0" />
                      <div className="truncate">
                        <p className="text-2xs text-muted-foreground truncate">{t('setTimeAndHabits')}</p>
                        <p className="font-semibold text-foreground tabular-nums">
                          {(diagnostics?.breakdown.timeEntriesCount ?? 0) + (diagnostics?.breakdown.habitsCount ?? 0)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1.5">
                      <span className="size-2 rounded-full bg-sky-500 shrink-0" />
                      <div className="truncate">
                        <p className="text-2xs text-muted-foreground truncate">{t('setActivityLogs')}</p>
                        <p className="font-semibold text-foreground tabular-nums">
                          {diagnostics?.breakdown.activityLogsCount ?? 0}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Activity Log Permanent Retention Policy */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border/70 bg-card p-3.5 shadow-2xs">
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-medium text-foreground">
                        {t('setActivityRetentionPermanentTitle')}
                      </p>
                      <p className="mt-0.5 text-2xs text-muted-foreground">
                        {t('setActivityRetentionPermanentDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-2xs font-medium text-foreground tabular-nums">
                      {t('setActivityLogsCountBadge', {
                        count: diagnostics?.breakdown.activityLogsCount ?? 0,
                      })}
                    </span>
                    <span className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-2xs font-medium text-emerald-500">
                      {t('setActivityRetentionPermanentBadge')}
                    </span>
                  </div>
                </div>
              </CardBody>
            </Card>

            {/* ------------------------------------------------------ danger zone -- */}
            <Card className="border-rose-500/30">
              <CardHeader
                title={t('setDangerZone')}
                description={t('setDangerDesc')}
                icon={<Trash className="size-4 text-rose-400" />}
              />
              <CardBody className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setResetSettingsOpen(true)}>
                  <ArrowCounterClockwise className="size-4" />
                  {t('setResetSettings')}
                </Button>
                <Button variant="outline" onClick={() => setResetAchievementsOpen(true)}>
                  <Medal className="size-4 text-amber-500" />
                  {t('setResetAchievements')}
                </Button>
                <Button variant="outline" onClick={() => setClearOpen(true)}>
                  <Trash className="size-4" />
                  {t('setClearContent')}
                </Button>
                <Button variant="danger" onClick={() => setDeleteOpen(true)}>
                  <Trash className="size-4" />
                  {t('setDeleteWorkspace')}
                </Button>
              </CardBody>
            </Card>
          </>
        )}
      </div>

      {/* Import Preview & Mode Modal */}
      <Modal
        open={Boolean(pendingImport)}
        onClose={() => {
          if (!busy) setPendingImport(null)
        }}
        title={t('impTitle')}
        description={t('impDesc')}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingImport(null)} disabled={busy}>
              {t('cCancel')}
            </Button>
            <Button variant="primary" onClick={() => void confirmImport()} disabled={busy}>
              <UploadSimple className="size-4" />
              {importMode === 'merge' ? t('impConfirmMergeBtn') : t('impConfirmBtn')}
            </Button>
          </>
        }
      >
        {pendingImport && (
          <div className="flex flex-col gap-4">
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs">
              <p className="font-semibold text-foreground">
                {t('impSourceLabel', { name: pendingImport.summary.workspaceName })}
              </p>
              <p className="mt-2 font-medium text-muted-foreground">{t('impSummaryTitle')}:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <span className="rounded-md border border-border/60 bg-card px-2 py-1 font-medium text-foreground">
                  {t('setProjectsCount', { count: pendingImport.summary.projects })}
                </span>
                <span className="rounded-md border border-border/60 bg-card px-2 py-1 font-medium text-foreground">
                  {t('setTasksCount', { count: pendingImport.summary.tasks })}
                </span>
                <span className="rounded-md border border-border/60 bg-card px-2 py-1 font-medium text-foreground">
                  {t('impHabitsCount', { count: pendingImport.summary.habits })}
                </span>
                {pendingImport.summary.goals > 0 && (
                  <span className="rounded-md border border-border/60 bg-card px-2 py-1 font-medium text-foreground">
                    {t('impGoalsCount', { count: pendingImport.summary.goals })}
                  </span>
                )}
                {pendingImport.summary.attachments > 0 && (
                  <span className="rounded-md border border-border/60 bg-card px-2 py-1 font-medium text-foreground">
                    {t('impAttachmentsCount', { count: pendingImport.summary.attachments })}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">{t('impModeLabel')}</p>
              <button
                type="button"
                onClick={() => setImportMode('new_workspace')}
                className={cn(
                  'rounded-lg border p-3 text-start transition-colors cursor-pointer',
                  importMode === 'new_workspace'
                    ? 'border-accent bg-accent/10'
                    : 'border-border/60 bg-card/40 hover:bg-muted/30',
                )}
              >
                <div className="text-xs font-semibold text-foreground">{t('impModeNew')}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{t('impModeNewDesc')}</div>
              </button>
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={cn(
                  'rounded-lg border p-3 text-start transition-colors cursor-pointer',
                  importMode === 'merge'
                    ? 'border-accent bg-accent/10'
                    : 'border-border/60 bg-card/40 hover:bg-muted/30',
                )}
              >
                <div className="text-xs font-semibold text-foreground">{t('impModeMerge')}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {t('impModeMergeDesc', { name: workspace.name })}
                </div>
              </button>
            </div>

            {pendingImport.issues.some((i) => i.level === 'warning') && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-500 space-y-1">
                {pendingImport.issues
                  .filter((i) => i.level === 'warning')
                  .slice(0, 5)
                  .map((issue, idx) => (
                    <p key={idx}>• {issue.message}</p>
                  ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Snapshots Management Modal */}
      <Modal
        open={snapshotsModalOpen}
        onClose={() => setSnapshotsModalOpen(false)}
        title={t('setSnapshotListTitle')}
        description={t('setSnapshotListDesc')}
        size="lg"
        footer={
          <div className="flex w-full items-center justify-between">
            {snapshots.length > 0 ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setClearAllSnapshotsOpen(true)}
              >
                <Trash className="size-3.5" />
                {t('setClearAllSnapshots')}
              </Button>
            ) : <div />}
            <Button variant="ghost" size="sm" onClick={() => setSnapshotsModalOpen(false)}>
              {t('cCancel')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2.5 max-h-[60vh] overflow-y-auto pr-1">
          {snapshots.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <Clock className="size-8 mb-2 opacity-50" />
              <p className="text-sm">{t('setNoSnapshotsFound')}</p>
            </div>
          ) : (
            snapshots.map((s) => (
              <div
                key={s.id}
                className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 p-3 hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-accent">
                    <Clock className="size-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-foreground">
                      {new Date(s.savedAt).toLocaleDateString()} —{' '}
                      {new Date(s.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-2xs text-muted-foreground">
                      <span className="rounded bg-muted px-1.5 py-0.5 border border-border/50">
                        {t('setTasksCount', { count: s.tasksCount })}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 border border-border/50">
                        {t('setProjectsCount', { count: s.projectsCount })}
                      </span>
                      <span className="rounded bg-accent/10 text-accent px-1.5 py-0.5 font-medium border border-accent/20">
                        {formatBytes(s.sizeBytes)}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-center">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSnapshotToRestore(s)}
                    disabled={busy}
                  >
                    <ArrowCounterClockwise className="size-3.5" />
                    {t('setRestoreSnapshot')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSnapshotToDelete(s)}
                    disabled={busy}
                    className="text-rose-500 hover:text-rose-600 hover:bg-rose-500/10"
                  >
                    <Trash className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(snapshotToRestore)}
        onClose={() => setSnapshotToRestore(null)}
        destructive={true}
        confirmLabel={t('setRestoreSnapshot')}
        cancelLabel={t('cCancel')}
        onConfirm={() => {
          if (snapshotToRestore) void handleRestoreSnapshot(snapshotToRestore)
        }}
        title={t('setSnapshotConfirmTitle')}
        message={t('setSnapshotConfirmMsg', {
          time: snapshotToRestore ? new Date(snapshotToRestore.savedAt).toLocaleString() : '',
        })}
      />

      <ConfirmDialog
        open={Boolean(snapshotToDelete)}
        onClose={() => setSnapshotToDelete(null)}
        destructive={true}
        confirmLabel={t('setClearConfirmBtn')}
        cancelLabel={t('cCancel')}
        onConfirm={() => {
          if (snapshotToDelete) void handleDeleteSnapshot(snapshotToDelete)
        }}
        title={t('setDeleteSnapshotConfirm')}
        message={
          snapshotToDelete
            ? `${new Date(snapshotToDelete.savedAt).toLocaleString()} (${formatBytes(snapshotToDelete.sizeBytes)})`
            : ''
        }
      />

      <ConfirmDialog
        open={clearAllSnapshotsOpen}
        onClose={() => setClearAllSnapshotsOpen(false)}
        destructive={true}
        confirmLabel={t('setClearAllSnapshots')}
        cancelLabel={t('cCancel')}
        onConfirm={() => void handleClearAllSnapshots()}
        title={t('setClearAllSnapshotsTitle')}
        message={t('setClearAllSnapshotsMsg')}
      />

      <ConfirmDialog
        open={Boolean(backupToDelete)}
        onClose={() => setBackupToDelete(null)}
        destructive={true}
        confirmLabel={t('setClearConfirmBtn')}
        cancelLabel={t('cCancel')}
        onConfirm={() => {
          if (backupToDelete) void handleDeleteBackup(backupToDelete)
        }}
        title={t('setDeleteBackupConfirmTitle')}
        message={
          backupToDelete
            ? t('setDeleteBackupConfirmMsg', {
                name: backupToDelete.filename,
                size: formatBytes(backupToDelete.sizeBytes),
              })
            : ''
        }
      />

      <ConfirmDialog
        open={Boolean(attachmentToDelete)}
        onClose={() => setAttachmentToDelete(null)}
        destructive={true}
        confirmLabel={t('setClearConfirmBtn')}
        cancelLabel={t('cCancel')}
        onConfirm={() => {
          if (attachmentToDelete) void handleDeleteAttachmentItem(attachmentToDelete)
        }}
        title={t('setDeleteAttachmentConfirmTitle')}
        message={
          attachmentToDelete
            ? t('setDeleteAttachmentConfirmMsg', {
                name: attachmentToDelete.filename,
                size: formatBytes(attachmentToDelete.size),
              })
            : ''
        }
      />

      <ConfirmDialog
        open={resetSettingsOpen}
        onClose={() => setResetSettingsOpen(false)}
        destructive={false}
        confirmLabel={t('setResetSettings')}
        cancelLabel={t('cCancel')}
        onConfirm={async () => {
          await workspaceRepo.resetSettings(workspace.id)
          await refresh()
          toast.success(t('toastSettingsReset'))
          setResetSettingsOpen(false)
        }}
        title={t('setResetSettingsTitle')}
        message={t('setResetSettingsMsg')}
      />

      <ConfirmDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        onConfirm={async () => {
          await workspaceRepo.clearContent(workspace.id)
          await refresh()
          await runDiagnostics()
          toast.success(t('toastContentCleared'))
          setClearOpen(false)
        }}
        title={t('setClearConfirmTitle')}
        message={t('setClearConfirmMsg', { name: workspace.name })}
        confirmLabel={t('setClearConfirmBtn')}
        cancelLabel={t('cCancel')}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          await useWorkspaceStore.getState().removeWorkspace(workspace.id)
          toast.success(t('toastWsDeleted'))
          setDeleteOpen(false)
        }}
        title={t('setDeleteConfirmTitle')}
        message={t('setDeleteConfirmMsg', { name: workspace.name })}
        confirmLabel={t('setDeleteWorkspace')}
        cancelLabel={t('cCancel')}
      />

      <ConfirmDialog
        open={resetAchievementsOpen}
        onClose={() => setResetAchievementsOpen(false)}
        destructive={false}
        confirmLabel={t('setResetAchievements')}
        cancelLabel={t('cCancel')}
        onConfirm={async () => {
          await achievementRepo.reset(workspace.id)
          await refresh()
          toast.success(t('toastAchReset'))
          setResetAchievementsOpen(false)
        }}
        title={t('setResetAchTitle')}
        message={t('setResetAchMsg')}
      />
    </>
  )
}

function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return 540
  return h * 60 + m
}

function WorkdayPicker({
  days,
  onChange,
  weekStartsOn = 1,
  language = 'en',
}: {
  days: WeekDay[]
  onChange: (days: WeekDay[]) => void
  weekStartsOn?: WeekDay
  language?: string
}) {
  const isPersian = language === 'fa'
  const order: WeekDay[] =
    isPersian || weekStartsOn === 6
      ? [6, 0, 1, 2, 3, 4, 5]
      : weekStartsOn === 0
        ? [0, 1, 2, 3, 4, 5, 6]
        : [1, 2, 3, 4, 5, 6, 0]

  const dayConfig: Record<WeekDay, { en: string; fa: string; key: TranslationKey }> = {
    0: { en: 'S', fa: 'ی', key: 'wdSun' },
    1: { en: 'M', fa: 'د', key: 'wdMon' },
    2: { en: 'T', fa: 'س', key: 'wdTue' },
    3: { en: 'W', fa: 'چ', key: 'wdWed' },
    4: { en: 'T', fa: 'پ', key: 'wdThu' },
    5: { en: 'F', fa: 'ج', key: 'wdFri' },
    6: { en: 'S', fa: 'ش', key: 'wdSat' },
  }

  return (
    <div className="flex flex-wrap gap-1">
      {order.map((day) => {
        const selected = days.includes(day)
        const label = isPersian ? dayConfig[day].fa : dayConfig[day].en
        const fullTitle = t(dayConfig[day].key)
        return (
          <button
            key={day}
            type="button"
            title={fullTitle}
            aria-pressed={selected}
            aria-label={fullTitle}
            onClick={() =>
              onChange(selected ? days.filter((x) => x !== day) : [...days, day].sort())
            }
            className={`size-7 rounded-md border text-xs font-medium transition-colors ${
              selected
                ? 'border-accent bg-accent/15 text-accent font-semibold'
                : 'border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground/40'
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

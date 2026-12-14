import {
  ArrowsClockwise,
  CheckCircle,
  Database,
  HardDrive,
  ShieldCheck,
  SpinnerGap,
  Warning,
  XCircle,
} from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  collectBrowserCounts,
  MIGRATION_ROW_LABELS,
  migrateBrowserToServer,
  type MigrationCounts,
  type MigrationResult,
  type MigrationStep,
} from '@/services/migration'
import { cn } from '@/utils/cn'

interface MigrationWizardModalProps {
  open: boolean
  dataDir?: string
  initialCounts?: MigrationCounts | null
  onClose: () => void
  onCompleted: () => void | Promise<void>
}

const STEP_LABELS_FA: Record<MigrationStep, string> = {
  preparing: 'در حال آماده‌سازی و خواندن داده‌های مرورگر...',
  backup: 'در حال ساخت فایل پشتیبان کامل در پوشه backups...',
  importing: 'در حال انتقال فضاهای کاری، کارها، یادداشت‌ها و لاگ‌ها...',
  attachments: 'در حال انتقال فایل‌های پیوست...',
  verifying: 'در حال بررسی و تطبیق تعداد رکوردها بین مرورگر و سرور...',
  done: 'انتقال کامل شد.',
  error: 'انتقال با خطا متوقف شد.',
}

const STEP_LABELS_EN: Record<MigrationStep, string> = {
  preparing: 'Reading browser data...',
  backup: 'Writing pre-migration JSON backup in backups/...',
  importing: 'Transferring workspaces, tasks, scratchpads, and activity logs...',
  attachments: 'Transferring attachment files...',
  verifying: 'Verifying record counts between browser and server...',
  done: 'Migration complete.',
  error: 'Migration failed.',
}

export function MigrationWizardModal({
  open,
  dataDir,
  initialCounts,
  onClose,
  onCompleted,
}: MigrationWizardModalProps) {
  const language = useI18n((s) => s.language)
  const isFa = language === 'fa'

  const [browserCounts, setBrowserCounts] = useState<MigrationCounts | null>(initialCounts ?? null)
  const [running, setRunning] = useState(false)
  const [step, setStep] = useState<MigrationStep>('preparing')
  const [result, setResult] = useState<MigrationResult | null>(null)

  useEffect(() => {
    if (!open) return
    setResult(null)
    setRunning(false)
    if (initialCounts) {
      setBrowserCounts(initialCounts)
    } else {
      void collectBrowserCounts().then(setBrowserCounts)
    }
  }, [open, initialCounts])

  async function handleStartMigration() {
    setRunning(true)
    setResult(null)
    setStep('preparing')
    const res = await migrateBrowserToServer({
      onProgress: (nextStep) => {
        setStep(nextStep)
      },
    })
    setResult(res)
    setRunning(false)
  }

  async function handleFinishServerSwitch() {
    await onCompleted()
    onClose()
  }

  const title = isFa
    ? 'داده‌های قبلی در مرورگر پیدا شد — انتقال به D'
    : 'Previous browser data found — Move to D'

  const targetLabel = dataDir || 'D:\\FlowOS-Data'

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!running && !result?.allMatched) {
          onClose()
        }
      }}
      title={title}
      description={
        isFa
          ? `مسیر ذخیره‌سازی سرور محلی: ${targetLabel}`
          : `Local server data directory: ${targetLabel}`
      }
      size="lg"
      footer={
        result?.ok && result.allMatched ? (
          <Button variant="primary" onClick={() => void handleFinishServerSwitch()}>
            <CheckCircle weight="duotone" className="size-4" />
            {isFa ? 'ادامه با سرور محلی' : 'Continue with local server'}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={running}>
              {isFa ? 'بعداً' : 'Later'}
            </Button>
            <Button variant="primary" onClick={() => void handleStartMigration()} disabled={running}>
              {running ? (
                <SpinnerGap weight="regular" className="size-4 animate-spin" />
              ) : result && !result.ok ? (
                <ArrowsClockwise weight="regular" className="size-4" />
              ) : (
                <HardDrive weight="duotone" className="size-4" />
              )}
              {running
                ? isFa
                  ? 'در حال انتقال...'
                  : 'Migrating...'
                : result && !result.ok
                  ? isFa
                    ? 'تلاش مجدد'
                    : 'Retry migration'
                  : isFa
                    ? 'انتقال به سرور (D)'
                    : 'Migrate to server (D)'}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {/* Safety summary before / during run */}
        {!result && (
          <div className="rounded-lg border border-border/70 bg-muted/30 p-3.5 text-xs space-y-2">
            <div className="flex items-start gap-2.5">
              <ShieldCheck weight="duotone" className="size-4 text-emerald-500 shrink-0 mt-0.5" />
              <div className="space-y-1 leading-relaxed text-muted-foreground">
                <p className="font-semibold text-foreground">
                  {isFa
                    ? 'انتقال کاملاً ایمن و بدون پاک شدن داده‌های مرورگر'
                    : 'Safe, non-destructive migration'}
                </p>
                <p>
                  {isFa
                    ? 'ابتدا یک بکاپ کامل JSON (بدون کلید API) در پوشه backups سرور ذخیره می‌شود، سپس همه‌ی فضاهای کاری، کارها، پیوست‌ها، یادداشت‌های سریع و لاگ فعالیت منتقل و تعدادشان با مرورگر مقایسه می‌شود. داده‌های IndexedDB مرورگر دست‌نخورده باقی می‌مانند.'
                    : 'A full JSON backup (without API keys) is saved in the server backups folder first, then all workspaces, attachments, scratchpads, and activity logs are transferred and verified. IndexedDB data is never deleted.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Live progress indicator while running */}
        {running && (
          <div className="flex items-center gap-2.5 rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs font-medium text-accent">
            <SpinnerGap weight="regular" className="size-4 animate-spin shrink-0" />
            <span>{isFa ? STEP_LABELS_FA[step] : STEP_LABELS_EN[step]}</span>
          </div>
        )}

        {/* Success banner */}
        {result?.ok && result.allMatched && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-emerald-500">
              <CheckCircle weight="duotone" className="size-4 shrink-0" />
              <span>
                {isFa
                  ? 'انتقال با موفقیت انجام شد و تعداد تمام رکوردها برابر است.'
                  : 'Migration succeeded and all record counts match.'}
              </span>
            </div>
            {result.backupFilename && (
              <p className="text-muted-foreground" dir="ltr">
                Backup: backups/{result.backupFilename}
              </p>
            )}
            <p className="text-muted-foreground">
              {isFa
                ? 'داده‌های مرورگر (IndexedDB) به‌عنوان پشتیبان دست‌نخورده نگه داشته شدند.'
                : 'Your IndexedDB browser data remains untouched as a backup.'}
            </p>
          </div>
        )}

        {/* Error banner */}
        {result && !result.ok && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-rose-500">
              <Warning weight="duotone" className="size-4 shrink-0" />
              <span>
                {isFa
                  ? 'انتقال کامل نشد'
                  : 'Migration did not complete'}
              </span>
            </div>
            <p className="text-muted-foreground leading-relaxed">{result.error}</p>
            <p className="text-muted-foreground">
              {isFa
                ? 'داده‌های مرورگر شما دست‌نخورده هستند. می‌توانید دوباره «تلاش مجدد» را بزنید؛ رکورد تکراری ساخته نمی‌شود.'
                : 'Your browser data is untouched. You can safely retry without creating duplicates.'}
            </p>
          </div>
        )}

        {/* Record counts preview or browser vs server comparison table */}
        {(result?.comparison?.length ? result.comparison.length > 0 : Boolean(browserCounts)) && (
          <div className="overflow-hidden rounded-lg border border-border/70">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-muted-foreground border-b border-border/70">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <Database weight="duotone" className="size-3.5" />
                      {isFa ? 'نوع رکورد' : 'Record type'}
                    </span>
                  </th>
                  <th className="px-3 py-2 text-center font-medium">
                    {isFa ? 'مرورگر' : 'Browser'}
                  </th>
                  {result?.comparison?.length ? (
                    <>
                      <th className="px-3 py-2 text-center font-medium">
                        {isFa ? 'سرور' : 'Server'}
                      </th>
                      <th className="px-3 py-2 text-center font-medium">
                        {isFa ? 'وضعیت' : 'Status'}
                      </th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {result?.comparison?.length
                  ? result.comparison.map((row) => (
                      <tr key={row.key} className="bg-card">
                        <td className="px-3 py-1.5 font-medium text-foreground">
                          {isFa ? row.labelFa : row.labelEn}
                        </td>
                        <td className="px-3 py-1.5 text-center tabular-nums text-muted-foreground">
                          {row.browserCount}
                        </td>
                        <td className="px-3 py-1.5 text-center tabular-nums font-medium text-foreground">
                          {row.serverCount}
                        </td>
                        <td className="px-3 py-1.5 text-center">
                          {row.matched ? (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                                'bg-emerald-500/10 text-emerald-500',
                              )}
                            >
                              <CheckCircle weight="duotone" className="size-3" />
                              {isFa ? 'برابر' : 'Match'}
                            </span>
                          ) : (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                                'bg-rose-500/10 text-rose-500',
                              )}
                            >
                              <XCircle weight="duotone" className="size-3" />
                              {isFa ? 'ناهمسان' : 'Mismatch'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  : MIGRATION_ROW_LABELS.map((item) => (
                      <tr key={item.key} className="bg-card">
                        <td className="px-3 py-1.5 font-medium text-foreground">
                          {isFa ? item.labelFa : item.labelEn}
                        </td>
                        <td className="px-3 py-1.5 text-center tabular-nums text-foreground">
                          {browserCounts?.[item.key] ?? 0}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}

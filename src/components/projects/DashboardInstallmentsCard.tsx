import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDots, CurrencyDollar, Warning } from '@phosphor-icons/react'
import { Badge, Card, CardHeader } from '@/components/ui'
import { useI18n, useT } from '@/i18n'
import { summarizeWorkspaceInstallments } from '@/services/projectFinance'
import type { Project, ProjectInstallment } from '@/types'
import { cn } from '@/utils/cn'
import { formatToman } from '@/utils/currency'
import { formatDate, toPersianDigits } from '@/utils/date'

/**
 * Compact Dashboard card showing pending installments for active finance-enabled projects:
 * - Overdue installments (always shown)
 * - Upcoming installments due within the next 7 days (`0 <= diffDays <= 7`)
 * Renders nothing when there are zero overdue or upcoming installments.
 */
export function DashboardInstallmentsCard({
  projects,
  installments,
  now,
}: {
  projects: readonly Project[]
  installments: readonly ProjectInstallment[]
  now?: Date
}) {
  const t = useT()
  const language = useI18n((s) => s.language)

  const formatNum = (n: number | string) =>
    language === 'fa' ? toPersianDigits(n) : String(n)

  const summary = useMemo(
    () => summarizeWorkspaceInstallments(projects, installments, now ?? new Date()),
    [projects, installments, now],
  )

  if (summary.all.length === 0) {
    return null
  }

  return (
    <Card className="mb-4">
      <CardHeader
        title={
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t('dashInstallmentsTitle')}</span>
            {summary.overdue.length > 0 ? (
              <Badge className="border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300">
                {t('dashInstallmentsOverdueCount', { n: formatNum(summary.overdue.length) })}
              </Badge>
            ) : null}
            {summary.upcoming.length > 0 ? (
              <Badge className="border-amber-500/30 bg-amber-500/12 text-amber-800 dark:text-amber-200">
                {t('dashInstallmentsUpcomingCount', { n: formatNum(summary.upcoming.length) })}
              </Badge>
            ) : null}
          </div>
        }
        icon={<CurrencyDollar weight="duotone" className="size-4 text-[#8499C6]" />}
      />
      <div className="divide-y divide-border/55">
        {summary.all.map(({ installment, project, diffDays, isOverdue }) => {
          const timingLabel = isOverdue
            ? t('dashInstallmentsOverdueDays', { n: formatNum(Math.abs(diffDays)) })
            : diffDays === 0
              ? t('dashInstallmentsDueToday')
              : diffDays === 1
                ? t('dashInstallmentsDueTomorrow')
                : t('dashInstallmentsDueInDays', { n: formatNum(diffDays) })

          return (
            <Link
              key={installment.id}
              to={`/projects/${project.id}?tab=finance`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/35"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: project.color }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground">
                      {project.name}
                    </span>
                    <span className="text-xs text-muted-foreground">· {installment.title}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono font-semibold text-foreground tabular-nums" dir="ltr">
                      {formatToman(installment.amount, { withUnit: true })}
                    </span>
                    {installment.dueDate ? (
                      <span className="inline-flex items-center gap-1">
                        <CalendarDots className="size-3" />
                        {formatDate(installment.dueDate)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Badge
                  className={cn(
                    isOverdue
                      ? 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                      : 'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:text-amber-200',
                  )}
                >
                  {isOverdue ? <Warning className="size-3" /> : null}
                  <span>{timingLabel}</span>
                </Badge>
                <ArrowRight className="size-3.5 text-muted-foreground rtl:rotate-180" />
              </div>
            </Link>
          )
        })}
      </div>
    </Card>
  )
}

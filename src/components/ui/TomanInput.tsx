import type { InputHTMLAttributes } from 'react'
import { Input } from '@/components/ui/Field'
import { useI18n, useT } from '@/i18n'
import { cn } from '@/utils/cn'
import { normalizeDigitsToEn } from '@/utils/currency'
import { toPersianDigits } from '@/utils/date'

export const DEFAULT_TOMAN_QUICK_AMOUNTS = [
  1_000_000,
  5_000_000,
  10_000_000,
  25_000_000,
  50_000_000,
] as const

export interface TomanInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string
  onValueChange: (formatted: string) => void
  quickAmounts?: readonly number[]
  /** `'set'` replaces the value (GoalsPage default); `'add'` increments existing value. */
  quickAmountMode?: 'set' | 'add'
}

function formatInputDigits(raw: string): string {
  const ascii = normalizeDigitsToEn(raw).replace(/[^0-9]/g, '')
  if (!ascii) return ''
  const trimmed = ascii.replace(/^0+(?=\d)/, '')
  return trimmed.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * Shared Toman currency input supporting Persian/Arabic/English digits,
 * thousand-separator formatting, LTR numeric alignment, and optional quick-amount chips.
 */
export function TomanInput({
  value,
  onValueChange,
  quickAmounts,
  quickAmountMode = 'set',
  className,
  disabled,
  ...rest
}: TomanInputProps) {
  const t = useT()
  const language = useI18n((s) => s.language)

  function handleQuickClick(q: number) {
    if (disabled) return
    if (quickAmountMode === 'add') {
      const currentDigits = normalizeDigitsToEn(value).replace(/[^0-9]/g, '')
      const currentNum = currentDigits ? Number(currentDigits) : 0
      onValueChange((currentNum + q).toLocaleString('en-US'))
    } else {
      onValueChange(q.toLocaleString('en-US'))
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Input
        type="text"
        inputMode="numeric"
        dir="ltr"
        value={value}
        disabled={disabled}
        onChange={(e) => onValueChange(formatInputDigits(e.target.value))}
        className={cn('font-mono font-semibold tabular-nums', className)}
        {...rest}
      />
      {quickAmounts && quickAmounts.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {quickAmounts.map((q) => {
            const millions = (q / 1_000_000).toLocaleString('en-US')
            const numLabel = language === 'fa' ? toPersianDigits(millions) : millions
            return (
              <button
                key={q}
                type="button"
                disabled={disabled}
                onClick={() => handleQuickClick(q)}
                className="cursor-pointer rounded-md border border-border bg-muted/30 px-2 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
              >
                {t('currencyQuickMillions', { n: numLabel })}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

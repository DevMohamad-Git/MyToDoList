import { useI18n } from '@/i18n'
import { toPersianDigits } from '@/utils/date'

/**
 * Normalize Persian (`۰-۹`) and Arabic (`٠-٩`) digits to ASCII `0-9`.
 */
export function normalizeDigitsToEn(raw: string): string {
  return raw
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
}

/**
 * Parse a Toman amount string containing Persian/Arabic/English digits and
 * thousand separators into a finite number (or `NaN` when empty/invalid).
 */
export function parseTomanAmount(raw: string): number {
  const normalized = normalizeDigitsToEn(raw)
    .replace(/[,\s٬،]/g, '')
    .trim()
  if (!normalized) return Number.NaN
  return Number(normalized)
}

/**
 * Parse a Toman amount string into a non-negative integer, or `null` if invalid.
 */
export function parseTomanInt(raw: string): number | null {
  const parsed = parseTomanAmount(raw)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  const rounded = Math.round(parsed)
  return Number.isSafeInteger(rounded) ? rounded : null
}

export function isValidPositiveInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

/**
 * Format an integer Toman amount with thousand separators.
 * Uses Persian digits automatically when the active UI language is `'fa'`.
 */
export function formatToman(
  amount: number,
  options?: { persianDigits?: boolean; withUnit?: boolean; unitLabel?: string },
): string {
  const rounded = Math.round(Number(amount) || 0)
  const sign = rounded < 0 ? '-' : ''
  const grouped = Math.abs(rounded).toLocaleString('en-US')
  const useFa = options?.persianDigits ?? useI18n.getState().language === 'fa'
  const numText = `${sign}${useFa ? toPersianDigits(grouped) : grouped}`
  if (options?.withUnit) {
    const unit = options.unitLabel ?? (useFa ? 'تومان' : 'Toman')
    return `${numText} ${unit}`
  }
  return numText
}

import {
  addDays,
  addMonths as gAddMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfDay,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { enUS, faIR } from 'date-fns/locale'
import type { Locale } from 'date-fns'
import { t, useI18n } from '@/i18n'
import type { DayKey, ISODateTime, WeekDay } from '@/types'
import {
  addJalaliMonths,
  formatJalali,
  formatJalaliDayLabel,
  formatJalaliWeekday,
  jalaliMonthGridDays,
  jalaliMonthName,
  jalaliMonthRange,
  jalaliMonthYearLabel,
  jalaliWeekRange,
  toJalaliParts,
  toPersianDigits,
  fromPersianDigits,
} from './jalali'

export { toPersianDigits, fromPersianDigits }

/* ----------------------------------------------------------- internal helpers */

/** True when the active UI language is Persian → use Jalali calendar. */
function isJalali(): boolean {
  return useI18n.getState().language === 'fa'
}

/**
 * Day keys are **local** calendar days (`yyyy-MM-dd`), not UTC. A task due at
 * 23:00 local on the 26th belongs to the 26th regardless of the UTC offset, so
 * every bucketing operation in the app funnels through `toDayKey`.
 */
export function toDayKey(date: Date | ISODateTime): DayKey {
  return format(typeof date === 'string' ? parseISO(date) : date, 'yyyy-MM-dd')
}

/** Parse a `yyyy-MM-dd` key back into local midnight. */
export function fromDayKey(day: DayKey): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0)
}

export function todayKey(now: Date = new Date()): DayKey {
  return toDayKey(now)
}

export function toISO(date: Date): ISODateTime {
  return date.toISOString()
}

export function nowISO(): ISODateTime {
  return new Date().toISOString()
}

export function parse(value: ISODateTime): Date {
  return parseISO(value)
}

/** Minutes from local midnight → a `Date` on the given day. */
export function dayAtMinutes(day: Date | DayKey, minutes: number): Date {
  const base = typeof day === 'string' ? fromDayKey(day) : startOfDay(day)
  return new Date(base.getTime() + minutes * 60_000)
}

/** Minutes elapsed from local midnight for an instant. */
export function minutesIntoDay(date: Date | ISODateTime): number {
  const d = typeof date === 'string' ? parseISO(date) : date
  return d.getHours() * 60 + d.getMinutes()
}

export function dayRange(day: Date | DayKey): { start: Date; end: Date } {
  const base = typeof day === 'string' ? fromDayKey(day) : day
  return { start: startOfDay(base), end: endOfDay(base) }
}

export function weekRange(date: Date, weekStartsOn: WeekDay) {
  if (isJalali()) return jalaliWeekRange(date, weekStartsOn)
  return {
    start: startOfWeek(date, { weekStartsOn }),
    end: endOfWeek(date, { weekStartsOn }),
  }
}

export function monthRange(date: Date) {
  if (isJalali()) return jalaliMonthRange(date)
  return { start: startOfMonth(date), end: endOfMonth(date) }
}

export function daysBetween(start: Date, end: Date): Date[] {
  if (end < start) return []
  return eachDayOfInterval({ start, end })
}

export function dayKeysBetween(start: Date, end: Date): DayKey[] {
  return daysBetween(start, end).map(toDayKey)
}

/**
 * Calendar grid for a month view: always whole weeks so the grid is rectangular.
 * Uses Jalali calendar when in Persian mode.
 */
export function monthGridDays(date: Date, weekStartsOn: WeekDay): Date[] {
  if (isJalali()) return jalaliMonthGridDays(date, weekStartsOn)
  const first = startOfWeek(startOfMonth(date), { weekStartsOn })
  const last = endOfWeek(endOfMonth(date), { weekStartsOn })
  return eachDayOfInterval({ start: first, end: last })
}

export function weekDays(date: Date, weekStartsOn: WeekDay): Date[] {
  const start = startOfWeek(date, { weekStartsOn })
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export { isSameDay, differenceInCalendarDays, startOfDay, endOfDay, addDays }

/* ------------------------------------------------------------- formatting -- */

/** The date-fns locale matching the UI language (Persian month/day names). */
function activeDateLocale(): Locale {
  return useI18n.getState().language === 'fa' ? faIR : enUS
}

/**
 * Human duration. Long form is the default (`6 hours and 25 minutes` /
 * `۶ ساعت و ۲۵ دقیقه`) so mixed digits don't scramble in RTL. Pass
 * `{ compact: true }` for dense badges (`1h 35m` / `1س 35د`).
 */
export function formatDuration(
  minutes: number | null | undefined,
  options?: { compact?: boolean },
): string {
  if (minutes == null || !Number.isFinite(minutes)) return '—'
  const total = Math.round(minutes)
  const compact = options?.compact === true
  if (total === 0) return t(compact ? 'durZeroShort' : 'durZero')
  const sign = total < 0 ? '-' : ''
  const abs = Math.abs(total)
  const h = Math.floor(abs / 60)
  const m = abs % 60
  if (h === 0) return sign + t(compact ? 'durMShort' : 'durM', { m })
  if (m === 0) return sign + t(compact ? 'durHShort' : 'durH', { h })
  return sign + t(compact ? 'durHmShort' : 'durHm', { h, m })
}

/** `540` → `"09:00"`. Minutes-from-midnight to a 24h clock label. */
export function formatMinutesOfDay(minutes: number): string {
  const clamped = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function formatClock(value: ISODateTime | Date): string {
  const d = typeof value === 'string' ? parseISO(value) : value
  return format(d, 'HH:mm')
}

export function formatDate(value: ISODateTime | Date, pattern = 'd MMM yyyy'): string {
  try {
    if (isJalali()) return formatJalali(value, pattern)
    const d = typeof value === 'string' ? parseISO(value) : value
    return format(d, pattern, { locale: activeDateLocale() })
  } catch {
    return typeof value === 'string' ? value : ''
  }
}

export function formatDayLabel(day: DayKey): string {
  if (isJalali()) return formatJalaliDayLabel(day)
  return format(fromDayKey(day), 'EEE d MMM', { locale: activeDateLocale() })
}

/** Human relative deadline: "Today", "Tomorrow", "3d overdue", "in 5d". */
export function formatRelativeDay(value: ISODateTime, now: Date = new Date()): string {
  const diff = differenceInCalendarDays(parseISO(value), now)
  if (diff === 0) return t('dToday')
  if (diff === 1) return t('dTomorrow')
  if (diff === -1) return t('dYesterday')
  if (diff < 0) return t('dOverdueBy', { n: Math.abs(diff) })
  if (diff <= 7) return t('dInDays', { n: diff })
  if (isJalali()) return formatJalali(value, 'd MMM')
  return format(parseISO(value), 'd MMM', { locale: activeDateLocale() })
}

/** `1536` → `"1.5 KB"`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** i
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`
}

/** Seconds → `mm:ss` (or `h:mm:ss` past an hour). Used by the focus timer. */
export function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * `<input type="datetime-local">` needs a local, offset-free string; `.toISOString()`
 * would silently shift the value by the UTC offset.
 */
export function toDateTimeInput(value: ISODateTime | null): string {
  if (!value) return ''
  return format(parseISO(value), "yyyy-MM-dd'T'HH:mm")
}

export function fromDateTimeInput(value: string): ISODateTime | null {
  if (!value) return null
  if (!value.includes('T')) {
    return fromDateInput(value)
  }
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function toDateInput(value: ISODateTime | null): string {
  if (!value) return ''
  return format(parseISO(value), 'yyyy-MM-dd')
}

export function fromDateInput(value: string): ISODateTime | null {
  if (!value) return null
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()
}

/* ------------------------------------------------------- Jalali date input -- */

/**
 * Convert a Gregorian `DayKey` to a Jalali display string `yyyy/MM/dd`.
 */
export function toJalaliDateDisplay(day: DayKey): string {
  const date = fromDayKey(day)
  const parts = toJalaliParts(date)
  return toPersianDigits(
    `${parts.year}/${String(parts.month).padStart(2, '0')}/${String(parts.day).padStart(2, '0')}`
  )
}

/**
 * Return the day-of-month number (1-31), aware of Jalali calendar in Persian mode.
 */
export function formatDayNumber(day: Date | DayKey): number {
  const d = typeof day === 'string' ? fromDayKey(day) : day
  if (isJalali()) return toJalaliParts(d).day
  return d.getDate()
}

/**
 * Shift a DayKey by `delta` calendar months (Jalali in Persian mode, Gregorian in English).
 */
export function shiftCalendarMonth(day: DayKey, delta: number): DayKey {
  const date = fromDayKey(day)
  return toDayKey(isJalali() ? addJalaliMonths(date, delta) : gAddMonths(date, delta))
}

/**
 * Format month and year label for a DayKey (e.g. "آذر ۱۴۰۵" or "December 2026").
 */
export function formatMonthYearLabel(day: DayKey): string {
  const d = fromDayKey(day)
  if (isJalali()) return jalaliMonthYearLabel(d)
  return format(d, 'MMMM yyyy', { locale: activeDateLocale() })
}

/**
 * Format a 7-day week range label (e.g. "۲۲ تا ۲۸ آذر ۱۴۰۵" or "Dec 7 – 13, 2026").
 */
export function formatWeekRangeLabel(startDay: DayKey, endDay: DayKey): string {
  const d1 = fromDayKey(startDay)
  const d2 = fromDayKey(endDay)
  if (isJalali()) {
    const p1 = toJalaliParts(d1)
    const p2 = toJalaliParts(d2)
    const m1 = jalaliMonthName(p1.month - 1)
    const m2 = jalaliMonthName(p2.month - 1)
    if (p1.year === p2.year && p1.month === p2.month) {
      return `${toPersianDigits(p1.day)} تا ${toPersianDigits(p2.day)} ${m2} ${toPersianDigits(p2.year)}`
    }
    if (p1.year === p2.year) {
      return `${toPersianDigits(p1.day)} ${m1} تا ${toPersianDigits(p2.day)} ${m2} ${toPersianDigits(p2.year)}`
    }
    return `${toPersianDigits(p1.day)} ${m1} ${toPersianDigits(p1.year)} تا ${toPersianDigits(p2.day)} ${m2} ${toPersianDigits(p2.year)}`
  }

  if (d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth()) {
    return `${format(d1, 'MMM d', { locale: enUS })} – ${format(d2, 'd, yyyy', { locale: enUS })}`
  }
  return `${format(d1, 'MMM d', { locale: enUS })} – ${format(d2, 'MMM d, yyyy', { locale: enUS })}`
}

/**
 * True when `day` falls in the same calendar month as `referenceDay` (Jalali in fa, Gregorian in en).
 */
export function isSameCalendarMonth(day: DayKey, referenceDay: DayKey): boolean {
  const d1 = fromDayKey(day)
  const d2 = fromDayKey(referenceDay)
  if (isJalali()) {
    const p1 = toJalaliParts(d1)
    const p2 = toJalaliParts(d2)
    return p1.year === p2.year && p1.month === p2.month
  }
  return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth()
}

/**
 * Returns 7 ordered weekday header labels starting from `weekStartsOn`.
 */
export function weekdayHeaderLabels(
  weekStartsOn: WeekDay,
): Array<{ weekDay: WeekDay; label: string }> {
  // 2026-12-06 is a known local Sunday; startOfWeek picks the exact requested weekday start.
  const anchor = startOfWeek(fromDayKey('2026-12-06'), { weekStartsOn })
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(anchor, i)
    return {
      weekDay: d.getDay() as WeekDay,
      label: isJalali()
        ? formatJalaliWeekday(d, 'EEEE')
        : format(d, 'EEE', { locale: activeDateLocale() }),
    }
  })
}


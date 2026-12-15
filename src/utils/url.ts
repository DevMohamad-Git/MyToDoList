/**
 * Normalize and validate an external HTTP/HTTPS URL.
 * Automatically prepends `https://` when no scheme is provided, and rejects
 * dangerous schemes such as `javascript:`, `data:`, `vbscript:`, or `file:`.
 * Returns `null` when the URL is empty or invalid.
 */
export function normalizeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  const candidate = hasScheme
    ? trimmed
    : trimmed.startsWith('//')
      ? `https:${trimmed}`
      : `https://${trimmed}`

  try {
    const parsed = new URL(candidate)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

export function isSafeHttpUrl(raw: string): boolean {
  return normalizeSafeHttpUrl(raw) !== null
}

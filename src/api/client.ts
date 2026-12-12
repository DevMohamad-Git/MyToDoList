import {
  clearServerConnectionError,
  getApiBaseUrl,
  notifyDataChanged,
  setServerConnectionError,
} from '@/storage/driver'
import type { Attachment, ID } from '@/types'

export class ApiError extends Error {
  status: number
  isNetworkError: boolean

  constructor(status: number, message: string, isNetworkError = false) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.isNetworkError = isNetworkError
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>
  /** Skip updating global `serverConnectionError` (e.g., optional probes). */
  suppressConnectionError?: boolean
  /** Override request timeout in milliseconds (default 15000). */
  timeoutMs?: number
  /** Notify reactive subscribers after a successful mutation. */
  changeHint?: {
    entity: string
    action?: string
    workspaceId?: string | null
    id?: string | null
  }
}

const DEFAULT_TIMEOUT_MS = 15_000

function buildApiUrl(path: string): string {
  const base = getApiBaseUrl()
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${base}${normalizedPath}`
}

function inferChangeHint(path: string, method: string): { entity: string; action: string } | null {
  if (method === 'GET' || method === 'HEAD') return null
  const clean = path.split('?')[0]
  if (clean.includes('/workspaces')) {
    if (clean.includes('/projects')) return { entity: 'project', action: method }
    if (clean.includes('/tasks')) return { entity: 'task', action: method }
    if (clean.includes('/attachments')) return { entity: 'attachment', action: method }
    if (clean.includes('/time-entries')) return { entity: 'timeEntry', action: method }
    if (clean.includes('/focus-sessions')) return { entity: 'focusSession', action: method }
    if (clean.includes('/goals')) return { entity: 'goal', action: method }
    if (clean.includes('/habit-entries')) return { entity: 'habitEntry', action: method }
    if (clean.includes('/habits')) return { entity: 'habit', action: method }
    if (clean.includes('/daily-reviews')) return { entity: 'dailyReview', action: method }
    if (clean.includes('/weekly-reviews')) return { entity: 'weeklyReview', action: method }
    if (clean.includes('/achievements')) return { entity: 'achievement', action: method }
    if (clean.includes('/activity')) return { entity: 'activity', action: method }
    return { entity: 'workspace', action: method }
  }
  if (clean.includes('/projects')) return { entity: 'project', action: method }
  if (clean.includes('/tasks')) return { entity: 'task', action: method }
  if (clean.includes('/attachments')) return { entity: 'attachment', action: method }
  if (clean.includes('/time-entries')) return { entity: 'timeEntry', action: method }
  if (clean.includes('/focus-sessions')) return { entity: 'focusSession', action: method }
  if (clean.includes('/goals')) return { entity: 'goal', action: method }
  if (clean.includes('/habit-entries')) return { entity: 'habitEntry', action: method }
  if (clean.includes('/habits')) return { entity: 'habit', action: method }
  if (clean.includes('/daily-reviews')) return { entity: 'dailyReview', action: method }
  if (clean.includes('/weekly-reviews')) return { entity: 'weeklyReview', action: method }
  if (clean.includes('/achievements')) return { entity: 'achievement', action: method }
  if (clean.includes('/activity')) return { entity: 'activity', action: method }
  if (clean.includes('/meta')) return { entity: 'meta', action: method }
  if (clean.includes('/folders')) return { entity: 'folder', action: method }
  return { entity: '*', action: method }
}

function isServerUnavailableStatus(status: number, bodyText: string): boolean {
  if (status === 502 || status === 503 || status === 504) return true
  if (status === 500 && !bodyText.trim().startsWith('{')) return true
  return false
}

export async function apiFetchRaw(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const {
    suppressConnectionError = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    changeHint: _hint,
    headers: rawHeaders,
    signal: externalSignal,
    ...rest
  } = options

  const url = buildApiUrl(path)
  const method = (rest.method || 'GET').toUpperCase()
  const headers: Record<string, string> = { ...(rawHeaders || {}) }

  const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')
  if (rest.body && typeof rest.body === 'string' && !hasContentType) {
    headers['Content-Type'] = 'application/json'
  }

  const isJsdom = typeof navigator !== 'undefined' && navigator.userAgent?.includes('jsdom')
  const controller = !isJsdom && typeof AbortController !== 'undefined' ? new AbortController() : null
  let timer: ReturnType<typeof setTimeout> | null = null
  let timedOut = false
  const onExternalAbort = () => controller?.abort()
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

  try {
    const fetchPromise = fetch(url, {
      ...rest,
      method,
      headers,
      ...(controller ? { signal: controller.signal } : externalSignal ? { signal: externalSignal } : {}),
    })

    const res =
      timeoutMs > 0
        ? await Promise.race([
            fetchPromise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                timedOut = true
                controller?.abort()
                reject(new Error('Request timeout'))
              }, timeoutMs)
            }),
          ])
        : await fetchPromise

    clearServerConnectionError()
    return res
  } catch (err) {
    const isAbort = timedOut || (err as { name?: string })?.name === 'AbortError'
    const message =
      isAbort && !externalSignal?.aborted
        ? 'اتصال به سرور محلی FlowOS زمان‌بر شد و پاسخی دریافت نشد.'
        : 'سرور محلی FlowOS در دسترس نیست. مطمئن شوید سرور روشن است یا به حالت مرورگر برگردید.'
    if (!suppressConnectionError && !externalSignal?.aborted) {
      setServerConnectionError(message)
    }
    throw new ApiError(0, message, true)
  } finally {
    if (timer) clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

async function parseErrorResponse(res: Response, suppressConnectionError: boolean): Promise<ApiError> {
  let text = ''
  try {
    text = await res.text()
  } catch {
    text = ''
  }

  let parsedMessage = ''
  try {
    const json = JSON.parse(text) as { error?: string; message?: string }
    parsedMessage = json.error || json.message || ''
  } catch {
    parsedMessage = ''
  }

  const unavailable = isServerUnavailableStatus(res.status, text)
  const message = unavailable
    ? 'سرور محلی FlowOS پاسخ نمی‌دهد. مطمئن شوید سرور روشن است یا به حالت مرورگر برگردید.'
    : parsedMessage || `HTTP ${res.status} (${res.statusText || 'Error'})`

  if (unavailable && !suppressConnectionError) {
    setServerConnectionError(message)
  }
  return new ApiError(res.status, message, unavailable)
}

function maybeNotifyMutation(path: string, method: string, options: ApiRequestOptions): void {
  const hint = options.changeHint ?? inferChangeHint(path, method)
  if (hint) {
    notifyDataChanged(hint)
  }
}

export async function apiRequestJson<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ status: number; data: T }> {
  const method = (options.method || 'GET').toUpperCase()
  const res = await apiFetchRaw(path, options)
  if (!res.ok) {
    throw await parseErrorResponse(res, Boolean(options.suppressConnectionError))
  }
  const data = (await res.json()) as T
  maybeNotifyMutation(path, method, options)
  return { status: res.status, data }
}

export async function apiGet<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { data } = await apiRequestJson<T>(path, { ...options, method: 'GET' })
  return data
}

export async function apiGetOptional<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T | undefined> {
  const res = await apiFetchRaw(path, { ...options, method: 'GET' })
  if (res.status === 404) return undefined
  if (!res.ok) {
    throw await parseErrorResponse(res, Boolean(options.suppressConnectionError))
  }
  return (await res.json()) as T
}

export async function apiPost<T>(
  path: string,
  body?: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { data } = await apiRequestJson<T>(path, {
    ...options,
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return data
}

export async function apiPostWithStatus<T>(
  path: string,
  body?: unknown,
  options: ApiRequestOptions = {},
): Promise<{ status: number; data: T }> {
  return apiRequestJson<T>(path, {
    ...options,
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

export async function apiPatch<T>(
  path: string,
  body: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { data } = await apiRequestJson<T>(path, {
    ...options,
    method: 'PATCH',
    body: JSON.stringify(body),
  })
  return data
}

export async function apiPatchOptional<T>(
  path: string,
  body: unknown,
  options: ApiRequestOptions = {},
): Promise<T | undefined> {
  const res = await apiFetchRaw(path, {
    ...options,
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(body),
  })
  if (res.status === 404) return undefined
  if (!res.ok) {
    throw await parseErrorResponse(res, Boolean(options.suppressConnectionError))
  }
  const data = (await res.json()) as T
  maybeNotifyMutation(path, 'PATCH', options)
  return data
}

export async function apiPut<T>(
  path: string,
  body: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { data } = await apiRequestJson<T>(path, {
    ...options,
    method: 'PUT',
    body: JSON.stringify(body),
  })
  return data
}

export async function apiDelete(path: string, options: ApiRequestOptions = {}): Promise<boolean> {
  const res = await apiFetchRaw(path, { ...options, method: 'DELETE' })
  if (res.status === 404) return false
  if (!res.ok) {
    throw await parseErrorResponse(res, Boolean(options.suppressConnectionError))
  }
  maybeNotifyMutation(path, 'DELETE', options)
  return true
}

export interface UploadAttachmentParams {
  id?: ID
  taskId?: ID | null
  projectId?: ID | null
  filename: string
  mimeType?: string
  data: Blob | ArrayBuffer | Uint8Array
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer())
  }
  const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
    reader.readAsArrayBuffer(blob)
  })
  return new Uint8Array(ab)
}

export async function uploadAttachment(
  workspaceId: ID,
  params: UploadAttachmentParams,
): Promise<Attachment> {
  const query = new URLSearchParams()
  query.set('filename', params.filename || 'attachment.bin')
  if (params.id) query.set('id', params.id)
  if (params.taskId) query.set('taskId', params.taskId)
  if (params.projectId) query.set('projectId', params.projectId)

  const bodyBytes =
    params.data instanceof Blob
      ? await blobToUint8Array(params.data)
      : params.data instanceof Uint8Array
        ? new Uint8Array(params.data)
        : new Uint8Array(params.data)

  const mimeType =
    params.mimeType || (params.data instanceof Blob ? params.data.type : '') || 'application/octet-stream'
  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/attachments?${query.toString()}`

  const res = await apiFetchRaw(path, {
    method: 'POST',
    headers: {
      'Content-Type': mimeType,
      'X-Filename': encodeURIComponent(params.filename || 'attachment.bin'),
    },
    body: bodyBytes as unknown as BodyInit,
    timeoutMs: 60_000,
  })
  if (!res.ok) {
    throw await parseErrorResponse(res, false)
  }
  const created = (await res.json()) as Attachment
  notifyDataChanged({ entity: 'attachment', action: 'POST', workspaceId, id: created.id })
  return created
}

export async function downloadAttachmentBlob(
  attachmentId: ID,
  fallbackMimeType = 'application/octet-stream',
): Promise<Blob> {
  const res = await apiFetchRaw(`/api/attachments/${encodeURIComponent(attachmentId)}/content`, {
    method: 'GET',
    timeoutMs: 60_000,
  })
  if (!res.ok) {
    throw await parseErrorResponse(res, false)
  }
  const buf = await res.arrayBuffer()
  const mimeType = fallbackMimeType || res.headers.get('Content-Type') || 'application/octet-stream'
  return new Blob([buf], { type: mimeType })
}

export interface ServerHealthResponse {
  ok: boolean
  service: string
  version: string
  stage: number
  pid: number
  uptimeSec: number
  nodeVersion: string
  sqliteAvailable: boolean
  dataDir: string
  dataDirExists: boolean
  dataDirHidden: boolean
  dataDirSystem: boolean
  database: {
    ok: boolean
    path: string
    journalMode: string
    foreignKeys: boolean
    tablesCount: number
    sizeBytes?: number
  }
  attachments: {
    fileCount: number
    totalBytes: number
  }
  backups: {
    fileCount: number
    totalBytes: number
  }
  distExists: boolean
  timestamp: string
}

export async function checkServerHealth(timeoutMs = 5_000): Promise<ServerHealthResponse> {
  return apiGet<ServerHealthResponse>('/api/health', { timeoutMs })
}

/** Run async API operations in bounded batches so local socket pools are never exhausted. */
export async function runBatched<T>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<unknown>,
  batchSize = 12,
): Promise<void> {
  for (let i = 0; i < items.length; i += batchSize) {
    const end = Math.min(i + batchSize, items.length)
    await Promise.all(items.slice(i, end).map((item, offset) => fn(item, i + offset)))
  }
}

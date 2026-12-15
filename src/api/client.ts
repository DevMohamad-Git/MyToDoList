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

const RESOURCE_TO_ENTITY: Record<string, string> = {
  projects: 'project',
  installments: 'projectInstallment',
  expenses: 'projectExpense',
  'project-links': 'projectLink',
  links: 'projectLink',
  'project-notes': 'projectNote',
  notes: 'projectNote',
  tasks: 'task',
  attachments: 'attachment',
  'time-entries': 'timeEntry',
  'focus-sessions': 'focusSession',
  goals: 'goal',
  'habit-entries': 'habitEntry',
  habits: 'habit',
  'daily-reviews': 'dailyReview',
  'weekly-reviews': 'weeklyReview',
  achievements: 'achievement',
  activity: 'activity',
  meta: 'meta',
  folders: 'folder',
}

function decodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function extractResponseMeta(responseData: unknown): {
  id: string | null
  workspaceId: string | null
} {
  if (!responseData || typeof responseData !== 'object' || Array.isArray(responseData)) {
    return { id: null, workspaceId: null }
  }
  const obj = responseData as Record<string, unknown>
  return {
    id: typeof obj.id === 'string' ? obj.id : null,
    workspaceId: typeof obj.workspaceId === 'string' ? obj.workspaceId : null,
  }
}

function inferAction(method: string, suffix?: string): string {
  if (suffix === 'reorder') return 'reordered'
  if (suffix === 'bulk-schedule') return 'updated'
  if (suffix === 'restore') return 'restored'
  if (suffix === 'optimize') return 'optimized'
  if (method === 'POST') return 'created'
  if (method === 'PATCH') return 'updated'
  if (method === 'PUT') return 'upserted'
  if (method === 'DELETE') return 'deleted'
  return method
}

function inferChangeHint(
  path: string,
  method: string,
  responseData?: unknown,
): { entity: string; action: string; workspaceId?: string | null; id?: string | null } | null {
  if (method === 'GET' || method === 'HEAD') return null
  const clean = path.split('?')[0]
  const parts = clean.split('/').filter(Boolean).map(decodeSegment)
  const meta = extractResponseMeta(responseData)

  if (parts[0] === 'api') {
    if (parts[1] === 'migrate' && parts[2] === 'import') {
      return { entity: '*', action: 'migrated', workspaceId: meta.workspaceId }
    }
    if (parts[1] === 'workspaces') {
      if (parts.length === 2) {
        return {
          entity: 'workspace',
          action: inferAction(method),
          workspaceId: meta.id,
          id: meta.id,
        }
      }
      const wsId = parts[2]
      if (parts.length === 3) {
        return { entity: 'workspace', action: inferAction(method), workspaceId: wsId, id: wsId }
      }
      const resource = parts[3]
      const tail = parts[parts.length - 1]
      if (parts.length === 6 && resource === 'projects' && RESOURCE_TO_ENTITY[parts[5]]) {
        return {
          entity: RESOURCE_TO_ENTITY[parts[5]],
          action: inferAction(method),
          workspaceId: wsId,
          id: meta.id,
        }
      }
      if (resource === 'maintenance' && tail === 'optimize') {
        return { entity: '*', action: 'optimized', workspaceId: wsId }
      }
      if (resource === 'snapshots') {
        if (tail === 'restore') {
          return { entity: '*', action: 'restored', workspaceId: wsId }
        }
        return {
          entity: 'meta',
          action: inferAction(method),
          workspaceId: wsId,
          id: meta.id ?? (parts[4] ?? null),
        }
      }
      const entity = RESOURCE_TO_ENTITY[resource]
      if (entity) {
        const isBulkOrReorder = tail === 'reorder' || tail === 'bulk-schedule'
        const isUpsertPost =
          method === 'POST' &&
          (resource === 'habit-entries' || resource === 'daily-reviews' || resource === 'weekly-reviews')
        const action = isUpsertPost ? 'upserted' : inferAction(method, tail)
        return {
          entity,
          action,
          workspaceId: wsId,
          id: isBulkOrReorder || resource === 'folders' ? wsId : meta.id,
        }
      }
      return { entity: 'workspace', action: inferAction(method), workspaceId: wsId, id: meta.id ?? wsId }
    }

    if (parts[1] === 'storage' && parts[2] === 'attachments' && parts[3]) {
      return {
        entity: 'attachment',
        action: inferAction(method),
        workspaceId: meta.workspaceId,
        id: parts[3],
      }
    }

    const entity = RESOURCE_TO_ENTITY[parts[1]]
    if (entity) {
      return {
        entity,
        action: inferAction(method),
        workspaceId: meta.workspaceId,
        id: meta.id ?? parts[2] ?? null,
      }
    }
  }

  return { entity: '*', action: inferAction(method), workspaceId: meta.workspaceId, id: meta.id }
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
        : 'سرور محلی FlowOS در دسترس نیست. مطمئن شوید سرور روشن است و دوباره تلاش کنید.'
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
    ? 'سرور محلی FlowOS پاسخ نمی‌دهد. مطمئن شوید سرور روشن است و دوباره تلاش کنید.'
    : parsedMessage || `HTTP ${res.status} (${res.statusText || 'Error'})`

  if (unavailable && !suppressConnectionError) {
    setServerConnectionError(message)
  }
  return new ApiError(res.status, message, unavailable)
}

function maybeNotifyMutation(
  path: string,
  method: string,
  options: ApiRequestOptions,
  responseData?: unknown,
): void {
  const hint = options.changeHint ?? inferChangeHint(path, method, responseData)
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
  maybeNotifyMutation(path, method, options, data)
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
  maybeNotifyMutation(path, 'PATCH', options, data)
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
  clientVisible?: boolean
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
  if (params.clientVisible !== undefined) {
    query.set('clientVisible', params.clientVisible ? 'true' : 'false')
  }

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
  notifyDataChanged({ entity: 'attachment', action: 'created', workspaceId, id: created.id })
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

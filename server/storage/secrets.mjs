import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomicSync } from './safeFs.mjs'

export const AI_PROVIDER_IDS = Object.freeze([
  'openrouter',
  'groq',
  'gemini',
  'mistral',
  'cerebras',
  'custom',
])

export const SEARCH_PROVIDER_IDS = Object.freeze(['tavily', 'serper', 'exa', 'jina'])

export const ALL_SECRET_PROVIDERS = Object.freeze([...AI_PROVIDER_IDS, ...SEARCH_PROVIDER_IDS])

export const SECRETS_FILENAME = 'secrets.json'

const AI_PROVIDER_SET = new Set(AI_PROVIDER_IDS)
const SEARCH_PROVIDER_SET = new Set(SEARCH_PROVIDER_IDS)
const ALL_PROVIDER_SET = new Set(ALL_SECRET_PROVIDERS)

export function getSecretsFilePath(dataDir) {
  return path.join(path.resolve(dataDir), SECRETS_FILENAME)
}

export function isKnownSecretProvider(providerId) {
  return typeof providerId === 'string' && ALL_PROVIDER_SET.has(providerId)
}

function emptySecretsStore() {
  return {
    providers: {},
    search: {},
  }
}

/**
 * Normalize on-disk `secrets.json` into `{ providers: {...}, search: {...} }`.
 * Supports both structured `{ version, providers, search }` and flat `{ openrouter: '...' }` formats.
 */
function normalizeSecretsDocument(raw) {
  const result = emptySecretsStore()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result
  }

  const rawProviders = raw.providers && typeof raw.providers === 'object' ? raw.providers : null
  const rawSearch = raw.search && typeof raw.search === 'object' ? raw.search : null

  if (rawProviders) {
    for (const id of AI_PROVIDER_IDS) {
      const val = rawProviders[id]
      if (typeof val === 'string' && val.trim()) {
        result.providers[id] = val.trim()
      }
    }
  }

  if (rawSearch) {
    for (const id of SEARCH_PROVIDER_IDS) {
      const val = rawSearch[id]
      if (typeof val === 'string' && val.trim()) {
        result.search[id] = val.trim()
      }
    }
  }

  // Fallback for flat `{ openrouter: '...', tavily: '...' }` files
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val !== 'string' || !val.trim()) continue
    if (AI_PROVIDER_SET.has(key) && !result.providers[key]) {
      result.providers[key] = val.trim()
    } else if (SEARCH_PROVIDER_SET.has(key) && !result.search[key]) {
      result.search[key] = val.trim()
    }
  }

  return result
}

export function readSecretsMap(dataDir) {
  const filePath = getSecretsFilePath(dataDir)
  if (!fs.existsSync(filePath)) {
    return emptySecretsStore()
  }
  const text = fs.readFileSync(filePath, 'utf8')
  if (!text.trim()) {
    return emptySecretsStore()
  }
  const parsed = JSON.parse(text)
  return normalizeSecretsDocument(parsed)
}

function writeSecretsMap(dataDir, map) {
  const filePath = getSecretsFilePath(dataDir)
  const payload = {
    version: 1,
    providers: map.providers,
    search: map.search,
    updatedAt: new Date().toISOString(),
  }
  writeFileAtomicSync(filePath, `${JSON.stringify(payload, null, 2)}\n`)
}

/**
 * Internal server-only helper to fetch a raw secret key for proxy injection.
 * Never expose this value in any HTTP response to the browser.
 */
export function getSecretForProvider(dataDir, providerId) {
  if (!isKnownSecretProvider(providerId)) return null
  try {
    const map = readSecretsMap(dataDir)
    if (AI_PROVIDER_SET.has(providerId)) {
      return map.providers[providerId] || null
    }
    if (SEARCH_PROVIDER_SET.has(providerId)) {
      return map.search[providerId] || null
    }
    return null
  } catch {
    return null
  }
}

function buildMaskStatus(rawKey) {
  const trimmed = typeof rawKey === 'string' ? rawKey.trim() : ''
  if (!trimmed) {
    return { hasKey: false, last4: null }
  }
  // Never expose short keys (<= 4 chars) in full; only expose trailing 4 chars for longer keys.
  const last4 = trimmed.length > 4 ? trimmed.slice(-4) : null
  return { hasKey: true, last4 }
}

export function buildSecretsStatusFromMap(map) {
  const providers = {}
  for (const id of AI_PROVIDER_IDS) {
    providers[id] = buildMaskStatus(map.providers[id])
  }
  const search = {}
  for (const id of SEARCH_PROVIDER_IDS) {
    search[id] = buildMaskStatus(map.search[id])
  }
  return { providers, search }
}

/**
 * Return safe status (`{ hasKey, last4 }`) for every AI and search provider.
 * Raw keys are never returned.
 */
export function getSecretsStatus(dataDir) {
  const map = readSecretsMap(dataDir)
  return buildSecretsStatusFromMap(map)
}

function applySingleUpdate(map, providerId, value) {
  if (!isKnownSecretProvider(providerId)) {
    const err = new Error(`Unknown secret provider: ${providerId}`)
    err.statusCode = 400
    throw err
  }
  const bucket = AI_PROVIDER_SET.has(providerId) ? map.providers : map.search
  if (value === null) {
    delete bucket[providerId]
    return true
  }
  if (value === undefined) {
    return false
  }
  if (typeof value !== 'string') {
    const err = new Error(`Secret value for "${providerId}" must be a string or null`)
    err.statusCode = 400
    throw err
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return false
  }
  bucket[providerId] = trimmed
  return true
}

/**
 * Save or update one or more API keys atomically in `<DATA_DIR>/secrets.json`.
 * Accepts `{ providers?: {...}, search?: {...} }`, `{ keys?: {...} }`,
 * `{ provider, apiKey }`, or flat `{ [providerId]: '...' }`.
 */
export function saveSecrets(dataDir, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    const err = new Error('Secrets payload must be a JSON object')
    err.statusCode = 400
    throw err
  }

  const map = readSecretsMap(dataDir)
  let changed = false

  if (typeof body.provider === 'string' && 'apiKey' in body) {
    if (applySingleUpdate(map, body.provider, body.apiKey)) {
      changed = true
    }
  }

  if (body.providers !== undefined) {
    if (!body.providers || typeof body.providers !== 'object' || Array.isArray(body.providers)) {
      const err = new Error('"providers" must be an object')
      err.statusCode = 400
      throw err
    }
    for (const [id, val] of Object.entries(body.providers)) {
      if (!AI_PROVIDER_SET.has(id)) {
        const err = new Error(`Unknown AI provider: ${id}`)
        err.statusCode = 400
        throw err
      }
      if (applySingleUpdate(map, id, val)) changed = true
    }
  }

  if (body.search !== undefined) {
    if (!body.search || typeof body.search !== 'object' || Array.isArray(body.search)) {
      const err = new Error('"search" must be an object')
      err.statusCode = 400
      throw err
    }
    for (const [id, val] of Object.entries(body.search)) {
      if (!SEARCH_PROVIDER_SET.has(id)) {
        const err = new Error(`Unknown search provider: ${id}`)
        err.statusCode = 400
        throw err
      }
      if (applySingleUpdate(map, id, val)) changed = true
    }
  }

  if (body.keys !== undefined) {
    if (!body.keys || typeof body.keys !== 'object' || Array.isArray(body.keys)) {
      const err = new Error('"keys" must be an object')
      err.statusCode = 400
      throw err
    }
    for (const [id, val] of Object.entries(body.keys)) {
      if (applySingleUpdate(map, id, val)) changed = true
    }
  }

  for (const [key, val] of Object.entries(body)) {
    if (key === 'providers' || key === 'search' || key === 'keys' || key === 'provider' || key === 'apiKey') {
      continue
    }
    if (applySingleUpdate(map, key, val)) changed = true
  }

  if (changed || !fs.existsSync(getSecretsFilePath(dataDir))) {
    writeSecretsMap(dataDir, map)
  }

  return buildSecretsStatusFromMap(map)
}

/**
 * Remove a provider's API key from `<DATA_DIR>/secrets.json` atomically.
 */
export function deleteSecret(dataDir, providerId) {
  if (!isKnownSecretProvider(providerId)) {
    const err = new Error(`Unknown secret provider: ${providerId}`)
    err.statusCode = 404
    throw err
  }

  const map = readSecretsMap(dataDir)
  const bucket = AI_PROVIDER_SET.has(providerId) ? map.providers : map.search
  const existed = Object.prototype.hasOwnProperty.call(bucket, providerId)

  if (existed) {
    delete bucket[providerId]
    writeSecretsMap(dataDir, map)
  }

  return {
    deleted: existed,
    ...buildSecretsStatusFromMap(map),
  }
}

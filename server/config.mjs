import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const PROJECT_ROOT = path.resolve(__dirname, '..')
export const DEFAULT_PORT = 5173
export const DEFAULT_DEV_API_PORT = 5174
export const DEFAULT_DATA_DIR = 'D:\\FlowOS-Data'

/**
 * Resolve the HTTP port for the FlowOS local server.
 */
export function resolvePort(env = process.env, fallback = DEFAULT_PORT) {
  const raw = env.FLOWOS_PORT || env.PORT
  if (!raw) return fallback
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid FLOWOS_PORT value: "${raw}"`)
  }
  return parsed
}

/**
 * Resolve the configured data directory path without creating it.
 */
export function resolveDataDir(env = process.env) {
  const custom = env.FLOWOS_DATA_DIR?.trim()
  return custom ? path.resolve(custom) : DEFAULT_DATA_DIR
}

/**
 * Resolve the built frontend directory (`dist/`).
 */
export function resolveDistDir(rootDir = PROJECT_ROOT, env = process.env) {
  const custom = env.FLOWOS_DIST_DIR?.trim()
  return custom ? path.resolve(custom) : path.join(rootDir, 'dist')
}

/**
 * Resolve the runtime PID file path under `%LOCALAPPDATA%\FlowOS\server.pid`.
 */
export function resolvePidFile(env = process.env) {
  const custom = env.FLOWOS_PID_FILE?.trim()
  if (custom) return path.resolve(custom)
  const localAppData = env.LOCALAPPDATA || env.HOME || env.USERPROFILE || PROJECT_ROOT
  return path.join(localAppData, 'FlowOS', 'server.pid')
}

/**
 * Resolve the runtime server log file path under `%LOCALAPPDATA%\FlowOS\server.log`.
 */
export function resolveLogFile(env = process.env) {
  const custom = env.FLOWOS_LOG_FILE?.trim()
  if (custom) return path.resolve(custom)
  const localAppData = env.LOCALAPPDATA || env.HOME || env.USERPROFILE || PROJECT_ROOT
  return path.join(localAppData, 'FlowOS', 'server.log')
}

/**
 * Read package version synchronously from package.json.
 */
export function readAppVersion(rootDir = PROJECT_ROOT) {
  try {
    const pkgRaw = fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')
    const pkg = JSON.parse(pkgRaw)
    return typeof pkg.version === 'string' ? pkg.version : '1.0.0'
  } catch {
    return '1.0.0'
  }
}

/**
 * Check whether built-in `node:sqlite` is available in this Node runtime.
 */
export async function checkSqliteAvailable() {
  try {
    const sqlite = await import('node:sqlite')
    return typeof sqlite.DatabaseSync === 'function'
  } catch {
    return false
  }
}

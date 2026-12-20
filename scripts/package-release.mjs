import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')
const RELEASE_DIR = path.join(PROJECT_ROOT, 'release')
const DEFAULT_DEV_SERVER_PORT = 5173

const OS_JUNK_NAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  'ehthumbs.db',
  'secrets.json',
  '.env',
])

const FORBIDDEN_EXTENSIONS = ['.tmp', '.bak', '.swp', '.swo', '.log', '.db', '.db-wal', '.db-shm', '.zip']
const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/i

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toDosDateTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  return { dosDate, dosTime }
}

/**
 * Create a cross-platform ZIP archive using only Node built-ins.
 * Entry paths always use forward slashes (`/`) and UTF-8 encoding flag.
 */
function createZipArchive(sourceDir, outZipPath) {
  const relFiles = listFilesRecursive(sourceDir).sort()
  const localChunks = []
  const centralChunks = []
  let localOffset = 0

  for (const relPath of relFiles) {
    const absPath = path.join(sourceDir, ...relPath.split('/'))
    const data = fs.readFileSync(absPath)
    const stat = fs.statSync(absPath)
    const nameBuf = Buffer.from(relPath, 'utf8')
    const checksum = crc32(data)
    const { dosDate, dosTime } = toDosDateTime(stat.mtime)

    const deflated = zlib.deflateRawSync(data, { level: 9 })
    const useDeflate = deflated.length < data.length
    const method = useDeflate ? 8 : 0
    const payload = useDeflate ? deflated : data

    // Match .NET ZipFile.CreateFromDirectory / Windows Explorer conventions:
    // - Set UTF-8 flag (bit 11) only when entry path has non-ASCII bytes
    // - Use MS-DOS/FAT creator (0x0014) and zero externalAttributes so Windows
    //   tools never see negative signed Unix mode bits, while keeping `/` separators
    const hasNonAscii = nameBuf.length !== relPath.length
    const flags = hasNonAscii ? 0x0800 : 0x0000
    const versionNeeded = useDeflate ? 20 : 10
    const versionMadeBy = (0 << 8) | 20
    const externalAttributes = 0x00000000

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(versionNeeded, 4)
    localHeader.writeUInt16LE(flags, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localChunks.push(localHeader, nameBuf, payload)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(versionMadeBy, 4)
    centralHeader.writeUInt16LE(versionNeeded, 6)
    centralHeader.writeUInt16LE(flags, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra length
    centralHeader.writeUInt16LE(0, 32) // comment length
    centralHeader.writeUInt16LE(0, 34) // disk number
    centralHeader.writeUInt16LE(0, 36) // internal attrs
    centralHeader.writeUInt32LE(externalAttributes, 38)
    centralHeader.writeUInt32LE(localOffset, 42)

    centralChunks.push(centralHeader, nameBuf)
    localOffset += localHeader.length + nameBuf.length + payload.length
  }

  const centralDirBuf = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(relFiles.length, 8)
  eocd.writeUInt16LE(relFiles.length, 10)
  eocd.writeUInt32LE(centralDirBuf.length, 12)
  eocd.writeUInt32LE(localOffset, 16)
  eocd.writeUInt16LE(0, 20)

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true })
  fs.writeFileSync(outZipPath, Buffer.concat([...localChunks, centralDirBuf, eocd]))

  return relFiles
}

function listFilesRecursive(rootDir, currentDir = rootDir) {
  const results = []
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const absPath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(rootDir, absPath))
    } else if (entry.isFile()) {
      results.push(path.relative(rootDir, absPath).split(path.sep).join('/'))
    }
  }
  return results
}

function formatExecResult(label, result) {
  const parts = [
    `${label} failed (status=${result.status ?? 'null'}, signal=${result.signal ?? 'none'})`,
  ]
  if (result.error) {
    parts.push(`error: ${result.error.message || String(result.error)}`)
  }
  const stdout = String(result.stdout || '').trim()
  const stderr = String(result.stderr || '').trim()
  if (stdout) parts.push(`stdout:\n${stdout}`)
  if (stderr) parts.push(`stderr:\n${stderr}`)
  return parts.join('\n')
}

function extractZipNative(zipPath, destDir) {
  const absZip = path.resolve(zipPath)
  const absDest = path.resolve(destDir)
  fs.rmSync(absDest, { recursive: true, force: true })
  fs.mkdirSync(absDest, { recursive: true })

  if (process.platform === 'win32') {
    const psZip = absZip.replace(/'/g, "''")
    const psDest = absDest.replace(/'/g, "''")
    const psCommand = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `[System.IO.Compression.ZipFile]::ExtractToDirectory('${psZip}', '${psDest}')`,
    ].join('; ')

    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { encoding: 'utf8', windowsHide: true },
    )
    if (result.error || result.status !== 0) {
      throw new Error(formatExecResult('PowerShell ZipFile.ExtractToDirectory', result))
    }
    return {
      extractor: 'powershell.exe .NET ZipFile.ExtractToDirectory',
      stdout: String(result.stdout || '').trim(),
      stderr: String(result.stderr || '').trim(),
    }
  }

  let result = spawnSync('unzip', ['-q', absZip, '-d', absDest], { encoding: 'utf8' })
  if (result.error?.code === 'ENOENT') {
    result = spawnSync('python3', ['-m', 'zipfile', '-e', absZip, absDest], { encoding: 'utf8' })
    if (result.error || result.status !== 0) {
      throw new Error(formatExecResult('python3 -m zipfile', result))
    }
    return {
      extractor: 'python3 -m zipfile',
      stdout: String(result.stdout || '').trim(),
      stderr: String(result.stderr || '').trim(),
    }
  }
  if (result.error || result.status !== 0) {
    throw new Error(formatExecResult('unzip', result))
  }
  return {
    extractor: 'unzip',
    stdout: String(result.stdout || '').trim(),
    stderr: String(result.stderr || '').trim(),
  }
}

function parseArgs(argv) {
  let versionOverride = null
  let smokeTest = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--smoke-test') {
      smokeTest = true
    } else if (arg === '--version') {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --version flag.')
      }
      versionOverride = next
      i++
    } else if (arg.startsWith('--version=')) {
      versionOverride = arg.slice('--version='.length)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return { versionOverride, smokeTest }
}

function normalizeVersion(rawVersion) {
  const trimmed = String(rawVersion || '').trim().replace(/^v(?=\d)/, '')
  if (!trimmed || trimmed.includes('..') || !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(trimmed)) {
    throw new Error(`Invalid release version: "${rawVersion}"`)
  }
  return trimmed
}

function isExcludedFile(name, extraExcludes = new Set()) {
  const lower = name.toLowerCase()
  if (OS_JUNK_NAMES.has(lower)) return true
  if (lower.startsWith('.env.')) return true
  if (TEST_FILE_PATTERN.test(lower)) return true
  if (extraExcludes.has(lower)) return true
  return FORBIDDEN_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function copyDirectoryFiltered(srcDir, destDir, options = {}) {
  const extraExcludes = new Set((options.excludeNames || []).map((n) => n.toLowerCase()))
  const excludeSourceMaps = Boolean(options.excludeSourceMaps)
  fs.mkdirSync(destDir, { recursive: true })

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === 'node_modules') continue
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)

    if (entry.isDirectory()) {
      copyDirectoryFiltered(srcPath, destPath, options)
      continue
    }
    if (!entry.isFile()) continue
    if (isExcludedFile(entry.name, extraExcludes)) continue
    if (excludeSourceMaps && entry.name.toLowerCase().endsWith('.map')) continue

    fs.copyFileSync(srcPath, destPath)
  }
}

function buildRuntimePackageJson(rootPkg, version) {
  const runtimeScripts = {
    start: 'node server/index.mjs',
  }
  const forwardedScripts = [
    'autostart:install',
    'autostart:uninstall',
    'autostart:status',
    'server:restart',
  ]
  for (const key of forwardedScripts) {
    if (typeof rootPkg.scripts?.[key] === 'string') {
      runtimeScripts[key] = rootPkg.scripts[key]
    }
  }

  return {
    name: rootPkg.name || 'flow-os',
    private: true,
    version,
    type: 'module',
    description:
      rootPkg.description ||
      'FlowOS — a local-first personal productivity operating system for the browser.',
    engines: {
      node: '>=22.13.0',
    },
    scripts: runtimeScripts,
  }
}

function buildQuickstartText(version) {
  return [
    `FlowOS v${version} — Portable Release Quick Start`,
    '================================================',
    '',
    'Requirements:',
    '  - Node.js 22.13+ (built-in node:sqlite support required)',
    '  - No "npm install" is needed.',
    '',
    'Quick Start:',
    '  1. Extract this archive to a permanent folder.',
    '  2. Run:  node server/index.mjs',
    '     (or:  npm start)',
    '  3. Open: http://localhost:5173',
    '',
    'Windows Autostart (optional):',
    '  - Install:   npm run autostart:install',
    '  - Status:    npm run autostart:status',
    '  - Restart:   npm run server:restart',
    '  - Uninstall: npm run autostart:uninstall',
    '',
    'Custom Data Directory (for systems without a D: drive):',
    '  By default FlowOS stores data in D:\\FlowOS-Data and refuses',
    '  to silently fall back to C:. To use a different folder, set',
    '  the FLOWOS_DATA_DIR environment variable before starting:',
    '',
    '  PowerShell:',
    '    $env:FLOWOS_DATA_DIR = "C:\\FlowOS-Data"',
    '    node server/index.mjs',
    '',
    '  Command Prompt (cmd.exe):',
    '    set FLOWOS_DATA_DIR=C:\\FlowOS-Data',
    '    node server/index.mjs',
    '',
    '  Linux / macOS:',
    '    FLOWOS_DATA_DIR="$HOME/FlowOS-Data" node server/index.mjs',
    '',
    'Optional Port Override:',
    '  Set FLOWOS_PORT (default: 5173) if port 5173 is already in use.',
    '',
  ].join('\n')
}

function assertCleanStagingContents(files) {
  for (const relPath of files) {
    const parts = relPath.split('/')
    const baseName = parts[parts.length - 1]
    const lowerBase = baseName.toLowerCase()

    if (parts.some((p) => p.toLowerCase() === 'node_modules')) {
      throw new Error(`Forbidden node_modules path in staging: ${relPath}`)
    }
    if (lowerBase === 'package-release.mjs') {
      throw new Error(`Forbidden packaging script in staging: ${relPath}`)
    }
    if (TEST_FILE_PATTERN.test(lowerBase)) {
      throw new Error(`Forbidden test file in staging: ${relPath}`)
    }
    if (OS_JUNK_NAMES.has(lowerBase) || lowerBase.startsWith('.env.')) {
      throw new Error(`Forbidden local/secret file in staging: ${relPath}`)
    }
    if (FORBIDDEN_EXTENSIONS.some((ext) => lowerBase.endsWith(ext))) {
      throw new Error(`Forbidden file extension in staging: ${relPath}`)
    }
  }
}

function computeSha256(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function getFreePort(avoidPort = DEFAULT_DEV_SERVER_PORT) {
  return new Promise((resolve, reject) => {
    const attempt = (triesLeft) => {
      const srv = net.createServer()
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        srv.close((err) => {
          if (err) {
            reject(err)
            return
          }
          if (port === avoidPort && triesLeft > 0) {
            attempt(triesLeft - 1)
            return
          }
          resolve(port)
        })
      })
    }
    attempt(5)
  })
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function containsNodeModulesDir(dirPath) {
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name.toLowerCase() === 'node_modules') return true
    if (containsNodeModulesDir(path.join(dirPath, entry.name))) return true
  }
  return false
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  await new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    child.once('close', finish)
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Already exited
      }
      setTimeout(finish, 500)
    }, 4000)
    try {
      child.kill('SIGTERM')
    } catch {
      finish()
    }
  })
}

async function runSmokeTest(zipPath) {
  const rawSmokeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-smoke-'))
  const smokeRoot = fs.realpathSync.native
    ? fs.realpathSync.native(rawSmokeRoot)
    : path.resolve(rawSmokeRoot)
  const extractDir = path.join(smokeRoot, 'app')
  const dataDir = path.join(smokeRoot, 'data')
  const stateDir = path.join(smokeRoot, 'state')
  const pidFile = path.join(stateDir, 'server.pid')
  const logFile = path.join(stateDir, 'server.log')
  let child = null

  try {
    const extractInfo = extractZipNative(zipPath, extractDir)

    const extractedFiles = fs.existsSync(extractDir)
      ? listFilesRecursive(extractDir).sort()
      : []

    if (containsNodeModulesDir(extractDir)) {
      throw new Error('Smoke test failed: extracted archive contains node_modules.')
    }

    const entryPath = path.join(extractDir, 'server', 'index.mjs')
    const distIndexPath = path.join(extractDir, 'dist', 'index.html')
    if (!fs.existsSync(entryPath) || !fs.existsSync(distIndexPath)) {
      const missing = []
      if (!fs.existsSync(entryPath)) missing.push('server/index.mjs')
      if (!fs.existsSync(distIndexPath)) missing.push('dist/index.html')
      const listing =
        extractedFiles.length > 0
          ? extractedFiles.map((f) => `  - ${f}`).join('\n')
          : '  (empty directory)'
      const diag = [
        `Smoke test failed: extracted archive is missing ${missing.join(', ')}.`,
        `  extractor: ${extractInfo.extractor}`,
        `  zipPath: ${path.resolve(zipPath)} (${fs.statSync(zipPath).size} bytes)`,
        `  extractDir: ${extractDir}`,
        `  extracted file count: ${extractedFiles.length}`,
        extractInfo.stdout ? `  extractor stdout: ${extractInfo.stdout}` : null,
        extractInfo.stderr ? `  extractor stderr: ${extractInfo.stderr}` : null,
        `  extracted files:\n${listing}`,
      ]
        .filter(Boolean)
        .join('\n')
      throw new Error(diag)
    }

    const port = await getFreePort(DEFAULT_DEV_SERVER_PORT)
    if (port === DEFAULT_DEV_SERVER_PORT) {
      throw new Error(`Smoke test refused to run on default port ${DEFAULT_DEV_SERVER_PORT}.`)
    }

    const childEnv = { ...process.env }
    delete childEnv.FLOWOS_DIST_DIR
    delete childEnv.PORT
    childEnv.FLOWOS_PORT = String(port)
    childEnv.FLOWOS_DATA_DIR = dataDir
    childEnv.FLOWOS_PID_FILE = pidFile
    childEnv.FLOWOS_LOG_FILE = logFile

    let stdout = ''
    let stderr = ''
    let exitInfo = null

    child = spawn(process.execPath, [entryPath], {
      cwd: extractDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.once('exit', (code, signal) => {
      exitInfo = { code, signal }
    })

    const baseUrl = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 15_000
    let healthStatus = 0
    let healthBody = null
    let lastError = null

    while (Date.now() < deadline) {
      if (exitInfo) {
        throw new Error(
          `Smoke test server exited prematurely (code=${exitInfo.code}, signal=${exitInfo.signal}).\nstdout: ${stdout}\nstderr: ${stderr}`,
        )
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`)
        healthStatus = res.status
        if (res.ok) {
          healthBody = await res.json()
          break
        }
        lastError = new Error(`Unexpected /api/health status: ${res.status}`)
      } catch (err) {
        lastError = err
      }
      await new Promise((r) => setTimeout(r, 100))
    }

    if (!healthBody) {
      throw new Error(
        `Smoke test timed out waiting for /api/health on ${baseUrl}. Last error: ${lastError?.message || lastError}\nstdout: ${stdout}\nstderr: ${stderr}`,
      )
    }
    if (healthStatus !== 200 || healthBody.service !== 'flowos-server') {
      throw new Error(
        `Smoke test /api/health check failed: status=${healthStatus}, body=${JSON.stringify(healthBody)}`,
      )
    }
    if (!healthBody.ok || !healthBody.distExists) {
      throw new Error(
        `Smoke test /api/health reported unhealthy state: ${JSON.stringify(healthBody)}`,
      )
    }

    const indexRes = await fetch(`${baseUrl}/`)
    const indexStatus = indexRes.status
    const contentType = indexRes.headers.get('content-type') || ''
    const indexHtml = await indexRes.text()

    if (indexStatus !== 200 || !contentType.toLowerCase().includes('text/html')) {
      throw new Error(
        `Smoke test GET / failed: status=${indexStatus}, content-type="${contentType}"`,
      )
    }
    if (!/<html\b/i.test(indexHtml)) {
      throw new Error('Smoke test GET / did not return an HTML document.')
    }

    return {
      port,
      healthStatus,
      service: healthBody.service,
      version: healthBody.version,
      sqliteAvailable: healthBody.sqliteAvailable,
      indexStatus,
      contentType,
      noNodeModules: true,
    }
  } finally {
    await stopChildProcess(child)
    if (fs.existsSync(smokeRoot)) {
      fs.rmSync(smokeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  }
}

async function main() {
  const { versionOverride, smokeTest } = parseArgs(process.argv.slice(2))
  const rootPkgPath = path.join(PROJECT_ROOT, 'package.json')
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'))
  const version = normalizeVersion(versionOverride ?? rootPkg.version)

  const distDir = path.join(PROJECT_ROOT, 'dist')
  const distIndex = path.join(distDir, 'index.html')
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run "npm run build" before packaging a release.')
  }

  const archiveName = `FlowOS-v${version}.zip`
  const archivePath = path.join(RELEASE_DIR, archiveName)
  const checksumPath = path.join(RELEASE_DIR, 'SHA256SUMS.txt')
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-release-'))

  let packagedFiles = []
  try {
    copyDirectoryFiltered(distDir, path.join(stagingDir, 'dist'), {
      excludeSourceMaps: true,
    })
    copyDirectoryFiltered(path.join(PROJECT_ROOT, 'server'), path.join(stagingDir, 'server'))
    copyDirectoryFiltered(path.join(PROJECT_ROOT, 'scripts'), path.join(stagingDir, 'scripts'), {
      excludeNames: ['package-release.mjs'],
    })

    const runtimePkg = buildRuntimePackageJson(rootPkg, version)
    fs.writeFileSync(
      path.join(stagingDir, 'package.json'),
      `${JSON.stringify(runtimePkg, null, 2)}\n`,
      'utf8',
    )
    fs.writeFileSync(path.join(stagingDir, 'QUICKSTART.txt'), buildQuickstartText(version), 'utf8')

    const stagedFiles = listFilesRecursive(stagingDir).sort()
    assertCleanStagingContents(stagedFiles)

    fs.mkdirSync(RELEASE_DIR, { recursive: true })
    if (fs.existsSync(archivePath)) {
      fs.rmSync(archivePath, { force: true })
    }

    packagedFiles = createZipArchive(stagingDir, archivePath)
  } finally {
    if (fs.existsSync(stagingDir)) {
      fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  }

  const sha256 = computeSha256(archivePath)
  fs.writeFileSync(checksumPath, `${sha256}  ${archiveName}\n`, 'utf8')

  const archiveSize = fs.statSync(archivePath).size
  console.log(`[release] Built ${path.relative(PROJECT_ROOT, archivePath)}`)
  console.log(`[release] Version: ${version}`)
  console.log(`[release] Size: ${formatBytes(archiveSize)} (${archiveSize} bytes)`)
  console.log(`[release] SHA256: ${sha256}`)
  console.log(`[release] Checksums: ${path.relative(PROJECT_ROOT, checksumPath)}`)
  console.log(`[release] Packaged files (${packagedFiles.length}):`)
  for (const file of packagedFiles) {
    console.log(`  - ${file}`)
  }

  if (smokeTest) {
    console.log('[release] Running isolated smoke test (no node_modules)...')
    const result = await runSmokeTest(archivePath)
    console.log(
      `[release] Smoke test PASSED (port=${result.port}, /api/health=${result.healthStatus} service=${result.service} sqlite=${result.sqliteAvailable}, /=${result.indexStatus}, noNodeModules=${result.noNodeModules})`,
    )
  }
}

main().catch((err) => {
  console.error(`[release] ERROR: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})

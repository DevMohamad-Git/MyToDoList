import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { PROJECT_ROOT, resolveDataDir, resolveLogFile, resolvePidFile } from './config.mjs'
import { assertDataDirDriveExists, ensureDataDir, getDataDirAttributes, showDataDir } from './storage/dataDir.mjs'
import { acquireDataDirLock, acquirePidLock, releasePidLock } from './storage/lock.mjs'

function findMissingWindowsDrive() {
  for (const letter of ['Q', 'R', 'V', 'W', 'X', 'Y', 'Z']) {
    const root = `${letter}:\\`
    if (!fs.existsSync(root)) return root
  }
  return null
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => (err ? reject(err) : resolve(port)))
    })
    srv.on('error', reject)
  })
}

function runNodeServerOnce(envOverrides) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'index.mjs')], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8')
    })
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8')
    })
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

async function waitForHealth(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`)
      if (res.ok) return await res.json()
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error(`Timed out waiting for FlowOS health on port ${port}`)
}

describe('FlowOS Stage 7: launcher, drive D: safety, single-instance lock, and clean stop', () => {
  const tempRoots = []
  const servers = []
  const childProcs = []

  function makeTempRoot(prefix = 'flowos-stage7-') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
    tempRoots.push(dir)
    return dir
  }

  afterEach(async () => {
    while (childProcs.length > 0) {
      const proc = childProcs.pop()
      try {
        if (proc && proc.exitCode === null) {
          proc.kill('SIGTERM')
          await new Promise((r) => setTimeout(r, 200))
          if (proc.exitCode === null) proc.kill('SIGKILL')
        }
      } catch {
        // Ignore cleanup errors
      }
    }
    while (servers.length > 0) {
      const srv = servers.pop()
      try {
        await srv.close()
      } catch {
        // Ignore cleanup errors
      }
    }
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  it('defaults to D:\\FlowOS-Data, refuses C: fallback when drive is missing, and preserves user-unhidden folder', async () => {
    expect(resolveDataDir({})).toBe('D:\\FlowOS-Data')
    expect(resolvePidFile({ LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' })).toBe(
      path.join('C:\\Users\\Test\\AppData\\Local', 'FlowOS', 'server.pid'),
    )
    expect(resolveLogFile({ LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' })).toBe(
      path.join('C:\\Users\\Test\\AppData\\Local', 'FlowOS', 'server.log'),
    )

    const root = makeTempRoot()
    const distDir = path.join(root, 'dist')
    const dataDir = path.join(root, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')

    // Missing drive test (no auto-creation on C:)
    if (process.platform === 'win32') {
      const missingDrive = findMissingWindowsDrive()
      if (missingDrive) {
        const missingDataDir = path.join(missingDrive, 'FlowOS-Data')
        expect(() => assertDataDirDriveExists(missingDataDir)).toThrow(/Refusing to fall back to C:/i)
        expect(() => ensureDataDir(missingDataDir)).toThrow(/Refusing to fall back to C:/i)

        const pidFile = path.join(root, 'state', 'server.pid')
        const logFile = path.join(root, 'state', 'server.log')
        const res = await runNodeServerOnce({
          FLOWOS_DATA_DIR: missingDataDir,
          FLOWOS_DIST_DIR: distDir,
          FLOWOS_PID_FILE: pidFile,
          FLOWOS_LOG_FILE: logFile,
          FLOWOS_PORT: '0',
        })
        expect(res.code).toBe(1)
        expect(res.stderr).toMatch(/Refusing to fall back to C:/i)
        expect(fs.existsSync(pidFile)).toBe(false)
        expect(fs.existsSync(logFile)).toBe(true)
        expect(fs.readFileSync(logFile, 'utf8')).toMatch(/Refusing to fall back to C:/i)
      }
    }

    // Initial setup applies +h (never +s), and respects user unhiding on subsequent launches
    const srv1 = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    servers.push(srv1)

    if (process.platform === 'win32') {
      const attrsInitial = getDataDirAttributes(dataDir)
      expect(attrsInitial.hidden).toBe(true)
      expect(attrsInitial.system).toBe(false)

      const attrsShown = showDataDir(dataDir)
      expect(attrsShown.hidden).toBe(false)
      expect(attrsShown.system).toBe(false)
    }

    await srv1.close()
    servers.pop()

    // Re-opening an already initialized dataDir must NOT forcibly re-hide a user-unhidden folder
    const srv2 = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    servers.push(srv2)
    if (process.platform === 'win32') {
      const attrsAfterRestart = getDataDirAttributes(dataDir)
      expect(attrsAfterRestart.hidden).toBe(false)
      expect(attrsAfterRestart.system).toBe(false)
    }
  })

  it('enforces single-instance locking on dataDir and PID/port across both in-process and child-process servers', async () => {
    const root = makeTempRoot()
    const distDir = path.join(root, 'dist')
    const dataDir = path.join(root, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')

    // 1) In-process single-writer lock prevents a second server from opening the same dataDir/flowos.db
    const srv = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    servers.push(srv)

    await expect(
      startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir }),
    ).rejects.toThrow(/already running/i)

    await srv.close()
    servers.pop()

    // 2) Stale PID & dataDir lock recovery
    const stalePidFile = path.join(root, 'stale', 'server.pid')
    fs.mkdirSync(path.dirname(stalePidFile), { recursive: true })
    fs.writeFileSync(stalePidFile, '99999999\n', 'utf8')
    const releaseStalePid = acquirePidLock(stalePidFile)
    expect(Number(fs.readFileSync(stalePidFile, 'utf8').trim())).toBe(process.pid)
    expect(() => acquirePidLock(stalePidFile)).not.toThrow() // same PID re-entry check? wait: same PID is allowed ONLY if released; let's release cleanly
    releaseStalePid()
    expect(fs.existsSync(stalePidFile)).toBe(false)

    const staleLockFile = path.join(dataDir, '.flowos.lock')
    fs.writeFileSync(staleLockFile, JSON.stringify({ pid: 99999999, instanceId: 'dead' }), 'utf8')
    const releaseDataLock = acquireDataDirLock(dataDir, { port: 5173 })
    expect(fs.existsSync(staleLockFile)).toBe(true)
    releaseDataLock()
    expect(fs.existsSync(staleLockFile)).toBe(false)

    // 3) Real child-process single-instance check (PID lock + port + dataDir lock)
    const port = await getFreePort()
    const pidFile = path.join(root, 'runtime', 'server.pid')
    const logFile = path.join(root, 'runtime', 'server.log')
    const baseEnv = {
      ...process.env,
      FLOWOS_PORT: String(port),
      FLOWOS_DATA_DIR: dataDir,
      FLOWOS_DIST_DIR: distDir,
      FLOWOS_PID_FILE: pidFile,
      FLOWOS_LOG_FILE: logFile,
    }

    const child1 = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'index.mjs')], {
      cwd: PROJECT_ROOT,
      env: baseEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    childProcs.push(child1)

    const health = await waitForHealth(port)
    expect(health.ok).toBe(true)
    expect(health.service).toBe('flowos-server')
    expect(health.pid).toBe(child1.pid)
    expect(fs.existsSync(pidFile)).toBe(true)
    expect(Number(fs.readFileSync(pidFile, 'utf8').trim())).toBe(child1.pid)
    expect(fs.existsSync(path.join(dataDir, '.flowos.lock'))).toBe(true)

    // Second instance with same PID file -> must exit 1 immediately
    const secondByPid = await runNodeServerOnce(baseEnv)
    expect(secondByPid.code).toBe(1)
    expect(secondByPid.stderr).toMatch(/already running/i)

    // Second instance even with PID lock disabled -> blocked by dataDir lock or port conflict
    const secondByDataDir = await runNodeServerOnce({
      ...baseEnv,
      FLOWOS_DISABLE_PID_LOCK: '1',
      FLOWOS_PORT: String(await getFreePort()),
    })
    expect(secondByDataDir.code).toBe(1)
    expect(secondByDataDir.stderr).toMatch(/already running/i)

    // Cleanly stop child1 and verify lock/PID cleanup
    releasePidLock(pidFile) // Ensure releasePidLock never deletes another PID's file
    expect(fs.existsSync(pidFile)).toBe(true)

    child1.kill('SIGTERM')
    await new Promise((resolve) => child1.once('close', resolve))
    childProcs.pop()

    if (process.platform !== 'win32') {
      expect(fs.existsSync(pidFile)).toBe(false)
      expect(fs.existsSync(path.join(dataDir, '.flowos.lock'))).toBe(false)
    }
  })

  it('verifies Phase 7 bat-free autostart, launcher safety invariants, webmanifest, and SW-free configuration', () => {
    // 1) .bat files must be completely removed from project root
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'FlowOS.bat'))).toBe(false)
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'Stop-FlowOS.bat'))).toBe(false)
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'FlowOS-Shortcuts.bat'))).toBe(false)

    const autostartPs1 = fs.readFileSync(path.join(PROJECT_ROOT, 'scripts', 'FlowOS-Autostart.ps1'), 'utf8')
    const hiddenVbs = fs.readFileSync(path.join(PROJECT_ROOT, 'scripts', 'FlowOS-Hidden.vbs'), 'utf8')
    const launcherPs1 = fs.readFileSync(path.join(PROJECT_ROOT, 'scripts', 'FlowOS-Launcher.ps1'), 'utf8')
    const dataDirJs = fs.readFileSync(path.join(PROJECT_ROOT, 'server', 'storage', 'dataDir.mjs'), 'utf8')
    const pkgJson = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'))

    // 2) Hidden VBS + Autostart PS1 structure (non-admin Scheduled Task + Startup fallback)
    expect(hiddenVbs).toContain('FlowOS-Launcher.ps1')
    expect(hiddenVbs).toContain('-WindowStyle Hidden')
    expect(hiddenVbs).toContain('-ServerOnly -NoGui')
    expect(hiddenVbs).toMatch(/\.Run\s+cmd,\s*0,\s*False/i)

    expect(autostartPs1).toContain("'install', 'uninstall', 'status', 'restart'")
    expect(autostartPs1).toContain('Register-ScheduledTask')
    expect(autostartPs1).toContain('-RunLevel Limited')
    expect(autostartPs1).toContain('-AtLogOn')
    expect(autostartPs1).toContain('FlowOS-Hidden.vbs')
    expect(autostartPs1).toContain('Install-FlowOSStartupShortcut')
    expect(autostartPs1).toContain('D:\\FlowOS-Data')
    expect(autostartPs1).toMatch(/Refusing to fall back to C:/i)
    expect(autostartPs1).toContain('/api/health')
    expect(autostartPs1).toContain("service -eq 'flowos-server'")

    // 3) npm scripts in package.json
    expect(pkgJson.scripts['autostart:install']).toContain('FlowOS-Autostart.ps1')
    expect(pkgJson.scripts['autostart:install']).toContain('-Action install')
    expect(pkgJson.scripts['autostart:uninstall']).toContain('-Action uninstall')
    expect(pkgJson.scripts['autostart:status']).toContain('-Action status')
    expect(pkgJson.scripts['server:restart']).toContain('-Action restart')

    // 4) No +s anywhere in attrib commands across PS1 and dataDir.mjs
    expect(launcherPs1).not.toMatch(/attrib\.exe[^\r\n]*\+s/i)
    expect(dataDirJs).not.toMatch(/execFileSync\(['"]attrib['"][^\r\n]*\+s/i)
    expect(launcherPs1).toMatch(/attrib\.exe\s+\+h/i)
    expect(dataDirJs).toContain("'+h', '-s'")
    expect(launcherPs1).not.toContain('FlowOS.bat')
    expect(launcherPs1).not.toContain('Stop-FlowOS.bat')

    // 5) Drive D: check & refusal of silent C: fallback
    expect(launcherPs1).toContain('D:\\FlowOS-Data')
    expect(launcherPs1).toMatch(/Refusing to fall back to C:/i)
    expect(launcherPs1).toContain('Resolve-FlowOSDataDirStrict')

    // 6) Strict localhost:5173 + /api/health + flowos-server verification, NO vite preview fallback
    expect(launcherPs1).toContain('$Port = 5173')
    expect(launcherPs1).toContain('http://localhost:$Port')
    expect(launcherPs1).toContain('/api/health')
    expect(launcherPs1).toContain("service -eq 'flowos-server'")
    expect(launcherPs1).not.toMatch(/Start-FlowOSVitePreviewFallback|vite\.js['"]?,\s*['"]preview['"]/i)

    // 7) Direct hidden Node server launch + dist check + server.log + safe -Stop / -Restart / -ServerOnly
    expect(launcherPs1).toContain('server\\index.mjs')
    expect(launcherPs1).toContain('-WindowStyle Hidden')
    expect(launcherPs1).toContain('dist\\index.html')
    expect(launcherPs1).toContain('server.log')
    expect(launcherPs1).toContain('server.pid')
    expect(launcherPs1).toContain('Test-IsFlowOSServerProcess')
    expect(launcherPs1).toContain('[switch]$ServerOnly')
    expect(launcherPs1).toContain('[switch]$Restart')

    // 8) Browser launch safety: -WindowStyle Normal, standalone title matching, fallback + error logging
    expect(launcherPs1).toMatch(/Start-Process\s+-FilePath\s+\$browser\.Path\s+-ArgumentList\s+@\("--app=\$Url"\)\s+-WindowStyle\s+Normal/)
    expect(launcherPs1).toMatch(/Start-Process\s+-FilePath\s+\$Url\s+-WindowStyle\s+Normal/)
    expect(launcherPs1).toContain('IsWindowVisible')
    expect(launcherPs1).toContain(' - Google Chrome')
    expect(launcherPs1).toContain(' - Microsoft Edge')
    expect(launcherPs1).toContain('-AllowFocusExisting')
    expect(launcherPs1).toContain(".Trim('\"')")
    expect(launcherPs1).toContain('Failed to launch')

    // 9) Chrome Web App manifest readiness & NO Service Worker / Workbox
    const manifestPath = path.join(PROJECT_ROOT, 'public', 'manifest.webmanifest')
    expect(fs.existsSync(manifestPath)).toBe(true)
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    expect(manifest.name).toBe('FlowOS')
    expect(manifest.start_url).toBe('/')
    expect(manifest.display).toBe('standalone')
    expect(Array.isArray(manifest.icons)).toBe(true)
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) {
      const iconRel = String(icon.src || '').replace(/^\/+/, '')
      expect(fs.existsSync(path.join(PROJECT_ROOT, 'public', iconRel))).toBe(true)
    }

    const indexHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8')
    expect(indexHtml).toContain('href="/manifest.webmanifest"')
    expect(indexHtml).not.toContain('FlowOS.bat')
    expect(indexHtml).not.toMatch(/serviceWorker\.register/i)

    const viteConfig = fs.readFileSync(path.join(PROJECT_ROOT, 'vite.config.ts'), 'utf8')
    expect(viteConfig).not.toMatch(/VitePWA|vite-plugin-pwa|workbox/i)

    const mainTsx = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'main.tsx'), 'utf8')
    expect(mainTsx).toContain('cleanupLegacyPwa')
    expect(mainTsx).not.toContain('registerServiceWorkerUpdates')

    const staticMjs = fs.readFileSync(path.join(PROJECT_ROOT, 'server', 'static.mjs'), 'utf8')
    expect(staticMjs).toContain("'index.html'")
    expect(staticMjs).toContain("'manifest.webmanifest'")
    expect(staticMjs).toContain("return 'no-cache'")
  })
})

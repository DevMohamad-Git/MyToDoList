import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'
import { EXPECTED_TABLES, SCHEMA_SQL } from './schema.mjs'

const txDepthMap = new WeakMap()

function formatLocalDay(date = new Date()) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function resolveDataDirFromDb(db) {
  try {
    const rows = db.prepare('PRAGMA database_list;').all()
    const main = rows.find((r) => r.name === 'main')
    if (main?.file && main.file !== ':memory:') {
      return path.dirname(main.file)
    }
  } catch {
    // Ignore pragma failure
  }
  return null
}

const COLUMN_MIGRATIONS = [
  {
    table: 'projects',
    column: 'projectType',
    sql: "ALTER TABLE projects ADD COLUMN projectType TEXT NOT NULL DEFAULT 'personal';",
  },
  {
    table: 'projects',
    column: 'hasFinance',
    sql: 'ALTER TABLE projects ADD COLUMN hasFinance INTEGER NOT NULL DEFAULT 0;',
  },
  {
    table: 'projects',
    column: 'contractAmount',
    sql: 'ALTER TABLE projects ADD COLUMN contractAmount INTEGER;',
  },
  {
    table: 'projects',
    column: 'clientName',
    sql: "ALTER TABLE projects ADD COLUMN clientName TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'projects',
    column: 'clientContact',
    sql: "ALTER TABLE projects ADD COLUMN clientContact TEXT NOT NULL DEFAULT '';",
  },
  {
    table: 'attachments',
    column: 'clientVisible',
    sql: 'ALTER TABLE attachments ADD COLUMN clientVisible INTEGER NOT NULL DEFAULT 0;',
  },
  {
    table: 'tasks',
    column: 'milestoneId',
    sql: 'ALTER TABLE tasks ADD COLUMN milestoneId TEXT;',
  },
]

/**
 * Idempotently migrate an existing SQLite database before running new `SCHEMA_SQL`.
 * Takes a warm `sqliteBackup` snapshot into `<dataDir>/backups/pre-hub-migration-YYYY-MM-DD.db`
 * before altering any existing tables.
 */
export async function migrateSchema(db, dataDir = null) {
  const existingTables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';")
      .all()
      .map((r) => r.name),
  )

  const tableColumnsCache = new Map()
  const getTableColumns = (table) => {
    if (!existingTables.has(table)) return null
    if (!tableColumnsCache.has(table)) {
      const cols = new Set(db.prepare(`PRAGMA table_info(${table});`).all().map((c) => c.name))
      tableColumnsCache.set(table, cols)
    }
    return tableColumnsCache.get(table)
  }

  const pending = []
  for (const mig of COLUMN_MIGRATIONS) {
    const cols = getTableColumns(mig.table)
    if (cols && !cols.has(mig.column)) {
      pending.push(mig)
    }
  }

  if (pending.length === 0) {
    return { migrated: false, alteredColumns: [], backupPath: null }
  }

  let backupPath = null
  const resolvedDir = dataDir ? path.resolve(dataDir) : resolveDataDirFromDb(db)
  if (resolvedDir) {
    const backupsDir = path.join(resolvedDir, 'backups')
    await fs.promises.mkdir(backupsDir, { recursive: true })
    const dayKey = formatLocalDay()
    const baseName = `pre-hub-migration-${dayKey}.db`
    let targetPath = path.join(backupsDir, baseName)
    if (fs.existsSync(targetPath)) {
      targetPath = path.join(backupsDir, `pre-hub-migration-${dayKey}-${Date.now()}.db`)
    }
    const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`
    try {
      await sqliteBackup(db, tmpPath)
      await fs.promises.rename(tmpPath, targetPath)
      backupPath = targetPath
    } catch (err) {
      try {
        await fs.promises.rm(tmpPath, { force: true })
      } catch {
        // Ignore cleanup failure
      }
      throw err
    }
  }

  runTransaction(db, () => {
    for (const mig of pending) {
      db.exec(mig.sql)
    }
  })

  return {
    migrated: true,
    alteredColumns: pending.map((m) => `${m.table}.${m.column}`),
    backupPath,
  }
}

/**
 * Open (or create) `<dataDir>/flowos.db` using `node:sqlite`, enforce WAL mode and
 * foreign keys, run safe schema migrations, and initialize all tables + indexes.
 */
export async function openFlowDatabase(dataDir) {
  const dbPath = path.join(path.resolve(dataDir), 'flowos.db')
  const db = new DatabaseSync(dbPath)

  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA synchronous = FULL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  await migrateSchema(db, dataDir)
  db.exec(SCHEMA_SQL)

  return {
    db,
    dbPath,
    close: () => {
      db.close()
    },
  }
}

/**
 * Execute `fn` inside a `BEGIN IMMEDIATE ... COMMIT` transaction (or `SAVEPOINT` if nested).
 */
export function runTransaction(db, fn) {
  const depth = txDepthMap.get(db) || 0
  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE;')
    txDepthMap.set(db, 1)
    try {
      const result = fn()
      db.exec('COMMIT;')
      return result
    } catch (err) {
      try {
        db.exec('ROLLBACK;')
      } catch {
        // Ignore rollback failure if already rolled back
      }
      throw err
    } finally {
      txDepthMap.delete(db)
    }
  }

  const spName = `sp_${depth}`
  db.exec(`SAVEPOINT ${spName};`)
  txDepthMap.set(db, depth + 1)
  try {
    const result = fn()
    db.exec(`RELEASE SAVEPOINT ${spName};`)
    return result
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${spName};`)
      db.exec(`RELEASE SAVEPOINT ${spName};`)
    } catch {
      // Ignore savepoint rollback failure
    }
    throw err
  } finally {
    txDepthMap.set(db, depth)
  }
}

/**
 * Inspect active SQLite pragmas and verify table presence for `/api/health` and `/api/storage/status`.
 */
export function getDatabaseDiagnostics(db, dbPath) {
  const journalRow = db.prepare('PRAGMA journal_mode;').get()
  const fkRow = db.prepare('PRAGMA foreign_keys;').get()
  const tableRows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';")
    .all()
  const existingNames = new Set(tableRows.map((r) => r.name))
  const missingTables = EXPECTED_TABLES.filter((name) => !existingNames.has(name))

  return {
    ok: missingTables.length === 0,
    path: dbPath,
    journalMode: String(journalRow?.journal_mode || '').toLowerCase(),
    foreignKeys: Boolean(fkRow?.foreign_keys),
    tablesCount: existingNames.size,
    missingTables,
  }
}

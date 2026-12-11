import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EXPECTED_TABLES, SCHEMA_SQL } from './schema.mjs'

const txDepthMap = new WeakMap()

/**
 * Open (or create) `<dataDir>/flowos.db` using `node:sqlite`, enforce WAL mode and
 * foreign keys, and initialize all 16 tables + indexes.
 */
export function openFlowDatabase(dataDir) {
  const dbPath = path.join(path.resolve(dataDir), 'flowos.db')
  const db = new DatabaseSync(dbPath)

  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA synchronous = FULL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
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

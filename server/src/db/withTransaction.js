import { pool } from './pool.js'
import { logger } from '../lib/logger.js'

// Work to run once a transaction has committed (e.g. Socket.io events, CLAUDE.md "emit only after the DB transaction
// commits"), keyed by the transaction's client. Dropped on rollback.
const afterCommitHooks = new WeakMap()

// Runs fn(client) inside BEGIN/COMMIT on one dedicated client. Any throw rolls back and is rethrown.
// The client is always released; if ROLLBACK itself fails the client is destroyed instead of going back to the pool.
// Hooks registered with afterCommit(client, ...) run after the COMMIT and the release, in order; a failing hook is
// logged and never affects the result (the data is already saved).
export async function withTransaction(fn, { db = pool } = {}) {
  const client = await db.connect()
  let broken = null
  const hooks = []
  afterCommitHooks.set(client, hooks)
  let result
  try {
    await client.query('BEGIN')
    result = await fn(client)
    await client.query('COMMIT')
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackErr) {
      broken = rollbackErr
    }
    throw err
  } finally {
    afterCommitHooks.delete(client)
    client.release(broken ?? undefined)
  }
  for (const hook of hooks) {
    try {
      await hook()
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'after-commit hook failed')
    }
  }
  return result
}

// Inside withTransaction: runs fn after the COMMIT (never if it rolls back). With the pool, or a client outside
// withTransaction, the statement has already committed, so fn runs now. Never throws into the caller.
export async function afterCommit(db, fn) {
  const hooks = afterCommitHooks.get(db)
  if (hooks) {
    hooks.push(fn)
    return
  }
  try {
    await fn()
  } catch (err) {
    logger.warn({ err: { message: err.message } }, 'after-commit hook failed')
  }
}

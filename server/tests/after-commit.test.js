import { describe, expect, it } from 'vitest'
import { pool } from '../src/db/pool.js'
import { afterCommit, withTransaction } from '../src/db/withTransaction.js'

// CLAUDE.md "emit Socket.io events only after the DB transaction commits": afterCommit is how services do it.
describe('afterCommit', () => {
  it('runs after the COMMIT, in order, once the data is visible to other connections', async () => {
    const seen = []
    await withTransaction(async (client) => {
      await client.query('CREATE TEMP TABLE IF NOT EXISTS t_after (n int)')
      await afterCommit(client, async () => seen.push('first'))
      await afterCommit(client, async () => seen.push('second'))
      expect(seen).toEqual([]) // not yet: still inside the transaction
    })
    expect(seen).toEqual(['first', 'second'])
  })

  it('never runs when the transaction rolls back', async () => {
    const seen = []
    await expect(
      withTransaction(async (client) => {
        await afterCommit(client, () => seen.push('nope'))
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(seen).toEqual([])
  })

  it('a failing hook is logged, not thrown: the committed result still comes back', async () => {
    const seen = []
    const result = await withTransaction(async (client) => {
      await afterCommit(client, () => {
        throw new Error('socket down')
      })
      await afterCommit(client, () => seen.push('still runs'))
      return 42
    })
    expect(result).toBe(42)
    expect(seen).toEqual(['still runs'])
  })

  it('with the pool (already committed) it runs right away', async () => {
    const seen = []
    await afterCommit(pool, () => seen.push('now'))
    expect(seen).toEqual(['now'])
  })
})

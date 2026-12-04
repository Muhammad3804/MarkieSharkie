import { afterEach, describe, expect, it } from 'vitest'
import { queryAll } from '../src/db/queryAll.js'
import { pool } from '../src/db/pool.js'
import { withTransaction } from '../src/db/withTransaction.js'

// pg deprecates queueing several queries on one client at once (it throws in pg 9). Repositories receive either the
// pool or a transaction client, so independent reads go through queryAll.

const warnings = []
const onWarning = (w) => warnings.push(w)
process.on('warning', onWarning)
afterEach(() => {
  warnings.length = 0
})

// Records how many tasks run at the same time.
function tracker() {
  let running = 0
  let peak = 0
  const task = (value) => async () => {
    running += 1
    peak = Math.max(peak, running)
    await new Promise((resolve) => setTimeout(resolve, 10))
    running -= 1
    return value
  }
  return { task, peak: () => peak }
}

describe('queryAll', () => {
  it('runs in parallel on the pool and keeps the order of results', async () => {
    const t = tracker()
    expect(await queryAll(pool, [t.task('a'), t.task('b'), t.task('c')])).toEqual(['a', 'b', 'c'])
    expect(t.peak()).toBe(3)
  })

  it('runs one at a time on a transaction client, without the pg deprecation warning', async () => {
    const t = tracker()
    const rows = await withTransaction(async (client) => {
      expect(await queryAll(client, [t.task(1), t.task(2)])).toEqual([1, 2])
      return queryAll(client, [
        () => client.query('SELECT 1 AS n'),
        () => client.query('SELECT 2 AS n'),
        () => client.query('SELECT 3 AS n'),
      ])
    })
    expect(t.peak()).toBe(1)
    expect(rows.map((r) => r.rows[0].n)).toEqual([1, 2, 3])
    await new Promise((resolve) => setImmediate(resolve))
    expect(warnings.filter((w) => /already executing a query/.test(w.message))).toEqual([])
  })

  it('stops at the first failure on a client (the transaction is aborted anyway)', async () => {
    const t = tracker()
    let ran = false
    await expect(
      queryAll({}, [
        async () => {
          throw new Error('boom')
        },
        async () => {
          ran = true
        },
      ]),
    ).rejects.toThrow('boom')
    expect(ran).toBe(false)
    expect(t.peak()).toBe(0)
  })
})

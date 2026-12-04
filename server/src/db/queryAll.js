import pg from 'pg'

// Runs several independent reads for a repository that receives either the pool or a transaction client.
//   - pool:   in parallel (each query borrows its own connection).
//   - client: one after another. A client runs one query at a time; queueing several at once is deprecated by pg
//             and will throw in pg 9 ("Calling client.query() when the client is already executing a query").
// tasks: functions returning promises, so nothing starts before we decide how to run it. -> results, in order.
export async function queryAll(db, tasks) {
  if (db instanceof pg.Pool) return Promise.all(tasks.map((task) => task()))
  const results = []
  for (const task of tasks) results.push(await task())
  return results
}

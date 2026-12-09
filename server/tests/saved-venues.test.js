import { beforeEach, describe, expect, it } from 'vitest'
import { api, bearer } from './helpers/app.js'
import { count, pool, resetDb } from './helpers/db.js'
import { signedIn } from './helpers/factories.js'
import { insertVenue } from './helpers/venues.js'

// [Design] saved venues per account (srs-alignment #51): GET / PUT / DELETE /api/me/saved-venues, POST .../merge.

beforeEach(resetDb)

const auth = (s) => ['Authorization', bearer(s.accessToken)]
const list = (s) =>
  api()
    .get('/api/me/saved-venues')
    .set(...auth(s))
const save = (s, id) =>
  api()
    .put(`/api/me/saved-venues/${id}`)
    .set(...auth(s))
const unsave = (s, id) =>
  api()
    .delete(`/api/me/saved-venues/${id}`)
    .set(...auth(s))
const merge = (s, venueIds) =>
  api()
    .post('/api/me/saved-venues/merge')
    .set(...auth(s))
    .send({ venueIds })

async function venues() {
  const owner = await signedIn(api(), 'venue_owner')
  const make = (name, extra = {}) => insertVenue({ ownerId: owner.user.id, name, ...extra })
  return {
    owner,
    a: await make('Alpha Marquee'),
    b: await make('Beta Banquet'),
    pending: await make('Pending Hall', { status: 'pending' }),
  }
}

describe('saved venues', () => {
  it('saves, lists newest first as venue cards, and removes', async () => {
    const { a, b } = await venues()
    const me = await signedIn(api(), 'customer')

    expect((await list(me)).body).toEqual({ venues: [] })
    expect((await save(me, a.id)).status).toBe(204)
    await pool.query(`UPDATE saved_venues SET saved_at = now() - interval '1 hour'`)
    expect((await save(me, b.id)).status).toBe(204)

    const res = await list(me)
    expect(res.status).toBe(200)
    expect(res.body.venues.map((v) => v.name)).toEqual(['Beta Banquet', 'Alpha Marquee'])
    expect(res.body.venues[0]).toMatchObject({
      id: b.id,
      city: 'Lahore',
      priceFrom: '3000.00',
      savedAt: expect.any(String),
    })

    expect((await unsave(me, b.id)).status).toBe(204)
    expect((await list(me)).body.venues.map((v) => v.id)).toEqual([a.id])
  })

  it('is idempotent both ways', async () => {
    const { a } = await venues()
    const me = await signedIn(api(), 'customer')
    expect((await save(me, a.id)).status).toBe(204)
    expect((await save(me, a.id)).status).toBe(204)
    expect(await count('SELECT count(*) FROM saved_venues')).toBe(1)
    expect((await unsave(me, a.id)).status).toBe(204)
    expect((await unsave(me, a.id)).status).toBe(204)
    expect(await count('SELECT count(*) FROM saved_venues')).toBe(0)
  })

  it('refuses venues that are not public (404) and hides ones suspended after saving', async () => {
    const { a, pending } = await venues()
    const me = await signedIn(api(), 'customer')

    const refused = await save(me, pending.id)
    expect(refused.status).toBe(404)
    expect(refused.body.error.code).toBe('NOT_FOUND')
    expect((await save(me, '00000000-0000-4000-8000-000000000000')).status).toBe(404)

    await save(me, a.id)
    await pool.query(`UPDATE venues SET approval_status = 'suspended' WHERE venue_id = $1`, [a.id])
    expect((await list(me)).body.venues).toEqual([])
    await pool.query(`UPDATE venues SET approval_status = 'approved' WHERE venue_id = $1`, [a.id])
    expect((await list(me)).body.venues.map((v) => v.id)).toEqual([a.id])
  })

  it('each account only sees and changes its own list', async () => {
    const { a, b } = await venues()
    const me = await signedIn(api(), 'customer')
    const other = await signedIn(api(), 'customer')
    await save(me, a.id)
    await save(other, b.id)
    await unsave(other, a.id) // not theirs: nothing happens to mine

    expect((await list(me)).body.venues.map((v) => v.id)).toEqual([a.id])
    expect((await list(other)).body.venues.map((v) => v.id)).toEqual([b.id])
  })

  it('merge adds the browser list, skips non-public and duplicate ids, and returns the whole list', async () => {
    const { a, b, pending } = await venues()
    const me = await signedIn(api(), 'customer')
    await save(me, a.id)

    const res = await merge(me, [a.id, b.id, b.id, pending.id])
    expect(res.status).toBe(200)
    expect(res.body.venues.map((v) => v.id).sort()).toEqual([a.id, b.id].sort())
    expect(await count('SELECT count(*) FROM saved_venues')).toBe(2)

    expect((await merge(me, [])).body.venues).toHaveLength(2)
  })

  it('validates input', async () => {
    const me = await signedIn(api(), 'customer')
    expect((await save(me, 'not-a-uuid')).status).toBe(400)
    expect((await merge(me, ['nope'])).status).toBe(400)
    expect(
      (
        await api()
          .post('/api/me/saved-venues/merge')
          .set(...auth(me))
          .send({})
      ).status,
    ).toBe(400)
    const tooMany = Array.from({ length: 201 }, () => '00000000-0000-4000-8000-000000000000')
    expect((await merge(me, tooMany)).status).toBe(400)
  })

  it('needs a login, and admins cannot save', async () => {
    const { a } = await venues()
    expect((await api().get('/api/me/saved-venues')).status).toBe(401)
    expect((await api().put(`/api/me/saved-venues/${a.id}`)).status).toBe(401)
    const admin = await signedIn(api(), 'admin')
    expect((await list(admin)).status).toBe(403)
    expect((await save(admin, a.id)).status).toBe(403)
  })

  it('venue owners and decorators can save too', async () => {
    const { owner, a } = await venues()
    const decorator = await signedIn(api(), 'decorator')
    expect((await save(owner, a.id)).status).toBe(204)
    expect((await save(decorator, a.id)).status).toBe(204)
    expect((await list(decorator)).body.venues).toHaveLength(1)
  })
})

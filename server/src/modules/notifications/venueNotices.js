import { notify, sentence } from './notify.js'

// The owner's in-app notice of an admin decision on their venue (REQ-7 "notify the Venue Owner of the decision",
// REQ-5 changed venues, REQ-45). Called inside the decision's transaction. detail: the admin's reason / note, shown
// as written (the owner needs it to act).
const TEXT = {
  approved: { title: 'Your venue is live', message: (n) => `${n} is approved. Customers can now find it and book.` },
  rejected: {
    title: 'Listing not approved',
    message: (n, d) => `${n} wasn’t approved.${d ? ` Reason: ${sentence(d)}` : ''}`,
  },
  ai_rejected: {
    title: 'Listing not approved',
    message: (n) =>
      `${n} wasn’t approved because its photos appear to be AI-generated. Upload real photos and resubmit.`,
  },
  changes_requested: {
    title: 'Changes requested',
    message: (n, d) => `An admin asked for changes to ${n} before it can go live.${d ? ` Note: ${sentence(d)}` : ''}`,
  },
  suspended: {
    title: 'Venue suspended',
    message: (n, d) =>
      `${n} is hidden from customers for now.${d ? ` Reason: ${sentence(d)}` : ''} Confirmed bookings stay valid.`,
  },
  unsuspended: { title: 'Venue back online', message: (n) => `${n} is visible to customers again.` },
  revision_approved: { title: 'Changes approved', message: (n) => `Your changes to ${n} are live.` },
  revision_rejected: {
    title: 'Changes not approved',
    message: (n, d) =>
      `Your changes to ${n} weren’t approved; the live version stays.${d ? ` Reason: ${sentence(d)}` : ''}`,
  },
}

export async function notifyVenueDecision(client, { venueId, kind, detail = '' }) {
  const text = TEXT[kind]
  if (!text) throw new Error(`no venue notice for ${kind}`)
  const { rows } = await client.query('SELECT owner_id, name FROM venues WHERE venue_id = $1', [venueId])
  if (!rows[0]) return
  await notify(client, {
    userId: rows[0].owner_id,
    type: 'venue_approval',
    kind: `venue.${kind}`,
    title: text.title,
    message: text.message(rows[0].name, detail),
    link: '/owner/listings',
  })
}

import { money, shortDay } from '../bookings/format.js'
import { notify, sentence } from './notify.js'

// UC-18 "Receive Quotation Alerts" (REQ-45, EUC-18 steps 3, 5, 5.1, 8): the other side hears about each step; the
// final status (accepted, rejected, expired) goes to both parties (EUC-18 step 8 "notifies both parties").
//
// r: the request row from quotations/repository.js (findRequest); q: the round concerned (amount, valid_until).

const customerLink = (r) => `/quotations/${r.request_id}`
const ownerLink = (r) => `/owner/quotations/${r.request_id}`

function noticesFor(kind, r, q, { actor, reason }) {
  const when = shortDay(r.event_date)
  const where = `${r.venue_name}${r.hall_name ? ` (${r.hall_name})` : ''}`
  const price = q ? money(q.amount) : ''
  const why = reason ? ` Reason: ${sentence(reason)}` : ''
  const toCustomer = (title, message) => ({ to: r.customer_id, link: customerLink(r), title, message })
  const toOwner = (title, message) => ({ to: r.owner_id, link: ownerLink(r), title, message })
  switch (kind) {
    case 'requested':
      return [
        toOwner(
          'New quotation request',
          `${r.customer_name} asks for a price for ${where} on ${when}, ${r.guest_count} guests. Send a quotation.`,
        ),
      ]
    case 'quoted':
      return [
        toCustomer(
          q.round === 1 ? 'Quotation received' : 'Quotation revised',
          `${r.venue_name} quoted ${price} for ${when}, valid until ${shortDay(q.valid_until)}. Accept, reject or counter it.`,
        ),
      ]
    case 'countered':
      return [
        toOwner('Counter-offer received', `${r.customer_name} offered ${price} for ${where} on ${when}. Reply to it.`),
      ]
    case 'accepted':
      return [
        toCustomer(
          'Quotation accepted',
          actor === 'customer'
            ? `You accepted ${price} from ${r.venue_name} for ${when}. Book it at this price before someone else takes the date.`
            : `${r.venue_name} accepted your offer of ${price} for ${when}. Book it at this price before someone else takes the date.`,
        ),
        toOwner(
          'Quotation accepted',
          actor === 'customer'
            ? `${r.customer_name} accepted your quotation of ${price} for ${when}. They can now book it at this price.`
            : `You accepted ${r.customer_name}’s offer of ${price} for ${when}.`,
        ),
      ]
    case 'rejected':
      return [
        toCustomer(
          'Quotation rejected',
          actor === 'customer'
            ? `You rejected the quotation from ${r.venue_name} for ${when}.`
            : `${r.venue_name} turned down the request for ${when}.${why}`,
        ),
        toOwner(
          'Quotation rejected',
          actor === 'customer'
            ? `${r.customer_name} rejected the quotation for ${when}.${why}`
            : `You turned down ${r.customer_name}’s request for ${when}.`,
        ),
      ]
    case 'expired':
      return [
        toCustomer('Quotation expired', `The quotation for ${where} on ${when} expired before it was agreed.`),
        toOwner('Quotation expired', `The quotation for ${r.customer_name} on ${when} expired before it was agreed.`),
      ]
    case 'withdrawn':
      return [toOwner('Quotation request withdrawn', `${r.customer_name} withdrew the request for ${when}.${why}`)]
    default:
      return []
  }
}

// Inside the transaction that made the change, after it.
export async function notifyQuotationEvent(client, r, kind, { round = null, actor = null, reason = '' } = {}) {
  for (const n of noticesFor(kind, r, round, { actor, reason }))
    await notify(client, {
      userId: n.to,
      type: 'quotation',
      kind: `quotation.${kind}`,
      title: n.title,
      message: n.message,
      link: n.link,
    })
}

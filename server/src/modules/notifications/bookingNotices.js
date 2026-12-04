import * as bookingsRepo from '../bookings/repository.js'
import { REJECTED_PREFIX, money, shortDay } from '../bookings/format.js'
import { notify, sentence } from './notify.js'

// UC-16 "Receive Booking Alerts" (REQ-45): who hears about which booking event, in-app. The person who made the
// change isn't told about their own action; the other side is. System events (expired, completed) tell both; they
// are written by the nightly settle in SQL (bookings/repository.js), with the same wording as here.
//   requested -> owner     confirmed -> customer     declined -> customer     cancelled (by customer) -> owner
// Offline bookings (EUC-17) are the owner's own action and have no customer account: nothing to send.

const CUSTOMER_LINK = '/bookings'
const OWNER_LINK = { requested: '/owner/bookings', cancelled: '/owner/bookings?tab=closed' }

function noticesFor(kind, b) {
  const when = `${shortDay(b.event_date)}`
  const event = b.event_name || 'your event'
  const party = b.customer_name ?? b.client_name ?? 'A customer'
  switch (kind) {
    case 'requested':
      return [
        {
          to: b.owner_id,
          title: 'New booking request',
          message: `${party} wants ${b.venue_name}${b.hall_name ? ` (${b.hall_name})` : ''} on ${when} for ${b.guest_count} guests. Confirm or decline it.`,
          link: OWNER_LINK.requested,
        },
      ]
    case 'confirmed':
      return [
        {
          to: b.customer_id,
          title: 'Booking confirmed',
          message: `${b.venue_name} confirmed ${event} on ${when}. Pay the advance of ${money(b.advance_due)} to the venue directly.`,
          link: CUSTOMER_LINK,
        },
      ]
    case 'declined': {
      const reason = (b.cancellation_reason ?? '').replace(REJECTED_PREFIX, '')
      return [
        {
          to: b.customer_id,
          title: 'Booking request declined',
          message: `${b.venue_name} declined your request for ${when}.${reason ? ` Reason: ${sentence(reason)}` : ''}`,
          link: CUSTOMER_LINK,
        },
      ]
    }
    case 'cancelled': {
      const refund = Number(b.refund_amount) > 0 ? ` Refund to return: ${money(b.refund_amount)}.` : ''
      return [
        {
          to: b.owner_id,
          title: 'Booking cancelled',
          message: `${party} cancelled ${b.event_name || 'their booking'} on ${when}. The slot is open again.${refund}`,
          link: OWNER_LINK.cancelled,
        },
      ]
    }
    default:
      return []
  }
}

// Inside the transaction that made the change, after it.
export async function notifyBookingEvent(client, bookingId, kind) {
  const b = await bookingsRepo.findBooking(client, bookingId)
  if (!b || b.source === 'offline') return
  for (const n of noticesFor(kind, b))
    await notify(client, {
      userId: n.to,
      type: 'booking',
      kind: `booking.${kind}`,
      title: n.title,
      message: n.message,
      link: n.link,
      bookingId,
    })
}

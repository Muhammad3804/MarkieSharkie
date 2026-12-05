import * as bookingsRepo from '../bookings/repository.js'
import { money, shortDay } from '../bookings/format.js'
import { paisa } from '../owner/money.js'
import { notify, sentence } from './notify.js'

// UC-17 "Receive Payment Alerts" / REQ-26 "notify the Customer when a payment is recorded" (REQ-45). The owner
// records it, so only the customer is told. Offline bookings have no customer account: nothing to send.

export const METHOD_LABELS = {
  cash: 'cash',
  bank_transfer: 'bank transfer',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  sadapay: 'SadaPay',
  cheque: 'cheque',
  other: 'other method',
}

const balanceLine = (s) =>
  paisa(s.total_amount) > 0 && paisa(s.balance) <= 0
    ? 'Your booking is now fully paid.'
    : `Balance due: ${money(s.balance)}.`

// Inside the transaction that recorded / voided the payment, after it.
export async function notifyPaymentEvent(client, { bookingId, kind, payment, summary }) {
  const b = await bookingsRepo.findBooking(client, bookingId)
  if (!b || b.source === 'offline' || !b.customer_id) return
  const event = b.event_name || 'your event'
  const when = shortDay(b.event_date)
  const what = `${payment.type} payment of ${money(payment.amount)}`
  const notice =
    kind === 'recorded'
      ? {
          title: 'Payment recorded',
          message: `${b.venue_name} recorded your ${what} (${METHOD_LABELS[payment.method]}) for ${event} on ${when}. ${balanceLine(summary)}`,
        }
      : {
          title: 'Payment entry voided',
          message: `${b.venue_name} voided the ${what} entry for ${event} on ${when}. Reason: ${sentence(payment.void_reason)} ${balanceLine(summary)}`,
        }
  await notify(client, {
    userId: b.customer_id,
    type: 'payment',
    kind: `payment.${kind}`,
    title: notice.title,
    message: notice.message,
    link: '/bookings',
    bookingId,
  })
}

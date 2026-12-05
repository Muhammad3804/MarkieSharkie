import { ApiError, apiFetch } from './http.js'

// EUC-19 Track Payments (REQ-25, REQ-26; server/openapi.yaml "Payments"). The venue owner records payments made
// outside the platform; both sides see the history and the balance. Nothing is charged here: no card fields, no
// gateway, no money moves.
//
//   GET  /api/bookings/:id/payments                          -> { summary, payments }
//   POST /api/owner/bookings/:id/payments                    -> { payment, summary }
//   POST /api/owner/bookings/:id/payments/:paymentId/void    -> { payment, summary }

export const PAYMENT_METHODS = [
  { value: 'jazzcash', label: 'JazzCash', reference: 'Transaction ID' },
  { value: 'easypaisa', label: 'Easypaisa', reference: 'Transaction ID' },
  { value: 'sadapay', label: 'SadaPay', reference: 'Transaction ID' },
  { value: 'bank_transfer', label: 'Bank transfer', reference: 'Bank reference' },
  { value: 'cash', label: 'Cash', reference: 'Receipt number' },
  { value: 'cheque', label: 'Cheque', reference: 'Cheque number' },
  { value: 'other', label: 'Other', reference: 'Reference' },
]
export const METHOD = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m]))
export const PAYMENT_TYPE_LABEL = { advance: 'Advance', balance: 'Balance' }

export class PaymentError extends Error {
  constructor(message, { code, field } = {}) {
    super(message)
    this.name = 'PaymentError'
    this.code = code
    this.field = field
  }
}

function rethrow(error) {
  if (error instanceof ApiError && error.status !== 401) {
    const field = Object.keys(error.fieldErrors)[0]
    throw new PaymentError(field ? error.fieldErrors[field] : error.message, { code: error.code, field })
  }
  throw error
}

export async function listPayments(bookingId) {
  try {
    return await apiFetch(`/bookings/${encodeURIComponent(bookingId)}/payments`)
  } catch (error) {
    return rethrow(error)
  }
}

// form: { amount ('50,000' is fine), type, method, reference, paidOn ('YYYY-MM-DD') }
export async function recordPayment(bookingId, form) {
  try {
    return await apiFetch(`/owner/bookings/${encodeURIComponent(bookingId)}/payments`, {
      method: 'POST',
      body: {
        amount: form.amount.trim().replace(/,/g, ''),
        type: form.type,
        method: form.method,
        reference: form.reference.trim(),
        paidOn: form.paidOn,
      },
    })
  } catch (error) {
    return rethrow(error)
  }
}

export async function voidPayment(bookingId, paymentId, reason) {
  try {
    return await apiFetch(
      `/owner/bookings/${encodeURIComponent(bookingId)}/payments/${encodeURIComponent(paymentId)}/void`,
      { method: 'POST', body: { reason: reason.trim() } },
    )
  } catch (error) {
    return rethrow(error)
  }
}

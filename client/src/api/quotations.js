import { ApiError, apiFetch } from './http.js'

// EUC-18 Negotiate Quotation (REQ-24; server/openapi.yaml "Quotations"). The customer asks a venue for a price for a
// slot and event; the owner quotes (amount, terms, valid until); they counter until one accepts or rejects; then the
// customer books at the agreed price (a normal booking request the owner confirms).
//
//   POST /api/quotations                 GET /api/quotations          GET /api/owner/quotations
//   GET  /api/quotations/:id             POST /api/quotations/:id/offer | accept | reject | withdraw | book

export const QUOTATION_STATUS = {
  open: { label: 'In negotiation', tone: 'info' },
  accepted: { label: 'Price agreed', tone: 'success' },
  booked: { label: 'Booked', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
  withdrawn: { label: 'Withdrawn', tone: 'muted' },
}
export const ROUND_STATUS = {
  proposed: 'Waiting for a reply',
  countered: 'Countered',
  accepted: 'Accepted',
  rejected: 'Rejected',
  expired: 'Expired',
}

export class QuotationError extends Error {
  constructor(message, { code, field, details } = {}) {
    super(message)
    this.name = 'QuotationError'
    this.code = code
    this.field = field
    this.details = details
  }
}

function rethrow(error) {
  if (error instanceof ApiError && error.status !== 401) {
    const field = Object.keys(error.fieldErrors)[0]
    throw new QuotationError(field ? error.fieldErrors[field] : error.message, {
      code: error.code,
      field,
      details: error.details,
    })
  }
  throw error
}

const call = async (path, options) => {
  try {
    return await apiFetch(path, options)
  } catch (error) {
    return rethrow(error)
  }
}
const id = (value) => encodeURIComponent(value)

// form: { slotId, eventType, guestCount (number), menuPackageId?, message? } -> { quotation }
export const requestQuotation = (form) =>
  call('/quotations', {
    method: 'POST',
    body: {
      slotId: form.slotId,
      eventType: form.eventType,
      guestCount: form.guestCount,
      menuPackageId: form.menuPackageId || null,
      message: (form.message ?? '').trim(),
    },
  })

export const listMyQuotations = ({ status = 'all', page = 1 } = {}) =>
  call(`/quotations?${new URLSearchParams({ status, page: String(page) })}`)

export const listOwnerQuotations = ({ tab = 'needs_reply', venueId = '', page = 1 } = {}) => {
  const params = new URLSearchParams({ tab, page: String(page) })
  if (venueId) params.set('venueId', venueId)
  return call(`/owner/quotations?${params}`)
}

export const getQuotation = (quotationId) => call(`/quotations/${id(quotationId)}`)

// { amount ('450,000' is fine), terms, validUntil? (owner only) }
export const makeOffer = (quotationId, { amount, terms = '', validUntil }) =>
  call(`/quotations/${id(quotationId)}/offer`, {
    method: 'POST',
    body: { amount: amount.trim().replace(/,/g, ''), terms: terms.trim(), ...(validUntil ? { validUntil } : {}) },
  })

export const acceptQuotation = (quotationId) => call(`/quotations/${id(quotationId)}/accept`, { method: 'POST', body: {} })
export const rejectQuotation = (quotationId, reason = '') =>
  call(`/quotations/${id(quotationId)}/reject`, { method: 'POST', body: { reason: reason.trim() } })
export const withdrawQuotation = (quotationId, reason = '') =>
  call(`/quotations/${id(quotationId)}/withdraw`, { method: 'POST', body: { reason: reason.trim() } })

// { eventName, hostName, hostPhone, specialRequests? } -> { booking, quotation }
export const bookQuotation = (quotationId, form) =>
  call(`/quotations/${id(quotationId)}/book`, {
    method: 'POST',
    body: {
      eventName: form.eventName.trim(),
      hostName: form.hostName.trim(),
      hostPhone: form.hostPhone.trim(),
      specialRequests: (form.specialRequests ?? '').trim(),
    },
  })

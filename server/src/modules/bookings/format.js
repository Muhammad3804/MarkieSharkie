// Display helpers for booking emails and references. Money arrives as numeric strings from pg; it is only formatted
// here (whole rupees, en-US grouping), never used in arithmetic.

// A venue's decline is stored as cancellation_reason with this prefix (closed_as = 'rejected').
export const REJECTED_PREFIX = 'Rejected by the venue: '

export const bookingReference = (bookingId) => `MS-${bookingId.replace(/-/g, '').slice(0, 6).toUpperCase()}`

export const money = (amount) => `Rs. ${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 0 })}`

// 'YYYY-MM-DD' (a calendar date, no time zone) -> 'Saturday, 9 January 2027'
export const longDay = (day) =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`))

// 'HH:MM' -> '7:00 PM'
export const time12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

// The cancellation tiers of a policy snapshot in words, longest notice first:
// [{ fromDays: 30, toDays: null, percent: 100 }, { fromDays: 7, toDays: 30, percent: 50 }]
//   -> ['30 or more days before: 100% back', '7 to 29 days before: 50% back', 'less than 7 days before: no refund']
export function policyLines(snapshot) {
  const tiers = [...(snapshot?.tiers ?? [])].sort((a, b) => b.fromDays - a.fromDays)
  if (!tiers.length) return []
  const back = (percent) => (percent > 0 ? `${percent}% back` : 'no refund')
  const lines = tiers.map((t) =>
    t.toDays === null || t.toDays === undefined
      ? t.fromDays === 0
        ? `at any time: ${back(t.percent)}`
        : `${t.fromDays} or more days before: ${back(t.percent)}`
      : t.fromDays === 0
        ? `less than ${t.toDays} days before: ${back(t.percent)}`
        : `${t.fromDays} to ${t.toDays - 1} days before: ${back(t.percent)}`,
  )
  const shortest = tiers.at(-1).fromDays
  if (shortest > 0) lines.push(`less than ${shortest} days before: no refund`)
  return lines
}

// 'YYYY-MM-DD' -> 'Sat 9 Jan 2027' (short, for notifications; same as to_char(date, 'Dy FMDD Mon YYYY') in SQL).
export const shortDay = (day) =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(',', '')

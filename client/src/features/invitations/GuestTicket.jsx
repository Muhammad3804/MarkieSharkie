import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { formatLongDate } from './format.js'

// The guest's QR ticket (REQ-40, EUC-28 precondition): shown on their invitation when the host uses QR check-in.
// The QR holds the ticket code (MS-XXXX-XXXX-XXXX); the code is printed under it too, so the attendant can type it
// if a phone screen won't scan. "Save ticket" downloads it as an image to show offline at the door.

export default function GuestTicket({ ticket, card, guestName }) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    let cancelled = false
    QRCode.toDataURL(ticket.code, { width: 560, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#291c1f', light: '#ffffff' } })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => !cancelled && setSrc(''))
    return () => {
      cancelled = true
    }
  }, [ticket.code])

  async function save() {
    const canvas = document.createElement('canvas')
    canvas.width = 720
    canvas.height = 980
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#291c1f'
    ctx.textAlign = 'center'
    ctx.font = '600 34px system-ui, sans-serif'
    ctx.fillText(card.title, 360, 80, 660)
    ctx.font = '26px system-ui, sans-serif'
    ctx.fillText(`${formatLongDate(card.eventDate)} · ${card.venueName}`, 360, 126, 660)
    const img = new Image()
    img.src = src
    await img.decode()
    ctx.drawImage(img, 80, 160, 560, 560)
    ctx.font = '600 40px ui-monospace, monospace'
    ctx.fillText(ticket.code, 360, 790)
    ctx.font = '28px system-ui, sans-serif'
    ctx.fillText(`Admits ${guestName}`, 360, 850, 660)
    ctx.fillStyle = '#6b5a5e'
    ctx.font = '22px system-ui, sans-serif'
    ctx.fillText('Show this at the entrance · MarkieSharkie', 360, 910)
    const link = document.createElement('a')
    link.href = canvas.toDataURL('image/png')
    link.download = 'invitation-ticket.png'
    link.click()
  }

  return (
    <section aria-labelledby="ticket-title" className="rounded-3xl bg-white p-5 text-center shadow-[0_16px_40px_-20px_rgba(0,0,0,0.35)] sm:p-6">
      <h2 id="ticket-title" className="font-heading text-[22px] font-semibold text-ink-strong">
        Your entry pass
      </h2>
      {ticket.checkedIn ? (
        <p className="mx-auto mt-1 max-w-[36ch] rounded-xl bg-success-bg px-3 py-2 text-[15px] font-medium text-success">You’ve checked in. Enjoy the event!</p>
      ) : (
        <p className="mx-auto mt-1 max-w-[38ch] text-[15px] text-muted-warm">Show this QR code at the entrance. It’s only for you and works once.</p>
      )}
      <div className="mx-auto mt-4 grid aspect-square w-full max-w-[280px] place-items-center rounded-2xl border border-line bg-white p-2">
        {src ? <img src={src} alt={`QR code for ticket ${ticket.code}`} width="264" height="264" className={`size-full ${ticket.checkedIn ? 'opacity-40' : ''}`} /> : src === '' ? <p className="text-[14px] text-danger">The QR code couldn’t be drawn. Show the code below instead.</p> : <span aria-hidden="true" className="size-full animate-pulse rounded-xl bg-surface motion-reduce:animate-none" />}
      </div>
      <p className="mt-3 font-mono text-[20px] font-semibold tracking-wider text-ink-strong" aria-label={`Ticket code ${ticket.code.split('').join(' ')}`}>
        {ticket.code}
      </p>
      <p className="text-[13px] text-muted-warm">Admits {guestName}</p>
      {src && !ticket.checkedIn && (
        <button type="button" onClick={save} className="mt-4 inline-flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-line bg-white px-5 text-[15px] font-semibold text-ink-strong hover:border-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Save ticket to your phone
        </button>
      )}
    </section>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import { REVIEW_COMMENT_MAX, ReportError, submitReview } from '../../api/reviews.js'
import starFilledIcon from '../../assets/icons/venue/star-filled.svg'
import starOutlineIcon from '../../assets/icons/venue/star-outline.svg'
import { formatEventDate } from '../../lib/format.js'

// EUC-29 Submit Review (REQ-42), steps 2-5: 1 to 5 stars (required) and an optional comment for a completed booking.
// The stars are real radio buttons (arrow keys move between them, screen readers say "4 stars, Very good").
// The server checks the booking is completed and not reviewed yet (step 1.1) and recalculates the venue's rating.
// onSaved({ review, venue }) after a success.
const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent']

export default function WriteReviewDialog({ booking, onClose, onSaved }) {
  const ref = useRef(null)
  const id = useId()
  const [rating, setRating] = useState(0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState('')
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const open = Boolean(booking)

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) {
      setRating(0)
      setHover(0)
      setComment('')
      setErrors({})
      setError('')
      setBusy(false)
      dialog.showModal()
      dialog.querySelector('input[type=radio]')?.focus()
    } else if (!open && dialog.open) dialog.close()
  }, [open])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (!rating) {
      setErrors({ rating: 'Choose a rating from 1 to 5 stars.' })
      ref.current.querySelector('input[type=radio]')?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      onSaved(await submitReview(booking.bookingId, { rating, comment }))
    } catch (err) {
      setBusy(false)
      if (err instanceof ReportError && err.field) setErrors({ [err.field]: err.message })
      else setError(err instanceof ReportError ? err.message : 'We couldn’t send your review. Check your connection and try again.')
    }
  }

  const shown = hover || rating
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(event) => event.target === ref.current && !busy && onClose()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-[20px] bg-white p-0 text-ink shadow-panel backdrop:bg-ink-strong/40"
    >
      {booking && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-5 p-6">
          <div>
            <h2 id={`${id}-title`} className="font-heading text-[20px] font-semibold text-ink-strong">
              Review {booking.venueName}
            </h2>
            <p className="mt-1 text-[14px] text-muted-warm">
              {booking.eventName || 'Your event'}, {formatEventDate(booking.date)}. Your review appears on the venue’s page with your name. You can review each booking once.
            </p>
          </div>

          <fieldset aria-describedby={`${id}-rating-note`}>
            <legend className="mb-2 text-[14px] font-semibold text-ink-strong">Your rating</legend>
            <div className="flex items-center gap-3" onMouseLeave={() => setHover(0)}>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <label key={star} onMouseEnter={() => setHover(star)} className="grid size-11 cursor-pointer place-items-center rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary">
                    <input
                      type="radio"
                      name={`${id}-rating`}
                      value={star}
                      checked={rating === star}
                      onChange={() => {
                        setRating(star)
                        setHover(0) // the choice wins over a hover preview (keyboard after a click)
                        setErrors((e) => ({ ...e, rating: '' }))
                      }}
                      aria-label={`${star} ${star === 1 ? 'star' : 'stars'}, ${LABELS[star]}`}
                      className="sr-only"
                    />
                    <img src={star <= shown ? starFilledIcon : starOutlineIcon} alt="" width="28" height="28" />
                  </label>
                ))}
              </div>
              <span aria-hidden="true" className="text-[15px] font-medium text-ink-strong">
                {shown ? LABELS[shown] : ''}
              </span>
            </div>
            <p id={`${id}-rating-note`} role={errors.rating ? 'alert' : undefined} className="mt-1 text-[13px] text-danger">
              {errors.rating || ''}
            </p>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-comment`} className="text-[14px] font-semibold text-ink-strong">
              Your review <span className="font-normal text-muted-warm">(optional)</span>
            </label>
            <textarea
              id={`${id}-comment`}
              rows={5}
              maxLength={REVIEW_COMMENT_MAX}
              value={comment}
              onChange={(e) => {
                setComment(e.target.value)
                if (errors.comment) setErrors((x) => ({ ...x, comment: '' }))
              }}
              aria-invalid={Boolean(errors.comment)}
              aria-describedby={`${id}-comment-note`}
              placeholder="The hall, the food, the staff, how the day went…"
              className="w-full rounded-xl border border-outline-strong px-3 py-2.5 text-[15px] text-ink-strong placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary/30 aria-invalid:border-danger"
            />
            <p id={`${id}-comment-note`} role={errors.comment ? 'alert' : undefined} className={`text-[13px] ${errors.comment ? 'text-danger' : 'text-muted-warm'}`}>
              {errors.comment || `${comment.trim().length}/${REVIEW_COMMENT_MAX}`}
            </p>
          </div>

          {error && (
            <p role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-[14px] text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => !busy && onClose()} aria-disabled={busy || undefined} className="h-11 rounded-[12px] border border-outline-strong px-5 text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Cancel
            </button>
            <button type="submit" aria-disabled={busy || undefined} className="h-11 rounded-[12px] bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:opacity-60">
              {busy ? 'Sending…' : 'Post review'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}

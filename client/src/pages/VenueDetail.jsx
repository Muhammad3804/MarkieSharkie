import { useCallback, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useVenue } from '../features/venues/useVenue.js'
import { useCenteredSticky } from '../features/venues/useCenteredSticky.js'
import Button from '../components/ui/Button.jsx'
import Gallery from '../components/venue/Gallery.jsx'
import { VENUE_TABS } from '../features/venues/constants.js'
import SectionTabs from '../components/venue/SectionTabs.jsx'
import ListingSummary from '../components/venue/ListingSummary.jsx'
import HostRow from '../components/venue/HostRow.jsx'
import TrustDetails from '../components/venue/TrustDetails.jsx'
import AboutSection from '../components/venue/AboutSection.jsx'
import AmenityList from '../components/venue/AmenityList.jsx'
import AvailabilityCalendar from '../components/venue/AvailabilityCalendar.jsx'
import ReviewsSection from '../components/venue/ReviewsSection.jsx'
import LocationSection from '../components/venue/LocationSection.jsx'
import EventNotes from '../components/venue/EventNotes.jsx'
import HallCard from '../components/venue/HallCard.jsx'
import MenuCard from '../components/venue/MenuCard.jsx'
import BookingSidebar from '../components/venue/BookingSidebar.jsx'
import VenueDetailSkeleton from '../components/venue/VenueDetailSkeleton.jsx'
import { DEFAULT_GUESTS } from '../lib/booking.js'
import { todayKey } from '../lib/format.js'
import { loadBookingDraft } from '../features/booking/draft.js'
import { useSlotAvailability } from '../features/booking/useSlotAvailability.js'
import { formatAmount } from '../lib/money.js'
import { useLastExplore } from '../features/explore/lastSearch.js'

// Venue detail page (Figma frames 44:992 Overview, 65:692 Halls, 71:2 Menu, 73:2 Availability, 69:63 Reviews).
// One generic page for every venue: the id comes from the URL and the data from the api/ layer.
export default function VenueDetail() {
  const { id } = useParams()
  const { status, venue, reload } = useVenue(id)

  if (status === 'loading') return <VenueDetailSkeleton />
  if (status === 'not-found') return <VenueMessage title="Venue not found" body="This venue doesn’t exist or is no longer listed. It may have been removed by its owner." />
  if (status === 'error') return <VenueMessage title="Couldn’t load this venue" body="Something went wrong while loading the venue. Check your connection and try again." onRetry={reload} />
  return <VenueDetailView key={venue.id} venue={venue} />
}

function VenueMessage({ title, body, onRetry }) {
  return (
    <div className="page-container flex flex-col items-start gap-4 py-24">
      <title>{`${title} · MarkieSharkie`}</title>
      <h1 className="font-heading text-[28px] font-bold text-ink-strong">{title}</h1>
      <p className="max-w-[560px] text-[15px] text-muted-warm">{body}</p>
      <div className="flex gap-3">
        {onRetry && <Button onClick={onRetry} className="px-5 py-2.5">Try again</Button>}
        <Button to="/" variant={onRetry ? 'outline' : 'primary'} className="px-5 py-2.5">Back to home</Button>
        {!onRetry && <Button to="/explore" variant="outline" className="px-5 py-2.5">Browse venues</Button>}
      </div>
    </div>
  )
}

const Divider = () => <hr className="border-line" />

function VenueDetailView({ venue }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get('tab')
  const tab = VENUE_TABS.some((t) => t.id === requested) ? requested : 'overview'

  // Prefilled from this venue's booking draft, so "Edit" in the booking flow comes back with the same choices.
  const [booking, setBooking] = useState(() => initialBooking(venue))
  const updateBooking = useCallback((changes) => setBooking((current) => ({ ...current, ...changes })), [])
  const availability = useSlotAvailability(venue)
  const lastExplore = useLastExplore()

  // Switch tab without dropping other query params; optionally scroll back up to the tab bar.
  const tabsRef = useRef(null)
  const showTab = useCallback(
    (next, { scrollToTabs = false } = {}) => {
      setSearchParams(
        (params) => {
          const updated = new URLSearchParams(params)
          if (next === 'overview') updated.delete('tab')
          else updated.set('tab', next)
          return updated
        },
        { preventScrollReset: true },
      )
      if (scrollToTabs) tabsRef.current?.scrollIntoView({ block: 'start' })
    },
    [setSearchParams],
  )

  const calendarRef = useRef(null)

  const calendar = (title) => (
    <AvailabilityCalendar ref={calendarRef} title={title} venue={venue} availability={availability} booking={booking} onChange={updateBooking} />
  )
  const tabLabel = VENUE_TABS.find((t) => t.id === tab).label
  const stickyRef = useCenteredSticky()

  return (
    <div className="page-container pb-14">
      <title>{`${venue.name} in ${venue.city} · MarkieSharkie`}</title>
      <meta
        name="description"
        content={`${venue.name}, ${venue.area}, ${venue.city}. ${venue.highlights}. Up to ${venue.capacity} guests, menus from ${formatAmount(venue.priceFrom, 'Rs')} per guest. Rated ${venue.avgRating.toFixed(2)} from ${venue.reviewCount} reviews.`}
      />

      {/* Back to the Explore search and page this venue was found on (features/explore/lastSearch.js). */}
      {lastExplore && (
        <Link
          to={lastExplore}
          aria-label="Back to results"
          className="-mb-4 -ml-2.5 mt-5 grid size-11 place-items-center rounded-full text-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </Link>
      )}
      <Gallery venue={venue} />

      <div className="grid gap-12 lg:grid-cols-[minmax(0,808px)_416px] lg:justify-between">
        <div ref={tabsRef} className="min-w-0">
          <SectionTabs active={tab} />
          <p role="status" className="sr-only">{`${tabLabel} section`}</p>
          <div className="flex flex-col gap-8 pt-4">
            {tab === 'overview' && (
              <>
                <ListingSummary venue={venue} />
                <Divider />
                <HostRow venue={venue} />
                <Divider />
                <TrustDetails venue={venue} />
                <Divider />
                <AboutSection venue={venue} />
                <Divider />
                <AmenityList facilities={venue.facilities} />
                <Divider />
                {calendar()}
                <Divider />
                <ReviewsSection venue={venue} limit={4} onShowAll={() => showTab('reviews', { scrollToTabs: true })} />
                <Divider />
                <LocationSection venue={venue} />
                <Divider />
                <EventNotes notes={venue.eventNotes} />
              </>
            )}

            {tab === 'halls' && (
              <>
                <TabIntro
                  title="Halls"
                  body={`${venue.name} offers ${venue.halls.length === 1 ? 'one event hall' : `${venue.halls.length} event halls`}${venue.bridalSuite ? ' plus a private bridal suite' : ''}, with dedicated arrival paths, flexible layouts and clear circulation for guests.`}
                />
                <Divider />
                <div className="flex flex-col gap-4">
                  {venue.halls.map((hall) => (
                    <HallCard key={hall.hallId} hall={hall} />
                  ))}
                  {venue.bridalSuite && <HallCard hall={venue.bridalSuite} />}
                </div>
              </>
            )}

            {tab === 'menu' && (
              <>
                <TabIntro title="Menu" body={`${venue.name} offers ${venue.menuPackages.length} catering packages with flexible service options, live stations and drinks for every event style. Prices are per guest.`} />
                <Divider />
                <div className="flex flex-col gap-4">
                  {venue.menuPackages.map((menu) => (
                    <MenuCard key={menu.menuId} menu={menu} />
                  ))}
                </div>
              </>
            )}

            {tab === 'availability' && (
              <>
                <ListingSummary venue={venue} title="Availability" subtitle="Check dates, review pricing, and see when the venue is open for your event." showStats={false} />
                {calendar()}
              </>
            )}

            {tab === 'reviews' && (
              <>
                <div className="flex flex-col gap-2">
                  <h2 className="font-heading text-[28px] font-bold text-ink-strong">Reviews</h2>
                  <p className="text-[15px] leading-[1.5] text-muted-warm">
                    See how couples and event planners rate the venue, service, and overall experience after hosting their celebration at {venue.name}.
                  </p>
                </div>
                <ReviewsSection venue={venue} />
              </>
            )}
          </div>
        </div>

        {/* The aside is a full-height grid column (default stretch), and the sticky element is the panel inside it,
            so it stays pinned while scrolling and releases at the end of the column, just above the footer.
            useCenteredSticky centres it below the header (no internal scroll).
            The side padding/negative margin leaves room for the card shadow when it scrolls. Normal flow on mobile. */}
        <aside aria-label="Book this venue">
          <div ref={stickyRef} className="lg:sticky lg:-mx-5 lg:my-6 lg:px-5 lg:pb-1">
            <BookingSidebar venue={venue} booking={booking} onChange={updateBooking} availability={availability} />
          </div>
        </aside>
      </div>
    </div>
  )
}

function initialBooking(venue) {
  const draft = loadBookingDraft(venue.id)
  const hallOk = draft && venue.halls.some((h) => h.hallId === draft.hallId)
  const menuOk = draft && venue.menuPackages.some((m) => m.menuId === draft.menuId)
  return {
    date: draft?.date && draft.date >= todayKey() ? draft.date : '',
    slot: draft?.slot ?? 'evening',
    guests: draft?.guests ?? DEFAULT_GUESTS,
    hallId: hallOk ? draft.hallId : (venue.halls[0]?.hallId ?? ''),
    // Package 1 by default so a live price shows on load.
    menuId: menuOk ? draft.menuId : (venue.menuPackages[0]?.menuId ?? ''),
  }
}

function TabIntro({ title, body }) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-heading text-[20px] font-semibold text-ink-strong">{title}</h2>
      <p className="text-[15px] leading-[1.55] text-muted-warm">{body}</p>
    </div>
  )
}

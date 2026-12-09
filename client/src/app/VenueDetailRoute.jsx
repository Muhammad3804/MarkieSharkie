import { lazy, Suspense } from 'react'
import VenueDetailSkeleton from '../components/venue/VenueDetailSkeleton.jsx'

// Split the venue pages into their own chunks; the skeleton shows while they download.
const VenueDetail = lazy(() => import('../pages/VenueDetail.jsx'))
const VenuePhotos = lazy(() => import('../pages/VenuePhotos.jsx'))
const Explore = lazy(() => import('../pages/Explore.jsx'))
const About = lazy(() => import('../pages/About.jsx'))
const HostIntro = lazy(() => import('../pages/HostIntro.jsx'))
const HostWizard = lazy(() => import('../pages/HostWizard.jsx'))
const HostSubmitted = lazy(() => import('../pages/HostSubmitted.jsx'))
const BookingFlow = lazy(() => import('../pages/BookingFlow.jsx'))
const MyBookings = lazy(() => import('../pages/MyBookings.jsx'))
const Disputes = lazy(() => import('../pages/Disputes.jsx'))
const DisputeDetail = lazy(() => import('../pages/DisputeDetail.jsx'))
const Profile = lazy(() => import('../pages/Profile.jsx'))
const MyListings = lazy(() => import('../pages/owner/MyListings.jsx'))
const ListingEditor = lazy(() => import('../pages/owner/ListingEditor.jsx'))
const OwnerBookings = lazy(() => import('../pages/owner/OwnerBookings.jsx'))
const OwnerCalendar = lazy(() => import('../pages/owner/OwnerCalendar.jsx'))
const Notifications = lazy(() => import('../pages/Notifications.jsx'))
const SavedVenues = lazy(() => import('../pages/SavedVenues.jsx'))
const Quotations = lazy(() => import('../pages/Quotations.jsx'))
const CheckIn = lazy(() => import('../pages/CheckIn.jsx'))
const QuotationDetail = lazy(() => import('../pages/QuotationDetail.jsx'))
const InvitationBuilder = lazy(() => import('../pages/InvitationBuilder.jsx'))
const GuestInvitation = lazy(() => import('../pages/GuestInvitation.jsx'))
const InvitationGuests = lazy(() => import('../pages/InvitationGuests.jsx'))

export default function VenueDetailRoute() {
  return (
    <Suspense fallback={<VenueDetailSkeleton />}>
      <VenueDetail />
    </Suspense>
  )
}

export function VenuePhotosRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading photos" className="min-h-[60vh]" />}>
      <VenuePhotos />
    </Suspense>
  )
}

export function ExploreRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading venues" className="min-h-[60vh]" />}>
      <Explore />
    </Suspense>
  )
}

export function AboutRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading page" className="min-h-[60vh]" />}>
      <About />
    </Suspense>
  )
}

export function HostIntroRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading page" className="min-h-[60vh]" />}>
      <HostIntro />
    </Suspense>
  )
}

export function HostWizardRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your listing" className="min-h-dvh" />}>
      <HostWizard />
    </Suspense>
  )
}

export function HostSubmittedRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading page" className="min-h-[60vh]" />}>
      <HostSubmitted />
    </Suspense>
  )
}

export function BookingFlowRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your booking" className="min-h-dvh" />}>
      <BookingFlow />
    </Suspense>
  )
}

export function DisputesRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading reported problems" className="min-h-[60vh]" />}>
      <Disputes />
    </Suspense>
  )
}

export function DisputeDetailRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading the problem" className="min-h-[60vh]" />}>
      <DisputeDetail />
    </Suspense>
  )
}

export function MyBookingsRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your bookings" className="min-h-[60vh]" />}>
      <MyBookings />
    </Suspense>
  )
}

export function ProfileRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your profile" className="min-h-[60vh]" />}>
      <Profile />
    </Suspense>
  )
}

export function MyListingsRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your listings" className="min-h-[60vh]" />}>
      <MyListings />
    </Suspense>
  )
}

export function ListingEditorRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your listing" className="min-h-[60vh]" />}>
      <ListingEditor />
    </Suspense>
  )
}

export function OwnerBookingsRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading bookings" className="min-h-[60vh]" />}>
      <OwnerBookings />
    </Suspense>
  )
}

// Saved venues (wishlist). Public: the hearts work signed out too, and the list is kept in this browser.
export function SavedVenuesRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading saved venues" className="min-h-[60vh]" />}>
      <SavedVenues />
    </Suspense>
  )
}

export function NotificationsRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading notifications" className="min-h-[60vh]" />}>
      <Notifications />
    </Suspense>
  )
}

// EUC-18: quotations for the customer (owner = false) and the venue owner.
export function QuotationsRoute({ owner = false }) {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading quotations" className="min-h-[60vh]" />}>
      <Quotations owner={owner} />
    </Suspense>
  )
}

export function QuotationDetailRoute({ owner = false }) {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading the quotation" className="min-h-[60vh]" />}>
      <QuotationDetail owner={owner} />
    </Suspense>
  )
}

export function OwnerCalendarRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading the calendar" className="min-h-[60vh]" />}>
      <OwnerCalendar />
    </Suspense>
  )
}

export function InvitationGuestsRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your guest list" className="min-h-[60vh]" />}>
      <InvitationGuests />
    </Suspense>
  )
}

export function InvitationBuilderRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your invitation" className="min-h-dvh" />}>
      <InvitationBuilder />
    </Suspense>
  )
}

// EUC-28: the attendant's check-in page (no account, own full-screen shell).
export function CheckInRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Opening check-in" className="min-h-dvh bg-surface" />}>
      <CheckIn />
    </Suspense>
  )
}

export function GuestInvitationRoute() {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Opening your invitation" className="min-h-dvh bg-surface" />}>
      <GuestInvitation />
    </Suspense>
  )
}

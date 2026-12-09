import { createBrowserRouter, Outlet } from 'react-router-dom'
import AuthProvider from '../features/auth/AuthProvider.jsx'
import RequireAuth from '../features/auth/RequireAuth.jsx'
import RequireRole from '../features/auth/RequireRole.jsx'
import PublicLayout from './layouts/PublicLayout.jsx'
import VenueDetailRoute, { AboutRoute, BookingFlowRoute, ExploreRoute, GuestInvitationRoute, CheckInRoute, InvitationBuilderRoute, InvitationGuestsRoute, MyBookingsRoute, DisputesRoute, DisputeDetailRoute, ProfileRoute, MyListingsRoute, ListingEditorRoute, OwnerBookingsRoute, OwnerCalendarRoute, NotificationsRoute, SavedVenuesRoute, QuotationsRoute, QuotationDetailRoute, HostIntroRoute, HostSubmittedRoute, HostWizardRoute, VenuePhotosRoute } from './VenueDetailRoute.jsx'
import Landing from '../pages/Landing.jsx'
import SearchRedirect from './SearchRedirect.jsx'
import HostResumeRedirect from './HostResumeRedirect.jsx'
import { AdminPageRoute, AdminShellRoute } from './adminRoutes.jsx'
import InfoPage from '../pages/InfoPage.jsx'
import NotFound from '../pages/NotFound.jsx'

export const router = createBrowserRouter([
  {
    // One session + login modal for every page (useAuth / useRequireAuth). Guards below are UI only; the server
    // checks the token on every request.
    element: (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
    children: [
      {
        element: <PublicLayout />,
        // A page that crashes, or an unknown address, shows the not-found / error page inside the site layout.
        errorElement: <NotFound />,
        children: [
          { path: '/', element: <Landing /> },
          // The footer's information pages.
          ...['help', 'contact', 'trust', 'privacy', 'terms', 'guide', 'partners', 'hosts'].map((page) => ({
            path: `/${page}`,
            element: <InfoPage page={page} />,
          })),
          { path: '/explore', element: <ExploreRoute /> },
          { path: '/search', element: <SearchRedirect /> },
          { path: '/about', element: <AboutRoute /> },
          { path: '/venues/:id', element: <VenueDetailRoute /> },
          { path: '/venues/:id/photos', element: <VenuePhotosRoute /> },
          { path: '/saved', element: <SavedVenuesRoute /> },
          { path: '/host', element: <HostIntroRoute /> },
          { path: '/host/submitted', element: <HostSubmittedRoute /> },
          // EUC-03 Manage Profile, every role (admins read-only).
          {
            path: '/me',
            element: (
              <RequireAuth intent="profile">
                <ProfileRoute />
              </RequireAuth>
            ),
          },
          // Venue owner's listings (EUC-04, EUC-07): status, edit a live venue, deactivate.
          {
            path: '/owner/listings',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <MyListingsRoute />
              </RequireRole>
            ),
          },
          // EUC-15: the owner's booking inbox (confirm / decline requests).
          {
            path: '/owner/bookings',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <OwnerBookingsRoute />
              </RequireRole>
            ),
          },
          // EUC-13 / EUC-17: the owner's slot calendar (block, unblock, log offline bookings), live over Socket.io.
          {
            path: '/owner/calendar',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <OwnerCalendarRoute />
              </RequireRole>
            ),
          },
          {
            path: '/owner/listings/:id/edit/:section?',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <ListingEditorRoute />
              </RequireRole>
            ),
          },
          // EUC-25 / EUC-27: the host's event page, guest list and replies (the booking's customer only).
          {
            path: '/bookings/:id/guests',
            element: (
              <RequireAuth intent="invitation">
                <InvitationGuestsRoute />
              </RequireAuth>
            ),
          },
          // Problems reported on a booking (REQ-48), for its customer and its venue owner.
          {
            path: '/disputes',
            element: (
              <RequireAuth intent="disputes">
                <DisputesRoute />
              </RequireAuth>
            ),
          },
          {
            path: '/disputes/:id',
            element: (
              <RequireAuth intent="disputes">
                <DisputeDetailRoute />
              </RequireAuth>
            ),
          },
          // EUC-18 / REQ-24: quotation negotiations, for the customer and the venue owner.
          {
            path: '/quotations',
            element: (
              <RequireRole role="customer" intent="quotations">
                <QuotationsRoute />
              </RequireRole>
            ),
          },
          {
            path: '/quotations/:id',
            element: (
              <RequireRole role="customer" intent="quotations">
                <QuotationDetailRoute />
              </RequireRole>
            ),
          },
          {
            path: '/owner/quotations',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <QuotationsRoute owner />
              </RequireRole>
            ),
          },
          {
            path: '/owner/quotations/:id',
            element: (
              <RequireRole role="venue_owner" intent="host">
                <QuotationDetailRoute owner />
              </RequireRole>
            ),
          },
          // EUC-31 / REQ-45: my notifications (any signed-in user; the server returns only my own).
          {
            path: '/notifications',
            element: (
              <RequireAuth intent="notifications">
                <NotificationsRoute />
              </RequireAuth>
            ),
          },
          // Customer's own bookings (moves into /app with role dashboards).
          {
            path: '/bookings',
            element: (
              <RequireAuth intent="bookings">
                <MyBookingsRoute />
              </RequireAuth>
            ),
          },
          { path: '*', element: <NotFound /> },
        ],
      },
      // Booking flow, own full-screen shell like the host wizard. Logged-in only.
      {
        path: '/venues/:id/book/:step',
        element: (
          <RequireAuth intent="booking" fullScreen>
            <BookingFlowRoute />
          </RequireAuth>
        ),
      },
      // QR invitation builder, own shell. Confirmed bookings only (REQ-36), the customer's own.
      {
        path: '/bookings/:id/invite/:step?',
        element: (
          <RequireAuth intent="invitation" fullScreen>
            <InvitationBuilderRoute />
          </RequireAuth>
        ),
      },
      // Guest invitation: public, no account, no site chrome (REQ-38).
      { path: '/i/:token', element: <GuestInvitationRoute /> },
      // Attendant check-in (EUC-28): public, opened with the access code from the host's link; no site chrome.
      { path: '/checkin', element: <CheckInRoute /> },
      // The listing wizard has its own full-screen shell (no site header, footer or chat).
      // Logged-in only. TODO(auth): venue_owner role once accounts have roles, see pages/HostWizard.jsx.
      {
        path: '/host/new',
        element: (
          <RequireAuth intent="host" fullScreen>
            <HostResumeRedirect />
          </RequireAuth>
        ),
      },
      {
        path: '/host/new/:step',
        element: (
          <RequireAuth intent="host" fullScreen>
            <HostWizardRoute />
          </RequireAuth>
        ),
      },
      // Admin dashboard, own shell. Admins only (REQ-3): signed out -> log in card, other roles -> 403.
      {
        path: '/admin',
        element: (
          <RequireRole role="admin" intent="admin" fullScreen>
            <AdminShellRoute />
          </RequireRole>
        ),
        children: [
          { index: true, element: <AdminPageRoute page="overview" /> },
          { path: 'approvals', element: <AdminPageRoute page="approvals" /> },
          { path: 'approvals/:id', element: <AdminPageRoute page="review" /> },
          { path: 'edits', element: <AdminPageRoute page="edits" /> },
          { path: 'edits/:id', element: <AdminPageRoute page="editReview" /> },
          { path: 'reviews', element: <AdminPageRoute page="reviews" /> },
          { path: 'images', element: <AdminPageRoute page="images" /> },
          { path: 'venues', element: <AdminPageRoute page="venues" /> },
          { path: 'users', element: <AdminPageRoute page="users" /> },
          { path: 'reports', element: <AdminPageRoute page="reports" /> },
          { path: 'audit', element: <AdminPageRoute page="audit" /> },
          { path: 'settings', element: <AdminPageRoute page="settings" /> },
        ],
      },
    ],
  },
])

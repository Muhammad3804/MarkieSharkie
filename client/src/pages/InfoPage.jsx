import { Link } from 'react-router-dom'
import { SLOT_HOLD_MINUTES } from '../lib/booking.js'
import { SUPPORT_EMAIL } from '../lib/support.js'

// The footer's information pages: help, contact, trust & safety, privacy, terms, planning guide, partner standards,
// host resources. One layout, content below. Everything said here matches how the platform actually works (SRS:
// payments tracked not processed, holds, approval, AI image checks, reviews after the event, disputes, NFR-8).

const updated = '1 December 2026'

const link = 'font-semibold text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-primary'
const L = ({ to, children }) => (
  <Link to={to} className={link}>
    {children}
  </Link>
)

function Faq({ items }) {
  return (
    <div className="divide-y divide-line rounded-2xl border border-line bg-white">
      {items.map(([q, a]) => (
        <details key={q} className="group px-5 py-1 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-2 text-[16px] font-semibold text-ink-strong focus-visible:outline-2 focus-visible:outline-primary">
            {q}
            <span aria-hidden="true" className="text-[20px] text-muted-warm transition-transform group-open:rotate-45 motion-reduce:transition-none">
              +
            </span>
          </summary>
          <div className="pb-4 text-[15px] leading-relaxed text-ink">{a}</div>
        </details>
      ))}
    </div>
  )
}

const Section = ({ title, children }) => (
  <section className="mt-10">
    <h2 className="font-heading text-[22px] font-semibold text-ink-strong">{title}</h2>
    <div className="mt-3 flex flex-col gap-3 text-[16px] leading-relaxed text-ink">{children}</div>
  </section>
)
const List = ({ items }) => (
  <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-primary">
    {items.map((item, i) => (
      <li key={i}>{item}</li>
    ))}
  </ul>
)

const INFO_PAGES = {
  help: {
    title: 'Help center',
    intro: 'Answers to the questions customers, hosts and guests ask most. Can’t find yours? Contact us and we’ll help.',
    body: () => (
      <>
        <Section title="Booking a venue">
          <Faq
            items={[
              ['How do I book?', <>Open a venue, pick the date, time, hall, guests and menu, then press <strong>Check availability</strong>. The slot is held for you for {SLOT_HOLD_MINUTES} minutes while you finish. The venue then confirms or declines your request. Follow it in <L to="/bookings">My bookings</L>.</>],
              ['Can two people book the same slot?', 'No. A slot can only ever have one booking; if someone else takes it first, we show you the nearest free dates and other free halls.'],
              ['Can I ask for a better price?', <>Yes. On a venue’s page press <strong>Request a quotation</strong>. The venue sends a price; you can accept it, reject it or make a counter-offer. Once you agree, book at that price from <L to="/quotations">Quotations</L>.</>],
              ['How do I cancel?', 'Open My bookings and press Cancel booking (before the event date), with a reason. What you get back depends on the venue’s cancellation policy, shown before you book and again when you cancel.'],
            ]}
          />
        </Section>
        <Section title="Payments">
          <Faq
            items={[
              ['Do I pay on MarkieSharkie?', 'No. You pay the venue directly (cash, bank transfer, JazzCash, Easypaisa, SadaPay). The venue records each payment, and you see the history and the balance on your booking.'],
              ['A payment I made isn’t showing', 'Ask the venue to record it with the transaction ID. If it still doesn’t appear, report a problem on the booking from My bookings.'],
            ]}
          />
        </Section>
        <Section title="Invitations and check-in">
          <Faq
            items={[
              ['How do I invite guests?', 'For a confirmed booking, press Create invitation, design the card, add your guests and send. Each guest gets a personal link where they reply Attending or Can’t make it.'],
              ['What is QR check-in?', 'Turn it on from your guest list. Every guest gets a QR code on their invitation. Add an attendant and send them their check-in link: they scan guests at the door and you see who has arrived, live.'],
              ['My guest lost their link', 'On your guest list, press Copy link next to their name and send it again, or New link to replace it.'],
            ]}
          />
        </Section>
        <Section title="For venues">
          <Faq
            items={[
              ['How do I list my venue?', <>Press <L to="/host">Become a host</L> and fill in the steps. Our team reviews every listing (usually within 2 working days) and every photo is checked automatically.</>],
              ['A customer booked outside MarkieSharkie', 'Log it as an offline booking from your Calendar, so the slot shows as taken and nobody else can book it.'],
            ]}
          />
        </Section>
      </>
    ),
  },
  contact: {
    title: 'Contact an advisor',
    intro: 'Real people who know venues in Lahore, Faisalabad, Islamabad and beyond. Tell us what you’re planning and we’ll point you to the right halls and dates.',
    body: () => (
      <>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-line bg-white p-5">
            <h2 className="font-heading text-[18px] font-semibold text-ink-strong">Email us</h2>
            <p className="mt-1 text-[15px] text-muted-warm">We reply within one working day, Monday to Saturday, 10 AM to 7 PM (PKT).</p>
            <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Help planning my event')}`} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              {SUPPORT_EMAIL}
            </a>
          </div>
          <div className="rounded-2xl border border-line bg-white p-5">
            <h2 className="font-heading text-[18px] font-semibold text-ink-strong">A problem with a booking?</h2>
            <p className="mt-1 text-[15px] text-muted-warm">Report it on the booking itself, so the venue and our team see the details and can resolve it with you.</p>
            <Link to="/disputes" className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-outline-strong px-5 text-[15px] font-semibold text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Reported problems
            </Link>
          </div>
        </div>
        <Section title="What to include">
          <List items={['Your city and the date (or a few dates) you have in mind', 'How many guests, and the type of event', 'Your budget per guest, or overall', 'A booking reference (MS-XXXXXX) if it’s about a booking']} />
        </Section>
      </>
    ),
  },
  trust: {
    title: 'Trust & safety',
    intro: 'How we keep listings honest, bookings reliable and your details private.',
    body: () => (
      <>
        <Section title="Verified listings">
          <List items={['Every venue is reviewed by our team before it goes live, and again after major changes.', 'Every photo is checked automatically for AI-generated or misleading images; doubtful ones go to our team, never straight onto the page.', 'Anyone can report a listing; we look into every report.']} />
        </Section>
        <Section title="Reliable bookings">
          <List items={[`A slot is held for you for ${SLOT_HOLD_MINUTES} minutes while you book, and a slot can only ever have one booking.`, 'Prices, menu and the cancellation policy are saved with your booking, so they can’t change afterwards.', 'If something goes wrong, report a problem on the booking; our team reviews the booking, quotations and payments and records a decision.']} />
        </Section>
        <Section title="Money">
          <p>MarkieSharkie never takes or holds your money. You pay the venue directly; the venue records each payment and you both see the same history and balance.</p>
        </Section>
        <Section title="Honest reviews">
          <p>Only customers whose event has taken place can review a venue, once per booking. Reviews that break the rules can be reported and are moderated.</p>
        </Section>
        <Section title="Your guests’ privacy">
          <p>Your guest list is visible only to you. Each guest sees only their own invitation and reply; attendants at the door see just the name on the ticket they scan.</p>
        </Section>
      </>
    ),
  },
  privacy: {
    title: 'Privacy policy',
    intro: `Last updated ${updated}. What we collect, why, and who can see it.`,
    body: () => (
      <>
        <Section title="What we collect">
          <List items={['Your account: name, email, Pakistani mobile number, city, and a securely hashed password.', 'Your bookings, quotations, reviews, invitations and the guests you add.', 'Searches you make while logged in, to show them back to you.', 'Venue details and photos that hosts upload.']} />
        </Section>
        <Section title="Why">
          <p>To run your bookings and invitations, let venues reach you about your event, show your history, keep the platform safe, and send the emails and notifications you’d expect (booking updates, payments recorded, weather warnings for outdoor events).</p>
        </Section>
        <Section title="Who sees what">
          <List items={['A venue sees your name and phone number for bookings and quotations with them.', 'Your guest list is visible only to you; each guest sees only their own invitation.', 'Our admins can see what they need to approve venues, moderate content and resolve disputes; their actions are logged.']} />
        </Section>
        <Section title="Services we use">
          <p>An image-checking service receives venue photos; a weather service receives a venue’s location (never your details); an email service delivers our emails. None of them may use your data for anything else.</p>
        </Section>
        <Section title="Cookies">
          <p>One essential cookie keeps you logged in. No advertising or tracking cookies.</p>
        </Section>
        <Section title="Your choices">
          <p>
            You can update your details from <L to="/me">your profile</L>. To get a copy of your data or have your account deleted, email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={link}>
              {SUPPORT_EMAIL}
            </a>
            .
          </p>
        </Section>
      </>
    ),
  },
  terms: {
    title: 'Terms of use',
    intro: `Last updated ${updated}. The short version: MarkieSharkie connects you with venues; the booking itself is between you and the venue.`,
    body: () => (
      <>
        <Section title="Our role">
          <p>MarkieSharkie is a marketplace. We show venues, their availability and prices, and let you request and manage bookings. The venue provides the event and is responsible for it.</p>
        </Section>
        <Section title="Bookings">
          <List items={[`Holding a slot reserves it for ${SLOT_HOLD_MINUTES} minutes while you book; a request becomes a booking once the venue confirms it.`, 'The price, menu and cancellation policy shown when you book are the ones that apply.', 'Cancellation refunds follow the venue’s policy and are paid back by the venue.']} />
        </Section>
        <Section title="Payments">
          <p>We don’t process payments. You pay the venue directly; payment records on MarkieSharkie are for both sides’ reference.</p>
        </Section>
        <Section title="Hosts">
          <p>
            Hosts must list only venues they’re allowed to offer, with accurate details and their own photos, and honour confirmed bookings. See our <L to="/partners">partner standards</L>.
          </p>
        </Section>
        <Section title="Content and conduct">
          <p>Reviews, messages and photos must be honest and respectful. We may remove content or suspend accounts that break these terms.</p>
        </Section>
        <Section title="Law">
          <p>These terms are governed by the laws of Pakistan.</p>
        </Section>
      </>
    ),
  },
  guide: {
    title: 'Planning guide',
    intro: 'A simple timeline for a wedding or big family event in Pakistan, from first search to the day itself.',
    body: () => (
      <>
        {[
          ['6 months before', [<><L to="/explore">Shortlist venues</L> by city, guests and budget; read the reviews.</>, 'Decide the events (mehndi, barat, walima) and a rough guest count for each.', 'Peak wedding season dates go fast: hold and book the ones you’re sure of.']],
          ['3 months before', [<>Not sure about the price? <strong>Request a quotation</strong> from the venue and negotiate.</>, 'Choose the menu package and add-ons (stage, lighting, photography).', 'Pay the advance to the venue and check it shows on your booking.']],
          ['1 month before', [<>Create your invitation and send personal links to every guest from <L to="/bookings">My bookings</L>.</>, 'Turn on QR check-in if you want to know exactly who arrived.', 'For an outdoor venue, keep an eye on the weather advisory on your booking.']],
          ['The week before', ['Check replies and confirm the final guest count with the venue.', 'Add your attendants and send them their check-in links.', 'Settle the balance with the venue and confirm timings.']],
          ['On the day', ['Attendants scan guests in at the entrance; you see arrivals live.', 'After the event, leave a review to help other families choose.']],
        ].map(([title, items]) => (
          <Section key={title} title={title}>
            <List items={items} />
          </Section>
        ))}
      </>
    ),
  },
  partners: {
    title: 'Partner standards',
    intro: 'What we expect from every venue on MarkieSharkie, so customers can book with confidence.',
    body: () => (
      <>
        <Section title="Accurate listings">
          <List items={['Your own photos of your own venue: they’re checked automatically and by our team.', 'Real capacities, prices per guest and amenities; update them when they change.', 'A clear cancellation policy and advance percentage.']} />
        </Section>
        <Section title="Reliable calendar">
          <List items={['Confirm or decline requests promptly; requests you don’t answer expire on the event date.', 'Log bookings you take elsewhere as offline bookings, and block dates you can’t offer.', 'Honour every booking you confirm.']} />
        </Section>
        <Section title="Fair dealing">
          <List items={['Record each payment the customer makes to you, with its reference.', 'Refund cancellations according to the policy the customer booked under.', 'Respond to reported problems; our team reviews them and records a decision.']} />
        </Section>
        <p className="mt-8 text-[15px] text-muted-warm">Venues that repeatedly break these standards can be suspended.</p>
      </>
    ),
  },
  hosts: {
    title: 'Host resources',
    intro: 'Everything you need to get bookings through MarkieSharkie.',
    body: () => (
      <>
        <Section title="Get listed">
          <List items={[<>Start from <L to="/host">Become a host</L>: details, halls, photos, menus, add-ons and booking terms. Your draft saves as you go.</>, 'Our team reviews it, usually within 2 working days. You’ll get an email and a notification either way.']} />
        </Section>
        <Section title="Manage bookings">
          <List items={[<>Confirm or decline requests from <L to="/owner/bookings">Booking requests</L>.</>, <>Block dates and log offline bookings from your <L to="/owner/calendar">Calendar</L>; customers see changes live.</>, <>Answer price requests and counter-offers from <L to="/owner/quotations">Quotations</L>.</>, 'Record advance and balance payments on each booking.']} />
        </Section>
        <Section title="Tips for more bookings">
          <List items={['A bright cover photo of your main hall, and photos of every hall.', 'Two or three menu packages at different prices.', 'Quick replies: customers often book the first venue that confirms.']} />
        </Section>
      </>
    ),
  },
}

export default function InfoPage({ page }) {
  const p = INFO_PAGES[page]
  return (
    <div className="page-container py-10 sm:py-14">
      <title>{`${p.title} · MarkieSharkie`}</title>
      <meta name="description" content={p.intro} />
      <div className="mx-auto max-w-[760px]">
        <h1 className="font-heading text-[32px] font-semibold leading-tight text-ink-strong sm:text-[40px]">{p.title}</h1>
        <p className="mt-3 text-[17px] leading-relaxed text-muted-warm">{p.intro}</p>
        {p.body()}
        <p className="mt-12 border-t border-line pt-6 text-[14px] text-muted-warm">
          Still need help? Email{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} className={link}>
            {SUPPORT_EMAIL}
          </a>{' '}
          or see the <L to="/help">help center</L>.
        </p>
      </div>
    </div>
  )
}

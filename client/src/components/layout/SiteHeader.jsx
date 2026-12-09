import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import Logo from '../ui/Logo.jsx'
import Button from '../ui/Button.jsx'
import UserMenu from '../../features/auth/UserMenu.jsx'
import NotificationBell from '../../features/notifications/NotificationBell.jsx'
import { useAuth, useRequireAuth } from '../../features/auth/authContext.js'

const links = [
  { to: '/', label: 'Home' },
  { to: '/explore', label: 'Explore' },
  { to: '/host', label: 'Become a host' },
  { to: '/bookings', label: 'My bookings' },
  { to: '/about', label: 'About' },
]

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

// Desktop: the active page sits on a sliding pill (drawn behind the links), others get a soft hover.
const linkClass = ({ isActive }) =>
  `relative z-10 inline-flex h-10 items-center whitespace-nowrap rounded-full px-4 text-[15px] font-medium transition-colors duration-150 2xl:px-5 ${focusRing} ${
    isActive ? 'text-primary' : 'text-ink hover:bg-surface hover:text-ink-strong'
  }`

// Mobile menu rows: full-width, 48px tall.
const mobileLinkClass = ({ isActive }) =>
  `flex min-h-12 items-center justify-between rounded-xl px-4 text-[16px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
    isActive ? 'bg-blush text-primary' : 'text-ink-strong hover:bg-surface'
  }`

// Three lines that fold into an X while the menu is open.
function MenuGlyph({ open }) {
  const line = 'absolute left-0 h-0.5 w-full rounded-full bg-current transition-[translate,rotate,opacity] duration-200 ease-out motion-reduce:transition-none'
  return (
    <span aria-hidden="true" className="relative block h-3 w-[18px]">
      <span className={`${line} top-0 ${open ? 'translate-y-[5px] rotate-45' : ''}`} />
      <span className={`${line} top-[5px] ${open ? 'opacity-0' : ''}`} />
      <span className={`${line} top-[10px] ${open ? '-translate-y-[5px] -rotate-45' : ''}`} />
    </span>
  )
}

export default function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false)
  const { user, openLogin, logout } = useAuth()
  const requireAuth = useRequireAuth()
  const navigate = useNavigate()
  const loginButton = useRef(null)
  const focusLogin = useRef(false)
  const menuArea = useRef(null)
  const { pathname } = useLocation()
  const [menuFor, setMenuFor] = useState(pathname)
  const navRef = useRef(null)
  const [pill, setPill] = useState(null) // { x, w, animate } of the active desktop link
  const [scrolled, setScrolled] = useState(false)

  // Once the page scrolls, the bar turns translucent with a blur and a soft shadow.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Slide the pill to the active link (no slide on first paint; hidden on pages outside the nav).
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return undefined
    const measure = () => {
      const active = nav.querySelector('[aria-current="page"]')
      setPill((prev) => (active?.offsetWidth ? { x: active.offsetLeft, w: active.offsetWidth, animate: Boolean(prev) } : null))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [pathname])

  // Going to another page closes the menu.
  if (menuFor !== pathname) {
    setMenuFor(pathname)
    if (menuOpen) setMenuOpen(false)
  }

  // Escape or a click / tap outside closes the menu (Escape hands focus back to the Menu button).
  useEffect(() => {
    if (!menuOpen) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      menuArea.current?.querySelector('[aria-controls="mobile-menu"]')?.focus()
    }
    const onPointer = (event) => {
      if (!menuArea.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [menuOpen])

  // After logging out the avatar menu is gone, so put focus on the Log in button that replaces it.
  useEffect(() => {
    if (user || !focusLogin.current) return
    focusLogin.current = false
    loginButton.current?.focus()
  }, [user])

  // "My bookings" while signed out: stay on this page, ask to log in, then go to /bookings.
  function onNavClick(event, link) {
    setMenuOpen(false)
    // New-tab clicks go through untouched; the /bookings guard asks to log in there.
    if (link.to !== '/bookings' || user || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    requireAuth('bookings', () => navigate('/bookings'))
  }

  return (
    <header
      className={`sticky top-0 z-40 border-b transition-[background-color,border-color,box-shadow] duration-200 motion-reduce:transition-none ${
        scrolled ? 'border-transparent bg-white/80 shadow-[0_10px_30px_-18px_rgba(44,21,27,0.35)] backdrop-blur-lg backdrop-saturate-150' : 'border-line bg-white'
      }`}
    >
      <div ref={menuArea} className="page-container relative grid h-[116px] grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6 xl:grid-cols-[minmax(241px,1fr)_auto_minmax(241px,1fr)] xl:gap-10">
        <Logo className="-mr-[60px] origin-left scale-75 max-[359px]:-mr-[92px] max-[359px]:scale-[0.62] sm:mr-0 sm:scale-100" />

        <nav ref={navRef} aria-label="Main" className="relative hidden items-center gap-1 justify-self-center rounded-full border border-line bg-white/70 p-1.5 shadow-[0_1px_2px_rgba(41,28,31,0.05)] xl:flex">
          <span
            aria-hidden="true"
            className={`absolute left-0 top-1.5 h-10 rounded-full bg-rose ${pill?.animate ? 'transition-[translate,width,opacity] duration-300 ease-out motion-reduce:transition-none' : ''} ${pill ? 'opacity-100' : 'opacity-0'}`}
            style={pill ? { width: pill.w, translate: `${pill.x}px 0` } : undefined}
          />
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end className={linkClass} onClick={(event) => onNavClick(event, link)}>
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="col-start-3 flex items-center gap-2 justify-self-end sm:gap-3">
          {/* Only where the main nav is hidden (below xl); on wide screens it would repeat the nav links. */}
          <button
            type="button"
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
            className={`grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border text-ink-strong transition-colors duration-150 xl:hidden ${focusRing} ${
              menuOpen ? 'border-primary/30 bg-blush text-primary' : 'border-line bg-white hover:border-outline-strong hover:bg-surface'
            }`}
          >
            <MenuGlyph open={menuOpen} />
          </button>
          {/* EUC-31: admins work from the admin dashboard; everyone else gets the bell. */}
          {user && user.role !== 'admin' && <NotificationBell />}
          {user ? (
            <UserMenu
              user={user}
              onLogout={() => {
                focusLogin.current = true
                logout()
              }}
            />
          ) : (
            <Button ref={loginButton} onClick={() => openLogin()} className="h-11 shrink-0 px-5 text-[15px] shadow-chip max-[359px]:px-3.5 max-[359px]:text-[14px]">
              Log in
            </Button>
          )}
        </div>

        {menuOpen && (
          <nav
            id="mobile-menu"
            aria-label="Main"
            className="absolute inset-x-[var(--page-gutter)] top-[calc(100%-6px)] z-20 flex flex-col gap-0.5 rounded-2xl border border-line bg-white p-2 shadow-modal motion-safe:animate-[toast-in_160ms_ease-out] sm:left-auto sm:w-80 xl:hidden"
          >
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end className={mobileLinkClass} onClick={(event) => onNavClick(event, link)}>
                {({ isActive }) => (
                  <>
                    {link.label}
                    {isActive && <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />}
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        )}
      </div>
    </header>
  )
}

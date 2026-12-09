import { useState } from 'react'
import { Link } from 'react-router-dom'
import badgeCheckIcon from '../../assets/icons/venue/badge-check.svg'
import mapPinIcon from '../../assets/icons/venue/map-pin.svg'
import shareIcon from '../../assets/icons/venue/share.svg'
import layoutGridIcon from '../../assets/icons/venue/layout-grid.svg'
import { toggleWishlist, useIsWishlisted } from '../../features/wishlist/wishlist.js'

const pillButton =
  'flex h-[42px] items-center justify-center gap-2 rounded-full border border-line bg-white px-3.5 text-[15px] font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const photoLink = 'group relative block min-h-0 overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white'
const photoImg = 'size-full bg-surface object-cover transition-opacity duration-200 group-hover:opacity-90 motion-reduce:transition-none'

// Title, actions and photo mosaic (Figma 44:1015). Every photo opens the gallery page scrolled to that photo.
// The first image is the hero: eager + high fetch priority.
export default function Gallery({ venue }) {
  // Same saved list as the hearts on the venue cards and the /saved page.
  const saved = useIsWishlisted(venue.id)
  const [shareNote, setShareNote] = useState('')
  const [hero, ...rest] = venue.heroImages
  const columns = [rest.slice(0, 2), rest.slice(2, 4)]
  const photosPath = `/venues/${venue.id}/photos`
  const photoHref = (image) => `${photosPath}#${image.imageId}`

  async function share() {
    setShareNote('')
    const url = window.location.href
    try {
      if (navigator.share) await navigator.share({ title: venue.name, url })
      else {
        await navigator.clipboard.writeText(url)
        setShareNote('Link copied')
      }
    } catch (error) {
      if (error?.name !== 'AbortError') setShareNote('Couldn’t share. Copy the link from the address bar instead.')
    }
  }

  return (
    <section aria-labelledby="venue-title" className="flex flex-col gap-6 pb-[38px] pt-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 id="venue-title" className="font-heading text-[26px] font-semibold text-ink-strong md:text-[36px]">
              {venue.name} — {venue.tagline}
            </h1>
            {venue.approvalStatus === 'approved' && (
              <span className="flex items-center gap-[5px] rounded-full bg-blush px-2.5 py-1.5 text-[12px] font-semibold text-primary">
                <img src={badgeCheckIcon} alt="" width="15" height="15" />
                Verified venue
              </span>
            )}
          </div>
          <p className="flex items-center gap-2 text-[15px] text-muted-warm">
            <img src={mapPinIcon} alt="" width="16" height="16" />
            {venue.area}, {venue.city} · {venue.nearby}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <button type="button" onClick={share} className={pillButton}>
            <img src={shareIcon} alt="" width="18" height="18" />
            Share
          </button>
          <button
            type="button"
            aria-pressed={saved}
            onClick={() => toggleWishlist(venue.id)}
            className={`${pillButton} aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:text-primary`}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className={saved ? 'fill-primary stroke-primary' : 'fill-transparent stroke-current'}>
              <path
                d="M1.5 7.13a4.13 4.13 0 0 1 7.19-2.76.42.42 0 0 0 .62 0 4.13 4.13 0 0 1 7.19 2.76c0 1.71-1.12 3-2.25 4.12l-4.12 3.99a1.5 1.5 0 0 1-2.25.01L3.75 11.25C2.62 10.13 1.5 8.85 1.5 7.13Z"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {saved ? 'Saved' : 'Save'}
          </button>
          <span role="status" className="text-[13px] text-muted-warm">{shareNote}</span>
        </div>
      </div>

      {hero ? (
        <div className="relative grid h-[260px] grid-cols-1 gap-2 overflow-hidden rounded-[18px] sm:h-[438px] md:grid-cols-[650fr_327fr_327fr]">
          <Link to={photoHref(hero)} aria-label={`Open photo: ${hero.alt}`} className={photoLink}>
            <img src={hero.imageUrl} alt={hero.alt} width="650" height="438" fetchPriority="high" loading="eager" decoding="async" className={photoImg} />
          </Link>
          {columns.map((column, index) =>
            column.length > 0 ? (
              <div key={index} className="hidden flex-col gap-2 md:flex">
                {column.map((image) => (
                  <Link key={image.imageId} to={photoHref(image)} aria-label={`Open photo: ${image.alt}`} className={`${photoLink} flex-1`}>
                    <img src={image.imageUrl} alt={image.alt} width="327" height="215" loading="lazy" decoding="async" className={photoImg} />
                  </Link>
                ))}
              </div>
            ) : null,
          )}
          <Link
            to={photosPath}
            className="absolute bottom-4 right-4 flex items-center gap-2 rounded-[12px] bg-white px-3.5 py-2.5 text-[13px] font-semibold text-ink-strong shadow-chip hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <img src={layoutGridIcon} alt="" width="17" height="17" />
            Show all {venue.images.length} photos
          </Link>
        </div>
      ) : (
        <div className="flex h-[260px] items-center justify-center rounded-[18px] bg-surface text-[15px] text-muted-warm sm:h-[438px]">No photos yet</div>
      )}
    </section>
  )
}

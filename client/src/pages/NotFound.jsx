import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom'
import { SUPPORT_EMAIL } from '../lib/support.js'

// Unknown addresses (and any unexpected error while rendering a page) land here inside the site layout, instead of
// the router's raw error screen.
export default function NotFound() {
  const error = useRouteError()
  const crashed = error && !(isRouteErrorResponse(error) && error.status === 404)
  if (crashed) console.error('[app] page error', error)
  return (
    <div className="page-container grid min-h-[60dvh] place-items-center py-16">
      <title>{crashed ? 'Something went wrong · MarkieSharkie' : 'Page not found · MarkieSharkie'}</title>
      <div className="max-w-[480px] text-center">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-primary">{crashed ? 'Error' : '404'}</p>
        <h1 className="mt-2 font-heading text-[30px] font-semibold leading-tight text-ink-strong">{crashed ? 'Something went wrong on this page' : 'We couldn’t find that page'}</h1>
        <p className="mt-3 text-[16px] text-muted-warm">{crashed ? (
            <>
              Try again in a moment. If it keeps happening, email us at{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-primary underline underline-offset-4">
                {SUPPORT_EMAIL}
              </a>
              .
            </>
          ) : (
            'The link may be old or mistyped. Try searching for a venue instead.'
          )}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {crashed ? (
            <button type="button" onClick={() => window.location.reload()} className="inline-flex min-h-12 cursor-pointer items-center rounded-xl bg-primary px-6 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Reload the page
            </button>
          ) : (
            <Link to="/explore" className="inline-flex min-h-12 items-center rounded-xl bg-primary px-6 text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Explore venues
            </Link>
          )}
          <Link to="/" className="inline-flex min-h-12 items-center rounded-xl border border-outline-strong px-6 text-[15px] font-semibold text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Go home
          </Link>
        </div>
      </div>
    </div>
  )
}

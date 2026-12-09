import { Link } from 'react-router-dom'
import logoSprite from '../../assets/brand/logo.png'
import logoFull from '../../assets/brand/logo-full.webp'

// Just the tent (the login modal's mark), cropped from the original logo sprite.
export function LogoMark({ className = '' }) {
  return (
    <span role="img" aria-label="MarkieSharkie" className={`relative block h-[64px] w-[75px] shrink-0 overflow-hidden ${className}`}>
      <img src={logoSprite} alt="" className="absolute left-[-29.97%] top-[-16.85%] h-[174.16%] w-[154.16%] max-w-none" />
    </span>
  )
}

// The full logo (dome + maroon wordmark), one transparent image. Same 241px width as before, so every header that
// scales it keeps its layout. `link={false}` renders a plain image (e.g. where leaving the page would be odd).
export default function Logo({ className = '', link = true }) {
  const Root = link ? Link : 'span'
  const rootProps = link ? { to: '/', 'aria-label': 'MarkieSharkie home' } : { role: 'img', 'aria-label': 'MarkieSharkie' }
  return (
    <Root {...rootProps} className={`relative block h-[69px] w-[241px] shrink-0 ${className}`}>
      <img src={logoFull} alt="" width="241" height="69" decoding="async" className="block size-full object-contain" />
    </Root>
  )
}

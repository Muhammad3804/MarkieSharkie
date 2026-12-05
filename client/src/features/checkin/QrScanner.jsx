import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'

// The rear camera, read a few times a second. The browser's own BarcodeDetector when it has one (Chrome on Android),
// otherwise jsQR on a canvas frame (iPhone Safari, desktop). onCode(text) once per code: a guest who lingers in
// front of the camera after their green screen isn't read again as a "duplicate" for 30 s (typing the code still
// checks it), and nothing is read while `paused` (the result is on screen).

const SAME_CODE_MS = 30_000
const EVERY_MS = 200

export default function QrScanner({ onCode, paused }) {
  const video = useRef(null)
  const canvas = useRef(null)
  const last = useRef({ text: '', at: 0 })
  const pausedRef = useRef(paused)
  const onCodeRef = useRef(onCode)
  const [state, setState] = useState({ status: 'starting', message: '' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    pausedRef.current = paused
    onCodeRef.current = onCode
  })

  useEffect(() => {
    let stream = null
    let timer = null
    let stopped = false
    const detector =
      typeof window !== 'undefined' && 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null

    async function read() {
      const v = video.current
      if (stopped || !v || v.readyState < 2) return null
      if (detector) {
        try {
          const codes = await detector.detect(v)
          return codes[0]?.rawValue ?? null
        } catch {
          /* fall through to jsQR */
        }
      }
      const c = canvas.current
      const width = Math.min(640, v.videoWidth)
      const height = Math.round((v.videoHeight / v.videoWidth) * width) || 0
      if (!width || !height) return null
      c.width = width
      c.height = height
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(v, 0, 0, width, height)
      const found = jsQR(ctx.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' })
      return found?.data ?? null
    }

    async function loop() {
      if (stopped) return
      if (!pausedRef.current) {
        const text = await read()
        const now = Date.now()
        if (text && !(text === last.current.text && now - last.current.at < SAME_CODE_MS)) {
          last.current = { text, at: now }
          onCodeRef.current(text)
        }
      }
      timer = setTimeout(loop, EVERY_MS)
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState({ status: 'error', message: 'This browser can’t use the camera. Type the ticket code below instead.' })
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped) return
        video.current.srcObject = stream
        await video.current.play().catch(() => {})
        setState({ status: 'ready', message: '' })
        loop()
      } catch (error) {
        const message =
          error?.name === 'NotAllowedError'
            ? 'Camera access is blocked. Allow the camera for this site in your browser settings, then press Try again.'
            : error?.name === 'NotFoundError'
              ? 'No camera found on this device. Type the ticket code below instead.'
              : 'The camera couldn’t start. Close other apps using it, then press Try again.'
        setState({ status: 'error', message })
      }
    }
    start()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [attempt])

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[420px] overflow-hidden rounded-3xl bg-ink-strong">
      <video ref={video} muted playsInline aria-label="Camera view for scanning QR codes" className="size-full object-cover" />
      <canvas ref={canvas} className="hidden" />
      {state.status === 'ready' && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-[14%] rounded-2xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
      )}
      {state.status === 'starting' && <p className="absolute inset-0 grid place-items-center text-[15px] text-white">Starting the camera…</p>}
      {state.status === 'error' && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <p className="text-[15px]">{state.message}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 cursor-pointer rounded-xl bg-white px-5 text-[15px] font-semibold text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            Try again
          </button>
        </div>
      )}
      {paused && state.status === 'ready' && <div aria-hidden="true" className="absolute inset-0 bg-black/50" />}
    </div>
  )
}

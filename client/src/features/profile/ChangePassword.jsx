import { useEffect, useState } from 'react'
import { changePassword, requestPasswordReset } from '../../api/auth.js'
import Button from '../../components/ui/Button.jsx'
import { passwordError } from '../../lib/accountRules.js'
import { FormAlert, Notice, OtpInput, PasswordField } from '../auth/fields.jsx'

// Profile "Password" section (REQ-2): change the password without logging out. Same one-time emailed code as
// "Forgot password?" on the login screen: Send code -> enter the code and the new password -> api/auth.js
// changePassword() resets it and logs this browser straight back in. Other devices are logged out.
const EMPTY_CODE = ['', '', '', '', '', '']
const focusId = (id) => requestAnimationFrame(() => document.getElementById(id)?.focus())
const linkButton = 'min-h-11 cursor-pointer rounded font-medium text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

function useResendWait(sentAt, seconds) {
  const [now, setNow] = useState(() => Date.now())
  const wait = sentAt ? Math.min(seconds, Math.max(0, seconds - Math.floor((now - sentAt) / 1000))) : 0
  useEffect(() => {
    if (wait <= 0) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [wait, sentAt])
  return wait
}

export default function ChangePassword({ email, onChanged }) {
  // null until a code is sent: { sentAt, resendAfterSeconds, expiresInMinutes }
  const [sent, setSent] = useState(null)
  const [busy, setBusy] = useState('') // '' | 'send' | 'save'
  const [alert, setAlert] = useState('')
  const [notice, setNotice] = useState('')
  const [code, setCode] = useState(EMPTY_CODE)
  const [codeError, setCodeError] = useState('')
  const [spent, setSpent] = useState(false) // expired / used / locked code: only a new one helps
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [passwordApiError, setPasswordApiError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const wait = useResendWait(sent?.sentAt, sent?.resendAfterSeconds ?? 30)

  const rules = {
    code: code.join('').length === 6 ? '' : 'Enter all 6 digits.',
    password: passwordError(password),
    confirm: !confirm ? 'Type your new password again.' : confirm !== password ? 'Passwords don’t match.' : '',
  }
  const errorFor = (field) => (field === 'code' && codeError) || (field === 'password' && passwordApiError) || (submitted ? rules[field] : '')

  function close() {
    setSent(null)
    setCode(EMPTY_CODE)
    setCodeError('')
    setSpent(false)
    setPassword('')
    setConfirm('')
    setPasswordApiError('')
    setSubmitted(false)
    setAlert('')
    setNotice('')
  }

  async function sendCode({ again = false } = {}) {
    if (busy) return
    setBusy('send')
    setAlert('')
    try {
      const result = await requestPasswordReset(email)
      setSent({ sentAt: Date.now(), resendAfterSeconds: result.resendAfterSeconds, expiresInMinutes: result.expiresInMinutes })
      setCode(EMPTY_CODE)
      setCodeError('')
      setSpent(false)
      setNotice(again ? `We sent a new code to ${email}. Earlier codes no longer work.` : '')
      focusId('profile-code')
    } catch (error) {
      setAlert(error?.code ? error.message : 'We couldn’t send the code. Check your connection and try again.')
    } finally {
      setBusy('')
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setSubmitted(true)
    setAlert('')
    setNotice('')
    if (spent) return focusId(document.getElementById('profile-resend') ? 'profile-resend' : 'profile-code')
    const first = ['code', 'password', 'confirm'].find((field) => rules[field])
    if (first) return focusId(`profile-${first === 'confirm' ? 'confirm-password' : first === 'password' ? 'new-password' : 'code'}`)
    setBusy('save')
    try {
      await changePassword({ code: code.join(''), newPassword: password })
      close()
      onChanged?.()
    } catch (error) {
      const { code: errorCode, message, details } = error ?? {}
      if (errorCode?.startsWith('RESET_CODE_')) {
        setCodeError(message)
        if (errorCode === 'RESET_CODE_EXPIRED' || errorCode === 'RESET_CODE_LOCKED') setSpent(true)
        else setCode(EMPTY_CODE)
        focusId('profile-code')
      } else if (errorCode === 'VALIDATION_ERROR' && details?.newPassword) {
        setPasswordApiError(details.newPassword)
        focusId('profile-new-password')
      } else setAlert(errorCode ? message : 'We couldn’t change your password. Check your connection and try again.')
    } finally {
      setBusy('')
    }
  }

  return (
    <section aria-labelledby="password-heading" className="mt-8 rounded-[24px] border border-line bg-white p-5 sm:p-7">
      <h2 id="password-heading" className="text-[20px] font-semibold text-ink-strong">
        Password
      </h2>
      {!sent ? (
        <>
          <p className="mt-1 text-[14px] leading-relaxed text-muted-warm">
            We’ll email a 6-digit code to <span className="font-medium text-ink-strong">{email}</span> to confirm it’s you. You stay logged in here; other devices will be logged out.
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <FormAlert>{alert}</FormAlert>
            <div>
              <Button onClick={() => sendCode()} aria-disabled={busy ? true : undefined} className="min-h-12 px-6 text-[15px]">
                {busy === 'send' ? 'Sending code…' : 'Change password'}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <form noValidate onSubmit={submit} className="mt-4 flex max-w-[440px] flex-col gap-5">
          <p className="text-[14px] leading-relaxed text-muted-warm">
            We sent a code to <span className="font-medium text-ink-strong">{email}</span>. It expires in {sent.expiresInMinutes} minutes.
          </p>
          {/* Lets password managers file the new password under this account. */}
          <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
          <div>
            <OtpInput
              id="profile-code"
              value={code}
              onChange={(next) => {
                setCode(next)
                if (!spent) setCodeError('')
              }}
              error={errorFor('code')}
            />
            <p className="mt-1 text-[14px] text-muted-warm">
              {wait > 0 ? (
                <span>Didn’t get it? Check your spam folder, or resend in 0:{String(wait).padStart(2, '0')}</span>
              ) : (
                <>
                  Didn’t get it?{' '}
                  <button id="profile-resend" type="button" onClick={() => sendCode({ again: true })} aria-disabled={busy ? true : undefined} className={linkButton}>
                    {busy === 'send' ? 'Sending…' : 'Resend code'}
                  </button>
                </>
              )}
            </p>
          </div>
          <Notice tone="success">{notice}</Notice>
          <PasswordField
            id="profile-new-password"
            name="new-password"
            label="New password"
            autoComplete="new-password"
            hint="At least 8 characters, with letters and numbers"
            meter
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setPasswordApiError('')
            }}
            error={errorFor('password')}
          />
          <PasswordField
            id="profile-confirm-password"
            name="confirm-password"
            label="Confirm new password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            error={errorFor('confirm')}
          />
          <FormAlert>{alert}</FormAlert>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" aria-disabled={busy || spent ? true : undefined} className="min-h-12 px-6 text-[15px]">
              {busy === 'save' ? 'Saving…' : 'Update password'}
            </Button>
            <Button variant="outline" onClick={close} className="min-h-12 px-6 text-[15px]">
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

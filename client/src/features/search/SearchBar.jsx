import { useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { EVENT_TYPES } from '../explore/filters.js'
import { CITIES } from '../host/options.js'
import { todayKey } from '../../lib/format.js'
import searchIcon from '../../assets/icons/search.svg'
import Select from '../../components/ui/Select.jsx'
import DatePicker from '../../components/ui/DatePicker.jsx'

const fieldClass = 'flex flex-col justify-center gap-[2px] px-6 py-[10px] lg:h-full'
const labelClass = 'text-[11px] font-bold uppercase tracking-[0.8px] text-ink'
const inputClass = 'w-full bg-transparent text-[14px] text-ink outline-none placeholder:text-placeholder'
const triggerClass = 'w-full rounded-md bg-transparent text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const divider = <span aria-hidden className="h-px w-full bg-accent lg:h-[40px] lg:w-px lg:shrink-0" />
const MAX_GUESTS = 20000

// Fields are uncontrolled; `initial` prefills them ({ city, eventType, guests, date }). Remount with a new `key`
// to refill. Submits to /explore, or to onSearch(values) when the page handles the search itself (Explore keeps
// the sidebar filters and only changes these four). Location picks one of the cities we list; the date can’t be in the
// past (both open our own Select / DatePicker); guests must be a whole number from 1.
export default function SearchBar({ initial = {}, onSearch, className = '' }) {
  const navigate = useNavigate()
  const id = useId()
  const [error, setError] = useState('')
  const today = todayKey()

  function handleSubmit(event) {
    event.preventDefault()
    const values = {}
    for (const [key, value] of new FormData(event.currentTarget)) values[key] = String(value).trim()
    if (values.guests && !(/^\d+$/.test(values.guests) && Number(values.guests) >= 1 && Number(values.guests) <= MAX_GUESTS)) {
      setError(`Enter the number of guests as a whole number from 1 to ${MAX_GUESTS.toLocaleString('en-US')}.`)
      event.currentTarget.elements.guests.focus()
      return
    }
    if (values.date && values.date < today) {
      setError('Pick a date from today on.')
      event.currentTarget.elements.date.focus()
      return
    }
    setError('')
    if (onSearch) return onSearch(values)
    const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value))
    navigate(`/explore${params.size ? `?${params}` : ''}`)
  }

  return (
    <div className={`mx-auto w-full max-w-[958px] ${className}`}>
      <form
        role="search"
        aria-label="Search venues"
        noValidate
        onSubmit={handleSubmit}
        className="flex w-full flex-col overflow-hidden rounded-[32px] border border-accent bg-white shadow-search lg:h-16 lg:flex-row lg:items-center"
      >
        <div className={`${fieldClass} lg:w-[220px] lg:pl-7 lg:pr-5`}>
          <label htmlFor={`${id}-city`} className={labelClass}>Location</label>
          <Select
            id={`${id}-city`}
            name="city"
            defaultValue={initial.city ?? ''}
            placeholder="Select city"
            options={[{ value: '', label: 'Any city' }, ...CITIES.map((c) => ({ value: c.value, label: c.label ?? c.value }))]}
            className={triggerClass}
          />
        </div>
        {divider}
        <div className={`${fieldClass} lg:w-[200px] lg:pr-5`}>
          <label htmlFor={`${id}-eventType`} className={labelClass}>Event type</label>
          <Select
            id={`${id}-eventType`}
            name="eventType"
            defaultValue={initial.eventType ?? ''}
            options={[{ value: '', label: 'Any event' }, ...EVENT_TYPES.map(([value, label]) => ({ value, label }))]}
            className={triggerClass}
          />
        </div>
        {divider}
        <label className={`${fieldClass} lg:w-[170px] lg:pr-5`}>
          <span className={labelClass}>Guests</span>
          <input
            name="guests"
            type="number"
            min="1"
            max={MAX_GUESTS}
            step="1"
            inputMode="numeric"
            defaultValue={initial.guests ?? ''}
            placeholder="Add guests"
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={() => error && setError('')}
            className={`${inputClass} [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
          />
        </label>
        {divider}
        <div className={`${fieldClass} lg:w-[190px] lg:pr-5`}>
          <label htmlFor={`${id}-date`} className={labelClass}>Date</label>
          <DatePicker
            id={`${id}-date`}
            name="date"
            min={today}
            defaultValue={initial.date ?? ''}
            placeholder="Add date"
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={() => error && setError('')}
            className={triggerClass}
          />
        </div>
        <button
          type="submit"
          className="flex h-16 shrink-0 cursor-pointer items-center justify-center gap-2 bg-primary px-[14px] text-[15px] font-semibold text-white hover:bg-primary/90 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white lg:ml-auto lg:w-[175px]"
        >
          <img src={searchIcon} alt="" width="18" height="18" />
          Search
        </button>
      </form>
      <p id={`${id}-error`} role="alert" className="mt-2 text-center text-[14px] font-medium text-danger empty:hidden">
        {error}
      </p>
    </div>
  )
}

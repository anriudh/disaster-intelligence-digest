// Dates are shown in UTC with a fixed English format, so every viewer sees the same text.
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })

export function toDate(value) {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

export const formatDate = (value) => {
  const d = toDate(value)
  return d ? DATE.format(d) : '—'
}

export const formatDay = (value) => {
  const d = toDate(value)
  return d ? DAY.format(d) : '—'
}

export const formatDateTime = (value) => {
  const d = toDate(value)
  return d ? `${DATE.format(d)}, ${TIME.format(d)} UTC` : '—'
}

export const formatCoords = (lat, lon) => {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '—'
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`
}

export const formatNumber = (value) => (Number.isFinite(value) ? value.toLocaleString('en-GB') : '—')

export const latestOf = (events, field = 'last_updated') =>
  events.reduce((latest, e) => {
    const d = toDate(e[field])
    return d && (!latest || d > latest) ? d : latest
  }, null)

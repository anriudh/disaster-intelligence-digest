import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Inbox, WifiOff } from 'lucide-react'
import api from '../api/client'
import { TRACKED_CATEGORIES } from '../lib/categories'
import { formatDate, formatDay, latestOf, toDate } from '../lib/format'
import { Button, ButtonLink, Card, CategoryTile, ChartLoader, StatusView } from './ui'

const DAY_MS = 24 * 60 * 60 * 1000
const ACTIVITY_DAYS = 30

function Stat({ label, value, note }) {
  return (
    <div className="rounded-card bg-white p-5 shadow-card">
      <p className="text-[13px] font-medium text-secondary">{label}</p>
      <p className="mt-2 truncate text-[28px] font-semibold leading-none tracking-title text-ink tabular-nums">{value}</p>
      {note && <p className="mt-2 text-[12.5px] leading-snug text-tertiary">{note}</p>}
    </div>
  )
}

function CategoryShares({ rows, total }) {
  // Tracked categories with nothing listed stay visible at zero, so the spread is honest
  const listed = new Set(rows.map((r) => r.category))
  const all = [...rows, ...TRACKED_CATEGORIES.filter((c) => !listed.has(c)).map((category) => ({ category, count: 0 }))]
  return (
    <ul className="space-y-5">
      {all.map(({ category, count }) => {
        const share = total ? count / total : 0
        return (
          <li key={category} className={`flex items-center gap-3.5 ${count ? '' : 'opacity-45'}`}>
            <CategoryTile category={category} size={36} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[14px] font-medium text-ink">{category}</span>
                <span className="shrink-0 text-[13px] tabular-nums text-secondary">
                  <span className="font-semibold text-ink">{count}</span> · {Math.round(share * 100)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-fill">
                {count > 0 && <div className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: `${Math.max(share * 100, 1.5)}%` }} />}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function ActivityTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const { label, count } = payload[0].payload
  return (
    <div className="rounded-[12px] bg-white/95 px-3 py-2 text-[12.5px] shadow-float backdrop-blur">
      <p className="font-medium text-ink">{label}</p>
      <p className="text-secondary">{count} {count === 1 ? 'event' : 'events'} updated</p>
    </div>
  )
}

// Listed events per UTC day of their last source update, for the 30 days up to the latest one.
function activityByDay(events, latest) {
  if (!latest) return []
  const end = Date.UTC(latest.getUTCFullYear(), latest.getUTCMonth(), latest.getUTCDate())
  const days = Array.from({ length: ACTIVITY_DAYS }, (_, i) => {
    const t = end - (ACTIVITY_DAYS - 1 - i) * DAY_MS
    return { t, label: formatDay(t), count: 0 }
  })
  for (const e of events) {
    const d = toDate(e.last_updated)
    if (!d) continue
    const i = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - days[0].t) / DAY_MS)
    if (i >= 0 && i < days.length) days[i].count += 1
  }
  return days
}

const TrendPanel = () => {
  const [trends, setTrends] = useState(null)
  const [events, setEvents] = useState([])
  const [status, setStatus] = useState('loading') // loading | ready | error

  const fetchData = useCallback(() => {
    Promise.allSettled([api.get('/api/trends'), api.get('/api/events')]).then(([t, e]) => {
      if (t.status === 'rejected') {
        console.error('Error fetching trends:', t.reason)
        setStatus('error')
        return
      }
      setTrends(t.value.data)
      setEvents(e.status === 'fulfilled' ? e.value.data?.events || [] : [])
      setStatus('ready')
    })
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  const rows = useMemo(
    () => [...(trends?.category_trends || [])].sort((a, b) => b.count - a.count),
    [trends],
  )
  const latest = useMemo(() => latestOf(events), [events])
  const activity = useMemo(() => activityByDay(events, latest), [events, latest])

  if (status === 'loading') {
    return <StatusView loader={<ChartLoader />} title="Loading analytics" message="Counting the listed events by category" />
  }
  if (status === 'error') {
    return (
      <StatusView icon={WifiOff} title="Couldn't load analytics" message="The data service didn't respond. Check your connection and try again.">
        <Button onClick={() => { setStatus('loading'); fetchData() }}>Try again</Button>
        <ButtonLink variant="secondary" to="/">Back to the map</ButtonLink>
      </StatusView>
    )
  }

  const total = rows.reduce((sum, r) => sum + r.count, 0)
  const top = rows[0]

  return (
    <div className="mx-auto max-w-6xl animate-rise px-4 py-8 sm:px-6">
      <header className="mb-6">
        <h1 className="text-[34px] font-semibold leading-tight tracking-title text-ink">Analytics</h1>
        <p className="mt-1 text-[15px] text-secondary">
          The events listed on the map, by category{latest ? ` · latest source update ${formatDate(latest)}` : ''}
        </p>
      </header>

      {total === 0 ? (
        <div className="rounded-card bg-white shadow-card">
          <StatusView icon={Inbox} title="No events to analyse" message="No events are listed right now, so there is nothing to chart yet." className="py-16" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Events tracked" value={total} note="Open events on the map" />
            <Stat label="Categories" value={rows.length} note={`of ${TRACKED_CATEGORIES.length} the pipeline ingests`} />
            <Stat label="Most active" value={top.category} note={`${top.count} events · ${Math.round((top.count / total) * 100)}% of the total`} />
            <Stat label="Latest update" value={latest ? formatDay(latest) : '—'} note={latest ? `${latest.getUTCFullYear()}, from the source feed` : 'Not available'} />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-5">
            <Card className="lg:col-span-2" title="By category" subtitle="Share of the listed events, for every category ingested">
              <CategoryShares rows={rows} total={total} />
            </Card>
            <Card className="lg:col-span-3" title="Update activity" subtitle={`Listed events by the day their source last updated them, last ${ACTIVITY_DAYS} days (UTC)`}>
              {activity.length ? (
                <div className="h-56 lg:h-[288px]">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={activity} margin={{ top: 4, right: 4, left: -28, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="rgba(60,60,67,0.10)" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} interval={6} tick={{ fontSize: 11.5, fill: '#86868b' }} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11.5, fill: '#86868b' }} />
                      <Tooltip content={<ActivityTooltip />} cursor={{ fill: 'rgba(0,113,227,0.06)', radius: 6 }} />
                      <Bar dataKey="count" fill="#0071e3" radius={[4, 4, 0, 0]} maxBarSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-[14px] text-secondary">Update dates aren't available.</p>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

export default TrendPanel

import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MapContainer, Marker, useMap } from 'react-leaflet'
import L from 'leaflet'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Building2, ChevronLeft, Clock, FileText, Info, MapPin, Navigation, SearchX, ShieldQuestion, TrendingUp, WifiOff,
} from 'lucide-react'
import api from '../api/client'
import { categoryIcon } from '../lib/categories'
import { formatCoords, formatDate, formatDateTime, formatNumber } from '../lib/format'
import { Button, ButtonLink, Card, CategoryTile, Chip, GlobeLoader, Row, StatusView } from './ui'
import WorldLayer from './WorldLayer'


const DIGEST_SECTIONS = [
  { key: 'what_happened', label: 'What happened', icon: FileText },
  { key: 'where', label: 'Where', icon: MapPin },
  { key: 'agency_response', label: 'Agency response', icon: Building2 },
  { key: 'outlook', label: 'Outlook', icon: TrendingUp },
]

function locationIcon(category) {
  const Glyph = categoryIcon(category)
  return L.divIcon({
    className: 'dig-icon',
    html: `<div class="dig-pin is-selected">${renderToStaticMarkup(<Glyph size={14} strokeWidth={2.25} />)}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  })
}

// The mini-map's box gets its final height from the grid after Leaflet starts, so redraw
// and re-centre whenever the box changes size.
function KeepCentred({ center }) {
  const map = useMap()
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      map.invalidateSize()
      map.setView(center, map.getZoom(), { animate: false })
    })
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map, center])
  return null
}

function LocationMap({ event }) {
  const center = useMemo(() => [event.lat, event.lon], [event.lat, event.lon])
  if (!Number.isFinite(event.lat) || !Number.isFinite(event.lon)) return null
  return (
    <div className="relative h-44 overflow-hidden rounded-[14px] ring-1 ring-separator md:h-full md:min-h-[196px]">
      <MapContainer center={center} zoom={event.category === 'Wildfires' ? 5 : 3} zoomControl={false}
        dragging={false} scrollWheelZoom={false} doubleClickZoom={false} touchZoom={false} keyboard={false} boxZoom={false}
        attributionControl={false} preferCanvas className="h-full w-full">
        <WorldLayer />
        <KeepCentred center={center} />
        <Marker position={center} icon={locationIcon(event.category)} interactive={false} />
      </MapContainer>
    </div>
  )
}

function SituationReport({ event }) {
  const digest = event.gemini_digest
  if (digest) {
    return (
      <Card title="Situation report" subtitle="AI digest of the source reporting">
        <div className="-mt-1 divide-y divide-separator">
          {DIGEST_SECTIONS.filter(({ key }) => digest[key]).map((section) => (
            <div key={section.key} className="flex gap-4 py-4 first:pt-1 last:pb-0">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-accent-soft text-accent">
                <section.icon size={17} strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-ink">{section.label}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-ink/80">{digest[section.key]}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
    )
  }
  return (
    <Card title="Situation report" subtitle="Automated summary of the source text">
      {event.nlp_summary ? (
        <p className="text-[15px] leading-relaxed text-ink/85">{event.nlp_summary}</p>
      ) : (
        <div className="flex gap-3 rounded-[14px] bg-canvas p-4">
          <Info size={18} className="mt-0.5 shrink-0 text-tertiary" />
          <p className="text-[14px] leading-relaxed text-secondary">
            {event.scrape_quality === 'fallback'
              ? "No summary for this event: its source page couldn't be read, so only the title is available."
              : 'No summary was extracted for this event.'}
          </p>
        </div>
      )}
    </Card>
  )
}

function KeyPhrases({ keyphrases }) {
  return (
    <Card title="Key phrases" subtitle="Extracted with KeyBERT, most relevant first">
      {keyphrases?.length ? (
        <div className="flex flex-wrap gap-2">
          {keyphrases.map(([phrase, score]) => (
            <span key={phrase} className="inline-flex h-8 items-center gap-2 rounded-full bg-fill pl-3 pr-2.5 text-[13.5px] font-medium text-ink">
              {phrase}
              {Number.isFinite(score) && <span className="text-[11.5px] tabular-nums text-tertiary">{score.toFixed(2)}</span>}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[14px] text-secondary">No key phrases: there was no source text to analyse.</p>
      )}
    </Card>
  )
}

function WithheldNote() {
  return (
    <section className="rounded-card border border-[#f1d48b]/70 bg-[#fff9e8] p-5">
      <div className="flex gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#fde9b4] text-[#8a5a00]">
          <ShieldQuestion size={16} strokeWidth={2.1} />
        </span>
        <div>
          <h2 className="text-[15px] font-semibold text-[#5a3c00]">Severity rating withheld</h2>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[#6b4a07]">
            The severity model has not yet been validated on real labelled events, so no rating is shown.
          </p>
        </div>
      </div>
    </section>
  )
}

function HeroStat({ label, children, mono = false }) {
  return (
    <div className="min-w-0 sm:px-4 sm:first:pl-0">
      <dt className="text-[12px] font-medium text-tertiary">{label}</dt>
      <dd className={`mt-1 truncate font-semibold text-ink ${mono ? 'font-mono text-[13px] leading-6' : 'text-[15px]'}`}>{children}</dd>
    </div>
  )
}

const orNA = (value) => (value === null || value === undefined || value === '' ? 'Not available' : value)

function EventView({ event }) {
  const hasGdacs = Boolean(event.gdacs_alert_level)

  return (
    <div className="mx-auto max-w-6xl animate-rise px-4 py-6 sm:px-6 sm:py-8">
      <nav className="mb-5 flex items-center justify-between gap-3">
        <Link to="/" className="inline-flex h-9 items-center gap-1 rounded-full bg-white pl-2 pr-4 text-[14px] font-medium text-accent shadow-card transition hover:bg-white/70">
          <ChevronLeft size={18} strokeWidth={2.2} />
          Map
        </Link>
        <ButtonLink variant="secondary" to={`/?event=${encodeURIComponent(event.id)}`}>
          <Navigation size={14} strokeWidth={2.2} />
          Show on map
        </ButtonLink>
      </nav>

      <section className="grid gap-6 rounded-card bg-white p-5 shadow-card sm:p-6 md:grid-cols-[1fr_300px]">
        <div className="min-w-0">
          <div className="flex min-w-0 gap-4 sm:gap-5">
            <CategoryTile category={event.category} size={56} />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-secondary">{event.category}</p>
              <h1 className="mt-0.5 text-[28px] font-semibold leading-[1.15] tracking-title text-ink sm:text-[34px]">{event.title}</h1>
              <div className="mt-4 flex flex-wrap gap-2">
                <Chip icon={Clock}>Updated {formatDateTime(event.last_updated)}</Chip>
                <Chip icon={MapPin}>{formatCoords(event.lat, event.lon)}</Chip>
              </div>
            </div>
          </div>
          {/* Full width on phones so the values fit; aligned under the title from sm up */}
          <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-separator pt-5 sm:ml-[76px] sm:gap-0 sm:divide-x sm:divide-separator">
            <HeroStat label="First seen">{formatDate(event.first_seen)}</HeroStat>
            <HeroStat label="Sources">{orNA(event.source_count)}</HeroStat>
            <HeroStat label="Event ID" mono>{event.id}</HeroStat>
          </dl>
        </div>
        <LocationMap event={event} />
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <SituationReport event={event} />
          <KeyPhrases keyphrases={event.keyphrases} />
        </div>
        <div className="space-y-5">
          {event.severity_status === 'withheld_unvalidated_model' && <WithheldNote />}
          <Card title="GDACS enrichment" subtitle={hasGdacs ? 'Matched alert from the Global Disaster Alert and Coordination System' : 'No matching GDACS alert'} bodyClassName="px-6 pb-3">
            <div className="divide-y divide-separator">
              <Row label="Alert level">{orNA(event.gdacs_alert_level)}</Row>
              <Row label="Alert score">{orNA(event.gdacs_alert_score)}</Row>
              <Row label="Population exposure">{event.population_exposure ? formatNumber(event.population_exposure) : 'Not available'}</Row>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function EventDetailPage({ id }) {
  const [event, setEvent] = useState(null)
  const [status, setStatus] = useState('loading') // loading | ready | notfound | error
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    api.get(`/api/events/${encodeURIComponent(id)}`)
      .then((response) => {
        if (!active) return
        setEvent(response.data)
        setStatus('ready')
      })
      .catch((error) => {
        if (!active) return
        console.error('Error fetching event detail:', error)
        setStatus(error.response?.status === 404 ? 'notfound' : 'error')
      })
    return () => { active = false }
  }, [id, attempt])

  if (status === 'loading') {
    return <StatusView loader={<GlobeLoader />} title="Loading event" message="Fetching the latest report for this event" />
  }
  if (status === 'notfound') {
    return (
      <StatusView icon={SearchX} title="Event not found" message="This event isn't in the current data. It may have closed or never existed.">
        <ButtonLink to="/">Back to the map</ButtonLink>
      </StatusView>
    )
  }
  if (status === 'error') {
    return (
      <StatusView icon={WifiOff} title="Couldn't load this event" message="The data service didn't respond. Check your connection and try again.">
        <Button onClick={() => { setStatus('loading'); setAttempt((n) => n + 1) }}>Try again</Button>
        <ButtonLink variant="secondary" to="/">Back to the map</ButtonLink>
      </StatusView>
    )
  }
  return <EventView event={event} />
}

// Keyed by id so moving between events starts from a fresh loading state.
const EventDetail = () => {
  const { id } = useParams()
  return <EventDetailPage key={id} id={id} />
}

export default EventDetail

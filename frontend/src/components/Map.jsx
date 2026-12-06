import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MapContainer, Marker, Popup, ZoomControl, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import Supercluster from 'supercluster'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight, ChevronUp, Inbox, Info, Search, WifiOff, X } from 'lucide-react'
import api from '../api/client'
import { categoryIcon, countByCategory } from '../lib/categories'
import { formatDate, toDate } from '../lib/format'
import { Button, CategoryTile, GlobeLoader, StatusView } from './ui'
import WorldLayer from './WorldLayer'

const FOCUS_ZOOM = 7 // clusters break apart above CLUSTER_MAX_ZOOM, so a focused event is always a single pin
const CLUSTER_MAX_ZOOM = 6

// ---------- Marker icons (cached: Leaflet compares icons by identity) ----------
const iconCache = {}
function pinIcon(category, selected) {
  const key = `${category}|${selected}`
  if (!iconCache[key]) {
    const Glyph = categoryIcon(category)
    const svg = renderToStaticMarkup(<Glyph size={14} strokeWidth={2.25} />)
    iconCache[key] = L.divIcon({
      className: 'dig-icon',
      html: `<div class="dig-pin${selected ? ' is-selected' : ''}">${svg}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      popupAnchor: [0, -16],
    })
  }
  return iconCache[key]
}

function clusterIcon(count) {
  const size = count < 10 ? 34 : count < 50 ? 40 : 46
  return L.divIcon({ className: 'dig-icon', html: `<div class="dig-cluster">${count}</div>`, iconSize: [size, size] })
}

function viewOf(map) {
  const b = map.getBounds()
  let west = b.getWest()
  let east = b.getEast()
  if (east - west >= 360) { west = -180; east = 180 }
  return {
    bbox: [Math.max(-180, west), Math.max(-85, b.getSouth()), Math.min(180, east), Math.min(85, b.getNorth())],
    zoom: Math.round(map.getZoom()),
  }
}

// ---------- Map layers ----------
function EventCallout({ event }) {
  return (
    <div className="p-4">
      <div className="flex items-start gap-3">
        <h3 className="flex-1 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink">{event.title}</h3>
        <Link to={`/events/${event.id}`} title="Event details" aria-label={`Details for ${event.title}`}
          className="group -mr-1 -mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft transition hover:bg-accent">
          <Info size={16} strokeWidth={2.1} className="text-accent transition group-hover:text-white" />
        </Link>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-separator pt-3">
        <span className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-fill pl-2 pr-3 text-[12.5px] font-medium text-ink">
          {React.createElement(categoryIcon(event.category), { size: 14, strokeWidth: 2 })}
          {event.category}
        </span>
        <span className="whitespace-nowrap text-[12.5px] text-secondary">Updated {formatDate(event.last_updated)}</span>
      </div>
    </div>
  )
}

function ClusterLayer({ events, selectedId, onOpen, onClose, markerRefs, pendingOpenRef }) {
  const map = useMap()
  const [view, setView] = useState(() => viewOf(map))
  useMapEvents({ moveend: () => setView(viewOf(map)) })

  const index = useMemo(() => {
    const sc = new Supercluster({ radius: 64, maxZoom: CLUSTER_MAX_ZOOM, minPoints: 2 })
    sc.load(events.map((e) => ({ type: 'Feature', properties: { event: e }, geometry: { type: 'Point', coordinates: [e.lon, e.lat] } })))
    return sc
  }, [events])
  const features = useMemo(() => index.getClusters(view.bbox, view.zoom), [index, view])

  // Open the callout a list pick asked for, as soon as its pin is rendered (not clustered)
  useEffect(() => {
    const id = pendingOpenRef.current
    if (!id || !markerRefs.current[id]) return
    // Let Leaflet finish the move before showing the callout, or it can stay transparent
    const timer = setTimeout(() => {
      if (pendingOpenRef.current !== id) return
      markerRefs.current[id]?.openPopup()
      pendingOpenRef.current = null
    }, 80)
    return () => clearTimeout(timer)
  }, [features, markerRefs, pendingOpenRef])

  return features.map((f) => {
    const [lon, lat] = f.geometry.coordinates
    if (f.properties.cluster) {
      const zoomIn = () => map.flyTo([lat, lon], Math.min(index.getClusterExpansionZoom(f.id), CLUSTER_MAX_ZOOM + 1), { duration: 0.6 })
      return (
        <Marker key={`cluster-${f.id}`} position={[lat, lon]} icon={clusterIcon(f.properties.point_count)}
          title={`${f.properties.point_count} events, click to zoom in`} eventHandlers={{ click: zoomIn }} />
      )
    }
    const event = f.properties.event
    return (
      <Marker key={event.id} position={[lat, lon]} icon={pinIcon(event.category, event.id === selectedId)} title={event.title}
        ref={(m) => { if (m) markerRefs.current[event.id] = m; else delete markerRefs.current[event.id] }}
        eventHandlers={{ popupopen: () => onOpen(event.id), popupclose: () => onClose(event.id) }}>
        <Popup className="dig-popup" autoPanPaddingTopLeft={window.innerWidth >= 768 ? [420, 80] : [24, 80]} autoPanPaddingBottomRight={[60, 60]}>
          <EventCallout event={event} />
        </Popup>
      </Marker>
    )
  })
}

// Flies to an event chosen in the list (or named in ?event=) and opens its callout.
function FocusController({ focus, markerRefs, pendingOpenRef }) {
  const map = useMap()
  useEffect(() => {
    if (!focus) return
    const { id, lat, lon } = focus.event
    // ClusterLayer opens the callout once the pin is on the map; this is the fallback
    // for when the map does not need to move.
    pendingOpenRef.current = id
    const open = () => setTimeout(() => {
      if (pendingOpenRef.current === id && markerRefs.current[id]) {
        markerRefs.current[id].openPopup()
        pendingOpenRef.current = null
      }
    }, 300)
    map.once('moveend', open)
    // Storms are far apart and over open ocean, so a wider view keeps the coastlines in sight
    const zoom = focus.event.category === 'Wildfires' ? FOCUS_ZOOM : 4
    map.flyTo([lat, lon], Math.max(map.getZoom(), zoom), { duration: 0.9 })
    return () => map.off('moveend', open)
  }, [focus, map, markerRefs, pendingOpenRef])
  return null
}

// Escape closes the open callout, as clicking the map does.
function CloseOnEscape() {
  const map = useMap()
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') map.closePopup() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [map])
  return null
}

// On first load, frames all events in the part of the map the sidebar does not cover.
function FitToEvents({ events, skip }) {
  const map = useMap()
  const done = useRef(false)
  useEffect(() => {
    if (done.current || skip || events.length === 0) return
    done.current = true
    if (window.innerWidth >= 768) {
      map.fitBounds(L.latLngBounds(events.map((e) => [e.lat, e.lon])), {
        paddingTopLeft: [470, 80], paddingBottomRight: [70, 60], maxZoom: 5,
      })
    } else {
      // A phone cannot show the whole world legibly: centre on where most events are
      const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
      map.setView([median(events.map((e) => e.lat)), median(events.map((e) => e.lon))], 3)
    }
  }, [events, skip, map])
  return null
}

// ---------- Side panel ----------
function SkeletonRows() {
  return (
    <div className="space-y-1 px-2" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-2.5">
          <div className="skeleton h-9 w-9 rounded-[10px]" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-3 rounded-full" style={{ width: `${80 - (i % 3) * 15}%` }} />
            <div className="skeleton h-2.5 w-1/3 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

function PanelBody({ status, events, visible, counts, hidden, toggleCategory, query, setQuery, selectedId, onPick, clearFilters }) {
  const categories = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
  return (
    <>
      <div className="px-4">
        <label className="relative block">
          <span className="sr-only">Search events</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-tertiary" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search events" disabled={status !== 'ready'}
            className="h-9 w-full rounded-control bg-fill pl-9 pr-8 text-[14px] text-ink outline-none transition placeholder:text-tertiary focus:bg-white focus:ring-2 focus:ring-accent/40 disabled:opacity-60" />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full bg-tertiary/60 text-white hover:bg-tertiary">
              <X size={12} strokeWidth={3} />
            </button>
          )}
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 px-4">
        {status === 'loading' && [96, 120].map((w) => <div key={w} className="skeleton h-8 rounded-full" style={{ width: w }} />)}
        {categories.map((c) => {
          const on = !hidden.has(c)
          const Icon = categoryIcon(c)
          return (
            <button key={c} type="button" aria-pressed={on} onClick={() => toggleCategory(c)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border pl-2.5 pr-3 text-[13px] font-medium transition ${on ? 'border-ink bg-ink text-white' : 'border-separator bg-white text-secondary hover:text-ink'}`}>
              <Icon size={14} strokeWidth={2} />
              {c}
              <span className={`tabular-nums ${on ? 'text-white/60' : 'text-tertiary'}`}>{counts[c]}</span>
            </button>
          )
        })}
      </div>

      <div className="mx-4 mt-4 border-t border-separator" />

      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        {status === 'loading' && <SkeletonRows />}
        {status === 'ready' && visible.length === 0 && events.length > 0 && (
          <div className="px-6 py-10 text-center">
            <p className="text-[15px] font-medium text-ink">No matching events</p>
            <p className="mt-1 text-[13px] text-secondary">Try another search or category.</p>
            <Button variant="secondary" className="mt-4" onClick={clearFilters}>Clear filters</Button>
          </div>
        )}
        <ul className="space-y-0.5 px-2">
          {visible.map((e) => {
            const selected = e.id === selectedId
            return (
              <li key={e.id}>
                <button type="button" onClick={() => onPick(e)}
                  className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition ${selected ? 'bg-accent-soft' : 'hover:bg-black/[0.035]'}`}>
                  <CategoryTile category={e.category} size={36} selected={selected} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-ink">{e.title}</span>
                    <span className="block truncate text-[12.5px] text-secondary">{e.category} · {formatDate(e.last_updated)}</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-tertiary" />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </>
  )
}

// ---------- Page ----------
const Map = () => {
  const [params, setParams] = useSearchParams()
  const [events, setEvents] = useState([])
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [query, setQuery] = useState('')
  const [hidden, setHidden] = useState(() => new Set())
  const [selectedId, setSelectedId] = useState(null)
  const [focus, setFocus] = useState(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const markerRefs = useRef({})
  const pendingOpenRef = useRef(null)
  // Read once: the param is dropped when its callout closes, and that must not refetch
  const [requestedId] = useState(() => params.get('event'))

  const fetchEvents = useCallback(() => {
    api.get('/api/events')
      .then((response) => {
        const fetched = (response.data.events || []).filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon))
        fetched.sort((a, b) => (toDate(b.last_updated) || 0) - (toDate(a.last_updated) || 0))
        setEvents(fetched)
        setStatus('ready')
        const requested = requestedId && fetched.find((e) => e.id === requestedId)
        if (requested) setFocus({ event: requested })
      })
      .catch((error) => {
        console.error('Error fetching events:', error)
        setStatus('error')
      })
  }, [requestedId])

  useEffect(() => { fetchEvents() }, [fetchEvents])

  const retry = () => { setStatus('loading'); fetchEvents() }
  const counts = useMemo(() => countByCategory(events), [events])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter((e) => !hidden.has(e.category) && (!q || e.title.toLowerCase().includes(q)))
  }, [events, hidden, query])

  const toggleCategory = (c) => setHidden((prev) => {
    const next = new Set(prev)
    if (next.has(c)) next.delete(c)
    else next.add(c)
    return next
  })
  const clearFilters = () => { setHidden(new Set()); setQuery('') }
  const pick = (e) => { setSheetOpen(false); setFocus({ event: e }) }
  // ?event= only names the callout opened on load: drop it once that callout closes or
  // another opens (a pin unmounted mid-flight never fires popupclose), so reloads are not stale
  const dropEventParam = () => {
    const next = new URLSearchParams(params)
    next.delete('event')
    setParams(next, { replace: true })
  }
  const onOpen = (id) => {
    setSelectedId(id)
    if (params.has('event') && params.get('event') !== id) dropEventParam()
  }
  const onClose = (id) => {
    setSelectedId((current) => (current === id ? null : current))
    if (params.has('event')) dropEventParam()
  }

  const panel = { status, events, visible, counts, hidden, toggleCategory, query, setQuery, selectedId, onPick: pick, clearFilters }
  const categoryCount = Object.keys(counts).length

  return (
    <div className="relative h-[calc(100dvh-3.5rem)] w-full overflow-hidden">
      <MapContainer center={[24, -20]} zoom={2} zoomSnap={0.25} minZoom={1.5} maxZoom={9} zoomControl={false}
        attributionControl={false} preferCanvas className="h-full w-full">
        <WorldLayer />
        {window.innerWidth >= 768 && <ZoomControl position="bottomright" />}
        {status === 'ready' && (
          <ClusterLayer events={visible} selectedId={selectedId} onOpen={onOpen} onClose={onClose} markerRefs={markerRefs} pendingOpenRef={pendingOpenRef} />
        )}
        <FitToEvents events={events} skip={Boolean(requestedId)} />
        <CloseOnEscape />
        <FocusController focus={focus} markerRefs={markerRefs} pendingOpenRef={pendingOpenRef} />
      </MapContainer>

      {/* Desktop: floating sidebar */}
      <aside aria-label="Events" className="absolute bottom-4 left-4 top-4 z-[1000] hidden w-[368px] animate-rise flex-col overflow-hidden rounded-card border border-white/60 bg-white/85 shadow-float backdrop-blur-2xl backdrop-saturate-150 md:flex">
        <header className="px-5 pb-3 pt-5">
          <h1 className="text-[22px] font-semibold tracking-title text-ink">Events</h1>
          <p className="mt-0.5 text-[13px] text-secondary">
            {status === 'ready' ? `${events.length} listed · ${categoryCount} ${categoryCount === 1 ? 'category' : 'categories'}` : status === 'error' ? 'Unavailable' : 'Loading'}
          </p>
        </header>
        <PanelBody {...panel} />
        <footer className="border-t border-separator px-5 py-2.5 text-[11.5px] text-tertiary">Data: NASA EONET · GDACS · Map: Natural Earth</footer>
      </aside>

      {/* Mobile: bottom sheet */}
      <aside aria-label="Events" className="absolute inset-x-2 bottom-2 z-[1000] flex max-h-[72dvh] flex-col overflow-hidden rounded-card bg-white/90 shadow-float backdrop-blur-2xl md:hidden">
        <button type="button" onClick={() => setSheetOpen((o) => !o)} aria-expanded={sheetOpen}
          className="flex w-full flex-col items-center px-5 pb-3 pt-2">
          <span className="h-1 w-9 rounded-full bg-black/15" />
          <span className="mt-2 flex w-full items-center justify-between">
            <span className="text-[17px] font-semibold tracking-title text-ink">
              {status === 'ready' ? `${visible.length} ${visible.length === 1 ? 'event' : 'events'}` : status === 'error' ? 'Events unavailable' : 'Loading events'}
            </span>
            <ChevronUp size={20} className={`text-secondary transition-transform ${sheetOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>
        {sheetOpen && <div className="flex min-h-0 flex-1 flex-col pb-2"><PanelBody {...panel} /></div>}
      </aside>

      {/* Map-area states */}
      {status !== 'ready' || events.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 z-[1050] grid place-items-center md:left-[400px]">
          <div className="pointer-events-auto mx-4 rounded-card bg-white/85 shadow-float backdrop-blur-2xl">
            {status === 'loading' && (
              <StatusView loader={<GlobeLoader />} title="Loading events" message="Fetching the open hazard events" className="px-10 py-8" />
            )}
            {status === 'error' && (
              <StatusView icon={WifiOff} title="Couldn't load events" message="The data service didn't respond. Check your connection and try again." className="px-10 py-8">
                <Button onClick={retry}>Try again</Button>
              </StatusView>
            )}
            {status === 'ready' && events.length === 0 && (
              <StatusView icon={Inbox} title="No events right now" message="No open hazard events are listed at the moment." className="px-10 py-8" />
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default Map

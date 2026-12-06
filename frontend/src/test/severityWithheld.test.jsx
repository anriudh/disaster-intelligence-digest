// The API withholds severity (backend routes.py, SEVERITY_STATUS), so no page may show it.
// The pages' loading, error and empty states are checked here too.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import api from '../api/client'
import Map from '../components/Map'
import EventDetail from '../components/EventDetail'
import TrendPanel from '../components/TrendPanel'

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))

// Leaflet needs a real layout engine; render markers and popups as plain markup instead.
const fakeMap = {
  getBounds: () => ({ getWest: () => -180, getEast: () => 180, getSouth: () => -85, getNorth: () => 85 }),
  getZoom: () => 2,
  flyTo: () => {},
  once: () => {},
  off: () => {},
  fitBounds: () => {},
  setView: () => {},
  invalidateSize: () => {},
  getContainer: () => document.createElement('div'),
}
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div>{children}</div>,
  Marker: ({ children }) => <div data-testid="marker">{children}</div>,
  Popup: ({ children }) => <div>{children}</div>,
  GeoJSON: () => null,
  ZoomControl: () => null,
  useMap: () => fakeMap,
  useMapEvents: () => fakeMap,
}))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

const WITHHELD = 'withheld_unvalidated_model'
const STORM = {
  id: 'EONET_1', title: 'Storm One', category: 'Severe Storms', lat: 10, lon: 20,
  last_updated: '2026-12-01T00:00:00Z', severity_status: WITHHELD,
}

// Answers each API path from a table; a path with no entry fails like a network error.
function serve(routes) {
  vi.mocked(api.get).mockImplementation((url) => (
    url in routes ? Promise.resolve({ data: routes[url] }) : Promise.reject(new Error(`no route for ${url}`))
  ))
}

function renderDetail(id = 'EONET_1') {
  return render(
    <MemoryRouter initialEntries={[`/events/${id}`]}>
      <Routes><Route path="/events/:id" element={<EventDetail />} /></Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.mocked(api.get).mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('Map', () => {
  it('shows each event without a severity rating', async () => {
    serve({ '/api/events': { events: [STORM] } })
    render(<MemoryRouter><Map /></MemoryRouter>)

    expect((await screen.findAllByText('Storm One')).length).toBeGreaterThan(0)
    expect(screen.getAllByTestId('marker')).toHaveLength(1)
    expect(screen.queryByText(/severity/i)).not.toBeInTheDocument()
  })

  it('offers a retry when the data service is down', async () => {
    serve({})
    render(<MemoryRouter><Map /></MemoryRouter>)

    expect(await screen.findByText("Couldn't load events")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('says so when no events are listed', async () => {
    serve({ '/api/events': { events: [] } })
    render(<MemoryRouter><Map /></MemoryRouter>)

    expect(await screen.findByText('No events right now')).toBeInTheDocument()
    expect(screen.queryAllByTestId('marker')).toHaveLength(0)
  })
})

describe('EventDetail', () => {
  it('shows the digest and the withheld note, and no rating or SHAP chart', async () => {
    serve({
      '/api/events/EONET_1': {
        ...STORM,
        source_count: 2,
        keyphrases: [['heavy rain', 0.5]],
        gemini_digest: { what_happened: 'A storm formed.', where: 'Pacific', agency_response: 'None', outlook: 'Weakening' },
      },
    })
    renderDetail()

    expect(await screen.findByText('Storm One')).toBeInTheDocument()
    expect(screen.getByText('A storm formed.')).toBeInTheDocument()
    expect(screen.getByText('Severity rating withheld')).toBeInTheDocument()
    expect(screen.queryByText(/Severity:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Severity Rationale/)).not.toBeInTheDocument()
    expect(screen.queryByText(/SHAP/)).not.toBeInTheDocument()
  })

  it('shows "Event not found" for an unknown id', async () => {
    vi.mocked(api.get).mockRejectedValue({ response: { status: 404 } })
    renderDetail('nope')

    expect(await screen.findByText('Event not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the map' })).toHaveAttribute('href', '/')
  })

  it('tells a network failure apart from a missing event', async () => {
    serve({})
    renderDetail()

    expect(await screen.findByText("Couldn't load this event")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('TrendPanel', () => {
  it('renders category counts from a response without severity trends', async () => {
    serve({
      '/api/trends': {
        category_trends: [
          { category: 'Wildfires', count: 3 },
          { category: 'Severe Storms', count: 5 },
        ],
        severity_status: WITHHELD,
      },
      '/api/events': { events: [STORM] },
    })
    render(<MemoryRouter><TrendPanel /></MemoryRouter>)

    expect(await screen.findByText('Events tracked')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    expect(screen.getAllByText('Severe Storms').length).toBeGreaterThan(0)
    expect(screen.queryByText(/severity/i)).not.toBeInTheDocument()
  })

  it('replaces the charts with a message when nothing is listed', async () => {
    serve({ '/api/trends': { category_trends: [] }, '/api/events': { events: [] } })
    render(<MemoryRouter><TrendPanel /></MemoryRouter>)

    expect(await screen.findByText('No events to analyse')).toBeInTheDocument()
    expect(screen.queryByText('Update activity')).not.toBeInTheDocument()
  })

  it('offers a retry when the data service is down', async () => {
    serve({})
    render(<MemoryRouter><TrendPanel /></MemoryRouter>)

    expect(await screen.findByText("Couldn't load analytics")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

// The API withholds severity (backend routes.py, SEVERITY_STATUS), so no page may show it.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import api from '../api/client'
import Map from '../components/Map'
import EventDetail from '../components/EventDetail'
import TrendPanel from '../components/TrendPanel'

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))

// Leaflet needs a real layout engine; render the popups as plain markup instead.
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div>{children}</div>,
  TileLayer: () => null,
  Marker: ({ children }) => <div data-testid="marker">{children}</div>,
  Popup: ({ children }) => <div>{children}</div>,
  useMap: () => ({}),
}))

const WITHHELD = 'withheld_unvalidated_model'

beforeEach(() => vi.mocked(api.get).mockReset())

describe('Map', () => {
  it('shows each event without a severity rating', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        events: [
          { id: 'EONET_1', title: 'Storm One', category: 'Severe Storms', lat: 10, lon: 20, severity_status: WITHHELD },
        ],
      },
    })
    render(<MemoryRouter><Map /></MemoryRouter>)

    expect(await screen.findByText('Storm One')).toBeInTheDocument()
    expect(screen.getAllByTestId('marker')).toHaveLength(1)
    expect(screen.queryByText(/severity/i)).not.toBeInTheDocument()
  })
})

describe('EventDetail', () => {
  it('shows the digest and the withheld note, and no rating or SHAP chart', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        id: 'EONET_1',
        title: 'Storm One',
        category: 'Severe Storms',
        last_updated: '2026-12-01T00:00:00Z',
        source_count: 2,
        severity_status: WITHHELD,
        keyphrases: [['heavy rain', 0.5]],
        gemini_digest: { what_happened: 'A storm formed.', where: 'Pacific', agency_response: 'None', outlook: 'Weakening' },
      },
    })
    render(
      <MemoryRouter initialEntries={['/events/EONET_1']}>
        <Routes><Route path="/events/:id" element={<EventDetail />} /></Routes>
      </MemoryRouter>
    )

    expect(await screen.findByText('Storm One')).toBeInTheDocument()
    expect(screen.getByText('A storm formed.')).toBeInTheDocument()
    expect(screen.getByText('Severity rating withheld')).toBeInTheDocument()
    expect(screen.queryByText(/Severity:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Severity Rationale/)).not.toBeInTheDocument()
    expect(screen.queryByText(/SHAP/)).not.toBeInTheDocument()
  })
})

describe('TrendPanel', () => {
  it('renders category counts from a response without severity trends', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        category_trends: [
          { category: 'Wildfires', count: 3 },
          { category: 'Severe Storms', count: 5 },
        ],
        severity_status: WITHHELD,
      },
    })
    render(<MemoryRouter><TrendPanel /></MemoryRouter>)

    expect(await screen.findByText('Events Tracked')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    expect(screen.getByText('Severe Storms')).toBeInTheDocument()
    expect(screen.queryByText(/severity/i)).not.toBeInTheDocument()
  })
})

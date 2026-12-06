import React from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import { Compass } from 'lucide-react'
import Map from './components/Map'
import EventDetail from './components/EventDetail'
import TrendPanel from './components/TrendPanel'
import TopBar from './components/TopBar'
import { ButtonLink, StatusView } from './components/ui'

function NotFound() {
  return (
    <StatusView icon={Compass} title="Page not found" message="This page doesn't exist. The map lists every event we track.">
      <ButtonLink to="/">Go to the map</ButtonLink>
    </StatusView>
  )
}

function App() {
  return (
    <Router>
      <div className="flex min-h-dvh flex-col">
        <TopBar />
        <main className="flex-1">
          <Routes>
            <Route path="/" element={<Map />} />
            <Route path="/events/:id" element={<EventDetail />} />
            <Route path="/trends" element={<TrendPanel />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </Router>
  )
}

export default App

import React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChartColumn, Map as MapIcon } from 'lucide-react'

const TABS = [
  { to: '/', label: 'Map', icon: MapIcon, active: (path) => path === '/' || path.startsWith('/events/') },
  { to: '/trends', label: 'Analytics', icon: ChartColumn, active: (path) => path.startsWith('/trends') },
]

// Set at build time for the static deployment, e.g. "Snapshot · 6 Dec 2026"
const SNAPSHOT_LABEL = import.meta.env.VITE_SNAPSHOT_LABEL

export function LogoMark({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#1d1d1f" />
      <circle cx="15" cy="17" r="7" fill="none" stroke="#fff" strokeWidth="2.2" />
      <circle cx="15" cy="17" r="2.2" fill="#fff" />
      <circle cx="23.5" cy="8.5" r="2.6" fill="#0a84ff" />
    </svg>
  )
}

function SegmentedNav() {
  const { pathname } = useLocation()
  const index = TABS.findIndex((t) => t.active(pathname))

  return (
    <nav aria-label="Main" className="relative grid grid-cols-2 rounded-[11px] bg-fill p-[3px]">
      {index >= 0 && (
        <span aria-hidden="true"
          className="absolute bottom-[3px] left-[3px] top-[3px] w-[calc(50%-3px)] rounded-[8px] bg-white shadow-thumb transition-transform duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
          style={{ transform: `translateX(${index * 100}%)` }} />
      )}
      {TABS.map((tab, i) => {
        const Icon = tab.icon
        const active = i === index
        return (
          <Link key={tab.to} to={tab.to} aria-current={active ? 'page' : undefined}
            className={`relative z-10 inline-flex h-8 w-[104px] items-center justify-center gap-1.5 rounded-[8px] text-[13px] font-medium transition-colors sm:w-[120px] ${active ? 'text-ink' : 'text-secondary hover:text-ink'}`}>
            <Icon size={15} strokeWidth={2} />
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}

export default function TopBar() {
  return (
    <header className="sticky top-0 z-[1100] h-14 border-b border-separator bg-white/75 backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto grid h-full max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 sm:px-5">
        <Link to="/" className="flex items-center gap-2.5 justify-self-start" aria-label="Disaster Intelligence Digest, home">
          <LogoMark />
          <span className="hidden text-[15px] font-semibold tracking-[-0.015em] text-ink lg:block">Disaster Intelligence Digest</span>
        </Link>
        <SegmentedNav />
        <div className="justify-self-end">
          {SNAPSHOT_LABEL && (
            <span title="This deployment serves a frozen copy of the data" className="hidden h-7 items-center gap-2 rounded-full bg-fill px-3 text-[12px] font-medium text-secondary md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-tertiary" />
              {SNAPSHOT_LABEL}
            </span>
          )}
        </div>
      </div>
    </header>
  )
}

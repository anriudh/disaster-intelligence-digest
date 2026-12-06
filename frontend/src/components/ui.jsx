import React from 'react'
import { Link } from 'react-router-dom'
import { categoryIcon } from '../lib/categories'

// A wireframe globe whose meridians sweep around it: the loading mark for map data.
export function GlobeLoader({ size = 56 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.6"
      className="text-accent" aria-hidden="true">
      <circle cx="32" cy="32" r="26" />
      <path d="M6 32h52M9.5 19h45M9.5 45h45" opacity="0.35" />
      {[0, -0.8, -1.6, -2.4].map(delay => (
        <ellipse key={delay} className="globe-meridian" cx="32" cy="32" rx="26" ry="26" style={{ animationDelay: `${delay}s` }} />
      ))}
    </svg>
  )
}

// Bars that rise and fall in turn: the loading mark for analytics.
export function ChartLoader({ size = 56 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {[12, 23, 34, 45].map((x, i) => (
        <rect key={x} className="chart-bar" x={x} y="14" width="7" height="36" rx="2.5" fill="#0071e3"
          style={{ animationDelay: `${-i * 0.22}s`, opacity: 0.55 + i * 0.15 }} />
      ))}
      <path d="M8 52h48" stroke="#1d1d1f" strokeOpacity="0.25" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

// Centred state for loading, errors and empty results.
export function StatusView({ icon: Icon, loader, title, message, children, className = 'min-h-[calc(100dvh-3.5rem)]' }) {
  return (
    <div role={loader ? 'status' : undefined} aria-live="polite"
      className={`flex flex-col items-center justify-center px-6 py-12 text-center animate-fade ${className}`}>
      {loader || (Icon && (
        <span className="grid h-14 w-14 place-items-center rounded-full bg-fill text-secondary">
          <Icon size={26} strokeWidth={1.75} />
        </span>
      ))}
      <h2 className="mt-5 text-[19px] font-semibold tracking-title text-ink">{title}</h2>
      {message && <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-secondary">{message}</p>}
      {children && <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{children}</div>}
    </div>
  )
}

const BUTTON = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-[14px] font-medium transition active:scale-[0.98]'
const VARIANTS = {
  primary: 'bg-accent text-white hover:bg-accent-hover',
  secondary: 'bg-fill text-ink hover:bg-[rgba(118,118,128,0.2)]',
  plain: 'bg-white text-accent shadow-card hover:bg-white/80',
}

export function Button({ variant = 'primary', className = '', ...props }) {
  return <button type="button" className={`${BUTTON} ${VARIANTS[variant]} ${className}`} {...props} />
}

export function ButtonLink({ variant = 'primary', className = '', ...props }) {
  return <Link className={`${BUTTON} ${VARIANTS[variant]} ${className}`} {...props} />
}

export function Card({ title, subtitle, children, className = '', bodyClassName = 'px-6 pb-6' }) {
  return (
    <section className={`rounded-card bg-white shadow-card ${className}`}>
      {title && (
        <header className="px-6 pb-4 pt-5">
          <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-secondary">{subtitle}</p>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

// iOS grouped-list row: label on the left, value on the right.
export function Row({ label, children, mono = false }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 text-[14px]">
      <span className="text-secondary">{label}</span>
      <span className={`text-right font-medium text-ink ${mono ? 'font-mono text-[13px]' : ''}`}>{children}</span>
    </div>
  )
}

export function CategoryTile({ category, size = 40, selected = false }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-[28%] transition-colors ${selected ? 'bg-ink text-white' : 'bg-fill text-ink'}`}
      style={{ width: size, height: size }}>
      {React.createElement(categoryIcon(category), { size: Math.round(size * 0.46), strokeWidth: 2 })}
    </span>
  )
}

export function Chip({ icon: Icon, children, className = '' }) {
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 rounded-full bg-fill px-3 text-[12.5px] font-medium text-ink ${className}`}>
      {Icon && <Icon size={13} strokeWidth={2} className="text-secondary" />}
      {children}
    </span>
  )
}

import React, { useEffect, useState } from 'react'
import { GeoJSON } from 'react-leaflet'
import { feature, mesh } from 'topojson-client'

// A self-contained vector basemap: Natural Earth land and country borders (world-atlas)
// plus US state lines (us-atlas). No tile server or API key, so it cannot rate-limit or
// break during a demo. Loaded once, as separate chunks, on the first map that needs it.
let basemap
function loadBasemap() {
  basemap ??= Promise.all([
    import('world-atlas/countries-50m.json'),
    import('us-atlas/states-10m.json'),
  ]).then(([{ default: world }, { default: us }]) => ({
    land: unwrap(feature(world, world.objects.land)),
    borders: unwrap(mesh(world, world.objects.countries, (a, b) => a !== b)),
    states: mesh(us, us.objects.states, (a, b) => a !== b),
  }))
  return basemap
}

// Shapes that cross the 180° meridian (Russia, Fiji) jump from +180 to -180, which a flat
// map draws as a line across the whole world. Keep each ring's longitudes continuous instead.
function unwrapLine(points) {
  let offset = 0
  return points.map(([lon, lat], i) => {
    if (i > 0) {
      const prev = points[i - 1][0] + offset
      if (lon + offset - prev > 180) offset -= 360
      else if (lon + offset - prev < -180) offset += 360
    }
    return [lon + offset, lat]
  })
}

function unwrap(geo) {
  if (geo.type === 'FeatureCollection') return { ...geo, features: geo.features.map(unwrap) }
  if (geo.type === 'Feature') return { ...geo, geometry: unwrap(geo.geometry) }
  if (geo.type === 'GeometryCollection') return { ...geo, geometries: geo.geometries.map(unwrap) }
  if (geo.type === 'Polygon' || geo.type === 'MultiLineString') return { ...geo, coordinates: geo.coordinates.map(unwrapLine) }
  if (geo.type === 'MultiPolygon') return { ...geo, coordinates: geo.coordinates.map((poly) => poly.map(unwrapLine)) }
  if (geo.type === 'LineString') return { ...geo, coordinates: unwrapLine(geo.coordinates) }
  return geo
}

const LAND = { stroke: true, color: '#c3c8cf', weight: 0.8, fillColor: '#fbfbfa', fillOpacity: 1 }
const STATES = { color: '#d6dae0', weight: 0.7, fill: false }
const BORDERS = { color: '#c3c8cf', weight: 0.8, fill: false }

export default function WorldLayer() {
  const [layers, setLayers] = useState(null)

  useEffect(() => {
    let active = true
    loadBasemap().then((l) => { if (active) setLayers(l) })
    return () => { active = false }
  }, [])

  if (!layers) return null
  return (
    <>
      <GeoJSON data={layers.land} style={LAND} interactive={false} />
      <GeoJSON data={layers.states} style={STATES} interactive={false} />
      <GeoJSON data={layers.borders} style={BORDERS} interactive={false} />
    </>
  )
}

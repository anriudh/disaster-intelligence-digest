import { Activity, CircleDot, CloudLightning, Flame, Mountain, Waves } from 'lucide-react'

// The EONET categories the pipeline ingests (backend/app/pipeline/ingest.py, CATEGORY_MAP).
// Markers stay monochrome: colour is not used, so nothing reads as a severity level.
export const CATEGORIES = {
  'Wildfires': { icon: Flame },
  'Severe Storms': { icon: CloudLightning },
  'Volcanoes': { icon: Mountain },
  'Floods': { icon: Waves },
  'Earthquakes': { icon: Activity },
}

export const TRACKED_CATEGORIES = Object.keys(CATEGORIES)

export const categoryIcon = (category) => CATEGORIES[category]?.icon || CircleDot

export function countByCategory(events) {
  const counts = {}
  for (const e of events) counts[e.category] = (counts[e.category] || 0) + 1
  return counts
}

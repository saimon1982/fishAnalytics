import type { SolunarSnapshot, SolunarPeriod, TideLevel } from '@/types/domain'

const RAD = Math.PI / 180

// Reference: Jean Meeus, "Astronomical Algorithms", 2nd ed.
// Simplified low-precision routines — accurate to a few minutes for moonrise/moonset,
// which is more than sufficient for solunar tables.

function toJulian(date: Date): number {
  return date.getTime() / 86400000 - 0.5 + 2440588
}

function toDays(date: Date): number {
  return toJulian(date) - 2451545 // J2000
}

// --- Sun position ---
function solarMeanAnomaly(d: number): number {
  return RAD * (357.5291 + 0.98560028 * d)
}

function eclipticLongitude(M: number): number {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M))
  const P = RAD * 102.9372
  return M + C + P + Math.PI
}

function sunCoords(d: number): { dec: number; ra: number } {
  const M = solarMeanAnomaly(d)
  const L = eclipticLongitude(M)
  const e = RAD * 23.4397
  return {
    dec: Math.asin(Math.sin(e) * Math.sin(L)),
    ra: Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L)),
  }
}

// --- Moon position ---
function moonCoords(d: number): { ra: number; dec: number; dist: number } {
  const L = RAD * (218.316 + 13.176396 * d)
  const M = RAD * (134.963 + 13.064993 * d)
  const F = RAD * (93.272 + 13.229350 * d)
  const l = L + RAD * 6.289 * Math.sin(M)
  const b = RAD * 5.128 * Math.sin(F)
  const dt = 385001 - 20905 * Math.cos(M)
  const e = RAD * 23.4397
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l))
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l))
  return { ra, dec, dist: dt }
}

function siderealTime(d: number, lw: number): number {
  return RAD * (280.16 + 360.9856235 * d) - lw
}

function altitude(H: number, phi: number, dec: number): number {
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H))
}

function moonAltitude(date: Date, lat: number, lng: number): number {
  const d = toDays(date)
  const c = moonCoords(d)
  const H = siderealTime(d, RAD * -lng) - c.ra
  return altitude(H, RAD * lat, c.dec)
}

/**
 * Compute moon rise/transit/set times for a given calendar day at the given location.
 * Uses hour-by-hour altitude interpolation (SunCalc-style).
 * Returns null for events that don't happen on the day (polar regions or edge dates).
 */
export function getMoonTimes(date: Date, lat: number, lng: number): {
  moonrise: Date | null
  moonset: Date | null
  transit: Date | null
  antitransit: Date | null
} {
  const t = new Date(date)
  t.setUTCHours(0, 0, 0, 0)

  const hc = 0.133 * RAD // moon's mean apparent radius + refraction
  const h0 = moonAltitude(t, lat, lng) - hc

  let moonrise: Date | null = null
  let moonset: Date | null = null
  let transit: Date | null = null
  let antitransit: Date | null = null
  let prevH = h0

  // Sample hourly through the day; interpolate crossings & extrema.
  for (let hour = 1; hour <= 24; hour++) {
    const t1 = new Date(t.getTime() + hour * 3600 * 1000)
    const t2 = new Date(t.getTime() + (hour - 0.5) * 3600 * 1000)
    const h1 = moonAltitude(t1, lat, lng) - hc
    const hMid = moonAltitude(t2, lat, lng) - hc

    // Rise / set: sign change between prevH and h1.
    if (prevH < 0 && h1 >= 0 && !moonrise) {
      const frac = prevH / (prevH - h1)
      moonrise = new Date(t.getTime() + (hour - 1 + frac) * 3600 * 1000)
    }
    if (prevH >= 0 && h1 < 0 && !moonset) {
      const frac = prevH / (prevH - h1)
      moonset = new Date(t.getTime() + (hour - 1 + frac) * 3600 * 1000)
    }

    // Local extrema: derivative sign flip. Approximate by comparing midpoint.
    if (!transit && hMid > prevH && hMid > h1 && hMid > 0) {
      transit = t2
    }
    if (!antitransit && hMid < prevH && hMid < h1 && hMid < 0) {
      antitransit = t2
    }

    prevH = h1
  }

  return { moonrise, moonset, transit, antitransit }
}

// --- Moon phase / illumination ---
export interface MoonIllumination {
  fraction: number // 0..1 illuminated portion
  phase: number    // 0..1 position in the synodic cycle (0 = new, 0.5 = full)
  angle: number    // radians
}

export function getMoonIllumination(date: Date): MoonIllumination {
  const d = toDays(date)
  const s = sunCoords(d)
  const m = moonCoords(d)
  const sdist = 149598000 // km, sun distance
  const phi = Math.acos(
    Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra),
  )
  const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi))
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
  )
  return {
    fraction: (1 + Math.cos(inc)) / 2,
    phase: 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI,
    angle,
  }
}

const PHASE_NAMES = [
  'New Moon',
  'Waxing Crescent',
  'First Quarter',
  'Waxing Gibbous',
  'Full Moon',
  'Waning Gibbous',
  'Last Quarter',
  'Waning Crescent',
]

export function moonPhaseName(phase: number): string {
  const idx = Math.floor((phase * 8 + 0.5) % 8)
  return PHASE_NAMES[idx]
}

// --- Solunar coefficient computation ---
//
// Model based on John Alden Knight's solunar tables (1926):
//   - Major periods (~2h): centred on moonrise and moonset -> strong activity
//   - Minor periods (~1h): centred on moon transit / antitransit -> moderate activity
//   - Base score modulated by lunar phase (peak near new/full moon due to spring tides)
//   - Sun-phase boost: dawn/dusk overlapping a solunar period is a well-known bite window
//
// Output: activityScore 0..100 (0 = null activity, 100 = optimal)
//         rating: poor|average|good|excellent

const MAJOR_HALF_WIDTH_MIN = 60 // total window 2h
const MINOR_HALF_WIDTH_MIN = 30 // total window 1h
const TWILIGHT_HALF_WIDTH_MIN = 30

function minutesDelta(a: Date, b: Date): number {
  return Math.abs((a.getTime() - b.getTime()) / 60000)
}

function windowScore(minutesFromCenter: number, halfWidthMin: number): number {
  if (minutesFromCenter >= halfWidthMin) return 0
  // Cosine roll-off: peaks at center, smooth zero at the edges.
  return Math.cos((minutesFromCenter / halfWidthMin) * (Math.PI / 2))
}

/**
 * Phase multiplier: 1.0 at new/full moon, 0.65 at quarters.
 * phase ∈ [0,1] where 0=new, 0.25=first quarter, 0.5=full, 0.75=last quarter.
 */
function phaseMultiplier(phase: number): number {
  // Distance to nearest sizygy (new or full) — 0 at new/full, 0.25 at quarter.
  const dNew = Math.min(phase, 1 - phase)
  const dFull = Math.abs(phase - 0.5)
  const dSyzygy = Math.min(dNew, dFull)
  // Range 0..0.25 → multiplier 1.0..0.65
  return 1 - (dSyzygy / 0.25) * 0.35
}

export interface SolunarInput {
  at: Date
  lat: number
  lng: number
  sunrise: Date | null
  sunset: Date | null
}

function buildPeriods(times: ReturnType<typeof getMoonTimes>): SolunarPeriod[] {
  const periods: SolunarPeriod[] = []
  if (times.moonrise) periods.push({ type: 'major', at: times.moonrise, label: 'moonrise' })
  if (times.moonset) periods.push({ type: 'major', at: times.moonset, label: 'moonset' })
  if (times.transit) periods.push({ type: 'minor', at: times.transit, label: 'transit' })
  if (times.antitransit) periods.push({ type: 'minor', at: times.antitransit, label: 'antitransit' })
  return periods
}

function baseSolunarScore(at: Date, periods: SolunarPeriod[]): number {
  return periods.reduce((max, p) => {
    const halfW = p.type === 'major' ? MAJOR_HALF_WIDTH_MIN : MINOR_HALF_WIDTH_MIN
    const weight = p.type === 'major' ? 1.0 : 0.55
    return Math.max(max, windowScore(minutesDelta(at, p.at), halfW) * weight)
  }, 0)
}

function twilightBoost(at: Date, sunrise: Date | null, sunset: Date | null): number {
  return [sunrise, sunset].reduce((max, t) => {
    if (!t) return max
    return Math.max(max, windowScore(minutesDelta(at, t), TWILIGHT_HALF_WIDTH_MIN) * 0.15)
  }, 0)
}

function ratingForScore(score: number): SolunarSnapshot['rating'] {
  if (score >= 75) return 'excellent'
  if (score >= 50) return 'good'
  if (score >= 25) return 'average'
  return 'poor'
}

function tideCoefficientFromPhase(phase: number): number {
  const dSyzygy = Math.min(Math.min(phase, 1 - phase), Math.abs(phase - 0.5))
  // 0 → 120 (spring tides), 0.25 → 20 (neap tides). Linear interpolation.
  return Math.round(120 - (dSyzygy / 0.25) * 100)
}

function tideLevelFromCoefficient(coef: number): TideLevel {
  if (coef >= 95) return 'spring'   // marea viva
  if (coef >= 70) return 'high'
  if (coef >= 45) return 'medium'
  return 'neap'                     // marea morta
}

/**
 * Compute the solunar activity coefficient at `at`, plus the day's periods.
 */
export function computeSolunar(input: SolunarInput): SolunarSnapshot {
  const { at, lat, lng, sunrise, sunset } = input
  const times = getMoonTimes(at, lat, lng)
  const illum = getMoonIllumination(at)
  const phase = illum.phase
  const periods = buildPeriods(times)

  const raw = Math.min(
    1,
    baseSolunarScore(at, periods) * phaseMultiplier(phase) + twilightBoost(at, sunrise, sunset),
  )
  const activityScore = Math.round(raw * 100)
  const tideCoefficient = tideCoefficientFromPhase(phase)

  return {
    computedAt: new Date(),
    activityScore,
    rating: ratingForScore(activityScore),
    tideCoefficient,
    tideLevel: tideLevelFromCoefficient(tideCoefficient),
    moonPhase: moonPhaseName(phase),
    moonPhaseValue: phase,
    moonIlluminationPct: Math.round(illum.fraction * 100),
    moonrise: times.moonrise,
    moonset: times.moonset,
    moonTransit: times.transit,
    moonAntitransit: times.antitransit,
    periods,
  }
}

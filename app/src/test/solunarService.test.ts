import { describe, it, expect } from 'vitest'
import {
  computeSolunar,
  getMoonIllumination,
  getMoonTimes,
  moonPhaseName,
} from '@/modules/solunar/services/solunarService'

describe('moonPhaseName', () => {
  it('returns New Moon at phase 0', () => {
    expect(moonPhaseName(0)).toBe('New Moon')
  })

  it('returns Full Moon at phase 0.5', () => {
    expect(moonPhaseName(0.5)).toBe('Full Moon')
  })

  it('returns First Quarter around phase 0.25', () => {
    expect(moonPhaseName(0.25)).toBe('First Quarter')
  })
})

describe('getMoonIllumination', () => {
  it('produces fraction in [0,1]', () => {
    const illum = getMoonIllumination(new Date('2026-07-18T12:00:00Z'))
    expect(illum.fraction).toBeGreaterThanOrEqual(0)
    expect(illum.fraction).toBeLessThanOrEqual(1)
  })

  it('produces phase in [0,1]', () => {
    const illum = getMoonIllumination(new Date('2026-07-18T12:00:00Z'))
    expect(illum.phase).toBeGreaterThanOrEqual(0)
    expect(illum.phase).toBeLessThanOrEqual(1)
  })
})

describe('getMoonTimes', () => {
  it('returns at least one of moonrise/moonset for a typical mid-latitude day', () => {
    // Rome, roughly
    const times = getMoonTimes(new Date('2026-07-18T00:00:00Z'), 41.9, 12.5)
    expect(times.moonrise || times.moonset).toBeTruthy()
  })
})

describe('computeSolunar', () => {
  it('returns a valid snapshot with scores in expected ranges', () => {
    const snap = computeSolunar({
      at: new Date('2026-07-18T18:00:00Z'),
      lat: 41.9,
      lng: 12.5,
      sunrise: new Date('2026-07-18T04:00:00Z'),
      sunset: new Date('2026-07-18T19:00:00Z'),
    })
    expect(snap.activityScore).toBeGreaterThanOrEqual(0)
    expect(snap.activityScore).toBeLessThanOrEqual(100)
    expect(snap.tideCoefficient).toBeGreaterThanOrEqual(20)
    expect(snap.tideCoefficient).toBeLessThanOrEqual(120)
    expect(['poor', 'average', 'good', 'excellent']).toContain(snap.rating)
    expect(['neap', 'medium', 'high', 'spring']).toContain(snap.tideLevel)
    expect(snap.moonIlluminationPct).toBeGreaterThanOrEqual(0)
    expect(snap.moonIlluminationPct).toBeLessThanOrEqual(100)
  })

  it('gives a high score during moonrise', () => {
    const at = new Date('2026-07-18T00:00:00Z')
    const times = getMoonTimes(at, 41.9, 12.5)
    if (!times.moonrise) return
    const snap = computeSolunar({
      at: times.moonrise,
      lat: 41.9,
      lng: 12.5,
      sunrise: null,
      sunset: null,
    })
    expect(snap.activityScore).toBeGreaterThan(40)
  })

  it('produces spring tide coefficient near full moon', () => {
    // Full moon around 2026-07-29 (approx)
    const snap = computeSolunar({
      at: new Date('2026-07-29T12:00:00Z'),
      lat: 41.9,
      lng: 12.5,
      sunrise: null,
      sunset: null,
    })
    expect(snap.tideCoefficient).toBeGreaterThanOrEqual(70)
  })
})

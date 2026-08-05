// Domain types for Fish Analytics

export type WaterType = 'fresh' | 'salt' | 'mixed'
export type WeatherStatus = 'complete' | 'incomplete' | 'failed'

export interface Location {
  lat: number
  lng: number
  label: string | null
}

export interface PhotoRef {
  storagePath: string
  downloadURL: string
  contentType: string
  width: number | null
  height: number | null
  uploadedAt: Date
}

export interface WeatherSnapshot {
  status: WeatherStatus
  source: 'open-meteo' | null
  weatherCode: number | null
  windSpeedKmh: number | null
  pressureHpa: number | null
  moonPhase: string | null
  sunrise: Date | null
  sunset: Date | null
  fetchedAt: Date | null
}

export type SolunarRating = 'poor' | 'average' | 'good' | 'excellent'
export type TideLevel = 'neap' | 'medium' | 'high' | 'spring'
export type SolunarPeriodType = 'major' | 'minor'
export type SolunarPeriodLabel = 'moonrise' | 'moonset' | 'transit' | 'antitransit'

export interface SolunarPeriod {
  type: SolunarPeriodType
  label: SolunarPeriodLabel
  at: Date
}

export interface SolunarSnapshot {
  computedAt: Date
  activityScore: number       // 0..100
  rating: SolunarRating
  tideCoefficient: number     // 20..120 (French-style)
  tideLevel: TideLevel
  moonPhase: string           // human-readable name
  moonPhaseValue: number      // 0..1 synodic position
  moonIlluminationPct: number // 0..100
  moonrise: Date | null
  moonset: Date | null
  moonTransit: Date | null
  moonAntitransit: Date | null
  periods: SolunarPeriod[]
}

export type FishIdentificationStatus =
  | 'not_applicable'
  | 'pending'
  | 'processing'
  | 'unique'
  | 'matched'
  | 'possible_match'
  | 'failed'

export interface FishIdentification {
  status: FishIdentificationStatus
  fishId: string | null
  bestMatchCatchId: string | null
  similarity: number | null
  processedPhotos: number
  expectedPhotos: number
  model: {
    name: string
    version: string
    embeddingVersion: string
    dimensions: number
  } | null
  errorCode: string | null
  computedAt: Date | null
}

export interface CatchRecord {
  id: string
  species: string
  sizeCm: number | null
  weightKg: number | null
  location: Location
  catchAt: Date
  bait: string | null
  gear: string | null
  technique: string | null
  depthM: number | null
  waterTempC: number | null
  waterType: WaterType | null
  photos: PhotoRef[]
  weather: WeatherSnapshot
  solunar: SolunarSnapshot | null
  fishIdentification: FishIdentification
  metadata: {
    createdAt: Date
    updatedAt: Date
    createdBy: string
  }
}

export type CatchFormData = Omit<CatchRecord, 'id' | 'weather' | 'solunar' | 'fishIdentification' | 'metadata' | 'photos'> & {
  photoFiles?: File[]
}

export interface UserProfile {
  uid: string
  displayName: string
  email: string
  photoURL: string | null
  language: 'it' | 'en'
  createdAt: Date
  updatedAt: Date
}

export interface SharePermission {
  id: string
  targetEmail: string
  role: 'viewer'
  enabled: boolean
  createdAt: Date
}

export type AppLanguage = 'it' | 'en'

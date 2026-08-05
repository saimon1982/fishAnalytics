import {
  collection,
  doc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  where,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore'
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage'
import { db, storage } from '@/config/firebase'
import type {
  CatchRecord,
  CatchFormData,
  PhotoRef,
  WeatherSnapshot,
  SolunarSnapshot,
  SolunarPeriod,
  FishIdentification,
} from '@/types/domain'

const MAX_PHOTOS = 3
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png']

function catchesRef(uid: string) {
  return collection(db, 'users', uid, 'catches')
}

function catchDocRef(uid: string, catchId: string) {
  return doc(db, 'users', uid, 'catches', catchId)
}

function tsToDate(v: unknown): Date | null {
  if (!v) return null
  if (v instanceof Timestamp) return v.toDate()
  if (v instanceof Date) return v
  return null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function firestoreDataToSolunar(data: any): SolunarSnapshot | null {
  if (!data) return null
  return {
    computedAt: tsToDate(data.computedAt) ?? new Date(),
    activityScore: data.activityScore ?? 0,
    rating: data.rating ?? 'poor',
    tideCoefficient: data.tideCoefficient ?? 0,
    tideLevel: data.tideLevel ?? 'neap',
    moonPhase: data.moonPhase ?? '',
    moonPhaseValue: data.moonPhaseValue ?? 0,
    moonIlluminationPct: data.moonIlluminationPct ?? 0,
    moonrise: tsToDate(data.moonrise),
    moonset: tsToDate(data.moonset),
    moonTransit: tsToDate(data.moonTransit),
    moonAntitransit: tsToDate(data.moonAntitransit),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    periods: (data.periods ?? []).map((p: any): SolunarPeriod => ({
      type: p.type,
      label: p.label,
      at: tsToDate(p.at) ?? new Date(0),
    })),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function firestoreDataToCatch(id: string, data: any): CatchRecord {
  const identification = data.fishIdentification ?? {}
  return {
    id,
    species: data.species,
    sizeCm: data.sizeCm ?? null,
    weightKg: data.weightKg ?? null,
    location: data.location,
    catchAt: (data.catchAt as Timestamp).toDate(),
    bait: data.bait ?? null,
    gear: data.gear ?? null,
    technique: data.technique ?? null,
    depthM: data.depthM ?? null,
    waterTempC: data.waterTempC ?? null,
    waterType: data.waterType ?? null,
    photos: data.photos?.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (p: any): PhotoRef => ({
        ...p,
        uploadedAt: (p.uploadedAt as Timestamp).toDate(),
      }),
    ) ?? [],
    weather: {
      ...data.weather,
      sunrise: tsToDate(data.weather?.sunrise),
      sunset: tsToDate(data.weather?.sunset),
      fetchedAt: tsToDate(data.weather?.fetchedAt),
    },
    solunar: firestoreDataToSolunar(data.solunar),
    fishIdentification: {
      // Historical catches need an explicit backfill; do not poll forever merely
      // because an older document contains photos but no identification state.
      status: identification.status ?? 'not_applicable',
      fishId: identification.fishId ?? null,
      bestMatchCatchId: identification.bestMatchCatchId ?? null,
      similarity: identification.similarity ?? null,
      processedPhotos: identification.processedPhotos ?? 0,
      expectedPhotos: identification.expectedPhotos ?? data.photos?.length ?? 0,
      model: identification.model ?? null,
      errorCode: identification.errorCode ?? null,
      computedAt: tsToDate(identification.computedAt),
    } satisfies FishIdentification,
    metadata: {
      createdAt: (data.metadata?.createdAt as Timestamp).toDate(),
      updatedAt: (data.metadata?.updatedAt as Timestamp).toDate(),
      createdBy: data.metadata?.createdBy,
    },
  }
}

export async function getCatches(uid: string): Promise<CatchRecord[]> {
  const q = query(catchesRef(uid), orderBy('catchAt', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => firestoreDataToCatch(d.id, d.data()))
}

export async function getCatchesBySpecies(uid: string, species: string): Promise<CatchRecord[]> {
  const q = query(catchesRef(uid), where('species', '==', species), orderBy('catchAt', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => firestoreDataToCatch(d.id, d.data()))
}

export async function getIncompleteCatches(uid: string): Promise<CatchRecord[]> {
  const q = query(catchesRef(uid), where('weather.status', '==', 'incomplete'), orderBy('catchAt', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => firestoreDataToCatch(d.id, d.data()))
}

function validatePhotoFile(file: File): void {
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error('invalidFile')
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('fileTooLarge')
  }
}

export async function uploadPhotos(uid: string, catchId: string, files: File[]): Promise<PhotoRef[]> {
  if (files.length > MAX_PHOTOS) throw new Error('tooManyPhotos')
  const refs: PhotoRef[] = []
  for (const file of files) {
    validatePhotoFile(file)
    const photoId = `${Date.now()}_${Math.random().toString(36).slice(2)}`
    const ext = file.type === 'image/png' ? 'png' : 'jpg'
    const storagePath = `users/${uid}/catches/${catchId}/${photoId}.${ext}`
    const storageRef = ref(storage, storagePath)
    await uploadBytes(storageRef, file, { contentType: file.type })
    const downloadURL = await getDownloadURL(storageRef)
    refs.push({
      storagePath,
      downloadURL,
      contentType: file.type,
      width: null,
      height: null,
      uploadedAt: new Date(),
    })
  }
  return refs
}

export async function deletePhoto(photo: PhotoRef): Promise<void> {
  const storageRef = ref(storage, photo.storagePath)
  await deleteObject(storageRef)
}

function weatherForFirestore(w: WeatherSnapshot): Record<string, unknown> {
  return {
    ...w,
    sunrise: w.sunrise ? Timestamp.fromDate(w.sunrise) : null,
    sunset: w.sunset ? Timestamp.fromDate(w.sunset) : null,
    fetchedAt: w.fetchedAt ? Timestamp.fromDate(w.fetchedAt) : null,
  }
}

function solunarForFirestore(s: SolunarSnapshot | null): Record<string, unknown> | null {
  if (!s) return null
  return {
    ...s,
    computedAt: Timestamp.fromDate(s.computedAt),
    moonrise: s.moonrise ? Timestamp.fromDate(s.moonrise) : null,
    moonset: s.moonset ? Timestamp.fromDate(s.moonset) : null,
    moonTransit: s.moonTransit ? Timestamp.fromDate(s.moonTransit) : null,
    moonAntitransit: s.moonAntitransit ? Timestamp.fromDate(s.moonAntitransit) : null,
    periods: s.periods.map((p) => ({ ...p, at: Timestamp.fromDate(p.at) })),
  }
}

export async function createCatch(
  uid: string,
  data: CatchFormData,
  weather: WeatherSnapshot,
  solunar: SolunarSnapshot | null,
  photoFiles: File[],
): Promise<CatchRecord> {
  if (photoFiles.length > MAX_PHOTOS) throw new Error('tooManyPhotos')

  const docRef = await addDoc(catchesRef(uid), {
    species: data.species,
    sizeCm: data.sizeCm ?? null,
    weightKg: data.weightKg ?? null,
    location: data.location,
    catchAt: Timestamp.fromDate(data.catchAt),
    bait: data.bait ?? null,
    gear: data.gear ?? null,
    technique: data.technique ?? null,
    depthM: data.depthM ?? null,
    waterTempC: data.waterTempC ?? null,
    waterType: data.waterType ?? null,
    photos: [],
    weather: weatherForFirestore(weather),
    solunar: solunarForFirestore(solunar),
    fishIdentification: {
      status: photoFiles.length > 0 ? 'pending' : 'not_applicable',
      fishId: null,
      bestMatchCatchId: null,
      similarity: null,
      processedPhotos: 0,
      expectedPhotos: photoFiles.length,
      model: null,
      errorCode: null,
      computedAt: null,
    },
    metadata: {
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: uid,
    },
  })

  if (photoFiles.length > 0) {
    const photos = await uploadPhotos(uid, docRef.id, photoFiles)
    await updateDoc(docRef, { photos })
  }

  const snap = await getDocs(query(catchesRef(uid), where('__name__', '==', docRef.id)))
  return firestoreDataToCatch(docRef.id, snap.docs[0].data())
}

export async function updateCatch(
  uid: string,
  catchId: string,
  data: Partial<CatchFormData>,
  newPhotoFiles?: File[],
  existingPhotos?: PhotoRef[],
  weatherOverrides?: Partial<WeatherSnapshot>,
): Promise<void> {
  const updates: Record<string, unknown> = {
    ...data,
    'metadata.updatedAt': serverTimestamp(),
  }
  if (data.catchAt) {
    updates['catchAt'] = Timestamp.fromDate(data.catchAt)
  }
  if (weatherOverrides) {
    for (const [k, v] of Object.entries(weatherOverrides)) {
      updates[`weather.${k}`] = v
    }
  }
  if (newPhotoFiles && newPhotoFiles.length > 0) {
    const existing = existingPhotos ?? []
    if (existing.length + newPhotoFiles.length > MAX_PHOTOS) throw new Error('tooManyPhotos')
    const newRefs = await uploadPhotos(uid, catchId, newPhotoFiles)
    updates['photos'] = [...existing, ...newRefs]
  }
  await updateDoc(catchDocRef(uid, catchId), updates)
}

export async function deleteCatch(uid: string, catchRecord: CatchRecord): Promise<void> {
  for (const photo of catchRecord.photos) {
    try {
      await deletePhoto(photo)
    } catch {
      // ignore individual photo deletion errors
    }
  }
  await deleteDoc(catchDocRef(uid, catchRecord.id))
}

export async function updateCatchWeather(
  uid: string,
  catchId: string,
  weather: WeatherSnapshot,
  solunar: SolunarSnapshot | null,
): Promise<void> {
  await updateDoc(catchDocRef(uid, catchId), {
    weather: weatherForFirestore(weather),
    solunar: solunarForFirestore(solunar),
    'metadata.updatedAt': serverTimestamp(),
  })
}

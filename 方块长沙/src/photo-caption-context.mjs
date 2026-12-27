export const DEFAULT_NEUTRAL_PLACE = '长沙街头';
export const NEAR_PLACE_MAX_DISTANCE_M = 65;
export const PROMINENT_SUBJECT_MIN_SAMPLES = 2;
export const PROMINENT_SUBJECT_MIN_AREA = 0.04;
export const PROMINENT_SUBJECT_MIN_CENTRALITY = 0.38;

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeName(value) {
  const text = cleanText(value);
  return text ? text.normalize('NFKC').replace(/\s+/g, ' ') : '';
}

function firstPoiId(record) {
  if (!record || typeof record !== 'object') return null;
  if (Array.isArray(record.poiIds)) {
    const found = record.poiIds.find(id => typeof id === 'string' && id.trim());
    if (found) return found.trim();
  }
  const direct = cleanText(record.poiId);
  if (direct) return direct;
  return null;
}

export function formatPlaceBindingName(binding) {
  const name = cleanText(binding?.name);
  if (!name) return '';
  const level = cleanText(binding?.level);
  return level ? `${name} ${level}` : name;
}

export function isPortraitOrGroupPhoto(captured = {}) {
  if (!captured || typeof captured !== 'object') return false;
  if (captured.photoView === 'group-photo' || captured.photoView === 'selfie') return true;
  if (cleanText(captured.companionId)) return true;
  return false;
}

export function isProminentVisibleSubject(subject) {
  if (!subject || typeof subject !== 'object') return false;
  if (!cleanText(subject.name)) return false;
  const samples = Number(subject.visibleSamples);
  if (!Number.isFinite(samples) || samples < PROMINENT_SUBJECT_MIN_SAMPLES) return false;
  const hasArea = Number.isFinite(subject.area);
  const hasCentrality = Number.isFinite(subject.centrality);
  if (!hasArea && !hasCentrality) return true;
  const area = hasArea ? subject.area : 0;
  const centrality = hasCentrality ? subject.centrality : 0;
  if (area >= PROMINENT_SUBJECT_MIN_AREA) return true;
  return area >= 0.025 && centrality >= PROMINENT_SUBJECT_MIN_CENTRALITY;
}

export function matchesPlaceReference(subject, ref) {
  if (!subject || typeof subject !== 'object' || !ref || typeof ref !== 'object') return false;
  const subjectObjectId = cleanText(subject.objectId);
  const refObjectId = cleanText(ref.objectId);
  if (subjectObjectId && refObjectId && subjectObjectId === refObjectId) return true;

  const subjectPoiIds = new Set();
  if (Array.isArray(subject.poiIds)) {
    for (const id of subject.poiIds) {
      const cleaned = cleanText(id);
      if (cleaned) subjectPoiIds.add(cleaned);
    }
  }
  const directSubjectPoi = cleanText(subject.poiId);
  if (directSubjectPoi) subjectPoiIds.add(directSubjectPoi);

  const refPoiIds = [];
  if (Array.isArray(ref.poiIds)) {
    for (const id of ref.poiIds) {
      const cleaned = cleanText(id);
      if (cleaned) refPoiIds.push(cleaned);
    }
  }
  const directRefPoi = cleanText(ref.poiId) || cleanText(ref.id);
  if (directRefPoi) refPoiIds.push(directRefPoi);
  if (refPoiIds.some(id => subjectPoiIds.has(id))) return true;

  const subjectName = normalizeName(subject.name);
  const refName = normalizeName(ref.baseName || ref.name);
  return Boolean(subjectName && refName && subjectName === refName);
}

function buildPlaceCandidate(raw, source) {
  if (!raw || typeof raw !== 'object') return null;
  const baseName = cleanText(raw.name);
  const place = source === 'place-binding' || source === 'observation'
    ? formatPlaceBindingName(raw)
    : baseName;
  if (!place) return null;
  const poiIds = Array.isArray(raw.poiIds)
    ? raw.poiIds.map(cleanText).filter(Boolean)
    : [];
  const poiId = firstPoiId(raw) || cleanText(raw.id) || null;
  if (poiId && !poiIds.includes(poiId)) poiIds.unshift(poiId);
  return {
    source,
    place,
    name: baseName,
    baseName,
    objectId: cleanText(raw.objectId) || null,
    poiId: poiIds[0] ?? null,
    poiIds,
    distance: Number.isFinite(raw.distance) ? raw.distance : null,
  };
}

export function resolvePhotoCaptionContext({
  captured = {},
  state = {},
  fallbackPlace = DEFAULT_NEUTRAL_PLACE,
  nearPlaceMaxDistance = NEAR_PLACE_MAX_DISTANCE_M,
} = {}) {
  const rawPlaceBinding = captured?.placeBinding ?? state?.placeBinding ?? null;
  const isObservation = rawPlaceBinding?.role === 'observation';
  const siteBinding = rawPlaceBinding && !isObservation
    ? buildPlaceCandidate(rawPlaceBinding, 'place-binding')
    : null;
  const observationBinding = rawPlaceBinding && isObservation
    ? buildPlaceCandidate(rawPlaceBinding, 'observation')
    : null;

  const venueRecord = state?.venue?.inside && state.venue?.venue
    ? { id: state.venue.venue.poiId ?? state.venue.venue.id ?? null, name: state.venue.venue.name }
    : null;
  const venueBinding = venueRecord ? buildPlaceCandidate(venueRecord, 'venue') : null;

  const rawArrivals = Array.isArray(state?.arrivals) ? state.arrivals : [];
  const matchedArrival = rawArrivals.find(item =>
    item && cleanText(item.name) && (!Number.isFinite(item.distance) || item.distance <= nearPlaceMaxDistance)
  ) ?? null;
  const nearArrival = matchedArrival ? buildPlaceCandidate(matchedArrival, 'arrival') : null;

  const rawNearest = state?.nearestPoi ?? captured?.nearestPoi ?? null;
  const nearPlace = rawNearest &&
    cleanText(rawNearest.name) &&
    Number.isFinite(rawNearest.distance) &&
    rawNearest.distance >= 0 &&
    rawNearest.distance <= nearPlaceMaxDistance
    ? buildPlaceCandidate(rawNearest, 'near-place')
    : null;

  const rawVisibleSubjects = Array.isArray(captured?.visibleSubjects)
    ? captured.visibleSubjects.filter(subject => subject && typeof subject === 'object')
    : [];

  const localPlace = siteBinding ?? observationBinding ?? venueBinding ?? nearArrival ?? nearPlace;
  const portrait = isPortraitOrGroupPhoto(captured);
  const ownedBindingPoiId = firstPoiId(rawPlaceBinding);

  const matchedLocalIndex = localPlace
    ? rawVisibleSubjects.findIndex(subject => matchesPlaceReference(subject, localPlace))
    : -1;
  const topSubject = rawVisibleSubjects[0] ?? null;
  const topProminent = isProminentVisibleSubject(topSubject);

  const strongLocalSource = Boolean(
    localPlace && (
      localPlace.source === 'place-binding' ||
      localPlace.source === 'observation' ||
      localPlace.source === 'venue' ||
      localPlace.source === 'arrival'
    )
  );
  const preferLocalPlace = Boolean(
    localPlace && (
      strongLocalSource ||
      portrait ||
      matchedLocalIndex >= 0 ||
      !topProminent
    )
  );

  let place = fallbackPlace;
  let placeSource = 'neutral';
  let chroniclePoiId = null;
  let visibleSubjects = [...rawVisibleSubjects];
  let primarySubject = null;
  let backgroundSubjects = [...rawVisibleSubjects];
  let associationMethod = 'neutral-fallback; distant subjects retained as background';

  if (preferLocalPlace && localPlace) {
    place = localPlace.place;
    placeSource = localPlace.source;
    chroniclePoiId = localPlace.poiId ?? null;
    if (matchedLocalIndex >= 0) {
      const localSubject = rawVisibleSubjects[matchedLocalIndex];
      primarySubject = localSubject;
      if (matchedLocalIndex > 0) {
        visibleSubjects = [
          localSubject,
          ...rawVisibleSubjects.slice(0, matchedLocalIndex),
          ...rawVisibleSubjects.slice(matchedLocalIndex + 1),
        ];
      }
      backgroundSubjects = visibleSubjects.slice(1);
      if (!chroniclePoiId) chroniclePoiId = firstPoiId(localSubject);
    } else {
      primarySubject = null;
      backgroundSubjects = [...visibleSubjects];
    }
    associationMethod = localPlace.source === 'place-binding' || localPlace.source === 'observation'
      ? 'owned-space caption; visible source objects ray-tested separately'
      : 'near-field place caption; distant subjects retained as background';
  } else {
    const prominentIndex = rawVisibleSubjects.findIndex(isProminentVisibleSubject);
    if (prominentIndex >= 0) {
      const prominentSubject = rawVisibleSubjects[prominentIndex];
      place = cleanText(prominentSubject.name) || fallbackPlace;
      placeSource = 'visible-subject';
      primarySubject = prominentSubject;
      if (prominentIndex > 0) {
        visibleSubjects = [
          prominentSubject,
          ...rawVisibleSubjects.slice(0, prominentIndex),
          ...rawVisibleSubjects.slice(prominentIndex + 1),
        ];
      }
      backgroundSubjects = visibleSubjects.slice(1);
      chroniclePoiId = firstPoiId(prominentSubject)
        ?? visibleSubjects.map(firstPoiId).find(Boolean)
        ?? null;
      associationMethod = 'prominent-visible-subject caption; ray-tested separately';
    }
  }

  return {
    place,
    placeSource,
    poiId: ownedBindingPoiId,
    chroniclePoiId,
    visibleSubjects,
    primarySubject,
    backgroundSubjects,
    associationMethod,
    sources: {
      placeBinding: siteBinding,
      observationBinding,
      venueBinding,
      nearArrival,
      nearPlace,
      visibleSubjects: rawVisibleSubjects,
    },
  };
}

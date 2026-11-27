export const AUDIO_GUIDE_V2_SCHEMA_VERSION = 2;
export const AUDIO_GUIDE_EN_SCHEMA_VERSION = 1;
export const AUDIO_GUIDE_CONTENT_SCOPE = 'expressive-audio-guide-only';
export const GUIDE_CHAPTER_ORDER = Object.freeze(['primary', 'night', 'deep']);
export const GUIDE_CHAPTER_LABELS = Object.freeze({
  primary: '主章',
  night: '夜游',
  deep: '深读',
  stop: '游线子站',
  en: 'EN',
  'en-stop': 'EN',
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasValidChapterAudio(entry) {
  return isPlainObject(entry)
    && typeof entry.audioPath === 'string'
    && entry.audioPath.length > 0
    && typeof entry.transcript === 'string';
}

export function guideDurationSeconds(entry) {
  const duration = Number(entry?.estimatedDurationSeconds ?? entry?.durationSeconds);
  if (Number.isFinite(duration) && duration > 0) return Math.max(1, Math.round(duration));
  const text = String(entry?.transcript ?? '');
  if (entry?.language === 'en' || entry?.chapter === 'en' || entry?.chapter === 'en-stop') {
    const words = text.trim().match(/[A-Za-z]+(?:['’-][A-Za-z]+)*|\d+(?:\.\d+)?/g)?.length ?? 0;
    return Math.max(1, Math.round(words / 2.5 || 45));
  }
  const chars = [...text].length;
  return Math.max(1, Math.round(chars * 0.25 || 40));
}

export function validAudioGuidesV2(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== AUDIO_GUIDE_V2_SCHEMA_VERSION) return false;
  if (data.contentScope !== AUDIO_GUIDE_CONTENT_SCOPE) return false;
  if (!isPlainObject(data.byId) || !isPlainObject(data.stopsById)) return false;
  if (data.aliases !== undefined && !isPlainObject(data.aliases)) return false;

  for (const record of Object.values(data.byId)) {
    if (!isPlainObject(record) || !isPlainObject(record.chapters)) return false;
    for (const chapterEntry of Object.values(record.chapters)) {
      if (!hasValidChapterAudio(chapterEntry)) return false;
    }
  }
  for (const stop of Object.values(data.stopsById)) {
    if (!hasValidChapterAudio(stop)) return false;
  }
  return true;
}

export function validAudioGuidesEn(data) {
  if (!isPlainObject(data)) return false;
  if (data.schemaVersion !== AUDIO_GUIDE_EN_SCHEMA_VERSION) return false;
  if (data.contentScope !== AUDIO_GUIDE_CONTENT_SCOPE) return false;
  if (data.lang !== 'en') return false;
  if (!isPlainObject(data.byId) || !isPlainObject(data.stopsById)) return false;
  if (data.aliases !== undefined && !isPlainObject(data.aliases)) return false;

  for (const record of Object.values(data.byId)) {
    if (!isPlainObject(record) || !isPlainObject(record.chapters)) return false;
    if (!hasValidChapterAudio(record.chapters.en)) return false;
    for (const chapterEntry of Object.values(record.chapters)) {
      if (!hasValidChapterAudio(chapterEntry)) return false;
    }
  }
  for (const stop of Object.values(data.stopsById)) {
    if (!hasValidChapterAudio(stop)) return false;
  }
  return true;
}

function resolveCanonicalRecord(doc, poiId) {
  if (!isPlainObject(doc?.byId) || typeof poiId !== 'string' || !poiId) return null;
  const alias = isPlainObject(doc.aliases) ? doc.aliases[poiId] : null;
  const canonicalId = typeof alias === 'string' && alias ? alias : poiId;
  if (Object.hasOwn(doc.byId, canonicalId)) {
    return { id: canonicalId, record: doc.byId[canonicalId] };
  }
  if (Object.hasOwn(doc.byId, poiId)) {
    return { id: poiId, record: doc.byId[poiId] };
  }
  return null;
}

export function resolvePoiGuideEn(docEn, poiId) {
  if (typeof poiId !== 'string' || !poiId) return null;
  const match = resolveCanonicalRecord(docEn, poiId);
  if (!match || !isPlainObject(match.record?.chapters)) return null;
  const raw = match.record.chapters.en;
  if (!hasValidChapterAudio(raw)) return null;

  const record = match.record;
  const resolvedPoiId = typeof record.id === 'string' && record.id ? record.id : match.id;
  const placeName = typeof record.name === 'string' ? record.name : '';
  const label = GUIDE_CHAPTER_LABELS.en;
  return {
    ...raw,
    id: typeof raw.key === 'string' && raw.key ? raw.key : `en:${resolvedPoiId}`,
    poiId: resolvedPoiId,
    chapter: 'en',
    label,
    language: 'en',
    name: placeName,
    title: placeName ? `${placeName} · ${label}` : label,
    durationSeconds: raw.estimatedDurationSeconds ?? raw.durationSeconds,
    audioFormat: docEn.audioFormat ?? 'ogg-opus',
    version: 1,
  };
}

export function resolvePoiGuideChapters(docV2, docV1, poiId, docEn = null) {
  if (typeof poiId !== 'string' || !poiId) return [];

  const chapters = [];
  const v2Match = resolveCanonicalRecord(docV2, poiId);
  if (v2Match && isPlainObject(v2Match.record?.chapters)) {
    const record = v2Match.record;
    const available = GUIDE_CHAPTER_ORDER.filter(chapter => hasValidChapterAudio(record.chapters[chapter]));
    if (available.length) {
      const placeName = typeof record.name === 'string' ? record.name : '';
      const resolvedPoiId = typeof record.id === 'string' && record.id ? record.id : v2Match.id;
      for (const chapter of available) {
        const raw = record.chapters[chapter];
        const label = GUIDE_CHAPTER_LABELS[chapter] ?? chapter;
        const title = placeName
          ? (available.length > 1 ? `${placeName} · ${label}` : placeName)
          : label;
        chapters.push({
          chapter,
          label,
          entry: {
            ...raw,
            id: typeof raw.key === 'string' && raw.key ? raw.key : `${chapter}:${resolvedPoiId}`,
            poiId: resolvedPoiId,
            chapter,
            label,
            name: placeName,
            title,
            durationSeconds: raw.estimatedDurationSeconds ?? raw.durationSeconds,
            audioFormat: docV2.audioFormat ?? 'ogg-opus',
            version: 2,
          },
        });
      }
    }
  }

  if (!chapters.length) {
    const v1Match = resolveCanonicalRecord(docV1, poiId);
    if (v1Match && hasValidChapterAudio(v1Match.record)) {
      const raw = v1Match.record;
      const resolvedPoiId = typeof raw.id === 'string' && raw.id ? raw.id : v1Match.id;
      const placeName = typeof raw.name === 'string' ? raw.name : '';
      const label = GUIDE_CHAPTER_LABELS.primary;
      chapters.push({
        chapter: 'primary',
        label,
        entry: {
          ...raw,
          id: resolvedPoiId,
          poiId: resolvedPoiId,
          chapter: 'primary',
          label,
          name: placeName,
          title: placeName || label,
          durationSeconds: raw.durationSeconds ?? raw.estimatedDurationSeconds,
          audioFormat: 'mp3',
          version: 1,
        },
      });
    }
  }

  if(!chapters.length && !v2Match){
    const stops=docV2?.stopsById??{};
    const placeKey=poiId.replace(/^scene:osm:(node|way|relation)\/(\d+)$/, 'osm-$1-$2');
    const key=Object.keys(stops).sort().find(key=>(stops[key].poiId===poiId || stops[key].poiId===placeKey) && hasValidChapterAudio(stops[key]));
    if(key){
      const stop=resolveScenicStopGuide(docV2,key),english=resolveScenicStopGuideEn(docEn,key);
      for(const entry of [stop,english].filter(Boolean))chapters.push({chapter:entry.chapter,label:entry.label,entry});
      return chapters;
    }
  }
  const enEntry = resolvePoiGuideEn(docEn, poiId);
  if (enEntry) {
    chapters.push({
      chapter: 'en',
      label: GUIDE_CHAPTER_LABELS.en,
      entry: enEntry,
    });
  }

  return chapters;
}

export function pickDefaultGuideChapter(chapters, timeMode = 'day') {
  if (!Array.isArray(chapters) || !chapters.length) return null;
  if (timeMode === 'night' || timeMode === 'sunset') {
    const night = chapters.find(item => item?.chapter === 'night');
    if (night) return night;
  }
  return chapters.find(item => item?.chapter === 'primary') ?? chapters[0] ?? null;
}

export function resolveScenicStopGuide(docV2, routeId, stopId) {
  if (!isPlainObject(docV2?.stopsById)) return null;
  if (typeof routeId !== 'string' || !routeId) return null;
  const key = typeof stopId === 'string' && stopId ? `${routeId}:${stopId}` : routeId;
  if (!Object.hasOwn(docV2.stopsById, key)) return null;
  const stop = docV2.stopsById[key];
  if (!hasValidChapterAudio(stop)) return null;

  const areaName = typeof stop.areaName === 'string' ? stop.areaName : '';
  const stopName = typeof stop.name === 'string' ? stop.name : '';
  const title = areaName && stopName ? `${areaName} · ${stopName}` : (stopName || areaName || GUIDE_CHAPTER_LABELS.stop);
  return {
    ...stop,
    id: typeof stop.key === 'string' && stop.key ? stop.key : `stop:${stop.id || key}`,
    stopKey: typeof stop.id === 'string' && stop.id ? stop.id : key,
    chapter: 'stop',
    label: GUIDE_CHAPTER_LABELS.stop,
    name: stopName,
    title,
    durationSeconds: stop.estimatedDurationSeconds ?? stop.durationSeconds,
    audioFormat: docV2.audioFormat ?? 'ogg-opus',
    version: 2,
  };
}

export function resolveScenicStopGuideEn(docEn, routeId, stopId) {
  if (!isPlainObject(docEn?.stopsById)) return null;
  if (typeof routeId !== 'string' || !routeId) return null;
  const key = typeof stopId === 'string' && stopId ? `${routeId}:${stopId}` : routeId;
  if (!Object.hasOwn(docEn.stopsById, key)) return null;
  const stop = docEn.stopsById[key];
  if (!hasValidChapterAudio(stop)) return null;

  const areaName = typeof stop.areaName === 'string' ? stop.areaName : '';
  const stopName = typeof stop.name === 'string' ? stop.name : '';
  const baseTitle = areaName && stopName ? `${areaName} · ${stopName}` : (stopName || areaName || 'Scenic Stop');
  const label = GUIDE_CHAPTER_LABELS['en-stop'];
  return {
    ...stop,
    id: typeof stop.key === 'string' && stop.key ? stop.key : `en-stop:${stop.id || key}`,
    stopKey: typeof stop.id === 'string' && stop.id ? stop.id : key,
    chapter: 'en-stop',
    label,
    language: 'en',
    name: stopName,
    title: `${baseTitle} · ${label}`,
    durationSeconds: stop.estimatedDurationSeconds ?? stop.durationSeconds,
    audioFormat: docEn.audioFormat ?? 'ogg-opus',
    version: 1,
  };
}

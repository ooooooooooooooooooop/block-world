const COMPACT_VERSION = 1;
const BASE36_RE = /^[0-9a-z]+$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function setProp(target, key, value) {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
}

function collectStrings(value, freq) {
  if (typeof value === 'string') {
    freq.set(value, (freq.get(value) || 0) + 1);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collectStrings(value[i], freq);
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (value[key] === undefined) continue;
      freq.set(key, (freq.get(key) || 0) + 10);
      collectStrings(value[key], freq);
    }
  }
}

function buildStringTable(records) {
  const freq = new Map();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!isPlainObject(rec)) {
      throw new TypeError(`Invalid POI record at index ${i}`);
    }
    for (const key of Object.keys(rec)) {
      if (rec[key] !== undefined) collectStrings(rec[key], freq);
    }
  }

  const strings = [];
  const strIdx = new Map();
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]);
  for (const [str, count] of ranked) {
    const quotedUtf8 = Buffer.byteLength(str, 'utf8') + 2;
    if (count >= 10 || (count >= 2 && quotedUtf8 > 5)) {
      strIdx.set(str, strings.length);
      strings.push(str);
    }
  }
  return { strings, strIdx };
}

function encodeString(str, strIdx) {
  const idx = strIdx.get(str);
  if (idx !== undefined) return '$' + idx.toString(36);
  return str.startsWith('$') ? '$' + str : str;
}

function internString(str, strings, strIdx) {
  let idx = strIdx.get(str);
  if (idx === undefined) {
    idx = strings.length;
    strings.push(str);
    strIdx.set(str, idx);
  }
  return idx;
}

function encodeValue(value, strings, strIdx, shapes, shapeMap) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('POI numeric values must be finite');
    }
    return value;
  }
  if (typeof value === 'string') {
    return encodeString(value, strIdx);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const out = new Array(value.length + 1);
    out[0] = -1;
    for (let i = 0; i < value.length; i++) {
      out[i + 1] = encodeValue(value[i], strings, strIdx, shapes, shapeMap);
    }
    return out;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined);
    const keyIndices = keys.map((k) => internString(k, strings, strIdx));
    const sig = keyIndices.join(',');
    let shapeId = shapeMap.get(sig);
    if (shapeId === undefined) {
      shapeId = shapes.length;
      shapes.push(keyIndices);
      shapeMap.set(sig, shapeId);
    }
    const out = new Array(keys.length + 1);
    out[0] = shapeId;
    for (let i = 0; i < keys.length; i++) {
      out[i + 1] = encodeValue(value[keys[i]], strings, strIdx, shapes, shapeMap);
    }
    return out;
  }
  throw new TypeError(`Unsupported POI value type: ${typeof value}`);
}

function packColumn(records, col, strings, strIdx, shapes, shapeMap) {
  const count = records.length;
  const dict = [];
  const dictMap = new Map();
  const idx = new Array(count);
  const freq = new Map();

  for (let i = 0; i < count; i++) {
    const rec = records[i];
    if (!Object.prototype.hasOwnProperty.call(rec, col) || rec[col] === undefined) {
      idx[i] = -1;
      freq.set(-1, (freq.get(-1) || 0) + 1);
      continue;
    }
    const encoded = encodeValue(rec[col], strings, strIdx, shapes, shapeMap);
    const key = JSON.stringify(encoded);
    let dictIdx = dictMap.get(key);
    if (dictIdx === undefined) {
      dictIdx = dict.length;
      dict.push(encoded);
      dictMap.set(key, dictIdx);
    }
    idx[i] = dictIdx;
    freq.set(dictIdx, (freq.get(dictIdx) || 0) + 1);
  }

  let bestId = -1;
  let bestCount = -1;
  for (const [id, c] of freq.entries()) {
    if (c > bestCount) {
      bestCount = c;
      bestId = id;
    }
  }

  if (bestCount === count) {
    return { dict, def: bestId };
  }
  if (dict.length === count && !freq.has(-1)) {
    return { direct: dict };
  }
  if (count - bestCount < count / 3) {
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (idx[i] !== bestId) entries.push([i, idx[i]]);
    }
    return { dict, def: bestId, entries };
  }
  return { dict, idx };
}

/**
 * Losslessly packs a standard POI catalog into the `_runtimeCompactPois: 1`
 * columnar/dictionary runtime representation.
 */
export function packRuntimePois(rawData) {
  if (!isPlainObject(rawData)) {
    throw new TypeError('Invalid POI catalog: expected an object');
  }
  if (rawData._runtimeCompactPois === COMPACT_VERSION) {
    expandRuntimePois(rawData);
    return rawData;
  }
  if (!Array.isArray(rawData.records)) {
    throw new TypeError('Invalid POI catalog: records must be an array');
  }

  const records = rawData.records;
  const { strings, strIdx } = buildStringTable(records);
  const shapes = [];
  const shapeMap = new Map();

  const colNames = [];
  const colSeen = new Set();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    for (const key of Object.keys(rec)) {
      if (rec[key] !== undefined && !colSeen.has(key)) {
        colSeen.add(key);
        colNames.push(key);
      }
    }
  }

  const columns = {};
  for (const col of colNames) {
    setProp(columns, col, packColumn(records, col, strings, strIdx, shapes, shapeMap));
  }

  const { records: _ignored, ...rest } = rawData;
  return {
    _runtimeCompactPois: COMPACT_VERSION,
    ...rest,
    records: {
      count: records.length,
      strings,
      shapes,
      columns,
    },
  };
}

function decodeString(value, strings) {
  if (!value.startsWith('$')) return value;
  if (value.startsWith('$$')) return value.slice(1);
  const token = value.slice(1);
  if (!BASE36_RE.test(token)) {
    throw new TypeError(`Invalid compact string reference: ${value}`);
  }
  const idx = Number.parseInt(token, 36);
  if (!Number.isInteger(idx) || idx < 0 || idx >= strings.length) {
    throw new TypeError(`Out-of-bounds compact string reference: ${value}`);
  }
  return strings[idx];
}

function decodeValue(value, strings, shapes) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Invalid non-finite number in compact POI payload');
    }
    return value;
  }
  if (typeof value === 'string') {
    return decodeString(value, strings);
  }
  if (!Array.isArray(value)) {
    throw new TypeError('Invalid encoded value in compact POI payload');
  }
  if (value.length === 0) return [];

  const tag = value[0];
  if (typeof tag !== 'number' || !Number.isInteger(tag)) {
    throw new TypeError('Invalid encoded array/object tag in compact POI payload');
  }
  if (tag === -1) {
    const out = new Array(value.length - 1);
    for (let i = 1; i < value.length; i++) {
      out[i - 1] = decodeValue(value[i], strings, shapes);
    }
    return out;
  }
  if (tag < 0 || tag >= shapes.length) {
    throw new TypeError(`Out-of-bounds shape index: ${tag}`);
  }
  const shape = shapes[tag];
  if (value.length !== shape.length + 1) {
    throw new TypeError(`Shape arity mismatch for shape ${tag}`);
  }
  const obj = {};
  for (let i = 0; i < shape.length; i++) {
    setProp(obj, strings[shape[i]], decodeValue(value[i + 1], strings, shapes));
  }
  return obj;
}

function validateDictIndex(valIdx, dictLength, colName) {
  if (typeof valIdx !== 'number' || !Number.isInteger(valIdx) || valIdx < -1 || valIdx >= dictLength) {
    throw new TypeError(`Invalid dictionary index in column "${colName}"`);
  }
}

function expandColumn(records, colName, colSpec, strings, shapes) {
  if (!isPlainObject(colSpec)) {
    throw new TypeError(`Invalid column spec for "${colName}"`);
  }
  const count = records.length;

  if (Object.prototype.hasOwnProperty.call(colSpec, 'direct')) {
    const direct = colSpec.direct;
    if (!Array.isArray(direct) || direct.length !== count ||
        colSpec.dict !== undefined || colSpec.def !== undefined ||
        colSpec.idx !== undefined || colSpec.entries !== undefined) {
      throw new TypeError(`Invalid direct column "${colName}"`);
    }
    for (let i = 0; i < count; i++) {
      setProp(records[i], colName, decodeValue(direct[i], strings, shapes));
    }
    return;
  }

  const dict = colSpec.dict;
  if (!Array.isArray(dict)) {
    throw new TypeError(`Missing dict array in column "${colName}"`);
  }

  if (Object.prototype.hasOwnProperty.call(colSpec, 'idx')) {
    if (colSpec.def !== undefined || colSpec.entries !== undefined) {
      throw new TypeError(`Conflicting fields in dense column "${colName}"`);
    }
    const idx = colSpec.idx;
    if (!Array.isArray(idx) || idx.length !== count) {
      throw new TypeError(`Invalid dense idx array in column "${colName}"`);
    }
    for (let i = 0; i < count; i++) {
      const valIdx = idx[i];
      validateDictIndex(valIdx, dict.length, colName);
      if (valIdx >= 0) {
        setProp(records[i], colName, decodeValue(dict[valIdx], strings, shapes));
      }
    }
    return;
  }

  if (!Object.prototype.hasOwnProperty.call(colSpec, 'def')) {
    throw new TypeError(`Invalid column "${colName}": missing def or idx`);
  }
  const def = colSpec.def;
  validateDictIndex(def, dict.length, colName);

  const rowIndices = new Array(count).fill(def);
  if (Object.prototype.hasOwnProperty.call(colSpec, 'entries')) {
    const entries = colSpec.entries;
    if (!Array.isArray(entries)) {
      throw new TypeError(`Invalid sparse entries in column "${colName}"`);
    }
    const seen = new Set();
    for (let i = 0; i < entries.length; i++) {
      const pair = entries[i];
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new TypeError(`Invalid sparse entry in column "${colName}"`);
      }
      const [rowIdx, valIdx] = pair;
      if (typeof rowIdx !== 'number' || !Number.isInteger(rowIdx) || rowIdx < 0 || rowIdx >= count) {
        throw new TypeError(`Invalid sparse row index in column "${colName}"`);
      }
      if (seen.has(rowIdx)) {
        throw new TypeError(`Duplicate sparse row index ${rowIdx} in column "${colName}"`);
      }
      seen.add(rowIdx);
      validateDictIndex(valIdx, dict.length, colName);
      rowIndices[rowIdx] = valIdx;
    }
  }

  for (let i = 0; i < count; i++) {
    const valIdx = rowIndices[i];
    if (valIdx >= 0) {
      setProp(records[i], colName, decodeValue(dict[valIdx], strings, shapes));
    }
  }
}

/**
 * Losslessly expands a `_runtimeCompactPois: 1` payload back into the standard
 * `pois.json` structure. Non-compact inputs are returned unchanged; malformed
 * compact inputs throw a `TypeError`.
 */
export function expandRuntimePois(data) {
  if (!isPlainObject(data) || data._runtimeCompactPois !== COMPACT_VERSION) {
    return data;
  }

  const compact = data.records;
  if (!isPlainObject(compact)) {
    throw new TypeError('Invalid compact POI catalog: records must be an object');
  }

  const { count, strings, shapes, columns } = compact;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
    throw new TypeError('Invalid compact POI catalog: count must be a non-negative integer');
  }
  if (!Array.isArray(strings) || !strings.every((s) => typeof s === 'string')) {
    throw new TypeError('Invalid compact POI catalog: strings must be a string array');
  }
  if (!Array.isArray(shapes)) {
    throw new TypeError('Invalid compact POI catalog: shapes must be an array');
  }
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i];
    if (!Array.isArray(shape)) {
      throw new TypeError(`Invalid compact POI shape at index ${i}`);
    }
    const seenKeys = new Set();
    for (let j = 0; j < shape.length; j++) {
      const k = shape[j];
      if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k >= strings.length) {
        throw new TypeError(`Invalid string index ${k} in shape ${i}`);
      }
      if (seenKeys.has(k)) {
        throw new TypeError(`Duplicate string index ${k} in shape ${i}`);
      }
      seenKeys.add(k);
    }
  }
  if (!isPlainObject(columns)) {
    throw new TypeError('Invalid compact POI catalog: columns must be an object');
  }

  const records = new Array(count);
  for (let i = 0; i < count; i++) records[i] = {};

  for (const colName of Object.keys(columns)) {
    expandColumn(records, colName, columns[colName], strings, shapes);
  }

  const { _runtimeCompactPois, records: _compactRecords, ...rest } = data;
  return {
    ...rest,
    records,
  };
}

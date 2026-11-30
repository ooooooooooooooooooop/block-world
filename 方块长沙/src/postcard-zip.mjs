const crcTable = Uint32Array.from({length:256}, (_, index) => {
  let crc = index;
  for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

export function sanitizeZipEntryName(raw, fallback = 'entry') {
  const cleaned = String(raw ?? '').replaceAll('\\', '/').split('/').pop()
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  return cleaned || fallback;
}

export async function storeZip(entries, current = () => true) {
  const local = [], central = [], encoder = new TextEncoder(), used = new Set();
  let offset = 0, directorySize = 0;
  const limit = 0xffffffff;
  if (entries.length >= 0xffff) throw new RangeError('ZIP32 entry limit');
  for (const {name, blob} of entries) {
    const base = sanitizeZipEntryName(name, `entry-${local.length / 3 + 1}`);
    let unique = base;
    if (used.has(unique)) {
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext = dot > 0 ? base.slice(dot) : '';
      let n = 2;
      while (used.has(`${stem}-${n}${ext}`)) n++;
      unique = `${stem}-${n}${ext}`;
    }
    used.add(unique);
    const filename = encoder.encode(unique);
    const size = blob.size;
    const nextOffset = offset + 30 + filename.length + size;
    directorySize += 46 + filename.length;
    if (filename.length > 0xffff || nextOffset + directorySize + 22 >= limit)
      throw new RangeError('ZIP32 size limit');
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    if (!current()) return;
    const header = new DataView(new ArrayBuffer(30));
    const record = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x04034b50, true);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true);
    // Store method and DOS time are zero. DOS date is 1980-01-01.
    header.setUint16(12, 33, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, size, true);
    header.setUint32(22, size, true);
    header.setUint16(26, filename.length, true);
    new Uint8Array(record.buffer, 6, 22).set(new Uint8Array(header.buffer, 4, 22));
    record.setUint16(28, filename.length, true);
    record.setUint32(42, offset, true);
    local.push(header.buffer, filename, blob);
    central.push(record.buffer, filename);
    offset = nextOffset;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], {type:'application/zip'});
}

export async function exportPostcardZip(cards, {current, render}) {
  const entries = [];
  for (const [index, {photo, layout, name}] of cards.entries()) {
    if (!current()) return;
    const blob = await render(photo, {batch:layout});
    // Numbering prevents collisions when legacy photo IDs share a prefix.
    entries.push({name:`${String(index + 1).padStart(3,'0')}-${name}`, blob});
  }
  if (current()) return storeZip(entries, current);
}

export function createExportLock() {
  let pending = false;
  return {
    get pending() { return pending; },
    async run(task) {
      if (pending) return;
      pending = true;
      try { return await task(); }
      finally { pending = false; }
    },
  };
}

export function downloadBlob(blob, filename, doc = globalThis.document) {
  const anchor = doc.createElement('a'), view = doc.defaultView;
  const url = view.URL.createObjectURL(blob);
  let clicked = false;
  try {
    anchor.href = url;
    anchor.download = filename;
    doc.body.append(anchor);
    anchor.click();
    clicked = true;
  } finally {
    anchor.remove();
    if (clicked) view.setTimeout(() => view.URL.revokeObjectURL(url), 20_000);
    else view.URL.revokeObjectURL(url);
  }
}

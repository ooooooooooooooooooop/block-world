/** All coordinates are in the venue's local XZ plane. Runtime partitions are axis aligned. */
function clearSight(from, to, walls) {
  return !walls.some(box => {
    let near = 0, far = 1;
    for (const axis of ['x', 'z']) {
      const delta = to[axis] - from[axis];
      const offset = box[axis] - from[axis];
      const extent = (axis === 'x' ? box.halfX : box.halfZ) + 0.06;
      if (Math.abs(delta) < 1e-9) {
        if (Math.abs(offset) > extent) return false;
        continue;
      }
      const a = (offset - extent) / delta, b = (offset + extent) / delta;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    return near <= far;
  });
}

export function resolveHospitalEntryYaw(instance, fallback = 0) {
  return instance?.hospitalLayout?.entryYaw ?? fallback;
}

export function hospitalBenchRejection(p, doors, counter, solids) {
  if (doors.some(d => Math.hypot(p.x - d.x, p.z - d.z) < 1.35)) return 'door';
  if (Math.hypot(p.x - counter.x, p.z - counter.z) <= 1.55) return 'counter';
  // 1.16 x 0.54 m seat rotated along the side wall, with walking clearance.
  if (solids.some(b => {
    const c = Math.abs(b.cos), s = Math.abs(b.sin);
    return Math.abs(p.x - b.x) < 0.34 + c * b.halfX + s * b.halfZ &&
      Math.abs(p.z - b.z) < 0.64 + s * b.halfX + c * b.halfZ;
  })) return 'collision';
  return null;
}

export function planHospitalLayout({ entrance, reception, counter, clerkZ, signZ, rooms, doors, colliders }) {
  const walls = colliders.filter(b => /^(ext|partition)-wall-/.test(b.id));
  const rejected = {};
  const reject = key => { rejected[key] = (rejected[key] ?? 0) + 1; };
  const clerk = { x: counter.x, z: clerkZ };
  const sign = { x: counter.x, z: signZ };
  const solids = [...colliders];
  // Stay behind the desk. A blocked wall sign can hang over the counter instead.
  const offsets = [0];
  for (let d = 0.2; d <= counter.width / 2 - 0.3; d += 0.2) offsets.push(-d, d);
  let visibleClerk = offsets.map(dx => ({ x: counter.x + dx, z: clerkZ })).find(p =>
    clearSight(entrance, p, walls) && !walls.some(b =>
      Math.abs(p.x - b.x) < b.halfX + 0.24 && Math.abs(p.z - b.z) < b.halfZ + 0.24));
  if (!visibleClerk && reception) {
    // In deep rooms, greet visitors beside the reception opening, clear of the queue.
    const front = reception.z + reception.depth;
    for (let z = front - 1.4; z > counter.z + counter.depth / 2 + 0.5 && !visibleClerk; z -= 0.2) {
      for (let x = reception.x + 0.5; x < reception.x + reception.width - 0.5; x += 0.2) {
        const p = { x, z };
        if (Math.abs(x - counter.x) < 0.95 || hospitalBenchRejection(p, doors, counter, solids)) continue;
        if (clearSight(entrance, p, walls)) { visibleClerk = p; break; }
      }
    }
  }
  if (visibleClerk) Object.assign(clerk, visibleClerk);
  else reject('clerkOccluded');
  if (!clearSight(entrance, sign, walls)) sign.z = counter.z + counter.depth / 2;
  if (reception && !clearSight(entrance, sign, walls)) {
    sign.z = reception.z + reception.depth + 0.14;
  }
  const visibleSign = clearSight(entrance, sign, walls);
  if (!visibleSign) reject('signOccluded');
  const target = visibleClerk ?? (visibleSign ? sign : null);
  const entryYaw = target ? Math.atan2(target.x - entrance.x, entrance.z - target.z) : null;
  const benches = [];
  for (const room of rooms) {
    if (room.width < 2.5 || room.depth < 1.6) { reject('narrow'); continue; }
    for (let dz = 0.8; dz <= room.depth - 0.8; dz += 0.32) {
      for (const side of [1, -1]) {
        const p = { x: room.x + (side > 0 ? room.width - 0.56 : 0.56),
          z: room.z + dz, yaw: -side * Math.PI / 2 };
        const reason = hospitalBenchRejection(p, doors, counter, solids);
        if (reason) { reject(reason); continue; }
        benches.push(p);
        solids.push({ ...p, halfX: 0.58, halfZ: 0.27, cos: 0, sin: 1 });
        if (benches.length === 2) break;
      }
      if (benches.length === 2) break;
    }
    if (benches.length === 2) break;
  }
  return { entryYaw, clerk, sign, benches, rejected };
}

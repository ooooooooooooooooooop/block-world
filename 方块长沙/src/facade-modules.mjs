import {resolveBuildingAsset, facadeLayout, FACADE_OPENINGS} from './building-assets.mjs';
import {buildingIdentity} from './building-dimensions.mjs';
import {FACADE_RULES} from './building-facade.mjs';

// Development presentation profiles, not measurements of real window positions.
export const FACADE_MODULE_RULES = Object.freeze({range: 180, verticalRange: 58, capacity: 2048, refreshMetres: 6,
  profiles: FACADE_OPENINGS});

function distanceToSegment(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], length2 = dx * dx + dz * dz;
  const t = length2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2)) : 0;
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}

export function facadeModuleSource(building, dimensions, baseElevation, entry) {
  const asset = resolveBuildingAsset(building), layout = facadeLayout(dimensions, asset, FACADE_RULES);
  const footprint = building.facadeFootprint ?? building.sourceFootprint ?? building;
  return {building, dimensions, baseElevation, layout, family: asset.family, sourceType: asset.sourceType, sourceKey: asset.sourceKey ?? buildingIdentity(building),
    entry: {key: entry.key, originX: entry.originX, originZ: entry.originZ, size: entry.terrain?.size ?? entry.size ?? 1024},
    rings: [footprint.polygon, ...(footprint.holes ?? [])]};
}

export function planFacadeModules(sources, observer, rules = FACADE_MODULE_RULES) {
  const candidates = [], seen = new Set();
  for (const source of sources) {
    const profile = rules.profiles[source.family]; if (!profile || !source.sourceType) continue;
    const {building, dimensions, layout, entry, baseElevation} = source;
    if (!(layout.upperFloorHeight > 0) || !Number.isFinite(baseElevation)) continue;
    const solidRings = [building.polygon, ...(building.holes ?? [])];
    const minY = dimensions.minHeightMeters ?? 0, maxY = dimensions.geometryTopMeters ?? dimensions.heightMeters;
    for (const [ringIndex, ring] of source.rings.entries()) {
      let area = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a[0] * b[1] - b[0] * a[1]; }
      const outward = (area >= 0 ? 1 : -1) * (ringIndex ? -1 : 1);
      for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex++) {
        const a = ring[edgeIndex], b = ring[(edgeIndex + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
        if (length < 1 || distanceToSegment(observer.x, observer.z, a, b) > rules.range) continue;
        const nx = outward * dz / length, nz = -outward * dx / length;
        // Keep canonical texture bay spacing; chunk boundaries never restart it.
        const reverse = a[0] > b[0] || a[0] === b[0] && a[1] > b[1];
        const start = reverse ? b : a, tx = (reverse ? -dx : dx) / length, tz = (reverse ? -dz : dz) / length;
        const width = layout.bayWidth * (profile.frame[2]-profile.frame[0])/64;
        if (width < .4 || width > length) continue;
        const rowStart = Math.max(0, Math.floor((observer.y - rules.verticalRange - baseElevation - layout.baseTop) / layout.upperFloorHeight));
        const rowEnd = Math.min(layout.floorCount - (layout.groundFloorHeight > 0 ? 1 : 0), Math.ceil((observer.y + rules.verticalRange - baseElevation - layout.baseTop) / layout.upperFloorHeight));
        const rows=[];
        if(profile.ground&&layout.groundFloorHeight>0)rows.push({label:'ground',base:layout.minHeightMeters,height:layout.groundFloorHeight});
        for(let row=rowStart;row<rowEnd;row++)rows.push({label:row,base:layout.baseTop+row*layout.upperFloorHeight,height:layout.upperFloorHeight});
        for (let bay = 0; (bay + .5) * layout.bayWidth + width / 2 <= length + 1e-5; bay++) {
          const along = (bay + .5) * layout.bayWidth, x = start[0] + tx * along, z = start[1] + tz * along;
          const ownerX = x - nx * .01, ownerZ = z - nz * .01;
          if (ownerX < entry.originX || ownerX >= entry.originX + entry.size || ownerZ < entry.originZ || ownerZ >= entry.originZ + entry.size) continue;
          const distance = Math.hypot(x - observer.x, z - observer.z); if (distance > rules.range) continue;
          if (!solidRings.some(ring => ring.some((a, i) => distanceToSegment(x, z, a, ring[(i + 1) % ring.length]) < .03))) continue;
          for (const row of rows) {
            const height=row.height*(profile.frame[3]-profile.frame[1])/64,bottom=row.base+row.height*profile.frame[1]/64;
            if(height<.4||Math.abs(baseElevation+bottom+height/2-observer.y)>rules.verticalRange)continue;
            if (bottom < minY - 1e-6 || bottom + height > maxY + 1e-6) continue;
            const end = reverse ? a : b;
            const id = `${source.sourceKey}:${start[0]},${start[1]}:${end[0]},${end[1]}:${row.label}:${bay}`;
            if (seen.has(id)) continue; seen.add(id);
            candidates.push({id, buildingId: source.sourceKey, chunkKey: entry.key, modelId: profile.modelId,
              position: [x + nx * .075, baseElevation + bottom, z + nz * .075], dimensions: [width, height, .12],
              yaw: Math.atan2(nx, nz), normal: [nx, nz], family: source.family, level:row.label, distance,
              basis: 'authored facade profile; source footprint and height; not surveyed windows'});
          }
        }
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  return {instances: candidates.slice(0, rules.capacity), candidates: candidates.length, limited: candidates.length > rules.capacity};
}

import * as THREE from 'three';
import {loadCityModelCatalog,loadCityModels} from './model-assets.mjs';
import {registerWalkConnection} from './walk-connections.mjs';

// Integrate polygon area, not its vertices: adding map nodes must not rotate
// an object. Work near a local origin before taking second moments.
export function sourcePolygonFrame(polygon) {
  if (!polygon?.length || polygon.length < 3) throw new TypeError('Source footprint needs a polygon');
  const origin=polygon[0],p=polygon.map(([x,z])=>[x-origin[0],z-origin[1]]);
  let area2=0,cx=0,cz=0,xx=0,zz=0,xz=0;
  for(let i=0;i<p.length;i++){
    const a=p[i],b=p[(i+1)%p.length],q=a[0]*b[1]-b[0]*a[1];area2+=q;
    cx+=(a[0]+b[0])*q;cz+=(a[1]+b[1])*q;
    xx+=(a[0]*a[0]+a[0]*b[0]+b[0]*b[0])*q;zz+=(a[1]*a[1]+a[1]*b[1]+b[1]*b[1])*q;
    xz+=(2*a[0]*a[1]+a[0]*b[1]+b[0]*a[1]+2*b[0]*b[1])*q;
  }
  if(Math.abs(area2)<1e-8)throw new RangeError('Degenerate source footprint');
  cx/=3*area2;cz/=3*area2;xx=xx/(6*area2)-cx*cx;zz=zz/(6*area2)-cz*cz;xz=xz/(12*area2)-cx*cz;
  const angle=.5*Math.atan2(2*xz,xx-zz);
  return {centre:[origin[0]+cx,origin[1]+cz],angle,axis:[Math.cos(angle),Math.sin(angle)]};
}

export function alignSourceModelPose(supportPolygon,sourceFootprint,sourceFront,worldFrontQuadrant) {
  if(sourceFront?.length!==2||!sourceFront.every(Number.isFinite)||Math.hypot(...sourceFront)<1e-8)throw new TypeError('Source model needs an observed front vector');
  if(worldFrontQuadrant?.length!==2||!worldFrontQuadrant.every(n=>n===1||n===-1))throw new TypeError('Source model needs a documented world front quadrant');
  const local=sourcePolygonFrame(supportPolygon),world=sourcePolygonFrame(sourceFootprint);
  for(const yaw of[local.angle-world.angle,local.angle-world.angle+Math.PI]){
    const front=sourceModelPoint({x:0,z:0,yaw},...sourceFront);
    if(front.x*worldFrontQuadrant[0]>0&&front.z*worldFrontQuadrant[1]>0){
      const offset=sourceModelPoint({x:0,z:0,yaw},...local.centre);
      return{centre:[world.centre[0]-offset.x,world.centre[1]-offset.z],yaw,front,
        sourceFootprintCentre:world.centre,modelFootprintCentre:local.centre,worldFrontQuadrant,
        localAxis:local.axis,worldAxis:world.axis,
        basis:'Area-weighted source/model footprint centres and axes; observed source front selects the documented world quadrant; bearing remains estimated'};
    }
  }
  throw new RangeError('Observed front and footprint axes conflict with the documented world front quadrant');
}

// Geometry and physical boxes have the same bottom-centred metre frame.
// Placement rotates that frame once; it never stretches a loaded instance.
export function sourceModelPoint(site, x, z) {
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
  return {x: site.x + c * x + s * z, z: site.z - s * x + c * z};
}

export function sourceModelColliders(site, boxes, baseY) {
  if (![site.x, site.z, site.yaw, baseY].every(Number.isFinite)) throw new TypeError('Invalid source model placement');
  const alongX = Math.cos(site.yaw), alongZ = -Math.sin(site.yaw);
  return boxes.map((b, index) => {
    if (b.length !== 6 || !b.every(Number.isFinite) || b.slice(0, 3).some((n, i) => n >= b[i + 3])) throw new TypeError('Invalid source model solid');
    const p = sourceModelPoint(site, (b[0] + b[3]) / 2, (b[2] + b[5]) / 2);
    return {...p, alongX, alongZ, halfAlong: (b[3] - b[0]) / 2, halfAcross: (b[5] - b[2]) / 2,
      minY: baseY + b[1], maxY: baseY + b[4], kind: 'source-model-solid',
      id: `${site.id}:solid:${index}`, objectId: site.objectId, sourceModelId: site.modelId};
  });
}

// Replacement is explicit: a source reference alone does not claim ownership
// of its original building. This also keeps the sculpture's source untouched.
export function sourceModelOwnership(sites) {
  const buildings = new Set(), pois = new Set();
  for (const site of sites) {
    for (const key of site.replaces?.buildings ?? []) {
      if (!/^(way|relation)\/\d+$/.test(key) || buildings.has(key)) throw new TypeError('Invalid or duplicate source model building owner');
      buildings.add(key);
    }
    for (const id of site.replaces?.pois ?? []) {
      if (!site.poiIds?.includes(id) || pois.has(id)) throw new TypeError('Invalid or duplicate source model POI owner');
      pois.add(id);
    }
  }
  return {ownsBuilding: building => buildings.has(building.assetSource?.key), ownsPoi: poi => pois.has(poi.id)};
}

export function prepareSourceModelSite(site, model, entry, heightAt) {
  if (!site.id || !site.objectId || !site.sourceKey || !site.supportPolygon?.length ||
      ![site.x, site.z, site.yaw].every(Number.isFinite)) throw new TypeError('Invalid source model site');
  const polygon = site.supportPolygon.map(p => {const q = sourceModelPoint(site, ...p); return [q.x, q.z];});
  const blend = site.ground.blend;
  // The current grading interface owns a complete site in one source chunk.
  // Reject a split owner rather than giving its halves different datums.
  if (!(blend > 0) || polygon.some(([x, z]) => x - blend < entry.originX || x + blend > entry.originX + entry.terrain.size || z - blend < entry.originZ || z + blend > entry.originZ + entry.terrain.size)) throw new RangeError('Source model grading needs one complete source owner');
  const samples = polygon.map(([x, z]) => heightAt(entry, x, z)).sort((a, b) => a - b);
  if (!samples.every(Number.isFinite)) throw new RangeError('Source model has no supporting source terrain');
  const middle = Math.floor(samples.length / 2);
  const baseY = samples.length % 2 ? samples[middle] : (samples[middle - 1] + samples[middle]) / 2;
  return {site, baseY, polygon, modelSize: [...model.size],
    grading: {id: site.id + ':base-ground', objectId: site.objectId, targetY: baseY, blend,
      regions: [{polygon, holes: []}], exclusions: [], sourceKeys: [site.sourceKey], source: site.source,
      classification: 'authored-grading-scope', basis: 'Built source-model site; median perimeter DEM datum, derived finish and blend are estimates'}};
}

export function sourceModelApproaches(prepared, entry, heightAt) {
  const {site}=prepared;
  for (const path of site.approaches ?? []) {
    const points=path.points.map(p=>{const q=sourceModelPoint(site,...p);return {...q,y:heightAt(q.x,q.z),level:'ground',bind:'outdoor-ground',roadAccess:path.street===true};});
    const id=site.id+':'+path.id;
    const route={id,kind:'footway',width:path.width,points,authored:true,source:site.source};
    entry.navigationPaths??=[];entry.navigationPaths.push(route);
    registerWalkConnection(entry,{...route,objectId:site.objectId,spaceId:site.id+':public-ground',kind:'public-approach',anchorRole:path.role==='entrance'?'entrance':null,dimensionsEstimated:true,sourceVersion:site.assemblyVersion});
  }
}

const SCULPTURE_LIGHTING = {
  day: [0, 0], sunset: [.055, .025], night: [.16, .08],
  color: 0xffe9cd, washHeight: 1.6, estimated: true,
};

const MUSEUM_MODELS = new Map([
  ['hunan-museum', 'hunan-museum-exterior'],
  ['changsha-museum', 'changsha-museum-exterior'],
]);
const MUSEUM_GLAZING = {day: 0, sunset: .16, night: .32};

function sculptureMaterial(original, height, front, strengths) {
  const material = original.clone();
  material.userData.worldShared = true;
  material.userData.sculptureLighting = SCULPTURE_LIGHTING;
  const color = {value: new THREE.Color(SCULPTURE_LIGHTING.color)};
  const profile = {value: new THREE.Vector2(height, SCULPTURE_LIGHTING.washHeight)};
  const direction = {value: new THREE.Vector2(...front).normalize()};
  material.customProgramCacheKey = () => 'orange-isle-sculpture-uplight-v1';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {sculptureStrengths: strengths, sculptureColor: color, sculptureProfile: profile, sculptureFront: direction});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 sculptureNormal;\nvarying float sculptureHeight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nsculptureHeight = position.y;\nsculptureNormal = objectNormal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 sculptureNormal;
        varying float sculptureHeight;
        uniform vec2 sculptureStrengths, sculptureProfile, sculptureFront;
        uniform vec3 sculptureColor;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float heightFraction = clamp(sculptureHeight / sculptureProfile.x, 0.0, 1.0);
        float baseWash = 1.0 - smoothstep(0.0, sculptureProfile.y, sculptureHeight);
        float facing = max(0.0, dot(normalize(sculptureNormal).xz, sculptureFront));
        float uplight = mix(1.0, 0.25, heightFraction) * mix(0.4, 1.0, facing);
        totalEmissiveRadiance += sculptureColor * dot(sculptureStrengths, vec2(uplight, baseWash * mix(0.5, 1.0, facing)));`);
  };
  return material;
}

export async function createSourceModelKit({catalogUrl = '/assets/models/landmarks/catalog.json', anisotropy = 1, loadModels = loadCityModels, deferModels = false} = {}) {
  const eagerLibrary = deferModels ? null : await loadModels({catalogUrl, anisotropy});
  const catalog = eagerLibrary?.catalog ?? await loadCityModelCatalog(catalogUrl);
  const libraries = new Map(), pending = new Map();
  const solids = new Map();
  const getModel = id => (eagerLibrary ?? libraries.get(id)).get(id);
  let disposed = false;
  async function validateModel(definition, library) {
    const model = library.get(definition.id);
    if (!definition.metres?.every((n, i) => Number.isFinite(n) && Math.abs(n - model.size[i]) < 1e-4)) throw new RangeError('Source model calibration differs from loaded geometry');
    const response = await fetch(definition.collisionUrl);
    if (!response.ok) throw new Error('Source model collision HTTP ' + response.status);
    const collision = await response.json();
    if (collision.schemaVersion !== 1 || collision.units !== 'metres' || !collision.boxes?.length) throw new TypeError('Invalid source model collision data');
    return collision.boxes;
  }
  const sites = catalog.sites;
  let ownership;
  try {
    if (!Array.isArray(sites) || new Set(sites.map(s => s.id)).size !== sites.length) throw new TypeError('Invalid source model site catalogue');
    ownership = sourceModelOwnership(sites);
    if (eagerLibrary) {
      for (const definition of catalog.models) solids.set(definition.id, await validateModel(definition,eagerLibrary));
    } else {
      const ids = new Set(catalog.models.map(model => model.id));
      if (catalog.schemaVersion !== 1 || !ids.size || ids.size !== catalog.models.length ||
          catalog.models.some(model => !model.id || !model.url || !model.license) ||
          sites.some(site => !ids.has(site.modelId))) throw new TypeError('Invalid source model catalogue');
    }
  } catch (error) { eagerLibrary?.dispose(); throw error; }
  const sitesAt = (x,z,size) => sites.filter(site => site.x >= x && site.x < x+size && site.z >= z && site.z < z+size);
  function ensureModel(id) {
    if (pending.has(id)) return pending.get(id);
    const definition = catalog.models.find(model => model.id === id);
    const task = loadModels({catalogUrl, anisotropy, catalog:{...catalog,models:[definition]}}).then(async library => {
      try {
        const boxes = await validateModel(definition,library);
        if (disposed) throw new Error('Source model kit disposed');
        libraries.set(id,library);
        solids.set(id,boxes);
      } catch (error) {
        library.dispose();
        throw error;
      }
    }).finally(() => pending.delete(id));
    pending.set(id,task);
    return task;
  }
  const derived = new Map();
  const glazingByEntry = new Map();
  let glazingIntensity = MUSEUM_GLAZING.day;
  const strengths = {value: new THREE.Vector2()};
  const setGlazingIntensity = intensity => {
    glazingIntensity = intensity;
    for (const materials of glazingByEntry.values()) {
      for (const material of materials.values()) material.emissiveIntensity = intensity;
    }
  };
  const museumMaterial = (original, entry) => {
    // The GLB's material index 4 is named glazing. The loader splits its
    // primitives into separate parts, so their array indices are unrelated.
    if (original.name !== 'glazing') return original;
    if (!glazingByEntry.has(entry)) glazingByEntry.set(entry, new Map());
    const materials = glazingByEntry.get(entry);
    if (!materials.has(original)) {
      const material = original.clone();
      material.emissive.setHex(0xffd6a0);
      material.emissiveIntensity = glazingIntensity;
      // Keep shared textures under library ownership during disposeTree.
      materials.set(original, material);
    }
    return materials.get(original);
  };
  const releaseEntry = entry => {
    for (const material of glazingByEntry.get(entry)?.values() ?? []) material.dispose();
    glazingByEntry.delete(entry);
  };
  const litMaterial = (original, model, site) => {
    if (!derived.has(original)) derived.set(original, sculptureMaterial(original, model.size[1], site.sourceFront, strengths));
    return derived.get(original);
  };
  return {
    ...ownership,
    ensureChunk(x,z,size) {
      if (eagerLibrary) return;
      const ids = new Set(sitesAt(x,z,size).map(site => site.modelId).filter(id => !libraries.has(id)));
      if (ids.size) return Promise.all([...ids].map(ensureModel));
    },
    setTime(mode) {
      if (!['day', 'sunset', 'night'].includes(mode)) return;
      strengths.value.set(...SCULPTURE_LIGHTING[mode]);
      setGlazingIntensity(MUSEUM_GLAZING[mode]);
    },
    setLightingSample(sample) {
      const {a,b,weight}=sample.pmrem;
      const x=SCULPTURE_LIGHTING[a],y=SCULPTURE_LIGHTING[b];
      strengths.value.set(THREE.MathUtils.lerp(x[0],y[0],weight),THREE.MathUtils.lerp(x[1],y[1],weight));
      setGlazingIntensity(THREE.MathUtils.lerp(MUSEUM_GLAZING[a], MUSEUM_GLAZING[b], weight));
    },
    destinationPoints(objectId) {
      return sites.filter(s=>s.objectId===objectId).flatMap(s=>[{x:s.x,z:s.z},...(s.approaches??[]).flatMap(a=>a.points.map(p=>sourceModelPoint(s,p[0],p[1])))]);
    },
    prepare(entry, heightAt) {
      entry.sourceModelSites = sitesAt(entry.originX,entry.originZ,entry.terrain.size)
        .map(s => prepareSourceModelSite(s, getModel(s.modelId), entry, heightAt));
      entry.sourceModelFootprints = entry.sourceModelSites.map(p => ({polygon: p.polygon, holes: [], objectId: p.site.objectId}));
      return entry.sourceModelSites.map(p => p.grading);
    },
    decorate(entry, heightAt) {
      entry.sourceModels = [];
      for (const prepared of entry.sourceModelSites ?? []) {
        const {site, baseY} = prepared, model = getModel(site.modelId), group = new THREE.Group();
        group.name = site.id; group.position.set(site.x - entry.originX, baseY, site.z - entry.originZ); group.rotation.y = site.yaw;
        for (const part of model.parts) {
          let material = part.material;
          if (site.id === 'orange-isle-sculpture' && site.modelId === 'orange-isle-youth-sculpture') {
            material = Array.isArray(material) ? material.map(m => litMaterial(m, model, site)) : litMaterial(material, model, site);
          } else if (MUSEUM_MODELS.get(site.id) === site.modelId) {
            material = Array.isArray(material) ? material.map(m => museumMaterial(m, entry)) : museumMaterial(material, entry);
          }
          const mesh = new THREE.Mesh(part.geometry, material);
          mesh.castShadow = mesh.receiveShadow = true; mesh.userData.sharedGeometry = true; group.add(mesh);
        }
        const collision = sourceModelColliders(site, solids.get(site.modelId), baseY);
        group.userData.sourceModel = {id: site.id, objectId: site.objectId, modelId: site.modelId,
          dimensionsMetres: model.size, source: site.source, sourceVersion: catalog.version,
          pose: {x: site.x, y: baseY, z: site.z, yaw: site.yaw}, poseBasis: site.poseBasis,
          sourceKey: site.sourceKey, colliderCount: collision.length};
        entry.group.add(group); entry.furniture ??= []; entry.furniture.push(...collision);
        entry.sourceModels.push({...group.userData.sourceModel, root: group, prepared});
        sourceModelApproaches(prepared,entry,heightAt);
      }
    },
    definitions(entry) {
      return (entry.sourceModels ?? []).map(({root, prepared}) => ({root, objectId: prepared.site.objectId,
        name: prepared.site.name, kind: 'source-model', poiIds: prepared.site.poiIds,
        sourceKeys: [prepared.site.sourceKey], source: prepared.site.source, observation: prepared.site.observation,
        sourceVersion:catalog.version}));
    },
    mapBuildings(entry) {
      return (entry.sourceModels??[]).filter(p=>p.prepared.site.replaces?.buildings?.length)
        .map(({prepared})=>({id:prepared.site.sourceKey,objectId:prepared.site.objectId,polygon:prepared.site.sourceFootprint,
          representation:'source-model-exterior',minY:prepared.baseY,maxY:prepared.baseY+prepared.modelSize[1]}));
    },
    evidence(entries) {
      const library = eagerLibrary?.evidence() ?? {version:catalog.version,units:'metres',
        models:catalog.models.flatMap(model => libraries.get(model.id)?.evidence().models ?? [])};
      return {version: catalog.version, library, instances: entries.flatMap(e => (e.sourceModels ?? []).map(({root, prepared, ...record}) => ({...record, owner: e.key, groundPolygon: prepared.polygon}))) };
    },
    releaseEntry,
    dispose() {
      disposed=true;
      for (const entry of glazingByEntry.keys()) releaseEntry(entry);
      for (const material of derived.values()) material.dispose();
      derived.clear();
      eagerLibrary?.dispose();
      for (const library of libraries.values()) library.dispose();
      libraries.clear();solids.clear();
    },
  };
}

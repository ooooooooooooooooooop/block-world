import {buildingTags} from './building-assets.mjs';
// Source claims, processed estimates and named evidence overrides remain distinct.
export function positiveMetres(value) {
  if (typeof value==='number') return Number.isFinite(value)&&value>0?value:null;
  if (typeof value!=='string') return null;
  const match=value.trim().match(/^([+]?(?:\d+\.?\d*|\.\d+))\s*(?:m|米)?$/i);
  const parsed=match?Number(match[1]):NaN;
  return Number.isFinite(parsed)&&parsed>0?parsed:null;
}
const first=values=>values.map(positiveMetres).find(value=>value!=null)??null;
export function buildingIdentity(building) {
  const id=typeof building==='object'?(building?.id??building?.osmId??building?.osm_id??building?.tags?.['@id']):building;
  return String(id??'').replace(/^(?:way|relation|node)\//,'');
}
const SHA256_RE = /^[a-f0-9]{64}$/;
const KEY_RE = /^(?:way|relation)\/(\d+)$/;
const VALIDATED_CATALOGS = new WeakSet();
// A single data catalog is shared by all streamed instances. Estimates keep
// their own identity/variance and never become raw OSM height claims.
export function expandRuntimeHeightEvidence(catalog) {
  if (!catalog || catalog._runtimeCompact !== 1) return catalog;
  const src = catalog.entries;
  if (!src || typeof src !== 'object' || Array.isArray(src)) throw new TypeError('Invalid building height evidence catalog');
  const entries = {};
  for (const key in src) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const match = KEY_RE.exec(key);
    const val = src[key];
    if (!match || !Array.isArray(val) || val.length < 2 || val.length > 3) {
      throw new TypeError('Invalid building height estimate ' + key);
    }
    const heightMeters = val[0], varianceMeters2 = val[1], footprintIoU = val.length === 3 ? val[2] : 1;
    if (typeof heightMeters !== 'number' || !Number.isFinite(heightMeters) || heightMeters <= 0 ||
      typeof varianceMeters2 !== 'number' || !Number.isFinite(varianceMeters2) || varianceMeters2 < 0 ||
      typeof footprintIoU !== 'number' || !Number.isFinite(footprintIoU) || footprintIoU <= 0 || footprintIoU > 1) {
      throw new TypeError('Invalid building height estimate ' + key);
    }
    entries[key] = {
      heightMeters,
      varianceMeters2,
      footprintIoU,
      recordId: 'osm' + match[1] + 'CHN',
    };
  }
  const {_runtimeCompact, _validated, ...rest} = catalog;
  const expanded = {...rest, entries};
  VALIDATED_CATALOGS.add(expanded);
  Object.defineProperty(expanded, '_validated', { value: true, writable: true, configurable: true, enumerable: false });
  return expanded;
}

export function validateBuildingHeightEvidence(catalog) {
  if (catalog == null) return null;
  if (catalog._runtimeCompact === 1) return expandRuntimeHeightEvidence(catalog);
  if (VALIDATED_CATALOGS.has(catalog)) return catalog;
  if (catalog.schemaVersion !== 1 || catalog.units !== 'metres' || catalog.method !== 'external-height-estimate' ||
    catalog.independentMeasurement !== false || catalog.reviewRequired !== true ||
    !SHA256_RE.test(catalog.sourceSha256 ?? '') || !catalog.provider || !catalog.license ||
    !catalog.entries || typeof catalog.entries !== 'object' || Array.isArray(catalog.entries)) {
    throw new TypeError('Invalid building height evidence catalog');
  }
  const policy = catalog.policy;
  if (!policy || ![policy.minFootprintIoU, policy.minHeightMeters, policy.maxRelativeStdDev].every(Number.isFinite) ||
    policy.minFootprintIoU < .95 || policy.minFootprintIoU > 1 || policy.minHeightMeters < 2.5 ||
    !(policy.maxRelativeStdDev > 0 && policy.maxRelativeStdDev <= .35)) throw new TypeError('Invalid building height eligibility policy');
  const minHeight = policy.minHeightMeters, minIoU = policy.minFootprintIoU, maxVarRatio = policy.maxRelativeStdDev * policy.maxRelativeStdDev;
  const entries = catalog.entries;
  for (const key in entries) {
    if (!Object.prototype.hasOwnProperty.call(entries, key)) continue;
    const entry = entries[key], match = KEY_RE.exec(key);
    if (!match || !entry || typeof entry !== 'object' || entry.recordId !== 'osm' + match[1] + 'CHN' ||
      typeof entry.heightMeters !== 'number' || !Number.isFinite(entry.heightMeters) || entry.heightMeters < minHeight ||
      typeof entry.varianceMeters2 !== 'number' || !Number.isFinite(entry.varianceMeters2) || entry.varianceMeters2 < 0 ||
      typeof entry.footprintIoU !== 'number' || !Number.isFinite(entry.footprintIoU) || entry.footprintIoU < minIoU || entry.footprintIoU > 1 ||
      entry.varianceMeters2 / (entry.heightMeters * entry.heightMeters) > maxVarRatio ||
      !SHA256_RE.test(entry.sourceFootprintSha256 ?? '')) throw new TypeError('Invalid building height estimate ' + key);
  }
  VALIDATED_CATALOGS.add(catalog);
  Object.defineProperty(catalog, '_validated', { value: true, writable: true, configurable: true, enumerable: false });
  return catalog;
}

export function resolveBuildingDimensions(building,overrides={},heightEvidence=null) {
  const b=building&&typeof building==='object'?building:{},known=overrides[buildingIdentity(building)],p=b.heightProvenance;
  const tags=buildingTags(b),finish=result=>volumeDimensions(verticalDimensions(result,tags),b);
  const raw=first([b.sourceHeightMeters,b.heightTag,tags.height,b.rawHeightTag,p?.rawHeightTag,p?.normalizedHeightMeters]);
  const processed=first([b.height,b.heightMeters,p?.adoptedHeightMeters]);
  const levels=first([b.sourceLevels,b.levelsTag,tags['building:levels'],b.rawBuildingLevelsTag,p?.rawBuildingLevelsTag,b.levels])??known?.sourceLevels??null;
  const source=raw??(p?null:processed)??known?.sourceHeightMeters??null;
  if(known) return finish({heightMeters:known.heightMeters,levels:known.levels,sourceHeightMeters:source,decision:known.decision,reviewRequired:known.reviewRequired});
  const estimate=heightEvidence?.entries?.[b.assetSource?.key],method=b.heightSource??p?.method;
  if(estimate&&raw==null&&levels==null&&(processed==null||method==='default-estimate')&&!b.structure&&
    !tags['building:part']&&!['roof','carport'].includes(tags.building))return finish({
      heightMeters:estimate.heightMeters,levels:null,sourceHeightMeters:null,decision:'external-height-estimate',reviewRequired:true,
      heightEvidence:{provider:heightEvidence.provider,recordId:estimate.recordId,varianceMeters2:estimate.varianceMeters2,
        footprintIoU:estimate.footprintIoU,independentMeasurement:false}});
  const height=raw??processed;
  if(height!=null) {
    const estimated=/estimate/.test(b.heightSource??p?.method??'');
    return finish({heightMeters:height,levels,sourceHeightMeters:source,
      decision:estimated?'retain-processed-estimate-needs-review':height>=300?'retain-source-needs-identity-review':'retain-source',
      reviewRequired:estimated||height>=300||Boolean(p?.reviewRequired)});
  }
  if(levels!=null) return finish({heightMeters:levels*3.0,levels,sourceHeightMeters:null,decision:'levels-estimate-needs-review',reviewRequired:true});
  return finish({heightMeters:6,levels,sourceHeightMeters:null,decision:'default-no-valid-source-height',reviewRequired:true});
}

// Source dimensions and a derived solid are different things. A podium/tower
// band must not replace the source height, or restart the facade on every band.
function volumeDimensions(source,building){
  if(!building.volumeBounds)return source;
  const {minHeight,maxHeight}=building.volumeBounds,facade=building.facadeBounds??{minHeight:source.minHeightMeters,maxHeight:source.heightMeters};
  if(![minHeight,maxHeight,facade.minHeight,facade.maxHeight].every(Number.isFinite)||
    minHeight<0||maxHeight<=minHeight||minHeight<facade.minHeight-1e-6||maxHeight>facade.maxHeight+1e-6||
    Math.abs(facade.maxHeight-source.heightMeters)>1e-6||facade.minHeight<0||facade.minHeight>=facade.maxHeight){
    throw new RangeError(`Invalid derived building volume ${building.assetSource?.key??building.id}`);
  }
  return {...source,geometryTopMeters:maxHeight,minHeightMeters:minHeight,bodyHeightMeters:maxHeight-minHeight,
    facadeMinHeightMeters:facade.minHeight,facadeBodyHeightMeters:facade.maxHeight-facade.minHeight,
    minHeightBasis:'derived-solid-band; source facade and top retained',
    verticalWarnings:[...source.verticalWarnings,'derived-volume-requires-place-review'],reviewRequired:true};
}

function verticalDimensions(result,tags){
  const warnings=[],minLevel=positiveMetres(tags['building:min_level'])??0;
  let minHeight=positiveMetres(tags.min_height)??0,basis=minHeight>0?'source-min-height':'ground';
  if(!minHeight&&minLevel&&result.levels>minLevel){minHeight=result.heightMeters*minLevel/result.levels;basis='source-min-level; estimated floor pitch';warnings.push('min-level-height-estimate');}
  if(['roof','carport'].includes(tags.building)&&!minHeight){minHeight=Math.max(0,result.heightMeters-.3);basis='source-shelter-type; authored 0.3m canopy thickness';warnings.push('shelter-thickness-estimate');}
  if(minHeight>=result.heightMeters){warnings.push('min-height-not-below-top; retain top; ignore invalid gap');minHeight=0;basis='invalid-min-height';}
  if(minLevel&&!(result.levels>minLevel))warnings.push('min-level-not-below-level-count');
  const roofShape=tags['roof:shape']??null;
  if(roofShape&&!['flat','none'].includes(roofShape))warnings.push('non-flat-roof-needs-complete-geometry-source');
  return {...result,minHeightMeters:minHeight,bodyHeightMeters:result.heightMeters-minHeight,
    minHeightBasis:basis,minLevel,visibleLevels:result.levels!=null?(result.levels>minLevel?result.levels-minLevel:1):null,
    roofShape,sourceRoofHeightMeters:positiveMetres(tags['roof:height']),verticalWarnings:warnings,
    reviewRequired:result.reviewRequired||warnings.length>0};
}

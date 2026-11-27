import {toWorld} from './geo.mjs';

export function compileDistrictBoundaries(geojson,origin) {
  const project=ring=>ring.map(([lon,lat])=>{const {x,z}=toWorld(lon,lat,origin);return [x,z];});
  return (geojson?.features??[]).flatMap(({id,properties,geometry})=>{
    const {name,relationId}=properties??{};
    const rings=geometry?.type==='Polygon'?[geometry.coordinates]:geometry?.type==='MultiPolygon'?geometry.coordinates:[];
    return name&&rings.length?[{id:String(relationId??id??name),name,polygons:rings.map(([outer,...holes])=>({polygon:project(outer),holes:holes.map(project)}))}]:[];
  });
}

function ringLocation({x,z},ring) {
  let inside=false;
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const [ax,az]=ring[j],[bx,bz]=ring[i];
    const dx=bx-ax,dz=bz-az,length=Math.hypot(dx,dz);
    if (length && Math.abs(dx*(z-az)-dz*(x-ax))/length<1e-6 &&
        x>=Math.min(ax,bx)-1e-6&&x<=Math.max(ax,bx)+1e-6&&z>=Math.min(az,bz)-1e-6&&z<=Math.max(az,bz)+1e-6) return 0;
    if ((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax) inside=!inside;
  }
  return inside?1:-1;
}

export function districtAt(position,districts) {
  let match=null;
  for (const {id,name,polygons} of districts) {
    let inside=false;
    for (const {polygon,holes} of polygons) {
      const outer=ringLocation(position,polygon);
      if (!outer) return null;
      if (outer<0) continue;
      const inner=holes.map(hole=>ringLocation(position,hole));
      if (inner.includes(0)) return null;
      if (!inner.includes(1)) inside=true;
    }
    if (inside) {
      if (match) return null;
      match={id,name};
    }
  }
  return match;
}

export function createArrivalBannerTracker() {
  let baseline,pending,since,active,expires,lastCrossing=-Infinity;
  function clear() {baseline=pending=active=null;}
  function reset() {clear();lastCrossing=-Infinity;}
  function update({now,district,newDiscoveries=[],visible=true}) {
    if (!visible) {clear();return null;}
    let crossing=null;
    if (!baseline&&district) baseline=district;
    if (!district||district.id===baseline?.id) pending=null;
    else if (pending?.id!==district.id) {pending=district;since=now;}
    else if (now-since>=1500) {
      if (now-lastCrossing>=6000) {
        crossing={kind:'district',...district};
        lastCrossing=now;
      }
      baseline=district;
      pending=null;
    }
    const discovery=newDiscoveries[0];
    const event=discovery?{kind:'discovery',...discovery}:crossing;
    if (event && (event.kind==='discovery'||active?.kind!=='discovery'||now>=expires)) {
      active=event;
      expires=now+2600;
    }
    if (now>=expires) active=null;
    return active??null;
  }
  return {reset,update};
}

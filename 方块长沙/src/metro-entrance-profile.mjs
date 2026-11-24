// Place-independent entrance geometry. Site adapters supply evidence-bearing records.
const profiles=new WeakMap();
export function entranceTreads(p) {
  if(profiles.has(p))return profiles.get(p);
  for(const key of ['width','length','depth','approach','landingLength'])if(!(Number.isFinite(p[key])&&p[key]>0))throw new RangeError(`Invalid entrance ${key}`);
  if(!(p.topRise>=0&&Number.isFinite(p.topRise))||p.landingLength>=p.length)throw new RangeError('Invalid entrance landing');
  for(const key of ['plinthSteps','stairSteps'])if(!(Number.isInteger(p[key])&&p[key]>0))throw new RangeError(`Invalid entrance ${key}`);
  const treads=[];
  for(let i=0;i<p.plinthSteps;i++)treads.push({kind:'approach',start:-p.approach+i*p.approach/p.plinthSteps,end:-p.approach+(i+1)*p.approach/p.plinthSteps,top:p.topRise*(i+1)/p.plinthSteps});
  treads.push({kind:'landing',start:0,end:p.landingLength,top:p.topRise});
  for(let i=0;i<p.stairSteps;i++)treads.push({kind:'descent',start:p.landingLength+i*(p.length-p.landingLength)/p.stairSteps,end:p.landingLength+(i+1)*(p.length-p.landingLength)/p.stairSteps,top:p.topRise-(p.topRise+p.depth)*(i+1)/p.stairSteps});
  const result=Object.freeze(treads.map(Object.freeze));
  if(Object.isFrozen(p))profiles.set(p,result);
  return result;
}
export function entranceProfileOffset(profile,along) {
  if(!Number.isFinite(along)||along < -profile.approach-1e-8||along>profile.length+1e-8)return null;
  const treads=entranceTreads(profile);
  return treads.find(t=>along<t.end-1e-8)?.top??treads.at(-1).top;
}
export function entranceLocal(exit,x,z) {
  const dx=x-exit.x,dz=z-exit.z;
  return {along:dx*exit.dx+dz*exit.dz,lateral:-dx*exit.dz+dz*exit.dx};
}
export function entrancePoint(exit,along,lateral=0) {
  return {x:exit.x+exit.dx*along-exit.dz*lateral,z:exit.z+exit.dz*along+exit.dx*lateral};
}
export function createMetroEntranceNetwork(records) {
  const ids=new Set();
  for(const exit of records) {
    if(ids.has(exit.id))throw new Error(`Duplicate entrance ${exit.id}`);ids.add(exit.id);
    if(![exit.x,exit.z,exit.dx,exit.dz].every(Number.isFinite)||Math.abs(Math.hypot(exit.dx,exit.dz)-1)>1e-7)throw new RangeError(`Invalid entrance frame ${exit.id}`);
    entranceTreads(exit.profile);
    if(!(Number.isFinite(exit.profile.boundaryBand)&&exit.profile.boundaryBand>=0))throw new RangeError(`Invalid entrance wall band ${exit.id}`);
  }
  const exits=Object.freeze([...records]);
  const polygons=Object.freeze(exits.map(exit=>{
    const p=exit.profile,points=[[-p.approach,-p.width/2],[p.length,-p.width/2],[p.length,p.width/2],[-p.approach,p.width/2]].map(([a,l])=>{const q=entrancePoint(exit,a,l);return Object.freeze([q.x,q.z]);});
    return Object.freeze({id:exit.id,points:Object.freeze(points),minX:Math.min(...points.map(p=>p[0])),maxX:Math.max(...points.map(p=>p[0])),minZ:Math.min(...points.map(p=>p[1])),maxZ:Math.max(...points.map(p=>p[1])),source:exit.source,sourcePhoto:exit.sourcePhoto,surveyed:exit.surveyed??false,dimensionsEstimated:exit.dimensionsEstimated??true,orientationEstimated:exit.orientationEstimated??true});
  }));
  function at(x,z,margin=0) {
    if(!Number.isFinite(x)||!Number.isFinite(z))return null;
    margin=Number.isFinite(margin)?Math.max(0,margin):0;
    for(const exit of exits) {const q=entranceLocal(exit,x,z),p=exit.profile;if(q.along>=-p.approach-margin-1e-8&&q.along<=p.length+margin+1e-8&&Math.abs(q.lateral)<=p.width/2+margin+1e-8)return {exit,...q};}
    return null;
  }
  return {exits,at,polygons:()=>polygons,
    offset(x,z){const q=at(x,z);return q?entranceProfileOffset(q.exit.profile,q.along):null;},
    boundary(x,z,referenceOffset){
      if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(referenceOffset)||referenceOffset>=-.72)return false;
      if(at(x,z))return false;
      return exits.some(exit=>{const q=entranceLocal(exit,x,z),p=exit.profile;return q.along>=0&&q.along<=p.length+p.boundaryBand&&Math.abs(q.lateral)<=p.width/2+p.boundaryBand;});
    }
  };
}

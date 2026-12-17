import * as THREE from 'three';
import {planFacadeWalls, sourceFacadeWalls, wallAlong, wallPoint} from './facade-wall-plan.mjs';

export const FACADE_RELIEF_RADIUS = Object.freeze({ultra: 450, high: 320, medium: 180, low: 0});
const slabDepth = .30, slabThickness = .25, parapetHeight = .90;
const seat = .025; // Sink the back face into the wall to avoid a coplanar seam.
const byDistance = (a, b) => a[0] - b[0];

function visibleSpans(wall, shell) {
  return shell.flatMap(edge => {
    if (edge.nx * wall.nx + edge.nz * wall.nz < .9999) return [];
    const onWall = ([x,z]) => Math.abs((x-wall.a[0])*wall.nx + (z-wall.a[1])*wall.nz) < .01;
    if (!onWall(edge.a) || !onWall(edge.b)) return [];
    const along = [wallAlong(wall,...edge.a), wallAlong(wall,...edge.b)].sort((a,b)=>a-b);
    const from = Math.max(0,along[0]), to = Math.min(wall.length,along[1]);
    return to-from > .06 ? [[from,to]] : [];
  }).sort(byDistance);
}

function roofInterior(polygon, holes, walls, x, z, radius) {
  const inside = ring => {
    let crossed = false;
    for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
      const [ax,az]=ring[i], [bx,bz]=ring[j];
      if ((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax) crossed=!crossed;
    }
    return crossed;
  };
  return inside(polygon) && !holes.some(inside) && walls.every(wall => {
    const [px,pz] = wallPoint(wall,THREE.MathUtils.clamp(wallAlong(wall,x,z),0,wall.length));
    return Math.hypot(x-px,z-pz) > radius;
  });
}

/** Coordinates are source-world metres [x,y,z]. Span endpoints are on the exposed face. */
export function facadeReliefEdges(plan) {
  return plan?.edges ?? {bands: [], corners: [], crown: []};
}

/** Compute presentation only. The original rings, dimensions and solid never change. */
export function planFacadeRelief(building,{baseElevation,dimensions,roof,layout,rules,roofDetails=false,office=false,seed=0,clearanceY=0}) {
  const {polygon,holes=[]} = building;
  const source = building.facadeFootprint ?? building.sourceFootprint ?? building;
  const walls = planFacadeWalls([source.polygon,...(source.holes??[])],{bayWidth:rules.bayWidth},rules);
  const shell = source===building ? walls : sourceFacadeWalls([polygon,...holes],rules);
  const wallTop = roof?.status==='pitched' ? roof.eavesMeters : roof?.topMeters ?? dimensions.geometryTopMeters ?? dimensions.heightMeters;
  const bottom = dimensions.minHeightMeters ?? 0;
  const floorHeight = layout?.upperFloorHeight ?? layout?.floorHeight ?? rules.floorHeight;
  const firstBand = layout?.groundFloorHeight > 0 ? layout.baseTop : (layout?.minHeightMeters ?? bottom)+floorHeight;
  const wallBase = Math.max(bottom,clearanceY);
  const bands=[], details=[], edges={bands:[],corners:[],crown:[]}, seenCorners=new Set();
  const bounds=new THREE.Box2().setFromPoints(polygon.map(([x,z])=>new THREE.Vector2(x,z))).expandByScalar(slabDepth);
  const roofAllowed=roofDetails && roof?.status==='flat' && roof.sourceShape!=='none';
  const point=(wall,along,y,depth)=>{const [x,z]=wallPoint(wall,along,depth);return [x,baseElevation+y,z];};
  if (!Number.isFinite(baseElevation) || !(wallTop > bottom) || !(floorHeight > 0)) return {bands,details,edges,bounds};

  const addBox=(boxes,wall,from,to,y,height,depth,kind)=>{
    const centre=point(wall,(from+to)/2,y,(depth-seat)/2);
    boxes.push({centre,size:[to-from,height,depth+seat],yaw:-Math.atan2(wall.tz,wall.tx),kind});
  };
  for (const wall of walls) {
    for (const [from,to] of (source===building?[[0,wall.length]]:visibleSpans(wall,shell))) {
      const span=(y,depth)=>({start:point(wall,from,y,depth),end:point(wall,to,y,depth),runId:wall.runId});
      for (let y=firstBand;y+slabThickness/2<wallTop;y+=floorHeight) {
        if (y-slabThickness/2<wallBase || y<=bottom) continue;
        addBox(bands,wall,from,to,y,slabThickness,slabDepth,'slab');
        edges.bands.push(span(y,slabDepth));
      }
      const {start,count,pitch}=layout?.projectionVersion===2
        ?{start:0,count:Math.ceil(wall.runLength/rules.bayWidth),pitch:rules.bayWidth}
        :wall.bays;
      const runFrom=wall.runOffset+(wall.runDirection>0?from:wall.length-to);
      const runTo=runFrom+to-from;
      for (let bay=Math.max(1,Math.ceil((runFrom-start)/pitch));pitch>0 && bay<count;bay++) {
        const station=start+bay*pitch;
        if (station>runTo) break;
        const along=wall.runDirection>0?station-wall.runOffset:wall.length-(station-wall.runOffset);
        if (along-.075<from || along+.075>to || wallTop-wallBase<.4) continue;
        addBox(details,wall,along-.075,along+.075,(wallBase+wallTop)/2,wallTop-wallBase,.20,'rib');
      }
      const crownY=wallTop+(roofAllowed?parapetHeight:0);
      edges.crown.push(span(crownY,roofAllowed ? .12 : 0));
      if (roofAllowed) addBox(details,wall,from,to,wallTop+parapetHeight/2,parapetHeight,.12,'parapet');
      for (const along of [from,to]) {
        if (!(wall.hardStart&&along<.001 || wall.hardEnd&&along>wall.length-.001)) continue;
        const corner=point(wall,along,crownY,0), key=corner.join(':');
        if (!seenCorners.has(key)) { seenCorners.add(key); edges.corners.push(corner); }
      }
    }
  }

  // Clipped volumes share a source roof. Only an intact roof receives equipment.
  if (roofAllowed && !building.sourceFootprint && bounds.max.x-bounds.min.x>5 && bounds.max.y-bounds.min.y>5) {
    const {x,y:z}=bounds.getCenter(new THREE.Vector2());
    const addRoof=(dx,dz,size,kind)=>{
      if (!roofInterior(polygon,holes,shell,x+dx,z+dz,Math.hypot(size[0],size[2])/2+.35)) return;
      details.push({centre:[x+dx,baseElevation+wallTop+size[1]/2,z+dz],size,yaw:0,kind});
    };
    addRoof(0,0,[2.4,1.12,1.6],'equipment');
    addRoof(2.5,0,[1.35,1.45,1.35],'tank');
    if (office && seed%3===0) {
      addRoof(-2.25,1,[1.35,.42,1.05],'planting');
      addRoof(-3.23,.84,[.85,.68,.88],'planting');
      addRoof(-2.16,1.82,[1.15,.54,.82],'planting');
    }
  }
  return {bands,details,edges,bounds};
}

const noRaycast=()=>{};
const defaultColours={slab:0xc2b8a8,rib:0xadb4b5,parapet:0xb9b0a2,equipment:0x9ca6ac,tank:0xa4b5bf,planting:0x668657};

export function createFacadeReliefChunk(plans,{originX,originZ}) {
  const root=new THREE.Group();
  root.name='city-facade-relief';
  root.userData={decorative:true,estimated:true,
    facadeReliefEdges:plans.map(plan=>({
      buildingId:plan.buildingId,family:plan.family,edges:facadeReliefEdges(plan),
    })),
  };
  let oldSelection=[];
  const camera=new THREE.Vector2(), matrix=new THREE.Matrix4(), quat=new THREE.Quaternion(), up=new THREE.Vector3(0,1,0);
  const bounds=plans.reduce((box,plan)=>box.union(plan.bounds),new THREE.Box2());
  const position=new THREE.Vector3(), size=new THREE.Vector3();
  const batches=['bands','details'].flatMap(key=>{
    const capacity=plans.reduce((count,plan)=>count+plan[key].length,0);
    if (!capacity) return [];
    const geometry=new THREE.BoxGeometry(1,1,1);
    // One group per face is useful only for material arrays.
    geometry.clearGroups();
    const mesh=new THREE.InstancedMesh(geometry,new THREE.MeshStandardMaterial({roughness:.86}),capacity);
    mesh.name=`city-facade-relief-${key}`;
    mesh.userData={decorative:true,estimated:true,facadeRelief:true};
    mesh.raycast=noRaycast;
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count=0;
    mesh.visible=false;
    root.add(mesh);
    return [{key,mesh}];
  });
  const colour=new THREE.Color();
  // Allocate colour attributes before any render/streaming warm-up.
  for (const {mesh} of batches) {
    mesh.setColorAt(0,colour);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  function sync(x,z,quality) {
    const radius=FACADE_RELIEF_RADIUS[quality]??0;
    camera.set(x,z);
    const selection=radius>0 && bounds.distanceToPoint(camera)<=radius
      ? plans.filter(plan=>plan.bounds.distanceToPoint(camera)<=radius) : [];
    if (selection.length===oldSelection.length && selection.every((plan,i)=>plan===oldSelection[i])) return false;
    oldSelection=selection;
    for (const {key,mesh} of batches) {
      let index=0;
      for (const plan of selection) for (const box of plan[key]) {
        const [x,y,z]=box.centre;
        position.set(x-originX,y,z-originZ);
        quat.setFromAxisAngle(up,box.yaw);
        matrix.compose(position,quat,size.fromArray(box.size));
        mesh.setMatrixAt(index,matrix);
        mesh.setColorAt(index++,colour.set(plan.colours?.[box.kind]??defaultColours[box.kind]));
      }
      mesh.count=index;
      mesh.visible=index>0;
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.needsUpdate=true;
      if (index) mesh.computeBoundingSphere();
    }
    return true;
  }
  return {root,sync};
}

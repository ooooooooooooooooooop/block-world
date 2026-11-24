import {createPassageLayout,boundarySegment,PASSAGE_WALL_THICKNESS} from './space-boundaries.mjs';
import {surfaceRing,createSurfaceOpenings} from './surface-openings.mjs';

// Constant-width authored corridors. Source connections choose the path;
// this only constructs its metre-based outline with bounded mitred corners.
export function passageCorridor(points,width){
 if(points.length<2||!Number.isFinite(width)||width<=0||points.some(p=>p.length!==2||!p.every(Number.isFinite)))throw new RangeError('Invalid passage corridor');
 const normals=points.slice(1).map((p,i)=>{const a=points[i],dx=p[0]-a[0],dz=p[1]-a[1],len=Math.hypot(dx,dz);if(len<1e-5)throw new RangeError('Repeated corridor point');return[-dz/len,dx/len];});
 const offsets=points.map((p,i)=>{if(!i)return normals[0];if(i===points.length-1)return normals.at(-1);const a=normals[i-1],b=normals[i],sum=[a[0]+b[0],a[1]+b[1]],den=sum[0]*b[0]+sum[1]*b[1];if(den<.2)throw new RangeError('Passage turn requires a separate room');return[sum[0]/den,sum[1]/den];});
 return surfaceRing([...points.map((p,i)=>p.map((v,k)=>v+offsets[i][k]*width/2)),...points.map((p,i)=>p.map((v,k)=>v-offsets[i][k]*width/2)).reverse()]);
}
// The path and physical frame use the same evaluated opening dimensions.
export function passageArchLayout({width,clearHeight,mainSide,profile}){
 const keys=['referenceWidth','mainCentre','mainWidth','minorCentre','minorWidth','springDrop','trimThickness','depth'];
 if(![width,clearHeight].every(v=>Number.isFinite(v)&&v>0)||![-1,1].includes(mainSide)||!profile||keys.some(k=>!Number.isFinite(profile[k])||profile[k]<=0))throw new RangeError('Invalid passage arch profile');
 const scale=width/profile.referenceWidth,springHeight=clearHeight-profile.springDrop*scale;
 if(springHeight<=0)throw new RangeError('Passage arch does not fit its opening');
 const trimThickness=profile.trimThickness*scale,arches=[{role:'main',centre:mainSide*profile.mainCentre*scale,width:profile.mainWidth*scale},{role:'minor',centre:-mainSide*profile.minorCentre*scale,width:profile.minorWidth*scale}];
 if(arches.some(a=>Math.abs(a.centre)+a.width/2+trimThickness/2>width/2+1e-6||springHeight+a.width/2+trimThickness/2>clearHeight+1e-6))throw new RangeError('Passage arch exceeds its opening');
 return{width,clearHeight,springHeight,trimThickness,depth:profile.depth,arches};
}
export function createPassageNetwork({id,rooms,ports,links,floorY,peers=[],thickness=PASSAGE_WALL_THICKNESS}){
 if(!id||!Number.isFinite(floorY)||new Set(rooms.map(r=>r.id)).size!==rooms.length||new Set(ports.map(p=>p.id)).size!==ports.length)throw new RangeError('Invalid passage network');
 const byId=new Map(rooms.map(r=>[r.id,r])),byPort=new Map(ports.map(p=>[p.id,p])),heads=new Map();
 if(ports.some(p=>!byId.has(p.room)))throw new RangeError('Missing passage interface room');
 for(const[a,b]of links){const u=byPort.get(a),v=byPort.get(b);if(!u||!v||u.room===v.room||!byId.has(u.room)||!byId.has(v.room))throw new RangeError('Missing passage interface');const same=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])<1e-5;if(!(same(u.a,v.a)&&same(u.b,v.b)||same(u.a,v.b)&&same(u.b,v.a)))throw new RangeError('Passage interface endpoints do not coincide');const head=Math.min(byId.get(u.room).clearHeight,byId.get(v.room).clearHeight);heads.set(a,head);heads.set(b,head);}
 const peerCuts=new Map(peers.map(p=>[p.id,createSurfaceOpenings([{...p,layers:['peer']}])]));
 const layouts=rooms.map(room=>{const openings=ports.filter(p=>p.room===room.id).map(p=>{if(!heads.has(p.id)&&!p.external)throw new RangeError('Unbound passage interface');return{...p,height:heads.get(p.id)??room.clearHeight};});
  const layout={...room,...createPassageLayout({...room,floorY,openings,thickness:room.thickness??thickness})};
  for(const name of room.openTo??[]){const cuts=peerCuts.get(name);if(!cuts)throw new RangeError('Missing adjacent public floor');layout.walls=layout.walls.flatMap(w=>cuts.cutLine([w.a.x,floorY,w.a.z],[w.b.x,floorY,w.b.z],'peer').map(([a,b],i)=>{const from={...w.a,x:a[0],z:a[2]},to={...w.b,x:b[0],z:b[2]};return{a:from,b:to,collision:boundarySegment(from,to,w.collision.halfAcross*2,{...w.collision,id:w.collision.id+':peer:'+i})};}));}
  return layout;
 });
 return{id,floorY,rooms:layouts,floorPeers:peers.map(p=>({id:p.id,polygon:p.polygon,holes:p.holes})),ports:ports.map(p=>({...p,clearHeight:heads.get(p.id)??byId.get(p.room)?.clearHeight})),links:links.map(p=>[...p])};
}

// The same declared adjacency allocates finished floor support and its place
// identity. An open room yields to its public peer; an enclosed room owns its
// floor region. Cut real meshes before both physics extraction and batching so
// traversal direction or centimetre differences cannot select another owner.
export function passageFloorCutouts(network,receiverId,{floorTolerance=.2}={}){
 if(!Number.isFinite(floorTolerance)||floorTolerance<0)throw new RangeError('Invalid shared-floor contact tolerance');
 const room=network.rooms.find(r=>r.id===receiverId),peer=network.floorPeers.find(p=>p.id===receiverId);
 if(Boolean(room)===Boolean(peer))throw new RangeError('Missing or ambiguous passage floor receiver');
 const cuts=room?network.floorPeers.filter(p=>room.openTo?.includes(p.id)):network.rooms.filter(r=>!r.openTo?.includes(peer.id));
 return createSurfaceOpenings(cuts.map(r=>({id:r.id,polygon:r.polygon,holes:r.holes,minY:network.floorY-floorTolerance,maxY:network.floorY+floorTolerance,layers:['floor']})));
}

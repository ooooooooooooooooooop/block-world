// U02/U05: pure simulation functions do not depend on rendering or the DOM.
export const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
export function moveAxes(forward,right,yaw) {
 const length=Math.hypot(forward,right);
 if(!length) return {x:0,z:0};
 forward/=length;right/=length;
 return {x:-Math.sin(yaw)*forward+Math.cos(yaw)*right,z:-Math.cos(yaw)*forward-Math.sin(yaw)*right};
}
export function circleHitsRect(x,z,r,rect) {
 const nearestX=clamp(x,rect.minX,rect.maxX),nearestZ=clamp(z,rect.minZ,rect.maxZ);
 return (x-nearestX)**2+(z-nearestZ)**2 < r*r;
}
export function canStand(x,z,r,colliders,bounds,people=[]) {
 if(x-r<bounds.minX||x+r>bounds.maxX||z-r<bounds.minZ||z+r>bounds.maxZ) return false;
 if(colliders.some(rect=>circleHitsRect(x,z,r,rect))) return false;
 return !people.some(p=>Math.hypot(x-p.x,z-p.z)<r+(p.radius??0.3));
}
export function stepPlayer(player,input,dt,metrics,colliders,bounds,people=[]) {
 const axis=moveAxes(input.forward,input.right,player.yaw);
 const speed=input.run?metrics.run:metrics.walk;
 const blend=1-Math.exp(-metrics.response*dt);
 player.vx+=(axis.x*speed-player.vx)*blend;
 player.vz+=(axis.z*speed-player.vz)*blend;
 // U06: substeps bound displacement; each axis may slide along a blocked wall.
 const count=Math.max(1,Math.ceil(Math.hypot(player.vx,player.vz)*dt/0.12));
 for(let i=0;i<count;i++) {
   const x=player.x+player.vx*dt/count,z=player.z+player.vz*dt/count;
   if(canStand(x,player.z,metrics.radius,colliders,bounds,people)) player.x=x;
   else player.vx=0;
   if(canStand(player.x,z,metrics.radius,colliders,bounds,people)) player.z=z;
   else player.vz=0;
 }
}
export function angleDifference(to,from) { return Math.atan2(Math.sin(to-from),Math.cos(to-from)); }
export function stepNpc(npc,dt,route,obstacles=[]) {
 if(npc.wait>0) {npc.wait=Math.max(0,npc.wait-dt);npc.speed=0;return;}
 const target=route[npc.next],dx=target[0]-npc.x,dz=target[1]-npc.z,dist=Math.hypot(dx,dz);
 if(dist<0.08) {npc.next=(npc.next+1)%route.length;npc.wait=0.65;npc.speed=0;return;}
 let dirX=dx/dist,dirZ=dz/dist;
 // U08: local right-side steering lets approaching agents pass, then resume route.
 for(const obstacle of obstacles){const ox=obstacle.x-npc.x,oz=obstacle.z-npc.z;const gap=Math.hypot(ox,oz);
   if(gap>0.001&&gap<1.8&&(ox*dirX+oz*dirZ)>0){const strength=(1.8-gap)/1.8*1.8;const oldX=dirX;dirX+=dirZ*strength;dirZ-=oldX*strength;}
 }
 const directionLength=Math.hypot(dirX,dirZ);dirX/=directionLength;dirZ/=directionLength;
 const desired=Math.atan2(dirX,dirZ);
 npc.yaw+=clamp(angleDifference(desired,npc.yaw),-2.8*dt,2.8*dt);
 const distance=Math.min(dist,1.35*dt);
 const x=npc.x+dirX*distance,z=npc.z+dirZ*distance;
 if(obstacles.some(o=>Math.hypot(x-o.x,z-o.z)<0.62)) {npc.speed=0;return;}
 npc.x=x;npc.z=z;npc.speed=distance/dt;npc.phase+=distance*5.5;
}
// U10: this is an explicit game rule, not an automated judgement of photography.
export function eligibleSubjects(candidates) {
 return candidates.filter(s=>s.visible&&s.distance>=2&&s.distance<=45&&Math.abs(s.ndcX)<=0.72&&Math.abs(s.ndcY)<=0.72).map(s=>s.id);
}
// U12: validate saved values; never trust JSON shape or an old schema blindly.
export function readProgress(text,spawn,bounds,ids) {
 const empty=()=>({version:1,pose:{...spawn},completed:[]});
 if(!text) return empty();
 try {
   const data=JSON.parse(text),p=data.pose;
   if(data.version!==1||!p||!['x','z','yaw','pitch'].every(k=>Number.isFinite(p[k]))) return empty();
   if(p.x<bounds.minX||p.x>bounds.maxX||p.z<bounds.minZ||p.z>bounds.maxZ) return empty();
   return {version:1,pose:{x:p.x,z:p.z,yaw:p.yaw,pitch:clamp(p.pitch,-1.3,1.3)},completed:[...new Set((Array.isArray(data.completed)?data.completed:[]).filter(id=>ids.includes(id)))]};
 } catch { return empty(); }
}

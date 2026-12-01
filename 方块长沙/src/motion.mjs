// Frame-rate independent control response; geographic positions remain metres.
export const MOVE_SPEED=1.6, RUN_SPEED=4.5;
export function dampAngle(current,target,dt,rate=12){const delta=Math.atan2(Math.sin(target-current),Math.cos(target-current));return current+delta*(1-Math.exp(-rate*Math.max(0,dt)));}
export function dampVelocity(current,target,dt){const rate=Math.hypot(target.x,target.z)>.001?12:30,t=1-Math.exp(-rate*Math.max(0,dt));const v={x:current.x+(target.x-current.x)*t,z:current.z+(target.z-current.z)*t};if(Math.hypot(v.x,v.z)<.015)return{x:0,z:0};return v;}
export function bodyHeading(vx,vz){return Math.atan2(-vx,-vz);}

// A planned polyline supplies its own direction. Brake before a knot and do
// not carry the previous leg's sideways momentum into a narrow turning band.
// Manual camera-relative movement continues to use dampVelocity directly.
export function arriveVelocity(current,offset,dt,speed=MOVE_SPEED){
 const distance=Math.hypot(offset.x,offset.z);if(!(distance>0&&dt>0&&speed>0))return{x:0,z:0};
 const x=offset.x/distance,z=offset.z/distance,along=Math.max(0,current.x*x+current.z*z),target=Math.min(speed,distance*8),v=Math.min(distance/dt,dampVelocity({x:along,z:0},{x:target,z:0},dt).x);return{x:x*v,z:z*v};
}

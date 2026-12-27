// Frame-rate independent control response; geographic positions remain metres.
export const MOVE_SPEED=3.4, JOG_SPEED=5.4, RUN_SPEED=6.4;
const clamp01 = value => Math.min(1,Math.max(0,value));
const smooth = value => value*value*(3-2*value);

export function analogMoveSpeed(magnitude) {
  const m = clamp01(magnitude);
  if (m < .2) return 1.8*smooth(m/.2);
  if (m < .60) return 1.8+(MOVE_SPEED-1.8)*smooth((m-.2)/.4);
  return MOVE_SPEED+(JOG_SPEED-MOVE_SPEED)*smooth(clamp01((m-.60)/.25));
}

export function groundGait(speed, legLength, run = false, compact = false) {
  if (!(speed > 0)) return {range:0,lean:0,arm:0,elbow:0,elbowSwing:0,knee:0};
  const pace = clamp01(speed/MOVE_SPEED);
  const jog = run && speed > MOVE_SPEED || speed > (JOG_SPEED+MOVE_SPEED)/2;
  const faster = smooth(clamp01((speed-MOVE_SPEED)/(JOG_SPEED-MOVE_SPEED)));
  const power = clamp01((speed-JOG_SPEED)/(RUN_SPEED-JOG_SPEED));
  // Each planted half-cycle covers twice the range. Bound the reach by
  // inseam, including the overshoot of the returning foot near handoff.
  const range=compact?Math.min(.23,legLength*(.13+.19*pace+.06*faster)):
    Math.min(.46+.045*faster,legLength*(.19+.41*pace+.045*faster));
  return {
    range:range*clamp01(speed/.58),
    lean:jog?.08+.05*power:.03+.02*pace,
    arm:(.15+.22*pace+.20*faster)*pace,
    elbow:jog?(compact?.62:.70+.04*power):.35, elbowSwing:jog?(compact?.07:.15+.03*power):.09,
    knee:compact?.56+.25*pace+.32*faster+.10*power:(.42+.22*pace+.34*faster+.10*power)*clamp01(speed/.58),
  };
}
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

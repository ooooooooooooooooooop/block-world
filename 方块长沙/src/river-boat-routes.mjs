// Estimated game-space itineraries derived from the shipped Xiangjiang water
// polygons and reconstructed bridge. Distances are in world metres.
const laneOffset = 10.5;
const legs = 6;

function makeLoop(id, piers, stations) {
  const center = [];
  for (let i = 1; i < stations.length; i++) {
    const [z0,x0] = stations[i-1], [z1,x1] = stations[i];
    const count = Math.ceil((z1-z0)/4);
    for (let j = 0; j < count; j++) {
      const t = j/count, blend = t*t*(3-2*t);
      center.push([x0+(x1-x0)*blend, z0+(z1-z0)*t]);
    }
  }
  const [lastZ,lastX] = stations.at(-1), [firstZ,firstX] = stations[0];
  center.push([lastX,lastZ]);
  const points = center.map(([x,z])=>[x+laneOffset,z]);
  function turn(x,z,direction) {
    for (let i=1;i<24;i++) {
      const t=i*Math.PI/24;
      points.push([x+direction*laneOffset*Math.cos(t),z+direction*laneOffset*Math.sin(t)]);
    }
  }
  turn(lastX,lastZ,1);
  points.push(...center.reverse().map(([x,z])=>[x-laneOffset,z]));
  turn(firstX,firstZ,-1);
  points.push([...points[0]]);
  let length=0;
  const arc = points.map(([x,z],i)=>{
    if(i)length+=Math.hypot(x-points[i-1][0],z-points[i-1][1]);
    return [x,z,length];
  });
  return {id,piers,arc,length,boats:legs,speed:4,estimated:true};
}

export const RIVER_BOAT_ROUTE_PLAN = {
  estimated:true,
  waterSource:'relation/8727387',
  chunkSize:1024,
  limits:{radius:9, height:6, heave:.20, roll:2*Math.PI/180},
  inputDigests:{
    water:'38179641a1306422a54d8ac8c2aaf554e32516a39103265326599969056b26a3',
    bridge:'988b98d2f9c79345d4625bda597738be786eed499bb856caccb84ffc158ada92',
    archTriangles:'0bf774ca016a1920f4702ec208a5175ef9132f59b14812644ac43f6149bd447d'
  },
  routes:[
    makeLoop('east',[12,13],[
      [-2489,-3695],[-1500,-3695],[-1000,-3700],[-500,-3750],[-50,-3855.8],
      [250,-3855.8],[600,-3920],[1400,-3950],[2400,-3980],[3289,-4065]
    ]),
    makeLoop('west',[2,3],[
      [-2489,-4120],[-2100,-4230],[-1550,-4350],[-1000,-4410],[-380,-4490],
      [-100,-4531.6],[245,-4531.6],[600,-4600],[739,-4600]
    ])
  ]
};

function direction(arc,i) {
  const n=arc.length-1;
  const a=arc[(i+n-1)%n],b=arc[(i+1)%n];
  return Math.atan2(b[0]-a[0],b[1]-a[1]);
}

export function riverBoatPose(route,distance) {
  const {arc,length}=route;
  const s=distance>=0&&distance<length?distance:((distance%length)+length)%length;
  let lo=0,hi=arc.length-1;
  while(hi-lo>1){
    const mid=(hi+lo)>>1;
    if(arc[mid][2]<=s)lo=mid;else hi=mid;
  }
  const a=arc[lo],b=arc[hi],t=(s-a[2])/(b[2]-a[2]);
  const start=direction(arc,lo),end=direction(arc,hi),delta=end-start;
  return {x:a[0]+(b[0]-a[0])*t,z:a[1]+(b[1]-a[1])*t,
    yaw:start+Math.atan2(Math.sin(delta),Math.cos(delta))*t};
}

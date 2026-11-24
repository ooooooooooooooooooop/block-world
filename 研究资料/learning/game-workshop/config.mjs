// U03/U13: dimensions use metres, time uses seconds, angles use radians.
export const METRICS = Object.freeze({unit:'m',eye:1.6,radius:0.3,walk:4.6,run:7.6,response:12,mouse:0.0025,fov:65});
export const BOUNDS = Object.freeze({minX:-31,maxX:31,minZ:-39,maxZ:26});
export const SPAWN = Object.freeze({x:0,z:19,yaw:0,pitch:-0.04});
// U07: a shared definition describes a family; placement data describes instances.
export const BOOTH = Object.freeze({width:5,depth:4,height:3.2,roofHeight:0.35,windowWidth:1.05,windowHeight:1.25});
export const BOOTHS = [
 {id:'west-booth',x:-13,z:-8,yaw:0,wall:0xe9d7b0,awning:0x2c8079},
 {id:'east-booth',x:13,z:-8,yaw:0,wall:0xe7c4ab,awning:0xb96946},
 {id:'north-booth',x:-13,z:-26,yaw:Math.PI/2,wall:0xd3dbce,awning:0x667db3}
];
export const SUBJECTS = [
 {id:'lighthouse',name:'灯塔',center:[13,5.5,-27],color:'#d17b43'},
 {id:'market',name:'集市小屋',center:[-13,1.8,-8],color:'#2d8d82'},
 {id:'oak',name:'海湾大树',center:[-11,3.7,12],color:'#76994d'}
];
export const ROUTES = [
 [[-5,11],[-5,-10],[5,-10],[5,11]],
 [[5,4],[5,-19],[-5,-19],[-5,4]],
 [[-20,4],[-20,-18],[-7,-18],[-7,4]],
 [[19,12],[19,-15],[8,-15],[8,12]]
];
export function makeColliders() {
 const rectangles = BOOTHS.map(b => {
   const turned=Math.abs(Math.sin(b.yaw))>0.5;
   const halfX=(turned?BOOTH.depth:BOOTH.width)/2;
   const halfZ=(turned?BOOTH.width:BOOTH.depth)/2;
   return {id:b.id,minX:b.x-halfX,maxX:b.x+halfX,minZ:b.z-halfZ,maxZ:b.z+halfZ};
 });
 rectangles.push({id:'lighthouse',minX:11,maxX:15,minZ:-29,maxZ:-25});
 rectangles.push({id:'oak',minX:-11.4,maxX:-10.6,minZ:11.6,maxZ:12.4});
 return rectangles;
}

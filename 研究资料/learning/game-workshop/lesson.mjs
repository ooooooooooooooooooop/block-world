// Progressive working checkpoints. Teaching switches are separate from the full game.
import * as THREE from 'three';
import {METRICS,SPAWN,BOUNDS,ROUTES} from './config.mjs';
import {clamp,stepPlayer,stepNpc,canStand} from './core.mjs';
import {createWorld} from './world.mjs';
const params=new URLSearchParams(location.search);
const step=[5,6,7,8].includes(Number(params.get('step')))?Number(params.get('step')):5;
const descriptions={5:['行走：从输入到位置','本步故意不启用碰撞。红墙可穿，用于对照下一步。'],6:['碰撞：形状与可走空间','红墙现在挡住身体。正碰与斜着贴墙要分别检查。'],7:['共用场景：定义与实例','接入共用场景工厂、纹理和模型。人物此步保持静止。'],8:['路人：模拟与动作','加入路径、局部转向与关节动作。观察转弯、停步和交汇。']};
const canvas=document.querySelector('#view'),status=document.querySelector('#status'),start=document.querySelector('#start');
document.querySelector('#title').textContent=descriptions[step][0];document.querySelector('#purpose').textContent=descriptions[step][1];
// 1. Same renderer/camera concepts as hello.mjs.
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(METRICS.fov,1,0.1,220);camera.rotation.order='YXZ';
const player={...SPAWN,vx:0,vz:0},keys=new Set();let world,active=false,previous,accumulator=0;
function pause(){active=false;keys.clear();player.vx=0;player.vz=0;start.textContent='继续练习';}
function begin(){active=true;keys.clear();start.textContent='正在练习';try{canvas.requestPointerLock?.()?.catch(()=>status.textContent='未锁定鼠标，可按住右键拖动。');}catch(error){status.textContent=error.message;}}
start.addEventListener('click',begin);canvas.addEventListener('click',begin);canvas.addEventListener('contextmenu',event=>event.preventDefault());
document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement!==canvas)pause();});
window.addEventListener('blur',pause);
window.addEventListener('keydown',event=>{if(!active)return;if(['KeyW','KeyA','KeyS','KeyD','Space'].includes(event.code))event.preventDefault();keys.add(event.code);if(event.code==='Escape')pause();});
window.addEventListener('keyup',event=>keys.delete(event.code));
document.addEventListener('mousemove',event=>{if(active&&(document.pointerLockElement===canvas||(event.buttons&2))){player.yaw-=event.movementX*METRICS.mouse;player.pitch=clamp(player.pitch-event.movementY*METRICS.mouse,-1.3,1.3);}});
// 2. Begin with simple shapes. Later checkpoints replace this with the shared factory.
if(step<7){
 scene.background=new THREE.Color(0xc6e0e2);scene.add(new THREE.HemisphereLight(0xffffff,0x819376,2.4));
 const light=new THREE.DirectionalLight(0xffe7c1,2);light.position.set(-10,20,10);scene.add(light);
 const ground=new THREE.Mesh(new THREE.BoxGeometry(70,0.3,80),new THREE.MeshLambertMaterial({color:0xb8c698}));ground.position.set(0,-0.15,-6);scene.add(ground);
 const wall=new THREE.Mesh(new THREE.BoxGeometry(6,2,1),new THREE.MeshLambertMaterial({color:0xb3694f}));wall.position.set(0,1,6);scene.add(wall);
 const grid=new THREE.GridHelper(60,60,0x7d9274,0x9fae87);grid.position.y=0.01;scene.add(grid);
 world={colliders:step===6?[{minX:-3,maxX:3,minZ:5.5,maxZ:6.5}]:[],people:[],syncPeople(){},windowMeshes:[]};
}else{try{world=await createWorld(scene,renderer);}catch(error){status.textContent=`场景失败：${error.message}`;throw error;}}
// 3. Input -> fixed-time simulation -> transforms -> rendering.
function frame(time){const dt=previous===undefined?0:Math.min((time-previous)/1000,0.1);previous=time;
 if(active){accumulator+=dt;while(accumulator>=1/60){
   stepPlayer(player,{forward:Number(keys.has('KeyW'))-Number(keys.has('KeyS')),right:Number(keys.has('KeyD'))-Number(keys.has('KeyA')),run:keys.has('ShiftLeft')||keys.has('ShiftRight')},1/60,METRICS,world.colliders,BOUNDS,world.people.map(p=>p.state));
   if(step>=8)for(const person of world.people){const prior={x:person.state.x,z:person.state.z};stepNpc(person.state,1/60,ROUTES[person.state.id],[player,...world.people.filter(p=>p!==person).map(p=>p.state)]);if(!canStand(person.state.x,person.state.z,0.3,world.colliders,BOUNDS)){Object.assign(person.state,prior);person.state.speed=0;}}
   accumulator-=1/60;
 }}else accumulator=0;
 world.syncPeople();camera.position.set(player.x,METRICS.eye,player.z);camera.rotation.set(player.pitch,player.yaw,0,'YXZ');
 const width=canvas.clientWidth,height=canvas.clientHeight,size=renderer.getSize(new THREE.Vector2());if(size.x!==width||size.y!==height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}
 renderer.render(scene,camera);requestAnimationFrame(frame);
}
start.disabled=false;start.textContent='开始练习';
window.lesson={inspect:()=>({step,active,player:{...player},windowCount:world.windowMeshes.length,npcs:world.people.map(p=>({...p.state,limbAngles:p.joints.map(j=>j.rotation.x)}))})};
if(params.has('qa'))window.lesson.qa={setPose:pose=>Object.assign(player,pose,{vx:0,vz:0})};
requestAnimationFrame(frame);

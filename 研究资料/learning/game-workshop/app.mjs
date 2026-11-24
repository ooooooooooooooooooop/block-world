// The course follows U05 input -> U06 simulation -> U08 actors -> U10 photo -> U12 save.
import * as THREE from 'three';
import {METRICS,BOOTH,BOUNDS,SPAWN,SUBJECTS,ROUTES} from './config.mjs';
import {clamp,stepPlayer,stepNpc,eligibleSubjects,readProgress,canStand} from './core.mjs';
import {createWorld} from './world.mjs';
import {openAlbum,albumOperation} from './storage.mjs';
const $=selector=>document.querySelector(selector);
const canvas=$('#view'),params=new URLSearchParams(location.search),lowQuality=params.get('quality')==='low';
const renderer=new THREE.WebGLRenderer({canvas,antialias:!lowQuality});
renderer.setPixelRatio(lowQuality?0.45:Math.min(devicePixelRatio,2));
renderer.shadowMap.enabled=!lowQuality;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(METRICS.fov,1,0.1,220);
camera.rotation.order='YXZ';
const player={...SPAWN,vx:0,vz:0},keys=new Set(),completed=new Set(),imageUrls=[];
const stats={frames:0,totalSeconds:0,simulationSeconds:0,photos:0,lastCapture:null};
let world,mode='menu',previousTime,accumulator=0,saveTimer=0,noticeTimer,saveWarning=false,soundEnabled=true,audio;
const SAVE_KEY='island-photo-workshop.progress.v1';
const database=openAlbum();database.catch(error=>{$('#load-error').textContent=`相册存储不可用：${error.message}。可继续漫步；拍照保存需要允许本站存储。`;});
function notice(message){clearTimeout(noticeTimer);$('#toast').textContent=message;$('#toast').hidden=false;noticeTimer=setTimeout(()=>$('#toast').hidden=true,4000);}
function setMode(next) {
 mode=next;keys.clear();player.vx=0;player.vz=0;
 $('#menu').hidden=next!=='menu';$('#album').hidden=next!=='album';$('#hud').hidden=next==='menu'||next==='album';
 $('#photo-frame').hidden=next!=='camera';$('#crosshair').hidden=next!=='walk'&&next!=='camera';
 document.querySelectorAll('[data-tool]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.tool===next)));
 if((next==='menu'||next==='album')&&document.pointerLockElement===canvas)document.exitPointerLock();
 if(next==='album')showAlbum().catch(error=>notice(`读取相册失败：${error.message}`));
}
function resume(){setMode('walk');requestLook();if(soundEnabled&&!audio){try{audio=new AudioContext();}catch(error){notice(`声音未启用：${error.message}`);}}audio?.resume().catch(error=>notice(`声音恢复失败：${error.message}`));}
function requestLook(){
 if(!canvas.requestPointerLock){notice('此浏览器不支持鼠标锁定；可按住鼠标右键拖动视角。');return;}
 try{const result=canvas.requestPointerLock();result?.catch(()=>notice('鼠标未锁定；再次点击画面，或按住右键拖动视角。'));}
 catch(error){notice(`鼠标锁定失败：${error.message}。可按住右键拖动。`);}
}
function updateCamera(){camera.position.set(player.x,METRICS.eye,player.z);camera.rotation.set(player.pitch,player.yaw,0,'YXZ');camera.updateMatrixWorld(true);}
function resize(){const width=canvas.clientWidth,height=canvas.clientHeight;const size=renderer.getSize(new THREE.Vector2());if(size.x!==width||size.y!==height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}}
function saveProgress(){
 try{localStorage.setItem(SAVE_KEY,JSON.stringify({version:1,pose:{x:player.x,z:player.z,yaw:player.yaw,pitch:player.pitch},completed:[...completed]}));}
 catch(error){if(!saveWarning){notice(`进度保存失败：${error.name}；本次仍可游玩，请检查存储权限。`);saveWarning=true;}}
}
function beep(){if(!soundEnabled||!audio)return;const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.type='sine';oscillator.frequency.setValueAtTime(660,audio.currentTime);oscillator.frequency.exponentialRampToValueAtTime(990,audio.currentTime+0.08);gain.gain.setValueAtTime(0.035,audio.currentTime);gain.gain.exponentialRampToValueAtTime(0.001,audio.currentTime+0.13);oscillator.connect(gain).connect(audio.destination);oscillator.start();oscillator.stop(audio.currentTime+0.15);}
function refreshProgress(){
 const root=$('#progress');root.replaceChildren();
 for(const subject of SUBJECTS){const badge=document.createElement('span');badge.textContent=`${completed.has(subject.id)?'✓ ':''}${subject.name}`;badge.className=completed.has(subject.id)?'done':'';root.append(badge);}
 $('#task').textContent=completed.size===SUBJECTS.length?'三种海湾记忆已收集。继续漫步，或打开相册下载照片。':'为灯塔、集市小屋和海湾大树各拍一张照片';
}
function locationName(){if(player.z>10)return'南岸入口';if(player.z<-20)return'灯塔与北岸';return'海湾集市';}
const raycaster=new THREE.Raycaster();
function shotCandidates(){
 scene.updateMatrixWorld(true);updateCamera();
 return SUBJECTS.map(subject=>{
   const center=new THREE.Vector3(...subject.center),difference=center.clone().sub(camera.position),distance=difference.length();
   const ndc=center.clone().project(camera);const forward=new THREE.Vector3();camera.getWorldDirection(forward);
   raycaster.set(camera.position,difference.clone().normalize());raycaster.far=Math.max(0,distance-0.65);
   const blocked=raycaster.intersectObjects(world.occluders,false).some(hit=>hit.object.userData.subjectId!==subject.id);
   return{id:subject.id,distance,ndcX:ndc.x,ndcY:ndc.y,visible:difference.dot(forward)>0&&ndc.z>=-1&&ndc.z<=1&&!blocked};
 });
}
let capturing=false;
async function capture(){
 if(mode!=='camera'||capturing)return;
 capturing=true;
 try{
   const subjects=eligibleSubjects(shotCandidates());
   updateCamera();renderer.render(scene,camera);
   // toBlob is called immediately after render; UI is a separate DOM layer.
   const full=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('画布没有生成图片')),'image/png'));
   const bitmap=await createImageBitmap(full),small=document.createElement('canvas');
   small.width=800;small.height=Math.round(800*bitmap.height/bitmap.width);small.getContext('2d').drawImage(bitmap,0,0,small.width,small.height);bitmap.close();
   const blob=await new Promise((resolve,reject)=>small.toBlob(b=>b?resolve(b):reject(new Error('相册缩略图生成失败')),'image/png'));
   const id=crypto.randomUUID();
   const photo={id,createdAt:new Date().toISOString(),subjects,blob,width:small.width,height:small.height};
   await albumOperation(database,'readwrite',store=>store.put(photo));
   const all=await albumOperation(database,'readonly',store=>store.getAll());
   const oldest=all.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
   for(const entry of oldest.slice(0,Math.max(0,oldest.length-12)))await albumOperation(database,'readwrite',store=>store.delete(entry.id));
   subjects.forEach(subject=>completed.add(subject));stats.photos++;stats.lastCapture={bytes:blob.size,type:blob.type,width:photo.width,height:photo.height,subjects};
   saveProgress();refreshProgress();beep();
   const names=SUBJECTS.filter(s=>subjects.includes(s.id)).map(s=>s.name);
   notice(names.length?`照片已保存：${names.join('、')}${completed.size===3?'。海湾记忆已收集完成！':''}`:'照片已保存。想完成收集，请让景物进入画面中央，并确保前方没有遮挡。');
 }catch(error){notice(`拍照保存失败：${error.message}。本次没有计入收集。`);}
 finally{capturing=false;}
}
async function showAlbum(){
 imageUrls.splice(0).forEach(url=>URL.revokeObjectURL(url));const root=$('#photos');root.replaceChildren();
 const entries=await albumOperation(database,'readonly',store=>store.getAll());entries.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 if(!entries.length){root.textContent='还没有照片。按 2 使用相机，空格拍照。';return;}
 for(const entry of entries){const article=document.createElement('article'),img=document.createElement('img'),caption=document.createElement('p'),link=document.createElement('a');
   const url=URL.createObjectURL(entry.blob);imageUrls.push(url);img.src=url;img.alt=entry.subjects.length?entry.subjects.map(id=>SUBJECTS.find(s=>s.id===id)?.name||id).join('、'):'海湾风景';
   caption.textContent=`${img.alt} · ${new Date(entry.createdAt).toLocaleString('zh-CN')}`;link.href=url;link.download=`海湾-${entry.id.slice(0,8)}.png`;link.textContent='下载照片';article.append(img,caption,link);root.append(article);
 }
}
function map(){
 const el=$('#minimap'),ctx=el.getContext('2d'),width=el.width,height=el.height;
 ctx.clearRect(0,0,width,height);ctx.fillStyle='#eaf0df';ctx.fillRect(0,0,width,height);
 const xy=(x,z)=>[(x+35)/70*width,(z+43)/74*(height-24)+24];
 ctx.fillStyle='#d5cfb8';const a=xy(-4.5,-38),b=xy(4.5,26);ctx.fillRect(a[0],a[1],b[0]-a[0],b[1]-a[1]);
 const c=xy(-24,-11.5),d=xy(24,-4.5);ctx.fillRect(c[0],c[1],d[0]-c[0],d[1]-c[1]);
 ctx.fillStyle='#8d9f88';for(const rect of world.colliders){const a=xy(rect.minX,rect.minZ),b=xy(rect.maxX,rect.maxZ);ctx.fillRect(a[0],a[1],Math.max(2,b[0]-a[0]),Math.max(2,b[1]-a[1]));}
 ctx.font='11px system-ui,"Microsoft YaHei",sans-serif';ctx.fillStyle='#42625b';ctx.fillText('北 ↑　海湾',11,16);
 for(const s of SUBJECTS){const [x,y]=xy(s.center[0],s.center[2]);ctx.fillStyle=completed.has(s.id)?'#2d8270':s.color;ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();}
 ctx.fillStyle='#6e7e86';for(const p of world.people){const [x,y]=xy(p.state.x,p.state.z);ctx.fillRect(x-1.5,y-1.5,3,3);}
 const [x,y]=xy(player.x,player.z);ctx.save();ctx.translate(x,y);ctx.rotate(-player.yaw);ctx.fillStyle='#153f46';ctx.beginPath();ctx.moveTo(0,-7);ctx.lineTo(5,5);ctx.lineTo(-5,5);ctx.closePath();ctx.fill();ctx.restore();
}
function frame(milliseconds){
 const elapsed=previousTime===undefined?0:(milliseconds-previousTime)/1000;previousTime=milliseconds;
 const dt=Math.min(elapsed,0.1);stats.frames++;stats.totalSeconds+=elapsed;
 if(world&&(mode==='walk'||mode==='camera')) {
   accumulator+=dt;
   while(accumulator>=1/60){
     if(mode==='walk')stepPlayer(player,{forward:Number(keys.has('KeyW'))-Number(keys.has('KeyS')),right:Number(keys.has('KeyD'))-Number(keys.has('KeyA')),run:keys.has('ShiftLeft')||keys.has('ShiftRight')},1/60,METRICS,world.colliders,BOUNDS,world.people.map(p=>p.state));
     for(const p of world.people){const previous={x:p.state.x,z:p.state.z};stepNpc(p.state,1/60,ROUTES[p.state.id],[player,...world.people.filter(other=>other!==p).map(other=>other.state)]);if(!canStand(p.state.x,p.state.z,0.3,world.colliders,BOUNDS)){p.state.x=previous.x;p.state.z=previous.z;p.state.speed=0;}}
     accumulator-=1/60;stats.simulationSeconds+=1/60;
   }
   world.syncPeople();saveTimer+=dt;if(saveTimer>3){saveTimer=0;saveProgress();}
 }else accumulator=0;
 resize();updateCamera();renderer.render(scene,camera);if(world){map();$('#location').textContent=locationName();}
 requestAnimationFrame(frame);
}
canvas.addEventListener('click',()=>{if(mode==='walk'||mode==='camera')requestLook();});
canvas.addEventListener('contextmenu',event=>event.preventDefault());
document.addEventListener('mousemove',event=>{
 if((mode==='walk'||mode==='camera')&&(document.pointerLockElement===canvas||(event.buttons&2))) {
   player.yaw-=event.movementX*METRICS.mouse;player.pitch=clamp(player.pitch-event.movementY*METRICS.mouse,-1.3,1.3);
 }
});
document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement!==canvas&&(mode==='walk'||mode==='camera'))setMode('menu');});
document.addEventListener('pointerlockerror',()=>notice('浏览器未允许锁定鼠标；可按住右键拖动视角。'));
window.addEventListener('keydown',event=>{
 if(mode==='menu'||mode==='album')return;
 if(['Space','KeyW','KeyA','KeyS','KeyD'].includes(event.code))event.preventDefault();
 keys.add(event.code);if(event.repeat)return;
 if(event.code==='Digit1')setMode('walk');if(event.code==='Digit2')setMode(mode==='camera'?'walk':'camera');
 if(event.code==='Digit3')setMode('album');if(event.code==='Space'&&mode==='camera')capture();if(event.code==='Escape')setMode('menu');
});
window.addEventListener('keyup',event=>keys.delete(event.code));
window.addEventListener('blur',()=>{keys.clear();if(world){saveProgress();setMode('menu');}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&world){saveProgress();setMode('menu');}});
window.addEventListener('beforeunload',()=>{if(world)saveProgress();});
$('#start').addEventListener('click',resume);$('#close-album').addEventListener('click',()=>setMode('walk'));
document.querySelectorAll('[data-tool]').forEach(button=>button.addEventListener('click',()=>setMode(button.dataset.tool)));
$('#sound').addEventListener('change',event=>soundEnabled=event.target.checked);
$('#reset').addEventListener('click',async()=>{try{await albumOperation(database,'readwrite',store=>store.clear());localStorage.removeItem(SAVE_KEY);completed.clear();Object.assign(player,SPAWN,{vx:0,vz:0});refreshProgress();notice('本案例的进度和相册已清空。');}catch(error){notice(`清空失败：${error.message}`);}});
try {
 world=await createWorld(scene,renderer,{lowQuality});
 let saved=null;try{saved=localStorage.getItem(SAVE_KEY);}catch(error){$('#load-error').textContent=`进度读取失败：${error.message}`;}
 const progress=readProgress(saved,SPAWN,BOUNDS,SUBJECTS.map(s=>s.id));
 if(canStand(progress.pose.x,progress.pose.z,METRICS.radius,world.colliders,BOUNDS))Object.assign(player,progress.pose);
 progress.completed.forEach(id=>completed.add(id));refreshProgress();$('#start').disabled=false;$('#start').textContent='开始漫步';
 // Read-only inspection is useful during learning. Pose mutation is QA-only.
 window.workshop={inspect:()=>({mode,player:{...player},completed:[...completed],npcs:world.people.map(p=>({...p.state,limbAngles:p.joints.map(j=>j.rotation.x)})),windows:world.windowMeshes.length,sharedWindowMaterial:world.windowMeshes.every(m=>m.material===world.windowMaterial),boothDefinition:{...BOOTH},importedModelSize:world.importedSize.toArray(),canvas:[canvas.width,canvas.height],cssCanvas:[canvas.clientWidth,canvas.clientHeight],drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,stats:{...stats}})};
 if(params.has('qa'))window.workshop.qa={setPose:pose=>{Object.assign(player,pose,{vx:0,vz:0});updateCamera();},candidates:shotCandidates,windowTint:color=>{world.windowMaterial.color.set(color);},windowColors:()=>world.windowMeshes.map(m=>m.material.color.getHex()),resetPeople:()=>world.people.forEach((p,i)=>Object.assign(p.state,{x:ROUTES[i][0][0],z:ROUTES[i][0][1],next:1,wait:0})),save:saveProgress};
 requestAnimationFrame(frame);
} catch(error){$('#load-error').textContent=`场景准备失败：${error.message}。请从本地 HTTP 服务打开，并检查 Network 中的失败请求。`;$('#start').textContent='场景未能启动';console.error(error);}

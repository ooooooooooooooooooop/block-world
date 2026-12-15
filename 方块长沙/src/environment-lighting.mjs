import * as THREE from 'three';
// The pool owns lights; live chunk emitters own their positions. No per-chunk quota.
export function createEnvironmentLighting(parent,{capacity=4}={}){
 if(!Number.isInteger(capacity)||capacity<1||capacity>8)throw new RangeError('Invalid environment light capacity');
 const root=new THREE.Group();root.name='shared-street-light-pool';parent.add(root);const lights=Array.from({length:capacity},()=>{const l=new THREE.PointLight(0xffffff,0,14,2);l.visible=false;root.add(l);return l;});
 let mode='day',disposed=false,selected=[],clockGlow=null;
 let lastEmitters,lastCount,lastX,lastZ,appliedGlow;
 function hide() {
  if (lastEmitters === undefined && appliedGlow === undefined) return;
  lastEmitters = appliedGlow = undefined;
  selected = [];
  for (const light of lights) {
   light.visible = false;
   light.intensity = 0;
   delete light.userData.emitterId;
  }
 }
 function update(player,emitters){
  if (disposed) return;
  if (clockGlow === 0 || (clockGlow === null && mode !== 'night')) {
   hide();
   return;
  }
  const { x, z } = player;
  const changed = emitters !== lastEmitters || emitters.length !== lastCount ||
    (x - lastX) ** 2 + (z - lastZ) ** 2 > 1.5 ** 2;
  if (changed) {
   const distanceSq = e => (e.x - x) ** 2 + (e.z - z) ** 2;
   selected = emitters.filter(e => e.range > 0 && distanceSq(e) < e.range ** 2)
    .sort((a, b) => distanceSq(a) - distanceSq(b) || a.id.localeCompare(b.id)).slice(0, capacity);
   lastEmitters = emitters;
   lastCount = emitters.length;
   lastX = x;
   lastZ = z;
  }
  if (!changed && appliedGlow === clockGlow) return;
  appliedGlow = clockGlow;
  for (let i = 0; i < lights.length; i++) {
   const light = lights[i], emitter = selected[i];
   light.visible = clockGlow !== null || !!emitter;
   light.intensity = (emitter?.intensity ?? 0) * (clockGlow ?? 1);
   if (changed && emitter) {
    light.position.set(emitter.x, emitter.y, emitter.z);
    light.color.setHex(emitter.color);
    light.distance = emitter.range;
    light.userData.emitterId = emitter.id;
   } else if (!emitter) delete light.userData.emitterId;
  }
 }
 return {
  root,update,
  setLightingSample(sample) {
   mode = sample.time;
   clockGlow = sample.glow.lamp;
   if (clockGlow === 0) hide();
  },
  setTime(value) {
   if (clockGlow !== null || value !== 'night') hide();
   mode = value;
   clockGlow = null;
  },
  evidence:()=>({capacity,mode,disposed,visible:lights.filter(l=>l.visible).length,selected:selected.map(e=>({...e})),positions:lights.filter(l=>l.visible).map(l=>({id:l.userData.emitterId,x:l.position.x,y:l.position.y,z:l.position.z}))}),
  dispose() {
   hide();
   for (const light of lights) light.dispose();
   root.removeFromParent();
   root.clear();
   disposed = true;
  },
 };
}

import * as THREE from 'three';
import {normalizeVehicleLoadout, vehicleProfile} from './scooter-contract.mjs';

const profile = vehicleProfile('scooter');
const {contacts, wheelRadius, pose} = profile;
const frontZ = contacts.frontWheel[2], rearZ = contacts.rearWheel[2];
const tireWidth = .106, treadDepth = .037, treadCount = 16;
const treadRadius = wheelRadius - treadDepth / 2;
const treadLength = 2 * (wheelRadius - treadDepth) * Math.tan(Math.PI / treadCount);
const treadAngles = Array.from({length:treadCount}, (_, i) => i * 2 * Math.PI / treadCount);
const clamp = (value, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(value, max)) : 0;

export const SCOOTER_PART_IDS = Object.freeze({
  blue: 'scooter-paint-xiangjiang-blue',
  red: 'scooter-paint-chili-red',
  horn: 'scooter-horn-dual',
  delivery: 'scooter-rear-delivery-box',
  utility: 'scooter-rear-utility-box',
  basket: 'scooter-front-rattan-basket',
  wind: 'scooter-wind-plaid-quilt',
});

export function scooterSteer(steer) {
  return clamp(steer, -pose.maxSteer, pose.maxSteer);
}

// Project each tread box onto the ground normal in wheel-local coordinates.
function tireBottom(x, y, z) {
  let bottom = Infinity;
  for (const angle of treadAngles) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const radial = y*c + z*s, tangent = -y*s + z*c;
    bottom = Math.min(bottom, treadRadius*radial - treadDepth/2*Math.abs(radial)
      - treadLength/2*Math.abs(tangent));
  }
  return bottom + y*wheelRadius - tireWidth/2*Math.abs(x);
}

// Model and rider both use a local frame at the same ground position and heading.
// Positive pitch raises the front about the rear ground contact. Adjust for the
// finite tread width and the changing section of tire touching the road.
export function applyScooterPose(frame, {steer=0, lean=0, pitch=0}={}) {
  steer = scooterSteer(steer);
  lean = clamp(lean, -pose.maxLean, pose.maxLean);
  pitch = clamp(pitch, -pose.maxPitchDown, pose.maxPitchUp);
  frame.rotation.set(pitch, 0, lean, 'XYZ');
  const x = Math.cos(pitch)*Math.sin(lean);
  const y = Math.cos(pitch)*Math.cos(lean);
  const z = -Math.sin(pitch);
  const originZ = rearZ * (1 - Math.cos(pitch));
  const originY = -rearZ*z;
  const rearBottom = tireBottom(x, y, z);
  const frontBottom = (frontZ-rearZ)*z + tireBottom(
    x*Math.cos(steer)-z*Math.sin(steer), y, x*Math.sin(steer)+z*Math.cos(steer),
  );
  frame.position.set(0, originY-Math.min(rearBottom,frontBottom), originZ);
}

const rubber = 0x262a2e, platform = 0x44494c, steel = 0xadb9bb, dark = 0x333940;
const cream = 0xddd6c7, trim = 0x585f63;
const part = (x,y,z,w,h,d,color,rx=0) => ({x,y,z,w,h,d,color,rx});
const painted = [
  part(0,.37,.44,.37,.19,.44,cream),part(0,.50,.44,.42,.16,.50,cream),
  part(0,.63,.40,.39,.14,.49,cream),part(0,.68,-.53,.36,.22,.18,cream,-.17),
  part(0,.83,-.55,.41,.23,.16,cream,-.14),part(0,.52,-.51,.30,.18,.20,cream,-.24),
  part(0,.205,-.135,.405,.09,.53,cream),
  part(-.195,.25,-.135,.025,.035,.49,cream),part(.195,.25,-.135,.025,.035,.49,cream),
];
const body = [
  part(0,.27,-.135,.406,.04,.50,platform),part(0,.22,.20,.29,.11,.16,dark),
  part(0,.75,.366,.37,.08,.29,rubber),part(0,.753,.136,.125,.074,.194,rubber),
  part(0,.736,.366,.372,.012,.287,trim),part(0,.38,.70,.22,.055,.22,dark),
  part(0,.74,.65,.31,.035,.32,steel),part(0,.714,.68,.23,.026,.20,trim),
  part(0,.595,.698,.25,.085,.07,dark),
  part(0,.925,-.53,.28,.06,.10,steel),
  ...[-1,1].flatMap(side=>[
    part(side*.15,.35,.45,.08,.095,.29,trim),part(side*.195,.523,.45,.029,.041,.27,steel),
    part(side*.177,.286,-.135,.014,.008,.46,rubber),
    part(side*.144,.291,.73,.024,.052,.063,0xc27440),
  ]),
  ...Array.from({length:8}, (_,i)=>part(0,.287,.066-i*.056,.31,.006,.011,rubber)),
];
const front = [
  part(0,.945,.11,.15,.19,.15,trim,-.16),
  part(0,1.04,.12,.48,.034,.039,steel),part(0,1.055,.102,.18,.057,.105,dark),
  part(0,1.085,.108,.097,.009,.042,0x529593),
  part(0,.909,-.004,.25,.13,.115,dark),part(0,.909,-.060,.222,.108,.026,0xa2bac3),
  part(0,.50,0,.182,.038,.22,cream),part(0,.466,-.112,.18,.045,.11,cream,.35),
  part(0,.461,.111,.174,.045,.101,cream,-.32),
  ...[-1,1].flatMap(side=>[
    part(side*.08,.36,0,.034,.265,.04,steel),
    part(side*contacts.grip[0],contacts.grip[1],contacts.grip[2]-frontZ,.125,.044,.048,rubber),
    part(side*.27,1.013,.079,.13,.015,.024,steel),
    part(side*.203,.906,-.014,.065,.038,.041,0xd88b3f),
  ]),
];
const tire = treadAngles.map(angle=>part(0,wheelRadius+treadRadius*Math.cos(angle),
  treadRadius*Math.sin(angle),tireWidth,treadDepth,treadLength,rubber,angle));
const hub = [
  part(0,0,0,.118,.116,.116,trim),part(0,0,0,.073,.294,.057,steel),
  part(0,0,0,.073,.294,.057,steel,Math.PI/3),part(0,0,0,.073,.294,.057,steel,-Math.PI/3),
  part(-.061,0,0,.013,.068,.068,steel),part(.061,0,0,.013,.068,.068,steel),
];
const basketParts = [
  part(0,.045,0,.37,.032,.26,0x896140),
  ...[1,-1].flatMap(side=>[
    part(side*.176,.103,0,.024,.115,.264,0xa8794a),part(0,.103,side*.124,.35,.115,.024,0xa8794a),
    part(side*.175,.17,0,.036,.023,.275,0xca9c65),part(0,.17,side*.124,.37,.023,.036,0xca9c65),
    ...Array.from({length:14}, (_,i)=>{
      const row=Math.floor(i/7), j=i%7, tone=(row+j)%2?0xd0a36e:0x865839;
      return part((j-3)*.048,.076+row*.051,side*.14,.041,.043,.009,tone);
    }),
    ...Array.from({length:10}, (_,i)=>{
      const row=Math.floor(i/5), j=i%5, tone=(row+j)%2?0xd0a36e:0x865839;
      return part(side*.191,.076+row*.051,(j-2)*.049,.009,.043,.042,tone);
    }),
  ]),
];
const plaid = [
  part(0,-.16,0,.55,.32,.036,0x35495c),
  part(0,-.315,.011,.56,.024,.053,0x242e38),
  ...Array.from({length:40},(_,i)=>{
    const col=i%8, row=Math.floor(i/8);
    const tone = col%4===0 && row%2===0 ? 0xd4bd9c : col%4===0 || row%2===0 ? 0x887363 : 0x495d70;
    return part((col-3.5)*.066,-.04-row*.062,.019,.065,.061,.008,tone);
  }),
];

export function createScooterModel() {
  const root = new THREE.Group(), frame = new THREE.Group(), parked = new THREE.Group();
  root.name = 'scooter';
  parked.name = 'parked-scooter';
  root.rotation.order = parked.rotation.order = 'YXZ';
  root.add(frame);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial({roughness:.73});
  const paintMaterial = new THREE.MeshStandardMaterial({roughness:.34,metalness:.12});
  const glow = new THREE.MeshBasicMaterial();
  const textile = new THREE.MeshStandardMaterial({roughness:.95});
  const batches = [];
  const local = new THREE.Object3D(), color = new THREE.Color();
  function group(parent, name, x=0, y=0, z=0) {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x,y,z);
    parent.add(node);
    return node;
  }
  function batch(parent, name, parts, surface=material) {
    const mesh = new THREE.InstancedMesh(geometry, surface, parts.length);
    mesh.name = name;
    mesh.raycast = () => {};
    parts.forEach(({x,y,z,w,h,d,color:hex,rx}, i)=>{
      local.position.set(x,y,z);
      local.scale.set(w,h,d);
      local.rotation.x = rx;
      local.updateMatrix();
      mesh.setMatrixAt(i,local.matrix);
      mesh.setColorAt(i,color.setHex(hex));
    });
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    parent.add(mesh);
    batches.push(mesh);
    return mesh;
  }
  batch(frame,'scooter-body',body);
  batch(frame,'scooter-paint',painted.map(item=>({...item,color:0xffffff})),paintMaterial);
  const fork = group(frame,'scooter-fork',0,0,frontZ);
  batch(fork,'scooter-front',front);
  batch(fork,'scooter-headlamp',[part(0,.91,-.075,.179,.069,.012,0xffe6b2)],glow);
  batch(frame,'scooter-taillamp',[part(0,.596,.737,.213,.057,.013,0xff342b)],glow);
  const wheels = [[fork,0,'front'],[frame,rearZ,'rear']].map(([parent,z,name])=>{
    batch(parent,`scooter-${name}-tire`,tire.map(item=>({...item,z:item.z+z})));
    const wheel = group(parent,`scooter-${name}-wheel`,0,wheelRadius,z);
    batch(wheel,`scooter-${name}-hub`,hub);
    return wheel;
  });
  const horn = batch(fork,'scooter-dual-horn',[-1,1].flatMap(side=>[
    part(side*.075,.802,-.064,.101,.072,.077,0x555756),
    part(side*.075,.802,-.106,.075,.050,.011,0x141a20),
    part(side*.075,.802,-.113,.015,.047,.008,steel),
  ]));
  function rearCase(name, shell, w, h, d, z, stripe) {
    const box = group(frame,name,0,.757,z);
    batch(box,`${name}-body`,[
      part(0,h/2,0,w,h,d,shell),part(0,.036,0,w+.006,.035,d+.006,trim),
      part(0,h-.055,d/2,.78*w,.036,.012,stripe),part(0,h-.024,d/2+.013,.057,.039,.022,dark),
      ...[-1,1].map(side=>part(side*w/2,h-.055,0,.01,.036,d*.7,stripe)),
    ]);
    const lid = group(box,`${name}-lid`,0,h,-d/2);
    batch(lid,`${name}-cap`,[part(0,.017,d/2,w+.015,.035,d+.016,shell),
      part(0,.038,d/2,w*.82,.009,d*.76,trim)]);
    return {box,lid};
  }
  const delivery = rearCase('scooter-delivery-box',0xe97927,.44,.305,.34,.657,0xf6dbad);
  const utility = rearCase('scooter-utility-box',0x526368,.36,.203,.27,.682,0xaab6b6);
  const basket = group(fork,'scooter-wicker-basket',0,.757,-.239);
  batch(basket,'scooter-basket-weave',basketParts);
  const parcel = batch(basket,'scooter-basket-parcel',[
    part(.024,.144,0,.219,.187,.179,0xc49b61),part(.023,.241,0,.042,.013,.179,0xead2a8),
    part(.076,.245,.042,.052,.011,.063,0xf9e9cf),
  ]);
  const wind = group(frame,'scooter-plaid-cover',0,.765,-.421);
  batch(wind,'scooter-plaid-fabric',plaid,textile);
  batch(wind,'scooter-plaid-side-flaps',[-1,1].map(side=>part(side*.261,-.176,.111,.035,.272,.218,0x374958,-.12)),textile);
  const stand = batch(frame,'scooter-stand',[
    part(-.204,.111,.21,.026,.22,.031,steel,-.27),part(-.205,.012,.242,.066,.024,.055,dark),
  ]);

  let disposed = false, angle = 0, flutter = 0;
  let lastSteer, lastLean, lastPitch;
  function setLoadout(raw) {
    if (disposed) return;
    const equipped = normalizeVehicleLoadout(raw);
    paintMaterial.color.setHex(equipped.paint===SCOOTER_PART_IDS.blue ? 0x2383af
      : equipped.paint===SCOOTER_PART_IDS.red ? 0xc73632 : cream);
    horn.visible = equipped.horn===SCOOTER_PART_IDS.horn;
    delivery.box.visible = equipped.rear===SCOOTER_PART_IDS.delivery;
    utility.box.visible = equipped.rear===SCOOTER_PART_IDS.utility;
    basket.visible = equipped.front===SCOOTER_PART_IDS.basket;
    wind.visible = equipped.wind===SCOOTER_PART_IDS.wind;
  }
  function update({distance=0,steer=0,lean=0,pitch=0,nightWeight=0,speed=0,dt=0,
    wetness=0,loaded=false,boxOpen=0}={}) {
    if (disposed) return;
    const isParked = Boolean(parked.parent);
    if (isParked) steer=lean=pitch=distance=speed=0;
    steer = scooterSteer(steer);
    if (steer!==lastSteer || lean!==lastLean || pitch!==lastPitch) {
      applyScooterPose(frame,{steer,lean,pitch});
      fork.rotation.y = steer;
      lastSteer=steer; lastLean=lean; lastPitch=pitch;
    }
    if (Number.isFinite(distance) && distance) {
      angle = (angle-distance/wheelRadius)%(2*Math.PI);
      for (const wheel of wheels) wheel.rotation.x = angle;
    }
    glow.color.setScalar(Math.max(.13,clamp(nightWeight,0,1)));
    parcel.visible = Boolean(loaded);
    const lidAngle = clamp(Number(boxOpen),0,1)*1.15;
    delivery.lid.rotation.x = utility.lid.rotation.x = 0-lidAngle;
    const flow = clamp(Math.abs(speed)/profile.speed.cruise,0,1);
    flutter = (flutter+clamp(dt,0,.05)*(5+flow*8))%(2*Math.PI);
    wind.rotation.x = flow*(.17+.054*Math.sin(flutter));
    const rain = clamp(wetness,0,1);
    textile.color.setScalar(1-.31*rain);
    textile.roughness = .95-.36*rain;
  }
  function park() {
    if (disposed || !root.parent || parked.parent) return;
    parked.position.copy(root.position);
    parked.rotation.y = root.rotation.y;
    root.parent.add(parked);
    parked.add(frame);
    stand.visible = true;
    applyScooterPose(frame);
    fork.rotation.y = 0;
    wind.rotation.x = 0;
    lastSteer = lastLean = lastPitch = 0;
  }
  function unpark() {
    if (!parked.parent) return;
    root.add(frame);
    parked.removeFromParent();
    stand.visible = false;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    unpark();
    root.removeFromParent();
    root.clear();
    for (const mesh of batches) mesh.dispose();
    geometry.dispose();
    for (const surface of [material,paintMaterial,glow,textile]) surface.dispose();
  }
  stand.visible = false;
  setLoadout();
  update();
  return {root,update,park,unpark,setLoadout,dispose};
}

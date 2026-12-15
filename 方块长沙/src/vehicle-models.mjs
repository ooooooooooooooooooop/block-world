import * as THREE from 'three';
import { createBikeModel } from './bike-model.mjs';
import { createScooterModel } from './scooter-model.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

const dark = 0x283039, rubber = 0x23262b, metal = 0xaab8bd;
const cream = 0xf4e7cf, glass = 0x395866, reflection = 0x648993;
const headlight = 0xffedbe, taillight = 0xff493b;
const sides = [-1, 1];

// Coordinates passed to these builders are fractions of width, height and length.
// Axles, tire radius and track width are specified separately in metres.
const designs = {
  skateboard: {
    paint: 0xde8a41, radius: .035, frontPair: true, steer: .12,
    build({ box, paint, axle }) {
      paint(0, .80, 0, 1, .14, .86);
      box(0, .885, 0, .94, .05, .86, 0xb27849);
      box(0, .94, 0, .92, .06, .85, 0x343339);
      for (const side of sides) {
        paint(0, .88, side * .464, .88, .15, .072);
        box(0, .968, side * .462, .83, .064, .076, 0x343339);
        box(0, .44, side * axle, .86, .12, .026, metal);
        box(0, .64, side * axle, .44, .25, .092, dark);
        for (const x of [-.16, .16]) box(x, .986, side * axle, .045, .028, .013, metal);
      }
    },
  },
  'folding-bike': {
    paint: 0xeeb73e, radius: .275, steer: .52,
    build({ box, paint, lamp, axle }) {
      paint(0, .49, .025, .14, .088, .53);
      box(0, .494, .065, .19, .107, .072, dark);
      box(.105, .51, .064, .047, .053, .08, metal);
      paint(0, .395, .216, .115, .074, .21);
      box(0, .662, .113, .071, .31, .033, metal);
      box(0, .838, .124, .38, .052, .151, dark);
      box(0, .76, -axle, .079, .42, .036, metal);
      box(0, .964, -axle, 1, .072, .045, dark);
      box(0, .966, -axle, .57, .042, .05, metal);
      for (const side of sides) {
        paint(side * .08, .42, -axle, .055, .35, .036);
        box(side * .09, .36, axle, .046, .19, .049, metal);
      }
      box(0, .305, .018, .46, .038, .044, metal);
      box(0, .566, axle, .29, .026, .24, dark);
      lamp(0, .605, -.37, .15, .041, .027, headlight);
      lamp(0, .557, .425, .15, .038, .018, taillight);
    },
  },
  'retro-moped': {
    paint: 0x9ab9a0, radius: .31, steer: .42,
    build({ box, paint, lamp, axle }) {
      paint(0, .389, .222, .63, .28, .43);
      paint(0, .502, .217, .55, .15, .45);
      box(0, .279, -.038, .62, .068, .43, dark);
      box(0, .623, .133, .47, .105, .265, 0x53382d);
      box(0, .601, .29, .45, .089, .118, 0x53382d);
      box(0, .647, .249, .44, .014, .016, 0xc69264);
      // Stepped edges give the shield a curved silhouette in profile and head-on.
      paint(0, .456, -.285, .42, .22, .128);
      paint(0, .588, -.312, .55, .20, .111);
      paint(0, .713, -.29, .60, .104, .091);
      paint(0, .782, -.252, .44, .051, .074);
      paint(0, .51, -axle, .36, .059, .23);
      box(0, .847, -.262, .11, .18, .067, metal);
      box(0, .914, -.276, 1, .049, .046, dark);
      for (const side of sides) {
        box(side * .415, .952, -.291, .027, .071, .023, metal);
        box(side * .415, .982, -.291, .14, .036, .041, cream);
        box(side * .208, .588, .41, .035, .029, .18, metal);
      }
      for (const z of [.348, .41, .471]) box(0, .588, z, .43, .029, .015, metal);
      box(0, .828, -.316, .241, .164, .072, metal);
      lamp(0, .828, -.358, .19, .086, .022, headlight);
      lamp(0, .828, -.358, .158, .117, .022, headlight);
      lamp(0, .828, -.358, .106, .145, .022, headlight);
      lamp(0, .515, .442, .27, .048, .025, taillight);
    },
  },
  'cargo-trike': {
    paint: 0x257999, radius: .32, steer: .46,
    build(parts) {
      const { box, paint, lamp, axle } = parts;
      trikeFrame(parts);
      openBed(parts, .98, .205, .35, .49, .58);
      paint(0, .51, -.243, .54, .27, .132);
      box(0, .73, -.317, .19, .253, .055, dark);
      box(0, .925, -.365, .79, .054, .032, metal);
      for (const side of sides) {
        box(side * .37, .961, -.358, .024, .078, .026, metal);
        box(side * .37, .984, -.352, .14, .032, .032, dark);
        paint(side * .414, .51, axle, .112, .08, .24);
      }
      lamp(0, .626, -.492, .24, .09, .016, headlight);
      box(0, .615, -.411, .33, .13, .149, dark);
    },
  },
  'canopy-trike': {
    paint: 0x368977, radius: .33, steer: .42,
    build(parts) {
      const { box, paint, lamp } = parts;
      trikeFrame(parts);
      openBed(parts, .94, .219, .35, .422, .55);
      paint(0, .375, -.273, .61, .252, .247);
      box(0, .557, -.365, .72, .242, .033, glass);
      box(-.18, .612, -.383, .31, .025, .006, reflection);
      box(0, .506, -.387, .31, .019, .007, dark);
      for (const side of sides) {
        box(side * .347, .64, -.355, .037, .49, .033, dark);
        box(side * .354, .651, .008, .043, .515, .04, dark);
        box(side * .455, .922, -.176, .09, .079, .51, cream);
      }
      box(0, .949, -.173, .92, .08, .53, cream);
      box(0, .99, -.182, .80, .02, .45, 0xfff3d4);
      box(0, .875, -.421, .85, .041, .046, cream);
      for (const side of sides) lamp(side * .217, .395, -.491, .153, .057, .018, headlight);
    },
  },
  'micro-ev': {
    paint: 0x7bb7bc, radius: .26, frontPair: true, steer: .46,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .27, .36);
      paint(0, .446, .025, .955, .36, .875);
      paint(0, .613, .046, .92, .155, .747);
      cabin(parts, .063, .64, .682, .913, .98);
      paint(0, .986, .063, .82, .028, .646);
      for (const side of sides) {
        box(side * .478, .529, .143, .015, .029, .071, cream);
        box(side * .478, .442, .201, .009, .229, .009, dark);
        lamp(side * .344, .451, -.483, .205, .103, .024, headlight);
        lamp(side * .373, .469, .48, .117, .119, .019, taillight);
      }
      box(0, .306, -.478, .42, .051, .035, dark);
      box(0, .485, -.467, .163, .021, .023, metal);
    },
  },
  'changsha-taxi': {
    paint: 0x177eb8, radius: .32, frontPair: true, steer: .48,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .275, .42);
      paint(0, .422, 0, .965, .258, .953);
      box(0, .554, 0, .967, .056, .931, 0xf1f3ee);
      box(0, .573, -.3, .933, .084, .355, 0xf1f3ee);
      box(0, .565, .36, .933, .077, .228, 0xf1f3ee);
      cabin(parts, .018, .506, .565, .876, .927);
      box(0, .941, -.025, .38, .047, .158, dark);
      lamp(0, .982, -.026, .352, .036, .134, 0xd8fbdf);
      box(0, .981, -.094, .127, .023, .006, 0x38876b);
      for (const side of sides) {
        box(side * .486, .551, .017, .009, .08, .113, 0xf1f3ee);
        box(side * .492, .552, .017, .005, .048, .04, 0x418b64);
        box(side * .482, .526, -.025, .008, .282, .007, dark);
        for (const z of [-.065, .187]) box(side * .486, .578, z, .015, .016, .039, dark);
        lamp(side * .344, .528, -.487, .233, .072, .024, headlight);
        lamp(side * .369, .528, .487, .19, .069, .024, taillight);
      }
      box(0, .499, -.488, .364, .081, .017, dark);
      for (const y of [.477, .501, .525]) box(0, y, -.498, .329, .01, .004, metal);
    },
  },
  'food-van': {
    paint: 0xca6850, radius: .34, frontPair: true, steer: .43,
    build(parts) {
      const { box, paint, lamp } = parts;
      carSills(parts, .205, .41);
      paint(0, .34, .08, .958, .24, .776);
      paint(0, .317, -.335, .916, .235, .268);
      cabin(parts, -.269, .275, .415, .747, .805);
      box(0, .77, .128, .95, .07, .687, cream);
      box(0, .69, .458, .937, .114, .034, cream);
      box(0, .542, .458, .937, .23, .032, cream);
      box(-.46, .603, .119, .033, .29, .652, cream);
      box(.46, .732, .119, .035, .062, .653, cream);
      box(.46, .499, .116, .035, .089, .656, cream);
      for (const z of [-.154, .383]) box(.464, .621, z, .036, .19, .122, cream);
      // Keep the serving aperture open, with shaded interior, counter and striped canopy.
      box(-.14, .577, .115, .019, .224, .417, 0x454038);
      box(.21, .548, .12, .58, .022, .436, 0xd5ac78);
      for (let i = 0; i < 8; i++) {
        box(.408, .736, -.088 + .058 * i, .184, .02, .058, i % 2 ? cream : 0xa74533);
        box(.492, .719, -.088 + .058 * i, .016, .03, .058, i % 2 ? cream : 0xa74533);
      }
      for (const z of [.024, .063, .102]) box(.248, .572, z, .045, .027, .021, cream);
      box(.125, .61, .282, .112, .11, .112, metal);
      box(.125, .671, .282, .115, .017, .116, dark);
      box(0, .828, .114, .56, .057, .348, dark);
      box(0, .925, .114, .58, .15, .339, 0xad4939);
      box(.294, .924, .114, .02, .108, .293, cream);
      box(.308, .904, .114, .008, .018, .144, 0xad4939);
      for (const z of [.08, .114, .148]) box(.308, .941, z, .008, .022, .014, 0xad4939);
      for (const side of sides) {
        lamp(side * .337, .365, -.484, .206, .073, .025, headlight);
        lamp(side * .396, .327, .479, .115, .12, .026, taillight);
      }
    },
  },
};

function trikeFrame({ box, paint, lamp, axle }) {
  box(0, .251, .063, .49, .113, .67, dark);
  box(0, .281, axle, .83, .047, .044, metal);
  box(0, .33, -.168, .53, .066, .29, dark);
  paint(0, .418, -.312, .244, .079, .214);
  box(0, .381, .011, .345, .168, .135, dark);
  box(0, .485, -.024, .45, .08, .196, rubber);
  box(0, .539, .046, .45, .136, .048, rubber);
  box(0, .25, .49, .83, .054, .02, dark);
  for (const side of sides) {
    box(side * .077, .357, -axle, .038, .24, .036, metal);
    lamp(side * .314, .292, .492, .133, .059, .016, taillight);
  }
}

function openBed({ box, paint }, width, z, floor, rail, length) {
  const wallY = (floor + rail) / 2, wallHeight = rail - floor;
  paint(0, .322, z, width, .062, length);
  box(0, .355, z, width - .1, .014, length - .028, 0x49626a);
  for (const side of sides) {
    paint(side * (width / 2 - .024), wallY, z, .048, wallHeight + .028, length);
    paint(side * (width / 2 - .029), rail, z, .058, .024, length);
    for (const rib of [-.30, 0, .30]) {
      box(side * (width / 2 - .006), wallY, z + rib * length, .011, wallHeight, .023, metal);
    }
    paint(0, wallY, z + side * (length / 2 - .009), width, wallHeight + .028, .018);
  }
  box(0, rail - .035, z + length / 2 - .004, .114, .026, .012, metal);
}

function carSills({ box, axle }, y, clearance) {
  box(0, y + .018, 0, .83, .13, .84, dark);
  for (const side of sides) {
    box(side * .43, y - .009, 0, .114, .072, .51, dark);
    box(0, y + .037, side * .482, .94, .092, .036, dark);
    for (const z of [-axle, axle]) {
      box(side * .459, clearance, z, .082, .037, .188, dark);
    }
  }
}

function cabin({ box }, z, length, bottom, top, roof) {
  box(0, (bottom + top) / 2, z, .82, top - bottom, length, glass);
  box(0, (top + roof) / 2, z, .845, roof - top, length + .032, cream);
  for (const side of sides) {
    for (const offset of [-.48, 0, .48]) {
      box(side * .411, (bottom + top) / 2, z + offset * length, .026, top - bottom, .024, cream);
    }
    box(side * .412, top - .025, z - length * .23, .014, .019, length * .36, reflection);
    box(side * .473, bottom + .048, z - length * .35, .054, .048, .061, dark);
  }
  box(-.13, top - .049, z - length / 2, .37, .019, .009, reflection);
}

const clamp = (value, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0;

function createVoxelModel(spec) {
  const { id, dimensions: { width, height, length, wheelbase, trackWidth } } = spec;
  const design = designs[id];
  const root = new THREE.Group(), frame = new THREE.Group();
  root.add(frame);
  const geometry = new THREE.BoxGeometry();
  const surface = new THREE.MeshStandardMaterial({ roughness: .76 });
  const paintSurface = new THREE.MeshStandardMaterial({ roughness: .39, metalness: .15 });
  const batches = [], rigid = [], painted = [], lamps = [];
  const local = new THREE.Object3D(), color = new THREE.Color();

  function part(list, x, y, z, w, h, d, hex) {
    list.push([x * width, y * height, z * length, w * width, h * height, d * length, hex]);
  }

  design.build({
    box: part.bind(null, rigid), paint: part.bind(null, painted), lamp: part.bind(null, lamps),
    axle: wheelbase / (2 * length),
  });
  const glow = lamps.length ? new THREE.MeshBasicMaterial() : null;

  function batch(parent, name, parts, material) {
    if (!parts.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
    mesh.name = name;
    mesh.raycast = () => {};
    parts.forEach(([x, y, z, w, h, d, hex = 0xffffff], index) => {
      local.position.set(x, y, z);
      local.scale.set(w, h, d);
      local.updateMatrix();
      mesh.setMatrixAt(index, local.matrix);
      mesh.setColorAt(index, color.setHex(hex));
    });
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
    batches.push(mesh);
  }

  batch(frame, 'body', rigid, surface);
  batch(frame, 'paint', painted, paintSurface);
  batch(frame, 'lamps', lamps, glow);
  const radius = design.radius;
  const tireWidth = trackWidth ? width - trackWidth : Math.min(.12, width * .22);
  const diameter = radius * 2;
  // Chamfer the tread silhouette with three overlapping cuboids.
  const tread = [[diameter, diameter * .56], [diameter * .82, diameter * .82], [diameter * .56, diameter]];
  const wheels = [];
  for (const front of [true, false]) {
    const pairs = trackWidth > 0 && (!front || design.frontPair);
    for (const x of pairs ? [-trackWidth / 2, trackWidth / 2] : [0]) {
      const wheel = new THREE.Group(), hub = new THREE.Group();
      wheel.name = `wheel-${front ? 'front' : 'rear'}-${x < 0 ? 'left' : x > 0 ? 'right' : 'center'}`;
      wheel.position.set(x, radius, (front ? -1 : 1) * wheelbase / 2);
      frame.add(wheel);
      wheel.add(hub);
      batch(wheel, 'tread', tread.map(([h, d]) => [0, 0, 0, tireWidth, h, d, rubber]), surface);
      const hubSide = tireWidth * .48;
      batch(hub, 'hub', sides.flatMap(side => [
        [side * hubSide, 0, 0, tireWidth * .04, radius * 1.17, radius * .86, metal],
        [side * hubSide, 0, 0, tireWidth * .04, radius * .86, radius * 1.17, metal],
        [side * hubSide, 0, 0, tireWidth * .04, radius * .26, radius * 1.02, dark],
      ]), surface);
      wheels.push({ wheel, hub, front });
    }
  }

  let roll = 0;
  const normal = new THREE.Vector3(), inverse = new THREE.Quaternion();
  function update({ distance = 0, steer = 0, lean = 0, pitch = 0, nightWeight = 0 } = {}) {
    steer = clamp(steer, -design.steer, design.steer);
    lean = clamp(lean, -.31, .31);
    pitch = clamp(pitch, -.29, .29);
    if (spec.chassis === 'cargo-trike' || spec.chassis === 'urban-four-wheel') lean = pitch = 0;
    frame.rotation.set(pitch, 0, lean);
    normal.set(0, 1, 0).applyQuaternion(inverse.copy(frame.quaternion).invert());
    if (Number.isFinite(distance)) roll = (roll - distance / radius) % (2 * Math.PI);
    let floor = Infinity;
    for (const { wheel, hub, front } of wheels) {
      const yaw = front ? steer : 0;
      wheel.rotation.y = yaw;
      hub.rotation.x = roll;
      const x = normal.x * Math.cos(yaw) - normal.z * Math.sin(yaw);
      const z = normal.x * Math.sin(yaw) + normal.z * Math.cos(yaw);
      const drop = Math.max(...tread.map(([h, d]) =>
        (Math.abs(x) * tireWidth + Math.abs(normal.y) * h + Math.abs(z) * d) / 2));
      floor = Math.min(floor, normal.dot(wheel.position) - drop);
    }
    frame.position.y = -floor;
    glow?.color.setScalar(Math.max(.2, clamp(nightWeight, 0, 1)));
  }

  function setLoadout({ paint } = {}) {
    if (id === 'changsha-taxi' && paint === 'green-white') paint = 0x28896c;
    if (typeof paint === 'string' && /^#[\da-f]{6}$/i.test(paint)) paint = Number.parseInt(paint.slice(1), 16);
    paintSurface.color.setHex(Number.isInteger(paint) && paint >= 0 && paint <= 0xffffff ? paint : design.paint);
  }

  update();
  return { root, update, setLoadout, dispose() {
    root.clear();
    batches.forEach(mesh => mesh.dispose());
    geometry.dispose();
    surface.dispose();
    paintSurface.dispose();
    glow?.dispose();
  } };
}

// Measure visible stock parts in the neutral pose. The adapter keeps the legacy
// articulation and loadout logic intact while fitting its stock visual envelope.
function fitLegacyModel(visual, model, { width, height, length }) {
  model.root.updateMatrixWorld(true);
  const bounds = new THREE.Box3(), instance = new THREE.Matrix4(), point = new THREE.Vector3();
  model.root.traverseVisible(mesh => {
    if (!mesh.isInstancedMesh) return;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instance);
      instance.premultiply(mesh.matrixWorld);
      for (const x of sides) for (const y of sides) for (const z of sides) {
        bounds.expandByPoint(point.set(x / 2, y / 2, z / 2).applyMatrix4(instance));
      }
    }
  });
  const size = bounds.getSize(new THREE.Vector3());
  visual.scale.set(width / size.x, height / size.y, length / size.z);
  visual.position.y = -bounds.min.y * visual.scale.y;
}

export function createVehicleModel(vehicleId, { loadout } = {}) {
  const spec = vehicleSpec(vehicleId);
  if (!spec) throw new RangeError(`Unknown vehicle: ${String(vehicleId)}`);
  const root = new THREE.Group(), visual = new THREE.Group(), parked = new THREE.Group();
  root.name = vehicleId;
  parked.name = `parked-${vehicleId}`;
  root.rotation.order = 'YXZ';
  const model = vehicleId === 'bike' ? createBikeModel()
    : vehicleId === 'scooter' ? createScooterModel() : createVoxelModel(spec);
  if (vehicleId === 'bike' || vehicleId === 'scooter') fitLegacyModel(visual, model, spec.dimensions);
  visual.add(model.root);
  root.add(visual);
  let disposed = false;

  // The shared bike has faceted tires and rotates its whole model when leaning.
  // Project the animated instance boxes onto Y in the adapter's ground frame.
  const bikeMatrix = vehicleId === 'bike' ? new THREE.Matrix4() : null;
  const bikeParts = bikeMatrix ? model.root.children : null;
  function groundBike() {
    if (!bikeMatrix) return;
    model.root.updateMatrix();
    let bottom = Infinity;
    for (const mesh of bikeParts) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, bikeMatrix);
        const { elements: m } = bikeMatrix.premultiply(model.root.matrix);
        bottom = Math.min(bottom, m[13] - (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9])) / 2);
      }
    }
    visual.position.y = -bottom * visual.scale.y;
  }

  function update(pose) {
    if (disposed) return;
    model.update(parked.parent ? { ...pose, distance: 0, steer: 0, lean: 0, pitch: 0, speed: 0 } : pose);
    groundBike();
  }

  function park() {
    if (disposed || !root.parent || parked.parent) return;
    update();
    // The scooter provides a grounded kickstand pose. Keep the bike upright
    // in the common parking anchor so its legacy visual tilt stays optional.
    if (vehicleId === 'scooter') model.park();
    parked.position.copy(root.position);
    parked.rotation.y = root.rotation.y;
    root.parent.add(parked);
    parked.add(visual);
  }

  function unpark() {
    if (disposed || !parked.parent) return;
    model.unpark?.();
    root.add(visual);
    parked.removeFromParent();
  }

  function setLoadout(next) {
    if (!disposed) model.setLoadout?.(next ?? undefined);
  }

  function dispose() {
    if (disposed) return;
    unpark();
    disposed = true;
    model.dispose();
    visual.clear();
    root.clear();
    root.removeFromParent();
  }

  setLoadout(loadout);
  return { vehicleId, chassis: spec.chassis, root, update, park, unpark, setLoadout, dispose };
}

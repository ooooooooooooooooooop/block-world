import {
  defaultFurnitureInteractions, furnitureSpec, getFurnitureInteraction, validateFurniturePlacement,
} from './home-furniture.mjs';
import { housingSpec } from './housing-catalog.mjs';

const TAU = Math.PI * 2;
const isId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const normalizeYaw = yaw => {
  const wrapped = yaw % TAU;
  return (wrapped < 0 ? wrapped + TAU : wrapped) || 0;
};

function buildFabricSofa(root, spec, { mat, part }) {
  const frame = mat(0x8c9a86, { roughness: 0.92 });
  const back = mat(0x7d8a77, { roughness: 0.92 });
  const leg = mat(0x4d3a2c, { roughness: 0.85 });
  const cushionIdle = mat(0xe8dcc8, { roughness: 0.95 });
  const cushionPressed = mat(0xd2be9f, { roughness: 0.95 });
  for (const x of [-0.9, 0.9]) {
    for (const z of [-0.34, 0.34]) {
      part(root, 'box', leg, { name: 'sofa-foot', x, y: 0.04, z, w: 0.1, h: 0.08, d: 0.1 });
    }
  }
  part(root, 'box', frame, { name: 'sofa-base', y: 0.24, w: 2.1, h: 0.32, d: 0.9 });
  part(root, 'box', back, { name: 'sofa-back', y: 0.58, z: -0.32, w: 2.1, h: 0.56, d: 0.26 });
  for (const side of [-1, 1]) {
    part(root, 'box', frame, { name: 'sofa-arm', x: side * 0.98, y: 0.48, w: 0.14, h: 0.44, d: 0.9 });
  }
  const cushions = [-0.62, 0, 0.62].map((x, index) => part(root, 'box', cushionIdle, {
    name: `sofa-cushion-${index}`, x, y: 0.44, z: 0.06, w: 0.58, h: 0.14, d: 0.72,
  }));
  return {
    apply(states) {
      const seated = states.sit === 'seated';
      for (const cushion of cushions) {
        cushion.material = seated ? cushionPressed : cushionIdle;
        cushion.position.y = seated ? 0.4 : 0.44;
        cushion.scale.y = seated ? 0.1 : 0.14;
      }
    },
  };
}

function buildBeanbag(root, spec, { mat, part }) {
  const idle = mat(0xc97b5a, { roughness: 0.96 });
  const pressed = mat(0xac6448, { roughness: 0.96 });
  const seam = mat(0x7a4a36, { roughness: 0.9 });
  part(root, 'cylinder', seam, { name: 'beanbag-base', y: 0.02, w: 0.62, h: 0.04, d: 0.62 });
  const body = part(root, 'sphere', idle, { name: 'beanbag-body', y: 0.39, w: 0.85, h: 0.78, d: 0.85 });
  return {
    apply(states) {
      const seated = states.sit === 'seated';
      const height = seated ? 0.58 : 0.78;
      body.material = seated ? pressed : idle;
      body.scale.set(0.85, height, 0.85);
      body.position.y = height / 2;
    },
  };
}

function buildErgonomicChair(root, spec, { mat, part }) {
  const base = mat(0x2f3a45, { roughness: 0.8 });
  const seatIdle = mat(0x4b5b68, { roughness: 0.9 });
  const seatPressed = mat(0x3a4752, { roughness: 0.9 });
  const mesh = mat(0x252c33, { roughness: 0.85 });
  part(root, 'cylinder', base, { name: 'chair-base', y: 0.04, w: 0.6, h: 0.06, d: 0.6 });
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * TAU;
    part(root, 'box', base, {
      name: 'chair-spoke', x: Math.sin(angle) * 0.22, y: 0.03, z: Math.cos(angle) * 0.22,
      w: 0.06, h: 0.04, d: 0.3, ry: angle,
    });
  }
  part(root, 'cylinder', base, { name: 'chair-lift', y: 0.27, w: 0.08, h: 0.46, d: 0.08 });
  const seat = part(root, 'box', seatIdle, { name: 'chair-seat', y: 0.52, w: 0.58, h: 0.09, d: 0.55 });
  part(root, 'box', mesh, { name: 'chair-back', y: 0.88, z: -0.26, w: 0.54, h: 0.62, d: 0.08 });
  for (const side of [-1, 1]) {
    part(root, 'box', base, { name: 'chair-arm', x: side * 0.31, y: 0.67, w: 0.06, h: 0.06, d: 0.42 });
    part(root, 'box', base, { name: 'chair-arm-post', x: side * 0.31, y: 0.59, w: 0.05, h: 0.14, d: 0.05 });
  }
  return {
    apply(states) {
      const seated = states.sit === 'seated';
      seat.material = seated ? seatPressed : seatIdle;
      seat.position.y = seated ? 0.5 : 0.52;
      seat.scale.y = seated ? 0.07 : 0.09;
    },
  };
}

function buildCoffeeTable(root, spec, { mat, part, addGroup }) {
  const wood = mat(0x8a5a3b, { roughness: 0.72 });
  const leg = mat(0x6b4429, { roughness: 0.78 });
  const ceramic = mat(0xf3efe6, { roughness: 0.55 });
  const tea = mat(0x9c5d33, { roughness: 0.6 });
  part(root, 'box', wood, { name: 'coffee-table-top', y: 0.39, w: 1.1, h: 0.06, d: 0.6 });
  for (const x of [-0.48, 0.48]) {
    for (const z of [-0.23, 0.23]) {
      part(root, 'box', leg, { name: 'coffee-table-leg', x, y: 0.18, z, w: 0.07, h: 0.36, d: 0.07 });
    }
  }
  const props = addGroup(root, 'coffee-table-tea', { y: 0.42 });
  part(props, 'box', leg, { name: 'tea-tray', y: 0.02, w: 0.5, h: 0.03, d: 0.34 });
  part(props, 'cylinder', ceramic, { name: 'tea-pot', x: -0.1, y: 0.11, w: 0.14, h: 0.15, d: 0.14 });
  for (const x of [0.08, 0.18]) {
    part(props, 'cylinder', ceramic, { name: 'tea-cup', x, y: 0.06, w: 0.07, h: 0.07, d: 0.07 });
  }
  part(props, 'sphere', tea, { name: 'tea-leaf', x: -0.1, y: 0.2, w: 0.05, h: 0.03, d: 0.05 });
  return { apply(states) { props.visible = states.store === 'tea-display'; } };
}

function buildDiningTable(root, spec, { mat, part, addGroup }) {
  const wood = mat(0x9b6b43, { roughness: 0.75 });
  const leg = mat(0x7a4f2f, { roughness: 0.8 });
  const plate = mat(0xf1ede4, { roughness: 0.45 });
  const bowl = mat(0xc0563c, { roughness: 0.55 });
  part(root, 'box', wood, { name: 'dining-table-top', y: 0.72, w: 1.4, h: 0.06, d: 0.8 });
  for (const x of [-0.6, 0.6]) {
    for (const z of [-0.32, 0.32]) {
      part(root, 'box', leg, { name: 'dining-table-leg', x, y: 0.35, z, w: 0.08, h: 0.7, d: 0.08 });
    }
  }
  const dishes = addGroup(root, 'dining-table-dishes', { y: 0.75 });
  for (const x of [-0.36, 0.36]) {
    part(dishes, 'cylinder', plate, { name: 'dining-plate', x, y: 0.02, w: 0.26, h: 0.025, d: 0.26 });
    part(dishes, 'cylinder', bowl, { name: 'dining-bowl', x, y: 0.08, w: 0.12, h: 0.09, d: 0.12 });
  }
  part(dishes, 'cylinder', plate, { name: 'dining-platter', y: 0.03, w: 0.34, h: 0.04, d: 0.34 });
  return { apply(states) { dishes.visible = states.store === 'served'; } };
}

function buildDesk(root, spec, { mat, part, addGroup }) {
  const top = mat(0xb08a5e, { roughness: 0.72 });
  const panel = mat(0x7d5a3a, { roughness: 0.8 });
  const metal = mat(0x9aa3ab, { roughness: 0.45, metalness: 0.4 });
  part(root, 'box', top, { name: 'desk-top', y: 0.72, w: 1.2, h: 0.05, d: 0.6 });
  for (const side of [-1, 1]) {
    part(root, 'box', panel, { name: 'desk-side', x: side * 0.56, y: 0.36, w: 0.05, h: 0.7, d: 0.55 });
  }
  part(root, 'box', panel, { name: 'desk-modesty', y: 0.5, z: -0.26, w: 1.06, h: 0.34, d: 0.04 });
  const drawer = addGroup(root, 'desk-drawer', { x: 0.22, y: 0.52, z: 0.2 });
  part(drawer, 'box', panel, { name: 'desk-drawer-box', z: -0.16, w: 0.4, h: 0.16, d: 0.38 });
  part(drawer, 'box', top, { name: 'desk-drawer-front', z: 0.04, w: 0.42, h: 0.18, d: 0.03 });
  part(drawer, 'box', metal, { name: 'desk-drawer-handle', z: 0.065, w: 0.14, h: 0.025, d: 0.025 });
  return { apply(states) { drawer.position.z = states.store === 'open' ? 0.42 : 0.2; } };
}

function buildWardrobe(root, spec, { mat, part, addGroup }) {
  const shell = mat(0x6e5848, { roughness: 0.82 });
  const doorMat = mat(0x7f6856, { roughness: 0.78 });
  const handle = mat(0xd8c7a8, { roughness: 0.4, metalness: 0.35 });
  const insideMat = mat(0x2f2722, { roughness: 0.95 });
  const clothA = mat(0x4f6d8a, { roughness: 0.9 });
  const clothB = mat(0xb96b5a, { roughness: 0.9 });
  const clothC = mat(0xd9c7a7, { roughness: 0.9 });
  part(root, 'box', shell, { name: 'wardrobe-body', y: 1, w: 1.6, h: 2, d: 0.6 });
  const inside = addGroup(root, 'wardrobe-interior', { y: 0 });
  part(inside, 'box', insideMat, { name: 'wardrobe-back', y: 1.04, z: 0.272, w: 1.42, h: 1.7, d: 0.025 });
  part(inside, 'box', clothA, { name: 'wardrobe-cloth', x: -0.42, y: 1.25, z: 0.292, w: 0.24, h: 0.9, d: 0.02 });
  part(inside, 'box', clothB, { name: 'wardrobe-cloth', x: 0, y: 1.25, z: 0.292, w: 0.24, h: 0.9, d: 0.02 });
  part(inside, 'box', clothC, { name: 'wardrobe-cloth', x: 0.42, y: 1.25, z: 0.292, w: 0.24, h: 0.9, d: 0.02 });
  const pivotL = addGroup(root, 'wardrobe-door-left', { x: -0.8, y: 1, z: 0.325 });
  part(pivotL, 'box', doorMat, { name: 'wardrobe-door-left-panel', x: 0.4, w: 0.78, h: 1.92, d: 0.05 });
  part(pivotL, 'box', handle, { name: 'wardrobe-door-left-handle', x: 0.72, z: 0.045, w: 0.04, h: 0.36, d: 0.04 });
  const pivotR = addGroup(root, 'wardrobe-door-right', { x: 0.8, y: 1, z: 0.325 });
  part(pivotR, 'box', doorMat, { name: 'wardrobe-door-right-panel', x: -0.4, w: 0.78, h: 1.92, d: 0.05 });
  part(pivotR, 'box', handle, { name: 'wardrobe-door-right-handle', x: -0.72, z: 0.045, w: 0.04, h: 0.36, d: 0.04 });
  return {
    apply(states) {
      const open = states.store === 'open';
      pivotL.rotation.y = open ? -1.15 : 0;
      pivotR.rotation.y = open ? 1.15 : 0;
      inside.visible = open;
    },
  };
}

function buildNightstand(root, spec, { mat, part, addGroup }) {
  const wood = mat(0x8a6a4f, { roughness: 0.82 });
  const top = mat(0x73573f, { roughness: 0.76 });
  const handle = mat(0xd9c7a7, { roughness: 0.45, metalness: 0.3 });
  part(root, 'box', wood, { name: 'nightstand-body', y: 0.24, w: 0.45, h: 0.48, d: 0.4 });
  part(root, 'box', top, { name: 'nightstand-top', y: 0.49, w: 0.47, h: 0.03, d: 0.42 });
  const drawer = addGroup(root, 'nightstand-drawer', { y: 0.32, z: 0.2 });
  part(drawer, 'box', wood, { name: 'nightstand-drawer-box', z: -0.1, w: 0.36, h: 0.14, d: 0.22 });
  part(drawer, 'box', top, { name: 'nightstand-drawer-front', z: 0.015, w: 0.4, h: 0.17, d: 0.03 });
  part(drawer, 'box', handle, { name: 'nightstand-drawer-handle', z: 0.04, w: 0.12, h: 0.025, d: 0.025 });
  return { apply(states) { drawer.position.z = states.store === 'open' ? 0.32 : 0.2; } };
}

function buildBookshelf(root, spec, { mat, part, addGroup }) {
  const wood = mat(0x7a5c42, { roughness: 0.8 });
  const dark = mat(0x5c4330, { roughness: 0.85 });
  const colors = [
    mat(0xc0563c, { roughness: 0.85 }), mat(0x3f6d8c, { roughness: 0.85 }),
    mat(0xd8b15a, { roughness: 0.85 }), mat(0x4f8a63, { roughness: 0.85 }),
    mat(0x8a5b9c, { roughness: 0.85 }),
  ];
  part(root, 'box', wood, { name: 'bookshelf-back', y: 0.95, z: -0.13, w: 0.9, h: 1.9, d: 0.04 });
  for (const side of [-1, 1]) {
    part(root, 'box', wood, { name: 'bookshelf-side', x: side * 0.43, y: 0.95, w: 0.04, h: 1.9, d: 0.3 });
  }
  for (const y of [0.04, 0.5, 0.98, 1.46, 1.88]) {
    part(root, 'box', dark, { name: 'bookshelf-shelf', y, w: 0.86, h: 0.04, d: 0.3 });
  }
  const sparse = addGroup(root, 'bookshelf-sparse');
  part(sparse, 'box', colors[0], { name: 'book', x: -0.28, y: 0.68, w: 0.1, h: 0.3, d: 0.2 });
  part(sparse, 'box', colors[1], { name: 'book', x: -0.16, y: 0.65, w: 0.07, h: 0.24, d: 0.2 });
  const filled = addGroup(root, 'bookshelf-filled');
  for (const shelfY of [0.5, 0.98, 1.46]) {
    for (let i = 0; i < 5; i++) {
      const height = 0.26 + ((i + Math.round(shelfY * 10)) % 3) * 0.04;
      part(filled, 'box', colors[i % colors.length], {
        name: 'book-row', x: -0.34 + i * 0.17, y: shelfY + 0.02 + height / 2, z: 0.02,
        w: 0.12, h: height, d: 0.2,
      });
    }
  }
  return {
    apply(states) {
      const isFilled = states.store === 'filled';
      sparse.visible = !isFilled;
      filled.visible = isFilled;
    },
  };
}

function buildFloorLamp(root, spec, { mat, part }) {
  const metal = mat(0x3b3b3b, { roughness: 0.5, metalness: 0.45 });
  const shadeOff = mat(0xf2e2c4, { roughness: 0.9 });
  const shadeOn = mat(0xf7e6c0, { roughness: 0.9, emissive: 0xffb45e, emissiveIntensity: 0.75 });
  const bulbOff = mat(0x8a8378, { roughness: 0.6 });
  const bulbOn = mat(0xfff2d0, { roughness: 0.5, emissive: 0xffb45e, emissiveIntensity: 1.8 });
  part(root, 'cylinder', metal, { name: 'lamp-base', y: 0.02, w: 0.36, h: 0.04, d: 0.36 });
  part(root, 'cylinder', metal, { name: 'lamp-pole', y: 0.78, w: 0.05, h: 1.52, d: 0.05 });
  const shade = part(root, 'cylinder', shadeOff, { name: 'lamp-shade', y: 1.42, w: 0.36, h: 0.32, d: 0.36 });
  const bulb = part(root, 'sphere', bulbOff, { name: 'lamp-bulb', y: 1.28, w: 0.16, h: 0.16, d: 0.16 });
  return {
    apply(states) {
      const on = states.toggle === 'on';
      shade.material = on ? shadeOn : shadeOff;
      bulb.material = on ? bulbOn : bulbOff;
    },
  };
}

function buildOscillatingFan(root, spec, { mat, part, addGroup }) {
  const body = mat(0xd7dde0, { roughness: 0.6 });
  const dark = mat(0x40474d, { roughness: 0.65 });
  const blade = mat(0x9fc4d8, { roughness: 0.55 });
  const ledOff = mat(0x5b6368, { roughness: 0.5 });
  const ledOn = mat(0x4b8fbf, { roughness: 0.5, emissive: 0x4b8fbf, emissiveIntensity: 1.3 });
  part(root, 'cylinder', body, { name: 'fan-base', y: 0.03, w: 0.4, h: 0.06, d: 0.4 });
  part(root, 'cylinder', body, { name: 'fan-pole', y: 0.48, w: 0.05, h: 0.86, d: 0.05 });
  const head = addGroup(root, 'fan-head', { y: 0.95 });
  part(head, 'cylinder', body, { name: 'fan-motor', z: -0.03, w: 0.22, h: 0.14, d: 0.22, rx: Math.PI / 2 });
  const rotor = addGroup(head, 'fan-rotor', { z: 0.07 });
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * TAU;
    part(rotor, 'box', blade, {
      name: 'fan-blade', x: Math.sin(angle) * 0.12, y: Math.cos(angle) * 0.12,
      w: 0.07, h: 0.24, d: 0.02, rz: -angle,
    });
  }
  part(rotor, 'sphere', dark, { name: 'fan-hub', w: 0.09, h: 0.09, d: 0.06 });
  const led = part(root, 'sphere', ledOff, { name: 'fan-led', y: 0.8, z: 0.04, w: 0.05, h: 0.05, d: 0.05 });
  return {
    apply(states) { led.material = states.toggle === 'on' ? ledOn : ledOff; },
    animate(states, dt, elapsed) {
      if (states.toggle !== 'on') return;
      rotor.rotation.z += dt * 14;
      head.rotation.y = Math.sin(elapsed * 2.4) * 0.45;
    },
  };
}

function buildAirConditioner(root, spec, { mat, part, addGroup }) {
  const shell = mat(0xf2f4f5, { roughness: 0.55 });
  const ventIdle = mat(0x9fb8c9, { roughness: 0.6 });
  const ventCool = mat(0x6f9cc4, { roughness: 0.55, emissive: 0x3d7fb8, emissiveIntensity: 0.5 });
  const airflowMat = mat(0xbfe0f5, { roughness: 0.4, emissive: 0x8fc7ea, emissiveIntensity: 0.9 });
  const centerY = 1.6 + 0.15;
  part(root, 'box', shell, { name: 'ac-unit', y: centerY, w: 0.9, h: 0.3, d: 0.28 });
  const vent = part(root, 'box', ventIdle, {
    name: 'ac-vent', y: centerY - 0.1, z: 0.14, w: 0.78, h: 0.06, d: 0.04,
  });
  const airflow = addGroup(root, 'ac-airflow', { y: centerY - 0.16, z: 0.2 });
  for (const x of [-0.24, 0, 0.24]) {
    part(airflow, 'box', airflowMat, {
      name: 'ac-air-stream', x, y: -0.08, z: 0.06, w: 0.08, h: 0.02, d: 0.24, rx: 0.35,
    });
  }
  return {
    apply(states) {
      const cooling = states.toggle === 'cooling';
      vent.material = cooling ? ventCool : ventIdle;
      vent.rotation.x = cooling ? -0.45 : 0;
      airflow.visible = cooling;
    },
    animate(states, dt, elapsed) {
      if (states.toggle !== 'cooling') return;
      airflow.position.z = 0.2 + Math.sin(elapsed * 4) * 0.02;
    },
  };
}

function buildDoubleDoorFridge(root, spec, { mat, part, addGroup }) {
  const shell = mat(0xdfe4e8, { roughness: 0.5, metalness: 0.15 });
  const doorMat = mat(0xe9edf0, { roughness: 0.45, metalness: 0.15 });
  const handle = mat(0xa9b4bd, { roughness: 0.35, metalness: 0.55 });
  const lightOff = mat(0x5b5f61, { roughness: 0.6 });
  const lightOn = mat(0xfff1c9, { roughness: 0.4, emissive: 0xfff1c9, emissiveIntensity: 1.1 });
  part(root, 'box', shell, { name: 'fridge-body', y: 0.925, w: 0.7, h: 1.85, d: 0.7 });
  const panel = part(root, 'box', lightOff, { name: 'fridge-light', y: 1.25, z: 0.355, w: 0.56, h: 1.2, d: 0.016 });
  const pivotL = addGroup(root, 'fridge-door-left', { x: -0.35, y: 0.925, z: 0.38 });
  part(pivotL, 'box', doorMat, { name: 'fridge-door-left-panel', x: 0.175, w: 0.345, h: 1.8, d: 0.04 });
  part(pivotL, 'box', handle, { name: 'fridge-door-left-handle', x: 0.3, z: 0.03, w: 0.03, h: 0.5, d: 0.03 });
  const pivotR = addGroup(root, 'fridge-door-right', { x: 0.35, y: 0.925, z: 0.38 });
  part(pivotR, 'box', doorMat, { name: 'fridge-door-right-panel', x: -0.175, w: 0.345, h: 1.8, d: 0.04 });
  part(pivotR, 'box', handle, { name: 'fridge-door-right-handle', x: -0.3, z: 0.03, w: 0.03, h: 0.5, d: 0.03 });
  return {
    apply(states) {
      const open = states.toggle === 'open';
      pivotL.rotation.y = open ? -1.2 : 0;
      pivotR.rotation.y = open ? 1.2 : 0;
      panel.material = open ? lightOn : lightOff;
    },
  };
}

function buildMicrowave(root, spec, { mat, part }) {
  const shell = mat(0xd9dde0, { roughness: 0.5 });
  const glassIdle = mat(0x2c3438, { roughness: 0.3, metalness: 0.3 });
  const glassHeat = mat(0x4a3a2a, { roughness: 0.3, emissive: 0xffa24a, emissiveIntensity: 0.9 });
  const lampIdle = mat(0x6b6f72, { roughness: 0.5 });
  const lampHeat = mat(0xffc06a, { roughness: 0.45, emissive: 0xffa24a, emissiveIntensity: 1.6 });
  part(root, 'box', shell, { name: 'microwave-body', y: 0.15, w: 0.5, h: 0.3, d: 0.4 });
  const window = part(root, 'box', glassIdle, { name: 'microwave-window', x: 0.06, y: 0.15, z: 0.205, w: 0.3, h: 0.2, d: 0.02 });
  part(root, 'box', mat(0x30363b), { name: 'microwave-panel', x: -0.19, y: 0.15, z: 0.205, w: 0.09, h: 0.22, d: 0.02 });
  const lamp = part(root, 'sphere', lampIdle, { name: 'microwave-lamp', x: -0.19, y: 0.23, z: 0.22, w: 0.035, h: 0.035, d: 0.035 });
  return {
    apply(states) {
      const heating = states.toggle === 'heating';
      window.material = heating ? glassHeat : glassIdle;
      lamp.material = heating ? lampHeat : lampIdle;
    },
  };
}

function buildWashingMachine(root, spec, { mat, part, addGroup }) {
  const shell = mat(0xe6e9ec, { roughness: 0.48, metalness: 0.1 });
  const cavity = mat(0x252c32, { roughness: 0.72, metalness: 0.25 });
  const chrome = mat(0xb8c2ca, { roughness: 0.32, metalness: 0.65 });
  const drumSteel = mat(0xcfd6dc, { roughness: 0.28, metalness: 0.78 });
  const ribSteel = mat(0xe1e7ec, { roughness: 0.24, metalness: 0.82 });
  const glassIdle = mat(0x3a5263, {
    roughness: 0.14, metalness: 0.2, transparent: true, opacity: 0.34, depthWrite: false,
  });
  const glassWash = mat(0x4b7794, {
    roughness: 0.14, metalness: 0.2, emissive: 0x4ea3d1, emissiveIntensity: 0.45,
    transparent: true, opacity: 0.36, depthWrite: false,
  });
  const lampIdle = mat(0x7d8387, { roughness: 0.5 });
  const lampWash = mat(0x6fc3ee, { roughness: 0.45, emissive: 0x4ea3d1, emissiveIntensity: 1.5 });
  const panelMat = mat(0x2e353b, { roughness: 0.52 });
  const trayMat = mat(0xd8dde2, { roughness: 0.45, metalness: 0.12 });
  const laundryMats = [
    mat(0xd46a5a, { roughness: 0.92 }),
    mat(0x4e79a7, { roughness: 0.92 }),
    mat(0xe8dec8, { roughness: 0.94 }),
    mat(0xdfb24c, { roughness: 0.92 }),
  ];

  // Recessed front cabinet housing a real drum cavity behind the glass porthole.
  part(root, 'box', shell, { name: 'washer-body-back', y: 0.425, z: -0.12, w: 0.6, h: 0.85, d: 0.36 });
  part(root, 'box', shell, { name: 'washer-side-left', x: -0.26, y: 0.425, z: 0.18, w: 0.08, h: 0.85, d: 0.24 });
  part(root, 'box', shell, { name: 'washer-side-right', x: 0.26, y: 0.425, z: 0.18, w: 0.08, h: 0.85, d: 0.24 });
  part(root, 'box', shell, { name: 'washer-top-front', y: 0.745, z: 0.18, w: 0.44, h: 0.21, d: 0.24 });
  part(root, 'box', shell, { name: 'washer-bottom-front', y: 0.1, z: 0.18, w: 0.44, h: 0.2, d: 0.24 });
  part(root, 'box', cavity, { name: 'washer-cavity-back', y: 0.42, z: 0.065, w: 0.42, h: 0.42, d: 0.01 });

  // Control strip, detergent drawer, program dial, and status indicator.
  part(root, 'box', panelMat, { name: 'washer-panel', y: 0.77, z: 0.304, w: 0.52, h: 0.1, d: 0.014 });
  part(root, 'box', trayMat, { name: 'washer-detergent-tray', x: -0.17, y: 0.77, z: 0.312, w: 0.14, h: 0.055, d: 0.012 });
  part(root, 'cylinder', chrome, { name: 'washer-dial', y: 0.77, z: 0.314, w: 0.055, h: 0.018, d: 0.055, rx: Math.PI / 2 });
  const lamp = part(root, 'box', lampIdle, { name: 'washer-lamp', x: 0.17, y: 0.77, z: 0.313, w: 0.11, h: 0.032, d: 0.012 });

  // Internal stainless-steel drum assembly rotating around its Z axis.
  const drum = addGroup(root, 'washer-drum', { y: 0.42, z: 0.19 });
  part(drum, 'cylinder', drumSteel, {
    name: 'washer-drum-cylinder', z: -0.06, w: 0.34, h: 0.1, d: 0.34, rx: Math.PI / 2,
  });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU;
    part(drum, 'box', drumSteel, {
      name: `washer-drum-wall-${i}`,
      x: Math.cos(angle) * 0.165, y: Math.sin(angle) * 0.165, z: 0.035,
      w: 0.014, h: 0.138, d: 0.11, rz: angle,
    });
  }
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * TAU;
    part(drum, 'box', ribSteel, {
      name: `washer-drum-rib-${i}`,
      x: Math.cos(angle) * 0.142, y: Math.sin(angle) * 0.142, z: 0.04,
      w: 0.036, h: 0.024, d: 0.1, rz: angle,
    });
  }
  const laundrySpecs = [
    { shape: 'sphere', x: -0.055, y: -0.05, z: 0.055, w: 0.095, h: 0.075, d: 0.07 },
    { shape: 'box', x: 0.05, y: -0.06, z: 0.045, w: 0.09, h: 0.065, d: 0.07, rz: 0.4 },
    { shape: 'sphere', x: 0.015, y: 0.035, z: 0.05, w: 0.085, h: 0.068, d: 0.065 },
    { shape: 'box', x: -0.045, y: 0.045, z: 0.04, w: 0.075, h: 0.055, d: 0.06, rz: -0.55 },
  ];
  laundrySpecs.forEach((item, index) => {
    part(drum, item.shape, laundryMats[index], { name: `washer-laundry-${index}`, ...item });
  });

  // Hollow circular chrome door frame and translucent porthole glass window.
  const doorFrame = addGroup(root, 'washer-door-frame', { y: 0.42, z: 0.305 });
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * TAU;
    part(doorFrame, 'box', chrome, {
      name: `washer-door-frame-seg-${i}`,
      x: Math.cos(angle) * 0.195, y: Math.sin(angle) * 0.195, z: 0.005,
      w: 0.042, h: 0.11, d: 0.042, rz: angle,
    });
  }
  part(doorFrame, 'box', panelMat, { name: 'washer-door-handle', x: 0.195, z: 0.028, w: 0.028, h: 0.095, d: 0.018 });
  part(doorFrame, 'box', chrome, { name: 'washer-door-hinge', x: -0.215, z: 0.008, w: 0.024, h: 0.07, d: 0.032 });
  const glass = part(root, 'cylinder', glassIdle, {
    name: 'washer-door-glass', y: 0.42, z: 0.315, w: 0.35, h: 0.018, d: 0.35, rx: Math.PI / 2,
  });

  let angularSpeed = 0;
  return {
    apply(states) {
      const washing = states.toggle === 'washing';
      glass.material = washing ? glassWash : glassIdle;
      lamp.material = washing ? lampWash : lampIdle;
    },
    animate(states, dt) {
      const washing = states.toggle === 'washing';
      const targetSpeed = washing ? 6.5 : 0;
      const rate = washing ? 8 : 5;
      angularSpeed += (targetSpeed - angularSpeed) * Math.min(1, dt * rate);
      if (!washing && angularSpeed < 0.02) angularSpeed = 0;
      if (angularSpeed > 0) drum.rotation.z += angularSpeed * dt;
    },
  };
}

function buildRiceCooker(root, spec, { mat, part, addGroup }) {
  const shell = mat(0xf0f0ee, { roughness: 0.55 });
  const lid = mat(0xb8b2a6, { roughness: 0.5 });
  const lampIdle = mat(0x7f827f, { roughness: 0.5 });
  const lampCook = mat(0xffc06a, { roughness: 0.45, emissive: 0xff9e3d, emissiveIntensity: 1.6 });
  const steamMat = mat(0xf2f6f8, { roughness: 0.6, emissive: 0xdfe8ec, emissiveIntensity: 0.4 });
  part(root, 'cylinder', shell, { name: 'rice-cooker-body', y: 0.14, w: 0.32, h: 0.28, d: 0.32 });
  part(root, 'cylinder', lid, { name: 'rice-cooker-lid', y: 0.295, w: 0.3, h: 0.05, d: 0.3 });
  const lamp = part(root, 'sphere', lampIdle, { name: 'rice-cooker-lamp', y: 0.22, z: 0.16, w: 0.04, h: 0.04, d: 0.04 });
  const steam = addGroup(root, 'rice-cooker-steam', { y: 0.33 });
  for (const x of [-0.04, 0.04]) {
    part(steam, 'sphere', steamMat, { name: 'rice-steam', x, y: 0.05, w: 0.08, h: 0.12, d: 0.08 });
  }
  return {
    apply(states) {
      const cooking = states.toggle === 'cooking';
      lamp.material = cooking ? lampCook : lampIdle;
      steam.visible = cooking;
    },
    animate(states, dt, elapsed) {
      if (states.toggle !== 'cooking') return;
      steam.position.y = 0.33 + Math.sin(elapsed * 3) * 0.02;
    },
  };
}

function buildElectricKettle(root, spec, { mat, part, addGroup }) {
  const shell = mat(0xe9ecef, { roughness: 0.45, metalness: 0.15 });
  const dark = mat(0x30363b, { roughness: 0.55 });
  const lampOff = mat(0x6c7073, { roughness: 0.5 });
  const lampBoil = mat(0xffb37a, { roughness: 0.45, emissive: 0xff7a3d, emissiveIntensity: 1.6 });
  const steamMat = mat(0xf4f7f9, { roughness: 0.6, emissive: 0xe4edf1, emissiveIntensity: 0.45 });
  part(root, 'cylinder', shell, { name: 'kettle-body', y: 0.12, w: 0.2, h: 0.22, d: 0.2 });
  part(root, 'cylinder', dark, { name: 'kettle-lid', y: 0.245, w: 0.18, h: 0.04, d: 0.18 });
  part(root, 'box', dark, { name: 'kettle-handle', x: 0.13, y: 0.15, w: 0.04, h: 0.16, d: 0.05 });
  part(root, 'box', shell, { name: 'kettle-spout', x: -0.11, y: 0.18, w: 0.07, h: 0.04, d: 0.05, rz: 0.5 });
  const lamp = part(root, 'box', lampOff, { name: 'kettle-lamp', y: 0.045, z: 0.1, w: 0.05, h: 0.03, d: 0.02 });
  const steam = addGroup(root, 'kettle-steam', { y: 0.28 });
  part(steam, 'sphere', steamMat, { name: 'kettle-steam-puff', x: -0.1, y: 0.04, w: 0.07, h: 0.1, d: 0.07 });
  part(steam, 'sphere', steamMat, { name: 'kettle-steam-puff', x: -0.13, y: 0.12, w: 0.05, h: 0.08, d: 0.05 });
  return {
    apply(states) {
      const boiling = states.toggle === 'boiling';
      lamp.material = boiling ? lampBoil : lampOff;
      steam.visible = boiling;
    },
    animate(states, dt, elapsed) {
      if (states.toggle !== 'boiling') return;
      steam.position.y = 0.28 + Math.sin(elapsed * 4) * 0.02;
    },
  };
}

function buildTelevision(root, spec, { mat, part }) {
  const body = mat(0x1e2328, { roughness: 0.5 });
  const stand = mat(0x2c3238, { roughness: 0.55, metalness: 0.2 });
  const off = mat(0x101418, { roughness: 0.25 });
  const news = mat(0x3d7ec2, { roughness: 0.35, emissive: 0x2a5d9c, emissiveIntensity: 0.85 });
  const variety = mat(0xd85f8a, { roughness: 0.35, emissive: 0xb0446e, emissiveIntensity: 0.85 });
  const football = mat(0x3f9d5a, { roughness: 0.35, emissive: 0x2c7a43, emissiveIntensity: 0.85 });
  const ledOff = mat(0x5a5f63, { roughness: 0.5 });
  const ledOn = mat(0x7ad0ff, { roughness: 0.45, emissive: 0x4bb8ff, emissiveIntensity: 1.4 });
  part(root, 'box', stand, { name: 'tv-stand', y: 0.025, w: 0.9, h: 0.05, d: 0.3 });
  part(root, 'box', stand, { name: 'tv-neck', y: 0.1, w: 0.14, h: 0.14, d: 0.08 });
  part(root, 'box', body, { name: 'tv-frame', y: 0.46, w: 1.45, h: 0.74, d: 0.08 });
  const screen = part(root, 'box', off, { name: 'tv-screen', y: 0.46, z: 0.045, w: 1.36, h: 0.65, d: 0.02 });
  const led = part(root, 'box', ledOff, { name: 'tv-led', x: 0.62, y: 0.12, z: 0.05, w: 0.06, h: 0.015, d: 0.015 });
  const screens = { off, news, variety, football };
  return {
    apply(states) {
      const channel = states.play;
      screen.material = screens[channel] ?? off;
      led.material = channel === 'off' ? ledOff : ledOn;
    },
  };
}

function buildProjector(root, spec, { mat, part }) {
  const body = mat(0x2b3036, { roughness: 0.55 });
  const lensOff = mat(0x404a52, { roughness: 0.3, metalness: 0.3 });
  const lensOn = mat(0x8fd0f0, { roughness: 0.3, emissive: 0x6fb7d9, emissiveIntensity: 1.2 });
  const beamCinema = mat(0xffe4a8, { roughness: 0.4, emissive: 0xffe4a8, emissiveIntensity: 0.9 });
  const beamGaming = mat(0x7fc8ff, { roughness: 0.4, emissive: 0x7fc8ff, emissiveIntensity: 0.9 });
  part(root, 'box', body, { name: 'projector-body', y: 0.07, w: 0.32, h: 0.14, d: 0.32 });
  part(root, 'cylinder', body, { name: 'projector-foot', y: 0.012, w: 0.12, h: 0.024, d: 0.12 });
  const lens = part(root, 'cylinder', lensOff, { name: 'projector-lens', y: 0.08, z: 0.165, w: 0.1, h: 0.03, d: 0.1, rx: Math.PI / 2 });
  const beam = part(root, 'cone', beamCinema, { name: 'projector-beam', y: 0.08, z: 0.285, w: 0.46, h: 0.24, d: 0.46, rx: -Math.PI / 2 });
  return {
    apply(states) {
      const mode = states.play;
      lens.material = mode === 'off' ? lensOff : lensOn;
      beam.visible = mode !== 'off';
      beam.material = mode === 'gaming' ? beamGaming : beamCinema;
    },
  };
}

function buildBluetoothSpeaker(root, spec, { mat, part }) {
  const body = mat(0x32373d, { roughness: 0.6 });
  const grille = mat(0x596069, { roughness: 0.75, metalness: 0.2 });
  const paused = mat(0x5d6368, { roughness: 0.5 });
  const pop = mat(0xff8a5c, { roughness: 0.45, emissive: 0xff8a5c, emissiveIntensity: 1.4 });
  const folk = mat(0x8fce8a, { roughness: 0.45, emissive: 0x8fce8a, emissiveIntensity: 1.4 });
  const jazz = mat(0x7aa6ff, { roughness: 0.45, emissive: 0x7aa6ff, emissiveIntensity: 1.4 });
  part(root, 'cylinder', body, { name: 'speaker-body', y: 0.17, w: 0.24, h: 0.34, d: 0.24 });
  part(root, 'cylinder', grille, { name: 'speaker-grille', y: 0.17, w: 0.25, h: 0.2, d: 0.25 });
  const led = part(root, 'box', paused, { name: 'speaker-led', y: 0.265, z: 0.13, w: 0.12, h: 0.035, d: 0.012 });
  const leds = { paused, 'city-pop': pop, folk, jazz };
  return { apply(states) { led.material = leds[states.play] ?? paused; } };
}

function buildTeaSet(root, spec, { mat, part, addGroup }) {
  const wood = mat(0x5c3d2a, { roughness: 0.8 });
  const ceramic = mat(0xf3efe6, { roughness: 0.45 });
  const green = mat(0x3f7d6a, { roughness: 0.5 });
  part(root, 'box', wood, { name: 'tea-tray', y: 0.015, w: 0.5, h: 0.03, d: 0.35 });
  const brewing = addGroup(root, 'tea-brewing', { y: 0.03 });
  part(brewing, 'cylinder', ceramic, { name: 'tea-pot', x: -0.1, y: 0.07, w: 0.14, h: 0.13, d: 0.14 });
  part(brewing, 'sphere', green, { name: 'tea-pot-lid', x: -0.1, y: 0.14, w: 0.06, h: 0.04, d: 0.06 });
  part(brewing, 'box', ceramic, { name: 'tea-pot-spout', x: -0.19, y: 0.08, w: 0.08, h: 0.035, d: 0.04, rz: 0.4 });
  for (const x of [0.08, 0.18]) {
    part(brewing, 'cylinder', ceramic, { name: 'tea-cup', x, y: 0.035, w: 0.07, h: 0.07, d: 0.07 });
    part(brewing, 'cylinder', green, { name: 'tea-cup-tea', x, y: 0.065, w: 0.05, h: 0.01, d: 0.05 });
  }
  return { apply(states) { brewing.visible = states.store === 'brewing'; } };
}

function buildPottedPlant(root, spec, { mat, part, addGroup }) {
  const pot = mat(0xb96b4a, { roughness: 0.8 });
  const soil = mat(0x4a372b, { roughness: 0.95 });
  const leaf = mat(0x3f8a55, { roughness: 0.8 });
  const leafLight = mat(0x63a86b, { roughness: 0.8 });
  const bloom = mat(0xf2a65a, { roughness: 0.65 });
  part(root, 'cylinder', pot, { name: 'plant-pot', y: 0.16, w: 0.38, h: 0.32, d: 0.38 });
  part(root, 'cylinder', soil, { name: 'plant-soil', y: 0.325, w: 0.33, h: 0.02, d: 0.33 });
  part(root, 'cylinder', leaf, { name: 'plant-stem', y: 0.62, w: 0.05, h: 0.6, d: 0.05 });
  part(root, 'sphere', leaf, { name: 'plant-leaf', x: -0.14, y: 0.85, w: 0.34, h: 0.22, d: 0.26 });
  part(root, 'sphere', leafLight, { name: 'plant-leaf', x: 0.12, y: 0.98, w: 0.32, h: 0.24, d: 0.24 });
  const display = addGroup(root, 'plant-bloom');
  part(display, 'sphere', leafLight, { name: 'plant-leaf-top', y: 1.1, w: 0.26, h: 0.2, d: 0.22 });
  part(display, 'sphere', bloom, { name: 'plant-flower', x: -0.08, y: 1.14, w: 0.11, h: 0.11, d: 0.11 });
  part(display, 'sphere', bloom, { name: 'plant-flower', x: 0.1, y: 1.06, w: 0.09, h: 0.09, d: 0.09 });
  return { apply(states) { display.visible = states.store === 'displayed'; } };
}

function buildWallPainting(root, spec, { mat, part, addGroup }) {
  const frame = mat(0x4a3a2c, { roughness: 0.75 });
  const art = mat(0x4f7f9e, { roughness: 0.7 });
  const accent = mat(0xf0c66a, { roughness: 0.65 });
  const cloth = mat(0xe4ded2, { roughness: 0.95 });
  const y = 1.2 + 0.35;
  part(root, 'box', frame, { name: 'painting-frame', y, w: 1.0, h: 0.7, d: 0.06 });
  const artGroup = addGroup(root, 'painting-art-group');
  part(artGroup, 'box', art, { name: 'painting-canvas', y, z: 0.035, w: 0.86, h: 0.56, d: 0.02 });
  part(artGroup, 'box', accent, { name: 'painting-accent', y: y + 0.08, z: 0.047, w: 0.32, h: 0.16, d: 0.008 });
  const coverGroup = addGroup(root, 'painting-cover-group');
  part(coverGroup, 'box', cloth, { name: 'painting-cover', y, z: 0.05, w: 0.9, h: 0.6, d: 0.025 });
  return {
    apply(states) {
      const displayed = states.store === 'displayed';
      artGroup.visible = displayed;
      coverGroup.visible = !displayed;
    },
  };
}

function buildCarpet(root, spec, { mat, part, addGroup }) {
  const base = mat(0xb56a5a, { roughness: 0.95 });
  const accent = mat(0xe6c48f, { roughness: 0.95 });
  const flat = addGroup(root, 'carpet-flat');
  part(flat, 'box', base, { name: 'carpet-base', y: 0.01, w: 1.6, h: 0.02, d: 1.0 });
  part(flat, 'box', accent, { name: 'carpet-border', y: 0.022, w: 1.3, h: 0.006, d: 0.7 });
  const rolled = addGroup(root, 'carpet-rolled');
  part(rolled, 'cylinder', base, { name: 'carpet-roll', y: 0.11, w: 0.22, h: 1.6, d: 0.22, rz: Math.PI / 2 });
  for (const x of [-0.4, 0.4]) {
    part(rolled, 'box', accent, { name: 'carpet-strap', x, y: 0.11, w: 0.06, h: 0.24, d: 0.24 });
  }
  return {
    apply(states) {
      const unrolled = states.store === 'unrolled';
      flat.visible = unrolled;
      rolled.visible = !unrolled;
    },
  };
}

function buildDryingRack(root, spec, { mat, part, addGroup }) {
  const metal = mat(0xb9c2c9, { roughness: 0.4, metalness: 0.55 });
  const clothA = mat(0x6d8fa8, { roughness: 0.9 });
  const clothB = mat(0xe0d4bd, { roughness: 0.9 });
  const clothC = mat(0xc47a6a, { roughness: 0.9 });
  for (const x of [-0.66, 0.66]) {
    part(root, 'box', metal, { name: 'rack-post', x, y: 0.72, w: 0.04, h: 1.44, d: 0.04 });
  }
  for (const y of [0.82, 1.12, 1.4]) {
    part(root, 'box', metal, { name: 'rack-bar', y, w: 1.4, h: 0.03, d: 0.03 });
  }
  for (const z of [-0.22, 0.22]) {
    part(root, 'box', metal, { name: 'rack-foot', y: 0.025, z, w: 1.4, h: 0.04, d: 0.04 });
  }
  const hanging = addGroup(root, 'rack-clothes');
  part(hanging, 'box', clothA, { name: 'rack-cloth', x: -0.35, y: 0.92, w: 0.42, h: 0.52, d: 0.03 });
  part(hanging, 'box', clothB, { name: 'rack-cloth', x: 0.12, y: 0.96, w: 0.36, h: 0.44, d: 0.03 });
  part(hanging, 'box', clothC, { name: 'rack-cloth', x: 0.48, y: 0.9, w: 0.28, h: 0.48, d: 0.03 });
  return { apply(states) { hanging.visible = states.store === 'hanging'; } };
}

function buildGamingConsole(root, spec, { mat, part }) {
  const shell = mat(0x282c31, { roughness: 0.55 });
  const pad = mat(0xf2f2f2, { roughness: 0.6 });
  const off = mat(0x555b61, { roughness: 0.5 });
  const racing = mat(0xff5a5a, { roughness: 0.45, emissive: 0xe23b3b, emissiveIntensity: 1.4 });
  const football = mat(0x6fdc8f, { roughness: 0.45, emissive: 0x3f9d5a, emissiveIntensity: 1.4 });
  part(root, 'box', shell, { name: 'console-body', y: 0.06, w: 0.35, h: 0.12, d: 0.25 });
  part(root, 'box', pad, { name: 'console-controller', x: 0.06, y: 0.135, z: 0.02, w: 0.12, h: 0.03, d: 0.08 });
  const led = part(root, 'box', off, { name: 'console-led', y: 0.1, z: 0.127, w: 0.2, h: 0.025, d: 0.01 });
  const leds = { off, racing, football };
  return { apply(states) { led.material = leds[states.play] ?? off; } };
}

const BUILDERS = Object.freeze({
  'fabric-sofa': buildFabricSofa,
  'beanbag': buildBeanbag,
  'ergonomic-chair': buildErgonomicChair,
  'solid-wood-coffee-table': buildCoffeeTable,
  'dining-table': buildDiningTable,
  'desk': buildDesk,
  'wardrobe': buildWardrobe,
  'nightstand': buildNightstand,
  'bookshelf': buildBookshelf,
  'floor-lamp': buildFloorLamp,
  'oscillating-fan': buildOscillatingFan,
  'air-conditioner': buildAirConditioner,
  'double-door-fridge': buildDoubleDoorFridge,
  'microwave': buildMicrowave,
  'washing-machine': buildWashingMachine,
  'rice-cooker': buildRiceCooker,
  'electric-kettle': buildElectricKettle,
  'television': buildTelevision,
  'projector': buildProjector,
  'bluetooth-speaker': buildBluetoothSpeaker,
  'tea-set': buildTeaSet,
  'potted-plant': buildPottedPlant,
  'wall-painting': buildWallPainting,
  'carpet': buildCarpet,
  'drying-rack': buildDryingRack,
  'gaming-console': buildGamingConsole,
});

// Builds interior-local furniture models on demand. All meshes share four unit
// geometries and a bounded material cache keyed by appearance and light state.
// Visual feedback is material/visibility/transform based only; no dynamic light
// objects are created, and dispose() returns geometry, material and draw-call
// counts to zero.
export function createHomeFurnitureRuntime(THREE, { homeId, placements = [], skipInvalid = false } = {}) {
  const home = housingSpec(homeId);
  if (!home) throw new RangeError('Unknown home');
  const root = new THREE.Group();
  root.name = `furniture-${homeId}`;
  const mark = node => {
    node.userData.renderDomain = 'mutable-slot';
    return node;
  };
  mark(root);
  const geometries = new Map();
  const materials = new Map();
  const entries = new Map();
  let disposed = false;
  let elapsed = 0;
  let lastSkipped = Object.freeze([]);

  function geometryFor(shape) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    if (geometries.has(shape)) return geometries.get(shape);
    let geometry;
    if (shape === 'box') geometry = new THREE.BoxGeometry(1, 1, 1);
    else if (shape === 'cylinder') geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    else if (shape === 'cone') geometry = new THREE.ConeGeometry(0.5, 1, 12);
    else if (shape === 'sphere') geometry = new THREE.SphereGeometry(0.5, 12, 8);
    else throw new RangeError(`Unknown furniture geometry: ${shape}`);
    geometries.set(shape, geometry);
    return geometry;
  }

  function materialFor(color, options = {}) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    const {
      emissive = 0x000000, emissiveIntensity = 0, roughness = 0.8, metalness = 0,
      transparent = false, opacity = 1, depthWrite = !transparent,
    } = options;
    const key = `${color}|${emissive}|${emissiveIntensity}|${roughness}|${metalness}|${transparent ? 1 : 0}|${opacity}|${depthWrite ? 1 : 0}`;
    if (!materials.has(key)) {
      materials.set(key, new THREE.MeshStandardMaterial({
        color, emissive, emissiveIntensity, roughness, metalness, transparent, opacity, depthWrite,
      }));
    }
    return materials.get(key);
  }

  function part(parent, shape, material, {
    x = 0, y = 0, z = 0, w = 1, h = 1, d = 1, rx = 0, ry = 0, rz = 0, name = 'part',
  } = {}) {
    const mesh = new THREE.Mesh(geometryFor(shape), material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.rotation.set(rx, ry, rz);
    mark(mesh);
    parent.add(mesh);
    return mesh;
  }

  function addGroup(parent, name, {
    x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0,
  } = {}) {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x, y, z);
    node.rotation.set(rx, ry, rz);
    mark(node);
    parent.add(node);
    return node;
  }

  const helpers = { mat: materialFor, part, addGroup };

  function normalizeInteractions(spec, provided) {
    const states = defaultFurnitureInteractions(spec);
    if (provided === undefined) return states;
    if (!isPlainObject(provided)) throw new RangeError('Invalid furniture interactions');
    for (const [type, value] of Object.entries(provided)) {
      const definition = getFurnitureInteraction(spec, type);
      if (!definition || !definition.states.includes(value)) {
        throw new RangeError(`Invalid furniture interaction: ${type}`);
      }
      states[type] = value;
    }
    return states;
  }

  function normalizePlacement(input, fallbackInstanceId) {
    if (!isPlainObject(input)) throw new RangeError('Invalid furniture placement');
    const instanceId = input.instanceId ?? fallbackInstanceId;
    if (!isId(instanceId)) throw new RangeError('Invalid furniture instance id');
    const spec = furnitureSpec(input.furnitureId);
    if (!spec) throw new RangeError(`Unknown furniture: ${input.furnitureId}`);
    const slot = home.slots.find(candidate => candidate.id === input.slotId);
    if (!slot) throw new RangeError(`Unknown furniture slot: ${input.slotId}`);
    if (!Number.isFinite(input.x) || !Number.isFinite(input.z) ||
        (input.yaw !== undefined && !Number.isFinite(input.yaw))) {
      throw new RangeError('Invalid furniture pose');
    }
    const yaw = normalizeYaw(input.yaw ?? 0);
    return {
      instanceId, furnitureId: input.furnitureId, slotId: slot.id,
      x: input.x, z: input.z, yaw,
      interactions: normalizeInteractions(spec, input.interactions),
    };
  }

  function normalizePlacementsInput(input, { skipInvalid = false } = {}) {
    const valid = [];
    const skipped = [];
    if (input === undefined || input === null) return { valid, skipped };
    const rawEntries = [];
    if (Array.isArray(input)) {
      for (const entry of input) rawEntries.push([undefined, entry]);
    } else if (isPlainObject(input)) {
      for (const [instanceId, entry] of Object.entries(input)) {
        rawEntries.push([instanceId, entry]);
      }
    } else {
      if (skipInvalid) {
        skipped.push({ instanceId: null, furnitureId: null, reason: 'Invalid furniture placements' });
        return { valid, skipped };
      }
      throw new RangeError('Invalid furniture placements');
    }
    for (const [fallbackId, entry] of rawEntries) {
      let placement;
      try {
        if (!isPlainObject(entry)) throw new RangeError('Invalid furniture placement');
        const candidate = fallbackId === undefined ? entry : { ...entry, instanceId: fallbackId };
        placement = normalizePlacement(candidate, fallbackId);
      } catch (error) {
        if (!skipInvalid) throw error;
        skipped.push({
          instanceId: (isPlainObject(entry) ? entry.instanceId : undefined) ?? fallbackId ?? null,
          furnitureId: isPlainObject(entry) ? (entry.furnitureId ?? null) : null,
          reason: error?.message ?? 'Invalid furniture placement',
        });
        continue;
      }
      if (valid.some(earlier => earlier.instanceId === placement.instanceId)) {
        if (!skipInvalid) throw new RangeError(`Duplicate furniture instance: ${placement.instanceId}`);
        skipped.push({
          instanceId: placement.instanceId,
          furnitureId: placement.furnitureId,
          reason: `Duplicate furniture instance: ${placement.instanceId}`,
        });
        continue;
      }
      const check = validateFurniturePlacement({
        homeId, slotId: placement.slotId, furnitureId: placement.furnitureId,
        x: placement.x, z: placement.z, yaw: placement.yaw,
        placements: valid,
      });
      if (!check.ok) {
        if (!skipInvalid) throw new RangeError(`Invalid furniture placement: ${check.code}`);
        skipped.push({
          instanceId: placement.instanceId,
          furnitureId: placement.furnitureId,
          reason: check.code,
        });
        continue;
      }
      valid.push(placement);
    }
    return { valid, skipped };
  }

  function buildEntry(placement) {
    const spec = furnitureSpec(placement.furnitureId);
    const builder = BUILDERS[placement.furnitureId];
    if (!builder) throw new RangeError(`No furniture model: ${placement.furnitureId}`);
    const slot = home.slots.find(candidate => candidate.id === placement.slotId);
    const group = new THREE.Group();
    group.name = `furniture-${placement.instanceId}`;
    mark(group);
    group.position.set(slot.x + placement.x, 0, slot.z + placement.z);
    group.rotation.y = placement.yaw;
    let view;
    try {
      view = builder(group, spec, helpers);
      if (!view || typeof view.apply !== 'function') {
        throw new Error('Furniture builder must return apply');
      }
      group.traverse(node => mark(node));
      view.apply(placement.interactions);
    } catch (error) {
      group.clear();
      throw error;
    }
    return { instanceId: placement.instanceId, placement, spec, slot, group, view };
  }

  function removeEntry(instanceId) {
    const entry = entries.get(instanceId);
    if (!entry) return false;
    entries.delete(instanceId);
    entry.group.removeFromParent();
    entry.group.clear();
    return true;
  }

  function addFurniture(input) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    const placement = normalizePlacement(input, input?.instanceId);
    if (entries.has(placement.instanceId)) {
      throw new RangeError(`Duplicate furniture instance: ${placement.instanceId}`);
    }
    const others = [...entries.values()].map(entry => ({
      slotId: entry.placement.slotId, furnitureId: entry.placement.furnitureId,
      x: entry.placement.x, z: entry.placement.z, yaw: entry.placement.yaw,
    }));
    const check = validateFurniturePlacement({
      homeId, slotId: placement.slotId, furnitureId: placement.furnitureId,
      x: placement.x, z: placement.z, yaw: placement.yaw, placements: others,
    });
    if (!check.ok) throw new RangeError(`Invalid furniture placement: ${check.code}`);
    const entry = buildEntry(placement);
    root.add(entry.group);
    entries.set(placement.instanceId, entry);
    return entry.group;
  }

  function removeFurniture(instanceId) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    if (!isId(instanceId)) return false;
    return removeEntry(instanceId);
  }

  function syncPlacements(input, options = {}) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    const { valid: desired, skipped } = normalizePlacementsInput(input, options);
    const desiredById = new Map(desired.map(placement => [placement.instanceId, placement]));
    const additions = [];
    try {
      for (const placement of desired) {
        const existing = entries.get(placement.instanceId);
        if (existing && existing.placement.furnitureId === placement.furnitureId &&
            existing.placement.slotId === placement.slotId) continue;
        additions.push(buildEntry(placement));
      }
    } catch (error) {
      for (const entry of additions) entry.group.clear();
      throw error;
    }
    for (const [instanceId, entry] of [...entries]) {
      const next = desiredById.get(instanceId);
      if (!next || next.furnitureId !== entry.placement.furnitureId ||
          next.slotId !== entry.placement.slotId) removeEntry(instanceId);
    }
    for (const entry of additions) {
      root.add(entry.group);
      entries.set(entry.instanceId, entry);
    }
    for (const placement of desired) {
      const entry = entries.get(placement.instanceId);
      if (!entry) continue;
      const slot = home.slots.find(candidate => candidate.id === placement.slotId);
      entry.group.position.set(slot.x + placement.x, 0, slot.z + placement.z);
      entry.group.rotation.y = placement.yaw;
      entry.placement = placement;
      entry.slot = slot;
      entry.view.apply(placement.interactions);
    }
    lastSkipped = Object.freeze(skipped.map(item => Object.freeze({ ...item })));
    return [...entries.keys()];
  }

  function setInteraction(instanceId, type, value) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    const entry = entries.get(instanceId);
    if (!entry) throw new RangeError(`Unknown furniture instance: ${instanceId}`);
    const definition = getFurnitureInteraction(entry.spec, type);
    if (!definition) throw new RangeError(`Unknown furniture interaction: ${type}`);
    if (!definition.states.includes(value)) {
      throw new RangeError(`Invalid furniture interaction state: ${value}`);
    }
    entry.placement = {
      ...entry.placement,
      interactions: { ...entry.placement.interactions, [type]: value },
    };
    entry.view.apply(entry.placement.interactions);
    return value;
  }

  function getInteraction(instanceId, type) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    const entry = entries.get(instanceId);
    if (!entry) throw new RangeError(`Unknown furniture instance: ${instanceId}`);
    const definition = getFurnitureInteraction(entry.spec, type);
    return definition ? entry.placement.interactions[type] ?? null : null;
  }

  function update(deltaSeconds) {
    if (disposed) throw new Error('Furniture runtime is disposed');
    if (typeof deltaSeconds !== 'number' || !Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new RangeError('Invalid delta');
    }
    elapsed += deltaSeconds;
    for (const entry of entries.values()) {
      entry.view.animate?.(entry.placement.interactions, deltaSeconds, elapsed);
    }
  }

  function countMeshDraws(node) {
    if (!node.visible) return 0;
    let total = node.isMesh ? 1 : 0;
    for (const child of node.children) total += countMeshDraws(child);
    return total;
  }

  function getStats() {
    let meshes = 0;
    root.traverse(node => { if (node.isMesh) meshes++; });
    return Object.freeze({
      disposed,
      instances: entries.size,
      meshes,
      drawCalls: countMeshDraws(root),
      geometries: geometries.size,
      materials: materials.size,
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.clear();
    entries.clear();
    for (const geometry of geometries.values()) geometry.dispose();
    geometries.clear();
    for (const material of materials.values()) material.dispose();
    materials.clear();
    lastSkipped = Object.freeze([]);
  }

  try {
    for (const shape of ['box', 'cylinder', 'cone', 'sphere']) geometryFor(shape);
    syncPlacements(placements, { skipInvalid });
  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    root, addFurniture, removeFurniture, syncPlacements,
    setInteraction, getInteraction, update, getStats,
    getSkippedPlacements: () => lastSkipped,
    getActiveFurnitureMap: () => new Map([...entries.entries()].map(([id, entry]) => [id, entry.placement.furnitureId])),
    dispose,
  });
}

import * as THREE from 'three';

/**
 * 长沙医院建筑与院区便民设施构件库 & 1:1 现实长沙物价便民目录。
 *
 * 工程红线：
 * - 新增 PointLight 必须为 0；夜间急诊与医疗导视采用 MeshStandardMaterial.emissive 自发光。
 * - 严禁引入 rAF。
 * - 严禁体力条、生命值强制扣减或“生病强制就医”等惩罚机制。
 * - 所有对外函数严格防御 null / 非对象 / NaN 入参，绝不抛 TypeError。
 */

export const HOSPITAL_FACILITY_KINDS = Object.freeze([
  'outpatient-canopy',
  'emergency-auto-door',
  'medical-signage',
  'waiting-corridor',
  'wheelchair-bay',
  'self-service-kiosk',
  'aed-pillar',
  'waste-isolation-station',
  'pharmacy-window',
]);

export const HOSPITAL_FACILITY_SPECS = Object.freeze({
  'outpatient-canopy': Object.freeze({
    kind: 'outpatient-canopy',
    name: '门诊雨篷落客廊',
    dimensions: Object.freeze({ width: 10.0, depth: 4.2, clearHeight: 3.8, roofThickness: 0.28 }),
    partsCount: 8,
    emissive: true,
    pointLightCount: 0,
    description: '双排钢结构立柱支撑悬挑夹胶玻璃雨篷，檐口配医疗蓝自发光导视饰条，净高 3.8m 不遮挡救护与落客通行。',
  }),
  'emergency-auto-door': Object.freeze({
    kind: 'emergency-auto-door',
    name: '急诊入口自动玻璃门框',
    dimensions: Object.freeze({ width: 3.4, height: 2.8, depth: 0.28 }),
    partsCount: 7,
    emissive: true,
    pointLightCount: 0,
    description: '双开钢化玻璃感应门扇、铝合金门框、顶部红外雷达感应盒与防撞警示腰线，带“急诊”自发光横楣。',
  }),
  'medical-signage': Object.freeze({
    kind: 'medical-signage',
    name: '红十字与医疗蓝导视牌',
    dimensions: Object.freeze({ width: 1.35, height: 2.6, depth: 0.22 }),
    partsCount: 6,
    emissive: true,
    pointLightCount: 0,
    description: '混凝土基座、医疗蓝主牌面、白色底衬与立体红十字自发光徽标，夜间零 PointLight 高可见度引导。',
  }),
  'waiting-corridor': Object.freeze({
    kind: 'waiting-corridor',
    name: '院区候诊遮阳连廊',
    dimensions: Object.freeze({ width: 6.4, depth: 2.4, height: 2.9 }),
    partsCount: 9,
    emissive: false,
    pointLightCount: 0,
    description: '防滑花岗岩垫层、四立柱铝合金格栅遮阳顶棚与带扶手防腐木候诊条凳。',
  }),
  'wheelchair-bay': Object.freeze({
    kind: 'wheelchair-bay',
    name: '无障碍轮椅停放区',
    dimensions: Object.freeze({ width: 2.2, depth: 1.6, height: 1.1 }),
    partsCount: 8,
    emissive: false,
    pointLightCount: 0,
    description: '医疗蓝地面标识垫块、不锈钢限位挡杆与两台可免费临时借用的折叠轮椅实体模型。',
  }),
  'self-service-kiosk': Object.freeze({
    kind: 'self-service-kiosk',
    name: '24 小时自助挂号/取药亭',
    dimensions: Object.freeze({ width: 1.4, depth: 0.95, height: 2.25 }),
    partsCount: 7,
    emissive: true,
    pointLightCount: 0,
    description: '带防雨顶檐的 24 小时自助终端亭，含双触控发光屏、医保刷卡区、纸质凭条出口与夜间自助取药柜格。',
  }),
  'aed-pillar': Object.freeze({
    kind: 'aed-pillar',
    name: 'AED 急救立柱',
    dimensions: Object.freeze({ width: 0.48, depth: 0.42, height: 1.85 }),
    partsCount: 6,
    emissive: true,
    pointLightCount: 0,
    description: '急救绿高可见度立柱、透明防尘保护箱体、AED 自动体外除颤仪本体、应急呼叫按钮与自发光顶牌。',
  }),
  'waste-isolation-station': Object.freeze({
    kind: 'waste-isolation-station',
    name: '医疗/生活分类垃圾隔离站',
    dimensions: Object.freeze({ width: 2.6, depth: 1.1, height: 1.95 }),
    partsCount: 8,
    emissive: false,
    pointLightCount: 0,
    description: '带防雨顶棚与隔离栅栏的分类收集站：左侧黄色医疗废物专用桶与利器隔离箱，右侧蓝/灰生活垃圾分类桶。',
  }),
  'pharmacy-window': Object.freeze({
    kind: 'pharmacy-window',
    name: '便民药房窗口',
    dimensions: Object.freeze({ width: 2.8, depth: 0.9, height: 2.7 }),
    partsCount: 7,
    emissive: true,
    pointLightCount: 0,
    description: '外立面发药窗口台面、防雨挑檐、透明隔离玻璃与底部递药传递口，顶部配自发光“便民药房”灯箱。',
  }),
});

export const HOSPITAL_CONVENIENCE_CATALOG = Object.freeze([
  Object.freeze({
    id: 'surgical-mask-pack',
    name: '医用外科口罩包',
    price: 5,
    unit: '10片/包',
    category: 'medical-supply',
    description: '独立灭菌包装三层医用外科口罩，街坊与门诊窗口常备价。',
    availableAt: Object.freeze(['specialty-dental', 'general-hospital', 'community-health-station']),
    free: false,
    punitive: false,
  }),
  Object.freeze({
    id: 'bandage-iodine-kit',
    name: '创可贴与碘伏棉签',
    price: 6,
    unit: '盒（10贴+10支）',
    category: 'medical-supply',
    description: '防水透气创可贴搭配独立密封碘伏棉签，便携处理日常擦伤。',
    availableAt: Object.freeze(['specialty-dental', 'general-hospital', 'community-health-station']),
    free: false,
    punitive: false,
  }),
  Object.freeze({
    id: 'cooling-balm',
    name: '清凉油/风油精',
    price: 8,
    unit: '支/盒',
    category: 'medical-supply',
    description: '长沙夏秋防暑防蚊常用外用清凉制剂，提神止痒。',
    availableAt: Object.freeze(['specialty-dental', 'general-hospital', 'community-health-station']),
    free: false,
    punitive: false,
  }),
  Object.freeze({
    id: 'huoxiang-zhengqi',
    name: '藿香正气水',
    price: 12,
    unit: '盒（10支装）',
    category: 'medical-supply',
    description: '湿热天气解暑理气常备口服液，按长沙药房零售实价供应。',
    availableAt: Object.freeze(['general-hospital', 'community-health-station']),
    free: false,
    punitive: false,
  }),
  Object.freeze({
    id: 'basic-blood-pressure-check',
    name: '社区基础体检/量血压',
    price: 15,
    unit: '次',
    category: 'health-service',
    description: '包含血压、心率、基础体温测量与健康建议，纯自愿便民服务，无强制就医或扣血设定。',
    availableAt: Object.freeze(['general-hospital', 'community-health-station']),
    free: false,
    punitive: false,
  }),
  Object.freeze({
    id: 'wheelchair-free-loan',
    name: '便民轮椅临时借用',
    price: 0,
    unit: '次（免费）',
    category: 'accessibility-loan',
    description: '院区无障碍轮椅停放区自助登记免费借用，归还至任意院区停放点即可。',
    availableAt: Object.freeze(['specialty-dental', 'general-hospital', 'community-health-station']),
    free: true,
    punitive: false,
  }),
]);

export function listHospitalServices(filter = null) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return HOSPITAL_CONVENIENCE_CATALOG;
  }
  const category = typeof filter.category === 'string' && filter.category.trim() ? filter.category.trim() : null;
  const precinctCategory =
    typeof filter.precinctCategory === 'string' && filter.precinctCategory.trim()
      ? filter.precinctCategory.trim()
      : null;
  const onlyFree = filter.free === true;

  if (!category && !precinctCategory && !onlyFree) {
    return HOSPITAL_CONVENIENCE_CATALOG;
  }
  return Object.freeze(
    HOSPITAL_CONVENIENCE_CATALOG.filter((item) => {
      if (category && item.category !== category) return false;
      if (precinctCategory && !item.availableAt.includes(precinctCategory)) return false;
      if (onlyFree && !item.free) return false;
      return true;
    }),
  );
}

export function getHospitalServiceById(id) {
  if (typeof id !== 'string' || !id.trim()) return null;
  return HOSPITAL_CONVENIENCE_CATALOG.find((item) => item.id === id.trim()) ?? null;
}

/**
 * 计算便民服务/商品订单总价（1 长沙币 = 1 元人民币）。
 * 严格防御 null / 非数组 / NaN 数量，绝不抛 TypeError。
 */
export function calculateServiceOrderTotal(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  let totalCoins = 0;
  const resolved = [];

  for (const entry of items) {
    if (!entry || typeof entry !== 'object') return null;
    const service = getHospitalServiceById(entry.id);
    if (!service) return null;
    const qty = entry.quantity === undefined ? 1 : entry.quantity;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty <= 0) {
      return null;
    }
    const subtotal = service.price * qty;
    totalCoins += subtotal;
    resolved.push({
      id: service.id,
      name: service.name,
      unitPrice: service.price,
      quantity: qty,
      subtotal,
    });
  }

  return {
    valid: true,
    totalCoins,
    currency: 'changsha-coin',
    items: resolved,
  };
}

// ---------------------------------------------------------------------------
// Three.js 共享材质与精细化构件生成器（0 PointLight，幂等 dispose）
// ---------------------------------------------------------------------------

function createSharedMaterialPool() {
  return new Map([
    ['medicalWhite', new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.55, metalness: 0.08 })],
    ['medicalBlue', new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.15 })],
    ['steelDark', new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 })],
    ['aluminum', new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.72 })],
    [
      'glassTint',
      new THREE.MeshStandardMaterial({
        color: 0xbae6fd,
        roughness: 0.15,
        metalness: 0.1,
        transparent: true,
        opacity: 0.48,
      }),
    ],
    [
      'emissiveRedCross',
      new THREE.MeshStandardMaterial({
        color: 0xe11d48,
        emissive: 0xe11d48,
        emissiveIntensity: 1.85,
        roughness: 0.25,
      }),
    ],
    [
      'emissiveMedicalBlue',
      new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.15,
        roughness: 0.3,
      }),
    ],
    [
      'emissiveScreen',
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.9,
        roughness: 0.2,
      }),
    ],
    ['aedGreen', new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.35, metalness: 0.15 })],
    ['hazardYellow', new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45, metalness: 0.1 })],
    ['woodWarm', new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.72, metalness: 0.05 })],
    ['granite', new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85, metalness: 0.05 })],
    ['wheelRubber', new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.05 })],
  ]);
}

export function createHospitalFacilityKit() {
  const materialPool = createSharedMaterialPool();
  const geometries = new Set();
  const instancedMeshes = new Set();
  const instances = new Set();
  let disposed = false;

  function mat(key) {
    return materialPool.get(key);
  }

  function trackGeo(geo) {
    geometries.add(geo);
    return geo;
  }

  function addBox(group, w, h, d, x, y, z, material, name = '') {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    if (name) mesh.name = name;
    group.add(mesh);
    return mesh;
  }

  function addCylinder(group, rTop, rBot, h, segs, x, y, z, material, name = '') {
    const geo = trackGeo(new THREE.CylinderGeometry(rTop, rBot, h, segs));
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    if (name) mesh.name = name;
    group.add(mesh);
    return mesh;
  }

  function addCrossBadge(group, x, y, z, scale = 1, rotY = 0) {
    const cross = new THREE.Group();
    cross.position.set(x, y, z);
    cross.rotation.y = rotY;
    addBox(cross, 0.36 * scale, 0.11 * scale, 0.04 * scale, 0, 0, 0, mat('emissiveRedCross'), 'cross-h');
    addBox(cross, 0.11 * scale, 0.36 * scale, 0.04 * scale, 0, 0, 0, mat('emissiveRedCross'), 'cross-v');
    group.add(cross);
    return cross;
  }

  function buildFacility(kind, options = null) {
    if (disposed || typeof kind !== 'string' || !HOSPITAL_FACILITY_SPECS[kind]) {
      return null;
    }
    const opts = options && typeof options === 'object' ? options : {};
    const group = new THREE.Group();
    group.name = `hospital-facility-${kind}`;
    group.userData = {
      kind,
      pointLightCount: 0,
      spec: HOSPITAL_FACILITY_SPECS[kind],
    };

    switch (kind) {
      case 'outpatient-canopy': {
        // 4 根钢柱 + 横梁 + 夹胶玻璃顶棚 + 医疗蓝发光檐口 + 红十字标识
        for (const px of [-4.4, 4.4]) {
          for (const pz of [-1.6, 1.6]) {
            addCylinder(group, 0.14, 0.16, 3.8, 10, px, 1.9, pz, mat('steelDark'), 'canopy-column');
          }
        }
        addBox(group, 10.0, 0.18, 4.2, 0, 3.92, 0, mat('aluminum'), 'canopy-frame');
        addBox(group, 9.5, 0.08, 3.7, 0, 4.02, 0, mat('glassTint'), 'canopy-glass-roof');
        addBox(group, 10.04, 0.14, 0.08, 0, 3.92, -2.11, mat('emissiveMedicalBlue'), 'canopy-fascia-strip');
        addCrossBadge(group, 0, 4.22, -2.12, 1.2);
        break;
      }
      case 'emergency-auto-door': {
        // 门框立柱 + 顶梁 + 双开玻璃门扇 + 红外感应盒 + 防撞腰线 + 自发光横楣
        addBox(group, 0.16, 2.8, 0.28, -1.62, 1.4, 0, mat('aluminum'), 'door-jamb-left');
        addBox(group, 0.16, 2.8, 0.28, 1.62, 1.4, 0, mat('aluminum'), 'door-jamb-right');
        addBox(group, 3.4, 0.34, 0.3, 0, 2.63, 0, mat('steelDark'), 'door-header');
        addBox(group, 1.5, 2.4, 0.05, -0.76, 1.2, 0, mat('glassTint'), 'door-leaf-left');
        addBox(group, 1.5, 2.4, 0.05, 0.76, 1.2, 0, mat('glassTint'), 'door-leaf-right');
        addBox(group, 3.04, 0.08, 0.06, 0, 1.1, 0, mat('medicalBlue'), 'door-safety-stripe');
        addBox(group, 0.42, 0.1, 0.12, 0, 2.48, -0.18, mat('steelDark'), 'ir-motion-sensor');
        addBox(group, 1.4, 0.22, 0.04, 0, 2.66, -0.16, mat('emissiveRedCross'), 'emergency-door-sign');
        break;
      }
      case 'medical-signage': {
        // 花岗岩基座 + 双立柱 + 医疗蓝主牌面 + 白色底衬 + 立体红十字
        addBox(group, 1.1, 0.2, 0.46, 0, 0.1, 0, mat('granite'), 'sign-plinth');
        addBox(group, 0.1, 2.35, 0.1, -0.45, 1.37, 0, mat('steelDark'), 'sign-post-left');
        addBox(group, 0.1, 2.35, 0.1, 0.45, 1.37, 0, mat('steelDark'), 'sign-post-right');
        addBox(group, 1.28, 1.5, 0.12, 0, 1.72, 0, mat('medicalBlue'), 'sign-board');
        addBox(group, 0.85, 0.62, 0.03, 0, 2.02, -0.07, mat('medicalWhite'), 'sign-cross-backing');
        addCrossBadge(group, 0, 2.02, -0.09, 1.15);
        addBox(group, 0.96, 0.12, 0.03, 0, 1.35, -0.07, mat('emissiveMedicalBlue'), 'sign-glow-band');
        break;
      }
      case 'waiting-corridor': {
        // 防滑地面 + 4 柱 + 格栅遮阳顶 + 2 张防腐木长椅
        addBox(group, 6.4, 0.08, 2.4, 0, 0.04, 0, mat('granite'), 'corridor-deck');
        for (const px of [-2.9, 2.9]) {
          for (const pz of [-0.95, 0.95]) {
            addBox(group, 0.12, 2.75, 0.12, px, 1.45, pz, mat('steelDark'), 'corridor-post');
          }
        }
        addBox(group, 6.3, 0.12, 2.3, 0, 2.86, 0, mat('aluminum'), 'corridor-roof-frame');
        for (let i = -2; i <= 2; i++) {
          addBox(group, 0.08, 0.06, 2.15, i * 1.1, 2.94, 0, mat('steelDark'), 'corridor-louver');
        }
        for (const bx of [-1.45, 1.45]) {
          addBox(group, 1.8, 0.08, 0.52, bx, 0.48, 0, mat('woodWarm'), 'bench-seat');
          addBox(group, 1.8, 0.36, 0.06, bx, 0.72, 0.24, mat('woodWarm'), 'bench-back');
          addBox(group, 0.08, 0.4, 0.46, bx - 0.75, 0.24, 0, mat('steelDark'), 'bench-leg-l');
          addBox(group, 0.08, 0.4, 0.46, bx + 0.75, 0.24, 0, mat('steelDark'), 'bench-leg-r');
        }
        break;
      }
      case 'wheelchair-bay': {
        // 蓝色无障碍地面垫块 + 挡杆 + 折叠轮椅简化精模
        addBox(group, 2.2, 0.03, 1.6, 0, 0.015, 0, mat('medicalBlue'), 'wheelchair-pad');
        addBox(group, 2.0, 0.06, 0.06, 0, 0.18, 0.72, mat('aluminum'), 'wheel-stop-bar');
        for (const wx of [-0.55, 0.55]) {
          addBox(group, 0.54, 0.06, 0.52, wx, 0.48, 0, mat('wheelRubber'), 'wc-seat');
          addBox(group, 0.54, 0.48, 0.06, wx, 0.75, 0.24, mat('wheelRubber'), 'wc-back');
          for (const side of [-0.3, 0.3]) {
            const wheel = addCylinder(group, 0.28, 0.28, 0.05, 14, wx + side, 0.3, 0.04, mat('steelDark'), 'wc-wheel');
            wheel.rotation.z = Math.PI / 2;
          }
        }
        break;
      }
      case 'self-service-kiosk': {
        // 底座 + 机身 + 自发光触控屏 + 出票取药口 + 防雨遮阳顶盖 + 自发光顶标
        addBox(group, 1.4, 0.12, 0.95, 0, 0.06, 0, mat('granite'), 'kiosk-base');
        addBox(group, 1.15, 1.95, 0.65, 0, 1.09, 0, mat('medicalWhite'), 'kiosk-body');
        addBox(group, 0.82, 0.56, 0.04, 0, 1.38, -0.34, mat('emissiveScreen'), 'kiosk-touchscreen');
        addBox(group, 0.48, 0.24, 0.05, 0, 0.82, -0.34, mat('steelDark'), 'kiosk-dispense-slot');
        addBox(group, 1.42, 0.12, 1.02, 0, 2.12, -0.06, mat('medicalBlue'), 'kiosk-canopy');
        addBox(group, 0.95, 0.14, 0.04, 0, 2.12, -0.58, mat('emissiveMedicalBlue'), 'kiosk-header-glow');
        break;
      }
      case 'aed-pillar': {
        // 急救绿立柱 + 透明箱体 + AED 主机 + 报警按钮 + 自发光顶牌
        addBox(group, 0.48, 0.1, 0.42, 0, 0.05, 0, mat('steelDark'), 'aed-base');
        addBox(group, 0.36, 1.62, 0.28, 0, 0.91, 0, mat('aedGreen'), 'aed-column');
        addBox(group, 0.3, 0.42, 0.12, 0, 1.24, -0.18, mat('glassTint'), 'aed-glass-box');
        addBox(group, 0.22, 0.26, 0.08, 0, 1.24, -0.16, mat('hazardYellow'), 'aed-device');
        addBox(group, 0.08, 0.08, 0.04, 0, 0.9, -0.15, mat('emissiveRedCross'), 'aed-alarm-button');
        addBox(group, 0.38, 0.2, 0.3, 0, 1.78, 0, mat('emissiveMedicalBlue'), 'aed-top-beacon');
        break;
      }
      case 'waste-isolation-station': {
        // 隔离站底板 + 围栏 + 防雨棚 + 医疗黄桶 + 生活蓝/灰桶
        addBox(group, 2.6, 0.06, 1.1, 0, 0.03, 0, mat('granite'), 'waste-pad');
        addBox(group, 0.08, 1.85, 0.08, -1.2, 0.95, 0.45, mat('steelDark'), 'waste-post-l');
        addBox(group, 0.08, 1.85, 0.08, 1.2, 0.95, 0.45, mat('steelDark'), 'waste-post-r');
        addBox(group, 2.58, 0.1, 1.08, 0, 1.9, 0, mat('aluminum'), 'waste-roof');
        addBox(group, 0.62, 0.88, 0.56, -0.68, 0.5, 0, mat('hazardYellow'), 'medical-waste-bin');
        addBox(group, 0.64, 0.08, 0.58, -0.68, 0.96, 0, mat('emissiveRedCross'), 'medical-waste-lid');
        addBox(group, 0.58, 0.86, 0.54, 0.1, 0.49, 0, mat('medicalBlue'), 'recyclable-bin');
        addBox(group, 0.58, 0.86, 0.54, 0.78, 0.49, 0, mat('steelDark'), 'general-waste-bin');
        break;
      }
      case 'pharmacy-window': {
        // 服务台 + 两侧墙柱 + 玻璃隔断 + 递药口 + 防雨挑檐 + 自发光灯箱
        addBox(group, 2.8, 0.95, 0.8, 0, 0.475, 0, mat('medicalWhite'), 'pharmacy-counter');
        addBox(group, 0.18, 2.6, 0.4, -1.31, 1.3, 0, mat('medicalWhite'), 'pharmacy-pillar-l');
        addBox(group, 0.18, 2.6, 0.4, 1.31, 1.3, 0, mat('medicalWhite'), 'pharmacy-pillar-r');
        addBox(group, 2.44, 1.2, 0.05, 0, 1.65, -0.15, mat('glassTint'), 'pharmacy-glass');
        addBox(group, 0.68, 0.24, 0.18, 0, 1.08, -0.2, mat('aluminum'), 'pharmacy-pass-through');
        addBox(group, 2.9, 0.16, 0.95, 0, 2.58, -0.2, mat('medicalBlue'), 'pharmacy-eave');
        addBox(group, 1.8, 0.24, 0.06, 0, 2.58, -0.68, mat('emissiveMedicalBlue'), 'pharmacy-lightbox');
        break;
      }
      default:
        return null;
    }

    if (Number.isFinite(opts.x) || Number.isFinite(opts.y) || Number.isFinite(opts.z)) {
      group.position.set(
        Number.isFinite(opts.x) ? opts.x : 0,
        Number.isFinite(opts.y) ? opts.y : 0,
        Number.isFinite(opts.z) ? opts.z : 0,
      );
    }
    if (Number.isFinite(opts.yaw)) {
      group.rotation.y = opts.yaw;
    }
    instances.add(group);
    return group;
  }

  /**
   * 为整个院区构建 Three.js 场景节点（含设施构件、防撞柱 InstancedMesh、急诊红十字自发光标识，0 PointLight）。
   */
  function buildPrecinctGroup(precinct) {
    if (disposed || !precinct || typeof precinct !== 'object') return null;
    const root = new THREE.Group();
    root.name = `hospital-precinct-${precinct.id ?? 'unknown'}`;
    root.userData = {
      precinctId: precinct.id ?? null,
      sourceType: precinct.sourceType ?? 'authored-local',
      estimated: Boolean(precinct.estimated),
      pointLightCount: 0,
    };

    const facilities = Array.isArray(precinct.facilities) ? precinct.facilities : [];
    for (const f of facilities) {
      if (!f || typeof f !== 'object') continue;
      const item = buildFacility(f.kind, { x: f.x, y: f.y ?? 0, z: f.z, yaw: f.yaw ?? 0 });
      if (item) {
        item.userData.facilityId = f.id ?? null;
        root.add(item);
      }
    }

    // 使用 InstancedMesh 批量构建人车分流防撞柱，减少 draw call
    const bollards = Array.isArray(precinct.bollards) ? precinct.bollards : [];
    if (bollards.length > 0) {
      const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.1, 0.12, 0.85, 10));
      const instMesh = new THREE.InstancedMesh(bollardGeo, mat('steelDark'), bollards.length);
      instMesh.name = 'hospital-bollards-instanced';
      const dummy = new THREE.Object3D();
      bollards.forEach((b, idx) => {
        const bx = Number.isFinite(b?.x) ? b.x : 0;
        const bz = Number.isFinite(b?.z) ? b.z : 0;
        dummy.position.set(bx, 0.425, bz);
        dummy.updateMatrix();
        instMesh.setMatrixAt(idx, dummy.matrix);
      });
      instMesh.instanceMatrix.needsUpdate = true;
      instancedMeshes.add(instMesh);
      root.add(instMesh);
    }

    // 夜间急诊红十字自发光标识（emissive, 0 PointLight）
    const sign = precinct.emergencyCrossSign;
    if (sign && typeof sign === 'object') {
      const sx = Number.isFinite(sign.x) ? sign.x : 0;
      const sy = Number.isFinite(sign.y) ? sign.y : 4.0;
      const sz = Number.isFinite(sign.z) ? sign.z : 0;
      addCrossBadge(root, sx, sy, sz, 1.5, 0);
    }

    // Freeze static hospital precinct subgroup matrices; recompute only if root
    // transform changes (e.g. groundY placement) or parent forces a rebase.
    root.traverse((obj) => {
      if (obj !== root) {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
      }
    });
    root.updateMatrix();
    root.matrixAutoUpdate = false;
    let lastPx = root.position.x, lastPy = root.position.y, lastPz = root.position.z;
    let lastRx = root.rotation.x, lastRy = root.rotation.y, lastRz = root.rotation.z;
    let lastSx = root.scale.x, lastSy = root.scale.y, lastSz = root.scale.z;
    let worldInitialized = false;
    const baseUpdateMatrixWorld = THREE.Object3D.prototype.updateMatrixWorld;
    root.updateMatrixWorld = function (force) {
      const pos = this.position, rot = this.rotation, scl = this.scale;
      if (
        !worldInitialized ||
        pos.x !== lastPx || pos.y !== lastPy || pos.z !== lastPz ||
        rot.x !== lastRx || rot.y !== lastRy || rot.z !== lastRz ||
        scl.x !== lastSx || scl.y !== lastSy || scl.z !== lastSz
      ) {
        lastPx = pos.x; lastPy = pos.y; lastPz = pos.z;
        lastRx = rot.x; lastRy = rot.y; lastRz = rot.z;
        lastSx = scl.x; lastSy = scl.y; lastSz = scl.z;
        this.updateMatrix();
        this.matrixWorldNeedsUpdate = true;
        worldInitialized = true;
      }
      if (!force && !this.matrixWorldNeedsUpdate) return;
      baseUpdateMatrixWorld.call(this, true);
    };

    instances.add(root);
    return root;
  }

  function stats() {
    return {
      disposed,
      geometryCount: geometries.size,
      materialCount: materialPool.size,
      instancedMeshCount: instancedMeshes.size,
      instanceCount: instances.size,
      pointLightCount: 0,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedInstanced = new Set();

    const disposeGeometry = (geo) => {
      if (geo && !disposedGeos.has(geo) && typeof geo.dispose === 'function') {
        disposedGeos.add(geo);
        geo.dispose();
      }
    };

    const disposeMaterial = (material) => {
      if (!material) return;
      if (Array.isArray(material)) {
        for (const m of material) disposeMaterial(m);
        return;
      }
      if (!disposedMats.has(material) && typeof material.dispose === 'function') {
        disposedMats.add(material);
        material.dispose();
      }
    };

    const disposeInstancedMesh = (instMesh) => {
      if (instMesh && !disposedInstanced.has(instMesh) && typeof instMesh.dispose === 'function') {
        disposedInstanced.add(instMesh);
        instMesh.dispose();
      }
    };

    const groupsToClear = [];
    for (const root of instances) {
      root.traverse((obj) => {
        if (obj.isInstancedMesh) {
          disposeGeometry(obj.geometry);
          disposeMaterial(obj.material);
          disposeInstancedMesh(obj);
        } else if (obj.isMesh) {
          disposeGeometry(obj.geometry);
          disposeMaterial(obj.material);
        }
        if (obj.isGroup || obj.children?.length > 0) {
          groupsToClear.push(obj);
        }
      });
    }

    for (const instMesh of instancedMeshes) {
      disposeGeometry(instMesh.geometry);
      disposeMaterial(instMesh.material);
      disposeInstancedMesh(instMesh);
    }
    instancedMeshes.clear();

    for (const geo of geometries) {
      disposeGeometry(geo);
    }
    geometries.clear();

    for (const material of materialPool.values()) {
      disposeMaterial(material);
    }
    materialPool.clear();

    for (let i = groupsToClear.length - 1; i >= 0; i--) {
      groupsToClear[i].clear();
    }
    for (const root of instances) {
      root.clear();
      if (typeof root.removeFromParent === 'function') {
        root.removeFromParent();
      }
    }
    instances.clear();
  }

  return {
    buildFacility,
    buildPrecinctGroup,
    stats,
    dispose,
    get disposed() {
      return disposed;
    },
  };
}

/**
 * 住宅与商住楼立面生活化外挂微件规划器（纯函数，零 THREE 依赖）。
 * 所有尺寸、标高、配色均为 authored-estimate（估算值，非实测）。
 */

export const FACADE_LIFE_LIMITS = Object.freeze({
  perBuilding: 240,
  perChunk: 3000,
});

export const FACADE_LIFE_KINDS = Object.freeze([
  'ac-unit',
  'ac-grille',
  'ac-bracket',
  'ac-pipe',
  'ac-louver',
  'balcony-slab',
  'balcony-parapet',
  'balcony-glass',
  'balcony-rail',
  'security-grille',
  'window-planter',
  'drying-rack',
  'laundry',
  'window-hood',
]);

// estimated: 长沙常见住宅/商住立面外挂低饱和默认色板
export const FACADE_LIFE_COLOURS = Object.freeze({
  'ac-unit': 0xd8dbd6,
  'ac-grille': 0x2b3033,
  'ac-bracket': 0x7c8286,
  'ac-pipe': 0xc6cac6,
  'ac-louver': 0x8c969b,
  'balcony-slab': 0xb9b0a2,
  'balcony-parapet': 0xc8bfb0,
  'balcony-glass': 0x6b8494,
  'balcony-rail': 0x9ea6aa,
  'security-grille': 0x5a6266,
  'window-planter': 0x587a48,
  'drying-rack': 0x8f9699,
  'laundry': 0xe8e6df,
  'window-hood': 0x48627a,
});

// estimated: 晾晒衣物 6+ 色低饱和布色板（含白床单、蓝格、红衣等）
const LAUNDRY_PALETTE = Object.freeze([
  0xe8e6df, // 白床单
  0x6b8299, // 蓝格
  0xa6584c, // 砖红
  0xc9b99b, // 浅卡其
  0x7d9480, // 灰绿
  0x8e8394, // 淡紫灰
  0x8fa3b0, // 浅灰蓝
]);

// estimated: 花盆绿/红点缀
const PLANTER_PALETTE = Object.freeze([0x587a48, 0x4f7342, 0xa85248]);

// estimated: 老楼雨棚铁皮蓝/墨绿/锈红
const HOOD_PALETTE = Object.freeze([0x48627a, 0x3d5c4a, 0x8b4a3c]);

const RESIDENTIAL_FAMILIES = new Set(['residential', 'house', 'apartments']);
const COMMERCIAL_FAMILIES = new Set(['office', 'commercial']);

const SEAT = 0.025; // 与 facade-relief.mjs 一致：背面内嵌避免共面闪烁
const RIB_HALF_WIDTH = 0.075;
const RIB_CLEARANCE = 0.04;
const EDGE_MARGIN = 0.15;
const SLAB_AVOID_HALF = 0.155; // 避开 slab ±0.15m

function resolveStyle(family, wallTop) {
  if (RESIDENTIAL_FAMILIES.has(family)) {
    return wallTop <= 24 ? 'old-residential' : 'modern-residential';
  }
  if (COMMERCIAL_FAMILIES.has(family)) {
    return 'office-commercial';
  }
  return null;
}

function collectBays(from, to, bayStations) {
  const cuts = [from, ...bayStations, to];
  const bays = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    const left = i === 0 ? a + EDGE_MARGIN : a + RIB_HALF_WIDTH + RIB_CLEARANCE;
    const right = i === cuts.length - 2 ? b - EDGE_MARGIN : b - RIB_HALF_WIDTH - RIB_CLEARANCE;
    const width = right - left;
    if (width >= 1.1) {
      bays.push({
        bayIndex: i,
        left,
        right,
        width,
        center: (left + right) * 0.5,
      });
    }
  }
  return bays;
}

function collectSlabYs(wallBase, bottom, wallTop, firstBand, floorHeight) {
  const ys = [];
  if (!(floorHeight > 0)) return ys;
  for (let y = firstBand; y + 0.125 < wallTop; y += floorHeight) {
    if (y - 0.125 < wallBase || y <= bottom) continue;
    ys.push(y);
  }
  return ys;
}

function collectFloors(ctx, minY, maxY, slabYs) {
  const { bottom, firstBand, floorHeight } = ctx;
  if (!(floorHeight > 0) || maxY - minY < 0.8) return [];
  const floors = [];
  // floor 0 为底层（firstBand 以下），floor 1, 2... 为上部各层
  const startBot = firstBand - floorHeight;
  let floorIdx = 0;
  for (let fBot = startBot; fBot < maxY - 0.4; fBot += floorHeight, floorIdx++) {
    const fTop = fBot + floorHeight;
    const actualBot = Math.max(bottom, fBot);
    if (actualBot >= maxY) continue;
    // 避开层底/层顶 slab ±0.15
    let safeBot = Math.max(actualBot + 0.16, minY);
    let safeTop = Math.min(fTop - 0.16, maxY);
    for (const sy of slabYs) {
      if (sy > safeBot && sy < safeTop) {
        // 若层内意外存在 slab，取较大半段
        if (sy - safeBot >= safeTop - sy) {
          safeTop = Math.min(safeTop, sy - SLAB_AVOID_HALF);
        } else {
          safeBot = Math.max(safeBot, sy + SLAB_AVOID_HALF);
        }
      }
    }
    if (safeTop - safeBot >= 0.9) {
      floors.push({
        floor: floorIdx,
        fBot: actualBot,
        fTop,
        safeBot,
        safeTop,
      });
    }
  }
  return floors;
}

function makeBox(ctx, along, yBot, yTop, depthBack, depthFront, width, kind, colour) {
  const h = yTop - yBot;
  const d = depthFront - depthBack;
  if (!(h > 0.005) || !(d > 0.005) || !(width > 0.005)) return null;
  const box = {
    centre: ctx.point(along, (yBot + yTop) * 0.5, (depthBack + depthFront) * 0.5),
    size: [width, h, d],
    yaw: ctx.yaw,
    kind,
  };
  if (colour !== undefined) box.colour = colour;
  return box;
}

function pushBox(out, box) {
  if (box) out.push(box);
}

/**
 * a. 分体空调外机（estimated 尺寸：0.80×0.55×0.28m）+ 格栅 + L支架 + 冷凝水管
 */
function addAcUnit(out, ctx, bay, floorInfo, minY, r1, r2) {
  const { safeBot, safeTop } = floorInfo;
  if (safeTop - safeBot < 0.7) return;
  const unitW = 0.80;
  const unitH = 0.55;
  const unitD = 0.28;
  const maxOffset = Math.max(0, (bay.width - unitW - 0.1) * 0.5);
  const along = bay.center + (r1 - 0.5) * 2 * Math.min(0.25, maxOffset);
  const unitBot = Math.min(safeTop - unitH - 0.04, Math.max(safeBot + 0.06, safeBot + 0.12));
  const unitTop = unitBot + unitH;
  if (unitTop > safeTop || unitBot < minY) return;

  const backDepth = 0.06;
  const frontDepth = backDepth + unitD;

  // 主体
  pushBox(out, makeBox(ctx, along, unitBot, unitTop, backDepth, frontDepth, unitW, 'ac-unit'));
  // 前脸风扇格栅（内凹质感）
  pushBox(out, makeBox(ctx, along - 0.10, unitBot + 0.06, unitBot + 0.48, frontDepth - 0.005, frontDepth + 0.015, 0.50, 'ac-grille'));
  // 2 条 L 形支架（各 2 盒：竖贴墙段 + 水平托臂）
  const bracketBottom = Math.max(safeBot, unitBot - 0.22);
  for (const dx of [-0.28, 0.28]) {
    pushBox(out, makeBox(ctx, along + dx, bracketBottom, unitBot + 0.06, -SEAT, backDepth, 0.04, 'ac-bracket'));
    pushBox(out, makeBox(ctx, along + dx, unitBot - 0.04, unitBot, 0.02, frontDepth - 0.01, 0.04, 'ac-bracket'));
  }
  // 冷凝水管：从外机底部向下 1.2-2.4m（截断到不低于 safeBot 与 minY）
  const desiredPipeLen = 1.2 + r2 * 1.2;
  const pipeBot = Math.max(safeBot, minY, unitBot - desiredPipeLen);
  if (unitBot - pipeBot >= 0.25) {
    pushBox(out, makeBox(ctx, along + unitW * 0.5 - 0.05, pipeBot, unitBot, -SEAT, 0.025, 0.025, 'ac-pipe'));
  }
}

/**
 * 现代高层/商办空调百叶盒（estimated 尺寸：0.9×1.0×0.6m，含 3-4 条横百叶）
 */
function addAcLouver(out, ctx, bay, floorInfo, r1) {
  const { safeBot, safeTop } = floorInfo;
  const boxW = Math.min(0.90, bay.width - 0.08);
  const boxH = Math.min(1.0, safeTop - safeBot - 0.08);
  if (boxW < 0.6 || boxH < 0.6) return;
  const along = bay.center;
  const bot = safeBot + 0.04;
  const top = bot + boxH;
  const depthFront = 0.55;
  // 背板/外框底板
  pushBox(out, makeBox(ctx, along, bot, top, -SEAT, 0.14, boxW, 'ac-louver'));
  // 3-4 条横百叶
  const bladeCount = r1 < 0.5 ? 3 : 4;
  const step = boxH / (bladeCount + 0.5);
  for (let i = 0; i < bladeCount; i++) {
    const by = bot + step * (i + 0.5);
    pushBox(out, makeBox(ctx, along, by - 0.03, by + 0.03, 0.14, depthFront, boxW * 0.96, 'ac-louver'));
  }
}

/**
 * b. 凸阳台（底板 + 旧住宅实心栏板 / 现代玻璃栏板+顶扶手）
 */
function addBalcony(out, ctx, bay, floorInfo, style, r1) {
  const { safeBot, safeTop } = floorInfo;
  const isOld = style === 'old-residential';
  const railTotalH = isOld ? 1.05 : 1.02;
  const slabH = 0.12;
  if (safeTop - safeBot < slabH + railTotalH + 0.05) return;

  const width = Math.min(bay.width - 0.08, 2.45);
  if (width < 1.1) return;
  const depth = 0.9 + r1 * 0.2; // 0.9-1.1m
  const slabBot = safeBot + 0.02;
  const slabTop = slabBot + slabH;
  const along = bay.center;

  // 阳台底板
  pushBox(out, makeBox(ctx, along, slabBot, slabTop, -SEAT, depth, width, 'balcony-slab'));

  const wallThick = 0.09;
  const sideLen = depth - wallThick;
  const leftAlong = along - width * 0.5 + wallThick * 0.5;
  const rightAlong = along + width * 0.5 - wallThick * 0.5;

  if (isOld) {
    const parapetTop = slabTop + 1.05;
    pushBox(out, makeBox(ctx, along, slabTop, parapetTop, depth - wallThick, depth, width, 'balcony-parapet'));
    pushBox(out, makeBox(ctx, leftAlong, slabTop, parapetTop, 0, depth - wallThick, wallThick, 'balcony-parapet'));
    pushBox(out, makeBox(ctx, rightAlong, slabTop, parapetTop, 0, depth - wallThick, wallThick, 'balcony-parapet'));
  } else {
    const glassThick = 0.05;
    const glassTop = slabTop + 0.88;
    const railBot = glassTop;
    const railTop = railBot + 0.06;
    const gLeftAlong = along - width * 0.5 + glassThick * 0.5;
    const gRightAlong = along + width * 0.5 - glassThick * 0.5;
    if (sideLen > 0.1) {
      pushBox(out, makeBox(ctx, along, slabTop, glassTop, depth - glassThick, depth, width, 'balcony-glass'));
      pushBox(out, makeBox(ctx, gLeftAlong, slabTop, glassTop, 0, depth - glassThick, glassThick, 'balcony-glass'));
      pushBox(out, makeBox(ctx, gRightAlong, slabTop, glassTop, 0, depth - glassThick, glassThick, 'balcony-glass'));

      pushBox(out, makeBox(ctx, along, railBot, railTop, depth - 0.07, depth + 0.01, width + 0.02, 'balcony-rail'));
      pushBox(out, makeBox(ctx, gLeftAlong, railBot, railTop, 0, depth - 0.07, 0.06, 'balcony-rail'));
      pushBox(out, makeBox(ctx, gRightAlong, railBot, railTop, 0, depth - 0.07, 0.06, 'balcony-rail'));
    }
  }
}

/**
 * c. 防盗网（旧住宅 1-3 层窗）：外框 4 盒 + 竖栏 4-6 根 + 可选花盆
 */
function addSecurityGrille(out, ctx, bay, floorInfo, r1, r2) {
  const { safeBot, safeTop } = floorInfo;
  const grilleW = Math.min(1.45, bay.width - 0.12);
  const grilleH = Math.min(1.28, safeTop - safeBot - 0.12);
  if (grilleW < 0.8 || grilleH < 0.8) return;

  const along = bay.center;
  const bot = safeBot + 0.06;
  const top = bot + grilleH;
  const depthOut = 0.35 + r1 * 0.10; // 外凸 0.35-0.45m
  const barT = 0.035;

  // 外框 4 盒（上下横框 + 左右侧框）
  pushBox(out, makeBox(ctx, along, bot, bot + barT, -SEAT, depthOut, grilleW, 'security-grille'));
  pushBox(out, makeBox(ctx, along, top - barT, top, -SEAT, depthOut, grilleW, 'security-grille'));
  pushBox(out, makeBox(ctx, along - grilleW * 0.5 + barT * 0.5, bot + barT, top - barT, -SEAT, depthOut, barT, 'security-grille'));
  pushBox(out, makeBox(ctx, along + grilleW * 0.5 - barT * 0.5, bot + barT, top - barT, -SEAT, depthOut, barT, 'security-grille'));

  // 竖栏 4-6 根
  const barCount = 4 + Math.floor(r2 * 3); // 4, 5, or 6
  const innerW = grilleW - barT * 2;
  for (let i = 1; i <= barCount; i++) {
    const bx = along - innerW * 0.5 + (innerW * i) / (barCount + 1);
    pushBox(out, makeBox(ctx, bx, bot + barT, top - barT, depthOut - 0.028, depthOut, 0.024, 'security-grille'));
  }

  // 底部托板花盆（绿/红点缀）
  if (r1 < 0.65) {
    const potColour = PLANTER_PALETTE[Math.floor(r2 * PLANTER_PALETTE.length) % PLANTER_PALETTE.length];
    const potAlong = along + (r2 - 0.5) * (innerW * 0.5);
    pushBox(out, makeBox(ctx, potAlong, bot + barT, bot + barT + 0.22, 0.08, depthOut - 0.03, 0.26, 'window-planter', potColour));
  }
}

/**
 * d. 晾衣杆（2 根悬臂 + 2 根横杆）+ 晾晒衣物（2-4 件，6+ 色布色板）
 */
function addDryingRack(out, ctx, bay, floorInfo, r1, r2, r3) {
  const { safeBot, safeTop } = floorInfo;
  if (safeTop - safeBot < 1.05) return;

  const rackW = Math.min(1.55, bay.width - 0.14);
  if (rackW < 0.9) return;
  const along = bay.center;
  const reach = 0.6 + r1 * 0.2; // 外伸 0.6-0.8m
  const poleY = Math.min(safeTop - 0.10, safeBot + 1.05);
  const poleThick = 0.03;

  // 2 根悬臂
  for (const dx of [-rackW * 0.44, rackW * 0.44]) {
    pushBox(out, makeBox(ctx, along + dx, poleY - poleThick * 0.5, poleY + poleThick * 0.5, -SEAT, reach, poleThick, 'drying-rack'));
  }
  // 2 根横杆
  const rodDepth1 = reach * 0.58;
  const rodDepth2 = reach - 0.04;
  pushBox(out, makeBox(ctx, along, poleY - poleThick * 0.5, poleY + poleThick * 0.5, rodDepth1 - 0.015, rodDepth1 + 0.015, rackW, 'drying-rack'));
  pushBox(out, makeBox(ctx, along, poleY - poleThick * 0.5, poleY + poleThick * 0.5, rodDepth2 - 0.015, rodDepth2 + 0.015, rackW, 'drying-rack'));

  // 晾晒衣物 2-4 件
  const itemCount = 2 + Math.floor(r2 * 3); // 2, 3, or 4
  const spanW = rackW * 0.82;
  for (let i = 0; i < itemCount; i++) {
    const t = (i + 0.5) / itemCount - 0.5;
    const hVal = ctx.hash(ctx.seed, bay.bayIndex, floorInfo.floor, i, 77);
    const hVal2 = ctx.hash(ctx.seed, bay.bayIndex, floorInfo.floor, i, 91);
    const itemW = Math.min(0.35 + hVal * 0.25, spanW / itemCount - 0.04);
    const maxItemH = Math.max(0.45, poleY - safeBot - 0.06);
    const itemH = Math.min(maxItemH, 0.5 + hVal2 * 0.4);
    const itemAlong = along + t * spanW + (hVal - 0.5) * 0.06;
    const rodDepth = i % 2 === 0 ? rodDepth2 : rodDepth1;
    const colour = LAUNDRY_PALETTE[Math.floor((hVal * 7 + r3 * 3) * LAUNDRY_PALETTE.length) % LAUNDRY_PALETTE.length];
    pushBox(out, makeBox(ctx, itemAlong, poleY - itemH, poleY - 0.01, rodDepth - 0.01, rodDepth + 0.01, itemW, 'laundry', colour));
  }
}

/**
 * e. 窗楣雨棚（老楼 30% 窗）：0.5m 外挑、0.06m 厚
 */
function addWindowHood(out, ctx, bay, floorInfo, r1) {
  const { safeBot, safeTop } = floorInfo;
  if (safeTop - safeBot < 0.5) return;
  const hoodW = Math.min(1.5, bay.width - 0.12);
  if (hoodW < 0.8) return;
  const hoodTop = Math.min(safeTop - 0.04, safeBot + (safeTop - safeBot) * 0.88);
  const hoodBot = hoodTop - 0.06;
  const colour = HOOD_PALETTE[Math.floor(r1 * HOOD_PALETTE.length) % HOOD_PALETTE.length];
  pushBox(out, makeBox(ctx, bay.center, hoodBot, hoodTop, -SEAT, 0.50, hoodW, 'window-hood', colour));
}

/**
 * f. 现代住宅顶层空调机位通长百叶带
 */
function addTopLouverBand(out, ctx, bay, floorInfo) {
  const { safeBot, safeTop } = floorInfo;
  const bandH = Math.min(0.65, safeTop - safeBot - 0.08);
  if (bandH < 0.4) return;
  const bandW = bay.width - 0.04;
  const bot = safeTop - bandH - 0.04;
  for (let i = 0; i < 3; i++) {
    const by = bot + (bandH * (i + 0.5)) / 3;
    pushBox(out, makeBox(ctx, bay.center, by - 0.03, by + 0.03, -SEAT, 0.35, bandW, 'ac-louver'));
  }
}

/**
 * 对单个可见墙 span 规划生活化外挂微件。
 * @param {object} ctx - facade-relief 传入的只读冻结上下文
 * @returns {Array<{centre:number[], size:number[], yaw:number, kind:string, colour?:number}>}
 */
export function planFacadeLife(ctx) {
  const style = resolveStyle(ctx.family, ctx.wallTop);
  if (!style) return [];

  const minY = Math.max(ctx.clearanceY, ctx.wallBase + 0.2);
  const maxY = ctx.wallTop - 0.3;
  if (!(maxY > minY + 0.8)) return [];

  const bays = collectBays(ctx.from, ctx.to, ctx.bayStations);
  if (!bays.length) return [];

  const slabYs = collectSlabYs(ctx.wallBase, ctx.bottom, ctx.wallTop, ctx.firstBand, ctx.floorHeight);
  const floors = collectFloors(ctx, minY, maxY, slabYs);
  if (!floors.length) return [];

  const wallKey = ctx.wall?.runId ?? `${Math.round(ctx.from * 10)}:${Math.round(ctx.to * 10)}`;
  const out = [];

  // 决定该墙是否作为阳台墙（每栋约 1-2 面墙概率，且不做朝向假设）
  const wallBalconyRoll = ctx.hash(ctx.seed, wallKey, 'balcony-wall');
  const hasBalconyOnWall = style !== 'office-commercial' && wallBalconyRoll < 0.38;
  const balconyEveryOther = ctx.hash(ctx.seed, wallKey, 'balcony-rhythm') < 0.45;
  const balconyBayMod = Math.max(2, Math.min(3, bays.length));
  const balconyBayOffset = Math.floor(ctx.hash(ctx.seed, wallKey, 'balcony-col') * balconyBayMod);
  const topLouverSelected = style === 'modern-residential' && ctx.hash(ctx.seed, wallKey, 'top-louver') < 0.65;

  const topFloorIndex = floors.length - 1;

  for (let fi = 0; fi < floors.length; fi++) {
    const floorInfo = floors[fi];
    const isTopFloor = fi === topFloorIndex;

    for (const bay of bays) {
      const r0 = ctx.hash(ctx.seed, wallKey, floorInfo.floor, bay.bayIndex);
      const r1 = ctx.hash(ctx.seed, wallKey, floorInfo.floor, bay.bayIndex, 1);
      const r2 = ctx.hash(ctx.seed, wallKey, floorInfo.floor, bay.bayIndex, 2);
      const r3 = ctx.hash(ctx.seed, wallKey, floorInfo.floor, bay.bayIndex, 3);

      // f. 现代住宅顶层通长百叶带
      if (topLouverSelected && isTopFloor) {
        addTopLouverBand(out, ctx, bay, floorInfo);
        continue;
      }

      if (style === 'office-commercial') {
        // 办公/商业上层仅放少量空调百叶（约 18% 开间）
        if (floorInfo.floor >= 1 && r0 < 0.18) {
          addAcLouver(out, ctx, bay, floorInfo, r1);
        }
        continue;
      }

      // 同一开间同一层最多 1 个主外挂
      if (hasBalconyOnWall && floorInfo.floor >= 1 && bay.bayIndex % balconyBayMod === balconyBayOffset) {
        if (!balconyEveryOther || floorInfo.floor % 2 === 1) {
          addBalcony(out, ctx, bay, floorInfo, style, r1);
          continue;
        }
      }

      if (style === 'old-residential') {
        // 旧住宅：1-3 层优先防盗网，其后分体空调(35-55%) / 晾衣杆 / 窗楣雨棚(30%)
        if (floorInfo.floor >= 1 && floorInfo.floor <= 3 && r0 < 0.42) {
          addSecurityGrille(out, ctx, bay, floorInfo, r1, r2);
        } else if (r0 < 0.50) {
          // 约 45-50% 开间布置分体空调外机
          addAcUnit(out, ctx, bay, floorInfo, minY, r1, r2);
        } else if (r0 < 0.66 && floorInfo.floor >= 1) {
          addDryingRack(out, ctx, bay, floorInfo, r1, r2, r3);
        } else if (r0 < 0.96 && r1 < 0.30) {
          addWindowHood(out, ctx, bay, floorInfo, r2);
        }
      } else if (style === 'modern-residential') {
        // 现代高层：空调百叶为主，少量晾衣杆
        if (r0 < 0.42) {
          addAcLouver(out, ctx, bay, floorInfo, r1);
        } else if (r0 < 0.50 && floorInfo.floor >= 2) {
          addDryingRack(out, ctx, bay, floorInfo, r1, r2, r3);
        }
      }
    }
  }

  return out;
}

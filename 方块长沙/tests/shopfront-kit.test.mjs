import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  planShopfrontKit,
  SHOPFRONT_KIT_KINDS,
  SHOPFRONT_KIT_LIMITS,
  SHOPFRONT_KIT_DEFAULT_COLOURS,
  SHOPFRONT_STYLE_PALETTES,
} from '../src/shopfront-kit.mjs';

function makeHash() {
  return (...ints) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < ints.length; i++) {
      h ^= (ints[i] | 0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 13;
    h = Math.imul(h, 1274126177) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/**
 * Build a frozen ctx matching WP-A/WP-B contract for an axis-aligned or angled wall.
 */
function makeCtx(overrides = {}) {
  const length = overrides.length ?? 16;
  const angle = overrides.angle ?? 0; // wall tangent angle in XZ plane
  const tx = Math.cos(angle);
  const tz = Math.sin(angle);
  const nx = tz;
  const nz = -tx;
  const ax = overrides.ax ?? 100;
  const az = overrides.az ?? 200;
  const baseElevation = overrides.baseElevation ?? 42;
  const wall = Object.freeze({
    a: Object.freeze([ax, az]),
    b: Object.freeze([ax + tx * length, az + tz * length]),
    length,
    tx,
    tz,
    nx,
    nz,
    runId: overrides.runId ?? '0:1',
  });
  const point = (along, y, depth) => [
    wall.a[0] + wall.tx * along + wall.nx * depth,
    baseElevation + y,
    wall.a[1] + wall.tz * along + wall.nz * depth,
  ];
  const yaw = -Math.atan2(wall.tz, wall.tx);
  const from = overrides.from ?? 0;
  const to = overrides.to ?? length;
  const bayStations = overrides.bayStations ?? [4, 8, 12].filter((s) => s > from && s < to);

  return Object.freeze({
    wall,
    from,
    to,
    wallBase: overrides.wallBase ?? 0,
    wallTop: overrides.wallTop ?? 14,
    bottom: overrides.bottom ?? 0,
    firstBand: overrides.firstBand ?? 4.6,
    floorHeight: overrides.floorHeight ?? 3.1,
    clearanceY: overrides.clearanceY ?? 4.6,
    baseElevation,
    family: overrides.family ?? 'commercial',
    seed: overrides.seed ?? 7,
    storefront: overrides.storefront ?? true,
    bayStations: Object.freeze(bayStations),
    point,
    yaw,
    hash: makeHash(),
    ...(overrides.skipAwning !== undefined ? {skipAwning: overrides.skipAwning} : {}),
  });
}

function projectAlongAndDepth(ctx, centre) {
  const dx = centre[0] - ctx.wall.a[0];
  const dz = centre[2] - ctx.wall.a[1];
  const along = dx * ctx.wall.tx + dz * ctx.wall.tz;
  const depth = dx * ctx.wall.nx + dz * ctx.wall.nz;
  const localY = centre[1] - ctx.baseElevation;
  return {along, depth, localY};
}

const AWNING_KINDS = new Set([
  'awning-cloth',
  'awning-glass',
  'awning-rod',
  'awning-tin',
  'awning-rib',
]);

test('gating & baseline neutrality: storefront=false, short span, or upper-floor bottom return []', () => {
  assert.deepEqual(planShopfrontKit(null), []);
  assert.deepEqual(planShopfrontKit(makeCtx({storefront: false})), []);
  assert.deepEqual(planShopfrontKit(makeCtx({length: 2.9, to: 2.9, bayStations: []})), []);
  assert.deepEqual(planShopfrontKit(makeCtx({bottom: 3.5})), []);
  assert.deepEqual(planShopfrontKit(makeCtx({wallTop: 3.2})), []);
});

test('all three awning types and every declared SHOPFRONT_KIT_KINDS appear across seeds', () => {
  const seenKinds = new Set();
  for (let seed = 0; seed < 80; seed++) {
    const ctx = makeCtx({seed, length: 18, to: 18, bayStations: [6, 12]});
    const boxes = planShopfrontKit(ctx);
    assert.ok(boxes.length > 0, `seed ${seed} should emit shopfront boxes`);
    for (const box of boxes) {
      assert.ok(SHOPFRONT_KIT_KINDS.includes(box.kind), `unexpected kind: ${box.kind}`);
      seenKinds.add(box.kind);
    }
  }
  assert.ok(seenKinds.has('awning-cloth'), 'awning-cloth must appear');
  assert.ok(seenKinds.has('awning-glass'), 'awning-glass must appear');
  assert.ok(seenKinds.has('awning-rod'), 'awning-rod must appear');
  assert.ok(seenKinds.has('awning-tin'), 'awning-tin must appear');
  assert.ok(seenKinds.has('awning-rib'), 'awning-rib must appear');
  for (const kind of SHOPFRONT_KIT_KINDS) {
    assert.ok(seenKinds.has(kind), `kind ${kind} should be reachable across seeds`);
    assert.equal(typeof SHOPFRONT_KIT_DEFAULT_COLOURS[kind], 'number', `default colour missing for ${kind}`);
  }
});

test('awning clearance >= 2.5m, projection <= 1.4m, and wall/height bounds hold across seeds and angles', () => {
  const configs = [
    {length: 3.0, to: 3.0, bayStations: [], angle: 0},
    {length: 5.5, to: 5.5, bayStations: [], angle: 0.4},
    {length: 12.0, to: 12.0, bayStations: [4, 8], angle: -0.7},
    {length: 20.0, to: 20.0, bayStations: [5, 10, 15], angle: 1.25},
    {length: 28.0, to: 28.0, bayStations: [6, 12, 18, 24], angle: Math.PI},
  ];
  for (const cfg of configs) {
    for (let seed = 0; seed < 25; seed++) {
      const ctx = makeCtx({...cfg, seed, wallTop: 12});
      const boxes = planShopfrontKit(ctx);
      assert.ok(boxes.length > 0);
      assert.ok(boxes.length <= SHOPFRONT_KIT_LIMITS.perBuilding, `exceeded perBuilding limit: ${boxes.length}`);

      for (const box of boxes) {
        assert.equal(box.centre.length, 3);
        assert.equal(box.size.length, 3);
        assert.ok(box.centre.every(Number.isFinite), 'centre must be finite');
        assert.ok(box.size.every((v) => Number.isFinite(v) && v > 0), 'size must be positive finite');
        assert.ok(Number.isFinite(box.yaw), 'yaw must be finite');
        assert.ok(SHOPFRONT_KIT_KINDS.includes(box.kind));

        const {along, depth, localY} = projectAlongAndDepth(ctx, box.centre);
        const alongMin = along - box.size[0] * 0.5;
        const alongMax = along + box.size[0] * 0.5;
        const yMin = localY - box.size[1] * 0.5;
        const yMax = localY + box.size[1] * 0.5;
        const depthMax = depth + box.size[2] * 0.5;

        assert.ok(alongMin >= ctx.from - 1e-6, `${box.kind} alongMin ${alongMin} < from ${ctx.from}`);
        assert.ok(alongMax <= ctx.to + 1e-6, `${box.kind} alongMax ${alongMax} > to ${ctx.to}`);
        assert.ok(yMin >= ctx.bottom - 1e-6, `${box.kind} yMin ${yMin} < bottom ${ctx.bottom}`);
        assert.ok(yMax <= ctx.wallTop + 1e-6, `${box.kind} yMax ${yMax} > wallTop ${ctx.wallTop}`);

        if (AWNING_KINDS.has(box.kind)) {
          assert.ok(
            yMin >= ctx.bottom + 2.5 - 1e-6,
            `awning ${box.kind} clearance ${yMin - ctx.bottom} < 2.5m (seed=${seed})`,
          );
          assert.ok(
            depthMax <= 1.4 + 1e-6,
            `awning ${box.kind} projection ${depthMax} > 1.4m (seed=${seed})`,
          );
        }
      }
    }
  }
});

test('doorway clearance & per-shop cap: no box inside each shop centre +/- 1.35m below 2.5m height', () => {
  // Single-shop spans (< 6.0m) strictly emit 1 shop and <= perShop boxes
  for (const width of [3.0, 3.1, 3.5, 4.8, 5.8]) {
    for (let seed = 0; seed < 20; seed++) {
      const ctx = makeCtx({length: width, to: width, bayStations: [], seed});
      const boxes = planShopfrontKit(ctx);
      assert.ok(boxes.length <= SHOPFRONT_KIT_LIMITS.perShop, `single shop exceeded perShop limit: ${boxes.length}`);
      const mid = width * 0.5;

      for (const box of boxes) {
        const {along, localY} = projectAlongAndDepth(ctx, box.centre);
        const alongMin = along - box.size[0] * 0.5;
        const alongMax = along + box.size[0] * 0.5;
        const yMin = localY - box.size[1] * 0.5;

        if (yMin < ctx.bottom + 2.5 - 1e-6) {
          const overlapsDoorX = alongMax > mid - 1.35 + 1e-6 && alongMin < mid + 1.35 - 1e-6;
          assert.equal(
            overlapsDoorX,
            false,
            `box ${box.kind} [${alongMin.toFixed(3)}, ${alongMax.toFixed(3)}] yMin=${yMin.toFixed(3)} intrudes doorway clearance (width=${width}, seed=${seed})`,
          );
        }
      }
    }
  }

  // Multi-shop spans: verify every individual shopfront respects doorway clearance & perShop <= 40
  for (const width of [7.8, 12.0, 18.0, 24.0]) {
    for (let seed = 0; seed < 15; seed++) {
      const ctx = makeCtx({length: width, to: width, bayStations: [4, 8, 12, 16, 20].filter((s) => s < width), seed});
      const boxes = planShopfrontKit(ctx);
      const shutters = boxes.filter((b) => b.kind === 'shutter-box');
      assert.ok(shutters.length >= 2 && shutters.length <= 3, `expected 2-3 shops for width=${width}, got ${shutters.length}`);
      assert.ok(boxes.length <= shutters.length * SHOPFRONT_KIT_LIMITS.perShop);

      for (const shutter of shutters) {
        const {along: shopMid} = projectAlongAndDepth(ctx, shutter.centre);
        const shopHalf = shutter.size[0] * 0.5 + 0.05;
        let shopCount = 0;
        for (const box of boxes) {
          const {along, localY} = projectAlongAndDepth(ctx, box.centre);
          const alongMin = along - box.size[0] * 0.5;
          const alongMax = along + box.size[0] * 0.5;
          const yMin = localY - box.size[1] * 0.5;
          if (along >= shopMid - shopHalf && along <= shopMid + shopHalf) shopCount++;

          if (yMin < ctx.bottom + 2.5 - 1e-6) {
            const overlapsDoorX = alongMax > shopMid - 1.35 + 1e-6 && alongMin < shopMid + 1.35 - 1e-6;
            assert.equal(
              overlapsDoorX,
              false,
              `multi-shop box ${box.kind} intrudes doorway at shopMid=${shopMid.toFixed(2)} (width=${width}, seed=${seed})`,
            );
          }
        }
        assert.ok(shopCount <= SHOPFRONT_KIT_LIMITS.perShop, `shop box count ${shopCount} > ${SHOPFRONT_KIT_LIMITS.perShop}`);
      }
    }
  }
});

test('glow appears strictly on shop-fascia and blade-sign, never on other kinds', () => {
  let sawFasciaGlow = false;
  let sawBladeGlow = false;
  for (let seed = 0; seed < 60; seed++) {
    const boxes = planShopfrontKit(makeCtx({seed, length: 16, to: 16}));
    for (const box of boxes) {
      if (box.kind === 'shop-fascia') {
        assert.equal(box.glow, true);
        sawFasciaGlow = true;
      } else if (box.kind === 'blade-sign') {
        assert.equal(box.glow, true);
        sawBladeGlow = true;
      } else {
        assert.notEqual(box.glow, true, `unexpected glow:true on kind ${box.kind}`);
      }
    }
  }
  assert.ok(sawFasciaGlow, 'expected at least one glowing shop-fascia');
  assert.ok(sawBladeGlow, 'expected at least one glowing blade-sign');
});

test('skipAwning suppresses all awning boxes while preserving fascia, shutter and piers', () => {
  for (let seed = 0; seed < 30; seed++) {
    const boxes = planShopfrontKit(makeCtx({seed, length: 14, to: 14, skipAwning: true}));
    assert.ok(boxes.length > 0);
    assert.ok(boxes.every((b) => !AWNING_KINDS.has(b.kind)), 'no awning boxes allowed when skipAwning=true');
    assert.ok(boxes.some((b) => b.kind === 'shop-fascia'));
    assert.ok(boxes.some((b) => b.kind === 'shutter-box'));
    assert.ok(boxes.some((b) => b.kind === 'shop-pier'));
  }
});

test('determinism: identical seeds yield identical output, distinct seeds vary', () => {
  const ctxA = makeCtx({seed: 42, length: 16, to: 16});
  const ctxB = makeCtx({seed: 42, length: 16, to: 16});
  const ctxC = makeCtx({seed: 99, length: 16, to: 16});
  assert.deepEqual(planShopfrontKit(ctxA), planShopfrontKit(ctxB));
  assert.notDeepEqual(planShopfrontKit(ctxA), planShopfrontKit(ctxC));
});

test('honesty contract, palette breadth, and zero Light / rAF usage', () => {
  for (const [style, palette] of Object.entries(SHOPFRONT_STYLE_PALETTES)) {
    assert.equal(palette.estimated, true, `${style} palette must mark estimated:true`);
    assert.equal(palette.provenance, 'authored-estimate', `${style} palette provenance mismatch`);
    assert.ok(palette.fascia.length >= 4, `${style} fascia palette must have >= 4 colours`);
    assert.ok(palette.awningA.length >= 4, `${style} awningA palette must have >= 4 colours`);
  }
  const source = readFileSync(new URL('../src/shopfront-kit.mjs', import.meta.url), 'utf8');
  assert.equal(/PointLight|SpotLight|DirectionalLight|HemisphereLight|RectAreaLight/.test(source), false);
  assert.equal(/requestAnimationFrame/.test(source), false);
});

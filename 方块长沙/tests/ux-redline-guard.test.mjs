import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  NEAREST_FILTER_WHITELIST,
  auditUxRedlines,
} from "../scripts/guard/ux-redline-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GUARD_SCRIPT = path.resolve(__dirname, "../scripts/guard/ux-redline-guard.mjs");

function createCompliantFixture(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ux-redline-guard-"));
  const files = {
    "src/world.mjs": `
export function createWorld() {
  const QUALITY_PRESETS = {
    low: { maxDpr: 1.0, shadows: false, fogNear: 450, fogFar: 1600 },
    medium: { maxDpr: 1.25, shadows: true },
    high: { maxDpr: 1.5, shadows: true },
    ultra: { maxDpr: 2.0, shadows: true },
  };
  return QUALITY_PRESETS;
}
`,
    "src/street-life.mjs": `
const CELL_WIDTH = 512, CELL_HEIGHT = 128, ATLAS_COLUMNS = 4;
export { CELL_WIDTH, CELL_HEIGHT, ATLAS_COLUMNS };
`,
    "src/indoor-retail.mjs": `
export function addIndoorSignBatches(signs) {
  const tileWidth = 512, tileHeight = 128, maxAtlasWidth = 2048, gap = 2;
  return { signs, tileWidth, tileHeight, maxAtlasWidth, gap };
}
`,
    "src/bus-livery.mjs": `
export function createRouteBadgeTexture(doc) {
  const canvas = doc.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  return canvas;
}
`,
    "src/app.mjs": `
function updateInteractionHint() {
  const hint = $('npc-hint');
  const npc = world.getInteractionCandidate();
  const candidate = npc ? null : world.getPlaceInteractionCandidate();
  const action = npc ? t('聊聊长沙') : {
    guidepost: t('查看路牌'),
    bench: t('小憩'),
    memorial: t('阅读纪念铭牌'),
  }[candidate?.place?.kind];
  hint.hidden = !action;
}
`,
    // Non-whitelisted files using LinearFilter (and mentioning NearestFilter only in comments)
    "src/model-assets.mjs": `
// Previously used NearestFilter; upgraded to LinearFilter
export function tuneModelTexture(map) {
  map.magFilter = THREE.LinearFilter;
}
`,
    "src/nongeo-props.mjs": `
export function tunePropTexture(texture) {
  texture.magFilter = THREE.LinearFilter;
}
`,
    "src/hlod-proxy.mjs": `
export function tuneProxyTexture(texture) {
  texture.magFilter = THREE.LinearFilter;
}
`,
    "src/heritage-kit.mjs": `
export function tuneHeritageTexture(map) {
  map.magFilter = THREE.LinearFilter;
}
`,
    // Unrelated small icon / LUT file must not trigger G3 false positives
    "src/small-icon-helper.mjs": `
export function makeMiniIcon(doc) {
  const canvas = doc.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  return canvas;
}
`,
  };

  // Populate all 11 whitelisted files with NearestFilter to prove zero false positives
  for (const relPath of NEAREST_FILTER_WHITELIST) {
    files[relPath] = `export const FILTER = THREE.NearestFilter;\n`;
  }

  for (const [relPath, content] of Object.entries(overrides)) {
    if (content === null) {
      delete files[relPath];
    } else {
      files[relPath] = content;
    }
  }

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(root, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf8");
  }

  return root;
}

function withFixture(overrides, fn) {
  const root = createCompliantFixture(overrides);
  try {
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("PASS: compliant post-merge fixture passes all UX redline rules (G1/G2/G3/G5)", () => {
  withFixture({}, (root) => {
    const result = auditUxRedlines(root);
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
    assert.deepEqual(result.summary.byRule, { G1: 0, G2: 0, G3: 0, G5: 0 });
  });
});

test("PASS: bus-livery constant height >= 128 and mobile-suppressed desktop exit hint both pass", () => {
  withFixture(
    {
      "src/bus-livery.mjs": `
const ROUTE_BADGE_HEIGHT = 160;
export function createRouteBadgeTexture(doc) {
  const canvas = doc.createElement('canvas');
  canvas.width = 512;
  canvas.height = ROUTE_BADGE_HEIGHT;
  return canvas;
}
`,
      "src/app.mjs": `
function updateInteractionHint() {
  const hint = $('npc-hint');
  const npc = world.getInteractionCandidate();
  const candidate = npc ? null : world.getPlaceInteractionCandidate();
  const suppressMobileFakePlaceHint = Boolean(isMobileDevice && (candidate?.place?.kind === 'metro' || candidate?.place?.kind === 'foyer'));
  const action = npc ? t('聊聊长沙') : suppressMobileFakePlaceHint ? undefined : {
    metro: t('查看出入口'),
    foyer: t('查看出入口'),
    guidepost: t('查看路牌'),
    bench: t('小憩'),
    memorial: t('阅读纪念铭牌'),
  }[candidate?.place?.kind];
  hint.hidden = !action;
}
`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, true, JSON.stringify(result.violations));
      assert.equal(result.violations.length, 0);
    }
  );
});

test("FAIL G1: detects QUALITY_PRESETS.low.maxDpr < 1.0 regression (0.85)", () => {
  withFixture(
    {
      "src/world.mjs": `
const QUALITY_PRESETS = {
  low: { maxDpr: 0.85, shadows: false },
  high: { maxDpr: 1.5, shadows: true },
};
`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, false);
      assert.equal(result.summary.byRule.G1, 1);
      assert.equal(result.violations[0].rule, "G1");
      assert.equal(result.violations[0].file, "src/world.mjs");
      assert.match(result.violations[0].message, /0\.85/);
    }
  );
});

test("FAIL G2: rejects NearestFilter in non-whitelisted files", () => {
  withFixture(
    {
      "src/model-assets.mjs": `map.magFilter = THREE.NearestFilter;\n`,
      "src/nongeo-props.mjs": `texture.magFilter = THREE.NearestFilter;\n`,
      "src/hlod-proxy.mjs": `texture.magFilter = THREE.NearestFilter;\n`,
      "src/heritage-kit.mjs": `map.magFilter = THREE.NearestFilter;\n`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, false);
      assert.equal(result.summary.byRule.G2, 4);
      const files = result.violations.map((v) => v.file).sort();
      assert.deepEqual(files, [
        "src/heritage-kit.mjs",
        "src/hlod-proxy.mjs",
        "src/model-assets.mjs",
        "src/nongeo-props.mjs",
      ]);
    }
  );
});

test("FAIL G3: detects named sign atlases below 128px height", () => {
  withFixture(
    {
      "src/street-life.mjs": `const CELL_WIDTH = 256, CELL_HEIGHT = 64, ATLAS_COLUMNS = 4;\n`,
      "src/indoor-retail.mjs": `export function addIndoorSignBatches(){ const tileWidth=512,tileHeight=64; }\n`,
      "src/bus-livery.mjs": `export function createRouteBadgeTexture(doc){ const canvas=doc.createElement('canvas'); canvas.width=256; canvas.height=96; }\n`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, false);
      assert.equal(result.summary.byRule.G3, 3);
      const files = result.violations.map((v) => v.file).sort();
      assert.deepEqual(files, [
        "src/bus-livery.mjs",
        "src/indoor-retail.mjs",
        "src/street-life.mjs",
      ]);
    }
  );
});

test("FAIL G5: detects 'landmark-guide' auto prompt in #npc-hint", () => {
  withFixture(
    {
      "src/app.mjs": `
function updateInteractionHint() {
  const hint = $('npc-hint');
  const action = {
    guidepost: t('查看路牌'),
    'landmark-guide': candidate?.place?.name,
  }[candidate?.place?.kind];
  hint.hidden = !action;
}
`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, false);
      assert.equal(result.summary.byRule.G5, 1);
      assert.equal(result.violations[0].file, "src/app.mjs");
      assert.match(result.violations[0].message, /landmark-guide/);
    }
  );
});

test("FAIL G5: detects unguarded '查看出入口' fake prompt on mobile", () => {
  withFixture(
    {
      "src/app.mjs": `
function updateInteractionHint() {
  const hint = $('npc-hint');
  const action = {
    metro: t('查看出入口'),
    foyer: t('查看出入口'),
    guidepost: t('查看路牌'),
  }[candidate?.place?.kind];
  hint.hidden = !action;
}
`,
    },
    (root) => {
      const result = auditUxRedlines(root);
      assert.equal(result.ok, false);
      assert.equal(result.summary.byRule.G5, 1);
      assert.equal(result.violations[0].file, "src/app.mjs");
      assert.match(result.violations[0].message, /查看出入口/);
    }
  );
});

test("CLI: exits 0 on compliant fixture and 1 on failing fixture", () => {
  withFixture({}, (root) => {
    const passRun = spawnSync(process.execPath, [GUARD_SCRIPT, "--root", root], {
      encoding: "utf8",
    });
    assert.equal(passRun.status, 0, passRun.stderr);
    assert.match(passRun.stdout, /\[ux-redline-guard\] PASS/);
  });

  withFixture(
    {
      "src/world.mjs": `const QUALITY_PRESETS = { low: { maxDpr: 0.85 } };\n`,
    },
    (root) => {
      const failRun = spawnSync(process.execPath, [GUARD_SCRIPT, "--root", root], {
        encoding: "utf8",
      });
      assert.equal(failRun.status, 1);
      assert.match(failRun.stderr, /\[ux-redline-guard\] FAIL/);
      assert.match(failRun.stderr, /\[G1\]/);
    }
  );
});

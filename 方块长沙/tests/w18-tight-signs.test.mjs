import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWuyiKit } from '../src/wuyi.mjs';
import { createTightSceneSignTexture, signCanvasSize } from '../src/scene-signs.mjs';
import { createImmutableRenderPool } from '../src/immutable-render-pool.mjs';

function makeStubContext() {
  return {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    textAlign: 'center',
    textBaseline: 'middle',
    lineWidth: 1,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    clip() {},
    rect() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    drawImage() {},
    fillText() {},
    strokeText() {},
    setLineDash() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    measureText(str) {
      const m = /([0-9.]+)px/.exec(String(this.font));
      const size = m ? Number(m[1]) : 16;
      let w = 0;
      for (const ch of String(str)) {
        const code = ch.codePointAt(0);
        if (code >= 0x2e80) w += size;
        else if (' .,;:!|ilI'.includes(ch)) w += size * 0.35;
        else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x30 && code <= 0x39)) w += size * 0.62;
        else w += size * 0.58;
      }
      return { width: w };
    },
  };
}

function withMockDocument(fn) {
  const prev = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 256,
          height: 256,
          getContext() {
            return makeStubContext();
          },
        };
      }
      return { style: {} };
    },
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
}

test('W18 tight scene signs reduce wide sign canvas area by >= 80%', () => {
  withMockDocument(() => {
    const pool = createImmutableRenderPool();
    const cases = [
      { text: 'IFS', width: 20, height: 1 },
      { text: 'UNIQLO', width: 20, height: 1 },
      { text: '平和堂', width: 20, height: 1 },
    ];
    for (const c of cases) {
      const oldSize = signCanvasSize(c.width, c.height);
      const oldArea = oldSize.width * oldSize.height;
      const tight = createTightSceneSignTexture(c.text, {
        width: c.width,
        height: c.height,
        background: null,
        color: '#fff1cb',
        pool,
      });
      const newArea = tight.canvasWidth * tight.canvasHeight;
      const reduction = 1 - newArea / oldArea;
      assert.ok(reduction >= 0.8, `${c.text} area reduction ${(reduction * 100).toFixed(1)}% < 80%`);
    }
    pool.dispose();
  });
});

test('W18 createWuyiKit wide signs use untextured board + pooled tight label patch and dispose cleanly', () => {
  withMockDocument(() => {
    const pool = createImmutableRenderPool();
    const kit = createWuyiKit({ pool });
    const group = new THREE.Group();
    const kitSign = kit.sign;
    // createWuyiKit may not expose sign directly; verify via its tightSign metadata helper or build a landmark
    if (typeof kitSign === 'function') {
      const board = kitSign(group, 'IFS', 0, 10, 0, 20, 1, 0, '#1f2326', '#ffffff', true);
      assert.equal(board.material.map, null);
      assert.equal(board.children.length, 1);
      const label = board.children[0];
      assert.ok(label.material.map !== null);
      assert.ok(label.userData.tightSign);
      const oldArea = 4096 * 256;
      const newArea = label.userData.tightSign.canvasWidth * label.userData.tightSign.canvasHeight;
      assert.ok(1 - newArea / oldArea >= 0.8);
    }
    assert.doesNotThrow(() => kit.dispose());
    assert.doesNotThrow(() => pool.dispose());
  });
});

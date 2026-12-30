import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const lines = styles.split(/\r?\n/);

function extractBlock(startMarker, endMarker) {
  const start = styles.indexOf(startMarker);
  assert.notEqual(start, -1, `missing CSS marker: ${startMarker}`);
  const end = styles.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing CSS end marker: ${endMarker}`);
  return styles.slice(start, end);
}

test('touch #route-card clears #delivery-board, #delivery-action, and arrived state', () => {
  const touchRouteSection = extractBlock(
    '[data-touch] #route-card {',
    '/* 4. Map panel:',
  );

  // Must keep existing phone/map hide and street-life-bar clearance intact (including <dialog id="smartphone-shell" open>)
  assert.match(styles, /body\[data-phone-open="true"\] #route-card,\s*body:has\(#smartphone-shell\[open\]\) #route-card,\s*body:has\(#map-panel:not\(\[hidden\]\)\) #route-card \{\s*display: none !important;/);
  assert.match(touchRouteSection, /\[data-touch\]:has\(#street-life-bar:not\(\[hidden\]\)\) #route-card/);

  // Must declare delivery clearance selectors with higher specificity than [data-touch] #route-card
  assert.match(
    touchRouteSection,
    /\[data-touch\]:has\(#delivery-board:not\(\[hidden\]\):not\(\[data-delivery-idle\]\)\) #route-card:not\(\[hidden\]\)/,
    'expected active #delivery-board clearance selector',
  );
  assert.match(
    touchRouteSection,
    /\[data-touch\]:has\(#delivery-action:not\(\[hidden\]\)\) #route-card:not\(\[hidden\]\)/,
    'expected visible #delivery-action clearance selector',
  );
  assert.match(
    touchRouteSection,
    /\[data-touch\]:has\(#delivery-board:not\(\[hidden\]\)\) #route-card\[data-route-state="arrived"\]/,
    'expected arrived #route-card clearance selector',
  );

  // Portrait tall viewport clears .ride-hud at top and touch controls at bottom
  assert.match(touchRouteSection, /top:\s*auto;/);
  assert.match(touchRouteSection, /bottom:\s*calc\(var\(--r13-phone-bottom,\s*16px\)\s*\+\s*var\(--r13-phone-size,\s*56px\)\s*\+\s*var\(--r13-control-gap,\s*10px\)\s*\+\s*178px\);/);

  // Short-height (360x640 / 844x390 landscape) safe dock clears joystick, right touch actions, and delivery board
  assert.match(touchRouteSection, /@media \(max-height: 700px\)/);
  assert.match(touchRouteSection, /left:\s*calc\(var\(--safe-left,\s*8px\)\s*\+\s*var\(--safe-joystick-size,\s*112px\)\s*\+\s*8px\);/);
  assert.match(touchRouteSection, /right:\s*calc\(var\(--safe-right,\s*8px\)\s*\+\s*68px\);/);
  assert.match(touchRouteSection, /max-height:\s*min\(168px,\s*34dvh\);/);
});

test('R14 mobile route-card block (PR #20 zone) remains untouched', () => {
  const r14Marker = '/* 2. Mobile 390x844 route card: dock compactly below topbar so screen center stays unobstructed */';
  const r14StartLine = lines.findIndex((line) => line.includes(r14Marker));
  assert.notEqual(r14StartLine, -1, 'expected R14 mobile route-card comment');
  const r14Slice = lines.slice(r14StartLine, r14StartLine + 24).join('\n');
  assert.doesNotMatch(r14Slice, /#delivery-board|#delivery-action/, 'must not modify the PR #20 R14 block');
  assert.match(r14Slice, /@media \(max-width: 700px\)/);
});


import {DECAL_SIZE} from './character-freedom.mjs';

const size = DECAL_SIZE;
const byteCount = size * size * 4;
const offset = ([x, y]) => (y * size + x) * 4;
const inBounds = ([x, y]) => x >= 0 && x < size && y >= 0 && y < size;
const samePixel = (bytes, at, color) => color.every((channel, i) => bytes[at + i] === channel);

export function rgbBytes(hex) {
  return [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16));
}

export function rgbHex(rgb) {
  return '#' + Array.from(rgb, channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function fill(bytes, start, color) {
  const target = bytes.slice(offset(start), offset(start) + 4);
  if (samePixel(target, 0, color)) return false;
  const queue = [start];
  bytes.set(color, offset(start));
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    for (const next of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (!inBounds(next) || !samePixel(bytes, offset(next), target)) continue;
      bytes.set(color, offset(next));
      queue.push(next);
    }
  }
  return true;
}

function drawLine(bytes, start, end, color) {
  let [x, y] = start;
  const [endX, endY] = end;
  const dx = Math.abs(endX - x), dy = -Math.abs(endY - y);
  const stepX = Math.sign(endX - x), stepY = Math.sign(endY - y);
  let error = dx + dy, changed = false;
  while (true) {
    const at = offset([x, y]);
    if (!samePixel(bytes, at, color)) {
      bytes.set(color, at);
      changed = true;
    }
    if (x === endX && y === endY) return changed;
    const twice = error * 2;
    if (twice >= dy) { error += dy; x += stepX; }
    if (twice <= dx) { error += dx; y += stepY; }
  }
}

const art = [
  ['小辣椒', {g:'#66B86B', r:'#F35649', d:'#B52A42', h:'#FF9D67'}, [
    '.........ggg....','........gg......','.......gg.......','......rrr.......',
    '.....rhhrr......','.....rhrdd......','.....rrrrd......','.....rrrdd......',
    '....rrrdd.......','...rrrrd........','..rrrrd.........','.rrrrd..........',
    '.dddd...........',
  ]],
  ['橘子洲橘子', {g:'#8BC66B', l:'#4D936D', o:'#FF9B36', s:'#FFC269', d:'#DB622E'}, [
    '.......l.gg.....','.......lgll.....','.....ooll.......','...oosooooo.....',
    '..ossooooooo....','..osoooooooo....','..oooooooooo....','..oooooooooo....',
    '..oooooooood....','...oooooood.....','....dddddd......',
  ]],
  ['臭豆腐', {t:'#E8AD61', b:'#875349', d:'#533D44', g:'#85C276', r:'#F57458'}, [
    '......tttt......','....ttgttttt....','...ttttdrtttt...','..tdttttttgtbt..',
    '.ttttgtttttbbbb.','.bbbbttttbbbbdd.','.ddbbbbbbbbdddd.','.ddddbbbbbbdddd.',
    '.dddbbbddbbdddd.','..ddddbbdddddd..','...ddddddddd....','.....ddddd......',
  ]],
  ['像素爱心', {r:'#EE557D', h:'#FFA3AD', d:'#BC3763'}, [
    '..rrr....rrr....','.rhhrr..rrrrr...','rhhrrrrrrrrrrd..','rhrrrrrrrrrrrd..',
    'rrrrrrrrrrrrrd..','.rrrrrrrrrrrd...','..rrrrrrrrrd....','...rrrrrrrd.....',
    '....rrrrrd......','.....rrrd.......','......rd........',
  ]],
];

export const PIXEL_STICKERS = art.map(([name, palette, rows]) => ({
  name,
  pixels() {
    const bytes = new Uint8ClampedArray(byteCount);
    const top = Math.floor((size - rows.length) / 2);
    rows.forEach((row, y) => [...row].forEach((symbol, x) => {
      if (palette[symbol]) bytes.set([...rgbBytes(palette[symbol]), 255], offset([x, y + top]));
    }));
    return bytes;
  },
}));

export function bindPixelEditor({canvas, onLive, onCommit, onPick}) {
  const context = canvas.getContext('2d');
  const image = context?.createImageData(size, size);
  let pixels = new Uint8ClampedArray(byteCount), stroke, pointer;
  let cursor = [0, 0], tool = 'pen', color = '#F35649';
  canvas.width = canvas.height = size;

  function render() {
    if (image) {
      image.data.set(pixels);
      context.putImageData(image, 0, 0);
    }
    canvas.parentElement?.style.setProperty('--pixel-x', cursor[0]);
    canvas.parentElement?.style.setProperty('--pixel-y', cursor[1]);
  }

  function draw(point) {
    if (!inBounds(point)) {
      if (stroke) stroke.previous = null;
      return;
    }
    cursor = point;
    if (tool === 'picker') {
      const sample = pixels.slice(offset(point), offset(point) + 4);
      if (sample[3]) onPick(rgbHex(sample.slice(0, 3)));
      render();
      return;
    }
    const rgba = tool === 'eraser' ? [0, 0, 0, 0] : [...rgbBytes(color), 255];
    const changed = tool === 'fill'
      ? fill(pixels, point, rgba)
      : drawLine(pixels, stroke.previous ?? point, point, rgba);
    stroke.previous = point;
    if (changed) onLive(pixels);
    render();
  }

  function finish(cancel = false) {
    const active = stroke, id = pointer;
    stroke = pointer = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    if (!active || !pixels.some((value, i) => value !== active.before[i])) return;
    if (cancel) {
      pixels = active.before;
      render();
      onLive(pixels);
    } else onCommit(pixels);
  }

  function pointFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    return [Math.floor((event.clientX - rect.left) * size / rect.width),
      Math.floor((event.clientY - rect.top) * size / rect.height)];
  }

  function start(point) {
    if (!inBounds(point)) return;
    if (tool !== 'picker') stroke = {before: pixels.slice(), previous: null};
    draw(point);
  }

  canvas.addEventListener('pointerdown', event => {
    if (pointer !== undefined || event.isPrimary === false || event.button !== 0) return;
    event.preventDefault();
    canvas.focus({preventScroll: true});
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    start(pointFromEvent(event));
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === pointer && stroke && (tool === 'pen' || tool === 'eraser')) draw(pointFromEvent(event));
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== pointer) return;
    if (stroke && (tool === 'pen' || tool === 'eraser')) draw(pointFromEvent(event));
    finish();
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => { if (event.pointerId === pointer) finish(true); });
  }
  canvas.addEventListener('blur', () => finish(true));
  canvas.addEventListener('keydown', event => {
    const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
    const delta = directions[event.key];
    if (!delta && event.key !== ' ') return;
    event.preventDefault();
    if (pointer !== undefined) return;
    if (delta) {
      cursor = cursor.map((value, i) => Math.max(0, Math.min(size - 1, value + delta[i])));
      render();
    } else {
      start(cursor);
      finish();
    }
  });
  return {
    setPixels(bytes) {
      finish(true);
      pixels = bytes?.slice() ?? new Uint8ClampedArray(byteCount);
      render();
    },
    replace(bytes = new Uint8ClampedArray(byteCount)) {
      finish(true);
      if (pixels.every((value, i) => value === bytes[i])) return;
      pixels = bytes.slice();
      render();
      onLive(pixels);
      onCommit(pixels);
    },
    cancel: () => finish(true),
    setTool(value) { finish(true); tool = value; },
    setColor(value) { color = value; },
  };
}

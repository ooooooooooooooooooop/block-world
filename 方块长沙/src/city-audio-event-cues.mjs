import { VIGNETTE_KINDS } from './old-street-vignettes.mjs';

const MAX_EVENT_GAIN = 0.12;
const MAX_UI_GAIN = 0.06;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function unit(value, fallback = 1) {
  return Number.isFinite(value) ? clamp(value, 0, 1) : fallback;
}

function buildVignetteCues() {
  const entries = {};
  for (const kind of VIGNETTE_KINDS) {
    entries[`vignette-${kind}`] = Object.freeze({
      duration: 6.0,
      cooldown: 0.5,
      maxVoices: 2,
      category: 'ambience',
    });
  }
  return entries;
}

export const EVENT_CUES = Object.freeze({
  'firework-boom': Object.freeze({ duration: 2.4, cooldown: 0.05, maxVoices: 6, category: 'event' }),
  'firework-whistle': Object.freeze({ duration: 1.1, cooldown: 0.08, maxVoices: 4, category: 'event' }),
  'firework-crackle': Object.freeze({ duration: 3.2, cooldown: 0.15, maxVoices: 4, category: 'event' }),
  'thunder-distant': Object.freeze({ duration: 6.0, cooldown: 3.0, maxVoices: 2, category: 'event' }),
  'pis-chime': Object.freeze({ duration: 0.9, cooldown: 0.5, maxVoices: 2, category: 'ui' }),
  ...buildVignetteCues(),
  'ui-coin-in': Object.freeze({ duration: 0.11, cooldown: 0.04, maxVoices: 4, category: 'ui' }),
  'ui-coin-out': Object.freeze({ duration: 0.11, cooldown: 0.04, maxVoices: 4, category: 'ui' }),
  'ui-chip': Object.freeze({ duration: 0.06, cooldown: 0.03, maxVoices: 4, category: 'ui' }),
  'ui-panel-open': Object.freeze({ duration: 0.1, cooldown: 0.06, maxVoices: 2, category: 'ui' }),
  'ui-panel-close': Object.freeze({ duration: 0.09, cooldown: 0.06, maxVoices: 2, category: 'ui' }),
});

function createNoiseSource(context, noiseBuffer, trackSource, { loop = false, offset = 0 } = {}) {
  const src = trackSource(context.createBufferSource());
  src.buffer = noiseBuffer;
  src.loop = loop;
  src._offset = offset;
  return src;
}

function connectToOutput(context, sourceNode, output, pan, trackNode) {
  if (pan !== 0 && typeof context.createStereoPanner === 'function') {
    const panner = trackNode(context.createStereoPanner());
    panner.pan.value = pan;
    sourceNode.connect(panner).connect(output);
    return;
  }
  sourceNode.connect(output);
}

function schedulePulseTrain(gainParam, start, end, pulseCount, peak, random) {
  const span = Math.max(0.2, end - start - 0.1);
  const step = span / pulseCount;
  gainParam.setValueAtTime(0, start);
  for (let i = 0; i < pulseCount; i++) {
    const t = start + 0.04 + i * step + random() * step * 0.65;
    if (t >= end - 0.04) break;
    const amp = peak * (0.35 + random() * 0.65);
    const pulseDur = 0.016 + random() * 0.018;
    gainParam.setValueAtTime(0, t);
    gainParam.linearRampToValueAtTime(amp, t + 0.003);
    gainParam.linearRampToValueAtTime(0, Math.min(end, t + pulseDur));
  }
}

function renderFireworkBoom(ctx, env, noiseBuffer, start, end, peak, distanceM, random, trackSource, trackNode, hasOsc) {
  const cutoff = clamp(18000 * Math.exp(-distanceM / 900), 600, 18000);
  const distFilter = trackNode(ctx.createBiquadFilter());
  distFilter.type = 'lowpass';
  distFilter.Q.value = 0.7;
  distFilter.frequency.setValueAtTime(cutoff, start);
  distFilter.connect(env);

  if (noiseBuffer) {
    const noise = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: true });
    const burstGain = trackNode(ctx.createGain());
    burstGain.gain.setValueAtTime(0, start);
    burstGain.gain.linearRampToValueAtTime(1, start + 0.008);
    burstGain.gain.linearRampToValueAtTime(0.28, start + 0.22);
    burstGain.gain.linearRampToValueAtTime(0, end);
    noise.connect(burstGain).connect(distFilter);
    noise.start(start, random() * 8);
    noise.stop(end);
  }

  if (hasOsc) {
    const sub = trackSource(ctx.createOscillator());
    const subGain = trackNode(ctx.createGain());
    sub.type = 'sine';
    sub.frequency.setValueAtTime(132, start);
    sub.frequency.linearRampToValueAtTime(42, start + 0.34);
    sub.frequency.linearRampToValueAtTime(32, end);
    subGain.gain.setValueAtTime(0, start);
    subGain.gain.linearRampToValueAtTime(0.9, start + 0.01);
    subGain.gain.linearRampToValueAtTime(0, start + 0.65);
    sub.connect(subGain).connect(distFilter);
    sub.start(start);
    sub.stop(end);
  }

  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak, start + 0.01);
  env.gain.linearRampToValueAtTime(peak * 0.32, start + 0.45);
  env.gain.linearRampToValueAtTime(0, end);
}

function renderFireworkWhistle(ctx, env, noiseBuffer, start, end, peak, random, trackSource, trackNode) {
  if (!noiseBuffer) return false;
  const src = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: true });
  const band = trackNode(ctx.createBiquadFilter());
  band.type = 'bandpass';
  band.Q.value = 14;
  const f0 = 900 + random() * 280;
  const f1 = 2600 + random() * 550;
  band.frequency.setValueAtTime(f0, start);
  band.frequency.linearRampToValueAtTime(f1, end - 0.08);
  src.connect(band).connect(env);

  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak * 0.72, start + 0.06);
  env.gain.linearRampToValueAtTime(peak * 0.55, end - 0.14);
  env.gain.linearRampToValueAtTime(0, end);

  src.start(start, random() * 8);
  src.stop(end);
  return true;
}

function renderFireworkCrackle(ctx, env, noiseBuffer, start, end, peak, random, trackSource, trackNode) {
  if (!noiseBuffer) return false;
  const src = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: true });
  const band = trackNode(ctx.createBiquadFilter());
  const high = trackNode(ctx.createBiquadFilter());
  const pulseGain = trackNode(ctx.createGain());
  band.type = 'bandpass';
  band.frequency.value = 3400;
  band.Q.value = 1.2;
  high.type = 'highpass';
  high.frequency.value = 1600;

  const pulseCount = 30 + Math.floor(random() * 51);
  schedulePulseTrain(pulseGain.gain, start, end, pulseCount, 1, random);

  src.connect(band).connect(high).connect(pulseGain).connect(env);

  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak * 0.8, start + 0.04);
  env.gain.linearRampToValueAtTime(peak * 0.55, end - 0.25);
  env.gain.linearRampToValueAtTime(0, end);

  src.start(start, random() * 8);
  src.stop(end);
  return true;
}

function renderThunderDistant(ctx, env, noiseBuffer, start, baseDur, peak, distanceM, random, trackSource, trackNode) {
  if (!noiseBuffer) return null;
  const distFactor = clamp(distanceM / 3000, 0, 1);
  const dur = clamp(baseDur * (0.85 + distFactor * 0.45), 4.5, 8.7);
  const end = start + dur;
  const cutoff = clamp(950 * Math.exp(-distanceM / 1800), 140, 950);

  const src = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: true });
  const lp1 = trackNode(ctx.createBiquadFilter());
  const lp2 = trackNode(ctx.createBiquadFilter());
  lp1.type = 'lowpass';
  lp1.frequency.setValueAtTime(cutoff, start);
  lp1.Q.value = 0.6;
  lp2.type = 'lowpass';
  lp2.frequency.setValueAtTime(cutoff * 0.85, start);
  lp2.Q.value = 0.5;

  src.connect(lp1).connect(lp2).connect(env);

  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak * 0.88, start + 0.14);
  const rumbles = 3 + Math.floor(random() * 3);
  for (let i = 1; i <= rumbles; i++) {
    const t = start + (dur * i) / (rumbles + 1.4);
    const swell = peak * (0.35 + random() * 0.55) * (1 - i / (rumbles + 2));
    env.gain.linearRampToValueAtTime(swell, t);
  }
  env.gain.linearRampToValueAtTime(0, end);

  src.start(start, random() * 8);
  src.stop(end);
  return end;
}

function renderPisChime(ctx, env, start, end, peak, trackSource, trackNode) {
  const osc1 = trackSource(ctx.createOscillator());
  const osc2 = trackSource(ctx.createOscillator());
  const g1 = trackNode(ctx.createGain());
  const g2 = trackNode(ctx.createGain());

  // Soft descending major third (5:4 ratio); authored UI cue, not an official transit recording.
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(660, start);
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(528, start);

  g1.gain.setValueAtTime(0, start);
  g1.gain.linearRampToValueAtTime(1, start + 0.015);
  g1.gain.linearRampToValueAtTime(0, start + 0.38);

  const secondAt = start + 0.28;
  g2.gain.setValueAtTime(0, start);
  g2.gain.setValueAtTime(0, secondAt);
  g2.gain.linearRampToValueAtTime(0.95, secondAt + 0.015);
  g2.gain.linearRampToValueAtTime(0, end);

  osc1.connect(g1).connect(env);
  osc2.connect(g2).connect(env);
  env.gain.setValueAtTime(peak, start);

  osc1.start(start);
  osc1.stop(end);
  osc2.start(start);
  osc2.stop(end);
}

function renderVignetteBed(ctx, env, noiseBuffer, kind, start, end, peak, random, trackSource, trackNode, hasOsc) {
  if (!noiseBuffer) return false;
  const src = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: true });
  const filter = trackNode(ctx.createBiquadFilter());

  if (kind === 'noodle-steam') {
    filter.type = 'bandpass';
    filter.frequency.value = 1450;
    filter.Q.value = 0.8;
    src.connect(filter).connect(env);
  } else if (kind === 'stinky-tofu-smoke') {
    filter.type = 'bandpass';
    filter.frequency.value = 2800;
    filter.Q.value = 1.1;
    src.connect(filter).connect(env);
  } else if (kind === 'sugar-oil-baba') {
    filter.type = 'bandpass';
    filter.frequency.value = 780;
    filter.Q.value = 1.3;
    src.connect(filter).connect(env);
  } else if (kind === 'bbq-charcoal') {
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.6;
    src.connect(filter).connect(env);
  } else if (kind === 'street-performer') {
    filter.type = 'bandpass';
    filter.frequency.value = 650;
    filter.Q.value = 0.7;
    src.connect(filter).connect(env);
    if (hasOsc) {
      const motif = trackSource(ctx.createOscillator());
      const motifGain = trackNode(ctx.createGain());
      motif.type = 'triangle';
      motif.frequency.setValueAtTime(293.66, start);
      motif.frequency.setValueAtTime(329.63, start + 1.4);
      motif.frequency.setValueAtTime(392.0, start + 2.8);
      motif.frequency.setValueAtTime(329.63, start + 4.2);
      motifGain.gain.setValueAtTime(0, start);
      motifGain.gain.linearRampToValueAtTime(0.35, start + 0.5);
      motifGain.gain.linearRampToValueAtTime(0, end - 0.3);
      motif.connect(motifGain).connect(env);
      motif.start(start);
      motif.stop(end);
    }
  } else {
    // teahouse-zipai
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 0.6;
    src.connect(filter).connect(env);
  }

  const bedPeak = Math.min(peak, 0.068);
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(bedPeak, start + 0.35);
  env.gain.linearRampToValueAtTime(bedPeak, end - 0.45);
  env.gain.linearRampToValueAtTime(0, end);

  src.start(start, random() * 6);
  src.stop(end);
  return true;
}

function renderUiCue(ctx, env, noiseBuffer, id, start, end, peak, random, trackSource, trackNode, hasOsc) {
  if (id === 'ui-coin-in' || id === 'ui-coin-out' || id === 'ui-chip') {
    if (!hasOsc) return false;
    const osc = trackSource(ctx.createOscillator());
    if (id === 'ui-coin-in') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, start);
      osc.frequency.linearRampToValueAtTime(1320, end - 0.01);
    } else if (id === 'ui-coin-out') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(988, start);
      osc.frequency.linearRampToValueAtTime(660, end - 0.01);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(720, start);
      osc.frequency.linearRampToValueAtTime(860, end);
    }
    osc.connect(env);
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(peak, start + 0.005);
    env.gain.linearRampToValueAtTime(0, end);
    osc.start(start);
    osc.stop(end);
    return true;
  }

  const isOpen = id === 'ui-panel-open';
  if (hasOsc) {
    const osc = trackSource(ctx.createOscillator());
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isOpen ? 320 : 480, start);
    osc.frequency.linearRampToValueAtTime(isOpen ? 520 : 280, end);
    osc.connect(env);
    osc.start(start);
    osc.stop(end);
  }
  if (noiseBuffer) {
    const src = createNoiseSource(ctx, noiseBuffer, trackSource, { loop: false });
    const band = trackNode(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.Q.value = 1.6;
    band.frequency.setValueAtTime(isOpen ? 900 : 1400, start);
    band.frequency.linearRampToValueAtTime(isOpen ? 1600 : 750, end);
    src.connect(band).connect(env);
    src.start(start, random() * 6);
    src.stop(end);
  }
  if (!hasOsc && !noiseBuffer) return false;
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak * 0.8, start + 0.012);
  env.gain.linearRampToValueAtTime(0, end);
  return true;
}

export function renderEventCue(context, output, noiseBuffer, id, options = {}) {
  if (!context || !output || typeof id !== 'string' || !Object.hasOwn(EVENT_CUES, id)) {
    return null;
  }
  if (typeof context.createGain !== 'function' || typeof context.createBiquadFilter !== 'function') {
    return null;
  }

  const spec = EVENT_CUES[id];
  const hasOsc = typeof context.createOscillator === 'function';
  const hasBuf = typeof context.createBufferSource === 'function';
  if (!hasBuf && !hasOsc) return null;

  const baseNow = Number.isFinite(context.currentTime) ? context.currentTime : 0;
  const start = Number.isFinite(options?.when) ? Math.max(0, options.when) : baseNow;
  const gainScale = unit(options?.gain, 1);
  const intensity = unit(options?.intensity, 1);
  const distanceM = Number.isFinite(options?.distanceM) ? Math.max(0, options.distanceM) : 0;
  const pan = Number.isFinite(options?.pan) ? clamp(options.pan, -1, 1) : 0;
  const random = typeof options?.random === 'function' ? options.random : Math.random;

  const cap = spec.category === 'ui' ? MAX_UI_GAIN : MAX_EVENT_GAIN;
  const peak = Math.min(cap, cap * gainScale * intensity);

  const sources = [];
  const nodes = [];
  const trackSource = (node) => {
    sources.push(node);
    nodes.push(node);
    return node;
  };
  const trackNode = (node) => {
    nodes.push(node);
    return node;
  };

  const env = trackNode(context.createGain());
  env.gain.value = 0;
  connectToOutput(context, env, output, pan, trackNode);

  let end = start + spec.duration;
  let ok = true;

  if (id === 'firework-boom') {
    renderFireworkBoom(context, env, noiseBuffer, start, end, peak, distanceM, random, trackSource, trackNode, hasOsc);
    ok = sources.length > 0;
  } else if (id === 'firework-whistle') {
    ok = hasBuf && renderFireworkWhistle(context, env, noiseBuffer, start, end, peak, random, trackSource, trackNode);
  } else if (id === 'firework-crackle') {
    ok = hasBuf && renderFireworkCrackle(context, env, noiseBuffer, start, end, peak, random, trackSource, trackNode);
  } else if (id === 'thunder-distant') {
    const thunderEnd = hasBuf
      ? renderThunderDistant(context, env, noiseBuffer, start, spec.duration, peak, distanceM, random, trackSource, trackNode)
      : null;
    if (thunderEnd == null) {
      ok = false;
    } else {
      end = thunderEnd;
    }
  } else if (id === 'pis-chime') {
    if (!hasOsc) {
      ok = false;
    } else {
      renderPisChime(context, env, start, end, peak, trackSource, trackNode);
    }
  } else if (id.startsWith('vignette-')) {
    const kind = id.slice('vignette-'.length);
    ok = hasBuf && renderVignetteBed(context, env, noiseBuffer, kind, start, end, peak, random, trackSource, trackNode, hasOsc);
  } else if (id.startsWith('ui-')) {
    ok = renderUiCue(context, env, noiseBuffer, id, start, end, peak, random, trackSource, trackNode, hasOsc);
  } else {
    ok = false;
  }

  if (!ok || sources.length === 0) {
    for (const n of nodes) {
      try {
        n?.disconnect?.();
      } catch {
        // Ignore partial cleanup errors.
      }
    }
    return null;
  }

  return { sources, nodes, end };
}

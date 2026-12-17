import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FISHING_CUES,
  createAmbienceGraph,
  createCityAudio,
} from '../src/city-audio.mjs';

function mockAudioContext(initialState = 'running') {
  const context = new EventTarget();
  Object.assign(context, {
    sampleRate: 8000,
    currentTime: 1,
    state: initialState,
    destination: {},
    nodes: [],
    activeSources: [],
    buffers: 0,
  });
  function param() {
    return {
      value: 0,
      events: [],
      setTargetAtTime(value, time, fade) { this.value = value; this.events.push(['target', value, time, fade]); },
      setValueAtTime(value, time) { this.value = value; this.events.push(['set', value, time]); },
      linearRampToValueAtTime(value, time) { this.value = value; this.events.push(['ramp', value, time]); },
      cancelScheduledValues() { this.events = []; },
    };
  }
  function node(kind, properties = {}) {
    const value = {
      kind,
      connections: [],
      connected: false,
      ...properties,
      connect(target) {
        this.connected = true;
        this.connections.push(target);
        return target;
      },
      disconnect(target) {
        this.connections = target ? this.connections.filter((c) => c !== target) : [];
        this.connected = this.connections.length > 0;
      },
    };
    context.nodes.push(value);
    return value;
  }
  function source(kind, properties = {}) {
    return node(kind, {
      started: null,
      stopped: null,
      onended: null,
      start(time) {
        this.started = time ?? 0;
        context.activeSources.push(this);
      },
      stop(time) {
        this.stopped = time ?? 0;
      },
      finish() {
        const handler = this.onended;
        this.onended = null;
        handler?.();
      },
      ...properties,
    });
  }
  context.createGain = () => node('gain', { gain: param() });
  context.createBiquadFilter = () => node('filter', { frequency: param(), Q: param() });
  context.createBufferSource = () => source('buffer');
  context.createOscillator = () => source('oscillator', { type: 'sine', frequency: param() });
  context.createBuffer = (numberOfChannels, length) => {
    context.buffers += 1;
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, getChannelData: (index) => channels[index] };
  };
  context.setState = (state) => {
    context.state = state;
    context.dispatchEvent(new Event('statechange'));
  };
  context.resume = async () => context.setState('running');
  context.suspend = async () => context.setState('suspended');
  context.close = async () => context.setState('closed');
  return context;
}

test('fishing-audio：六类钓鱼短音播放、自动回收与无闲置节点空转', () => {
  const context = mockAudioContext('running');
  const graph = createAmbienceGraph(context);
  graph.setRunning(true);

  const baselineNodes = graph.evidence().soundscape.nodes;
  assert.equal(graph.evidence().soundscape.fishing.active, 0);

  const cues = ['cast', 'splash', 'bite', 'reel', 'snap', 'catch'];
  assert.deepEqual(Object.keys(FISHING_CUES), cues);

  for (const cue of cues) {
    const beforeTotalNodes = context.nodes.length;
    assert.equal(graph.playFishingCue(cue, { tension: 0.7 }), true, `cue ${cue} should play`);
    assert.equal(graph.evidence().soundscape.fishing.active, 1);
    assert.equal(graph.evidence().soundscape.fishing.lastCue, cue);
    assert.ok(context.nodes.length > beforeTotalNodes, `cue ${cue} should create transient nodes`);

    // Trigger onended on all active sources -> all fishing nodes disconnect and return to baseline
    for (const src of context.activeSources.splice(0)) src.finish();
    assert.equal(graph.evidence().soundscape.fishing.active, 0);
    assert.equal(graph.evidence().soundscape.nodes, baselineNodes);
    context.currentTime += 1;
  }

  // Unknown cue safely returns false without creating nodes
  const nodesBeforeUnknown = context.nodes.length;
  assert.equal(graph.playFishingCue('unknown-cue'), false);
  assert.equal(context.nodes.length, nodesBeforeUnknown);
  assert.equal(graph.evidence().soundscape.nodes, baselineNodes);

  graph.dispose();
  assert.equal(graph.playFishingCue('cast'), false);
});

test('fishing-audio：静音、音量为零、未解锁拦截与事件去重（冷却 + eventId）', async () => {
  let contextsCreated = 0;
  let activeContext = null;

  // 1) Muted preference must not even create an AudioContext
  const muted = createCityAudio({
    preferences: { enabled: false, volume: 0.5, musicVolume: 0 },
    contextFactory: () => {
      contextsCreated += 1;
      return mockAudioContext('running');
    },
  });
  await muted.setActive(true);
  assert.equal(muted.playFishingCue('cast'), false);
  assert.equal(contextsCreated, 0);
  await muted.dispose();

  // 2) Locked (suspended) AudioContext blocks cues until unlocked
  const lockedCtx = mockAudioContext('suspended');
  lockedCtx.resume = async () => {}; // Simulate autoplay block on first resume
  const locked = createCityAudio({
    preferences: { enabled: true, volume: 0.6, musicVolume: 0 },
    contextFactory: () => {
      activeContext = lockedCtx;
      return lockedCtx;
    },
  });
  await locked.setActive(true);
  assert.equal(locked.needsUnlock(), true);
  const nodesWhileLocked = lockedCtx.nodes.length;
  assert.equal(locked.playFishingCue('bite'), false);
  assert.equal(lockedCtx.nodes.length, nodesWhileLocked, 'locked context must not allocate cue nodes');

  // Unlock via user gesture
  lockedCtx.resume = async () => lockedCtx.setState('running');
  await locked.unlock();
  assert.equal(locked.needsUnlock(), false);

  // 3) Deduplication: same eventId is suppressed even after cooldown; rapid repeat within cooldown is suppressed
  assert.equal(locked.playFishingCue('bite', { eventId: 'cast-1:bite' }), true);
  const nodesAfterFirst = lockedCtx.nodes.length;
  assert.equal(locked.playFishingCue('bite', { eventId: 'cast-1:bite' }), false, 'duplicate eventId blocked');
  assert.equal(locked.playFishingCue('bite'), false, 'within cooldown window blocked');
  assert.equal(lockedCtx.nodes.length, nodesAfterFirst, 'blocked cues must not allocate any nodes');

  // Advance past cooldown: same eventId still blocked, new eventId allowed
  lockedCtx.currentTime += 1.0;
  assert.equal(locked.playFishingCue('bite', { eventId: 'cast-1:bite' }), false, 'duplicate eventId still blocked after cooldown');
  assert.equal(locked.playFishingCue('bite', { eventId: 'cast-2:bite' }), true);

  // 4) Volume 0 or inactive releases active fishing voices and blocks new ones
  await locked.setVolume(0);
  assert.equal(locked.evidence().graph.soundscape.fishing.active, 0);
  assert.equal(locked.playFishingCue('catch'), false);

  await locked.setVolume(0.5);
  lockedCtx.currentTime += 1.0;
  assert.equal(locked.playFishingCue('caught', { eventId: 'cast-2:land' }), true, 'alias caught maps to catch');
  await locked.setActive(false);
  assert.equal(locked.evidence().graph.soundscape.fishing.active, 0);
  assert.equal(locked.playFishingCue('splash'), false);

  await locked.dispose();
  assert.equal(activeContext.state, 'closed');
  assert.equal(locked.playFishingCue('cast'), false);
});

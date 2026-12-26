// From 方块长沙: node --single-threaded scripts/benchmark-route-search.mjs
// Optional: --baseline=path.mjs --candidate=path.mjs --rounds=9 --frozen-only
// For isolated cold/search peak RSS run twice, --profile=before and --profile=after.
// Under --max-old-space-size=64 use --fixtures-only for synthetic cases.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cases, observe, streetFixture } from '../tests/helpers/route-search-cases.mjs';

const option = name => process.argv.slice(2).find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const rounds = Number(option('rounds') ?? 9);
assert(Number.isInteger(rounds) && rounds > 0);
const profile = option('profile');
assert(!profile || ['before','after'].includes(profile));
const versions = profile ? [profile] : ['before','after'];
const modules = {};
for (const version of versions) {
  const path = option(version === 'before' ? 'baseline' : 'candidate');
  if (path) modules[version] = await import(pathToFileURL(path));
  else if (version === 'after') modules.after = await import('../src/routes.mjs');
  else {
    const original = execFileSync('git', ['show', '9e02f529bbc9d5132d2d2f0258e811fc73ddba0b:方块长沙/src/routes.mjs']);
    modules.before = await import('data:text/javascript;base64,' + original.toString('base64'));
  }
}

if (!profile) {
  const observations = [];
  for (const api of Object.values(modules)) {
    const graph = await api.buildGraphAsync(streetFixture());
    observations.push(await Promise.all(cases.map(c => observe(api, graph, c))));
  }
  assert.deepStrictEqual(observations[1], observations[0]);
  if (process.argv.includes('--fixtures-only')) {
    // The route API consumes coordinates only. This simulates a large resident
    // payload and delayed scheduling, without measuring account or network I/O.
    const account = { inventory:Array.from({length:100000}, (_,id) => ({id, qty:id%11})) };
    const delayed = [];
    for (const api of Object.values(modules)) {
      let checks = 0;
      const result = await api.findRouteAsync(api.buildGraph(streetFixture()),
        {x:10,z:2,account}, {x:3225,z:2}, {allStarts:true,compareByTotalDistance:true,
          async checkpoint() { checks++; await new Promise(resolve => setTimeout(resolve,5)); }});
      assert(result.reachable);
      delayed.push({ result, checks });
    }
    assert.deepStrictEqual(delayed[1], delayed[0]);
    console.log(JSON.stringify({ matchedInterleavedCases:cases.map(c => c[0]),
      inventory:account.inventory.length, delayedChecks:delayed[0].checks }));
    process.exit(0);
  }
}

const data = JSON.parse(readFileSync(new URL('../data/graph.json', import.meta.url)));
const graphs = {};
const report = { node: process.version, rounds, buildMs: {}, coldMs: {}, scenarios: {} };
if (!profile) report.matchedInterleavedCases = cases.map(c => c[0]);
for (const version of versions) {
  const start = performance.now();
  graphs[version] = modules[version].buildGraph(data);
  report.buildMs[version] = performance.now() - start;
}
const graph = graphs[versions[0]];
const walk = { allStarts:true, compareByTotalDistance:true };
const frozen = [100,500,2000].map(i => {
  const from = graph.edges[i].from;
  const to = graph.nodes.values().find(p => Math.abs(Math.hypot(p.x-from.x, p.z-from.z) - 200) <= 5);
  return { name: 'edge' + i, from, to, options:walk, frozen:true };
});
const excluded = new Set();
const scenarios = process.argv.includes('--frozen-only') ? frozen : [...frozen,
  { name:'sameEdge', from:graph.edges[100].from, to:graph.edges[100].to, options:walk },
  { name:'acrossCity', from:graph.edges[100].from, to:graph.edges[2000].to, options:walk },
  { name:'blockedDestination', from:graph.edges[100].from, to:graph.edges[2000].to,
    reason:'disconnected-road-network', options:{ ...walk,
      targetAccept:({edge}) => edge.id === 2000, segmentAccept:edge => edge.id !== 2000 } },
  { ...frozen[0], frozen:false, name:'walkCallbacks', options:{ ...walk,
    segmentAccept:(edge,a,b) => !excluded.has(JSON.stringify([edge.id,a,b])),
    edgeCost:(edge,d) => edge.hasSidewalk ? 6*d : d } },
];
async function run(version, scenario) {
  let checks = 0, maxSlice = 0;
  const start = performance.now();
  let last = start;
  function tick() {
    const now = performance.now();
    maxSlice = Math.max(maxSlice, now - last);
    last = now;
  }
  const result = await modules[version].findRouteAsync(graphs[version], scenario.from, scenario.to,
    { ...scenario.options, checkpoint() { checks++; tick(); } });
  tick();
  if (scenario.frozen) assert.equal(checks, 1857);
  assert.equal(result.reason, scenario.reason ?? null, scenario.name);
  assert.equal(result.reachable, !scenario.reason, scenario.name);
  return { result, checks, elapsed:last-start, maxSlice };
}
const percentile = (values,p) => values.slice().sort((a,b) => a-b)[Math.ceil(values.length*p)-1];
for (const version of versions) report.coldMs[version] = (await run(version, frozen[0])).elapsed;
for (const scenario of scenarios) {
  const samples = Object.fromEntries(versions.map(v => [v, []]));
  for (let i = 0; i <= rounds; i++) {
    const pair = {};
    for (const version of i % 2 ? versions : [...versions].reverse()) {
      const sample = await run(version, scenario);
      pair[version] = { result:sample.result, checks:sample.checks };
      if (i) samples[version].push({ ms:sample.elapsed, slice:sample.maxSlice });
    }
    if (!profile) assert.deepStrictEqual(pair.after, pair.before, scenario.name);
  }
  const row = report.scenarios[scenario.name] = { from:scenario.from.id, to:scenario.to.id };
  for (const version of versions) {
    const times = samples[version].map(s => s.ms);
    row[version] = { median:percentile(times,.5), p95:percentile(times,.95),
      maxCheckpointGapMs:Math.max(...samples[version].map(s => s.slice)), times };
  }
  if (!profile) row.reductionPct = 100 * (1 - row.after.median / row.before.median);
}
report.frozen = {};
for (const version of versions) {
  const times = frozen.flatMap(({name}) => report.scenarios[name][version].times);
  report.frozen[version] = { median:percentile(times,.5), p95:percentile(times,.95) };
}
if (!profile) report.frozen.reductionPct = 100 * (1 - report.frozen.after.median / report.frozen.before.median);
if (profile) report.peakRssKiB = process.resourceUsage().maxRSS;
console.log(JSON.stringify(report, null, 2));

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain} from '../src/world.mjs';
import {greenwayUnderpassFixture,sweepUrbanUnderpasses,urbanR177Recovered,urbanR179Recovered} from './helpers/greenway-underpass.mjs';

const read=name=>JSON.parse(readFileSync(new URL(`../data/${name}`,import.meta.url)));
const {constraints}=read('bridge-elevations.json');
const graph=read('graph.json');
const graphNodes=new Map(graph.nodes.map(node=>[node[0],node]));
const sha=value=>createHash('sha256').update(value).digest('hex');
const groups=[
  {
    id: "wuyi-baisha",
    tile: "-2_1",
    uppers: [1530649745],
    lowers: [184964585, 1551657762],
    anchors: [
      [13853323322, -2099.6851240069304, 57.02129354163492, 1109.7602592545863],
      [13853323324, -2105.270930666314, 55.65942819803341, 1106.7468725802016],
      [13853323375, -2075.7837513004033, 62.40587321907295, 1121.2689500589336],
      [13921195253, -1846.942072152511, 56.617251673778085, 1194.7466590770935],
      [13921195359, -1898.6450825674672, 58.363477127974384, 1181.8702687860875]
    ],
    joints: {
      "-3_1": [
        [1530649745, 184960647, 13853323324, -2105.27, 1106.75, false],
        [1530649745, 389383146, 13853323322, -2099.69, 1109.76, false],
        [1530649745, 1302196424, 13853323324, -2105.27, 1106.75, false],
        [1530649745, 1517646617, 13853323375, -2075.78, 1121.27, false],
        [1530649745, 1530649744, 13853323324, -2105.27, 1106.75, false]
      ],
      "-2_1": [
        [1530649745, 1527090428, 1955253458, -1986.83, 1156.8, true]
      ]
    },
    sweeps: [
      {"lower": 184964585, "total": 66, "blocked": 0},
      {"lower": 1551657762, "total": 66, "blocked": 0}
    ],
    pairs: [
      [1530649745, 184964585, 10],
      [1530649745, 1551657762, 8]
    ]
  },
  {
    id: "guitang-mulian",
    tile: "2_7",
    uppers: [186030198, 186030217],
    lowers: [1413216820],
    anchors: [
      [3978750187, 2833.5719221257095, 45.41125734226642, 7291.117008452842],
      [12055110235, 2908.73532050924, 42.70925322430427, 7287.492048837136],
      [12068070537, 2444.9957718368382, 46.20975222190173, 7301.102326657569],
      [12068070538, 2458.5977010361025, 45.22445280109223, 7300.668665844727],
      [12068070542, 2531.1543896453472, 43.127320357327335, 7280.331085670163],
      [12068070570, 2506.8806298280083, 42.41135875531409, 7299.111934721438],
      [12068070673, 2974.775234683466, 42.960874946186095, 7268.622243721427],
      [12068070674, 3006.3399421395115, 43.90070533321357, 7269.711955507809],
      [12987356127, 2730.5088894273285, 44.41738122041701, 7292.885010228674],
      [12987356331, 2617.6167969389176, 43.36932469004463, 7295.676006742363],
      [14098281307, 2936.1449717850155, 42.842755230082865, 7269.022546010206],
      [14098281321, 2930.0789817453892, 42.762154603027085, 7286.724802783646]
    ],
    joints: {
      "2_7": [
        [186030198, 1550060828, 1967258958, 2694.43, 7293.51, true],
        [186030198, 1550060833, 1967258469, 2633.37, 7295.19, true],
        [186030217, 1550060797, 1967258213, 2637.08, 7277.6, true],
        [186030217, 1550060798, 1967258175, 2695.47, 7276.17, true]
      ]
    },
    sweeps: [
      {"lower": 1413216820, "total": 66, "blocked": 0}
    ],
    pairs: [
      [186030198, 1413216820, 5],
      [186030217, 1413216820, 5]
    ]
  },
  {
    id: "liuyang-binhe",
    tile: "2_-5",
    uppers: [834619693],
    lowers: [557823231, 1551662410],
    anchors: [
      [4400965835, 1411.1217571168015, 32.08847452013443, -4200.939011714884],
      [4400965842, 2254.5687630499247, 32.29554607018701, -4174.040921806514]
    ],
    joints: {
      "1_-5": [
        [834619693, 442410306, 4400965817, 1527.71, -4147.72, true]
      ],
      "2_-5": [
        [834619693, 834619694, 4400965831, 2211.46, -4173.04, true]
      ]
    },
    sweeps: [
      {"lower": 557823231, "total": 44, "blocked": 0},
      {"lower": 1551662410, "total": 44, "blocked": 0}
    ],
    pairs: [
      [834619693, 557823231, 7],
      [834619693, 1551662410, 5]
    ]
  },
  {
    id: "yuelu-tongzipo",
    tile: "-9_-3",
    uppers: [390446840],
    lowers: [1526437356, 1530747571],
    anchors: [
      [3935980679, -8567.980638151828, 66.23606461844774, -2429.2455593380464],
      [3935983836, -8677.188058177202, 60.7116683977928, -2263.731682410358],
      [3936010443, -8594.145732503897, 64.13815135137887, -2671.528519658951],
      [3936010444, -8597.801005984868, 66.93359670819876, -2882.9103671829143],
      [3936010450, -8595.968469414269, 65.51844475765293, -2777.163845880759],
      [3936011259, -8592.61698541836, 62.375723157221906, -2633.277412058405],
      [3936032408, -8590.333664450978, 59.61162597663135, -2576.390009010997],
      [3936032426, -8594.84150842161, 64.853950097861, -2711.6254655912176],
      [3936043308, -8613.147274807137, 61.68999324228043, -2457.4001536531223],
      [7076662874, -8686.674129837094, 61.066012459159836, -2389.026298817674]
    ],
    joints: {
      "-9_-3": [
        [390446840, 390447172, 3935980661, -8582.16, -2474.58, true],
        [390446840, 390449541, 3935980660, -8584.04, -2555.36, true],
        [390446840, 757746730, 3935980661, -8582.16, -2474.58, true]
      ]
    },
    sweeps: [
      {"lower": 1526437356, "total": 66, "blocked": 0},
      {"lower": 1530747571, "total": 44, "blocked": 0}
    ],
    pairs: [
      [390446840, 1526437356, 6],
      [390446840, 1530747571, 6]
    ]
  },
  {
    id: "changwang-north-ring",
    tile: "-7_-7",
    uppers: [1485469672, 1485469681],
    lowers: [357518132, 389528957],
    anchors: [
      [3120427560, -7248.30931567808, 70.18447450041964, -6020.52418514859],
      [3120427801, -6567.252488966915, 62.26125534097487, -6637.223219631798],
      [4400965809, -6963.8545614558925, 64.77148079647742, -6338.553234124459],
      [13618573298, -6800.543214119915, 67.53523378407836, -6490.801537980121],
      [13618573299, -6822.376858396533, 71.979661485745, -6471.142247795008],
      [13618575506, -6600.767328923216, 57.70525350548628, -6668.569112749341],
      [13618575550, -6750.4081494355705, 60.016544787576485, -6471.297920907179],
      [13618575848, -6938.914424704298, 62.93046079932095, -6300.146453411742],
      [13618575850, -6909.192053479074, 62.91026503950242, -6327.333650528937],
      [13618928020, -6946.244570986687, 62.90439223168862, -6293.441390073523],
      [13618928201, -7239.626816203943, 71.05609333010261, -6029.09732583444],
      [13618928205, -7211.825178496907, 73.73862725306594, -6056.162208363135],
      [13635252727, -7208.885280255493, 75.93025639926022, -6114.428430405749],
      [13635252734, -7252.562368468951, 74.25028683270153, -6073.108338590841]
    ],
    joints: {
      "-7_-7": [
        [1485469672, 1485469673, 13618575505, -6680.02, -6598.98, true],
        [1485469672, 1485469678, 13618573295, -6724.59, -6557.23, true],
        [1485469681, 1485469680, 4532584959, -6700.91, -6516.38, true],
        [1485469681, 1485469709, 13618575549, -6655.89, -6558.03, true]
      ]
    },
    sweeps: [
      {"lower": 357518132, "total": 154, "blocked": 0},
      {"lower": 389528957, "total": 132, "blocked": 0}
    ],
    pairs: [
      [1485469672, 357518132, 9],
      [1485469672, 389528957, 9],
      [1485469681, 357518132, 9],
      [1485469681, 389528957, 9]
    ]
  },
  {
    id: "riverside-ramp",
    tile: "-5_-7",
    uppers: [406834328],
    lowers: [357518153, 1450638072],
    anchors: [
      [4073109827, -4500.523624250068, 30.66329498699721, -6186.96098124194],
      [4073109837, -4186.826682181507, 44.89445357043959, -6209.733733673632]
    ],
    joints: {
      "-5_-7": [
        [406834328, 405088779, 4088914507, -4368.41, -6198.37, true],
        [406834328, 406834326, 4073109835, -4259.63, -6199.89, true]
      ]
    },
    sweeps: [
      {"lower": 357518153, "total": 44, "blocked": 0},
      {"lower": 1450638072, "total": 44, "blocked": 0}
    ],
    pairs: [
      [406834328, 357518153, 5],
      [406834328, 1450638072, 5]
    ]
  },
  {
    id: "xianfeng",
    tile: "-1_11",
    uppers: [103279832, 103280038],
    lowers: [103279597, 554688204, 1299836268, 1299836269],
    anchors: [
      [1098478305, -216.07272111644852, 67.98377451937459, 12300.755599690063],
      [1098478978, -261.38635268487394, 65.89678604131105, 12279.395024777246],
      [1192619693, -619.1915680432293, 62.37561475010701, 12142.380446913436],
      [1192623300, -611.0774488955333, 62.22395930159055, 12145.471670144105],
      [4623346384, -236.06402916224323, 67.34581207546867, 12314.732821275604]
    ],
    joints: {
      "-1_11": [
        [103279832, 103279756, 1192623488, -442.91, 12137.29, true],
        [103279832, 103279809, 1192620786, -359.55, 12186.9, true],
        [103280038, 103279655, 1192619146, -367.04, 12192.25, true],
        [103280038, 103279860, 1192623015, -447.15, 12144.54, true]
      ]
    },
    sweeps: [
      {"lower": 103279597, "total": 66, "blocked": 0},
      {"lower": 554688204, "total": 66, "blocked": 0},
      {"lower": 1299836268, "total": 66, "blocked": 0},
      {"lower": 1299836269, "total": 66, "blocked": 0}
    ],
    pairs: [
      [103279832, 103279597, 6],
      [103279832, 554688204, 6],
      [103279832, 1299836268, 6],
      [103279832, 1299836269, 6],
      [103280038, 103279597, 6],
      [103280038, 554688204, 6],
      [103280038, 1299836268, 6],
      [103280038, 1299836269, 6]
    ]
  }
];

test('R177 preserves every native horizontal graph coordinate and existing edge',()=>{
  assert.equal(graph.nodes.length,114781);
  assert.equal(graph.edges.length,126249);
  assert.equal(sha(JSON.stringify(graph.nodes.map(([id,x,,z])=>[id,x,z]))),'87966f21b508f6e5b8812e4ea2b977af3794e33846654b15c469c1b36ba0e780');
  assert.equal(sha(JSON.stringify(graph.edges)),'aa1bcb999fbfae820c5587ffee09eee606a8bcebddab8e337e1f3da4044e71a1');
});

test('R177 preserves the catalogue geometry and every one of the 16,088 R176 passes',()=>{
  const fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(constraints.length*fields.length*8);
  const preserved=[];
  const recovered=[];
  const byPair=new Map(groups.flatMap(group=>group.pairs.map(([upper,lower,count])=>[`${upper}/${lower}`,count])));
  const actual=new Map();
  for(const [i,row] of constraints.entries()){
    fields.forEach((field,j)=>identity.writeDoubleLE(row[field],(i*fields.length+j)*8));
    const pair=`${row.upper}/${row.lower}`;
    if(byPair.has(pair)){
      assert.ok(row.passed&&row.adoptedDeckY>=row.requiredDeckY-1e-6,`target sample ${i}`);
      actual.set(pair,(actual.get(pair)??0)+1);
    }
    if(urbanR177Recovered.has(i)){
      assert.ok(byPair.has(pair),`unexpected recovery ${i}`);
      recovered.push(i);
    }else if(row.passed&&!urbanR179Recovered.has(i))preserved.push(i);
  }
  assert.deepEqual(actual,byPair);
  assert.equal(recovered.length,145);
  assert.equal(preserved.length,16088);
  assert.equal(sha(identity),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(sha(preserved.join('\n')),'18ca350479e79aabc0263420807263894aa689dc59c6aa851b56ab989dc4ac72');
});

for(const group of groups){
  test(`the production actor clears both directions under ${group.id}`,t=>{
    assert.deepEqual(ACTOR_BODY,{radius:.5,height:1.96,gap:.05});
    const raw=read(`chunks/${group.tile}.json`);
    for(const upper of group.uppers)assert.ok(raw.roads.some(road=>road.id===String(upper)&&road.bridge));
    const rows=constraints.filter(row=>group.uppers.includes(row.upper)&&group.lowers.includes(row.lower));
    assert.deepEqual(sweepUrbanUnderpasses(t,raw,group.uppers,group.lowers,rows),group.sweeps);
    assert.ok(group.sweeps.every(row=>row.total>0&&row.blocked===0));
  });

  test(`${group.id} preserves native road coordinates, approach joins and anchors`,t=>{
    for(const [tile,joints] of Object.entries(group.joints)){
      const ids=new Set(joints.flatMap(([upper,approach])=>[upper,approach]).map(String));
      const entry=greenwayUnderpassFixture(t,read(`chunks/${tile}.json`),ids);
      const patches=roadJointPatches(entry.roads,entry,sampleTerrain);
      t.after(()=>patches.forEach(p=>p.geometry.dispose()));
      function nodePoint(id,node){
        const road=entry.roads.find(r=>r.id===String(id));
        const index=road.nativeNodeIds.indexOf(node);
        assert.ok(index>=0,`native node ${node}/${id}`);
        return road.points[index];
      }
      for(const [upper,approach,node,x,z,controlled] of joints){
        const point=nodePoint(upper,node);
        assert.deepEqual([point.x,point.z],[x,z]);
        assert.deepEqual(point,nodePoint(approach,node));
        if(controlled){
          assert.ok(patches.some(p=>p.nativeNodeId===node&&p.roads.includes(String(upper))&&p.roads.includes(String(approach))),`joint ${node}`);
        }
      }
    }
    for(const anchor of group.anchors)assert.deepEqual(graphNodes.get(anchor[0]),anchor);
  });
}

import {COURT_TRANSIT} from './wuyi-transit.mjs';

const undergroundSpaces=new Set(COURT_TRANSIT.rooms.map(room=>room.id));
const undergroundMix=Object.freeze({air:.22,room:.86,road:0,crowd:0,water:0,foliage:0,rain:0});
const clamp=(value,min,max)=>Number.isFinite(value)?Math.max(min,Math.min(max,value)):min;
const smoothstep=(edge0,edge1,x)=>{
  const t=clamp((x-edge0)/Math.max(1e-6,edge1-edge0),0,1);
  return t*t*(3-2*t);
};

export function wuyiUndergroundSoundscape(position,support,options={}) {
  if(!position||typeof position!=='object'||!support||typeof support!=='object')return null;
  if(support.acoustics?.enclosure!=='interior'||typeof support.spaceId!=='string'||!undergroundSpaces.has(support.spaceId)||
    typeof position.y!=='number'||typeof support.y!=='number'||!Number.isFinite(position.y)||!Number.isFinite(support.y)||
    Math.abs(position.y-support.y)>=2)return null;
  const verticalDelta=Math.abs(position.y-support.y);
  const depthFactor=clamp(1-verticalDelta/2,0,1);
  const isPortal=support.spaceId.includes('portal');
  const opts=options&&typeof options==='object'?options:{};
  const portalProximity=typeof opts.portalProximity==='number'&&Number.isFinite(opts.portalProximity)
    ?clamp(opts.portalProximity,0,1)
    :(isPortal?.35:0);
  const enclosureStrength=clamp(depthFactor*(1-.42*portalProximity),0,1);
  const reverb=Object.freeze({
    decaySeconds:Number((.62+.83*enclosureStrength).toFixed(3)),
    enterFadeSeconds:Number((.32+.18*enclosureStrength).toFixed(3)),
    exitFadeSeconds:Number((.55+.42*enclosureStrength).toFixed(3)),
    dampingHz:Math.round(240-75*enclosureStrength),
    wetness:Number((.36+.52*enclosureStrength).toFixed(3)),
    portalProximity:Number(portalProximity.toFixed(3)),
  });
  return {profile:'wuyi-underground',weight:1,mix:undergroundMix,reverb};
}

const RAIN_SURFACE_PRESETS=Object.freeze({
  default:Object.freeze({bandpassHz:1100,bandpassQ:.55,lowpassHz:2200,foliageRustleHz:2100,foliageGainScale:1,highFreqCrispness:.5}),
  stone:Object.freeze({bandpassHz:1850,bandpassQ:.72,lowpassHz:3400,foliageRustleHz:2150,foliageGainScale:1,highFreqCrispness:.92}),
  asphalt:Object.freeze({bandpassHz:1580,bandpassQ:.65,lowpassHz:3050,foliageRustleHz:2150,foliageGainScale:1,highFreqCrispness:.78}),
  pavement:Object.freeze({bandpassHz:1680,bandpassQ:.68,lowpassHz:3200,foliageRustleHz:2150,foliageGainScale:1,highFreqCrispness:.84}),
  hard:Object.freeze({bandpassHz:1720,bandpassQ:.70,lowpassHz:3250,foliageRustleHz:2150,foliageGainScale:1,highFreqCrispness:.86}),
  wood:Object.freeze({bandpassHz:1260,bandpassQ:.82,lowpassHz:2350,foliageRustleHz:2150,foliageGainScale:1.05,highFreqCrispness:.45}),
  grass:Object.freeze({bandpassHz:1420,bandpassQ:.48,lowpassHz:2450,foliageRustleHz:2550,foliageGainScale:1.28,highFreqCrispness:.35}),
  foliage:Object.freeze({bandpassHz:1480,bandpassQ:.46,lowpassHz:2520,foliageRustleHz:2650,foliageGainScale:1.34,highFreqCrispness:.32}),
});

export function rainSurfaceProfile(input) {
  const opts=input&&typeof input==='object'?input:{};
  const {surface=null,foliageWeight=0,enclosure='outdoor'}=opts;
  const key=typeof surface==='string'&&Object.hasOwn(RAIN_SURFACE_PRESETS,surface)?surface:'default';
  const preset=RAIN_SURFACE_PRESETS[key];
  const foliage=typeof foliageWeight==='number'?clamp(foliageWeight,0,1):0;
  const interior=enclosure==='interior';
  const lowpassHz=interior?650:Math.round(preset.lowpassHz+foliage*180);
  const bandpassHz=interior?Math.round(preset.bandpassHz*.68):Math.round(preset.bandpassHz+foliage*140);
  const foliageRustleHz=interior?1600:Math.round(preset.foliageRustleHz+foliage*220);
  return Object.freeze({
    surface:key,
    bandpassHz,
    bandpassQ:preset.bandpassQ,
    lowpassHz,
    foliageRustleHz,
    foliageGainScale:Number((interior?.55:preset.foliageGainScale+foliage*.18).toFixed(3)),
    highFreqCrispness:Number((interior?.12:preset.highFreqCrispness*(1-.25*foliage)).toFixed(3)),
  });
}

const WATERFRONT_PLACE_IDS=new Set([
  'xiangjiang-waterfront','dufu-pavilion','orange-isle','gongji-tower','jiangshen-temple',
  'isle-customs','isle-entry','isle-mobil','isle-tang','isle-tip','isle-wangjiang',
]);

export function waterfrontWaveProfile(input) {
  const opts=input&&typeof input==='object'?input:{};
  const {windSpeed=0,distance=0,maxDistance=120,placeId=null}=opts;
  const safeWind=typeof windSpeed==='number'&&Number.isFinite(windSpeed)?windSpeed:0;
  const windNorm=clamp(safeWind/14,0,1);
  const safeMax=typeof maxDistance==='number'&&Number.isFinite(maxDistance)&&maxDistance>0?maxDistance:120;
  const clampedDist=typeof distance==='number'&&Number.isFinite(distance)&&distance>0?distance:0;
  const proximity=1-smoothstep(0,safeMax,clampedDist);
  const lapDepth=clamp(proximity*(.35+.65*windNorm),0,1);
  const centerHz=Math.round(760-440*lapDepth);
  const filterQ=Number((.45+.33*windNorm*proximity).toFixed(3));
  const lfoHz=Number((.18+.16*windNorm*proximity).toFixed(3));
  const gainScale=Number((.85+.35*lapDepth).toFixed(3));
  return Object.freeze({
    windNorm:Number(windNorm.toFixed(3)),
    proximity:Number(proximity.toFixed(3)),
    lapDepth:Number(lapDepth.toFixed(3)),
    centerHz,
    filterQ,
    lfoHz,
    gainScale,
    isWaterfront:typeof placeId==='string'&&WATERFRONT_PLACE_IDS.has(placeId),
  });
}

// Radii and mix levels are artistic estimates around existing public anchors.
// The keys identify assembled guides or passport stops, never coordinates.
const courtyard = {air:.41,foliage:.26,attenuation:{road:.36,crowd:.40}};
const museum = {air:.34,foliage:.20,attenuation:{road:.42,crowd:.45}};
const lane = {air:.28,crowd:.73,attenuation:{road:.55}};
const plaza = {air:.48,crowd:.75};
const river = {air:.62,water:.81,attenuation:{road:.55}};
const wetland = {air:.67,water:.74,foliage:.79,attenuation:{road:.36}};
const woodland = {air:.66,foliage:.86,attenuation:{road:.32,crowd:.38}};
const lake = {air:.61,water:.76,foliage:.52,attenuation:{road:.43}};

const rows = [
  ['hunan-museum','湖南博物院',42,courtyard,['cs-a-2025-0023'],
    '可以在湖南博物院前场退几步，看中央玻璃厅夹在石材立面之间。',
    '夜里从湖南博物院前场看，玻璃厅的暖光把入口轮廓勾出来了。'],
  ['changsha-museum','长沙博物馆',44,museum,['osm-way-466202947'],
    '从长沙博物馆前场抬头看，浅色石材一层层退开，玻璃开口嵌在中间。',
    '晚上沿长沙博物馆外围步道走，从外面还能看出退台的轮廓。'],
  ['hunan-geological-museum','湖南省地质博物馆',36,courtyard,['osm-way-492256966'],
    '从地质博物馆东侧前场看过去，两侧石墙把中央玻璃门厅衬得很清楚。',
    '夜里看过地质博物馆的门厅，可以沿前场东侧的公共步道返回。'],
  ['xie-zilong-gallery','谢子龙影像艺术馆',38,museum,['cs-prd-70f6972909'],
    '到谢子龙影像艺术馆外，可以在公共步道上找个开阔角度看展馆外形。',
    '夜里经过谢子龙影像艺术馆，沿展馆外的公共步道走就好。'],
  ['li-zijian-museum','李自健美术馆',36,{...museum,water:.33},['cs-prd-c348ba0aff'],
    '在李自健美术馆外走一走，可以从公共步道回望展馆。',
    '夜里在李自健美术馆外看看建筑轮廓，回去走来时的公共步道。'],
  ['tianxin-pavilion','天心阁',40,courtyard,['cs-a-2025-0022'],
    '在天心阁附近，可以沿台阶看城台和阁楼之间的高差。',
    '晚上在天心阁外看过城墙轮廓，下台阶时留意脚下的高差。'],
  ['chaozong-street','潮宗街',36,lane,['cs-a-2025-0251'],
    '逛潮宗街可以慢些走，回头看看街巷的宽窄变化。',
    '夜里走潮宗街，到了巷口先认一下来路，再往前逛。'],
  ['taiping-street','太平街',36,lane,['cs-prd-70eee17876'],
    '在太平街沿步行街慢慢走，到了街口可以侧身看看沿街檐线。',
    '晚上沿太平街走，经过巷口时留意路口，返回时容易找准方向。'],
  ['huangxing-square','黄兴路步行街中心广场',42,plaza,['scene:amap:B0FFHJ43SA'],
    '在黄兴路中心广场站一会儿，可以看清步行街和开敞前场怎么接起来。',
    '夜里从黄兴路中心广场沿步行街走，到了路口再辨认回程方向。'],
  ['qiatongxue-square','恰同学少年广场',32,{...plaza,water:.36},['scene:amap:B0JGBU77AI'],
    '从恰同学少年广场外沿街走近，拱形门洞和砖墙把入口围了出来。',
    '夜里从恰同学少年广场返回，可以沿拱门外的街边步道走。'],
  ['gongji-tower','拱极楼',28,river,['scene:osm:way/1382705167'],
    '到拱极楼前抬头看，几层屋檐越往上越收拢。',
    '夜里可以从拱极楼外的公共游道回望檐角，站定了再看江面。'],
  ['jiangshen-temple','江神庙',28,{...courtyard,water:.48},['scene:osm:way/1559407355'],
    '从江神庙的入口步道看，可以看到深色窗格和层叠的屋檐。',
    '晚上在江神庙外看一眼檐底的暖光，再沿庙前步道返回。'],
  ['egret-tower','洋湖白鹭塔',35,wetland,['landmark-yanghu-egret-tower','yanghu-wetland:tower-front:arrival'],
    '在白鹭塔前的公共步道上，可以隔着湖岸回望层层塔檐。',
    '夜里看过白鹭塔轮廓，沿来时的湖岸步道走，经过水边时留意脚下。'],
  ['houhu-art-park','后湖国际艺术区',35,lake,['osm-way-983563026','houhu-art-park:east-entry:arrival','houhu-art-park:lake-east:arrival'],
    '沿后湖东岸的公共步道走，可以停下来看看展厅与湖岸之间的开敞空间。',
    '后湖天黑后沿来时的湖岸步道回去，遇到靠水的岔口慢一点。'],
  ['houhu-art-centre','T当代艺术中心',30,{...museum,water:.31},['osm-way-1094105672'],
    '从T当代艺术中心的室外步道看，外侧框架衬出展厅的金属立面。',
    '入夜后看过T当代艺术中心的外框，可以沿展厅外的步道返回。'],
  ['houhu-cloud-bridge','云裳桥',24,lake,['scene:osm:way/1094105676'],
    '在云裳桥的桥端，可以沿白色侧栏看红色桥面拐了一个弯。',
    '夜里过云裳桥时留意侧栏和桥端，想看湖面就到桥端再停。'],
  ['meixi-city-island','梅溪湖城市岛',40,lake,['osm-way-1277896393'],
    '沿梅溪湖城市岛的入口步道走，看看公共前场怎样接到湖岸。',
    '夜里从城市岛返回，先认准来时的入口步道，再沿湖岸走。'],
  ['meixi-festival-star','梅溪湖节庆岛·长沙之星',34,{...lake,crowd:.52},['scene:osm:way/1350613155'],
    '在节庆岛从东侧步道望过去，可以看到长沙之星的金属构件交错在一起。',
    '入夜后看过长沙之星的轮廓，可以从东侧公共步道返回。'],
  ['meixi-festival-diamond','梅溪湖节庆岛·钻石宫',28,{...lake,air:.47},['scene:osm:way/1350613156'],
    '从钻石宫前场看过去，换个站位就能看到玻璃外壳的另一面。',
    '晚上看过钻石宫外部的折面，走前场台阶时留意脚下。'],
  ['meixi-festival-beach','梅溪湖节庆岛·白沙滩',30,{...lake,water:.89},['scene:osm:way/1350621387'],
    '从白沙滩入口走近，可以看看沙地、遮阳架和湖岸怎么连在一起。',
    '夜里在白沙滩入口望一眼湖面，回去沿公共步道走。'],
  ['meixi-ocean-park','梅溪海洋公园',38,{...plaza,water:.29},['scene:amap:B0IAFC8XTG'],
    '在梅溪海洋公园入口前场，可以看看玻璃开口和几层屋面怎么叠起来。',
    '夜里从梅溪海洋公园前场返回，沿入口连接的公共步道走就好。'],
  ['taohualing','桃花岭',40,woodland,['scene:amap:B0FFF0JR5S'],
    '到桃花岭山谷栈道，可以从架空段看步道和坡地之间的高差。',
    '夜里走桃花岭山谷栈道时留意转弯和接坡处，沿来路返回。'],
  ['botanical-north','湖南省植物园北门',30,woodland,['amap:B0FFF65RS3'],
    '从植物园北门看，园路从入口向里展开。走到岔口可以先认一下方向。',
    '晚上在植物园北门附近走，可以沿入口外的公共步道返回。'],
  ['botanical-greenhouse','天际苑科研展览温室',30,{...woodland,air:.44},['scene:osm:relation/14336137'],
    '从天际苑温室门外望过去，玻璃外壳下能看到支撑框架。',
    '入夜后在天际苑温室外看过分段屋面，再沿温室入口外的步道走。'],
  ['botanical-west','湖南省植物园西门',30,{...woodland,foliage:.91},['osm:way/1077033068'],
    '植物园西门外可以先看清公共步道和入园园路是怎么接上的。',
    '晚间经过植物园西门，沿门外公共步道返回，岔口处看清方向。'],
  ['isle-customs','海关公廨外游道',32,river,['osm-way-1025997507'],
    '从海关公廨外的公共游道可以停下来看看建筑外部。',
    '夜里经过海关公廨，沿外侧游道继续走，留意脚下。'],
  ['isle-entry','橘子洲正门外游道',32,{...river,crowd:.52},['orange-isle:entry:arrival'],
    '从橘子洲正门外的公共游道出发，可以先看看洲上步道的方向。',
    '夜里返回橘子洲正门方向时，沿来时的公共游道走。'],
  ['isle-mobil','美孚洋行外游道',32,river,['osm-way-926321428'],
    '经过美孚洋行旧址时，可以在外侧公共游道上回望建筑。',
    '夜里从美孚洋行旧址外经过，沿洲上的公共游道走就好。'],
  ['isle-tang','唐生智公馆外游道',32,{...river,foliage:.55},['osm-way-1545897821'],
    '到唐生智公馆外侧游道，可以从公共步道观察公馆外部。',
    '夜里在唐生智公馆外看一眼轮廓，接着沿公共游道走。'],
  ['isle-exhibition','长株潭都市圈展示馆外游道',32,lake,['osm-way-447781371'],
    '到长株潭都市圈展示馆附近，可以顺着馆外的公共游道继续逛。',
    '夜里经过长株潭都市圈展示馆，从馆外游道沿原路返回就好。'],
  ['isle-heritage','长沙非物质文化遗产馆外游道',32,courtyard,['osm-way-447781370'],
    '到长沙非物质文化遗产馆外，可以沿公共游道看看展馆与步道之间的空间。',
    '晚上经过非遗馆时，沿馆外公共游道走，转弯时注意来路。'],
  ['isle-tip','橘子洲头',24,river,['osm-node-3741318540'],
    '在洲头广场停一停，可以听到湘江上的风声。',
    '夜里从洲头广场返回时，沿来时的公共步道走。'],
  ['isle-wangjiang','望江亭',30,{...river,air:.71},['scene:osm:way/1546045032'],
    '到望江亭附近，可以在公共游道上找个开阔的位置看看江面。',
    '夜里从望江亭附近望过江面，沿洲上来时的游道返回。'],
  ['fengyu-garden','风雩亭石桥前',26,woodland,['osm-way-1544616076'],
    '在风雩亭石桥前，可以停下来看看园路和桥头是怎么接起来的。',
    '夜里经过风雩亭石桥前，走园路时留意路面高差。'],
  ['academy-museum','中国书院博物馆',26,courtyard,['osm-way-321958795'],
    '到中国书院博物馆连桥前，可以在园林步道上看看连桥的方向。',
    '夜里从书院博物馆连桥前返回，沿来时的园路走。'],
  ['lushan-temple','麓山寺',32,woodland,['cs-prd-7b295601e3'],
    '沿麓山寺东侧游道走，可以停下来看看山道和林木之间的层次。',
    '入夜后走麓山寺东侧游道，沿来路慢慢下山，留意路面起伏。'],
  ['yanghu-wetland','洋湖湿地',32,wetland,['cs-a-2025-0068','yanghu-wetland:south:arrival','yanghu-wetland:west:arrival'],
    '在洋湖湿地沿公共园路慢走，看看湖岸的草木和开阔水面。',
    '入夜后沿洋湖来时的园路走，靠近湖岸时留意路沿。'],
  ['yanghu-east-bridge','洋湖东侧湖岸步桥',22,{...wetland,water:.87},['yanghu-wetland:east-bridge:arrival'],
    '在洋湖东侧步桥上，可以顺着湖岸看水面与园路的走向。',
    '夜里过洋湖东侧步桥，先走到桥头再停下来看看水面。'],
  ['yanghu-lake-bridge','洋湖东北侧湖岸步桥',22,{...wetland,air:.75},['yanghu-wetland:lake-bridge:arrival'],
    '到洋湖东北侧步桥，可以回望步桥两端的湖岸园路。',
    '夜里从洋湖东北侧步桥回园路，走到桥头时留意转向。'],
  ['jia-yi-residence','贾谊故居',28,courtyard,['cs-prd-94383b3f5e'],
    '逛到贾谊故居外，可以从街边看看入口与老街的关系。',
    '夜里经过贾谊故居时，沿故居外的老街继续走。'],
  ['pozi-street','坡子街',30,lane,['cs-prd-713a4d0628'],
    '到坡子街可以顺着街边走，到了交叉口停一下，看看街巷朝哪边延伸。',
    '入夜后在坡子街逛，留意巷口和过街位置，回去时容易辨路。'],
  ['duzheng-street','都正街',30,{...lane,crowd:.56},['cs-prd-738ac9ea06'],
    '走都正街可以放慢脚步，从巷口看街道和两侧建筑怎么围出空间。',
    '晚上在都正街散步，可以沿来时的街巷回到路口。'],
  ['shipping-office','航务局旧址',29,{...courtyard,water:.36},['osm-way-1527129546'],
    '经过航务局旧址时，可以从街边退几步看看建筑外形。',
    '夜里在航务局旧址外看过建筑轮廓，再沿街边步道走。'],
  ['xiangjiang-waterfront','湘江风光带',38,river,['osm-way-547357069'],
    '走到湘江风光带，可以在公共步道边停一会儿，望望对岸。',
    '夜里在湘江风光带看看江面上的倒影，回去沿岸边步道走。'],
];

export const LOCAL_PLACES = new Map(rows.map(([id,label,radius,beds,,day,night]) =>
  [id,{label,radius,beds,day,night}]));
export const LOCAL_PLACE_SOURCES = new Map(rows.flatMap(([id,,,,sources]) =>
  sources.map(source => [source,id])));

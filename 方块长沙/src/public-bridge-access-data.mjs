// Positions were interpreted from the referenced aerial/ground photographs;
// they are approximate world metres, not surveyed source-map ways.
export const PUBLIC_BRIDGE_ACCESSES=[
 {id:'bayi-furong-north',name:'八一桥北侧梯道',objectId:'osm:way/184968119',hostRoad:'184968119',
  ground:{x:-1954.4,z:-218},deck:{x:-1954.4,z:-194},width:2.4,flights:3,hedge:true,
  source:'https://www.icswb.com/h/160/20240828/886533.html',estimated:true},
 {id:'bayi-furong-south',name:'八一桥南侧梯道',objectId:'osm:way/256126454',hostRoad:'256126454',
  ground:{x:-1957,z:-158},deck:{x:-1954.4,z:-178},width:2.4,flights:3,hedge:true,
  source:'https://www.icswb.com/h/160/20240828/886533.html',estimated:true}
];

// 2025 oblique aerial and close-ups establish the south open-well spiral and
// a north access. These are reconstruction controls in game metres, NOT GPS,
// surveyed mouths, floor counts for the north stair, or as-built dimensions.
// Both turn profiles (including landing heights) are fitted to the existing
// R164 sidewalk caps and the island's current ground/road elevations.
const orangeSource='https://www.icswb.com/h/151/20250430/924369.html';
export const ORANGE_BRIDGE_ACCESSES=[
 {id:'orange-island-south',name:'橘子洲大桥南侧旋梯',owner:'-5_0',hostRoad:'52072501',groundRoad:'1353595012',
  mouthX:-4268,groundHint:[-4268,105],turns:4,radius:2.25,width:2.2,landingLength:.85,linkLength:5,
  source:orangeSource,constructionSource:'https://epaper.icswb.com/h/100046/20250412/921325.html',estimated:true,independentMeasurement:false},
 {id:'orange-island-north',name:'橘子洲大桥北侧下洲梯道',owner:'-5_0',hostRoad:'52072535',groundRoad:'184970413',
  mouthX:-4274,groundHint:[-4285,69],groundVia:[[-4278,62.8],[-4274,63.5]],turns:4,radius:2.25,width:2.2,landingLength:.85,linkLength:5,
  source:orangeSource,estimated:true,independentMeasurement:false}
];

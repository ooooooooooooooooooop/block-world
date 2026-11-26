// Structural type, counts, span inventory and m are published by the designer.
// No per-span setting-out/survey is available. Order (large spans west first),
// abutment insets, fit to OSM length, rise, ribs, spandrels and piers are ALL
// reconstruction estimates, not measured positions/dimensions or invented GPS.
export const ARCH_BRIDGES=Object.freeze([{
 id:'orange-main-r168',hostRoad:'52072501',deckRoads:['52072501','52072535'],
 source:'https://www.hnjtsjy.com/2023/syjcyyh_0730/181.html',
 estimated:true,independentMeasurement:false,
 basis:'Published 17 main spans (8×76m + 9×50m), m=2.24; assumed west-to-east order and uniform fit to existing OSM station range. All setting-out, rise and section sizes estimated; no survey claim.',
 scope:'17 main spans only. Four eastern approach arches (18+20+23+27m, m=3.5) deferred pending approach binding; existing approach decks unchanged.',
 spans:[...Array(8).fill(76),...Array(9).fill(50)],coefficient:2.24,
 startInset:90,endInset:100,centreOffset:-3.4,
 ribOffsets:[-7,-3.5,0,3.5,7],ribWidth:.48,ribDepth:.65,
 riseRatio:.105,crownDrop:.45,spandrelCount:6,spandrelDepth:.3,
 transverseDepth:.22,pierWidth:16,pierLegOffset:2.5,pierLegWidth:1.4,pierCapDepth:.45,pierDepth:2.2,pierFootDepth:1,
 // Estimated station adjustments are filled only from clearance checks against
 // current source roads/public polygons, never described as real pier centres.
 stationAdjustments:{7:-16,16:-18},
 // Local spring depth limits preserve the existing island ramp and east
 // cycleway airspace. These are clearance-led model estimates, NOT historic
 // as-built arch rises. Refine when reliable individual span drawings exist.
 supportRiseLimits:{5:2,6:2,7:2,8:2,16:.6,17:.3},
 pierLegOffsets:{7:[2.5,6]},sampleMetres:2
}]);

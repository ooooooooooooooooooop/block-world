// Structural type, counts, span inventory and m are published by the designer.
// No per-span setting-out/survey is available. Order (large spans west first),
// abutment insets, fit to OSM length, rise, ribs, spandrels and piers are ALL
// reconstruction estimates, not measured positions/dimensions or invented GPS.
const main={
 id:'orange-main-r168',hostRoad:'52072501',deckRoads:['52072501','52072535'],
 source:'https://www.hnjtsjy.com/2023/syjcyyh_0730/181.html',
 estimated:true,independentMeasurement:false,
 basis:'Published 17 main spans (8×76m + 9×50m), m=2.24; assumed west-to-east order and uniform fit to existing OSM station range. All setting-out, rise and section sizes estimated; no survey claim.',
 scope:'17 main spans and 18 bents, including the shared eastern bent at the R170 approach joint.',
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
 // One shared taper at the east joint, beginning on the main span so the
 // rising cycleway is outside both sections' reconstruction envelope.
 sectionTaper:{startFromEnd:104,length:4,scale:.65,shift:-1.1},
 pierLegOffsets:{7:[2.5,6]},sampleMetres:2,
 nightProgram:Object.freeze({era:'historic',kelvin:2900,rhythm:'warm-breath',lampHex:0xffd79a,archWashHex:0xffbf75,waterGlowHex:0xffa448,provenance:'authored-local'})
};

export const ARCH_BRIDGES=Object.freeze([main,{
 ...main,id:'orange-east-r170',
 basis:'R164 designer inspection publishes four eastern arches (18+20+23+27m), m=3.5. Model span order and scaled stationing on the same OSM way, bent positions, rise, rib/vault and pier sections, and clearance envelope are reconstruction estimates, not surveyed data.',
 scope:'Four fitted spans from the shared R168 bent to the open strip between Xiangjiang Middle Road and the service road. The source deck continues across the public park to its existing eastern junction.',
 spans:[18,20,23,27],coefficient:3.5,transverseCoefficient:main.coefficient,startInset:0,sharedStartEndInset:main.endInset,endInset:49.8,
 // Limit the new ground supports to gaps in the source road corridor, clear
 // of the park polygon. The nominal span inventory does not set model piers.
 stationAdjustments:{1:-.2,2:-1,3:1.4},supportRiseLimits:{0:main.supportRiseLimits[17],1:.45,2:.55,3:.7,4:.45},
 pierDepth:1.1,pierLegOffsets:{1:[-.5,4],2:[-.5,4]},sampleMetres:1,
 clearanceBasis:'Labelled model envelope: R168-style exact solids checked against current road bands, public standing surfaces and the existing topology-clearance catalogue; no regulatory or surveyed clearance claim.',
 nightProgram:Object.freeze({era:'historic',kelvin:2900,rhythm:'warm-breath',lampHex:0xffd79a,archWashHex:0xffbf75,waterGlowHex:0xffa448,provenance:'authored-local'})
}]);

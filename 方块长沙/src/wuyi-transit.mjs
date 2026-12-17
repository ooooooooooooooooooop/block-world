import {COURT_PORTALS,COURT_PORTAL_PROFILE,courtPortalOutline} from './wuyi-place.mjs';
import {passageCorridor,passageArchLayout} from './passage-network.mjs';
// Site facts keep their identity; doorway, room and main-arch path consume the
// same evaluated dimensions instead of a second copy of each source estimate.
export function createCourtTransit(portals,{stationWidth=COURT_PORTAL_PROFILE.width,stationClearHeight=3.05}={}){
const c=portals.find(p=>p.id==='6C'),d=portals.find(p=>p.id==='6D');
if(!c||!d||![stationWidth,stationClearHeight,c.width,c.clearHeight,d.width,d.clearHeight].every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Invalid court transit dimensions');
const frame=p=>passageArchLayout({width:Math.min(p.width,stationWidth),clearHeight:Math.min(p.clearHeight,stationClearHeight),mainSide:p.archMainSide,profile:p.archProfile}),cf=frame(c),df=frame(d),cm=cf.arches[0].centre,dm=df.arches[0].centre;
const stationC=[c.x-.3,c.z],stationD=[d.x,d.z],stationPath=[stationC,[c.x-3.8,c.z],[c.x-3.8,d.z+6],[d.x,d.z+6],stationD];
const commercialPath=d.approachPath;
const source='https://hunan.voc.com.cn/news/201804/25853372.html';
return{id:'wuyi-station-ne-public',datumPortal:'6C',source,dimensionsEstimated:true,positionAccuracyProven:false,
 basis:'2018 sourced 6C/6D topology; 2020 issuer G2 southern-interface identity; 2025 photographed non-fare boundaries. Local corridor/hall outlines and heights reconstructed, not a surveyed station.',
 rooms:[{id:'wuyi-portal-6C',objectId:'site:wuyi-sunken-commercial',objectName:'五一广场下沉商业',sourceFloor:'G2',portalId:'6C',level:'商业G2 · 6C门厅',polygon:courtPortalOutline(c),clearHeight:c.clearHeight,openTo:['lower-court'],source:c.source},
  {id:'wuyi-station-ne',objectId:'site:wuyi-square-station',objectName:'五一广场站公共连接',sourceFloor:'B1',level:'站厅B1 · 东北接点',polygon:passageCorridor(stationPath,stationWidth),clearHeight:stationClearHeight,source},
  {id:'wuyi-portal-6D',objectId:'site:wuyi-sunken-commercial',objectName:'五一广场下沉商业',sourceFloor:'G2',portalId:'6D',level:'商业G2 · 6D门厅',polygon:courtPortalOutline(d),clearHeight:d.clearHeight,openTo:['lower-court'],source:d.source}],
 ports:[{id:'6C:commercial',room:'wuyi-portal-6C',external:true,a:[c.connectorEndX,c.joinZ-c.width/2],b:[c.connectorEndX,c.joinZ+c.width/2]},
  {id:'6C:foyer',room:'wuyi-portal-6C',a:[stationC[0],c.z-cf.width/2],b:[stationC[0],c.z+cf.width/2]},
  {id:'6C:hall',room:'wuyi-station-ne',a:[stationC[0],c.z-cf.width/2],b:[stationC[0],c.z+cf.width/2]},
  {id:'6D:hall',room:'wuyi-station-ne',a:[d.x-df.width/2,d.z],b:[d.x+df.width/2,d.z]},
  {id:'6D:foyer',room:'wuyi-portal-6D',a:[d.x-df.width/2,d.z],b:[d.x+df.width/2,d.z]}],
 links:[['6C:foyer','6C:hall'],['6D:hall','6D:foyer']],
 paths:[{id:'wuyi-station-ne-public',objectId:'site:wuyi-square-station',spaceId:'wuyi-station-ne',sourceFloor:'B1',width:1.6,points:[[c.x+1.4,c.z],[c.x+1.4,c.z+cm],[stationC[0],c.z+cm],[c.x-3.8,c.z+cm],...stationPath.slice(2,-1),[d.x+dm,d.z+3],[d.x+dm,d.z]],joins:[{id:'6C:hall-contact',pointIndex:0,targetRecord:'wuyi-6C-reconstructed-foyer',maxDistance:.2}]},
  {id:'wuyi-6D-reconstructed-foyer',objectId:'site:wuyi-sunken-commercial',spaceId:'wuyi-portal-6D',sourceFloor:'G2',width:1.6,points:[[d.x+dm,d.z],[d.x+dm,commercialPath[1][1]],...commercialPath.slice(2)],joins:[{id:'6D:hall-contact',pointIndex:0,targetRecord:'wuyi-station-ne-public',maxDistance:.2},{id:'6D:lower-court',pointIndex:4,targetRecord:'wuyi-sunken-commercial',maxDistance:9}]}]};
}
export const COURT_TRANSIT=createCourtTransit(COURT_PORTALS);

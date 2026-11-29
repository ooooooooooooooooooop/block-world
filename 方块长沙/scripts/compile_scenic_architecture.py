"""Compile source regions, public sections and exterior families; never edit raw data."""
from pathlib import Path
import sys,json,math,hashlib,statistics
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.python-deps'));sys.path.insert(0,str(ROOT/'scripts'))
from shapely.geometry import Polygon,LineString,Point,box
from shapely.ops import transform,unary_union,polylabel,substring,nearest_points
from shapely import set_precision,constrained_delaunay_triangles
from building_assets import sample_grid_ground

OUT=ROOT/'build/reports/scenic-expansion-r117';OUT.mkdir(parents=True,exist_ok=True)
chunks={};claims={};used={}
def chunk(ix,iz):
 key=f'{ix}_{iz}'
 if key not in chunks:chunks[key]=json.loads((ROOT/f'data/chunks/{key}.json').read_text(encoding='utf-8'))
 return chunks[key]
for ix,iz in [(-7,1),(-7,0),(-7,2),(-8,1),(-5,-1),(-4,-1),(-5,0),(-5,2)]:
 for b in chunk(ix,iz)['buildings']:
  k=b['assetSource']['key'];canonical=b.get('sourceFootprint',b);p=Polygon(canonical['polygon'],canonical.get('holes',[]))
  if k not in claims or p.area>claims[k][0].area:claims[k]=(p,b)
def ground(x,z):
 ix,iz=math.floor(x/1024),math.floor(z/1024);t=chunk(ix,iz)['terrain'];h=t['heights']
 return sample_grid_ground(x,z,t['size'],t['resolution'],lambda tx,tz,a,b:chunk(tx,tz)['terrain']['heights'][b*t['resolution']+a])
def polygons(p):return [] if p.is_empty else [p] if p.geom_type=='Polygon' else [q for g in getattr(p,'geoms',[]) for q in polygons(g)]
def region(p):return {'polygon':[[round(x,6),round(z,6)] for x,z in p.exterior.coords], 'holes':[[[round(x,6),round(z,6)] for x,z in h.coords] for h in p.interiors]}
def regions(p):return [region(q) for q in polygons(p) if q.area>.005]
def frame(p):
 pts=list(p.exterior.coords);a,b=max(zip(pts,pts[1:]),key=lambda ab:math.dist(*ab));angle=math.atan2(b[1]-a[1],b[0]-a[0]);angle=(angle+math.pi/4)%(math.pi/2)-math.pi/4
 c,s=math.cos(angle),math.sin(angle);centre=p.centroid.coords[0]
 return {'centre':list(centre),'u':[c,s],'v':[-s,c]}
def stair_clearance_region(stair,before=0,after=0,side=0):
 # One metre connector owns its flight width and all dependent floor recesses.
 a,b=stair['from']['point'],stair['to']['point'];length=math.dist(a,b)
 if length<=0 or stair['width']<=0:raise ValueError('Invalid stair clearance')
 tx,tz=(b[0]-a[0])/length,(b[1]-a[1])/length;nx,nz=-tz,tx;half=stair['width']/2+side
 return Polygon([(a[0]+tx*t+nx*w,a[1]+tz*t+nz*w)for t,w in [(-before,-half),(-before,half),(length+after,half),(length+after,-half)]])

def local(p,f):return transform(lambda x,z:((x-f['centre'][0])*f['u'][0]+(z-f['centre'][1])*f['u'][1],(x-f['centre'][0])*f['v'][0]+(z-f['centre'][1])*f['v'][1]),p)
def world(p,f):return transform(lambda u,v:(f['centre'][0]+u*f['u'][0]+v*f['v'][0],f['centre'][1]+u*f['u'][1]+v*f['v'][1]),p)
def worldpoint(f,u,v):return [f['centre'][0]+u*f['u'][0]+v*f['v'][0],f['centre'][1]+u*f['u'][1]+v*f['v'][1]]
def source(k):
 p,b=claims[k];used[k]={**({'polygon':region(p)}if p.geom_type=='Polygon'else{'regions':regions(p)}),'height':b['height'],'provenance':b['heightProvenance']};return p,b
def datum(p):return statistics.median(ground(x,z) for x,z in p.exterior.coords)
PALETTE={'academy':{'roof':0x535e59,'wood':0x523d2f,'wall':0xdedcd0,'stone':0xc7c5b8,'dark':0x2c3330},'gongji':{'roof':0x555d58,'wood':0x584536,'wall':0xdad8cc,'stone':0xc7c5b8,'dark':0x293533},'mobil':{'roof':0x9e4f3c,'wood':0xc4a08d,'wall':0xaa7062,'stone':0xd3c8b7,'dark':0x303d3a},'tang':{'roof':0x5a635e,'wood':0xbba68b,'wall':0xd8d2ba,'stone':0xa9a99f,'dark':0x35403d},'eye':{'roof':0xbac0b7,'wood':0xd9d8cb,'wall':0xe5e1d2,'stone':0xc3c4ba,'dark':0x364b4b}}
sites=[]
def make(id,name,key,poi_id,source_url,photo,palette='academy',base=None):
 p,b=source(key);f=frame(p);base=datum(p)+.18 if base is None else base
 site={'id':id,'name':name,'objectId':'osm:'+key,'poiId':poi_id,'sourceKeys':[key],'source':source_url,'photo':photo,'frame':f,'sourceRegion':region(p),'baseY':round(base,6),'owner':f'{math.floor(p.centroid.x/1024)}_{math.floor(p.centroid.y/1024)}','shape':'source-compound','palette':PALETTE[palette],'floors':[],'shells':[],'columns':[],'windows':[],'roofs':[],'stairs':[],'paths':[],'signs':[],'extras':[],'claims':{'rawSourceHeight':b['height'],'heightProvenance':b['heightProvenance'],'decision':'Original source region retained, including holes; exterior form and dimensions are attributed photo estimates unless an explicit text claim is attached.'}}
 # Appearance is an instance parameter; changing a new street must not mutate
 # the shared family dictionary already referenced by another place.
 site['palette']=dict(site['palette'])
 sites.append(site);return site,p
def floor(site,p,y,label,level=None):
 level=level or 'floor-'+str(len(site['floors']));rs=regions(p);bottom=min([y-.3]+[ground(x,z)-.2 for r in rs for x,z in r['polygon']]);site['floors'].append({'id':level,'label':label,'y':round(y,6),'bottom':round(bottom,6),'regions':rs});return level
def roof(site,p,lo,hi,role='roof'):
 for part in polygons(p):
  if part.area<.01:continue
  pole=polylabel(part,tolerance=.15);span=max(.2,pole.distance(part.boundary));site['roofs'].append({'region':region(part),'from':round(lo,6),'to':round(hi,6),'halfSpan':round(span,5),'role':role})
def shell(site,p,lo,hi,role='wall',openings=None,column_radius=.22,wall_openings=None):
 if p.is_empty:return
 inset=p.buffer(-2.35,join_style=2)
 if openings is not None:inset=inset.difference(openings)
 walls=inset.difference(inset.buffer(-.20,join_style=2))
 if wall_openings is not None:walls=walls.difference(wall_openings)
 if not walls.is_empty:site['shells'].append({'regions':regions(walls),'from':round(lo,6),'to':round(hi,6),'role':role})
 for part in polygons(inset):
  ps=list(part.exterior.coords)
  for a,b in zip(ps,ps[1:]):
   length=math.dist(a,b)
   if length<2.2:continue
   tx,tz=(b[0]-a[0])/length,(b[1]-a[1])/length;n=max(1,math.floor(length/3.2))
   for j in range(n):
    mid=(j+.5)*length/n;site['windows'].append({'point':[a[0]+tx*mid,a[1]+tz*mid],'axis':[tx,tz],'width':min(2.1,length/n*.62),'from':lo+1,'to':min(hi-.35,lo+2.85)})
 # Outer porch posts share one body clearance with the floor and openings.
 posts=p.buffer(-.45,join_style=2)
 for part in polygons(posts):
  for ring in [part.exterior,*part.interiors]:
   ps=list(ring.coords)
   for a,b in zip(ps,ps[1:]):
    length=math.dist(a,b);n=max(1,math.ceil(length/3.4))
    for j in range(n):
     q=Point(a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n)
     if any(o is not None and o.buffer(.70).covers(q)for o in [openings,wall_openings]):continue
     if any(math.dist(c['point'],q.coords[0])<.5 and abs(c['from']-lo)<.01 for c in site['columns']):continue
     site['columns'].append({'point':list(q.coords[0]),'from':round(lo,6),'to':round(hi,6),'radius':column_radius})
def tiers(site,p,heights,openings=None,porch=True,balcony_bands=False):
 for i,(bottom,eave,top,inset) in enumerate(heights):
  body=p.buffer(-inset,join_style=2)
  if porch:shell(site,body,site['baseY']+bottom,site['baseY']+eave,openings=openings if i==0 else None)
  else:
   w=body.difference(body.buffer(-.22,join_style=2));site['shells'].append({'regions':regions(w),'from':site['baseY']+bottom,'to':site['baseY']+eave,'role':'wall'})
  if balcony_bands and i<len(heights)-1:
   y=site['baseY']+heights[i+1][0]-.05;roof(site,body.buffer(.45,join_style=2),y,y,'stone')
  else:roof(site,body.buffer(.45,join_style=2),site['baseY']+eave,site['baseY']+top)
  if i>0:site['shells'].append({'regions':regions(body),'from':site['baseY']+bottom-.18,'to':site['baseY']+bottom,'role':'stone'})

OFFICIAL='https://ylsy.hnu.edu.cn/info/1011/9009.htm';AERIAL='https://arch.hnu.edu.cn/info/1291/3434.htm'
academy,p=make('academy-axis','岳麓书院','relation/21144307','cs-prd-4612f9c845',OFFICIAL,AERIAL)
academy['objectId']='osm:way/272516791';f=academy['frame'];lp=local(p,f);axis_points=[[-6254.085,1801.916],[-6387.181,1774.701]];axis_v=sum(local(Point(*q),f).y for q in axis_points)/2
line=LineString([(-500,axis_v),(500,axis_v)]);courts=[]
for h in lp.interiors:
 hp=Polygon(h);cut=line.intersection(hp)
 if not cut.is_empty and cut.length>4:courts.append((hp.bounds[0],hp.bounds[2],hp))
courts.sort();assert len(courts)==4,('Expected four axial courts in the six-hole source',courts)
court_levels=[]
for i,(lo,hi,hp) in enumerate(courts):
 wp=world(hp,f);y=datum(wp)+.18;court_levels.append({'lo':lo,'hi':hi,'polygon':wp,'y':y,'label':['御书楼前庭','讲堂后庭','二进庭院','前庭'][i]})
# Each courtyard and its adjacent wings has one derived datum. Changes occur at
# real gate/hall intervals, never by flattening the complete 120m compound.
minu,minv,maxu,maxv=lp.bounds;seams=[(courts[i][1]+courts[i+1][0])/2 for i in range(3)];bounds=[minu,*seams,maxu]
base=min(c['y'] for c in court_levels);academy['baseY']=round(base,6);axis_open=world(box(minu-8,axis_v-1.65,maxu+8,axis_v+1.65),f)
gate_gaps=[(courts[i][1],courts[i+1][0]) for i in range(3)]+[(courts[-1][1],maxu)]
# The official five-bay second gate has three openings, unlike the other
# axial thresholds. Keep the side door claims on this actual gate band.
second_gate=gate_gaps[2]
for offset in [-4.8,4.8]:axis_open=axis_open.union(world(box(second_gate[0]-.3,axis_v+offset-1.3,second_gate[1]+.3,axis_v+offset+1.3),f))
academy['claims']['secondGate']={'openings':3,'sideOpeningWidthEstimated':2.6,'source':OFFICIAL}
transitions=[]
for i in range(3):
 a,b=court_levels[i],court_levels[i+1];mid=seams[i];rise=abs(b['y']-a['y']);length=max(3.2,1.2+math.ceil(rise/.16)*.29)
 assert length<min(a['hi']-a['lo'],b['hi']-b['lo'])+10,('Review excessive academy DEM stair',i,rise,length)
 cut=world(box(mid-length/2-.02,axis_v-1.85,mid+length/2+.02,axis_v+1.85),f)
 transitions.append({'index':i,'length':length,'cut':cut,'a':(mid-length/2,a),'b':(mid+length/2,b)})
for i,c in enumerate(court_levels):
 zone=lp.intersection(box(bounds[i],minv-1,bounds[i+1],maxv+1));wp=world(zone,f);floor_zone=wp.union(c['polygon'])
 for t in transitions:floor_zone=floor_zone.difference(t['cut'])
 c['level']=floor(academy,floor_zone,c['y'],c['label'])
 for part in polygons(wp):
  shell(academy,part,c['y'],c['y']+4.4,openings=axis_open)
  roof(academy,part.buffer(.35,join_style=2),c['y']+4.4,c['y']+7.1)
for t in transitions:
 a,b=t['a'],t['b'];pa=worldpoint(f,a[0],axis_v);pb=worldpoint(f,b[0],axis_v)
 if abs(a[1]['y']-b[1]['y'])<.05:
  floor(academy,t['cut'],max(a[1]['y'],b[1]['y']),'门厅',a[1]['level']+'-threshold');continue
 endpoints=[{'point':pa,'level':a[1]['level']},{'point':pb,'level':b[1]['level']}]
 if a[1]['y']>b[1]['y']:endpoints.reverse()
 academy['stairs'].append({'id':'axis-steps-'+str(t['index']),'from':endpoints[0],'to':endpoints[1],'width':3.3,'landingLength':.6,'maxRiser':.16})
path_points=[]
for i,c in enumerate(court_levels):
 for u in [(c['lo']+c['hi'])/2]:path_points.append({'point':worldpoint(f,u,axis_v),'level':c['level']})
for t in transitions:
 for u,c in [t['a'],t['b']]:path_points.append({'point':worldpoint(f,u,axis_v),'level':c['level']})
path_points.sort(key=lambda v:local(Point(*v['point']),f).x,reverse=True)
entrance=worldpoint(f,maxu+4,axis_v);gate=worldpoint(f,maxu-1.15,axis_v)
academy['paths']=[{'id':'axis-tour','role':'entrance','width':3.1,'points':[{'point':worldpoint(f,maxu+6.2,axis_v),'outdoor':True},{'point':entrance,'outdoor':True},{'point':worldpoint(f,maxu-.01,axis_v),'level':court_levels[-1]['level']},{'point':gate,'level':court_levels[-1]['level']},*path_points]}]
academy['signs']=[{'text':'岳麓书院','point':worldpoint(f,maxu+.22,axis_v),'y':court_levels[-1]['y']+3.25,'axis':f['v'],'normal':f['u'],'width':3.6}, {'text':'名山坛席','point':worldpoint(f,(gate_gaps[2][0]+gate_gaps[2][1])/2+1,axis_v),'y':court_levels[2]['y']+3.25,'axis':f['v'],'normal':f['u'],'width':3.6}]
academy['sourceCourtyardCount']=len(p.interiors);academy['claims']['lectureHall']={'height':9.47,'source':OFFICIAL,'basis':'Official total height claim; the lecture zone is identified from source court sequence and annotated field-trip aerial.'}
# The lecture band's upper cap is raised to the official total at the correct
# central gap, while retained wing roofs remain lower and independently clipped.
lecture_gap=gate_gaps[1];lecture=world(lp.intersection(box(lecture_gap[0]-.05,minv,lecture_gap[1]+.05,maxv)),f)
wing_roofs=academy['roofs'];academy['roofs']=[]
for r in wing_roofs:
 remaining=Polygon(r['region']['polygon'],r['region']['holes']).difference(lecture)
 roof(academy,remaining,r['from'],r['to'])
roof(academy,lecture.buffer(.35,join_style=2),max(c['y'] for c in court_levels[1:3])+5.25,max(c['y'] for c in court_levels[1:3])+9.47)
# A connecting gate is one roof span. Splitting its roof at the midpoint of
# two DEM levels lowered half of it into the ascending actor's headspace.
# Bind the complete span to its upper landing, preserving the source holes.
for gi in [0,2]:
 gap=gate_gaps[gi];gate_region=world(lp.intersection(box(gap[0]-.05,minv,gap[1]+.05,maxv)),f).buffer(.35,join_style=2);old=academy['roofs'];academy['roofs']=[]
 for r in old:roof(academy,Polygon(r['region']['polygon'],r['region']['holes']).difference(gate_region),r['from'],r['to'])
 gate_y=max(court_levels[gi]['y'],court_levels[gi+1]['y']);roof(academy,gate_region,gate_y+4.4,gate_y+7.1)
academy['claims']['gateRoofDatum']={'rule':'One gate span follows the upper adjacent courtyard datum; source DEM levels and exterior band heights remain estimates','clearanceBasis':'Shared full-height actor and complete rising flight; no mid-gate half-roof datum'}

for id,name,key,poi,heights,palette,photo in [
 ('academy-library','御书楼','way/1544638586','osm-way-1544638586',[(0,4.0,6.3,0),(5.1,8.3,10.6,.4),(9.2,12.5,15.6,.9)],'academy','https://news.hnu.edu.cn/info/1027/12765.htm'),
 ('academy-dacheng','大成殿','way/1544638594','osm-way-1544638594',[(0,4.8,6.9,0),(6.0,8.0,10.7,1.8)],'academy',AERIAL),
 ('academy-hexi','赫曦台','way/1544616077','osm-way-1544616077',[(0,4.6,7.3,0)],'academy','https://hk.trip.com/travel-guide/attraction/changsha/hexi-pavilion-77613/'),
 ('isle-gongji','拱极楼','way/1382705167','scene:osm:way/1382705167',[(0,5.4,8.1,0),(7.0,11.3,14.3,.8),(13.2,17.7,20.5,1.5),(19.4,24.0,28.4,2.3)],'gongji','https://commons.wikimedia.org/wiki/File:%E6%8B%B1%E6%9E%81%E6%A5%BC.jpg'),
 ('isle-jiangshen','江神庙','way/1559407355','scene:osm:way/1559407355',[(0,4.4,7.2,0)],'gongji','https://www.icswb.com/h/100046/20260219/966843.html'),
 ('isle-mobil','美孚洋行旧址','way/926321428','osm-way-926321428',[(0,3.3,4.1,0),(3.8,7.0,10.6,0)],'mobil','https://www.hunantoday.cn/news/xhn/202010/14540456.html'),
 ('isle-tang','唐生智公馆旧址','way/1545897821','osm-way-1545897821',[(0,3.2,3.8,0),(3.6,6.8,8.4,0)],'tang','https://zrzyt.hunan.gov.cn/zrzyt/xxgk/gzdt/mtgz/201401/t20140107_4409128.html'),
 ('isle-customs','原长沙海关公廨','way/1025997507','osm-way-1025997507',[(0,3.5,4.1,0),(3.9,7.4,10.0,0)],'tang','https://www.hunan.gov.cn/hnszf/c101474/202108/t20210827_20403826.html')]:
 base_override=court_levels[0]['y'] if id=='academy-library' else None
 if id=='academy-hexi':base_override=datum(claims[key][0])+1.3
 s,q=make(id,name,key,poi,OFFICIAL if id.startswith('academy') else photo,photo,palette,base_override)
 if id=='academy-dacheng':s['palette']={**s['palette'],'roof':0xbda050,'wood':0x88463b}
 floor(s,q,s['baseY'],'廊下','public-floor')
 if id=='academy-hexi':
  # Author front photo + HNU aerial: one open raised stage, a higher central
  # roof and low flanks, with a central stone guard and two flanking entries.
  sf=s['frame'];lq=local(q,sf);a,b,c,d=lq.bounds;mid=(b+d)/2;stage_open=world(box(a-1,mid-4.4,c+1,mid+4.4),sf)
  shell(s,q,s['baseY'],s['baseY']+4.6,openings=stage_open)
  for p0,p1,low,high in [(b,mid-2.8,3.7,5.1),(mid-2.8,mid+2.8,4.6,7.3),(mid+2.8,d,3.7,5.1)]:roof(s,world(lq.intersection(box(a-1,p0,c+1,p1)),sf).buffer(.3,join_style=2),s['baseY']+low,s['baseY']+high)
  guard=world(box(c-.35,mid-3.55,c-.12,mid+3.55),sf);s['shells'].append({'regions':regions(guard),'from':s['baseY'],'to':s['baseY']+.85,'role':'stone'})
  s['signs']=[{'text':'赫曦台','point':worldpoint(sf,c+.15,mid),'y':s['baseY']+4.0,'axis':sf['v'],'normal':sf['u'],'width':2.1}]
  s['claims']['form']={'basis':'Open stage and two side stairs visible in the attributed front photo, cross roof visible in the HNU aerial','frontPhoto':'https://ak-d.tripcdn.com/images/100d1f000001gotso2B89.jpg','aerial': 'https://news.hnu.edu.cn/info/1027/12765.htm','dimensionsEstimated':True}
 else:tiers(s,q,heights,balcony_bands=id in ['isle-mobil','isle-tang','isle-customs'])
 s['heightMeters']=heights[-1][2]
 if id=='isle-gongji':s['claims']['alternatives']=[{'height':12,'basis':'OSM four levels with default3m multiplier'},{'height':31,'source':'https://hunan.ifeng.com/c/8u46bJ4XuCo'}];s['claims']['decision']+=' Adopt28.4m above plinth as an editable four-eave photo calibration; published31m scope and raw12m remain separate.'
 if id=='isle-tang':
  # Keep the official flat-main / pitched-wing distinction on the actual L
  # outline. The large re-entrant source corner separates the two volumes.
  sf=s['frame'];lq=local(q,sf);ps=list(lq.exterior.coords)[:-1];sense=1 if lq.exterior.is_ccw else -1
  reentrant=[b for i,b in enumerate(ps) if ((b[0]-ps[i-1][0])*(ps[(i+1)%len(ps)][1]-b[1])-(b[1]-ps[i-1][1])*(ps[(i+1)%len(ps)][0]-b[0]))*sense<-.01]
  notch=max(reentrant,key=lambda p:p[1]);u0,v0,u1,v1=lq.bounds;main=world(lq.intersection(box(notch[0],v0-1,u1+1,v1+1)),sf);wing=q.difference(main)
  s['roofs']=[r for r in s['roofs'] if r['role']=='stone'];roof(s,main.buffer(.25,join_style=2),s['baseY']+7.05,s['baseY']+7.05,'stone');roof(s,wing.buffer(.4,join_style=2),s['baseY']+6.8,s['baseY']+9.1)
  centre=worldpoint(sf,5,-1);s['extras'].append({'kind':'octagonal-turret','point':centre,'bottom':s['baseY']+7.05,'height':3.6,'radius':2.1});s['heightMeters']=10.65
  s['claims']['roofForm']={'main':'flat','wing':'pitched','splitSourceCorner':worldpoint(sf,*notch),'source':photo,'dimensionsEstimated':True}
 # Public entrance uses a source-front ray and the existing shared stair
 # renderer. The library stays an observed exterior (official internal use).
 if id=='academy-library':s['publicInterior']=False;continue
 sf=s['frame'];lpq=local(q,sf);u0,v0,u1,v1=lpq.bounds;axis='u' if id.startswith('academy') else 'v'
 fixeds=[(v0+v1)/2-4.6,(v0+v1)/2+4.6] if id=='academy-hexi' else [lpq.centroid.y if axis=='u' else lpq.centroid.x]
 s['entryGroups']=[]
 for ei,requested_fixed in enumerate(fixeds):
  # Fit an entry to an existing porch bay; do not remove a real column to
  # rescue a centreline. The same body/column-foot clearance applies to villas
  # and towers, including asymmetrical source outlines.
  fixed=requested_fixed
  for shift in [0,.5,-.5,1,-1,1.5,-1.5,2,-2]:
   at=requested_fixed+shift;test=LineString([(-500,at),(500,at)]) if axis=='u' else LineString([(at,-500),(at,500)]);hit=test.intersection(lpq)
   if hit.is_empty:continue
   edge=hit.bounds[2] if axis=='u' else hit.bounds[3]
   a=worldpoint(sf,edge+1,at) if axis=='u' else worldpoint(sf,at,edge+1);b=worldpoint(sf,edge-1.3,at) if axis=='u' else worldpoint(sf,at,edge-1.3);ray=LineString([a,b])
   if all(ray.distance(Point(*c['point']))>.88 for c in s['columns'] if c['from']<s['baseY']+.3):fixed=at;break
  ray=LineString([(-500,fixed),(500,fixed)]) if axis=='u' else LineString([(fixed,-500),(fixed,500)]);hits=ray.intersection(lpq);edge=hits.bounds[2] if axis=='u' else hits.bounds[3]
  def qp(along):return worldpoint(sf,along,fixed) if axis=='u' else worldpoint(sf,fixed,along)
  options=[]
  for run in [3.6,4.8,6.0,7.2,8.4,10.0,12.0,15.0]:
   out=qp(edge+run);rise=abs(s['baseY']-ground(*out));tread=(run+.01-1.2)/max(1,math.ceil(rise/.16))
   if tread>=.26:options.append({'run':run,'outside':out,'upper':qp(edge-.01),'inside':qp(edge-1.3)})
  if options:
   eid='entry' if ei==0 else 'entry-'+str(ei);s['entryGroups'].append({'pathId':eid,'candidates':options});s['paths'].append({'id':eid,'role':'entrance','width':1.6 if id=='academy-hexi' else 2.4,'points':[{'point':qp(edge+options[0]['run']+2.2),'outdoor':True},{'point':options[0]['outside'],'outdoor':True},{'point':options[0]['upper'],'level':'public-floor'},{'point':options[0]['inside'],'level':'public-floor'}]})
 if s['entryGroups']:s['entryCandidates']=s['entryGroups'][0]['candidates']

eye,q=make('summit-eye','长沙之眼','way/391890393','scene:osm:way/391890393','https://www.tvzone.cn/tvz/cl','https://www.tvzone.cn/upload/2025-08-25/21d3c8e8-8f18-40fd-8deb-3f2085fa974a.jpg','eye')
floor(eye,q,eye['baseY'],'塔下公共平台','public-floor');tiers(eye,q,[(0,5.8,6.2,0)],porch=False)
eye['heightMeters']=88;eye['extras'].append({'kind':'broadcast-tower','point':list(q.centroid.coords[0]),'bottom':eye['baseY'],'height':88,'viewFloor':45})
eye['claims']['selected']={'heightMeters':88,'source':'https://www.tvzone.cn/tvz/cl','observationAltitude':324.5,'altitudeSource':'https://whhlyt.hunan.gov.cn/whhlyt/news/sxxw/202508/t20250818_33775417.html','profileEstimated':['shaft diameter','observation deck dimensions','mast taper','base-floor datum']}
eye['paths']=[{'id':'public-base','role':'observation','width':3,'points':[{'point':[-6678,1101],'outdoor':True},{'point':[-6681,1090],'outdoor':True}]}]

# An observed waterside pavilion is an open frame on a public floor, not a
# default occupied building. The map keeps the source plinth and pond extent;
# the reference aerial establishes six roof facets, a stone bridge and lotus.
garden_url='https://news.hnu.edu.cn/info/1027/12765.htm'
chui,q=make('academy-chuixiang','吹香亭','way/1557932309','osm-way-1557932309',garden_url,'https://news.hnu.edu.cn/__local/5/15/41/83662577A18228576D744B72447_5463973F_54B16.jpg',base=62.568)
chui['palette']={**chui['palette'],'roof':0x626f67,'wood':0x604837,'ridge':0x3a8a73,'leaf':0x386c5d}
centre=q.centroid.coords[0];shore=(-6255.23,1711.51);dx,dz=centre[0]-shore[0],centre[1]-shore[1];length=math.hypot(dx,dz);tx,tz=dx/length,dz/length;nx,nz=-tz,tx
width=1.8;bridge=LineString([shore,centre]).buffer(width/2,cap_style=2,join_style=2)
floor(chui,q.union(bridge),chui['baseY'],'亭台与石桥','public-floor')
# A shared open pavilion frame keeps roof facets, material and columns independent.
def pavilion_roof(site,plinth,arrival,facets=6,column_count=6,column_role='wood',roof_role='roof',eave=2.9,apex=5.15):
 centre=plinth.centroid.coords[0];dx,dz=centre[0]-arrival[0],centre[1]-arrival[1];angle=math.atan2(-dz,-dx)+math.pi/6;radius=max(math.dist(centre,p) for p in plinth.exterior.coords)
 roof_points=[(centre[0]+math.cos(angle+i*math.pi/(facets/2))*(radius+.6),centre[1]+math.sin(angle+i*math.pi/(facets/2))*(radius+.6)) for i in range(facets)]
 roof(site,Polygon(roof_points),site['baseY']+eave,site['baseY']+apex,roof_role)
 if roof_role=='thatch':site['roofs'][-1]['radialCentre']=list(centre)
 for i in range(column_count):
  a=angle+i*math.pi/(column_count/2);column={'point':[centre[0]+math.cos(a)*(radius-.7),centre[1]+math.sin(a)*(radius-.7)],'from':site['baseY'],'to':site['baseY']+3.25,'radius':.14}
  if column_role!='wood':column['role']=column_role
  if roof_role=='thatch':column['to']=site['baseY']+eave+(apex-eave)*(1-(radius-.7)/(radius+.6))-.10
  site['columns'].append(column)
 return roof_points
roof_points=pavilion_roof(chui,q,shore)
chui['extras'].append({'kind':'radial-roof-trim','centre':list(centre),'corners':[list(p) for p in roof_points],'eaveY':chui['baseY']+2.9,'apexY':chui['baseY']+5.15,'bottom':chui['baseY']+2.9,'height':2.58,'role':'ridge','width':.09})
# Each physical stone strip/post also produces a solid; no invisible guard is
# laid across the arrival. The central bridge lane stays 1.8m clear.
def stone_bridge_sides(site,shore,centre,width,stop=2.15):
 dx,dz=centre[0]-shore[0],centre[1]-shore[1];length=math.hypot(dx,dz);tx,tz=dx/length,dz/length;nx,nz=-tz,tx
 for side in [-1,1]:
  a=(shore[0]+nx*side*(width/2+.10),shore[1]+nz*side*(width/2+.10));b=(centre[0]-tx*2.15+nx*side*(width/2+.10),centre[1]-tz*2.15+nz*side*(width/2+.10))
  strip=LineString([a,b]).buffer(.07,cap_style=2)
  for lo,hi in [(0,.16),(.78,.92)]:site['shells'].append({'regions':regions(strip),'from':site['baseY']+lo,'to':site['baseY']+hi,'role':'stone'})
  n=math.ceil(math.dist(a,b)/1.65)
  for i in range(n+1):
   x,z=a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n
   site['shells'].append({'regions':regions(box(x-.11,z-.11,x+.11,z+.11)),'from':site['baseY'],'to':site['baseY']+1.02,'role':'stone'})
stone_bridge_sides(chui,shore,centre,width)
outside=[shore[0]-tx*2.2,shore[1]-tz*2.2]
chui['paths']=[{'id':'bridge-entry','role':'entrance','width':1.55,'points':[{'point':outside,'outdoor':True},{'point':list(shore),'level':'public-floor'},{'point':list(centre),'level':'public-floor'}]}]
chui['heightMeters']=5.48
pond=next(w for w in chunk(-7,1)['water'] if w.get('sourceKey')=='way/1557932308');pond_region=Polygon(pond['polygon'],pond.get('holes',[]));leaves=[]
for iz in range(math.floor(pond_region.bounds[1]),math.ceil(pond_region.bounds[3]),2):
 for ix in range(math.floor(pond_region.bounds[0]),math.ceil(pond_region.bounds[2]),2):
  seed=((ix*73856093)^(iz*19349663))&0xffffffff
  # The photograph has both open water and clustered broad leaves. Reserve
  # the bridge and retain irregular shorelines; never turn the pond to land.
  x,z=ix+(seed%101)/101,iz+((seed>>8)%101)/101
  if not pond_region.buffer(-.55).contains(Point(x,z)) or q.buffer(.6).contains(Point(x,z)) or bridge.buffer(.9).contains(Point(x,z)) or seed%7<2:continue
  leaves.append({'point':[x,z],'y':pond['surface']['level']+.20+seed%4*.045,'radius':.32+(seed%9)*.025,'yaw':seed%360*math.pi/180})
chui['extras'].append({'kind':'pond-leaves','sourceKey':pond['sourceKey'],'waterY':pond['surface']['level'],'bottom':pond['surface']['level'],'height':.4,'leaves':leaves})
chui['claims']['garden']={'source':garden_url,'guide':'https://ylsy.hnu.edu.cn/wbly/cgdn/dld_.htm','roofFacets':6,'waterSourceKey':pond['sourceKey'],'bridgeRoadSourceKey':'way/337142445','bridgePlacement':'Photo/map relationship fitted to the retained pond and nearest mapped bank footway; alignment and dimensions are reconstruction estimates, not surveyed','estimated':['bridge alignment and width','floor height above source-wide water level','roof height and overhang','column positions','lotus stem positions and density'],'rawSourceHeight':6,'waterLevel':pond['surface']['level']}

# HNU's restoration interview identifies Fengyu's stone columns, thatched cone,
# pond plinth and bridge. Source geometry fixes the pond and mapped pavilion.
fengyu_url='https://m.thepaper.cn/baijiahao_30083035'
fengyu,q=make('academy-fengyu','风雩亭','way/1544616076','osm-way-1544616076',fengyu_url,'https://imagepphcloud.thepaper.cn/pph/image/339/285/907.jpg',base=65.428)
fengyu['palette']={**fengyu['palette'],'thatch':0x766958,'stone':0xb8b7aa,'wall':0xe4e0d4,'ridge':0x4e796c}
pond=next(w for w in chunk(-7,1)['water'] if w.get('sourceKey')=='way/1544616075');pond_region=Polygon(pond['polygon'],pond.get('holes',[]));centre=q.centroid.coords[0]
road=next(r for r in chunk(-7,1)['roads'] if r['id']=='1557932320');road_line=LineString([(p[0],p[2]) for p in road['points']]);outside=road_line.interpolate(road_line.project(q.centroid));shore_point=LineString([centre,outside]).intersection(pond_region.boundary);assert shore_point.geom_type=='Point'
shore=shore_point.coords[0];width=1.8;bridge=LineString([shore,centre]).buffer(width/2,cap_style=2,join_style=2)
floor(fengyu,q.union(bridge),fengyu['baseY'],'草亭与石桥','public-floor')
pavilion_roof(fengyu,q,shore,facets=32,column_role='stone',roof_role='thatch',apex=5.1)
stone_bridge_sides(fengyu,shore,centre,width)
low_wall=q.boundary.buffer(.10).difference(bridge.buffer(.18));fengyu['shells'].append({'regions':regions(low_wall),'from':fengyu['baseY'],'to':fengyu['baseY']+.36,'role':'wall'})
fengyu['shells'].append({'regions':regions(Point(*centre).buffer(.16,resolution=2)),'from':fengyu['baseY']+5.07,'to':fengyu['baseY']+5.48,'role':'ridge'})
fengyu['paths']=[{'id':'bridge-entry','role':'entrance','width':1.55,'points':[{'point':list(outside.coords[0]),'outdoor':True},{'point':list(shore),'level':'public-floor'},{'point':list(centre),'level':'public-floor'}]}]
fengyu['heightMeters']=5.48
fengyu['claims']['garden']={'source':fengyu_url,'waterSourceKey':pond['sourceKey'],'waterLevel':pond['surface']['level'],'bridgeRoadSourceKey':'way/'+road['id'],'roofFamily':'round thatched cone','columnFamily':'stone','estimated':['roof height and facets','plinth height above water','bridge alignment and dimensions','column positions'],'bridgePlacement':'Source pond boundary intersected with nearest mapped public footway approach, photo-informed alignment'}

# Source galleries use the same metre stations for floor sections, roof spans,
# posts, boundaries and routes. A building tag alone does not imply a closed hall.
def open_gallery(id,name,key,poi_id,url,photo,points,width,sections=1,end_levels=None,back_wall=False):
 s,p=make(id,name,key,poi_id,url,photo);path=LineString(points);length=path.length
 assert p.buffer(.08).covers(path),('Gallery centreline leaves source region',id)
 if end_levels is None:end_levels=[datum(p)+.18]*2
 ys=[end_levels[0]+(end_levels[1]-end_levels[0])*i/max(1,sections-1) for i in range(sections)]
 s['baseY']=round(ys[0],6);s['heightMeters']=max(ys)-s['baseY']+5.2
 s['palette']={**s['palette'],'wood':0x654b3b,'stone':0xbcb9ab,'wall':0xdfdbce,'roof':0x5a625b}
 stops=[length*i/sections for i in range(sections+1)];planes=[];transitions=[]
 def at(t):return path.interpolate(max(0,min(length,t)))
 def tangent(t):
  a,b=at(t-.1),at(t+.1);d=a.distance(b);return ((b.x-a.x)/d,(b.y-a.y)/d)
 for i,t in enumerate(stops[1:-1]):
  q=at(t);tx,tz=tangent(t);f={'centre':[q.x,q.y],'u':[tx,tz],'v':[-tz,tx]};planes.append(f)
  rise=abs(ys[i+1]-ys[i]);run=max(2.3,1.2+math.ceil(rise/.16)*.30);assert run<length/sections*.8
  a,b=at(t-run/2),at(t+run/2);cut=LineString([a,b]).buffer(width/2+.04,cap_style=2)
  transitions.append({'index':i,'station':t,'run':run,'a':a,'b':b,'cut':cut})
 zones=[];eaves=[]
 for i,y in enumerate(ys):
  zone=p
  if i:zone=zone.intersection(world(box(0,-500,1000,500),planes[i-1]))
  if i<len(planes):zone=zone.intersection(world(box(-1000,-500,0,500),planes[i]))
  zones.append(zone);deck=zone
  for t in transitions:deck=deck.difference(t['cut'])
  floor(s,deck,y,'廊下 '+str(i+1),'gallery-'+str(i))
  roof_zone=zone
  for t in transitions:
   if t['index']==i-1 or t['index']==i:roof_zone=roof_zone.union(p.intersection(t['cut']))
  # Keep the full stair crossing under the higher adjoining eave, as at academy gates.
  roof_y=max([y]+[max(ys[t['index']],ys[t['index']+1]) for t in transitions if t['index'] in [i-1,i]])
  eaves.append(roof_y+3.35)
  roof(s,roof_zone.buffer(.26,join_style=2),roof_y+3.35,roof_y+4.9)
 assert unary_union(zones).symmetric_difference(p).area<.001,('Source gallery partition',id)
 def section(t):return min(sections-1,int(t/length*sections))
 # Physical back/guard strips stay on the two sides of the public lane.
 offset=.86 if back_wall else min(3.9,width/2+2)
 for side in ['left','right']:
  edge=path.parallel_offset(offset,side,join_style=2).buffer(.075,cap_style=2,join_style=2).intersection(p)
  for i,zone in enumerate(zones):
   part=edge.intersection(zone);y=ys[i]
   bands=[(0,eaves[i]-y-.03,'wall')] if back_wall and side=='left' else [(0,.14,'stone'),(.78,.92,'stone')]
   for lo,hi,role in bands:
    if not part.is_empty:s['shells'].append({'regions':regions(part),'from':y+lo,'to':y+hi,'role':role,'boundaryRole':'back-wall' if back_wall and side=='left' else 'public-guard'})
 n=max(1,math.ceil(length/3.25))
 for j in range(n+1):
  t=max(.45,min(length-.45,j*length/n));q=at(t);tx,tz=tangent(t);y=ys[section(t)]
  for sign in [-1,1]:
   pos=[q.x-tz*offset*sign,q.y+tx*offset*sign]
   if p.buffer(-.08).covers(Point(*pos)):s['columns'].append({'point':pos,'from':y,'to':y+3.4,'radius':.105 if back_wall else .19})
 route=[]
 events=[(path.project(Point(*q)),q)for q in points]
 for t in transitions:
  i=t['index'];a,b=list(t['a'].coords[0]),list(t['b'].coords[0]);endpoints=[{'point':a,'level':'gallery-'+str(i)},{'point':b,'level':'gallery-'+str(i+1)}]
  if ys[i]>ys[i+1]:endpoints.reverse()
  s['stairs'].append({'id':'gallery-flight-'+str(i),'from':endpoints[0],'to':endpoints[1],'width':width,'landingLength':.6,'maxRiser':.16})
  events.extend([(t['station']-t['run']/2,a),(t['station']+t['run']/2,b)])
 for station,q in sorted(events):
  if any(t['station']-t['run']/2+.001<station<t['station']+t['run']/2-.001 for t in transitions):continue
  route.append({'point':list(q),'level':'gallery-'+str(section(station))})
 s['paths']=[{'id':'gallery-tour','role':'observation','width':width,'points':route}]
 s['claims']['gallery']={'sourceRegionPreserved':True,'centrelineEstimated':True,'source':url,'sections':sections,'finishedLevelsEstimated':ys,'publicWidthMetres':width,'backWall':back_wall,'basis':'Photo-informed open colonnade on retained source outline; named source compound and anonymous roof identity remain distinct'}
 return s,p,path

gallery_photo='https://www.nipic.com/show/28514879.html'
summit_gallery,gp,gline=open_gallery('summit-gallery','山顶观光长廊组团','way/1546322211','osm-node-4394565692','https://changsha.voc.com.cn/news/202604/32544670.html',gallery_photo,[[-7121,1350],[-7081,1337]],3.0,sections=2,end_levels=[294.1,293.5])
summit_gallery['objectId']='osm:node/4394565692'
summit_gallery['entryGroups']=[]
for label,t,sign,level in [('west',0,-1,'gallery-0'),('east',gline.length,1,'gallery-1')]:
 q=gline.interpolate(t);a,b=gline.coords[0],gline.coords[-1];tx,tz=(b[0]-a[0])/gline.length,(b[1]-a[1])/gline.length
 # The source roof extends beyond the inner centreline endpoint.
 edge=nearest_points(gp.boundary,Point(q.x+tx*sign*20,q.y+tz*sign*20))[0];upper=[edge.x-tx*sign*.12,edge.y-tz*sign*.12]
 candidates=[{'run':run,'outside':[upper[0]+tx*sign*run,upper[1]+tz*sign*run],'upper':upper,'inside':[q.x,q.y]}for run in [4.4,5.2,6.4,7.6,9.2,11.6]]
 summit_gallery['paths'].append({'id':label+'-entry','role':'entrance','width':2.4,'points':[]});summit_gallery['entryGroups'].append({'pathId':label+'-entry','level':level,'candidates':candidates})

stele_photo='https://arch.hnu.edu.cn/info/1291/3434.htm'
gallery_points=[[-6399.7,1788.25],[-6400.6,1793.8],[-6398.6,1799.3],[-6390.95,1805.5],[-6388.7,1808.2],[-6375.7,1831.5],[-6369.7,1838.1],[-6364.3,1843.75],[-6359.6,1847.95],[-6359.1,1850.2],[-6358.1,1853.6]]
stele,sp,sline=open_gallery('academy-stele-gallery','书院园林碑廊','way/1544638597','scene:osm:way/1544638597','https://ylsy.hnu.edu.cn/info/1011/9008.htm',stele_photo,gallery_points,1.22,sections=4,end_levels=[academy['floors'][0]['y'],71.25],back_wall=True)
stele['claims']['parentPlace']={'poiId':'cs-prd-4612f9c845','objectId':'osm:way/272516791','relationship':'garden component; retain distinct physical source identity'}
stele['paths'].append({'id':'garden-entry','role':'entrance','width':1.5,'points':[]})
upper=list(sline.coords[-1]);inside=list(sline.interpolate(sline.length-1).coords[0]);tx,tz=.94,.34
stele['entryGroups']=[{'pathId':'garden-entry','level':'gallery-3','candidates':[{'run':run,'outside':[upper[0]+tx*run,upper[1]+tz*run],'upper':upper,'inside':inside}for run in [4.8,6,7.2,8.4,10.8,13.2]]}]
# The documented Tang stele occupies the larger terminal pavilion; preserve its
# official 4.10m total separately from estimated enclosure/roof dimensions.
end=Point(*upper);pavilion=sp.intersection(end.buffer(3.2));trimmed=[]
for r in stele['roofs']:
 for part in regions(Polygon(r['region']['polygon']).difference(pavilion.buffer(.15))):trimmed.append({**r,'region':part})
stele['roofs']=trimmed
roof(stele,pavilion.buffer(.3),71.25+4.55,71.25+6.0)
for c in stele['columns']:
 if Point(*c['point']).distance(end)<3.25:c['to']=71.25+4.6
f={'centre':[end.x,end.y],'u':[1,0],'v':[0,1]};tablet=world(box(-.715,-.13,.715,.13),f)
stele['shells'].append({'regions':regions(tablet),'from':71.25+.20,'to':71.25+4.10,'role':'dark'})
stele['claims']['tangStele']={'totalHeightMetres':4.10,'bodyWidthMetres':1.43,'source':'https://ylsy.hnu.edu.cn/info/1011/9008.htm','placementEstimated':True}
# Keep the approach on the pavilion's open eastern side, clear of the tablet.
for q in stele['paths'][0]['points']:
 if Point(*q['point']).distance(end)<2.8:q['point']=[q['point'][0]+1.6,q['point'][1]]
inside=[upper[0]+1.6,upper[1]];outside=Point(upper[0]+12,upper[1]+6)
edge=nearest_points(sp.boundary,LineString([outside,inside]).intersection(sp.boundary))[0]
dx,dz=outside.x-inside[0],outside.y-inside[1];distance=math.hypot(dx,dz);dx,dz=dx/distance,dz/distance
landing=[edge.x-dx*.10,edge.y-dz*.10]
stele['entryGroups'][0]['candidates']=[{'run':run,'outside':[landing[0]+dx*run,landing[1]+dz*run],'upper':landing,'inside':inside}for run in [4.8,6,7.2,8.4,10.8,13.2]]

hall,hp=make('academy-garden-hall','园林侧教学斋','way/1544638581','scene:osm:way/1544638581','https://ylsy.hnu.edu.cn/info/1011/9009.htm',stele_photo)
floor(hall,hp,hall['baseY'],'廊下','public-floor');tiers(hall,hp,[(0,3.3,5.25,0)]);hall['heightMeters']=5.5
hall['paths']=[{'id':'garden-edge','role':'observation','width':1.4,'points':[{'point':worldpoint(hall['frame'],-15,5.5),'outdoor':True},{'point':worldpoint(hall['frame'],15,5.5),'outdoor':True}]}]
hall['claims']['identity']='Source name 教学斋 retained; not relabelled as 百泉轩 without a registered source match'

cable_url='https://hunan.voc.com.cn/news/202501/21845372.html'
station,cp=make('summit-cable-station','岳麓山索道上站','way/1546322196','osm-node-4810794223',cable_url,cable_url,'eye')
station['objectId']='osm:node/4810794223'
station['palette']={**station['palette'],'wood':0xc8c8bd,'wall':0xd4d3c6,'roof':0xb3b7af,'dark':0x344b4d,'cabin':0xb93a30,'metal':0x64706a}
road=Point(-6646.63,1001.93);edge=nearest_points(cp.boundary,road)[0];dx,dz=road.x-edge.x,road.y-edge.y;dl=math.hypot(dx,dz);dx,dz=dx/dl,dz/dl
front=[edge.x+dx*5,edge.y+dz*5];inside=[edge.x+dx*2.5,edge.y+dz*2.5];forecourt=LineString([[edge.x+dx*.25,edge.y+dz*.25],front]).buffer(5.2,cap_style=2).difference(cp)
floor(station,forecourt,station['baseY'],'索道站外平台','public-floor')
station['shells']=[{'regions':regions(cp),'from':station['baseY'],'to':station['baseY']+1.1,'role':'wall'},{'regions':regions(cp.difference(cp.buffer(-.24))),'from':station['baseY']+1.1,'to':station['baseY']+4.6,'role':'dark'}]
roof(station,cp.buffer(.65),station['baseY']+4.75,station['baseY']+6.1,'roof')
for a,b in zip(list(cp.exterior.coords),list(cp.exterior.coords)[1:]):
 n=max(1,math.ceil(math.dist(a,b)/3.2))
 for i in range(n):station['columns'].append({'point':[a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n],'from':station['baseY'],'to':station['baseY']+4.75,'radius':.12})
station['paths']=[{'id':'station-approach','role':'entrance','width':3,'points':[]}];station['entryGroups']=[{'pathId':'station-approach','level':'public-floor','candidates':[{'run':run,'outside':[front[0]+dx*run,front[1]+dz*run],'upper':front,'inside':inside}for run in [6.4,8,9.6,11.2,12.8,14.4,16]]}]
station['signs']=[{'text':'岳麓山索道','point':inside,'y':station['baseY']+3.8,'axis':[-dz,dx],'normal':[dx,dz],'width':5.2}]
cable_source_path=ROOT/'data/authoring/summit-gardens-r122/aerialway-source.json';cable_source=json.loads(cable_source_path.read_text(encoding='utf8'));line_source=next(w for w in cable_source['ways']if w['sourceKey']=='way/390176560');line=LineString(line_source['world']);line=substring(line,0,225)
line_points=[]
for i in range(10):
 q=line.interpolate(i*line.length/9);line_points.append([q.x,ground(q.x,q.y)+max(6.2,10*math.sin(i*math.pi/18)+6.2),q.y])
station['extras'].append({'kind':'gondola-span','sourceKey':line_source['sourceKey'],'points':line_points,'bottom':min(p[1] for p in line_points)-6,'height':max(p[1] for p in line_points)-min(p[1] for p in line_points)+6,'cabins':6})
station['heightMeters']=6.5;station['claims']['cable']={'sourceKey':line_source['sourceKey'],'nativeWorldEndpoints':line_source['world'],'sourceLengthMetres':round(LineString(line_source['world']).length,3),'displayedApproachSpanMetres':225,'currentAppearanceSource':cable_url,'estimated':['station envelope profile','cable support heights and sag','cabin dimensions and positions'],'access':'Outdoor approach only; machinery and cable are not walking connections'}

# A court owns its finished level and the landing it shares with a peer hall.
# Hall geometry remains in the established curved-roof renderer; only its datum
# and entrance contract come from this source-bound ensemble.
court_layout_path=ROOT/'data/authoring/temple-courts-r124/court-layout.json'
court_source_path=ROOT/'data/authoring/temple-courts-r124/site-sources.json'
court_layout=json.loads(court_layout_path.read_text(encoding='utf8'))
court_sources={w['sourceKey']:w for w in json.loads(court_source_path.read_text(encoding='utf8'))['ways']}

def public_approach(target,barriers,roads,width):
 # Configuration-space visibility: expand actual peer footprints by the public
 # half-width, then route from a retained source footway around the solid corners.
 import heapq
 blocked=unary_union(barriers).buffer(width/2+.28,join_style=2)
 corners=[list(p) for q in polygons(blocked) for p in list(q.exterior.coords)[:-1]]
 road_options=[]
 for road in roads:
  if road.get('kind') not in ['footway','path','pedestrian','service','residential'] or road.get('tunnel'):continue
  line=LineString([(p[0],p[2]) for p in road['points']]);p=line.interpolate(line.project(Point(*target)))
  if p.distance(Point(*target))<100 and not blocked.contains(p):road_options.append((p.distance(Point(*target)),road,list(p.coords[0])))
 best=None
 for distance,road,start in sorted(road_options,key=lambda x:x[0])[:8]:
  points=[start,target,*corners];edges=[[]for _ in points]
  for i,a in enumerate(points):
   for j in range(i):
    line=LineString([a,points[j]])
    if line.length<.001 or line.relate_pattern(blocked,'T********'):continue
    edges[i].append((j,line.length));edges[j].append((i,line.length))
  queue=[(0,0,[])];seen=set()
  while queue:
   cost,i,prior=heapq.heappop(queue)
   if i in seen:continue
   seen.add(i);path=prior+[i]
   if i==1:
    if best is None or cost<best[0]:best=(cost,road,[points[k]for k in path])
    break
   for j,d in edges[i]:
    if j not in seen:heapq.heappush(queue,(cost+d,j,path))
 assert best,('No body-clear source approach',target)
 return best

for instance in court_layout['sites']:
 c={**court_layout['profile'],**instance}
 p,b=source(c['peer']);f=c['frame'];u0,v0,u1,v1=c['court'];wp=lambda u,v:worldpoint(f,u,v)
 site_region=Polygon([(n[1],n[2])for n in court_sources[c['parent']]['nodes']]);raw_court=Polygon([wp(u0,v0),wp(u1,v0),wp(u1,v1),wp(u0,v1)])
 raw=chunk(math.floor(p.centroid.x/1024),math.floor(p.centroid.y/1024));barriers=[Polygon(b['polygon'],b.get('holes',[]))for b in raw['buildings'] if Polygon(b['polygon']).distance(raw_court)<110]
 court=raw_court.intersection(site_region).difference(unary_union(barriers).buffer(.34,join_style=2));assert court.geom_type=='Polygon'
 y=round(ground(*raw_court.centroid.coords[0])+.18,6);peer_y=round(y+c['riserCountEstimated']*c['riserMetresEstimated'],6)
 s,_=make(c['id'],c['name'],c['peer'],c['poiId'],c['source'],c['photo'],base=y)
 s['objectId']='osm:'+c['parent'];s['sourceKeys']=[];s['sourceRegion']=region(court);s['frame']=f;s['heightMeters']=peer_y-y+.1
 lip=wp(0,f['halfV']-.01);inside=wp(0,f['halfV']-1.43);lower=wp(0,f['halfV']+c['peerRun']);width=c['peerWidth']
 flight=LineString([lower,lip]).buffer(width/2+.04,cap_style=2);floor(s,court.difference(flight),y,'前坪','court-floor')
 s['peerLandings']=[{'sourceKey':c['peer'],'floorY':peer_y,'level':'main-colonnade','label':'主殿廊下','side':c['frontSide'],'run':c['peerRun'],'width':width}]
 s['stairs']=[{'id':'hall-flight','from':{'point':lower,'level':'court-floor'},'to':{'point':lip,'level':'main-colonnade'},'width':width+.2,'landingLength':.36,'maxRiser':c['riserMetresEstimated']}]
 s['paths']=[{'id':'main-entry','role':'entrance','width':width,'points':[{'point':wp(0,f['halfV']+c['peerRun']+2.2),'level':'court-floor'},{'point':lower,'level':'court-floor'},{'point':lip,'level':'main-colonnade'},{'point':inside,'level':'main-colonnade'}]}]
 # Choose a free perimeter arrival, then connect it to an existing real footway.
 candidates=[]
 for u,v,du,dv in [(u0,v0+(v1-v0)*t,-1,0)for t in [.2,.5,.8]]+[(u1,v0+(v1-v0)*t,1,0)for t in [.2,.5,.8]]+[(u0+(u1-u0)*t,v1,0,1)for t in [.15,.35,.5,.65,.85]]:
  upper=wp(u-du*.1,v-dv*.1);end=wp(u-du*2,v-dv*2)
  if not court.buffer(.01).covers(Point(*upper)) or not court.buffer(.01).covers(Point(*end)):continue
  for run in [5.6,7.2,8.8,10.4,12,14.4]:
   outside=wp(u+du*run,v+dv*run);band=LineString([outside,upper]).buffer(c['courtWidth']/2+.2,cap_style=2)
   if any(band.intersection(b).area>.005 for b in barriers):continue
   if (run-1.2)/max(1,math.ceil(abs(y-ground(*outside))/.16))<.26:continue
   cost,road,approach=public_approach(outside,barriers,raw['roads'],c['courtWidth']);candidates.append((cost+run,upper,end,outside,run,road,approach))
   break
 assert candidates,('No reviewed court arrival',s['id'])
 _,upper,end,outside,run,road,approach=min(candidates,key=lambda x:x[0]);s['paths'].insert(0,{'id':'public-approach','role':'entrance','width':c['courtWidth'],'points':[{'point':p,'outdoor':True}for p in approach]+[{'point':upper,'level':'court-floor'},{'point':end,'level':'court-floor'}]})
 # Physical, terrain-conforming paving consumes the same approach polyline.
 s['groundApproaches']=[{'id':'source-footway-link','regions':regions(LineString(approach).buffer(c['courtWidth']/2,cap_style=2,join_style=2))}]
 s['paths'].append({'id':'court-view','role':'observation','width':1.2,'points':[{'point':wp(0,f['halfV']+c['peerRun']+2.2),'level':'court-floor'},{'point':wp(0,v1-2),'level':'court-floor'}]})
 # A loop makes the usable court explicit; it stays inside the actual cut region.
 loop=raw_court.buffer(-1.4,join_style=2).difference(unary_union(barriers).buffer(1.2,join_style=2)).difference(flight.buffer(.9,join_style=2))
 points=list(max(polygons(loop),key=lambda p:p.area).exterior.coords)
 s['paths'].append({'id':'court-tour','role':'observation','width':1.2,'points':[{'point':list(p),'level':'court-floor'}for p in points]})
 s['claims']['court']={'sourceSiteRegion':region(site_region),'sourceKey':c['parent'],'peerSourceKey':c['peer'],'sourceFootway':'way/'+road['id'],'sourceApproachMetres':round(LineString(approach).length,3),'peerHeightBasis':'Photo-informed riser allocation relative to the same source-DEM court datum; not independent max-height fitting per building','riserCountEstimated':c['riserCountEstimated'],'riserMetresEstimated':c['riserMetresEstimated'],'courtDimensionsEstimated':True,'historicalLayoutNotInstantiated':True,'sharedPeerLanding':True}

def museum_facade(site,p,front_axis):
 # The same source-relative frame drives walls, aperture cuts, finish bands and
 # public entry stations. Keep raw source heights separate from reconstruction.
 original=site['frame'];f={**original,'u':[-n for n in original['v']],'v':original['u']} if front_axis=='east' else original
 site['claims']['facadeAxes']={'alongRight':f['u'],'outward':f['v'],'basis':'Positive local facade stations run to the right when viewed from outside'}
 a,b,c,d=local(p,f).bounds
 def part(u0,v0,u1,v1):return world(box(u0,v0,u1,v1),f)
 def solid(shape,lo,hi,role):
  if not shape.is_empty:site['shells'].append({'regions':regions(shape),'from':site['baseY']+lo,'to':site['baseY']+hi,'role':role})
 def windows(us,v,lo,hi,width,frame_role='windowTrim'):
  for u in us:site['windows'].append({'point':worldpoint(f,u,v),'axis':f['u'],'width':width,'from':site['baseY']+lo,'to':site['baseY']+hi,'role':'glass','frameRole':frame_role,'railHeights':[site['baseY']+(lo+hi)/2]})
 def band(shape,y,thickness,role):solid(shape,y,y+thickness,role)
 return f,(a,b,c,d),part,solid,windows,band

for cfg in [
 {'id':'isle-metro','name':'长株潭都市圈展示馆','key':'way/447781371','poi':'osm-way-447781371','front':'east','height':11.6,'source':'https://www.hunan.gov.cn/hnszf/hnyw/szdt/202212/t20221227_29168843.html','photo':'https://www.hunantoday.cn/news/xhn/202212/15267244.html'},
 {'id':'isle-heritage','name':'长沙非物质文化遗产馆','key':'way/447781370','poi':'osm-way-447781370','front':'south','height':10.0,'source':'https://zwfw-new.hunan.gov.cn/onething/basic/city/whsw/xl_whhd.jsp?activity_id=366&type=2','photo':'https://commons.wikimedia.org/wiki/File:Changsha_Intangible_Cultural_Heritage_Exhibition_Hall_20211226.jpg'}]:
 s,p=make(cfg['id'],cfg['name'],cfg['key'],cfg['poi'],cfg['source'],cfg['photo'])
 s['palette']={**s['palette'],'brick':0xa24e37,'wall':0xe6e4d9,'wood':0xd8d9cf,'windowTrim':0xd7d8cf,'frame':0x3a4444,'glass':0x587878,'metal':0x44443c,'stone':0xcac8bd,'roof':0x6f6555}
 f,(a,b,c,d),part,solid,windows,band=museum_facade(s,p,cfg['front']);width=c-a;middle=(a+c)/2;public_depth=1.0
 if cfg['id']=='isle-metro':
  doors=[(middle-width*.29,'出口'),(middle+width*.29,'入口')];centre_width=width*.21
  cuts=unary_union([part(u-1.45,d-.7,u+1.45,d+.5)for u,_ in doors]);wall=p.difference(p.buffer(-.28,join_style=2));solid(wall.difference(cuts),0,3.5,'brick');solid(wall,3.5,10.4,'brick')
  vestibules=[]
  for u,_ in doors:
   # Only the documented public threshold is open, not an invented exhibit.
   vestibules.append(part(u-1.45,d-3.1,u+1.45,d+.7))
   solid(part(u-1.6,d-3.3,u+1.6,d-3.05),0,3.5,'wall')
   for offset in [-1.56,1.56]:solid(part(u+offset-.11,d-3.1,u+offset+.11,d),0,3.5,'brick')
   band(part(u-1.75,d-.48,u+1.75,d+.10),3.45,.22,'frame')
  floor(s,unary_union([part(a,d-.12,c,d+public_depth),*vestibules]),s['baseY'],'馆前平台与门厅','public-floor')
  windows([middle],d+.07,.35,10.65,centre_width,'frame');s['windows'][-1]['railHeights']=[s['baseY']+3.5,s['baseY']+7.0]
  for left,right in [(a,middle-centre_width/2),(middle+centre_width/2,c)]:
   span=right-left;windows([left+span*t for t in [.2,.5,.8]],d+.06,6.1,9.2,min(2.25,span*.19))
   wing=part(left,b,right,d);band(wing.buffer(.22,join_style=2),9.65,.20,'wall');band(wing.buffer(.30,join_style=2),10.4,.35,'wall')
   roof(s,wing,s['baseY']+10.55,s['baseY']+10.55,'wall')
   face=part(left,d-.05,right,d+.14);band(face,4.65,.12,'brick')
  central=part(middle-centre_width/2,b,middle+centre_width/2,d+.28);roof(s,central,s['baseY']+10.7,s['baseY']+11.6,'frame');s['roofs'][-1]['ridge']={'centre':worldpoint(f,middle,0),'normal':f['u'],'halfSpan':centre_width/2}
  s['signs']=[{'text':cfg['name'],'point':worldpoint(f,middle,d+.30),'y':s['baseY']+7.9,'axis':f['u'],'normal':f['v'],'width':centre_width*.93,'background':'#354b49','color':'#f4f3ed'}]
  for u,label in doors:s['signs'].append({'text':label,'point':worldpoint(f,u,d+.2),'y':s['baseY']+4.0,'axis':f['u'],'normal':f['v'],'width':2.5,'background':'#362d28','color':'#f4f3ed'})
  s['claims']['form']={'storeys':2,'wall':'red brick','front':'two wings, central full-height glass and shallow gable; left exit / right entrance','frontPhoto':'sources/metro-6.jpg','source':cfg['source']}
 else:
  doors=[(middle,'入口')];body=p.intersection(part(a-1,b-1,c+1,d-3));cut=part(middle-1.4,d-3.5,middle+1.4,d-2.5);wall=body.difference(body.buffer(-.22,join_style=2));solid(wall.difference(cut),0,3.35,'wall');solid(wall,3.35,7.65,'wall')
  floor(s,p.intersection(part(a-1,d-6.05,c+1,d+1)),s['baseY'],'一层外廊','public-floor');solid(part(middle-1.5,d-6.25,middle+1.5,d-6.02),0,3.35,'wall')
  porch=p.intersection(part(a-1,d-3.2,c+1,d+.3));band(porch,3.75,.22,'wall')
  count=max(2,math.ceil((width-.9)/3.5));stations=[a+.45+(width-.9)*i/count for i in range(count+1)]
  for u in stations:
   for lo,hi in [(0,3.75),(3.97,7.65)]:s['columns'].append({'point':worldpoint(f,u,d-.45),'from':s['baseY']+lo,'to':s['baseY']+hi,'radius':.15,'role':'wall'})
  for lo,hi in [(4.05,4.12),(4.85,4.92)]:solid(part(a+.45,d-.50,c-.45,d-.40),lo,hi,'metal')
  for j in range(math.ceil((width-.9)/.7)+1):
   u=a+.45+(width-.9)*j/math.ceil((width-.9)/.7);solid(part(u-.035,d-.50,u+.035,d-.40),4.05,4.92,'metal')
  windows([a+width*t for t in [.12,.3,.7,.88]],d-2.94,1.0,2.9,1.55)
  windows([a+width*t for t in [.12,.3,.5,.7,.88]],d-2.94,4.8,6.8,1.55)
  roof(s,p.buffer(.55,join_style=2),s['baseY']+7.65,s['baseY']+10.0)
  # Roof colour uses the snow-free CNR reference, never the snowy pixels.
  s['signs']=[{'text':'非物质文化遗产馆','point':worldpoint(f,middle,d-2.72),'y':s['baseY']+3.3,'axis':f['u'],'normal':f['v'],'width':5.5,'background':'#5c332a','color':'#eee8d9'}]
  s['claims']['form']={'storeys':2,'front':'white two-storey veranda, balcony and tiled roof','secondaryPhoto':'https://www.cnr.cn/hunan/zhxw/20221108/t20221108_526054342.shtml','photoCredit':'Huangdan2060 / CC BY 3.0','anonymousSideBuildingNotIdentified':'way/447781373 is not yet proven to be the theatre; leave its identity unchanged','source':cfg['source']}
 s['entryGroups']=[];raw=chunk(-5,2);barriers=[Polygon(x.get('sourceFootprint',x)['polygon'],x.get('sourceFootprint',x).get('holes',[]))for x in raw['buildings']]
 for i,(u,label) in enumerate(doors):
  lip=d+public_depth if cfg['id']=='isle-metro' else d;inside=d-2 if cfg['id']=='isle-metro' else d-4.7;edge=lip-.02;options=[]
  for run in [3.6,4.8,6,7.2,8.4,10,12]:
   outside=worldpoint(f,u,lip+run);rise=abs(s['baseY']-ground(*outside))
   if (run-1.2)/max(1,math.ceil(rise/.16))>=.26:options.append({'run':run,'outside':outside,'upper':worldpoint(f,u,edge),'inside':worldpoint(f,u,inside)})
  assert options,('Museum entry has no source-terrain candidate',s['id'],i)
  eid='entry-'+str(i);s['entryGroups'].append({'pathId':eid,'candidates':options,'level':'public-floor'});s['paths'].append({'id':eid,'role':'entrance','width':2.4,'points':[{'point':options[0]['outside'],'outdoor':True},{'point':options[0]['upper'],'level':'public-floor'},{'point':options[0]['inside'],'level':'public-floor'}]})
  chosen=options[0];start=[chosen['outside'][j]+f['v'][j]*2.2 for j in range(2)];cost,road,approach=public_approach(start,barriers,raw['roads'],2.4)
  s['paths'].append({'id':'approach-'+str(i),'role':'observation','width':2.4,'points':[{'point':q,'outdoor':True}for q in approach]})
  s.setdefault('groundApproaches',[]).append({'id':'public-footway-'+str(i),'regions':regions(LineString(approach).buffer(1.2,cap_style=2,join_style=2))})
  s.setdefault('claims',{}).setdefault('publicApproaches',[]).append({'entry':eid,'label':label,'sourceFootway':'way/'+road['id'],'metres':round(cost,3),'route':approach})
 s['heightMeters']=cfg['height'];s['claims']['heightDecision']={'documentedStoreys':2,'reconstructionMetresEstimated':cfg['height'],'rawSourceHeightRetained':6,'basis':'Two-storey source text plus attributed front photos and source metre footprint; total is editable photo calibration, not independent survey','frontOrientation':'Source public-path and footprint inference; not surveyed'}

museum_path=ROOT/'data/authoring/academy-museum-r127/layout.json'
museum_cfg=json.loads(museum_path.read_text(encoding='utf8'))
museum,mp=make('academy-museum',museum_cfg['name'],museum_cfg['sourceKey'],museum_cfg['poiId'],museum_cfg['source'],museum_cfg['drawing'])
mf=museum['frame'];ml=local(mp,mf);ma,mb,mc,md=ml.bounds;wp=lambda u,v:worldpoint(mf,u,v);rect=lambda a,b,c,d:world(box(a,b,c,d),mf)
bridge_cfg=museum_cfg['bridge'];height=museum_cfg['height'];u_bridge=bridge_cfg['centreU'];raw=chunk(-7,1);road=next(r for r in raw['roads']if r['id']=='1557934762');road_line=LineString([(q[0],q[2])for q in road['points']]);source_arrival=road_line.interpolate(road_line.project(Point(*wp(u_bridge,-19.05))))
museum['baseY']=round(ground(*source_arrival.coords[0])+.10,6);base=museum['baseY'];y_court=base+height['court'];y_upper=base+height['upper'];y_mid=base+height['halfLanding']
museum['palette']={**museum['palette'],'wall':0xc5c2b6,'wood':0x68665e,'rodRoof':0x827d70,'frame':0x464d49,'glass':0x506a69,'stone':0xbdbbaf}
patio=rect(*museum_cfg['patio']);stair_open=rect(*museum_cfg['stairOpening']);court=rect(*museum_cfg['court']).difference(mp);sc=museum_cfg['stair'];cs=museum_cfg['courtStair'];bw=bridge_cfg['width']
floor(museum,mp,base,'一层展厅','L1')
apron=rect(u_bridge-bw/2-.35,-21,30.0,-17.4).difference(mp).difference(rect(cs['u']-cs['width']/2+.02,cs['upperV']+.1,cs['u']+cs['width']/2-.02,-17.25));floor(museum,apron,base,'园林入口平台','garden-apron');museum['floors'][-1]['groundConnection']='flush'
deck=rect(u_bridge-bw/2,bridge_cfg['northV'],u_bridge+bw/2,bridge_cfg['insideV']).difference(mp).difference(apron);floor(museum,deck,base,'侧向连桥','entrance-bridge');museum['floors'][-1].update({'groundConnection':'elevated','slabThickness':.22})
floor(museum,court,y_court,'下沉庭院','sunken-court');museum['floors'][-1]['groundBlendMetres']=.3
floor(museum,mp.difference(patio.union(stair_open)),y_upper,'二层回廊','L2');museum['floors'][-1].update({'groundConnection':'elevated','slabThickness':.22})
mid=rect(6.8,-3.0,8.9,3.0);floor(museum,mid,y_mid,'层间歇台','stair-mid');museum['floors'][-1].update({'groundConnection':'elevated','slabThickness':.22})
def museum_wall(shape,lo,hi,role='wall'):
 if not shape.is_empty:museum['shells'].append({'regions':regions(shape),'from':round(lo,6),'to':round(hi,6),'role':role})
door=rect(u_bridge-1.25,-7.7,u_bridge+1.25,-6.6);wall=mp.difference(mp.buffer(-.24,join_style=2));slits=[]
for lo,hi in [(-6.7,-5.5),(5.1,6.3)]:
 strip=ml.intersection(box(ma-1,lo,mc+1,hi));a,b,c,d=strip.bounds
 for edge in [a,c]:
  slits.append(rect(edge-.45,lo,edge+.45,hi));museum['windows'].append({'point':wp(edge,(lo+hi)/2),'axis':mf['v'],'width':hi-lo-.12,'from':base+.3,'to':base+7.8,'role':'glass','frameRole':'frame','solid':True})
wall=wall.difference(unary_union(slits));museum_wall(wall,base+height['court']-.22,base)
museum_wall(wall.difference(door),base,base+2.8);museum_wall(wall,base+2.8,base+6.6)
for lo,hi in museum_cfg['roofBands']:
 body=ml.intersection(box(ma-1,lo,mc+1,hi));shape=world(body,mf).difference(patio)
 cap=shape.buffer(-.18,join_style=2);roof(museum,cap,base+height['eave'],base+height['ridge'],'rodRoof')
 for r in museum['roofs'][-len(polygons(cap)):]:r['ridge']={'centre':wp(0,(lo+hi)/2),'normal':mf['v'],'halfSpan':(hi-lo)/2}
 for part in polygons(body):
  a,b,c,d=part.bounds
  for edge in [a,c]:museum_wall(rect(edge-.10,b+.16,edge+.10,d-.16).intersection(mp.buffer(.11,join_style=2)),base,base+height['screen'])
# Retaining walls stop below the bridge's finished walking plane. Their short
# grading blend preserves the adjacent real garden footway outside the court.
court_open=rect(u_bridge-bw/2-.2,-18,u_bridge+bw/2+.2,-16.8).union(rect(cs['u']-1.25,-18,cs['u']+1.25,-16.8))
retaining_line=court.boundary.difference(mp.buffer(.03,join_style=2))
court_stair_open=rect(cs['u']-cs['width']/2-.2,-18,cs['u']+cs['width']/2+.2,-16.8)
museum_wall(retaining_line.buffer(.16,cap_style=2,join_style=2).difference(court_stair_open),y_court-.2,base-.08)
# The same excavation edge owns its returns and stair cheeks, not only two
# hand-selected sides. Side walls stop before the complete-body exit turn.
for side in [-1,1]:museum_wall(LineString([wp(cs['u']+side*(cs['width']/2+.12),-17.4),wp(cs['u']+side*(cs['width']/2+.12),cs['bottomV'])]).buffer(.10,cap_style=2),y_court-.2,base-.08)
def museum_guard(line,y,opening=None):
 clear=opening if opening is not None else Polygon();band=line.buffer(.055,cap_style=2,join_style=2).difference(clear)
 museum_wall(band,y+.08,y+.14,'frame');museum_wall(band,y+.97,y+1.05,'frame')
 for part in getattr(line,'geoms',[line]):
  count=max(1,math.ceil(part.length/1.8))
  for i in range(count+1):
   p=part.interpolate(part.length*i/count)
   if not clear.is_empty and p.distance(clear)<.2:continue
   museum['columns'].append({'point':list(p.coords[0]),'from':round(y,6),'to':round(y+1.07,6),'radius':.045,'role':'frame'})
for side in [-1,1]:museum_guard(LineString([wp(u_bridge+side*(bw/2-.03),-17.4),wp(u_bridge+side*(bw/2-.03),-7.2)]),base)
museum_guard(retaining_line,base,court_open)
museum_guard(patio.boundary,y_upper)
museum_guard(stair_open.boundary,y_upper,rect(15.2,.65,16,2.95))
for sid,low,high,width in [
 ('court-flight',{'point':wp(cs['u'],cs['bottomV']),'level':'sunken-court'},{'point':wp(cs['u'],cs['upperV']),'level':'garden-apron'},cs['width']),
 ('hall-flight-0',{'point':wp(sc['eastU'],-sc['across']),'level':'L1'},{'point':wp(sc['westU'],-sc['across']),'level':'stair-mid'},sc['width']),
 ('hall-flight-1',{'point':wp(sc['westU'],sc['across']),'level':'stair-mid'},{'point':wp(sc['eastU'],sc['across']),'level':'L2'},sc['width'])]:museum['stairs'].append({'id':sid,'from':low,'to':high,'width':width,'landingLength':sc['landingLength'],'maxRiser':sc['maxRiser'],'treadThicknessRatio':1})
q=lambda u,v,level:{'point':wp(u,v),'level':level}
museum['paths']=[
 {'id':'garden-approach','role':'entrance','width':1.6,'points':[{'point':road['points'][0][::2],'level':'garden-apron'},{'point':list(source_arrival.coords[0]),'level':'garden-apron'}]},
 {'id':'side-entry','role':'entrance','width':1.6,'points':[{'point':list(source_arrival.coords[0]),'level':'garden-apron'},q(u_bridge,-17.4,'entrance-bridge'),q(u_bridge,-7.16,'entrance-bridge'),q(u_bridge,-5.6,'L1'),q(18,-4.5,'L1')]},
 {'id':'court-tour','role':'observation','width':1.5,'points':[q(cs['u'],-19.0,'garden-apron'),q(cs['u'],-8.6,'sunken-court'),q(cs['u'],cs['bottomV']+cs['exitClearance'],'sunken-court'),q(24.5,cs['bottomV']+cs['exitClearance'],'sunken-court'),q(19,-9.0,'sunken-court'),q(19,-15.8,'sunken-court'),q(24.5,-15.8,'sunken-court'),q(24.5,cs['bottomV']+cs['exitClearance'],'sunken-court'),q(cs['u'],cs['bottomV']+cs['exitClearance'],'sunken-court'),q(cs['u'],-8.6,'sunken-court')]},
 {'id':'hall-ascent','role':'observation','width':1.5,'points':[q(18,-4.5,'L1'),q(sc['eastU'],-sc['across'],'L1'),q(sc['westU'],-sc['across'],'stair-mid'),q(7.8,-sc['across'],'stair-mid'),q(7.8,sc['across'],'stair-mid'),q(sc['westU'],sc['across'],'stair-mid'),q(sc['eastU'],sc['across'],'L2'),q(16.9,sc['across'],'L2')]},
 {'id':'upper-gallery','role':'observation','width':1.6,'points':[q(u,v,'L2')for u,v in [(16.9,1.8),(16.9,-5),(14,-5),(14,-10),(-17,-10),(-17,11),(19,11),(19,-5),(16.9,-5),(16.9,1.8)]]},
 {'id':'hall-tour','role':'observation','width':1.6,'points':[q(u,v,'L1')for u,v in [(18,-4.5),(14,-5),(14,-10),(-17,-10),(-17,10),(19,10),(19,-4.5),(18,-4.5)]]}
]
museum['signs']=[{'text':museum_cfg['name'],'point':wp(u_bridge,-7.22),'y':base+2.0,'axis':[-x for x in mf['u']],'normal':[-x for x in mf['v']],'width':5.1,'background':'#c5c2b6','color':'#303a35'}]
museum['heightMeters']=height['screen'];museum['claims']['museum']={'drawing':museum_cfg['drawing'],'figures':'WA 2017/03 figures1,5-13: plans, sections, gable screens, slits and courtyards','guide':museum_cfg['guide'],'basis':museum_cfg['basis'],'sourceBuildingRegion':region(mp),'groundRoles':['first-floor foundation','flush garden apron','elevated entrance bridge','sunken court with retaining boundary','elevated upper gallery and stair landing'],'entryRoad':'way/1557934762','entryRoadPoint':list(source_arrival.coords[0]),'publicUse':museum_cfg['openingsAndPublicUse'],'heightsEstimated':height}
museum['sourceRegion']=region(mp.union(apron).union(deck).union(court));museum['sourceCourtyardCount']=0

# A source-bound crossing is an instance of the same elevated public slab.
# Keep water, raw roads and terrain intact: a painted road is not a dry deck.
for cfg in museum_cfg.get('gardenCrossings',[]):
 crossing_road=next(r for r in raw['roads']if r['id']==cfg['roadId']);water=next(w for w in raw['water']if w['sourceKey']==cfg['waterKey'])
 line=LineString([(p[0],p[2])for p in crossing_road['points']]);water_shape=Polygon(water['polygon'],water.get('holes',[]));hit=line.intersection(water_shape);assert hit.geom_type=='LineString'and hit.length>.2,('Ambiguous public crossing',cfg['id'])
 stations=sorted(line.project(Point(p))for p in hit.coords);lo=max(0,stations[0]-cfg['bankOverlap']);hi=min(line.length,stations[-1]+cfg['bankOverlap']);span=substring(line,lo,hi);deck_shape=span.buffer(cfg['clearWidth']/2,cap_style=2,join_style=2);f=frame(deck_shape);y=round(statistics.mean(ground(*line.interpolate(t).coords[0])for t in [lo,hi])+.10,6);assert y-cfg['slabThickness']>water['surface']['level']+.03
 key='way/'+cfg['roadId'];cross={'id':cfg['id'],'name':cfg['name'],'objectId':'osm:'+key,'poiId':'scene:osm:'+key,'sourceKeys':[key],'source':cfg['source'],'photo':cfg['source'],'frame':f,'sourceRegion':region(deck_shape),'baseY':y,'owner':'-7_1','shape':'source-compound','palette':PALETTE['academy'],'floors':[],'shells':[],'columns':[],'windows':[],'roofs':[],'stairs':[],'paths':[],'signs':[],'extras':[],'claims':{'rawSourceHeight':None,'crossing':{**cfg,'waterSpanMetres':round(hit.length,6),'waterLevel':water['surface']['level'],'basis':cfg['basis']}},'heightMeters':1.02,'sourceCourtyardCount':0}
 floor(cross,deck_shape,y,'园林过水步道','crossing-deck');cross['floors'][-1].update({'groundConnection':'elevated','slabThickness':cfg['slabThickness']})
 # Existing stone bridge rails, with their original centre setback accounted for.
 a=list(span.coords[0]);b=list(span.coords[-1]);dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz);end=[b[0]+dx/length*2.15,b[1]+dz/length*2.15];stone_bridge_sides(cross,a,end,cfg['clearWidth'])
 cross['paths']=[{'id':'source-footway-crossing','role':'entrance','width':cfg['clearWidth'],'points':[{'point':a,'level':'crossing-deck'},{'point':b,'level':'crossing-deck'}]}]
 sites.append(cross)

memorial_path=ROOT/'data/authoring/memorial-terraces-r126/layout.json'
memorial_doc=json.loads(memorial_path.read_text(encoding='utf8'))
for cfg in memorial_doc['sites']:
 n=cfg['node'];k='node/'+str(n['id']);centre=[math.radians(n['lon']-113)*6371008.8*math.cos(math.radians(28.2)),-math.radians(n['lat']-28.2)*6371008.8];f={'centre':centre,'u':[0,-1],'v':[1,0]};layout=cfg['layoutEstimated'];axis=layout['axis'];wp=lambda u,v:worldpoint(f,u,v);rect=lambda a,b,c,d:world(box(a,b,c,d),f)
 source_entry=cfg['sourceFootway']['entryPoint'];base=ground(*source_entry)+.18;top=ground(*centre)+.18;rise=top-base
 assert rise>0,('Memorial no longer rises from its source entry',cfg['id'])
 precinct=rect(-layout['halfWidth'],layout['back'],layout['halfWidth'],layout['front'])
 s={'id':cfg['id'],'name':cfg['name'],'objectId':'osm:'+k,'poiId':cfg['poiId'],'sourceKeys':[k],'source':memorial_doc['source'],'photo':memorial_doc['photo'],'frame':f,'sourceRegion':region(precinct),'baseY':round(base,6),'owner':f'{math.floor(centre[0]/1024)}_{math.floor(centre[1]/1024)}','shape':'source-compound','palette':{**PALETTE['academy'],'stone':0xb8b7ac,'shaft':0xe2ded1,'wood':0x50433a,'metal':0x424a45},'floors':[],'shells':[],'columns':[],'windows':[],'roofs':[],'stairs':[],'paths':[],'signs':[],'extras':[],'claims':{'rawSourceNode':n,'rawSourceHeight':None,'memorial':{'heightTextClaim':cfg['heightTextClaim'],'mainFlights':layout['flightCount'],'upperAreaMetres2Estimated':round(precinct.area,2),'reconstruction':cfg['provenance']}}};sites.append(s);used[k]={'node':n,'height':None,'provenance':{'method':'node-has-no-height-claim'}}
 count=layout['flightCount'];run=(layout['bottomFront']-layout['front']-layout['landingLength']*(count-1))/count;level_ids=[]
 for i in range(count+1):
  y=base+rise*i/count;level='terrace-'+str(i);level_ids.append(level)
  if i==0:shape=rect(axis-5,layout['bottomFront'],axis+5,layout['bottomFront']+3)
  elif i==count:shape=precinct
  else:
   lower=layout['bottomFront']-(run+layout['landingLength'])*i+layout['landingLength'];shape=rect(axis-6,lower-layout['landingLength'],axis+6,lower)
  floor(s,shape,y,['山路接点','第一歇台','第二歇台','上层拜台'][i],level)
  if i==0:s['floors'][-1]['groundConnection']='flush'
 points=[{'point':wp(axis,layout['bottomFront']+1.4),'level':level_ids[0]},{'point':wp(axis,layout['bottomFront']),'level':level_ids[0]}]
 for i in range(count):
  start=layout['bottomFront']-(run+layout['landingLength'])*i;end=start-run;lo=wp(axis,start);hi=wp(axis,end)
  s['stairs'].append({'id':'main-flight-'+str(i),'from':{'point':lo,'level':level_ids[i]},'to':{'point':hi,'level':level_ids[i+1]},'width':layout['flightWidth'],'landingLength':layout['stairLanding'],'maxRiser':layout['maxRiser'],'treadThicknessRatio':1})
  if i:points.append({'point':lo,'level':level_ids[i]})
  points.append({'point':hi,'level':level_ids[i+1]})
 points.append({'point':wp(axis,6),'level':level_ids[-1]});s['paths']=[{'id':'source-arrival','role':'entrance','width':2.4,'points':[{'point':source_entry,'level':level_ids[0]},{'point':wp(axis,layout['bottomFront']+.4),'level':level_ids[0]}]},{'id':'ascent','role':'observation','width':layout['flightWidth']-.4,'points':points}]
 tour=[(axis,6),(10,6),(10,-14),(-10,-14),(-10,6),(axis,6)];s['paths'].append({'id':'terrace-tour','role':'observation','width':2.2,'points':[{'point':wp(u,v),'level':level_ids[-1]}for u,v in tour]})
 shaft=wp(0,layout['monumentV']);s['extras']=[{'kind':'stone-profile','point':shaft,'frame':f,'bottom':round(top,6),'height':cfg['profileEstimated'][-1]['y'],'sections':cfg['profileEstimated'],'role':'shaft'}]
 # Square fenced base; the public tour stays outside its protected centre.
 fence=rect(-5,layout['monumentV']-5,5,layout['monumentV']+5);opening=rect(-1.7,layout['monumentV']+4.6,1.7,layout['monumentV']+5.3);boundary=fence.boundary.buffer(.16,join_style=2).difference(opening)
 for lo,hi in [(0,.6),(1.12,1.28)]:s['shells'].append({'regions':regions(boundary),'from':round(top+lo,6),'to':round(top+hi,6),'role':'stone'})
 for u in [-5,-2.5,2.5,5]:
  for v in [layout['monumentV']-5,layout['monumentV']+5]:s['columns'].append({'point':wp(u,v),'from':round(top,6),'to':round(top+1.4,6),'radius':.17,'role':'stone'})
 for u in [-5,5]:
  for v in [layout['monumentV']-2.5,layout['monumentV'],layout['monumentV']+2.5]:s['columns'].append({'point':wp(u,v),'from':round(top,6),'to':round(top+1.4,6),'radius':.17,'role':'stone'})
 for i,glyph in enumerate('黄公克强之墓'):s['signs'].append({'text':glyph,'point':wp(0,layout['monumentV']+1.12),'y':round(top+6.7-i*.6,6),'axis':f['u'],'normal':f['v'],'width':.46,'background':'#473d32','color':'#d0b97d'})
 occupied=[Polygon(r['polygon'],r['holes'])for fl in s['floors']for r in fl['regions']]
 for stair in s['stairs']:occupied.append(LineString([stair['from']['point'],stair['to']['point']]).buffer(stair['width']/2+.12,cap_style=3))
 s['sourceRegion']=region(unary_union(occupied));s['heightMeters']=round(top-base+cfg['profileEstimated'][-1]['y'],6);s['claims']['memorial'].update({'datumRiseMetresEstimated':round(rise,6),'mainFlightRunMetres':round(run,6),'sourceFootway':'way/'+str(cfg['sourceFootway']['id']),'sourceRepresentative':centre,'rawDEMPreserved':True})

# Source visitor precincts retain access claims separately from game admission.
visitor_path=ROOT/'data/authoring/visitor-precinct-r129/layout.json'
visitor_source=ROOT/'data/authoring/visitor-precinct-r129/source-regions.json'
cfg=json.loads(visitor_path.read_text(encoding='utf-8'));records={v['key']:v for v in json.loads(visitor_source.read_text(encoding='utf-8'))['rows']}
parent=records[cfg['parent']];outline=Polygon(parent['polygon']);sf={'centre':outline.centroid.coords[0],'u':[1,0],'v':[0,1]}
gate=cfg['gate'];gate_y=round(ground(*gate['point'])+.22,6);s={'id':cfg['id'],'name':cfg['name'],'objectId':'osm:'+cfg['parent'],'poiId':cfg['poiId'],'sourceKeys':[],'source':cfg['source'],'photo':cfg['photo'],'frame':sf,'sourceRegion':region(outline),'baseY':gate_y,'owner':f"{math.floor(outline.centroid.x/1024)}_{math.floor(outline.centroid.y/1024)}",'shape':'source-compound','palette':cfg['palette'],'floors':[],'shells':[],'columns':[],'windows':[],'roofs':[],'stairs':[],'paths':[],'signs':[],'extras':[],'claims':{'sourceSiteRegion':region(outline),'visitorAdmission':{'gameAccess':'visitors','sourceAccessUnmodified':True,'sourceRoutes':[records[k]for k in cfg['visitorPaths']],'basis':cfg['source']},'dimensionsEstimated':cfg['estimates'],'reuseDecision':cfg['reuseDecision']}}
sites.append(s)
# Forecourt uses the mapped southern paths, not a rectangular whole-site slab.
front_keys=[k for k in cfg['visitorPaths']if max(p[1]for p in records[k]['polygon'])>-3090 and min(p[1]for p in records[k]['polygon'])>-3090]
front_lines=[LineString(records[k]['polygon'])for k in front_keys];forecourt=unary_union([line.buffer(float(records[k]['tags'].get('width',4))/2+.1,cap_style=2,join_style=2)for k,line in zip(front_keys,front_lines)])
arrival=[[-2705.51,-2994.5],gate['point'],records['way/448802442']['polygon'][0]];forecourt=forecourt.union(LineString(arrival).buffer(2.1,cap_style=2,join_style=2))
gate_lanes=[LineString([[gate['point'][0]+offset,gate['point'][1]+5.8],[gate['point'][0]+offset,gate['point'][1]-6.9]])for offset in gate['openingCentres']]
forecourt=forecourt.union(unary_union([line.buffer(w/2+.15,cap_style=2)for line,w in zip(gate_lanes,gate['openingWidths'])])).union(box(gate['point'][0]-7.5,gate['point'][1]-8,gate['point'][0]+7.5,gate['point'][1]-5.8))
front_level=floor(s,forecourt,gate_y,'山门与前庭','front-court');s['floors'][-1]['groundConnection']='flush'
s['paths'].append({'id':'street-gate','role':'entrance','width':3,'points':[{'point':p,'level':front_level}for p in arrival]})
for i,line in enumerate(gate_lanes):s['paths'].append({'id':'gate-bay-'+str(i),'role':'entrance','width':gate['openingWidths'][i]-.3,'points':[{'point':list(p),'level':front_level}for p in line.coords]})
for k in front_keys:s['paths'].append({'id':'source-'+k[4:],'role':'observation','width':2.8,'points':[{'point':p,'level':front_level}for p in records[k]['polygon']]})
# Upper courts are limited to actual halls and linking public bands. Individual
# hall bases share this source datum; roofs never acquire the courtyard holes.
upper_y=round(max(ground(-2707,-3118),ground(-2707,-3151),ground(-2709,-3184))+.22,6)
east_points=records['way/448802434']['polygon'];ea,eb=east_points[-2:];el=math.dist(ea,eb);east_landing=[eb[0]+(ea[0]-eb[0])*18/el,eb[1]+(ea[1]-eb[1])*18/el];upper_lines=[LineString(records['way/448802431']['polygon']),LineString([*east_points[:-1],east_landing])]
upper=unary_union([line.buffer(2.2,cap_style=2,join_style=2)for line in upper_lines])
hall_records=[]
for recipe in cfg['halls']:
 k=recipe['key'];rec=records[k];poly=Polygon(rec['polygon']);hf=frame(poly);is_tower=rec['tags'].get('name')in ['钟楼','鼓楼'];is_front=is_tower or recipe.get('forecourt',False);y=gate_y if is_front else upper_y;level=front_level if is_front else 'upper-court'
 s['sourceKeys'].append(k);used[k]={'polygon':region(poly),'height':6,'provenance':{'method':'default-estimate','rawHeightTag':None,'source':k}}
 if not is_front:upper=upper.union(poly);court=box(poly.bounds[0]-.4,poly.bounds[3],poly.bounds[2]+.4,poly.bounds[3]+5.3);upper=upper.union(court);all_peers=[Polygon(b.get('sourceFootprint',b)['polygon'],b.get('sourceFootprint',b).get('holes',[]))for ch in [chunk(-3,-4),chunk(-3,-3)]for b in ch['buildings']];route_source={'id':'448802431','kind':'pedestrian','points':[[p[0],upper_y,p[1]]for p in records['way/448802431']['polygon']]};target=[hf['centre'][0],poly.bounds[3]+2.5];local_peers=[p for p in all_peers if p.distance(Point(*target))<90];cost,road,route=public_approach(target,local_peers,[route_source],2.4);link=LineString(route);upper=upper.union(link.buffer(1.6,cap_style=2,join_style=2));s['paths'].append({'id':'hall-'+k[4:],'role':'observation','width':2.4,'points':[{'point':list(p),'level':level}for p in link.coords]})
 else:floor(s,poly,gate_y,recipe['name']+'台基',k[4:]);s['floors'][-1]['groundConnection']='flush'
 for j,(eave,top,inset)in enumerate(recipe['eaves']):
  body=poly.buffer(-inset,join_style=2);gate_lanes=unary_union([LineString([[gate['point'][0]+o,gate['point'][1]-8],[gate['point'][0]+o,gate['point'][1]+4]]).buffer(w/2+.65,cap_style=2)for o,w in zip(gate['openingCentres'],gate['openingWidths'])])if recipe.get('forecourt')else None;shell(s,body,y+(0 if j==0 else recipe['eaves'][j-1][0]+.5),y+eave,openings=gate_lanes)
  cap=body.buffer(.4,join_style=2)
  if j<len(recipe['eaves'])-1:cap=cap.difference(poly.buffer(-recipe['eaves'][j+1][2],join_style=2))
  first=len(s['roofs']);roof(s,cap,y+eave,y+top,recipe['roof'])
  for roof_record in s['roofs'][first:]:roof_record['sourceKey']=k
 # Stone porch columns and lattice door panels read separately from wall colour.
 for c in s['columns']:
  if poly.buffer(.2).covers(Point(*c['point'])):c['role']='stone'
 name=recipe['name'];p0=[hf['centre'][0],poly.bounds[3]-2.2];s['signs'].append({'text':name,'point':p0,'y':y+3.8,'axis':[1,0],'normal':[0,1],'width':min(3.6,poly.bounds[2]-poly.bounds[0]-3)})
 hall_records.append({'sourceKey':k,'name':name,'sourceRegion':region(poly),'rawHeight':6,'rawHeightMethod':'default-estimate','roofBandsEstimated':recipe['eaves'],'photo':recipe.get('photo',cfg['photo'])})
floor(s,upper,upper_y,'中轴三殿与环院游线','upper-court');s['floors'][-1]['groundConnection']='flush'
for k in ['way/448802431','way/448802434']:
 points=[{'point':p,'level':'upper-court'}for p in records[k]['polygon']]
 if k=='way/448802434':points=[*points[:-1],{'point':east_landing,'level':'upper-court'},{'point':eb,'level':front_level}]
 s['paths'].append({'id':'source-'+k[4:],'role':'observation','width':2.8,'points':points})
s['stairs'].append({'id':'east-court-flight','from':{'point':eb,'level':front_level},'to':{'point':east_landing,'level':'upper-court'},'width':3.4,'landingLength':.6,'maxRiser':.16})
# A real source pedestrian joins the two terrain datums; local grade is a
# reconstruction estimate. Its complete run provides both stairs and support.
lower=records['way/448802435']['polygon'][0];upper_start=records['way/448802435']['polygon'][1];flight_end=[upper_start[0],upper_start[1]+7];s['stairs'].append({'id':'court-flight','from':{'point':lower,'level':front_level},'to':{'point':flight_end,'level':'upper-court'},'width':3.4,'landingLength':.6,'maxRiser':.16})
floor(s,LineString([flight_end,upper_start]).buffer(2.2,cap_style=2,join_style=2),upper_y,'前庭北接点','upper-junction')
s['paths'].append({'id':'court-transition','role':'observation','width':2.8,'points':[{'point':lower,'level':front_level},{'point':flight_end,'level':'upper-court'},{'point':upper_start,'level':'upper-court'}]})
gate_frame={'u':[1,0],'v':[0,1]};openings=[{'centre':c,'width':w,'springHeight':h}for c,w,h in zip(gate['openingCentres'],gate['openingWidths'],gate['springHeights'])]
s['extras'].append({'kind':'arched-portal','point':gate['point'],'frame':gate_frame,'width':gate['width'],'depth':gate['depth'],'bottom':gate_y,'height':4.8,'openings':openings,'role':'stone'})
# Three stepped front panels and small tiled caps preserve the unequal bays.
for i,(cx,w,h)in enumerate([(-5.6,5,6.2),(0,6.2,8.4),(5.6,5,6.2)]):
 x,z=gate['point'];panel=box(x+cx-w/2,z-.375,x+cx+w/2,z+.375);s['shells'].append({'regions':regions(panel),'from':gate_y+4.8,'to':gate_y+h-.6,'role':'stone'});roof(s,panel.buffer(.28,join_style=2),gate_y+h-.6,gate_y+h,'ochreRoof')
 s['shells'].append({'regions':regions(box(x+cx-w/2+.25,z+.39,x+cx+w/2-.25,z+.46)),'from':gate_y+4.9,'to':gate_y+h-.9,'role':'gateWall'})
s['signs'].append({'text':'古开福寺','point':[gate['point'][0],gate['point'][1]+.51],'y':gate_y+6.5,'axis':[1,0],'normal':[0,1],'width':4.8,'background':'#9b8052','color':'#eee0ad'})
side_gap=LineString([[gate['point'][0]-1.8,gate['point'][1]],[gate['point'][0]+1.8,gate['point'][1]]]).buffer(1.2,cap_style=2)
# Low front enclosure segments frame the observed gate without inventing an
# inaccessible full-site perimeter from a place-of-worship area polygon.
for a,b in [(-2752,gate['point'][0]-9),(gate['point'][0]+9,-2660)]:
 q=box(a,gate['point'][1]-.3,b,gate['point'][1]+.3);s['shells'].append({'regions':regions(q),'from':gate_y,'to':gate_y+2.7,'role':'gateWall'});roof(s,q.buffer(.12,join_style=2),gate_y+2.7,gate_y+3.1,'ochreRoof')
# A source-bound high hall has two eaves, not an inferred upper public storey.
east_hall_path=ROOT/'data/authoring/kaifu-east-hall-r130/layout.json'
east=json.loads(east_hall_path.read_text(encoding='utf-8'));east_records={p['key']:p for p in east['sourceObjects']};hall=east_records[east['key']];q=Polygon(hall['polygon']);f=frame(q);lq=local(q,f);u0,v0,u1,v1=lq.bounds;hu=(u1-u0)/2;hv=(v1-v0)/2;wp=lambda u,v:worldpoint(f,u,v);rect=lambda a,b,c,d:world(box(a,b,c,d),f)
s['sourceKeys'].append(east['key']);used[east['key']]={'polygon':region(q),'height':6,'provenance':{'method':'default-estimate','rawHeightTag':None,'source':east['key']}}
s['palette'].update({'paintBlue':0x426f84,'paintGreen':0x789787,'paintCream':0xd2c8a2,'doorRed':0x863f35})
native_access=next(r for r in chunk(-3,-4)['roads']if r['id']==east['courtDatum']['sourceRoad']);court_y=native_access['points'][east['courtDatum']['pointIndex']][1];terrace_y=round(court_y+east['terraceRiseMetresEstimated'],6);flight_top=v1+2.3;flight_bottom=flight_top+east['stairRunMetresEstimated'];cut=rect(-east['stairWidthMetresEstimated']/2-.12,flight_top-.02,east['stairWidthMetresEstimated']/2+.12,flight_bottom+.1)
terrace=q.buffer(.55,join_style=2).union(rect(-16,v1-.1,16,v1+3.1)).difference(cut)
floor(s,terrace,terrace_y,'大悲殿台地','dabei-terrace')
source_path=east_records['way/448802443'];source_line=LineString(source_path['polygon'][1:]);court=rect(-18,flight_bottom-.4,18,v1+17).difference(q.buffer(.55,join_style=2)).difference(cut)
floor(s,court,court_y,'大悲殿前坪与东侧绕殿路','dabei-court');s['floors'][-1]['groundConnection']='flush'
s['paths'].append({'id':'dabei-source-circuit','role':'observation','width':2.8,'points':[{'point':p,'outdoor':True}for p in source_path['polygon'][1:]]})
bottom=wp(0,flight_bottom);top=wp(0,flight_top);junction=source_line.interpolate(source_line.project(Point(*bottom)));s['paths'].append({'id':'dabei-approach','role':'observation','width':3,'points':[{'point':list(junction.coords[0]),'outdoor':True},{'point':bottom,'level':'dabei-court'}]})
approach=LineString([list(junction.coords[0]),bottom]).buffer(2,cap_style=2,join_style=2);floor(s,approach,court_y,'大悲殿台阶前接点','dabei-junction');s['floors'][-1]['groundConnection']='flush'
s['stairs'].append({'id':'dabei-front-flight','from':{'point':bottom,'level':'dabei-court'},'to':{'point':top,'level':'dabei-terrace'},'width':east['stairWidthMetresEstimated'],'landingLength':.6,'maxRiser':.16})
s['paths'].append({'id':'dabei-entry','role':'observation','width':3,'points':[{'point':bottom,'level':'dabei-court'},{'point':top,'level':'dabei-terrace'},{'point':wp(0,v1-1.35),'level':'dabei-terrace'}]})
col=east['colonnade'];porch_inset=(col['wallInset']-col['wallProjection']+col['columnInset']+col['columnRadius']+col['footOverhang'])/2;porch_v=v1-porch_inset;porch_u=hu-porch_inset;loop=[(0,porch_v),(-porch_u,porch_v),(-porch_u,-hv+porch_inset),(porch_u,-hv+porch_inset),(porch_u,porch_v),(0,porch_v)]
s['paths'].append({'id':'dabei-colonnade','role':'observation','width':1.1,'points':[{'point':wp(u,v),'level':'dabei-terrace'}for u,v in loop]})
bands=east['roofBandsMetresEstimated'];door_open=rect(-3.1,v1-3,3.1,v1+1)
shell_start=len(s['shells']);column_start=len(s['columns']);window_start=len(s['windows']);shell(s,q,terrace_y,terrace_y+bands['lowerEave']-.2,wall_openings=door_open,column_radius=col['columnRadius'])
# Keep a single tall enclosure and a clerestory; there is no upper floor deck.
upper=q.buffer(-3.3,join_style=2);shell(s,upper,terrace_y+bands['lowerThroat'],terrace_y+bands['upperEave']-.25)
for c in s['columns'][column_start:]:c['role']='wood'
# Photo-observed central door leaves stay clear, while lattice rows use the
# existing window producer with metre-spaced bars instead of apartment panes.
for w in s['windows'][window_start:]:
 base=terrace_y if w['from']<terrace_y+bands['lowerEave']else terrace_y+bands['lowerThroat'];w['from']=base+(1.15 if base==terrace_y else .15);w['to']=base+(4.1 if base==terrace_y else 1.4);w['mullionSpacing']=.3;w['railHeights']=[base+y for y in ([1.4,2,2.6,3.2,3.8]if base==terrace_y else[.5,.9,1.2])]
 # Panels cover their full lower sill in red; the centre portal is a true void.
 x,z=w['point'];tx,tz=w['axis'];nx,nz=-tz,tx;panel=Polygon([[x+tx*u+nx*v,z+tz*u+nz*v]for u,v in [(-w['width']/2,-.18),(w['width']/2,-.18),(w['width']/2,.18),(-w['width']/2,.18)]])
 if panel.intersects(door_open):w['to']=w['from'];continue
 s['shells'].append({'regions':regions(panel),'from':base+.12,'to':base+1.15,'role':'wood'})
# A common frame describes both the curved skirt and the upper hip/gable cap.
roof_profiles=[{'id':'dabei-lower-roof','halfU':hu+.8,'halfV':hv+.8,'innerU':hu-3.3,'innerV':hv-3.3,'from':bands['lowerEave'],'to':bands['lowerThroat'],'gable':False,'cornerLift':1.05},{'id':'dabei-upper-roof','halfU':hu-1.8,'halfV':hv-1.8,'innerU':hu-7.4,'innerV':0,'from':bands['upperEave'],'to':bands['top'],'gable':True,'cornerLift':.9}]
for profile in roof_profiles:
 rgn=rect(-profile['halfU'],-profile['halfV'],profile['halfU'],profile['halfV']);s['roofs'].append({'id':profile['id'],'sourceKey':east['key'],'region':region(rgn),'from':terrace_y+profile['from'],'to':terrace_y+profile['to'],'halfSpan':profile['halfV'],'role':'ochreRoof','profile':{**{k:profile[k]for k in ['halfU','halfV','innerU','innerV','gable','cornerLift']},'kind':'hip-gable','frame':f,'soffitRole':'paintGreen','gableRole':'paintCream'}})
for lo,hi,role,inset in [(5.8,6.25,'paintGreen',.65),(6.25,6.6,'paintBlue',.65),(8.9,9.35,'paintCream',3.4),(10.3,10.75,'paintBlue',3.4)]:
 outer=q.buffer(-inset,join_style=2);ring=outer.difference(outer.buffer(-.28,join_style=2));s['shells'].append({'regions':regions(ring),'from':terrace_y+lo,'to':terrace_y+hi,'role':role})
s['signs'].append({'text':'大悲殿','point':wp(0,v1-.2),'y':terrace_y+5.15,'axis':f['u'],'normal':f['v'],'width':5.8})
hall_records.append({'sourceKey':east['key'],'name':east['name'],'sourceRegion':region(q),'rawHeight':6,'rawHeightMethod':'default-estimate','roofBandsEstimated':bands,'photo':east['source']})
occupied_finishes=unary_union([Polygon(r['polygon'],r['holes'])for fl in s['floors']for r in fl['regions']]);s.setdefault('groundApproaches',[]).append({'id':'dabei-source-paving','regions':regions(source_line.buffer(2.0,cap_style=2,join_style=2).difference(occupied_finishes))})
s['claims']['eastHall']={'heightDecision':east['heightDecision'],'courtDatum':{**east['courtDatum'],'point':native_access['points'][0],'adoptedY':court_y,'westernCourtY':upper_y},'colonnade':{**col,'centreInset':porch_inset},'sourceKey':east['key'],'sourceTags':hall['tags'],'photo':east['source'],'photoPosition':east['photoPosition'],'sourceVisitorRoute':source_path,'singleHighHall':True,'publicFloors':['dabei-terrace'],'roofCount':2,'roofBandsMetresEstimated':bands,'terraceRiseEstimated':east['terraceRiseMetresEstimated'],'stairsEstimated':True,'estimates':east['estimated'],'reuse':east['reuse']}

s['buildingRegions']=[h['sourceRegion']for h in hall_records];s['occupationRegions']=regions(unary_union([Polygon(r['polygon'],r['holes'])for f in s['floors']for r in f['regions']]+[Polygon(r['region']['polygon'],r['region']['holes'])for r in s['roofs']]))
s['claims']['halls']=hall_records;s['claims']['gate']={**gate,'openings':openings,'photo':cfg['photo'],'estimated':True};s['claims']['decision']='Retained source hall footprints, private-tagged source visitor routes and attributed photos; geometry, local levels and public admission are explicit reconstruction estimates.'

# Historic street envelopes keep exact source footprints, descriptive width
# claims and exterior access separate. The same wall/roof/window factory is
# instantiated for both districts; named monuments override only their profile.
street_input=ROOT/'data/authoring/historic-streets-r131/layout.json'
street_cfg=json.loads(street_input.read_text(encoding='utf8'));street_objects={q['key']:q for q in street_cfg['sourceObjects']}
for key,b in street_cfg['sourceBuildings'].items():
 q=b.get('sourceFootprint',b);claims[key]=(Polygon(q['polygon'],q.get('holes',[])),b)

def street_datum(s,p,label,key):
 y=round(datum(p),6);i=floor(s,p,y,label,key);s['floors'][-1].update(groundConnection='flush',groundBlendMetres=.6);return y,i

def street_window(s,a,b,y,height,role='dark',spacing=2.8,rows=2):
 dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz)
 if length<1.3:return
 axis=[dx/length,dz/length];n=max(1,int(length/spacing))
 for row in range(rows):
  low=y+.9+row*height/rows;high=min(y+height-.35,low+1.65)
  for j in range(n):
   at=(j+.5)*length/n;s['windows'].append({'point':[a[0]+axis[0]*at,a[1]+axis[1]*at],'axis':axis,'width':min(1.6,length/n*.64),'from':low,'to':high,'role':role,'frameRole':'wood','mullionSpacing':.34,'railHeights':[(low+high)/2]})

def historic_envelope(s,key,height=None,wall_role='wall',firewall=False):
 p,b=source(key);s['sourceKeys'].append(key);y,level=street_datum(s,p,'历史建筑外部基准',key[4:]);f=frame(p);lp=local(p,f);u0,v0,u1,v1=lp.bounds;height=round(max(4.3,min(10.5,b['height'])) if height is None else height,3)
 s['shells'].append({'regions':regions(p.difference(p.buffer(-.26,join_style=2))),'from':y,'to':y+height,'role':wall_role})
 # A party firewall screens the gable. Its roof ends stay behind that wall;
 # a full outward buffer would draw a triangular fascia across its stepped face.
 cap=p.buffer(.25,join_style=2)
 if firewall:cap=cap.intersection(world(box(u0+.20,v0-.3,u1-.20,v1+.3),f))
 before=len(s['roofs']);roof(s,cap,y+height,y+height+1.7)
 for cap in s['roofs'][before:]:cap.update(sourceKey=key,ridge={'centre':f['centre'],'normal':f['v'],'halfSpan':(v1-v0)/2+.25})
 ps=list(p.exterior.coords)
 for a,bp in zip(ps,ps[1:]):street_window(s,a,bp,y,height,rows=max(1,round(height/3)))
 # A three-step party firewall belongs to the source roof ends, not a tall
 # ornamental rectangle stretched across an entire alley or a public doorway.
 if firewall:
  for side in [u0,u1]:
   for j,(a,bp)in enumerate(zip([v0-.1,v0+(v1-v0)*.25,v0+(v1-v0)*.75],[v0+(v1-v0)*.25,v0+(v1-v0)*.75,v1+.1])):
    top=y+height+[.65,1.95,.65][j];band=world(box(side-.13,a,side+.13,bp),f);s['shells'].append({'regions':regions(band),'from':y+height-.1,'to':top,'role':wall_role});roof(s,band.buffer(.08,join_style=2),top,top+.10)
    s['roofs'][-1]['sourceKey']=key
 s['buildingRegions'].append(region(p));s['occupationRegions'].append(region(p));s['claims']['historicBuildings'].append({'sourceKey':key,'sourceRegion':region(p),'rawHeight':b['height'],'heightProvenance':b['heightProvenance'],'eaveHeightEstimated':height,'roofRiseEstimated':1.7,'finishedY':y,'type':'historic-envelope-estimate'})
 return p,y,f,level

def street_site(id,name,key,poi,main,sidekeys,photo,source_url):
 s,p=make(id,name,key,poi,source_url,photo,base=round(datum(claims[key][0]),6));s['sourceKeys']=[];s['publicInterior']=False;s['buildingRegions']=[];s['occupationRegions']=[];s['palette'].update(roof=0x515957,wall=0xd9d7cb,wood=0x514032,stone=0xb4afa2,brick=0x916e59)
 line=LineString(street_objects[main]['polygon']);identity=line.buffer(24,cap_style=2,join_style=2);s['sourceRegion']=region(identity);s['owner']=f'{math.floor(line.centroid.x/1024)}_{math.floor(line.centroid.y/1024)}';s['objectId']='osm:'+main;s['claims']['historicBuildings']=[];s['claims']['sourceStreet']={'key':main,'geometry':street_objects[main],'widthClaim':street_cfg['widths'][main]};s['claims']['dimensionsEstimated']=street_cfg['estimates'];s['roadProfiles']=[{'sourceKey':main,**street_cfg['widths'][main]}]
 for i,k in enumerate([main,*sidekeys]):
  original=street_objects[k]['polygon'];reverse=i>0 and Point(original[-1]).distance(line)<Point(original[0]).distance(line);ps=original[::-1]if reverse else original
  width=street_cfg['widths'].get(k,{}).get('width',2.4);s['paths'].append({'id':'source-'+k[4:],'role':'entrance'if i==0 else'observation','width':min(3,width),'sourceKey':k,'sourceDirection':'reversed-to-main-street'if reverse else'retained','points':[{'point':q,'outdoor':True}for q in ps]});s['occupationRegions'].extend(regions(LineString(ps).buffer(width/2,cap_style=2,join_style=2)))
  if k!=main:s['roadProfiles'].append({'sourceKey':k,'surface':'sett','source':source_url,'scope':'documented stone street/lanes; width and geometry retain source defaults'})
 # A street has public arrivals at both source endpoints. A preferred target
 # at one end does not stand in for access from the opposite end of the city.
 end=street_objects[main]['polygon'][-2:][::-1]
 s['paths'].append({'id':'opposite-main-entrance','role':'entrance','width':3,'points':[{'point':q,'outdoor':True}for q in end]})
 return s

s=street_site('taiping-historic-street','太平街','way/1382705166','cs-prd-70eee17876','way/445814171',['way/542992631','way/1505325611','way/1505325612'],street_cfg['photos']['gate'],street_cfg['sources']['taiping'])
for i,key in enumerate(street_cfg['taipingBuildings']):historic_envelope(s,key,firewall=i%4==0)
gate_p,gate_b=source('way/1382705166');s['sourceKeys'].append('way/1382705166');gf=frame(gate_p);gl=local(gate_p,gf);gu0,gv0,gu1,gv1=gl.bounds;gy=s['baseY'];gate_width=gu1-gu0
piers=[]
for j,u in enumerate([-gate_width/2+.4,-3.7,3.7,gate_width/2-.4]):
 q=world(box(u-.34,-.48,u+.34,.48),gf);piers.append(q);height=9.5 if j in[1,2]else 8
 s['shells'].append({'regions':regions(q),'from':gy,'to':gy+height,'role':'stone'});s['columns'].append({'point':worldpoint(gf,u,0),'from':gy+height,'to':gy+height+.75,'radius':.26,'role':'stone'})
 for y,h,w,d in [(0,.42,.58,.72),(height-.35,.35,.48,.58)]:s['shells'].append({'regions':regions(world(box(u-w,-d,u+w,d),gf)),'from':gy+y,'to':gy+y+h,'role':'stone'})
floor(s,unary_union(piers),gy,'牌坊柱基','gate-piers');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=.6)
for a,bp,lo,hi in [(-3.7,3.7,5.2,7.45),(-gate_width/2+.4,-3.7,4.1,5.65),(3.7,gate_width/2-.4,4.1,5.65)]:
 s['shells'].append({'regions':regions(world(box(a,-.3,bp,.3),gf)),'from':gy+lo,'to':gy+hi,'role':'stone'})
 cap=world(box(a-.35,-1.0,bp+.35,1.0),gf);roof(s,cap,gy+hi+.15,gy+hi+.60);s['roofs'][-1].update(sourceKey='way/1382705166',ridge={'centre':gf['centre'],'normal':gf['v'],'halfSpan':1})
 # Short stacked stone brackets follow the actual three lintel bays.
 for u in [a+(bp-a)*t for t in [.15,.38,.62,.85]]:
  for j in range(3):s['shells'].append({'regions':regions(world(box(u-.12-j*.07,-.45-j*.13,u+.12+j*.07,.45+j*.13),gf)),'from':gy+hi-.24+j*.14,'to':gy+hi-.10+j*.14,'role':'stone'})
s['signs'].append({'text':'太平老街','point':worldpoint(gf,0,-.38),'axis':gf['u'],'normal':[-gf['v'][0],-gf['v'][1]],'width':4.4,'y':gy+6.25,'background':'#9b9689','color':'#d9b960'});s['buildingRegions'].append(region(gate_p));s['occupationRegions'].extend(regions(unary_union(piers)));s['claims']['gate']={'key':'way/1382705166','frame':gf,'centreClearWidthEstimated':6.72,'centreClearHeightEstimated':5.2,'source':street_cfg['photos']['gate'],'sourceRegion':region(gate_p)}

# The Jia Yi point lies in the retained small street-front building. Broader
# courtyards have not been inferred from a POI dot or assigned invented rooms.
s,p=make('jiayi-front','贾谊故居','way/1561869870','cs-prd-94383b3f5e',street_cfg['sources']['jiayi'],street_cfg['photos']['jiayi'],base=round(datum(claims['way/1561869870'][0]),6));s['objectId']='osm:node/8263101817';s['sourceKeys']=[];s['buildingRegions']=[];s['occupationRegions']=[];s['publicInterior']=False;s['claims']['historicBuildings']=[];s['palette'].update(wall=0x7c8077,brick=0x7c8077,wood=0x3d322b,roof=0x4c5451,stone=0xc5c0af)
p,y,f,level=historic_envelope(s,'way/1561869870',height=5.2,wall_role='brick',firewall=True);lp=local(p,f);u0,v0,u1,v1=lp.bounds
# Actual front faces the main street to the west. Keep door and plaque on
# that plane; the source's nearby bus-stop name is not a building entrance.
front=min(list(p.exterior.coords)[:-1],key=lambda q:q[0]);cx=p.bounds[0]-.025;cz=p.centroid.y
# This memorial facade is a brick screen with two blind stone panels. Keep
# automatic residential windows on the other sides only; the instance defines
# the doorway face rather than adding another detail over conflicting windows.
s['windows']=[w for w in s['windows'] if w['point'][0]>p.bounds[0]+1]
for dz in [-5.25,5.25]:s['shells'].append({'regions':regions(box(cx-.13,cz+dz-1.35,cx+.05,cz+dz+1.35)),'from':y+1,'to':y+3.55,'role':'stone'})
cap_f={'centre':[cx-.48,cz],'u':[0,1],'v':[-1,0]};cap_p=world(box(-2.7,-.72,2.7,.72),cap_f)
s['roofs'].append({'id':'jiayi-door-cap','sourceKey':'way/1561869870','region':region(cap_p),'from':y+4.75,'to':y+5.60,'halfSpan':.72,'role':'roof','profile':{'kind':'hip-gable','frame':cap_f,'halfU':2.7,'halfV':.72,'innerU':1.8,'innerV':0,'gable':False,'cornerLift':.30,'soffitRole':'wood'}})
for dz in [-2.15,2.15]:s['shells'].append({'regions':regions(box(cx-.18,cz+dz-.15,cx+.18,cz+dz+.15)),'from':y,'to':y+3.2,'role':'stone'})
s['shells'].append({'regions':regions(box(cx-.18,cz-2.3,cx+.18,cz+2.3)),'from':y+3.1,'to':y+3.65,'role':'stone'});s['windows'].append({'point':[cx-.03,cz],'axis':[0,1],'width':3.9,'from':y+.05,'to':y+3.1,'role':'wood','frameRole':'wood','mullionSpacing':.65})
s['signs'].append({'text':'贾谊故居','point':[cx-.25,cz],'axis':[0,1],'normal':[-1,0],'width':3.2,'y':y+4.05,'background':'#b9b5a8','color':'#34382e'});s['paths']=[{'id':'street-threshold','role':'entrance','width':2.2,'points':[{'point':[-3314,cz],'outdoor':True},{'point':[p.bounds[0]-1.2,cz],'outdoor':True}]}];s['claims']['binding']={'pointKey':'node/8263101817','sourceKey':'way/1561869870','relation':'point-contained-in-retained-footprint','interior':'exterior reconstruction only'}

s=street_site('chaozong-historic-street','潮宗街文化旅游区','way/1262659651','cs-a-2025-0251','way/185145060',['way/1523744469','way/1523744478','way/1523744480','way/1523744481','way/185145064'],street_cfg['photos']['church'],street_cfg['sources']['chaozong']);s['palette'].update(wall=0xc9c6b6,brick=0x8d7662,wood=0x714638,stone=0xc0baaa)
for i,key in enumerate(street_cfg['chaozongBuildings']):historic_envelope(s,key,wall_role='brick',firewall=i%3==0)
p,b=source('way/1262659651');s['sourceKeys'].append('way/1262659651');y,level=street_datum(s,p,'教堂外部基准','church-ground');a,bp=street_objects['way/1262659651']['polygon'][0],street_objects['way/1262659651']['polygon'][-2];dx,dz=bp[0]-a[0],bp[1]-a[1];width=math.hypot(dx,dz);u=[dx/width,dz/width];v=[-u[1],u[0]];f={'centre':[(a[0]+bp[0])/2,(a[1]+bp[1])/2],'u':u,'v':v};wp=lambda x,z:worldpoint(f,x,z)
s['shells'].append({'regions':regions(p.difference(p.buffer(-.28,join_style=2))),'from':y,'to':y+11.7,'role':'brick'});roof(s,p,y+11.7,y+14.2);s['roofs'][-1].update(sourceKey='way/1262659651',ridge={'centre':f['centre'],'normal':u,'halfSpan':width/2})
for j in range(3):
 low=y+.85+j*3.5
 for x in [-width*.32,0,width*.32]:
  if j==0 and x==0:continue
  s['windows'].append({'point':wp(x,-.06),'axis':u,'width':2.45,'from':low,'to':low+2.15,'role':'wood','frameRole':'stone','mullionSpacing':.38,'railHeights':[low+1.05]})
# Horizontal stone bands, vertical pilasters, narrow window surrounds, and the
# stepped central parapet all reuse wall prisms, with the same solid geometry.
for h in [3.45,6.95,10.5]:s['shells'].append({'regions':regions(world(box(-width/2-.1,-.14,width/2+.1,.13),f)),'from':y+h,'to':y+h+.20,'role':'stone'})
for x in [-width/2+.22,-width*.18,width*.18,width/2-.22]:s['shells'].append({'regions':regions(world(box(x-.16,-.21,x+.16,.23),f)),'from':y,'to':y+12.0,'role':'brick'})
for x0,x1,h in [(-width/2,-width*.34,11.8),(-width*.34,-width*.18,12.55),(-width*.18,-width*.08,13.3),(-width*.08,width*.08,13.9),(width*.08,width*.18,13.3),(width*.18,width*.34,12.55),(width*.34,width/2,11.8)]:
 s['shells'].append({'regions':regions(world(box(x0,-.20,x1,.23),f)),'from':y+11.65,'to':y+h,'role':'brick'})
for x0,x1,z0,z1,lo,hi,role in [(-.13,.13,-.28,-.03,12.65,13.7,'wood'),(-.58,.58,-.28,-.03,13.15,13.35,'wood'),(-2.0,2.0,-.20,.20,3.05,3.5,'stone'),(-2.0,-1.7,-.20,.20,0,3.3,'stone'),(1.7,2.0,-.20,.20,0,3.3,'stone')]:s['shells'].append({'regions':regions(world(box(x0,z0,x1,z1),f)),'from':y+lo,'to':y+hi,'role':role})
s['windows'].append({'point':wp(0,-.12),'axis':u,'width':3.3,'from':y+.05,'to':y+3.08,'role':'wood','frameRole':'wood','mullionSpacing':1.1});s['signs'].append({'text':'潮宗街教堂','point':wp(0,-.31),'axis':u,'normal':[-v[0],-v[1]],'width':4.4,'y':y+11.55,'background':'#bdb8a8','color':'#33392e'});s['buildingRegions'].append(region(p));s['occupationRegions'].append(region(p));s['claims']['church']={'sourceKey':'way/1262659651','rawHeight':claims['way/1262659651'][1]['height'],'visualLevels':3,'publicUpperFloors':0,'eaveHeightEstimated':11.7,'ridgeHeightEstimated':14.2,'frontFrame':f,'source':street_cfg['sources']['church']};s['paths'].append({'id':'church-threshold','role':'entrance','width':2.4,'points':[{'point':wp(0,-8.0),'outdoor':True},{'point':wp(0,-1.15),'outdoor':True}]})

# Reference-registered monuments use the existing common solids, floors and
# curved roof sections. A source POI is not a licence to rename a nearby house.
historic_courts_input=ROOT/'data/authoring/historic-courts-r132/layout.json'
hc=json.loads(historic_courts_input.read_text(encoding='utf8'))
for key,b in hc['sourceBuildings'].items():
 q=b.get('sourceFootprint',b);claims[key]=(Polygon(q['polygon'],q.get('holes',[])),b)

def framed_solid(s,f,bounds,lo,hi,role):
 s['shells'].append({'regions':regions(world(box(*bounds),f)),'from':lo,'to':hi,'role':role})

def timber_stage(s,f,width,depth,ground_y,deck_rise,eave_height,total_height):
 # An open stage has a physical raised deck, four timber posts, beams and a
 # separately profiled roof. Its open body never inherits a solid house shell.
 u,v=width/2,depth/2;deck=world(box(-u+.45,-v+.45,u-.45,v-.45),f);deck_y=ground_y+deck_rise
 floor(s,deck,ground_y,'戏台落地基准','ground');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=.5)
 floor(s,deck,deck_y,'演出台基','stage-deck');s['floors'][-1].update(groundConnection='elevated',slabThickness=.30)
 # Sparse piers leave the under-stage openings visible, as in the photograph.
 for x in [-u+.8,0,u-.8]:framed_solid(s,f,(x-.18,-v+.6,x+.18,v-.6),ground_y,deck_y-.30,'stone')
 for x in [-u+1.0,u-1.0]:
  for z in [-v+1.0,v-1.0]:s['columns'].append({'point':worldpoint(f,x,z),'from':deck_y,'to':ground_y+eave_height,'radius':.22,'role':'wood'})
 # Front and side rail bays, top/bottom rails and tight vertical balusters
 # consume the same solid interface used by all courtyard boundary families.
 for side in [-1,1]:
  framed_solid(s,f,(-u+.65,side*(v-.7)-.10,u-.65,side*(v-.7)+.10),deck_y+.12,deck_y+.35,'wood')
  framed_solid(s,f,(-u+.65,side*(v-.7)-.10,u-.65,side*(v-.7)+.10),deck_y+.93,deck_y+1.05,'wood')
  for j in range(math.ceil((width-1.3)/.48)+1):
   x=-u+.65+(width-1.3)*j/math.ceil((width-1.3)/.48);framed_solid(s,f,(x-.045,side*(v-.7)-.045,x+.045,side*(v-.7)+.045),deck_y+.32,deck_y+.94,'wood')
 for x in [-u+1.0,u-1.0]:
  for low,high in [(eave_height-.75,eave_height-.48),(eave_height-.17,eave_height+.12)]:framed_solid(s,f,(x-.18,-v+.8,x+.18,v-.8),ground_y+low,ground_y+high,'wood')
 for z in [-v+1,v-1]:
  for low,high in [(eave_height-.90,eave_height-.45),(eave_height-.15,eave_height+.12)]:framed_solid(s,f,(-u+.8,z-.20,u-.8,z+.20),ground_y+low,ground_y+high,'wood')
  # Geometric bracket clusters remain a metre-scale silhouette, not a texture
  # pasted over the structure. Gold role belongs only to small trim pieces.
  for x in [-u+1+(width-2)*j/10 for j in range(11)]:
   for k in range(3):framed_solid(s,f,(x-.12-.06*k,z-.16-.12*k,x+.12+.06*k,z+.16+.12*k),ground_y+eave_height-.42+.16*k,ground_y+eave_height-.32+.16*k,'gold'if k==1 else'wood')
 cap=world(box(-u,-v,u,v),f);s['roofs'].append({'id':'stage-cap','sourceKey':s['sourceKeys'][0],'region':region(cap),'from':ground_y+eave_height,'to':ground_y+total_height,'halfSpan':v,'role':'roof','profile':{'kind':'hip-gable','frame':f,'halfU':u,'halfV':v,'innerU':u*.48,'innerV':0,'gable':True,'cornerLift':1.15,'soffitRole':'wood','gableRole':'wall'}})
 return deck

c=hc['stage'];p=claims[c['key']][0];street_reference=[-3305.1,325.4];s,_=make('yichun-stage','宜春园古戏台',c['key'],'landmark-yichun-stage',c['source'],c['photo'],base=round(ground(*street_reference),6));y=s['baseY'];f={'centre':c['centre'],'u':[0,1],'v':[-1,0]};s['frame']=f;s['publicInterior']=False;s['palette'].update(roof=0x424c4a,wood=0x62362e,stone=0xb9b6a8,wall=0xd8d5c8,gold=0xb79a53)
deck=timber_stage(s,f,c['widthMetres'],c['depthMetres'],y,1.65,7.55,c['totalHeightMetres'])
s['floors'][0]['regions']=regions(p.union(deck))
# The public forecourt is a finished ground region, not the terrain left
# between a raised stage and unrelated street-front building datums. Bind it
# to the source street approach; keep the stage slab elevated above this plane.
forecourt=box(-3306.6,314.9,-3290.9,330.8).union(box(-3298,315.2,-3284.5,318.4)).difference(deck)
# The public street meets the forecourt below its northern grade. Keep the
# change in height on the mapped street frontage and share it with the
# rendered support plane. These controls are reconstruction estimates.
ramp_start=(-3304.34,304.67452);ramp_turn=330.8;ramp_end=345.61655
# Finished pre-fit street contacts, in local game metres.
ramp_high,ramp_low,ramp_south=48.763,47.10,48.297
ramp_slope=(ramp_low-ramp_high)/(ramp_turn-ramp_start[1])
return_slope=(ramp_south-ramp_low)/(ramp_end-ramp_turn)
if max(abs(ramp_slope),abs(return_slope))>.12:raise ValueError('Yichun street approach exceeds the adopted slope limit')
ramp=box(-3308.7,ramp_start[1],-3302.6,ramp_end)
floor(s,forecourt.difference(ramp),y,'街道前坪与侧街通道','forecourt');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=1.0)
s['groundApproaches']=[{'id':name,'regions':regions(section),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'capMode':'affine','grading':{'targetY':height,'targetPlane':{'origin':list(origin),'gradient':[0,slope]},'blend':2},'estimated':True}
 for name,section,height,origin,slope in [
  ('taiping-street-grade',ramp.intersection(box(-3309,ramp_start[1],-3302,ramp_turn)),ramp_high,ramp_start,ramp_slope),
  ('taiping-street-return',ramp.intersection(box(-3309,ramp_turn,-3302,ramp_end)),ramp_low,(ramp_start[0],ramp_turn),return_slope)]]
# Rear plaster wall and central screen keep the stage frontage open.
framed_solid(s,f,(-5.8,-4.4,5.8,-4.12),y+1.65,y+7.2,'wall');framed_solid(s,f,(-2.3,-4.1,2.3,-3.9),y+1.65,y+6.15,'wood')
s['signs'].append({'text':'宜春园','point':worldpoint(f,0,4.39),'axis':f['u'],'normal':f['v'],'width':2.8,'y':y+6.35,'background':'#60352c','color':'#c4ab66'})
# The side street's white arched portal is a wall with a real void, assembled
# by the existing portal profile (render and collision share these bands).
portal_f={'centre':[-3291.6,316.8],'u':[0,1],'v':[-1,0]};s['extras'].append({'kind':'arched-portal','point':portal_f['centre'],'frame':portal_f,'width':6.5,'height':6.6,'depth':.42,'bottom':y,'role':'wall','openings':[{'centre':0,'width':4.9,'springHeight':3.1}]})
s['signs'].append({'text':'西牌楼','point':[-3291.87,316.8],'axis':[0,1],'normal':[-1,0],'width':1.5,'y':y+6.05,'background':'#d8d5c8','color':'#373b34'})
portal_base=world(box(-3.25,-.24,3.25,.24),portal_f).difference(world(box(-2.45,-1,2.45,1),portal_f));s['buildingRegions']=[region(p)];s['occupationRegions']=regions(deck.union(portal_base).union(forecourt));s['sourceRegion']=region(p.union(deck).union(forecourt).union(world(box(-3.25,-.24,3.25,.24),portal_f)).convex_hull)
s['paths']=[{'id':'street-forecourt','role':'entrance','width':2.4,'points':[{'point':[-3305.1,309.0],'outdoor':True},{'point':[-3305.1,325.4],'outdoor':True},{'point':[-3293.1,325.4],'outdoor':True}]},{'id':'xipailou-passage','role':'observation','width':2.0,'points':[{'point':[-3297.0,316.8],'outdoor':True},{'point':[-3286.0,316.8],'outdoor':True}]}]
s['claims'].update(form='open-four-post-stage',registration=c['registrationBasis'],dimensions={k:c[k]for k in ['widthMetres','depthMetres','totalHeightMetres','dimensionSource']},publicAccess=c['publicAccess'],estimated=hc['estimates'],originalSourceRegion=region(p),reusableFamily='timber-stage / shared solids + profiled roof + elevated slab',publicGroundDatum={'referencePoint':street_reference,'adoptedY':y,'basis':'Source street approach rather than the median of urban DEM inside the stage footprint; forecourt and passage share the plane','passageOffset':'Authored clear strip between source north building and stage, not a replacement of the raw street centreline'})

c=hc['gate'];cx,cz=c['centre'];f={'centre':c['centre'],'u':[0,-1],'v':[1,0]};gate_p=world(box(-2.8,-3.6,2.8,0),f);claims[c['key']]=(gate_p,{'height':5.2,'heightProvenance':{'method':'attributed-photo-estimate','independentMeasurement':False,'source':c['photo']}})
s,_=make('tian-ni-lu-gate','天倪庐·时务学堂故址门楼',c['key'],'landmark-tian-ni-lu-gate',c['source'],c['photo'],base=round(datum(gate_p),6));s['objectId']='amap:'+c['pointId'];s['sourceKeys']=[];s['frame']=f;s['palette'].update(brick=0x986d58,wood=0x663b2b,wall=0xd3cbbb,roof=0x38806e,stone=0xbcb6a8,dark=0x30382d,leaf=0x4c6844)
y=s['baseY'];threshold=y+c['thresholdRiseEstimated'];floor(s,world(box(-2.8,-3.6,2.8,-.2),f),y,'门楼基准','ground');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=.5)
vestibule=world(box(-1.12,-3.15,1.12,.05),f);floor(s,vestibule,threshold,'门内短廊','vestibule');s['floors'][-1].update(groundConnection='elevated',slabThickness=.18)
for b in [(-2.8,-.35,-1.12,0),(1.12,-.35,2.8,0)]:framed_solid(s,f,b,y,y+5.2,'brick')
framed_solid(s,f,(-1.12,-.35,1.12,0),threshold+2.8,y+5.2,'brick')
cap_f={**f,'centre':worldpoint(f,0,.15)};cap=world(box(-3.05,-.9,3.05,.65),cap_f);s['roofs'].append({'id':'gate-cap','region':region(cap),'from':y+3.25,'to':y+4.05,'halfSpan':.8,'role':'roof','profile':{'kind':'hip-gable','frame':cap_f,'halfU':3.05,'halfV':.8,'innerU':2.55,'innerV':0,'gable':False,'cornerLift':.25,'soffitRole':'wood'}})
# Street-facing plaques and the two short physical approach steps are tied to
# one threshold plane. The full estate remains outside this reconstruction.
for text,z,h,w,bg,col in [('天倪庐',.12,4.65,1.65,'#b8b0a0','#744b42'),('高山仰止',.18,2.97,1.75,'#354032','#baa66c')]:s['signs'].append({'text':text,'point':worldpoint(f,0,z),'axis':f['u'],'normal':f['v'],'width':w,'y':y+h,'background':bg,'color':col})
s['paths']=[{'id':'sangui-approach','role':'entrance','width':1.6,'handrails':'none','points':[{'point':[-3064.55,-549.47],'outdoor':True},{'point':[-3061.4,-535.0],'outdoor':True},{'point':worldpoint(f,0,3.0),'outdoor':True},{'point':worldpoint(f,0,.05),'level':'vestibule'},{'point':worldpoint(f,0,-1.8),'level':'vestibule'}]}]
gate_wall=world(box(-2.8,-.35,2.8,0),f);s['buildingRegions']=[region(gate_wall)];s['occupationRegions']=[region(gate_p)];s['claims'].update(registration=c['registrationBasis'],pointId=c['pointId'],registrationCoordinate=hc['registration'][1],publicAccess=c['publicAccess'],estimated=hc['estimates'],extent='gate-only',deferredEstate=hc['deferred']['tianNiLuEstate'],thresholdHandrails={'policy':'none','basis':'Attributed gate photograph shows two short open steps without handrails; common stair rendering and collision consume the same explicit policy'})
s['roadProfiles']=[{'sourceKey':'way/185145080','surface':'sett','source':c['source'],'scope':'Gate photograph and street-walk reference; original width retained'}]

# Seven polygonal body storeys, crown eave and finial share source solids.
yanghu_path=ROOT/'data/authoring/yanghu-precinct-r134/layout.json'
yh=json.loads(yanghu_path.read_text(encoding='utf-8'))
for b in chunk(-8,7)['buildings']:
 k=b['assetSource']['key'];canonical=b.get('sourceFootprint',b)
 if k in [yh['key'],*yh['annexKeys']]:claims[k]=(Polygon(canonical['polygon'],canonical.get('holes',[])),b)
s,p=make(yh['id'],yh['name'],yh['key'],yh['poiId'],yh['source'],yh['photo'],base=round(ground(-7278.21,8063.9)+yh['plinthRiseEstimated'],6))
s['palette'].update(roof=0x505957,wood=0x71392e,wall=0xd3c7aa,stone=0xc8c7bc,dark=0x283c36,gold=0xc3a461)
cx,cz=p.centroid.coords[0];angle=math.atan2(p.exterior.coords[0][1]-cz,p.exterior.coords[0][0]-cx)
def radial_polygon(centre,radius,facets=8,rotation=0):
 return Polygon([(centre[0]+math.cos(rotation+i*2*math.pi/facets)*radius,centre[1]+math.sin(rotation+i*2*math.pi/facets)*radius)for i in range(facets)])
def polygonal_tower(site,centre,tiers,rotation,facets=8):
 for i,t in enumerate(tiers):
  lo=site['baseY']+t['floor'];body_lo=site['baseY']+(tiers[i-1]['eave']-.1 if i else t['floor']);hi=site['baseY']+t['eave'];body=radial_polygon(centre,t['bodyRadius'],facets,rotation)
  site['shells'].append({'regions':regions(body.difference(body.buffer(-.24,join_style=2))),'from':body_lo,'to':hi,'role':'wood'})
  pts=list(body.exterior.coords)
  for a,b in zip(pts,pts[1:]):
   length=math.dist(a,b);axis=[(b[0]-a[0])/length,(b[1]-a[1])/length]
   site['windows'].append({'point':[(a[0]+b[0])/2,(a[1]+b[1])/2],'axis':axis,'width':length*.58,'from':lo+.6,'to':hi-.45,'role':'dark','frameRole':'wood','mullionSpacing':.4,'railHeights':[lo+1.2]})
   site['columns'].append({'point':list(a),'from':body_lo,'to':hi+.3,'radius':.18,'role':'wood'})
  roof(site,radial_polygon(centre,t['radius'],facets,rotation),hi,site['baseY']+t['ridge']);site['roofs'][-1].update(radialCentre=list(centre),radialProfile={'segments':8,'edgeSegments':3,'cornerLift':.42,'curvePower':1.45})
  if i:
   balcony=radial_polygon(centre,t['bodyRadius']+1.25,facets,rotation)
   site['shells'].append({'regions':regions(balcony),'from':lo-.22,'to':lo,'role':'stone'})
   pts=list(balcony.exterior.coords)
   for a,b in zip(pts,pts[1:]):
    line=LineString([a,b]);rail=line.buffer(.065,cap_style=2)
    for h in [.3,1.05]:site['shells'].append({'regions':regions(rail),'from':lo+h,'to':lo+h+.09,'role':'wood'})
    count=max(1,math.ceil(line.length/.65))
    for j in range(count):site['columns'].append({'point':[a[0]+(b[0]-a[0])*j/count,a[1]+(b[1]-a[1])*j/count],'from':lo,'to':lo+1.14,'radius':.045,'role':'wood'})
polygonal_tower(s,(cx,cz),yh['tiersEstimated'],angle,yh['facets'])
c=yh['crownEstimated'];s['shells'].append({'regions':regions(radial_polygon((cx,cz),c['bodyRadius'],8,angle)),'from':s['baseY']+yh['tiersEstimated'][-1]['eave']-.1,'to':s['baseY']+c['eave'],'role':'wood'})
roof(s,radial_polygon((cx,cz),c['radius'],8,angle),s['baseY']+c['eave'],s['baseY']+c['apex']);s['roofs'][-1].update(radialCentre=[cx,cz],radialProfile={'segments':8,'edgeSegments':3,'cornerLift':.3,'curvePower':1.45})
s['extras'].append({'kind':'stone-profile','point':[cx,cz],'frame':{'u':[1,0],'v':[0,1]},'bottom':s['baseY']+49,'height':6.99,'sides':8,'sliceMetres':.2,'role':'gold','sections':[{'y':0,'width':1.5,'depth':1.5},{'y':.5,'width':2.1,'depth':2.1},{'y':1,'width':1,'depth':1},{'y':5.5,'width':.65,'depth':.65},{'y':5.9,'width':1.3,'depth':1.3},{'y':6.3,'width':.4,'depth':.4},{'y':6.99,'width':.03,'depth':.03}]})
plaza=Polygon(yh['plazaCorners']);ground_y=s['baseY']-yh['plinthRiseEstimated'];deck=p.buffer(.65,join_style=2);south=max(z for x,z in deck.exterior.coords)
front_stair={'id':'front-steps','from':{'point':[cx,south+3.6],'level':'forecourt'},'to':{'point':[cx,south-.7],'level':'veranda'},'width':4.5,'landingLength':.6,'maxRiser':.16,'handrails':'none'}
cut=stair_clearance_region(front_stair,before=1,after=.02)
floor(s,plaza.difference(deck).difference(cut),ground_y,'塔前公共前场','forecourt');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=2)
floor(s,deck.difference(cut),s['baseY'],'塔基外廊','veranda')
floor(s,box(cx-2.5,south+3.5,cx+2.5,south+4.6),ground_y,'塔前阶脚','stair-foot');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=2)
s['stairs'].append(front_stair)
s['paths']=[{'id':'source-front-approach','role':'entrance','width':2.4,'points':[{'point':[-7278.21,8075],'outdoor':True},{'point':[-7278.21,8061.8],'level':'forecourt'},{'point':[cx,south+3.6],'level':'forecourt'},{'point':[cx,south-.7],'level':'veranda'},{'point':[cx,cz+10.3],'level':'veranda'}]}, {'id':'forecourt-circuit','role':'observation','width':2.4,'points':[{'point':[x,z],'level':'forecourt'}for x,z in [[-7278.21,8060.5],[-7301,8062],[-7302,8017],[-7259,8016],[-7258,8059],[-7278.21,8060.5]]]}]
native_link=next(r for r in chunk(-8,7)['roads']if r['id']=='1113311328')
s['paths'].append({'id':'native-park-link','role':'entrance','width':1.6,'points':[{'point':[-7206.95,8095.42],'outdoor':True},*({'point':[x,z],'outdoor':True}for x,y,z in native_link['points']),{'point':[-7278.21,8061.8],'level':'forecourt'}]})
s['claims']['nativeLink']={'sourceKey':'way/1113311328','sourcePointsRetained':True,'sourceGraphGapMetres':14.413,'connector':'14.4m public-ground link between lake bridge endpoint and mapped garden path; aerial supports continuous public precinct; physical qualification required'}
building_parts=[p]
for key in yh['annexKeys']:
 q,b=source(key);building_parts.append(q);s['sourceKeys'].append(key);lo=datum(q);s['shells'].append({'regions':regions(q.difference(q.buffer(-.2,join_style=2))),'from':lo,'to':lo+3.6,'role':'wood'});roof(s,q.buffer(.35,join_style=2),lo+3.6,lo+5.7)
s['buildingRegions']=[region(q)for q in building_parts];s['occupationRegions']=regions(unary_union([plaza,*building_parts]));s['sourceRegion']=region(unary_union([plaza,*building_parts]).convex_hull)
island_source=json.loads((ROOT/'data/authoring/yanghu-precinct-r134/source-osm.json').read_text(encoding='utf-8'))
island_line=next(w['polygon']for w in island_source['ways']if w['key']=='way/1113311327')
island=Polygon(island_line).buffer(6,join_style=2)
s['dryGroundRegions']=regions(island)
public_ground=island.difference(unary_union([Polygon(r['polygon'],r['holes'])for f in s['floors']for r in f['regions']]))
# Estimated finish within the existing public corridor at the native bridgehead.
bridgehead=box(-7206.92-1.2,8093.88-2,-7206.92+1.2,8093.88+2).intersection(public_ground)
s['groundApproaches']=[
 {'id':'source-island-ground','regions':regions(public_ground.difference(bridgehead)),'publicSupport':True,'groundReplacement':True,'surfaceRole':'grass'},
 {'id':'native-bridgehead-finish','regions':regions(bridgehead),'publicSupport':True,'groundReplacement':True,'surfaceRole':'grass','capMode':'affine','grading':{'targetY':31.82-.018,'blend':2},'estimated':True}]
# The OSM records retain the bridge centrelines but contain no deck width.
# Use one explicit modeled deck section on both sides of the tile seam.
s['roadProfiles']=[{'sourceKey':f'way/{way}','width':2.6,'source':yh['source'],
 'scope':'Estimated public walking deck width along the retained wetland bridge; source centreline and elevation retained'}
 for way in [543398129,1113311341,1113311345,1113311347,1303488634]]
s['palette']['grass']=0x8fa776
s['sourceRegion']=region(island.union(unary_union(building_parts)).convex_hull)
s['claims']['landform']={'sourcePath':'way/1113311327','basis':'Actual operator aerial confirms tower peninsula; raw water relation14890481 omits this dry precinct. Native perimeter path plus estimated6m shore margin/closing segment define editable reconstruction, not survey','rawWaterRetained':True}
s['heightMeters']=yh['totalHeightMetres'];s['claims'].update(selected={'heightMeters':yh['totalHeightMetres'],'storeys':7,'source':yh['source']},heightDecision=yh['heightDecision'],publicAccess=yh['publicAccess'],estimates=yh['estimates'],towerRecipe={'family':'polygonal-tiered-tower','facets':8,'bodyStoreys':7,'crownEaves':1},sourcePlazaBasis=yh['plazaBasis'],sourceTowerFootprint=region(p))
s['signs'].append({'text':'白鹭塔','point':[cx,cz+8.5],'axis':[1,0],'normal':[0,1],'width':2.8,'y':s['baseY']+4.3,'background':'#63352a','color':'#cdbd84'})

# Operator-registered east-bank square, separate from Orange Isle theatre.
qtx_path=ROOT/'data/authoring/qiatongxue-r135/layout.json';qtx=json.loads(qtx_path.read_text(encoding='utf8'))
qtx_source_path=ROOT/'data/authoring/qiatongxue-r135/source-osm.json';qtx_source={w['key']:w for w in json.loads(qtx_source_path.read_text(encoding='utf8'))['ways']}
for b in chunk(-4,3)['buildings']:
 key=b['assetSource']['key'];q=b.get('sourceFootprint',b)
 if key in [qtx['galleryKey'],*(b['key']for b in qtx['buildings'])]:claims[key]=(Polygon(q['polygon'],q.get('holes',[])),b)
native_entry=next(r for r in chunk(-4,3)['roads']if r['id']==qtx['datum']['sourceRoad'])['points'][qtx['datum']['pointIndex']]
s,p=make(qtx['id'],qtx['name'],qtx['buildings'][0]['key'],qtx['poiId'],qtx['source'],qtx['photo'],base=native_entry[1]);s['objectId']=qtx['objectId'];y=s['baseY'];s['palette'].update(brick=0xad6c55,wall=0xc2b9a3,roof=0xa44e3e,wood=0xc6c1af,dark=0x334943,stone=0xc8c6b8)
building_parts=[]
def source_long_frame(q):
 pts=list(q.exterior.coords);a,b=max(zip(pts,pts[1:]),key=lambda ab:math.dist(*ab));d=math.dist(a,b);u=[(b[0]-a[0])/d,(b[1]-a[1])/d];return{'centre':list(q.centroid.coords[0]),'u':u,'v':[-u[1],u[0]]}
def revival_hall(site,q,config):
 f=source_long_frame(q);lq=local(q,f);a,b,c,d=lq.bounds;hu=(c-a)/2;hv=(d-b)/2;lo=site['baseY'];eave=config['eaveEstimated'];ridge=config['ridgeEstimated']
 site['shells'].append({'regions':regions(q.difference(q.buffer(-.24,join_style=2))),'from':lo,'to':lo+eave,'role':'brick'})
 site['shells'].append({'regions':regions(q),'from':min(ground(x,z)for x,z in q.exterior.coords)-.25,'to':lo,'role':'stone'})
 for h in [.12,.55,3.35,eave-.2]:site['shells'].append({'regions':regions(q.buffer(.10,join_style=2).difference(q.buffer(-.12,join_style=2))),'from':lo+h,'to':lo+h+.16,'role':'wall'})
 pts=list(q.exterior.coords)
 for a,b in zip(pts,pts[1:]):
  length=math.dist(a,b);tx,tz=(b[0]-a[0])/length,(b[1]-a[1])/length;n=max(1,round(length/4.4))
  for j in range(n+1):
   x,z=a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n;post=Point(x,z).buffer(.20,cap_style=3);site['shells'].append({'regions':regions(post),'from':lo,'to':lo+eave+.1,'role':'wall'})
  for j in range(n):
   x,z=a[0]+(b[0]-a[0])*(j+.5)/n,a[1]+(b[1]-a[1])*(j+.5)/n
   for band in range(config['floorsVisual']):
    bottom=lo+(1 if config['floorsVisual']==1 else .65+band*3.3);top=min(lo+eave-.3,bottom+(4.7 if config['floorsVisual']==1 else 2.2));site['windows'].append({'point':[x,z],'axis':[tx,tz],'width':min(1.8,length/n*.55),'from':bottom,'to':top,'role':'dark','frameRole':'wall','mullionSpacing':.7,'railHeights':[(bottom+top)/2]})
 roof(site,q.buffer(.35,join_style=2),lo+eave,lo+ridge);site['roofs'][-1]['ridge']={'centre':f['centre'],'normal':f['v'],'halfSpan':hv+.35};site['roofs'][-1]['gableFrame']={**f,'halfU':hu,'halfV':hv}
 # Matching source gable ends use closed physical roof slabs, not a generic box.
 return f
for config in qtx['buildings']:
 q,b=source(config['key']);building_parts.append(q)
 if config['key']not in s['sourceKeys']:s['sourceKeys'].append(config['key'])
 revival_hall(s,q,config)
gallery,b=source(qtx['galleryKey']);s['sourceKeys'].append(qtx['galleryKey']);building_parts.append(gallery);gf=source_long_frame(gallery);lg=local(gallery,gf);u0,v0,u1,v1=lg.bounds;hu=(u1-u0)/2;hv=(v1-v0)/2
# River-facing cultural screen and open end bays follow the long source hall.
face=1 if gf['v'][0]<0 else -1;screen=world(box(-hu*.72,face*hv-.12,hu*.72,face*hv+.12),gf);s['shells'].append({'regions':regions(screen),'from':y,'to':y+6.2,'role':'brick'})
for u in [-hu,-hu*.72,hu*.72,hu]:
 for v in [-hv,hv]:framed_solid(s,gf,(u-.22,v-.22,u+.22,v+.22),y,y+6.35,'wall')
for h in [.15,.65]:framed_solid(s,gf,(-hu*.72,face*hv-.18,hu*.72,face*hv+.18),y+h,y+h+.16,'wall')
for h in [5.7,6.1]:
 band=world(box(-hu-.15,-hv-.18,hu+.15,hv+.18).difference(box(-hu+.1,-hv+.1,hu-.1,hv-.1)),gf);s['shells'].append({'regions':regions(band),'from':y+h,'to':y+h+.16,'role':'wall'})
roof(s,gallery.buffer(.35,join_style=2),y+6.4,y+9.2);s['roofs'][-1]['ridge']={'centre':gf['centre'],'normal':gf['v'],'halfSpan':hv+.35};s['roofs'][-1]['gableFrame']={**gf,'halfU':hu,'halfV':hv}
for end in [-1,1]:
 f2={'centre':worldpoint(gf,end*(hu-1.8),face*hv),'u':gf['u'],'v':gf['v']};s['extras'].append({'kind':'arched-portal','point':f2['centre'],'frame':f2,'bottom':y,'height':5.7,'width':3.5,'depth':.22,'openings':[{'centre':0,'width':2.6,'springHeight':3.5}],'role':'wall'})
sign_point=worldpoint(gf,0,face*(hv+.16));s['signs'].append({'text':'恰同学少年','point':sign_point,'axis':gf['u'],'normal':[face*n for n in gf['v']],'width':18,'height':2.6,'y':y+3.55,'background':'#a76a54','color':'#f0ecdc'})
plaza_record=qtx_source[qtx['plazaKey']];plaza=Polygon(plaza_record['polygon']);occupied=unary_union(building_parts);public_floor=plaza.difference(occupied.buffer(.24,join_style=2));floor(s,public_floor,y,'滨江公共广场','river-square');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=3)
# A street-side landing is a shared source contact, not the POI representative.
approach=LineString([[native_entry[0],native_entry[2]],qtx['publicPath'][0]]).buffer(1.5,cap_style=1,join_style=2);floor(s,approach.difference(occupied.buffer(.3)),y,'街道公共接点','arrival');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=2)
s['paths']=[{'id':'native-street-approach','role':'entrance','width':2.0,'points':[{'point':[native_entry[0],native_entry[2]],'outdoor':True},*({'point':p,'level':'river-square'}for p in qtx['publicPath'])]}, {'id':'riverside-return','role':'observation','width':1.8,'points':[{'point':p,'level':'river-square'}for p in qtx['publicPath'][::-1]]}]
# Source river-edge white balustrade; preserve open street access.
pts=list(plaza.exterior.coords)
for a,b in zip(pts,pts[1:]):
 if max(a[0],b[0])>-3920 or max(a[1],b[1])<3550:continue
 line=LineString([a,b]);r=line.buffer(.06,cap_style=2)
 for h in [.45,1.0]:s['shells'].append({'regions':regions(r),'from':y+h,'to':y+h+.08,'role':'wall'})
 for j in range(math.ceil(line.length/2.1)+1):
  t=j/math.ceil(line.length/2.1);point=Point(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t);s['shells'].append({'regions':regions(point.buffer(.075,cap_style=3)),'from':y,'to':y+1.12,'role':'wall'})
# Paving marks are finish details and never become collision walls.
motif_axis=[.5,-.866];motif_normal=[.866,.5]
for j in range(35):
 x,z=-3925+motif_axis[0]*j*.9,3600+motif_axis[1]*j*.9;mark=Polygon([[x+motif_axis[0]*u+motif_normal[0]*v,z+motif_axis[1]*u+motif_normal[1]*v]for u,v in [(-.18,-1.2),(.18,-1.2),(.18,1.2),(-.18,1.2)]]).intersection(public_floor)
 if not mark.is_empty:s['shells'].append({'regions':regions(mark),'from':y+.005,'to':y+.012,'role':'dark','solid':False})
s['buildingRegions']=[region(q)for q in building_parts];s['occupationRegions']=regions(plaza.union(occupied));s['sourceRegion']=region(plaza.union(occupied).union(approach).convex_hull);s['claims'].update(sourceObjects=qtx['buildings'],registration=qtx['registration'],scopeDecision='East-bank square10, not Orange Isle theatre or an unrelated similarly named artwork',operatorScopes=qtx['claims'],datum={**qtx['datum'],'sourcePoint':native_entry,'adoptedY':y},estimates=qtx['estimated'],publicAccess='Source plaza, source crossing approach, cultural-gallery exterior and westward river observation; no shop or private interior reconstruction')

# Centre square is a public space over Renmin Road, not the whole retail parcel.
hx_path=ROOT/'data/authoring/huangxing-r136/layout.json';hx=json.loads(hx_path.read_text(encoding='utf8'));hx_source_path=ROOT/'data/authoring/huangxing-r136/resolved-source.json';hx_objects={o['key']:o for o in json.loads(hx_source_path.read_text(encoding='utf8'))['objects']}
def hx_shape(key):return unary_union([Polygon(r['polygon'],r['holes'])for r in hx_objects[key]['regions']])
for config in hx['buildings']:
 key=config['key'];pieces=[b for k in [(-3,0),(-3,1)]for b in chunk(*k)['buildings']if b['assetSource']['key']==key];assert pieces;claims[key]=(hx_shape(key),pieces[0])
road_claims=[r for r in chunk(-3,0)['roads']if r['id']in hx['lowerRoadIds']];assert len(road_claims)==2
deck_y=max(p[1]for r in road_claims for p in r['points']if -2900<p[0]<-2805)+hx['minimumRoadHeadroomEstimated']+hx['slabThickness']
s,p=make(hx['id'],hx['name'],hx['buildings'][0]['key'],hx['poiId'],hx['source'],hx['photo'],base=deck_y);s['objectId']=hx['objectId'];y=s['baseY'];s['palette'].update(wall=0xbcbcb3,stone=0xb7b5ac,roof=0x999e96,dark=0x26414a,wood=0xc3c0af,ledA=0xc3423c,ledB=0x3396ae,ledC=0xe5d9a3,metal=0x777c79)
s['materialOptions']={role:{'emissive':colour,'emissiveIntensity':.5}for role,colour in [('ledA',0xc3423c),('ledB',0x3396ae),('ledC',0xe5d9a3)]}
all_buildings=[]
for k in [(-3,0),(-3,1)]:
 for b in chunk(*k)['buildings']:
  r=b.get('sourceFootprint',b);all_buildings.append(Polygon(r['polygon'],r.get('holes',[])))
occupied=unary_union(all_buildings);parcel=hx_shape(hx['retailBoundary']);central=box(-2892,877,-2807,946).intersection(parcel).difference(occupied.buffer(.15,join_style=2));span=central.intersection(box(-3000,903,-2750,934));north=central.intersection(box(-3000,877,-2750,903));south=central.intersection(box(-3000,934,-2750,946))
for id,q in [('north-court',north),('south-court',south)]:floor(s,q,y,'中心广场',id);s['floors'][-1].update(groundConnection='flush',groundBlendMetres=3)
floor(s,span,y,'中心广场','crossing-deck');s['floors'][-1].update(groundConnection='elevated',slabThickness=hx['slabThickness'])
axis=LineString(hx['publicPath']);corridor=axis.buffer(11.8,cap_style=1,join_style=2).intersection(parcel).difference(occupied.buffer(.18,join_style=2));north_ground=corridor.intersection(box(-3000,760,-2750,877));south_ground=corridor.intersection(box(-3000,946,-2750,1175))
for id,q,z0,z1 in [('north-public-street',north_ground,877,778),('south-public-street',south_ground,946,1159)]:
 endpoint=next(p for p in hx['publicPath']if p[1]==z1);end_y=ground(*endpoint);s.setdefault('groundApproaches',[]).append({'id':id,'regions':regions(q),'surfaceRole':'floor','publicSupport':True,'groundReplacement':True,'grading':{'targetY':y,'targetPlane':{'origin':[endpoint[0],z0],'gradient':[0,(end_y-y)/(z1-z0)]},'blend':4}})
def hx_level(z):
 if z<877:return y+(ground(-2856,778)-y)*(877-z)/99
 if z>946:return y+(ground(-2865,1159)-y)*(z-946)/213
 return y
parts=[]
for config in hx['buildings']:
 q,b=source(config['key']);parts.append(q)
 if config['key']not in s['sourceKeys']:s['sourceKeys'].append(config['key'])
 for index,part in enumerate(polygons(q)):
  lo=hx_level(min(946,max(877,part.centroid.y)))if config['name']!='C区'else hx_level(part.centroid.y);h=config['heightEstimated'];walls=part.difference(part.buffer(-.25,join_style=2));foundation=min(ground(x,z)for x,z in part.exterior.coords)-.3;s['shells'].append({'regions':regions(walls),'from':min(foundation,lo),'to':lo+h,'role':'wall'})
  for level in range(5):s['shells'].append({'regions':regions(part.buffer(.12,join_style=2).difference(part.buffer(-.12,join_style=2))),'from':lo+level*h/4,'to':lo+level*h/4+.17,'role':'wood'})
  roof(s,part.buffer(.12,join_style=2),lo+h,lo+h+.22)
  ps=list(part.exterior.coords)
  for a,b in zip(ps,ps[1:]):
   length=math.dist(a,b)
   if length<3:continue
   tx,tz=(b[0]-a[0])/length,(b[1]-a[1])/length;n=max(1,round(length/4.1))
   for j in range(n):
    x,z=a[0]+(b[0]-a[0])*(j+.5)/n,a[1]+(b[1]-a[1])*(j+.5)/n
    for level in range(4):s['windows'].append({'point':[x,z],'axis':[tx,tz],'width':min(2.6,length/n*.73),'from':lo+level*h/4+.6,'to':lo+(level+1)*h/4-.5,'role':'dark','frameRole':'wood','mullionSpacing':1.1})
  # Quiet media-band structure retains the large façade scale, with shops later.
  if config['name']=='E区':
   screen=part.buffer(.21,join_style=2).difference(part.buffer(-.05,join_style=2));s['shells'].append({'regions':regions(screen),'from':lo+7.1,'to':lo+11.2,'role':'ledB'})
dc=hx['dome']['centre'];circle=Point(*dc).buffer(hx['dome']['radius'],resolution=24);d_body=hx_shape('relation/20954651');drum=circle.intersection(d_body.buffer(.1));wall=drum.difference(drum.buffer(-.28));s['shells'].append({'regions':regions(wall),'from':y+6,'to':y+hx['dome']['eaveAboveFloor'],'role':'wood'})
for lo,hi,role in [(6.2,9.9,'ledB'),(10.2,14.0,'ledA')]:s['shells'].append({'regions':regions(drum.buffer(.20).difference(drum.buffer(-.10))),'from':y+lo,'to':y+hi,'role':role})
cap=region(circle.buffer(.4));s['roofs'].append({'id':'D-umbrella','region':cap,'from':y+hx['dome']['eaveAboveFloor'],'to':y+hx['dome']['eaveAboveFloor']+hx['dome']['riseEstimated'],'radialCentre':dc,'radialProfile':{'segments':12,'edgeSegments':1,'cornerLift':0,'curvePower':.7},'role':'roof'})
# Source opening envelopes remain outside the reserved main public route.
for r in road_claims:
 for direction in [-1,1]:
  a,b=r['points'][0],r['points'][-1];p=a if direction<0 else b
  if -2900<p[0]<-2805:continue
  # Portal only at the sourced road ends; do not wall across its carriageway.
  for z in [p[2]-r['width']/2-.25,p[2]+r['width']/2+.25]:s['shells'].append({'regions':regions(box(p[0]-.18,z-.15,p[0]+.18,z+.15)),'from':p[1],'to':y,'role':'wall'})
def hx_point(p):
 for id,q in [('north-court',north),('crossing-deck',span),('south-court',south)]:
  if q.covers(Point(*p)):return {'point':p,'level':id}
 return {'point':p,'outdoor':True}
s['paths']=[{'id':'north-public-approach','role':'entrance','width':2.4,'points':[hx_point(p)for p in hx['publicPath']]},{'id':'central-public-circuit','role':'observation','width':2.0,'points':[hx_point(p)for p in hx['centralLoop']]}]
# Floor paving and seam bands share the same clipped public footprint.
for z in [880,900,937,944]:
 mark=box(-2891,z,-2808,z+.18).intersection(central);s['shells'].append({'regions':regions(mark),'from':y+.005,'to':y+.012,'role':'dark','solid':False})
s['buildingRegions']=[region(p)for q in parts for p in polygons(q)];s['occupationRegions']=regions(unary_union(parts));s['sourceRegion']=region(unary_union(parts+[central,corridor]).convex_hull);s['claims'].update(registration=hx['registration'],mainBodies=hx['buildings'],sourceRetailBoundary=hx['retailBoundary'],publicScope='Clipped main street and centre square, not the whole retail parcel',lowerRoads={'ids':hx['lowerRoadIds'],'sourceRetained':True,'deckY':y,'slabThickness':hx['slabThickness'],'requiredClearanceEstimated':hx['minimumRoadHeadroomEstimated']},estimates=hx['estimates'],photoAttribution={'junction':'Wikimedia Commons / 維基小霸王 / 2021 / CC-BY-SA4.0','current':'长沙晚报 / 黄启晴、谢宇航 / 2026-07-16'},scopeDecision='Separate centre-square object; broader PRD street and north statue retain their identities')

# R137: named art hall and separately identified native island bridge.
houhu_path=ROOT/'data/authoring/houhu-r137/layout.json';houhu_source_path=ROOT/'data/authoring/houhu-r137/resolved-source.json'
hh=json.loads(houhu_path.read_text(encoding='utf8'));hh_source=json.loads(houhu_source_path.read_text(encoding='utf8'))
hh_objects={r['key']:r for r in hh_source['objects']};lake=unary_union([Polygon(r['polygon'],r['holes'])for r in hh_objects['relation/17880216']['regions']])
hall_key='way/1094105672'
for b in chunk(-6,3)['buildings']:
 if b['assetSource']['key']==hall_key:claims[hall_key]=(Polygon(b['polygon']),b)
s,p=make('houhu-t-art','T当代艺术中心',hall_key,'osm-way-1094105672',hh['sources']['T'],hh['sources']['T'],base=32.72)
f=hh['frame'];s['frame']=f;hu,hv=hh['halfU'],hh['halfV'];y=s['baseY'];h=hh['estimates']
s['palette'].update(wall=0xc2c7c6,roof=0xa9b2b2,stone=0xb5b8b0,dark=0x35494c,metal=0x454e4c,wood=0x434b49,floor=0xe0dfd5)
s['materialOptions']={'metal':{'roughness':.65,'metalness':.35},'wall':{'roughness':.6,'metalness':.25}}
# Preserve the source hall mass; roof and scaffold are separately estimated.
s['shells'].append({'regions':regions(p),'from':y,'to':y+h['hallEave'],'role':'wall'})
roof(s,p.buffer(.20,join_style=2),y+h['hallEave'],y+h['hallRidge'])
rr=s['roofs'][-1];rr['ridge']={'centre':f['centre'],'normal':f['v'],'halfSpan':hv+.2}
perimeter=p.buffer(3,join_style=2).difference(p.buffer(.15,join_style=2)).difference(lake.buffer(.35))
floor(s,perimeter,y,'艺术中心室外公共地坪','public-ground');s['floors'][-1].update(groundConnection='flush')
s['groundApproaches']=[{'id':'hall-perimeter','regions':regions(perimeter),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':y,'blend':4}}]
path=hh['perimeterPath'];a=path[0];b=path[1];s['paths']=[{'id':'hall-exterior','role':'entrance','width':1.8,'points':[{'point':a,'level':'public-ground'},{'point':b,'level':'public-ground'}]}]
access=LineString([(-5611.7,3957.8),a]).buffer(1.5,cap_style=2,join_style=2)
s['groundApproaches'].append({'id':'street-access','regions':regions(access),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':y,'blend':3}})
s['paths'][0]['points'].insert(0,{'point':[-5611.7,3957.8],'outdoor':True})
# Corrugated metal seams and dark window bands follow the real rotated facade.
members=[]
def member(out,a,b,width=.08,depth=None):
 out.append({'from':a,'to':b,'width':width,**({'depth':depth}if depth else{})})
def xyz(u,v,h):
 q=worldpoint(f,u,v);return[q[0],y+h,q[1]]
for side in [-1,1]:
 for j in range(math.ceil(2*hu/1.25)+1):
  u=-hu+2*hu*j/math.ceil(2*hu/1.25);member(members,xyz(u,side*(hv+.015),.12),xyz(u,side*(hv+.015),h['hallEave']-.05),.045)
 for lo,hi in [(1.1,2.6),(4.0,5.5)]:
  for j in range(10):
   q=worldpoint(f,-hu+(j+.5)*2*hu/10,side*(hv+.06));s['windows'].append({'point':q,'axis':f['u'],'width':2*hu/10-.18,'from':y+lo,'to':y+hi})
s['extras'].append({'kind':'linear-members','id':'metal-seams','members':members,'role':'metal','solid':False,'bottom':y,'height':h['hallEave']})
members=[];gridU=[-hu-1.2+j*(2*hu+2.4)/16 for j in range(17)];gridV=[-hv-1.2+j*(2*hv+2.4)/6 for j in range(7)]
for a in gridU:
 for b in gridV:
  if abs(a)<hu+.5 and abs(b)<hv+.5:continue
  member(members,xyz(a,b,0),xyz(a,b,h['scaffoldTop']),.09)
# Raise the lowest estimated transverse members for pedestrian headroom.
for height in [2.05,3.8,5.7,7.6,9.5,11.3]:
 for b in [gridV[0],gridV[-1]]:member(members,xyz(gridU[0]-.3,b,height),xyz(gridU[-1]+.3,b,height),.075)
 for a in gridU:member(members,xyz(a,gridV[0]-.3,height),xyz(a,gridV[-1]+.3,height),.075)
for b in [gridV[0],gridV[-1]]:
 for j in range(0,16,4):member(members,xyz(gridU[j],b,.2),xyz(gridU[j+4],b,7.6),.07)
s['extras'].append({'kind':'linear-members','id':'scaffold','members':members,'role':'metal','solid':True,'bottom':y,'height':h['scaffoldTop'],'estimated':True})
s['buildingRegions']=regions(p);s['occupationRegions']=regions(p.buffer(1.5,join_style=2));s['sourceRegion']=region(p.buffer(4,join_style=2))
s['claims'].update(estimates=h,sourcePhotoDate='2021-05-21',publicScope='Exterior only; temporary exhibition banners and roof accessibility are not authored',resourceDecision='Retained named source footprint plus reusable closed linear-member batches; modern unregistered resources retained separately')
# A bridge is an infrastructure object, not a detached piece of the art hall.
from copy import deepcopy
bridge=hh_source['bridge'];line=LineString([(a[0],a[2])for a in bridge['points']]);a,b=bridge['points'][0],bridge['points'][-1];deck_y=b[1];bridge_region=line.buffer(hh['bridgeWidth']/2+1.4,cap_style=2)
# Estimated landing finish matches the runtime bridge deck.
landing_y=32.15
s={k:deepcopy(v)for k,v in s.items()if k in ['shape','palette','materialOptions']};s.update(id='houhu-cloud-bridge',name='云裳桥',objectId='osm:way/1094105676',poiId='scene:osm:way/1094105676',sourceKeys=['way/1094105676'],source=hh['sources']['bridge'],photo=hh['sources']['currentBridge'],frame=frame(bridge_region),sourceRegion=region(bridge_region),baseY=landing_y,owner='-6_3',floors=[],shells=[],columns=[],windows=[],roofs=[],stairs=[],paths=[],signs=[],extras=[],buildingRegions=[],occupationRegions=[],claims={'rawRoad':bridge,'estimates':h,'identity':'Native island footbridge; separate from art district and water relation','waterLevel':hh['lakeLevelClaim']})
sites.append(s);s['palette'].update(metal=0xe8e8df,red=0xa63f3c,stone=0xb7b4a6)
dx,dz=b[0]-a[0],b[2]-a[2];length=math.hypot(dx,dz);axis=[dx/length,dz/length];normal=[-axis[1],axis[0]]
landing=LineString([(b[0],b[2]),(b[0]+axis[0]*1.3,b[2]+axis[1]*1.3)]).buffer(2.1,cap_style=2).difference(lake)
floor(s,landing,landing_y,'云裳桥南岸接点','bridge-landing');s['floors'][-1].update(groundConnection='flush',estimated=True)
s['paths']=[{'id':'island-landing','role':'entrance','width':1.5,'points':[{'point':[b[0]+axis[0],b[2]+axis[1]],'level':'bridge-landing'},{'point':[b[0],b[2]],'level':'bridge-landing'}]}]
s['roadProfiles']=[{'sourceKey':'way/1094105676','width':hh['bridgeWidth'],'surface':'paving_stones','color':0xb34e47,'verticalProfile':hh['bridgeProfile'],'source':hh['sources']['bridge'],'scope':'Photo-estimated red bridge deck and crest; native XZ/end heights retained, continuous public support'}]
# Keep the first deck section level with the shared shore landing before
# starting the estimated descent. The retained source XZ and end levels stay fixed.
s['roadProfiles'].append({'sourceKey':'way/1094105673','width':2.6,'bridge':True,'surface':'paving_stones','verticalProfile':{'knots':[[0,0],[.04,.104],[1,0]],'sampleMetres':1},'source':hh['sources']['bridge'],'scope':'Estimated shore landing approach fitted to the finished deck; retained native centreline and endpoint levels'})
s['roadProfiles'].append({'sourceKey':'way/1094677903','width':2.6,'source':hh['sources']['bridge'],
 'scope':'Estimated lakeside deck section for passing pedestrians, shared by both tile owners; retained native centreline and elevation'})
knots=hh['bridgeProfile']['knots']
def station(t):
 k=next((i for i in range(1,len(knots))if knots[i][0]>=t),len(knots)-1);lo,hi=knots[k-1],knots[k];u=(t-lo[0])/(hi[0]-lo[0]);return[a[0]+dx*t,a[1]+(b[1]-a[1])*t+lo[1]+(hi[1]-lo[1])*u,a[2]+dz*t]
fins=[];girders=[];n=math.ceil(length/.42)
for side in [-1,1]:
 for j in range(n+1):
  t=j/n;p=station(t);flare=.35+.65*math.sin(math.pi*t)**2;lo=[p[0]+normal[0]*side*2.17,p[1]-.38,p[2]+normal[1]*side*2.17];hi=[p[0]+normal[0]*side*(2.17+flare),p[1]+1.22,p[2]+normal[1]*side*(2.17+flare)];member(fins,lo,hi,.095,.14)
  if j:
   q=station((j-1)/n);member(girders,[q[0]+normal[0]*side*2.12,q[1]-.1,q[2]+normal[1]*side*2.12],[p[0]+normal[0]*side*2.12,p[1]-.1,p[2]+normal[1]*side*2.12],.24)
   prev=.35+.65*math.sin(math.pi*(j-1)/n)**2;member(fins,[q[0]+normal[0]*side*(2.17+prev),q[1]+1.22,q[2]+normal[1]*side*(2.17+prev)],hi,.09)
s['extras']=[{'kind':'linear-members','id':'white-ribbon','members':fins,'role':'metal','bottom':deck_y,'height':5.1},{'kind':'linear-members','id':'red-girders','members':girders,'role':'red','bottom':deck_y-.4,'height':4.4}]
s['claims']['constructionScope']='Continuous profiled walking deck and side ribbons; individual as-built stair treads remain a later detail'


# R138 Botanical garden: infrastructure identities need not invent a building.
botanical_path=ROOT/'data/authoring/botanical-r138/layout.json';botanical_source_path=ROOT/'data/authoring/botanical-r138/resolved-source.json'
bt=json.loads(botanical_path.read_text(encoding='utf8'));bt_source=json.loads(botanical_source_path.read_text(encoding='utf8'));bt_objects={o['key']:o for o in bt_source['objects']}
def infrastructure_site(id,name,object_id,poi_id,source_key,p,base,source_url):
 base=round(base,6)
 s={'id':id,'name':name,'objectId':object_id,'poiId':poi_id,'sourceKeys':[] if source_key is None else [source_key],'source':source_url,'photo':source_url,'frame':frame(p),'sourceRegion':region(p),'baseY':base,'owner':f'{math.floor(p.centroid.x/1024)}_{math.floor(p.centroid.y/1024)}','shape':'source-compound','palette':dict(PALETTE['academy']),'floors':[],'shells':[],'columns':[],'windows':[],'roofs':[],'stairs':[],'paths':[],'signs':[],'extras':[],'buildingRegions':[],'occupationRegions':[],'claims':{'sourceBinding':'Documented infrastructure and retained public-path anchors; not a fabricated source building outline','dimensions':'Reconstruction estimates in metres'}}
 sites.append(s);return s
def linear_member(out,a,b,width=.10):out.append({'from':a,'to':b,'width':width})
# North entrance is at the first native path nodes, not the roof200m inside.
n=bt['north'];nf=n['frame'];ns=LineString([n['outside'],n['upper'],n['inside']]).buffer(18,cap_style=2,join_style=2)
s=infrastructure_site('botanical-north-gate','湖南省植物园北门',n['objectId'],'scene:'+n['objectId'],n['sourceKey'],ns,n['lowerY']+.05,bt['sources']['north']);s['frame']=nf
s['palette'].update(roof=0x705746,wood=0x816b50,stone=0xa9aaa0,wall=0x8d8d79,floor=0xced0c5,metal=0x7a634b)
stops=[n['outside'],n['upper'],n['inside']];ys=[n['lowerY']+.05,n['upperY']+.05,round(ground(*n['inside'])+.05,3)]
for i,(q,y)in enumerate(zip(stops,ys)):
 floor(s,Point(*q).buffer(4.3,cap_style=3),y,['门前','入园','园内'][i],'gate-'+str(i));s['floors'][-1].update(groundConnection='flush'if i in[0,2]else'grounded')
for i in range(2):
 a,b=stops[i],stops[i+1];dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz);s['stairs'].append({'id':'entrance-flight-'+str(i),'from':{'point':[a[0]+dx/length*3,a[1]+dz/length*3],'level':'gate-'+str(i)},'to':{'point':[b[0]-dx/length*3,b[1]-dz/length*3],'level':'gate-'+str(i+1)},'width':4.8,'landingLength':.65,'maxRiser':.16,'handrails':'both'})
before=[stops[0][0]-nf['u'][0]*3,stops[0][1]-nf['u'][1]*3];after=n['nativePath'][3]
s['paths']=[{'id':'north-public-entry','role':'entrance','width':2.2,'points':[{'point':before,'outdoor':True}]+[{'point':q,'level':'gate-'+str(i)}for i,q in enumerate(stops)]+[{'point':after,'outdoor':True}]}]
# One flight footprint propagates to adjacent floor foundations and finishes.
for fl in s['floors']:
 shape=unary_union([Polygon(r['polygon'],r['holes'])for r in fl['regions']])
 for flight in s['stairs']:shape=shape.difference(stair_clearance_region(flight,side=.16))
 fl['regions']=regions(shape)
# Two leaf canopies use the same affine roof plane for cap and structural ribs.
members=[]
for i,coords in enumerate([[(-33,-16),(18,-2),(-28,3)],[(-27,2),(20,4),(-16,18)]]):
 shape=world(Polygon(coords),nf);gradient=[nf['u'][j]*.20+nf['v'][j]*(.35 if i else-.38)for j in [0,1]];lo=ys[1]+6.5
 r={'region':region(shape),'from':lo,'to':lo+5,'halfSpan':12,'role':'roof','undersideRole':'roof','heightPlane':{'origin':nf['centre'],'gradient':gradient}};s['roofs'].append(r)
 height=lambda q:lo+sum((q[j]-nf['centre'][j])*gradient[j]for j in [0,1])
 for j in range(1,14):
  u=-30+j*3.3;cut=shape.intersection(world(LineString([(u,-30),(u,30)]),nf))
  if cut.geom_type=='LineString':
   a,b=list(cut.coords)[0],list(cut.coords)[-1];linear_member(members,[a[0],height(a)-.2,a[1]],[b[0],height(b)-.2,b[1]],.13)
 for u,v in [(-18,-9),(7,-2),(-12,11)]:
  q=worldpoint(nf,u,v)
  if not shape.covers(Point(*q)):continue
  bottom=ground(*q)-.1;top=height(q)-.2;s['columns'].append({'point':q,'from':bottom,'to':top,'radius':.22,'role':'wood'})
s['extras']=[{'kind':'linear-members','id':'canopy-ribs','members':members,'role':'wood','bottom':ys[0],'height':16}]
q=worldpoint(nf,-5,-13);s['signs']=[{'point':q,'y':ys[0]+3.6,'width':10.5,'height':1.2,'axis':nf['v'],'normal':[-nf['u'][0],-nf['u'][1]],'text':'湖南省植物园','background':'#5b6259','color':'#ebece3'}]
s['occupationRegions']=regions(ns);s['reservePublicCirculation']=True;s['claims'].update(photoCamera=n['camera'],sourceApproach=bt_source['northApproach'],identityCorrection='Unlabelled building1077033020 is200m inside and is not claimed as north gate',estimatedRoofOutline=True,sourcePhotoDate='2017-04-30',currentEntranceReference=bt['sources']['guide'])

# Tianjiyuan greenhouse retains the whole named outline and its front bulge.
for b in chunk(2,9)['buildings']:
 if b['assetSource']['key']=='relation/14336137':claims['relation/14336137']=(Polygon(bt_objects['relation/14336137']['regions'][0]['polygon']),b)
g=bt['greenhouse'];s,p=make('botanical-tianjiyuan','天际苑科研展览温室',g['sourceKey'],'scene:osm:relation/14336137',bt['sources']['greenhouse'],bt['sources']['greenhouse'],base=g['baseY']);s['frame']=g['frame'];f=s['frame'];lp=local(p,f);cut=g['frontRegionV'];dome=lp.intersection(box(-100,-100,100,cut));main=lp.difference(dome);y=s['baseY'];h=g['heightsEstimated'];glass=0x98b8b0
s['palette'].update(glass=glass,frame=0xd8e2d9,roof=glass,metal=0x80b2a1,stone=0xc5cbc0,floor=0xdce0d5,wood=0xcdd5cd,wall=0xc4d2c8,grass=0x8ca86c,dark=0x355451)
s['materialOptions']={'glass':{'transparent':True,'opacity':.42,'depthWrite':False,'roughness':.24,'metalness':.1},'frame':{'roughness':.55,'metalness':.25}}
door=LineString([g['outside'],g['inside']]).buffer(2.1,cap_style=2)
s['shells'].append({'regions':regions(world(main,f)),'from':y+.6,'to':y+h['eave'],'role':'glass'})
s['shells'].append({'regions':regions(world(dome.difference(dome.buffer(-.20,join_style=2)),f).difference(door)),'from':y+.25,'to':y+6.6,'role':'glass'})
plinth=p.difference(p.buffer(-.25,join_style=2)).difference(door);s['shells'].append({'regions':regions(plinth),'from':y-.3,'to':y+.65,'role':'stone'})
# Repeated Venlo gable modules fill only the main source footprint.
minu,minv,maxu,maxv=main.bounds;spans=12;span=(maxu-minu)/spans
for i in range(spans):
 a,b=minu+i*span,minu+(i+1)*span;shape=main.intersection(box(a,minv,b,maxv));roof(s,world(shape,f),y+h['eave'],y+h['gableRidge'],'glass')
 r=s['roofs'][-1];r.update(ridge={'centre':worldpoint(f,(a+b)/2,0),'normal':f['u'],'halfSpan':span/2},undersideRole='glass')
roof(s,world(dome,f),y+6.6,y+h['domeApex'],'glass');r=s['roofs'][-1];dc=g['domeCentre'];r.update(radialCentre=worldpoint(f,*dc),radialProfile={'segments':12,'edgeSegments':3,'curvePower':.55},undersideRole='glass')
members=[]
def gh_xyz(u,v,z):
 q=worldpoint(f,u,v);return[q[0],z,q[1]]
for u in [minu+i*span for i in range(spans+1)]:
 for v in [minv,maxv]:linear_member(members,gh_xyz(u,v,y+.6),gh_xyz(u,v,y+h['eave']),.14)
 for v in [minv+j*(maxv-minv)/8 for j in range(9)]:
  if u<maxu-.01:
   linear_member(members,gh_xyz(u,v,y+h['eave']),gh_xyz(u+span/2,v,y+h['gableRidge']),.11);linear_member(members,gh_xyz(u+span/2,v,y+h['gableRidge']),gh_xyz(u+span,v,y+h['eave']),.11)
for v in [minv,maxv]:
 for z in [y+.8,y+3.5,y+h['eave']]:linear_member(members,gh_xyz(minu,v,z),gh_xyz(maxu,v,z),.10)
for a in list(dome.exterior.coords)[:-1]:
 for j in range(12):
  def at(t):return gh_xyz(dc[0]+(a[0]-dc[0])*t,dc[1]+(a[1]-dc[1])*t,y+6.6+(h['domeApex']-6.6)*(1-t)**.55)
  linear_member(members,at(j/12),at((j+1)/12),.12)
 q=worldpoint(f,*a)
 if Point(*q).distance(door)>.3:linear_member(members,[q[0],y+.2,q[1]],[q[0],y+6.6,q[1]],.12)
s['extras']=[{'kind':'linear-members','id':'greenhouse-frame','members':members,'role':'frame','bottom':y,'height':h['domeApex']}]
# Public vestibule and perimeter have real openings; rear halls remain bodies.
forecourt=LineString(g['approach'][:-2]).buffer(3.2,cap_style=2,join_style=2);vestibule=world(dome,f);public=vestibule.union(LineString(g['approach'][-3:]).buffer(2.5,cap_style=2)).union(p.buffer(3,join_style=2).difference(p))
floor(s,public,y,'天际苑公共入口','public-floor');s['floors'][-1].update(groundConnection='flush')
ad=g['approach'][0];ox,oz=g['outside'];dx,dz=ad[0]-ox,ad[1]-oz;delta=ground(*ad)-y;gradient=[delta*dx/(dx*dx+dz*dz),delta*dz/(dx*dx+dz*dz)]
s['groundApproaches']=[{'id':'forecourt-approach','regions':regions(forecourt),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':y,'targetPlane':{'origin':g['outside'],'gradient':gradient},'blend':4}}]
s['paths']=[{'id':'greenhouse-public-entry','role':'entrance','width':2.1,'points':[{'point':q,**({'outdoor':True}if i<len(g['approach'])-2 else{'level':'public-floor'})}for i,q in enumerate(g['approach'])]}]
s['signs']=[{'point':worldpoint(f,dc[0],lp.bounds[1]-.12),'y':y+3.9,'width':6,'height':.8,'axis':f['u'],'normal':[-f['v'][0],-f['v'][1]],'text':'天际苑','background':'#385e51','color':'#f0f1df'}]
s['buildingRegions']=regions(p);s['occupationRegions']=regions(p);s['sourceRegion']=region(p.union(forecourt).convex_hull);s['claims'].update(publishedAreaClaim=g['publishedAreaClaim'],sourceFootprintArea=g['sourceFootprintArea'],areaDecision='Publication6313sqm and retained source5702sqm are separate claims; no uniform scaling',currentUpgradeSource=bt['sources']['current'],publicScope='Exterior, forecourt and front vestibule; dated exhibition contents are not invented',heightsEstimated=h)

# West entrance: bind the documented approach, without a fabricated gate arch.
w=bt['west'];line=LineString(w['points'][:2]);region_w=line.buffer(4,cap_style=2)
base=ground(*w['points'][0]);s=infrastructure_site('botanical-west-approach','湖南省植物园西门公共入园段','osm:way/1077033068','scene:osm:way/1077033068',w['sourceKey'],region_w,base,bt['sources']['guide'])
q=w['points'][0];floor(s,Point(*q).buffer(2.5,cap_style=3),base,'西门公共入园接点','west-ground');s['floors'][-1].update(groundConnection='flush')
s['paths']=[{'id':'west-public-entry','role':'entrance','width':2.4,'points':[{'point':q,'level':'west-ground'},{'point':w['points'][1],'outdoor':True}]}];s['claims'].update(sourceApproach=bt_source['westApproach'],scope=w['basis']);s['palette'].update(stone=0xb9bdb1)


# R139 Independently named venue next to a mapped host: identity is not inferred
# from nearest building, published gross area, or an unconverted map marker.
meixi_path=ROOT/'data/authoring/meixi-ocean-r139/layout.json';meixi_source_path=ROOT/'data/authoring/meixi-ocean-r139/resolved-source.json'
mx=json.loads(meixi_path.read_text(encoding='utf8'));mx_source=json.loads(meixi_source_path.read_text(encoding='utf8'));p=Polygon(mx['region']['polygon']);s=infrastructure_site(mx['id'],mx['name'],mx['objectId'],mx['poiId'],None,p,mx['baseY'],mx['sources']['amap']);s['frame']=mx['frame'];f=s['frame'];y=s['baseY'];h=mx['heightsEstimated'];s['photo']=mx['sources']['currentEntrance']
s['palette'].update(wall=0xc4b9a3,stone=0xbeb7aa,roof=0x8c9691,wood=0x656a66,dark=0x24444c,glass=0x64858a,metal=0xb8c1ba,blue=0x236c82,grass=0x6d7e48,floor=0xc4c3b8)
s['materialOptions']={'glass':{'transparent':True,'opacity':.4,'depthWrite':False,'roughness':.3},'metal':{'roughness':.5,'metalness':.28}}
# The inherited source-compound contract owns one public void through the major
# body, floor, facade and entry. No bounding-box portal is allowed to cross the
# separately retained shopping centre to the east.
vest=world(box(-2.5,-4.6,12,4.6),f);opening=world(box(-5,-mx['entry']['width']/2,14,mx['entry']['width']/2),f)
body=p.difference(vest);s['shells'].append({'regions':regions(body),'from':y-.2,'to':y+h['roofTerrace'],'role':'wall'})
floor(s,p.union(vest),y,'海洋公园L1入口','L1');s['floors'][-1].update(groundConnection='flush')
roof(s,p,y+h['roofTerrace'],y+h['roofTerrace'],'stone')
ring=p.difference(p.buffer(-.23,join_style=2));s['shells'].append({'regions':regions(ring),'from':y+h['roofTerrace'],'to':y+h['roofTerrace']+h['parapet'],'role':'wall'})
for height in [4.6,9.2]:
 band=p.buffer(.12,join_style=2).difference(p.buffer(-.26,join_style=2));s['shells'].append({'regions':regions(band),'from':y+height-.25,'to':y+height+.16,'role':'stone'})
# Repeated window bays follow actual authored boundary segments, with a local
# outward probe, rather than assigning one facade direction to a curved wing.
ps=list(p.exterior.coords)
for a,b in zip(ps,ps[1:]):
 length=math.dist(a,b)
 if length<3:continue
 tx,tz=(b[0]-a[0])/length,(b[1]-a[1])/length;nx,nz=-tz,tx;mid=((a[0]+b[0])/2,(a[1]+b[1])/2)
 if p.covers(Point(mid[0]+nx*.4,mid[1]+nz*.4)):nx,nz=-nx,-nz
 count=max(1,math.floor(length/4.8))
 for j in range(count):
  q=[a[0]+tx*length*(j+.5)/count+nx*.2,a[1]+tz*length*(j+.5)/count+nz*.2]
  for lo in [0,4.6,9.2]:
   if lo==0 and Point(*q).distance(vest)<.7:continue
   s['windows'].append({'point':q,'axis':[tx,tz],'width':min(3.4,length/count-.5),'from':y+lo+1,'to':y+lo+3.6,'role':'dark','frameRole':'metal','mullionSpacing':1.7})
# Curved public frontage: stone soffit and fascia, upper terrace glass rail.
arc=[worldpoint(f,-4-4*(1-(v/14)**2),v)for v in [-14+i*.7 for i in range(41)]];line=LineString(arc);deck=line.buffer(2.7,cap_style=2,join_style=2)
roof(s,deck,y+h['entranceCanopy'],y+h['entranceCanopy'],'stone')
fascia=line.buffer(.20,cap_style=2,join_style=2);s['shells'].append({'regions':regions(fascia),'from':y+h['entranceCanopy'],'to':y+5.0,'role':'wall'})
outer=LineString([worldpoint(f,-6.8-4*(1-(v/14)**2),v)for v in [-14+i*.7 for i in range(41)]]);s['shells'].append({'regions':regions(outer.buffer(.07,cap_style=2)),'from':y+5.0,'to':y+6.05,'role':'glass'})
members=[]
for a,b in zip(list(outer.coords),list(outer.coords)[1:]):linear_member(members,[a[0],y+6.05,a[1]],[b[0],y+6.05,b[1]],.07)
for q in list(outer.coords)[::5]:linear_member(members,[q[0],y+5,q[1]],[q[0],y+6.05,q[1]],.07)
s['extras']=[{'kind':'linear-members','id':'curved-terrace-rail','members':members,'role':'metal','bottom':y+5,'height':1.1}]
for v in [-12,12]:s['columns'].append({'point':worldpoint(f,-3,v),'from':y,'to':y+h['entranceCanopy'],'radius':.24,'role':'stone'})
# Actual named glazed doorway and blue side panels; ticket posters, prices and
# repeated unrelated shops are deliberately not fabricated.
for v in [-3.5,3.5]:
 s['windows'].append({'point':worldpoint(f,.12,v),'axis':f['v'],'width':2.4,'from':y+.2,'to':y+3.35,'role':'glass','frameRole':'metal','mullionSpacing':1.2})
 panel=world(box(-.12,v-.55,.12,v+.55),f);s['shells'].append({'regions':regions(panel),'from':y+.25,'to':y+2.8,'role':'blue'})
roof(s,vest,y+3.7,y+3.7,'stone');s['signs']=[{'point':worldpoint(f,-.3,0),'y':y+3.35,'width':6.3,'height':.6,'axis':f['v'],'normal':[-f['u'][0],-f['u'][1]],'text':'梅溪海洋公园','background':'#3e4544','color':'#e9eee8'}]
public=LineString(mx['approach'][:-1]).buffer(2.4,cap_style=2,join_style=2).union(deck.buffer(1.2)).difference(p.difference(vest))
ad=mx['approach'][0];origin=mx['entry']['outside'];dx,dz=ad[0]-origin[0],ad[1]-origin[1];delta=ground(*ad)-y;gradient=[delta*dx/(dx*dx+dz*dz),delta*dz/(dx*dx+dz*dz)]
s['groundApproaches']=[{'id':'meixi-street-approach','regions':regions(public),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':y,'targetPlane':{'origin':origin,'gradient':gradient},'blend':3}}]
s['paths']=[{'id':'street-approach','role':'public','width':2.4,'points':[{'point':q,'outdoor':True}for q in mx['approach'][:-2]]},{'id':'public-entry','role':'entrance','width':2.4,'points':[{'point':q,**({'outdoor':True}if i==0 else{'level':'L1'})}for i,q in enumerate(mx['approach'][-3:])]}]
s['reservePublicCirculation']=True;s['buildingRegions']=regions(p);s['occupationRegions']=regions(p.union(public));s['sourceRegion']=region(p.union(public).convex_hull)
s['catalogEntry']={'id':s['poiId'],'objectId':s['objectId'],'name':s['name'],'aliases':['梅溪海立方环游城'],'category':'主题公园','district':'岳麓区','world':{'x':mx_source['amap']['worldApprox'][0],'y':y,'z':mx_source['amap']['worldApprox'][1]},'pointRole':'representative','position':{'source':s['source'],'coordinateMethod':'Amap GCJ02 approximately converted to WGS84 and world metres; not an entrance'},'productionScope':{'status':'included-urban','boundarySha256':mx_source['urbanBoundarySha256']},'sourceIds':['amap:B0IAFC8XTG']}
s['claims'].update(identity=mx['identity'],imageRegistration=mx['imageRegistration'],publishedGrossAreaClaim=mx['publishedAreaClaim'],authoredWingFootprintArea=mx['authoredFootprintArea'],areaDecision='Published attraction gross area and image-traced host-wing footprint are separate; neither is rescaled or treated as a measured tenancy boundary',coordinateRegistration=mx_source['amap'],adjacentSourceKey=mx['identity']['adjacentSourceKey'],sourceOwnership='No ownership of adjacent mapped mall building; venue has an independent Amap identity with photo/imagery-authored geometry',estimates=h,reuseDecision=mx['reuseDecision'],publicScope=mx['reuseDecision']['publicScope'],sources=mx['sources'])


# R140 City Island: public curved decks, structure and physical navigation share
# one three-dimensional metre centreline; raw lake/island/road claims are retained.
meixi_lake_path=ROOT/'data/authoring/meixi-lake-r140/layout.json';meixi_lake_source=ROOT/'data/authoring/meixi-lake-r140/source-objects.json'
ml=json.loads(meixi_lake_path.read_text(encoding='utf8'));ml_source=json.loads(meixi_lake_source.read_text(encoding='utf8'));island=Polygon(ml['region']['polygon']);s=infrastructure_site(ml['id'],ml['name'],ml['objectId'],ml['poiId'],ml['sourceKey'],island,ml['baseY'],ml['sources']['designer']);y=s['baseY'];cx,cz=ml['centre']
s['photo']=ml['sources']['renewal'];s['palette'].update(wall=0xd4d7d1,stone=0xc5c6bb,floor=0xc6c7bd,wood=0x918573,metal=0x969d9c,glass=0x9bb4b8,dark=0x485756,roof=0xd8d9d1,grass=0x6d8050)
s['materialOptions']={'glass':{'transparent':True,'opacity':.24,'depthWrite':False,'roughness':.34},'metal':{'roughness':.5,'metalness':.25}}
floor(s,island,y,'城市岛公共广场','plaza');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=6)
# A finish plane is explicit in both rendered and executable deck stations.
circuit=[[x,yy+.018,z]for x,yy,z in ml['circuit']];bridge=[[x,yy+.018,z]for x,yy,z in ml['bridge']]
def public_deck(id,label,ps,width,ground_start=False,ground_end=False):
 return{'kind':'elevated-walkway','id':id,'label':label,'points':ps,'width':width,'depth':.36,'centreDepth':1.7,'guardHeight':1.2,'surfaceRole':'wood','structureRole':'wall','groundStart':ground_start,'groundEnd':ground_end,'bottom':min(p[1]for p in ps)-1.7,'height':max(p[1]for p in ps)-min(p[1]for p in ps)+2.9}
s['extras']=[public_deck('island-inlet-bridge','城市岛入岛步桥',bridge,4.5,True,True),public_deck('double-spiral','双螺旋观景步道',circuit,6,True,True)]
members=[];radius0=21.5
for i in range(32):
 angle=2*math.pi*i/32;lo=[cx+radius0*math.cos(angle),y,cz+radius0*math.sin(angle)];support_rise=30-1.7-.85*math.sqrt(5)/2;hi=[cx+(radius0+support_rise/2)*math.cos(angle),y+support_rise,cz+(radius0+support_rise/2)*math.sin(angle)];linear_member(members,lo,hi,.85)
 floor(s,Point(lo[0],lo[2]).buffer(.85,resolution=4),y+.18,'斜柱基座','column-base-'+str(i));s['floors'][-1]['groundConnection']='elevated'
s['extras'].append({'kind':'linear-members','id':'32-inclined-columns','members':members,'role':'metal','bottom':y,'height':30})
# The actual park entrance is kept separate from the long ramp circuit.
ps=ml['publicApproach'];s['paths']=[{'id':'public-entry','role':'entrance','width':2.6,'points':[{'point':q,'outdoor':True}for q in ps]}]
s['paths'].append({'id':'plaza-to-spiral','role':'public','width':3,'points':[{'point':q,'level':'plaza'}for q in ml['plazaLink']]})
start=bridge[0];s['groundApproaches']=[{'id':'bank-entry','regions':regions(LineString(ps).buffer(2.6,cap_style=2)),'publicSupport':True,'surfaceRole':'stone','groundReplacement':True}]
s['roadProfiles']=[{'sourceKey':key,'replacementId':s['id']+':'+('double-spiral'if key.endswith('660')else'island-inlet-bridge'),'source':s['source'],'scope':'Replace the flat schematic source line with the explicitly assembled XYZ public deck; original nodes retained in authoring claims'}for key in ml['replacedSourceRoads']]
s['signs']=[{'point':[start[0],start[2]],'y':start[1]+2.6,'width':5,'height':.7,'axis':[1,0],'normal':[0,-1],'text':'梅溪湖城市岛','background':'#4d5b59','color':'#e8eae3'}]
occupied=island.union(LineString([(p[0],p[2])for p in bridge]).buffer(3,cap_style=2));s['sourceRegion']=region(occupied.convex_hull);s['occupationRegions']=regions(occupied);s['claims'].update(sourceRoadClaims=ml['sourceRoadClaims'],referenceDimensions=ml['dimensions'],heightClaims=ml['heightClaims'],baseDatumPolicy=ml['baseDatumPolicy'],lakeLevel=ml['lakeLevel'],estimates=ml['estimates'],reuseDecision=ml['reuseDecision'],primaryDrawings='KSP ENGEL original site/plan SVG read and viewed; original section SVG unavailable after two bounded attempts',scope='Main double-spiral mass,32 inclined supports, public island floor, native inlet bridge and reachable observation deck. Other site architecture and the2026 axis extension remain separate work.')


# R143 Festival Island: existing members, planar roof slabs and public-section
# consumers assemble the major subjects; source records remain independent.
festival_path=ROOT/'data/authoring/festival-island-r143/layout.json';festival_source_path=ROOT/'data/authoring/festival-island-r143/source-objects.json'
fi=json.loads(festival_path.read_text(encoding='utf8'));fi_source=json.loads(festival_source_path.read_text(encoding='utf8'))
fi_ways={str(w['id']):w for w in fi_source['ways']}

def panel_triangle(site,points,role='glass',module=None):
 a,b,c=points;ux,uz=b[0]-a[0],b[2]-a[2];vx,vz=c[0]-a[0],c[2]-a[2];det=ux*vz-uz*vx
 if abs(det)<1e-9:return
 gy=((b[1]-a[1])*vz-(c[1]-a[1])*uz)/det;gz=(ux*(c[1]-a[1])-vx*(b[1]-a[1]))/det
 p=Polygon([(v[0],v[2])for v in points]);site['roofs'].append({'region':region(p),'from':a[1],'to':max(v[1]for v in points),'halfSpan':1,'role':role,'undersideRole':role,'heightPlane':{'origin':[a[0],a[2]],'gradient':[gy,gz]},'module':module,'basis':'Photo-estimated planar panel; existing closed roof slab and physical profile'})

def panel_quad(site,points,role='glass',module=None):
 panel_triangle(site,[points[0],points[1],points[2]],role,module);panel_triangle(site,[points[0],points[2],points[3]],role,module)

def public_ground_chain(site,id,points,heights,width=4.8):
 for i,(a,b)in enumerate(zip(points,points[1:])):
  dx,dz=b[0]-a[0],b[1]-a[1];length=dx*dx+dz*dz
  if length<.001:continue
  # Source nodes stay fixed; physical bands overlap at their common endpoint
  # so Float32 triangulation cannot leave the standing point just outside.
  overlap=.12/math.sqrt(length);band=LineString([[a[0]-dx*overlap,a[1]-dz*overlap],[b[0]+dx*overlap,b[1]+dz*overlap]])
  site.setdefault('groundApproaches',[]).append({'id':id+'-'+str(i),'regions':regions(band.buffer(width/2,cap_style=2,join_style=2)),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':heights[i],'targetPlane':{'origin':a,'gradient':[(heights[i+1]-heights[i])*dx/length,(heights[i+1]-heights[i])*dz/length]},'blend':3}})

def native_road_finish(binding,source_roads):
 # Raw road/DEM altitude is not its finished walking plane. Resolve the
 # retained source node and shared road section before grading its approach.
 points=[q for r in source_roads if 'way/'+str(r['id'])==binding['sourceKey'] for q in r['points']]
 q=min(points,key=lambda q:math.dist([q[0],q[2]],binding['point']))
 assert math.dist([q[0],q[2]],binding['point'])<.01,('No exact native landing',binding)
 section=json.loads((ROOT/'data/road-profiles.json').read_text(encoding='utf8'))['section']
 return q[1]+section['surfaceY']

st=fi['star'];star_raw=fi_ways[st['sourceKey'].split('/')[1]];star_source=Polygon(star_raw['polygon']);sx,sz=star_source.centroid.coords[0];sy=ground(sx,sz)
star_pad=Point(sx,sz).buffer(st['pavedOuter'],resolution=32);star_bed=Point(sx,sz).buffer(st['pavedInner'],resolution=32)
s=infrastructure_site(st['id'],st['name'],st['objectId'],st['poiId'],st['sourceKey'],star_pad,sy,st['source']);star_site=s
used[st['sourceKey']]={'polygon':region(star_source),'tags':star_raw['tags'],'height':st['height'],'basis':'Native artwork outline with operator-published18m height and30m diameter'}
s['photo']=st['photo'];s['palette'].update(metal=0xc7cdce,wall=0xc5c6b9,grass=0x6c8d52,floor=0xcbd0c4,stone=0xc9c9bd);s['materialOptions']={'metal':{'roughness':.38,'metalness':.65}}
floor(s,star_pad.difference(star_bed),sy,'长沙之星环形公共步道','plaza');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=5)
s['shells'].append({'regions':regions(star_bed),'from':sy-.35,'to':sy+.16,'role':'grass'})
s['groundApproaches']=[{'id':'private-planted-base','regions':regions(star_bed),'publicSupport':False,'surfaceRole':'grass','grading':{'targetY':sy-.05,'blend':3}}]
members=[];module_counts=[];cos_low=math.cos(4*math.pi/5);shape=[];star_scale=st['diameter']/(2*math.hypot(st['planeRadius'],st['halfWidth']))
for j in range(10):
 angle=j*math.pi/5;radius=1 if j%2==0 else st['innerRatio'];shape.append([math.sin(angle)*radius*st['halfWidth']/math.sin(2*math.pi/5),(math.cos(angle)*radius-cos_low)/(1-cos_low)*st['height']])
for k in range(st['modules']):
 angle=st['orientation']+k*2*math.pi/st['modules'];nx,nz=math.cos(angle),math.sin(angle);tx,tz=-nz,nx;before=len(members)
 def fan_point(u,h,t):
  radial=st['hubRadius']+(st['planeRadius']-st['hubRadius'])*t;scale=.16+.84*t
  return[sx+(nx*radial+tx*u*scale)*star_scale,sy+st['hubHeight']+(h-st['hubHeight'])*t,sz+(nz*radial+tz*u*scale)*star_scale]
 samples=[]
 for j,a in enumerate(shape):
  b=shape[(j+1)%len(shape)]
  for q in range(st['spokesPerEdge']):
   t=q/st['spokesPerEdge'];u=a[0]+(b[0]-a[0])*t;h=a[1]+(b[1]-a[1])*t;samples.append((u,h))
   for lo,hi in[(0,.42),(.42,.75),(.75,1)]:linear_member(members,fan_point(u,h,lo),fan_point(u,h,hi),st['wireWidth'])
 for t,width in[(1,st['contourWidth']),(.44,.045),(.73,.045)]:
  for j,a in enumerate(samples):linear_member(members,fan_point(*a,t),fan_point(*samples[(j+1)%len(samples)],t),width)
 module_counts.append(len(members)-before)
s['extras']=[{'kind':'linear-members','id':'five-star-fans','members':members,'role':'metal','bottom':sy,'height':18}]
ring=[[sx+math.cos(a)*st['loopRadius'],sz+math.sin(a)*st['loopRadius']]for a in[2*math.pi*i/64 for i in range(65)]]
s['paths']=[{'id':'native-east-entry','role':'entrance','width':2.8,'handrails':'none','points':[{'point':[-10094.19,426.8],'outdoor':True},{'point':ring[0],'level':'plaza'}]},{'id':'public-ring','role':'public','width':3.2,'points':[{'point':p,'level':'plaza'}for p in ring]}]
s['occupationRegions']=regions(star_pad);s['claims'].update(publishedHeight=18,publishedDiameter=30,moduleCount=5,membersPerModule=module_counts,rawSourceOutline=region(star_source),rawSourceTags=star_raw['tags'],nativeGroundDatum=sy,scope='Five open wire-star modules, planted exclusion base and public ring; lighting show and wire survey detail deferred',estimates=fi['estimates'])

di=fi['diamond'];diamond_raw=fi_ways[di['sourceKey'].split('/')[1]];p=Polygon(diamond_raw['polygon']);df=frame(p);dx,dz=df['centre'];dy=ground(dx,dz);pad=p.buffer(4,join_style=2)
s=infrastructure_site(di['id'],di['name'],di['objectId'],di['poiId'],di['sourceKey'],pad,dy,di['source']);diamond_site=s
used[di['sourceKey']]={'polygon':region(p),'height':fi_source['building']['height'],'heightProvenance':fi_source['building']['heightProvenance'],'tags':diamond_raw['tags']};s['frame']=df;s['photo']=di['photo'];s['palette'].update(glass=0xa4bcb3,wall=0xd3d0c2,metal=0xc7cbc4,wood=0xb9b8aa,floor=0x99958b,stone=0xc6c4b5)
s['materialOptions']={'glass':{'transparent':True,'opacity':.28,'depthWrite':False,'roughness':.32},'metal':{'roughness':.44,'metalness':.3}}
base=dy+di['platformRise'];s['baseY']=round(base,6);floor(s,p,base,'钻石宫外部台基','forecourt');s['floors'][-1].update(groundConnection='elevated',slabThickness=di['platformRise'])
s['groundApproaches']=[{'id':'public-apron','regions':regions(pad),'publicSupport':True,'surfaceRole':'floor','groundReplacement':True,'grading':{'targetY':dy,'blend':4}}]
def dxyz(u,v,h):
 x,z=worldpoint(df,u,v);return[x,base+h,z]
framing=[];n=di['baysEstimated'];rows=di['rowsEstimated'];half=di['length']/2
for k in range(n):
 u0=-half+di['length']*k/n;u1=-half+di['length']*(k+1)/n
 def roof_point(u,t,side,along):
  w=di['width']/2-2.2*(abs(u)/half)**2;h=1.05+(di['heightEstimated']-1.55)*(1-t)+.5*along
  return dxyz(u,side*w*t,h)
 for side in[-1,1]:
  for j in range(rows):
   lo,hi=j/rows,(j+1)/rows;q=[roof_point(u0,lo,side,0),roof_point(u1,lo,side,1),roof_point(u1,hi,side,1),roof_point(u0,hi,side,0)];panel_quad(s,q,'glass','fold-'+str(k)+'-'+str(side)+'-'+str(j))
   for a,b in zip(q,q[1:]+q[:1]):linear_member(framing,a,b,.075)
  linear_member(framing,roof_point(u0,1,side,0),roof_point(u1,1,side,1),.18)
  linear_member(framing,dxyz(u0,side*6.1,.05),roof_point(u0,.13,side,0),.24)
# Gable silhouettes and closed glazing use the same planar roof-slab family.
# A small inward lean gives finite XZ thickness; it is an attributed estimate.
outer=Polygon([[-6.8,.03],[-6.8,1.05],[-.9,9.45],[.9,9.45],[6.8,1.05],[6.8,.03]])
glazing=Polygon([[-2.7,.03],[-3.65,6.2],[-.9,9.45],[.9,9.45],[3.65,6.2],[2.7,.03]])
from shapely.ops import triangulate
for side in[-1,1]:
 def facade(v,h):return dxyz(side*(half-h/36),v,h)
 for role,shape in[('wall',outer.difference(glazing)),('glass',glazing)]:
  for part in polygons(shape):
   for tri in triangulate(part):
    if part.covers(tri.representative_point()):panel_triangle(s,[facade(v,h)for v,h in list(tri.exterior.coords)[:3]],role,'gable-'+str(side))
 for shape in[outer,glazing]:
  pts=list(shape.exterior.coords)
  for a,b in zip(pts,pts[1:]):linear_member(framing,facade(*a),facade(*b),.12)
 for h,w in[(2.8,3.1),(5.2,3.5),(7.2,2.8)]:linear_member(framing,facade(-w,h),facade(w,h),.07)
 for v in[-.95,0,.95]:linear_member(framing,facade(v,.06),facade(v,2.8),.075)
s['extras']=[{'kind':'linear-members','id':'folded-roof-frame','members':framing,'role':'metal','bottom':dy,'height':di['heightEstimated']+1}]
outside=worldpoint(df,-21.2,0);upper=worldpoint(df,-17.9,0)
# The native plinth boundary is oblique, not the building frame's bounding box.
# The same flight footprint reserves its recess in the closed elevated slab;
# leave an 8cm overlap with the actual upper landing rather than a slab wall.
front_flight={'from':{'point':outside},'to':{'point':upper},'width':3.4,'landingLength':.6}
s['floors'][-1]['regions']=regions(p.difference(stair_clearance_region(front_flight,after=-.52,side=.02)))
s['paths']=[{'id':'front-steps','role':'entrance','width':3.2,'handrails':'none','points':[{'point':outside,'outdoor':True},{'point':upper,'level':'forecourt'}]}]
approach=fi['approach']+[outside];heights=[ground(*q)for q in approach];heights[0]=native_road_finish(fi['approachLanding'],fi_source['roads']);heights[-1]=dy;public_ground_chain(s,'native-island-approach',approach,heights)
s['claims']['nativeLanding']={**fi['approachLanding'],'finishedY':heights[0],'basis':'Retained native source point plus common road section finish; approach cap retains its shared18mm surface separation'}
connector=fi['starConnector'];heights=[dy+(sy-dy)*i/(len(connector)-1)for i in range(len(connector))];public_ground_chain(s,'star-connection',connector,heights)
s['paths'].extend([{'id':'native-approach','role':'public','width':2.8,'handrails':'none','points':[{'point':q,'outdoor':True}for q in approach]},{'id':'star-connection','role':'public','width':2.8,'handrails':'none','points':[{'point':q,'outdoor':True}for q in connector]}])
s['occupationRegions']=regions(unary_union([pad,LineString(approach).buffer(2.9),LineString(connector).buffer(2.9)]));s['sourceRegion']=region(unary_union([pad,LineString(approach).buffer(3),LineString(connector).buffer(3)]).convex_hull)
s['claims'].update(publishedDimensions={'length':26,'width':18,'floorArea':350},rawSourceOutline=region(p),rawSourceFootprintArea=p.area,rawSourceHeight=fi_source['building']['height'],rawSourceHeightProvenance=fi_source['building']['heightProvenance'],modelHeightEstimated=di['heightEstimated'],roofGlazingModulesEstimated=n*rows*2,nativeGroundDatum=dy,scope='Photo-derived A-frame folded exterior,closed glass gables,west public plinth/steps and retained native public approaches; hall interior deferred',estimates=fi['estimates'])

# R144: source-bound waterfront, shared closed graded ground and placements.
waterfront_path=ROOT/'data/authoring/festival-waterfront-r144/layout.json';waterfront_source=ROOT/'data/authoring/festival-waterfront-r144/source-objects.json'
wf=json.loads(waterfront_path.read_text(encoding='utf8'));ws=json.loads(waterfront_source.read_text(encoding='utf8'));ww={str(w['id']):w for w in ws['ways']};wr={r['id']:r for r in ws['roads']}
beach=Polygon(ww['1350621387']['polygon']);bp=list(beach.exterior.coords)[:-1];inner=LineString(bp[:7]);outer=LineString([bp[6],*bp[7:],bp[0]])
upper=native_road_finish(wf['landing'],ws['roads']);lower=upper-wf['steps']['rise'];lake=next(w['surface']['level']for w in chunk(-10,0)['water']if w['sourceKey']=='relation/9600800');shore=lake+wf['sandOuterAboveLakeEstimated']
main=wr['1350613587']['points'];end=next(i for i,q in enumerate(main)if math.dist([q[0],q[2]],[-9314.53,311.31])<.02);public=[[x,z]for x,y,z in main[:end+1]]
garden_native=wr['1350613594']['points'];start=next(i for i,q in enumerate(garden_native)if math.dist([q[0],q[2]],[-9314.53,311.31])<.02);garden=[[x,z]for x,y,z in garden_native[:start+1]][::-1]
# The source public path to the circular play area joins the garden at its
# recorded endpoint; no shortcut is drawn across its climbing apparatus.
ring_c=wf['playCircle']['centre'];rc=Point(*ring_c);ring_floor=rc.buffer(12.2,resolution=24).difference(rc.buffer(wf['playCircle']['playRadius'],resolution=24));blue_circle=rc.buffer(wf['playCircle']['playRadius'],resolution=24)
blue_lobes=LineString(wf['playLobes']).buffer(7,cap_style=1,join_style=1);walk=LineString(public).buffer(wf['walkWidth']/2,cap_style=1,join_style=1).union(LineString(garden).buffer(2,cap_style=1,join_style=1)).union(ring_floor)
blue=blue_circle.union(blue_lobes).difference(walk)
precinct=beach.union(walk).union(blue).convex_hull;centre=precinct.centroid
s=infrastructure_site(wf['id'],wf['name'],wf['objectId'],wf['poiId'],wf['sourceKey'],precinct,upper,wf['source']);s['photo']=wf['photo'];s['palette'].update(sand=wf['sandColor'],play=wf['playColor'],grass=0xa8b98c,stone=0xc9c6b6,floor=0xc9c6b6,metal=0xe3e3d9,shade=0xe9e8dd)
s['materialOptions']={'sand':{'roughness':.96},'play':{'roughness':.9},'metal':{'roughness':.45,'metalness':.12}}
used[wf['sourceKey']]={'polygon':region(beach),'tags':ww['1350621387']['tags'],'basis':'Exact native beach outline retained independently of adjoining reconstructed public precinct'}
# Shared straight flights follow two end sections of the curved boundary.
# One flight footprint cuts both upper and lower finished regions.
flights=[]
for id,q,normal in [('north',[-9296.5,248.5],[.945,-.327]),('south',[-9289.0,317.0],[.26,.9656])]:
 length=wf['steps']['run'];a=[q[0]+normal[0]*1.3,q[1]+normal[1]*1.3];b=[a[0]-normal[0]*length,a[1]-normal[1]*length]
 flights.append({'id':id+'-sand-steps','from':{'point':a,'level':'sand-landing'},'to':{'point':b,'level':'promenade'},'width':wf['steps']['width'],'landingLength':wf['steps']['landingLength'],'maxRiser':.15,'handrails':'none'})
 s['stairs'].append(flights[-1])
 # Complete upper/lower mouths, including the half-body approach band.
 walk=walk.union(Point(*b).buffer(3.6));
low_landing=inner.buffer(1.25,cap_style=2,join_style=2).intersection(beach.buffer(.15));low_landing=low_landing.union(unary_union([Point(*f['from']['point']).buffer(2.8)for f in flights]))
cut=unary_union([stair_clearance_region(f,before=.02,after=.02)for f in flights])
cut=set_precision(cut,.001);walk=set_precision(walk.difference(cut),.001);low_landing=set_precision(low_landing.difference(cut).difference(walk),.001)
floor(s,walk,upper,'滨水公共步道','promenade');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=4)
floor(s,low_landing,lower,'白沙滩台阶下平台','sand-landing');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=2)
# Affine triangle sections retain the actual polygon, its bends and both
# height boundaries. The runtime closes the same visible cap below the water.
s['groundApproaches']=[];sand_public=set_precision(beach.difference(walk.union(low_landing).union(cut)),.001);depth=upper-lake+.5
def sand_finish_height(q):
 distance_lower=Point(*q).distance(low_landing);distance_outer=Point(*q).distance(outer)
 return lower if distance_lower<.00001 else (lower*distance_outer+shore*distance_lower)/(distance_lower+distance_outer)
for i,tri in enumerate(polygons(constrained_delaunay_triangles(sand_public))):
 pts=list(tri.exterior.coords)[:3];ys=[sand_finish_height(q)for q in pts];a,b,c=pts;det=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);gx=((ys[1]-ys[0])*(c[1]-a[1])-(ys[2]-ys[0])*(b[1]-a[1]))/det;gz=((b[0]-a[0])*(ys[2]-ys[0])-(c[0]-a[0])*(ys[1]-ys[0]))/det
 rs=regions(tri)
 if rs:s['groundApproaches'].append({'id':'sand-section-'+str(i),'regions':rs,'publicSupport':True,'surfaceRole':'sand','sectionDepth':depth,'groundReplacement':True,'grading':{'targetY':ys[0],'targetPlane':{'origin':list(a),'gradient':[gx,gz]},'blend':2}})
for i,r in enumerate(regions(blue.difference(walk.union(low_landing).union(cut)))):s['groundApproaches'].append({'id':'play-surface-'+str(i),'regions':[r],'publicSupport':True,'surfaceRole':'play','sectionDepth':.4,'groundReplacement':True,'grading':{'targetY':upper-.018,'blend':2}})
lawn=precinct.difference(beach.union(walk).union(blue).union(low_landing).union(cut));s['groundApproaches'].append({'id':'garden-lawn','regions':regions(lawn),'publicSupport':False,'surfaceRole':'grass','groundReplacement':True,'grading':{'targetY':upper-.018,'blend':4}})
# Existing batched members form the real climbing-dome type and shore fence.
members=[];cx,cz=ring_c;radius=wf['playCircle']['domeRadius'];height=wf['playCircle']['domeHeight']
for k in range(12):
 a=k*math.pi/6
 for j in range(6):
  def at(t):return[cx+math.cos(a)*radius*math.cos(t),upper+height*math.sin(t),cz+math.sin(a)*radius*math.cos(t)]
  linear_member(members,at(j*math.pi/12),at((j+1)*math.pi/12),.075)
for j in range(1,5):
 t=j*math.pi/12
 for k in range(24):linear_member(members,[cx+math.cos(k*math.pi/12)*radius*math.cos(t),upper+height*math.sin(t),cz+math.sin(k*math.pi/12)*radius*math.cos(t)],[cx+math.cos((k+1)*math.pi/12)*radius*math.cos(t),upper+height*math.sin(t),cz+math.sin((k+1)*math.pi/12)*radius*math.cos(t)],.06)
s['extras'].append({'kind':'linear-members','id':'climbing-dome','members':members,'role':'metal','bottom':upper,'height':height})
fence=[];count=math.ceil(outer.length/.9);outer_points=list(outer.coords);outer_heights=[lower]+[shore]*(len(outer_points)-2)+[lower]
def shore_height(distance):
 station=0
 for j,(a,b)in enumerate(zip(outer_points,outer_points[1:])):
  length=math.dist(a,b)
  if distance<=station+length+1e-8:return outer_heights[j]+(outer_heights[j+1]-outer_heights[j])*min(1,max(0,(distance-station)/length))
  station+=length
 return outer_heights[-1]
for j in range(count+1):
 q=outer.interpolate(j/count,normalized=True);y=shore_height(outer.length*j/count)+.018;linear_member(fence,[q.x,y,q.y],[q.x,y+1.0,q.y],.055)
 if j:
  for h in [.25,.85]:linear_member(fence,[prev.x,prev_y+h,prev.y],[q.x,y+h,q.y],.055)
 prev=q;prev_y=y
s['extras'].append({'kind':'linear-members','id':'shore-barrier','members':fence,'role':'metal','bottom':shore,'height':1.02})
for i,ps in enumerate(wf['shadeCanopies']):
 peak=[sum(p[0]for p in ps)/3,upper+3.4,sum(p[1]for p in ps)/3]
 for j,q in enumerate(ps):
  s['columns'].append({'point':q,'radius':.055,'from':upper,'to':upper+2.6,'role':'metal'});b=ps[(j+1)%3];panel_triangle(s,[[q[0],upper+2.6,q[1]],[b[0],upper+2.6,b[1]],peak],'shade','shade-'+str(i))
# Preserve natural trees as photo estimates with exact scene ownership, using
# the existing environment factory rather than a new plant renderer.
s['environmentObjects']=[{'id':s['id']+':tree:'+str(i),'objectId':s['objectId'],'kind':'tree','profile':'woodland-tree','variant':'mature-broadleaf','x':q[0],'z':q[1],'yaw':i*.87,'variationSeed':i*.13,'leafTint':0xcbd4b9,'dimensions':{'height':7.5+i%3,'crownDiameter':5.5+i%2,'trunkDiameter':.32},'source':{'state':'photo-informed-estimate','url':wf['photo'],'basis':'Photo/aerial interpreted tree positions,not mapped individual stems'}}for i,q in enumerate(wf['trees'])if lawn.buffer(-1).covers(Point(*q))]
path=lambda id,ps,level=None,role='public',width=2.0:{'id':id,'role':role,'width':width,'handrails':'none','points':[{'point':list(q),**({'level':level}if level else{'outdoor':True})}for q in ps]}
s['paths']=[path('native-entrance',public[:3],'promenade','entrance',wf['walkWidth']),path('upper-waterfront',public,'promenade',width=wf['walkWidth']),path('garden-link',garden,'promenade',width=4)]
for f in flights:s['paths'].append(path(f['id']+'-path',[f['to']['point'],f['from']['point']],None,width=f['width']));s['paths'][-1]['points']=[f['to'],f['from']]
ring=[[cx+math.cos(i*math.pi/16)*10.5,cz+math.sin(i*math.pi/16)*10.5]for i in range(33)];s['paths'].append(path('play-circle',ring,'promenade',width=12.2-wf['playCircle']['playRadius']))
# Derive the complete sand line from the real curved inner boundary. Hand
# placed intermediate knots can cross back into the upper garden at a bend.
sand_line=inner.offset_curve(-2.4,join_style=1)
sand_line=substring(sand_line,sand_line.project(Point(*flights[0]['from']['point'])),sand_line.project(Point(*flights[1]['from']['point'])))
sand_points=list(sand_line.coords)
assert beach.union(low_landing).buffer(.001).covers(LineString([flights[0]['from']['point'],*sand_points,flights[1]['from']['point']]).buffer(.6)), 'Sand route leaves physical public support'
s['paths'].append(path('sand-circuit',[flights[0]['from']['point'],*sand_points,flights[1]['from']['point']]))
s['paths'][-1]['points'][0]={'point':flights[0]['from']['point'],'level':'sand-landing'};s['paths'][-1]['points'][-1]={'point':flights[1]['from']['point'],'level':'sand-landing'}
# Finished-floor ownership is resolved before an outdoor height is sampled.
# A point in the stair landing must not inherit the raw terrain below it.
for route in s['paths']:
 for point in route['points']:
  if not point.get('outdoor'):continue
  q=Point(*point['point']);owners=[f for f in s['floors']if any(Polygon(r['polygon'],r['holes']).buffer(.00001).covers(q)for r in f['regions'])]
  assert len(set(f['y']for f in owners))<=1,('Ambiguous finished route point',s['id'],point)
  if owners:point.pop('outdoor');point['level']=owners[0]['id']
  else:
   landings=[]
   for flight in s['stairs']:
    a,b=flight['from']['point'],flight['to']['point'];dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz);along=((q.x-a[0])*dx+(q.y-a[1])*dz)/length;lateral=abs((q.x-a[0])*(-dz)+(q.y-a[1])*dx)/length
    if lateral>flight['width']/2:continue
    if -.08<=along<=flight['landingLength']:landings.append(flight['from']['level'])
    elif length-flight['landingLength']<=along<=length+.08:landings.append(flight['to']['level'])
   assert len(set(landings))<=1,('Ambiguous stair landing',point)
   if landings:point.pop('outdoor');point['level']=landings[0]
resolved_clearances=unary_union([walk,low_landing,cut])
for approach in s['groundApproaches']:
 approach['capMode']='affine'
 if approach['surfaceRole']!='sand':approach['regions']=regions(set_precision(unary_union([Polygon(r['polygon'],r['holes'])for r in approach['regions']]).difference(resolved_clearances),.001))
s['groundApproaches']=[a for a in s['groundApproaches']if a['regions']]
s['dryGroundRegions']=regions(beach.union(precinct.intersection(Polygon(ww['690906019']['polygon']))));s['occupationRegions']=regions(precinct);s['sourceRegion']=region(precinct);s['claims'].update(rawSourceOutline=region(beach),rawSourceArea=beach.area,sourceRoadKeys=['way/'+r['id']for r in ws['roads']],nativeLanding={**wf['landing'],'finishedY':upper},lakeLevel=lake,upperPublicY=upper,sandUpperY=lower,sandShoreY=shore,estimates=wf['estimates'],scope='White beach,upper public walk,two stair flights,play circles/climbing frame,shade andphoto-informed tree context; no newNPC behavior')

# R145: verified urban attraction identity, north precinct and full native
# valley/shore paths. Reuse the closed XYZ deck and source compound factories.
taohua_path=ROOT/'data/authoring/taohualing-r145/layout.json';taohua_source=ROOT/'data/authoring/taohualing-r145/source-objects.json'
th=json.loads(taohua_path.read_text(encoding='utf8'));ts=json.loads(taohua_source.read_text(encoding='utf8'));tw={w['id']:w for w in ts['ways']}
entry_points=th['entry']['points'];valley_points=th['valley']['points'];shore_points=th['shore']['points']
def ground_deck_junction(points,native,metres=10):
 # Join with the road's outgoing tangent and complete finished cross section,
 # not just its shared point. A side exit at a falling road drops the feet
 # while their body still overlaps the deck's structural edge.
 assert math.dist([points[-1][0],points[-1][2]],[native[0][0],native[0][2]])<.02
 line=LineString([[p[0],p[2]]for p in native]);run=min(metres,line.length);out=list(points)
 stations=[0]
 for a,b in zip(native,native[1:]):stations.append(stations[-1]+math.dist([a[0],a[2]],[b[0],b[2]]))
 for _ in stations:
  previous=max(d for d in stations if d<run-1e-6)
  if run-previous>=4 or run>=line.length-1e-6:break
  run=min(line.length,previous+4)
 for x,z in list(substring(line,0,run).coords)[1:]:out.append([x,ground(x,z)+.12,z])
 return out
valley_points=ground_deck_junction(valley_points,th['east']['points'])
valley_ground_run=sum(math.dist([a[0],a[2]],[b[0],b[2]])for a,b in zip(valley_points[len(th['valley']['points'])-1:],valley_points[len(th['valley']['points']):]))
# A wooded-bank DEM is not the deck elevation. The photographed reservoir
# deck is level above water, easing into the two retained native road ends.
shore_dist=[0]
for a,b in zip(shore_points,shore_points[1:]):shore_dist.append(shore_dist[-1]+math.dist([a[0],a[2]],[b[0],b[2]]))
shore_y=th['lakeLevel']+1.0;start_y,end_y=[ground(p[0],p[2])+.12 for p in [shore_points[0],shore_points[-1]]]
shore_points=[[p[0],shore_y+max(0,(start_y-shore_y)*max(0,1-d/30),(end_y-shore_y)*max(0,1-(shore_dist[-1]-d)/50)),p[2]]for p,d in zip(shore_points,shore_dist)]
# Dense map digitization wiggles can invert a metre-wide ribbon although its
# centreline is valid. Retain the exact raw anchors in claims; the derived
# walking line uses only retained native stations within an 0.8m error bound.
shore_lookup={(p[0],p[2]):p for p in shore_points};shore_points=[shore_lookup[q]for q in LineString(list(shore_lookup)).simplify(.8).coords]
shore_retained=len(shore_points)
shore_points=ground_deck_junction(shore_points,list(reversed(th['east']['points'])))
shore_points=list(reversed(ground_deck_junction(list(reversed(shore_points)),th['west']['points'])))
walk_line=LineString([[x,z]for x,y,z in entry_points+valley_points[1:]]);shore_line=LineString([[x,z]for x,y,z in shore_points])
lobes=[Polygon(p)for p in th['buildingRoofLobes']];body=unary_union(lobes);forecourt=body.buffer(5,join_style=2).union(LineString([[entry_points[0][0],entry_points[0][2]],list(body.centroid.coords)[0]]).buffer(5))
precinct=unary_union([forecourt,walk_line.buffer(3),shore_line.buffer(3)]).convex_hull;y=th['baseY']
s=infrastructure_site(th['id'],th['name'],th['objectId'],th['poiId'],None,precinct,y,th['source']);s['photo']=th['photo']
s['sourceKeys']=['way/568841895']+['way/'+str(k)for k in sorted(set(th['entry']['sourceWayIds']+th['valley']['sourceWayIds']+[th['shore']['sourceWayId']]))]
s['palette'].update(wood=0x6d5a3b,roof=0x777c77,wall=0xe0ddd0,stone=0xb8b7aa,floor=0xc3c1b3,dark=0x343c35,glass=0x829491,metal=0x60553d,grass=0x789362)
floor(s,forecourt.difference(walk_line.buffer(1.82,cap_style=2,join_style=2)),y,'北入口服务建筑前场','entry-court');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=4)
reserve=walk_line.buffer(2.1,cap_style=2,join_style=2)
for i,p in enumerate(lobes):
 roof(s,p.buffer(.6,join_style=2),y+4.8+(i%2)*.8,y+7.0+(i%2)*.8)
 shell(s,p,y,y+4.8+(i%2)*.8,openings=reserve,column_radius=.16)
for id,points,label,entrance in [('valley-boardwalk',entry_points+valley_points[1:],'北入口—溪谷—水库栈道',True),('reservoir-boardwalk',shore_points,'洪寺庵水库滨水木栈道',False)]:
 ps=[[x,h+.02,z]for x,h,z in points]
 s['extras'].append({'kind':'elevated-walkway','id':id,'label':label,'points':ps,'width':3.0,'depth':.28,'centreDepth':.28,'guardHeight':1.1,'guardStyle':'timber-baluster','guardRole':'wood','surfaceRole':'wood','structureRole':'wood','groundStart':True,'groundEnd':True,'groundEndRunMetres':valley_ground_run if id=='valley-boardwalk' else 0,'entrance':entrance,'bottom':min(p[1]for p in ps)-.28,'height':max(p[1]for p in ps)-min(p[1]for p in ps)+1.38})
# The same original way remains in authoring; its flat/partial generic road
# is replaced only where the full corresponding physical path is assembled.
covered_nodes=set(th['entry']['sourceNodeIds']+th['valley']['sourceNodeIds'])
entry_bridges=[k for k in th['entry']['sourceWayIds']if tw[k]['tags'].get('bridge')=='yes']
assert all(all(p[0]in covered_nodes for p in tw[k]['nodes'])for k in entry_bridges), 'Replacing a source bridge requires its complete native span'
s['roadProfiles']=[{'sourceKey':'way/'+str(k),'replacementId':s['id']+':'+name,'source':s['source'],'scope':'One physical deck for the complete covered native span; original nodes/heights remain in authoring'}for k,name in [(1382992739,'valley-boardwalk'),(1350612371,'reservoir-boardwalk')]+[(k,'valley-boardwalk')for k in entry_bridges]]
street=tw[1025839594]['world'][0];entry_xz=[entry_points[0][0],entry_points[0][2]];street_y=ground(*street)+.12;dx,dz=entry_xz[0]-street[0],entry_xz[1]-street[1];length2=dx*dx+dz*dz;rise=y-street_y;front_path=LineString([street,entry_xz])
s['paths']=[{'id':'public-entry','role':'entrance','width':4.8,'handrails':'none','points':[{'point':street,'outdoor':True},{'point':entry_xz,'outdoor':True}]}];s['reservePublicCirculation']=True;s['occupationRegions']=regions(forecourt.union(walk_line.buffer(3)).union(shore_line.buffer(3)).union(front_path.buffer(4)))
s['groundApproaches']=[{'id':'street-to-frontcourt','regions':regions(front_path.buffer(3,cap_style=2,join_style=2)),'surfaceRole':'floor','publicSupport':True,'capMode':'affine','sectionDepth':.35,'groundReplacement':True,'grading':{'targetY':street_y,'targetPlane':{'origin':street,'gradient':[rise*dx/length2,rise*dz/length2]},'blend':3}}]
bank_dist=[0]
for a,b in zip(shore_points,shore_points[1:]):bank_dist.append(bank_dist[-1]+math.dist([a[0],a[2]],[b[0],b[2]]))
bank_depth=lambda d:.10+.20*min(1,d/12,(bank_dist[-1]-d)/12)
for i,(a,b)in enumerate(zip(shore_points,shore_points[1:])):
 dx,dz=b[0]-a[0],b[2]-a[2];length2=dx*dx+dz*dz;ya,yb=a[1]-bank_depth(bank_dist[i]),b[1]-bank_depth(bank_dist[i+1]);rise=yb-ya
 s['groundApproaches'].append({'id':'boardwalk-bank-'+str(i),'capMode':'affine','regions':regions(LineString([[a[0],a[2]],[b[0],b[2]]]).buffer(1.35,cap_style=2,join_style=2)),'surfaceRole':'grass','publicSupport':False,'grading':{'targetY':ya,'targetPlane':{'origin':[a[0],a[2]],'gradient':[rise*dx/length2,rise*dz/length2]},'blend':4}})
front=[entry_points[0][0]-6,entry_points[0][2]-3];s['signs']=[{'point':front,'y':y+1.25,'width':5.5,'height':1,'axis':[1,0],'normal':[0,-1],'text':'桃花岭景区','background':'#6e6a55','color':'#eee9d7'}]
s['environmentObjects']=[]
for i in range(22):
 p=walk_line.interpolate((i+.5)/22,normalized=True);q=walk_line.interpolate(min(1,(i+.6)/22),normalized=True);dx,dz=q.x-p.x,q.y-p.y;length=math.hypot(dx,dz);side=1 if i%2 else -1;x,z=p.x-dz/length*(7+i%3)*side,p.y+dx/length*(7+i%3)*side
 if body.buffer(5).covers(Point(x,z))or walk_line.distance(Point(x,z))<4 or Polygon(tw[568841895]['world']).buffer(2).covers(Point(x,z)):continue
 s['environmentObjects'].append({'id':s['id']+':tree:'+str(i),'objectId':s['objectId'],'kind':'tree','profile':'woodland-tree','variant':'mature-broadleaf','x':x,'z':z,'variationSeed':i*.17,'dimensions':{'height':7+i%4,'crownDiameter':5+i%3,'trunkDiameter':.32},'leafTint':0xb5c1a3,'source':{'state':'photo-informed-estimate','url':s['photo'],'basis':'Photo-informed wooded creek context; individual stem positions are estimates'}})
s['claims'].update(identity={'amapId':'B0FFF0JR5S','operatorCurrentScope':'2026-09-17 urban Meixi Lake Taohualing,4360mu; centre318mu','distinctFrom':'Wangcheng Han Changsha archaeological park Taohualing,way/1280579832'},nativeRouteBindings={k:th[k]for k in ['entry','valley','east','west','shore']},walkwayCentrelineSimplification={'maxDeviationMetres':.8,'rawStations':len(th['shore']['points']),'retainedStations':shore_retained,'connectionStations':len(shore_points)-shore_retained,'endpointsRetained':True},lakeLevel=th['lakeLevel'],roofInterpretation=th['roofInterpretation'],estimates=th['estimates'],access='North public approach,wooded valley andreservoir; outer native road circuit retained')
s['catalogEntry']={'id':s['poiId'],'objectId':s['objectId'],'name':s['name'],'aliases':['桃花岭公园'],'category':'公园','district':'岳麓区','world':{'x':shore_points[len(shore_points)//2][0],'y':shore_points[len(shore_points)//2][1]+.02,'z':shore_points[len(shore_points)//2][2]},'pointRole':'representative','position':{'source':'https://www.amap.com/place/B0FFF0JR5S','coordinateMethod':'Native reservoir boardwalk representative; public entrance bound independently to the completed native approach'},'productionScope':{'status':'included-urban'},'sourceIds':['amap:B0FFF0JR5S','osm:way/568841895']}
s['claims']['shoreDeckDatum']={'waterLevel':th['lakeLevel'],'estimatedClearance':1.02,'nativeEndHeightsRetainedInSource':True,'finishedEndHeights':'Common ground sampler plus 0.14m finished deck; raw source endpoints stay in authoring','transitionLengths':[30,50],'bankGradeBelowDeck':{'interior':.32,'groundMouth':.12,'transitionMetres':12},'rawDemUnchanged':True}
s['claims']['nativeStreetEntry']={'sourceKey':'way/1025839594','point':street,'finishedY':street_y,'basis':'Native street node and aerial-visible public forecourt connection'}
s['claims']['deckGroundJunction']={'sourceWayIds':th['east']['sourceWayIds']+th['west']['sourceWayIds'],'nativePoints':th['east']['points'][:3],'minimumRunMetres':10,'minimumTerminalSegmentMetres':4,'stations':'Original native vertices plus a source-line station with body-wide terminal tangent','interfaces':['valley-east-fork','valley-west-fork','shore-east','shore-west'],'basis':'Retained outgoing source polylines,actual common terrain finish andtangent; not a diagonal escape through the deck side'}
# The documented tour includes native road legs as well as authored decks.
# Their complete envelopes reserve planting even where the old scope clipped
# an original road out of a delivery tile.
s['occupationRegions']=regions(unary_union([Polygon(r['polygon'],r['holes'])for r in s['occupationRegions']]+[LineString([[p[0],p[2]]for p in th[k]['points']]).buffer(3,cap_style=2,join_style=2)for k in ['east','west']]))


# R147: source-bound crystal volumes, public forecourt and eastern entrance.
gm_path=ROOT/'data/authoring/geological-museum-r147/layout.json';gm_source=ROOT/'data/authoring/geological-museum-r147/source-objects.json';gm=json.loads(gm_path.read_text(encoding='utf8'));gb={k:Polygon(p)for k,p in gm['bodies'].items()};body=unary_union(list(gb.values()));door=gm['door'];base=gm['baseY'];campus=Polygon(gm['campus']);landing=gb['185870084'];court=box(door[0]+.8,door[1]-39,door[0]+53,door[1]+39).difference(body);s=infrastructure_site(gm['id'],gm['name'],gm['objectId'],gm['poiId'],'way/492256966',campus,base,gm['source']);s['photo']=gm['photo'];s['sourceKeys']+=['way/'+k for k in gb]
s['palette'].update(wall=0xe6dcc5,masonry=0xe6dcc5,roof=0xdfd6bd,stone=0xc9c6bb,floor=0xc9c6bb,glass=0x487a8c,dark=0x244451,metal=0x92988e,wood=0x616861)
for k in ['185870065','185870068','185870093']:
 p=gb[k];c=p.centroid;gradient=[.08 if k=='185870068'else .04,-.065 if k=='185870068'else .035];hi=base+(18 if k=='185870068'else 12)
 thickness=7.5 if k=='185870068'else 3.5
 from shapely.affinity import scale
 inner=scale(p,xfact=.72 if k=='185870068'else .84,yfact=.72 if k=='185870068'else .84,origin=(c.x,c.y))
 s['shells'].append({'regions':regions(inner),'from':min(base-.3,min(ground(x,z)for x,z in p.exterior.coords)-.2),'to':hi-thickness,'role':'glass'if k=='185870068'else'wall','heightPlane':{'origin':[c.x,c.y],'gradient':gradient}})
 s['roofs'].append({'region':region(p),'from':hi,'to':hi,'halfSpan':1,'thickness':thickness,'role':'wall','undersideRole':'wall','heightPlane':{'origin':[c.x,c.y],'gradient':gradient}})
# Photo-supported glass entrance only; interior galleries await source plans.
opening=box(door[0]-4,door[1]-4.8,door[0]+5,door[1]+4.8)
s['shells'].append({'regions':regions(landing.difference(landing.buffer(-.28)).difference(opening)),'from':base+.96,'to':base+8.5,'role':'glass'})
s['roofs'].append({'region':region(landing),'from':base+8.5,'to':base+8.5,'halfSpan':1,'role':'glass','undersideRole':'glass','heightPlane':{'origin':door,'gradient':[0,0]}})
floor(s,court,base,'东侧公共前场','forecourt');s['floors'][-1].update(groundConnection='flush',groundBlendMetres=5)
floor(s,landing,base+.96,'玻璃门厅入口平台','vestibule');s['floors'][-1].update(groundConnection='grounded')
a=[door[0]+10,door[1]];b=[door[0]-1.5,door[1]];s['stairs']=[{'id':'front-entry-flight','from':{'point':a,'level':'forecourt'},'to':{'point':b,'level':'vestibule'},'width':8,'landingLength':.8,'maxRiser':.16,'handrails':'both'}]
for f in s['floors']:f['regions']=regions(unary_union([Polygon(r['polygon'],r['holes'])for r in f['regions']]).difference(stair_clearance_region(s['stairs'][0],side=.18)))
road=gm['nativePath'];start=[road[-1][1],road[-1][2]];join=[door[0]+28,door[1]];line=LineString([start,join]);dx,dz=join[0]-start[0],join[1]-start[1];l2=dx*dx+dz*dz;sy=ground(*start)+.12
s['groundApproaches']=[{'id':'native-road-to-court','regions':regions(line.buffer(3,cap_style=2,join_style=2)),'capMode':'affine','sectionDepth':.35,'surfaceRole':'floor','publicSupport':True,'groundReplacement':True,'grading':{'targetY':sy,'targetPlane':{'origin':start,'gradient':[(base-sy)*dx/l2,(base-sy)*dz/l2]},'blend':4}}]
# Reserve the complete affine public section through adjacent foundations.
def reserve_affine_public_section(floors,approach):
 assert approach.get('publicSupport')and approach.get('sectionDepth')and approach.get('capMode')=='affine'
 cut=unary_union([Polygon(r['polygon'],r['holes'])for r in approach['regions']])
 for f in floors:
  if f.get('groundConnection')=='elevated':continue
  f['regions']=regions(unary_union([Polygon(r['polygon'],r['holes'])for r in f['regions']]).difference(cut))
reserve_affine_public_section(s['floors'],s['groundApproaches'][0])
s['paths']=[{'id':'eastern-public-approach','role':'entrance','width':2.4,'handrails':'none','points':[{'point':[n[1],n[2]],'outdoor':True}for n in road]+[{'point':join,'level':'forecourt'},{'point':a,'level':'forecourt'},{'point':b,'level':'vestibule'},{'point':[door[0]-5,door[1]],'level':'vestibule'}]}]
side=[door[0]+18,door[1]+12]
s['paths'].append({'id':'east-forecourt-side','role':'public','width':2.4,'points':[{'point':q,'level':'forecourt'}for q in [a,side,join]]})
public=unary_union([Polygon(r['polygon'],r['holes'])for f in s['floors']for r in f['regions']]+[Polygon(r['polygon'],r['holes'])for r in s['groundApproaches'][0]['regions']])
assert public.buffer(.001).covers(LineString([a,side,join])), 'Side visit must use the actual public region, not its bounding box'
s['reservePublicCirculation']=True;s['occupationRegions']=regions(body.union(court).union(line.buffer(4)));s['signs']=[{'point':[door[0]+.6,door[1]],'y':base+8.9,'width':23,'height':1.1,'axis':[0,1],'normal':[1,0],'text':gm['name'],'background':'#d5cbb7','color':'#424a49'}]
s['claims'].update(identity={'campusSource':'way/492256966','buildingSources':['way/'+k for k in gb],'entranceDirection':'east'},nativePath=road,estimates=gm['estimates'],publicScope='Existing northern street/service approach,east forecourt,entry steps and glass vestibule; no invented gallery layout',reuse='Shared affine-top closed solids,source floors,ground sections,stairs and circulation')

for s in sites:
 # Runtime source-key joins are explicitly typed OSM elements. Other identity
 # namespaces belong to objectId/catalogue claims, never this source index.
 assert all(k.split('/')[0]in ['node','way','relation']and len(k.split('/'))==2 and k.split('/')[1].isdigit()for k in s['sourceKeys']),('Untyped OSM source key',s['id'],s['sourceKeys'])
 # Every source-compound basis is a right-handed orthonormal metre frame.
 # Validate authored infrastructure/venue frames as well as roof subframes.
 sf=s['frame'];su,sv=sf['u'],sf['v'];assert len(sf['centre'])==2 and all(math.isfinite(v)for v in [*sf['centre'],*su,*sv]) and abs(su[0]*sv[1]-su[1]*sv[0]-1)<1e-6 and abs(math.hypot(*su)-1)<1e-6 and abs(math.hypot(*sv)-1)<1e-6,('Compound needs a right-handed metre frame',s['id'])
 # Roof geometry is baked into world coordinates. Reflecting its local frame
 # reverses cap winding and invalidates profiled-solid thickness; reject that
 # authoring error before it can break an entire city tile at runtime.
 for r in s['roofs']:
  if r.get('profile'):
   rf=r['profile']['frame'];u,v=rf['u'],rf['v'];assert abs(u[0]*v[1]-u[1]*v[0]-1)<1e-6 and abs(math.hypot(*u)-1)<1e-6 and abs(math.hypot(*v)-1)<1e-6,('Roof needs a right-handed metre frame',s['id'],r.get('id'))
 # Structural parts keep separate foundation/slab roles. Coincident finished
 # planes are unioned once before triangulation, preventing a sub-millimetre
 # Float32 seam from dropping a swept query to the courtyard below a bridge.
 groups={}
 for f in s['floors']:groups.setdefault(f['y'],[]).append(f)
 if len(groups)<len(s['floors']):
  s['finishPlanes']=[{'id':parts[0]['id'],'y':y,'regions':regions(unary_union([set_precision(Polygon(r['polygon'],r['holes']),.00001)for f in parts for r in f['regions']]))}for y,parts in groups.items()]
 # Optional public reservations apply to infrastructure and building families.
 # Columns consume the same full-width source stairs and public path envelope.
 if s.get('reservePublicCirculation'):
  reservations=[stair_clearance_region(stair,side=.55)for stair in s['stairs']]
  for path in s['paths']:
   points=[q['point']for q in path['points']]
   if len(points)>1:reservations.append(LineString(points).buffer(path['width']/2+.55,cap_style=2,join_style=2))
  reserved=unary_union(reservations);before=len(s['columns']);s['columns']=[col for col in s['columns']if Point(*col['point']).distance(reserved)>col['radius']+.05]
  s['claims']['publicStructuralReservation']={'stairs':len(s['stairs']),'paths':len(s['paths']),'columnsRemoved':before-len(s['columns']),'bodyMargin':.55}
 if s['claims'].get('gallery'):
  # Route turns and entry openings also reserve their complete width in the
  # generated side rails and posts, rather than leaving the old centreline's
  # furniture across a subsequently assembled public connection.
  reserves=[]
  for path in s['paths']:
   points=[q['point'] for q in path['points'] if not q.get('outdoor')]
   if len(points)>1:reserves.append(LineString(points).buffer(path['width']/2+.05,cap_style=2,join_style=2))
  for entry in s.get('entryGroups',[]):
   width=next(p['width'] for p in s['paths'] if p['id']==entry['pathId'])
   for c in entry['candidates']:reserves.append(LineString([c['upper'],c['inside']]).buffer(width/2+.05,cap_style=2))
  clear=unary_union(reserves)
  for wall in s['shells']:
   if wall.get('boundaryRole')=='public-guard':wall['regions']=regions(unary_union([Polygon(r['polygon'],r['holes']) for r in wall['regions']]).difference(clear))
  s['columns']=[c for c in s['columns'] if Point(*c['point']).distance(clear)>c['radius']+.08]
  roof_parts=[(Polygon(r['region']['polygon'],r['region']['holes']),r)for r in s['roofs']]
  for c in s['columns']:
   p=Point(*c['point']);caps=[r['from']+(r['to']-r['from'])*min(1,p.distance(shape.boundary)/r['halfSpan'])**1.35 for shape,r in roof_parts if shape.covers(p)]
   assert caps,('Gallery column has no source roof',s['id'],c)
   c['to']=min(caps)+.05
  s['claims']['gallery']['publicReservationPropagated']=True
  s['claims']['gallery']['columnTopsBoundToRoofProfile']=True
 # Public floor level identities, original plan boundaries, and explicit void
 # cuts are compiled once and consumed by render/support/navigation together.
 s['topY']=max([s['baseY']]+[r['to'] for r in s['roofs']]+[e['bottom']+e['height'] for e in s['extras']])
 s['levelPoints']=[{'id':f['id'],'label':f['label'],'y':f['y']} for f in s['floors']]+[{'id':p['level'],'label':p['label'],'y':p['floorY']}for p in s.get('peerLandings',[])]
 s['dimensionsEstimated']=True
 s['sourceBounds']=list(Polygon(s['sourceRegion']['polygon']).bounds)
payload={'version':'source-compounds-r117','sources':used,'sites':sites}
payload['inputChunks']={f'data/chunks/{k}.json':hashlib.sha256((ROOT/f'data/chunks/{k}.json').read_bytes()).hexdigest() for k in chunks}
payload['inputAuthoring']={str(p.relative_to(ROOT)).replace('\\','/'):hashlib.sha256(p.read_bytes()).hexdigest()for p in [cable_source_path,court_layout_path,court_source_path,memorial_path,museum_path,visitor_path,visitor_source,east_hall_path,street_input,historic_courts_input,yanghu_path,ROOT/'data/authoring/yanghu-precinct-r134/source-osm.json',qtx_path,qtx_source_path,hx_path,hx_source_path,houhu_path,houhu_source_path,botanical_path,botanical_source_path,meixi_path,meixi_source_path,meixi_lake_path,meixi_lake_source,festival_path,festival_source_path,waterfront_path,waterfront_source,ROOT/'data/road-profiles.json']}
payload['compilerSha256']=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
payload['inputAuthoring'].update({str(p.relative_to(ROOT)).replace('\\','/'):hashlib.sha256(p.read_bytes()).hexdigest()for p in [taohua_path,taohua_source,gm_path,gm_source]})
payload['sourceSha256']=hashlib.sha256(json.dumps(used,sort_keys=True,separators=(',',':')).encode()).hexdigest()
(ROOT/'src/scenic-compounds-data.mjs').write_text('// Generated from retained source regions by scripts/compile_scenic_architecture.py\nexport const SCENIC_COMPOUNDS='+json.dumps(payload,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf-8')
(OUT/'compiled-architecture.json').write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'sites':len(sites),'academyCourts':len(courts),'sourceCourtyardHoles':academy['sourceCourtyardCount'],'courtLevels':[{k:c[k] for k in ['lo','hi','y','level']} for c in court_levels],'stairs':academy['stairs'],'counts':[{'id':s['id'],'floors':len(s['floors']),'roofs':len(s['roofs']),'columns':len(s['columns'])} for s in sites]},ensure_ascii=False))

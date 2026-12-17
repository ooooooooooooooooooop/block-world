"""Retain native graph nodes for whole-place walking lines and public stops."""
from pathlib import Path
import argparse,hashlib,heapq,json,math

ROOT=Path(__file__).resolve().parents[1]
graph_path=ROOT/'data/graph.json'
graph=json.loads(graph_path.read_text(encoding='utf-8'))
nodes={n[0]:n for n in graph['nodes']}
pois={p['id']:p for p in json.loads((ROOT/'data/pois.json').read_text(encoding='utf-8'))['records']}
recipes=[{'id':'orange-isle','poiId':'cs-prd-04272c9c79','objectId':'osm:relation/16734077','name':'橘子洲','source':'https://www.hunan.gov.cn/hnszf/c101474/202108/t20210827_20403826.html',
 'seedPoint':[-4297.602,1164.212],'bounds':[-4650,-3900,-1000,3550],'stops':[
  ('gongji','拱极楼外公共游道','scene:osm:way/1382705167',(-4125,-365)),
  ('jiangshen','江神庙外公共游道','scene:osm:way/1559407355',(-4080,-360)),
  ('customs','海关公廨外公共游道','osm-way-1025997507',(-4297,365)),
  ('entry','景区正门外公共游道',None,(-4260,499)),
  ('mobil','美孚洋行外公共游道','osm-way-926321428',(-4298,950)),
  ('middle','中部公共游道',None,(-4299.465,1147.033)),
  ('tang','唐生智公馆外侧游道','osm-way-1545897821',(-4380,2080)),
  ('metro','长株潭都市圈展示馆外公共游道','osm-way-447781371',(-4389.69,2659.37)),
  ('heritage','长沙非物质文化遗产馆外公共游道','osm-way-447781370',(-4471.77,2772.16)),
  ('sculpture','青年毛泽东艺术雕塑','cs-prd-65a73941e5',(-4390,3265)),
  ('wangjiang','望江亭','scene:osm:way/1546045032',(-4435.99,3400.49))]},
 {'id':'yuelu-mountain','poiId':'cs-prd-7e7dbeef49','objectId':'osm:node/7543658404','name':'岳麓山','source':'https://changsha.voc.com.cn/news/202607/33191870.html',
 'seedPoint':[-6307.591,2023.906],'bounds':[-8200,-6050,-100,2500],'stops':[
  ('south','南门外公共步道','osm-way-1541430914',(-6313.93,2029.121)),
  ('academy','岳麓书院门前公共游道','cs-prd-4612f9c845',(-6274,1798)),
  ('fengyu-garden','风雩亭石桥前园林步道','osm-way-1544616076',(-6250.223,1836.094)),
  ('academy-museum','中国书院博物馆连桥前园林步道','osm-way-321958795',(-6281.0,1867.8)),
  ('aiwan','爱晚亭','cs-prd-4bedd46839',(-6661,1778.221)),
  ('lushan','麓山寺东侧游道','cs-prd-7b295601e3',(-6897.87,1786.29)),
  ('huang-xing','黄兴墓登阶前公共步道','osm-node-4810794224',(-7148.57,1781.58)),
  ('yunlu','云麓宫东侧游道','cs-prd-d54d76d804',(-7000.88,2071.38)),
  ('gallery','观光长廊','osm-node-4394565692',(-7177.154,1438.553)),
  ('eye','长沙之眼塔下公共游道','scene:osm:way/391890393',(-6674,1095)),
  ('ridge','山顶索道外公共步道','osm-node-4810794223',(-6699.176,967.375))]},
 {'id':'yanghu-wetland','poiId':'cs-a-2025-0068','objectId':'osm:relation/15867482','name':'洋湖湿地公园','source':'https://hn.rednet.cn/c/2017/11/26/889033.htm','seedPoint':[-7206.95,8095.42],
 'bounds':[-9300,-6900,6900,8600],'stops':[
 ('south','南侧公共园路接近段',None,(-7752,8274)),
 ('west','西南湖岸公共园路',None,(-7865.65,8199.77)),

 ('tower-front','白鹭塔南侧湖岸远观与前场接近点',None,(-7206.95,8095.42)),
 ('east-bridge','东侧湖岸步桥',None,(-7180,8094)),
 ('lake-bridge','东北侧湖岸步桥',None,(-7165,7872))]}]

recipes.append({'sourceFootways':[{'path':'data/authoring/houhu-r137/resolved-source.json','record':'islandAccess','sourceKey':'way/1094105673'}],'id':'houhu-art-park','poiId':'osm-way-983563026','objectId':'osm:way/983563026','name':'后湖国际艺术区','source':'https://news.hnu.edu.cn/info/1023/15515.htm','seedPoint':[-5624.04,3915.05],'bounds':[-6500,-5500,3500,4450],'stops':[
 ('east-entry','东岸公共接近段',None,(-5624.04,3915.05)),
 ('art-centre','T当代艺术中心外公共接近段','osm-way-1094105672',(-5642,3945)),
 ('lake-east','东侧临湖公共步道',None,(-5704.97,3961.24)),
 ('bridge-north','云裳桥东北岛岸','scene:osm:way/1094105676',(-5800.81,4000.57)),
 ('bridge-south','云裳桥西南岛岸','scene:osm:way/1094105676',(-5824.52,4035.64))]})

recipes.append({'id':'hunan-botanical','poiId':'cs-a-2025-0052','objectId':'osm:way/1076849410','name':'湖南省植物园','source':'http://www.hnfbg.cn/ryyy.html','seedPoint':[2427.366,9599.582],'bounds':[1250,3650,9450,11150],'stops':[
 ('north','北门公共入园接点','scene:amap:B0FFF65RS3',(2427.366,9599.582)),
 ('flower','世界名花广场公共游道',None,(2665,9875)),
 ('greenhouse','天际苑外公共接近段','scene:osm:relation/14336137',(2698.46,10035.24)),
 ('lake-east','樱花湖东侧公共游道',None,(2640.63,10334.95)),
 ('lake-west','樱花湖西侧公共游道',None,(2406.79,10372.78)),
 ('west','西门公共入园接点','scene:osm:way/1077033068',(1461.26,10500.66))]})

recipes.append({"id":"meixi-lake","poiId":"osm-way-902352037","objectId":"osm:way/902352037","name":"梅溪湖公园","source":"https://www.csmxh.com/list/49335","seedPoint":[-11877.12,1649.53],"bounds":[-12300,-8400,-50,2300],"stops":[["city-island","城市岛西岸公共入口","osm-way-1277896393",[-11877.12,1649.53]],["knot-view","中国结桥南岸公共观察点",None,[-11680,890]],["northwest","西北岸滨湖步道",None,[-11000,940]],["festival","节庆岛西桥北岸",None,[-9970,223.14]],["beach","白沙滩公共游道",None,[-9316,278]],["liudi","柳堤公共游道",None,[-10656,1421]],["southwest","西南岸滨湖公共游道",None,[-11280,1975]],["return","城市岛入口返回点","osm-way-1277896393",[-11877.12,1649.53]]]})

out=[]
for recipe in recipes:
 x0,x1,z0,z1=recipe['bounds'];local={k:v for k,v in nodes.items() if x0<v[1]<x1 and z0<v[3]<z1};adj={k:[] for k in local}
 for a,b,cost in graph['edges']:
  if a in local and b in local:adj[a].append((b,cost));adj[b].append((a,cost))
 # Optional source corrections apply to any place, never invented graph edges.
 for correction in recipe.pop('sourceFootways',[]):
  retained=json.loads((ROOT/correction['path']).read_text(encoding='utf8'))[correction['record']];ids=[n[0]for n in retained['nodes']]
  if any(k not in local or math.dist((nodes[k][1],nodes[k][3]),p)>.02 for k,p in zip(ids,retained['polygon'])):raise ValueError('Source footway nodes do not match the native graph')
  recipe.setdefault('sourceEdges',[])
  for a,b in zip(ids,ids[1:]):
   if not any(j==b for j,_ in adj[a]):
    cost=math.hypot(nodes[b][1]-nodes[a][1],nodes[b][3]-nodes[a][3]);adj[a].append((b,cost));adj[b].append((a,cost));recipe['sourceEdges'].append({'from':a,'to':b,'sourceKey':correction['sourceKey'],'basis':'Retained adjacent source nodes; runtime binds the estimated finished deck and checks full-body walking in both directions','elevationEstimated':True,'source':recipe['source']})
 seed_point=recipe.pop('seedPoint')
 seed=min((k for k in local if adj[k]),key=lambda k:math.hypot(local[k][1]-seed_point[0],local[k][3]-seed_point[1]));component={seed};pending=[seed]
 while pending:
  for j,_ in adj[pending.pop()]:
   if j not in component:component.add(j);pending.append(j)
 def nearest(p):return min(component,key=lambda k:math.hypot(local[k][1]-p[0],local[k][3]-p[1]))
 stops=[]
 for sid,name,pid,p in recipe.pop('stops'):
  key=nearest(p);n=local[key];distance=math.hypot(n[1]-p[0],n[3]-p[1])
  if distance>160:raise ValueError('No native walking node close to '+name)
  stops.append({'id':sid,'name':name,'poiId':pid,'nodeId':key,'world':{'x':n[1],'y':n[2],'z':n[3]},'requestedWorld':list(p),'snapMetres':distance,'role':'observation','basis':'Existing native public-walking graph node near the documented place; an observation, not a surveyed gate'})
 def route(a,b):
  queue=[(0,a)];dist={a:0};previous={}
  while queue:
   cost,k=heapq.heappop(queue)
   if k==b:break
   if cost!=dist[k]:continue
   for j,d in adj[k]:
    value=cost+d
    if value<dist.get(j,math.inf):dist[j]=value;previous[j]=k;heapq.heappush(queue,(value,j))
  if b not in dist:raise ValueError('Native graph has no route between scenic stops')
  path=[b]
  while path[-1]!=a:path.append(previous[path[-1]])
  return path[::-1],dist[b]
 legs=[]
 for a,b in zip(stops,stops[1:]):
  ids,length=route(a['nodeId'],b['nodeId']);legs.append({'from':a['id'],'to':b['id'],'sourceNodeIds':ids,'points':[[nodes[k][1],nodes[k][2],nodes[k][3]] for k in ids],'metres':length})
 out.append({**recipe,'stops':stops,'legs':legs,'metres':sum(l['metres'] for l in legs),'snapPolicy':{'componentSeed':seed,'nativeNodes':len(component),'basis':'Retain the established connected walking component; do not invent edges between isolated nearest nodes'},'routeBasis':'Native OSM walking graph; existing rendered paths and terrain remain the physical source. Public approaches are qualified after loading.'})
 print(recipe['id'],'metres',round(out[-1]['metres']),[(s['id'],s['nodeId'],round(s['snapMetres'],1)) for s in stops])
doc={'version':'scenic-r117','graphSha256':hashlib.sha256(graph_path.read_bytes()).hexdigest(),'areas':out}
(ROOT/'src/scenic-data.mjs').write_text('// Generated by scripts/compile_scenic_routes.py; native graph coordinates in metres.\nexport const SCENIC_DATA='+json.dumps(doc,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf-8')
parser=argparse.ArgumentParser();parser.add_argument('--artifact-dir',default='build/reports/scenic-expansion-r117');args=parser.parse_args();target=ROOT/args.artifact_dir;target.mkdir(parents=True,exist_ok=True)
(target/'routes.json').write_text(json.dumps(doc,ensure_ascii=False,indent=2),encoding='utf-8')

"""Capture official floors by catalog identity; never infer provider floor IDs."""
from pathlib import Path
from urllib.request import Request, urlopen
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import argparse, json
from indoor_source import named_floors, resolve_floor_sources

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--out', default='data/authoring/indoor-network-r36')
args = parser.parse_args()
out = ROOT / args.out
out.mkdir(parents=True, exist_ok=True)
base = 'https://ifs.cloudindoormap.com/chaunve-ids/map/'


def capture(name, url):
    request = Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.csifs.cn/'})
    with urlopen(request, timeout=35) as response:
        raw, status = response.read(), response.status
    (out / name).write_bytes(raw)
    data = json.loads(raw)
    receipt = {'file': name, 'url': url, 'http': status, 'at': datetime.now(timezone.utc).isoformat(),
               'bytes': len(raw), 'sha256': sha256(raw).hexdigest(), 'contract': data.get('c'),
               'mapVersion': data.get('mapVersion')}
    if data.get('c') != 200:
        raise ValueError('Unsuccessful official response: ' + name)
    return data, receipt


catalog, catalog_receipt = capture('official-building.json', base+'GetMapBuildingInfo?pid=58&lan=SC&buildingID=&SnapshootVesion=&haveArea=1')
graph, graph_receipt = capture('official-graph.json', base+'getPointInfo?pid=58&lan=SC&buildingID=&SnapshootVesion=')
known = named_floors(catalog, project=58, building=115)
labels = [f'L{i}' for i in range(1, 8)]


def floor_capture(label):
    fid = known[label]['FloorID']
    return label, capture('official-areas-'+label+'.json', base+f'getAreaInfo?pid=58&lan=sc&buildingID=115&floorID={fid}&SnapshootVesion=&queryType=')


with ThreadPoolExecutor(max_workers=3) as pool:
    captured = dict(pool.map(floor_capture, labels))
floors, version = resolve_floor_sources(catalog, graph, {k:v[0] for k,v in captured.items()}, labels, project=58, building=115)
receipts = [catalog_receipt, graph_receipt]
for label in labels:
    receipt = captured[label][1]
    receipt['identity'] = dict(zip(['projectId', 'buildingId', 'Name', 'FloorID'], floors[label]['identity']))
    receipt['areas'] = len(floors[label]['areas'])
    receipts.append(receipt)
(out / 'source-refresh.json').write_text(json.dumps(receipts, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'passed':True, 'mapVersion':version, 'floors':{label:floors[label]['identity'] for label in labels}}))

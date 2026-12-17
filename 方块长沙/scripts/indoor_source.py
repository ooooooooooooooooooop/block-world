"""Resolve a public map's floor identity before consuming geometry or paths.

Provider IDs are opaque. Floor order, a filename, or a previous request label
must never substitute for the identity returned by the provider.
"""

def is_tenant_area(area):
    """Vacant shops own their footprint; facilities need a lease identity.

    Unbranded SHECHI symbols include circulation facilities. Their drawing
    code alone must not give them the ownership of a leased shop.
    """
    return (area.get('Code') == 'shop' or
            area.get('Code') == 'SHECHI' and bool(area.get('ShopID')) and
            bool(area.get('ShopName', '').strip()))


def is_unbound_facility(area):
    """A facility drawing has no lease identity and grants no public access."""
    return (area.get('Code') == 'SHECHI' and not area.get('ShopID') and
            not area.get('ShopName', '').strip())


def identity(floor):
    return (str(floor['projectId']), str(floor['buildingId']),
            floor['Name'], str(floor['FloorID']))


def named_floors(document, *, project, building, graph=False):
    if document.get('c') != 200:
        raise ValueError('Indoor source response is not successful')
    candidates = [f for v in document['v']
                  for b in ([v] if graph else v['Building']) for f in b['Floor']]
    result = {}
    ids = set()
    for floor in candidates:
        pid, bid, name, fid = identity(floor)
        if (pid, bid) != (str(project), str(building)):
            continue
        if name in result or fid in ids:
            raise ValueError('Duplicate indoor floor identity: ' + name)
        result[name] = floor
        ids.add(fid)
    if not result:
        raise ValueError('Requested indoor project/building is absent')
    return result


def resolve_floor_sources(catalog, graph, area_documents, labels, *, project, building):
    known = named_floors(catalog, project=project, building=building)
    routes = named_floors(graph, project=project, building=building, graph=True)
    result, versions = {}, set()
    for label in labels:
        if label not in known or label not in routes:
            raise ValueError('Missing named indoor floor: ' + label)
        expected = identity(known[label])
        if identity(routes[label]) != expected:
            raise ValueError('Graph floor identity mismatch: ' + label)
        document = area_documents[label]
        areas = named_floors(document, project=project, building=building)
        if set(areas) != {label} or identity(areas[label]) != expected:
            returned = [identity(f) for f in areas.values()]
            raise ValueError(f'Area floor identity mismatch: expected {expected}, got {returned}')
        version = document.get('mapVersion')
        if not version:
            raise ValueError('Area source has no map version: ' + label)
        versions.add(version)
        result[label] = {'identity': expected, 'metadata': known[label],
                         'points': routes[label]['Point'], 'areas': areas[label]['Area']}
    if len(versions) != 1:
        raise ValueError('Mixed indoor map versions')
    return result, versions.pop()


def connector_access(floors, endpoints):
    """Keep a named connector's public/tenant endpoint identity explicit.

    A repeated escalator icon does not make its destination public. This is
    source adjacency evidence; physical support and occupancy still decide
    whether a public connection can actually be used.
    """
    resolved = []
    for endpoint in endpoints:
        level, pid = endpoint['level'], endpoint['sourcePointId']
        floor = floors[level]
        nodes = {n['PointID']: n for n in floor['points']}
        if len(nodes) != len(floor['points']) or pid not in nodes:
            raise ValueError('Missing or duplicate connector source identity: ' + pid)
        links = {}
        for edge in nodes[pid].get('Path', []):
            if edge['ID'] == pid:
                continue
            other = nodes.get(edge['ID'])
            if other is None:
                raise ValueError('Missing connector adjacent source identity: ' + edge['ID'])
            links.setdefault(other['PointID'], set()).add('out')
        for other in floor['points']:
            if other['PointID'] != pid and any(e['ID'] == pid for e in other.get('Path', [])):
                links.setdefault(other['PointID'], set()).add('in')
        adjacent = []
        for other_id, directions in sorted(links.items()):
            other = nodes[other_id]
            code = other.get('Code', '')
            item = {'sourcePointId': other['PointID'], 'code': code,
                    'scope': 'public' if not code else 'unresolved',
                    'direction': 'both' if len(directions) == 2 else next(iter(directions))}
            if code in {'shop', 'SHECHI'}:
                owners = [a for a in floor['areas'] if a.get('PointID') == other['PointID']
                          and a.get('Code') == code and a.get('ShopID') and a.get('ShopName', '').strip()]
                identities = {(str(a['id']), str(a['ShopID']), a['Name'], a['ShopName'].strip()) for a in owners}
                if len(identities) > 1:
                    raise ValueError('Conflicting connector tenant ownership: ' + other['PointID'])
                if identities:
                    area, shop, unit, tenant = identities.pop()
                    item.update(scope='tenant', sourceAreaId=area, sourceShopId=shop,
                                unit=unit, tenant=tenant)
            adjacent.append(item)
        # Some real source connectors (SF35 L1) have no route edges at all.
        # Their position on a named public floor is independent source-space
        # evidence, not permission inferred from a missing graph edge.
        spaces = []
        if not adjacent:
            from shapely.geometry import Point, Polygon
            from shapely import make_valid
            point = Point(float(nodes[pid]['X']), float(nodes[pid]['Y']))
            for area in floor['areas']:
                if area.get('Code') not in {'ground', 'shop', 'SHECHI', 'Engine room', 'Lifts', 'VIP', 'toilets', 'ServiceCenter', 'carport'}:
                    continue
                ring = [tuple(map(float, p.split(','))) for p in area['Area'].split('|')]
                if len(ring) >= 3 and make_valid(Polygon(ring)).covers(point):
                    spaces.append({'sourceAreaId': str(area['id']), 'code': area['Code']})
        scopes = {a['scope'] for a in adjacent}
        scope = 'public' if 'public' in scopes else 'tenant' if scopes == {'tenant'} else 'unresolved'
        if not adjacent and spaces and all(s['code'] == 'ground' for s in spaces):
            scope = 'public'
        resolved.append({'level': level, 'sourcePointId': pid, 'scope': scope, 'adjacent': adjacent,
                         'spaceEvidence': spaces})
    scopes = {e['scope'] for e in resolved}
    kind = 'unresolved' if not resolved or 'unresolved' in scopes else 'tenant' if 'tenant' in scopes else 'public'
    return {'kind': kind, 'publicNavigation': kind == 'public',
            'basis': 'named-source-adjacency-and-public-floor-ownership', 'endpoints': resolved}

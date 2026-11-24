"""Apply a declared ground estimate to the same triangle grid used by play."""
from functools import lru_cache
from building_assets import sample_grid_ground, sample_grid_height


def grading_may_affect(fields, x, z, padding):
    # A source-grid triangle can reach across a field boundary by one cell.
    return any(f['bounds']['minX']-padding <= x <= f['bounds']['maxX']+padding and
               f['bounds']['minZ']-padding <= z <= f['bounds']['maxZ']+padding for f in fields)


def grade_height(fields, x, z, source_y):
    if source_y is None:
        return None
    y = source_y
    for field in fields:
        if field.get('type') != 'rectangular-plane' or field.get('blend', 0) <= 0:
            raise ValueError('Unsupported terrain grading field')
        b = field['bounds']
        edge = min(x-b['minX'], b['maxX']-x, z-b['minZ'], b['maxZ']-z)
        t = max(0.0, min(1.0, edge/field['blend']))
        weight = t*t*(3-2*t)
        origin, gradient = field['origin'], field['gradient']
        target = field['targetY']+(x-origin[0])*gradient[0]+(z-origin[1])*gradient[1]
        y += (target-y)*weight
    return y


def make_graded_ground(fields, size, banked_terrain, coarse_height):
    """Evaluate actual exported 17/65-grid vertices before triangle sampling.

    The stored DEM remains unchanged; this is the same derived surface play
    constructs. Preserve the prior fast path outside every affected chunk.
    """
    def affected(ix, iz):
        return any(ix*size < f['bounds']['maxX'] and (ix+1)*size > f['bounds']['minX'] and
                   iz*size < f['bounds']['maxZ'] and (iz+1)*size > f['bounds']['minZ'] for f in fields)

    def resolution(ix, iz):
        return banked_terrain.resolution if banked_terrain.near_water(ix, iz) else banked_terrain.source_resolution

    @lru_cache(maxsize=100000)
    def raw_vertex(ix, iz, gx, gz):
        r = resolution(ix, iz)
        return banked_terrain.grid_height(ix, iz, gx, gz) if r == banked_terrain.resolution else coarse_height(ix, iz, gx, gz)

    @lru_cache(maxsize=100000)
    def coarse_delta(ix, iz, gx, gz):
        r, base = resolution(ix, iz), banked_terrain.source_resolution
        if (r-1) % (base-1):
            raise ValueError('Terrain refinement must subdivide the source grid')
        ratio = (r-1)//(base-1)
        raw = raw_vertex(ix, iz, gx*ratio, gz*ratio)
        if raw is None: return None
        x, z = (ix+gx/(base-1))*size, (iz+gz/(base-1))*size
        return grade_height(fields, x, z, raw)-raw

    @lru_cache(maxsize=100000)
    def vertex(ix, iz, gx, gz):
        r, base = resolution(ix, iz), banked_terrain.source_resolution
        ratio = (r-1)//(base-1)
        raw = raw_vertex(ix, iz, gx, gz)
        delta = sample_grid_height(gx/ratio, gz/ratio, base, lambda a,b: coarse_delta(ix,iz,a,b))
        return None if raw is None or delta is None else raw+delta

    def sample(x, z):
        import math
        ix, iz = math.floor(x/size), math.floor(z/size)
        if not affected(ix, iz):
            return sample_grid_ground(x, z, size, banked_terrain.resolution, banked_terrain.grid_height)
        return sample_grid_ground(x, z, size, resolution, vertex)
    return sample

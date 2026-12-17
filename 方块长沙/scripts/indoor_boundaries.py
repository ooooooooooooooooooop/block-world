"""Derive guardable void edges from the final same-level support assembly."""
from shapely.geometry import LineString


def exposed_void_edges(voids, supports, access, *, contact_precision=.001):
    """A public bridge replaces old void edges and exposes its own side edges.

    Connections already carry their stair/landing boundary, so their shared
    leave-open envelope is excluded. Inputs are source geometry, never mutated.
    """
    if contact_precision <= 0 or not all(g.is_valid for g in (voids, supports, access)):
        raise ValueError('Invalid indoor support boundary assembly')
    remaining = voids.difference(supports)
    if remaining.is_empty:
        return LineString()
    return remaining.boundary.intersection(supports.buffer(contact_precision)).difference(access)

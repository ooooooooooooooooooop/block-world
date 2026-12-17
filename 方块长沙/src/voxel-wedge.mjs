import * as THREE from 'three';

// Shared low-poly wedge / chamfer primitives for voxel vehicles.
// Both live inside the unit cube [-0.5, 0.5]^3 so existing box scaling semantics
// (scale = width/height/depth in metres) carry over unchanged. Dimensions are
// authored estimates (provenance: 'authored-estimate'), not surveyed geometry.

const INV_SQRT2 = Math.SQRT1_2;

function faceBuilder() {
  const positions = [], normals = [], uvs = [], indices = [];
  function face(verts, normal, faceUvs) {
    const base = positions.length / 3;
    for (let i = 0; i < verts.length; i++) {
      positions.push(verts[i][0], verts[i][1], verts[i][2]);
      normals.push(normal[0], normal[1], normal[2]);
      uvs.push(faceUvs[i][0], faceUvs[i][1]);
    }
    for (let i = 1; i + 1 < verts.length; i++) indices.push(base, base + i, base + i + 1);
  }
  return { positions, normals, uvs, indices, face };
}

function finish(builder, name) {
  const geometry = new THREE.BufferGeometry();
  geometry.name = name;
  geometry.userData.voxelPrimitive = name;
  geometry.userData.provenance = 'authored-estimate';
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(builder.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(builder.normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(builder.uvs, 2));
  geometry.setIndex(builder.indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// Unit wedge prism: full bottom face, the top collapses to the rear edge
// (z = +0.5, y = +0.5). The sloped face descends toward -Z ("front") with a
// flat normal of (0, 1, -1) / sqrt(2). 18 vertices, 8 triangles.
export function createWedgeGeometry() {
  const b = faceBuilder();
  const A = [-.5, -.5, -.5], B = [.5, -.5, -.5], C = [.5, -.5, .5], D = [-.5, -.5, .5];
  const E = [.5, .5, .5], F = [-.5, .5, .5];
  // Bottom (y = -0.5)
  b.face([A, B, C, D], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // Rear vertical face (z = +0.5)
  b.face([D, C, E, F], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // Sloped face: uv spans 0..1 with v running from the front-bottom edge to the rear-top edge.
  b.face([A, F, E, B], [0, INV_SQRT2, -INV_SQRT2], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  // Left and right triangular cheeks
  b.face([A, D, F], [-1, 0, 0], [[0, 0], [1, 0], [1, 1]]);
  b.face([B, E, C], [1, 0, 0], [[0, 0], [1, 1], [1, 0]]);
  return finish(b, 'voxel-wedge');
}

// Unit box with the four top edges chamfered by `chamfer` (fraction of the unit
// cube, default 0.18). The bottom remains a full quad; the top face is inset by
// `chamfer` in x and z at y = +0.5. 40 vertices, 20 triangles.
export function createChamferBoxGeometry(chamfer = 0.18) {
  if (!Number.isFinite(chamfer) || chamfer <= 0 || chamfer >= .5) {
    throw new RangeError(`chamfer must be in (0, 0.5), received ${String(chamfer)}`);
  }
  const c = chamfer, h = .5 - c, t = .5 - c, s = 1 - c;
  const b = faceBuilder();
  const uvSide = (u, y) => [u, (y + .5) / s];
  // Bottom
  b.face([[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5]],
    [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // Four vertical side walls up to y = 0.5 - chamfer
  b.face([[-.5, -.5, -.5], [-.5, h, -.5], [.5, h, -.5], [.5, -.5, -.5]],
    [0, 0, -1], [uvSide(0, -.5), uvSide(0, h), uvSide(1, h), uvSide(1, -.5)]);
  b.face([[.5, -.5, .5], [.5, h, .5], [-.5, h, .5], [-.5, -.5, .5]],
    [0, 0, 1], [uvSide(0, -.5), uvSide(0, h), uvSide(1, h), uvSide(1, -.5)]);
  b.face([[-.5, -.5, .5], [-.5, h, .5], [-.5, h, -.5], [-.5, -.5, -.5]],
    [-1, 0, 0], [uvSide(0, -.5), uvSide(0, h), uvSide(1, h), uvSide(1, -.5)]);
  b.face([[.5, -.5, -.5], [.5, h, -.5], [.5, h, .5], [.5, -.5, .5]],
    [1, 0, 0], [uvSide(0, -.5), uvSide(0, h), uvSide(1, h), uvSide(1, -.5)]);
  // Top face (inset by chamfer on all four sides)
  b.face([[-t, .5, -t], [-t, .5, t], [t, .5, t], [t, .5, -t]],
    [0, 1, 0], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  // Four top bevels
  b.face([[-.5, h, -.5], [-t, .5, -t], [t, .5, -t], [.5, h, -.5]],
    [0, INV_SQRT2, -INV_SQRT2], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  b.face([[-.5, h, .5], [.5, h, .5], [t, .5, t], [-t, .5, t]],
    [0, INV_SQRT2, INV_SQRT2], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  b.face([[-.5, h, -.5], [-.5, h, .5], [-t, .5, t], [-t, .5, -t]],
    [-INV_SQRT2, INV_SQRT2, 0], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  b.face([[.5, h, .5], [.5, h, -.5], [t, .5, -t], [t, .5, t]],
    [INV_SQRT2, INV_SQRT2, 0], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  return finish(b, 'voxel-chamfer');
}

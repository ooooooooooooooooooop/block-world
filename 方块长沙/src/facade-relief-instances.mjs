import * as THREE from 'three';

// Photography still samples individual relief bars when a subject's centre
// is occluded. The camera occluder snapshot retains the same source meshes.
export const reliefSamples = new WeakMap();

export function instanceFacadeRelief(root, getUnitBox) {
  const references = new Map(), candidates = [], parents = new Map();
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    references.set(mesh.geometry, (references.get(mesh.geometry) ?? 0) + 1);
    if (mesh.userData.facadeRelief) candidates.push(mesh);
  });
  for (const mesh of candidates) {
    if (references.get(mesh.geometry) > 1 || mesh.userData.sharedGeometry ||
        mesh.isInstancedMesh || mesh.children.length || Array.isArray(mesh.material)) continue;
    if (!parents.has(mesh.parent)) parents.set(mesh.parent, new Map());
    const batches = parents.get(mesh.parent);
    const state = [mesh.material.id, mesh.visible, mesh.castShadow, mesh.receiveShadow,
      mesh.layers.mask, mesh.renderOrder, mesh.frustumCulled,
      mesh.customDepthMaterial?.id, mesh.customDistanceMaterial?.id].join(':');
    if (!batches.has(state)) batches.set(state, []);
    batches.get(state).push(mesh);
  }
  for (const [parent, batches] of parents) {
    for (const meshes of batches.values()) {
      if (meshes.length < 2) continue;
      const [first] = meshes, unit = getUnitBox();
      const batch = new THREE.InstancedMesh(unit, first.material, meshes.length);
      batch.name = 'facade-relief-instances';
      batch.userData.sharedGeometry = true;
      for (const key of ['visible', 'castShadow', 'receiveShadow', 'renderOrder',
        'frustumCulled', 'customDepthMaterial', 'customDistanceMaterial']) batch[key] = first[key];
      batch.layers.mask = first.layers.mask;
      for (const [index, mesh] of meshes.entries()) batch.setMatrixAt(index, mesh.matrix);
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingBox();
      batch.computeBoundingSphere();
      reliefSamples.set(batch, meshes);
      parent.add(batch);
      for (const mesh of meshes) {
        parent.remove(mesh);
        mesh.geometry.dispose();
        mesh.geometry = unit;
      }
    }
  }
}

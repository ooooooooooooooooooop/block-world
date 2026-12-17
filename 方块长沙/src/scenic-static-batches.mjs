import * as THREE from 'three';

const skipRaycast = () => {};
const sourceFrustum = THREE.Mesh.prototype.intersectsFrustum;
export const SCENIC_QUERY_LAYER = 31;
const stateKeys = ['castShadow','receiveShadow','renderOrder','frustumCulled','customDepthMaterial','customDistanceMaterial'];
const channels = new Set(['position','normal','uv','uv1','uv2','uv3','color','heritageLightWeight']);

function rangesFor(mesh,includeRetailDetails) {
  const {geometry, material} = mesh;
  if (!mesh.isMesh || mesh.children.length || mesh.layers.mask !== 1 ||
      mesh.isInstancedMesh || mesh.isBatchedMesh || mesh.isSkinnedMesh ||
      !mesh.visible || mesh.animations.length || mesh.morphTargetInfluences ||
      mesh.userData.sharedGeometry || mesh.userData.tianxinRefined || mesh.userData.facadeRelief ||
      mesh.userData.scenicStaticSource || mesh.userData.scenicStaticBatch ||
      mesh.raycast !== THREE.Mesh.prototype.raycast ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender ||
      mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow ||
      mesh.onAfterShadow !== THREE.Object3D.prototype.onAfterShadow ||
      mesh.intersectsFrustum !== sourceFrustum || Object.keys(geometry.morphAttributes).length ||
      ![material].flat().every(m => m && !m.transparent && m.opacity >= 1 && !m.transmission &&
        !m.wireframe && !m.displacementMap && !m.isShaderMaterial)) return null;
  const {attributes,index,drawRange} = geometry;
  const isXYZ = a => a?.itemSize === 3 && !a.normalized && a.array?.constructor === Float32Array;
  if (!isXYZ(attributes.position) || !isXYZ(attributes.normal) ||
      Object.entries(attributes).some(([name,a]) => (!channels.has(name)&&!(includeRetailDetails&&name==='surfaceRole')) || a.isInterleavedBufferAttribute ||
        a.isFloat16BufferAttribute || a.isInstancedBufferAttribute || a.count !== attributes.position.count) ||
      index?.isInterleavedBufferAttribute) return null;
  const ranges = [];
  const length = index?.count ?? attributes.position.count;
  const end = Math.min(length,drawRange.start + drawRange.count);
  const slots = Array.isArray(material) ? geometry.groups : [{start:0,count:length}];
  for (const group of slots) {
    const slot = Array.isArray(material) ? material[group.materialIndex] : material;
    if (!slot) return null;
    const start = Math.max(group.start,drawRange.start);
    const count = Math.min(group.start + group.count,end) - start;
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count)) return null;
    if (count <= 0) continue;
    if (count % 3) return null;
    ranges.push({mesh,start,count,material:slot});
  }
  return ranges.length ? ranges : null;
}

function writeBatch(ranges) {
  const {mesh,material} = ranges[0];
  const {attributes} = mesh.geometry;
  const firstMatrix=ranges[0].matrix;
  const sharedMatrix = ranges.every(range => range.matrix.equals(firstMatrix));
  const count = ranges.reduce((sum,range) => sum + range.count,0);
  const fullIndexed = ranges.every(({mesh,start,count})=>!mesh.geometry.index ||
    (start===0&&count===mesh.geometry.index.count));
  const vertexCount = ranges.reduce((sum,{mesh,count})=>sum+(mesh.geometry.index ?
    mesh.geometry.attributes.position.count : count),0);
  const Index = vertexCount <= 65536 ? Uint16Array : Uint32Array;
  const vertexBytes = Object.values(attributes).reduce((sum,a)=>sum+a.itemSize*a.array.BYTES_PER_ELEMENT,0);
  const indices = fullIndexed && (count-vertexCount)*vertexBytes > count*Index.BYTES_PER_ELEMENT ?
    new Index(count) : null;
  const geometry = new THREE.BufferGeometry();
  const outputs = Object.entries(attributes).map(([name,a]) => {
    const array = new a.array.constructor((indices ? vertexCount : count) * a.itemSize);
    const attribute = new THREE.BufferAttribute(array,a.itemSize,a.normalized);
    attribute.gpuType = a.gpuType;
    geometry.setAttribute(name,attribute);
    return {name,array,size:a.itemSize};
  });
  const vector = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
  let dest = 0, destIndex=0;
  for (const {mesh:source,start,count,matrix} of ranges) {
    const {attributes,index} = source.geometry;
    const from = indices && index ? 0 : start;
    const length = indices && index ? attributes.position.count : count;
    const end = from + length;
    const expanded = indices ? null : index;
    if(indices){
      for(let i=0;i<count;i++)indices[destIndex++]=dest+(index ? index.getX(i) : i);
    }
    if (!sharedMatrix) normalMatrix.getNormalMatrix(matrix);
    for (const {name,array,size} of outputs) {
      const attr = attributes[name], input = attr.array;
      let offset = dest * size;
      if (!sharedMatrix && name === 'position') {
        for (let i=from;i<end;i++,offset+=3) {
          vector.fromBufferAttribute(attr,expanded ? expanded.getX(i) : i).applyMatrix4(matrix).toArray(array,offset);
        }
      } else if (!sharedMatrix && name === 'normal') {
        for (let i=from;i<end;i++,offset+=3) {
          vector.fromBufferAttribute(attr,expanded ? expanded.getX(i) : i).applyMatrix3(normalMatrix).toArray(array,offset);
        }
      } else if (!expanded) {
        const last = end * size;
        for (let i=from*size;i<last;i++) array[offset++] = input[i];
      } else {
        for (let i=start;i<end;i++) {
          const first = index.getX(i) * size;
          for (let component=0;component<size;component++) array[offset++] = input[first+component];
        }
      }
    }
    dest += length;
  }
  if(indices)geometry.setIndex(new THREE.BufferAttribute(indices,1));
  const batch = new THREE.Mesh(geometry,material);
  batch.matrixAutoUpdate = false;
  if (sharedMatrix) batch.matrix.copy(firstMatrix);
  batch.userData.scenicStaticBatch = true;
  batch.raycast = skipRaycast;
  // CPU bounds and ray queries still see each source at its original resolution.
  batch.boundingBox = new THREE.Box3();
  for (const key of stateKeys) batch[key] = mesh[key];
  batch.layers.mask = mesh.layers.mask;
  const sources = [...new Set(ranges.map(range => range.mesh))];
  batch.intersectsFrustum = frustum => sources.some(source => sourceFrustum.call(source,frustum));
  return batch;
}

export function batchScenicStaticMeshes(root,{includeRetailDetails=false}={}) {
  const groups = [];
  root.traverse(group => { if (group.isGroup) groups.push(group); });
  for (const group of groups) {
    let skip = false;
    for (let node=group;node;node=node.parent) {
      if (node.userData.tianxinRefined || node.animations.length) { skip = true; break; }
    }
    if (skip) continue;
    const buckets = new Map(), sources = new Set();
    let drawCount = 0;
    const children=includeRetailDetails?group.children.flatMap(child=>{
      const staticDetail=child.userData.plantingBed||(group.userData.retailFrontage&&child.userData.floorAnchor);
      return staticDetail&&child.isGroup&&child.visible&&!child.animations.length ? child.children : [child];
    }):group.children;
    for (const mesh of children) {
      const ranges = rangesFor(mesh,includeRetailDetails);
      if (!ranges) continue;
      if (mesh.matrixAutoUpdate) mesh.updateMatrix();
      let matrix=mesh.matrix;
      if(mesh.parent!==group){
        if(mesh.parent.matrixAutoUpdate)mesh.parent.updateMatrix();
        matrix=new THREE.Matrix4().multiplyMatrices(mesh.parent.matrix,matrix);
      }
      if (!(matrix.determinant() > 0)) continue;
      const layout = Object.entries(mesh.geometry.attributes).sort(([a],[b]) => a.localeCompare(b))
        .map(([name,a]) => [name,a.itemSize,a.array.constructor.name,a.normalized,a.gpuType].join(':')).join(',');
      sources.add(mesh);
      drawCount += ranges.length;
      // Section cut geometry depends on keeping its exact double-precision mount.
      const mount = mesh.userData.floorSection ? matrix.elements.join(',') : '';
      for (const range of ranges) {
        range.matrix=matrix;
        const key = [range.material.id,mesh.layers.mask,...stateKeys.map(k => mesh[k]?.id ?? mesh[k]),layout,mount].join('|');
        if (!buckets.has(key)) buckets.set(key,[]);
        buckets.get(key).push(range);
      }
    }
    if (buckets.size >= drawCount) continue;
    for (const ranges of buckets.values()) group.add(writeBatch(ranges));
    for (const source of sources) {
      source.userData.scenicStaticSource = true;
      // Keep hierarchy, transforms and original geometry for CPU queries.
      source.layers.set(SCENIC_QUERY_LAYER);
    }
  }
}

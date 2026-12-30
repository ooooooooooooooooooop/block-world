import * as THREE from 'three';
import {resolveBuildingDimensions,buildingIdentity,positiveMetres} from './building-dimensions.mjs';
import {sourceFacadeWalls,planFacadeWalls,wallRunAlong,wallAlong} from './facade-wall-plan.mjs';
import {BUILDING_ASSETS,FACADE_ATLAS,resolveBuildingAsset,facadeLayout,facadeAtlasPixels,facadeReferenceColour} from './building-assets.mjs';
import {planFacadeRelief} from './facade-relief.mjs';
import {planShopfrontKit} from './shopfront-kit.mjs';
import {resolveBuildingRoof,roofHeightAt,partitionRoofTriangle,roofEdgeBreaks,flatRoofDetails,BUILDING_SURFACE as SURFACE} from './building-roofs.mjs';
import {genericShopfrontDetails} from './retail-frontage.mjs';
import {terrainEdgeCuts} from './city-surfaces.mjs';
import {clipBuildingExterior} from './building-exteriors.mjs';
import {compileBuildingAppearance} from './building-appearance.mjs';
import {createCityMaterial,cityMicroReliefGLSL} from './city-materials.mjs';
import {BUILDING_MATERIAL_VERSION,BUILDING_PALETTE_STYLES_PER_ROW,resolveBuildingMaterials,createBuildingMaterialPalette} from './building-materials.mjs';
import {FACADE_NIGHT_CLASS,FACADE_NIGHT_OCCUPANCY,FACADE_SWATCHES,FACADE_WINDOW_SALTS,FACADE_HASH,FACADE_DETAIL,
  FACADE_SIGN_COLORS,FACADE_SIGN_EMISSION,FACADE_CROWN_BIT,FACADE_OFFICE_SEED_MASK,isOfficeFacade,encodeOfficeSeed,
  FACADE_CONTACT_AO,FACADE_CONTACT_BIAS,facadeProfileFitsHistoricStreet,resolveFacadeLook,packFacadeVertexMetadata,wallRunSeed,facadeSurfaceMode} from './building-facade-look.mjs';
import {FACADE_VISUAL_RECIPES,FACADE_VISUAL_TILE_SCALE,FACADE_VISUAL_TRIM,FACADE_VISUAL_QUALITY,ROOF_VISUAL_RECIPE} from './shared-building-visuals.mjs';

// Common presentation rules. Window positions are authored, never survey claims.
export const FACADE_RULES=Object.freeze({version:4,bayWidth:4,floorHeight:3.5,roofShade:.79,cornerMarginMeters:.3,minBayFraction:.55,smoothAngleDegrees:35});

function cleanLocalRing(ring,originX,originZ){
  const out=[];
  for(let i=0;i<ring.length;i++){
    const x=ring[i][0]-originX,z=ring[i][1]-originZ;
    if(out.length>0){
      const prev=out[out.length-1];
      const dx=x-prev[0],dz=z-prev[1];
      if(dx*dx+dz*dz<1e-14)continue;
    }
    out.push([x,z]);
  }
  while(out.length>1){
    const first=out[0],last=out[out.length-1];
    const dx=last[0]-first[0],dz=last[1]-first[1];
    if(dx*dx+dz*dz<1e-14)out.pop();
    else break;
  }
  return out;
}

function ringSignedAreaXZ(ring){
  if(ring.length<3)return 0;
  const ox=ring[0][0],oz=ring[0][1];
  let area=0;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length];
    area+=(a[0]-ox)*(b[1]-oz)-(b[0]-ox)*(a[1]-oz);
  }
  return area;
}

function buildAnalyticalPrism(building,entry,minHeight,wallTop,roof){
  const ox=entry.originX,oz=entry.originZ;
  const poly=building.polygon;
  const rawHoles=building.holes;
  const hasHoles=Boolean(rawHoles&&rawHoles.length>0);
  const wallH=wallTop-minHeight;
  const hasWallHeight=Math.abs(wallH)>1e-9;

  // Fast zero-allocation path for simple convex 4-vertex rectangles (or 5-vertex closed rects).
  if(!hasHoles&&(poly.length===4||(poly.length===5&&Math.abs(poly[4][0]-poly[0][0])<1e-7&&Math.abs(poly[4][1]-poly[0][1])<1e-7))){
    const x0=poly[0][0]-ox,z0=poly[0][1]-oz;
    const x1=poly[1][0]-ox,z1=poly[1][1]-oz;
    const x2=poly[2][0]-ox,z2=poly[2][1]-oz;
    const x3=poly[3][0]-ox,z3=poly[3][1]-oz;
    const dx0=x1-x0,dz0=z1-z0,l0Sq=dx0*dx0+dz0*dz0;
    const dx1=x2-x1,dz1=z2-z1,l1Sq=dx1*dx1+dz1*dz1;
    const dx2=x3-x2,dz2=z3-z2,l2Sq=dx2*dx2+dz2*dz2;
    const dx3=x0-x3,dz3=z0-z3,l3Sq=dx3*dx3+dz3*dz3;
    if(l0Sq>=1e-14&&l1Sq>=1e-14&&l2Sq>=1e-14&&l3Sq>=1e-14){
      const c0=dx0*dz1-dz0*dx1;
      const c1=dx1*dz2-dz1*dx2;
      const c2=dx2*dz3-dz2*dx3;
      const c3=dx3*dz0-dz3*dx0;
      const posConvex=c0>1e-9&&c1>1e-9&&c2>1e-9&&c3>1e-9;
      const negConvex=!posConvex&&c0<-1e-9&&c1<-1e-9&&c2<-1e-9&&c3<-1e-9;
      if(posConvex||negConvex){
        const totalVerts=hasWallHeight?36:12;
        const positions=new Float32Array(totalVerts*3);
        const normals=new Float32Array(totalVerts*3);
        const uvs=new Float32Array(totalVerts*2);
        const roles=new Float32Array(totalVerts);
        // Roof (6 verts) + Underside (6 verts)
        if(posConvex){
          positions[0]=x0;positions[1]=wallTop;positions[2]=z0;
          positions[3]=x2;positions[4]=wallTop;positions[5]=z2;
          positions[6]=x1;positions[7]=wallTop;positions[8]=z1;
          positions[9]=x0;positions[10]=wallTop;positions[11]=z0;
          positions[12]=x3;positions[13]=wallTop;positions[14]=z3;
          positions[15]=x2;positions[16]=wallTop;positions[17]=z2;
          uvs[0]=x0;uvs[1]=-z0;uvs[2]=x2;uvs[3]=-z2;uvs[4]=x1;uvs[5]=-z1;
          uvs[6]=x0;uvs[7]=-z0;uvs[8]=x3;uvs[9]=-z3;uvs[10]=x2;uvs[11]=-z2;

          positions[18]=x0;positions[19]=minHeight;positions[20]=z0;
          positions[21]=x1;positions[22]=minHeight;positions[23]=z1;
          positions[24]=x2;positions[25]=minHeight;positions[26]=z2;
          positions[27]=x0;positions[28]=minHeight;positions[29]=z0;
          positions[30]=x2;positions[31]=minHeight;positions[32]=z2;
          positions[33]=x3;positions[34]=minHeight;positions[35]=z3;
          uvs[12]=x0;uvs[13]=-z0;uvs[14]=x1;uvs[15]=-z1;uvs[16]=x2;uvs[17]=-z2;
          uvs[18]=x0;uvs[19]=-z0;uvs[20]=x2;uvs[21]=-z2;uvs[22]=x3;uvs[23]=-z3;
        }else{
          positions[0]=x0;positions[1]=wallTop;positions[2]=z0;
          positions[3]=x1;positions[4]=wallTop;positions[5]=z1;
          positions[6]=x2;positions[7]=wallTop;positions[8]=z2;
          positions[9]=x0;positions[10]=wallTop;positions[11]=z0;
          positions[12]=x2;positions[13]=wallTop;positions[14]=z2;
          positions[15]=x3;positions[16]=wallTop;positions[17]=z3;
          uvs[0]=x0;uvs[1]=-z0;uvs[2]=x1;uvs[3]=-z1;uvs[4]=x2;uvs[5]=-z2;
          uvs[6]=x0;uvs[7]=-z0;uvs[8]=x2;uvs[9]=-z2;uvs[10]=x3;uvs[11]=-z3;

          positions[18]=x0;positions[19]=minHeight;positions[20]=z0;
          positions[21]=x2;positions[22]=minHeight;positions[23]=z2;
          positions[24]=x1;positions[25]=minHeight;positions[26]=z1;
          positions[27]=x0;positions[28]=minHeight;positions[29]=z0;
          positions[30]=x3;positions[31]=minHeight;positions[32]=z3;
          positions[33]=x2;positions[34]=minHeight;positions[35]=z2;
          uvs[12]=x0;uvs[13]=-z0;uvs[14]=x2;uvs[15]=-z2;uvs[16]=x1;uvs[17]=-z1;
          uvs[18]=x0;uvs[19]=-z0;uvs[20]=x3;uvs[21]=-z3;uvs[22]=x2;uvs[23]=-z2;
        }
        normals[1]=1;normals[4]=1;normals[7]=1;normals[10]=1;normals[13]=1;normals[16]=1;
        normals[19]=-1;normals[22]=-1;normals[25]=-1;normals[28]=-1;normals[31]=-1;normals[34]=-1;
        roles.fill(SURFACE.ROOF,0,6);
        roles.fill(SURFACE.UNDERSIDE,6,12);

        if(hasWallHeight){
          const winding=posConvex?1:-1;
          const xs=[x0,x1,x2,x3,x0],zs=[z0,z1,z2,z3,z0];
          const lens=[Math.sqrt(l0Sq),Math.sqrt(l1Sq),Math.sqrt(l2Sq),Math.sqrt(l3Sq)];
          const dxs=[dx0,dx1,dx2,dx3],dzs=[dz0,dz1,dz2,dz3];
          let v=12;
          for(let e=0;e<4;e++){
            const ax=xs[e],az=zs[e],bx=xs[e+1],bz=zs[e+1],len=lens[e];
            const nx=winding*dzs[e]/len,nz=-winding*dxs[e]/len;
            const o3=v*3,o2=v*2;
            if(posConvex){
              positions[o3]=ax;positions[o3+1]=minHeight;positions[o3+2]=az;
              positions[o3+3]=bx;positions[o3+4]=wallTop;positions[o3+5]=bz;
              positions[o3+6]=bx;positions[o3+7]=minHeight;positions[o3+8]=bz;
              positions[o3+9]=ax;positions[o3+10]=minHeight;positions[o3+11]=az;
              positions[o3+12]=ax;positions[o3+13]=wallTop;positions[o3+14]=az;
              positions[o3+15]=bx;positions[o3+16]=wallTop;positions[o3+17]=bz;
              uvs[o2]=0;uvs[o2+1]=0;uvs[o2+2]=len;uvs[o2+3]=wallH;uvs[o2+4]=len;uvs[o2+5]=0;
              uvs[o2+6]=0;uvs[o2+7]=0;uvs[o2+8]=0;uvs[o2+9]=wallH;uvs[o2+10]=len;uvs[o2+11]=wallH;
            }else{
              positions[o3]=ax;positions[o3+1]=minHeight;positions[o3+2]=az;
              positions[o3+3]=bx;positions[o3+4]=minHeight;positions[o3+5]=bz;
              positions[o3+6]=bx;positions[o3+7]=wallTop;positions[o3+8]=bz;
              positions[o3+9]=ax;positions[o3+10]=minHeight;positions[o3+11]=az;
              positions[o3+12]=bx;positions[o3+13]=wallTop;positions[o3+14]=bz;
              positions[o3+15]=ax;positions[o3+16]=wallTop;positions[o3+17]=az;
              uvs[o2]=0;uvs[o2+1]=0;uvs[o2+2]=len;uvs[o2+3]=0;uvs[o2+4]=len;uvs[o2+5]=wallH;
              uvs[o2+6]=0;uvs[o2+7]=0;uvs[o2+8]=len;uvs[o2+9]=wallH;uvs[o2+10]=0;uvs[o2+11]=wallH;
            }
            normals[o3]=nx;normals[o3+2]=nz;normals[o3+3]=nx;normals[o3+5]=nz;
            normals[o3+6]=nx;normals[o3+8]=nz;normals[o3+9]=nx;normals[o3+11]=nz;
            normals[o3+12]=nx;normals[o3+14]=nz;normals[o3+15]=nx;normals[o3+17]=nz;
            v+=6;
          }
          // SURFACE.WALL === 0, already zero-initialized in roles Float32Array
        }
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
        geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
        geometry.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
        geometry.setAttribute('surfaceRole',new THREE.BufferAttribute(roles,1));
        geometry.userData.roofProfile=roof;
        return geometry;
      }
    }
  }

  const outer=cleanLocalRing(poly,ox,oz);
  const holes=[];
  if(hasHoles){
    for(let h=0;h<rawHoles.length;h++)holes.push(cleanLocalRing(rawHoles[h],ox,oz));
  }

  const outerArea=ringSignedAreaXZ(outer);
  const outerTri=outerArea>0?[...outer].reverse():outer;
  const contour=new Array(outerTri.length);
  let totalPts=outerTri.length;
  for(let i=0;i<outerTri.length;i++)contour[i]=new THREE.Vector2(outerTri[i][0],-outerTri[i][1]);
  const holesTri=new Array(holes.length);
  const holeContours=new Array(holes.length);
  for(let h=0;h<holes.length;h++){
    const ring=holes[h];
    const triRing=ringSignedAreaXZ(ring)<0?[...ring].reverse():ring;
    holesTri[h]=triRing;
    totalPts+=triRing.length;
    const hc=new Array(triRing.length);
    for(let i=0;i<triRing.length;i++)hc[i]=new THREE.Vector2(triRing[i][0],-triRing[i][1]);
    holeContours[h]=hc;
  }
  const capX=new Float64Array(totalPts);
  const capZ=new Float64Array(totalPts);
  let off=0;
  for(let i=0;i<outerTri.length;i++){capX[off]=outerTri[i][0];capZ[off]=outerTri[i][1];off++;}
  for(let h=0;h<holesTri.length;h++){
    const hr=holesTri[h];
    for(let i=0;i<hr.length;i++){capX[off]=hr[i][0];capZ[off]=hr[i][1];off++;}
  }
  const capFaces=THREE.ShapeUtils.triangulateShape(contour,holeContours);

  const allRings=holes.length?[outer,...holes]:[outer];
  let wallEdgeCount=0;
  if(hasWallHeight){
    for(let r=0;r<allRings.length;r++)wallEdgeCount+=allRings[r].length;
  }

  const capVerts=capFaces.length*3;
  const maxVerts=capVerts*2+wallEdgeCount*6;
  const positions=new Float32Array(maxVerts*3);
  const normals=new Float32Array(maxVerts*3);
  const uvs=new Float32Array(maxVerts*2);
  const roles=new Float32Array(maxVerts);
  let v=0;

  // Roof cap (+Y) and underside (-Y) with guaranteed outward winding.
  for(let f=0;f<capFaces.length;f++){
    const face=capFaces[f];
    let ia=face[0],ib=face[1],ic=face[2];
    const ax=capX[ia],az=capZ[ia],bx=capX[ib],bz=capZ[ib],cx=capX[ic],cz=capZ[ic];
    const ny=(bz-az)*(cx-ax)-(bx-ax)*(cz-az);
    if(Math.abs(ny)<1e-12)continue;
    if(ny<0){const t=ib;ib=ic;ic=t;}
    const rx0=capX[ia],rz0=capZ[ia],rx1=capX[ib],rz1=capZ[ib],rx2=capX[ic],rz2=capZ[ic];

    let o3=v*3,o2=v*2;
    positions[o3]=rx0;positions[o3+1]=wallTop;positions[o3+2]=rz0;
    positions[o3+3]=rx1;positions[o3+4]=wallTop;positions[o3+5]=rz1;
    positions[o3+6]=rx2;positions[o3+7]=wallTop;positions[o3+8]=rz2;
    normals[o3+1]=1;normals[o3+4]=1;normals[o3+7]=1;
    uvs[o2]=rx0;uvs[o2+1]=-rz0;uvs[o2+2]=rx1;uvs[o2+3]=-rz1;uvs[o2+4]=rx2;uvs[o2+5]=-rz2;
    roles[v]=SURFACE.ROOF;roles[v+1]=SURFACE.ROOF;roles[v+2]=SURFACE.ROOF;
    v+=3;

    o3=v*3;o2=v*2;
    positions[o3]=rx0;positions[o3+1]=minHeight;positions[o3+2]=rz0;
    positions[o3+3]=rx2;positions[o3+4]=minHeight;positions[o3+5]=rz2;
    positions[o3+6]=rx1;positions[o3+7]=minHeight;positions[o3+8]=rz1;
    normals[o3+1]=-1;normals[o3+4]=-1;normals[o3+7]=-1;
    uvs[o2]=rx0;uvs[o2+1]=-rz0;uvs[o2+2]=rx2;uvs[o2+3]=-rz2;uvs[o2+4]=rx1;uvs[o2+5]=-rz1;
    roles[v]=SURFACE.UNDERSIDE;roles[v+1]=SURFACE.UNDERSIDE;roles[v+2]=SURFACE.UNDERSIDE;
    v+=3;
  }

  // Exterior and courtyard-hole walls with analytical outward unit normals.
  if(hasWallHeight){
    for(let rIdx=0;rIdx<allRings.length;rIdx++){
      const ring=allRings[rIdx],n=ring.length;
      const area=rIdx===0?outerArea:ringSignedAreaXZ(ring);
      const winding=(area>=0?1:-1)*(rIdx?-1:1);
      for(let i=0;i<n;i++){
        const a=ring[i],b=ring[(i+1)%n];
        const x0=a[0],z0=a[1],x1=b[0],z1=b[1];
        const dx=x1-x0,dz=z1-z0;
        const lenSq=dx*dx+dz*dz;
        if(lenSq<1e-14)continue;
        const len=Math.sqrt(lenSq);
        const nx=winding*dz/len,nz=-winding*dx/len;
        const o3=v*3,o2=v*2;
        if(winding>0){
          positions[o3]=x0;positions[o3+1]=minHeight;positions[o3+2]=z0;
          positions[o3+3]=x1;positions[o3+4]=wallTop;positions[o3+5]=z1;
          positions[o3+6]=x1;positions[o3+7]=minHeight;positions[o3+8]=z1;
          positions[o3+9]=x0;positions[o3+10]=minHeight;positions[o3+11]=z0;
          positions[o3+12]=x0;positions[o3+13]=wallTop;positions[o3+14]=z0;
          positions[o3+15]=x1;positions[o3+16]=wallTop;positions[o3+17]=z1;
          uvs[o2]=0;uvs[o2+1]=0;uvs[o2+2]=len;uvs[o2+3]=wallH;uvs[o2+4]=len;uvs[o2+5]=0;
          uvs[o2+6]=0;uvs[o2+7]=0;uvs[o2+8]=0;uvs[o2+9]=wallH;uvs[o2+10]=len;uvs[o2+11]=wallH;
        }else{
          positions[o3]=x0;positions[o3+1]=minHeight;positions[o3+2]=z0;
          positions[o3+3]=x1;positions[o3+4]=minHeight;positions[o3+5]=z1;
          positions[o3+6]=x1;positions[o3+7]=wallTop;positions[o3+8]=z1;
          positions[o3+9]=x0;positions[o3+10]=minHeight;positions[o3+11]=z0;
          positions[o3+12]=x1;positions[o3+13]=wallTop;positions[o3+14]=z1;
          positions[o3+15]=x0;positions[o3+16]=wallTop;positions[o3+17]=z0;
          uvs[o2]=0;uvs[o2+1]=0;uvs[o2+2]=len;uvs[o2+3]=0;uvs[o2+4]=len;uvs[o2+5]=wallH;
          uvs[o2+6]=0;uvs[o2+7]=0;uvs[o2+8]=len;uvs[o2+9]=wallH;uvs[o2+10]=0;uvs[o2+11]=wallH;
        }
        normals[o3]=nx;normals[o3+2]=nz;normals[o3+3]=nx;normals[o3+5]=nz;
        normals[o3+6]=nx;normals[o3+8]=nz;normals[o3+9]=nx;normals[o3+11]=nz;
        normals[o3+12]=nx;normals[o3+14]=nz;normals[o3+15]=nx;normals[o3+17]=nz;
        v+=6;
      }
    }
  }

  const geometry=new THREE.BufferGeometry();
  const posArr=v===maxVerts?positions:positions.slice(0,v*3);
  const normArr=v===maxVerts?normals:normals.slice(0,v*3);
  const uvArr=v===maxVerts?uvs:uvs.slice(0,v*2);
  const roleArr=v===maxVerts?roles:roles.slice(0,v);
  geometry.setAttribute('position',new THREE.BufferAttribute(posArr,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(normArr,3));
  geometry.setAttribute('uv',new THREE.BufferAttribute(uvArr,2));
  geometry.setAttribute('surfaceRole',new THREE.BufferAttribute(roleArr,1));
  geometry.userData.roofProfile=roof;
  return geometry;
}

export function createBuildingGeometry(building,entry,dimensions=resolveBuildingDimensions(building)) {
  const rings=[building.polygon,...(building.holes??[])];
  for(let index=0;index<rings.length;index++) {
    const ring=rings[index];
    const finite=Array.isArray(ring)&&ring.length>=3&&ring.every(p=>Array.isArray(p)&&[p[0],p[1]].every(Number.isFinite));
    let area=0;
    if(finite){const [ox,oz]=ring[0];for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=(a[0]-ox)*(b[1]-oz)-(b[0]-ox)*(a[1]-oz);}}
    if(!finite||Math.abs(area)<1e-7)return {geometry:null,rejection:{id:buildingIdentity(building),reason:finite?'zero-area-footprint':'invalid-footprint',ringIndex:index,source:building.heightProvenance??null}};
  }
  const roof=resolveBuildingRoof(building,dimensions);
  const minHeight=dimensions.minHeightMeters??0,wallTop=roof.status==='pitched'?roof.eavesMeters:roof.topMeters;
  const geometry=buildAnalyticalPrism(building,entry,minHeight,wallTop,roof);
  if(roof.status==='pitched')assembleRoof(geometry,building,entry,roof);
  // A chunk cut is not a real wall. Collision still uses the clipped footprint.
  if(building.sourceFootprint){
    const source=building.sourceFootprint,edges=edgesOf([source.polygon,...(source.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ])));
    const p=geometry.attributes.position,keep=[];let removed=0;
    for(let i=0;i<p.count;i+=3){
      const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3,z=(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3;
      const role=geometry.attributes.surfaceRole.getX(i);
      if((role===SURFACE.WALL||role===SURFACE.GABLE)&&nearestEdge(edges,x,z).distance>.05){removed++;continue;}
      keep.push(i,i+1,i+2);
    }
    for(const [name,attribute]of Object.entries(geometry.attributes)){
      const values=new Float32Array(keep.length*attribute.itemSize);
      keep.forEach((from,to)=>{for(let k=0;k<attribute.itemSize;k++)values[to*attribute.itemSize+k]=attribute.array[from*attribute.itemSize+k];});
      geometry.setAttribute(name,new THREE.BufferAttribute(values,attribute.itemSize));
    }
    geometry.clearGroups();geometry.userData.chunkCutWallTrianglesRemoved=removed;
  }
  return {geometry,rejection:null};
}
function assembleRoof(geometry,building,entry,roof){
  if(roof.status!=='pitched'){
    const n=geometry.attributes.normal,roles=new Float32Array(n.count);
    for(let i=0;i<n.count;i++)roles[i]=n.getY(i)>.5?SURFACE.ROOF:n.getY(i)<-.5?SURFACE.UNDERSIDE:SURFACE.WALL;
    geometry.setAttribute('surfaceRole',new THREE.BufferAttribute(roles,1));geometry.userData.roofProfile=roof;return;
  }
  const p=geometry.attributes.position,n=geometry.attributes.normal,positions=[],normals=[],roles=[];
  const emit=(triangle,role,wantedNormal=null)=>{
    const tri=triangle.map(p=>[...p]),normal=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])).cross(new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0])));
    if(normal.lengthSq()<1e-12)return;
    normal.normalize();
    if(role===SURFACE.ROOF?normal.y<0:wantedNormal&&normal.dot(wantedNormal)<0){[tri[1],tri[2]]=[tri[2],tri[1]];normal.negate();}
    for(const v of tri){positions.push(...v);normals.push(normal.x,normal.y,normal.z);roles.push(role);}
  };
  for(let i=0;i<p.count;i+=3){
    const tri=[0,1,2].map(k=>[p.getX(i+k),p.getY(i+k),p.getZ(i+k)]),up=n.getY(i)>.5;
    if(up&&roof.status==='pitched'){
      const world=tri.map(v=>[v[0]+entry.originX,v[2]+entry.originZ]);
      for(const polygon of partitionRoofTriangle(world,roof))for(let k=1;k<polygon.length-1;k++){
        emit([polygon[0],polygon[k],polygon[k+1]].map(([x,z])=>[x-entry.originX,roofHeightAt(roof,x,z),z-entry.originZ]),SURFACE.ROOF);
      }
    }else emit(tri,up?SURFACE.ROOF:n.getY(i)<-.5?SURFACE.UNDERSIDE:SURFACE.WALL);
  }
  if(roof.status==='pitched')for(const ring of [building.polygon,...(building.holes??[])]){
    let area=0;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=a[0]*b[1]-b[0]*a[1];}
    const winding=area>=0?1:-1;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1];if(Math.hypot(dx,dz)<1e-7)continue;
      const normal=new THREE.Vector3(winding*dz,0,-winding*dx).normalize(),points=roofEdgeBreaks(a,b,roof);
      for(let k=0;k<points.length-1;k++){
        const lo=([x,z])=>[x-entry.originX,roof.eavesMeters,z-entry.originZ],hi=([x,z])=>[x-entry.originX,roofHeightAt(roof,x,z),z-entry.originZ],a=points[k],b=points[k+1];
        emit([lo(a),lo(b),hi(b)],SURFACE.GABLE,normal);emit([lo(a),hi(b),hi(a)],SURFACE.GABLE,normal);
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.setAttribute('surfaceRole',new THREE.Float32BufferAttribute(roles,1));
  // The original extrusion UV no longer has the same topology. Facade UVs are
  // assigned below in metres, after foundations and roof assembly.
  geometry.deleteAttribute('uv');geometry.clearGroups();geometry.userData.roofProfile=roof;
}
function edgesOf(rings) {
  const edges=[];
  for(const ring of rings)for(let i=0;i<ring.length;i++) {
    let a=ring[i],b=ring[(i+1)%ring.length];
    if(a[0]>b[0]||a[0]===b[0]&&a[1]>b[1])[a,b]=[b,a];
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    if(length>1e-7)edges.push({a,dx,dz,length});
  }
  return edges;
}
function nearestEdge(edges,x,z){
  let edge=null,distance=Infinity;
  for(const e of edges){
    const dx=x-e.a[0],dz=z-e.a[1];
    const t=Math.max(0,Math.min(1,(dx*e.dx+dz*e.dz)/(e.length*e.length)));
    const rx=dx-e.dx*t,rz=dz-e.dz*t;
    // A component already beyond the current distance cannot improve it.
    if(Math.abs(rx)>distance||Math.abs(rz)>distance)continue;
    const d=Math.hypot(rx,rz);
    if(d<distance){distance=d;edge=e;}
  }
  return {edge,distance};
}
export function addBuildingFoundation(geometry,{building,entry,dimensions,baseElevation,sampleGround}){
  if(typeof sampleGround!=='function'||(dimensions.minHeightMeters??0)>0)return;
  const originalPositions=geometry.attributes.position.array,originalNormals=geometry.attributes.normal.array;
  const positions=[],normals=[];
  const source=building.sourceFootprint??building,canonical=edgesOf([source.polygon,...(source.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ])));
  let minimum=0,triangles=0;
  for(const [ringIndex,ring]of [building.polygon,...(building.holes??[])].entries()){
    let area=0;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=a[0]*b[1]-b[0]*a[1];}
    const winding=(area>=0?1:-1)*(ringIndex?-1:1);
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);if(length<1e-6)continue;
      if(nearestEdge(canonical,(a[0]+b[0])/2-entry.originX,(a[1]+b[1])/2-entry.originZ).distance>.05)continue;
      const count=Math.max(1,Math.ceil(length/16)),normal=[winding*dz/length,0,-winding*dx/length];
      const cuts=entry.terrain?terrainEdgeCuts(a,b,entry):Array.from({length:count+1},(_,i)=>i/count);
      for(let step=0;step<cuts.length-1;step++){
        const point=t=>{const x=a[0]+dx*t,z=a[1]+dz*t,ground=sampleGround(x,z);if(!Number.isFinite(ground))throw new Error(`Building ${buildingIdentity(building)} foundation has no terrain`);return[x-entry.originX,Math.min(0,ground-baseElevation),z-entry.originZ];};
        const loA=point(cuts[step]),loB=point(cuts[step+1]);minimum=Math.min(minimum,loA[1],loB[1]);
        const topA=[loA[0],0,loA[2]],topB=[loB[0],0,loB[2]];
        for(const tri of [[loA,topA,topB],[loA,topB,loB]]){
          const cross=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])).cross(new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0])));
          if(cross.lengthSq()<1e-10)continue;if(winding<0)[tri[1],tri[2]]=[tri[2],tri[1]];
          for(const v of tri){positions.push(...v);normals.push(...normal);}triangles++;
        }
      }
    }
  }
  const count=(originalPositions.length+positions.length)/3;
  for(const [name,a]of Object.entries(geometry.attributes))if(!['position','normal'].includes(name)){
    const values=new Float32Array(count*a.itemSize);values.set(a.array);
    if(name==='surfaceRole')values.fill(SURFACE.FOUNDATION,a.count);
    geometry.setAttribute(name,new THREE.BufferAttribute(values,a.itemSize));
  }
  const extendedPositions=new Float32Array(count*3),extendedNormals=new Float32Array(originalNormals.length+normals.length);
  extendedPositions.set(originalPositions);extendedPositions.set(positions,originalPositions.length);
  extendedNormals.set(originalNormals);extendedNormals.set(normals,originalNormals.length);
  geometry.setAttribute('position',new THREE.BufferAttribute(extendedPositions,3));geometry.setAttribute('normal',new THREE.BufferAttribute(extendedNormals,3));
  geometry.boundingBox=null;geometry.boundingSphere=null;
  geometry.userData.foundationMinY=minimum;geometry.userData.foundationTriangles=triangles;
}
// Derive occupancy from the very solid used for rendering. Shared by ordinary
// buildings and authored combinations, including foundations and sloping tops.
export function buildingSolidFootprint(geometry,{building,dimensions,baseElevation}){
 const roof=geometry.userData.roofProfile;
 return {polygon:building.polygon,holes:building.holes??[],
  minY:baseElevation+Math.min(dimensions.minHeightMeters??0,geometry.userData.foundationMinY??Infinity),
  maxY:baseElevation+(dimensions.geometryTopMeters??roof?.topMeters??dimensions.heightMeters),
  ...(roof?.status==='pitched'?{roofProfile:roof,baseElevation}:{})};
}
function markOfficeWall(packedWall,look,roof,nightClass){
  if(packedWall&&look.swatch>0&&isOfficeFacade(nightClass)){
    packedWall[0]=encodeOfficeSeed(look.seed,roof?.status==='flat'&&!look.roofProtected);
  }
}
function markFlatRoof(role,look,roof){
  return role===SURFACE.ROOF&&look&&look.swatch>0&&!look.protected&&!look.roofProtected&&roof?.status==='flat';
}
export function applyFacadeUV(geometry,{rings,dimensions,rules=FACADE_RULES,repeatHeightMeters=null,wallFrame=null,uOriginMeters=0,vOriginMeters=0,facadeLook=null,entry=null,writeAttributes=true}={}) {
  if(!(rules.bayWidth>0&&rules.floorHeight>0))throw new RangeError('Facade spacing must be positive');
  if(repeatHeightMeters!=null&&!(Number.isFinite(repeatHeightMeters)&&repeatHeightMeters>0))throw new RangeError('Facade texture repeat must be positive');
  if(![uOriginMeters,vOriginMeters].every(Number.isFinite))throw new RangeError('Invalid facade texture origin');
  const edges=sourceFacadeWalls(rings,{smoothAngleDegrees:rules.smoothAngleDegrees??FACADE_RULES.smoothAngleDegrees});
  const selected=wallFrame?facadeRegionFrame(wallFrame):null;
  if(!edges.length)throw new RangeError('Building needs a non-degenerate footprint');
  const floorCount=dimensions.levels??Math.max(1,Math.round(dimensions.heightMeters/rules.floorHeight));
  const floorHeight=dimensions.heightMeters/floorCount;
  const textureRepeatHeight=repeatHeightMeters??floorHeight;
  const evidence={floorCount,floorHeight,repeatHeightMeters:textureRepeatHeight,bayWidth:rules.bayWidth,levelsEstimated:dimensions.levels==null,
    projectionVersion:2,projectionFrame:selected?'bound-region':'canonical-continuous-wall-run',uOriginMeters,vOriginMeters};
  if(!writeAttributes)return evidence;
  const p=geometry.attributes.position,n=geometry.attributes.normal,uv=new Float32Array(p.count*2),colors=new Float32Array(p.count*3);
  const unsplitMinH=dimensions.facadeMinHeightMeters??dimensions.minHeightMeters??0;
  const unsplitVisH=dimensions.facadeBodyHeightMeters??dimensions.bodyHeightMeters??dimensions.heightMeters;
  const unsplitFloors=Math.max(1,dimensions.levels!=null?Math.ceil(dimensions.levels):Math.max(1,Math.round(unsplitVisH/rules.floorHeight)));
  const unsplitFloorHeight=unsplitVisH/unsplitFloors;
  const unsplitFlags=(unsplitMinH<=1e-6?1:0)|2;
  const roof=geometry.userData.roofProfile;
  for(let i=0;i<p.count;i+=3) {
    const role=geometry.attributes.surfaceRole?.getX(i),foundation=role===SURFACE.FOUNDATION,cap=role!=null?role!==SURFACE.WALL&&!foundation:Math.abs(n.getY(i))>.5;let edge=null,best=Infinity;
    if(!cap){const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3,z=(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3;
      ({edge,distance:best}=nearestEdge(edges,x,z));
    }
    const wallSpan=selected?(selected.maxAlong-selected.minAlong):(edge?(edge.runLength??edge.length??0):0);
    const unsplitNightClass=wallSpan+1e-6>=rules.bayWidth?facadeLook?.nightClass:FACADE_NIGHT_CLASS.SHELTER;
    const packedWall=facadeLook&&!cap&&!foundation
      ?packFacadeVertexMetadata({shade:1,wallSeed:wallRunSeed(facadeLook.buildingKey,edge?.runId??0),topFloorCount:unsplitFloors,nightClass:unsplitNightClass,flags:unsplitFlags,swatch:facadeLook.swatch})
      :null;
    const rescaleUnsplitV=Boolean(packedWall&&!facadeLook?.protected);
    markOfficeWall(packedWall,facadeLook,roof,unsplitNightClass);
    const flatRoof=markFlatRoof(role,facadeLook,roof);
    for(let k=i;k<i+3;k++) {
      const along=cap?0:selected?wallAlong(selected,p.getX(k),p.getZ(k)):wallRunAlong(edge,p.getX(k),p.getZ(k));
      uv[k*2]=cap?3/64:(along-uOriginMeters)/(foundation?4:rules.bayWidth);
      uv[k*2+1]=cap?3/64:rescaleUnsplitV?(p.getY(k)-unsplitMinH)/unsplitFloorHeight:(p.getY(k)-vOriginMeters)/(foundation?2:textureRepeatHeight);
      if(packedWall){colors[k*3]=packedWall[0];colors[k*3+1]=packedWall[1];colors[k*3+2]=packedWall[2];}
      else colors.fill(role===SURFACE.ROOF||role==null&&cap?rules.roofShade:1,k*3,k*3+3);
      if(flatRoof){
        colors[k*3+1]=-2;
        uv[k*2]=p.getX(k)/4;
        uv[k*2+1]=p.getZ(k)/4;
        if(facadeLook.swatch>=10){
          colors[k*3+2]=-facadeLook.swatch;
          uv[k*2]+=(entry?.originX??0)/4;
          uv[k*2+1]+=(entry?.originZ??0)/4;
        }
      }
    }
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  return evidence;
}
function clipVertices(vertices,distance,positive){
  const out=[];
  for(let i=0;i<vertices.length;i++){
    const a=vertices[i],b=vertices[(i+1)%vertices.length],da=distance(a),db=distance(b),insideA=positive?da>=0:da<=0,insideB=positive?db>=0:db<=0;
    if(insideA)out.push(a);
    if(insideA!==insideB){const t=da/(da-db);out.push(a.map((v,k)=>v+(b[k]-v)*t));}
  }
  return out;
}
function clipAtHeight(vertices,height,lower){return clipVertices(vertices,v=>v[1]-height,!lower);}
export function facadeRegionFrame(region){
  const {a,b,normal}=region;
  if(![a,b,normal].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw new RangeError('Invalid facade region frame');
  const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz),nl=Math.hypot(...normal);
  if(length<1e-5||nl<1e-5||Math.abs((dx*normal[0]+dz*normal[1])/(length*nl))>1e-4)throw new RangeError('Invalid facade region plane');
  const minAlong=region.minAlong??0,maxAlong=region.maxAlong??length;
  if(![minAlong,maxAlong,region.minHeight,region.maxHeight].every(Number.isFinite)||minAlong<0||maxAlong>length+1e-6||maxAlong<=minAlong||region.minHeight<0||region.maxHeight<=region.minHeight)throw new RangeError('Invalid facade region bounds');
  return {...region,minAlong,maxAlong,tx:dx/length,tz:dz/length,nx:normal[0]/nl,nz:normal[1]/nl,length,surfaceRegion:true};
}
const regionAlong=(r,v)=>(v[0]-r.a[0])*r.tx+(v[2]-r.a[1])*r.tz;
function splitRegion(vertices,r){
  let inside=vertices;const outside=[];
  for(const distance of[v=>regionAlong(r,v)-r.minAlong,v=>r.maxAlong-regionAlong(r,v),v=>v[1]-r.minHeight,v=>r.maxHeight-v[1]]){
    const rest=clipVertices(inside,distance,false);if(rest.length>=3)outside.push(rest);
    inside=clipVertices(inside,distance,true);if(inside.length<3)break;
  }
  return {inside,outside};
}
// Split the supplied surface, not its volume: no new walls, caps or openings.
// Every vertex channel is interpolated together so UV/colour/alpha stay aligned.
export function partitionFacadeBands(geometry,bands,{cap={id:'roof',material:'pavement'},foundation={id:'foundation',material:'pavement'},regions=[]}={}){
  const ordered=[...bands].sort((a,b)=>a.minHeight-b.minHeight);
  if(!ordered.length||!cap.id||ordered.some(b=>!b.id||b.id===cap.id||![b.minHeight,b.maxHeight].every(Number.isFinite)||b.maxHeight<=b.minHeight)||new Set(ordered.map(b=>b.id)).size!==ordered.length)throw new RangeError('Invalid facade bands');
  for(let i=1;i<ordered.length;i++)if(Math.abs(ordered[i].minHeight-ordered[i-1].maxHeight)>1e-6)throw new RangeError('Facade bands must cover continuously without overlap');
  if(!foundation.id||[...ordered,cap].some(b=>b.id===foundation.id))throw new RangeError('Invalid foundation band');
  const selected=regions.map(facadeRegionFrame),ids=new Set([...ordered,cap,foundation].map(b=>b.id));
  for(const r of selected){if(!r.id||ids.has(r.id)||r.maxHeight>ordered.at(-1).maxHeight+1e-6)throw new RangeError('Invalid or duplicate facade region');ids.add(r.id);}
  for(let i=0;i<selected.length;i++)for(const b of selected.slice(i+1)){
    const a=selected[i],plane=p=>Math.abs((p[0]-a.a[0])*a.nx+(p[1]-a.a[1])*a.nz);
    if(a.nx*b.nx+a.nz*b.nz<.9999||plane(b.a)>.02||plane(b.b)>.02)continue;
    const u=t=>regionAlong(a,[b.a[0]+b.tx*t,0,b.a[1]+b.tz*t]),ends=[u(b.minAlong),u(b.maxAlong)].sort((a,b)=>a-b);
    if(Math.min(a.maxAlong,ends[1])-Math.max(a.minAlong,ends[0])>1e-6&&Math.min(a.maxHeight,b.maxHeight)-Math.max(a.minHeight,b.minHeight)>1e-6)throw new RangeError('Overlapping facade regions');
  }
  const g=geometry.index?geometry.toNonIndexed():geometry;
  try{
    const p=g.attributes.position,n=g.attributes.normal;
    if(!p||!n||p.count%3)throw new TypeError('Facade bands need triangle positions and normals');
    const roles=g.attributes.surfaceRole;
    for(let i=0;i<p.count;i++)if((roles?.getX(i)!==SURFACE.FOUNDATION&&p.getY(i)<ordered[0].minHeight-1e-5)||p.getY(i)>ordered.at(-1).maxHeight+1e-5)throw new RangeError('Facade bands do not cover the supplied geometry');
    const attrs=[['position',p],...Object.entries(g.attributes).filter(([name])=>name!=='position')],read=['getX','getY','getZ','getW'],offsets=[];
    let stride=0;for(const[name,a]of attrs){if(a.count!==p.count||a.itemSize>4)throw new TypeError(`Unsupported facade channel ${name}`);offsets.push(stride);stride+=a.itemSize;}
    const slots = new Map([...ordered,...selected,cap,foundation].map(b => [b.id, {band:b, values:[]}]));
    const vertex=i=>{
      const values=[];
      for(const [,attribute] of attrs)for(let k=0;k<attribute.itemSize;k++)values.push(attribute[read[k]](i));
      return values;
    };
    const base=new THREE.Vector3(),edgeA=new THREE.Vector3(),edgeB=new THREE.Vector3(),normal=new THREE.Vector3();
    const cross=(a,b,c)=>{
      base.fromArray(a);
      return edgeA.fromArray(b).sub(base).cross(edgeB.fromArray(c).sub(base));
    };
    const emit=(vertices,slot)=>{for(let k=1;k<vertices.length-1;k++){
      const a=vertices[0],b=vertices[k],c=vertices[k+1];
      if(cross(a,b,c).lengthSq()<1e-12)continue;
      slot.values.push(...a,...b,...c);
    }};
    for(let i=0;i<p.count;i+=3){const tri=[vertex(i),vertex(i+1),vertex(i+2)];
      const role=roles?.getX(i);
      if(role===SURFACE.FOUNDATION){emit(tri,slots.get(foundation.id));continue;}
      if(role===SURFACE.ROOF||role===SURFACE.GABLE||role===SURFACE.UNDERSIDE||role==null&&Math.abs(n.getY(i))>.5){emit(tri,slots.get(cap.id));continue;}
      let remaining=[tri];
      normal.copy(cross(tri[0],tri[1],tri[2])).normalize();
      for(const r of selected){
        if(normal.x*r.nx+normal.z*r.nz<.999||tri.some(v=>Math.abs((v[0]-r.a[0])*r.nx+(v[2]-r.a[1])*r.nz)>.02))continue;
        const next=[];for(const polygon of remaining){const cut=splitRegion(polygon,r);emit(cut.inside,slots.get(r.id));next.push(...cut.outside);}remaining=next;
      }
      for(const polygon of remaining)for(const band of ordered)emit(clipAtHeight(clipAtHeight(polygon,band.minHeight,false),band.maxHeight,true),slots.get(band.id));
    }
    const result=[];
    for(const{band,values}of slots.values())if(values.length){
      const made=new THREE.BufferGeometry(),count=values.length/stride;
      for(const[index,[name,a]]of attrs.entries()){
        const data=new Float32Array(count*a.itemSize);for(let i=0;i<count;i++)for(let k=0;k<a.itemSize;k++)data[i*a.itemSize+k]=values[i*stride+offsets[index]+k];
        made.setAttribute(name,new THREE.BufferAttribute(data,a.itemSize));
      }
      made.normalizeNormals();made.userData={...geometry.userData,facadeBand:band.id,facadeRegion:band.surfaceRegion?band.id:null};result.push({band,geometry:made});
    }
    return result;
  }finally{if(g!==geometry)g.dispose();}
}
function applyAssetFacade(geometry,{rings,dimensions,asset,rules,facadeLook=null,visualCode=0,entry,scratch}){
  const layout=facadeLayout(dimensions,asset,rules),edges=planFacadeWalls(rings,layout,rules),p=geometry.attributes.position,n=geometry.attributes.normal;
  const topMeters=layout.baseTop+layout.upperFloors*layout.upperFloorHeight;
  const appearance=compileBuildingAppearance({id:asset.sourceKey??`family-${asset.family}`,source:asset.basis,bands:[
    ...(layout.groundFloorHeight>0?[{id:'ground',from:layout.minHeightMeters,to:layout.baseTop,material:'facadeAtlas',zone:0,repeatWidth:layout.bayWidth,repeatHeight:layout.groundFloorHeight}]:[]),
    ...(layout.upperFloors>0?[{id:'upper',from:layout.baseTop,to:topMeters,material:'facadeAtlas',zone:1,repeatWidth:layout.bayWidth,repeatHeight:layout.upperFloorHeight}]:[])
  ]},{baseMeters:layout.minHeightMeters,topMeters});
  const ground=appearance.bands.find(b=>b.id==='ground'),upper=appearance.bands.find(b=>b.id==='upper');
  // One height-plane cut yields at most three non-degenerate triangles per face.
  const capacity=p.count*3, elements=capacity*14;
  if(scratch.array.length<elements)scratch.array=new Float32Array(elements);
  const buffer=scratch.array;
  const positions=buffer.subarray(0,capacity*3),normals=buffer.subarray(capacity*3,capacity*6);
  const uv=buffer.subarray(capacity*6,capacity*8),colors=buffer.subarray(capacity*8,capacity*11);
  const tiles=buffer.subarray(capacity*11,capacity*12),roles=buffer.subarray(capacity*12,capacity*13);
  const bayCounts=buffer.subarray(capacity*13,elements);
  let count=0;
  const splitTopFloors=Math.max(1,layout.upperFloors>0?Math.round(layout.upperFloors):1);
  const splitFlags=layout.groundFloorHeight>0?1:0;
  const roof=geometry.userData.roofProfile;
  const emit=(vertices,normal,zone,edge,foundation=false,role=SURFACE.WALL)=>{
    const shade=foundation?.7:role===SURFACE.ROOF?rules.roofShade:1;
    const topFloorCount=zone===0&&layout.upperFloors>0?splitTopFloors+1:zone===0?1:splitTopFloors;
    const packedWall=facadeLook&&role===SURFACE.WALL&&!foundation&&zone!==2
      ?packFacadeVertexMetadata({shade,wallSeed:wallRunSeed(facadeLook.buildingKey,edge?.runId??0),topFloorCount,nightClass:facadeLook.nightClass,flags:splitFlags,swatch:facadeLook.swatch})
      :null;
    markOfficeWall(packedWall,facadeLook,roof,facadeLook?.nightClass);
    const roofGreen=markFlatRoof(role,facadeLook,roof)?-1:shade;
    const districtRoof=roofGreen===-1&&facadeLook.swatch>=10;
    for(let k=1;k<vertices.length-1;k++){
      const tri=[vertices[0],vertices[k],vertices[k+1]],a=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])),b=new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0]));
      if(a.cross(b).lengthSq()<1e-12)continue;
      for(const v of tri){
        positions.set(v,count*3);normals.set(normal,count*3);tiles[count]=asset.profile.index*3+zone+
          (packedWall?visualCode/FACADE_VISUAL_TILE_SCALE:0);
        roles[count]=role;bayCounts[count]=foundation||zone===2?-1:edge.bays.count;
        colors[count*3]=packedWall?packedWall[0]:shade;colors[count*3+1]=packedWall?packedWall[1]:roofGreen;
        colors[count*3+2]=packedWall?packedWall[2]:districtRoof?-facadeLook.swatch:shade;
        if(foundation){
          uv[count*2]=((v[0]-edge.a[0])*edge.dx+(v[2]-edge.a[1])*edge.dz)/(edge.length*4);
          uv[count*2+1]=v[1]/2;
        }else if(zone===2){
          uv[count*2]=(v[0]+(districtRoof?entry.originX:0))/4;
          uv[count*2+1]=(v[2]+(districtRoof?entry.originZ:0))/4;
        }else{
          uv[count*2]=edge.bays.count?(wallRunAlong(edge,v[0],v[2])-edge.bays.start)/edge.bays.pitch:0;
          uv[count*2+1]=zone===0?(v[1]-ground.minHeight)/ground.repeatHeight:(v[1]-(upper?.minHeight??layout.baseTop))/(upper?.repeatHeight??layout.upperFloorHeight);
        }
        count++;
      }
    }
  };
  for(let i=0;i<p.count;i+=3){
    const tri=[0,1,2].map(k=>[p.getX(i+k),p.getY(i+k),p.getZ(i+k)]),normal=[n.getX(i),n.getY(i),n.getZ(i)];
    const role=geometry.attributes.surfaceRole?.getX(i)??(Math.abs(normal[1])>.5?SURFACE.ROOF:SURFACE.WALL);
    if(role===SURFACE.FOUNDATION){const {edge}=nearestEdge(edges,tri.reduce((s,v)=>s+v[0],0)/3,tri.reduce((s,v)=>s+v[2],0)/3);emit(tri,normal,2,edge,true,role);continue;}
    if(role!==SURFACE.WALL){emit(tri,normal,2,null,false,role);continue;}
    const x=tri.reduce((s,v)=>s+v[0],0)/3,z=tri.reduce((s,v)=>s+v[2],0)/3,{edge}=nearestEdge(edges,x,z);
    if(tri.every(v=>v[1]<=1e-8)&&tri.some(v=>v[1]<-1e-8)){emit(tri,normal,2,edge,true);continue;}
    if(ground){emit(clipAtHeight(tri,ground.maxHeight,true),normal,ground.zone,edge);emit(clipAtHeight(tri,ground.maxHeight,false),normal,upper?.zone??1,edge);}
    else emit(tri,normal,1,edge);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions.subarray(0,count*3),3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals.subarray(0,count*3),3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv.subarray(0,count*2),2));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors.subarray(0,count*3),3));
  geometry.setAttribute('facadeTile',new THREE.Float32BufferAttribute(tiles.subarray(0,count*1),1));geometry.clearGroups();
  geometry.setAttribute('surfaceRole',new THREE.Float32BufferAttribute(roles.subarray(0,count*1),1));
  geometry.setAttribute('facadeBays',new THREE.Float32BufferAttribute(bayCounts.subarray(0,count*1),1));
  return {...layout,appearanceVersion:appearance.version,appearanceBands:appearance.bands,wallLayoutVersion:2};
}

// Wall evidence is queried by the inspector. The renderer has already baked
// these bays into vertex attributes. Keep only its local source rings until read.
function attachWallLayouts(record,rings,bayWidth,rules){
  const layout={bayWidth},options={smoothAngleDegrees:rules.smoothAngleDegrees,
    cornerMarginMeters:rules.cornerMarginMeters,minBayFraction:rules.minBayFraction};
  Object.defineProperty(record,'wallLayouts',{enumerable:true,configurable:true,get(){
    const value=planFacadeWalls(rings,layout,options).map(e=>({a:e.a,b:e.b,length:e.length,role:e.role,ringIndex:e.ringIndex,
      runId:e.runId,runLength:e.runLength,runClosed:e.runClosed,runOffset:e.runOffset,runDirection:e.runDirection,
      hardStart:e.hardStart,hardEnd:e.hardEnd,...e.bays}));
    Object.defineProperty(this,'wallLayouts',{value,writable:true,enumerable:true,configurable:true});
    return value;
  },set(value){Object.defineProperty(this,'wallLayouts',{value,writable:true,enumerable:true,configurable:true});}});
}

// Use the same attribute layout and material as the wall/roof triangles.
// No temporary meshes are created and the chunk merger sees one source mesh.
const trimBox=(()=>{
  const indexed=new THREE.BoxGeometry();
  const box=indexed.toNonIndexed();
  const attributes=box.attributes;
  indexed.dispose();
  box.dispose();
  return attributes;
})();
// Two triangular beds share a diagonal and stop at different heights. Their
// 48 vertices fit the equipment allowance with the hidden crown undersides
// removed (48 + 30 + 30 = 108). Both use the same trim material and normals.
const planterTriangles=(()=>{
  const vertices=[];
  const bed=(corners,height,green)=>{
    const base=corners.map(([x,z])=>[x,-.5,z]),top=corners.map(([x,z])=>[x,height,z]);
    const add=(a,b,c,color)=>{
      const normal=new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
        .cross(new THREE.Vector3(...c).sub(new THREE.Vector3(...a))).normalize().toArray();
      for(const point of [a,b,c])vertices.push({point,normal,color});
    };
    add(...top,green);
    add(base[2],base[1],base[0],null);
    for(let i=0;i<3;i++){
      const next=(i+1)%3;
      add(base[i],base[next],top[next],null);
      add(base[i],top[next],top[i],null);
    }
  };
  bed([[-.5,-.5],[-.5,.5],[.5,-.5]],.21,ROOF_VISUAL_RECIPE.greenColors[0]);
  bed([[.5,.5],[.5,-.5],[-.5,.5]],.50,ROOF_VISUAL_RECIPE.greenColors[1]);
  return vertices;
})();
function appendArchitecturalTrim(geometry,pieces,tile){
  if(!pieces.length)return;
  geometry.computeBoundingSphere();
  const sourceCount=geometry.attributes.position.count, boxCount=trimBox.position.count;
  const channels=Object.fromEntries(Object.entries(geometry.attributes).map(([name,attribute])=>{
    const array=new Float32Array((sourceCount+pieces.length*boxCount)*attribute.itemSize);
    array.set(attribute.array);
    geometry.setAttribute(name,new THREE.BufferAttribute(array,attribute.itemSize));
    return [name,array];
  }));
  const color=new THREE.Color();
  const direction=new THREE.Vector3();
  const planted=pieces.some(piece=>piece.kind==='planter');
  let target=sourceCount;
  for(const {centre,u,v,width,depth,bottom,height,color:hex,kind} of pieces){
    const reverse=u[0]*v[1]-u[1]*v[0]<0;
    const planter=kind==='planter',openBottom=planted&&(kind==='bulkhead'||kind==='bulkhead-cap');
    for(let i=0;i<(planter?planterTriangles.length:boxCount);i++){
      const j=reverse?(i%3===1?i+1:i%3===2?i-1:i):i;
      const vertex=planter?planterTriangles[j]:null;
      const ny=vertex?.normal[1]??trimBox.normal.getY(j);
      if(openBottom&&ny<-.5)continue;
      const x=(vertex?.point[0]??trimBox.position.getX(j))*width,z=(vertex?.point[2]??trimBox.position.getZ(j))*depth;
      const y=vertex?.point[1]??trimBox.position.getY(j);
      const nx=vertex?.normal[0]??trimBox.normal.getX(j),nz=vertex?.normal[2]??trimBox.normal.getZ(j);
      channels.position.set([centre[0]+x*u[0]+z*v[0],bottom+(y+.5)*height,centre[1]+x*u[1]+z*v[1]],target*3);
      if(planter)direction.set(nx*u[0]/width+nz*v[0]/depth,ny/height,nx*u[1]/width+nz*v[1]/depth)
        .normalize().toArray(channels.normal,target*3);
      else channels.normal.set([nx*u[0]+nz*v[0],ny,nx*u[1]+nz*v[1]],target*3);
      color.setHex(vertex?.color??hex);
      channels.color.set([color.r,color.g,color.b],target*3);
      channels.facadeTile[target]=tile+(planter?FACADE_VISUAL_TRIM.planter/FACADE_VISUAL_TILE_SCALE:0);
      channels.surfaceRole[target]=SURFACE.ROOF;
      channels.facadeBays[target]=kind==='geometric-sign-band'?-4:-3;
      target++;
    }
  }
}
export const FACADE_NIGHT_GLOW_BY_TIME=Object.freeze({day:0.0,sunset:0.35,night:1.0});
export function resolveFacadeHeightBand(heightMeters){
  if(!Number.isFinite(heightMeters)||heightMeters<=0)return null;
  if(heightMeters<15)return 'low';
  if(heightMeters<40)return 'mid';
  return 'high';
}
let sharedSwatchLut=null;
export function getFacadeSwatchLut(){
  if(sharedSwatchLut)return sharedSwatchLut;
  const width=FACADE_SWATCHES.length;
  const height=3;
  const data=new Float32Array(width*height*4);
  const channels=['wall','glass','frame'];
  for(let y=0;y<height;y++){
    const channel=channels[y];
    for(let x=0;x<width;x++){
      const [r,g,b]=FACADE_SWATCHES[x][channel];
      const offset=(y*width+x)*4;
      data[offset]=r;
      data[offset+1]=g;
      data[offset+2]=b;
      data[offset+3]=1.0;
    }
  }
  const texture=new THREE.DataTexture(data,width,height,THREE.RGBAFormat,THREE.FloatType);
  texture.minFilter=THREE.NearestFilter;
  texture.magFilter=THREE.NearestFilter;
  texture.generateMipmaps=false;
  texture.wrapS=THREE.ClampToEdgeWrapping;
  texture.wrapT=THREE.ClampToEdgeWrapping;
  texture.colorSpace=THREE.NoColorSpace;
  texture.needsUpdate=true;
  texture.userData.worldShared=true;
  sharedSwatchLut=texture;
  return texture;
}
const FACADE_SWATCH_MAX_INDEX=FACADE_SWATCHES.length-1;

const glslFloat=n=>n.toFixed(9).replace(/0+$/, '').replace(/\.$/, '.0');
const glslVec=rgb=>`vec3(${rgb.map(glslFloat).join(', ')})`;
const detail=FACADE_DETAIL;
const coefficient=(key,i)=>glslFloat(detail[key][i]);
const rampGlsl=(key,x)=>`smoothstep(${detail[key].map(glslFloat).join(', ')}, ${x})`;
function bandGlsl(key,x){
  const [a,b,c,d]=detail[key].map(glslFloat);
  return `(smoothstep(${a}, ${b}, ${x}) * (1.0 - smoothstep(${c}, ${d}, ${x})))`;
}
const nightClass=FACADE_NIGHT_CLASS;
const officeClassGlsl=value=>`(${value} == ${nightClass.OFFICE}u || ${value} == ${nightClass.COMMERCIAL_OFFICE}u || ${value} == ${nightClass.WUYI_SKYLINE}u)`;
const signPaletteGlsl=FACADE_SIGN_COLORS.map(glslVec).join(', ');
const signEmissionGlsl=FACADE_SIGN_EMISSION.map(glslVec).join(', ');

// The source-model window materials already draw the entire façade. Use
// their original projection for the office blocks and architectural strips.
function applySourceWindowLook(material,night){
  const glazed=material.isMeshStandardMaterial===true&&material.metalness>0;
  // The material library wraps this setter to retain its managed sky pass.
  material.customProgramCacheKey=()=>`source-office-windows-${Number(glazed)}`;
  material.onBeforeCompile=shader=>{
    shader.uniforms.uSourceOfficeNight=night;
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>
        uniform float uSourceOfficeNight;
        float cityOfficeHash(vec2 cell) {
          return fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))));
        }
        float cityOfficeStrip(float p, float width, float aa) {
          return 1.0 - smoothstep(-aa, aa, abs(p) - width);
        }`)
      .replace('#include <emissivemap_fragment>',`
        #ifdef USE_EMISSIVEMAP
          vec2 officeUv = vEmissiveMapUv;
          vec2 officeGrid = officeUv * vec2(8.0, 4.0);
          vec2 officeCell = floor(officeGrid);
          vec2 officeBlock = vec2(floor(officeCell.x / 3.0), officeCell.y);
          float officeOpen = step(cityOfficeHash(vec2(15.0, officeCell.y)), 0.47)
            * step(cityOfficeHash(officeBlock + 23.0), 0.48);
          float officeHue = cityOfficeHash(officeBlock + 41.0);
          vec3 officeRgb = officeHue < 0.14 ? vec3(1.0, 0.67, 0.34)
            : officeHue < 0.56 ? vec3(0.31, 0.71, 0.95) : vec3(0.68, 0.85, 1.0);
          vec2 officeIn = fract(officeGrid);
          vec2 officeAA = clamp(fwidth(officeGrid) * 0.5, vec2(0.008), vec2(0.24));
          float officePane = cityOfficeStrip(officeIn.x - 0.5, 0.35, officeAA.x)
            * cityOfficeStrip(officeIn.y - 0.51, 0.27, officeAA.y);
          float officeWall = 1.0 - smoothstep(0.12, 0.65, abs((normal * mat3(viewMatrix)).y));
          float officeGain = totalEmissiveRadiance.r;
          totalEmissiveRadiance = officeWall * officePane * officeRgb
            * (0.008 * uSourceOfficeNight + 0.45 * officeOpen * officeGain);
          vec3 officeGlass = mix(vec3(0.66, 0.83, 0.99), vec3(0.33, 0.49, 0.85), uSourceOfficeNight);
          diffuseColor.rgb *= mix(vec3(1.0), officeGlass, officeWall * ${glazed?'1.0':'officePane'});
          float officeLevel = floor(officeUv.y);
          float officeBar = cityOfficeStrip(fract(officeUv.y) - 0.066, 0.015, officeAA.y / 4.0);
          float officeRail = cityOfficeStrip(fract(officeUv.x * 0.5) - 0.12, 0.0075, officeAA.x / 16.0)
            * smoothstep(0.09, 0.20, fract(officeUv.y)) * (1.0 - smoothstep(0.83, 0.94, fract(officeUv.y)));
          vec3 officeCyan = vec3(0.025, 0.66, 1.0);
          vec3 officeViolet = vec3(0.32, 0.12, 1.0);
          vec3 officeMagenta = vec3(1.0, 0.08, 0.65);
          float officeAccent = mod(officeLevel, 3.0);
          vec3 officeBarRgb = officeAccent < 0.5 ? officeViolet
            : officeAccent < 1.5 ? officeMagenta : officeCyan;
          float officeUpper = smoothstep(0.90, 1.15, officeUv.y);
          totalEmissiveRadiance += officeWall * officeUpper * uSourceOfficeNight *
            (1.18 * officeBar * officeBarRgb + 1.36 * officeRail * officeCyan);
        #endif`);
  };
  // Uses only standard UVs, view-space normal, and shared uSourceOfficeNight uniform.
  material.userData.renderPageBatchable=true;
}

export function createFacadeHalos(){
  const strength={value:0};
  const officeNight={value:0};
  const sourceWindows=new WeakSet();
  let requestedStrength=0, bloomScale=1;
  function syncStrength(){
    strength.value=requestedStrength*bloomScale;
    material.visible=strength.value>0;
  }
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,fog:true,toneMapped:false,
    uniforms:{...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),strength},
    vertexShader:`
      #include <fog_pars_vertex>
      varying vec2 haloUV;
      varying vec3 haloColor;
      void main(){
        haloUV=uv*2.0-1.0;
        haloColor=instanceColor;
        vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(position,1.0);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader:`
      #include <fog_pars_fragment>
      varying vec2 haloUV;
      varying vec3 haloColor;
      uniform float strength;
      void main(){
        vec2 falloff=1.0-smoothstep(vec2(0.08),vec2(1.0),abs(haloUV));
        float alpha=falloff.x*falloff.y*strength;
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            alpha*=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
          #else
            alpha*=1.0-smoothstep(fogNear,fogFar,vFogDepth);
          #endif
        #endif
        gl_FragColor=vec4(haloColor,alpha);
        #include <colorspace_fragment>
      }`,
  });
  material.visible=false;
  material.userData.worldShared=true;
  return {
    add(group,anchors){
      group.traverse(({material})=>{
        for(const finish of Array.isArray(material)?material:[material]){
          if(finish?.userData?.bloomRole!=='window'||!finish.emissiveMap||sourceWindows.has(finish))continue;
          sourceWindows.add(finish);
          configureSharpFacadeTexture(finish.map);
          configureSharpFacadeTexture(finish.emissiveMap);
          applySourceWindowLook(finish,officeNight);
          finish.needsUpdate=true;
        }
      });
      if(!anchors.length)return;
      const batch=new THREE.InstancedMesh(new THREE.PlaneGeometry(),material,anchors.length);
      batch.name='wuyi-facade-halos';
      batch.userData.decorativeVisual=true;
      batch.raycast=()=>{};
      batch.renderOrder=2;
      const transform=new THREE.Object3D(),color=new THREE.Color();
      for(const [i,{x,y,z,yaw,width,height,tint}] of anchors.entries()){
        transform.position.set(x,y,z);
        transform.rotation.y=yaw;
        transform.scale.set(width*1.14,height*1.22,1);
        transform.updateMatrix();
        batch.setMatrixAt(i,transform.matrix);
        batch.setColorAt(i,color.setHex(tint));
      }
      batch.computeBoundingSphere();
      group.add(batch);
    },
    setStrength(value){
      requestedStrength=value;
      officeNight.value=THREE.MathUtils.clamp(value/.34,0,1);
      syncStrength();
    },
    setScreenBloom(enabled){bloomScale=enabled?.36:1;syncStrength();},
    dispose(){material.dispose();},
  };
}

const FACADE_SURFACE_STRIDE=16384;
const referenceFallback=[[162,153,140],[95,126,143],[119,123,122],[123,115,106]];
// Precomputed modal RGB table identical to facadeAtlasPixels({separateRoles:true}).references
// so boot never renders 110k procedural pixels just to read 24 fallback reference triplets.
export const DEFAULT_FACADE_FALLBACK_REFERENCES=Object.freeze([
  [[211,211,199],[79,124,140],[167,178,171],null],
  [[211,211,199],[79,124,140],[167,178,171],null],
  [null,null,null,[203,207,199]],
  [[220,212,189],[79,124,140],[174,181,173],null],
  [[220,212,189],[79,124,140],[174,181,173],null],
  [null,null,null,[203,207,199]],
  [[222,206,175],[79,124,140],[196,192,170],null],
  [[222,206,175],[79,124,140],[196,192,170],null],
  [null,null,null,[203,207,199]],
  [[208,199,174],[67,118,134],[133,145,141],null],
  [[218,213,194],[88,134,146],null,null],
  [null,null,null,[203,207,199]],
  [null,[76,124,139],[143,159,156],null],
  [null,[90,148,168],[182,202,201],null],
  [null,null,null,[203,207,199]],
  [[230,225,205],[79,124,140],[183,192,183],null],
  [[230,225,205],[79,124,140],[183,192,183],null],
  [null,null,null,[203,207,199]],
  [[205,215,211],[89,137,148],[175,190,187],null],
  [[205,215,211],[89,137,148],[175,190,187],null],
  [null,null,null,[203,207,199]],
  [[217,216,201],null,[169,174,166],null],
  [[217,216,201],null,[169,174,166],null],
  [null,null,null,[203,207,199]],
]);

function createFacadeReferences(references,fallback){
  const fb=typeof fallback==='function'?null:fallback;
  const minTiles=fb?fb.length:DEFAULT_FACADE_FALLBACK_REFERENCES.length;
  const tiles=Math.max(references?.length??0,minTiles), data=new Uint8Array(tiles*16);
  let resolvedFb=fb;
  for(let tile=0;tile<tiles;tile++)for(let role=0;role<4;role++){
    let rgb=facadeReferenceColour(references,tile,role);
    if(!rgb){
      resolvedFb??=(typeof fallback==='function'?fallback():DEFAULT_FACADE_FALLBACK_REFERENCES);
      rgb=(resolvedFb?.length?facadeReferenceColour(resolvedFb,tile%resolvedFb.length,role):null)??referenceFallback[role];
    }
    data.set([...rgb,255],tile*16+role*4);
  }
  const texture=new THREE.DataTexture(data,4,tiles);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.needsUpdate=true;
  return texture;
}

const facadeSurfaceGLSL=`
uniform sampler2D cityFacadeReferences;

float cityWindowBox(vec2 p, vec2 lo, vec2 hi, vec2 aa) {
  vec2 mask = smoothstep(lo-aa, lo+aa, p) * (1.0-smoothstep(hi-aa, hi+aa, p));
  return mask.x * mask.y;
}
vec3 cityRolePigment(vec4 tap, vec3 centre) {
  return mix(centre, tap.rgb / max(0.001,tap.a), step(0.51,tap.a));
}
vec4 cityFilteredFacadeRole(float role, vec2 uv, vec2 dx, vec2 dy, float quantization) {
  vec4 c = textureGrad(cityRoleLayers, vec3(uv,role), dx,dy);
  if (c.a < 0.01) return c;
  vec3 mid = c.rgb/c.a;
  vec2 pixel = 1.0/vec2(textureSize(cityRoleLayers,0).xy);
  vec3 a = cityRolePigment(textureGrad(cityRoleLayers,vec3(uv+vec2(pixel.x,0),role),dx,dy),mid);
  vec3 b = cityRolePigment(textureGrad(cityRoleLayers,vec3(uv-vec2(pixel.x,0),role),dx,dy),mid);
  vec3 d = cityRolePigment(textureGrad(cityRoleLayers,vec3(uv+vec2(0,pixel.y),role),dx,dy),mid);
  vec3 e = cityRolePigment(textureGrad(cityRoleLayers,vec3(uv-vec2(0,pixel.y),role),dx,dy),mid);
  vec3 low = max(min(a,b),min(d,e)), high = min(max(a,b),max(d,e));
  vec3 median = clamp(mid,min(low,high),max(low,high));
  // Quantize lightness in a perceptual domain without shifting material hues.
  float luma = max(0.001,dot(median,vec3(0.2126,0.7152,0.0722)));
  float level = floor(sqrt(luma)*20.0+0.5)/20.0;
  return vec4(median * mix(1.0,level*level/luma,quantization)*c.a,c.a);
}
float cityLitRoom(vec2 pane,vec2 slope,float seedDepth,float seedCurtain) {
  float back = mix(0.8,2.8,seedDepth);
  // Intersect a room ray with the rear wall, ceiling and floor; all distances in metres.
  float ceiling = (1.14-pane.y*1.14)/max(0.001,slope.y);
  float floorHit = (0.34+pane.y*1.14)/max(0.001,-slope.y);
  float hit = min(back,min(ceiling,floorHit));
  float surface = hit == back ? 0.83 : (ceiling < floorHit ? 1.12 : 0.59);
  vec2 room = pane + slope*hit*vec2(0.34,0.66);
  float shade = 1.0 - 0.22*smoothstep(0.18,0.82,abs(room.x-0.5));
  float curtain = smoothstep(mix(0.42,0.94,seedCurtain),mix(0.48,1.0,seedCurtain),pane.y);
  return mix(surface*shade,0.48,curtain);
}
`;

export function configureSharpFacadeTexture(texture,{maxAnisotropy=8,pixelArt=false}={}){
  if(!texture||typeof texture!=='object')return texture;
  const anisotropy=Number.isFinite(maxAnisotropy)?Math.min(8,Math.max(4,maxAnisotropy)):8;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=pixelArt?THREE.NearestFilter:THREE.LinearFilter;
  texture.generateMipmaps=true;
  texture.anisotropy=anisotropy;
  texture.needsUpdate=true;
  return texture;
}

export function useFacadeAtlas(material,{layers,palette,rows=FACADE_ATLAS.rows,emissiveMap=null,nightGlow=0.0,enhancedFacades=false,colorStrength=1.0,nightStrength=1.0,commercialNightBoost=0,skyUniforms=null,facadeOrigin={value:new THREE.Vector2()},contactLook=null,visualQuality={value:FACADE_VISUAL_QUALITY.medium},referencePalette=null,maxAnisotropy=8}){
  configureSharpFacadeTexture(material?.map,{maxAnisotropy,pixelArt:false});
  configureSharpFacadeTexture(layers,{maxAnisotropy,pixelArt:true});
  configureSharpFacadeTexture(emissiveMap,{maxAnisotropy,pixelArt:true});
  const {columns,tileSize,padding,innerSize}=FACADE_ATLAS,cityAtlasRows={value:rows};
  const cityEmissiveMap={value:emissiveMap??null};
  const cityNightGlow={value:Number.isFinite(nightGlow)?Math.max(0,Math.min(1,nightGlow)):0.0};
  const cityFacadeColorStrength={value:Number.isFinite(colorStrength)?Math.max(0,Math.min(1,colorStrength)):1.0};
  const cityFacadeNightStrength={value:Number.isFinite(nightStrength)?Math.max(0,Math.min(2,nightStrength)):1.0};
  const cityCommercialNightBoost={value:THREE.MathUtils.clamp(commercialNightBoost,0,1)};
  const hasEmissiveMap=Boolean(cityEmissiveMap.value);
  const enhanced=Boolean(enhancedFacades);
  const glassSky=enhanced&&skyUniforms;
  const surfaceVarying=referencePalette?'flat varying float vFacadeSurfaceMode;\n':'';
  material.onBeforeCompile=shader=>{
    shader.uniforms??={};shader.uniforms.cityRoleLayers={value:layers};shader.uniforms.cityRolePalette=palette.uniform;shader.uniforms.cityAtlasRows=cityAtlasRows;
    shader.uniforms.cityEmissiveMap=cityEmissiveMap;shader.uniforms.cityNightGlow=cityNightGlow;
    if(referencePalette)shader.uniforms.cityFacadeReferences=referencePalette;
    if(enhanced){
      shader.uniforms.uFacadeVisualQuality=visualQuality;
      shader.uniforms.cityFacadeColorStrength=cityFacadeColorStrength;
      shader.uniforms.cityFacadeNightStrength=cityFacadeNightStrength;
      shader.uniforms.cityCommercialNightBoost=cityCommercialNightBoost;
      shader.uniforms.citySwatchLut={value:getFacadeSwatchLut()};
    }
    const varyings='varying vec3 vCityWall; varying vec3 vCityGlass; varying vec3 vCityFrame; varying vec3 vCityRoof; varying float vCityPalette;\n';
    const enhancedVaryings=enhanced?'flat varying highp uvec2 vCityFacadeMeta; flat varying float vCityFacadeWall; flat varying highp uint vCityOfficeMarker;\n':'';
    shader.vertexShader='attribute float facadeTile; attribute float facadeBays; attribute float facadePalette; attribute float surfaceRole; varying float vFacadeTile; varying float vFacadeBays; uniform sampler2D cityRolePalette;\n'+varyings+enhancedVaryings+surfaceVarying+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      vFacadeTile = facadeTile; vFacadeBays = facadeBays; vCityPalette = facadePalette;${referencePalette?`
      vFacadeSurfaceMode = floor(facadeTile / ${FACADE_SURFACE_STRIDE}.0);
      vFacadeTile -= vFacadeSurfaceMode * ${FACADE_SURFACE_STRIDE}.0;`:''}
      int cityZone = int(mod(floor(${referencePalette?'vFacadeTile':'facadeTile'} + 0.5), 3.0));
      if (cityZone == 2 && surfaceRole != 1.0) cityZone = 3;
      int cityPaletteIndex = int(facadePalette + 0.5);
      int cityPaletteX = (cityPaletteIndex % ${BUILDING_PALETTE_STYLES_PER_ROW}) * 16 + cityZone * 4;
      int cityPaletteY = cityPaletteIndex / ${BUILDING_PALETTE_STYLES_PER_ROW};
      vCityWall = vec3(1.0); vCityGlass = vec3(1.0); vCityFrame = vec3(1.0); vCityRoof = vec3(1.0);
      if (cityPaletteIndex != 0) {
        vCityWall = texelFetch(cityRolePalette, ivec2(cityPaletteX, cityPaletteY), 0).rgb;
        vCityGlass = texelFetch(cityRolePalette, ivec2(cityPaletteX + 1, cityPaletteY), 0).rgb;
        vCityFrame = texelFetch(cityRolePalette, ivec2(cityPaletteX + 2, cityPaletteY), 0).rgb;
        vCityRoof = texelFetch(cityRolePalette, ivec2(cityPaletteX + 3, cityPaletteY), 0).rgb;
      }`);
    if(enhanced){
      shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',`#include <color_vertex>
      vCityFacadeMeta = uvec2(0u);
      vCityFacadeWall = 0.0;
      vCityOfficeMarker = 0u;
      #if defined( USE_COLOR )
      if (color.b <= -513.0 && color.b >= -16776704.0 && color.b == floor(color.b) && color.g >= 0.0 && color.g <= 16777215.0 && color.g == floor(color.g)) {
        uint cityPacked = uint(-color.b) - 1u;
        uint cityTopFloors = cityPacked >> 9u;
        if (cityTopFloors >= 1u && cityTopFloors <= 32766u) {
          vColor.rgb = vec3(color.r);
          uint citySeed = uint(color.g);
          vCityFacadeMeta = uvec2(citySeed, cityPacked);
          vCityFacadeWall = 1.0;
          uint cityNightClass = (cityPacked >> 6u) & 7u;
          if (surfaceRole == ${SURFACE.WALL}.0 && (cityPacked & 15u) != 0u && ${officeClassGlsl('cityNightClass')} && color.r <= -1.0 && color.r >= -16777216.0 && color.r == floor(color.r)) {
            vCityOfficeMarker = uint(-color.r);
            vColor.rgb = vec3(1.0);
          }
        }
      } else if (surfaceRole == ${SURFACE.ROOF}.0 && (color.g == -1.0 || color.g == -2.0)) {
        vCityFacadeWall = color.g;
        vColor.rgb = vec3(color.r);
        if (color.b <= -10.0 && color.b >= -15.0) vCityFacadeMeta.y = uint(-color.b);
      }
      #endif`);
    }
    const emissiveHeader=hasEmissiveMap?'uniform sampler2D cityEmissiveMap; uniform float cityNightGlow;\n':'uniform float cityNightGlow;\n';
    const enhancedHeader=enhanced?`uniform float cityFacadeColorStrength; uniform float cityFacadeNightStrength; uniform float cityCommercialNightBoost;
uniform float uFacadeVisualQuality;
uniform sampler2D citySwatchLut;
vec3 citySwatch_wall(uint swatch) { return texelFetch(citySwatchLut, ivec2(min(int(swatch), ${FACADE_SWATCH_MAX_INDEX}), 0), 0).rgb; }
vec3 citySwatch_glass(uint swatch) { return texelFetch(citySwatchLut, ivec2(min(int(swatch), ${FACADE_SWATCH_MAX_INDEX}), 1), 0).rgb; }
vec3 citySwatch_frame(uint swatch) { return texelFetch(citySwatchLut, ivec2(min(int(swatch), ${FACADE_SWATCH_MAX_INDEX}), 2), 0).rgb; }
float cityFacadeSeam(float phase, float width) {
  return 1.0 - smoothstep(0.0, width, abs(fract(phase + 0.5) - 0.5));
}
float cityDistrictWallRelief(uint swatch, vec2 uv, vec2 fw) {
  vec2 frequency = vec2(0.0, 1.0);
  float seam;
  if (swatch <= 11u) {
    frequency = vec2(4.0, 12.0);
    float course = uv.y * frequency.y;
    float brick = uv.x * frequency.x + 0.5 * mod(floor(course), 2.0);
    seam = max(cityFacadeSeam(brick, 0.09), cityFacadeSeam(course, 0.14));
  } else if (swatch == 12u) {
    frequency = vec2(2.0, 0.0);
    seam = cityFacadeSeam(uv.x * 2.0 - 0.5, 0.10);
  } else if (swatch == 13u) {
    frequency.y = 3.0;
    seam = cityFacadeSeam(uv.y * 3.0, 0.12);
  } else if (swatch == 14u) {
    float y = fract(uv.y);
    seam = max(cityFacadeSeam(y - 0.12, 0.06), cityFacadeSeam(y - 0.86, 0.06));
  } else {
    frequency = vec2(8.0, 0.0);
    seam = cityFacadeSeam(uv.x * 8.0, 0.23);
  }
  return seam * (1.0 - ${rampGlsl('fade','max(fw.x * frequency.x, fw.y * frequency.y)')});
}
highp uint cityWindowHashBits(highp uint seed, highp int bay, highp int floorIdx, highp uint salt) {
  highp uint x = seed ^ (uint(bay) * ${FACADE_HASH.bay}u) ^ (uint(floorIdx) * ${FACADE_HASH.floor}u) ^ salt;
  x ^= x >> 16u;
  x *= ${FACADE_HASH.mix1}u;
  x ^= x >> 15u;
  x *= ${FACADE_HASH.mix2}u;
  x ^= x >> 16u;
  return x;
}
highp float cityWindowHash(highp uint seed, highp int bay, highp int floorIdx, highp uint salt) {
  return float(cityWindowHashBits(seed, bay, floorIdx, salt) >> 8u) * uintBitsToFloat(0x33800000u); // Exact float32 2^-24.
}
float cityVisualBand(float x, float from, float to, float fw) {
  return smoothstep(-1.0, 1.0, (x - from) / fw) * (1.0 - smoothstep(-1.0, 1.0, (x - to) / fw));
}
vec3 citySignColor(highp uint wallSeed, bool emission) {
  const vec3 colors[${FACADE_SIGN_COLORS.length}] = vec3[](${signPaletteGlsl});
  const vec3 neon[${FACADE_SIGN_EMISSION.length}] = vec3[](${signEmissionGlsl});
  int slot = int(cityWindowHash(wallSeed, 0, 0, ${FACADE_WINDOW_SALTS.sign}u) * ${FACADE_SIGN_COLORS.length}.0);
  return emission ? neon[slot] : colors[slot];
}\n`:'';
    shader.fragmentShader='varying float vFacadeTile; varying float vFacadeBays; uniform highp sampler2DArray cityRoleLayers; uniform float cityAtlasRows;\n'+emissiveHeader+varyings+enhancedVaryings+surfaceVarying+enhancedHeader+(referencePalette?facadeSurfaceGLSL:'')+shader.fragmentShader;
    if(glassSky){
      Object.assign(shader.uniforms,skyUniforms,{uFacadeOrigin:facadeOrigin});
      shader.vertexShader=shader.vertexShader
        .replace('#include <common>',`#include <common>
          uniform vec2 uFacadeOrigin;
          varying vec3 vFacadeWorld;
        `)
        .replace('#include <project_vertex>',`#include <project_vertex>
          // mvPosition already includes batching and instancing, where used.
          vFacadeWorld = mvPosition.xyz * mat3(viewMatrix) + cameraPosition;
          vFacadeWorld.xz += uFacadeOrigin;
        `);
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
        varying vec3 vFacadeWorld;
        uniform vec3 uFacadeSkyTop, uFacadeSkyHorizon, uFacadeSkyBottom, uFacadeSunColor, uCitySunDirection;
        uniform float uFacadeSunset, uCityNight;
        ${cityMicroReliefGLSL}
      `);
    }
    if(enhanced){
      shader.fragmentShader='#define CITY_FACADE_VOXEL_MASK 1\n'+shader.fragmentShader;
    }
    const mapChunk=THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )','cityFacadeColour');
    if(!enhanced){
      const sample=layer=>`textureGrad(cityRoleLayers, vec3(cityFacadeUv, ${layer}.0), cityFacadeDx, cityFacadeDy)`;
      const roleSample=`(${sample(0)} * vec4(vCityWall, 1.0) + ${sample(1)} * vec4(vCityGlass, 1.0) + ${sample(2)} * vec4(vCityFrame, 1.0) + ${sample(3)} * vec4(vCityRoof, 1.0))`;
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec2 cityTile = vec2(mod(floor(vFacadeTile + 0.5), ${columns}.0), floor((vFacadeTile + 0.5) / ${columns}.0));
      vec2 cityRepeatUv = fract(vMapUv);
      if (vFacadeBays >= 0.0 && (vMapUv.x < 0.0 || vMapUv.x > vFacadeBays)) cityRepeatUv.x = 0.0;
      vec2 cityFacadeUv = (cityTile * ${tileSize}.0 + vec2(${padding}.0) + cityRepeatUv * ${innerSize}.0) / vec2(${columns*tileSize}.0, cityAtlasRows * ${tileSize}.0);
      vec2 cityFacadeDx = dFdx(vMapUv) * vec2(${innerSize/(columns*tileSize)},${innerSize}.0 / (cityAtlasRows * ${tileSize}.0));
      vec2 cityFacadeDy = dFdy(vMapUv) * vec2(${innerSize/(columns*tileSize)},${innerSize}.0 / (cityAtlasRows * ${tileSize}.0));
      vec4 cityFacadeColour;
      if (vCityPalette < 0.5) cityFacadeColour = textureGrad(map, cityFacadeUv, cityFacadeDx, cityFacadeDy);
      else cityFacadeColour = ${roleSample};
      ${mapChunk}`);
      if(hasEmissiveMap){
        shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      if (cityNightGlow > 0.0) {
        totalEmissiveRadiance += textureGrad(cityEmissiveMap, cityFacadeUv, cityFacadeDx, cityFacadeDy).rgb * cityNightGlow;
      }`);
      }
    }else{
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec2 cityUvDx = dFdx(vMapUv);
      vec2 cityUvDy = dFdy(vMapUv);
      // UV filter width, reusing the derivatives needed by textureGrad.
      vec2 cityFw = max(abs(cityUvDx) + abs(cityUvDy), vec2(1e-5));
      vec2 cityAtlasScale = vec2(${innerSize}.0 / ${columns*tileSize}.0, ${innerSize}.0 / (cityAtlasRows * ${tileSize}.0));
      vec2 cityFacadeDx = cityUvDx * cityAtlasScale;
      vec2 cityFacadeDy = cityUvDy * cityAtlasScale;
      vec2 cityTile = vec2(mod(floor(vFacadeTile + 0.5), ${columns}.0), floor((vFacadeTile + 0.5) / ${columns}.0));
      vec2 cityRepeatUv = fract(vMapUv);
      if (vFacadeBays >= 0.0 && (vMapUv.x < 0.0 || vMapUv.x > vFacadeBays)) cityRepeatUv.x = 0.0;
      if (vCityFacadeWall < -1.5) {
        cityRepeatUv = vec2(3.0 / 64.0);
        cityFacadeDx = vec2(0.0);
        cityFacadeDy = vec2(0.0);
      }
      vec2 cityFacadeUv = (cityTile * ${tileSize}.0 + vec2(${padding}.0) + cityRepeatUv * ${innerSize}.0) / vec2(${columns*tileSize}.0, cityAtlasRows * ${tileSize}.0);
      bool cityProcedural = ${referencePalette?'vFacadeSurfaceMode == 1.0':'false'};
      bool cityFiltered = ${referencePalette?'vFacadeSurfaceMode == 2.0':'false'};
      float cityNearWall = 1.0 - smoothstep(4.0,18.0,length(vViewPosition));
      vec4 cityWallSample, cityGlassSample, cityFrameSample, cityRoofSample;
      ${referencePalette?`vec2 citySlope = vec2(0.0);
      vec2 cityPane = vec2(0.0);
      // Derive metres per bay and floor before diverging by surface mode.
      vec2 cityWindowAA = clamp(fwidth(vMapUv)*0.55,vec2(0.001),vec2(0.22));
      vec3 cityPositionDxM = dFdx(-vViewPosition), cityPositionDyM = dFdy(-vViewPosition);
      float cityUvDet = cityUvDx.x*cityUvDy.y-cityUvDx.y*cityUvDy.x;
      if (cityProcedural) {
        int cityReferenceTile = clamp(int(floor(vFacadeTile+0.5)),0,textureSize(cityFacadeReferences,0).y-1);
        bool cityRoofReference = cityReferenceTile % 3 == 2;
        uint cityProcClass = (vCityFacadeMeta.y >> 6u) & 7u;
        uint cityProcFlags = (vCityFacadeMeta.y >> 4u) & 3u;
        uint cityProcTopFloors = vCityFacadeMeta.y >> 9u;
        int cityProcTileZone = int(mod(floor(vFacadeTile + 0.5), 3.0));
        bool cityProcHasGround = (cityProcFlags & 1u) != 0u;
        bool cityProcUnsplit = (cityProcFlags & 2u) != 0u;
        bool cityProcIsGround = cityProcUnsplit ? (cityProcHasGround && vMapUv.y >= 0.0 && vMapUv.y < 1.0) : (cityProcTileZone == 0);
        bool cityProcIsPodium2 = cityProcHasGround && (cityProcUnsplit
          ? (vMapUv.y >= 1.0 && vMapUv.y < 2.0 && cityProcTopFloors >= 3u)
          : (!cityProcUnsplit && cityProcTileZone == 1 && vMapUv.y >= 0.0 && vMapUv.y < 1.0 && cityProcTopFloors >= 2u));
        bool cityProcComm = cityProcClass == ${nightClass.COMMERCIAL}u || cityProcClass == ${nightClass.COMMERCIAL_OFFICE}u || cityProcClass == ${nightClass.WUYI_SKYLINE}u;
        bool cityProcCurtain = cityProcComm || cityProcClass == ${nightClass.OFFICE}u || cityProcClass == ${nightClass.CIVIC}u;
        bool cityHasWindows = vCityFacadeWall > 0.5 && cityProcClass != ${nightClass.SHELTER}u
          && ((vFacadeBays > 0.0 && vMapUv.x >= 0.0 && vMapUv.x < vFacadeBays)
            || (vFacadeBays < -0.5 && cityProcUnsplit));
        vec2 cityFloorCell = fract(vMapUv);
        vec2 aa = cityWindowAA;
        vec2 paneLo = vec2(0.16,0.28), paneHi = vec2(0.84,0.85);
        vec2 frameLo = vec2(0.125,0.22), frameHi = vec2(0.875,0.886);
        if (cityProcComm && cityProcIsGround) {
          paneLo = vec2(0.08,0.10); paneHi = vec2(0.92,0.80);
          frameLo = vec2(0.05,0.06); frameHi = vec2(0.95,0.84);
        } else if (cityProcComm && cityProcIsPodium2) {
          paneLo = vec2(0.10,0.16); paneHi = vec2(0.90,0.86);
          frameLo = vec2(0.07,0.12); frameHi = vec2(0.93,0.90);
        } else if (cityProcCurtain) {
          paneLo = vec2(0.10,0.22); paneHi = vec2(0.90,0.86);
          frameLo = vec2(0.07,0.18); frameHi = vec2(0.93,0.895);
        }
        float windowFade = cityHasWindows ? 1.0-smoothstep(0.25,0.75,max(cityFw.x,cityFw.y)) : 0.0;
        float glass = windowFade*cityWindowBox(cityFloorCell,paneLo,paneHi,aa);
        float frame = windowFade*cityWindowBox(cityFloorCell,frameLo,frameHi,aa);
        if (cityProcCurtain && !cityProcIsGround) {
          float mullion = windowFade * cityWindowBox(cityFloorCell, vec2(0.485, paneLo.y), vec2(0.515, paneHi.y), aa);
          glass *= 1.0 - 0.85 * mullion;
          frame = max(frame, mullion);
        }
        float sill = windowFade*cityWindowBox(cityFloorCell,vec2(frameLo.x-0.02,frameLo.y-0.02),vec2(frameHi.x+0.02,frameLo.y+0.025),aa);
        frame = max(frame,sill);
        vec2 recess = vec2(0.0);
        if (cityHasWindows && abs(cityUvDet)>1e-10) {
          vec3 perBay = (cityPositionDxM*cityUvDy.y-cityPositionDyM*cityUvDx.y)/cityUvDet;
          vec3 perFloor = (cityPositionDyM*cityUvDx.x-cityPositionDxM*cityUvDy.x)/cityUvDet;
          vec3 axisX = normalize(perBay), axisY = normalize(perFloor);
          vec3 view = normalize(vViewPosition);
          float faceOn = max(0.12,abs(dot(view,normalize(cross(axisX,axisY)))));
          citySlope = clamp(-vec2(dot(view,axisX),dot(view,axisY))/faceOn,vec2(-2.5),vec2(2.5));
          float distanceM = length(vViewPosition);
          float parallax = smoothstep(320.0,395.0,distanceM)*(1.0-smoothstep(810.0,900.0,distanceM));
          recess = citySlope*0.30*parallax / max(vec2(0.5),vec2(length(perBay),length(perFloor)));
        }
        vec2 recessedCell = cityFloorCell + recess;
        vec2 wallDistance = min(recessedCell-paneLo,paneHi-recessedCell);
        float reveal = smoothstep(-0.06,0.10,min(wallDistance.x,wallDistance.y));
        float glassAO = mix(0.46,1.0,reveal);
        cityPane = clamp((recessedCell-paneLo)/(paneHi-paneLo),0.0,1.0);
        float wall = cityRoofReference ? 0.0 : 1.0-max(glass,frame);
        float trim = max(0.0,frame-glass);
        cityWallSample = vec4(texelFetch(cityFacadeReferences,ivec2(0,cityReferenceTile),0).rgb*wall,wall);
        cityGlassSample = vec4(texelFetch(cityFacadeReferences,ivec2(1,cityReferenceTile),0).rgb*glass*glassAO,glass);
        cityFrameSample = vec4(texelFetch(cityFacadeReferences,ivec2(2,cityReferenceTile),0).rgb*trim*(1.0+0.14*sill),trim);
        float cap = cityRoofReference ? 1.0 : 0.0;
        cityRoofSample = vec4(texelFetch(cityFacadeReferences,ivec2(3,cityReferenceTile),0).rgb*cap,cap);
      } else if (cityFiltered) {
        cityWallSample = cityFilteredFacadeRole(0.0, cityFacadeUv, cityFacadeDx, cityFacadeDy, mix(0.8,0.12,cityNearWall));
        cityGlassSample = cityFilteredFacadeRole(1.0, cityFacadeUv, cityFacadeDx, cityFacadeDy, 0.8);
        cityFrameSample = cityFilteredFacadeRole(2.0, cityFacadeUv, cityFacadeDx, cityFacadeDy, 0.8);
        cityRoofSample = cityFilteredFacadeRole(3.0, cityFacadeUv, cityFacadeDx, cityFacadeDy, 0.8);
      } else `:''}{
        cityWallSample = textureGrad(cityRoleLayers, vec3(cityFacadeUv, 0.0), cityFacadeDx, cityFacadeDy);
        cityGlassSample = textureGrad(cityRoleLayers, vec3(cityFacadeUv, 1.0), cityFacadeDx, cityFacadeDy);
        cityFrameSample = textureGrad(cityRoleLayers, vec3(cityFacadeUv, 2.0), cityFacadeDx, cityFacadeDy);
        cityRoofSample = textureGrad(cityRoleLayers, vec3(cityFacadeUv, 3.0), cityFacadeDx, cityFacadeDy);
      }
      // Interpolate only magnified wall pigment. Preserve nearest role coverage
      // at glazing and trim boundaries, and leave minification to the mip chain.
      vec2 cityLayerSize = vec2(textureSize(cityRoleLayers,0).xy);
      if (!cityProcedural && cityNearWall > 0.0 && cityWallSample.a > 0.01 && vCityFacadeWall > 0.5) {
        vec2 p = cityFacadeUv * cityLayerSize - 0.5;
        ivec3 i = ivec3(floor(p),0);
        vec2 f = fract(p);
        vec4 pigment = mix(
          mix(texelFetch(cityRoleLayers,i,0),texelFetch(cityRoleLayers,i+ivec3(1,0,0),0),f.x),
          mix(texelFetch(cityRoleLayers,i+ivec3(0,1,0),0),texelFetch(cityRoleLayers,i+ivec3(1,1,0),0),f.x),f.y);
        float footprint = max(length(cityFacadeDx*cityLayerSize),length(cityFacadeDy*cityLayerSize));
        float weight = cityNearWall * (1.0-smoothstep(0.4,1.0,footprint));
        cityWallSample.rgb = mix(cityWallSample.rgb,pigment.rgb*cityWallSample.a/max(pigment.a,0.001),weight);
      }
      float cityGlassCoverage = cityGlassSample.a;
      float cityVoxelGridMask = vCityFacadeWall > 0.5
        ? (1.0 - smoothstep(0.05, 0.35, cityGlassCoverage)) * (cityFiltered ? 0.12 : 1.0)
        : 0.25;
      uint cityVisual = uint(floor(fract(vFacadeTile) * ${FACADE_VISUAL_TILE_SCALE}.0 + 0.5));
      ${glassSky?`vec3 cityRoomView = citySafeDirection(vViewPosition);
      #ifdef FLAT_SHADED
        vec3 cityRoomNormal = citySafeDirection(cross(dFdx(-vViewPosition), dFdy(-vViewPosition)));
      #else
        vec3 cityRoomNormal = citySafeDirection(vNormal);
      #endif
      vec2 cityRoomRay = vec2(0.0);
      if (uFacadeVisualQuality > 1.5) {
        vec3 cityPositionDx = dFdx(-vViewPosition);
        vec3 cityPositionDy = dFdy(-vViewPosition);
        vec3 cityTangent = citySafeDirection(cityPositionDx * cityUvDy.y - cityPositionDy * cityUvDx.y);
        vec3 cityUp = citySafeDirection(cityPositionDy * cityUvDx.x - cityPositionDx * cityUvDy.x);
        float cityOrientation = sign(cityUvDx.x * cityUvDy.y - cityUvDx.y * cityUvDy.x);
        cityRoomRay = cityOrientation * vec2(dot(cityTangent, cityRoomView), dot(cityUp, cityRoomView));
      }`:''}
      // Commercial-v2 pairs recessed ground arches with carved upper stonework.
      bool cityArcadeGround = abs(vFacadeTile - 42.0) < 0.5;
      bool cityArcadeUpper = abs(vFacadeTile - 43.0) < 0.5;
      float cityArcadeUpperPane = smoothstep(0.65, 0.95, cityGlassCoverage)
        * (1.0 - smoothstep(0.05, 0.24, cityFrameSample.a + cityWallSample.a));
      uint citySwatch = vCityFacadeMeta.y & 15u;
      uint cityFlags = (vCityFacadeMeta.y >> 4u) & 3u;
      uint cityNightClass = (vCityFacadeMeta.y >> 6u) & 7u;
      bool citySkyline = cityNightClass == ${nightClass.WUYI_SKYLINE}u;
      uint cityTopFloors = vCityFacadeMeta.y >> 9u;
      int cityTileZone = int(mod(floor(vFacadeTile + 0.5), 3.0));
      bool cityHasGround = (cityFlags & 1u) != 0u;
      bool cityUnsplit = (cityFlags & 2u) != 0u;
      bool citySplitUpper = !cityUnsplit && cityTileZone == 1;
      bool cityIsGround = cityUnsplit ? (cityHasGround && vMapUv.y >= 0.0 && vMapUv.y < 1.0) : (cityTileZone == 0);
      bool cityIsPodiumUpper = cityHasGround && (cityUnsplit
        ? (vMapUv.y >= 1.0 && vMapUv.y < 2.0 && cityTopFloors >= 3u)
        : (citySplitUpper && vMapUv.y >= 0.0 && vMapUv.y < 1.0 && cityTopFloors >= 2u));
      bool cityCommercialClass = citySkyline || cityNightClass == ${nightClass.COMMERCIAL}u || cityNightClass == ${nightClass.COMMERCIAL_OFFICE}u;
      bool cityCurtainClass = cityCommercialClass || cityNightClass == ${nightClass.OFFICE}u || cityNightClass == ${nightClass.CIVIC}u;
      bool cityNearTop = cityUnsplit || citySplitUpper || (cityTileZone == 0 && cityTopFloors == 1u);
      bool cityWindowAllowed = (vFacadeBays > 0.0 && vMapUv.x >= 0.0 && vMapUv.x < vFacadeBays) || (vFacadeBays < -0.5 && cityUnsplit);
      bool cityShop = vCityFacadeWall > 0.5 && citySwatch > 0u && cityWindowAllowed && cityIsGround && cityCommercialClass;
      bool cityPodiumShop = vCityFacadeWall > 0.5 && citySwatch > 0u && cityWindowAllowed && cityIsPodiumUpper && cityCommercialClass;
      float cityDetailFade = 1.0 - ${rampGlsl('fade','max(cityFw.x, cityFw.y)')};
      float cityFy = fract(vMapUv.y);
      float cityTopLimit = float(max(cityTopFloors, 1u));
      float cityFascia = cityShop ? ${bandGlsl('fascia','cityFy')} : 0.0;
      vec3 citySignRgb = cityShop ? citySignColor(vCityFacadeMeta.x, false) : vec3(0.0);
      vec4 cityFacadeColour;
      if (vCityFacadeWall > 0.5) {
        if (citySwatch == 0u) {
          if (vCityPalette < 0.5${referencePalette?' && !cityProcedural && !cityFiltered':''}) cityFacadeColour = textureGrad(map, cityFacadeUv, cityFacadeDx, cityFacadeDy);
          else cityFacadeColour = cityWallSample * vec4(vCityWall, 1.0) + cityGlassSample * vec4(vCityGlass, 1.0) + cityFrameSample * vec4(vCityFrame, 1.0) + cityRoofSample * vec4(vCityRoof, 1.0);
        } else {
          float cityTrim = 1.0;
          if (cityIsGround) {
            float cityPlinth = mix(0.72, 1.0, smoothstep(0.10, 0.13, cityFy));
            float cityBelt = mix(1.0, 0.85, smoothstep(0.92, 0.96, cityFy));
            cityTrim *= mix(1.0, cityPlinth * cityBelt, cityDetailFade);
          }
          float cityCourse = cityFacadeSeam(cityFy - 0.035, 0.025);
          cityTrim *= 1.0 - 0.1 * cityCourse * (1.0 - smoothstep(0.025, 0.11, cityFw.y));
          if (cityCurtainClass && !cityIsGround) {
            float citySpandrel = ${bandGlsl('spandrelBelt','cityFy')};
            float cityMajorBand = mod(floor(vMapUv.y), 4.0) < 0.5 ? 1.0 : 0.45;
            cityTrim *= 1.0 - 0.075 * cityMajorBand * citySpandrel * cityDetailFade;
          }
          if (cityPodiumShop) {
            float cityPodiumCornice = ${bandGlsl('podiumBelt','cityFy')};
            cityTrim *= 1.0 - 0.11 * cityPodiumCornice * cityDetailFade;
          }
          if (cityNearTop) {
            float cityCornice = mix(1.0, 0.90, smoothstep(cityTopLimit - 0.18, cityTopLimit, vMapUv.y));
            cityTrim *= mix(1.0, cityCornice, cityDetailFade);
            if (cityVisual == ${FACADE_VISUAL_TRIM.sourceLedge}u) {
              float cityLedge = cityTopLimit - vMapUv.y;
              float cityBoard = cityVisualBand(cityLedge, 0.01, 0.085, cityFw.y);
              float cityLipShadow = cityVisualBand(cityLedge, 0.09, 0.15, cityFw.y);
              cityTrim *= 1.0 + cityDetailFade * (0.20 * cityBoard - 0.16 * cityLipShadow);
            }
          }
          vec3 cityWallMul = (vCityPalette < 0.5 ? vec3(1.0) : vCityWall) * mix(vec3(1.0), citySwatch_wall(citySwatch), cityFacadeColorStrength) * cityTrim;
          vec3 cityGlassMul = (vCityPalette < 0.5 ? vec3(1.0) : vCityGlass) * mix(vec3(1.0), citySwatch_glass(citySwatch), cityFacadeColorStrength);
          vec3 cityFrameMul = (vCityPalette < 0.5 ? vec3(1.0) : vCityFrame) * mix(vec3(1.0), citySwatch_frame(citySwatch), cityFacadeColorStrength) * cityTrim;
          if (citySkyline && !cityIsGround) {
            float citySlab = cityVisualBand(cityFy, 0.025, 0.16, cityFw.y);
            cityWallMul *= mix(1.06 + 0.18 * citySlab, 0.58, cityNightGlow);
            cityGlassMul *= mix(vec3(0.63, 0.82, 0.94), vec3(0.42, 0.61, 0.92), cityNightGlow);
          }
          if (citySwatch >= 10u) {
            float cityRelief = 0.06 * cityDistrictWallRelief(citySwatch, vMapUv, cityFw);
            cityWallMul *= 1.0 - cityRelief;
            if (citySwatch == 12u) {
              cityGlassMul *= 1.0 - cityRelief;
              cityFrameMul *= 1.0 - cityRelief;
            }
          }
          // A finer, distance-faded pixel grain restores scale to wide
          // plaster bays whose authored 64px tile reads as a smooth wash.
          vec2 cityGrainPixel = floor(vMapUv * vec2(96.0, 72.0));
          float cityGrain = mod(dot(cityGrainPixel, vec2(13.0, 7.0)), 17.0) / 16.0 - 0.5;
          float cityGrainFade = 1.0 - smoothstep(0.40, 0.95, max(cityFw.x * 96.0, cityFw.y * 72.0));
          if (!cityProcedural && !cityFiltered) cityWallMul *= 1.0 + mix(0.14,0.035,cityNearWall) * cityGrain * cityGrainFade;
          ${glassSky?`float cityWeathering = sin(dot(vFacadeWorld, vec3(0.19, 0.31, 0.13)))
            * sin(dot(vFacadeWorld, vec3(-0.11, 0.23, 0.18)));
          cityWallMul *= 1.0 + 0.035 * cityWeathering;
          cityWallMul *= 1.0 - 0.045 * cityDetailFade * cityFacadeSeam(cityFy - 0.075, 0.055);`:''}
          if (cityWindowAllowed) {
            float cityFrameCoverage = clamp(cityFrameSample.a, 0.0, 1.0);
            float cityLintel = cityFrameCoverage * ${bandGlsl('lintel','cityRepeatUv.y')};
            float citySill = cityFrameCoverage * ${bandGlsl('sill','cityRepeatUv.y')};
            cityWallMul *= 1.0 - cityDetailFade * (${coefficient('wallDepth',0)} * cityLintel + ${coefficient('wallDepth',1)} * citySill);
            cityFrameMul *= 1.0 - cityDetailFade * (${coefficient('frameDepth',0)} + ${coefficient('frameDepth',1)} * cityLintel - ${coefficient('frameDepth',2)} * citySill);
            if (citySwatch == 10u || citySwatch == 11u) {
              cityWallMul *= 1.0 - 0.12 * cityDetailFade * cityLintel;
              cityFrameMul *= 1.0 + cityDetailFade * (0.23 * citySill - 0.22 * cityLintel);
            }
            cityGlassMul *= mix(vec3(1.0), mix(${glslVec(detail.glassLow)}, ${glslVec(detail.glassHigh)}, ${rampGlsl('glassRamp','cityRepeatUv.y')}), cityDetailFade);
            if (cityVisual > 0u && cityVisual <= 4u) {
              int cityBay = int(floor(vMapUv.x));
              int cityFloor = int(floor(vMapUv.y)) + ((citySplitUpper && cityHasGround) ? 1 : 0);
              float cityRelief = 0.0;
              ${Object.values(FACADE_VISUAL_RECIPES).map(({id,axis,edge,width,inset,relief})=>`
              if (cityVisual == ${id}u) {
                float cityPanel = cityRepeatUv.${axis};
                float cityPanelAA = cityFw.${axis};
                float cityLip = cityVisualBand(cityPanel, ${glslFloat(edge)}, ${glslFloat(edge+width)}, cityPanelAA);
                float cityRecess = cityVisualBand(cityPanel, ${glslFloat(inset)}, ${glslFloat(inset+width)}, cityPanelAA);
                cityRelief = ${glslFloat(relief)} * (cityLip - 0.78 * cityRecess);
                if (uFacadeVisualQuality > 1.5)
                  cityRelief -= 0.065 * cityVisualBand(cityPanel, ${glslFloat(inset+width)}, ${glslFloat(inset+width+.022)}, cityPanelAA);
              }`).join('')}
              if (!cityIsGround || cityFy > 0.2) {
                cityWallMul *= 1.0 + 0.60 * cityRelief * cityDetailFade;
                cityFrameMul *= 1.0 + cityRelief * cityDetailFade;
              }
              if (cityGlassCoverage > 0.01 && cityDetailFade > 0.0) {
                vec2 cityRoomUv = cityRepeatUv;
                float cityFaceOn = 1.0;
                ${glassSky?`cityFaceOn = abs(dot(cityRoomNormal, cityRoomView));
                if (uFacadeVisualQuality > 1.5) {
                  float cityPaneWidth = ${Object.values(FACADE_VISUAL_RECIPES).map(({id,roomWidth})=>`cityVisual == ${id}u ? ${glslFloat(roomWidth)} : `).join('')} 0.0;
                  cityRoomUv = clamp(cityRoomUv + cityRoomRay * vec2(0.08 * cityPaneWidth, 0.024), 0.0, 1.0);
                }`:''}
                float cityLintelShadow = smoothstep(-1.0, 1.0, (cityRoomUv.y - 0.71) / (0.11 + cityFw.y));
                float cityBack = mix(0.53, 0.88, smoothstep(0.18, 0.59, cityRoomUv.y)) - 0.24 * cityLintelShadow;
                vec3 cityInterior = vec3(cityBack);
                if (uFacadeVisualQuality > 0.5) {
                  float cityLevel = cityWindowHash(vCityFacadeMeta.x, 0, cityFloor, 7873u);
                  int cityGroupWidth = 2 + int(cityLevel * 3.0);
                  int cityGroup = int(floor(float(cityBay) / float(cityGroupWidth)));
                  float cityCurtainSeed = cityWindowHash(vCityFacadeMeta.x, cityGroup, cityFloor, 3911u);
                  float cityVariation = cityWindowHash(vCityFacadeMeta.x, cityBay, cityFloor, 12511u);
                  float cityCurtainEdge = mix(0.30, 0.60, cityCurtainSeed) + 0.045 * (cityVariation - 0.5);
                  float cityCurtain = (1.0 - smoothstep(-1.0, 1.0, (cityRoomUv.x - cityCurtainEdge) / cityFw.x))
                    * smoothstep(-1.0, 1.0, (cityRoomUv.y - 0.285) / (0.025 + cityFw.y));
                  cityCurtain *= step(0.20, cityCurtainSeed) * (1.0 - 0.75 * cityLintelShadow);
                  cityInterior = mix(cityInterior * mix(0.84, 1.08, cityLevel), vec3(1.11, 1.03, 0.93), cityCurtain * 0.86);
                }
                cityGlassMul *= mix(vec3(1.0), cityInterior,
                  cityDetailFade * smoothstep(0.12, 0.72, cityFaceOn) * (1.0 - 0.72 * cityNightGlow));
              }
            } ${glassSky?`else if (cityGlassCoverage > 0.01) {
              highp uint citySeed = vCityFacadeMeta.x;
              int cityBay = int(floor(vMapUv.x));
              int cityFloor = int(floor(vMapUv.y)) + ((citySplitUpper && cityHasGround) ? 1 : 0);
              float cityBlindHeight = cityWindowHash(citySeed, cityBay, cityFloor, 3911u);
              float cityRoomDepth = cityWindowHash(citySeed, cityBay, cityFloor, 7873u);
              float cityPaneTint = cityWindowHash(citySeed, cityBay, cityFloor, 12511u);
              float cityBlindEdge = mix(0.26, 0.82, cityBlindHeight);
              float cityBlind = smoothstep(-1.0, 1.0, (cityRepeatUv.y - cityBlindEdge) / max(cityFw.y, 0.015));
              cityBlind *= step(0.32, cityRoomDepth);
              vec3 cityRoom = mix(vec3(0.84, 0.94, 1.06), vec3(1.08, 0.98, 0.83), cityPaneTint);
              cityRoom *= mix(0.66, 1.0, cityRoomDepth);
              cityRoom = mix(cityRoom, vec3(1.22, 1.12, 0.99), 0.72 * cityBlind);
              cityGlassMul *= mix(vec3(1.0), cityRoom, cityDetailFade * (1.0 - 0.85 * uCityNight));
            }`:''}
          }
          vec3 cityRoofMul = vCityPalette < 0.5 ? vec3(1.0) : vCityRoof;
          cityFacadeColour = cityWallSample * vec4(cityWallMul, 1.0) + cityGlassSample * vec4(cityGlassMul, 1.0) + cityFrameSample * vec4(cityFrameMul, 1.0) + cityRoofSample * vec4(cityRoofMul, 1.0);
          if (cityShop) {
            float cityAwning = ${bandGlsl('awning','cityFy')};
            float cityPier = 1.0 - ${rampGlsl('pier','min(cityRepeatUv.x, 1.0 - cityRepeatUv.x)')};
            cityFacadeColour.rgb *= 1.0 - cityDetailFade * (${coefficient('storefront',0)} * cityAwning + ${coefficient('storefront',1)} * cityPier * (1.0 - cityFascia));
            cityFacadeColour.rgb = mix(cityFacadeColour.rgb, citySignRgb, ${coefficient('storefront',2)} * cityDetailFade * cityFascia);
          }
        }
      } else {
        if (vCityPalette < 0.5${referencePalette?' && !cityProcedural && !cityFiltered':''}) cityFacadeColour = textureGrad(map, cityFacadeUv, cityFacadeDx, cityFacadeDy);
        else cityFacadeColour = cityWallSample * vec4(vCityWall, 1.0) + cityGlassSample * vec4(vCityGlass, 1.0) + cityFrameSample * vec4(vCityFrame, 1.0) + cityRoofSample * vec4(vCityRoof, 1.0);
      }
      if (vCityFacadeWall < -0.5 && citySwatch >= 10u) {
        float cityRoofSeam = cityFacadeSeam(vMapUv.x * 4.0, 0.12);
        float cityRoofFade = 1.0 - ${rampGlsl('fade','cityFw.x * 4.0')};
        cityFacadeColour.rgb *= 1.0 - 0.06 * cityRoofSeam * cityRoofFade;
      } else if (vCityFacadeWall < -0.5) {
        vec2 q = fract(vMapUv / 4.0);
        float cityRoofLight = ${bandGlsl('roofLightX','q.x')} * ${bandGlsl('roofLightY','q.y')};
        float cityRoofDark = ${bandGlsl('roofDarkX','q.x')} * ${bandGlsl('roofDarkY','q.y')};
        cityFacadeColour.rgb *= 1.0 + cityDetailFade * (${coefficient('roofDepth',0)} * cityRoofLight - ${coefficient('roofDepth',1)} * cityRoofDark);
      }
      if (vFacadeBays < -2.5) cityFacadeColour = vec4(1.0);
      ${mapChunk}`);
      const emissiveMod=hasEmissiveMap
        ?`if (!cityProcedural) {
          vec3 cityEmissiveTex = textureGrad(cityEmissiveMap, cityFacadeUv, cityFacadeDx, cityFacadeDy).rgb;
          float cityEmissiveLuma = dot(cityEmissiveTex, vec3(0.2126, 0.7152, 0.0722));
          cityGain *= mix(${detail.emissiveMapGain.map(glslFloat).join(', ')}, clamp(cityEmissiveLuma, 0.0, 1.0)); }`
        :'';
      const litRoom=referencePalette?`if (cityProcedural && cityEnabled*cityOnset*cityNightGlow > 0.001) {
            float depthSeed = cityWindowHash(citySeed,cityBay,cityFloor,7873u);
            float curtainSeed = cityWindowHash(citySeed,cityBay,cityFloor,3911u);
            cityGain *= cityLitRoom(cityPane,citySlope,depthSeed,curtainSeed);
            cityLightRgb *= mix(vec3(1.12,0.91,0.72),vec3(0.85,1.01,1.15),cityRandTemp);
          }`:'';
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      ${glassSky?`if (vCityFacadeWall > 0.5 && (citySwatch > 0u || cityProcedural) && vFacadeBays >= -1.5) {
        vec3 cityNormal = citySafeDirection(normal * mat3(viewMatrix));
        float cityGrazing = cityGrazingLight(cityNormal, uCitySunDirection) * (1.0 - uCityNight);
        float cityCoursePhase = vMapUv.y * 10.0;
        vec2 cityMortar = cityJointRelief(cityCoursePhase, cityFw.y * 10.0);
        vec2 cityHeadJoint = cityJointRelief(vMapUv.x * 5.0 + 0.5 * mod(floor(cityCoursePhase), 2.0), cityFw.x * 5.0);
        vec3 cityWallTangent = citySafeDirection(vec3(cityNormal.z, 0.0, -cityNormal.x));
        float cityWallRelief = -0.045 * max(cityMortar.x, cityHeadJoint.x)
          + 0.085 * cityGrazing * (cityMortar.y * uCitySunDirection.y + cityHeadJoint.y * dot(cityWallTangent, uCitySunDirection));
        if (!cityProcedural && !cityFiltered) diffuseColor.rgb *= 1.0 + cityWallRelief * clamp(cityWallSample.a, 0.0, 1.0);
        if (cityVisual > 0u && cityVisual <= 4u && cityWindowAllowed) {
          float citySunSide = dot(cityWallTangent, uCitySunDirection);
          float citySunEdge = mix(1.0 - cityRepeatUv.x, cityRepeatUv.x, step(0.0, citySunSide));
          float cityFrameLight = 0.20 * abs(citySunSide) * smoothstep(0.34, 0.76, citySunEdge)
            - 0.12 * (1.0 - smoothstep(0.16, 0.45, cityFy));
          diffuseColor.rgb *= 1.0 + cityDetailFade * cityFrameLight * (1.0 - uCityNight) * cityFrameSample.a;
        }
        if (cityWindowAllowed && cityGlassCoverage > 0.01) {
          vec3 cityView = citySafeDirection(vViewPosition * mat3(viewMatrix));
          vec3 cityReflection = reflect(-cityView, cityNormal);
          float cityFresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(cityNormal, cityView), 0.0, 1.0), 5.0);
          float citySkyHeight = clamp(cityReflection.y, 0.0, 1.0);
          vec3 citySky = mix(uFacadeSkyHorizon, uFacadeSkyTop, pow(max(citySkyHeight, 0.0), 0.45));
          citySky = mix(citySky, uFacadeSkyBottom * 0.36, smoothstep(0.0, 0.6, -cityReflection.y));
          float cityTowardSun = clamp(dot(cityReflection, uCitySunDirection), 0.0, 1.0);
          float cityHorizonBand = 1.0 - smoothstep(0.02, 0.48, abs(cityReflection.y - 0.08));
          citySky += uFacadeSunColor * uFacadeSunset * cityHorizonBand * (0.22 + 0.78 * pow(cityTowardSun, 4.0));
          float cityGlint = pow(cityTowardSun, 32.0) * clamp(dot(cityNormal, uCitySunDirection), 0.0, 1.0);
          float cityCurtainSheen = cityCurtainClass ? (1.0 + 0.24 * smoothstep(0.15, 0.85, cityRepeatUv.y) * (0.85 + 0.15 * cityFacadeSeam(vMapUv.x * 2.0, 0.12))) : 1.0;
          vec3 cityDayGlass = (citySky * (0.065 + 0.30 * cityFresnel + 0.12 * uFacadeSunset)
            + uFacadeSunColor * (0.14 * cityGlint)) * cityCurtainSheen;
          vec3 cityNightGlass = citySky * vec3(0.28, 0.32, 0.55) * (0.038 + 0.09 * cityFresnel) * (cityCurtainClass ? 1.18 : 1.0);
          float citySkyGlassCoverage = cityArcadeUpper
            ? mix(cityGlassCoverage, cityArcadeUpperPane, uCityNight) : cityGlassCoverage;
          totalEmissiveRadiance += clamp(citySkyGlassCoverage, 0.0, 1.0)
            * min(mix(cityDayGlass, cityNightGlass, uCityNight), vec3(0.42));
        }
      }`:''}
      if (cityVisual == ${FACADE_VISUAL_TRIM.planter}u && vFacadeBays < -2.5 && uFacadeVisualQuality < 0.5) {
        float cityPlantLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(cityPlantLuma), 0.34);
      }
      if (vFacadeBays < -3.5) totalEmissiveRadiance += vec3(0.36, 0.22, 0.09) * cityNightGlow;
      if (cityNightGlow > 0.0 && cityFacadeNightStrength > 0.0 && vCityFacadeWall > 0.5 && cityNightClass != ${nightClass.SHELTER}u) {
        bool cityOffice = ${officeClassGlsl('cityNightClass')} && vCityOfficeMarker != 0u;
        highp uint cityOfficeData = max(vCityOfficeMarker, 1u) - 1u;
        vec3 cityEmission = vec3(0.0);
        float cityCommercialBoost = cityCommercialNightBoost * smoothstep(0.35, 1.0, cityNightGlow);
        if (cityWindowAllowed && cityGlassCoverage > 0.01) {
          highp uint citySeed = vCityFacadeMeta.x;
          int cityBay = int(floor(vMapUv.x));
          int cityFloor = int(floor(vMapUv.y)) + ((citySplitUpper && cityHasGround) ? 1 : 0);
          float cityOcc = ${FACADE_NIGHT_OCCUPANCY.domesticUpper};
          if (cityNightClass == ${nightClass.INDUSTRIAL}u) {
            cityOcc = ${FACADE_NIGHT_OCCUPANCY.industrial};
          } else if (cityIsGround) {
            cityOcc = (citySkyline || cityNightClass == ${nightClass.COMMERCIAL}u || cityNightClass == ${nightClass.COMMERCIAL_OFFICE}u) ? ${FACADE_NIGHT_OCCUPANCY.commercialGround} : ${FACADE_NIGHT_OCCUPANCY.ordinaryGround};
          } else {
            cityOcc = ${officeClassGlsl('cityNightClass')} ? ${FACADE_NIGHT_OCCUPANCY.officeUpper} : ${FACADE_NIGHT_OCCUPANCY.domesticUpper};
          }
          float cityRandOn = cityWindowHash(citySeed, cityBay, cityFloor, ${FACADE_WINDOW_SALTS.enabled}u);
          float cityRandTemp = cityWindowHash(citySeed, cityBay, cityFloor, ${FACADE_WINDOW_SALTS.temperature}u);
          float cityRandOnset = cityWindowHash(citySeed, cityBay, cityFloor, ${FACADE_WINDOW_SALTS.onset}u);
          float cityEnabled = cityRandOn < cityOcc ? 1.0 : 0.0;
          float cityStart;
          vec3 cityLightRgb;
          if (cityRandTemp < ${coefficient('warmStart',0)}) {
            cityStart = ${coefficient('warmStart',1)} + ${coefficient('warmStart',2)} * cityRandOnset;
            cityLightRgb = ${glslVec(detail.legacyWarm)};
          } else if (cityRandTemp < ${coefficient('neutralStart',0)}) {
            cityStart = ${coefficient('neutralStart',1)} + ${coefficient('neutralStart',2)} * cityRandOnset;
            cityLightRgb = ${glslVec(detail.legacyNeutral)};
          } else {
            cityStart = ${coefficient('coolStart',0)} + ${coefficient('coolStart',1)} * cityRandOnset;
            cityLightRgb = ${glslVec(detail.legacyCool)};
          }
          float cityOnset = smoothstep(cityStart, cityStart + ${detail.legacyRamp[0].toFixed(2)}, cityNightGlow);
          vec2 cityCellDist = min(cityRepeatUv, 1.0 - cityRepeatUv);
          vec2 cityEdgeWidth = clamp(cityFw * ${coefficient('windowEdge',0)}, vec2(${coefficient('windowEdge',1)}), vec2(${coefficient('windowEdge',2)}));
          float cityEdgeX = smoothstep(0.0, cityEdgeWidth.x, cityCellDist.x);
          float cityEdgeY = smoothstep(0.0, cityEdgeWidth.y, cityCellDist.y);
          float cityVis = cityDetailFade * cityEdgeX * cityEdgeY;
          float cityGain = cityIsGround ? ${coefficient('legacyGain',0)} : ${coefficient('legacyGain',1)};
          float cityAccent = 0.0;
          if (cityArcadeGround) {
            float cityPane = smoothstep(0.18, 0.86, cityGlassCoverage);
            float cityArcadeLevel = mix(0.28, 1.0, cityEnabled) * cityOnset * cityNightGlow * cityVis;
            totalEmissiveRadiance += vec3(0.16, 0.067, 0.021) * cityPane * cityArcadeLevel;
          } else if (cityArcadeUpper) {
            totalEmissiveRadiance += min(cityLightRgb * 0.14, vec3(0.12))
              * cityArcadeUpperPane * cityEnabled * cityOnset * cityNightGlow * cityVis;
          } else if (citySwatch == 0u) {
            cityGain *= cityFacadeNightStrength;
            ${emissiveMod}
            ${litRoom}
            totalEmissiveRadiance += cityGlassCoverage * cityEnabled * cityOnset * cityNightGlow * cityVis * cityLightRgb * cityGain;
          } else {
            if (cityShop) {
              cityLightRgb = ${glslVec(detail.warm)};
              cityGain = ${coefficient('shopGain',0)} * mix(1.0, ${coefficient('shopGain',1)}, ${rampGlsl('shopHeight','cityRepeatUv.y')});
              cityGain *= 1.0 + cityCommercialBoost;
              cityEnabled = cityRandOn < cityOcc ? mix(${coefficient('shopVariation',0)}, 1.0, cityRandOnset) : ${coefficient('shopVariation',1)};
              cityOnset = ${rampGlsl('shopRamp','cityNightGlow')};
            } else if (cityPodiumShop) {
              cityLightRgb = ${glslVec(detail.podiumWarm)};
              cityGain = ${coefficient('podiumGain',0)} * mix(1.0, ${coefficient('podiumGain',1)}, ${rampGlsl('shopHeight','cityRepeatUv.y')});
              cityGain *= 1.0 + 0.55 * cityCommercialBoost;
              cityEnabled = cityRandOn < ${coefficient('podiumOccupancy',0)} ? mix(${coefficient('podiumVariation',0)}, 1.0, cityRandOnset) : ${coefficient('podiumVariation',1)};
              cityOnset = ${rampGlsl('podiumRamp','cityNightGlow')};
            } else if (cityOffice && !cityIsGround) {
              highp uint cityBuildingSeed = cityOfficeData & ${FACADE_OFFICE_SEED_MASK}u;
              float cityFloorHash = cityWindowHash(cityBuildingSeed, 0, cityFloor, ${FACADE_WINDOW_SALTS.officeFloor}u);
              float cityWorkspace = cityWindowHash(citySeed, int(floor(float(cityBay) / 3.0)), cityFloor, ${FACADE_WINDOW_SALTS.enabled}u);
              bool cityOfficeOn = citySkyline
                ? (cityFloorHash < ${coefficient('skylineOffice',0)} && cityWorkspace < ${coefficient('skylineOffice',1)})
                : (cityFloorHash < ${coefficient('office',0)} && cityRandOn < ${coefficient('office',1)});
              cityEnabled = cityOfficeOn ? 1.0 : 0.0;
              cityLightRgb = citySkyline ? (cityRandTemp < ${coefficient('skylineVariation',1)} ? ${glslVec(detail.skylineAmber)} : ${glslVec(detail.skylineCyan)}) : ${glslVec(detail.officeRgb)};
              cityGain = citySkyline ? ${coefficient('skylineOffice',2)} * mix(${coefficient('skylineVariation',0)}, 1.0, cityRandOnset) : ${coefficient('office',2)};
              if (citySkyline) cityGain *= 1.0 + 0.25 * cityCommercialBoost;
              cityStart = ${coefficient('officeOnset',0)} + ${coefficient('officeOnset',1)} * cityWindowHash(cityBuildingSeed, 0, cityFloor, ${FACADE_WINDOW_SALTS.officeOnset}u);
              cityOnset = smoothstep(cityStart, cityStart + ${detail.officeOnset[2].toFixed(2)}, cityNightGlow);
            } else if (cityNightClass == ${nightClass.DOMESTIC}u) {
              cityLightRgb = mix(cityLightRgb, ${glslVec(detail.warm)}, ${coefficient('domesticGain',1)});
              cityGain *= mix(${coefficient('domesticGain',0)}, 1.0, ${rampGlsl('domesticRamp','cityRepeatUv.y')});
              if (cityRandTemp < ${coefficient('accentGain',0)}) cityAccent = ${coefficient('accentGain',1)} * ${bandGlsl('accent','cityRepeatUv.y')};
            } else if (cityNightClass == ${nightClass.CIVIC}u) {
              cityLightRgb = ${glslVec(detail.civicRgb)};
              cityGain = ${coefficient('civicGain',0)} * mix(${coefficient('civicGain',1)}, 1.0, ${bandGlsl('civicHeight','cityRepeatUv.y')});
              cityOnset = ${rampGlsl('civicRamp','cityNightGlow')};
            } else if (cityNightClass == ${nightClass.INDUSTRIAL}u) {
              cityLightRgb = ${glslVec(detail.industrialRgb)};
              cityGain = ${coefficient('industrialGain',0)} * mix(${coefficient('industrialGain',1)}, 1.0, ${rampGlsl('industrialHeight','cityRepeatUv.y')});
              cityOnset = ${rampGlsl('industrialRamp','cityNightGlow')};
            } else {
              ${emissiveMod}
            }
            ${litRoom}
            cityEmission += cityGlassCoverage * cityEnabled * cityOnset * cityNightGlow * cityVis
              * (cityLightRgb * cityGain + ${glslVec(detail.warm)} * cityAccent);
          }
        }
        if (cityShop && !cityArcadeGround && !cityArcadeUpper) {
          float citySignIntensity = ${coefficient('signGain',0)} * cityNightGlow * ${rampGlsl('signRamp','cityNightGlow')}
            * cityDetailFade * cityFascia * ${bandGlsl('signInset','cityRepeatUv.x')} * (citySkyline ? ${coefficient('skylineFascia',0)} : 1.0);
          cityEmission += mix(${glslVec(detail.signWarm)}, citySignColor(vCityFacadeMeta.x, true), ${coefficient('signGain',1)})
            * citySignIntensity * (1.0 + 1.6 * cityCommercialBoost);
        }
        if (cityPodiumShop && !cityArcadeGround && !cityArcadeUpper) {
          float cityPodiumWash = ${bandGlsl('podiumBelt','cityFy')} * cityDetailFade * ${rampGlsl('podiumRamp','cityNightGlow')} * cityNightGlow;
          cityEmission += ${glslVec(detail.podiumWarm)} * (0.22 * cityPodiumWash * (1.0 + 0.45 * cityCommercialBoost));
        }
        uint cityTotalFloors = cityTopFloors + ((citySplitUpper && cityHasGround) ? 1u : 0u);
        bool cityCrownFloors = citySkyline ? cityTotalFloors >= ${detail.skylineCrown[0]}u : cityTotalFloors >= ${detail.crown[0]}u;
        if (cityOffice && (cityOfficeData & ${FACADE_CROWN_BIT}u) != 0u && cityNearTop && cityCrownFloors) {
          float cityTopDistance = cityTopLimit - vMapUv.y;
          float cityRim = citySkyline
            ? (${bandGlsl('skylineRim','cityTopDistance')} + 0.45 * ${bandGlsl('skylineSecondary','cityTopDistance')})
              * (1.0 - ${rampGlsl('skylineFade','cityFw.y')})
            : ${bandGlsl('crownRim','cityTopDistance')} * (1.0 - ${rampGlsl('crownFade','cityFw.y')});
          float cityCrown = citySkyline
            ? ${coefficient('skylineCrown',1)} * ${rampGlsl('skylineRamp','cityNightGlow')}
            : ${coefficient('crown',1)} * ${rampGlsl('crownRamp','cityNightGlow')};
          uint cityBuildingSeed = cityOfficeData & ${FACADE_OFFICE_SEED_MASK}u;
          bool cityContour = uFacadeVisualQuality > 0.5 && citySkyline && citySwatch > 0u;
          if (cityContour) {
            uint cityRhythm = (cityBuildingSeed >> 2u) % 3u;
            float cityLine = cityVisualBand(cityTopDistance, 0.02, 0.24, cityFw.y);
            float cityLowerLine = cityVisualBand(cityTopDistance, 0.37, 0.54, cityFw.y);
            float cityRail = 0.0;
            if (cityRhythm == 2u && cityWindowAllowed) {
              float cityPitch = 3.0 + float((cityBuildingSeed >> 8u) & 1u);
              float cityRailX = mod(vMapUv.x + float((cityBuildingSeed >> 10u) & 3u), cityPitch);
              float cityRun = cityVisualBand(cityTopDistance, 0.25, 4.4, cityFw.y);
              cityRail = cityVisualBand(cityRailX, 0.06, 0.24, cityFw.x) * cityRun;
              cityLine *= 0.64;
            }
            vec3 cityMain = (cityBuildingSeed & 16u) == 0u ? vec3(0.03, 0.66, 1.0) : vec3(0.38, 0.14, 1.0);
            vec3 citySecondary = (cityBuildingSeed & 32u) == 0u ? vec3(1.0, 0.08, 0.62) : vec3(0.12, 0.45, 1.0);
            float cityPower = smoothstep(0.20, 0.89, cityNightGlow) * cityNightGlow;
            float citySecondaryMask = cityRhythm == 1u ? cityLowerLine : 0.0;
            float cityContourDetail = 1.0 - smoothstep(0.36, 0.88, cityFw.y);
            float cityContourPower = uFacadeVisualQuality > 1.5 ? 1.42 : 1.15;
            cityEmission += cityPower * cityContourDetail * cityContourPower *
              (cityMain * cityLine + citySecondary * (cityRail + 0.85 * citySecondaryMask));
          } else {
            cityEmission += ${glslVec(detail.crownRgb)} * cityCrown * cityNightGlow * cityRim * (citySkyline ? 1.0 + cityCommercialBoost : 1.0);
          }
        }
        if (citySwatch > 0u) {
          if (citySwatch == 12u) cityEmission *= 0.85;
          totalEmissiveRadiance += min(cityEmission * cityFacadeNightStrength, vec3(${coefficient('emissionCap',0)}));
        }
      }`);
    }
    if(contactLook){
      shader.uniforms.uFacadeContact=contactLook;
      shader.vertexShader=shader.vertexShader
        .replace('#include <common>',`#include <common>
          attribute float facadeContactHeight;
          varying float vFacadeContactHeight;`)
        .replace('#include <project_vertex>',`#include <project_vertex>
          vFacadeContactHeight = facadeContactHeight;`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <common>',`#include <common>
          uniform vec3 uFacadeContact;
          varying float vFacadeContactHeight;`)
        .replace('#include <aomap_fragment>',`#include <aomap_fragment>
          if (vFacadeContactHeight > 0.0) {
            float wallHeight = vFacadeContactHeight - ${FACADE_CONTACT_BIAS}.0;
            float contactAO = uFacadeContact.y * (1.0 - smoothstep(0.0, uFacadeContact.x, wallHeight));
            reflectedLight.indirectDiffuse *= 1.0 - contactAO;
            reflectedLight.directDiffuse *= 1.0 - 0.65 * contactAO;
          }`);
      if(enhanced)shader.fragmentShader=shader.fragmentShader
        .replace('if (citySwatch == 10u || citySwatch == 11u) {',`
            float cityFrameRelief = cityDetailFade * uFacadeContact.z;
            cityGlassMul *= 1.0 - 0.15 * cityFrameRelief * ${bandGlsl('lintel','cityRepeatUv.y + 0.045')};
            cityFrameMul *= 1.0 + cityFrameRelief * (0.15 * citySill - 0.11 * cityLintel);
            if (citySwatch == 10u || citySwatch == 11u) {`)
        .replace('cityTrim *= mix(1.0, cityCornice, cityDetailFade);',`
            cityTrim *= mix(1.0, cityCornice, cityDetailFade);
            float cityCorniceLip = cityFacadeSeam(vMapUv.y - cityTopLimit + 0.13, 0.033);
            cityTrim *= 1.0 + 0.085 * cityCorniceLip * cityDetailFade * uFacadeContact.z;`);
    }
  };
  material.customProgramCacheKey=()=>enhanced
    ?`city-facade-atlas-${BUILDING_ASSETS.version}-wall-plan-2-wave4-material-roles-${BUILDING_MATERIAL_VERSION}${glassSky?'-sky-relief-1':''}-lut-1-vmask-1-enhanced-3-emissive-${hasEmissiveMap?1:0}${contactLook?'-contact-1':''}${referencePalette?'-procedural-2':''}`
    :`city-facade-atlas-${BUILDING_ASSETS.version}-wall-plan-2-material-roles-${BUILDING_MATERIAL_VERSION}-emissive-${hasEmissiveMap?1:0}${contactLook?'-contact-1':''}`;
  if(contactLook)material.defaultAttributeValues={facadeContactHeight:[0]};
  // Uses only vertex attributes, world/view coordinates, and shared uniforms.
  material.userData.renderPageBatchable=true;
  material.userData.bloomRole='facade';
  material.userData.cityFacadeAtlas=true;material.userData.cityAtlasRows=cityAtlasRows;
  material.userData.cityNightGlow=cityNightGlow;material.userData.cityEmissiveMap=cityEmissiveMap;
  material.userData.cityEnhancedFacades=enhanced;
  material.userData.cityFacadeColorStrength=cityFacadeColorStrength;
  material.userData.cityFacadeNightStrength=cityFacadeNightStrength;
  return material;
}
export function selectFacadeProfile(building,asset,facadeVariants,dimensions=null){
  const fitsStreet=idx=>facadeProfileFitsHistoricStreet(idx,building,asset);
  const fallback=fitsStreet(asset.profile.index)?asset.profile.index:0;
  const rawCandidates=facadeVariants&&typeof facadeVariants==='object'&&Object.hasOwn(facadeVariants,asset.family)?facadeVariants[asset.family]:null;
  if(!Array.isArray(rawCandidates)||rawCandidates.length===0)return fallback;
  const candidates=rawCandidates
    .map(entry=>typeof entry==='number'
      ?{profileIndex:entry,heightBand:null}
      :entry&&typeof entry==='object'&&Number.isInteger(entry.profileIndex)
        ?{profileIndex:entry.profileIndex,heightBand:typeof entry.heightBand==='string'?entry.heightBand:null}
        :null)
    .filter(entry=>entry&&fitsStreet(entry.profileIndex));
  if(!candidates.length)return fallback;
  const rawHeight=dimensions?.heightMeters
    ??building?.heightMeters
    ??building?.height
    ??building?.sourceHeightMeters
    ??asset?.height
    ??positiveMetres(building?.tags?.height??building?.assetSource?.tags?.height);
  const height=typeof rawHeight==='number'?rawHeight:positiveMetres(rawHeight);
  const band=resolveFacadeHeightBand(height);
  let pool=candidates;
  if(band){
    const matched=candidates.filter(profile=>profile.heightBand===band||profile.heightBand==='any');
    if(matched.length>0)pool=matched;
  }
  if(pool.length===1)return pool[0].profileIndex;
  const key=String(asset.sourceKey??building?.id??buildingIdentity(building));let hash=2166136261;
  for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619);
  return pool[(hash>>>0)%pool.length].profileIndex;
}
function writeFacadeContactHeight(geometry,{entry,baseElevation,sampleGround,grounded}) {
  const {position,surfaceRole,normal}=geometry.attributes;
  const heights=new Float32Array(position.count);
  if(grounded&&typeof sampleGround==='function'){
    const supportByX=new Map();
    for(let i=0;i<heights.length;i+=3){
      const role=surfaceRole?.getX(i)??(Math.abs(normal.getY(i))<.1?SURFACE.WALL:SURFACE.ROOF);
      if(role!==SURFACE.WALL&&role!==SURFACE.FOUNDATION)continue;
      for(let j=i;j<i+3;j++){
        const x=position.getX(j)+entry.originX,z=position.getZ(j)+entry.originZ;
        if(!supportByX.has(x))supportByX.set(x,new Map());
        const supportByZ=supportByX.get(x);
        if(!supportByZ.has(z))supportByZ.set(z,sampleGround(x,z));
        const height=baseElevation+position.getY(j)-supportByZ.get(z)+FACADE_CONTACT_BIAS;
        heights[j]=Number.isFinite(height)&&height>0?height:0;
      }
      if(!heights[i]||!heights[i+1]||!heights[i+2])heights.fill(0,i,i+3);
    }
  }
  geometry.setAttribute('facadeContactHeight',new THREE.BufferAttribute(heights,1));
}

const OSM_SUPPRESSED_SHOPFRONT_KINDS = new Set(['shop-fascia', 'shop-fascia-trim', 'shop-glyph', 'blade-sign', 'blade-bracket']);
const DEFAULT_OSM_SIGN_ANCHOR_RADIUS = 8;

function normalizeOsmSignAnchors(osmSignAnchors) {
  if (!Array.isArray(osmSignAnchors) || osmSignAnchors.length === 0) return [];
  const anchors = [];
  for (const a of osmSignAnchors) {
    if (!a || typeof a !== 'object') continue;
    const x = Number.isFinite(a.worldX) ? a.worldX : Number.isFinite(a.x) ? a.x : Array.isArray(a.position) ? a.position[0] : a.position?.x;
    const z = Number.isFinite(a.worldZ) ? a.worldZ : Number.isFinite(a.z) ? a.z : Array.isArray(a.position) ? a.position[2] : a.position?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const radius = Number.isFinite(a.radius) && a.radius > 0 ? a.radius : DEFAULT_OSM_SIGN_ANCHOR_RADIUS;
    anchors.push({ x, z, radius });
  }
  return anchors;
}

import {createCommercialEntrances} from './world/commercial-entrance-geometry.mjs';

export function createBuildingKit({surfaces,rules=FACADE_RULES,catalog=BUILDING_ASSETS,createMaterial=createCityMaterial,materialDefaults,facadeVariants=null,facadeRows=FACADE_ATLAS.rows,facadeReferences=null,facadeEmissive,enhancedFacades=false,facadeLookOptions=null,commercialNightBoost=0,skyUniforms=null,contactQuality=null,facadeV2=false,voxelEdgePatch=null,maxAnisotropy=8}={}) {
  const entrances=createCommercialEntrances();
  const facadeScratch={array:new Float32Array(0)};
  const palette=createBuildingMaterialPalette({pixels:{references:Array.isArray(facadeReferences)?facadeReferences:DEFAULT_FACADE_FALLBACK_REFERENCES}});
  const facadeOrigin={value:new THREE.Vector2()};
  const contactLook=contactQuality?{value:new THREE.Vector3()}:null;
  const visualQuality={value:FACADE_VISUAL_QUALITY.medium};
  let cachedFallbackReferences=null;
  const getFallbackReferences=()=>facadeV2?(cachedFallbackReferences??=DEFAULT_FACADE_FALLBACK_REFERENCES):null;
  const referencePalette=facadeV2?{value:createFacadeReferences(facadeReferences,getFallbackReferences)}:null;
  let reliefQuality='medium';
  function setQuality(quality){
    const shaderQuality=quality==='ultra'?'high':quality;
    if(!Object.hasOwn(FACADE_VISUAL_QUALITY,shaderQuality))return;
    reliefQuality=quality;
    visualQuality.value=FACADE_VISUAL_QUALITY[shaderQuality];
    if(!contactLook)return;
    const {depth,strength,trim}=FACADE_CONTACT_AO[shaderQuality];
    contactLook.value.set(depth,strength,trim);
  }
  setQuality(contactQuality);
  if(facadeReferences&&!Array.isArray(facadeReferences))palette.recomputeReferences(facadeReferences);
  const emissiveMap=facadeEmissive!==undefined?facadeEmissive:(surfaces.getFacadeMeta?.()?.emissiveAtlas??null);
  const material=useFacadeAtlas(createMaterial(0xffffff,{map:surfaces.texture('buildingAtlas'),vertexColors:true}),{
    layers:surfaces.texture('buildingRoles'),
    palette,
    rows:facadeRows,
    emissiveMap,
    enhancedFacades,
    skyUniforms,facadeOrigin,commercialNightBoost,contactLook,visualQuality,referencePalette,maxAnisotropy,
    colorStrength:facadeLookOptions?.colorStrength??1.0,
    nightStrength:facadeLookOptions?.nightStrength??1.0,
  });
  const cityAtlasRows=material.userData.cityAtlasRows,cityNightGlow=material.userData.cityNightGlow;
  material.userData.worldShared=true;
  if (voxelEdgePatch && typeof voxelEdgePatch.applyToMaterial === 'function') {
    voxelEdgePatch.applyToMaterial(material);
  }
  const setNightGlow=intensity=>{
    if(!Number.isFinite(intensity))throw new RangeError('Facade night glow must be finite');
    cityNightGlow.value=Math.max(0,Math.min(1,intensity));
  };
  const setTime=mode=>{
    if(!Object.hasOwn(FACADE_NIGHT_GLOW_BY_TIME,mode))return;
    cityNightGlow.value=FACADE_NIGHT_GLOW_BY_TIME[mode];
  };
  return {
    material,
    create(building,geometry,y,entry,dimensions=resolveBuildingDimensions(building),{sampleGround,exteriorPlan=null,architecturalTrim=false,shopfrontClearance,osmSignAnchors}={}) {
      addBuildingFoundation(geometry,{building,entry,dimensions,baseElevation:y,sampleGround});
      const exteriorComposition=clipBuildingExterior(geometry,{plan:exteriorPlan,entry,baseElevation:y});
      const footprint=building.facadeFootprint??building.sourceFootprint??building,rings=[footprint.polygon,...(footprint.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ]));
      const baseAsset=resolveBuildingAsset(building,catalog),baseProfileIndex=selectFacadeProfile(building,baseAsset,facadeVariants,dimensions);
      const roof=geometry.userData.roofProfile,wallDimensions=roof?.status==='pitched'?{...dimensions,
        bodyHeightMeters:roof.eavesMeters-(dimensions.minHeightMeters??0),
        facadeBodyHeightMeters:roof.eavesMeters-(dimensions.facadeMinHeightMeters??dimensions.minHeightMeters??0)}:dimensions;
      const facadeLook=enhancedFacades
        ?resolveFacadeLook(building,baseAsset,wallDimensions,{facadeRows:cityAtlasRows.value,facadeVariants,facadeReferences,fallbackProfileIndex:baseProfileIndex,...facadeLookOptions})
        :null;
      const profileIndex=facadeLook?facadeLook.profileIndex:baseProfileIndex;
      const asset=profileIndex===baseAsset.profile.index?baseAsset:{...baseAsset,profile:{...baseAsset.profile,index:profileIndex}};
      const requestedMode=facadeV2?facadeSurfaceMode(building,asset.family,profileIndex):0;
      const surfaceMode=facadeLook?.protected&&requestedMode===1?0:requestedMode;
      // The standard 4 m modules share phase with the full-height ribs.
      const facadeAsset=surfaceMode===1?{...asset,profile:{...asset.profile,bayWidth:FACADE_RULES.bayWidth}}:asset;
      const visualRecipe=architecturalTrim&&!building.structure?facadeLook?.visualRecipe:null;
      // Use the existing shell's upper edge where the exterior resolver
      // exposes a lower cap alongside a taller solid.
      const sourceLedge=visualRecipe&&exteriorPlan&&roof?.status==='flat'&&exteriorPlan.peers.some(peer=>
        peer.caps.length>0&&peer.low<=exteriorPlan.own.top&&peer.top>exteriorPlan.own.top+.05)&&
        geometry.attributes.surfaceRole?.array.includes(SURFACE.ROOF);
      const visualCode=sourceLedge?FACADE_VISUAL_TRIM.sourceLedge:!exteriorPlan?visualRecipe?.id:0;
      const layout=asset.sourceType?applyAssetFacade(geometry,{rings,dimensions:wallDimensions,asset:facadeAsset,rules,facadeLook,visualCode,entry,scratch:facadeScratch}):applyFacadeUV(geometry,{rings,dimensions:wallDimensions,rules,facadeLook,entry});
      if(!geometry.attributes.facadeTile){const tile=new Float32Array(geometry.attributes.position.count);for(let i=0;i<tile.length;i++)tile[i]=asset.profile.index*3+(Math.abs(geometry.attributes.normal.getY(i))>.5?2:1);geometry.setAttribute('facadeTile',new THREE.BufferAttribute(tile,1));}
      if(!geometry.attributes.facadeBays)geometry.setAttribute('facadeBays',new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(-1),1));
      if(surfaceMode){
        // Existing tile fraction still carries the trim recipe. Keep the mode
        // in the same attribute so detached and merged batches use one layout.
        const tiles=geometry.attributes.facadeTile.array;
        for(let i=0;i<tiles.length;i++)tiles[i]+=surfaceMode*FACADE_SURFACE_STRIDE;
      }
      const storefront=asset.family==='commercial'||asset.family==='office'||profileIndex===22||profileIndex===23;
      const roofAccess=building.roofAccess??asset.tags?.['roof:access'];
      const roofDetails=facadeLook?.grounded&&!facadeLook.roofProtected&&!building.walkableRoof&&!building.roofWalkable&&
        !asset.tags?.['roof:use']&&(roofAccess==null||roofAccess==='no');
      const hasCrownPodiumAwning=!building.structure&&
        (asset.family==='commercial'||asset.family==='office'||asset.family==='mixed'||asset.family==='hotel')&&
        (dimensions.minHeightMeters??0)<=0.05&&dimensions.heightMeters>=5.5;
      const normalizedOsmAnchors=normalizeOsmSignAnchors(osmSignAnchors);
      const shopfrontPlanner=ctx=>{
        const boxes=planShopfrontKit(hasCrownPodiumAwning?{...ctx,skipAwning:true}:ctx);
        if(!normalizedOsmAnchors.length||!Array.isArray(boxes)||!boxes.length)return boxes;
        return boxes.filter(box=>{
          if(!OSM_SUPPRESSED_SHOPFRONT_KINDS.has(box?.kind))return true;
          const cx=box.centre?.[0],cz=box.centre?.[2];
          if(!Number.isFinite(cx)||!Number.isFinite(cz))return true;
          return !normalizedOsmAnchors.some(anchor=>Math.hypot(cx-anchor.x,cz-anchor.z)<=anchor.radius);
        });
      };
      const relief=surfaceMode===1&&architecturalTrim&&facadeLook&&!building.structure&&!exteriorPlan&&
        !building.facadeOverride&&!building.sourceConflict&&!building.assetSource?.conflict
        ?planFacadeRelief(building,{baseElevation:y,dimensions,roof,layout,rules,roofDetails,
          office:asset.family==='office',seed:facadeLook.seed,
          family:asset.family,storefront,
          attachmentPlanners:storefront?[shopfrontPlanner]:[],
          clearanceY:dimensions.minHeightMeters>0?dimensions.minHeightMeters:storefront?Math.max(4.6,layout.baseTop??0):3.05})
        :null;
      if(relief&&(relief.bands.length||relief.details.length)){
        entry.facadeReliefPlans??=[];
        entry.facadeReliefPlans.push({...relief, buildingId:buildingIdentity(building), family:asset.family});
      }
      const pieces=[];
      const roofVisual=architecturalTrim&&facadeLook&&(asset.family==='office'||asset.family==='commercial')
        ?{eligible:false,reason:facadeLook.protected||facadeLook.roofProtected?'protected':'clipped-or-composed'}:null;
      if(architecturalTrim&&facadeLook&&!facadeLook.protected&&!building.structure&&!exteriorPlan&&!geometry.userData.chunkCutWallTrianglesRemoved){
        const local=building.polygon.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
        // This generic solid has no authored walking cap. Known roof access
        // and roof uses also take precedence over the default trim recipe.
        const decorativeRoof=Boolean(visualRecipe&&roofDetails);
        if(!relief&&!facadeLook.roofProtected)pieces.push(...flatRoofDetails(local,roof,{family:asset.family,seed:facadeLook.seed,holes:building.holes,decorativeRoof,visualEvidence:roofVisual}));
        if(storefront&&!dimensions.minHeightMeters&&shopfrontClearance){
          for(const wall of sourceFacadeWalls([local])){
            pieces.push(...genericShopfrontDetails(wall,{base:y,groundTop:layout.baseTop??layout.groundFloorHeight,
              seed:wallRunSeed(facadeLook.buildingKey,wall.runId),clearance:shopfrontClearance}));
          }
        }
        appendArchitecturalTrim(geometry,pieces,asset.profile.index*3+2);
      }
      const materialRoles=resolveBuildingMaterials(building,{defaults:materialDefaults}),paletteIndex=palette.register(materialRoles,asset.family,asset.profile.index);
      if(relief){
        const reliefColour=(role,zone)=>{
          const rgb=facadeReferenceColour(facadeReferences,profileIndex*3+zone,role)??
            facadeReferenceColour(getFallbackReferences(),baseAsset.profile.index*3+zone,role)??referenceFallback[role];
          const claim=materialRoles.roles[['wall','glass','frame','roof'][role]].colour;
          return claim?new THREE.Color(claim):new THREE.Color().setRGB(...rgb.map(v=>v/255),THREE.SRGBColorSpace);
        };
        const wall=reliefColour(0,1),frame=reliefColour(2,1);
        relief.colours={slab:wall.clone().multiplyScalar(.87),rib:wall.clone().lerp(frame,.38),parapet:wall};
      }
      const paletteEntries=new Uint16Array(geometry.attributes.position.count).fill(paletteIndex);
      if(pieces.length)paletteEntries.fill(0,paletteEntries.length-pieces.length*trimBox.position.count);
      geometry.setAttribute('facadePalette',new THREE.Uint16BufferAttribute(paletteEntries,1));
      if(contactLook)writeFacadeContactHeight(geometry,{entry,baseElevation:y,sampleGround,
        grounded:!building.structure&&!exteriorComposition&&!(dimensions.minHeightMeters>0)});
      const mesh=new THREE.Mesh(geometry,material);mesh.position.y=y;mesh.castShadow=mesh.receiveShadow=true;
      mesh.userData.building={id:buildingIdentity(building),chunkKey:entry.key??null,sourceKey:asset.sourceKey,family:asset.family,sourceType:asset.sourceType,
        heightMeters:dimensions.heightMeters,bodyHeightMeters:dimensions.bodyHeightMeters??dimensions.heightMeters,
        heightDecision:dimensions.decision,sourceHeightMeters:dimensions.sourceHeightMeters,sourceLevels:dimensions.levels,
        ...(dimensions.heightEvidence?{heightEvidence:dimensions.heightEvidence}:{}),
        verticalWarnings:roof?.status==='pitched'?(dimensions.verticalWarnings??[]).filter(w=>w!=='non-flat-roof-needs-complete-geometry-source').concat(roof.issues):dimensions.verticalWarnings??[],roof,
        baseElevation:y,baseDatum:building.baseDatum??null,...(exteriorComposition?{exteriorComposition}:{}),
        canonicalFacade:Boolean(building.sourceFootprint),chunkCutWallTrianglesRemoved:geometry.userData.chunkCutWallTrianglesRemoved??0,
        foundationDropMetres:-(geometry.userData.foundationMinY??0),foundationTriangles:geometry.userData.foundationTriangles??0,
        foundationBasis:'render-terrain seam closure; authored plinth; source top height retained; not surveyed',
        ...layout,minHeightMeters:dimensions.minHeightMeters??0,geometryTopMeters:dimensions.geometryTopMeters??dimensions.heightMeters,
        ...(pieces.length?{architecturalTrim:pieces.map(({kind,centre,bottom,width,depth,height,u,v})=>({kind,centre,bottom,width,depth,height,u,v}))}:{}),
        ...(roofVisual?{roofVisual}:{}),
        ...(pieces.some(piece=>piece.kind==='planter')?{roofVisualBasis:ROOF_VISUAL_RECIPE.basis}:{}),
        facadeMinHeightMeters:layout.minHeightMeters,structure:building.structure??null,
        ...(facadeLook?{facadeLook:{
          version:facadeLook.version,
          basis:'render-presentation-selection; not surveyed; source tags unchanged',
          profileIndex:facadeLook.profileIndex,
          baseProfileIndex,
          swatch:facadeLook.swatch,
          ...(facadeLook.district!==undefined?{district:facadeLook.district}:{}),
          nightClass:facadeLook.nightClass,
          seed:facadeLook.seed,
          protected:facadeLook.protected,
          roofProtected:facadeLook.roofProtected,
        }}:{}),
        assetVersion:asset.version,facadeRuleVersion:rules.version,materialRoles:{...materialRoles,paletteIndex},
        verification:'shared-authored-facade; source roof shapes where supported; window layout and missing roof dimensions require place review'};
      if(asset.sourceType)attachWallLayouts(mesh.userData.building,rings,layout.bayWidth,rules);
      entry.facadeEvidence??=[];entry.facadeEvidence.push(mesh.userData.building);
      if(!building.structure&&!building.sourceConflict&&!building.assetSource?.conflict&&
        !dimensions.minHeightMeters&&wallDimensions.bodyHeightMeters>=3.5&&
        (asset.family==='commercial'||asset.tags?.shop||building.assetSource?.tags?.shop)){
        entrances.register(entry,building,y,sampleGround);
      }
      return mesh;
    },
    evidence:()=>palette.evidence(),
    setQuality,
    syncRelief(chunk,x,z){return chunk?.sync(x,z,reliefQuality)??false;},
    refreshReferences(refs){
      palette.recomputeReferences(refs);
      facadeReferences=refs;
      if(referencePalette){
        const previous=referencePalette.value;
        referencePalette.value=createFacadeReferences(refs,getFallbackReferences);
        previous.dispose();
      }
    },
    setAtlasRows(rows){if(!Number.isFinite(rows)||rows<=0)throw new RangeError('Facade atlas rows must be positive');cityAtlasRows.value=rows;},
    setNightGlow,
    setLightingSample:sample=>setNightGlow(sample.glow.facade),
    setOrigin(x,z){facadeOrigin.value.set(x,z);},
    setTime,
    dispose(){entrances.dispose();material.dispose();palette.dispose();referencePalette?.value.dispose();}
  };
}

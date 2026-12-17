export const metricResolution=Object.freeze({width:1344,height:756});

// Resample the full frame to a common grid with pixel-centred bilinear sampling.
export function resizeMetricImage({data,width,height},size=metricResolution) {
  if (width===size.width && height===size.height) return {data,width,height};
  const pixels=new Uint8ClampedArray(size.width*size.height*4);
  for (let y=0;y<size.height;y++) {
    const sy=Math.max(0,Math.min(height-1,(y+.5)*height/size.height-.5));
    const y0=Math.floor(sy),y1=Math.min(y0+1,height-1),dy=sy-y0;
    for (let x=0;x<size.width;x++) {
      const sx=Math.max(0,Math.min(width-1,(x+.5)*width/size.width-.5));
      const x0=Math.floor(sx),x1=Math.min(x0+1,width-1),dx=sx-x0;
      for (let c=0;c<4;c++) {
        const top=data[4*(y0*width+x0)+c]*(1-dx)+data[4*(y0*width+x1)+c]*dx;
        const bottom=data[4*(y1*width+x0)+c]*(1-dx)+data[4*(y1*width+x1)+c]*dx;
        pixels[4*(y*size.width+x)+c]=top*(1-dy)+bottom*dy;
      }
    }
  }
  return {data:pixels,width:size.width,height:size.height};
}

export function eraScorecard(metrics,profile) {
  const bands={
    edgeDensity:{reference:'C1',min:.30,max:.37,target:.336},
    meanSaturation:{reference:'C1',min:.28,max:.45},
    oversaturatedGreenRatio:{reference:'C1/C2',min:0,max:.005},
    darkToneRatio:{reference:'C2',min:0,max:.40},
    midToneRatio:{reference:'C2',min:.45,max:1},
  };
  const reference={day:'C1',night:'C2'}[profile];
  if (reference!=='C1' && reference!=='C2') throw new RangeError('Expected day or night metric profile');
  const dimensions=Object.fromEntries(Object.entries(bands).map(([name,band])=>{
    const value=metrics[name],applicable=band.reference.includes(reference);
    return [name,{...band,value,applicable,inTargetBand:applicable ? Number.isFinite(value)&&value>=band.min&&value<=band.max : null}];
  }));
  const applicable=Object.values(dimensions).filter(dimension=>dimension.applicable);
  const passed=applicable.filter(dimension=>dimension.inTargetBand).length;
  return {version:2,profile,reference,dimensions,passed,total:applicable.length,
    eraGrade:passed===applicable.length?'target-era':passed===applicable.length-1?'near-target-era':'below-target-era'};
}

// Display-referred Rec.709 luma; ratios use [0,1], colourfulness uses 8-bit RGB.
// Rectangles are normalized [left, top, right, bottom]. Empty masks return null.
export function imageMetrics({data,width,height}, masks={}) {
  const n=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<3||height<3||data.length!==4*n)throw Error('Expected RGBA image, at least 3x3');
  const luma=new Float32Array(n),hist=new Uint32Array(256);
  const channelHigh=[0,0,0];
  let lo=1,hi=0,sum=0,sq=0,rg=0,yb=0,rg2=0,yb2=0,channelClip=0;
  let saturationSum=0,greenCount=0,darkTones=0,midTones=0;
  for(let i=0;i<n;i++){
    const r=data[4*i],g=data[4*i+1],b=data[4*i+2];
    const y=(.2126*r+.7152*g+.0722*b)/255;
    luma[i]=y;hist[Math.round(y*255)]++;
    lo=Math.min(lo,y);hi=Math.max(hi,y);sum+=y;sq+=y*y;
    const a=r-g,c=(r+g)/2-b;
    rg+=a;yb+=c;rg2+=a*a;yb2+=c*c;
    if(r>=254)channelHigh[0]++;
    if(g>=254)channelHigh[1]++;
    if(b>=254)channelHigh[2]++;
    const max=Math.max(r,g,b),min=Math.min(r,g,b);
    const saturation=max?(max-min)/max:0;
    saturationSum+=saturation;
    if(g>=166 && g-Math.max(r,b)>=51 && saturation>=.75)greenCount++;
    if(y<.125)darkTones++;
    else if(y<.65)midTones++;
    if(max-min>=180 && (max>=254||min<=1))channelClip++;
  }
  const inside=(x,y,box)=>box && x/width>=box[0]&&y/height>=box[1]&&x/width<box[2]&&y/height<box[3];
  let edges=0,strongEdges=0,e=0,e2=0,flat=0,f=0,f2=0,lit=0,litN=0,dark=0,darkN=0;
  const widths=[];
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const i=y*width+x,v=luma[i];
    const lap=luma[i-1]+luma[i+1]+luma[i-width]+luma[i+width]-4*v;
    edges++;e+=lap;e2+=lap*lap;
    // Sobel magnitude / 4 measures local contrast on the Rec.709 luma grid.
    const topLeft=luma[i-width-1],topRight=luma[i-width+1];
    const bottomLeft=luma[i+width-1],bottomRight=luma[i+width+1];
    const gx=topRight-topLeft+2*(luma[i+1]-luma[i-1])+bottomRight-bottomLeft;
    const gy=bottomLeft-topLeft+2*(luma[i+width]-luma[i-width])+bottomRight-topRight;
    if(gx*gx+gy*gy>=.16)strongEdges++;
    if(masks.flat?inside(x,y,masks.flat):Math.abs(luma[i+1]-luma[i-1])+Math.abs(luma[i+width]-luma[i-width])<.035){
      flat++;f+=lap;f2+=lap*lap;
    }
    if(inside(x,y,masks.lit)){lit+=v;litN++;}
    if(inside(x,y,masks.shade)){dark+=v;darkN++;}
    // Across a bright ridge, measure full width at half prominence relative to
    // local background. The narrower valid axis best approximates its normal.
    if(v<=.55 || (masks.neon && !inside(x,y,masks.neon)))continue;
    let widthPx=Infinity;
    for(const stride of [1,width]){
      const pos=stride===1?x:y,limit=stride===1?width:height;
      if(pos<32||pos>=limit-32||v<=luma[i-stride]||v<luma[i+stride])continue;
      const base=Math.max(luma[i-32*stride],luma[i+32*stride]);
      if(v-base<.25)continue;
      const half=(base+v)/2;
      let left=0,right=0;
      while(left<32&&luma[i-(left+1)*stride]>=half)left++;
      while(right<32&&luma[i+(right+1)*stride]>=half)right++;
      if(left<32&&right<32)widthPx=Math.min(widthPx,left+right+1);
    }
    if(Number.isFinite(widthPx))widths.push(widthPx);
  }
  widths.sort((a,b)=>a-b);
  const fraction=(a,b)=>hist.slice(a,b+1).reduce((s,k)=>s+k,0)/n;
  const black=fraction(0,1),white=fraction(254,255),saturated=channelClip/n;
  const channelHighRatio=channelHigh.map(count=>count/n);
  const fwhm=widths.length?widths[Math.floor(widths.length/2)]:null;
  const variance=(s,s2,count)=>count?Math.max(0,s2/count-(s/count)**2):null;
  return {michelson:hi+lo?(hi-lo)/(hi+lo):0,rms:Math.sqrt(variance(sum,sq,n)),
    edgeDensity:strongEdges/edges,meanSaturation:saturationSum/n,oversaturatedGreenRatio:greenCount/n,
    darkToneRatio:darkTones/n,midToneRatio:midTones/n,
    colorfulness:Math.sqrt(variance(rg,rg2,n)+variance(yb,yb2,n))+.3*Math.hypot(rg/n,yb/n),
    laplacianVariance:variance(e,e2,edges),flatLaplacianVariance:variance(f,f2,flat),flatSamples:flat,
    shadows:fraction(0,25),highlights:fraction(230,255),histogram:Array.from(hist),
    clipping:{black,white,saturated,channelHighRatio,flag:black>.10||white>.05||saturated>.10||Math.max(...channelHighRatio)>.15},
    highlightFwhmPx:fwhm,highlightHalfWidthPx:fwhm===null?null:fwhm/2,highlightProfiles:widths.length,
    facadeLitShadeRatio:litN&&darkN&&dark>0?(lit/litN)/(dark/darkN):null,masks};
}

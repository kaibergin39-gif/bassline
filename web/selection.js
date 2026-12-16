'use strict';

// Measure only printed ink. The live preview also contains selection fills,
// transparent hit areas and a moving audio cursor, none of which belong here.
function selectionSVG(rows,gap){
  const ns='http://www.w3.org/2000/svg';
  const page=document.createElementNS(ns,'svg');
  page.setAttribute('font-family','Times New Roman');
  page.setAttribute('fill','black');
  page.setAttribute('color','black');
  page.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
  page.setAttribute('aria-hidden','true');
  document.body.append(page);
  try{
    let left=Infinity,right=-Infinity,y=0;
    for(const ink of rows){
      const line=document.createElementNS(ns,'g');
      line.innerHTML=ink;
      for(const hit of line.querySelectorAll('rect[fill="transparent"]'))hit.remove();
      page.append(line);
      const box=line.getBBox();
      left=Math.min(left,box.x);right=Math.max(right,box.x+box.width);
      line.setAttribute('transform','translate(0 '+(y-box.y)+')');
      y+=box.height+gap;
    }
    // About 3.5 mm on all sides, with the same scale as the A4 score.
    const pad=20,w=right-left+2*pad,h=y-gap+2*pad;
    const scale=Math.min(300*210/(25.4*1200),16000/w,16000/h,Math.sqrt(16000000/(w*h)));
    if(!Number.isFinite(scale)||scale<.5)throw Error('This image would be too large to read. Select a shorter passage.');
    const width=Math.floor(w*scale),height=Math.floor(h*scale);
    page.setAttribute('viewBox',[left-pad,-pad,w,h].join(' '));
    page.setAttribute('width',width);page.setAttribute('height',height);
    page.remove();page.removeAttribute('style');
    return {svg:new XMLSerializer().serializeToString(page),width,height}
  }finally{page.remove()}
}

async function selectionPNG(chart,layout,mode,view,first,last){
  // Capture the current print edits synchronously, before image loading yields.
  const rows=printScore.excerptRows(chart,layout,mode,view,first,last);
  const {svg,width,height}=selectionSVG(rows,Math.max(14,layout.gap*1200/210));
  const image=new Image();
  await new Promise((resolve,reject)=>{
    image.onload=resolve;
    image.onerror=()=>reject(Error('Couldn’t render the selected bars.'));
    image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  });
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  try{
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('Not enough space to draw this image. Try fewer bars.');
    ctx.fillStyle='white';ctx.fillRect(0,0,width,height);
    ctx.drawImage(image,0,0,width,height);
    if(nativeApp){
      const png=canvas.toDataURL('image/png').split(',')[1];
      if(!png)throw Error('Couldn’t create the PNG. Select fewer bars and try again.');
      return png
    }
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>{
      if(blob)resolve(blob);else reject(Error('Couldn’t create the PNG. Try a shorter passage.'))
    },'image/png'))
  }finally{canvas.width=canvas.height=0}
}

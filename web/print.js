'use strict';

// Linked measures follow the practice chart until bass or chords are edited
// locally. A blank inserted measure carries its own meter and no audio timing.
const printScore=(()=>{
  const W=1200,H=1697,margin=60,staff=1080,mm=W/210,pt=mm*25.4/72;
  const limit=5000;
  const signs=['','Segno','Coda'];
  const jumps=['','To Coda','D.S. al Coda','D.C. al Coda','D.S. al Fine','D.C. al Fine','D.S.','D.C.','Fine'];
  const endings=['','1','2','3','4','1, 2','2, 3','1, 2, 3'];
  const num=(v,d,min,max)=>Number.isFinite(v)?clamp(Math.round(v),min,max):d;
  const fixed=(v,values)=>values.includes(v)?v:values[0];
  const blank=chart=>({version:1,perRow:4,gap:3,chordSize:11,numbers:true,
    entries:chart.bars.map((_,source)=>({source}))});

  // Keep the first valid event at each sixteenth. Limit duration to the next
  // attack or barline. The separate e.notes array holds printed text labels.
  function cleanEvents(values,ticks,bass){
    const slots=new Array(ticks);
    for(const v of values){
      const at=v?.at;
      if(!Number.isInteger(at)||at<0||at>=ticks||slots[at])continue;
      if(bass){
        if(!Number.isInteger(v.midi)||v.midi<12||v.midi>84||!Number.isInteger(v.len)||v.len<1)continue;
        slots[at]={at,midi:v.midi,len:v.len}
      }else if(typeof v.name==='string'){
        const name=v.name.slice(0,64).trim();
        if(name)slots[at]={at,name}
      }
    }
    const events=slots.filter(Boolean);
    if(bass)events.forEach((n,i)=>n.len=Math.min(n.len,(events[i+1]?.at??ticks)-n.at));
    return events
  }
  function barFor(chart,e){
    const base=e.source===null?{beats:e.beats,notes:[],chords:[],section:'',cue:''}:chart.bars[e.source];
    if(!e.bass&&!e.chords&&!e.section&&!e.cue)return base;
    const ticks=base.beats*4,last=e.bass?.at(-1);
    // The practice meter may have been shortened since the print edit.
    const notes=last&&last.at+last.len>ticks?cleanEvents(e.bass,ticks,true):e.bass??base.notes;
    const chords=e.chords?.at(-1)?.at>=ticks?cleanEvents(e.chords,ticks,false):e.chords??base.chords;
    return {...base,notes,chords,section:e.section?.text??base.section,cue:e.cue?.text??base.cue}
  }

  function cleanText(value){
    const t={};
    if(typeof value?.text==='string')t.text=value.text.slice(0,240);
    if(Number.isFinite(value?.size))t.size=num(value.size,12,6,48);
    for(const k of ['bold','italic','underline'])if(typeof value?.[k]==='boolean')t[k]=value[k];
    if(Number.isFinite(value?.x)&&Number.isFinite(value?.y)){
      if(value.free===true)t.free=true;
      t.x=num(value.x,0,0,W);t.y=num(value.y,0,0,H);t.page=num(value.page,0,-limit,limit)
    }
    return t
  }
  function clean(chart){
    const l=chart.printLayout;
    if(l?.version!==1||!Array.isArray(l.entries)){delete chart.printLayout;return}
    const result={version:1,perRow:num(l.perRow,4,1,8),gap:num(l.gap,3,0,20),
      chordSize:num(l.chordSize,11,7,16),numbers:l.numbers!==false,entries:[]};
    if(['both','chords','bass'].includes(l.mode))result.mode=l.mode;
    for(const key of ['title','subtitle'])if(l[key])result[key]=cleanText(l[key]);
    for(const row of l.entries.slice(0,limit)){
      if(row?.source===null){
        if(!Number.isInteger(row.beats)||row.beats<1||row.beats>8)continue
      }else if(!Number.isInteger(row?.source)||!chart.bars[row.source])continue;
      const e={source:row.source};
      if(e.source===null)e.beats=row.beats;
      const ticks=(e.beats??chart.bars[e.source].beats)*4;
      if(Array.isArray(row.bass))e.bass=cleanEvents(row.bass,ticks,true);
      if(Array.isArray(row.chords))e.chords=cleanEvents(row.chords,ticks,false);
      for(const k of ['repeatStart','repeatEnd','double'])if(row[k]===true)e[k]=true;
      if(row.width)e.width=num(row.width,100,50,200);
      for(const [k,allowed] of Object.entries({ending:endings,sign:signs,jump:jumps,break:['','line','page']})){
        if(fixed(row[k],allowed))e[k]=row[k]
      }
      for(const key of ['section','cue'])if(row[key])e[key]=cleanText(row[key]);
      if(Array.isArray(row.notes))e.notes=row.notes.slice(0,12).map(cleanText);
      result.entries.push(e)
    }
    if(result.entries.length)chart.printLayout=result;
    else delete chart.printLayout
  }
  function sourceEdit(l,index,insert){
    if(!l)return;
    const a=l.entries;
    if(insert){
      const after=a.findIndex(e=>e.source===index-1);
      const next=a.findIndex(e=>e.source!==null&&e.source>=index);
      a.forEach(e=>{if(e.source!==null&&e.source>=index)e.source++});
      if(a.length<limit)a.splice(after>=0?after+1:next<0?a.length:next,0,{source:index})
    }else{
      l.entries=a.filter(e=>e.source!==index);
      l.entries.forEach(e=>{if(e.source!==null&&e.source>index)e.source--});
      if(!l.entries.length)l.entries.push({source:0})
    }
  }

  function textFor(chart,l,key){
    const [bar,field]=key.split(':');
    if(!field){
      const title=bar==='title';
      const text=title?chart.title:[chart.artist,chart.key,chart.bpm+' BPM',chart.beats+'/4'].filter(Boolean).join('   ·   ');
      return {text,size:title?24:12,bold:title,italic:!title,...l[bar]}
    }
    const e=l.entries[+bar];
    if(!e)return null;
    if(field.startsWith('n'))return {text:'',size:11,...e.notes?.[+field.slice(1)]};
    const section=field==='section';
    return {text:String(chart.bars[e.source]?.[field]||'').slice(0,240),
      size:section?13:11,bold:section,italic:!section,...e[field]}
  }
  function updateText(l,key,update){
    const [bar,field]=key.split(':');
    const e=l.entries[+bar];
    if(!field)Object.assign(l[bar]??={},update);
    else if(field.startsWith('n'))Object.assign(e.notes[+field.slice(1)],update);
    else Object.assign(e[field]??={},update)
  }
  // Coordinates use the same 1200 by 1697 page in the editor and WKWebView.
  // Font sizes are specified in physical points, and row gaps in millimetres.
  let context;
  function measure(t,maxWidth){
    context??=document.createElement('canvas').getContext('2d');
    const px=t.size*pt;
    context.font=(t.italic?'italic ':'')+(t.bold?'bold ':'')+px+'px "Times New Roman"';
    const width=s=>context.measureText(s).width;
    const lines=[];
    for(const paragraph of t.text.split(/\r?\n/)){
      let line='';
      for(const word of paragraph.split(/\s+/).filter(Boolean)){
        if(line&&width(line+' '+word)>maxWidth){lines.push(line);line=''}
        if(width(word)<=maxWidth){line+=(line?' ':'')+word;continue}
        for(const letter of word){
          if(width(line+letter)>maxWidth){lines.push(line);line=''}
          line+=letter
        }
      }
      lines.push(line)
    }
    const lineHeight=px*1.14;
    return {lines,px,w:Math.ceil(Math.max(8,...lines.map(width)))+2,h:lineHeight*lines.length,lineHeight}
  }
  function textSVG(item){
    const {key,t,x,y,lines,px,w,h,lineHeight,center}=item;
    const anchor=center?'middle':'start';
    const tx=center?w/2:0;
    return '<g data-text="'+key+'" transform="translate('+x+' '+y+')">'+
      '<rect class="text-hit" x="-4" y="-2" width="'+(w+8)+'" height="'+(h+4)+'" fill="transparent"/>'+
      '<text font-size="'+px+'" text-anchor="'+anchor+'" font-weight="'+(t.bold?700:400)+
      '" font-style="'+(t.italic?'italic':'normal')+'" text-decoration="'+(t.underline?'underline':'none')+'">'+
      lines.map((s,i)=>'<tspan x="'+tx+'" y="'+(px*.87+lineHeight*i)+'">'+esc(s)+'</tspan>').join('')+'</text></g>'
  }
  function symbol(type,x,y){
    if(!type)return '';
    const shape=type==='Coda'?
      '<ellipse rx="11" ry="12.5" stroke="black" stroke-width="3.5" fill="none"/><path d="M-18 0H18M0 -19V19" stroke="black" stroke-width="2.1"/>':
      '<g transform="rotate(-17)"><path d="M6 -11C6 -19 -8 -18 -8 -10C-8 -3 8 1 8 9C8 18 -6 19 -6 11" fill="none" stroke="black" stroke-width="4"/><circle cx="6" cy="-11" r="3.2"/><circle cx="-6" cy="11" r="3.2"/></g>'+
      '<path d="M-13 14L13 -14" stroke="black" stroke-width="1.8"/><circle cx="-11" cy="-2" r="2.3"/><circle cx="11" cy="2" r="2.3"/>';
    return '<g class="sign" aria-label="'+type+'" transform="translate('+x+' '+y+')">'+shape+'</g>'
  }
  function endingMarks(l,startIndex,row,bounds,y,excerptStart){
    let out='';
    for(let i=0;i<row.length;i++){
      const n=row[i].ending;
      if(!n)continue;
      const start=i,first=startIndex+i;
      while(i+1<row.length&&row[i+1].ending===n&&!row[i].repeatEnd)i++;
      const x=bounds[start].left+1, right=bounds[i].right-2;
      const begins=first===excerptStart||l.entries[first-1]?.ending!==n||l.entries[first-1]?.repeatEnd;
      const ends=row[i].repeatEnd;
      out+='<g class="ending" fill="black"><path stroke="black" stroke-width="1.8" fill="none" d="M'+x+' '+(y+(begins?23:0))+'V'+y+'H'+right+(ends?'v23':'')+'"/>';
      if(begins)out+='<text x="'+(x+7)+'" y="'+(y+22)+'" font-size="21" font-weight="bold">'+n+'.</text>';
      out+='</g>'
    }
    return out
  }
  function systemSVG(chart,l,mode,start,row,onBounds,excerpt){
    return drawSystem(row.map(e=>barFor(chart,e)),{start,mode,key:chart.key,
      musicSpace:excerpt?.space,showMeter:start===excerpt?.first,fragment:!!excerpt,
      prevBeats:start?barFor(chart,l.entries[start-1]).beats:null,last:start+row.length===l.entries.length,
      numbers:l.numbers,compact:true,printBars:row,chordSize:l.chordSize*pt,onBounds})
  }
  function makeRow(chart,l,mode,start,row,excerpt){
    let bounds;
    let svg=systemSVG(chart,l,mode,start,row,b=>bounds=b,excerpt);
    const width=excerpt?bounds.at(-1).right+1:staff;
    // Use one SVG viewport for the whole excerpt, including ledger lines.
    if(!excerpt)svg=svg.replace('width="100%"','width="1080" height="145"');
    // Text occupies a separate strip above directions, voltas and chord symbols.
    // Nearby labels share the available space and wrap before the next label.
    const labels=[],marks=[];
    row.forEach((e,i)=>{
      const keys=['section','cue',...(e.notes||[]).map((_,k)=>'n'+k)];
      const items=keys.map(k=>({key:(start+i)+':'+k,t:textFor(chart,l,(start+i)+':'+k)})).filter(a=>a.t.text.trim());
      if(items.length)labels.push({left:bounds[i].left+2,items});
      if(e.sign||e.jump)marks.push(i)
    });
    let y=0;
    const texts=[];
    labels.forEach(({left,items},i)=>{
      const next=labels.slice(i+1).find(label=>label.items.some(a=>!a.t.free));
      const room=(next?.left??width)-left-8;
      let x=0,top=0,height=0;
      for(const item of items){
        const {key,t}=item;
        const metrics=measure(t,Math.min(staff,Math.max(165,room,t.size*pt*7)));
        if(t.free&&t.x!=null){
          // Text created on blank paper has no slot in the system above
          // the staff. Dragging an existing heading keeps its slot stable.
          texts.push({key,t,...metrics,x:0,y:0});continue
        }
        if(x&&x+metrics.w>room){top+=height+3;x=height=0}
        // With many narrow bars a wide label needs a line of its own.
        const inset=Math.max(0,Math.min(left+x,width-metrics.w));
        const conflict=texts.filter(o=>!o.t.free&&o.x+o.w+8>inset&&o.y+o.h>top&&o.x<inset+metrics.w+8);
        if(conflict.length){top=Math.max(...conflict.map(o=>o.y+o.h))+4;x=height=0}
        texts.push({key,t,...metrics,x:inset,y:top});
        x+=metrics.w+19;height=Math.max(height,metrics.h);y=Math.max(y,top+height)
      }
    });
    let out='';
    if(marks.length){
      y+=4;
      for(const i of marks){
        const {left,right}=bounds[i],e=row[i];
        out+=symbol(e.sign,left+19,y+19);
        if(e.jump){
          const room=right-left-(e.sign?48:7);
          const size=Math.max(11,Math.min(23,room/(e.jump.length*.52)));
          out+='<text class="jump" font-size="'+size+'" text-anchor="end" font-style="italic" font-weight="bold" x="'+(right-3)+'" y="'+(y+27)+'">'+e.jump+'</text>'
        }
      }
      y+=40
    }
    if(row.some(e=>e.ending)){
      y+=5;out+=endingMarks(l,start,row,bounds,y,excerpt?.first);y+=30
    }
    const musicY=y-bounds[0].musicTop;
    out+='<g transform="translate(0 '+musicY+')">'+svg+'</g>';
    return {start,row,bounds,texts,musicY,out,height:musicY+bounds[0].musicBottom}
  }

  function position(item,x,y,page,count){
    return {x:Math.round(clamp(x,22,W-22-item.w)),y:Math.round(clamp(y,22,H-22-item.h)),
      page:clamp(page,0,count-1)}
  }
  function render(chart,l,mode,editing=false){
    const pages=[{rows:[],texts:[]}],texts=new Map(),bars=[];
    let y=52;
    for(const key of ['title','subtitle']){
      const t=textFor(chart,l,key);
      if(!t.text.trim())continue;
      const metrics=measure(t,staff);
      texts.set(key,{key,t,...metrics,center:true,base:0,x:(W-metrics.w)/2,y});
      y+=metrics.h+7
    }
    y+=22;
    const entries=l.entries;
    for(let i=0;i<entries.length;){
      let end=i+1;
      while(end<entries.length&&end-i<l.perRow&&!entries[end-1].break)end++;
      const part=makeRow(chart,l,mode,i,entries.slice(i,end));
      if((i&&entries[i-1].break==='page')||y+part.height>H-86){
        pages.push({rows:[],texts:[]});y=margin
      }
      const page=pages.length-1,here=pages[page];
      const grips=[];
      part.bounds.forEach((b,j)=>{
        bars.push({page,part,j,x:margin+b.left,y:y+part.musicY+b.top});
        if(editing&&j<part.row.length-1){
          grips.push('<rect data-edge-bar="'+(i+j)+'" x="'+(b.right-8)+'" y="'+(part.musicY+b.top-7)+'" width="16" height="'+(b.bottom-b.top+14)+'" fill="transparent"><title>Drag to resize neighbouring bars</title></rect>')
        }
      });
      here.rows.push('<g transform="translate('+margin+' '+y+')">'+part.out+grips.join('')+'</g>');
      for(const item of part.texts)texts.set(item.key,{...item,base:page,x:margin+item.x,y:y+item.y});
      y+=part.height+mm*l.gap;i=end
    }
    for(const item of texts.values()){
      const {t,base}=item;
      Object.assign(item,position(item,t.x??item.x,t.y??item.y,base+(t.page||0),pages.length));
      pages[item.page].texts.push(textSVG(item))
    }
    const title=textFor(chart,l,'title').text.replace(/\s+/g,' ').slice(0,70);
    const kind={both:'Bass + chords',chords:'Chords',bass:'Bass'}[mode];
    const sheets=pages.map(({rows,texts},i)=>{
      const footer='<g font-size="18"><text x="60" y="1650" font-style="italic">'+esc(title)+'</text>'+
        '<text x="1140" y="1650" text-anchor="end">'+(i+1)+' / '+pages.length+'</text></g>';
      return '<svg class="sheet" data-page="'+i+'" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1697" width="1200" height="1697" font-family="Times New Roman" color="black" fill="black">'+
        '<rect width="1200" height="1697" fill="white"/>'+rows.join('')+footer+texts.join('')+'</svg>'
    });
    return {sheets,texts,bars,title:(title||chart.title)+' — '+kind}
  }
  // Redistribute the two flexible widths while keeping their sum constant.
  // This leaves the other barlines in the system where the player put them.
  function resize({part,j},delta){
    const [a,b]=part.bounds.slice(j,j+2);
    const w=part.row[j].width||100,v=part.row[j+1].width||100;
    const scale=(b.right-a.left-a.fixed-b.fixed)/(a.weight+b.weight);
    const x=scale*a.weight/w,y=scale*b.weight/v;
    const dx=clamp(delta,Math.max((50-w)*x,(v-200)*y),Math.min((200-w)*x,(v-50)*y));
    return {first:Math.round(w+dx/x),second:Math.round(v-dx/y),dx}
  }
  // Work from the printed order, including copies, blanks and local overrides.
  // Row and page breaks separate systems but introduce no page furniture.
  function* excerptRows(chart,l,mode,view,first,last){
    for(let start=first;start<=last;){
      const {part,j}=view.bars[start];
      const end=Math.min(last+1,part.start+part.row.length);
      const space=part.bounds.slice(j,j+end-start).reduce((sum,b)=>sum+b.right-b.left-b.fixed,0);
      const row=makeRow(chart,l,mode,start,l.entries.slice(start,end),{first,space});
      let out=row.out;
      for(const item of row.texts){
        if(item.t.x==null){out+=textSVG(item);continue}
        // A dragged label belongs to its printed measure. Translate its
        // offset from the old staff to the new one, even across a page break.
        const i=Number(item.key.split(':')[0]),before=view.bars[i],after=row.bounds[i-start];
        const old=view.texts.get(item.key);
        const x=after.left+old.x-before.x;
        const y=row.musicY+after.top+old.y-before.y;
        out+=textSVG({...old,x,y})
      }
      yield out;
      start=end
    }
  }
  return {blank,clean,barFor,sourceEdit,render,excerptRows,position,resize,textFor,updateText,limit,signs,jumps,endings}
})();

function printLayout(){
  const {sheets,title}=printScore.render(doc,doc.printLayout||printScore.blank(doc),mode);
  const css='<style>*{box-sizing:border-box}body{margin:0}section{width:1200px;height:1697px;overflow:hidden}svg.sheet{display:block;width:100%;height:100%}</style>';
  const html='<!doctype html><meta charset="utf-8">'+css+sheets.map(s=>'<section>'+s+'</section>').join('');
  return {html,pages:sheets.length,title}
}

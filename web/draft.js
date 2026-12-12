// Lightweight offline estimate for a browser tab with no native audio worker.
// All analysis uses the decoded samples. Nothing is played or sent elsewhere.
(() => {
  'use strict';
  const tau = 2*Math.PI;
  const zeros = n => new Float64Array(n);
  const sum = a => a.reduce((x,v) => x+v,0);
  const argmax = a => a.reduce((i,x,j) => x>a[i]?j:i,0);
  const quantile = (a,q) => [...a].sort((a,b) => a-b)[Math.floor((a.length-1)*q)];
  const unit = a => { const length=Math.hypot(...a)||1; return a.map(x => x/length); };
  const dot = (a,b) => a.reduce((x,v,i) => x+v*b[i],0);
  const round = t => Math.round(t*1e6)/1e6;

  // Reuse a radix-2 FFT and its twiddle factors across all windows of a given size.
  function spectrum(size, width, tapered=true) {
    const re=zeros(size), im=zeros(size), mag=zeros(size/2);
    const cos=mag.map((_,i)=>Math.cos(tau*i/size)), sin=mag.map((_,i)=>Math.sin(tau*i/size));
    const win=zeros(width).map((_,i)=>tapered ? .5-.5*Math.cos(tau*i/(width-1)) : 1);
    const reversed=new Uint32Array(width);
    for(let i=1;i<width;i++) reversed[i]=(reversed[i>>1]>>1)+(i%2)*size/2;
    return (signal,first=0) => {
      re.fill(0); im.fill(0);
      for(let i=0;i<width;i++) re[reversed[i]]=(signal[first+i]||0)*win[i];
      for(let half=1;half<size;half*=2) {
        const stride=size/(2*half);
        for(let base=0;base<size;base+=2*half) for(let j=0;j<half;j++) {
          const a=base+j,b=a+half,c=cos[j*stride],s=sin[j*stride];
          const x=c*re[b]+s*im[b],y=c*im[b]-s*re[b];
          re[b]=re[a]-x; im[b]=im[a]-y;
          re[a]+=x; im[a]+=y;
        }
      }
      for(let i=0;i<mag.length;i++) mag[i]=Math.sqrt(re[i]*re[i]+im[i]*im[i]);
      return mag;
    };
  }

  // Positive spectral changes are stronger on attacks than during long sustains.
  async function onsets(signal,sr,report) {
    const hop=Math.round(sr/100), rate=sr/hop, n=Math.ceil(signal.length/hop);
    const fft=spectrum(256,256), prev=zeros(128), flux=zeros(n), level=zeros(n);
    for(let i=0;i<n;i++) {
      if(i%1500===0) await report(.06+.31*i/n,'Finding the beat');
      const mag=fft(signal,i*hop-128);
      for(let j=1;j<128;j++) {
        const v=Math.log1p(12*mag[j]);
        flux[i]+=Math.max(0,v-prev[j])*(j<7?5:j<26?2:1);
        prev[j]=v;
        level[i]+=mag[j]*mag[j];
      }
    }
    return {flux,rate,level};
  }

  function tempo({flux,rate}) {
    // Limit tempo search to the opening minutes to bound FFT memory.
    const n=Math.min(flux.length,32768), size=2**Math.ceil(Math.log2(Math.max(32768,n*8)));
    const x=flux.slice(0,n), avg=sum(x)/n;
    for(let i=0;i<n;i++) x[i]-=avg;
    const spec=spectrum(size,n,false)(x);
    const peak=spec[argmax(spec)]||1, ac=zeros(Math.ceil(rate*5));
    for(let lag=0;lag<ac.length;lag++) {
      let v=0;
      for(let i=lag;i<n;i++) v+=x[i]*x[i-lag];
      ac[lag]=v;
    }
    const interp=(a,pos)=>{ const i=Math.floor(pos); return a[i]+(a[i+1]-a[i])*(pos-i); };
    const energy=b=>interp(spec,b*size/(rate*60))/peak;
    const periodic=b=>interp(ac,rate*60/b)/(ac[0]||1);
    let best=-Infinity, bpm=120;
    for(let k=53*40;k<=210*40;k++) {
      const b=k/40, prior=Math.exp(-.24*Math.log2(b/112)**2);
      const score=prior*(.08+.60*periodic(b)+.25*periodic(b/2)+.15*periodic(b/4)
        +.48*energy(b)+.27*energy(b*2)+.14*energy(b/2)+.11*energy(b*4));
      if(score>best) { best=score; bpm=b; }
    }
    const start=bpm-Math.min(1.5,85*rate/n), stop=2*bpm-start;
    best=.1;
    for(let b=start;b<stop;b+=.01) {
      const score=.5*energy(b)+.30*energy(2*b)+.1*energy(.5*b)+.1*energy(4*b);
      if(score>best) { best=score; bpm=b; }
    }
    return Math.abs(bpm-Math.round(bpm))<Math.min(.32,10*rate/n) ? Math.round(bpm) : Math.round(bpm*100)/100;
  }

  function firstBeat({flux,rate},beat) {
    const bins=96, hist=zeros(bins), smooth=zeros(bins);
    const threshold=.22*flux[argmax(flux)], first=flux.findIndex(v=>v>threshold);
    for(let i=0;i<flux.length;i++) hist[Math.round(i*bins/(rate*beat))%bins]+=flux[i];
    for(let i=0;i<bins;i++) for(let j=-12;j<=12;j++)
      smooth[i]+=hist[(i+j+bins)%bins]*Math.exp(-.5*(j*beat/(bins*.016))**2);
    const phase=argmax(smooth)/bins;
    return Math.max(0,round((phase+Math.round(first/(rate*beat)-phase))*beat));
  }

  // Sample a harmonic series at each bass pitch. Subtract nearby spectral
  // energy to discount broad, untuned kick and tom hits in a full mix.
  function analyzer(sr,step,direct) {
    const n=2048, width=Math.min(n,Math.floor(sr*Math.min(.255,.94*step)));
    const fft=spectrum(n,width), bin=sr/n, side=Math.ceil(2*n/width);
    const freqs=zeros(direct?38:31).map((_,i)=>440*2**((23+i-69)/12)/bin);
    const weights=[1,.72,.52,.33,.23,.17];
    return (signal,time) => {
      const mag=fft(signal,Math.round(time*sr-width/2));
      const chroma=zeros(12), low=zeros(12), scores=zeros(freqs.length);
      const limit=Math.min(n/2-side-2,Math.floor(1500/bin));
      for(let i=2;i<=limit;i++) {
        const v=mag[i], left=mag[i-1], right=mag[i+1];
        if(v<=left || v<right || v<1e-6) continue;
        const freq=(i+.5*(left-right)/(left-2*v+right))*bin;
        if(freq<29) continue;
        const pitch=69+12*Math.log2(freq/440), m=Math.round(pitch);
        const edge=((mag[i-side]||0)+mag[i+side])/2;
        const strength=Math.max(0,v-1.6*edge)/width*Math.exp(-.5*((pitch-m)/.25)**2);
        chroma[m%12]+=strength**.82*Math.min(1,Math.max(.15,(pitch-38)/17));
        if(m<=50) low[m%12]+=strength;
      }
      for(let p=0;p<freqs.length;p++) {
        let total=0;
        for(let h=1;h<=weights.length;h++) {
          const f=freqs[p]*h, i=Math.round(f), d=f-i;
          if(i+side>=mag.length) break;
          const a=mag[i-1],b=mag[i],c=mag[i+1];
          const peak=b+.5*d*(c-a+d*(c+a-2*b));
          const edge=((mag[i-side]||0)+mag[i+side])/2;
          const value=Math.max(0,peak-(direct ? .3 : 1.04)*edge);
          if(h===1 && f*bin<150) total+=.24*value;
          total+=weights[h-1]*value;
        }
        scores[p]=total/width;
      }
      const best=argmax(scores), power=scores[best];
      const next=scores.reduce((m,x,j)=>j===best ? m : Math.max(m,x),0);
      return {chroma,low,scores,midi:best+23,power,margin:1-next/(power||1)};
    };
  }

  function grid(pulse,frames,offset,beat,beats,perBeat,detect,direct) {
    const {flux,level,rate}=pulse, count=Math.ceil(frames.length/perBeat);
    const attacks=zeros(count), levels=zeros(count), harmony=[];
    for(let i=0;i<count;i++) {
      const t=offset+i*beat;
      for(let j=Math.max(0,Math.floor((t-.13*beat)*rate));j<Math.min(flux.length,(t+.87*beat)*rate);j++) {
        attacks[i]=Math.max(attacks[i],flux[j]);
        if(j/rate>t+.1*beat) levels[i]+=level[j];
      }
      const c=zeros(12);
      for(const f of frames.slice(i*perBeat,(i+1)*perBeat)) add(c,f.chroma);
      harmony.push(unit(c));
    }
    const median=quantile(attacks,.5);
    const floor=Math.max(.44*median,.12*attacks[argmax(attacks)]);
    const medianLevel=quantile(levels,.5);
    let end=count;
    while(end>beats && attacks[end-1]<floor && (!direct || levels[end-1]<medianLevel*.04)) end--;
    const breaks=new Set(), quiet=.075*medianLevel;
    // A two-beat stop is plausible if the following phrase matches a
    // previously heard four-bar passage at the adjusted phase.
    if(detect && beats===4) for(let i=18;i<=end-16;i+=2) {
      if((i-2*breaks.size)%4!==2 || Math.max(levels[i-1],levels[i-2])>quiet ||
        levels[i]<4*quiet || attacks[i]<.6*median) continue;
      const best=[0,0];
      for(let j=0;j<=i-16;j+=2) {
        let match=0;
        for(let k=0;k<16;k++) match+=dot(harmony[i+k],harmony[j+k]);
        const phase=(j/2)%2;
        best[phase]=Math.max(best[phase],match/16);
      }
      if(best[0]>Math.max(.74,best[1]+.09)) breaks.add(i-2);
    }
    const bars=[];
    for(let i=0;i<end;) {
      const length=breaks.has(i)?2:beats;
      bars.push({start:round(offset+i*beat),end:round(offset+(i+length)*beat),
        beats:length,notes:[],chords:[],section:'',cue:''});
      i+=length;
    }
    return bars;
  }

  function add(a,b) { for(let i=0;i<a.length;i++) a[i]+=b[i]; }
  const sharp='C C# D D# E F F# G G# A A# B'.split(' ');
  const flat='C Db D Eb E F Gb G Ab A Bb B'.split(' ');
  function harmony(bars,frames,stride,direct) {
    const items=[];
    let cursor=0;
    for(const bar of bars) {
      const ticks=bar.beats*4, span=ticks>=16 && !(bar.beats%2) ? ticks/2 : ticks;
      for(let at=0;at<ticks;at+=span) {
        const chroma=zeros(12),low=zeros(12);
        for(const f of frames.slice(cursor,cursor+span/stride)) {add(chroma,f.chroma);add(low,f.low);}
        const strength=(sum(chroma)+sum(low))*stride/span;
        cursor+=span/stride;
        const x=unit(chroma), bass=unit(low);
        const scores=zeros(24).map((_,i)=>{
          const c=n=>x[(i+n)%12], minor=i>=12;
          return c(0)+.85*c(7)+.75*c(minor?3:4)-.25*c(minor?4:3)+.86*bass[i%12];
        });
        items.push({bar,at,scores,x,strength});
      }
    }
    const threshold=Math.max(1e-6,.38*quantile(items.map(f=>f.strength),.5));
    const active=items.filter(f=>f.strength>threshold);
    const keyScores=zeros(24);
    const diatonic=(key,chord)=>{
      const relative=(key+(key>=12?3:0))%12;
      return (chord>=12?[2,4,9]:[0,5,7]).includes((chord+12-relative)%12);
    };
    for(const f of active) {
      const winner=argmax(f.scores);
      for(let i=0;i<24;i++) {
        const major=(i+(i>=12?3:0))%12;
        const fit=[0,2,4,5,7,9,11].reduce((s,d)=>s+f.x[(major+d)%12],0);
        keyScores[i]+=fit+.65*f.x[i%12]+(diatonic(i,winner) ? .6 : 0)+(i<12 ? .04 : 0);
        if(winner===i && (f===active[0] || f===active.at(-1))) keyScores[i]+=.16*active.length;
      }
    }
    const key=argmax(keyScores),relative=(key+(key>=12?3:0))%12;
    const names=[1,3,5,8,10].includes(relative)?flat:sharp;
    const name=i=>names[i%12]+(i>=12?'m':'');
    // When the bass drops out, an exposed repeat can reveal a missing
    // chord root. Compare nearby four-bar returns with similar harmony.
    const normalized=items.map(f=>{
      const mean=sum(f.x)/12;
      return unit(f.x.map(x=>x-mean));
    });
    if(!direct) for(let j=0;j<items.length;j++) {
      const f=items[j];
      if(f.strength<=threshold) continue;
      const next=items[j+1];
      const scores=f.scores.map((s,i)=>s+(diatonic(key,i) ? .32 : 0));
      if(!f.at && next?.at && next.strength>threshold)
        for(let i=0;i<24;i++) scores[i]+=.6*next.scores[i];
      if(!f.at && f.strength<threshold*3) {
        const support=zeros(24);
        let total=0;
        for(let k=Math.max(j%8,j-128);k<Math.min(items.length,j+129);k+=8) {
          if(k===j || items[k].strength<=f.strength) continue;
          let similarity=0, size=0;
          for(let offset=-3;offset<=4;offset++) {
            const a=normalized[j+offset], b=normalized[k+offset];
            if(a && b) { similarity+=dot(a,b); size++; }
          }
          const weight=Math.max(0,similarity/size-.28)**2*items[k].strength;
          total+=weight;
          for(let q=0;q<24;q++) support[q]+=weight*items[k].scores[q];
        }
        if(total>0) for(let q=0;q<24;q++) scores[q]+=support[q]/(total+threshold*.25);
      }
      const best=argmax(scores), prev=f.bar.chords[0];
      if(!prev || (f.strength>.65*items[j-1].strength && scores[best]>scores[prev.index]+.52))
        f.bar.chords.push({at:f.at,name:name(best),index:best});
    }
    for(const bar of bars) for(const c of bar.chords) delete c.index;
    return name(key);
  }

  function bassNotes(bars,frames,stride,direct) {
    const reference=Math.max(.00001,quantile(frames.map(f=>f.power),.9));
    // A pluck surrounded by other clear bass notes can be much quieter
    // than an isolated hit. A stricter gate on lone hits suppresses drums.
    const floor=reference*(direct ? .10 : .32);
    if(!direct) for(let j=0;j<frames.length;j++) {
      if(frames[j].power>=reference*.40) continue;
      const nearby=frames.slice(Math.max(0,j-2),j+3);
      if(!nearby.some(f=>f.power>reference*.54)) frames[j].power=0;
    }
    // Two close spectral candidates an octave apart often trade places in
    // dense mixes. Use neighboring octave pairs as evidence for the register.
    const pairs=frames.map((f,i)=>f.power>floor && frames[i+1]?.power>floor &&
      frames[i+1].midi-f.midi===12);
    if(!direct) for(let i=0;i<frames.length-1;i+=2) {
      const a=frames[i],b=frames[i+1];
      if(Math.min(a.power,b.power)<floor || b.midi-a.midi===12) continue;
      let neighbors=0;
      for(let k=Math.max(0,i-20);k<Math.min(frames.length-1,i+22);k+=2)
        if(pairs[k]) neighbors++;
      if(neighbors<3 || frames.slice(Math.max(0,i-2),i+4).filter(f=>f.power>=floor*.8).length<4) continue;
      const rank=a.scores.slice(0,-12).map((s,j)=>s*b.scores[j+12]);
      const p=argmax(rank);
      if(rank[p]>.41*a.power*b.power) { a.midi=p+23;b.midi=p+35;a.margin=b.margin=0; }
    }
    let i=0;
    for(const bar of bars) for(let at=0;at<bar.beats*4;at+=stride,i++) {
      const f=frames[i],prev=bar.notes.at(-1);
      if(!f || f.power<floor) continue;
      const held=prev && prev.at+prev.len===at && prev.midi===f.midi;
      if(held && f.power<frames[i-1].power*1.35 && !f.attack) prev.len+=stride;
      else {
        const n={at,len:stride,midi:f.midi};
        if(f.margin<.09 || f.power<reference*.55 || (!direct && f.midi>47)) n.review=true;
        bar.notes.push(n);
      }
    }
  }

  globalThis.draftChart=async function draftChart(buffer,options={},progress=()=>{}) {
    const report=async (fraction,label)=>{
      progress(fraction,label);
      await new Promise(resolve=>setTimeout(resolve,0));
    };
    await report(.01,'Reading audio');
    const left=buffer.getChannelData(0), right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
    const sr=Math.min(buffer.sampleRate,5512.5), skip=buffer.sampleRate/sr;
    const signal=new Float32Array(Math.floor(left.length/skip));
    let peak=0;
    for(let i=0;i<signal.length;i++) {
      if(i && i%1000000===0) await report(.01+.05*i/signal.length,'Reading audio');
      const start=Math.floor(i*skip),end=Math.floor((i+1)*skip);
      let v=0;
      for(let j=start;j<end;j++) v+=left[j]+right[j];
      signal[i]=v/((end-start)*2); peak=Math.max(peak,Math.abs(signal[i]));
    }
    if(buffer.duration<2 || peak<1e-5) throw Error('Choose a recording with at least two seconds of audible music.');
    const pulse=await onsets(signal,sr,report);
    await report(.38,'Setting the bar lines');
    const bpm=options.bpm==null?tempo(pulse):Number(options.bpm);
    const beats=Number(options.beats||4), division=Number(options.division||8);
    if(!(bpm>=10 && bpm<=500 && Number.isInteger(beats) && beats>=1 && beats<=8 && [4,8,16].includes(division)))
      throw Error('Invalid tempo, meter or note grid.');
    const beat=60/bpm,offset=options.offset==null?firstBeat(pulse,beat):Number(options.offset);
    if(!(offset>=0 && offset<buffer.duration)) throw Error('The first beat must be inside the recording.');
    const direct=!!options.direct, step=beat*4/division, stride=16/division;
    const analyze=analyzer(sr,step,direct), frames=[];
    const count=Math.max(1,Math.ceil((buffer.duration-offset)/step-.15));
    const attackFloor=Math.max(quantile(pulse.flux,.93),pulse.flux[argmax(pulse.flux)]*.08);
    if(options.passage){
      const bars=options.passage.map(([start,end,beats])=>({start,end,beats,notes:[]}));
      for(const b of bars){
        const width=(b.end-b.start)*stride/(b.beats*4);
        for(let i=0;i<b.beats*4;i+=stride){
          const t=b.start+i/stride*width, f=analyze(signal,t+.52*width), k=Math.round(t*pulse.rate);
          f.attack=pulse.flux.slice(Math.max(0,k-3),k+4).some(v=>v>attackFloor);
          frames.push(f)
        }
      }
      bassNotes(bars,frames,stride,direct);
      return {bars,division}
    }
    for(let i=0;i<count;i++) {
      if(i%120===0) await report(.43+.48*i/count,'Listening for bass notes');
      const t=offset+i*step, frame=analyze(signal,t+.52*step);
      const onset=Math.round(t*pulse.rate);
      frame.attack=pulse.flux.slice(Math.max(0,onset-3),onset+4).some(v=>v>attackFloor);
      frames.push(frame);
    }
    await report(.93,'Estimating chords and key');
    const bars=grid(pulse,frames,offset,beat,beats,division/4,options.detectBreaks!==false,direct);
    const key=harmony(bars,frames,stride,direct);
    bassNotes(bars,frames,stride,direct);
    bars[0].section='Start';
    progress(1,'Draft ready');
    return {bars,division,beats,bpm,key:options.key||key,detectedKey:key,offset,automatic:true,direct};
  };
})();

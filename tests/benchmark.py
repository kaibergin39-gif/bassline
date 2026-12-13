"""Reproducible, offline chart benchmarks. Never calls a cloud provider.

Run with --idmt PATH/IDMT-SMT-BASS-SINGLE-TRACKS.zip for the additional
Fraunhofer test. Reference onsets, offsets and pitches come from the XML.
Only the supplied beat grid is passed to the engines. Results describe
note extraction + quantization on a known grid, not beat or stem quality.
"""
import argparse
import contextlib
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
import time
import wave
import xml.etree.ElementTree as ET
import zipfile

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'engine'))
import catalogue
import transcribe

SR = 44100
IDMT_HASH = 'fdc36effc0377aa065d6cb378bebd54a817e51f4d65c3531c54a1e8848400fcb'
LOCAL = ('bassline','basicpitch','filobass','tsumugi','crepe','muscriptor','muscriptor_large')
COMBINED = ('consensus','expert','previous')
DEFAULT = ROOT / 'output' / 'Benchmark'


def read_pcm(contents):
    with wave.open(io.BytesIO(contents)) as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (SR, 1, 2):
            raise ValueError('Expected mono 44.1 kHz PCM16.')
        return np.frombuffer(w.readframes(w.getnframes()), '<i2').astype('f') / 32768


def reference_events(bars):
    for bar in bars:
        tick = (bar['end']-bar['start'])/(4*bar['beats'])
        for n in bar['notes']:
            yield (bar['start'] + n['at']*tick, bar['start']+(n['at']+n['len'])*tick,n['midi'])


def generated(folder):
    """Make both the editable chart and the audio from one unambiguous score."""
    patterns = [
        ('Open strings', [(0,4,28),(4,4,33),(8,4,38),(12,4,43)]),
        ('Replucks', [(i,2,33) for i in range(0,16,2)]),
        ('Rests', [(0,2,35),(6,2,38),(10,1,33),(12,3,28)]),
        ('Hold', [(0,16,31)]),
        ('Octaves', [(i,2,28+12*((i//2)%2)) for i in range(0,16,2)]),
        ('Fill', [(i,1,p) for i,p in enumerate([28,30,31,33,35,36,38,40,43,42,40,38,36,35,33,30])]),
        ('Low B', [(0,4,23),(4,4,28),(8,4,30),(12,4,35)]),
        ('Offbeats', [(2,4,33),(6,2,35),(9,2,31),(12,4,28)])]
    bars = [dict(start=i*2,end=i*2+2,beats=4,section=label,cue='',chords=[],
                 notes=[dict(at=at,len=length,midi=pitch) for at,length,pitch in data])
            for i,(label,data) in enumerate(patterns)]
    truth = list(reference_events(bars))
    pcm = np.zeros(2 * len(bars) * SR)
    for i,(s,e,pitch) in enumerate(truth):
        left,right=round(s*SR),round(e*SR)
        t=np.arange(right-left)/SR
        phase=2*np.pi*440*2**((pitch-69)/12)*t
        pluck=sum(weight*np.sin(phase*h) for h,weight in enumerate((.52,.23,.1,.06,.025),1))
        env=np.minimum(1,t*500)*np.exp(-1.3*t)*np.minimum(1, (e-s-t)*95)
        pcm[left:right]=pluck*env*(.78+.18*(i%2))
    wav=folder / 'Bass check.wav'
    with wave.open(str(wav),'wb') as w:
        w.setparams((1,2,SR,len(pcm),'NONE','not compressed'))
        w.writeframes(np.rint(pcm*32767).astype('<i2').tobytes())
    chart=dict(title='Bass check', artist='Bassline', bpm=120,offset=0,beats=4,key='G',
               bars=bars,direct=True,division=16,audioPath=str(wav.resolve()))
    (folder/'Bass check.basschart').write_text(json.dumps(chart,indent=2))
    return 'generated','control',read_pcm(wav.read_bytes()),bars,truth


def idmt_cases(path):
    if path.stat().st_size != 20499169 or hashlib.sha256(path.read_bytes()).hexdigest()!=IDMT_HASH:
        raise ValueError('Use the original IDMT-SMT-BASS-SINGLE-TRACKS.zip from Zenodo record 7544099.')
    with zipfile.ZipFile(path) as archive:
        for i in range(1,18):
            name=f'{i:03}'
            audio=read_pcm(archive.read(f'audio/{name}.wav'))
            xml=ET.fromstring(archive.read(f'annotation/{name}.xml'))
            truth=[(float(n.findtext('onsetSec')),float(n.findtext('offsetSec')),int(n.findtext('pitch')))
                   for n in xml.findall('transcription/event')]
            # Respect the printed measure count. 014 has duplicate beat rows past
            # the end of the recording. 017 has a tail after the last measure.
            measures=ET.fromstring(archive.read(f'misc/music_xml/{name}.xml')).findall('.//measure')
            ticks=archive.read(f'misc/beats_csv/{name}_beats.csv').decode().splitlines()
            beats=[float(row.split(',')[0]) for row in ticks][:4*len(measures)]
            if len(beats)!=4*len(measures) or min(np.diff(beats))<=0:
                raise ValueError('Inconsistent beat grid in '+name)
            down=beats[::4]+[min(len(audio)/SR, beats[-1]+float(np.median(np.diff(beats))))]
            bars=[dict(start=s,end=e,beats=4) for s,e in zip(down,down[1:])]
            yield name,('development' if i<=12 else 'holdout'),audio,bars,truth


def metrics(truth, predicted):
    """Maximum one-to-one pitch and onset matches at 50 ms, independent of order."""
    remaining=set(range(len(predicted)))
    exact=offset=0
    for s,e,p in sorted(truth):
        candidates=[i for i in remaining if predicted[i][2]==p and abs(predicted[i][0]-s)<=.05000001]
        if candidates:
            # Earliest eligible prediction leaves later attacks available.
            i=min(candidates, key=lambda x: predicted[x][0])
            remaining.remove(i)
            exact+=1
            offset+=int(abs(predicted[i][1]-e)<=max(.05,.2*(e-s)))
    return (len(truth),len(predicted),exact,offset)


def summarize(counts):
    ref,est,hit,ends=map(int,counts)
    return dict(reference=ref,detected=est,matched=hit,missed=ref-hit,extra=est-hit,
                note_F1=round(200*hit/max(1,ref+est),2),
                note_with_end_F1=round(200*ends/max(1,ref+est),2))


def previous(bars,passes):
    """Frozen v2.1.1 rules for a like-for-like comparison on identical readings."""
    for i,bar in enumerate(bars):
        other=[{n['at']:n for n in take[i]['notes']} for take in passes]
        current={n['at']:n for n in bar['notes']}
        for at,n in current.items():
            peers=[r.get(at,{}).get('midi') for r in other]
            if len(peers)>1 and peers[0] and len(set(peers))==1 and n.get('review'):
                n['midi']=peers[0]
        if len(other)>1:
            for at,n in other[0].items():
                if at not in current and n['midi']==other[1].get(at,{}).get('midi'):
                    current[at]=dict(n)
        row=bar['notes']=sorted(current.values(),key=lambda n:n['at'])
        for n,nxt in zip(row,row[1:]):
            n['len']=min(n['len'],nxt['at']-n['at'])


def score_cases(cases,models,folder,division=16,*,resume=False):
    """Run each model once per example, then combine exactly the same readings."""
    available=catalogue.catalogue()['noteModel']
    available['previous']=available.get('consensus',{})
    groups={m:available.get(m,{}).get('models',[]) for m in COMBINED}
    for model in models:
        if model not in LOCAL+COMBINED or (model!='bassline' and not available.get(model,{}).get('available')):
            raise ValueError('Unavailable local model: '+model)
    required=set(m for model in models for m in (groups.get(model) or [model]))
    if required.difference(LOCAL):
        raise ValueError('Benchmark only supports local engines.')
    totals={}
    rows=[]
    cache=folder/'readings'
    cache.mkdir(parents=True,exist_ok=True)
    for name,group,audio,grid,truth in cases:
        readings={}
        basis=[{k:b[k] for k in ('start','end','beats')} for b in grid]
        for model in (*LOCAL,*COMBINED):
            if model not in required and model not in models:
                continue
            start=time.monotonic()
            dest=cache/f'{name}-{division}-{model}.json'
            if model in groups:
                voters=groups[model]
                bars=json.loads(json.dumps(readings['bassline']))
                passes=[readings[v] for v in voters[1:]]
                if model=='previous':
                    previous(bars,passes)
                else:
                    transcribe.reconcile(bars,passes,voters)
            elif resume and dest.exists():
                bars=json.loads(dest.read_text())
                if [{k:b[k] for k in ('start','end','beats')} for b in bars]!=basis:
                    raise ValueError('Cached beat grid differs. Rerun without --resume.')
            else:
                bars=[dict(b) for b in basis]
                with contextlib.redirect_stdout(io.StringIO()):
                    transcribe.write_notes(audio,bars,division,model)
            dest.write_text(json.dumps(bars,allow_nan=False))
            readings[model]=bars
            if model not in models:continue
            counts=metrics(truth,list(reference_events(bars)))
            score=summarize(counts)
            key=(group,model)
            totals[key]=np.add(totals.get(key,0),counts)
            rows.append(dict(group=group,clip=name,model=model,**score))
            print(name, model, score['note_F1'], round(time.monotonic()-start,1),'s',flush=True)
    summary=[dict(group=g,clip='all',model=m,**summarize(c)) for (g,m),c in totals.items()]
    for filename,records in [('summary.csv',summary),('clips.csv',rows)]:
        with (folder/filename).open('w',newline='') as f:
            writer=csv.DictWriter(f,fieldnames=records[0].keys())
            writer.writeheader()
            writer.writerows(records)
    return summary


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--idmt',type=Path,help='Verified IDMT archive (never redistributed)')
    parser.add_argument('--output',type=Path,default=DEFAULT)
    parser.add_argument('--models',nargs='+',choices=LOCAL+COMBINED)
    parser.add_argument('--resume',action='store_true',help='Reuse individual readings in this output directory. Omit after changing weights or inference.')
    parser.add_argument('--division',type=int,choices=(8,16),default=16)
    parser.add_argument('--development-only',action='store_true')
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    cases=[generated(args.output)]
    if args.idmt:
        cases.extend(c for c in idmt_cases(args.idmt) if not args.development_only or c[1]=='development')
    installed=catalogue.catalogue()['noteModel']
    installed['previous']=installed.get('consensus',{})
    models=args.models or ['bassline']+[m for m in ('basicpitch','filobass','tsumugi','crepe',*COMBINED)
                                       if installed.get(m,{}).get('available')]
    (args.output/'settings.json').write_text(json.dumps(dict(
        division=args.division, models=models, clips=[case[0] for case in cases],
        idmt_sha256=IDMT_HASH if args.idmt else None, tolerance_ms=50,
        duration_tolerance='max(50 ms, 20% of reference duration)',
        cross_check=installed.get('consensus',{}).get('models',[]),
        expert=installed.get('expert',{}).get('models',[]) if 'expert' in models else []),indent=2))
    for row in score_cases(cases,models,args.output,args.division,resume=args.resume):
        print(row)
    print('Local results:',args.output)

if __name__=='__main__':
    main()

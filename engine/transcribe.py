"""One private worker per import. The only output on stdout is progress."""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
import numpy as np
from catalogue import selection

def progress(value, label):
    print(json.dumps(dict(progress=value,label=label)),flush=True)


def decode(source):
    with tempfile.TemporaryDirectory(prefix='bassline-') as tmp:
        target = Path(tmp)/'decoded.wav'
        subprocess.run(['/usr/bin/afconvert', '-f', 'WAVE', '-d', 'LEI16@44100',
                        '-c', '2', str(source), str(target)], check=True)
        with wave.open(str(target)) as wav:
            if wav.getnframes()<44100*2:
                raise ValueError('Choose a recording at least two seconds long.')
            pcm=np.frombuffer(wav.readframes(wav.getnframes()),dtype='<i2')
            return pcm.reshape(-1,2).astype('f') / 32768


def peaks(mono):
    # A compact envelope is enough for the waveform scrubber.
    step=max(1,len(mono)//1550)
    a=np.abs(mono[:len(mono)//step*step]).reshape(-1,step)
    levels=.8*(a**2).mean(axis=-1)**.5 + .2*a.max(axis=-1)
    return np.sqrt(np.minimum(1,levels/(np.percentile(levels,99.5)+1e-8))).round(3).tolist()


def isolate(stereo, cache, model='umx'):
    if cache.exists():
        try:
            with wave.open(str(cache)) as wav:
                if (wav.getnframes()==len(stereo) and wav.getframerate()==44100
                        and wav.getnchannels()==1 and wav.getsampwidth()==2):
                    return np.frombuffer(wav.readframes(len(stereo)), '<i2').astype('f')/32768
        except (wave.Error, EOFError):
            pass
    progress(.08,'Separating the bass')
    report=lambda x,label:progress(.08+x*.55,label)
    if model=='umx':
        from isolate import separate
        data = separate(stereo,lambda x:report(x,'Separating the bass · Open-Unmix'))
    else:
        from separators import separate
        data = separate(stereo,model,report)
    if data.shape!=(len(stereo),) or not np.isfinite(data).all():
        raise ValueError('The separator returned an invalid track.')
    # Give the note engines exactly the same samples as Solo bass, even on
    # the first pass before the WAV has ever been read from the cache.
    pcm = (np.clip(data,-1,1)*32767).astype('<i2')
    cache.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=cache.parent,suffix='.partial',delete=False) as handle:
        tmp=Path(handle.name)
    try:
        with wave.open(str(tmp),'wb') as wav:
            wav.setparams((1,2,44100,len(data),'NONE','not compressed'))
            wav.writeframes(pcm.tobytes())
        tmp.replace(cache)
    finally:
        tmp.unlink(missing_ok=True)
    return pcm.astype('f') / 32768


def reconcile(bars,passes,voters=None):
    """Combine proposed attacks on the same grid, leaving meter and chords intact.

    Basic Pitch and the built-in detector share harmonic evidence, so two
    guesses from that pair alone can overcount plucks. The bass specialist
    adds independent onset evidence. Expert also checks the Tsumugi reading
    against a monophonic tracker. Votes always record the unweighted readings.
    """
    from collections import Counter
    if voters is None:
        voters=['bassline']+['other']*len(passes)
    if len(voters)!=len(passes)+1:
        raise ValueError('Missing cross-check reading.')
    expert='tsumugi' in voters
    weights={'tsumugi':4, 'filobass':2}
    for i,bar in enumerate(bars):
        tables=[{n['at']:n for n in take[i]['notes']} for take in [bars]+passes]
        row=[]
        for at in sorted(set().union(*tables)):
            candidates=[table.get(at) for table in tables]
            votes=[n['midi'] if n else None for n in candidates]
            scores=Counter()
            for model,pitch in zip(voters,votes):
                if pitch is not None:
                    scores[pitch]+=weights.get(model,1)
            best,support=scores.most_common(1)[0]
            original=candidates[0]
            if expert:
                # Tsumugi plus at least one other engine, or unanimous
                # support from all four alternatives if Tsumugi missed it.
                if support<5:
                    continue
            elif 'filobass' in voters:
                if support<3:
                    continue
            elif original:
                if not original.get('review') or votes.count(best)<2:
                    best=original['midi']
            elif votes.count(best)<2:
                continue
            agreeing=[n for n in candidates if n and n['midi']==best]
            lengths=sorted(n['len'] for n in agreeing)
            length=lengths[(len(lengths)-1)//2]
            if expert:
                lead=candidates[voters.index('tsumugi')]
                if lead and lead['midi']==best:
                    length=lead['len']
            count=len(agreeing)
            changed=best!=votes[0]
            unanimous=count==len(votes) and lengths[0]==lengths[-1]
            if count*2<=len(votes):
                rank='uncertain'
            elif changed or not unanimous or any(n.get('review') for n in agreeing):
                rank='review'
            else:
                rank='high'
            item=dict(at=at,midi=best,len=length,confidence=rank,votes=votes)
            if lengths[0]!=lengths[-1]:item['durations']=lengths
            if rank!='high':item['review']=True
            if row:
                previous=row[-1]
                previous['len']=min(previous['len'],at-previous['at'])
            row.append(item)
        bar['notes']=row


def mirelo_notes(bass,bars,division,models):
    """Request the key only after local work has finished. No child gets it."""
    import mirelo
    import notes
    if os.environ.get('BASSLINE_MIRELO') != 'ready' or division not in (4,8,16):
        raise ValueError('Connect Mirelo in the Mac app and choose a note grid.')

    def ask(action, details):
        print(json.dumps({action:details},allow_nan=False),flush=True)
        reply=sys.stdin.readline(2050)
        if not reply.endswith('\n'):
            raise ValueError('Mirelo request cancelled.')
        return reply[:-1]

    def confirm(quote):
        if ask('mireloQuote',quote) != 'approve':
            raise ValueError('Mirelo transcription cancelled.')
        return True

    key=ask('mireloUpload',dict(seconds=len(bass)/44100))
    if not key:
        raise ValueError('No Mirelo key received. Reconnect in Bassline → Mirelo Account.')
    events,release=mirelo.transcribe(bass,key,lambda x,label:progress(.87+.1*x,label),confirm,
                                     cache=os.environ.get('BASSLINE_MIRELO_CACHE'))
    if release:
        models['mireloRelease']=release
    # Use the editor's full pitch range, including the upper register on fills.
    frames=notes._events_to_frames(events,len(bass)/44100,low=16,high=64)
    notes._quantize(bass,bars,division,frames,'mirelo')
    if not any(b['notes'] for b in bars):
        raise ValueError('Mirelo returned no playable bass notes on this grid. Your chart is unchanged.')


def write_notes(bass,bars,division,model,*,models=None):
    """All note engines share one input, the selected 44.1 kHz bass track."""
    if model=='mirelo':
        return mirelo_notes(bass,bars,division,models)
    if model=='klangio':
        import klangio
        return klangio.write_notes(bass,bars,division,lambda x,label:progress(.87+.1*x,label))
    if model in ('consensus','expert'):
        from catalogue import catalogue
        import notes
        from bass import transcribe
        transcribe(bass,bars,division)
        others=catalogue()['noteModel'][model]['models'][1:]
        passes=[]
        for i,key in enumerate(others):
            part=[dict(start=b['start'],end=b['end'],beats=b['beats']) for b in bars]
            notes.transcribe(bass,part,division,key,
                lambda x,label:progress(.87+.1*(i+x)/len(others),label))
            passes.append(part)
        reconcile(bars,passes,['bassline']+others)
        return ['bassline']+others
    if model=='bassline':
        from bass import transcribe
        transcribe(bass,bars,division)
    else:
        from notes import transcribe
        transcribe(bass,bars,division,model,lambda x,label:progress(.87+x*.1,label))


def compare(bass,grid,division,models):
    """Keep the editor's exact boundaries, including partial bars and hand edits."""
    if not 1<=len(grid)<=64:
        raise ValueError('Choose between 1 and 64 bars to compare.')
    bars=[]
    for start,end,beats in grid:
        if not (type(beats) is int and 1<=beats<=8 and 0<=start<end<=len(bass)/44100+30
                and start<len(bass)/44100
                and (not bars or start>=bars[-1]['end']-.001)):
            raise ValueError('Check that the bars are within the recording.')
        bars.append(dict(start=start,end=end,beats=beats))
    # Local trackers use context. Online requests contain only the selected bars.
    if models['noteModel'] in ('mirelo','klangio'):
        if any(abs(a['end']-b['start'])>.001 for a,b in zip(bars,bars[1:])):
            raise ValueError('Choose consecutive bars for online transcription.')
        left=round(bars[0]['start']*44100)
        right=round(bars[-1]['end']*44100)
    else:
        left=int(max(0,bars[0]['start']-3)*44100)
        right=int((bars[-1]['end']+3)*44100)
    for b in bars:
        b['start']-=left/44100
        b['end']-=left/44100
    voters=write_notes(bass[left:right],bars,division,models['noteModel'],models=models)
    if voters: models['crossCheck']=voters
    for b,(start,end,_) in zip(bars,grid):
        b.update(start=start,end=end)
    return dict(bars=bars,engines=models,division=division)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('source',type=Path)
    parser.add_argument('dest',type=Path)
    parser.add_argument('cache',type=Path)
    parser.add_argument('options',type=json.loads)
    args=parser.parse_args()
    os.environ.pop('KLANGIO_API_KEY',None)
    # Native cloud workers read a single credential from a private pipe.
    # Drop legacy environment values before invoking any other process.
    for name in ('OPENAI_API_KEY','MIRELO_API_KEY'):
        os.environ.pop(name,None)
    o=args.options
    if 'review' in o:
        from adviser import review
        progress(.15,'Preparing your selected excerpt')
        args.dest.write_text(json.dumps(review(args.source,o['review'])))
        return
    models=selection(o)
    direct=models['separator']=='direct'
    division=o.get('division',8)
    progress(.02,'Reading the recording')
    stereo=decode(args.source)
    mid=stereo.mean(axis=1)
    if np.max(np.abs(mid))<.0002:
        raise ValueError('No audible signal found. Try a different file.')
    bass=mid if direct else isolate(stereo,args.cache,models['separator'])
    if o.get('stemOnly'):
        return
    if 'passage' in o:
        progress(.87,'Comparing notes from the isolated bass track')
        result=compare(bass,o['passage'],division,models)
        args.dest.write_text(json.dumps(result,allow_nan=False))
        return
    from sections import label_sections
    progress(.65,'Finding the beat and chords')
    if models['beatModel']=='classic' and models['chordModel']=='classic':
        from harmony import analyze
        down = stereo[:len(stereo)//2*2].reshape(-1,2,2).mean(axis=1)
        doc=analyze(down.mean(axis=1), 22050, bpm=o.get('bpm'), offset=o.get('offset'),
                    beats=o.get('beats',4), detect_breaks=o.get('detectBreaks',True),
                    side=(down[:,0]-down[:,1])*.5)
    else:
        from structure import analyze
        doc=analyze(stereo,{**o,**models},lambda x,label:progress(.65+x*.21,label))
    bars=doc['bars']
    if not bars or doc['offset']>=len(mid)/44100:
        raise ValueError('The first beat must be inside the recording.')
    progress(.87,'Writing notes from the isolated bass track')
    for b in bars: b.update(section='',cue='')
    voters=write_notes(bass,bars,division,models['noteModel'],models=models)
    if voters: models['crossCheck']=voters
    label_sections(bars)
    title=re.sub(r'^\s*\d{1,3}[ ._-]+','',args.source.stem).strip() or args.source.stem
    doc.update(title=title,artist='',audioPath=str(args.source),beats=o.get('beats',4),
               peaks=peaks(mid),division=division,direct=direct,automatic=True,engines=models)
    if o.get('key'):
        doc.update(detectedKey=doc['key'],key=o['key'])
    progress(.98,'Laying out the chart')
    args.dest.write_text(json.dumps(doc,ensure_ascii=False,allow_nan=False))

if __name__=='__main__':
    try: main()
    except Exception as error:
        print(str(error),file=sys.stderr)
        raise

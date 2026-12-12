"""Model settings, on-grid comparisons and cloud opt-in. No external API calls."""
import base64
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from browser import server
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'engine'))
import adviser
import catalogue
import notes
import transcribe
import mirelo


class StudioTests(unittest.TestCase):
    def test_mirelo_is_opt_in_and_native_only(self):
        opts={'noteModel':'mirelo'}
        with self.assertRaises(ValueError):
            server.options(json.dumps(opts))
        with patch.dict(os.environ, BASSLINE_MIRELO=''):
            self.assertNotIn('mirelo',catalogue.catalogue()['noteModel'])
        with patch.dict(os.environ, BASSLINE_MIRELO='missing'):
            with self.assertRaisesRegex(ValueError,'Mirelo Account'):
                catalogue.selection(opts)
        with patch.dict(os.environ, BASSLINE_MIRELO='ready'):
            self.assertEqual(catalogue.selection(opts)['noteModel'],'mirelo')
            self.assertEqual(catalogue.selection({})['noteModel'],'bassline')
            self.assertNotIn('mirelo',catalogue.catalogue()['noteModel'].get('consensus',{}).get('models',[]))

    def test_mirelo_round_trip_stem_only_and_exact_bars(self):
        sr=44100
        mix=np.full((sr*7,2),.5,'f')
        stem=np.linspace(.09,.2,len(mix),dtype='f')
        grid=[[1.5,3.5,4],[3.5,4.5,2]]
        def listen(audio,key,progress,confirm,*,cache=None):
            self.assertEqual(key,'fake-value')
            np.testing.assert_array_equal(audio,stem[round(1.5*sr):round(4.5*sr)])
            self.assertTrue(confirm(dict(credits=30,credits_available=500,billing_mode='metered',rerun=False)))
            return mirelo._events([
                dict(instrument='electric_bass',pitch=p,start=s,end=s+.5)
                for p,s in [(31,0),(62,.5),(31,1.5),(35,2)]
            ],3), 'audio-to-midi-2.0'
        with tempfile.TemporaryDirectory() as tmp:
            dest=Path(tmp)/'out'
            opts=dict(noteModel='mirelo',separator='ensemble',passage=grid,division=16)
            argv=['transcribe','song.mp3',str(dest),str(Path(tmp)/'stem.wav'),json.dumps(opts)]
            output=io.StringIO()
            with patch.dict(os.environ,BASSLINE_MIRELO='ready'),patch.object(sys,'argv',argv), \
                    patch.object(sys,'stdin',io.StringIO('fake-value\napprove\n')), \
                    patch.object(sys,'stdout',output),patch.object(transcribe,'decode',return_value=mix), \
                    patch.object(transcribe,'selection',return_value={**catalogue.DEFAULTS,**opts}), \
                    patch.object(transcribe,'isolate',return_value=stem) as isolate, \
                    patch.object(mirelo,'transcribe',side_effect=listen) as client:
                transcribe.main()
            self.assertEqual(isolate.call_args.args[-1],'ensemble')
            client.assert_called_once()
            raw=dest.read_text()
            self.assertNotIn('fake-value',raw+output.getvalue()+str(argv))
            prompts=[json.loads(line) for line in output.getvalue().splitlines() if 'mirelo' in line]
            self.assertEqual(prompts[0]['mireloUpload']['seconds'],3)
            self.assertEqual(prompts[1]['mireloQuote']['credits'],30)
            result=json.loads(raw)
            self.assertEqual(result['engines']['mireloRelease'],'audio-to-midi-2.0')
            self.assertEqual([[b['start'],b['end'],b['beats']] for b in result['bars']],grid)
            self.assertEqual([[n['midi'] for n in b['notes']] for b in result['bars']],[[31,62,31],[35]])

    def test_mirelo_missing_consent_cannot_send_or_pay(self):
        def blocked(audio,key,report,confirm,*,cache=None):
            confirm({'credits':20})
            self.fail('unexpected approval')
        for reply in ['', 'fake-value\n', 'fake-value\nno\n']:
            with patch.dict(os.environ,BASSLINE_MIRELO='ready'),patch.object(sys,'stdin',io.StringIO(reply)), \
                    patch.object(sys,'stdout',io.StringIO()),patch.object(mirelo,'transcribe',side_effect=blocked) as client:
                with self.assertRaisesRegex(ValueError,'cancelled'):
                    transcribe.compare(np.ones(44100*2,'f'),[[0,2,4]],8,dict(noteModel='mirelo'))
                if not reply: client.assert_not_called()

    def test_allowed_settings(self):
        for bad in [{'separator':'../other'}, {'noteModel':'no'}, {'chordModel':'other'},
                    {'beatModel':'true'}, {'passage':[]}, {'passage':[[2,1,1]]},
                    {'passage':[[1,2,0]]}, {'passage':[[0,1,4]]*65}]:
            with self.assertRaises(ValueError):
                server.options(json.dumps(bad))
        for model in ['umx','direct','demucs','umx_refined','roformer','ensemble']:
            self.assertEqual(server.options(json.dumps({'separator':model}))['separator'],model)
        with self.assertRaises(ValueError):
            catalogue.selection({'noteModel':'path/to/an/executable'})
        self.assertEqual(catalogue.selection({'direct':True})['separator'],'direct')

    def test_comparison_respects_short_bars_and_offset(self):
        sr=44100
        t=np.arange(sr*9)/sr
        tone=(.3*np.sin(t*np.pi*110)).astype('f')
        grid=[[4.02012,5.71234,4],[5.71234,6.49333,2]]
        result=transcribe.compare(tone,grid,8,dict(noteModel='bassline'))
        self.assertEqual(grid,[[b['start'],b['end'],b['beats']] for b in result['bars']])
        for b in result['bars']:
            self.assertTrue(b['notes'])
            self.assertTrue(all(n['at']+n['len']<=4*b['beats'] for n in b['notes']))
        with self.assertRaises(ValueError):
            transcribe.compare(tone,[[10,11,2]],8,dict(noteModel='bassline'))

    def test_muscriptor_uses_selected_stem_for_chart_and_passage(self):
        # A loud mix with a silent bass part must produce rests even when
        # the note engine reports a spurious pitch.
        sr=44100
        stereo=np.full((sr*10,2),.4,'f')
        stem=np.zeros(len(stereo),'f')
        stem[:sr]=.1
        stem[-sr:]=.2
        def detect(audio, progress):
            events=[dict(type='start',instrument='electric_bass',index=0,pitch=33,start_time=0),
                    dict(type='end',start_event_index=0,end_time=len(audio)/sr)]
            return notes._events_to_frames(events,len(audio)/sr)
        def analyze(audio, settings, progress):
            self.assertIs(audio,stereo)
            return dict(offset=4,key='A',bars=[dict(start=4,end=6,beats=4,chords=[dict(at=0,name='A')])])
        with tempfile.TemporaryDirectory() as tmp:
            dest=Path(tmp)/'chart.json'
            for model,passage in [('demucs',False),('ensemble',True),('direct',False)]:
                opts=dict(separator=model,noteModel='muscriptor',beatModel='beatthis',chordModel='chordmini')
                if passage:opts['passage']=[[4,6,4]]
                argv=['transcribe','song.mp3',str(dest),str(Path(tmp)/'stem.wav'),json.dumps(opts)]
                with self.subTest(model=model), patch.object(sys,'argv',argv), \
                        patch.object(transcribe,'decode',return_value=stereo), \
                        patch.object(transcribe,'selection',return_value={k:v for k,v in opts.items() if k!='passage'}), \
                        patch.object(transcribe,'isolate',return_value=stem) as isolate, \
                        patch.object(transcribe,'progress'), patch('structure.analyze',side_effect=analyze) as timing, \
                        patch.object(notes,'catalog',return_value={'muscriptor':dict(available=True,label='test')}), \
                        patch.object(notes,'_muscriptor_frames',side_effect=detect) as runner:
                    transcribe.main()
                    result=json.loads(dest.read_text())
                    self.assertEqual(timing.call_count,0 if passage else 1)
                    self.assertEqual(result['engines']['separator'],model)
                    if model=='direct':
                        isolate.assert_not_called()
                        np.testing.assert_array_equal(runner.call_args.args[0],stereo.mean(axis=1))
                        self.assertTrue(result['bars'][0]['notes'])
                    else:
                        self.assertEqual(isolate.call_args.args[2],model)
                        np.testing.assert_array_equal(runner.call_args.args[0],stem[sr:-sr] if passage else stem)
                        self.assertEqual(result['bars'][0]['notes'],[])

    def test_first_separation_and_cached_playback_match(self):
        stereo=np.zeros((100,2),'f')
        samples=np.linspace(-1.1,1.1,len(stereo),dtype='f')
        with tempfile.TemporaryDirectory() as tmp, patch('separators.separate',return_value=samples) as split, \
                patch.object(transcribe,'progress'):
            path=Path(tmp)/'bass.wav'
            first=transcribe.isolate(stereo,path,'ensemble')
            cached=transcribe.isolate(stereo,path,'ensemble')
            split.assert_called_once()
            np.testing.assert_array_equal(first,cached)

    def test_cross_check_shares_one_stem_between_all_models(self):
        stem=np.linspace(-.2,.2,44100,dtype='f')
        bars=[dict(start=0,end=1,beats=2)]
        voters=['bassline','basicpitch','filobass']
        packs={'noteModel':{'consensus':{'models':voters}}}
        def listen(audio,part,division,*args):
            self.assertIs(audio,stem)
            part[0]['notes']=[]
        with patch.object(catalogue,'catalogue',return_value=packs), \
                patch('bass.transcribe',side_effect=listen) as main, \
                patch.object(notes,'transcribe',side_effect=listen) as other:
            self.assertEqual(transcribe.write_notes(stem,bars,8,'consensus'),voters)
            main.assert_called_once()
            self.assertEqual([call.args[3] for call in other.call_args_list],voters[1:])

    def test_multiple_readings(self):
        original=[{'notes':[dict(midi=33,at=0,len=8),dict(midi=35,at=8,len=8,review=True)]}]
        reading=[{'notes':[dict(midi=45,at=0,len=4),dict(midi=36,at=4,len=4),dict(midi=37,at=8,len=8)]}]
        transcribe.reconcile(original,[reading,reading])
        self.assertEqual([(n['midi'],n['at'],n['len']) for n in original[0]['notes']],
                         [(33,0,4),(36,4,4),(37,8,8)])
        self.assertTrue(all(n['review'] for n in original[0]['notes']))

    @patch.dict(os.environ, {'OPENAI_API_KEY':'test-only','BASSLINE_ENABLE_REVIEW':'0'})
    def test_cloud_off(self):
        self.assertFalse(catalogue.available_review())
        with self.assertRaises(ValueError):
            server.options(json.dumps({'review':{'consent':True,'bars':[[1,4,[],[]]]}}))
        with patch.object(adviser,'excerpt') as clip:
            with self.assertRaises(ValueError):
                adviser.review(None,dict(consent=True))
            clip.assert_not_called()

    @patch.dict(os.environ, {'BASSLINE_ENABLE_REVIEW':'1','OPENAI_API_KEY':'ignored-value'})
    def test_review_requires_valid_session_pipe(self):
        for line in ['','bad\rheader\n','incomplete','x'*2049+'\n']:
            with patch.object(sys,'stdin',io.StringIO(line)),patch.object(adviser,'excerpt') as clip:
                with self.assertRaises(ValueError):
                    adviser.review(None,dict(consent=True))
                clip.assert_not_called()

    @patch.dict(os.environ, {'BASSLINE_ENABLE_REVIEW':'1'})
    def test_explicit_excerpt_and_privacy(self):
        selection=dict(start=42,end=44,key='B',bpm=120,consent=True,bars=[[22,4,[[0,33,4]],[[0,'A']]]],
                       title='private song',audioPath='/home/me/music',practice='private practice')
        with self.assertRaises(ValueError):
            adviser.excerpt(None,0,31)
        fake=[{'bar':22,'reason':'unclear','suggestion':'check the upbeat'},
              {'bar':23,'reason':'outside','suggestion':'ignore'}]
        message={'type':'output_text','text':json.dumps({'advice':fake})}
        data=io.BytesIO(json.dumps({'output':[{'content':[message]}]}).encode())
        with patch.object(sys,'stdin',io.StringIO('test-only\n')), \
                patch.object(adviser,'excerpt',return_value=b'pcm') as clip, \
                patch.object(adviser.request,'build_opener') as opener:
            opener.return_value.open.return_value=data
            result=adviser.review('private song',selection)
            clip.assert_called_once_with('private song',42,44)
            self.assertEqual(result['advice'],fake[:1])
            req=opener.return_value.open.call_args[0][0]
            self.assertEqual(req.full_url,'https://api.openai.com/v1/responses')
            self.assertEqual(req.get_header('Authorization'),'Bearer test-only')
            for value in (b'private', b'/home', b'test-only'):
                self.assertNotIn(value,req.data)
            body=json.loads(req.data)
            self.assertFalse(body['store'])
            audio=body['input'][0]['content'][0]['audio_url']
            self.assertEqual(base64.b64decode(audio.split(',')[1]),b'pcm')

"""Model contracts, review votes, controlled reference fixtures, and online boundaries."""
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

import numpy as np
from browser import server
sys.path.insert(0,str(Path(__file__).parent))
import benchmark
import catalogue
import notes
import transcribe
from setup import install_notes


class ExpertTests(unittest.TestCase):
    def test_only_local_models_in_expert(self):
        for k in ('crepe','tsumugi','expert','muscriptor_large'):
            self.assertEqual(server.options(json.dumps({'noteModel':k}))['noteModel'],k)
        for k in ('klangio','mirelo'):
            with self.assertRaises(ValueError):
                server.options(json.dumps({'noteModel':k}))
        options={k:dict(available=True) for k in ('basicpitch','filobass','tsumugi','crepe','muscriptor_large')}
        with patch.dict(os.environ,BASSLINE_KLANGIO='ready',BASSLINE_MIRELO='ready'),patch.object(notes,'catalog',return_value=options):
            pack=catalogue.catalogue()['noteModel']
            self.assertTrue(pack['expert']['available'])
            self.assertEqual(pack['expert']['models'],['bassline','basicpitch','filobass','tsumugi','crepe'])
            self.assertTrue(pack['klangio']['available'])
            options['crepe']['available']=False
            with self.assertRaisesRegex(ValueError,'Install Tsumugi'):
                catalogue.selection({'noteModel':'expert'})
            self.assertEqual(catalogue.selection({})['noteModel'],'bassline')

    def test_worker_samples_and_private_environment(self):
        pcm=np.resize(np.array([-32768,-101,0,1,32767],'<i2'),88200)
        audio=pcm.astype('f')/32768
        for model in ('tsumugi','crepe'):
            def run(args,**kwargs):
                self.assertIn('-I',args)
                self.assertTrue(args[-3].endswith(model+'_worker.py'))
                env=kwargs['env']
                for key in ('OPENAI_API_KEY','KLANGIO_API_KEY','MIRELO_API_KEY','HF_TOKEN'):
                    self.assertNotIn(key,env)
                self.assertEqual(env['HF_HUB_OFFLINE'],'1')
                with wave.open(args[-2]) as wav:
                    self.assertEqual(wav.getframerate(),44100)
                    self.assertEqual(wav.readframes(len(pcm)),pcm.tobytes())
                Path(args[-1]).write_text(json.dumps([dict(start=0,end=.5,pitch=23),dict(start=.5,end=1,pitch=23)]))
                from unittest.mock import MagicMock
                worker=MagicMock()
                worker.__enter__.return_value=worker
                worker.stdout=io.StringIO('progress 0.9\\n')
                worker.wait.return_value=0
                return worker
            bars=[dict(start=0,end=2,beats=4)]
            with patch.dict(os.environ, KLANGIO_API_KEY='dummy',HF_TOKEN='dummy'),patch.object(notes.subprocess,'Popen',side_effect=run),patch.object(notes,'catalog',return_value={model:dict(label=model,available=True)}):
                notes.transcribe(audio,bars,16,model,lambda *_:None)
            self.assertEqual([(n['at'],n['midi']) for n in bars[0]['notes']],[(0,23),(4,23)])

    def test_bad_timing_cannot_corrupt_score(self):
        for item in ({'pitch':34,'start':0,'end':float('nan')}, {'pitch':35,'start':.5,'end':.5}, {'pitch':True},[]):
            with self.assertRaises(ValueError):
                notes._timed_frames([item],2.)

    def test_large_installer_distinct_from_medium(self):
        with tempfile.TemporaryDirectory() as work:
            folder=Path(work)
            data=folder/'model.safetensors'
            data.write_bytes(b'wrong')
            with self.assertRaisesRegex(SystemExit,'Large'):
                install_notes.muscriptor(data,large=True)
            test=folder/'muscriptor-large'/'model.safetensors'
            with patch.object(install_notes.notes,'LARGE',test),patch.object(install_notes.notes,'LARGE_BYTES',5),patch.object(install_notes,'LARGE_SHA256',install_notes._checksum(data)),patch.object(install_notes,'_muscriptor_runtime'),patch.object(install_notes,'_test_medium') as smoke:
                install_notes.muscriptor(data,large=True)
            self.assertEqual(smoke.call_args.args[0].parent.parent,test.parent)
            self.assertEqual(test.read_bytes(),data.read_bytes())

    def test_large_uses_own_checkpoint(self):
        def run(args,**kwargs):
            self.assertEqual(args[args.index('--model')+1],str(notes.LARGE))
            self.assertNotIn(str(notes.MUSCRIPTOR),args)
            Path(args[-1]).write_text('[]')
            return notes.subprocess.CompletedProcess(args,0)
        with patch.object(notes,'catalog',return_value={'muscriptor_large':dict(label='Large',available=True)}),patch.object(notes.subprocess,'run',side_effect=run):
            bars=[dict(start=0,end=2,beats=4)]
            notes.transcribe(np.zeros(88200,'f'),bars,8,'muscriptor_large',lambda *_:None)
            self.assertEqual(bars[0]['notes'],[])

    def test_votes_preserve_grid_and_do_not_mutate_readings(self):
        voters=['bassline','basicpitch','filobass','tsumugi','crepe']
        def take(items):
            return [dict(beats=3,chords=['A'],notes=[dict(at=t,len=l,midi=p) for t,l,p in items])]
        common=[(0,4,28)]
        bars=take(common+[(4,2,33),(6,2,35)])
        others=[take(common+[(4,2,33)]),take(common+[(4,2,33)]),
                take(common+[(4,2,33),(8,4,40)]),take(common+[(4,2,45),(8,4,40)])]
        before=json.dumps(others)
        transcribe.reconcile(bars,others,voters)
        self.assertEqual(before,json.dumps(others))
        self.assertEqual(bars[0]['chords'],['A'])
        result=bars[0]['notes']
        self.assertEqual([n['at'] for n in result],[0,4,8])
        self.assertEqual([n['confidence'] for n in result],['high','review','uncertain'])
        self.assertEqual(result[1]['votes'],[33,33,33,33,45])
        self.assertTrue(all(n['len']>0 and n['at']+n['len']<=12 for n in result))

    def test_klangio_exact_bars_from_the_isolated_signal(self):
        stem=np.linspace(.1,.2,44100*13,dtype='f')
        opts=dict(noteModel='klangio')
        with patch('klangio.write_notes',return_value=None) as request:
            transcribe.compare(stem,[[1.,4.,4],[4.,7.,4]],8,opts)
            np.testing.assert_array_equal(request.call_args.args[0],stem[44100:7*44100])
            with self.assertRaises(ValueError):
                transcribe.compare(stem,[[1.,4.,4],[5.,8.,4]],8,opts)
            request.assert_called_once()

    def test_benchmark_known_truth_and_duplicate_penalty(self):
        with tempfile.TemporaryDirectory() as work:
            path=Path(work)
            name,group,audio,bars,ref=benchmark.generated(path)
            self.assertEqual(len(ref),49)
            self.assertEqual(len(audio),16*44100)
            self.assertEqual(benchmark.metrics(ref,ref),(49,49,49,49))
            self.assertEqual(benchmark.metrics(ref,ref+[ref[0]]),(49,50,49,49))
            self.assertEqual(benchmark.metrics([(0,.5,23)],[(0,.8,23)]),(1,1,1,0))
            with self.assertRaises(ValueError):
                benchmark.score_cases([],['klangio'],path)
            with self.assertRaisesRegex(ValueError,'original'):
                list(benchmark.idmt_cases(path/'Bass check.wav'))

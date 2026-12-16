// Real WKWebView messages and Core Audio, with a silent output mixer.
import Foundation
import WebKit

extension Bassline {
    func checkNotation(_ stage:Int=0, _ attempt:Int=0) {
        let steps = [
            """
            window.audioBefore=stamp;
            window.startBar=bar;
            window.midiFrames=[];
            const original=window.receive;
            window.receive=(event,info)=>{
                if(event==='notation'&&info.tick!=null)window.midiFrames.push(info.tick);
                return original(event,info)
            };
            command('playNotation');
            return true;
            """,
            """
            if(!notation.active)throw Error('MIDI start failed');
            if(midiFrames.length<3||midiFrames.at(-1)<=.1)return false;
            if(playing||stamp!==audioBefore||!$('#head')||!barEl(startBar).classList.contains('playing'))throw Error('Transport leaked');
            command('metronome');
            if($('#metronome').getAttribute('aria-pressed')!=='true')throw Error('Click missing');
            command('layout');
            if(notation.active||$('#notation').getClientRects().length||$('#head'))throw Error('Print isolation');
            command('playNotation');command('metronome');
            if(notation.active)throw Error('Print command');
            command('practice');command('metronome');
            window.framesBefore=midiFrames.length;
            return true;
            """,
            """
            if(midiFrames.length<framesBefore+4)return false;
            if(playing||stamp!==audioBefore||$('#head'))throw Error('Metronome affected recording');
            command('metronome');
            if(notation.active)throw Error('Click stuck');
            const i=doc.bars.length-1;
            select(i,0,false);
            $('#notationTempo').value='500';$('#notationTempo').dispatchEvent(new Event('change'));
            window.lastFrames=midiFrames.length;
            command('playNotation');
            return true;
            """,
            """
            if(notation.active)return false;
            if(midiFrames.length<=lastFrames||$('#head')||playing||stamp!==audioBefore)throw Error('Natural end');
            return true;
            """
        ]
        if stage==steps.count {print("Verified native MIDI progress, click, recording isolation, print exclusion and natural end.");exit(0)}
        if attempt>85 {print("Notation timeout, step \(stage)");exit(1)}
        web.evaluateJavaScript("(()=>{"+steps[stage]+"})()") { result,error in
            if let error=error {print("Step \(stage)",error as NSError);exit(1)}
            let done=(result as? Bool)==true
            DispatchQueue.main.asyncAfter(deadline:.now()+0.1){
                self.checkNotation(done ? stage+1 : stage, done ? 0 : attempt+1)
            }
        }
    }
}

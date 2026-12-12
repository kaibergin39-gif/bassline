import AppKit
import WebKit
extension Bassline {
    // All events are routed only to this verification window.
    func simulateStaffDrag(_ stage:Int){
        // The reference opens on bar 1 with C-sharp selected. Test pitch,
        // placement and the duration handle independently, undoing each.
        let gestures="""
        (()=>{
            const n = document.querySelector('#paper .note.is-selected');
            const m = n.ownerSVGElement.getScreenCTM();
            const r = n.closest('[data-bar]');
            const handle = r.querySelector('.length-handle circle');
            const grid = r.dataset.grid.split(',').map(Number);
            return [+n.dataset.x*m.a+m.e,+n.dataset.y*m.d+m.f, +n.ownerSVGElement.dataset.space*m.d/2,
                (grid[4]-grid[0])*m.a,+handle.getAttribute('cx')*m.a+m.e,+handle.getAttribute('cy')*m.d+m.f,(grid[4]-grid[2])*m.a]
        })()
        """
        let sweep="""
        (()=>{
            const lane=i=>document.querySelector('[data-bar="'+i+'"] .loop-lane').getBoundingClientRect();
            const a=lane(2),b=lane(5);
            return [a.x+a.width/2,a.y+a.height/2,b.y-a.y,b.x+b.width/2-a.x-a.width/2];
        })()
        """
        let base=stage==3 ? sweep:gestures
        web.evaluateJavaScript(base){value,error in
            guard let val=value as? [Double] else { print("No selected note",error as Any);exit(4) }
            let x=(stage==2 ? val[4]:val[0]),y=(stage==2 ? val[5]:val[1])
            let dx=stage==0 ? 0 : (stage==2 ? val[6]:val[3])
            let dy=stage==0 ? -val[2] : (stage==3 ? val[2] : 0)
            print("Test",stage,"drag",x,y,dx,dy)
            for i in 0...6 {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.035*Double(i)){
                    let f=min(1,Double(i)*0.2)
                    let pt=self.web.convert(NSPoint(x:x+dx*f,y:y+dy*f),to:nil)
                    let kind:NSEvent.EventType = i==0 ? .leftMouseDown : i==6 ? .leftMouseUp : .leftMouseDragged
                    let ev=NSEvent.mouseEvent(with:kind, location:pt, modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:self.window.windowNumber, context:nil,eventNumber:i+stage*10,clickCount:1,pressure:1)!
                    switch kind {
                    case .leftMouseDown: self.web.mouseDown(with:ev)
                    case .leftMouseDragged: self.web.mouseDragged(with:ev)
                    default: self.web.mouseUp(with:ev)
                    }
                }
            }
            DispatchQueue.main.asyncAfter(deadline:.now()+0.42) {
                if stage==3 {self.checkPracticeLoop();return}
                let read="""
                (()=>{
                    const n=document.querySelector('#paper .note.is-selected');
                    return [+n.dataset.at,+document.querySelector('#pitch').value,+document.querySelector('#length').value]
                })()
                """
                self.web.evaluateJavaScript(read){v,error in
                    let expected=[[0,39,2],[4,37,2],[0,37,4]][stage]
                    guard (v as? [Int]) == expected else {
                        print("Expected tick, pitch and length",expected,"got",v as Any,error as Any)
                        exit(5)
                    }
                    self.send("command","undo")
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.10){self.simulateStaffDrag(stage+1)}
                }
            }
        }
    }
    // Cross a real wrap in the generated WAV using the web transport and
    // muted native player. Keep the range visible in the verification image.
    func checkPracticeLoop(){
        let script="""
        (()=>{
            const marked=[...document.querySelectorAll('#paper .in-loop')].map(e=>+e.dataset.bar);
            if(String(marked)!=='2,3,4,5')throw Error('Incorrect loop '+marked);
            if(playing)throw Error('Drag started playback');
            command('playLoop');
            scrub(doc.bars[5].end-.24,false);
            return [doc.bars[2].start,doc.bars[2].end];
        })()
        """
        web.evaluateJavaScript(script){v,error in
            guard let bounds=v as? [Double] else {print("Loop gesture failed",error as Any);exit(6)}
            DispatchQueue.main.asyncAfter(deadline:.now()+0.77) {
                guard let p=self.player,p.isPlaying,(bounds[0]..<bounds[1]).contains(p.currentTime) else {
                    print("Audio did not repeat",self.player?.currentTime as Any,bounds);exit(7)
                }
                self.web.evaluateJavaScript("document.querySelector('#head')?.parentElement.dataset.bar"){v,error in
                    guard v as? String=="2" else {print("Playhead did not repeat",v as Any,error as Any);exit(8)}
                    print("Native staff edits, loop gesture, audio and playhead wrap passed")
                    self.send("command","play")
                    self.capture()
                }
            }
        }
    }
}

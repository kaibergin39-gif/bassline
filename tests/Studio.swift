// Real WKWebView -> Swift -> Python -> Swift -> WKWebView comparison.
import Foundation
import WebKit
extension Bassline {
    func checkStudio(_ step:Int=0,_ attempt:Int=0){
        let scripts=[
            """
            if(!document.querySelector('#soloEngine option[value=umx_refined]'))return false;
            practice.set(0,3);
            window.originalBars=JSON.stringify(doc.bars);
            window.originalID=doc.title;
            command('raise');
            window.toCompare=JSON.stringify(doc.bars);
            command('compare');
            return true;
            """,
            """
            if(!$('#models option[value=umx_refined]:enabled'))return false;
            const form=$('#engines');
            if(!$('#models option[value=mirelo]:disabled')||$('#mirelo').hidden||
               $('#mireloSetup').textContent!=='Connect Mirelo…')throw Error('Missing native connection action');
            if(!$('#models option[value=klangio]:disabled')||$('#klangio').hidden||
               $('#klangioSetup').textContent!=='Connect Klangio…')throw Error('Missing Klangio connection');
            for(const profile of ['Quick','Studio','Maximum','Expert']){
              form.querySelector('[data-profile='+profile+']').click();
              if(['mirelo','klangio'].includes(form.elements.noteModel.value))throw Error('Online preset selected automatically')
            }
            const model=$('#models option[value=basicpitch]:enabled')?'basicpitch':'bassline';
            for(const [name,value] of [['separator','umx_refined'],['noteModel',model]]){
              const field=form.elements[name];field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}))
            }
            form.querySelector('button.primary').click();return true
            """,
            """
            if(!$('#takes'))return false;
            if(doc.title!==window.originalID||JSON.stringify(doc.bars)!==window.toCompare)throw Error('Chart changed before accepting');
            $('[data-listen=bass]').click();return true
            """,
            """
            if(!solo||!playing||stamp<doc.bars[0].start+.08)return false;
            $('[data-listen=mix]').click();return true
            """,
            """
            if(solo||!playing||stamp<doc.bars[0].start+.08)return false;
            $('#diffs input').click();$('#takeSelected').click();
            if(JSON.stringify(doc.bars)===window.toCompare)throw Error('No change applied');
            command('undo');
            if(JSON.stringify(doc.bars)!==window.toCompare)throw Error('Range undo failed');
            command('undo');
            if(JSON.stringify(doc.bars)!==window.originalBars)throw Error('Earlier edit lost');
            return true
            """,
            """
            if(solo||playing||!practice.enabled||practice.range.first!==0||practice.range.last!==3)return false;
            return true;
            """
        ]
        if step==scripts.count {
            print("Native model discovery, passage transcription, solo and mix playback, selective acceptance, two undos and restored loop passed")
            exit(0)
        }
        guard attempt<450 else {print("Timed out at comparison step",step);exit(1)}
        web.evaluateJavaScript("(()=>{"+scripts[step]+"})()"){ result,error in
            if let error=error {print("Step",step,error as NSError);exit(2)}
            let done=result as? Bool == true
            DispatchQueue.main.asyncAfter(deadline:.now()+0.1){
                self.checkStudio(step+(done ? 1:0),done ? 0:attempt+1)
            }
        }
    }
}

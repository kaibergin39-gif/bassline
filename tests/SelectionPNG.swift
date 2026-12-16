// Real WKWebView -> vector engraving -> canvas -> bounded macOS PNG writer.
// The test library uses only a generated fixture and a fixed destination.
import Foundation
import WebKit
import ImageIO

extension Bassline {
    func checkSelectionPNG(_ attempt:Int=0) {
        let start = """
            const l=doc.printLayout=printScore.blank(doc);
            const first=12,last=15;
            Object.assign(l.entries[first],{repeatStart:true,section:{text:'Chorus'},
                cue:{text:'Play twice',italic:true}});
            Object.assign(l.entries[last],{repeatEnd:true,ending:'1'});
            command('layout');
            layoutEditor.restore({first,last,anchor:first,key:'',tab:'bars',target:null});
            window.pngBefore=JSON.stringify({doc,sel:layoutEditor.selection()});
            $('#exportSelection').click();
            return false;
        """
        let done = """
            if($('#exportSelection').disabled)return false;
            if(!$('#toast').textContent.includes('selection.png'))throw Error($('#toast').textContent);
            if(pngBefore!==JSON.stringify({doc,sel:layoutEditor.selection()}))throw Error('Export changed the chart');
            return true;
        """
        guard attempt<120 else {fail("Timed out saving the selected bars");return}
        web.evaluateJavaScript("(()=>{"+(attempt==0 ? start : done)+"})()") { result,error in
            if let error=error {self.fail("PNG export failed. "+String(describing:error as NSError));return}
            guard result as? Bool == true else {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.1){self.checkSelectionPNG(attempt+1)}
                return
            }
            let file=testRoot.appendingPathComponent("selection.png")
            guard let src=CGImageSourceCreateWithURL(file as CFURL,nil),
                  let image=CGImageSourceCreateImageAtIndex(src,0,nil),
                  let info=CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],
                  let dpi=info[kCGImagePropertyDPIWidth] as? Double,abs(dpi-300)<1,
                  image.width>2000,image.height>250,image.height<image.width else {
                self.fail("Invalid cropped PNG or resolution");return
            }
            print("Verified selected bars as a \(image.width) x \(image.height) PNG at \(Int(dpi.rounded())) DPI with the chart unchanged.")
            exit(0)
        }
    }
}

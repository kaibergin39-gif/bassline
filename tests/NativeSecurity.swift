// Offline checks. This executable never launches the editor or opens Keychain.
import Foundation

func runNativeSecurityTests() throws {
    precondition(verify && readReviewKey()==nil)
    precondition(Set(workerEnvironment().keys).isSubset(of:["HOME","LANG","LC_ALL","TMPDIR","PATH"]))
    precondition(isEditor(editorURL))
    for candidate in [nil, URL(string:"https://example.com/index.html"), URL(string:"file://example.com/index.html"),
                      URL(string:editorURL.absoluteString+"?other"),reference] {
        precondition(!isEditor(candidate))
    }

    func fromPipe(_ text:String) -> Data? {
        let pipe=Pipe()
        pipe.fileHandleForWriting.write(Data(text.utf8))
        pipe.fileHandleForWriting.closeFile()
        return credentialLine(pipe.fileHandleForReading)
    }
    precondition(fromPipe("synthetic-value\n")==Data("synthetic-value".utf8))
    for invalid in ["", "\n", "unterminated", "bad\rheader\n", String(repeating:"x",count:2049)+"\n"] {
        precondition(fromPipe(invalid)==nil)
    }

    let file=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString+".basschart")
    defer {try? fm.removeItem(at:file)}
    let bar:Obj=["beats":4,"start":0,"end":2,"chords":[],"notes":[]]
    var doc:Obj=["bpm":120,"bars":[bar],"audioPath":"/untrusted.wav"]
    try encode(doc).write(to:file,options:.atomic)
    let parsed=try chart(file)
    precondition(parsed["audioPath"]==nil)
    let invalidBars:[[Obj]]=[[],[["beats":0,"start":0,"end":2]],[["beats":4,"start":9,"end":2]],
        [["beats":true,"start":0,"end":2]],[["beats":4,"start":false,"end":2]],
        [["beats":4,"start":0,"end":2,"notes":[NSNull()]]],[["beats":4,"start":0,"end":2,"chords":"C"]]]
    for malformed in invalidBars {
        doc["bars"]=malformed
        try encode(doc).write(to:file,options:.atomic)
        precondition((try? chart(file))==nil)
    }
    print("Editor origin, worker environment, credential pipe and chart validation passed.")
}

// No live charts, Keychain access or writes to the user's Trash. The test
// supplies a temporary folder in place of Trash and its own preferences.
import Foundation

func runChartLibraryTests() throws {
    let root=fm.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
    let suite="ChartLibraryTests."+UUID().uuidString
    let prefs=UserDefaults(suiteName:suite)!
    defer {prefs.removePersistentDomain(forName:suite);try? fm.removeItem(at:root)}
    let folder=root.appendingPathComponent("Library")
    let stems=root.appendingPathComponent("Stems")
    let trash=root.appendingPathComponent("Trash")
    for dir in [folder,stems,trash] {try fm.createDirectory(at:dir,withIntermediateDirectories:true)}
    let library=ChartLibrary(folder:folder,stems:stems,defaults:prefs) { id,_ in
        prefs.string(forKey:"recording."+id).map{URL(fileURLWithPath:$0)}
    }
    func write(_ file:URL) throws {try Data("generated".utf8).write(to:file)}
    func exists(_ file:URL)->Bool {fm.fileExists(atPath:file.path)}
    func file(_ id:String)->URL {folder.appendingPathComponent(id+".basschart")}
    func create(_ audio:URL) throws -> String {
        let id=UUID().uuidString
        let doc:Obj=["title":"Same name","bpm":120,"bars":[["beats":4,"start":0,"end":2,"notes":[],"chords":[]]]]
        try encode(doc).write(to:file(id))
        prefs.set(audio.path,forKey:"recording."+id)
        prefs.set(true,forKey:"favourite."+id)
        return id
    }
    func delete(_ id:String,title:String="Same name",offset:Double=0,fail:Bool=false,active:URL?=nil) throws -> Bool {
        let time=(try? file(id).resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate)?.timeIntervalSince1970 ?? 1
        return try library.delete(id:id,title:title,editedMS:time*1000+offset,otherAudio:active){ url in
            if fail {throw CocoaError(.fileWriteNoPermission)}
            precondition(url.resolvingSymlinksInPath().path==file(id).resolvingSymlinksInPath().path)
            try fm.moveItem(at:url,to:trash.appendingPathComponent(url.lastPathComponent))
        }
    }
    let audio=root.appendingPathComponent("original.wav"), exported=root.appendingPathComponent("sheet.pdf")
    let other=root.appendingPathComponent("other.wav")
    let unrelated=stems.appendingPathComponent(String(repeating:"0",count:32)+".wav")
    for url in [audio,exported,other,unrelated] {try write(url)}
    let caches=["umx","umx_refined","demucs","roformer","ensemble"].map{
        stems.appendingPathComponent(stemFile(audio,$0).lastPathComponent)
    }
    for url in caches {try write(url)}
    let a=try create(audio),b=try create(audio)
    prefs.set(b,forKey:"current")
    // Existing charts have no history of stem hashes.
    precondition((try? delete("../outside"))==nil)
    precondition((try? delete(a,title:"Renamed"))==nil)
    precondition((try? delete(a,offset:1000))==nil)
    precondition((try? delete(a,fail:true))==nil)
    precondition(prefs.bool(forKey:"favourite."+a) && exists(file(a)) && caches.allSatisfy(exists))
    precondition((try? delete(a))==true)
    precondition(!exists(file(a)) && exists(file(b)) && caches.allSatisfy(exists))
    precondition(!prefs.bool(forKey:"favourite."+a) && prefs.string(forKey:"current")==b)
    precondition(prefs.string(forKey:"recording."+a)==nil && prefs.bool(forKey:"favourite."+b))
    precondition((try? delete(a))==nil)
    library.remember(b,audio)
    let moved=root.appendingPathComponent("moved.wav")
    try fm.moveItem(at:audio,to:moved)
    precondition((try? delete(b))==true)
    precondition(caches.allSatisfy{!exists($0)} && exists(moved) && exists(exported) && exists(unrelated))
    precondition(prefs.string(forKey:"current")==nil && prefs.bool(forKey:"songClosed"))
    precondition(prefs.object(forKey:"stems."+b)==nil && prefs.string(forKey:"recording."+b)==nil)

    let c=try create(other),d=try create(other)
    let cached=stems.appendingPathComponent(stemFile(other).lastPathComponent)
    try write(cached)
    try fm.removeItem(at:file(c))
    try fm.createSymbolicLink(at:file(c),withDestinationURL:file(d))
    precondition((try? delete(c))==nil && exists(file(d)))
    try fm.removeItem(at:file(c))
    precondition((try? delete(d,active:other))==true && exists(cached))
    let e=try create(other)
    let protected=stems.appendingPathComponent(stemFile(other,"ensemble").lastPathComponent)
    try fm.createSymbolicLink(at:protected,withDestinationURL:exported)
    precondition((try? delete(e))==false && !exists(cached))
    precondition(exists(protected) && exists(exported) && exists(other) && exists(unrelated))
    print("Chart Trash, metadata, shared stems, moved sources, symlinks, stale selections and failure recovery passed")
}

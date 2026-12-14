import Foundation
import CryptoKit

// The stem cache is keyed by the recording, its version and the separator.
// Keep the original naming scheme so charts from previous versions work too.
private func stemKey(_ audio:URL) -> String {
    let a=try? FileManager.default.attributesOfItem(atPath:audio.path)
    return audio.path + String(describing:a?[.modificationDate]) + String(describing:a?[.size])
}
private func stemName(_ key:String,_ model:String) -> String {
    let id=key + (model=="umx" ? "" : "|"+model)
    return SHA256.hash(data:Data(id.utf8)).prefix(16).map{String(format:"%02x",$0)}.joined()+".wav"
}
func stemFile(_ audio:URL,_ model:String="umx") -> URL {
    cache.appendingPathComponent(stemName(stemKey(audio),model))
}

struct ChartLibrary {
    let folder:URL
    let stems:URL
    let defaults:UserDefaults
    let recording:(String,Obj)->URL?
    private let files=FileManager.default

    private func names(_ source:URL?) -> Set<String> {
        guard let source=source else {return []}
        let key=stemKey(source)
        return Set(["umx","umx_refined","demucs","roformer","ensemble"].map{stemName(key,$0)})
    }
    private func remembered(_ id:String) -> Set<String> {
        Set((defaults.stringArray(forKey:"stems."+id) ?? []).filter{
            $0.utf8.count==36 && $0.hasSuffix(".wav") && $0.prefix(32).allSatisfy{$0.isHexDigit}
        })
    }
    // Remember hashes, never paths supplied by a chart. This also covers a
    // recording which has subsequently been edited, moved or relinked.
    func remember(_ id:String,_ audio:URL?) {
        guard let audio=audio else {return}
        let old=remembered(id),all=old.union(names(audio))
        if old != all {defaults.set(all.sorted(),forKey:"stems."+id)}
    }

    private func isRegular(_ url:URL) -> Bool {
        guard let info=try? url.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey]) else {return false}
        return info.isRegularFile==true && info.isSymbolicLink != true
    }

    enum DeleteError:Error {case changed, unsafe}
    // Called on the serial library queue. Moving the chart is the commit point.
    // Before then no preferences, scores, recordings or stems have been changed.
    func delete(id:String,title:String,editedMS:Double,otherAudio:URL?,
                trash:(URL)throws->Void) throws -> Bool {
        guard UUID(uuidString:id) != nil,
              folder.resolvingSymlinksInPath().path==folder.standardizedFileURL.path
        else {throw DeleteError.unsafe}
        let urls=try files.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil)
        guard let target=urls.first(where:{$0.lastPathComponent==id+".basschart"}),
              isRegular(target),let doc=try? chart(target),
              let summary=librarySummary(doc),let raw=summary["title"] as? String
        else {throw DeleteError.changed}
        let label=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard (label.isEmpty ? "Untitled":label)==title,editedMS.isFinite,editedMS>0
        else {throw DeleteError.changed}

        // Protect every other chart, including other transcriptions of this
        // recording. An unreadable sibling makes ownership uncertain.
        let source=recording(id,doc)
        var unused=remembered(id).union(names(source))
        var complete=true
        func protect(_ url:URL?) {
            guard let url=url else {return}
            unused.subtract(names(url))
            unused.remove(url.lastPathComponent)
            unused.remove(url.resolvingSymlinksInPath().lastPathComponent)
        }
        protect(otherAudio)
        if let source=source {
            unused.remove(source.lastPathComponent)
            unused.remove(source.resolvingSymlinksInPath().lastPathComponent)
        }
        for file in urls where file.pathExtension=="basschart" && file != target && !unused.isEmpty {
            let key=file.deletingPathExtension().lastPathComponent
            guard UUID(uuidString:key) != nil else {continue}
            guard isRegular(file),let saved=try? chart(file) else {
                complete=false;unused.removeAll();break
            }
            unused.subtract(remembered(key))
            protect(recording(key,saved))
        }
        let fresh=URL(fileURLWithPath:target.path)
        guard isRegular(fresh),let modified=try fresh.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate,
              abs(modified.timeIntervalSince1970*1000-editedMS)<0.01 else {throw DeleteError.changed}
        try trash(fresh)

        for key in ["favourite.","recording.","stems."] {defaults.removeObject(forKey:key+id)}
        if defaults.string(forKey:"current")==id {
            defaults.removeObject(forKey:"current")
            defaults.set(true,forKey:"songClosed")
        }
        // Never follow a redirected cache directory or recursively delete an
        // unexpected entry. Account-wide paid job caches are separate.
        guard !unused.isEmpty else {return complete}
        guard stems.resolvingSymlinksInPath().path==stems.standardizedFileURL.path else {return false}
        for name in unused {
            let file=stems.appendingPathComponent(name)
            guard files.fileExists(atPath:file.path) else {continue}
            guard isRegular(file) else {complete=false;continue}
            if unlink(file.path) != 0 {complete=false}
        }
        return complete
    }
}

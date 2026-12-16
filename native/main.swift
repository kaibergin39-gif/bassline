import AppKit
import WebKit
import AVFoundation
import CryptoKit
import PDFKit
import ImageIO
import UniformTypeIdentifiers

typealias Obj = [String:Any]
let fm = FileManager.default
#if SELECTION_TESTS || NOTATION_TESTS || LIBRARY_TESTS || STAFF_TESTS || STUDIO_TESTS || SECURITY_TESTS
let resources = URL(fileURLWithPath: fm.currentDirectoryPath)
let verify = true
#else
let resources = Bundle.main.resourceURL!
let verify = CommandLine.arguments.contains("--verify")
#endif
let testRoot = URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("tmp/check")
let store = (verify ? testRoot : fm.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0])
    .appendingPathComponent("app.bassline.editor")
let cache = (verify ? testRoot : fm.urls(for:.cachesDirectory,in:.userDomainMask)[0])
    .appendingPathComponent("app.bassline.editor/Stems")
let reference = resources.appendingPathComponent("examples/Practice Groove.basschart")
let demoAudio = resources.appendingPathComponent("examples/Practice Groove.wav")
let editorURL = resources.appendingPathComponent("web/index.html")
let extensions = ["mp3","m4a","wav","aiff","aif","aac","caf","flac","mp4"]
func isEditor(_ url:URL?) -> Bool {
    guard let url=url, url.isFileURL, (url.host ?? "").isEmpty,
          url.query==nil, url.fragment==nil else {return false}
    return url.standardizedFileURL.path == editorURL.standardizedFileURL.path
}

// Only an explicitly launched review session reads the launcher's pipe.
// The key stays out of argv, the environment, preferences and the WebView.
func readReviewKey() -> Data? {
    guard !verify,ProcessInfo.processInfo.environment["BASSLINE_ENABLE_REVIEW"]=="1",
          isatty(STDIN_FILENO)==0 else {return nil}
    return credentialLine(FileHandle.standardInput)
}
func credentialLine(_ handle:FileHandle) -> Data? {
    var data=Data()
    while data.count<=2048 {
        guard let byte=handle.readData(ofLength:1).first else {return nil}
        if byte==10 {return data.isEmpty ? nil : data}
        guard (33...126).contains(byte) else {return nil}
        data.append(byte)
    }
    return nil
}
func workerEnvironment() -> [String:String] {
    var env=ProcessInfo.processInfo.environment.filter{["HOME","TMPDIR","LANG","LC_ALL"].contains($0.key)}
    env["PATH"]="/usr/bin:/bin:/usr/sbin:/sbin"
    return env
}
func workerPython() -> URL? {
    let pointer=resources.appendingPathComponent("engine/model-root.txt")
    let root:URL
    if let raw=try? String(contentsOf:pointer,encoding:.utf8) {
        let path=raw.trimmingCharacters(in:.newlines)
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\n") else {return nil}
        root=URL(fileURLWithPath:path)
    } else {
        #if STAFF_TESTS || STUDIO_TESTS || LOOP_TESTS || SECURITY_TESTS
        root=resources
        #else
        return nil
        #endif
    }
    let python=root.appendingPathComponent(".venv/bin/python3")
    return fm.isExecutableFile(atPath:python.path) ? python : nil
}
func encode(_ object:Any) throws -> Data {
    guard JSONSerialization.isValidJSONObject(object) else {throw CocoaError(.fileWriteUnknown)}
    return try JSONSerialization.data(withJSONObject:object,options:[.withoutEscapingSlashes])
}
func chart(_ file:URL) throws -> Obj {
    let info=try file.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey])
    guard info.isRegularFile==true, let size=info.fileSize, (1...16*1024*1024).contains(size),
          var result = try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? Obj,
          let bpm=result["bpm"] as? Double, (10...500).contains(bpm),
          let bars = result["bars"] as? [Obj], (1...5000).contains(bars.count),
          bars.allSatisfy({ bar in
              guard let beats=bar["beats"] as? Int, CFGetTypeID(bar["beats"] as AnyObject) != CFBooleanGetTypeID(), (1...8).contains(beats),
                    let start=bar["start"] as? Double, let end=bar["end"] as? Double,
                    CFGetTypeID(bar["start"] as AnyObject) != CFBooleanGetTypeID(),
                    CFGetTypeID(bar["end"] as AnyObject) != CFBooleanGetTypeID(),
                    start>=0, end>start, end<=86400 else {return false}
              return ["notes","chords"].allSatisfy { field in
                  guard let events=bar[field] else {return true}
                  return events is [Obj] || events is NSNull
              }
          })
    else { throw CocoaError(.fileReadCorruptFile) }
    // Audio paths are local app state. A chart cannot choose a file to read.
    result.removeValue(forKey:"audioPath")
    return result
}

// The library only needs a short excerpt. Never pass paths, waveforms,
// practice notes, raw project data or an entire performance to the list.
func librarySummary(_ doc:Obj) -> Obj? {
    guard let bars=doc["bars"] as? [Obj], !bars.isEmpty else {return nil}
    let state=doc["practice"] as? Obj ?? [:]
    func index(_ key:String,_ fallback:Int)->Int {
        min(bars.count-1,max(0,state[key] as? Int ?? fallback))
    }
    let bar=index("bar",0), first=index("first",bar)
    let last=max(first,index("last",first)), enabled=state["enabled"] as? Bool ?? false
    let start=enabled ? first : bar
    func text(_ value:Any?,_ max:Int)->String { String((value as? String ?? "").prefix(max)) }
    let excerpt:[Obj]=bars.dropFirst(start).prefix(28).map { b in
        let beats=min(8,max(1,b["beats"] as? Int ?? 4)),ticks=beats*4
        func events(_ key:String)->[Obj] {
            var slots=[Int:Obj]()
            for event in (b[key] as? [Obj] ?? []).prefix(128) {
                guard let at=event["at"] as? Int, (0..<ticks).contains(at), slots[at]==nil else {continue}
                if key=="notes" {
                    guard let midi=event["midi"] as? Int, (12...84).contains(midi),
                          let length=event["len"] as? Int, length>0 else {continue}
                    slots[at]=["at":at,"midi":midi,"len":min(length,ticks-at)]
                } else {
                    let name=text(event["name"],32)
                    if !name.isEmpty {slots[at]=["at":at,"name":name]}
                }
            }
            return slots.keys.sorted().compactMap{slots[$0]}
        }
        let notes=events("notes"),chords=events("chords")
        return ["beats":beats,"notes":notes,"chords":chords,"section":text(b["section"],128)]
    }
    let section=bars[...start].reversed().lazy.compactMap{$0["section"] as? String}.first{!$0.isEmpty}
    var engines=Obj()
    if let values=doc["engines"] as? Obj {
        for name in ["separator","noteModel","beatModel","chordModel"] {
            if let value=values[name] as? String {engines[name]=text(value,48)}
        }
        if let options=values["crossCheck"] as? [String] {
            engines["crossCheck"]=options.prefix(8).map{text($0,48)}
        }
    }
    let title=text(doc["title"],120)
    return ["title":title.isEmpty ? "Untitled" : title,"artist":text(doc["artist"],100),
            "key":text(doc["key"],8),"bpm":doc["bpm"] as? Double ?? 120,
            "beats":doc["beats"] as? Int ?? 4,"count":bars.count,
            "auto":doc["automatic"] as? Bool ?? false,"status":text(state["status"],32),
            "bar":bar,"first":first,"last":last,"enabled":enabled,
            "speed":state["speed"] as? Double ?? 1,"engines":engines,
            "previewStart":start,"preview":excerpt,"section":text(section,128)]
}

// Keep the full recording ready for ordinary playback. For a practice loop,
// the audio engine repeats an exact PCM excerpt. The UI timer only observes it.
final class PracticePlayer {
    private static let decoder = DispatchQueue(label:"local.bassline.loop", qos:.userInitiated)
    private var recording:AVAudioPlayer
    private var excerpt:AudioTransport?
    private var active:AudioTransport { excerpt ?? recording }
    private var loop:Range<Double>?
    private var request:Progress?
    private var pendingFile:URL?
    private var cursor = 0.0
    private var resumeWhenReady = false
    var onError:((String) -> Void)?
    var onLoopFailed:(() -> Void)?
    var rate:Float = 1 { didSet { if rate != oldValue { active.rate = rate } } }
    // Leave room for resampling and pitch-preserving slowdown on loud masters.
    private static let headroom:Float = 0.8
    var volume:Float = 1 { didSet { active.volume = gain } }
    private var gain:Float { volume * Self.headroom }
    // Chart seconds are always on the original mix's timeline. A separately
    // decoded bass stem can be a few frames shorter or longer at its tail.
    let duration:Double
#if LOOP_TESTS
    var instrumentedPlayer:AudioTransport {active}
#endif
    var isPreparing:Bool { request != nil }
    var isPlaying:Bool { isPreparing ? resumeWhenReady : active.isPlaying }
    var currentTime:Double {
        get {
            if isPreparing { return cursor }
            guard let clip=excerpt, let span=loop else { return recording.currentTime }
            let relative = max(0,clip.currentTime).truncatingRemainder(dividingBy:clip.duration)
            return min(span.upperBound.nextDown,span.lowerBound + relative)
        }
        set {
            if let span=loop {
                cursor = span.contains(newValue) ? newValue : span.lowerBound
                if let clip=excerpt {
                    clip.currentTime = min(clip.duration.nextDown,cursor - span.lowerBound)
                }
            } else {
                recording.currentTime = max(0,min(newValue,duration,recording.duration))
            }
        }
    }

    init(_ audio:AVAudioPlayer) {
        recording = audio
        duration = audio.duration
        volume = audio.volume
        audio.volume = gain
        audio.enableRate = true
        audio.prepareToPlay()
    }
    deinit { cancelBuild() }

    @discardableResult func play() -> Bool {
        if isPreparing { resumeWhenReady = true; return true }
        if active.isPlaying { return true }
        if let file = active as? AVAudioPlayer, gain > 0 {
            file.volume = 0
            guard file.play() else { return false }
            file.setVolume(gain, fadeDuration:0.006)
            return true
        }
        return active.play()
    }
    func pause() {
        resumeWhenReady = false
        active.pause()
    }
    private func cancelBuild() {
        request?.cancel()
        request = nil
        if let file=pendingFile {try? fm.removeItem(at:file)}
        pendingFile = nil
    }
    func stop() {
        cancelBuild()
        active.stop()
        excerpt = nil
        loop = nil
    }
    func setLoop(_ range:[Double]) {
        var next:Range<Double>?
        if range.count == 2, range[0].isFinite, range[1].isFinite {
            let start=max(0,range[0]), end=min(duration,range[1])
            if end > start { next = start..<end }
        }
        guard next != loop else { return }
        let position = next?.lowerBound ?? currentTime
        let playing = isPlaying
        loop = next
        route(to:recording, at:position, playing:playing)
    }
    func switchTo(_ audio:AVAudioPlayer) {
        route(to:audio, at:currentTime, playing:isPlaying)
    }
    private func route(to audio:AVAudioPlayer, at time:Double, playing:Bool) {
        cancelBuild()
        active.pause()
        excerpt = nil
        if recording !== audio {
            recording = audio
            recording.enableRate = true
        }
        recording.volume = gain
        recording.rate = rate
        guard let span=loop, let source=audio.url else {
            loop = nil
            currentTime = time
            if playing && !play() { onError?("Couldn’t play the recording.") }
            return
        }

        // While decoding, newer seek/play/pause commands update the cursor
        // and intent. A canceled build can never replace a newer selection.
        let token = Progress(totalUnitCount:1)
        let file = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".caf")
        request = token
        pendingFile = file
        resumeWhenReady = playing
        currentTime = time
        Self.decoder.async { [weak self] in
            guard !token.isCancelled else {return}
            let result = Result {try Self.render(source, span, file, token)}
            DispatchQueue.main.async { [weak self] in
                guard let self=self, self.request === token else { return }
                self.request = nil
                self.pendingFile = nil
                switch result {
                case .success(let clip):
                    self.excerpt = clip
                    clip.volume = self.gain
                    clip.rate = self.rate
                    self.currentTime = self.cursor
                    if self.resumeWhenReady && !self.play() { self.onError?("Couldn’t play this loop.") }
                case .failure(let error):
                    self.loop = nil
                    self.currentTime = self.cursor
                    self.onLoopFailed?()
                    self.onError?("Couldn’t prepare this loop. " + error.localizedDescription)
                }
            }
        }
    }

    // Decode once. Common practice loops stay in memory. Long selections
    // stream from an uncompressed CAF to bound memory use.
    private static func render(_ source:URL, _ span:Range<Double>, _ file:URL, _ token:Progress) throws -> AudioTransport {
        let input = try AVAudioFile(forReading:source)
        let format = input.processingFormat
        let first = AVAudioFramePosition((span.lowerBound * format.sampleRate).rounded())
        let last = AVAudioFramePosition((span.upperBound * format.sampleRate).rounded())
        guard first < last, first < input.length,
              let buffer = AVAudioPCMBuffer(pcmFormat:format, frameCapacity:32768) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let length = last - first
        let audible = min(length, input.length - first)
        let bytesPerFrame = Int64(format.channelCount) * Int64(MemoryLayout<Float>.size)
        let resident = length <= BufferedLoop.byteLimit / bytesPerFrame
            ? AVAudioPCMBuffer(pcmFormat:format, frameCapacity:AVAudioFrameCount(length)) : nil
        resident?.frameLength = AVAudioFrameCount(length)
        input.framePosition = first
        // The prepared player retains the open file descriptor. Unlink the
        // temporary name immediately, including on failure or cancellation.
        defer {try? fm.removeItem(at:file)}
        if token.isCancelled {throw CancellationError()}
        do {
            var settings = format.settings
            settings[AVLinearPCMIsNonInterleaved] = false
            let output = resident == nil ? try AVAudioFile(forWriting:file, settings:settings) : nil
            var remaining = length
            while remaining > 0 {
                if token.isCancelled {throw CancellationError()}
                let offset = length - remaining
                let count = min(AVAudioFramePosition(buffer.frameCapacity),remaining)
                let available = input.length - (last - remaining)
                if available > 0 {
                    try input.read(into:buffer,frameCount:AVAudioFrameCount(min(count,available)))
                } else {
                    buffer.frameLength = 0
                }
                if buffer.frameLength == 0 {
                    // Retain the same period on a slightly shorter solo stem.
                    guard remaining <= AVAudioFramePosition(format.sampleRate * 0.2),
                          let channels=buffer.floatChannelData else {throw CocoaError(.fileReadCorruptFile)}
                    buffer.frameLength = AVAudioFrameCount(count)
                    for ch in 0..<Int(format.channelCount) {
                        channels[ch].update(repeating:0, count:Int(count))
                    }
                }
                smoothLoopEdges(buffer, offset:offset, audibleFrames:audible)
                if let output = output {
                    try output.write(from:buffer)
                } else if let dest=resident?.floatChannelData, let src=buffer.floatChannelData {
                    for ch in 0..<Int(format.channelCount) {
                        (dest[ch] + Int(offset)).update(from:src[ch], count:Int(buffer.frameLength))
                    }
                } else {throw CocoaError(.fileReadCorruptFile)}
                remaining -= AVAudioFramePosition(buffer.frameLength)
            }
        }
        if token.isCancelled {throw CancellationError()}
        if let resident=resident {
            let clip=BufferedLoop(resident)
            clip.prepare() // Allocate render resources on the decoder queue.
            return clip
        }
        let clip = try AVAudioPlayer(contentsOf:file)
        clip.enableRate = true
        clip.numberOfLoops = -1
        guard abs(clip.duration * format.sampleRate - Double(last-first)) < 0.5,
              clip.prepareToPlay() else {throw CocoaError(.fileReadCorruptFile)}
        return clip
    }
}

class ScoreView: WKWebView {
    var drop: ((URL)->Void)?
    var file: ((NSDraggingInfo)->URL?) = { sender in
        let paths = sender.draggingPasteboard.readObjects(forClasses:[NSURL.self],
                         options:[.urlReadingFileURLsOnly:true]) as? [URL]
        return paths?.first
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if file(sender) != nil {return .copy}
        return super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender:NSDraggingInfo)->NSDragOperation {
        if file(sender) != nil {return .copy}
        return super.draggingUpdated(sender)
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if let url=file(sender) {drop?(url); return true}
        return super.performDragOperation(sender)
    }
}

final class Bassline: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var window:NSWindow!
    var web: ScoreView!
    var audioURL:URL?
    private let notationPlayer = NotationPlayer(muted:verify)
    var player:PracticePlayer?
    var rate:Float=1
    var timer:Timer?
    var task:Process?
    private let reviewKey=readReviewKey()
    var pending:URL?
    private var droppedAudio:URL?
    private var hasSong=false
    private var persisted=false
    private var deletingChart=false
    private var preparingPNG=false
    private let library=ChartLibrary(folder:store,stems:cache,defaults:.standard){ id,chart in
        guard let path=UserDefaults.standard.string(forKey:"recording."+id),
              path.hasPrefix("/"), !path.hasPrefix("//"),
              extensions.contains(URL(fileURLWithPath:path).pathExtension.lowercased()) else {return nil}
        return URL(fileURLWithPath:path)
    }
    private var listGeneration=0
    private let libraryQueue=DispatchQueue(label:"local.bassline.library",qos:.userInitiated)
    private var showStart:Bool {
        verify || (UserDefaults.standard.object(forKey:"showStart") as? Bool ?? true)
    }
    var ready=false
    var docID = UUID().uuidString
    private static let a4 = CGRect(x:0, y:0, width:210 * 72 / 25.4, height:297 * 72 / 25.4)
    var printing:WKWebView?
    var pdfTarget:URL?
    var pages=0
    var pdfData=NSMutableData()
    var pdfContext:CGContext?
    var outputPage=0

    func applicationDidFinishLaunching(_ note:Notification) {
        do {
            try fm.createDirectory(at: store, withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            try fm.createDirectory(at: cache, withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        } catch { NSLog("Could not initialize the local Bassline library.") }
        menu()
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self,name:"app")
        config.preferences.isElementFullscreenEnabled = false
        let room=NSScreen.main?.visibleFrame.size ?? NSSize(width:1360,height:890)
        let rect=NSRect(x:0,y:0,width:verify ? 1360 : min(room.width-28,1480),height:verify ? 880 : min(room.height-52,980))
        web=ScoreView(frame:rect,configuration:config)
        web.navigationDelegate=self
        web.setValue(false,forKey:"drawsBackground")
        web.drop={ [weak self] url in self?.openURL(url) }
        web.registerForDraggedTypes([.fileURL])
        window=NSWindow(contentRect:rect,styleMask:[.titled,.resizable,.closable,.miniaturizable],backing:.buffered,defer:false)
        window.title="Bassline"
        window.delegate=self
        window.contentView=web
        window.minSize=NSSize(width:980,height:670)
        window.center()
        window.isReleasedWhenClosed=false
        if !verify {window.setFrameAutosaveName("BasslineWindow")}
        window.makeKeyAndOrderFront(nil)
        if !verify {NSApp.activate(ignoringOtherApps:true)}
        web.loadFileURL(editorURL,allowingReadAccessTo:editorURL.deletingLastPathComponent())
    }
    func webView(_ view:WKWebView,decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        let target=action.request.url
        let trusted=(view===web && isEditor(target)) ||
                    (view===printing && target?.absoluteString=="about:blank")
        decisionHandler(trusted && action.targetFrame?.isMainFrame==true ? .allow : .cancel)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification:Notification) {
        notationPlayer.stop()
        player?.stop()
        cancelTask()
    }
    func application(_ application:NSApplication, open urls:[URL]) {
        if let url=urls.first { if ready {openURL(url)} else {pending=url} }
    }
    func menu(){
        let main=NSMenu()
        func add(_ name:String,_ items:[(String,String,String)]){
            let root=main.addItem(withTitle:name,action:nil,keyEquivalent:"")
            let sub=NSMenu(title:name)
            root.submenu=sub
            for (title,action,key) in items {
                if title.isEmpty {sub.addItem(.separator());continue}
                let custom=action.hasPrefix("@")
                let item=sub.addItem(withTitle:title,action:custom ? #selector(command(_:)) : NSSelectorFromString(action),keyEquivalent:key)
                if custom {item.target=self;item.representedObject=String(action.dropFirst())}
            }
        }
        let sep=("","","")
        add("Bassline",[("About Bassline","orderFrontStandardAboutPanel:",""),("Mirelo Account…","@mireloSetup",","),("Klangio Account…","@klangioSetup",""),sep,("Hide Bassline","hide:","h"),("Quit Bassline","terminate:","q")])
        add("File",[("New Song…","@import","o"),("Open Chart…","@open","O"),("My Charts","@library","l"),("Start Window","@home",""),sep,("Save Chart As…","@save","s"),("Print Layout…","@layout",""),("Export PDF…","@pdf","e"),("Print…","@print","p"),sep,("Close Song","@closeSong","W"),("Close Window","performClose:","w")])
        add("Edit",[("Undo","@undo","z"),("Redo","@redo","Z"),sep,("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")])
        add("Window",[("Minimize","performMiniaturize:","m"),("Zoom","performZoom:","")])
        NSApp.mainMenu=main
    }
    @objc func command(_ item:NSMenuItem){
        guard let cmd=item.representedObject as? String else {return}
        if cmd=="mireloSetup" {mireloSetup()}
        else if cmd=="klangioSetup" {klangioSetup()}
        else {send("command",cmd)}
    }
    func klangioSetup(){
        guard !verify,window.attachedSheet==nil,task==nil else {return}
        KlangioAccount.setup(in:window){ [weak self] message in
            if let message=message {self?.send("toast",message)}
            self?.discover()
        }
    }
    func mireloSetup(){
        guard !verify,window.attachedSheet==nil,task==nil else {return}
        MireloAccount.setup(in:window){ [weak self] message in
            if let message=message {self?.send("toast",message)}
            self?.discover()
        }
    }
    func send(_ event:String,_ payload:Any = [:]){
        guard isEditor(web.url) else {return}
        web.callAsyncJavaScript("window.receive(eventName,payload)", arguments:["eventName":event,"payload":payload],
                                in:nil,in:.page) { result in
            if case .failure = result,verify {print("Editor message failed.");exit(2)}
        }
    }
    func fail(_ message:String){
        send("error",message)
        if verify {print(message);exit(1)}
    }
    func cancelTask(){
        guard let job=task else {return}
        task=nil
        if job.isRunning {
            let pid=job.processIdentifier
            if pid>1 && getpgid(pid)==pid {kill(-pid,SIGTERM)}
            else {job.terminate()}
        }
    }
    func discover(){
        guard let python=workerPython() else {return}
        DispatchQueue.global(qos:.userInitiated).async {
            let p=Process(), stdout=Pipe()
            p.executableURL=python
            p.arguments=["-E","-s","-B",resources.appendingPathComponent("engine/catalogue.py").path]
            var env=workerEnvironment()
            if self.reviewKey != nil {env["BASSLINE_ENABLE_REVIEW"]="1"}
            env["BASSLINE_KLANGIO"] = !verify && KlangioAccount.configured ? "ready" : "missing"
            env["BASSLINE_MIRELO"] = !verify && MireloAccount.configured ? "ready" : "missing"
            p.environment=env
            p.standardOutput=stdout
            p.standardInput=FileHandle.nullDevice
            p.standardError=FileHandle.nullDevice
            guard (try? p.run()) != nil else {return}
            let bytes=stdout.fileHandleForReading.readDataToEndOfFile()
            if let obj=try? JSONSerialization.jsonObject(with:bytes) as? Obj {
                DispatchQueue.main.async{self.send("engines",obj)}
            }
        }
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage){
        guard message.webView===web, message.frameInfo.isMainFrame, isEditor(web.url),
              isEditor(message.frameInfo.request.url), let data=message.body as? Obj,
              let cmd=data["cmd"] as? String else {return}
        guard !deletingChart else {return}
        switch cmd {
        case "ready":
            ready=true
            discover()
            if let url=pending {
                if url.pathExtension.lowercased() != "basschart" {openStartupSong()}
                openURL(url)
            }
            else if verify {
                if let path=ProcessInfo.processInfo.environment["CHECK_IMPORT"] {
                    let settings=checkOptions()
                    let url=URL(fileURLWithPath:path)
                    run(url,settings)
                }
                else if let path=ProcessInfo.processInfo.environment["CHECK_CHART"] {load(URL(fileURLWithPath:path))}
                else {openReference()}
            } else {openStartupSong()}
        case "engines": discover()
        case "mireloSetup": mireloSetup()
        case "klangioSetup": klangioSetup()
        case "import","open","link": choose(cmd,data["options"] as? Obj ?? [:])
        case "example": openReference()
        case "library": list()
        case "deleteChart":
            guard !verify,web.url?.standardizedFileURL==resources.appendingPathComponent("web/index.html").standardizedFileURL,
                  let id=data["id"] as? String,let title=data["title"] as? String,let time=data["time"] as? Double,
                  task==nil,printing==nil,window.attachedSheet==nil else {
                fail("Couldn’t delete this chart. Wait for any other operation to finish and try again.")
                return
            }
            deleteChart(id,title,time)
        case "startupPreference":
            if !verify,let enabled=data["enabled"] as? Bool {UserDefaults.standard.set(enabled,forKey:"showStart")}
        case "songResumed":
            if !verify && hasSong {UserDefaults.standard.removeObject(forKey:"songClosed")}
        case "favourite":
            if !verify,let id=data["id"] as? String,let url=internalURL(id),
               fm.fileExists(atPath:url.path),let value=data["value"] as? Bool {
                UserDefaults.standard.set(value,forKey:"favourite."+id)
            }
        case "discardDrop": droppedAudio=nil
        case "transcribeDrop":
            guard let url=droppedAudio,task==nil else {return}
            droppedAudio=nil
            run(url,data["options"] as? Obj ?? [:])
        case "load":
            if let id=data["id"] as? String,let url=internalURL(id){load(url,existing:id)}
        case "autosave","practice","closeSong":
            let closing=cmd=="closeSong"
            // A pause/position update for the previous song may still be in
            // the WebKit queue when a newly opened song has replaced it.
            guard hasSong,(data["id"] as? String ?? docID)==docID else {
                if closing {fail("The open song changed. Check the current chart before closing.")}
                return
            }
            guard !closing || (task==nil && printing==nil) else {
                fail("Wait for the current operation to finish before closing the song.")
                return
            }
            if !verify,var object=data["chart"] as? Obj,let file=internalURL(docID) {
                do {
                    object.removeValue(forKey:"audioPath")
                    if persisted && !fm.fileExists(atPath:file.path) {
                        fail("The chart is no longer in My charts. Use Save as to keep your changes.")
                        return
                    }
                    try encode(object).write(to:file,options:.atomic)
                    if !persisted {library.remember(docID,audioURL)}
                    persisted=true
                    UserDefaults.standard.set(audioURL?.path,forKey:"recording."+docID)
                    UserDefaults.standard.set(docID,forKey:"current")
                    if !closing {
                        UserDefaults.standard.removeObject(forKey:"songClosed")
                        send("saved")
                    }
                } catch {fail("Couldn’t save your edits. "+error.localizedDescription);return}
            } else if !verify && !(closing && data["chart"] is NSNull) {
                fail("Couldn’t save your edits. Keep the chart open and try Save as.")
                return
            }
            if closing {
                if !verify {UserDefaults.standard.set(true,forKey:"songClosed")}
                prepare(nil);audioURL=nil;droppedAudio=nil;hasSong=false
                send("songClosed")
            }
        case "save","pdf","print": export(data,cmd)
        case "savePNG": exportSelection(data)
        case "analyze","stem":
            guard let url=audioURL else {fail("Relink the recording first.");return}
            run(url,cmd=="stem" ? ["stemOnly":true] : data["options"] as? Obj ?? [:])
        case "cancel":
            cancelTask()
            send("cancelled")
        case "notationPlay":
            guard let id=data["id"] as? Int, let part=data["part"] as? Obj else {return}
            guard hasSong,task==nil,printing==nil else {
                send("notation",["id":id,"failed":true]);return
            }
            if player?.isPlaying==true {player?.pause();tellTime()}
            do {
                try notationPlayer.play(part,update:{ [weak self] tick in
                    self?.send("notation",["id":id,"tick":tick])
                },finished:{ [weak self] in
                    self?.send("notation",["id":id])
                })
            } catch { send("notation",["id":id,"failed":true]) }
        case "notationStop": notationPlayer.stop()
        case "notationClick":
            if let enabled=data["enabled"] as? Bool {notationPlayer.setClick(enabled)}
        case "play":
            notationPlayer.stop()
            if let t=data["time"] as? Double {seek(t)}
            if player?.play() != true {fail("Couldn’t play the recording. Try linking the file again.")}
            tellTime()
        case "pause": player?.pause();tellTime()
        case "seek": if let t=data["time"] as? Double {seek(t);tellTime()}
        case "rate": if let value=data["value"] as? NSNumber, (0.25...2).contains(value.floatValue) {rate=value.floatValue; player?.rate=rate}
        case "loop": player?.setLoop(data["range"] as? [Double] ?? []);tellTime()
        case "source": switchSource(data["bass"] as? Bool == true,data["separator"] as? String ?? "umx")
        case "test": if verify {check()}
        case "log": if verify {print("Editor script error.");exit(2)}
        default: break
        }
    }
    func internalURL(_ id:String)->URL? {
        guard UUID(uuidString:id) != nil else {return nil}
        return store.appendingPathComponent(id+".basschart")
    }
    private func deleteChart(_ id:String,_ title:String,_ time:Double){
        deletingChart=true
        listGeneration += 1
        let deletingOpen=hasSong && id==docID
        let keepAudio=deletingOpen ? nil:audioURL
        let library=self.library
        libraryQueue.async {
            do {
                let complete=try library.delete(id:id,title:title,editedMS:time,otherAudio:keepAudio) { file in
                    try fm.trashItem(at:file,resultingItemURL:nil)
                }
                DispatchQueue.main.async {
                    self.deletingChart=false
                    if deletingOpen {
                        self.prepare(nil)
                        self.audioURL=nil;self.droppedAudio=nil;self.hasSong=false;self.persisted=false
                    }
                    self.send("chartDeleted",["id":id,"cleanupIncomplete":!complete])
                }
            } catch {
                let message=error is ChartLibrary.DeleteError ?
                    "This chart changed or is no longer available. Check the refreshed list and try again." :
                    "Couldn’t move the chart to the Trash. The chart and its files are still in place."
                DispatchQueue.main.async {
                    self.deletingChart=false
                    self.fail(message)
                }
            }
        }
    }
    func list(){
        // File I/O and JSON decoding must not stall playback, scrolling or edits.
        listGeneration += 1
        let generation=listGeneration
        libraryQueue.async {
            let keys:Set<URLResourceKey>=[.contentModificationDateKey,.isRegularFileKey,.isSymbolicLinkKey]
            let files=(try? fm.contentsOfDirectory(at:store,includingPropertiesForKeys:Array(keys))) ?? []
            let docs:[Obj]=files.compactMap{url in
                let id=url.deletingPathExtension().lastPathComponent
                guard url.pathExtension=="basschart",UUID(uuidString:id) != nil,
                      let info=try? url.resourceValues(forKeys:keys),
                      info.isRegularFile==true,info.isSymbolicLink != true,
                      let doc=try? chart(url),var item=librarySummary(doc) else {return nil}
                item["time"]=info.contentModificationDate?.timeIntervalSince1970 ?? 0
                item["id"]=id
                return item
            }
            DispatchQueue.main.async {
                guard self.listGeneration==generation else {return}
                let rows:[Obj]=docs.map{ row in
                    var item=row
                    if let id=row["id"] as? String {
                        item["favourite"] = !verify && UserDefaults.standard.bool(forKey:"favourite."+id)
                    }
                    return item
                }
                self.send("library",rows)
            }
        }
    }
    func choose(_ action:String,_ options:Obj){
        let panel=NSOpenPanel()
        panel.allowedContentTypes=(action=="open" ? ["basschart"] : extensions).compactMap{UTType(filenameExtension:$0)}
        panel.prompt=action=="open" ? "Open chart" : (action=="link" ? "Link audio" : "Transcribe")
        panel.beginSheetModal(for:window){ result in
            guard result == .OK,let url=panel.url else {return}
            if action=="link" {
                guard let p=try? AVAudioPlayer(contentsOf:url) else {self.fail("Couldn’t read this recording.");return}
                self.audioURL=url;self.prepare(p)
                if self.persisted && !verify {self.library.remember(self.docID,url)}
                self.send("linked",["path":url.lastPathComponent,"duration":p.duration])
            } else if action=="import" {self.run(url,options)}
            else {self.openURL(url)}
        }
    }
    func openURL(_ url:URL){
        guard !deletingChart,url.isFileURL,task==nil,printing==nil else {return}
        if url.pathExtension.lowercased()=="basschart" {load(url)}
        else if extensions.contains(url.pathExtension.lowercased()) {
            // Only the name is exposed before the user chooses the models.
            // Consent prompts and credentials stay in the host.
            droppedAudio=url
            send("droppedAudio",url.lastPathComponent)
        }
        else {fail("Choose MP3, M4A, WAV, AIFF, AAC, CAF, FLAC or a Bassline chart.")}
    }
    func openStartupSong(){
        if let id=UserDefaults.standard.string(forKey:"current"),let url=internalURL(id),
           fm.fileExists(atPath:url.path) {load(url,existing:id,startup:true)}
        else {openReference(startup:true)}
    }
    func openReference(startup:Bool=false){load(reference,example:true,startup:startup)}
    func load(_ file:URL,example:Bool=false,existing:String?=nil,startup:Bool=false,recording:URL?=nil){
        do {
            var object=try chart(file)
            // Only a native file selection, local library link or bundled demo
            // can supply audio. External chart files always require relinking.
            audioURL=example ? demoAudio : recording
            if let id=existing, let path=UserDefaults.standard.string(forKey:"recording."+id),
                path.hasPrefix("/"), !path.hasPrefix("//"),
                extensions.contains(URL(fileURLWithPath:path).pathExtension.lowercased()) {
                audioURL=URL(fileURLWithPath:path)
            }
            rate=1
            prepare(audioURL.flatMap{try? AVAudioPlayer(contentsOf:$0)})
            docID=existing ?? UUID().uuidString
            hasSong=true;droppedAudio=nil;persisted=existing != nil
            if !verify && persisted {library.remember(docID,audioURL)}
            if example {object["reference"]=true}
            if !verify {
                if !startup {UserDefaults.standard.removeObject(forKey:"songClosed")}
                if let id=existing {UserDefaults.standard.set(id,forKey:"current")}
                else if example {UserDefaults.standard.removeObject(forKey:"current")}
            }
            let closed=startup && !verify && UserDefaults.standard.bool(forKey:"songClosed")
            send("chart",["chart":object,"id":docID,"duration":player?.duration ?? 0,
                          "example":example,"save":existing==nil && !example,"test":verify,
                          "startup":startup && !verify,"showStart":showStart,"closed":closed])
        } catch {
            if !hasSong && !example && !verify {openReference(startup:startup)}
            fail("This chart could not be opened. "+error.localizedDescription)
        }
    }
    func prepare(_ p:AVAudioPlayer?){
        notationPlayer.stop()
        player?.stop()
        player=p.map(PracticePlayer.init)
        player?.rate=rate
        if verify { player?.volume=0 }
        player?.onLoopFailed={ [weak self] in self?.send("loopFailed",true) }
        player?.onError={ [weak self] message in self?.fail(message) }
        timer?.invalidate()
        timer=nil
    }
    func switchSource(_ bass:Bool,_ model:String="umx"){
        guard let url=audioURL else {return}
        let source=bass ? stemFile(url,model) : url
        guard let alt=try? AVAudioPlayer(contentsOf:source) else {
            if bass {run(url,["stemOnly":true,"separator":model])} else {fail("The audio file is missing. Relink it to continue.")}
            return
        }
        if let player=player {player.switchTo(alt)}
        else {prepare(alt)}
        send("source",bass);tellTime()
    }
    func seek(_ t:Double){
        if let p=player {p.currentTime=max(0,min(t,p.duration))}
    }
    func tellTime(){
        guard let p=player else {return}
        let playing=p.isPlaying
        send("time",["playing":playing,"time":p.currentTime])
        if !playing {
            timer?.invalidate()
            timer=nil
        } else if timer == nil {
            let tick=Timer(timeInterval:0.03,repeats:true) { [weak self] _ in self?.tellTime() }
            timer=tick
            RunLoop.main.add(tick,forMode:.common)
        }
    }

    func run(_ url:URL,_ options:Obj) {
        guard task==nil,url.isFileURL,extensions.contains(url.pathExtension.lowercased()) else {return}
        if options["review"] != nil {
            guard options.count==1,reviewKey != nil,url==audioURL,
                  let review=options["review"] as? Obj, review["consent"] as? Bool==true,
                  let start=review["start"] as? Double,let end=review["end"] as? Double,
                  start>=0,end>start,end-start<=30 else {fail("Choose up to 30 seconds in a review session.");return}
            let alert=NSAlert()
            alert.messageText="Send this excerpt to OpenAI?"
            let duration=String(format:"%.2f seconds",end-start)
            alert.informativeText="\(url.lastPathComponent) · \(duration)\n\nReview sends original audio, notes, chords, tempo and key. API charges apply."
            alert.addButton(withTitle:"Cancel")
            alert.addButton(withTitle:"Send Excerpt")
            alert.beginSheetModal(for:window) { response in
                guard response == .alertSecondButtonReturn, self.audioURL==url else {
                    self.send("cancelled");return
                }
                self.startWorker(url,options)
            }
        } else {startWorker(url,options)}
    }

    private func startWorker(_ url:URL,_ options:Obj) {
        guard task==nil else {return}
        guard let python=workerPython() else {
            fail("Bassline can’t find its Python environment. Run setup in the source folder and rebuild the app.")
            return
        }
        guard let settings=try? encode(options),settings.count<16384,
              ["direct","stemOnly","detectBreaks"].allSatisfy({ name in
                guard let value=options[name] else {return true}
                return CFGetTypeID(value as CFTypeRef)==CFBooleanGetTypeID()
              }) else {fail("Invalid analysis settings.");return}
        let stemOnly=options["stemOnly"] as? Bool == true
        let model=options["separator"] as? String ?? "umx"
        let review=options["review"] != nil
        let online=options["noteModel"] as? String == "mirelo"
        guard !online || (!verify && !review && !stemOnly && MireloAccount.configured) else {
            fail("Connect your API key in Bassline → Mirelo Account before using Mirelo.")
            return
        }
        let useKlangio=options["noteModel"] as? String == "klangio"
        guard !useKlangio || (!verify && !review && !stemOnly && KlangioAccount.configured) else {
            fail("Connect your API key in Bassline → Klangio Account before using Klangio.")
            return
        }
        let klangio=useKlangio ? KlangioJob(url:url,options:options) : nil
        let mirelo=online ? MireloJob(url:url,options:options) : nil
        if !stemOnly {player?.pause();tellTime()}
        let out=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString+".basschart")
        let p=Process(), stdout=Pipe(), stderr=Pipe()
        p.executableURL=python
        p.arguments=["-E","-s","-B","-u",resources.appendingPathComponent("engine/transcribe.py").path,
                     url.path,out.path,stemFile(url,model).path,String(decoding:settings,as:UTF8.self)]
        var env=workerEnvironment()
        if review {env["BASSLINE_ENABLE_REVIEW"]="1"}
        env["BASSLINE_KLANGIO"]=useKlangio ? "ready" : nil
        env["BASSLINE_KLANGIO_CACHE"]=useKlangio ? cache.deletingLastPathComponent().appendingPathComponent("Klangio").path : nil
        env["BASSLINE_MIRELO"]=online ? "ready" : nil
        env["BASSLINE_MIRELO_CACHE"]=online ? cache.deletingLastPathComponent().appendingPathComponent("Mirelo").path : nil
        p.environment=env
        let reviewInput=review ? Pipe() : nil
        if let pipe=reviewInput {p.standardInput=pipe}
        else if let job=mirelo {p.standardInput=job.input}
        else if let job=klangio {p.standardInput=job.input}
        else {p.standardInput=FileHandle.nullDevice}
        p.standardOutput=stdout;p.standardError=stderr
        task=p
        send(review ? "reviewBusy" : "busy",url.lastPathComponent)
        do {try p.run()} catch {task=nil;fail("Couldn’t start the analyzer.");return}
        if let input=reviewInput?.fileHandleForWriting, let key=reviewKey {
            _=fcntl(input.fileDescriptor,F_SETNOSIGPIPE,1)
            do {try input.write(contentsOf:key+Data([10]))}
            catch {cancelTask();fail("Couldn’t start the review.");return}
            try? input.close()
        }
        // Drain stderr while the worker runs to avoid a pipe deadlock. Never
        // print raw logs, response bodies, local paths or credential values.
        DispatchQueue.global(qos:.userInitiated).async {
            var tail=Data()
            while true {
                let bytes=stderr.fileHandleForReading.availableData
                if bytes.isEmpty {break}
                tail.append(bytes)
                tail=tail.suffix(2048)
            }
            p.waitUntilExit()
            let last=String(decoding:tail,as:UTF8.self).split(separator:"\n").last.map(String.init) ?? ""
            DispatchQueue.main.async{
                defer {try? fm.removeItem(at:out)}
                guard self.task===p else {return}
                self.task=nil
                if p.terminationStatus != 0 {
                    let why:String
                    if useKlangio {
                        why=last.hasPrefix("klangio.KlangioError: ") ? String(last.dropFirst("klangio.KlangioError: ".count)) :
                            "Klangio couldn’t return a chart. Check usage before retrying."
                    } else if online {
                        why=last.hasPrefix("mirelo.MireloError: ") ? String(last.dropFirst("mirelo.MireloError: ".count)) :
                            "Mirelo couldn’t return a chart. Check usage before retrying."
                    } else if review {why="Check the review settings, API access and billing."}
                    else if last.hasPrefix("ValueError: ") {why=String(last.dropFirst("ValueError: ".count))}
                    else {why=last.isEmpty ? "Check that you can open this recording." : last}
                    self.fail("Analysis failed. "+why)
                } else if stemOnly {
                    self.send("cancelled")
                    guard fm.fileExists(atPath:stemFile(url,model).path) else {self.fail("Couldn’t prepare the bass track.");return}
                    self.switchSource(true,model)
                } else if options["passage"] != nil || review {
                    do {
                        let response=try JSONSerialization.jsonObject(with:Data(contentsOf:out))
                        self.send(review ? "advice" : "candidate",response)
                    } catch {self.fail("Couldn’t read this result. Your chart is unchanged.")}
                } else {
                    if verify {
                        do {try Data(contentsOf:out).write(to:testRoot.appendingPathComponent("automatic.basschart"),options:.atomic)}
                        catch {self.fail(error.localizedDescription);return}
                    }
                    self.load(out,recording:url)
                }
            }
        }
        // A pipe read can split the UTF-8 bytes of a progress or consent line.
        // Keep fragments until the newline so a worker can't wait on a lost prompt.
        DispatchQueue.global(qos:.userInitiated).async {
            var buffer=Data()
            while true {
                let bytes=stdout.fileHandleForReading.availableData
                if bytes.isEmpty {break}
                buffer.append(bytes)
                while let end=buffer.firstIndex(of:10) {
                    let line=buffer[..<end]
                    buffer.removeSubrange(...end)
                    guard let obj=try? JSONSerialization.jsonObject(with:line) as? Obj else {continue}
                    DispatchQueue.main.async{
                        guard self.task===p else {return}
                        if let job=mirelo, obj["mireloUpload"] != nil || obj["mireloQuote"] != nil {
                            job.handle(obj,in:self,worker:p)
                        } else if let value=obj["progress"] as? Double,let label=obj["label"] as? String {
                            self.send("progress",["progress":value,"label":String(label.prefix(200))])
                        }
                    }
                }
            }
        }
    }
    // Accept only a single bounded canvas PNG. Re-encode the pixels so the
    // file has print resolution and contains no browser or chart metadata.
    private static func selectionPNG(_ encoded:String) -> Data? {
        let limit=24*1024*1024
        guard encoded.utf8.count<=limit/3*4,let bytes=Data(base64Encoded:encoded),bytes.count<=limit,
              bytes.starts(with:[137,80,78,71,13,10,26,10]),
              let source=CGImageSourceCreateWithData(bytes as CFData,nil),
              CGImageSourceGetType(source) as String? == UTType.png.identifier,
              CGImageSourceGetCount(source)==1,
              let info=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
              let w=info[kCGImagePropertyPixelWidth] as? Int,let h=info[kCGImagePropertyPixelHeight] as? Int,
              (1...16000).contains(w),(1...16000).contains(h),w*h<=16_000_000,
              let image=CGImageSourceCreateImageAtIndex(source,0,nil),
              image.width==w,image.height==h,CGImageSourceGetStatusAtIndex(source,0) == .statusComplete
        else {return nil}
        let result=NSMutableData()
        guard let output=CGImageDestinationCreateWithData(result,UTType.png.identifier as CFString,1,nil) else {return nil}
        CGImageDestinationAddImage(output,image,[kCGImagePropertyDPIWidth:300,kCGImagePropertyDPIHeight:300] as CFDictionary)
        guard CGImageDestinationFinalize(output),result.length<=limit else {return nil}
        return result as Data
    }
    private static func selectionName(_ title:String) -> String {
        let unsafe=CharacterSet.controlCharacters.union(.illegalCharacters).union(CharacterSet(charactersIn:"/\\:"))
        let cleaned=String(title.prefix(200)).components(separatedBy:unsafe).joined(separator:"-")
            .trimmingCharacters(in:.whitespacesAndNewlines.union(CharacterSet(charactersIn:".")))
        var name=""
        for letter in cleaned {
            if name.utf8.count+letter.utf8.count>200 {break}
            name.append(letter)
        }
        return (name.isEmpty ? "Selected bars" : name)+".png"
    }
    private func exportSelection(_ data:Obj){
        guard hasSong,task==nil,printing==nil,window.attachedSheet==nil,!preparingPNG,
              let encoded=data["png"] as? String else {
            send("pngSaved",["error":"The selection is unavailable. Try again when the chart is open."]);return
        }
        let name=Self.selectionName(data["title"] as? String ?? "")
        let chartID=docID
        preparingPNG=true
        DispatchQueue.global(qos:.userInitiated).async {
            let png=Self.selectionPNG(encoded)
            DispatchQueue.main.async {
                self.preparingPNG=false
                guard let png=png else {
                    self.send("pngSaved",["error":"Couldn’t create the PNG. Try selecting fewer bars."]);return
                }
                guard self.hasSong,self.docID==chartID,self.window.attachedSheet==nil else {
                    self.send("pngSaved");return
                }
                func write(_ url:URL) {
                    do {
                        try png.write(to:url,options:.atomic)
                        self.send("pngSaved",["name":url.lastPathComponent])
                    } catch {self.send("pngSaved",["error":"Couldn’t save the PNG. Check the destination and try again."])}
                }
                if verify {write(testRoot.appendingPathComponent("selection.png"));return}
                let panel=NSSavePanel()
                panel.allowedContentTypes=[.png]
                panel.allowsOtherFileTypes=false
                panel.canCreateDirectories=true
                panel.nameFieldStringValue=name
                panel.beginSheetModal(for:self.window){ result in
                    guard result == .OK,let url=panel.url else {self.send("pngSaved");return}
                    write(url)
                }
            }
        }
    }
    func export(_ data:Obj,_ action:String){
        guard printing==nil else {return}
        let title=(data["title"] as? String ?? "Chart").replacingOccurrences(of:"/",with:"-")
        if action=="print" {pdf(data,nil);return}
        if verify {pdf(data,testRoot.appendingPathComponent("result.pdf"));return}
        let panel=NSSavePanel()
        let ext=action=="save" ? "basschart" : "pdf"
        panel.nameFieldStringValue=title+"."+ext
        panel.allowedContentTypes=[UTType(filenameExtension:ext) ?? .data]
        panel.canCreateDirectories=true
        panel.beginSheetModal(for:window){ result in
            guard result == .OK,let url=panel.url else {return}
            if action=="save",var obj=data["chart"] as? Obj {
                obj.removeValue(forKey:"audioPath")
                do {try encode(obj).write(to:url,options:.atomic); self.send("toast","Saved "+url.lastPathComponent)}
                catch {self.fail(error.localizedDescription)}
            } else {self.pdf(data,url)}
        }
    }
    func pdf(_ data:Obj,_ url:URL?){
        guard let html=data["html"] as? String,let count=data["pages"] as? Int,count>0 else {return}
        guard count<=200 else {fail("This layout exceeds 200 pages. Fit more bars per line or reduce the line spacing.");return}
        pdfTarget=url;pages=count;outputPage=0
        pdfData=NSMutableData()
        var box=Self.a4
        guard let consumer=CGDataConsumer(data:pdfData),let ctx=CGContext(consumer:consumer,mediaBox:&box,nil) else {
            fail("Couldn’t create the PDF.");return
        }
        pdfContext=ctx
        let config=WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript=false
        config.websiteDataStore = .nonPersistent()
        let view=WKWebView(frame:CGRect(x:0,y:0,width:1200,height:1697),configuration:config)
        view.navigationDelegate=self
        printing=view
        let policy = #"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">"#
        view.loadHTMLString("<!doctype html>"+policy+html,baseURL:nil)
    }
    func webView(_ view:WKWebView,didFinish navigation:WKNavigation!) {
        guard view===printing else {return}
        page()
    }
    func page(){
        guard let view=printing,let ctx=pdfContext else {return}
        let config=WKPDFConfiguration()
        config.rect=CGRect(x:0,y:1697*outputPage,width:1200,height:1697)
        view.createPDF(configuration:config){ result in
            guard let data=try? result.get(),let provider=CGDataProvider(data:data as CFData),
                  let pdf=CGPDFDocument(provider),let first=pdf.page(at:1) else {
                self.printing=nil;self.fail("Couldn’t render the score.");return
            }
            ctx.beginPDFPage(nil)
            ctx.saveGState()
            ctx.concatenate(first.getDrawingTransform(.mediaBox,rect:Self.a4,rotate:0,preserveAspectRatio:true))
            ctx.drawPDFPage(first)
            ctx.restoreGState()
            ctx.endPDFPage()
            self.outputPage+=1
            if self.outputPage<self.pages {self.page();return}
            ctx.closePDF()
            self.pdfContext=nil;self.printing=nil
            if let url=self.pdfTarget {
                do {
                    try (self.pdfData as Data).write(to:url,options:.atomic)
                    self.send("toast","Exported "+url.lastPathComponent)
                    if verify {print("Verified \(self.pages) PDF pages");exit(0)}
                } catch {self.fail(error.localizedDescription)}
            } else {
                // Use the PDF's portrait page size without changing other print jobs.
                let info = NSPrintInfo.shared.copy() as? NSPrintInfo ?? NSPrintInfo()
                info.paperSize = Self.a4.size
                info.orientation = .portrait
                info.scalingFactor = 1
                guard let output=PDFDocument(data:self.pdfData as Data),
                      let job=output.printOperation(for:info,scalingMode:.pageScaleToFit,autoRotate:false)
                else {self.fail("Couldn’t start a print job. Try Export PDF.");return}
                job.run()
            }
        }
    }
    func checkOptions()->Obj {
        guard verify, let json=ProcessInfo.processInfo.environment["CHECK_OPTIONS"],
              let data=json.data(using:.utf8),
              let opts=try? JSONSerialization.jsonObject(with:data) as? Obj,
              opts["review"]==nil,opts["passage"]==nil else {return [:]}
        return opts
    }
    func check(){
#if SELECTION_TESTS
        checkSelectionPNG()
#elseif NOTATION_TESTS
        checkNotation()
#elseif STAFF_TESTS
        DispatchQueue.main.asyncAfter(deadline:.now()+0.5){ self.simulateStaffDrag(0) }
#elseif STUDIO_TESTS
        DispatchQueue.main.asyncAfter(deadline:.now()+0.5){ self.checkStudio() }
#else
        if ProcessInfo.processInfo.environment["CHECK_IMPORT"] != nil {
            guard let url=audioURL, let mix=player, mix.duration>0 else {fail("No playable recording");return}
            mix.volume=0
            mix.rate=0.75
            let t=min(2.0,mix.duration/2)
            seek(t)
            guard mix.play() else {fail("Playback failed");return}
            DispatchQueue.main.asyncAfter(deadline:.now()+0.22){
                mix.pause()
                guard mix.currentTime>t else {self.fail("Playback failed to advance");return}
                let options=self.checkOptions()
                let model=options["separator"] as? String ?? "umx"
                if model=="direct" || options["direct"] as? Bool == true {
                    print("Verified playback, seek and variable rate for a bass-only file")
                    self.capture()
                    return
                }
                guard let bass=try? AVAudioPlayer(contentsOf:stemFile(url,model)),
                      abs(bass.duration-mix.duration)<0.2 else {self.fail("Bass stem missing or out of sync");return}
                self.switchSource(true,model)
                self.switchSource(false)
                print("Verified mix, seek, variable rate and isolated bass (\(bass.duration) seconds)")
                self.capture()
            }
        } else {capture()}
#endif
    }
    func capture(){
        DispatchQueue.main.asyncAfter(deadline:.now()+0.35){
            self.web.takeSnapshot(with:nil){image,err in
                if let tiff=image?.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),
                   let png=rep.representation(using:.png,properties:[:]){
                    try? png.write(to:testRoot.appendingPathComponent("view.png"))
                }
                let mode=ProcessInfo.processInfo.environment["CHECK_MODE"] ?? "both"
                let choice=["bass","chords"].contains(mode) ? mode : "both"
                self.web.evaluateJavaScript("window.testMode='\(choice)';window.verifyApp()"){result,error in
                    if error != nil {print("Editor test failed.");exit(1)}
                    print("Editor tests:",result ?? "")
                    self.send("command","pdf")
                }
            }
        }
    }
}
#if LIBRARY_TESTS
try runChartLibraryTests()
#elseif SECURITY_TESTS
try runNativeSecurityTests()
#elseif LOOP_TESTS
try runPlaybackTests()
#else
let app=NSApplication.shared
let delegate=Bassline()
app.setActivationPolicy(verify ? .accessory : .regular)
app.delegate=delegate
app.run()
#endif

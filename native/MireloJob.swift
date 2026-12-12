import AppKit

// Each worker has a one-way sequence of approvals. The editor never receives a
// credential, and a local analysis cannot trigger a prompt or request a key.
final class MireloJob {
    let input = Pipe()
    private enum Phase { case local, prompting, uploaded, submitted }
    private var phase = Phase.local
    private let file: String
    private let source: String
    private let excerpt: Bool

    init(url: URL, options: Obj) {
        file = url.lastPathComponent
        excerpt = options["passage"] != nil
        let separator = options["separator"] as? String ?? "umx"
        let names = ["umx":"Open-Unmix HQ", "umx_refined":"Open-Unmix HQ · Refined",
                     "demucs":"HTDemucs", "roformer":"BS-RoFormer SW", "ensemble":"RoFormer + Demucs"]
        if separator == "direct" || options["direct"] as? Bool == true {
            source = "Separation is off. This sends audio from the original file. Continue only if it’s already a bass part."
        } else {
            source = "Only the isolated bass from \(names[separator] ?? "your selected model") will be sent. The mix and chart stay on this Mac."
        }
        _ = fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
    }

    // Both alerts default to Cancel. A keypress used to start the import
    // must not also send the file or accept a paid job.
    @MainActor func handle(_ message: Obj, in app: Bassline, worker: Process) {
        guard app.task === worker, worker.isRunning else { return }
        let alert = NSAlert()
        alert.addButton(withTitle: "Cancel")
        let upload: Bool
        if phase == .local, let data = message["mireloUpload"] as? Obj,
           let seconds = data["seconds"] as? Double, seconds.isFinite, seconds > 0 {
            upload = true
            alert.messageText = "Send \(excerpt ? "the selected bars" : "the bass track") to Mirelo?"
            let duration = String(format: "%.2f seconds", seconds)
            alert.informativeText = "\(file) · \(duration)\n\n\(source)\n\nBassline reuses matching results for 23 hours. New uploads stay with Mirelo for up to 24 hours. You’ll see the estimated cost before a new transcription starts."
            alert.addButton(withTitle: "Continue to Mirelo")
        } else if phase == .uploaded, let data = message["mireloQuote"] as? Obj,
                  let cost = data["credits"] as? Int, cost >= 0,
                  let mode = data["billing_mode"] as? String,
                  mode == "unmetered" || (mode == "metered" && (data["credits_available"] as? Int ?? -1) >= cost) {
            upload = false
            let available = data["credits_available"] as? Int ?? 0
            let rerun = data["rerun"] as? Bool == true ? " · Repeat pricing" : ""
            let estimate = mode == "unmetered" ? "Unmetered account" :
                "About \(cost.formatted()) credits · \(available.formatted()) available\(rerun)"
            alert.messageText = "Transcribe with Mirelo Audio-to-MIDI 2.0?"
            alert.informativeText = "\(file)\n\(estimate)\n\nMirelo bills by measured audio length. Cancelling now costs no credits. Once started, the job can finish and use credits even if you stop waiting."
            alert.addButton(withTitle: "Transcribe")
        } else {
            app.cancelTask()
            app.fail("Unexpected response from the Mirelo worker. Check usage before retrying.")
            return
        }
        phase = .prompting
        alert.beginSheetModal(for: app.window) { [weak app] response in
            guard let app = app, app.task === worker, worker.isRunning else { return }
            guard response == .alertSecondButtonReturn else {
                app.cancelTask()
                app.send("cancelled")
                return
            }
            do {
                let reply = upload ? try MireloAccount.key() : "approve"
                try self.input.fileHandleForWriting.write(contentsOf: Data((reply + "\n").utf8))
                self.phase = upload ? .uploaded : .submitted
                app.send("mireloStage", upload ? "upload" : "submitted")
                if !upload { try? self.input.fileHandleForWriting.close() }
            } catch {
                app.cancelTask()
                app.fail(error.localizedDescription)
            }
        }
    }
}

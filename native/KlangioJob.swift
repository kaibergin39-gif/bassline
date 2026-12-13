import AppKit

// One private pipe and one native consent sheet per transcription. Klangio
// creates the potentially billable job as part of the audio upload itself.
final class KlangioJob {
    let input = Pipe()
    private let file: String
    private let excerpt: Bool
    private let direct: Bool
    private var requested = false

    init(url: URL, options: Obj) {
        file = url.lastPathComponent.components(separatedBy: .controlCharacters).joined(separator: " ")
        excerpt = options["passage"] != nil
        direct = options["separator"] as? String == "direct" || options["direct"] as? Bool == true
        _ = fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
    }

    @MainActor func handle(_ message: Obj, in app: Bassline, worker: Process) {
        guard app.task === worker, worker.isRunning else { return }
        guard !requested, let data = message["klangioUpload"] as? Obj,
              let seconds = data["seconds"] as? Double, seconds.isFinite, seconds > 5, seconds <= 900 else {
            app.cancelTask()
            app.fail("Unexpected Klangio request. Check API usage before trying again.")
            return
        }
        requested = true
        let alert = NSAlert()
        let duration = String(format: "%.2f seconds", seconds)
        alert.messageText = excerpt ? "Send the selected bars to Klangio?" : "Send the bass track to Klangio?"
        let source = direct
            ? "Separation is off. This sends the original audio in mono. Continue only if it’s already a bass part."
            : "Only the isolated bass will be uploaded. The mix and chart stay on this Mac."
        alert.informativeText = """
        \(file) · \(duration)

        \(source)

        Bassline will try to retrieve a matching job first. A new upload immediately starts a transcription and may incur charges under your Klangio API plan, even if you stop waiting. Test accounts may return a limited demo.
        """
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Transcribe with Klangio")
        alert.beginSheetModal(for: app.window) { [weak app] choice in
            guard let app = app, app.task === worker, worker.isRunning else { return }
            defer { try? self.input.fileHandleForWriting.close() }
            guard choice == .alertSecondButtonReturn else {
                app.cancelTask()
                app.send("cancelled")
                return
            }
            do {
                let key = try KlangioAccount.key()
                guard app.task === worker, worker.isRunning else { return }
                try self.input.fileHandleForWriting.write(contentsOf: Data((key + "\n").utf8))
                app.send("klangioStage", "submitted")
            } catch {
                app.cancelTask()
                app.fail(error.localizedDescription)
            }
        }
    }
}

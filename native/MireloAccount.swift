import AppKit
import Security

// The web editor only needs to know if a key has been saved.
enum MireloAccount {
    private static var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "app.bassline.editor.mirelo",
         kSecAttrSynchronizable as String: false,
         kSecAttrAccount as String: "api-key"]
    }

    static var configured: Bool {
        var query = item
        query[kSecReturnAttributes as String] = true
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUISkip
        var attributes: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &attributes) == errSecSuccess
    }

    static func key() throws -> String {
        var query = item
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound {
            throw AccountError("Open Bassline → Mirelo Account… to connect your API key.")
        }
        guard status == errSecSuccess, let bytes = value as? Data,
              let key = String(data: bytes, encoding: .utf8), valid(key) else {
            throw AccountError("Allow Bassline to read the Mirelo key in Keychain, then try again.")
        }
        return key
    }

    fileprivate static func valid(_ key: String) -> Bool {
        (1...2048).contains(key.utf8.count) && key.utf8.allSatisfy { (33...126).contains($0) }
    }

    fileprivate static func store(_ key: String) throws {
        var attributes = item
        attributes[kSecAttrLabel as String] = "Bassline • Mirelo API key (app.bassline.editor)"
        attributes[kSecValueData as String] = Data(key.utf8)
        var status = SecItemAdd(attributes as CFDictionary, nil)
        if status == errSecDuplicateItem {
            let change = [kSecValueData as String: Data(key.utf8)]
            status = SecItemUpdate(item as CFDictionary, change as CFDictionary)
        }
        guard status == errSecSuccess else {
            throw AccountError("Couldn’t save the key. Unlock your login Keychain and try again.")
        }
    }

    fileprivate static func remove() throws {
        let status = SecItemDelete(item as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw AccountError("Couldn’t remove the key. Check your Keychain permissions.")
        }
    }

    @MainActor static func setup(in window: NSWindow, completion: @escaping (String?) -> Void) {
        AccountSheet().present(in: window, completion: completion)
    }
}

private struct AccountError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private func checkMireloKey(_ key: String) async throws -> String {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForResource = 20
    let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: URL(string: "https://api.mirelo.ai/v3/me")!)
    request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
    let (data, response) = try await session.data(for: request)
    switch (response as? HTTPURLResponse)?.statusCode {
    case 401, 403: throw AccountError("Mirelo rejected this key. Check that it’s active and copied in full.")
    case 429: throw AccountError("Mirelo is busy. Wait a minute and try again.")
    case 200: break
    default: throw AccountError("Couldn’t verify your account with Mirelo. Try again later.")
    }
    struct Account: Decodable {
        let billing_mode: String
        let credits_available: Int?
    }
    let account = try JSONDecoder().decode(Account.self, from: data)
    if account.billing_mode == "unmetered" { return "Mirelo connected · Unmetered" }
    guard account.billing_mode == "metered", let credits = account.credits_available else {
        throw AccountError("Mirelo didn’t return a credit balance. Please try again.")
    }
    return "Mirelo connected · \(credits.formatted()) \(credits == 1 ? "credit" : "credits")"
}

@MainActor private final class AccountSheet: NSObject {
    private let panel = NSPanel(contentRect: .zero, styleMask: [.titled], backing: .buffered, defer: true)
    private let field = NSSecureTextField()
    private let status = NSTextField(wrappingLabelWithString: "Checking your balance costs no credits and sends no audio. Bassline clears the pasted key from the clipboard after saving.")
    private lazy var paste = NSButton(title: "Paste", target: self, action: #selector(pasteKey))
    private lazy var connect = NSButton(title: "Connect", target: self, action: #selector(save))
    private lazy var remove = NSButton(title: "Remove Key…", target: self, action: #selector(removeKey))
    private var validation: Task<Void, Never>?
    private var result: String?
    private var pastedAt: Int?

    func present(in window: NSWindow, completion: @escaping (String?) -> Void) {
        let saved = MireloAccount.configured
        panel.title = "Mirelo Audio-to-MIDI"
        let info = NSTextField(wrappingLabelWithString: saved
            ? "Your API key is saved in this Mac’s Keychain. Paste a new key below to replace it."
            : "Create a key in Mirelo Studio and copy it while it’s visible. Bassline saves the key in this Mac’s Keychain.")
        let open = NSButton(title: "Open Mirelo API Keys ↗", target: self, action: #selector(openKeys))
        field.placeholderString = saved ? "New Mirelo API key" : "Mirelo API key"
        field.setAccessibilityLabel(field.placeholderString)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.lineBreakMode = .byClipping
        field.cell?.isScrollable = true
        field.target = self
        field.action = #selector(save)
        field.cell?.sendsActionOnEndEditing = false
        paste.keyEquivalent = "v"
        paste.keyEquivalentModifierMask = .command
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelSheet))
        cancel.keyEquivalent = "\u{1b}"
        if saved { connect.title = "Replace Key" }
        connect.keyEquivalent = "\r"
        let input = NSStackView(views: [field, paste])
        let actions = NSStackView(views: (saved ? [remove] : []) + [NSView(), cancel, connect])
        let content = NSStackView(views: [info, open, input, status, actions])
        content.orientation = .vertical
        content.alignment = .leading
        content.spacing = 12
        content.edgeInsets = NSEdgeInsets(top: 18, left: 22, bottom: 20, right: 22)
        for view in [info, input, status, actions] {
            view.widthAnchor.constraint(equalToConstant: 420).isActive = true
        }
        status.heightAnchor.constraint(greaterThanOrEqualToConstant: 32).isActive = true
        panel.setContentSize(content.fittingSize)
        panel.contentView = content
        panel.initialFirstResponder = field
        window.beginSheet(panel) { [self] _ in
            validation?.cancel()
            field.abortEditing()
            field.stringValue = ""
            completion(result)
        }
    }

    @objc private func openKeys() {
        NSWorkspace.shared.open(URL(string: "https://mirelo.ai/studio/api-keys")!)
    }

    @objc private func pasteKey() {
        let board = NSPasteboard.general
        let revision = board.changeCount
        guard let key = board.string(forType: .string), board.changeCount == revision else {
            showError("Copy the key from Mirelo Studio first.")
            return
        }
        pastedAt = revision
        field.abortEditing()
        field.stringValue = key.trimmingCharacters(in: .whitespacesAndNewlines)
        panel.makeFirstResponder(field)
    }

    private func clearPastedKey(_ key: String) {
        guard let revision = pastedAt else { return }
        let board = NSPasteboard.general
        guard board.changeCount == revision, let items = board.pasteboardItems,
              items.count == 1, items[0].string(forType:.string)?.trimmingCharacters(in:.whitespacesAndNewlines) == key,
              board.changeCount == revision else { return }
        board.clearContents()
    }

    private func showError(_ message: String) {
        status.textColor = .systemRed
        status.stringValue = message
    }

    @objc private func save() {
        guard validation == nil else { return }
        field.validateEditing()
        let key = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard MireloAccount.valid(key) else {
            showError("Paste only the API key from Mirelo Studio.")
            return
        }
        status.textColor = .secondaryLabelColor
        status.stringValue = "Checking your account…"
        for control in [field, paste, connect, remove] { control.isEnabled = false }
        validation = Task {
            defer {
                validation = nil
                for control in [field, paste, connect, remove] { control.isEnabled = true }
            }
            do {
                let message = try await checkMireloKey(key)
                guard !Task.isCancelled, panel.sheetParent != nil else { return }
                try MireloAccount.store(key)
                clearPastedKey(key)
                result = message
                panel.sheetParent?.endSheet(panel)
            } catch {
                guard !Task.isCancelled else { return }
                // Never echo a server response or URL loading error into the UI.
                showError((error as? AccountError)?.errorDescription ?? "Couldn’t reach Mirelo. Check your connection and try again.")
            }
        }
    }

    @objc private func cancelSheet() {
        validation?.cancel()
        panel.sheetParent?.endSheet(panel)
    }

    @objc private func removeKey() {
        let alert = NSAlert()
        alert.messageText = "Remove the Mirelo key from this Mac?"
        alert.informativeText = "Your key stays active in Mirelo Studio. Your charts will stay on this Mac."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Remove Key").hasDestructiveAction = true
        alert.beginSheetModal(for: panel) { [self] choice in
            guard choice == .alertSecondButtonReturn else { return }
            do {
                try MireloAccount.remove()
                result = "Mirelo disconnected"
                panel.sheetParent?.endSheet(panel)
            } catch { showError(error.localizedDescription) }
        }
    }
}

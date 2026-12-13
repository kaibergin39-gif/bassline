import AppKit
import Security

// Account setup is entirely local. Klangio has no documented account-check
// endpoint. The first job checks the credential after explicit consent.
enum KlangioAccount {
    private static var item: [String: Any] {
        let bundleID = Bundle.main.bundleIdentifier ?? "bassline.development"
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrSynchronizable as String: false,
                kSecAttrService as String: bundleID + ".klangio",
                kSecAttrAccount as String: "api-key"]
    }

    static var configured: Bool {
        var query = item
        query[kSecReturnAttributes as String] = true
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUISkip
        var result: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess
    }

    fileprivate static func valid(_ key: String) -> Bool {
        (1...2048).contains(key.utf8.count) && key.utf8.allSatisfy { (33...126).contains($0) }
    }

    static func key() throws -> String {
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data, let key = String(data: data, encoding: .utf8),
              valid(key) else {
            throw KlangioAccountError("Allow Keychain access or save your key again in Bassline → Klangio Account…")
        }
        return key
    }

    fileprivate static func store(_ key: String) throws {
        guard valid(key) else { throw KlangioAccountError("Paste your full Klangio API key.") }
        let value = [kSecValueData as String: Data(key.utf8)]
        var attributes = item
        attributes[kSecAttrLabel as String] = "Bassline • Klangio API key"
        attributes[kSecValueData as String] = Data(key.utf8)
        var status = SecItemAdd(attributes as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(item as CFDictionary, value as CFDictionary)
        }
        guard status == errSecSuccess else {
            throw KlangioAccountError("Unlock your login Keychain and try saving the key again.")
        }
    }

    fileprivate static func remove() throws {
        let status = SecItemDelete(item as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KlangioAccountError("Allow Keychain access to remove the Klangio key.")
        }
    }

    @MainActor static func setup(in window: NSWindow, completion: @escaping (String?) -> Void) {
        KlangioSheet().present(in: window, completion: completion)
    }
}

private struct KlangioAccountError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

@MainActor private final class KlangioSheet: NSObject {
    private let panel = NSPanel(contentRect: .zero, styleMask: [.titled], backing: .buffered, defer: true)
    private let field = NSSecureTextField()
    private let status = NSTextField(wrappingLabelWithString: "Saving the key stays local. Klangio checks it when you approve a transcription. API usage can incur charges.")
    private var pastedAt: Int?
    private var result: String?

    func present(in window: NSWindow, completion: @escaping (String?) -> Void) {
        panel.title = "Klangio Bass"
        let saved = KlangioAccount.configured
        let info = NSTextField(wrappingLabelWithString: saved
            ? "Your API key is saved in this Mac’s Keychain. Paste a new key to replace it."
            : "Copy your API key from the Klangio API dashboard. Bassline saves it in this Mac’s Keychain and clears the pasted key from the clipboard.")
        let open = NSButton(title: "Open API Dashboard ↗", target: self, action: #selector(openDashboard))
        let paste = NSButton(title: "Paste", target: self, action: #selector(pasteKey))
        paste.keyEquivalent = "v"
        paste.keyEquivalentModifierMask = .command
        field.placeholderString = saved ? "New Klangio API key" : "Klangio API key"
        field.setAccessibilityLabel(field.placeholderString)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.cell?.isScrollable = true
        field.target = self
        field.action = #selector(save)
        field.cell?.sendsActionOnEndEditing = false
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        let saveKey = NSButton(title: saved ? "Replace Key" : "Save Key", target: self, action: #selector(save))
        saveKey.keyEquivalent = "\r"
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelSheet))
        cancel.keyEquivalent = "\u{1b}"
        let remove = NSButton(title: "Remove Key…", target: self, action: #selector(removeKey))
        let input = NSStackView(views: [field, paste])
        let actions = NSStackView(views: (saved ? [remove] : []) + [NSView(), cancel, saveKey])
        let content = NSStackView(views: [info, open, input, status, actions])
        content.orientation = .vertical
        content.alignment = .leading
        content.spacing = 12
        content.edgeInsets = NSEdgeInsets(top: 18, left: 22, bottom: 20, right: 22)
        for view in [info, input, status, actions] {
            view.widthAnchor.constraint(equalToConstant: 420).isActive = true
        }
        status.heightAnchor.constraint(greaterThanOrEqualToConstant: 36).isActive = true
        panel.setContentSize(content.fittingSize)
        panel.contentView = content
        panel.initialFirstResponder = field
        window.beginSheet(panel) { [self] _ in
            field.abortEditing()
            field.stringValue = ""
            completion(result)
        }
    }

    @objc private func openDashboard() {
        NSWorkspace.shared.open(URL(string: "https://api-dashboard.klang.io/")!)
    }

    @objc private func pasteKey() {
        let board = NSPasteboard.general
        let revision = board.changeCount
        guard let value = board.string(forType: .string), board.changeCount == revision else {
            showError("Copy the key from the Klangio API dashboard first.")
            return
        }
        pastedAt = revision
        field.abortEditing()
        field.stringValue = value.trimmingCharacters(in: .whitespacesAndNewlines)
        panel.makeFirstResponder(field)
    }

    private func showError(_ message: String) {
        status.textColor = .systemRed
        status.stringValue = message
    }

    @objc private func save() {
        field.validateEditing()
        let key = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try KlangioAccount.store(key)
            let board = NSPasteboard.general
            if let revision = pastedAt, board.changeCount == revision,
               let items = board.pasteboardItems, items.count == 1,
               items[0].string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) == key,
               board.changeCount == revision {
                board.clearContents()
            }
            result = "Klangio API key saved in Keychain"
            panel.sheetParent?.endSheet(panel)
        } catch { showError(error.localizedDescription) }
    }

    @objc private func cancelSheet() {
        panel.sheetParent?.endSheet(panel)
    }

    @objc private func removeKey() {
        let alert = NSAlert()
        alert.messageText = "Remove the Klangio key from this Mac?"
        alert.informativeText = "This leaves your charts and your Klangio account unchanged."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Remove Key").hasDestructiveAction = true
        alert.beginSheetModal(for: panel) { [self] response in
            guard response == .alertSecondButtonReturn else { return }
            do {
                try KlangioAccount.remove()
                result = "Klangio key removed from this Mac"
                panel.sheetParent?.endSheet(panel)
            } catch { showError(error.localizedDescription) }
        }
    }
}

import SwiftUI

struct Workspace: Identifiable {
    let id = UUID()
    let origin: Origin
    let launchURL: URL
}

@MainActor @Observable final class Session {
    private(set) var hosts = [Host]()
    private(set) var workspace: Workspace?
    private(set) var ready = false
    private(set) var loaded = false
    private(set) var busy: String?
    private(set) var match: String?
    var notice: String?
    var confirmLeave = false
    var removing: Host?
    var invite: Invite?
    private var operation: Task<Void, Never>?
    private var lastRecovery: Date?

    func restore() {
        guard !loaded else { return }
        do {
            hosts = try Vault.read()
            loaded = true
            notice = nil
            if let host = hosts.first { open(host) }
        } catch { notice = "Unlock this iPhone and retry to access saved hosts in Keychain." }
    }

    private func save(_ updated: [Host]) throws {
        try Vault.save(updated)
        hosts = updated
    }

    func remember(_ url: URL?) {
        guard ready, let origin = workspace?.origin, origin.owns(url) else { return }
        let route = origin.route(url)
        guard route != hosts.first?.route else { return }
        var next = hosts
        next[0].route = route
        try? save(next) // Position is optional; retain the last saved route if locked.
    }

    func home(_ message: String? = nil) {
        operation?.cancel()
        operation = nil
        busy = nil
        match = nil
        ready = false
        workspace = nil
        confirmLeave = false
        notice = message
    }

    private func run(_ label: String, _ work: @escaping () async throws -> Void) {
        home()
        busy = label
        operation = Task {
            do { try await work() }
            catch {
                guard !Task.isCancelled else { return }
                switch error {
                case Failure.denied: home("Access expired or was revoked. Forget any old pairing and use a fresh link.")
                case Failure.keychain: home("Couldn’t save changes in Keychain. Unlock your phone and retry. Check Devices on the host for an unused pairing.")
                case Failure.invalid, is DecodingError: home("Unexpected response. Check the host address and Apple Pi version.")
                default: home("Can’t reach Apple Pi. Check the host, HTTPS certificate and private network, then try again.")
                }
            }
        }
    }

    func review(_ text: String) {
        notice = nil
        guard let parsed = Invite(text) else {
            notice = "Not an Apple Pi pairing link. Scan the QR code or paste the full link from Devices."
            return
        }
        guard !hosts.contains(where: { $0.id == parsed.origin.text }) else {
            notice = "Already saved. To pair again, first forget this host."
            return
        }
        invite = parsed
    }

    func pair(_ invite: Invite) {
        run("Requesting approval…") { [self] in
            let origin = invite.origin
            let pending: Pending = try await origin.post("pair", ["code": invite.code, "name": "Apple Pi · iPhone"])
            try Task.checkCancellation()
            guard pending.match.wholeMatch(of: #/[0-9]{6}/#) != nil,
                  pending.claim.wholeMatch(of: #/[A-Za-z0-9_-]{43}/#) != nil else { throw Failure.invalid }
            match = pending.match
            busy = origin.text
            let deadline = min(Date().addingTimeInterval(300), Date(timeIntervalSince1970: pending.expiresAt / 1000))
            while Date() < deadline {
                try await Task.sleep(for: .milliseconds(1500))
                let result: Approval = try await origin.post("claim", ["claim": pending.claim])
                try Task.checkCancellation()
                if result.status == "pending" { continue }
                guard result.status == "approved", result.id == pending.id, let token = result.credential else { throw Failure.invalid }
                let host = try Host(origin, token)
                try save([host] + hosts)
                open(host)
                return
            }
            throw Failure.denied
        }
    }

    func forget(_ host: Host) {
        run("Forgetting host…") { [self] in
            var warning: String?
            do {
                let result: Forgotten = try await host.origin.post("forget", ["credential": host.credential])
                if !result.ok { throw Failure.invalid }
            } catch {
                warning = "Removed locally. Check Settings → Devices on the host and revoke this phone if it’s still listed."
            }
            try Task.checkCancellation()
            try save(hosts.filter { $0.id != host.id })
            home(warning)
        }
    }

    func open(_ host: Host) {
        run("Connecting to \(host.id)…") { [self] in
            let launch: Launch = try await host.origin.post("launch", ["credential": host.credential])
            try Task.checkCancellation()
            guard launch.code.wholeMatch(of: #/[A-Za-z0-9_-]{43}/#) != nil,
                  let url = URL(string: host.id + host.route + "#code=" + launch.code), host.origin.owns(url) else { throw Failure.invalid }
            if hosts.first?.id != host.id { try save([host] + hosts.filter { $0.id != host.id }) }
            workspace = Workspace(origin: host.origin, launchURL: url)
            try await Task.sleep(for: .seconds(35))
            if !ready { home("Opening the workspace took too long. Check the host and retry.") }
        }
    }

    func connected() {
        ready = true
        busy = nil
        operation?.cancel()
        operation = nil
    }

    func recover() {
        guard let host = hosts.first, lastRecovery?.timeIntervalSinceNow ?? -60 < -30 else {
            home("The workspace couldn’t reconnect. Choose a host to try again.")
            return
        }
        lastRecovery = Date()
        open(host)
    }
}

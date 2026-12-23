import SwiftUI

@main struct ApplePi: App {
    @State private var session = Session()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ZStack {
                if let workspace = session.workspace {
                    Browser(session: session, workspace: workspace)
                        .id(workspace.id)
                        .accessibilityHidden(!session.ready)
                } else if session.busy == nil {
                    Hosts(session: session)
                }
                if let status = session.busy {
                    Progress(session: session, status: status)
                }
                if phase != .active {
                    Color(uiColor: .systemBackground).ignoresSafeArea().overlay { Mark() }
                }
            }
            .task { session.restore() }
            .alert("Leave workspace?", isPresented: $session.confirmLeave) {
                Button("Stay", role: .cancel) {}
                Button("Leave", role: .destructive) { session.home() }
            } message: { Text("Unsaved changes may be lost when you return to saved hosts.") }
        }
    }
}

private struct Mark: View {
    var body: some View {
        Text("π").font(.system(size: 42, weight: .medium, design: .serif))
            .frame(width: 64, height: 64).overlay(Circle().stroke(lineWidth: 3))
            .accessibilityHidden(true)
    }
}

private struct Hosts: View {
    @Bindable var session: Session
    @State private var scanning = false
    @State private var scanned: String?
    @State private var link = ""
    @State private var manual = false

    var body: some View {
        NavigationStack {
            List {
                if session.hosts.isEmpty {
                    VStack(spacing: 14) {
                        Mark()
                        Text("Connect to Apple Pi").font(.title.bold())
                        Text("On your computer, open Settings → Devices → Pair phone. Keep that screen open.")
                            .foregroundStyle(.secondary)
                    }
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24).listRowBackground(Color.clear)
                }
                if let notice = session.notice {
                    Section {
                        Label(notice, systemImage: "exclamationmark.circle").font(.callout)
                        if !session.loaded { Button("Retry") { session.restore() } }
                    }
                }
                if !session.hosts.isEmpty {
                    Section("Saved hosts") {
                        ForEach(session.hosts) { host in
                            HStack {
                                Button { session.open(host) } label: {
                                    Label(host.id, systemImage: "desktopcomputer")
                                        .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                                }
                                Button { session.removing = host } label: {
                                    Image(systemName: "trash").frame(width: 44, height: 44)
                                }.accessibilityLabel("Forget \(host.id)").foregroundStyle(.secondary)
                            }.buttonStyle(.borderless)
                        }
                    }
                }
                if session.loaded {
                    Section {
                        Button { scanning = true } label: {
                            Label("Scan QR code", systemImage: "qrcode.viewfinder").font(.headline)
                                .frame(maxWidth: .infinity).padding(.vertical, 6)
                        }.buttonStyle(.borderedProminent).controlSize(.large)
                            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                    }
                    Section {
                        DisclosureGroup("Use a pairing link", isExpanded: $manual) {
                            SecureField("applepi://pair?…", text: $link)
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .onSubmit(review)
                            Button("Review host", action: review).disabled(link.isEmpty)
                        }
                    } footer: {
                        Text(manual ? "Choose Can’t scan? on the host. Paste the full link here, then clear your clipboard." : "Use only a trusted host on your private network.")
                    }
                }
            }
            .navigationTitle(session.hosts.isEmpty ? "" : "Apple Pi")
            .navigationBarTitleDisplayMode(.inline)
        }
        .sheet(isPresented: $scanning, onDismiss: {
            guard let scanned else { return }
            self.scanned = nil
            if scanned.isEmpty {
                manual = true
                session.notice = "Camera unavailable. Allow camera access in Settings or use a pairing link."
            } else { session.review(scanned) }
        }) { ScanSheet(text: $scanned) }
        .alert("Pair with this host?", isPresented: showing($session.invite), presenting: session.invite) { invite in
            Button("Cancel", role: .cancel) {}
            Button("Request approval") { session.pair(invite) }
        } message: { invite in Text("\(invite.origin.text)\n\nCheck this address against the host before connecting.") }
        .alert("Forget host?", isPresented: showing($session.removing), presenting: session.removing) { host in
            Button("Cancel", role: .cancel) {}
            Button("Forget", role: .destructive) { session.forget(host) }
        } message: { host in Text("Remove \(host.id) from this phone and request revocation on the host.") }
    }

    private func showing<T>(_ item: Binding<T?>) -> Binding<Bool> {
        Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
    }

    private func review() {
        session.review(link)
        link = ""
    }
}

private struct Progress: View {
    let session: Session
    let status: String

    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground).ignoresSafeArea()
            ScrollView {
                VStack(spacing: 22) {
                    if let match = session.match {
                        Text("Check the code").font(.title.bold())
                        Text(match).font(.system(size: 52, weight: .semibold, design: .monospaced))
                            .minimumScaleFactor(0.6).lineLimit(1).accessibilityLabel(match.map(String.init).joined(separator: " "))
                        Text("Approve on your computer only if the codes match. Keep Apple Pi open.")
                    }
                    ProgressView()
                    Text(status).foregroundStyle(.secondary)
                    Button("Cancel", role: .cancel) { session.home() }.buttonStyle(.bordered)
                }.padding(28).multilineTextAlignment(.center).frame(maxWidth: .infinity)
            }.defaultScrollAnchor(.center)
        }
    }
}

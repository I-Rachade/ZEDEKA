import SwiftUI

struct ContentView: View {
    @EnvironmentObject var store: Store

    var body: some View {
        if store.paired { CallsView() } else { PairView() }
    }
}

// Appairage : le code à 6 chiffres affiché dans l'espace restaurant (page Montres des serveurs).
struct PairView: View {
    @EnvironmentObject var store: Store
    @State private var code = ""

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("Zedeka Service").font(.headline)
                Text("Tapez le code à 6 chiffres donné par le gérant.")
                    .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                TextField("000000", text: $code)
                    .font(.title2.monospacedDigit())
                    .multilineTextAlignment(.center)
                Button("Connecter la montre") { Task { await store.pair(code: code.trimmingCharacters(in: .whitespaces)) } }
                    .tint(.green)
                    .disabled(store.busy)
                if let e = store.error { Text(e).font(.footnote).foregroundStyle(.orange).multilineTextAlignment(.center) }
                NavigationLink("Adresse du serveur") { ServerView() }
                    .font(.footnote)
            }
        }
    }
}

// Cloud Zedeka par défaut ; serveur local du restaurant s'il en a un.
struct ServerView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var url = ""

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("Laissez l'adresse Zedeka, sauf si le restaurant a un serveur local.")
                    .font(.footnote).foregroundStyle(.secondary)
                TextField("https://…", text: $url).textContentType(.URL)
                Button("Enregistrer") {
                    if url.hasPrefix("http://") || url.hasPrefix("https://") { store.server = url; dismiss() }
                }.tint(.green)
                Button("Adresse Zedeka") { store.server = Store.defaultServer; dismiss() }
            }
        }
        .onAppear { url = store.server }
    }
}

struct CallsView: View {
    @EnvironmentObject var store: Store

    var body: some View {
        List {
            Section {
                if !store.assigned || store.waiterName == nil {
                    Text("Le gérant doit attribuer cette montre à un serveur (page Montres des serveurs).")
                        .font(.footnote).foregroundStyle(.secondary)
                } else if store.calls.isEmpty {
                    Label("Aucun appel. Tout va bien", systemImage: "checkmark.circle").foregroundStyle(.green)
                }
                ForEach(store.calls) { call in CallRow(call: call) }
            } header: {
                VStack(alignment: .leading) {
                    Text(store.firstName ?? "Montre en attente").font(.headline)
                    Text(store.restaurantName).font(.caption2)
                    if let b = store.battery {
                        Text(store.lowBattery ? "\(b) · à charger à la pause" : b)
                            .font(.caption2)
                            .foregroundStyle(store.lowBattery ? .orange : .secondary)
                    }
                }
            } footer: {
                if let e = store.error { Text(e).foregroundStyle(.orange) }
            }
            if store.assigned && store.waiterName != nil { TalkieSection(talkie: store.talkie) }
        }
        .onAppear { store.startPolling() }
    }
}

struct CallRow: View {
    @EnvironmentObject var store: Store
    let call: Call

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Table \(call.tableNumber)").font(.title3.bold())
            Text(call.label).font(.body)
            if call.help ?? false, let w = call.waiterName?.split(separator: " ").first {
                Text("Renfort pour \(String(w))").font(.caption2).foregroundStyle(.yellow)
            }
            if !call.open, let by = call.ackBy {
                Text("En route · \(by)").font(.caption2).foregroundStyle(.secondary)
            }
            Button(call.open ? "J'arrive" : "Fait") { Task { await store.answer(call) } }
                .tint(call.open ? .white : .green)
                .foregroundStyle(call.open ? .red : .white)
                .disabled(store.busy)
        }
        .padding(.vertical, 4)
        .listRowBackground(RoundedRectangle(cornerRadius: 12).fill(call.open ? ((call.help ?? false) ? Color.orange : Color.red) : Color.gray.opacity(0.3)))
    }
}

// Talkie de l'équipe : « Parler » puis « Envoyer » (15 s au plus), messages rapides, derniers messages.
struct TalkieSection: View {
    @EnvironmentObject var store: Store
    @ObservedObject var talkie: Talkie

    var body: some View {
        Section {
            Button("Pour : \(talkie.toName) ▸") { talkie.nextTarget() }
            Button(talkie.recording ? "Envoyer" : "🎙 Parler") {
                guard let token = store.token else { return }
                if talkie.recording { Task { await talkie.stopAndSend(server: store.server, token: token) } } else { talkie.startRecording() }
            }
            .tint(talkie.recording ? .red : .green)
            ForEach(talkie.quick, id: \.self) { q in
                Button(q) {
                    guard let token = store.token else { return }
                    Task { await talkie.send(text: q, server: store.server, token: token) }
                }
                .font(.footnote)
            }
            ForEach(Array(talkie.notes.prefix(4))) { n in
                VStack(alignment: .leading, spacing: 2) {
                    Text(n.mine ? "Vous → \(n.to.name)" : "\(n.from.name.split(separator: " ").first.map(String.init) ?? n.from.name) → \(n.to.name)")
                        .font(.caption2).foregroundStyle(.secondary)
                    Text(n.text ?? "Message vocal · \(max(1, n.durationMs / 1000)) s").font(.footnote.bold())
                    if n.hasAudio {
                        Button(talkie.playing == n.id ? "Lecture…" : "▶ Écouter") {
                            guard let token = store.token else { return }
                            Task { await talkie.play(n, server: store.server, token: token) }
                        }
                        .font(.footnote)
                    }
                }
            }
        } header: {
            Text("Talkie")
        } footer: {
            if let e = talkie.error { Text(e).foregroundStyle(.orange) }
        }
    }
}

import AVFoundation
import Foundation
import WatchKit

// Talkie de l'équipe (API /api/montre/talkie, src/teamVoice.ts) : message vocal court (WAV mono 16 bits, 16 kHz,
// 15 s au plus) ou message rapide, pour un collègue, la caisse ou toute la salle. Les messages reçus vibrent et se
// jouent sur le haut-parleur de la montre.

struct TalkieContact: Decodable, Identifiable, Equatable {
    let key: String
    let name: String
    var id: String { key }
}

struct TalkieContacts: Decodable {
    let contacts: [TalkieContact]
    let quick: [String]
}

struct TalkieNote: Decodable, Identifiable, Equatable {
    struct Who: Decodable, Equatable { let key: String; let name: String }
    let id: String
    let at: String
    let from: Who
    let to: Who
    let mine: Bool
    let text: String?
    let hasAudio: Bool
    let durationMs: Int
}

struct TalkieNotes: Decodable { let notes: [TalkieNote] }

@MainActor
final class Talkie: NSObject, ObservableObject, AVAudioPlayerDelegate {
    static let maxSeconds: TimeInterval = 15

    @Published var contacts: [TalkieContact] = []
    @Published var quick: [String] = []
    @Published var notes: [TalkieNote] = []
    @Published var to: String?
    @Published var recording = false
    @Published var playing: String?
    @Published var error: String?

    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var known = Set<String>()
    private var loaded = false

    var toName: String { contacts.first { $0.key == to }?.name ?? "—" }

    func loadContacts(server: String, token: String) async {
        guard let r: TalkieContacts = try? await Api.request(server, "/talkie/contacts", token: token) else { return }
        contacts = r.contacts
        quick = r.quick
        if to == nil || !r.contacts.contains(where: { $0.key == to }) {
            to = r.contacts.first { $0.key == "desk" }?.key ?? r.contacts.first?.key
        }
    }

    func nextTarget() {
        guard !contacts.isEmpty else { return }
        let i = contacts.firstIndex { $0.key == to } ?? -1
        to = contacts[(i + 1) % contacts.count].key
    }

    /// Lit les messages ; vibre et joue le premier message vocal nouveau.
    func poll(server: String, token: String) async {
        guard let r: TalkieNotes = try? await Api.request(server, "/talkie", token: token) else { return }
        let fresh = r.notes.filter { !$0.mine && !known.contains($0.id) }
        known = Set(r.notes.map(\.id))
        notes = r.notes
        guard loaded else { loaded = true; return }
        guard !fresh.isEmpty else { return }
        WKInterfaceDevice.current().play(.directionUp)
        if let voice = fresh.first(where: \.hasAudio), !recording { await play(voice, server: server, token: token) }
    }

    func send(text: String, server: String, token: String) async {
        guard let to else { return }
        do {
            let _: Api.Empty = try await Api.request(server, "/talkie", token: token, method: "POST", body: ["to": to, "text": text])
            WKInterfaceDevice.current().play(.success)
            error = nil
        } catch {
            self.error = error.localizedDescription
            WKInterfaceDevice.current().play(.failure)
        }
        await poll(server: server, token: token)
    }

    private var fileURL: URL { FileManager.default.temporaryDirectory.appendingPathComponent("talkie.wav") }

    func startRecording() {
        guard !recording else { return }
        // watchOS 9 : l'ancienne demande d'AVAudioSession (AVAudioApplication n'existe qu'à partir de watchOS 10).
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            Task { @MainActor in
                guard granted else { self.error = "Micro refusé : Réglages > Confidentialité > Micro"; return }
                self.beginRecording()
            }
        }
    }

    private func beginRecording() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default)
            try session.setActive(true)
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
            ]
            let r = try AVAudioRecorder(url: fileURL, settings: settings)
            r.record(forDuration: Talkie.maxSeconds)
            recorder = r
            recording = true
            WKInterfaceDevice.current().play(.start)
        } catch {
            self.error = "Micro indisponible"
        }
    }

    func stopAndSend(server: String, token: String) async {
        guard let r = recorder, let to else { return }
        let seconds = r.currentTime
        r.stop()
        recorder = nil
        recording = false
        guard seconds >= 0.4, let data = try? Data(contentsOf: fileURL) else { return }
        do {
            let _: Api.Empty = try await Api.request(server, "/talkie", token: token, method: "POST", body: ["to": to, "audio": data.base64EncodedString()])
            WKInterfaceDevice.current().play(.success)
            error = nil
        } catch {
            self.error = error.localizedDescription
            WKInterfaceDevice.current().play(.failure)
        }
        await poll(server: server, token: token)
    }

    func play(_ note: TalkieNote, server: String, token: String) async {
        let base = server.hasSuffix("/") ? String(server.dropLast()) : server
        guard let url = URL(string: base + "/api/montre/talkie/\(note.id)/audio") else { return }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ApiError(status: 404, message: "Message effacé") }
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
            let p = try AVAudioPlayer(data: data)
            p.delegate = self
            player = p
            playing = note.id
            p.play()
        } catch {
            self.error = "Lecture impossible"
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.playing = nil }
    }
}

import Foundation
import WatchKit

// État de la montre : appairage, serveur attribué, appels lus toutes les 4 s tant que l'appli est à l'écran.
@MainActor
final class Store: ObservableObject {
    static let defaultServer = "https://zedeka.poinderecharge.com"

    @Published var server: String { didSet { UserDefaults.standard.set(server, forKey: "server") } }
    @Published var token: String? { didSet { UserDefaults.standard.set(token, forKey: "token") } }
    @Published var restaurantName: String { didSet { UserDefaults.standard.set(restaurantName, forKey: "restaurantName") } }
    @Published var waiterName: String? { didSet { UserDefaults.standard.set(waiterName, forKey: "waiterName") } }
    /// Numéro Zedeka de la montre (2 janvier 2027) : affiché au lieu du prénom du serveur. 0 : pas de numéro.
    @Published var watchNumber: Int { didSet { UserDefaults.standard.set(watchNumber, forKey: "watchNumber") } }
    @Published var calls: [Call] = []
    @Published var assigned = true
    @Published var error: String?
    @Published var busy = false
    /// Batterie affichée en haut de l'écran des appels, relue à chaque lecture (toutes les 4 s).
    @Published var battery: String?
    @Published var lowBattery = false
    let talkie = Talkie()

    private var timer: Timer?
    private var rung = Set<String>()
    private var lastMe = Date.distantPast

    init() {
        let d = UserDefaults.standard
        server = d.string(forKey: "server") ?? Store.defaultServer
        token = d.string(forKey: "token")
        restaurantName = d.string(forKey: "restaurantName") ?? ""
        waiterName = d.string(forKey: "waiterName")
        watchNumber = d.integer(forKey: "watchNumber")
    }

    var paired: Bool { token != nil }
    var firstName: String? { waiterName?.split(separator: " ").first.map(String.init) }
    /// En haut de l'écran : « N° 12 » (montre numérotée par Zedeka), sinon le prénom du serveur.
    var who: String {
        if watchNumber > 0 { return "N° \(watchNumber)" + (waiterName == nil ? " · en attente" : "") }
        return firstName ?? "Montre en attente"
    }

    func pair(code: String) async {
        guard code.range(of: "^\\d{6}$", options: .regularExpression) != nil else {
            error = "Le code a 6 chiffres"
            return
        }
        busy = true
        defer { busy = false }
        do {
            let r: PairResponse = try await Api.request(server, "/pair", token: nil, method: "POST", body: ["code": code, "platform": "WATCH_OS"])
            token = r.token
            restaurantName = r.restaurantName ?? ""
            waiterName = r.waiterName
            watchNumber = r.watchNumber ?? 0
            error = nil
            startPolling()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func startPolling() {
        guard paired, timer == nil else { return }
        Task { await refresh() }
        timer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
            Task { await self?.refresh() }
        }
    }

    func stopPolling() {
        timer?.invalidate()
        timer = nil
    }

    func refresh() async {
        battery = Battery.label
        lowBattery = (Battery.level ?? 100) < 20 && !Battery.charging
        guard let token else { return }
        do {
            if Date().timeIntervalSince(lastMe) > 60 {
                let me: MeResponse = try await Api.request(server, "/me", token: token)
                waiterName = me.waiterName
                watchNumber = me.watchNumber ?? 0
                if let r = me.restaurantName { restaurantName = r }
                lastMe = Date()
                if waiterName != nil { await talkie.loadContacts(server: server, token: token) }
            }
            let r: CallsResponse = try await Api.request(server, "/calls", token: token)
            assigned = r.assigned ?? true
            let ringing = r.calls.filter { $0.open && ($0.ring ?? false) }
            let fresh = ringing.contains { !rung.contains($0.ringKey) }
            rung = Set(ringing.map(\.ringKey))
            calls = r.calls
            error = nil
            if fresh { buzz() }
            if assigned && waiterName != nil { await talkie.poll(server: server, token: token) }
        } catch let e as ApiError {
            error = e.message
            if e.status == 401 { forget() }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func answer(_ call: Call) async {
        guard let token else { return }
        busy = true
        defer { busy = false }
        do {
            let _: Api.Empty = try await Api.request(server, "/calls/\(call.id)/\(call.open ? "ack" : "done")", token: token, method: "POST", body: [:])
            WKInterfaceDevice.current().play(.success)
        } catch {
            self.error = error.localizedDescription
            WKInterfaceDevice.current().play(.failure)
        }
        await refresh()
    }

    func forget() {
        stopPolling()
        token = nil
        waiterName = nil
        watchNumber = 0
        calls = []
    }

    /// Trois secousses : bien senties au poignet pendant le service.
    private func buzz() {
        let device = WKInterfaceDevice.current()
        device.play(.notification)
        for i in 1...2 {
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(i) * 0.8) { device.play(.notification) }
        }
    }
}

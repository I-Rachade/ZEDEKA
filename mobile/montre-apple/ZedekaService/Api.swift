import Foundation
import WatchKit

// Appels à l'API Zedeka (/api/montre). Erreur : le message français renvoyé par l'API.
struct ApiError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

struct Call: Identifiable, Decodable, Equatable {
    let id: String
    let tableNumber: Int
    let label: String
    let status: String
    let ackBy: String?
    let mine: Bool?
    let help: Bool?
    let ring: Bool?
    let waiterName: String?
    let rungAt: String
    let waitingSince: String?

    var open: Bool { status == "OPEN" }
    /// Une nouvelle sonnerie du client change rungAt : la montre revibre.
    var ringKey: String { "\(id)@\(rungAt)" }
}

struct CallsResponse: Decodable {
    let calls: [Call]
    let assigned: Bool?
}

struct PairResponse: Decodable {
    let token: String
    let watchName: String?
    let watchNumber: Int?
    let restaurantName: String?
    let waiterName: String?
}

struct MeResponse: Decodable {
    let watchName: String?
    let watchNumber: Int?
    let restaurantName: String?
    let waiterName: String?
}

enum Api {
    static func request<T: Decodable>(_ server: String, _ path: String, token: String?, method: String = "GET", body: [String: Any]? = nil) async throws -> T {
        let base = server.hasSuffix("/") ? String(server.dropLast()) : server
        guard let url = URL(string: base + "/api/montre" + path) else { throw ApiError(status: 0, message: "Adresse du serveur invalide") }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        // Batterie de la montre (0 à 100), gardée par le serveur pour la page Montres du gérant.
        if let level = await Battery.level {
            req.setValue(String(level), forHTTPHeaderField: "X-Watch-Battery")
            // En charge : pas d'alerte « batterie faible » au gérant.
            if await Battery.charging { req.setValue("1", forHTTPHeaderField: "X-Watch-Charging") }
        }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw ApiError(status: 0, message: "Pas de connexion. Nouvel essai dans quelques secondes.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status >= 400 {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw ApiError(status: status, message: msg ?? "Erreur \(status)")
        }
        if T.self == Empty.self { return Empty() as! T }
        return try JSONDecoder().decode(T.self, from: data)
    }

    struct Empty: Decodable {}
}

// Batterie de la montre : niveau en % (nil si inconnu) et charge en cours.
enum Battery {
    @MainActor static var level: Int? {
        let device = WKInterfaceDevice.current()
        if !device.isBatteryMonitoringEnabled { device.isBatteryMonitoringEnabled = true }
        let l = device.batteryLevel
        return l >= 0 ? Int((l * 100).rounded()) : nil
    }

    @MainActor static var charging: Bool {
        let state = WKInterfaceDevice.current().batteryState
        return state == .charging || state == .full
    }

    /// « 🔋 76 % », « ⚡ 76 % » en charge, nil si inconnu.
    @MainActor static var label: String? {
        guard let level else { return nil }
        return "\(charging ? "⚡" : "🔋") \(level) %"
    }
}

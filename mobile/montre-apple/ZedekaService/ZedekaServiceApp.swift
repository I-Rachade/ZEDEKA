import SwiftUI

// Zedeka Service : les appels des tables au poignet du serveur (API /api/montre, backend/src/watches.ts).
@main
struct ZedekaServiceApp: App {
    @StateObject private var store = Store()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                ContentView().environmentObject(store)
            }
        }
        .onChange(of: phase) { p in
            // Appli à l'écran : lecture toutes les 4 s. En arrière-plan, watchOS arrête la lecture (voir README).
            if p == .active { store.startPolling() } else { store.stopPolling() }
        }
    }
}

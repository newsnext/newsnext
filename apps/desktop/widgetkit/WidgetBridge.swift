import Foundation
import WidgetKit

// These entry points enqueue in call order on AppKit's main queue. No extra
// process or event subscription is created, and Quit cancels in-flight work.
@_cdecl("newsnextWidgetsConnect")
public func newsnextWidgetsConnect(_ backend: UnsafePointer<CChar>, _ token: UnsafePointer<CChar>) {
    let backend = String(cString: backend), token = String(cString: token)
    DispatchQueue.main.async { WidgetSyncController.shared.connect(backend: backend, token: token) }
}

@_cdecl("newsnextWidgetsRefresh")
public func newsnextWidgetsRefresh(_ event: UnsafePointer<CChar>, _ cardID: UnsafePointer<CChar>) {
    let event = String(cString: event), cardID = String(cString: cardID)
    DispatchQueue.main.async { WidgetSyncController.shared.refresh(event: event, cardID: cardID) }
}

@_cdecl("newsnextWidgetsStop")
public func newsnextWidgetsStop() {
    DispatchQueue.main.async { WidgetSyncController.shared.stop() }
}

@MainActor private final class WidgetSyncController {
    static let shared = WidgetSyncController()
    private var backend = ""
    private var token = ""
    private var generation = 0
    private var publisher: WidgetPublisher?
    private var worker: Task<Void, Never>?
    private var timer: Task<Void, Never>?
    private var dirty = false
    private var fullRead = false
    private var changedCardIDs: Set<String> = []

    func connect(backend: String, token: String) {
        if self.backend == backend, self.token == token, publisher != nil { refresh(); return }
        stop()
        do {
            publisher = WidgetPublisher(client: try DaemonClient(backend: backend, token: token), store: try WidgetStore.shared())
            self.backend = backend
            self.token = token
            // A new signed development build can change SwiftUI without
            // changing the saved catalog. Request its first timeline as well.
            WidgetCenter.shared.reloadTimelines(ofKind: WidgetRuntime.kind)
            refresh()
            timer = Task { [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(60)) } catch { return }
                    self?.refresh()
                }
            }
        } catch { NSLog("NewsNext widgets: %@", error.localizedDescription) }
    }

    func refresh(event: String = "full", cardID: String = "") {
        guard let publisher else { return }
        dirty = true
        if event == "liveCard.changed", !cardID.isEmpty {
            changedCardIDs.insert(cardID)
            if changedCardIDs.count > 256 { fullRead = true; changedCardIDs = [] }
        } else if event != "state", event != "settings.changed" { fullRead = true }
        guard worker == nil else { return }
        let current = generation
        worker = Task { [weak self] in
            while let self, self.generation == current, self.dirty, !Task.isCancelled {
                do {
                    try await Task.sleep(for: .seconds(1))
                    self.dirty = false
                    let changed = self.fullRead ? nil : self.changedCardIDs
                    self.fullRead = false
                    self.changedCardIDs = []
                    do { _ = try await publisher.sync(changedCardIDs: changed) }
                    catch {
                        if let changed { self.changedCardIDs.formUnion(changed) }
                        else { self.fullRead = true }
                        throw error
                    }
                } catch is CancellationError { break }
                catch { NSLog("NewsNext widgets: %@. Keeping saved content.", error.localizedDescription) }
            }
            if let self, self.generation == current { self.worker = nil }
        }
    }

    func stop() {
        generation += 1
        worker?.cancel()
        timer?.cancel()
        worker = nil
        timer = nil
        publisher = nil
        backend = ""
        token = ""
        dirty = false
        fullRead = false
        changedCardIDs = []
    }
}

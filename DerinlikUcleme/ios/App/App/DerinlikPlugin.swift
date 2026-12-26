import AVFoundation
import Capacitor
import StoreKit
import UIKit

/// The native side of the game (src/app.js calls it): StoreKit 2, a copy of the saves outside the web view,
/// the share sheet for pictures and the taps the player feels. Nothing here talks to a server of ours.
@objc(DerinlikPlugin)
public class DerinlikPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DerinlikPlugin"
    public let jsName = "Derinlik"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "owned", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "buy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restoreBackup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise)
    ]

    /// Must match src/app.js (DL_FULL and DL_PACKS) and the products in App Store Connect.
    private static let productIDs = ["derinlik_full", "derinlik_gear", "derinlik_mood", "derinlik_nightmare", "derinlik_trial", "derinlik_photo"]
    private var updates: Task<Void, Never>?

    override public func load() {
        // purchases that arrive on their own: approved by a parent, made on another device, refunded
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let transaction) = result { await transaction.finish() }
                self?.notifyListeners("entitlements", data: [:])
            }
        }
    }

    deinit { updates?.cancel() }

    // MARK: - Store

    @objc func products(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self) ?? Self.productIDs
        Task {
            do {
                let items = try await Product.products(for: ids).map { product -> [String: Any] in
                    ["id": product.id, "title": product.displayName, "currency": product.priceFormatStyle.currencyCode, "value": "\(product.price)"]
                }
                call.resolve(["items": items])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func owned(_ call: CAPPluginCall) {
        Task {
            var ids: [String] = []
            for await result in Transaction.currentEntitlements {
                if case .verified(let transaction) = result, transaction.revocationDate == nil { ids.append(transaction.productID) }
            }
            call.resolve(["ids": ids])
        }
    }

    @objc func buy(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), Self.productIDs.contains(id) else { call.reject("unknown product"); return }
        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [id]).first else { call.reject("product not available"); return }
                switch try await product.purchase() {
                case .success(.verified(let transaction)):
                    await transaction.finish()
                    call.resolve(["state": "purchased"])
                case .success(.unverified):
                    call.resolve(["state": "unverified"])
                case .pending:
                    call.resolve(["state": "pending"])
                case .userCancelled:
                    call.resolve(["state": "userCancelled"])
                @unknown default:
                    call.resolve(["state": "unknown"])
                }
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    // MARK: - Saves

    private var backupURL: URL? {
        try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("saves.json")
    }

    @objc func backup(_ call: CAPPluginCall) {
        guard let url = backupURL, let data = call.getString("data")?.data(using: .utf8) else { call.reject("nothing to keep"); return }
        do {
            try data.write(to: url, options: .atomic)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func restoreBackup(_ call: CAPPluginCall) {
        guard let url = backupURL, let text = try? String(contentsOf: url, encoding: .utf8) else { call.resolve(); return }
        call.resolve(["data": text])
    }

    // MARK: - Pictures

    @objc func share(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"), let data = Data(base64Encoded: base64), UIImage(data: data) != nil else { call.reject("no picture"); return }
        let name = (call.getString("name") ?? "derinlik.jpg").replacingOccurrences(of: "/", with: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            call.reject(error.localizedDescription)
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let host = self?.bridge?.viewController, let view = host.view else { call.reject("no window"); return }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = view   // an iPad shows the sheet as a popover
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 60, width: 1, height: 1)
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url) }
            host.present(sheet, animated: true)
            call.resolve()
        }
    }

    // MARK: - Touch

    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? "light"
        DispatchQueue.main.async {
            switch kind {
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "heavy": UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }
}

/// The game's own window: no status bar, no accidental swipe home, the screen stays awake while a dark scene is on.
class GameViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(DerinlikPlugin())
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 5 / 255, green: 5 / 255, blue: 6 / 255, alpha: 1)
        webView?.isOpaque = false
        webView?.backgroundColor = view.backgroundColor
        webView?.scrollView.backgroundColor = view.backgroundColor
        webView?.scrollView.bounces = false
        UIApplication.shared.isIdleTimerDisabled = true
        try? AVAudioSession.sharedInstance().setCategory(.playback)   // the sound is the game: the silent switch does not mute it
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }
}

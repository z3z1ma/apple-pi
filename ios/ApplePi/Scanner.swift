import AVFoundation
import SwiftUI
import VisionKit

struct Scanner: UIViewControllerRepresentable {
    let finish: (String?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(finish) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced, recognizesMultipleItems: false, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        Task { @MainActor [weak scanner] in
            do { try scanner?.startScanning() }
            catch { scanner?.delegate = nil; finish(nil) }
        }
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.delegate = nil
        scanner.stopScanning()
    }

    final class Coordinator: DataScannerViewControllerDelegate {
        let finish: (String?) -> Void
        init(_ finish: @escaping (String?) -> Void) { self.finish = finish }

        func dataScanner(_ scanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in addedItems {
                guard let text = code.payloadStringValue else { continue }
                scanner.delegate = nil
                scanner.stopScanning()
                finish(text)
                break
            }
        }

        func dataScanner(_ scanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            finish(nil)
        }
    }
}

struct ScanSheet: View {
    @Binding var text: String?
    @Environment(\.dismiss) private var dismiss
    @State private var authorized = false

    var body: some View {
        NavigationStack {
            Group {
                if authorized {
                    Scanner { text = $0 ?? ""; dismiss() }
                } else { ProgressView() }
            }
            .navigationTitle("Scan pairing code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Cancel") { dismiss() } }
        }
        .task {
            let permission = await AVCaptureDevice.requestAccess(for: .video)
            guard !Task.isCancelled else { return }
            if permission && DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
                authorized = true
            } else {
                text = ""
                dismiss()
            }
        }
    }
}

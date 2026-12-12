import { useEffect, useId, useRef, useState } from "react";
import type { Html5QrcodeScanner } from "html5-qrcode";
import { FeedbackDialog } from "./FeedbackDialog";

let scannerModulePromise: Promise<typeof import("html5-qrcode")> | null = null;

export function prefetchQrScanner(): void {
  if (!scannerModulePromise) {
    scannerModulePromise = import("html5-qrcode");
  }
}

interface QrScannerProps {
  onScan: (value: string) => void;
}

export function QrScanner({ onScan }: QrScannerProps) {
  const reactId = useId();
  const elementId = `qr-reader-${reactId.replace(/:/g, "")}`;
  const onScanRef = useRef(onScan);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let disposed = false;
    let scanner: Html5QrcodeScanner | null = null;
    setLoadError("");

    const stopScanner = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      if (scanner) {
        void scanner.clear().catch((error: unknown) => {
          console.error("Could not stop the QR scanner cleanly.", error);
        });
      }
    };

    const loadScanner = scannerModulePromise ?? (scannerModulePromise = import("html5-qrcode"));
    void loadScanner
      .then(({ Html5QrcodeScanner: Scanner, Html5QrcodeSupportedFormats }) => {
        if (disposed) {
          return;
        }
        scanner = new Scanner(
          elementId,
          {
            fps: 15,
            qrbox: { width: 240, height: 240 },
            aspectRatio: 1,
            rememberLastUsedCamera: true,
            supportedScanTypes: [],
            formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
            useBarCodeDetectorIfSupported: true,
            showTorchButtonIfSupported: true,
          },
          false,
        );
        scanner.render((decodedText) => {
          onScanRef.current(decodedText);
          stopScanner();
        }, () => undefined);
      })
      .catch((error: unknown) => {
        scannerModulePromise = null;
        if (!disposed) {
          setLoadError(error instanceof Error ? error.message : "Could not load the QR scanner.");
        }
      });

    return stopScanner;
  }, [elementId]);

  return (
    <div className="min-w-0 w-full max-w-full">
      <FeedbackDialog
        message={loadError ? `${loadError} Use the manual QR field instead.` : ""}
        tone="error"
        onClose={() => setLoadError("")}
      />
      <div id={elementId} className="qr-reader overflow-hidden rounded-2xl" />
    </div>
  );
}

import { useEffect, useId, useRef, useState } from "react";
import type { Html5QrcodeScanner } from "html5-qrcode";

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

    void import("html5-qrcode")
      .then(({ Html5QrcodeScanner: Scanner }) => {
        if (disposed) {
          return;
        }
        scanner = new Scanner(
          elementId,
          {
            fps: 10,
            qrbox: { width: 240, height: 240 },
            aspectRatio: 1,
            rememberLastUsedCamera: true,
            supportedScanTypes: [],
          },
          false,
        );
        scanner.render((decodedText) => {
          onScanRef.current(decodedText);
          stopScanner();
        }, () => undefined);
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setLoadError(error instanceof Error ? error.message : "Could not load the QR scanner.");
        }
      });

    return stopScanner;
  }, [elementId]);

  return (
    <div>
      {loadError && <p className="notice-error mb-3">{loadError} Use the manual QR field instead.</p>}
      <div id={elementId} className="qr-reader overflow-hidden rounded-2xl" />
    </div>
  );
}

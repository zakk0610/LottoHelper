export type ScannerEngineType = 'detecting' | 'native' | 'zxing' | 'none';

interface NativeDetectedBarcode {
  rawValue: string;
  format?: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<NativeDetectedBarcode[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats(): Promise<string[]>;
}

export interface ScannerEngine {
  type: ScannerEngineType;
  label: string;
  startLoop(
    video: HTMLVideoElement,
    isPaused: () => boolean,
    onResult: (rawValue: string, format: string) => void,
  ): () => void;
}

/**
 * 初始化條碼掃描引擎：
 * - Android Chrome 優先使用原生 BarcodeDetector (Google ML Kit)，鎖定 itf + data_matrix
 * - iPhone Safari / 其他瀏覽器使用 ZXing 純傳統 CV 解碼，鎖定 ITF + DATA_MATRIX
 */
export async function createScannerEngine(): Promise<ScannerEngine> {
  const maybeDetector = (
    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
  ).BarcodeDetector;

  if (maybeDetector) {
    try {
      const supported = await maybeDetector.getSupportedFormats();
      const wanted = ['itf', 'data_matrix'];
      const formats = wanted.filter((f) => supported.includes(f));
      if (formats.includes('itf') || supported.length > 0) {
        const detector = new maybeDetector({
          formats: formats.length > 0 ? formats : supported,
        });
        return {
          type: 'native',
          label: '原生 ML Kit (ITF 專用)',
          startLoop(video, isPaused, onResult) {
            let active = true;
            const tick = async () => {
              while (active) {
                if (!isPaused() && video.readyState >= 2) {
                  try {
                    const results = await detector.detect(video);
                    if (results && results.length > 0) {
                      const first = results[0];
                      onResult(first.rawValue, first.format || 'itf');
                    }
                  } catch {
                    // ignore transient frame errors
                  }
                }
                await new Promise((r) => setTimeout(r, 120));
              }
            };
            void tick();
            return () => {
              active = false;
            };
          },
        };
      }
    } catch {
      // fall through to ZXing
    }
  }

  try {
    const { BarcodeFormat, BrowserMultiFormatReader, DecodeHintType } = await import(
      '@zxing/library'
    );
    const hints = new Map();
    hints.set(DecodeHintType.TRY_HARDER, true);
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.ITF,
      BarcodeFormat.DATA_MATRIX,
    ]);
    const reader = new BrowserMultiFormatReader(hints);

    return {
      type: 'zxing',
      label: 'ZXing CV 備援 (ITF 專用)',
      startLoop(video, isPaused, onResult) {
        let active = true;
        reader.decodeFromVideoElementContinuously(video, (result) => {
          if (!active || isPaused()) return;
          if (result) {
            const fmt = result.getBarcodeFormat
              ? BarcodeFormat[result.getBarcodeFormat()] || String(result.getBarcodeFormat())
              : 'zxing';
            onResult(result.getText(), fmt);
          }
        });
        return () => {
          active = false;
          try {
            reader.reset();
          } catch {
            // ignore
          }
        };
      },
    };
  } catch {
    return {
      type: 'none',
      label: '鏡頭不支援解析',
      startLoop() {
        return () => {};
      },
    };
  }
}

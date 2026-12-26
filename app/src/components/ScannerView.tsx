import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Flashlight, Keyboard, Volume2, VolumeX, X } from 'lucide-react';
import {
  buildTaiwanScratchBarcode,
  parseTaiwanScratchBarcode,
  type ParsedBackItf16,
} from '../lib/barcode/parser';
import { createScannerEngine, type ScannerEngine } from '../lib/scanner/engine';
import { playBeep, speakText, unlockAudio, vibrate } from '../lib/scanner/feedback';
import { useApp } from '../stores/AppContext';

interface ScannerViewProps {
  /** 掃到有效背面 16 碼 ITF 時的回呼 */
  onValidBarcode: (parsed: ParsedBackItf16, source: 'camera' | 'manual') => void;
  /** 暫停鏡頭掃描（例如開啟彈窗時） */
  paused?: boolean;
  /** 引導提示文字 */
  hint?: string;
  /** 是否收合較小高度（預設一般 4/3，可設 compact） */
  compact?: boolean;
}

const DEMO_SAMPLE_BARCODES = [
  { label: '錢進888 ($100) #068', raw: '5162102860406807' },
  { label: '金鑽派對 ($200) #047', raw: '5173101170304709' },
  { label: '財氣旺旺旺 ($200) #004', raw: '5174103650000400' },
  { label: '測試正面小碼攔截', raw: '0036500004' },
];

export function ScannerView({
  onValidBarcode,
  paused = false,
  hint = '翻至背面，對準 16 碼長條碼（勿掃正面小碼）',
  compact = false,
}: ScannerViewProps) {
  const { voiceEnabled, toggleVoice, showBanner } = useApp();
  const [engine, setEngine] = useState<ScannerEngine | null>(null);
  const [engineLabel, setEngineLabel] = useState('偵測掃描引擎⋯⋯');
  const [scanning, setScanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualValue, setManualValue] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const stopLoopRef = useRef<(() => void) | null>(null);
  const pausedRef = useRef(paused);
  const onValidRef = useRef(onValidBarcode);
  const lastDecodeRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });
  const lastWarnAtRef = useRef<number>(0);

  pausedRef.current = paused || manualOpen;
  onValidRef.current = onValidBarcode;

  const isLineBrowser =
    typeof navigator !== 'undefined' && /Line\//i.test(navigator.userAgent);
  const isInsecureHttp =
    typeof location !== 'undefined' &&
    location.protocol !== 'https:' &&
    location.hostname !== 'localhost' &&
    location.hostname !== '127.0.0.1';

  useEffect(() => {
    let mounted = true;
    void createScannerEngine().then((eng) => {
      if (!mounted) return;
      setEngine(eng);
      setEngineLabel(eng.label);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const stopCamera = useCallback(() => {
    stopLoopRef.current?.();
    stopLoopRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    trackRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setScanning(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleRawBarcode = useCallback(
    (rawValue: string, format: string, source: 'camera' | 'manual') => {
      const raw = String(rawValue || '').trim();
      if (!raw) return;

      const now = Date.now();
      const parsed = parseTaiwanScratchBarcode(raw, format);
      const dedupeKey =
        parsed.kind === 'back_itf16' ? parsed.canonicalId : parsed.digits || raw;

      if (
        source === 'camera' &&
        dedupeKey === lastDecodeRef.current.key &&
        now - lastDecodeRef.current.ts < 1400
      ) {
        return;
      }
      lastDecodeRef.current = { key: dedupeKey, ts: now };

      if (parsed.kind === 'front_datamatrix') {
        if (source === 'manual' || now - lastWarnAtRef.current > 1000) {
          lastWarnAtRef.current = now;
          playBeep('dup');
          vibrate([60, 40, 60]);
          const label = parsed.bookNo ? `（${parsed.bookNo}-${parsed.ticketNo}）` : '';
          showBanner(`🔄 掃到正面小碼${label}，請翻面掃背面 16 碼長條碼`, 'warn');
          speakText('請掃背面', voiceEnabled);
        }
        return;
      }

      if (parsed.kind === 'invalid_checksum') {
        if (source === 'manual' || now - lastWarnAtRef.current > 1200) {
          lastWarnAtRef.current = now;
          playBeep('warn');
          showBanner('⚠️ 16 碼 Luhn 校驗未過（失焦或誤讀），請再對準重掃', 'warn');
        }
        return;
      }

      if (parsed.kind === 'unsupported') {
        if (source === 'manual' || now - lastWarnAtRef.current > 1200) {
          lastWarnAtRef.current = now;
          playBeep('warn');
          showBanner(
            `⚠️ 非台彩 16 碼背面條碼（偵測 ${parsed.digits.length || raw.length} 碼），已忽略`,
            'warn',
          );
        }
        return;
      }

      onValidRef.current(parsed, source);
    },
    [showBanner, voiceEnabled],
  );

  const startCamera = useCallback(async () => {
    unlockAudio();
    setCameraError(null);
    if (!engine || engine.type === 'none') {
      setCameraError('此瀏覽器不支援相機條碼解析，請改用 Android Chrome 或 iPhone Safari，或使用下方手動輸入。');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('無法存取相機（請確認使用 HTTPS 安全連線並允許相機權限）。');
      return;
    }
    try {
      setStarting(true);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      trackRef.current = track;

      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      await video.play();

      const caps = track.getCapabilities
        ? (track.getCapabilities() as { torch?: boolean })
        : {};
      setTorchSupported(Boolean(caps.torch));

      setScanning(true);
      setStarting(false);

      stopLoopRef.current = engine.startLoop(
        video,
        () => pausedRef.current,
        (val, fmt) => handleRawBarcode(val, fmt, 'camera'),
      );
    } catch (err) {
      setStarting(false);
      stopCamera();
      const msg = err instanceof Error ? err.message : '未知錯誤';
      setCameraError(`無法啟動相機：${msg}。請確認相機權限或改用手動輸入。`);
    }
  }, [engine, handleRawBarcode, stopCamera]);

  const toggleTorch = async () => {
    if (!trackRef.current) return;
    try {
      const next = !torchOn;
      await trackRef.current.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      showBanner('此裝置無法切換補光燈', 'warn');
    }
  };

  const handleManualSubmit = (raw: string) => {
    unlockAudio();
    const cleaned = raw.trim();
    if (!cleaned) return;
    setManualOpen(false);
    setManualValue('');
    handleRawBarcode(cleaned, 'manual', 'manual');
  };

  const handleGenerateRandomTicket = (gameCode: string, bookNo: string) => {
    const randomNum = Math.floor(Math.random() * 100) + 1;
    const built = buildTaiwanScratchBarcode({
      gameCode,
      edition: '1',
      bookNo,
      ticketNo: String(randomNum).padStart(3, '0'),
      reserved: '0',
    });
    handleManualSubmit(built.canonicalId);
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900">
      {isLineBrowser && (
        <div className="border-b border-red-800/70 bg-red-950/70 px-3 py-2 text-xs text-red-200">
          偵測到 LINE 內建瀏覽器，相機可能被擋。請點右上角「⋯」改以 Chrome／Safari 開啟。
        </div>
      )}
      {isInsecureHttp && (
        <div className="border-b border-amber-700/70 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
          目前非 HTTPS 連線，手機瀏覽器可能會阻擋相機權限；測試請用 HTTPS 或點擊「手動／模擬掃碼」。
        </div>
      )}

      {/* Viewport */}
      <div
        className={`relative w-full bg-slate-950 ${
          compact ? 'aspect-[16/9]' : 'aspect-[4/3]'
        } overflow-hidden`}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="block h-full w-full object-cover"
        />

        {!scanning && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 px-4 text-center">
            <Camera className="h-9 w-9 text-amber-400/80" />
            <p className="text-sm font-semibold text-slate-200">鏡頭待機中</p>
            <p className="text-xs text-slate-400">{hint}</p>
            <span className="mt-1 rounded-full border border-slate-700 bg-slate-800/90 px-2.5 py-0.5 text-[11px] text-sky-300">
              {engineLabel}
            </span>
          </div>
        )}

        {scanning && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <div className="relative h-[30%] w-[84%] rounded-xl border-2 border-amber-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.48)]">
              <div className="absolute top-1/2 right-2 left-2 h-0.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]" />
            </div>
            <div className="mt-2.5 rounded-full bg-slate-900/85 px-3 py-1 text-[11px] text-slate-100">
              {hint}
            </div>
          </div>
        )}
      </div>

      {cameraError && (
        <div className="border-t border-red-900/60 bg-red-950/50 px-3 py-2 text-xs text-red-200">
          {cameraError}
        </div>
      )}

      {/* Controls */}
      <div className="grid grid-cols-4 gap-2 border-t border-slate-800 p-2.5">
        <button
          type="button"
          onClick={scanning ? stopCamera : () => void startCamera()}
          disabled={starting}
          className={`col-span-2 flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-bold transition active:scale-[0.98] ${
            scanning
              ? 'border border-red-700 bg-red-900/80 text-red-100'
              : 'border border-emerald-500 bg-emerald-500 text-slate-950'
          }`}
        >
          {scanning ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
          {starting ? '啟動中⋯' : scanning ? '停止鏡頭' : '啟動鏡頭'}
        </button>

        <button
          type="button"
          onClick={() => void toggleTorch()}
          disabled={!torchSupported || !scanning}
          title="補光燈"
          className={`flex items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-xs font-bold transition disabled:opacity-40 ${
            torchOn
              ? 'border-blue-500 bg-blue-600 text-white'
              : 'border-slate-700 bg-slate-800 text-slate-200'
          }`}
        >
          <Flashlight className="h-4 w-4" />
          補光
        </button>

        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setManualOpen(true);
          }}
          className="flex items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2 py-2.5 text-xs font-bold text-amber-300 transition active:scale-[0.98]"
        >
          <Keyboard className="h-4 w-4" />
          輸入/試掃
        </button>

        <div className="col-span-4 flex items-center justify-between pt-0.5 text-[11px] text-slate-400">
          <span>引擎：{engineLabel}</span>
          <button
            type="button"
            onClick={toggleVoice}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold ${
              voiceEnabled
                ? 'bg-sky-950/80 text-sky-300 ring-1 ring-sky-700/60'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            語音報價：{voiceEnabled ? '開' : '關'}
          </button>
        </div>
      </div>

      {/* Manual / Demo Scan Modal */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">手動輸入條碼 / Demo 試掃</h3>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleManualSubmit(manualValue);
              }}
              className="space-y-2.5"
            >
              <input
                type="text"
                inputMode="numeric"
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
                placeholder="輸入背面 16 碼 ITF（支援含連字號）"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-amber-400"
                autoFocus
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-slate-950 active:scale-[0.99]"
              >
                送出條碼
              </button>
            </form>

            <div className="mt-4 border-t border-slate-800 pt-3">
              <p className="mb-2 text-xs font-semibold text-slate-400">
                ⚡ 快速試掃（已驗證真票條碼）：
              </p>
              <div className="grid grid-cols-2 gap-2">
                {DEMO_SAMPLE_BARCODES.map((sample) => (
                  <button
                    key={sample.raw}
                    type="button"
                    onClick={() => handleManualSubmit(sample.raw)}
                    className="rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-2 text-left text-xs font-medium text-slate-200 hover:border-amber-500/60"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              <p className="mt-3 mb-2 text-xs font-semibold text-slate-400">
                🎲 產生同本隨機新張號（測試連掃／不重複）：
              </p>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => handleGenerateRandomTicket('5162', '028604')}
                  className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 px-2 py-2 text-xs font-semibold text-emerald-300"
                >
                  隨機 $100
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateRandomTicket('5174', '036500')}
                  className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 px-2 py-2 text-xs font-semibold text-emerald-300"
                >
                  隨機 $200
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateRandomTicket('5200', '008888')}
                  className="rounded-xl border border-sky-700/60 bg-sky-950/40 px-2 py-2 text-xs font-semibold text-sky-300"
                >
                  新款 5200
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

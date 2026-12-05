import { useEffect, useRef, useState } from 'react';
import { X, Camera } from 'lucide-react';
import jsQR from 'jsqr';
import { hapticNotify } from '../lib/telegram';

interface Props {
  open: boolean;
  onClose: () => void;
  onScan: (text: string) => void;
}

export function QRScannerModal({ open, onClose, onScan }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animRef = useRef<number | null>(null);
  const scannedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!open) {
      setError(null);
      setReady(false);
      scannedRef.current = false;
      return;
    }

    let mounted = true;

    function stopAll() {
      if (animRef.current) { cancelAnimationFrame(animRef.current); animRef.current = null; }
      streamRef.current?.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }

    function tick() {
      if (!mounted || scannedRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data) {
            scannedRef.current = true;
            hapticNotify('success');
            stopAll();
            onScan(code.data);
            return;
          }
        }
      }
      animRef.current = requestAnimationFrame(tick);
    }

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        });
        if (!mounted) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.onloadedmetadata = () => {
            video.play().then(() => {
              if (mounted) { setReady(true); tick(); }
            }).catch(() => {});
          };
        }
      } catch (err) {
        if (!mounted) return;
        setError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission denied. Please allow camera access and try again.'
            : 'Could not access camera. Make sure no other app is using it.'
        );
      }
    }

    void startCamera();
    return () => { mounted = false; stopAll(); };
  }, [open, onScan]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col"
      style={{ touchAction: 'none' }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 pt-12 pb-4 shrink-0">
        <div>
          <h2 className="text-white font-bold text-xl">Scan QR Code</h2>
          <p className="text-muted text-xs mt-0.5">Point camera at a FaucetX Pay QR code</p>
        </div>
        <button
          onClick={onClose}
          className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center active:scale-90 transition-transform"
        >
          <X className="w-5 h-5 text-white" />
        </button>
      </div>

      {/* Camera / error */}
      <div className="flex-1 relative overflow-hidden">
        {error ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 p-8">
            <div className="w-20 h-20 rounded-full bg-brand-violet/15 flex items-center justify-center">
              <Camera className="w-10 h-10 text-brand-violet" />
            </div>
            <p className="text-white font-semibold text-center text-sm leading-relaxed">{error}</p>
            <button
              onClick={onClose}
              className="rounded-xl bg-btn px-6 py-3 text-sm font-bold text-white transition-transform active:scale-95"
            >
              Close
            </button>
          </div>
        ) : (
          <>
            {/* Live camera feed */}
            <video
              ref={videoRef}
              className="absolute inset-0 w-full h-full object-cover"
              playsInline
              muted
              autoPlay
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Darkened overlay with cutout */}
            <div className="absolute inset-0 pointer-events-none" style={{
              background: `
                radial-gradient(ellipse 260px 260px at 50% 45%,
                  transparent 0%, transparent 50%,
                  rgba(0,0,0,0.65) 51%, rgba(0,0,0,0.65) 100%)
              `,
            }} />

            {/* Viewfinder */}
            <div className="absolute inset-0 flex items-center justify-center" style={{ paddingBottom: '10%' }}>
              <div className="relative w-64 h-64">
                {/* Corner brackets */}
                <div className="absolute top-0 left-0 w-10 h-10 border-t-[3px] border-l-[3px] border-brand-violet rounded-tl-xl" />
                <div className="absolute top-0 right-0 w-10 h-10 border-t-[3px] border-r-[3px] border-brand-violet rounded-tr-xl" />
                <div className="absolute bottom-0 left-0 w-10 h-10 border-b-[3px] border-l-[3px] border-brand-violet rounded-bl-xl" />
                <div className="absolute bottom-0 right-0 w-10 h-10 border-b-[3px] border-r-[3px] border-brand-violet rounded-br-xl" />

                {/* Scanning laser line */}
                {ready && (
                  <div
                    className="absolute inset-x-4 h-0.5 rounded-full"
                    style={{
                      background: 'linear-gradient(90deg, transparent, var(--color-brand-cyan), var(--color-brand-cyan), var(--color-brand-cyan), transparent)',
                      animation: 'qrScanLine 2s ease-in-out infinite',
                      boxShadow: '0 0 8px var(--color-brand-cyan)',
                    }}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer hint */}
      {!error && (
        <div className="shrink-0 px-6 py-8 text-center">
          <p className="text-muted text-sm">
            {ready ? 'Hold steady — detecting automatically' : 'Starting camera…'}
          </p>
        </div>
      )}
    </div>
  );
}

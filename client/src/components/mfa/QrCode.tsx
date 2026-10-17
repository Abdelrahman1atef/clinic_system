import { useEffect, useState } from 'react';

/**
 * Draws an `otpauth://` link as an SVG QR code built from the library's module matrix (no markup is injected); the
 * library is loaded only when a set-up screen opens.
 */
export default function QrCode({ value, label }: { value: string; label: string }) {
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void import('qrcode-generator').then(({ default: qrcode }) => {
      if (cancelled) return;
      const qr = qrcode(0, 'M');
      qr.addData(value);
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      let d = '';
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
        }
      }
      setPath({ d, size: count + margin * 2 });
    });
    return () => {
      cancelled = true;
    };
  }, [value]);
  return (
    <div className="mx-auto h-48 w-48 rounded-md border border-border bg-surface p-ds-2">
      {path && (
        <svg viewBox={`0 0 ${path.size} ${path.size}`} className="h-full w-full fill-text" role="img" aria-label={label} shapeRendering="crispEdges">
          <path d={path.d} />
        </svg>
      )}
    </div>
  );
}

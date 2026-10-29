/**
 * A QR code's dark modules as one vector path — drawn in a PDF as `<Svg><Path d=…/></Svg>`, never an embedded image of outside
 * data. 032 (the platform tax invoice's ZATCA QR) first; 053 (MVP v1.51 §28 RX15) the prescription's "RX-… · code". Only reached
 * from the lazy report chunks; `qrcode-generator` is imported on demand.
 */
export interface QrPath {
  d: string;
  size: number;
}

export const qrPathOf = async (value: string | null | undefined): Promise<QrPath | null> => {
  if (!value) return null;
  const qrcode = (await import('qrcode-generator')).default;
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 2;
  let d = '';
  for (let r = 0; r < count; r += 1) for (let c = 0; c < count; c += 1) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return { d, size: count + margin * 2 };
};

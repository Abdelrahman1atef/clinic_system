import { Path, Svg, View } from '@react-pdf/renderer';
import { Text } from './RtlText';
import type { QrPath } from './qr';

/**
 * 063 (spec FR-012, FR-033): the e-invoice's QR as a vector path and the statements printed with it. The text is the same bilingual line whatever the print
 * language (the title and the statements of an e-invoice are always printed in Arabic and English).
 */
export const EInvoiceQr = ({ qr, scan, test, rtl }: { qr: QrPath | null; scan: string; test?: string | null; rtl: boolean }) => (
  <View style={{ marginTop: 12, flexDirection: rtl ? 'row-reverse' : 'row', alignItems: 'center' }}>
    {qr && (
      <Svg width={92} height={92} viewBox={`0 0 ${qr.size} ${qr.size}`}>
        <Path d={qr.d} fill="#000000" />
      </Svg>
    )}
    <View style={{ marginHorizontal: 8 }}>
      <Text style={{ fontSize: 8 }}>{scan}</Text>
      {test && <Text style={{ fontSize: 9, fontWeight: 700, marginTop: 4 }}>{test}</Text>}
    </View>
  </View>
);

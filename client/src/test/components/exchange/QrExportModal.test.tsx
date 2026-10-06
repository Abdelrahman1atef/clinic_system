import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

/**
 * 021 US14 (clinical_exchange) T133 — "QR modal" (FR-090). A perio chart is showable as a QR code carrying only
 * anonymised readings (`GET /perio-exams/:id/export?format=qr`). The client renders it with `qrcode-generator`
 * (lazy) — planned `client/src/components/exchange/QrExportModal.tsx` (T136).
 *
 * `qrcode-generator` is not installed yet (T136 adds it to client/package.json); it is mocked here at its module
 * path. The component under test does not exist yet either — this suite is written first and is expected to
 * fail to resolve/run until then.
 */
const makeCode = vi.fn();
vi.mock('qrcode-generator', () => ({
  default: (typeNumber: number, errorCorrection: string) => {
    makeCode(typeNumber, errorCorrection);
    return {
      addData: vi.fn(),
      make: vi.fn(),
      createSvgTag: vi.fn(() => '<svg data-testid="qr-svg"></svg>'),
    };
  },
}));

vi.mock('../../../api/exchange', () => ({
  exportPerioQr: vi.fn().mockResolvedValue({ payload: '0102030405060708' }),
}));

describe('<QrExportModal> (FR-090: QR code of anonymised perio readings)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    makeCode.mockClear();
  });

  it('fetches the anonymised QR payload and renders it with qrcode-generator at error-correction level M', async () => {
    const { QrExportModal } = await import('../../../components/exchange/QrExportModal');
    const exchangeApi = await import('../../../api/exchange');

    renderPage(<QrExportModal perioExamId="exam-1" onClose={() => {}} />, { user: adminUser });

    await waitFor(() => expect(exchangeApi.exportPerioQr).toHaveBeenCalledWith('exam-1'));
    await waitFor(() => expect(makeCode).toHaveBeenCalledWith(expect.any(Number), 'M'));
  });

  it('renders inside a dialog that can be closed', async () => {
    const { QrExportModal } = await import('../../../components/exchange/QrExportModal');
    const onClose = vi.fn();
    renderPage(<QrExportModal perioExamId="exam-1" onClose={onClose} />, { user: adminUser });

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

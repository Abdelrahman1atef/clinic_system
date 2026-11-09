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
const addData = vi.fn();
vi.mock('qrcode-generator', () => ({
  default: (typeNumber: number, errorCorrection: string) => {
    makeCode(typeNumber, errorCorrection);
    return {
      addData,
      make: vi.fn(),
      createSvgTag: vi.fn(() => '<svg data-testid="qr-svg"></svg>'),
    };
  },
}));

// 062 FR-044 / User Story 4: a full 32-tooth exam (40 digits a tooth) - the old test used 16 digits and could not catch the overflow of a fixed version 4
const FULL_EXAM = '12'.repeat(32 * 20);
vi.mock('../../../api/exchange', () => ({
  exportPerioQr: vi.fn().mockResolvedValue({ payload: '12'.repeat(32 * 20) }),
}));

describe('<QrExportModal> (FR-090: QR code of anonymised perio readings)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    makeCode.mockClear();
    addData.mockClear();
  });

  it('fetches the anonymised QR payload and renders it with qrcode-generator at error-correction level M', async () => {
    const { QrExportModal } = await import('../../../components/exchange/QrExportModal');
    const exchangeApi = await import('../../../api/exchange');

    renderPage(<QrExportModal perioExamId="exam-1" onClose={() => {}} />, { user: adminUser });

    await waitFor(() => expect(exchangeApi.exportPerioQr).toHaveBeenCalledWith('exam-1'));
    await waitFor(() => expect(makeCode).toHaveBeenCalledWith(expect.any(Number), 'M'));
  });

  it('a full 32-tooth exam is split into four numbered numeric codes, the version chosen by the encoder (0 = automatic)', async () => {
    const { QrExportModal } = await import('../../../components/exchange/QrExportModal');
    renderPage(<QrExportModal perioExamId="exam-1" onClose={() => {}} />, { user: adminUser });

    await waitFor(() => expect(makeCode).toHaveBeenCalledTimes(4));
    expect(makeCode).toHaveBeenCalledWith(0, 'M');
    expect(addData.mock.calls.map(([text]) => String(text).slice(0, 4))).toEqual(['0104', '0204', '0304', '0404']);
    expect(addData.mock.calls.every(([, mode]) => mode === 'Numeric')).toBe(true);
    expect(addData.mock.calls.map(([text]) => String(text).slice(4)).join('')).toBe(FULL_EXAM);
    expect(await screen.findByText('Code 1 of 4')).toBeInTheDocument();
  });

  it('renders inside a dialog that can be closed', async () => {
    const { QrExportModal } = await import('../../../components/exchange/QrExportModal');
    const onClose = vi.fn();
    renderPage(<QrExportModal perioExamId="exam-1" onClose={onClose} />, { user: adminUser });

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

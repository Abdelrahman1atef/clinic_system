import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrintPreviewDialog } from '../../../components/printing/PrintPreviewDialog';
import { closePreview, currentPreview, openPreview } from '../../../components/printing/previewStore';
import { renderPage } from '../../render';
import { t } from '../../setup';

/**
 * #448: the document on the screen before it is printed.
 *
 * The case that matters most is the one that is not about showing anything: a preview that is opened and then closed without *Print* must print
 * nothing at all. A preview that quietly prints is worse than no preview, because the person walks away believing they only looked.
 */
describe('PrintPreviewDialog (#448)', () => {
  const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
  const created = vi.fn(() => 'blob:preview');
  const revoked = vi.fn();

  const mount = () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(created as unknown as typeof URL.createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoked as unknown as typeof URL.revokeObjectURL);
    return renderPage(<PrintPreviewDialog />);
  };

  afterEach(() => {
    closePreview();
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
    vi.restoreAllMocks();
    created.mockClear();
    revoked.mockClear();
  });

  it('renders nothing until a document is shown', () => {
    mount();
    expect(currentPreview()).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });

  it('shows the document, and prints nothing until it is asked to', async () => {
    const print = vi.fn().mockResolvedValue({ printed: true });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };
    mount();

    act(() => openPreview({ blob, fileName: 'invoice.pdf' }));

    const frame = await waitFor(() => {
      const found = document.querySelector('iframe');
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });
    // The frame holds a URL the dialog made from the document itself, not a document built a second time.
    expect(frame.getAttribute('src')).toBe('blob:preview');
    expect(created).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
  });

  it('prints the bytes that were shown, once, when Print is pressed', async () => {
    const print = vi.fn().mockResolvedValue({ printed: true });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };
    mount();
    act(() => openPreview({ blob, fileName: 'invoice.pdf' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const [bytes, fileName] = print.mock.calls[0];
    expect(new Uint8Array(bytes).slice(0, 4)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    expect(fileName).toBe('invoice.pdf');
    // And the dialog is out of the way, so the print dialog is not stacked behind a modal.
    await waitFor(() => expect(currentPreview()).toBeNull());
  });

  it('prints nothing at all when it is closed without Print, and revokes the URL it made', async () => {
    const print = vi.fn().mockResolvedValue({ printed: true });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };
    mount();
    act(() => openPreview({ blob, fileName: 'invoice.pdf' }));
    await waitFor(() => expect(document.querySelector('iframe')).not.toBeNull());

    // Two buttons answer to "Close": the dialog's own corner button, which the design system labels that way, and the footer's. The footer's is
    // the one a person presses to dismiss the preview, and it is the one this case is about.
    const closes = await screen.findAllByRole('button', { name: 'Close' });
    const footerClose = closes.find((button) => button.textContent === 'Close');
    expect(footerClose).toBeDefined();
    await userEvent.click(footerClose!);

    await waitFor(() => expect(currentPreview()).toBeNull());
    expect(print).not.toHaveBeenCalled();
    // The object URL is released when the preview closes, not on the print path's sixty-second timer: a document someone leaves open while they
    // check a line is normal, and revoking it under them would empty the frame they are reading.
    expect(revoked).toHaveBeenCalledWith('blob:preview');
  });

  /**
   * #1185 (owner 2026-12-31): "the print did nothing". This dialog is the only route to a printer for every document the product previews - the
   * invoice, the prescription, the medical report, the detailed report, the visit reports - and its Print button handed the document to a discarded
   * promise. A shell that answered "not printed" was thrown into nothing and the dialog had already closed: the owner's report, on the most-used path.
   */
  it('comes back with the document and the reason when the shell could not print it (#1185)', async () => {
    const print = vi.fn().mockResolvedValue({ printed: false, opened: true, reason: 'no_default_printer' });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };
    mount();
    act(() => openPreview({ blob, fileName: 'invoice.pdf' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    // Not silence: the document is back on screen and a sentence says why.
    expect(await screen.findByText(t('print.not_printed'))).toBeInTheDocument();
    expect(currentPreview()).not.toBeNull();
    expect(document.querySelector('iframe')).not.toBeNull();
  });

  it('says so when the browser route cannot print either (#1185)', async () => {
    mount();
    act(() => openPreview({ blob, fileName: 'invoice.pdf' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));

    // The browser route's own frame: jsdom gives it no `print`, which is the case a browser without the viewer answers with.
    const frame = await waitFor(() => {
      const found = document.querySelector('iframe');
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });
    (frame.contentWindow as unknown as { print?: () => void }).print = undefined;
    frame.dispatchEvent(new Event('load'));

    expect(await screen.findByText(t('print.frame_unavailable'))).toBeInTheDocument();
  });
});

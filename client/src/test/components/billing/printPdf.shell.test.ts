import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { PrintFailedError, printPdf } from '../../../components/billing/reportHeaders';
import { printFailureKey } from '../../../components/printing/printFailure';
import { closePreview, currentPreview } from '../../../components/printing/previewStore';

/**
 * Owner 2026-12-22: the print button did nothing in the desktop shell, and this is the half of the cause the page owns.
 *
 * The browser route - a hidden iframe with the PDF in it and `contentWindow.print()` - is a browser's: Electron does not implement it for a PDF, so
 * the call returned, threw nothing, and printed nothing. In the shell the document goes to the window instead, which prints it through the operating
 * system. The browser route is untouched, and both are asserted here so a change to one cannot quietly take the other with it.
 *
 * #1185 (owner 2026-12-31): the owner pressed print on the visits row and in the invoices panel and nothing happened at all - no dialog, no paper, no
 * message. Both routes could fail while answering the same nothing, so the cases below are about what a person is left with: a shell that could not
 * print throws, a shell page with no bridge shows the document instead of printing into an iframe that cannot print there, and a frame that never
 * loads is a failure rather than a promise that resolves as though a dialog had opened.
 */
describe('printPdf', () => {
  const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

  const setUserAgent = (value: string) => {
    Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true });
  };

  beforeEach(() => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0 Safari/537.36');
    URL.createObjectURL = vi.fn(() => 'blob:test-pdf');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
    document.body.innerHTML = '';
    closePreview();
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0 Safari/537.36');
  });

  it('hands the document to the desktop shell, and never builds an iframe there', async () => {
    const print = vi.fn().mockResolvedValue({ printed: true });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };

    await expect(printPdf(async () => blob)).resolves.toBeUndefined();
    expect(print).toHaveBeenCalledTimes(1);
    const [bytes, filename] = print.mock.calls[0];
    // The bytes, not a URL: a blob: URL belongs to the renderer and the window cannot read it.
    expect(new Uint8Array(bytes).slice(0, 4)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    expect(filename).toBe('document.pdf');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('a shell that could not print is a failure the call site can say out loud, not a quiet success (#1185)', async () => {
    // The window answers what it did: it could not reach a printer, so it opened the document for the person instead.
    const print = vi.fn().mockResolvedValue({ printed: false, opened: true, reason: 'no_default_printer' });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };

    const failure = printPdf(async () => blob);

    await expect(failure).rejects.toBeInstanceOf(PrintFailedError);
    await expect(failure).rejects.toMatchObject({ reason: 'not_printed' });
    // No second route is tried behind the window's back, and no preview is opened: the window has already opened the document.
    expect(document.querySelector('iframe')).toBeNull();
    expect(currentPreview()).toBeNull();
  });

  it('a shell page with no print bridge shows the document instead of printing into an iframe the shell cannot print (#1185)', async () => {
    // A shell older than #441 - or one whose preload did not load - has no window to print through, and Electron's contentWindow.print() prints
    // nothing for a PDF. The old code fell back to that iframe and the person got a dead button.
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) KelanCare/0.1.0 Chrome/128.0.0.0 Electron/45.8.2 Safari/537.36');

    const failure = printPdf(async () => blob);

    await expect(failure).rejects.toBeInstanceOf(PrintFailedError);
    await expect(failure).rejects.toMatchObject({ reason: 'not_printed' });
    // Something the person can act on: the document is on screen.
    expect(currentPreview()).not.toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('prints through a hidden iframe in a browser, where there is no shell', async () => {
    const done = printPdf(async () => blob);
    // the blob is built first, in a microtask, so the frame exists one tick after the call
    await new Promise((resolve) => setTimeout(resolve, 0));
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('src')).toBe('blob:test-pdf');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

    const printed = vi.fn();
    frame!.contentWindow!.print = printed;
    frame!.dispatchEvent(new Event('load'));

    await expect(done).resolves.toBeUndefined();
    expect(printed).toHaveBeenCalledTimes(1);
  });

  it('a frame that cannot print is a failure, not a button that does nothing (#1185)', async () => {
    const done = printPdf(async () => blob);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const frame = document.querySelector('iframe')!;
    (frame.contentWindow as unknown as { print?: () => void }).print = undefined;

    frame.dispatchEvent(new Event('load'));

    await expect(done).rejects.toBeInstanceOf(PrintFailedError);
    await expect(done).rejects.toMatchObject({ reason: 'frame_unavailable' });
    expect(printFailureKey(new PrintFailedError('frame_unavailable'))).toBe('print.frame_unavailable');
  });

  it('a frame that never loads is a failure, not a print left hanging (#1185)', async () => {
    vi.useFakeTimers();
    try {
      const done = printPdf(async () => blob);
      const settled = expect(done).rejects.toMatchObject({ reason: 'frame_unavailable' });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(10_000);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells a print failure apart from any other error', () => {
    expect(printFailureKey(new PrintFailedError('not_printed'))).toBe('print.not_printed');
    expect(printFailureKey(new Error('something else'))).toBeNull();
  });
});

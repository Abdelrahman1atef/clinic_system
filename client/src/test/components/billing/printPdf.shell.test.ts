import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { printPdf } from '../../../components/billing/reportHeaders';

/**
 * Owner 2026-12-22: the print button did nothing in the desktop shell, and this is the half of the cause the page owns.
 *
 * The browser route - a hidden iframe with the PDF in it and `contentWindow.print()` - is a browser's: Electron does not implement it for a PDF, so
 * the call returned, threw nothing, and printed nothing. In the shell the document goes to the window instead, which prints it through the operating
 * system. The browser route is untouched, and both are asserted here so a change to one cannot quietly take the other with it.
 */
describe('printPdf', () => {
  const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

  afterEach(() => {
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
    document.body.innerHTML = '';
  });

  it('hands the document to the desktop shell, and never builds an iframe there', async () => {
    const print = vi.fn().mockResolvedValue({ printed: true });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };

    await printPdf(async () => blob);

    expect(print).toHaveBeenCalledTimes(1);
    const [bytes, filename] = print.mock.calls[0];
    // The bytes, not a URL: a blob: URL belongs to the renderer and the window cannot read it.
    expect(new Uint8Array(bytes).slice(0, 4)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    expect(filename).toBe('document.pdf');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('prints through a hidden iframe in a browser, where there is no shell', async () => {
    const created: string[] = [];
    const original = URL.createObjectURL;
    URL.createObjectURL = vi.fn((value: Blob) => {
      created.push(value.type);
      return 'blob:test-pdf';
    });

    await printPdf(async () => blob);

    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute('src')).toBe('blob:test-pdf');
    expect(created).toEqual(['application/pdf']);
    URL.createObjectURL = original;
  });
});

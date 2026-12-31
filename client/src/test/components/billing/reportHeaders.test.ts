import { afterEach, describe, expect, it, vi } from 'vitest';
import { printPdf } from '../../../components/billing/reportHeaders';

/**
 * 022 review: some browsers never load (or never print) a `display: none` frame, so the print frame is laid out but invisible —
 * zero size, hidden, off-screen — and removes itself later.
 *
 * #1185: the promise answers once the frame has loaded and been printed, so the frame is inspected before its load rather than after the await.
 */
describe('printPdf', () => {
  afterEach(() => {
    document.querySelectorAll('iframe').forEach((f) => f.remove());
    vi.useRealTimers();
  });

  it('prints through a zero-size, hidden, off-screen frame (not display:none) and cleans it up', async () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:pdf'), revokeObjectURL: revoke });
    const done = printPdf(async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    await vi.advanceTimersByTimeAsync(0);

    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    expect(frame).not.toBeNull();
    expect(frame.style.display).not.toBe('none');
    expect(frame.style.visibility).toBe('hidden');
    expect(frame.style.width).toBe('0px');
    expect(frame.style.height).toBe('0px');
    expect(frame.style.position).toBe('fixed');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.src).toBe('blob:pdf');

    frame.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    await expect(done).resolves.toBeUndefined();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(document.querySelector('iframe')).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:pdf');
  });
});

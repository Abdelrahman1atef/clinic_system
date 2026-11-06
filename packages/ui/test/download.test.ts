import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REVOKE_DELAY_MS, openBlobInTab, saveBlob } from '../src/download';

/** 062 (FR-050): the one helper every download goes through - the object URL outlives the click by a real delay. */
describe('download helpers', () => {
  const createObjectURL = vi.fn(() => 'blob:http://localhost/file-1');
  const revokeObjectURL = vi.fn();
  let clicked: { href: string; download: string; inDocument: boolean }[];

  beforeEach(() => {
    vi.useFakeTimers();
    clicked = [];
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download, inDocument: document.body.contains(this) });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
  });

  describe('saveBlob', () => {
    it('clicks a link to the blob with the file name from inside the document, then removes the link', () => {
      const blob = new Blob(['a,b\r\n1,2'], { type: 'text/csv' });
      saveBlob(blob, 'segment.csv');
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(clicked).toEqual([{ href: 'blob:http://localhost/file-1', download: 'segment.csv', inDocument: true }]);
      expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    });

    it('does not revoke the URL at once, on the next task or after a second', () => {
      saveBlob(new Blob(['x']), 'x.txt');
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(0);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(revokeObjectURL).not.toHaveBeenCalled();
    });

    it('revokes the URL once the delay has passed', () => {
      saveBlob(new Blob(['x']), 'x.txt');
      vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/file-1');
    });

    it('removes the link and still releases the URL when the click fails', () => {
      vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => {
        throw new Error('blocked');
      });
      expect(() => saveBlob(new Blob(['x']), 'x.txt')).toThrow('blocked');
      expect(document.querySelectorAll('a[download]')).toHaveLength(0);
      vi.advanceTimersByTime(REVOKE_DELAY_MS);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    });
  });

  describe('openBlobInTab', () => {
    it('opens the URL in a new tab and revokes it only after the delay', () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      const blob = new Blob(['pdf'], { type: 'application/pdf' });
      openBlobInTab(blob);
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(open).toHaveBeenCalledWith('blob:http://localhost/file-1', '_blank', 'noopener');
      vi.advanceTimersByTime(1_000);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(REVOKE_DELAY_MS);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/file-1');
    });
  });
});

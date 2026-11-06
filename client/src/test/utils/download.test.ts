import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveBlob } from '../../utils/download';

/** 024 T012 (research R6): the one way a page saves a file the API returned. */
describe('saveBlob', () => {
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

  it('clicks a link to the blob with the file name, from inside the document, then removes it', () => {
    const blob = new Blob(['a,b\r\n1,2'], { type: 'text/csv' });
    saveBlob(blob, 'segment-recall-2026-10-08.csv');
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:http://localhost/file-1', download: 'segment-recall-2026-10-08.csv', inDocument: true }]);
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
  });

  it('releases the object URL once the download has started', () => {
    saveBlob(new Blob(['x']), 'x.txt');
    expect(revokeObjectURL).not.toHaveBeenCalled();
    // 062 (FR-050): not on the next task, not after a second - only after the helper's delay.
    vi.advanceTimersByTime(1_000);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/file-1');
  });

  it('cleans up even when the click fails', () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveBlob(new Blob(['x']), 'x.txt')).toThrow('blocked');
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});

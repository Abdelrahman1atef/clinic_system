import { detectFileType, PREVIEWABLE_MIME } from '../../src/shared/file-signature';

const buf = (bytes: number[], padTo = 0): Buffer => {
  const b = Buffer.from(bytes);
  if (padTo > b.length) {
    return Buffer.concat([b, Buffer.alloc(padTo - b.length)]);
  }
  return b;
};

describe('detectFileType', () => {
  it('detects JPEG', () => {
    expect(detectFileType(buf([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toEqual({
      mime: 'image/jpeg',
      ext: '.jpg',
    });
  });

  it('detects PNG', () => {
    expect(
      detectFileType(buf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]))
    ).toEqual({ mime: 'image/png', ext: '.png' });
  });

  it('detects PDF at offset 0', () => {
    expect(detectFileType(Buffer.from('%PDF-1.4\n...'))).toEqual({
      mime: 'application/pdf',
      ext: '.pdf',
    });
  });

  it('detects PDF at offset 512', () => {
    const padded = Buffer.concat([Buffer.alloc(512), Buffer.from('%PDF-1.4')]);
    expect(detectFileType(padded)).toEqual({ mime: 'application/pdf', ext: '.pdf' });
  });

  it('rejects a PDF header beyond 1024 bytes', () => {
    const padded = Buffer.concat([Buffer.alloc(1025), Buffer.from('%PDF-1.4')]);
    expect(detectFileType(padded)).toBeNull();
  });

  it('detects classic TIFF little-endian', () => {
    expect(detectFileType(buf([0x49, 0x49, 0x2a, 0x00, 0, 0, 0, 0]))).toEqual({
      mime: 'image/tiff',
      ext: '.tif',
    });
  });

  it('detects classic TIFF big-endian', () => {
    expect(detectFileType(buf([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 0]))).toEqual({
      mime: 'image/tiff',
      ext: '.tif',
    });
  });

  it('detects BigTIFF little-endian', () => {
    expect(detectFileType(buf([0x49, 0x49, 0x2b, 0x00, 8, 0, 0, 0]))).toEqual({
      mime: 'image/tiff',
      ext: '.tif',
    });
  });

  it('detects BigTIFF big-endian', () => {
    expect(detectFileType(buf([0x4d, 0x4d, 0x00, 0x2b, 0, 8, 0, 0]))).toEqual({
      mime: 'image/tiff',
      ext: '.tif',
    });
  });

  it('detects DICOM with a 128-byte preamble', () => {
    const b = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.from([1, 2, 3])]);
    expect(detectFileType(b)).toEqual({ mime: 'application/dicom', ext: '.dcm' });
  });

  it('rejects DICM at the wrong offset', () => {
    const b = Buffer.concat([Buffer.alloc(100), Buffer.from('DICM')]);
    expect(detectFileType(b)).toBeNull();
  });

  it('rejects an empty buffer', () => {
    expect(detectFileType(Buffer.alloc(0))).toBeNull();
  });

  it('rejects a GIF', () => {
    expect(detectFileType(Buffer.from('GIF89a'))).toBeNull();
  });

  it('rejects a ZIP/DOCX', () => {
    expect(detectFileType(buf([0x50, 0x4b, 0x03, 0x04]))).toBeNull();
  });

  it('rejects a Windows executable', () => {
    expect(detectFileType(buf([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
  });

  it('exports the previewable mime list', () => {
    expect(PREVIEWABLE_MIME).toEqual(['image/jpeg', 'image/png', 'application/pdf']);
  });
});

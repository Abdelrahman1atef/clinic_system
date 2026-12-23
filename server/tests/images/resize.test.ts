import { Jimp, JimpMime } from 'jimp';
import { prepareImage, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE } from '../../src/shared/images';

/**
 * 459 upload: a photograph taken on a phone arrives at three to eight megabytes and the stored ceiling is two, so every
 * image upload used to be refused with `image.too_large` for the one thing a clinic actually does - photograph a patient's
 * face, or a logo on a letterhead. `prepareImage` brings the bytes down before anything measures or charges them.
 *
 * These tests are about the rules, not about a particular file: the signature check still runs first on the bytes as they
 * arrive, an image already inside both limits is not touched at all, and the format that comes out is decided by whether
 * the picture carries transparency.
 */

const noisyImage = async (width: number, height: number, alpha: boolean): Promise<Buffer> => {
  const image = new Jimp({ width, height, color: alpha ? 0x00000000 : 0xffffffff });
  const data = image.bitmap.data;
  image.scan(0, 0, width, height, (x, y, idx) => {
    // A deterministic pattern rather than random pixels: the same bytes on every run, and enough variation that a JPEG
    // encoder cannot collapse it to a flat block.
    const v = (x * 31 + y * 17) % 256;
    data[idx] = v;
    data[idx + 1] = (v * 3) % 256;
    data[idx + 2] = (v * 7) % 256;
    if (alpha) data[idx + 3] = v > 128 ? 255 : 40;
  });
  if (alpha) return Buffer.from(await image.getBuffer(JimpMime.png));
  return Buffer.from(await image.getBuffer(JimpMime.jpeg, { quality: 95 }));
};

describe('prepareImage', () => {
  it('brings a phone-sized photograph under the stored ceiling, keeping the longest edge', async () => {
    const arrival = await noisyImage(4000, 3000, false);
    expect(arrival.length).toBeGreaterThan(IMAGE_MAX_BYTES);

    const prepared = await prepareImage(arrival);
    const decoded = await Jimp.read(prepared.buffer);

    expect(Math.max(decoded.bitmap.width, decoded.bitmap.height)).toBe(IMAGE_MAX_EDGE);
    expect(prepared.buffer.length).toBeLessThanOrEqual(IMAGE_MAX_BYTES);
    expect(prepared.ext).toBe('.jpg');
    expect(prepared.mime).toBe('image/jpeg');
  });

  it('leaves an image that is already inside both limits byte for byte', async () => {
    const small = await noisyImage(320, 240, false);
    expect(small.length).toBeLessThan(IMAGE_MAX_BYTES);
    const prepared = await prepareImage(small);
    expect(prepared.buffer).toBe(small);
    expect(prepared.ext).toBe('.jpg');
  });

  it('keeps a PNG that carries transparency, and stays inside the ceiling', async () => {
    const arrival = await noisyImage(2400, 1600, true);
    const prepared = await prepareImage(arrival);
    const decoded = await Jimp.read(prepared.buffer);
    expect(prepared.ext).toBe('.png');
    expect(prepared.mime).toBe('image/png');
    // A PNG that will not come under the ceiling at the bounded edge is taken down further rather than refused, so the
    // edge is bounded above, not pinned.
    expect(Math.max(decoded.bitmap.width, decoded.bitmap.height)).toBeLessThanOrEqual(IMAGE_MAX_EDGE);
    expect(prepared.buffer.length).toBeLessThanOrEqual(IMAGE_MAX_BYTES);
  });

  it('writes a PNG without transparency as a JPEG, because that is the only way the resize is smaller', async () => {
    // The same picture in a PNG container: a screenshot of a photograph. Re-encoding it as a PNG would leave it as large
    // as it arrived, which is the problem being solved.
    const opaquePng = Buffer.from(await (await Jimp.read(await noisyImage(2400, 1600, false))).getBuffer(JimpMime.png));
    const prepared = await prepareImage(opaquePng);
    expect(prepared.ext).toBe('.jpg');
    expect(prepared.mime).toBe('image/jpeg');
  });

  it('refuses something that is not an image on its bytes, whatever its size', async () => {
    // 3 MB of text: over the stored ceiling, and not an image. It is refused for what it is, before anything decodes it.
    const notAnImage = Buffer.alloc(3 * 1024 * 1024, 0x41);
    await expect(prepareImage(notAnImage)).rejects.toMatchObject({ status: 422, messageKey: 'image.invalid_type' });
  });

  it('refuses bytes whose signature says JPEG but that will not decode', async () => {
    const truncated = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    await expect(prepareImage(truncated)).rejects.toMatchObject({ status: 422, messageKey: 'image.invalid_type' });
  });
});

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { prepareImage, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE } from '../../src/shared/images';

/**
 * #518: a phone held upright writes its picture sideways and records the turn in EXIF Orientation, and a re-encode
 * writes the pixels out as they lie and drops the tag. The picture then displays on its side - the one thing the resize
 * exists to avoid, since the stored file is what a clinic looks at. The turn belongs to the pixels, before the resize
 * measures anything.
 *
 * The fixture is a real photograph with a real EXIF block, not pixels generated in this file: an orientation defect
 * only exists for a file that carries an orientation tag, so a generated raw-pixel image cannot fail on it and cannot
 * pass on it either. `fixtures/portrait-orientation-6.jpg` is 4000x3000 as stored, tagged Orientation 6 ("Rotate 90 CW"),
 * so a viewer shows it as a 3000x4000 portrait - the picture is a photograph (Lorem Picsum id 1005, Unsplash licence)
 * stored the way a phone held upright stores one: the scene sideways in a landscape frame, the turn in the tag.
 */

const FIXTURE = path.join(__dirname, 'fixtures', 'portrait-orientation-6.jpg');

/** EXIF Orientation 6: the stored pixels need turning 90° clockwise before anyone looks at them. */
const ROTATE_90_CW = 6;

const fixtureBytes = () => fs.readFileSync(FIXTURE);

/**
 * The picture at 8x8 grey. Two pictures are compared through this rather than through a re-encode of one another: the
 * comparison is about where the content sits, and the encoder's own noise must not decide it.
 */
const thumbnail = async (input: Buffer | string): Promise<number[]> => {
  const { data } = await sharp(input).greyscale().resize({ width: 8, height: 8, fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  return Array.from(data);
};

/** The same grid turned 90° clockwise, by index arithmetic on the grid itself: out[row][col] = in[7 - col][row]. */
const rotated90cw = (grid: number[]): number[] => {
  const out = new Array<number>(grid.length).fill(0);
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) out[row * 8 + col] = grid[(7 - col) * 8 + row];
  }
  return out;
};

const largestDifference = (a: number[], b: number[]): number => Math.max(...a.map((value, index) => Math.abs(value - b[index])));

describe('prepareImage and EXIF orientation', () => {
  it('is given a real photograph that a camera wrote sideways', async () => {
    const meta = await sharp(fixtureBytes()).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(4000);
    expect(meta.height).toBe(3000);
    expect(meta.orientation).toBe(ROTATE_90_CW);
  });

  it('stores a sideways photograph upright: 1200x1600, not 1600x1200', async () => {
    const prepared = await prepareImage(fixtureBytes());
    const stored = await sharp(prepared.buffer).metadata();

    // The bound is the longest edge of the picture a viewer shows - 4000 px - so the stored portrait is 1200x1600. A
    // resize that ignores the tag bounds the 4000 px width of the sideways file instead and stores 1600x1200.
    expect(stored.width).toBe(1200);
    expect(stored.height).toBe(1600);
    expect(Math.max(stored.width ?? 0, stored.height ?? 0)).toBe(IMAGE_MAX_EDGE);
    expect(prepared.buffer.length).toBeLessThanOrEqual(IMAGE_MAX_BYTES);
    expect(prepared.ext).toBe('.jpg');
    expect(prepared.mime).toBe('image/jpeg');

    // The turn is in the pixels now, so the tag is no longer needed - and a stored file that kept Orientation 6 beside
    // rotated pixels would be turned twice by a viewer.
    expect(stored.orientation ?? 1).toBe(1);
  });

  it('turns the pixels themselves, not only the two dimensions', async () => {
    const prepared = await prepareImage(fixtureBytes());
    const storedGrid = await thumbnail(fixtureBytes());
    const storedPixels = await thumbnail(prepared.buffer);

    // Orientation 6 means the picture a viewer shows is the stored pixels turned 90° clockwise. A JPEG re-encode moves
    // each level a little, so the grids are compared with a tolerance rather than for equality.
    expect(largestDifference(storedPixels, rotated90cw(storedGrid))).toBeLessThanOrEqual(12);
    // And it is not the picture as it lies, which is what the resize wrote before the turn was applied to the pixels.
    expect(largestDifference(storedPixels, storedGrid)).toBeGreaterThan(40);
  });

  it('leaves a sideways photograph that already fits both limits untouched, tag and all', async () => {
    // Inside the ceiling and the edge bound nothing is re-encoded, so the clinic's own bytes are stored and the tag
    // still tells a viewer to turn them. Applying the orientation here would re-encode a file that needs nothing.
    const small = await sharp(fixtureBytes())
      .resize({ width: 320, height: 240, fit: 'cover' })
      .withMetadata({ orientation: ROTATE_90_CW })
      .jpeg({ quality: 80 })
      .toBuffer();
    expect((await sharp(small).metadata()).orientation).toBe(ROTATE_90_CW);
    expect(small.length).toBeLessThan(IMAGE_MAX_BYTES);

    const prepared = await prepareImage(small);
    expect(prepared.buffer).toBe(small);
  });
});

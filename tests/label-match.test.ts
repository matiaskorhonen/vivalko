import { describe, expect, it } from 'vitest';
import { alkoImageUrl, findBounds, isBottleShot, labelSimilarity, SIMILAR_LABEL, type GrayImage, type Sampler } from '../utils/label-match';

const W = 128;
const H = 307;

/** Repeatable pseudo-random numbers from 0 to 1. */
function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

/** A dark bottle with a white label and black marks on it that depend on the seed. */
function bottle(seed: number): (x: number, y: number) => number {
  const next = random(seed);
  const marks = Array.from({ length: 90 }, () => ({
    x: 10 + next() * 100, y: 90 + next() * 150, w: 3 + next() * 12, h: 2 + next() * 6,
  }));
  return (x, y) => {
    if (y < 85 || y > 255) return 25;
    return marks.some((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h) ? 30 : 235;
  };
}

/** Draws a bottle like the canvas does: scaled around the middle of its base, then moved. */
function sampler(draw: (x: number, y: number) => number, offset = { scale: 1, dx: 0, dy: 0 }): Sampler {
  return ({ scale, dx, dy }): GrayImage => {
    const data = new Float32Array(W * H);
    const s = scale * offset.scale;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        data[y * W + x] = draw((x - W / 2 - dx - offset.dx) / s + W / 2, (y - H - dy - offset.dy) / s + H);
      }
    }
    return { data, width: W, height: H };
  };
}

const still = { scale: 1, dx: 0, dy: 0 };

describe('labelSimilarity', () => {
  it('recognises the same label at another size and position', async () => {
    const other = sampler(bottle(1), { scale: 1.06, dx: 2, dy: -14 });
    expect(await labelSimilarity(sampler(bottle(1))(still), other)).toBeGreaterThan(0.6);
  });

  it('does not confirm a different label of the same shape', async () => {
    expect(await labelSimilarity(sampler(bottle(1))(still), sampler(bottle(2)))).toBeLessThan(SIMILAR_LABEL);
  });

  it('does not confirm bottles without any print', async () => {
    const plain = sampler(() => 25);
    expect(await labelSimilarity(plain(still), plain)).toBe(0);
  });

  it('stops when aborted', async () => {
    const same = sampler(bottle(1));
    await expect(labelSimilarity(same(still), same, AbortSignal.abort())).rejects.toThrow();
  });
});

describe('findBounds', () => {
  function image(width: number, height: number, dark: (x: number, y: number) => boolean) {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) if (dark(x, y)) data.fill(40, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    return { data, width, height, colorSpace: 'srgb' } as ImageData;
  }

  it('finds the bottle and ignores specks', () => {
    const box = findBounds(image(100, 200, (x, y) => (x >= 30 && x < 70 && y >= 20 && y < 180) || (x === 5 && y === 5)));
    expect(box).toEqual({ x: 0.3, y: 0.1, width: 0.4, height: 0.8, aspect: 4 });
  });

  it('finds nothing in a blank image', () => {
    expect(findBounds(image(20, 20, () => false))).toBeUndefined();
  });
});

describe('image URLs', () => {
  it('builds the Alko photo URL from the product number', () => {
    expect(alkoImageUrl('007681')).toBe('https://images.alko.fi/images/t_pdp/cdn/007681/007681.jpg');
  });

  it('tells bottle shots from label photos', () => {
    expect(isBottleShot('https://images.vivino.com/thumbs/LtqnB_pb_x600.png')).toBe(true);
    expect(isBottleShot('https://images.vivino.com/thumbs/LtqnB_pl_375x500.png')).toBe(false);
    expect(isBottleShot(undefined)).toBe(false);
  });
});

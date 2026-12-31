/**
 * Compares Alko's product photo with Vivino's bottle shot, to confirm that the labels look alike.
 *
 * This can only ever support a match. Wines from the same producer often share a label design,
 * and the right wine often has a newer label on one of the sites, so a low score means nothing.
 */

/** Grayscale pixels, 0-255, row by row. */
export interface GrayImage {
  data: Float32Array;
  width: number;
  height: number;
}

/** Bottles are scaled to this width before comparing. */
const WIDTH = 128;
/** The lower part of the bottle, which holds the label but not the neck and capsule. */
const HEIGHT = 307;
/** The sides are left out: the label curves away there and glass reflections dominate. */
const LEFT = 14;
const RIGHT = WIDTH - 14;
const TOP = 4;
const BOTTOM = HEIGHT - 6;

/** Bottles are at least this many times taller than wide. Bag-in-box wines and pouches are not. */
const MIN_BOTTLE_ASPECT = 2.4;

/**
 * Share of label patches that must agree. In a test on real photos, 58 of 85 matched wines
 * reached 0.2, and none of 230 unrelated pairs got past 0.17. About a quarter of the pairs with
 * another wine from the same producer also reached it.
 */
export const SIMILAR_LABEL = 0.2;

/** Alko's product photo. The last part of the path can be anything; Alko only looks at the id. */
export function alkoImageUrl(id: string): string {
  return `https://images.alko.fi/images/t_pdp/cdn/${encodeURIComponent(id)}/${encodeURIComponent(id)}.jpg`;
}

/** Whether a Vivino image is a bottle shot ("..._pb_x600.png") and not a customer's photo of the label. */
export function isBottleShot(url: string | undefined): url is string {
  return !!url && /_pb_[^/]*$/.test(url);
}

/** Box blur, repeating the pixels at the edges. */
function blur({ data, width: w, height: h }: GrayImage, radius: number): Float32Array {
  const size = 2 * radius + 1;
  const pass = (src: Float32Array, lines: number, length: number, lineStep: number, step: number) => {
    const out = new Float32Array(src.length);
    for (let line = 0; line < lines; line++) {
      const at = (i: number) => src[line * lineStep + Math.max(0, Math.min(length - 1, i)) * step]!;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += at(k);
      for (let i = 0; i < length; i++) {
        out[line * lineStep + i * step] = sum / size;
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return out;
  };
  return pass(pass(data, h, w, w, 1), w, h, 1, w);
}

/**
 * Keeps text and artwork and drops everything smoother, like lighting, glass colour and a white
 * label on a dark bottle, which most bottles have in common.
 */
function detail(image: GrayImage): Float32Array {
  const fine = blur(image, 1);
  const coarse = blur(image, 6);
  // Capped so the label's outline doesn't outweigh what's printed on it.
  return fine.map((v, i) => Math.max(-40, Math.min(40, v - coarse[i]!)));
}

interface Region {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const LABEL_REGION: Region = { x0: LEFT, x1: RIGHT, y0: TOP, y1: BOTTOM };

/** How alike a region of `a` is to the same region of `b` moved by (dx, dy), from -1 to 1. */
function correlation(a: Float32Array, b: Float32Array, r: Region, dx: number, dy: number, step: number): number {
  let n = 0, sumA = 0, sumB = 0, sumAA = 0, sumBB = 0, sumAB = 0;
  for (let y = r.y0; y < r.y1; y += step) {
    const yb = y - dy;
    if (yb < 0 || yb >= HEIGHT) continue;
    for (let x = r.x0; x < r.x1; x += step) {
      const xb = x - dx;
      if (xb < 0 || xb >= WIDTH) continue;
      const p = a[y * WIDTH + x]!;
      const q = b[yb * WIDTH + xb]!;
      n++;
      sumA += p;
      sumB += q;
      sumAA += p * p;
      sumBB += q * q;
      sumAB += p * q;
    }
  }
  if (n === 0) return 0;
  const varA = sumAA - (sumA * sumA) / n;
  const varB = sumBB - (sumB * sumB) / n;
  return varA < 1 || varB < 1 ? 0 : (sumAB - (sumA * sumB) / n) / Math.sqrt(varA * varB);
}

interface Alignment {
  scale: number;
  dx: number;
  dy: number;
}

/** Draws the second bottle at an alignment, in the first bottle's frame. */
export type Sampler = (alignment: Alignment) => GrayImage;

/** Lets the page handle input in between slices of work. */
async function pause(signal?: AbortSignal): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}

/** Finds the size and position where the second bottle's label best lines up with the first's. */
async function align(a: Float32Array, sample: Sampler, signal?: AbortSignal): Promise<Alignment> {
  async function search(scales: number[], center: Alignment, rangeX: number, rangeY: number, step: number) {
    let best = { ...center, value: -Infinity };
    for (const scale of scales) {
      await pause(signal);
      const b = detail(sample({ scale, dx: 0, dy: 0 }));
      for (let dy = center.dy - rangeY; dy <= center.dy + rangeY; dy += step) {
        for (let dx = center.dx - rangeX; dx <= center.dx + rangeX; dx += step) {
          const value = correlation(a, b, LABEL_REGION, dx, dy, step);
          if (value > best.value) best = { scale, dx, dy, value };
        }
      }
    }
    return best;
  }

  const scales = Array.from({ length: 13 }, (_, i) => 0.88 + i * 0.02);
  const rough = await search(scales, { scale: 1, dx: 0, dy: 0 }, 4, 36, 2);
  return search([rough.scale - 0.01, rough.scale, rough.scale + 0.01], rough, 2, 2, 1);
}

const PATCH = 20;
const PATCH_RANGE = 9;

/**
 * How alike two labels are, from 0 to 1. After lining up the bottles, small patches of the first
 * label are looked up in the second. The score is the share of patches that are found and moved
 * the same way. Patches cope with a slightly turned bottle or a different vintage on the label.
 */
export async function labelSimilarity(a: GrayImage, sample: Sampler, signal?: AbortSignal): Promise<number> {
  const da = detail(a);
  const db = detail(sample(await align(da, sample, signal)));

  let patches = 0;
  const found: { dx: number; dy: number }[] = [];
  for (let y0 = 6; y0 + PATCH < HEIGHT - 6; y0 += 10) {
    await pause(signal);
    for (let x0 = LEFT; x0 + PATCH < WIDTH - 13; x0 += 10) {
      const region = { x0, x1: x0 + PATCH, y0, y1: y0 + PATCH };
      let energy = 0;
      for (let y = region.y0; y < region.y1; y++) {
        for (let x = region.x0; x < region.x1; x++) energy += da[y * WIDTH + x]! ** 2;
      }
      // Plain glass or paper matches anything.
      if (energy / (PATCH * PATCH) < 40) continue;
      patches++;

      let best = { value: -1, dx: 0, dy: 0 };
      for (let dy = -PATCH_RANGE; dy <= PATCH_RANGE; dy++) {
        for (let dx = -PATCH_RANGE; dx <= PATCH_RANGE; dx++) {
          const value = correlation(da, db, region, dx, dy, 2);
          if (value > best.value) best = { value, dx, dy };
        }
      }
      if (best.value > 0.7) found.push(best);
    }
  }
  // With hardly any print to compare, a few chance hits would be enough.
  if (patches < 20) return 0;
  const agreeing = found.map(
    (c) => found.filter((f) => Math.abs(f.dx - c.dx) <= 3 && Math.abs(f.dy - c.dy) <= 2).length,
  );
  return Math.max(0, ...agreeing) / patches;
}

function createContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is not available');
  // Vivino's bottle shots are transparent; Alko's are on white.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  return context;
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  // Alko's image server allows other origins, but the canvas is only readable if we ask.
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  return img;
}

/** The box around everything that isn't white, as fractions of the image. */
export function findBounds({ data, width: w, height: h }: ImageData) {
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) >= 235) continue;
      rows[y]!++;
      cols[x]!++;
    }
  }
  // A few stray pixels are JPEG noise.
  const inRow = (n: number) => n >= 3;
  const inCol = (n: number) => n >= h * 0.02;
  const top = rows.findIndex(inRow);
  const left = cols.findIndex(inCol);
  if (top < 0 || left < 0) return undefined;
  const bottom = rows.findLastIndex(inRow) + 1;
  const right = cols.findLastIndex(inCol) + 1;
  return { x: left / w, y: top / h, width: (right - left) / w, height: (bottom - top) / h, aspect: (bottom - top) / (right - left) };
}

/** Cuts out the bottle and scales it to WIDTH. Undefined if the picture isn't of a bottle. */
function cutOut(img: HTMLImageElement): HTMLCanvasElement | undefined {
  const { naturalWidth: w, naturalHeight: h } = img;
  const height = Math.min(800, h);
  const width = Math.round((w * height) / h);
  const small = createContext(width, height);
  small.drawImage(img, 0, 0, width, height);
  const box = findBounds(small.getImageData(0, 0, width, height));
  if (!box || box.aspect < MIN_BOTTLE_ASPECT) return undefined;

  const context = createContext(WIDTH, Math.round(WIDTH * box.aspect));
  context.drawImage(
    img,
    box.x * w, box.y * h, box.width * w, box.height * h,
    0, 0, context.canvas.width, context.canvas.height,
  );
  return context.canvas;
}

/** Samples the lower part of a bottle, scaled around the middle of its base. */
function sampler(bottle: HTMLCanvasElement): Sampler {
  return ({ scale, dx, dy }) => {
    const context = createContext(WIDTH, HEIGHT);
    const w = bottle.width * scale;
    const h = bottle.height * scale;
    context.drawImage(bottle, (WIDTH - w) / 2 + dx, HEIGHT - h + dy, w, h);
    const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
    const gray = new Float32Array(WIDTH * HEIGHT);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = 0.299 * data[4 * i]! + 0.587 * data[4 * i + 1]! + 0.114 * data[4 * i + 2]!;
    }
    return { data: gray, width: WIDTH, height: HEIGHT };
  };
}

/** Compares the labels in two bottle photos. 0 when either picture isn't of a bottle. */
export async function compareBottles(srcA: string, srcB: string, signal?: AbortSignal): Promise<number> {
  const [a, b] = (await Promise.all([loadImage(srcA), loadImage(srcB)])).map(cutOut);
  signal?.throwIfAborted();
  if (!a || !b) return 0;
  return labelSimilarity(sampler(a)({ scale: 1, dx: 0, dy: 0 }), sampler(b), signal);
}

/** Whether the label on Vivino's bottle shot (as a data: URL) looks like the one on Alko's photo. */
export async function hasSimilarLabel(alkoId: string, vivinoImage: string, signal?: AbortSignal): Promise<boolean> {
  return (await compareBottles(alkoImageUrl(alkoId), vivinoImage, signal)) >= SIMILAR_LABEL;
}

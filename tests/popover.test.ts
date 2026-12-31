// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPopover, type PopoverDeps } from '../utils/popover';
import type { FoundResult } from '../utils/types';

const result: FoundResult = {
  status: 'found', wineId: 1652, wineName: 'Antinori Tignanello', url: 'https://www.vivino.com/w/1652',
  rating: 4.4, ratingsCount: 100, scope: 'wine',
  details: { wine: 'Tignanello', imageUrl: 'https://images.vivino.com/thumbs/x_pb_x600.png' },
};

async function openWith(hasSimilarLabel: PopoverDeps['hasSimilarLabel'], r = result) {
  const popover = createPopover({ loadImage: async () => 'data:,', loadGrapes: async () => [], hasSimilarLabel });
  const anchor = document.createElement('a');
  document.body.append(anchor);
  popover.open(anchor, '934197', r, 'en');
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { popover, note: popover.host.shadowRoot!.querySelector<HTMLElement>('.similar')! };
}

describe('similar label note', () => {
  let open = false;
  beforeEach(() => {
    open = false;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(() => open);
    HTMLElement.prototype.showPopover = () => { open = true; };
    HTMLElement.prototype.hidePopover = () => { open = false; };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows when the labels look alike', async () => {
    const compare = vi.fn(async () => true);
    const { note } = await openWith(compare);
    expect(compare).toHaveBeenCalledWith('934197', 'data:,', expect.any(AbortSignal));
    expect(note.classList).toContain('confirmed');
    expect(note.textContent).toContain('Similar label on Vivino');
  });

  it('only keeps its space when they differ or the comparison fails', async () => {
    const failing = async () => { throw new Error('no canvas'); };
    for (const compare of [async () => false, failing]) {
      const { note } = await openWith(compare);
      expect(note.classList).not.toContain('confirmed');
      expect(note.hidden).toBe(false);
    }
  });

  it('does not compare label photos or leave room for the note', async () => {
    const compare = vi.fn(async () => true);
    const labelPhoto = { ...result, details: { ...result.details!, imageUrl: 'https://images.vivino.com/thumbs/x_pl_375x500.png' } };
    expect((await openWith(compare, labelPhoto)).note.hidden).toBe(true);
    expect(compare).not.toHaveBeenCalled();
  });

  it('stops comparing when another wine is opened', async () => {
    let signal: AbortSignal | undefined;
    const { popover, note } = await openWith((_id, _image, s) => {
      signal ??= s;
      return new Promise(() => {});
    });
    expect(signal!.aborted).toBe(false);
    popover.open(document.body, '1', result, 'en');
    expect(signal!.aborted).toBe(true);
    expect(note.classList).not.toContain('confirmed');
  });
});

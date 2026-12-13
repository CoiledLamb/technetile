import { describe, expect, test } from 'vitest';
import { buildArrangement, resolveEachFaceRef, type Arrangement, type Vec2 } from '../../src/kernel/index';
import { addSlot, markRefs, MAX_SLOTS, paintAt, parsePaint, pieceSlots, removeSlot, setSlot, slotAt, swapSlots, faceSlots } from '../../src/editor/paint';
import { GREY_CUBE, nextSeq, parseRecipe, type Recipe } from '../../src/editor/recipe';
import { g, seg } from '../kernel/helpers';

/** Four 300 mm squares in one 2×2 period: one congruence class, four pieces. */
const grid = (): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat: [2, 2] } });

function resolved(r: Recipe): { arr: Arrangement; slots: (string | null)[] } {
  const arr = buildArrangement(r.geometry);
  const { faces } = resolveEachFaceRef(r.geometry, arr, markRefs(r));
  return { arr, slots: pieceSlots(arr, r.paint, faces) };
}

/** The slot of the piece holding point p (mm). */
function slotOf(r: Recipe, p: Vec2): string | null {
  const { arr, slots } = resolved(r);
  return slotAt(arr, slots, p);
}

const twoSlots = (r: Recipe): Recipe => addSlot(addSlot(r));

describe('slots', () => {
  test('add gives fresh ids and starting colours, up to MAX_SLOTS', () => {
    let r = grid();
    for (let i = 0; i < MAX_SLOTS + 2; i++) r = addSlot(r);
    expect(r.paint!.slots).toHaveLength(MAX_SLOTS);
    expect(new Set(r.paint!.slots.map(s => s.id)).size).toBe(MAX_SLOTS);
    expect(r.paint!.slots.every(s => /^#[0-9a-f]{6}$/.test(s.colour) && s.material === 'plain')).toBe(true);
  });
  test('set, swap and remove', () => {
    let r = twoSlots(grid());
    r = setSlot(r, 's1', { colour: '#112233', material: 'stone' });
    expect(r.paint!.slots[0]).toEqual({ id: 's1', colour: '#112233', material: 'stone' });
    expect(setSlot(r, 's1', { colour: 'red' })).toBe(r); // a bad colour changes nothing
    const sw = swapSlots(r, 's1', 's2');
    expect(sw.paint!.slots[1]).toEqual({ id: 's2', colour: '#112233', material: 'stone' });
    const gone = removeSlot(removeSlot(r, 's1'), 's2');
    expect(gone.paint).toBeUndefined();
  });
});

describe('painting', () => {
  test('a click fills the whole class; shift-click one piece; later marks win', () => {
    let r = twoSlots(grid());
    const { arr, slots } = resolved(r);
    r = paintAt(r, arr, slots, [150, 150], 's1', false);
    for (const p of [[150, 150], [450, 150], [150, 450], [450, 450]] as Vec2[]) expect(slotOf(r, p)).toBe('s1');
    const b = resolved(r);
    r = paintAt(r, b.arr, b.slots, [450, 450], 's2', true);
    expect(slotOf(r, [450, 450])).toBe('s2');
    expect(slotOf(r, [150, 150])).toBe('s1');
    expect(slotOf(r, [150, 450])).toBe('s1');
    // A period copy of a piece is the same piece.
    expect(slotOf(r, [450 + 600, 450 - 1200])).toBe('s2');
  });
  test('a repeated click, an unknown slot or a click on an edge adds nothing', () => {
    let r = twoSlots(grid());
    let b = resolved(r);
    r = paintAt(r, b.arr, b.slots, [150, 150], 's1', false);
    b = resolved(r);
    expect(paintAt(r, b.arr, b.slots, [450, 150], 's1', false)).toBe(r);
    expect(paintAt(r, b.arr, b.slots, [150, 150], 'nope', false)).toBe(r);
    expect(paintAt(r, b.arr, b.slots, [300, 150], 's2', false)).toBe(r); // on an edge
    expect(paintAt(r, b.arr, b.slots, [300, 300], 's2', false)).toBe(r); // on a vertex
  });
  test('marks bump nextSeq and survive a parse round trip', () => {
    let r = twoSlots(grid());
    const b = resolved(r);
    const s0 = nextSeq(r);
    r = paintAt(r, b.arr, b.slots, [-450, 750], 's2', true); // any period copy: stored in the origin's cell
    expect(r.paint!.marks[0].at.seq).toBe(s0);
    expect(nextSeq(r)).toBe(s0 + 1);
    const near = r.paint!.marks[0].at.near;
    expect(near[0]).toBeGreaterThanOrEqual(0); expect(near[0]).toBeLessThan(2);
    expect(near[1]).toBeGreaterThanOrEqual(0); expect(near[1]).toBeLessThan(2);
    const back = parseRecipe(JSON.parse(JSON.stringify(r)));
    expect('recipe' in back && back.recipe).toEqual(r);
    expect(slotOf(r, [150, 150])).toBe('s2');
  });
  test('a stroke drawn after painting splits the piece: both halves keep its slot', () => {
    let r = twoSlots(grid());
    const b = resolved(r);
    r = paintAt(r, b.arr, b.slots, [150, 150], 's2', true);
    // Horizontal cut through the square at the origin only.
    const cut = { ...seg('cut', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])), seq: nextSeq(r) };
    r = { ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, cut] } };
    expect(slotOf(r, [150, 75])).toBe('s2');
    expect(slotOf(r, [150, 225])).toBe('s2');
    expect(slotOf(r, [450, 150])).toBe(null);
  });
  test('faceSlots follows the pieces', () => {
    let r = twoSlots(grid());
    const b = resolved(r);
    r = paintAt(r, b.arr, b.slots, [150, 150], 's1', true);
    const { arr, slots } = resolved(r);
    const fs = faceSlots(arr, slots);
    expect(fs.filter(s => s === 's1')).toHaveLength(1);
    expect(fs.filter(s => s === null)).toHaveLength(3);
  });
});

describe('parsePaint', () => {
  test('absent is nothing; malformed is refused', () => {
    expect(parsePaint(undefined)).toEqual({ paint: null });
    const ok = { slots: [{ id: 's1', colour: '#aabbcc', material: 'plain' }], marks: [{ at: { near: [0.5, 0.5], seq: 1 }, slot: 's1' }] };
    expect(parsePaint(ok)).toEqual({ paint: ok });
    for (const bad of [
      null, [], { slots: [] },
      { ...ok, slots: [{ id: 's1', colour: '#ABC', material: 'plain' }] },
      { ...ok, slots: [{ id: 's1', colour: '#aabbcc', material: 'gold' }] },
      { ...ok, slots: [ok.slots[0], ok.slots[0]] },
      { ...ok, marks: [{ at: { near: [0.5, 0.5], seq: 1 }, slot: 's9' }] },
      { ...ok, marks: [{ at: { near: [0.5, 0.5] }, slot: 's1' }] },
      { ...ok, marks: [{ at: { near: [0.5, 0.5], seq: 1 }, slot: 's1', one: false }] },
    ]) expect(parsePaint(bad)).toEqual({ error: 'bad paint' });
  });
});

describe('marks on recipes with unstamped edits', () => {
  test('a mark comes after unstamped erasures, so it resolves on the current pieces', () => {
    // Two cells, the edge between them erased without a stamp: one 600 × 300 piece.
    const base: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat: [2, 1], erasures: [{ stroke: 'sk.v.1.0', near: [1, 0.5] }] } };
    let r = twoSlots(base);
    const b = resolved(r);
    expect(b.arr.classified.physicalPieces).toHaveLength(1);
    r = paintAt(r, b.arr, b.slots, [300, 150], 's1', true); // on the erased edge's old line, inside the piece now
    expect(slotOf(r, [300, 150])).toBe('s1');
  });
});

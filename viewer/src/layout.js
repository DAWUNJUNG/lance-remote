// Tile layout: a tree of splits. Leaves are {id, tile}; tile is null for an empty place.
// Every function returns a new tree and leaves its input alone.
let seq = 0;
export const leaf = (tile = null) => ({ id: `s${Date.now().toString(36)}${(seq++).toString(36)}`, tile });
const split2 = (dir, a, b, ratio = 0.5) => ({ dir, ratio, a, b });

/** n parts of equal size along one direction. */
const line = (dir, parts) =>
  parts.length === 1 ? parts[0] : split2(dir, parts[0], line(dir, parts.slice(1)), 1 / parts.length);
const grid = (cols, rows) => (cells) =>
  line('col', Array.from({ length: rows }, (_, r) => line('row', cells.slice(r * cols, (r + 1) * cols))));

export const PRESETS = {
  1: { n: 1, build: ([a]) => a },
  '2h': { n: 2, build: grid(2, 1) },
  '2v': { n: 2, build: grid(1, 2) },
  3: { n: 3, build: ([a, b, c]) => split2('row', a, split2('col', b, c), 0.6) },
  4: { n: 4, build: grid(2, 2) },
  6: { n: 6, build: grid(3, 2) },
  9: { n: 9, build: grid(3, 3) },
};
export const presetFor = (count) => Object.keys(PRESETS).filter((k) => k !== '2v')
  .sort((a, b) => PRESETS[a].n - PRESETS[b].n).find((k) => PRESETS[k].n >= count) ?? '9';

export const leaves = (node) => (node.dir ? [...leaves(node.a), ...leaves(node.b)] : [node]);
const map = (node, fn) => (node.dir ? { ...node, a: map(node.a, fn), b: map(node.b, fn) } : fn(node));

/** Put the filled leaves of `root` into a preset. `overflow` holds tiles that did not fit. */
export function applyPreset(root, key) {
  const { n, build } = PRESETS[key];
  const filled = leaves(root).filter((l) => l.tile);
  const cells = filled.slice(0, n);
  while (cells.length < n) cells.push(leaf());
  return { root: build(cells), overflow: filled.slice(n) };
}

export const putLeaf = (root, id, added) => map(root, (l) => (l.id === id ? added : l));
export const splitLeaf = (root, id, dir, added = leaf()) => map(root, (l) => (l.id === id ? split2(dir, l, added) : l));

/** Remove a place; its neighbour takes the room. Null when it was the last one. */
export function removeLeaf(node, id) {
  if (!node.dir) return node.id === id ? null : node;
  const a = removeLeaf(node.a, id);
  const b = removeLeaf(node.b, id);
  return a && b ? { ...node, a, b } : a ?? b;
}

export function swapLeaves(root, x, y) {
  const all = leaves(root);
  const [lx, ly] = [all.find((l) => l.id === x), all.find((l) => l.id === y)];
  return lx && ly ? map(root, (l) => (l === lx ? ly : l === ly ? lx : l)) : root;
}

/** `path` walks the tree from the root: 'a', 'ba', ''. */
export function setRatio(node, path, ratio) {
  if (!node.dir) return node;
  if (!path) return { ...node, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return { ...node, [path[0]]: setRatio(node[path[0]], path.slice(1), ratio) };
}

/** Pixel rectangles of every place and divider inside `box`. */
export function rects(root, box, gap = 6) {
  const out = { slots: [], dividers: [] };
  const walk = (node, { x, y, w, h }, path) => {
    if (!node.dir) return void out.slots.push({ id: node.id, x, y, w, h });
    const row = node.dir === 'row';
    const room = Math.max(0, (row ? w : h) - gap);
    const first = Math.round(room * node.ratio);
    const at = (row ? x : y) + first;
    out.dividers.push({ path, dir: node.dir, from: row ? x : y, room, ...(row ? { x: at, y, w: gap, h } : { x, y: at, w, h: gap }) });
    walk(node.a, row ? { x, y, w: first, h } : { x, y, w, h: first }, path + 'a');
    walk(node.b, row ? { x: at + gap, y, w: room - first, h } : { x, y: at + gap, w, h: room - first }, path + 'b');
  };
  walk(root, box, '');
  return out;
}

/** The place you reach from `id` going left/right/up/down, or null at the edge. */
export function neighbour(slots, id, dir) {
  const me = slots.find((s) => s.id === id);
  if (!me) return null;
  const sign = dir === 'left' || dir === 'up' ? -1 : 1;
  const [pos, size, cross, crossSize] = dir === 'left' || dir === 'right' ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
  let best = null;
  for (const s of slots) {
    const dist = sign > 0 ? s[pos] - (me[pos] + me[size]) : me[pos] - (s[pos] + s[size]);
    const overlap = Math.min(me[cross] + me[crossSize], s[cross] + s[crossSize]) - Math.max(me[cross], s[cross]);
    if (s === me || dist < 0 || overlap <= 0) continue;
    if (!best || dist < best.dist || (dist === best.dist && overlap > best.overlap)) best = { id: s.id, dist, overlap };
  }
  return best?.id ?? null;
}

/** Rebuild a tree read from disk; null if it is not one. */
export function revive(node, reviveTile, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return null;
  if (!node.dir) return leaf(node.tile ? reviveTile(node.tile) : null);
  const a = revive(node.a, reviveTile, depth + 1);
  const b = revive(node.b, reviveTile, depth + 1);
  if (!a || !b || !['row', 'col'].includes(node.dir)) return null;
  return split2(node.dir, a, b, Number.isFinite(node.ratio) ? Math.min(0.9, Math.max(0.1, node.ratio)) : 0.5);
}

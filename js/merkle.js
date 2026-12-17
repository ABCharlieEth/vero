// The Tendermint simple Merkle tree, the same rules as scorer/merkle.py and gno's crypto/merkle, run in the
// browser with SubtleCrypto (tools/merkle-check.mjs holds it equal to the Python tree): leaf hash sha256(0x00 + leaf), inner hash sha256(0x01 + left + right), split at
// the largest power of two below the size. A proof is the sibling hashes from the leaf up.
const enc = new TextEncoder();

const sha = async bytes => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
export const toHex = b => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
export function fromHex(h) {
  if (!/^([0-9a-f]{2})*$/i.test(h)) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

export async function leafHash(leaf) {
  const raw = typeof leaf === "string" ? enc.encode(leaf) : leaf;
  const b = new Uint8Array(raw.length + 1); b[0] = 0; b.set(raw, 1);
  return sha(b);
}
export async function innerHash(left, right) {
  const b = new Uint8Array(65); b[0] = 1; b.set(left, 1); b.set(right, 33);
  return sha(b);
}
export function splitPoint(n) {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

// the aunts as a list of 64-char hex hashes, from one hex string (as Prove takes it) or a list
export function auntList(aunts) {
  if (Array.isArray(aunts)) return aunts.every(a => /^[0-9a-f]{64}$/i.test(a)) ? aunts.map(a => a.toLowerCase()) : null;
  const s = String(aunts || "").toLowerCase();
  if (s.length % 64 || !/^[0-9a-f]*$/.test(s)) return null;
  const out = [];
  for (let i = 0; i < s.length; i += 64) out.push(s.slice(i, i + 64));
  return out;
}
export const auntString = aunts => (Array.isArray(aunts) ? aunts.join("") : String(aunts || "")).toLowerCase();

// which side each sibling sits on, from the leaf up ("right": the sibling is the right half)
export function sides(index, total) {
  const down = [];
  let lo = 0, hi = total;
  while (hi - lo > 1) {
    const k = lo + splitPoint(hi - lo);
    if (index < k) { down.push("right"); hi = k; } else { down.push("left"); lo = k; }
  }
  return down.reverse();
}

// every hash on the way from the leaf to the root: {leaf, steps: [{side, sibling, hash}], root}
export async function walk(leaf, index, total, aunts) {
  const list = auntList(aunts);
  if (!list) throw new Error("The proof is not a list of 32-byte hashes.");
  if (!(index >= 0 && index < total)) throw new Error("The proof points outside the snapshot.");
  const way = sides(index, total);
  if (way.length !== list.length) throw new Error(`The proof has ${list.length} steps where this tree needs ${way.length}.`);
  let h = await leafHash(leaf);
  const first = toHex(h), steps = [];
  for (let i = 0; i < way.length; i++) {
    const sib = fromHex(list[i]);
    h = way[i] === "right" ? await innerHash(h, sib) : await innerHash(sib, h);
    steps.push({ side: way[i], sibling: list[i], hash: toHex(h) });
  }
  return { leaf: first, steps, root: toHex(h) };
}

// the whole tree over a list of leaves (strings or bytes), every inner hash kept, so any leaf's proof is a walk
// down from the root: {root (hex), total, proof(i) (the aunts from the leaf up, one hex string)}
export async function buildTree(leaves) {
  const n = leaves.length;
  if (!n) throw new Error("The file has no leaves.");
  const lh = await Promise.all(leaves.map(l => leafHash(l)));
  const inner = new Map(), key = (lo, hi) => lo * 4294967296 + hi;
  const node = async (lo, hi) => {
    if (hi - lo === 1) return lh[lo];
    const k = lo + splitPoint(hi - lo);
    const [a, b] = await Promise.all([node(lo, k), node(k, hi)]);
    const h = await innerHash(a, b);
    inner.set(key(lo, hi), h);
    return h;
  };
  const top = await node(0, n);
  const get = (lo, hi) => (hi - lo === 1 ? lh[lo] : inner.get(key(lo, hi)));
  return {
    root: toHex(top), total: n,
    proof(i) {
      if (!(i >= 0 && i < n)) throw new Error("No such leaf.");
      const aunts = [];
      let lo = 0, hi = n;
      while (hi - lo > 1) {
        const k = lo + splitPoint(hi - lo);
        if (i < k) { aunts.push(get(k, hi)); hi = k; } else { aunts.push(get(lo, k)); lo = k; }
      }
      return aunts.reverse().map(toHex).join("");
    },
  };
}

// the root over every leaf of a published leaves.txt (one leaf per line)
export async function rootOfText(text) {
  const lines = text.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (!lines.length) throw new Error("The file has no leaves.");
  const hashes = await Promise.all(lines.map(l => leafHash(l)));
  const node = async (lo, hi) => {
    if (hi - lo === 1) return hashes[lo];
    const k = lo + splitPoint(hi - lo);
    const [a, b] = await Promise.all([node(lo, k), node(k, hi)]);
    return innerHash(a, b);
  };
  return { root: toHex(await node(0, lines.length)), count: lines.length };
}

// The browser's Merkle code (web/js/merkle.js) against the Python tree (scorer/merkle.py) that builds the
// posted roots: the root, every proof the browser builds and every walk, at every index of every tree size from 1
// to 130 and of a few sizes around powers of two,
// the published leaves.txt of the newest local snapshot, and (on trees up to 64) proofs that must fail: another
// index, a missing or an extra aunt, a changed leaf, bad hex.
// Run: node tools/merkle-check.mjs [a snapshot folder]
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { walk, rootOfText, sides, auntList, auntString, buildTree } from "../web/js/merkle.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0, passed = 0;
const ok = (cond, what) => { if (cond) passed++; else { failed++; if (failed <= 20) console.error(`FAIL ${what}`); } };

// trees from the Python code, with UTF-8 in some leaves so both sides hash the same bytes
const SIZES = [...Array.from({ length: 130 }, (_, i) => i + 1), 255, 256, 257, 511, 513, 1000, 1023, 1025];
const py = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(repo, "scorer"))})
from merkle import Tree, root_from_proof
out = {}
for n in ${JSON.stringify(SIZES)}:
    leaves = [("v1;leaf %d of %d;" % (i, n) + ("\\u00e9t\\u00e9" if i % 7 == 3 else "")).encode() for i in range(n)]
    t = Tree(leaves)
    proofs = [b"".join(t.proof(i)).hex() for i in range(n)]
    # tm2's computeHashFromAunts for a proof one aunt short and one aunt long: both must fail
    short_ok = any(root_from_proof(leaves[i], i, n, t.proof(i)[:-1]) == t.root for i in range(n) if n > 1)
    long_ok = any(root_from_proof(leaves[i], i, n, t.proof(i) + [t.root]) == t.root for i in range(n))
    out[n] = {"leaves": [l.decode() for l in leaves], "root": t.root.hex(), "proofs": proofs, "short_ok": short_ok, "long_ok": long_ok}
json.dump(out, sys.stdout)
`;
const r = spawnSync("python3", ["-I", "-c", py], { encoding: "utf8", maxBuffer: 1 << 28 });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
const trees = JSON.parse(r.stdout);

for (const n of SIZES) {
  const t = trees[n];
  ok(!t.short_ok && !t.long_ok, `python accepts a proof with a wrong aunt count, size ${n}`);
  const text = t.leaves.join("\n") + "\n";
  ok((await rootOfText(text)).root === t.root, `rootOfText, size ${n}`);
  // the browser's own proofs (the site builds every proof it offers this way) equal the Python tree's
  const bt = await buildTree(t.leaves);
  ok(bt.root === t.root, `buildTree root, size ${n}`);
  for (let i = 0; i < n; i++) ok(bt.proof(i) === t.proofs[i], `buildTree proof ${i} of ${n}`);
  ok((await rootOfText(t.leaves.join("\n"))).root === t.root, `rootOfText without a final newline, size ${n}`);
  for (let i = 0; i < n; i++) {
    const aunts = t.proofs[i];
    ok(sides(i, n).length * 64 === aunts.length, `steps for index ${i} of ${n}`);
    const w = await walk(t.leaves[i], i, n, aunts);
    ok(w.root === t.root, `walk index ${i} of ${n}`);
    if (n > 64) continue;  // the variants below on the smaller trees keep the run short
    ok((await walk(t.leaves[i], i, n, aunts.toUpperCase())).root === t.root, `upper-case aunts, index ${i} of ${n}`);
    ok((await walk(t.leaves[i], i, n, auntList(aunts))).root === t.root, `aunts as a list, index ${i} of ${n}`);
    ok(auntString(auntList(aunts)) === aunts, `aunt list round trip, index ${i} of ${n}`);
    if (n > 1) {
      // the right leaf at another index, a changed leaf, a wrong size: never the root
      const j = (i + 1) % n;
      const other = await walk(t.leaves[i], j, n, aunts).then(x => x.root, () => "threw");
      ok(other !== t.root, `index ${j} instead of ${i} of ${n}`);
      ok((await walk(t.leaves[i] + "x", i, n, aunts)).root !== t.root, `changed leaf, index ${i} of ${n}`);
      ok(await walk(t.leaves[i], i, n, aunts.slice(64)).then(() => false, () => true), `one aunt short throws, index ${i} of ${n}`);
    }
    ok(await walk(t.leaves[i], i, n, aunts + t.root).then(() => false, () => true), `one aunt long throws, index ${i} of ${n}`);
  }
  ok(await walk(t.leaves[0], n, n, t.proofs[0]).then(() => false, () => true), `index past the end throws, size ${n}`);
  ok(await walk(t.leaves[0], -1, n, t.proofs[0]).then(() => false, () => true), `negative index throws, size ${n}`);
  ok(await walk(t.leaves[0], 0, n, t.proofs[0] + "0").then(() => false, () => true), `odd hex throws, size ${n}`);
  if (n > 1) ok(await walk(t.leaves[0], 0, n, "zz".repeat(32 * sides(0, n).length)).then(() => false, () => true), `non-hex aunts throw, size ${n}`);
}

// the newest local snapshot: the browser rebuilds the published root, and every 37th proof walks to it
let roots = (process.env.VERO_DATA || "data").split(":");
const dirs = (process.argv[2] ? [process.argv[2]] : roots.filter(existsSync)
  .flatMap(d => readdirSync(d).filter(h => /^\d+$/.test(h)).map(h => join(d, h))))
  .filter(d => existsSync(join(d, "leaves.txt")) && existsSync(join(d, "snapshot.json")))
  .sort((a, b) => +b.split("/").pop() - +a.split("/").pop());
if (dirs.length) {
  const dir = dirs[0], meta = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8"));
  const text = readFileSync(join(dir, "leaves.txt"), "utf8");
  const built = await rootOfText(text);
  ok(built.root === meta.root && built.count === meta.total, `rootOfText over ${dir}/leaves.txt`);
  const pyReal = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(repo, "scorer"))})
from merkle import Tree
leaves = open(${JSON.stringify(join(dir, "leaves.txt"))}, "rb").read().split(b"\\n")[:-1]
t = Tree(leaves)
idx = sorted(set(list(range(0, len(leaves), 37)) + [len(leaves) - 1]))
json.dump({"root": t.root.hex(), "proofs": {i: b"".join(t.proof(i)).hex() for i in idx}}, sys.stdout)
`;
  const rr = spawnSync("python3", ["-I", "-c", pyReal], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (rr.status !== 0) { console.error(rr.stderr); process.exit(1); }
  const real = JSON.parse(rr.stdout), lines = text.split("\n");
  ok(real.root === meta.root, `python root of ${dir}`);
  if (lines[lines.length - 1] === "") lines.pop();
  const bt = await buildTree(lines);
  ok(bt.root === meta.root, `buildTree over ${dir}/leaves.txt`);
  for (const [i, aunts] of Object.entries(real.proofs)) {
    ok((await walk(lines[+i], +i, meta.total, aunts)).root === meta.root, `snapshot proof ${i} of ${meta.total}`);
    ok(bt.proof(+i) === aunts, `buildTree proof ${i} of ${meta.total}`);
  }
  console.log(`snapshot ${meta.height}: ${fmtN(meta.total)} leaves, ${Object.keys(real.proofs).length} proofs walked`);
} else console.log("no local snapshot: skipped the published leaves");

function fmtN(n) { return n.toLocaleString("en-US"); }
console.log(`merkle: ${passed} passed, ${failed} failed (sizes 1 to 130 and ${SIZES.slice(130).join(", ")}, every index)`);
process.exit(failed ? 1 : 0);

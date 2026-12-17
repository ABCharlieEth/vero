// The published snapshot files (snapshots/latest.json, snapshots/<height>/leaves.txt and cohorts.json),
// read once per page load and scored here with the formula: every wallet's facts, both scores from facts
// alone, the spreads, percentiles, pass counts at any bar, and any wallet's Merkle proof.
import { config } from "./config.js";
import { parseLeaf, KEYS, basePerson, contribution } from "./formula.js";
import { buildTree } from "./merkle.js";
import { readCohorts } from "./cohorts.js";

export class DataError extends Error {}

async function getText(path, cache) {
  let r;
  try { r = await fetch(config.data + path, { cache, credentials: "omit" }); }
  catch { throw new DataError("The snapshot files could not be downloaded. Check your connection and try again."); }
  if (r.status === 404) throw new DataError("No snapshot is published here yet.");
  if (!r.ok) throw new DataError(`The snapshot files did not come (HTTP ${r.status}).`);
  return r.text();
}

let latestP = null, snapP = null, cohortsP = null;

// {height, root, total, time, format, leaves}, checked for shape
export function latest() {
  if (!latestP) latestP = getText("latest.json", "no-cache").then(t => {
    let j;
    try { j = JSON.parse(t); } catch { throw new DataError("latest.json is not JSON."); }
    const ok = j && Number.isSafeInteger(j.height) && j.height > 0 && /^[0-9a-f]{64}$/.test(j.root || "") &&
      Number.isSafeInteger(j.total) && j.total > 0 && j.format === "v1" && typeof j.leaves === "string" &&
      new RegExp(`^${j.height}/leaves\\.txt$`).test(j.leaves);
    if (!ok) throw new DataError("latest.json does not name a v1 snapshot.");
    const cohorts = typeof j.cohorts === "string" && new RegExp(`^${j.height}/cohorts\\.json$`).test(j.cohorts) ? j.cohorts : null;
    return { height: j.height, root: j.root, total: j.total, time: Number.isSafeInteger(j.time) ? j.time : 0, format: j.format, leaves: j.leaves, cohorts };
  }).catch(e => { latestP = null; throw e; });
  return latestP;
}

// the whole snapshot, parsed and scored (about 6,000 wallets: a few tens of milliseconds)
export function snapshot() {
  if (!snapP) snapP = (async () => {
    const meta = await latest();
    const text = await getText(meta.leaves, "default");
    return new Snapshot(meta, text);
  })().catch(e => { snapP = null; throw e; });
  return snapP;
}

// the simulator's cohort counts, when latest.json names a cohorts file for this snapshot; else null
export function cohorts() {
  if (!cohortsP) cohortsP = (async () => {
    const [meta, snap] = await Promise.all([latest(), snapshot()]);
    if (!meta.cohorts) return null;
    let raw;
    try { raw = JSON.parse(await getText(meta.cohorts, "default")); } catch { return null; }
    return readCohorts(raw, snap);
  })().catch(() => { cohortsP = null; return null; });
  return cohortsP;
}

class Snapshot {
  constructor(meta, text) {
    Object.assign(this, { height: meta.height, root: meta.root, time: meta.time, meta });
    const lines = text.split("\n");
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    if (lines.length !== meta.total) throw new DataError(`leaves.txt has ${lines.length} leaves where latest.json says ${meta.total}.`);
    const n = lines.length, K = KEYS.length;
    this.lines = lines; this.total = n;
    this.vals = new Uint32Array(n * K);
    this.person = new Uint8Array(n); this.contrib = new Uint8Array(n);
    this.byAddr = new Map();
    this.hist = { person: new Array(10).fill(0), contribution: new Array(10).fill(0) };
    this.counts = { twins: 0, genesis: 0, builders: 0, person50: 0 };
    const lowerP = new Uint32Array(102), lowerC = new Uint32Array(102);
    for (let i = 0; i < n; i++) {
      const p = parseLeaf(lines[i]);
      if (!p) throw new DataError(`Line ${i + 1} of leaves.txt is not a v1 leaf.`);
      if (this.byAddr.has(p.addr)) throw new DataError(`${p.addr} appears twice in leaves.txt.`);
      if (i && lines[i - 1] >= lines[i]) throw new DataError("leaves.txt is not sorted.");
      this.byAddr.set(p.addr, i);
      for (let k = 0; k < K; k++) this.vals[i * K + k] = p.facts[KEYS[k]];
      const ps = basePerson(p.facts), cs = contribution(p.facts);
      this.person[i] = ps; this.contrib[i] = cs;
      this.hist.person[Math.min(9, Math.floor(ps / 10))]++;
      this.hist.contribution[Math.min(9, Math.floor(cs / 10))]++;
      lowerP[ps + 1]++; lowerC[cs + 1]++;
      const f = p.facts;
      if (f.aa || f.av || f.ak) this.counts.twins++;
      if (f.gs) this.counts.genesis++;
      if (f.pk) this.counts.builders++;
      if (ps >= 50) this.counts.person50++;
    }
    for (let s = 1; s < 102; s++) { lowerP[s] += lowerP[s - 1]; lowerC[s] += lowerC[s - 1]; }
    this.lowerP = lowerP; this.lowerC = lowerC;
    this.treeP = null; this.grid = null;
  }
  index(addr) { return this.byAddr.has(addr) ? this.byAddr.get(addr) : -1; }
  factsAt(i) {
    const K = KEYS.length, f = {};
    for (let k = 0; k < K; k++) f[KEYS[k]] = this.vals[i * K + k];
    return f;
  }
  facts(addr) { const i = this.index(addr); return i < 0 ? null : this.factsAt(i); }
  // the share of this snapshot's wallets scoring strictly lower (facts alone), whole percent rounded down
  percentile(personScore, contributionScore) {
    const share = (lower, s) => Math.floor((100 * lower[Math.max(0, Math.min(100, s | 0))]) / this.total);
    return { person: share(this.lowerP, personScore), contribution: share(this.lowerC, contributionScore) };
  }
  // the tree, built once; it must rebuild the root latest.json names, or no proof from it is offered
  tree() {
    if (!this.treeP) this.treeP = buildTree(this.lines).then(t => {
      if (t.root !== this.root) throw new DataError("The published leaves do not rebuild the published root.");
      return t;
    }).catch(e => { this.treeP = null; throw e; });
    return this.treeP;
  }
  // {leaf, index, total, aunts, root, height}: the arguments for Prove, Check or VoteWithProof
  async proof(addr) {
    const i = this.index(addr);
    if (i < 0) return null;
    const t = await this.tree();
    return { leaf: this.lines[i], index: i, total: this.total, aunts: t.proof(i), root: this.root, height: this.height };
  }
  // how many wallets reach both bars, from facts alone (no usernames or vouches)
  pass(minPerson, minContribution) {
    if (!this.grid) {
      const g = new Uint32Array(102 * 102);
      for (let i = 0; i < this.total; i++) g[this.person[i] * 102 + this.contrib[i]]++;
      for (let p = 100; p >= 0; p--) {
        let acc = 0;
        for (let c = 100; c >= 0; c--) { acc += g[p * 102 + c]; g[p * 102 + c] = acc + g[(p + 1) * 102 + c]; }
      }
      this.grid = g;
    }
    const p = Math.max(0, Math.min(101, minPerson | 0)), c = Math.max(0, Math.min(101, minContribution | 0));
    return this.grid[p * 102 + c];
  }
}

// Reads from the chain, straight from this browser to the public RPC (JSON-RPC abci_query, vm/qeval): the oracle's
// Status() and Wallet(), Latest(), Check(), and the poll's Count(), Results() and VoteOf(). No answer is
// trusted: each one is parsed by shape, checked field by field, and shown as text only.
import { config } from "./config.js";

export class ChainError extends Error {
  // kind: down (the RPC did not answer), missing (no such package on this chain yet), parked (the package waits for
  // the chain's approval), refused (the realm or the node refused this one read)
  constructor(message, kind = "down") { super(message); this.kind = kind; }
  get calm() { return this.kind === "missing" || this.kind === "parked"; }
}

// the on-chain part of a page in plain words, when it cannot be read: calm while the realm is on its way
export function chainNote(e, what = "Vero's realm") {
  const k = e?.kind;
  if (k === "missing") return `${what} is not on ${config.chainId} yet. It is on its way: everything from the snapshot works now, and the on-chain parts appear once it is live.`;
  if (k === "parked") return `${what} is on ${config.chainId} and waits for the chain's approval, which usually takes minutes and sometimes days. Everything from the snapshot works now.`;
  if (k === "refused") return `${config.chainId} did not answer this read just now. Everything from the snapshot works.`;
  return `${config.chainId} could not be reached just now. Everything from the snapshot works; the on-chain parts come back once the RPC answers again.`;
}

const TIMEOUT = 8000, SLOTS = 4, TTL = 6000;
let running = 0;
const queue = [];
const cache = new Map();  // expr -> {at, p}
let downUntil = 0;

const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
function unb64(s) {
  const bin = atob(s || "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function slot() {
  if (running < SLOTS) { running++; return; }
  await new Promise(r => queue.push(r));
  running++;
}
function release() { running--; const next = queue.shift(); if (next) next(); }

async function query(path, data) {
  if (Date.now() < downUntil) throw new ChainError("No reply from the chain's RPC a moment ago.");
  await slot();
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    let r;
    try {
      r = await fetch(config.rpc, {
        method: "POST", signal: ctl.signal, credentials: "omit", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path, data: b64(data) } }),
      });
    } catch {
      downUntil = Date.now() + 3000;
      throw new ChainError("No reply from the chain's RPC; it may be busy. Retry shortly.");
    }
    if (!r.ok) { downUntil = Date.now() + 3000; throw new ChainError(`The chain's RPC answered HTTP ${r.status}.`); }
    let j;
    try { j = await r.json(); } catch { throw new ChainError("The chain's RPC answered something that is not JSON."); }
    const res = j?.result?.response?.ResponseBase;
    if (!res) throw new ChainError(j?.error?.message ? "The chain's RPC refused the read." : "The chain's RPC answered in an unknown shape.");
    if (res.Error) {
      const log = String(res.Log || "") + " " + JSON.stringify(res.Error);
      if (/InvalidPkgPath|package not found/i.test(log)) throw new ChainError("The realm is not on this chain yet.", "missing");
      throw new ChainError(log.match(/panic: ([^\n]{1,160})/)?.[1] || "The realm refused the read.", "refused");
    }
    return unb64(res.Data);
  } finally { clearTimeout(t); release(); }
}

// what the chain holds at a package path: live, inert (parked until an approver enables it) or absent. Every other
// read answers "package not found" for a parked package, the same as for a path nobody used (vm/qpkgmeta_json).
const metas = new Map();
export function packageState(pkg) {
  const hit = metas.get(pkg);
  if (hit && Date.now() - hit.at < 30000) return hit.p;
  const p = query("vm/qpkgmeta_json", pkg).then(t => {
    let j;
    try { j = JSON.parse(t); } catch { throw new ChainError("The chain answered in an unknown shape.", "refused"); }
    return { status: ["live", "inert", "absent"].includes(j?.status) ? j.status : "unknown", reason: typeof j?.reason === "string" ? j.reason.slice(0, 200) : "" };
  });
  metas.set(pkg, { at: Date.now(), p });
  p.catch(() => metas.delete(pkg));
  return p;
}

// one qeval, cached a few seconds unless fresh. A realm the chain does not serve is told apart: not there at all
// (missing), or parked until the chain's approvers enable it (parked)
export function qeval(pkg, expr, { fresh = false } = {}) {
  const k = `${pkg}.${expr}`, hit = cache.get(k);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.p;
  const p = query("vm/qeval", k).then(parseValues, async e => {
    if (e.kind === "missing") {
      const st = await packageState(pkg).catch(() => null);
      if (st?.status === "inert") { const pe = new ChainError("The realm waits for the chain's approval.", "parked"); pe.reason = st.reason; throw pe; }
    }
    throw e;
  });
  cache.set(k, { at: Date.now(), p });
  p.catch(() => { if (cache.get(k)?.p === p) cache.delete(k); });
  return p;
}
export function forget() { cache.clear(); downUntil = 0; }

// Values as qeval prints them, one per line: ("text" string), (5 int), (true bool), ("g1.." .uverse.address),
// ( .uverse.address), (nil *T), (slice[(1 int),(2 int)] []int)
export function parseValues(s) {
  let i = 0;
  const out = [];
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const fail = () => { throw new ChainError("The chain answered in an unknown shape.", "refused"); };
  function str() {  // a Go-quoted string: JSON's escapes plus \x, \a, \v and \U
    const start = i; i++;
    let raw = "";
    while (i < s.length && s[i] !== '"') {
      if (s[i] === "\\") {
        const c = s[i + 1];
        if (c === "x") { raw += "\\u00" + s.substr(i + 2, 2); i += 4; continue; }
        if (c === "a") { raw += "\\u0007"; i += 2; continue; }
        if (c === "v") { raw += "\\u000b"; i += 2; continue; }
        if (c === "U") {
          const hex = s.substr(i + 2, 8), cp = parseInt(hex, 16);
          if (!/^[0-9a-fA-F]{8}$/.test(hex) || cp > 0x10ffff) fail();
          raw += JSON.stringify(String.fromCodePoint(cp)).slice(1, -1); i += 10; continue;
        }
        raw += s.substr(i, 2); i += 2; continue;
      }
      raw += s[i++];
    }
    if (s[i] !== '"') fail();
    i++;
    try { return JSON.parse(`"${raw}"`); } catch { i = start; fail(); }
  }
  function value() {
    ws();
    if (s[i] === '"') return str();
    if (s.startsWith("slice[", i)) {
      i += 6;
      const list = [];
      ws();
      while (s[i] !== "]") { list.push(typed()); ws(); if (s[i] === ",") i++; ws(); if (i >= s.length) fail(); }
      i++;
      return list;
    }
    const m = /^(nil|true|false|-?\d+(?:\.\d+)?)/.exec(s.slice(i, i + 40));
    if (!m) return "";  // an empty address prints as ( .uverse.address)
    i += m[1].length;
    return m[1] === "nil" ? null : m[1] === "true" ? true : m[1] === "false" ? false : Number(m[1]);
  }
  function typed() {
    ws();
    if (s[i] !== "(") fail();
    i++;
    const v = value();
    let depth = 0;  // skip the type, up to the closing parenthesis
    while (i < s.length && !(s[i] === ")" && depth === 0)) { if (s[i] === "(") depth++; if (s[i] === ")") depth--; i++; }
    if (s[i] !== ")") fail();
    i++;
    return v;
  }
  ws();
  while (i < s.length) { out.push(typed()); ws(); }
  return out;
}

// Shapes: everything checked before a page sees it
const ADDR = /^g1[02-9ac-hj-np-z]{38}$/;
const isAddr = a => typeof a === "string" && ADDR.test(a);
const int = (n, lo = 0, hi = 1e15) => (Number.isSafeInteger(n) && n >= lo && n <= hi ? n : null);
const hex64 = h => (typeof h === "string" && /^[0-9a-f]{64}$/.test(h) ? h : null);
// a username shows only when it is a plain name; a label only within the realm's own rule
const plainName = s => (typeof s === "string" && /^[a-z0-9_-]{1,64}$/i.test(s) ? s : "");
const plainLabel = s => (typeof s === "string" && /^[A-Za-z0-9 ._-]{0,48}$/.test(s) ? s : "");

function json(s) {
  let j;
  if (typeof s === "string") { try { j = JSON.parse(s); } catch { j = null; } }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new ChainError("The realm answered in an unknown shape.", "refused");
  return j;
}

export async function status(opts) {
  const [s] = await qeval(config.realm, "Status()", opts);
  const j = json(s);
  return {
    formula: typeof j.formula === "string" && /^\d{1,4}$/.test(j.formula) ? j.formula : "?",
    admin: isAddr(j.admin) ? j.admin : "",
    attesters: int(j.attesters) ?? 0,
    proven: int(j.proven) ?? 0,
    roots: (Array.isArray(j.roots) ? j.roots.slice(0, 2) : []).filter(r => r && typeof r === "object").map(r => ({
      root: hex64(r.root), total: int(r.total, 1), height: int(r.height, 1), posted_at: int(r.posted_at),
      inputs: typeof r.inputs === "string" && /^[\x21-\x7e]{1,200}$/.test(r.inputs) ? r.inputs : "",
    })).filter(r => r.root && r.total && r.height),
  };
}

export async function walletOf(addr, opts) {
  if (!isAddr(addr)) throw new ChainError("Not a g1 address.", "refused");
  const [s] = await qeval(config.realm, `Wallet("${addr}")`, opts);
  const j = json(s);
  if (j.address !== addr) throw new ChainError("The realm answered for another wallet.", "refused");
  let facts = null;
  if (j.facts && typeof j.facts === "object") {
    facts = {};
    for (const [k, v] of Object.entries(j.facts)) if (/^[a-z]{2}$/.test(k) && int(v) != null) facts[k] = v;
  }
  const link = a => (a && typeof a === "object" ? a : null);
  const ag = link(j.agent);
  return {
    address: addr,
    proven: j.proven === true && !!facts,
    facts: j.proven === true ? facts : null,
    root: hex64(j.root) || "",
    height: int(j.height) ?? 0,
    person: int(j.person, 0, 100) ?? 0,
    contribution: int(j.contribution, 0, 100) ?? 0,
    base_person: int(j.base_person, 0, 100) ?? 0,
    username: plainName(j.username),
    named: typeof j.username === "string" && j.username.length > 0,  // a name the page does not show still counts
    agent: ag && isAddr(ag.owner) ? { owner: ag.owner, label: plainLabel(ag.label), accepted: ag.accepted === true } : null,
    agents: (Array.isArray(j.agents) ? j.agents.slice(0, 16) : []).filter(a => link(a) && isAddr(a.agent))
      .map(a => ({ agent: a.agent, label: plainLabel(a.label), accepted: a.accepted === true })),
    vouches_in: (Array.isArray(j.vouches_in) ? j.vouches_in.slice(0, 8) : []).filter(v => link(v) && isAddr(v.from))
      .map(v => ({ from: v.from, counts: v.counts === true })),
    vouches_out: (Array.isArray(j.vouches_out) ? j.vouches_out.slice(0, 3) : []).filter(isAddr),
    vouch_points: int(j.vouch_points, 0, 15) ?? 0,
  };
}

// the realm's own Check of a proof: {wallet, person, contribution, ok}
export async function check(proof, opts) {
  const q = s => JSON.stringify(s);
  if (!/^[\x20-\x7e]{1,512}$/.test(proof.leaf) || /["\\]/.test(proof.leaf) || !/^[0-9a-f]*$/.test(proof.aunts)) throw new ChainError("Not a proof.", "refused");
  const [wallet, person, contribution, ok] = await qeval(config.realm, `Check(${q(proof.leaf)}, ${proof.index | 0}, ${q(proof.aunts)})`, opts);
  return { wallet: isAddr(wallet) ? wallet : "", person: int(person, 0, 100) ?? 0, contribution: int(contribution, 0, 100) ?? 0, ok: ok === true };
}

// when each vouch place a voucher took back frees again (Unix seconds, still waiting only, at most 3): a place
// taken back keeps for 30 days. A realm without the read answers [] (nothing waits).
export async function vouchWaits(addr, opts) {
  if (!isAddr(addr)) return [];
  try {
    const [l] = await qeval(config.realm, `VouchWaits("${addr}")`, opts);
    return (Array.isArray(l) ? l : []).filter(n => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b).slice(0, 3);
  } catch (e) {
    if (e.kind === "refused") return [];
    throw e;
  }
}

export async function isAttester(addr, opts) {
  if (!isAddr(addr)) return false;
  const [v] = await qeval(config.realm, `IsAttester("${addr}")`, opts);
  return v === true;
}

// The poll example
const pollText = s => (typeof s === "string" && /^[A-Za-z0-9 .,?!'-]{1,140}$/.test(s) ? s : "(text not shown)");

export async function pollCount(opts) {
  const [n] = await qeval(config.poll, "Count()", opts);
  return int(n, 0, 1000) ?? 0;
}
export async function pollResults(id, opts) {
  const [question, options, votes, bar] = await qeval(config.poll, `Results(${id | 0})`, opts);
  const opt = Array.isArray(options) ? options.slice(0, 5).map(pollText) : [];
  return {
    id, question: pollText(question), options: opt,
    votes: opt.map((_, i) => int(Array.isArray(votes) ? votes[i] : null) ?? 0),
    bar: int(bar, 1, 100) ?? 100,
  };
}
export async function voteOf(id, addr, opts) {
  if (!isAddr(addr)) return 0;
  const [n] = await qeval(config.poll, `VoteOf(${id | 0}, "${addr}")`, opts);
  return int(n, 0, 5) ?? 0;
}

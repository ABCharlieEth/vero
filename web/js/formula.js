// Vero's formula, version 1, in the browser: the same weights as realm/oracle/score.gno and scorer/score.py.
// tools/formula-check.mjs holds these functions equal to score.py on the fixture the Gno tests use and on
// random fact sets. The realm stays the authority for what is on chain; this file scores the published leaves
// (percentiles, the simulator) and shows where every point comes from.

import { isG1 } from "./bech32.js";

export const VERSION = "1";
export const KEYS = ["gs", "gd", "gr", "ag", "hg", "aa", "av", "ak", "pk", "im", "us", "gv", "va"];
export const FLAGS = new Set(["gs", "ag", "hg", "gv", "va"]);
export const NAME_POINTS = 10, VOUCH_WORTH = 5, MAX_VOUCH_POINTS = 15, MIN_VOUCHER_BASE = 50;
export const MAX_VOUCHES_OUT = 3, MAX_VOUCHERS = 8, MAX_AGENTS = 16, MAX_LABEL = 48;
const MAX_COUNT = 1e9;

const v = (f, k) => (f && Number.isFinite(f[k]) ? f[k] : 0);
const atMost = (n, cap) => (n > cap ? cap : n);
const div = (n, d) => Math.floor(n / d);

export function factsPoints(f) {
  return 12 * v(f, "gs") + 10 * v(f, "ag") + 8 * v(f, "hg") +
    atMost(v(f, "gd"), 10) * 2 + atMost(v(f, "gr"), 5) * 3 +
    atMost(div(v(f, "aa"), 30), 10) + atMost(v(f, "av"), 5) * 2 + atMost(div(v(f, "ak"), 30), 5);
}
// the base person score: facts and username, no vouches (what a voucher needs 50 of)
export const basePerson = (f, named = false) => atMost(factsPoints(f) + (named ? NAME_POINTS : 0), 100);
// person(f, named, vouches): vouches is how many vouchers count now, each 5, at most 15
export function person(f, named = false, vouches = 0) {
  return atMost(basePerson(f, named) + atMost(Math.max(vouches, 0) * VOUCH_WORTH, MAX_VOUCH_POINTS), 100);
}
export const usersPoints = us => (us >= 100 ? 15 : us >= 25 ? 10 : us >= 5 ? 5 : 0);
export function contribution(f) {
  return atMost(atMost(v(f, "pk"), 3) * 5 + atMost(v(f, "im"), 3) * 10 + usersPoints(v(f, "us")) +
    25 * v(f, "gv") + 15 * v(f, "va"), 100);
}

// a leaf line "v1;g1...;gs=1;gd=4;..." as {addr, facts}, or null when it is not a v1 leaf the realm would take:
// like the realm's parseLeaf, the address in small letters with a valid bech32 checksum, each count written the one
// way the scorer writes it (no sign, no leading zero)
export function parseLeaf(line) {
  if (typeof line !== "string" || line.length > 512) return null;
  const parts = line.split(";");
  if (parts.length !== 2 + KEYS.length || parts[0] !== "v1" || !isG1(parts[1])) return null;
  const facts = {};
  for (let i = 0; i < KEYS.length; i++) {
    const kv = parts[2 + i], k = KEYS[i];
    if (!kv.startsWith(k + "=") || !/^(0|[1-9]\d{0,9})$/.test(kv.slice(k.length + 1))) return null;
    const n = +kv.slice(k.length + 1);
    if (n > MAX_COUNT || (FLAGS.has(k) && n > 1)) return null;
    facts[k] = n;
  }
  return { addr: parts[1], facts };
}

// The formula as a table: parts, rules, what each fact means and how it earns

const flag = points => ({ kind: "flag", points, max: points });
const each = (per, cap, by = 1) => ({ kind: "each", per, cap, by, max: per * cap });
const tiers = (...steps) => ({ kind: "tiers", steps, max: Math.max(...steps.map(s => s[1])) });

// key, short label, the rule in words, its counting, the chain it comes from, what it means
export const RULES = {
  gs: { label: "gno.land genesis airdrop", rule: "12 points", calc: flag(12), src: "gno.land",
    means: "The address had a balance in gnoland-1's genesis: an airdrop wallet from long before the chain started." },
  gd: { label: "Days active on gno.land", rule: "2 points a day, up to 10 days", calc: each(2, 10), src: "gno.land",
    means: "Distinct days with a successful gnoland-1 transaction. Days count, never the number of calls." },
  gr: { label: "Realms used on gno.land", rule: "3 points a realm, up to 5", calc: each(3, 5), src: "gno.land",
    means: "Distinct realms it called successfully: breadth of real use." },
  ag: { label: "AtomOne genesis airdrop, same key", rule: "10 points", calc: flag(10), src: "AtomOne",
    means: "Its atone1 twin, the same key, was in AtomOne's genesis airdrop." },
  hg: { label: "Cosmos Hub 2021 genesis, same key", rule: "8 points", calc: flag(8), src: "Cosmos Hub",
    means: "Its cosmos1 twin held a balance in the Cosmos Hub's 2021 genesis." },
  aa: { label: "Age on AtomOne", rule: "1 point per 30 days, up to 10", calc: each(1, 10, 30), src: "AtomOne",
    means: "Days since the first AtomOne transaction its twin signed. Receiving a transfer does not count." },
  av: { label: "AtomOne proposals voted on", rule: "2 points a proposal, up to 5", calc: each(2, 5), src: "AtomOne",
    means: "Distinct AtomOne governance proposals its twin voted on." },
  ak: { label: "Days with ATONE staked", rule: "1 point per 30 days, up to 5", calc: each(1, 5, 30), src: "AtomOne",
    means: "Days from the twin's first delegation to the snapshot, or to its last undelegation." },
  username: { label: "Username", rule: "10 points, read live", calc: flag(10), src: "gno.land", live: true,
    means: "A name registered for this wallet in r/sys/users, read on chain at every check." },
  vouches: { label: "Vouches that count", rule: "5 points a voucher, up to 3", calc: each(5, 3), src: "Vero", live: true,
    means: "Each voucher whose own base person score is 50 or more, and who is not an agent, adds 5." },
  pk: { label: "Packages deployed", rule: "5 points a package, up to 3", calc: each(5, 3), src: "gno.land",
    means: "Distinct packages and realms it deployed on gnoland-1 that the chain enabled: a deploy parked and never approved does not count." },
  im: { label: "Namespaces importing them", rule: "10 points a namespace, up to 3", calc: each(10, 3), src: "gno.land",
    means: "Other namespaces whose packages import its packages: code others build on." },
  us: { label: "Wallets using its realms", rule: "5 at 5 wallets, 10 at 25, 15 at 100", calc: tiers([5, 5], [25, 10], [100, 15]), src: "gno.land",
    means: "Distinct other wallets that called its realms successfully." },
  gv: { label: "GovDAO member", rule: "25 points", calc: flag(25), src: "gno.land",
    means: "A member of gno.land's GovDAO when the snapshot was built." },
  va: { label: "Validator operator", rule: "15 points", calc: flag(15), src: "gno.land",
    means: "Operates a validator in gnoland-1's active set (its valopers profile names the signer)." },
};

export const PERSON = [
  { id: "roots", label: "Old roots", keys: ["gs", "ag", "hg"], note: "The same key in airdrops from years ago." },
  { id: "gno", label: "Life on gno.land", keys: ["gd", "gr"], note: "Days and breadth, never raw call counts." },
  { id: "atomone", label: "Life on AtomOne", keys: ["aa", "av", "ak"], note: "Age, votes and stake held with the same key." },
  { id: "name", label: "Username", keys: ["username"], note: "Read live from r/sys/users." },
  { id: "vouches", label: "Vouches", keys: ["vouches"], note: "People who score well, putting their name behind it." },
];
export const CONTRIBUTION = [
  { id: "builder", label: "Builder", keys: ["pk", "im", "us"], note: "Code deployed, imported and used." },
  { id: "network", label: "Governance and network", keys: ["gv", "va"], note: "GovDAO and the validator set." },
];
for (const side of [PERSON, CONTRIBUTION]) for (const p of side) p.max = p.keys.reduce((s, k) => s + RULES[k].calc.max, 0);

export function rulePoints(key, value) {
  const c = RULES[key].calc;
  if (value == null) return 0;
  if (c.kind === "flag") return value ? c.points : 0;
  if (c.kind === "each") return atMost(div(+value, c.by), c.cap) * c.per;
  let got = 0;
  for (const [at, p] of c.steps) if (value >= at) got = p;
  return got;
}

// every part with its items and points. live: {username: "" or a name, vouchPoints: n, agent: bool}, or null
// when the chain could not be read (the live parts are then unknown and count 0)
export function parts(facts, live) {
  const value = k => (k === "username" ? (live ? !!live.username : null) : k === "vouches" ? (live ? live.vouchPoints / VOUCH_WORTH : null) : v(facts, k));
  const side = list => list.map(p => {
    const items = p.keys.map(k => {
      const val = value(k);
      let pts = k === "vouches" ? (live ? atMost(live.vouchPoints | 0, MAX_VOUCH_POINTS) : 0) : rulePoints(k, val);
      return { key: k, value: val, points: pts, max: RULES[k].calc.max };
    });
    return { ...p, items, points: items.reduce((s, i) => s + i.points, 0) };
  });
  return { person: side(PERSON), contribution: side(CONTRIBUTION) };
}

// the fact in plain words, with its value
export function factWords(key, val) {
  if (val == null) return "Not known right now";
  const n = Number(val), days = d => `${d.toLocaleString("en-US")} day${d === 1 ? "" : "s"}`;
  switch (key) {
    case "gs": return n ? "In gno.land's genesis airdrop" : "Not in gno.land's genesis airdrop";
    case "ag": return n ? "Same key in AtomOne's genesis airdrop" : "Not in AtomOne's genesis airdrop";
    case "hg": return n ? "Same key in the Cosmos Hub's 2021 genesis" : "Not in the Cosmos Hub's 2021 genesis";
    case "gd": return `Active on ${days(n)}`;
    case "gr": return `Called ${n.toLocaleString("en-US")} realm${n === 1 ? "" : "s"}`;
    case "aa": return n ? `First AtomOne transaction ${days(n)} before the snapshot` : "No AtomOne transaction signed by the same key";
    case "av": return `Voted on ${n.toLocaleString("en-US")} AtomOne proposal${n === 1 ? "" : "s"}`;
    case "ak": return n ? `ATONE staked for ${days(n)}` : "No ATONE staked";
    case "username": return val ? "A username is registered" : "No username";
    case "vouches": return `${n} voucher${n === 1 ? "" : "s"} counting`;
    case "pk": return `${n.toLocaleString("en-US")} package${n === 1 ? "" : "s"} deployed and enabled`;
    case "im": return `${n.toLocaleString("en-US")} other namespace${n === 1 ? " imports" : "s import"} them`;
    case "us": return `${n.toLocaleString("en-US")} wallet${n === 1 ? " uses" : "s use"} its realms`;
    case "gv": return n ? "A GovDAO member" : "Not a GovDAO member";
    case "va": return n ? "Operates a gno.land validator" : "Does not operate a validator";
  }
  return String(val);
}

const more = (n, one, many) => `${n} more ${n === 1 ? one : many}`;

// how to raise one fact's points, or null when it is at its cap. when: live (counts at once), next (at the next
// snapshot) or time (only days passing help; days says how many until the cap). atone: the twin address.
export function raiseHint(key, val, { atone = "the same key on AtomOne", agent = false } = {}) {
  const c = RULES[key].calc, got = rulePoints(key, val);
  if (got >= c.max) return null;
  const left = c.kind === "each" ? Math.max(0, c.cap * c.by - Math.floor(+val || 0)) : 0;
  if (agent && RULES[key].live) return null;
  switch (key) {
    case "username": return { when: "live", text: "Register a name for this wallet with Register on gno.land/r/sys/namereg/v0. It counts as long as the name points here." };
    case "vouches": return { when: "live", text: "Ask people whose base person score is 50 or more to vouch for this wallet. Each adds 5, up to 15." };
    case "gd": return { when: "next", text: `Make a transaction on gno.land on ${more(left, "day", "different days")}.` };
    case "gr": return { when: "next", text: `Call ${more(left, "realm", "different realms")} on gno.land.` };
    case "av": return { when: "next", text: `Vote on ${more(left, "AtomOne proposal", "AtomOne proposals")} from ${atone}.` };
    case "ak": return { when: "time", days: left, text: `Keep ATONE staked from ${atone}: a point for every 30 days, ${left} days to go.` };
    case "aa": return { when: "time", days: left, text: val ? `Keep the key on AtomOne: a point for every 30 days since its first transaction, ${left} days to go.` : `Sign a first AtomOne transaction from ${atone}. Every 30 days after it adds a point.` };
    case "pk": return { when: "next", text: `Deploy ${more(left, "package or realm", "packages or realms")} on gno.land. Each counts once the chain enables it.` };
    case "im": return { when: "next", text: `Write packages that ${more(left, "other namespace imports", "other namespaces import")}.` };
    case "us": { const nx = c.steps.find(([at]) => (+val || 0) < at); return { when: "next", text: `Get ${nx[0]} distinct wallets using your realms for ${nx[1]} points (${fmtN(val)} now).` }; }
    case "gv": return { when: "next", text: "GovDAO members get 25 points. Members join through GovDAO proposals." };
    case "va": return { when: "next", text: "Run a validator in gno.land's active set, with a valopers profile naming its signer." };
    case "gs": case "ag": case "hg": return null;  // a genesis cannot be joined later
  }
  return null;
}
const fmtN = n => Number(n || 0).toLocaleString("en-US");

// the vouch rules, in the order the realm checks them: what stands in the way of `me` vouching for `target`
// (both Wallet() objects from the chain), or [] when nothing does
export function vouchBlockers(me, target, waits = []) {
  const out = [];
  const isAgent = w => !!(w?.agent && w.agent.accepted);
  if (!me || !target) return ["The chain could not be read."];
  if (me.address === target.address) out.push("A wallet cannot vouch for itself.");
  if (isAgent(me)) out.push("Your wallet is an agent: agents cannot vouch.");
  if (isAgent(target)) out.push("This wallet is an agent: agents cannot be vouched for.");
  if (!me.proven) out.push("Your facts are not on chain yet: bring them on chain first.");
  if (me.base_person < MIN_VOUCHER_BASE) out.push(`Your base person score is ${me.base_person}; 50 is needed.`);
  const active = (me.vouches_out || []).length;
  if ((me.vouches_out || []).includes(target.address)) out.push("You already vouch for this wallet.");
  else if (active >= MAX_VOUCHES_OUT) out.push("You already vouch for 3 wallets: take one back first.");
  else if (active + waits.length >= MAX_VOUCHES_OUT) out.push("A vouch taken back keeps its place for 30 days: no place is free yet.");
  const vin = target.vouches_in || [];
  if (vin.length >= MAX_VOUCHERS && vin.every(x => x.counts)) out.push("This wallet already has 8 vouchers that count.");
  return out;
}

export const LABEL_OK = /^[A-Za-z0-9 ._-]{0,48}$/;
// poll text, as the poll realm takes it
export const POLL_TEXT = /^[A-Za-z0-9 .,?!'-]+$/;

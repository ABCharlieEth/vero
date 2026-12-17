// The browser's formula (web/js/formula.js) against scorer/score.py, which the realm's Gno tests are pinned to
// through scorer/fixture.py: every fixture wallet of both snapshots and every username and vouch case the realm
// tests rebuild, then 3,000 random fact sets (edges and caps included). For each: the person score with and
// without a username and 0 to 4 vouchers, the base score, the contribution score, the parts table adding up to
// the same scores, and the leaf parser reading the scorer's own encoding. Run: node tools/formula-check.mjs
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as F from "../web/js/formula.js";
import { isG1, decode } from "../web/js/bech32.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const py = `
import json, random, sys
sys.path.insert(0, ${JSON.stringify(join(repo, "scorer"))})
import fixture, score, leaf
rnd = random.Random(7)
def rand_facts():
    f = {}
    for k in leaf.KEYS:
        if k in leaf.FLAGS:
            f[k] = rnd.randint(0, 1)
        else:
            f[k] = rnd.choice([0, 1, 2, 4, 5, 9, 10, 11, 24, 25, 29, 30, 31, 59, 60, 99, 100, 149, 150, 151, 299, 300, 301, 1000, 10**9, rnd.randint(0, 2000)])
    return f
sets = [("fixture " + n, f) for n, f in fixture.WALLETS.items()] + [("fixture2 " + n, f) for n, f in fixture.WALLETS2.items()]
sets += [("empty", {}), ("all max", {k: (1 if k in leaf.FLAGS else 10**9) for k in leaf.KEYS})]
sets += [("random %d" % i, rand_facts()) for i in range(3000)]
out = []
for name, f in sets:
    full = {k: f.get(k, 0) for k in leaf.KEYS}
    addr = fixture.test_address("w%d" % (len(out) % 1000))
    out.append({"name": name, "facts": full, "leaf": leaf.encode(addr, full).decode(), "addr": addr,
                "contribution": score.contribution(full),
                "person": {"%d,%d" % (named, v): score.person(full, named=bool(named), vouches=v) for named in (0, 1) for v in range(5)}})
cases = [{"name": n, "named": named, "vouches": v, "person": score.person(fixture.WALLETS.get(n, {}), named=named, vouches=v)} for n, named, v in fixture.CASES]
json.dump({"sets": out, "cases": cases, "wallets": fixture.WALLETS, "consts": [score.NAME_POINTS, score.VOUCH_WORTH, score.MAX_VOUCH_POINTS, score.MIN_VOUCHER_BASE], "keys": leaf.KEYS}, sys.stdout)
`;
const r = spawnSync("python3", ["-I", "-c", py], { encoding: "utf8", maxBuffer: 1 << 28 });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
const data = JSON.parse(r.stdout);
let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) passed++; else { failed++; if (failed <= 20) console.error(`FAIL ${what}`); } };

ok(JSON.stringify(data.keys) === JSON.stringify(F.KEYS), "the leaf keys and their order");
ok(JSON.stringify(data.consts) === JSON.stringify([F.NAME_POINTS, F.VOUCH_WORTH, F.MAX_VOUCH_POINTS, F.MIN_VOUCHER_BASE]), "username, vouch and voucher constants");
for (const s of data.sets) {
  ok(F.contribution(s.facts) === s.contribution, `contribution of ${s.name}`);
  for (const [k, want] of Object.entries(s.person)) {
    const [named, vouches] = k.split(",").map(Number);
    ok(F.person(s.facts, !!named, vouches) === want, `person of ${s.name} named ${named} vouches ${vouches}: ${F.person(s.facts, !!named, vouches)} != ${want}`);
    // the parts the wallet page draws add up to the same score (vouch points as the realm counts them)
    const p = F.parts(s.facts, { username: named ? "x" : "", vouchPoints: Math.min(15, 5 * vouches), agent: false });
    ok(Math.min(100, p.person.reduce((a, x) => a + x.points, 0)) === want, `person parts of ${s.name} named ${named} vouches ${vouches}`);
  }
  ok(F.basePerson(s.facts) === s.person["0,0"] && F.basePerson(s.facts, true) === s.person["1,0"], `base person of ${s.name}`);
  const pc = F.parts(s.facts, null);
  ok(Math.min(100, pc.contribution.reduce((a, x) => a + x.points, 0)) === s.contribution, `contribution parts of ${s.name}`);
  const parsed = F.parseLeaf(s.leaf);
  ok(parsed && parsed.addr === s.addr && JSON.stringify(parsed.facts) === JSON.stringify(s.facts), `parseLeaf of ${s.name}`);
}
for (const c of data.cases) ok(F.person(data.wallets[c.name] || {}, c.named, c.vouches) === c.person, `fixture case ${c.name} named ${c.named} vouches ${c.vouches}`);
// leaves the realm refuses are refused here too
const good = data.sets[0].leaf;
for (const [what, bad] of [["a flag of 2", good.replace(/;gs=\d/, ";gs=2")], ["a key out of order", good.replace(";gs=", ";gx=")], ["v2", good.replace(/^v1/, "v2")],
  ["a negative count", good.replace(/;gd=\d+/, ";gd=-1")], ["a count past 1e9", good.replace(/;gd=\d+/, ";gd=1000000001")], ["a missing key", good.replace(/;va=\d$/, "")],
  ["a bad address", good.replace(/;g1[a-z0-9]{38};/, ";g1notanaddress;")], ["too long", good + ";" + "x".repeat(600)],
  // the realm's plainCount and isCanonical: one spelling per count and per address
  ["a leading zero", good.replace(/;gd=(\d+)/, ";gd=0$1")], ["a plus sign", good.replace(/;gd=(\d+)/, ";gd=+$1")], ["a zero written 00", good.replace(/;gs=\d/, ";gs=00")],
  ["an address with a wrong checksum", good.replace(/;(g1[a-z0-9]{37})([a-z0-9]);/, (m, a, c) => `;${a}${c === "q" ? "p" : "q"};`)],
  ["an address in capitals", good.replace(/;(g1[a-z0-9]{38});/, (m, a) => `;${a.toUpperCase()};`)]]) {
  ok(F.parseLeaf(bad) === null, `parseLeaf refuses ${what}`);
}
// the parser's quick address check (isG1) agrees with the full bech32 decode, on every address and its near misses
const canonical = a => { const d = decode(a); return !!d && d.hrp === "g" && d.bytes.length === 20 && a.length === 40 && a === a.toLowerCase(); };
for (const a of new Set(data.sets.map(s => s.addr))) {
  for (const m of [a, a.slice(0, -1) + (a.at(-1) === "q" ? "p" : "q"), a.slice(0, 9) + (a[9] === "q" ? "p" : "q") + a.slice(10), a.toUpperCase(), a + "q", a.slice(0, -1)]) {
    ok(isG1(m) === canonical(m), `isG1 agrees with decode on ${m}`);
  }
}
console.log(`formula: ${passed} passed, ${failed} failed (${data.sets.length} fact sets, ${data.cases.length} fixture cases)`);
process.exit(failed ? 1 : 0);

// The site's two readers of outside data, without a browser: js/chain.js's parser of qeval answers (the way gno
// v1.9 prints values) and js/cohorts.js's reader of the published cohort file (format v2: counts per band, or a
// withheld cohort). Malformed input of any shape has to yield an error or null; a partly parsed value fails.
// Run: node tools/reader-check.mjs
globalThis.location = { hostname: "example.org" };  // config.js reads where the page is served from
globalThis.document = { querySelector: () => null };
const { parseValues } = await import("../web/js/chain.js");
const { readCohorts } = await import("../web/js/cohorts.js");

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) passed++; else { failed++; console.error(`FAIL ${what}`); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const throws = f => { try { f(); return false; } catch { return true; } };

// Qeval values
ok(same(parseValues('("abc" string)\n(5925 int)\n(2118800 int64)\n("http://x/leaves.txt" string)'), ["abc", 5925, 2118800, "http://x/leaves.txt"]), "Latest()");
ok(same(parseValues('("Lunch at noon?" string)\n(slice[("Yes" string),("No" string),("Later" string)] []string)\n(slice[(1 int),(0 int),(2 int)] []int)\n(50 int)'),
  ["Lunch at noon?", ["Yes", "No", "Later"], [1, 0, 2], 50]), "Results()");
ok(same(parseValues('("g1v9jx66twta047h6lta047h6lta047h6l8xuxz4" .uverse.address)\n(90 int)\n(0 int)\n(true bool)'), ["g1v9jx66twta047h6lta047h6lta047h6l8xuxz4", 90, 0, true]), "Check()");
ok(same(parseValues("( .uverse.address)\n(false bool)"), ["", false]), "an empty address");
ok(same(parseValues("(nil *oracle.Facts)"), [null]), "a nil pointer");
ok(same(parseValues("(slice[] []int)"), [[]]), "an empty slice");
const inner = JSON.stringify({ address: "g1x", username: "a<b", n: 1 });  // what Wallet() writes: ASCII, < escaped
const go = '("' + inner.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '" string)';
ok(JSON.parse(parseValues(go)[0]).username === "a<b", "Wallet(): a Go-quoted JSON string, its escapes decoded once");
ok(parseValues('("tab\\there \\x41 \\u00e9" string)')[0] === "tab\there A é", "Go escapes: \\t, \\x and \\u");
for (const [what, bad] of [["no parenthesis", '"abc" string'], ["an open string", '("abc string)'], ["an open slice", "(slice[(1 int) []int)"], ["a broken escape", '("\\q" string)'],
  ["a \\U past the last code point", '("\\U00110000" string)'], ["a \\U that is not hex", '("\\Uzzzzzzzz" string)']]) {
  let kind = "";
  try { parseValues(bad); } catch (e) { kind = e.kind; }
  ok(kind === "refused", `refused as a chain answer in an unknown shape: ${what}`);
}
ok(parseValues('("\\U0001f600" string)')[0] === "\u{1f600}", "Go escapes: \\U");

// Cohorts.json v2
const snap = { height: 100 };
const good = { format: "v2", height: 100, rule: { step: 10, min_band: 30, min_each: 3 }, cohorts: [
  { id: "a", label: "A drop", pkg: "gno.land/r/x/drop", funcs: ["Claim"], note: "n", wallets: 10, stayed: 6, left: 4, person: [0, 50, 70], pass_stayed: [6, 4, 3], pass_left: [4, 3, 3] },
  { id: "b", label: "B drop", pkg: "gno.land/r/y/drop", funcs: ["Claim"], note: "", wallets: 7, withheld: "Too few claimants." },
] };
const r = readCohorts(good, snap);
ok(r && r.cohorts.length === 2 && r.rule.minBand === 30, "a v2 file with one published and one withheld cohort");
const a = r.cohorts[0];
ok(same(a.at(0), { stayed: 6, left: 4, from: 0 }) && same(a.at(49), { stayed: 6, left: 4, from: 0 }), "below the second band: the first band");
ok(same(a.at(50), { stayed: 4, left: 3, from: 50 }) && same(a.at(69), { stayed: 4, left: 3, from: 50 }), "inside a band: its lowest score");
ok(same(a.at(100), { stayed: 3, left: 3, from: 70 }), "above the last band: the last band");
ok(r.cohorts[1].withheld === "Too few claimants." && r.cohorts[1].wallets === 7 && !r.cohorts[1].at, "a withheld cohort: its count and reason, no counts");
const variant = (f, what) => { const d = JSON.parse(JSON.stringify(good)); f(d); ok(!readCohorts(d, snap)?.cohorts.some(c => c.id === "a"), `refused: ${what}`); };
variant(d => { d.cohorts[0].person = [10, 50, 70]; }, "bands not starting at 0");
variant(d => { d.cohorts[0].person = [0, 55, 70]; }, "a band off the 10-point steps");
variant(d => { d.cohorts[0].person = [0, 70, 50]; }, "bands not rising");
variant(d => { d.cohorts[0].pass_stayed = [6, 4]; }, "counts of another length");
variant(d => { d.cohorts[0].pass_left = [4, 5, 3]; }, "counts that rise with the bar");
variant(d => { d.cohorts[0].stayed = 7; }, "stayed and left not adding up to the claimants");
variant(d => { d.cohorts[0].pass_stayed[0] = 5; }, "the first band not holding everyone");
variant(d => { d.cohorts[0].id = "<b>"; }, "an id that is not a plain name");
ok(readCohorts({ ...good, format: "v1" }, snap) === null, "refused: another format");
ok(readCohorts({ ...good, height: 99 }, snap) === null, "refused: another snapshot's file");
ok(readCohorts({ height: 100, cohorts: [{ id: "a", wallets: [{ a: "g1x", stayed: true }] }] }, snap) === null, "refused: the old private file of wallets");
const labels = readCohorts({ ...good, cohorts: [{ ...good.cohorts[0], label: "A\u0000drop\n<b>", pkg: "x".repeat(500) }] }, snap).cohorts[0];
ok(labels.label === "A drop <b>" && labels.pkg.length === 120, "labels lose control characters and are capped (and are shown as text)");

console.log(`readers: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

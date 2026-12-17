// The simulator's cohorts: how claimants of past gno.land airdrops would fare at a person bar, split into those who
// stayed active and those who left. Only counts per score band are ever published (cohorts.json format v2), so no
// claimant can be picked out:
//
//   {"format": "v2", "height": h, "rule": {"step": 10, "min_band": 30, "min_each": 3}, "cohorts": [
//     {"id", "label", "pkg", "funcs": [..], "note", "wallets": n, "stayed": n, "left": n,
//      "person": [0, 50, 60, 70], "pass_stayed": [..], "pass_left": [..]},
//     {"id", "label", "pkg", "funcs": [..], "note", "wallets": n, "withheld": "plain reason"}]}
//
// person[i] is the lowest person score of band i; pass_stayed[i] and pass_left[i] count the claimants with a person
// score of at least person[i] (facts alone). There is no contribution split. If the format changes, only this
// file changes: readCohorts hands the page the shape documented on `Cohort` below, or null.

const ID = /^[A-Za-z0-9_.-]{1,40}$/, FUNC = /^[A-Za-z_]\w{0,63}$/;
const text = (s, n) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");
const count = n => (Number.isSafeInteger(n) && n >= 0 ? n : null);
const counts = (l, len) => Array.isArray(l) && l.length === len && l.every(x => count(x) != null);

// Cohort: {id, label, pkg, funcs, note, wallets, withheld} when withheld (a reason, no counts), else
// {id, label, pkg, funcs, note, wallets, stayed, left, bands: [lowest scores], at(person) -> {stayed, left, from}}
// where `at` reads the last band whose lowest score is at or under the bar and names that score as `from`.
export function readCohorts(raw, snap) {
  if (!raw || typeof raw !== "object" || raw.format !== "v2" || !Array.isArray(raw.cohorts)) return null;
  if (snap && raw.height !== snap.height) return null;
  const out = [];
  for (const c of raw.cohorts.slice(0, 20)) {
    if (!c || typeof c !== "object" || !ID.test(c.id || "") || count(c.wallets) == null) continue;
    const base = {
      id: c.id, label: text(c.label, 80) || c.id, pkg: text(c.pkg, 120), note: text(c.note, 400), wallets: c.wallets,
      funcs: Array.isArray(c.funcs) ? c.funcs.filter(f => typeof f === "string" && FUNC.test(f)).slice(0, 10) : [],
    };
    if (typeof c.withheld === "string") { out.push({ ...base, withheld: text(c.withheld, 300) || "Too few claimants to publish counts safely." }); continue; }
    const bands = c.person, n = Array.isArray(bands) ? bands.length : 0;
    const ok = n >= 1 && n <= 10 && bands[0] === 0 && bands.every((b, i) => Number.isInteger(b) && b % 10 === 0 && b < 100 && (i === 0 || b > bands[i - 1])) &&
      counts(c.pass_stayed, n) && counts(c.pass_left, n) && count(c.stayed) != null && count(c.left) != null &&
      c.stayed + c.left === c.wallets && c.pass_stayed[0] === c.stayed && c.pass_left[0] === c.left &&
      c.pass_stayed.every((x, i) => i === 0 || x <= c.pass_stayed[i - 1]) && c.pass_left.every((x, i) => i === 0 || x <= c.pass_left[i - 1]);
    if (!ok) continue;
    const ps = c.pass_stayed.slice(), pl = c.pass_left.slice(), bs = bands.slice();
    out.push({ ...base, stayed: c.stayed, left: c.left, bands: bs, at: p => {
      let i = 0;
      while (i + 1 < bs.length && bs[i + 1] <= p) i++;
      return { stayed: ps[i], left: pl[i], from: bs[i] };
    } });
  }
  const rule = raw.rule && typeof raw.rule === "object" ? { step: count(raw.rule.step), minBand: count(raw.rule.min_band), minEach: count(raw.rule.min_each) } : null;
  return out.length ? { height: raw.height, rule, cohorts: out } : null;
}

// Simulate a gate: pick the bars, see how many of the snapshot's wallets pass (facts alone, computed here from
// the published leaves), where they sit in both spreads, and how claimants of past airdrops would have fared.
// The bars live in the address (?simulate&person=50&contribution=0).
import { el, icon, fmt, loading, setVar, emptyState } from "../ui.js";
import { snapshot, cohorts } from "../data.js";

export async function render(main, { q }, { isCurrent }) {
  const clamp = (v, d) => { const n = parseInt(v ?? "", 10); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : d; };
  let person = clamp(q.get("person"), 50), contribution = clamp(q.get("contribution"), 0);
  const head = el("section", { class: "wrap page-h" },
    el("p", { class: "eyebrow" }, "Simulate a gate"),
    el("h1", null, "How many would pass?"),
    el("p", { class: "lede" }, "Set the bars a realm would ask for and see how the snapshot's wallets fare, from their facts alone: no usernames or vouches, which only add. Counts only, never lists of wallets."));
  const body = el("div", null, loading("Scoring every wallet of the snapshot"));
  main.append(head, el("section", { class: "wrap" }, body));
  let snap;
  try { snap = await snapshot(); }
  catch (e) { if (isCurrent()) body.replaceChildren(emptyState("Simulate", "No snapshot to simulate", e.message)); return; }
  if (!isCurrent()) return;

  const slider = (id, label, value, cool) => {
    const input = el("input", { type: "range", id, min: "0", max: "100", step: "1", value: String(value), "aria-describedby": `${id}-o` });
    const out = el("output", { id: `${id}-o`, for: id }, String(value));
    return { wrap: el("div", { class: `slider${cool ? " cool" : ""}` }, el("div", { class: "slider-top" }, el("label", { for: id }, label), out), input), input, out };
  };
  const sp = slider("bar-person", "Minimum person score", person, false), sc = slider("bar-contribution", "Minimum contribution score", contribution, true);
  const big = el("p", { class: "sim-big", "aria-live": "polite" });
  const share = el("p", { class: "muted" });
  const histP = el("div", { class: "hist", role: "img" }), histC = el("div", { class: "hist cool", role: "img" });
  const xAxis = () => el("div", { class: "hist-x", "aria-hidden": "true" }, Array.from({ length: 10 }, (_, i) => el("span", null, `${i * 10}`)));
  const cohortBox = el("div", null, loading("Reading the cohorts"));

  body.replaceChildren(
    el("div", { class: "glass card" },
      el("div", { class: "sim-controls" }, sp.wrap, sc.wrap),
      el("div", { class: "sim-out" }, big, share)),
    el("div", { class: "grid2 stack" },
      el("div", { class: "glass warm card" }, el("h2", { class: "card-h" }, icon("person"), "Person scores"), el("p", { class: "card-sub" }, "Wallets per 10 points. Lit: at or above the bar."), histP, xAxis()),
      el("div", { class: "glass cool card" }, el("h2", { class: "card-h" }, icon("build"), "Contribution scores"), el("p", { class: "card-sub" }, "Most wallets build nothing: the first bar holds them."), histC, xAxis())),
    el("div", { class: "glass plain card stack", "aria-labelledby": "co-h" }, el("h2", { class: "card-h", id: "co-h" }, icon("poll"), "Past airdrops, replayed"),
      el("p", { class: "card-sub" }, "Claimants of earlier gno.land airdrops, split into those who stayed active after claiming and those who left. A good gate lets the first in and keeps the second out. Published as counts per band of person scores, so no claimant can be picked out."), cohortBox));

  // a bucket is lit when it holds scores at or above the bar (the last one runs to 100)
  const bars = (box, hist, bar, total) => {
    const max = Math.max(...hist, 1);
    box.replaceChildren(...hist.map((n, i) => setVar(el("div", { class: `bar${(i === 9 ? 100 : i * 10 + 9) >= bar ? " pass" : ""}`, title: `${i * 10} to ${i === 9 ? 100 : i * 10 + 9}: ${fmt(n)} wallets` }), "--h", Math.max(1.5, (100 * n) / max))));
    box.setAttribute("aria-label", `Wallets per 10 points: ${hist.map((n, i) => `${i * 10} to ${i === 9 ? 100 : i * 10 + 9}: ${fmt(n)}`).join(", ")}. ${total}.`);
  };
  let co = null;
  const draw = () => {
    const n = snap.pass(person, contribution);
    sp.out.textContent = String(person); sc.out.textContent = String(contribution);
    setVar(sp.input, "--v", person); setVar(sc.input, "--v", contribution);
    big.replaceChildren(fmt(n), el("small", null, ` of ${fmt(snap.total)}`));
    share.textContent = `${(100 * n / snap.total).toFixed(1)}% of the snapshot's wallets reach a person score of ${person} and a contribution score of ${contribution}, from facts alone.`;
    bars(histP, snap.hist.person, person, `${fmt(n)} pass`);
    bars(histC, snap.hist.contribution, contribution, `${fmt(n)} pass`);
    if (co) drawCohorts();
  };
  // bands, never finer: each count is read at the last band whose lowest score is at or under the bar
  const drawCohorts = () => {
    const minBand = co.rule?.minBand || 30;
    cohortBox.replaceChildren(...co.cohorts.map(c => {
      const sub = el("p", { class: "sub" }, c.pkg ? `${c.pkg}${c.funcs.length ? `, ${c.funcs.join(" and ")}` : ""}.` : "", c.note ? ` ${c.note}` : "");
      if (c.withheld) {
        return el("div", { class: "cohort" }, el("h3", null, c.label), el("span", { class: "chip off" }, `${fmt(c.wallets)} claimants`), sub,
          el("p", { class: "note band-note" }, icon("shield"), el("span", null, `Counts withheld: ${c.withheld}`)));
      }
      const at = c.at(person);
      const bands = el("div", { class: "bands", role: "img", "aria-label": `Published bands start at person scores ${c.bands.join(", ")}; counted at ${at.from}` },
        el("span", { class: "bands-k" }, "Bands from"), ...c.bands.map(bnd => el("span", { class: `band${bnd === at.from ? " on" : ""}` }, String(bnd))));
      const notes = [];
      if (at.from !== person) notes.push(`Counted at a person minimum of ${at.from}: the published counts come in bands of at least ${minBand} claimants, never finer.`);
      if (contribution > 0) notes.push("These counts use the person minimum only: the cohort file has no contribution split.");
      return el("div", { class: "cohort" },
        el("h3", null, c.label),
        el("span", { class: "chip off" }, `${fmt(c.wallets)} claimants`),
        sub, bands,
        el("div", { class: "split" },
          el("div", { class: "split-c" }, el("b", null, `${fmt(at.stayed)} of ${fmt(c.stayed)}`), el("span", null, "who stayed would pass")),
          el("div", { class: "split-c" }, el("b", null, `${fmt(at.left)} of ${fmt(c.left)}`), el("span", null, "who left would pass"))),
        notes.length ? el("p", { class: "sub" }, notes.join(" ")) : null);
    }));
  };
  let t = 0;
  const onInput = () => {
    person = +sp.input.value; contribution = +sc.input.value;
    draw();
    clearTimeout(t);
    t = setTimeout(() => history.replaceState(null, "", `?simulate&person=${person}&contribution=${contribution}`), 250);
  };
  sp.input.addEventListener("input", onInput); sc.input.addEventListener("input", onInput);
  draw();
  co = await cohorts();
  if (!isCurrent()) return;
  if (!co) cohortBox.replaceChildren(el("p", { class: "muted small" }, "No cohort counts are published for this snapshot."));
  else drawCohorts();
  return () => clearTimeout(t);
}

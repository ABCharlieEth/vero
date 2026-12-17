// Home: the promise, a wallet check, the live snapshot and chain, how it works, the two scores, and the one line a
// realm needs. The field behind the promise is the real snapshot: every wallet a point of light.
import { el, icon, fmt, day, shortHash, codeBlock, touch, setVar } from "../ui.js";
import { config } from "../config.js";
import { readAddress } from "../bech32.js";
import { latest, snapshot } from "../data.js";
import { status, chainNote } from "../chain.js";
import { field } from "../field.js";
import { connectButton } from "../app.js";

// a spread of scores in ten bars, lit from the bucket `from` up
function spread(box, hist, from, what) {
  const max = Math.max(...hist, 1);
  box.replaceChildren(...hist.map((n, i) => setVar(el("div", { class: `bar${i >= from ? " pass" : ""}` }), "--h", Math.max(1.5, (100 * n) / max))));
  box.setAttribute("aria-label", `${what} scores of the snapshot, wallets per 10 points: ${hist.map((n, i) => `${i * 10} to ${i * 10 + 9}: ${fmt(n)}`).join(", ")}`);
}

// the address box, here and on the wallet page
export function checkForm(navigate, { id = "check", label = "Wallet address" } = {}) {
  const input = el("input", { class: "input", id, name: "address", type: "text", inputmode: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    placeholder: "g1..., atone1... or cosmos1...", "aria-describedby": `${id}-err`, maxlength: "120" });
  const err = el("p", { class: "err", id: `${id}-err`, role: "alert" });
  const form = el("form", { class: "check-form glass", role: "search", novalidate: true },
    el("label", { class: "vh", for: id }, label), input,
    el("button", { class: "btn btn-light", type: "submit" }, icon("search"), "Check"));
  form.addEventListener("submit", e => {
    e.preventDefault();
    const r = readAddress(input.value);
    if (r.error) { err.textContent = r.error; input.setAttribute("aria-invalid", "true"); input.focus(); return; }
    err.textContent = ""; input.removeAttribute("aria-invalid");
    navigate(`?wallet=${r.g1}`);
  });
  input.addEventListener("input", () => { if (err.textContent) { err.textContent = ""; input.removeAttribute("aria-invalid"); } });
  return el("div", null, form, err);
}

export async function render(main, _, { navigate, isCurrent }) {
  const canvas = el("canvas", { class: "field-canvas", "aria-hidden": "true" });
  const alt = el("div", { class: "hero-alt" });
  if (touch() && !window.adena) alt.append(el("p", { class: "note" }, icon("phone"), el("span", null, "Checking works on any device. Wallet actions need the Adena extension in a desktop browser.")));
  else alt.append(el("button", { class: "btn btn-ghost", type: "button", onclick: connectButton }, icon("wallet"), "Connect Adena"), el("span", null, "and open your own wallet"));
  const hero = el("section", { class: "hero", "aria-labelledby": "hero-h" }, canvas,
    el("div", { class: "wrap hero-in" },
      el("p", { class: "eyebrow" }, "Oracle of Proof for gno.land"),
      el("h1", { id: "hero-h" }, "Real people, ", el("span", { class: "glow" }, "proven"), " by their own public history."),
      el("p", { class: "lede" }, "Vero reads what a wallet did in public, on gno.land and with the same key on AtomOne and the Cosmos Hub, and turns it into two scores any realm can check on chain. Facts, never verdicts."),
      checkForm(navigate), alt));

  const statEls = {};
  const stat = (k, title) => {
    const v = el("p", { class: "stat-v" }, "..."), s = el("p", { class: "stat-s" }, "Reading");
    statEls[k] = { v, s };
    return el("div", { class: "stat" }, el("p", { class: "stat-k" }, title), v, s);
  };
  const stats = el("section", { class: "wrap", "aria-label": "The snapshot now" },
    el("div", { class: "glass stats" }, stat("snap", "Snapshot"), stat("wallets", "Wallets scored"), stat("root", "Root"), stat("proven", "Proven on chain")));

  const station = (k, ic, title, text, href, more) => el("li", { class: "station" }, el("span", { class: "station-node" }, icon(ic)),
    el("span", { class: "k" }, k), el("h3", null, title), el("p", null, text), el("a", { class: "more", href }, more, icon("arrow")));
  const how = el("section", { class: "wrap sec", "aria-labelledby": "how-h" },
    el("header", { class: "sec-h" }, el("p", { class: "eyebrow" }, "How it works"), el("h2", { id: "how-h" }, "From public history to one line of code")),
    el("ol", { class: "path" },
      station("01 READ", "search", "Public history", "Thirteen facts per wallet from public chain data: days active and realms used on gno.land, the same key's age, votes and stake on AtomOne, old airdrops.", "?formula", "The facts and their weights"),
      station("02 ROOT", "proof", "One root on chain", "Every wallet's facts become one leaf of a Merkle tree. Its root is posted on chain and the leaves are published, so anyone can rebuild it.", "?builders#rebuild", "Rebuild a root"),
      station("03 PROVE", "shield", "Facts, proven", "Anyone brings a wallet's facts on chain with its proof, signed in Adena. Or a realm checks a proof inside its own transaction.", "?polls", "See it in a poll"),
      station("04 GATE", "code", "Any realm gates", "IsHuman(addr, 50) in one line: polls, airdrops and faucets turn away fresh keys and scripts, so each share costs a real public history.", "?builders#gate", "The realm API")));

  const big = el("p", { class: "big-line" }, "..."), big2 = el("p", { class: "big-line" }, "...");
  const s1 = el("p", { class: "muted small" }, "Reading the snapshot"), s2 = el("p", { class: "muted small" }, "Reading the snapshot");
  const h1 = el("div", { class: "hist mini", role: "img", "aria-label": "Person scores of the snapshot" }), h2 = el("div", { class: "hist mini cool", role: "img", "aria-label": "Contribution scores of the snapshot" });
  const axis = () => el("div", { class: "hist-x", "aria-hidden": "true" }, Array.from({ length: 10 }, (_, i) => el("span", null, String(i * 10))));
  const scores = el("section", { class: "wrap sec", "aria-labelledby": "two-h" },
    el("header", { class: "sec-h" }, el("p", { class: "eyebrow" }, "Two scores, not one"), el("h2", { id: "two-h" }, "A poll for people and a grant for builders need different gates"),
      el("p", { class: "sec-sub" }, "Both are 0 to 100, computed on chain by the formula in the realm's own code, the same for every caller.")),
    el("div", { class: "duo" },
      el("article", { class: "glass warm duo-card" }, el("h3", null, icon("person"), "Person"),
        el("p", { class: "muted" }, "How costly this wallet would be to fake: old roots, days and breadth on gno.land, the same key's life on AtomOne, a username and vouches."),
        big, s1, h1, axis()),
      el("article", { class: "glass cool duo-card" }, el("h3", null, icon("build"), "Contribution"),
        el("p", { class: "muted" }, "What it built and did for gno.land: packages deployed and imported, wallets using its realms, GovDAO, the validator set."),
        big2, s2, h2, axis())),
    el("p", { class: "toc" }, el("a", { class: "btn btn-ghost", href: "?formula" }, icon("layers"), "Read the formula"), el("a", { class: "btn btn-ghost", href: "?simulate" }, icon("sliders"), "Simulate a gate")));

  const builder = el("section", { class: "wrap sec", "aria-labelledby": "b-h" },
    el("div", { class: "glass cool builder-strip" },
      el("div", null, el("p", { class: "eyebrow cold" }, "For builders"), el("h2", { id: "b-h" }, "People only, in one line"),
        el("p", { class: "muted" }, "Bind the gate to the caller and pick your bar. The realm reads the facts already proven on chain, so the check costs no proof and no oracle call outside your transaction."),
        el("div", { class: "row" }, el("a", { class: "btn btn-ice", href: "?builders" }, icon("code"), "The realm API"), el("a", { class: "btn btn-ghost", href: "?polls" }, icon("poll"), "See it in a poll"))),
      codeBlock("Gno", `import vero "${config.realm}"\n\nif !caller.IsUser() || !vero.IsHuman(caller.Address(), 50) {\n\tpanic("people only")\n}`, "go")));

  main.append(hero, stats, how, scores, builder);
  let stopField = () => {};

  // the published snapshot, then the chain's view of it
  let meta = null;
  try { meta = await latest(); }
  catch (e) {
    for (const k of Object.keys(statEls)) { statEls[k].v.textContent = "?"; statEls[k].s.textContent = k === "snap" ? e.message : ""; }
    stopField = field(canvas, null);
    return () => stopField();
  }
  if (!isCurrent()) return;
  statEls.snap.v.textContent = day(meta.time) || `#${fmt(meta.height)}`;
  statEls.snap.s.textContent = `gnoland-1 height ${fmt(meta.height)}`;
  statEls.wallets.v.textContent = fmt(meta.total);
  statEls.wallets.s.textContent = "every address seen in a transaction";
  statEls.root.v.className = "stat-v mono"; statEls.root.v.textContent = shortHash(meta.root, 6);
  statEls.root.v.title = meta.root;
  statEls.root.s.textContent = "Rebuilding it in your browser";

  const snapP = snapshot().then(snap => {
    if (!isCurrent()) return snap;
    stopField = field(canvas, snap);
    // a first wallet to open: the brightest point of the field (the highest person score, the first such leaf)
    let top = 0;
    for (let i = 1; i < snap.total; i++) if (snap.person[i] > snap.person[top]) top = i;
    const topAddr = snap.lines[top].split(";")[1];
    alt.append(el("a", { class: "hero-try", href: `?wallet=${topAddr}` }, icon("spark"), "Or open the brightest point in the field"));
    const p50 = snap.counts.person50, c1 = snap.total - snap.lowerC[1];
    big.textContent = fmt(p50); big2.textContent = fmt(c1);
    s1.textContent = `of ${fmt(snap.total)} wallets reach a person score of 50 from facts alone, before any username or vouch.`;
    s2.textContent = `of ${fmt(snap.total)} wallets score above 0: builders, GovDAO members and validator operators.`;
    spread(h1, snap.hist.person, 5, "Person"); spread(h2, snap.hist.contribution, 1, "Contribution");
    statEls.wallets.s.textContent = `${fmt(p50)} at a person score of 50 or more`;
    return snap;
  }).catch(e => { if (isCurrent()) { statEls.wallets.s.textContent = e.message; stopField = field(canvas, null); } return null; });

  const [snap, st] = await Promise.all([snapP, status().catch(e => e)]);
  if (!isCurrent()) return () => stopField();
  const rs = statEls.root.s, ps = statEls.proven;
  if (st instanceof Error) {
    ps.v.textContent = st.calm ? "Soon" : "?";
    ps.s.className = st.calm ? "stat-s" : "stat-s warn";
    ps.s.replaceChildren(icon(st.calm ? "clock" : "warn"), st.kind === "parked" ? "The realm waits for the chain's approval" : st.kind === "missing" ? "The realm is on its way to the chain" : "The chain is not reachable right now");
    ps.s.title = chainNote(st);
  } else {
    ps.v.textContent = fmt(st.proven);
    ps.s.textContent = `wallets brought on chain, formula v${st.formula}`;
  }
  let rebuilt = false;
  if (snap) { try { await snap.tree(); rebuilt = true; } catch (e) { rs.className = "stat-s bad"; rs.replaceChildren(icon("x"), e.message); } }
  if (!isCurrent()) return () => stopField();
  if (rebuilt) {
    const onChain = !(st instanceof Error) && st.roots.some(r => r.root === meta.root);
    if (onChain) { rs.className = "stat-s ok"; rs.replaceChildren(icon("check"), "Rebuilt here, matches the chain"); }
    else if (st instanceof Error) { rs.className = "stat-s ok"; rs.replaceChildren(icon("check"), st.calm ? "Rebuilt here; on chain once the realm is live" : "Rebuilt here; chain not reachable"); }
    else { rs.className = "stat-s ok"; rs.replaceChildren(icon("check"), st.roots.length ? "Rebuilt here; not among the roots on chain now" : "Rebuilt here; no root on chain yet"); }
  }
  return () => stopField();
}

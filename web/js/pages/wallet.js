// One wallet: both scores as layers of light with their percentiles, every fact in plain words with how to raise
// it, the same key on AtomOne and the Hub, its on-chain state (facts, username, vouches, agent links), its Merkle
// proof recomputed here and held against the root on chain, and every action the realm takes, signed in Adena.
// Scores, parts, percentiles and proofs come from the published leaves; the chain's Wallet() is the authority for
// what is on chain. Everything from the chain or the address bar is shown as text.
import { el, icon, fmt, short, shortHash, copyBtn, toast, loading, reduced, sleep, statusLine, emptyState, plural, setVar } from "../ui.js";
import { config, gnowebLink } from "../config.js";
import { readAddress, decode, encode } from "../bech32.js";
import { snapshot } from "../data.js";
import { walletOf, status, forget, chainNote, check, vouchWaits } from "../chain.js";
import { walk } from "../merkle.js";
import * as F from "../formula.js";
import { ticks, layers } from "../viz.js";
import { miniField } from "../field.js";
import { wallet as me, onWallet, connect, switchNetwork, call, noWalletHere, TxError } from "../adena.js";
import { checkForm } from "./home.js";

export async function render(main, { value, q }, { navigate, isCurrent }) {
  const r = readAddress(value);
  if (r.error) {
    document.title = "Not an address: Vero";
    main.append(el("div", { class: "wrap empty" }, el("p", { class: "eyebrow" }, "Wallet"), el("h1", null, "Not a wallet address"),
      el("p", null, r.error), el("div", { class: "w-search" }, checkForm(navigate, { id: "check-again" }))));
    return;
  }
  if (r.g1 !== value) { navigate(`?wallet=${r.g1}${q?.get("owner") ? `&owner=${encodeURIComponent(q.get("owner").slice(0, 90))}` : ""}`, { replace: true }); return; }
  const addr = r.g1;
  document.title = `Wallet ${short(addr, 8, 4)}: Vero`;
  main.append(loading("Reading this wallet"));
  // the snapshot draws the page; the chain gets a moment, and a slow one fills its parts in when it answers
  const chainP = Promise.allSettled([walletOf(addr), status()]);
  const snapR = await Promise.allSettled([snapshot()]).then(([x]) => x);
  const early = await Promise.race([chainP, sleep(2500).then(() => null)]);
  if (!isCurrent()) return;
  const page = new Page(main, addr, navigate);
  page.ownerHint = q?.get("owner") || "";
  page.snap = snapR.status === "fulfilled" ? snapR.value : null;
  page.snapErr = snapR.status === "rejected" ? snapR.reason.message : "";
  const takeChain = ([wR, stR]) => {
    page.w = wR.status === "fulfilled" ? wR.value : null;
    page.chainErr = wR.status === "rejected" ? wR.reason : null;
    page.st = stR.status === "fulfilled" ? stR.value : null;
    page.stErr = stR.status === "rejected" ? stR.reason : null;
    page.pending = false;
  };
  if (early) takeChain(early); else page.pending = true;
  if (!page.snap && !page.pending && !page.w) {
    main.replaceChildren(emptyState("Wallet", "This wallet is out of reach for now", `${page.snapErr} ${page.chainErr?.message || ""}`,
      el("button", { class: "btn", type: "button", onclick: () => navigate(`?wallet=${addr}`, { replace: true }) }, "Try again")));
    return;
  }
  if (page.pending) chainP.then(async res => {
    if (page.dead) return;
    takeChain(res);
    await page.loadMine();
    if (page.dead) return;
    if (page.busy) page.stale = true; else page.draw();
  });
  let drawn = false;
  const off = onWallet(async () => {
    await page.loadMine();
    if (page.dead || !drawn) return;
    if (page.busy) page.stale = true; else page.draw();
  });
  await page.loadMine();
  if (!isCurrent()) { off(); return; }
  page.draw(); drawn = true;
  page.proveIt();
  return () => { off(); page.dead = true; };
}

const isAgentW = w => !!(w && w.agent && w.agent.accepted);

class Page {
  constructor(main, addr, navigate) {
    Object.assign(this, { main, addr, navigate, snap: null, w: null, st: null, mine: null, busy: false, flash: {}, dead: false, proof: null, walked: null });
  }
  get facts() { return this.snap ? this.snap.facts(this.addr) : null; }
  get isMe() { return me.state === "ready" && me.addr === this.addr; }
  get canAct() { return me.state === "ready" && !!this.w; }
  get newestRoot() { return this.st?.roots?.[0] || null; }

  async loadMine(fresh) {
    if (me.state !== "ready") { this.mine = null; this.myWaits = []; return; }
    try { this.myWaits = await vouchWaits(me.addr, { fresh }); } catch { this.myWaits = []; }
    if (me.addr === this.addr) { this.mine = this.w; return; }
    try { this.mine = await walletOf(me.addr, { fresh }); } catch { this.mine = null; }
  }

  // what to show as the two scores: the realm's numbers when they are what the snapshot says, else a preview
  scores() {
    const f = this.facts, w = this.w, agent = isAgentW(w);
    const live = w ? { username: w.named ? (w.username || "registered") : "", vouchPoints: w.vouch_points, agent } : null;
    const snapH = this.snap?.height || 0;
    if (w && (!f || (w.proven && w.height >= snapH))) {
      return { person: w.person, contribution: w.contribution, lit: w.proven || w.person > 0, facts: w.facts, live, source: w.proven ? "chain" : "chain-live" };
    }
    if (f) {
      // what Check would answer: the leaf's facts, the username and the vouches that count now; 0 for an agent
      const person = agent ? 0 : Math.min(100, F.basePerson(f, !!(live && live.username)) + (live ? live.vouchPoints : 0));
      return { person, contribution: F.contribution(f), lit: false, facts: f, live, source: w ? "preview" : "facts-only",
        now: w && w.proven ? { person: w.person, contribution: w.contribution } : null };
    }
    return { person: 0, contribution: 0, lit: false, facts: null, live, source: "none" };
  }

  draw() {
    if (this.dead) return;
    const keep = document.activeElement?.id;
    const s = this.scores(), parts = F.parts(s.facts, s.live);
    // the percentile compares like with like: this wallet's facts alone against every wallet's facts alone
    const pct = this.snap && s.facts ? this.snap.percentile(!isAgentW(this.w) ? F.basePerson(s.facts) : 0, s.contribution) : null;
    const name = this.w?.username;
    const head = el("section", { class: "wrap w-head" }, el("div", { class: "w-head-grid" },
      el("div", null,
        el("p", { class: "eyebrow" }, this.isMe ? "Your wallet" : "Wallet"),
        el("h1", null, name ? `@${name}` : "Wallet ", name ? null : el("span", { class: "mono muted" }, short(this.addr, 6, 4))),
        el("div", { class: "w-addr" }, el("span", { class: "hash" }, this.addr), copyBtn(this.addr, "the address")),
        this.chips()),
      this.place()));
    const grid = el("section", { class: "wrap", "aria-label": "Scores" },
      el("div", { class: "w-grid" },
        this.scoreCard("person", s, parts.person, pct?.person),
        this.scoreCard("contribution", s, parts.contribution, pct?.contribution)),
      this.proveBar(s));
    const left = el("div", { class: "stack" }, this.factsCard(s, parts, "person"), this.factsCard(s, parts, "contribution"));
    const right = el("div", { class: "stack" }, this.chainCard(), this.vouchCard(), this.agentCard(), this.twinCard());
    const proofSec = el("section", { class: "wrap", "aria-labelledby": "pf-h" }, this.proofCard());
    this.main.replaceChildren(head, grid, el("section", { class: "wrap" }, el("div", { class: "cols" }, left, right)), proofSec);
    if (keep && document.getElementById(keep)) document.getElementById(keep).focus({ preventScroll: true });
    if (this.walked) this.paintProof();
    this.paintPlace();
  }

  // this wallet as one point of light among the snapshot's wallets
  place() {
    if (!this.snap) return null;
    const i = this.snap.index(this.addr);
    this.placeEls = { canvas: el("canvas", { "aria-hidden": "true" }), mark: el("span", { class: "mark", "aria-hidden": "true" }), i };
    const caption = i >= 0
      ? `Its point among the snapshot's ${fmt(this.snap.total)} wallets. The nearer the core, the costlier its history is to fake.`
      : `Not among the snapshot's ${fmt(this.snap.total)} wallets: it was not seen in a gnoland-1 transaction before the snapshot height.`;
    return el("figure", { class: `glass plain w-field${i < 0 ? " outside" : ""}` },
      el("div", { class: "w-field-c" }, this.placeEls.canvas, this.placeEls.mark),
      el("figcaption", null, caption));
  }
  paintPlace() {
    const p = this.placeEls;
    if (!p || !p.canvas.isConnected) return;
    const at = miniField(p.canvas, this.snap, p.i);
    if (at) { setVar(p.mark, "--x", at.x.toFixed(1)); setVar(p.mark, "--y", at.y.toFixed(1)); p.mark.classList.add("on"); }
  }

  chips() {
    const c = [], w = this.w, f = this.facts;
    if (f) c.push(el("span", { class: "chip cold" }, icon("file"), `In snapshot ${fmt(this.snap.height)}`));
    else if (this.snap) c.push(el("span", { class: "chip off" }, icon("file"), "Not in the snapshot"));
    if (this.pending) c.push(el("span", { class: "chip off" }, el("span", { class: "spin", "aria-hidden": "true" }), "Reading the chain"));
    else if (!w) c.push(this.chainErr?.calm ? el("span", { class: "chip off" }, icon("clock"), this.chainErr.kind === "parked" ? "Realm waiting for approval" : "Realm coming to the chain")
      : el("span", { class: "chip warn" }, icon("warn"), "Chain not reachable"));
    else if (w.proven && this.newestRoot && w.root !== this.newestRoot.root) c.push(el("span", { class: "chip warn" }, icon("clock"), "Older facts on chain"));
    else if (w.proven) c.push(el("span", { class: "chip lit" }, icon("check"), "On chain"));
    else c.push(el("span", { class: "chip off" }, icon("ring"), f ? "Facts not on chain yet" : "No facts on chain"));
    if (isAgentW(w)) c.push(el("span", { class: "chip cold" }, icon("agent"), "Agent"));
    if (w && w.agents.some(a => a.accepted)) c.push(el("span", { class: "chip cold" }, icon("agent"), plural(w.agents.filter(a => a.accepted).length, "agent")));
    if (w && w.vouch_points) c.push(el("span", { class: "chip warm" }, icon("vouch"), `+${w.vouch_points} from vouches`));
    return el("div", { class: "chips" }, c);
  }

  scoreCard(kind, s, parts, pct) {
    const cool = kind === "contribution", value = s[kind];
    const src = {
      chain: "On chain: the realm's own score.",
      "chain-live": cool ? "On chain: no facts proven, so nothing counts here." : "On chain: from a username and vouches, read live.",
      preview: cool ? "Not on chain yet: the score its facts give once proven." : "Not on chain yet: the score its facts give once proven, with the username and vouches read live.",
      "facts-only": cool ? (this.chainErr?.calm ? "From the snapshot: the realm is not live yet." : "From the snapshot alone: the chain could not be read.")
        : this.chainErr?.calm ? "From the snapshot: the realm is not live yet, so a username and vouches do not count yet." : "From the snapshot alone: the chain could not be read, so the username and vouches are not counted.",
      none: "No facts in the snapshot and nothing on chain.",
    }[s.source];
    const card = el("article", { class: `glass score${cool ? " cool" : ""} ${s.lit ? "lit" : "unlit"}`, "aria-labelledby": `sc-${kind}` },
      el("div", { class: "score-top" },
        el("div", null,
          el("p", { class: "score-name", id: `sc-${kind}` }, icon(cool ? "build" : "person"), cool ? "Contribution" : "Person"),
          el("p", { class: "score-q" }, cool ? "What it built and did for gno.land" : "How costly this wallet would be to fake")),
        el("p", { class: "num" }, el("span", { "aria-hidden": "true" }, String(value), el("small", null, "/100")), el("span", { class: "vh" }, `${cool ? "Contribution" : "Person"} score ${value} of 100`))),
      ticks(parts, value, cool, `${value} of 100 points, by part`),
      layers(parts, cool),
      pct != null ? el("p", { class: "pct" }, cool ? "Higher than " : "From its facts alone, higher than ", el("b", null, `${pct}%`), " of the snapshot's wallets.") : null,
      el("p", { class: "score-src" }, icon(s.lit ? "check" : "info"), src));
    if (!cool && isAgentW(this.w)) card.append(el("p", { class: "score-src" }, icon("agent"), "A registered agent scores 0 as a person: its owner answers for it."));
    if (s.now && kind === "person") card.append(el("p", { class: "score-src" }, icon("clock"), `On chain now, from older facts: person ${s.now.person}, contribution ${s.now.contribution}.`));
    return card;
  }

  // Prove: anyone may bring any wallet's facts on chain
  provable() {
    const w = this.w, f = this.facts;
    if (!f || !w || !this.snap) return false;
    const posted = this.st?.roots?.some(r => r.root === this.snap.root);
    return posted && (!w.proven || w.height < this.snap.height);
  }
  proveBar() {
    if (!this.provable()) {
      if (this.facts && this.w && !this.st) {
        return el("div", { class: "note prove-note", role: "note" }, icon("info"), el("div", null, el("p", null, `The roots on ${config.chainId} could not be read just now, so bringing these facts on chain waits. Scores and the proof below work.`),
          el("button", { class: "btn btn-sm", type: "button", onclick: async () => { try { this.st = await status({ fresh: true }); } catch {} if (!this.dead) this.draw(); } }, "Read the roots again")));
      }
      if (this.facts && this.w && !this.st.roots.some(r => r.root === this.snap.root)) {
        return el("div", { class: "note prove-note", role: "note" }, icon("clock"), el("p", null, `${this.st.roots.length ? `This snapshot's root is not among the roots on ${config.chainId} now` : `No root is posted on ${config.chainId} yet`}, so its facts cannot be brought on chain for now. Scores and the proof below already work.`));
      }
      return null;
    }
    const status = statusLine(), card = "prove";
    const bar = el("div", { class: "glass warm prove-bar" },
      el("div", null, el("p", { class: "pb-t", id: "pv-h" }, this.w.proven ? "Newer facts are ready for this wallet" : "These facts are not on chain yet"),
        el("p", { class: "muted small" }, "Anyone can bring them on chain: the realm checks the proof against the posted root and stores the facts. A first proof keeps about 0.2 to 0.3 GNOT as a storage deposit, plus the gas fee.")),
      this.actionOr(() => this.button("Bring on chain", "btn-light", status, card, "Prove", async () => {
        const p = await this.snap.proof(this.addr);
        return [p.leaf, String(p.index), p.aunts];
      }, "Facts brought on chain", "act-prove")),
      status);
    this.restore(status, card);
    return bar;
  }

  // Facts
  // the facts of one score, each in plain words with its points and how to raise it
  factsCard(s, parts, kind) {
    const f = this.facts, w = this.w, atone = short(twin(this.addr, "atone"), 10, 6), cool = kind === "contribution";
    const id = cool ? "fc-h" : "fa-h";
    // on a phone the meanings start folded, one tap away, so the facts and the steps read first
    const brief = matchMedia("(max-width: 560px)").matches && !this.unfolded;
    const card = el("section", { class: `glass ${cool ? "cool" : "warm"} card facts-card${brief ? " brief" : ""}`, "aria-labelledby": id },
      el("h2", { class: "card-h", id }, icon(cool ? "build" : "layers"), cool ? "Contribution facts" : "Person facts, and how to raise them"));
    let fold = null;
    if (matchMedia("(max-width: 560px)").matches) {
      fold = el("button", { class: "btn btn-ghost btn-sm fold", type: "button" }, brief ? "Show what each fact means" : "Hide what each fact means");
      fold.addEventListener("click", () => {
        this.unfolded = !this.unfolded;
        for (const c of document.querySelectorAll(".facts-card")) c.classList.toggle("brief", !this.unfolded);
        for (const b of document.querySelectorAll(".facts-card .fold")) b.textContent = this.unfolded ? "Hide what each fact means" : "Show what each fact means";
      });
    }
    if (!cool) {
      if (!f && !(w && w.proven)) {
        card.append(el("p", { class: "card-sub" }, this.snap ? "This wallet is not in the snapshot: it was not seen in a gnoland-1 transaction before the snapshot height. A username and vouches still count, up to 25." : this.snapErr));
      } else {
        card.append(el("p", { class: "card-sub" }, s.source === "chain" ? `As proven on chain, read at gnoland-1 height ${fmt(w.height)}. Facts only, never a verdict.` : `As the snapshot read them at gnoland-1 height ${fmt(this.snap.height)}. Facts only, never a verdict.`));
      }
    }
    const list = el("ul", { class: "facts" });
    const agent = isAgentW(w);
    for (const part of parts[kind]) {
      list.append(el("li", { class: "fact-group", "aria-hidden": "true" }, el("span", null, part.label), el("span", null, `${part.points} / ${part.max}`)));
      for (const it of part.items) {
        const rule = F.RULES[it.key], hint = (s.facts || it.key === "username" || it.key === "vouches") ? F.raiseHint(it.key, it.value, { atone, agent }) : null;
        const known = it.value != null;
        list.append(el("li", { class: `fact${it.points ? " earn" : ""}${cool ? " cool" : ""}` },
          el("span", { class: "fact-k", "aria-hidden": "true" }, it.key.length === 2 ? it.key : it.key === "username" ? "un" : "vo"),
          el("p", { class: "fact-w" }, known || s.facts ? F.factWords(it.key, it.value ?? 0) : rule.label),
          el("span", { class: "fact-p" }, el("span", { "aria-hidden": "true" }, `+${it.points}`, el("span", null, `/${it.max}`)), el("span", { class: "vh" }, `${it.points} of ${it.max} points`)),
          el("p", { class: "fact-m" }, `${rule.rule}. ${rule.means}`),
          hint ? el("p", { class: "fact-r" }, icon(hint.when === "live" ? "bolt" : hint.when === "time" ? "clock" : "next"),
            el("span", null, el("b", null, hint.when === "live" ? "Counts at once. " : hint.when === "time" ? "Over time. " : "At the next snapshot. "), hint.text)) : null));
      }
    }
    if (fold) card.append(fold);
    card.append(list);
    return card;
  }

  // On chain
  chainCard() {
    const w = this.w;
    const card = el("section", { class: "glass plain card", "aria-labelledby": "oc-h" }, el("h2", { class: "card-h", id: "oc-h" }, icon("shield"), "On chain"));
    if (!w) {
      card.append(el("p", { class: "card-sub" }, chainNote(this.chainErr)));
      if (!this.chainErr?.calm) card.append(el("button", { class: "btn btn-sm", type: "button", onclick: () => { forget(); this.navigate(`?wallet=${this.addr}`, { replace: true }); } }, "Read the chain again"));
      return card;
    }
    const rows = [
      ["Facts", w.proven ? `Proven against root ${shortHash(w.root, 6)}, gnoland-1 height ${fmt(w.height)}` : "Not brought on chain yet"],
      ["Username", w.username ? `@${w.username} (+10, read live)` : w.named ? "A registered name, not shown here (+10, read live)" : "None registered"],
      ["Person", `${w.person} (base ${w.base_person}, vouches +${w.vouch_points})`],
      ["Contribution", String(w.contribution)],
    ];
    card.append(el("p", { class: "card-sub" }, `What ${config.realm.split("/").slice(-2).join("/")} holds for this wallet on ${config.chainId} now.`),
      el("dl", { class: "kv" }, rows.map(([k, v]) => [el("dt", null, k), el("dd", null, v)])),
      el("p", { class: "cost" }, el("a", { href: gnowebLink(config.realm, this.addr), rel: "noopener" }, "The realm's own page for this wallet"), " on gnoweb."));
    return card;
  }

  // Vouches
  vouchCard() {
    const w = this.w, card = "vouch", status = statusLine();
    const sec = el("section", { class: "glass plain card", "aria-labelledby": "vo-h" },
      el("h2", { class: "card-h", id: "vo-h" }, icon("vouch"), "Vouches"),
      el("p", { class: "card-sub" }, "People who put their name behind this wallet. Each voucher whose own base score is 50 or more adds 5, up to 15."));
    if (!w) { sec.append(el("p", { class: "muted small" }, this.chainErr?.calm ? "Vouches appear here once the realm is live." : "Vouches show when the chain can be read.")); return sec; }
    const vin = w.vouches_in;
    sec.append(vin.length ? el("ul", { class: "people", "aria-label": "Vouchers" }, vin.map(v => el("li", { class: "person-row" },
      el("a", { href: `?wallet=${v.from}`, title: v.from }, short(v.from, 12, 6)),
      el("span", { class: `chip ${v.counts ? "lit" : "off"}` }, v.counts ? "+5, counts" : "does not count now"))))
      : el("p", { class: "muted small" }, "No vouches yet."));
    if (w.vouches_out.length) sec.append(el("p", { class: "cost" }, `This wallet vouches for ${plural(w.vouches_out.length, "wallet")}: `,
      ...w.vouches_out.flatMap((a, i) => [i ? ", " : "", el("a", { href: `?wallet=${a}`, title: a }, short(a, 8, 4))]), "."));
    // the action: the connected wallet vouching for this one
    if (this.isMe) return sec;
    const act = el("div", { class: "act" }, el("h3", null, "Vouch for this wallet"));
    const gate = this.gate();
    if (gate) act.append(gate);
    else if (!this.mine) act.append(el("p", { class: "muted small" }, "Your wallet could not be read on chain just now."));
    else {
      const mine = this.mine, already = mine.vouches_out.includes(this.addr);
      const waits = this.myWaits || [];
      if (already) {
        act.append(el("p", { class: "muted small" }, "You vouch for this wallet. You can take it back at any time; the place you free then stays used for 30 days."),
          this.button("Take back your vouch", "btn-danger", status, card, "Unvouch", [this.addr], "Vouch taken back", "act-unvouch"),
          el("p", { class: "cost" }, "Taking it back returns about 0.11 GNOT of the deposit."));
      } else {
        const blockers = F.vouchBlockers(mine, w, waits);
        const used = mine.vouches_out.length + waits.length;
        const checks = [
          ["Your facts are on chain", mine.proven],
          [`Your base person score is 50 or more (yours: ${mine.base_person})`, mine.base_person >= F.MIN_VOUCHER_BASE],
          [`A free vouch place of 3 (yours: ${mine.vouches_out.length} in use${waits.length ? `, ${waits.length} waiting after a take-back` : ""})`, used < F.MAX_VOUCHES_OUT],
          ["Neither wallet is an agent", !isAgentW(mine) && !isAgentW(w)],
        ];
        if (used >= F.MAX_VOUCHES_OUT && waits.length && mine.vouches_out.length < F.MAX_VOUCHES_OUT) {
          checks.push([`The next place frees on ${new Date(waits[0] * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`, false]);
        }
        act.append(el("ul", { class: "rules", "aria-label": "Can you vouch" }, checks.map(([t, ok]) => el("li", { class: ok ? "yes" : "no" }, icon(ok ? "check" : "x"), t))));
        for (const b of blockers.filter(b => !/vouch for 3 wallets|no place is free|base person score is|facts are not on chain|is an agent/.test(b))) act.append(el("p", { class: "muted small" }, b));
        const btn = this.button("Vouch for this wallet", "btn-light", status, card, "Vouch", [this.addr], "Vouched", "act-vouch");
        if (blockers.length) btn.disabled = true;
        act.append(btn, el("p", { class: "cost" }, "A vouch keeps about 0.26 to 0.30 GNOT as a storage deposit, plus the gas fee. Taking it back returns about 0.11 GNOT, and its place stays used for 30 days."));
      }
    }
    act.append(status);
    this.restore(status, card);
    sec.append(act);
    return sec;
  }

  // Agents: two halves, each under its own wallet, in either order
  // The owner's ClaimAgent(agent, label) sits in the owner's list; the agent's AcceptOwner(owner) under the agent.
  // The binding holds once both are on chain. A claim alone does not show on the agent's side, so the agent names
  // its owner itself (the owner can send it a link with ?owner=).
  agentCard() {
    const w = this.w, card = "agent", status = statusLine();
    const sec = el("section", { class: "glass plain card", "aria-labelledby": "ag-h" },
      el("h2", { class: "card-h", id: "ag-h" }, icon("agent"), "Agents"),
      el("p", { class: "card-sub" }, "A wallet run by software can be bound to the person who answers for it: the owner claims it, and the agent accepts that owner with its own key, in either order. A bound agent scores 0 as a person."));
    if (!w) { sec.append(el("p", { class: "muted small" }, this.chainErr?.calm ? "Agent links appear here once the realm is live." : "Agent links show when the chain can be read.")); return sec; }
    const mineHere = this.isMe, act = !noWalletHere();
    const who = a => el("a", { href: `?wallet=${a}`, title: a, class: "mono" }, short(a, 10, 6));
    // this wallet as an agent: the owner it accepts, bound once that owner claims it too
    if (w.agent) {
      const a = w.agent;
      sec.append(el("p", null, a.accepted ? "This wallet is an agent of " : "This wallet accepts ", who(a.owner),
        a.accepted ? (a.label ? ` (${a.label}).` : ".") : " as its owner. The binding holds once that wallet claims it."));
      if (mineHere && act) {
        sec.append(this.button(a.accepted ? "Release from its owner" : "Withdraw the acceptance", "btn-danger", status, card, "ReleaseAgent", [this.addr], a.accepted ? "Released from its owner" : "Acceptance withdrawn", "act-release-self"));
      } else if (act && me.state === "ready" && me.addr === a.owner) {
        if (a.accepted) sec.append(this.button("Release this agent", "btn-danger", status, card, "ReleaseAgent", [this.addr], "Agent released", "act-release-owner"));
        else sec.append(el("p", { class: "muted small" }, "It accepts your wallet: claim it from ", el("a", { href: `?wallet=${me.addr}` }, "your own page"), " to bind it."));
      }
    }
    // this wallet as an owner: its claims, each accepted or waiting for the agent
    if (w.agents.length) {
      const n = w.agents.filter(x => x.accepted).length;
      sec.append(el("p", { class: "muted small" }, n ? `It answers for ${plural(n, "agent")}.` : "", w.agents.length > n ? ` ${plural(w.agents.length - n, "claim")} waiting for the agent's acceptance.` : ""),
        el("ul", { class: "people", "aria-label": "Its agents" }, w.agents.map(x => el("li", { class: "person-row" },
          el("a", { href: `?wallet=${x.agent}`, title: x.agent }, short(x.agent, 12, 6), x.label ? ` ${x.label}` : ""),
          mineHere && act
            ? this.button(x.accepted ? "Release" : "Cancel claim", "btn-ghost btn-sm", status, card, "ReleaseAgent", [x.agent], x.accepted ? "Agent released" : "Claim cancelled", `act-rel-${x.agent.slice(-8)}`)
            : el("span", { class: `chip ${x.accepted ? "cold" : "off"}` }, x.accepted ? "bound" : "waiting")))));
      const waiting = w.agents.filter(x => !x.accepted);
      if (mineHere && waiting.length) {
        const link = new URL(`?wallet=${waiting[0].agent}&owner=${this.addr}`, location.href).href;
        sec.append(el("div", { class: "note" }, icon("link"), el("div", null,
          el("p", null, "The agent accepts with its own key. Send it this link: its page opens with your address filled in."),
          el("div", { class: "addr-line" }, el("span", { class: "hash", id: "agent-link" }, link), copyBtn(link, "the link for the agent")))));
      }
    } else if (!w.agent) sec.append(el("p", { class: "muted small" }, "No owner and no agents."));
    if (mineHere) {
      if (!act) sec.append(el("div", { class: "act" }, phoneNote()));
      else {
        if (!w.agent && !w.agents.length) sec.append(this.acceptForm(status, card));
        if (!isAgentW(w) && !w.agent) sec.append(this.claimForm(status, card));
      }
    }
    sec.append(status);
    this.restore(status, card);
    return sec;
  }

  // the agent's half: name the owner and accept it (the link an owner sends fills it in)
  acceptForm(status, card) {
    const box = el("div", { class: "act" }, el("h3", null, "Answer to an owner"),
      el("p", { class: "muted small" }, "If this wallet is run by software, name the wallet that answers for it. It scores 0 as a person once both sides agree."));
    const pre = readAddress(this.ownerHint || "");
    const hint = pre.g1 && !pre.from && pre.g1 !== this.addr ? pre.g1 : "";
    const o = el("input", { class: "input", id: "accept-owner", type: "text", autocomplete: "off", spellcheck: "false", placeholder: "g1... of the owner", maxlength: "64" });
    const seen = el("p", { class: "cost", id: "accept-seen", "aria-live": "polite" });
    const go = el("button", { class: "btn btn-light", id: "accept-go", type: "button" }, "Accept as owner");
    let t = 0;
    const look = async () => {
      const r = readAddress(o.value);
      if (r.error || r.from || r.g1 === this.addr) { seen.textContent = ""; return; }
      seen.textContent = "Reading that wallet's claims";
      try {
        const ow = await walletOf(r.g1);
        if (o.value.trim() !== r.g1 && readAddress(o.value).g1 !== r.g1) return;
        seen.textContent = ow.agents.some(x => x.agent === this.addr) ? "That wallet claims this one: accepting binds them." : "That wallet has not claimed this one yet: the binding holds once it does.";
      } catch { seen.textContent = ""; }
    };
    o.addEventListener("input", () => { clearTimeout(t); t = setTimeout(look, 350); });
    // a link names an owner: it is filled in only when that wallet already claims this one, and the page says so
    if (hint) walletOf(hint).then(ow => {
      if (!ow.agents.some(x => x.agent === this.addr) || o.value) return;
      o.value = hint;
      seen.textContent = "From the link: that wallet claims this one. Accepting binds them, and this wallet then scores 0 as a person: accept only if it is software that owner runs.";
    }).catch(() => {});
    go.addEventListener("click", () => {
      const r = readAddress(o.value);
      if (r.error || r.from) { status.set(r.error || "Paste the owner's g1 address.", "bad"); o.focus(); return; }
      if (r.g1 === this.addr) { status.set("A wallet cannot own itself.", "bad"); o.focus(); return; }
      this.act(go, status, card, "AcceptOwner", [r.g1], "Owner accepted");
    });
    box.append(el("div", { class: "act-form one" }, el("div", { class: "field" }, el("label", { for: "accept-owner" }, "Owner address"), o), go), seen,
      el("p", { class: "cost" }, "Accepting keeps about 0.11 to 0.21 GNOT as a storage deposit, plus the gas fee; returned on release."));
    return box;
  }

  // the owner's half: claim a wallet as an agent
  claimForm(status, card) {
    const box = el("div", { class: "act" }, el("h3", null, "Claim an agent"));
    const a = el("input", { class: "input", id: "claim-addr", type: "text", autocomplete: "off", spellcheck: "false", placeholder: "g1... of the agent wallet", maxlength: "64" });
    const l = el("input", { class: "input", id: "claim-label", type: "text", autocomplete: "off", placeholder: "Label, like trading bot", maxlength: String(F.MAX_LABEL) });
    const go = el("button", { class: "btn btn-light", id: "claim-go", type: "button" }, "Claim");
    go.addEventListener("click", () => {
      const ra = readAddress(a.value);
      if (ra.error || ra.from) { status.set(ra.error || "Paste the agent's g1 address.", "bad"); a.focus(); return; }
      if (ra.g1 === this.addr) { status.set("A wallet cannot own itself.", "bad"); a.focus(); return; }
      if (!F.LABEL_OK.test(l.value)) { status.set("Label: up to 48 letters, digits, spaces, dots, dashes or underscores.", "bad"); l.focus(); return; }
      this.act(go, status, card, "ClaimAgent", [ra.g1, l.value], "Agent claimed. It binds once the agent accepts with its own key");
    });
    box.append(el("div", { class: "act-form" },
      el("div", { class: "field" }, el("label", { for: "claim-addr" }, "Agent address"), a),
      el("div", { class: "field" }, el("label", { for: "claim-label" }, "Label (shown once bound)"), l), go),
      el("p", { class: "cost" }, "A claim keeps about 0.2 to 0.3 GNOT as a storage deposit, plus the gas fee; returned when the link is released."));
    return box;
  }

  twinCard() {
    const row = (label, a) => el("div", { class: "twin" }, el("span", { class: "lbl" }, label), el("span", { class: "hash" }, a), copyBtn(a, `the ${label} address`));
    return el("section", { class: "glass plain card", "aria-labelledby": "tw-h" },
      el("h2", { class: "card-h", id: "tw-h" }, icon("key"), "Same key, other chains"),
      el("p", { class: "card-sub" }, "One seed gives the same 20 bytes on every Cosmos-style chain. Vero reads these addresses for the AtomOne and Cosmos Hub facts."),
      el("div", { class: "twins" }, row("AtomOne", twin(this.addr, "atone")), row("Cosmos Hub", twin(this.addr, "cosmos"))));
  }

  // The proof, recomputed in this browser
  proofCard() {
    const sec = el("div", { class: "glass card sec-proof" },
      el("h2", { class: "card-h", id: "pf-h" }, icon("proof"), "The proof, checked in your browser"),
      el("p", { class: "card-sub" }, "This wallet's leaf, hashed with SHA-256 here and combined with its sibling hashes up to the root. The realm runs the same check (gno's crypto/merkle) when the facts are proven."));
    this.proofBox = el("div", { id: "proof" });
    sec.append(this.proofBox);
    if (!this.facts) this.proofBox.append(el("p", { class: "muted small" }, this.snap ? "No leaf: this wallet is not in the snapshot." : this.snapErr));
    else if (this.proofErr) this.proofBox.append(el("div", { class: "verdict bad" }, icon("x"), el("p", null, this.proofErr)));
    else this.proofBox.append(loading("Building the tree from the published leaves"));
    return sec;
  }
  async proveIt() {
    if (!this.facts) return;
    try {
      this.proof = await this.snap.proof(this.addr);
      this.walked = await walk(this.proof.leaf, this.proof.index, this.proof.total, this.proof.aunts);
    } catch (e) {
      this.walked = null;
      this.proofErr = e.message || "The proof could not be built.";
      if (!this.dead) document.getElementById("proof")?.replaceChildren(el("div", { class: "verdict bad" }, icon("x"), el("p", null, this.proofErr)));
      return;
    }
    if (!this.dead) this.paintProof(true);
  }
  paintProof(animate) {
    const p = this.proof, wk = this.walked, box = document.getElementById("proof");
    if (!box || !p || !wk) return;
    const onChain = this.st?.roots?.find(r => r.root === wk.root);
    const match = wk.root === p.root;
    const hx = h => [el("span", { class: "hs" }, shortHash(h, 12)), el("span", { class: "hf" }, h)];
    const list = el("ol", { class: "proof", "aria-label": "From the leaf up to the root" });
    const hops = [];
    hops.push(el("li", { class: "hop" }, el("span", { class: "hop-n" }, "L"),
      el("div", null, el("p", { class: "hop-t" }, "Leaf hash", el("span", null, `index ${fmt(p.index)} of ${fmt(p.total)}`)), el("p", { class: "hop-h", title: wk.leaf }, hx(wk.leaf)))));
    wk.steps.forEach((s, i) => {
      const last = i === wk.steps.length - 1;
      hops.push(el("li", { class: `hop${last ? " root" : ""}${last && onChain ? " match" : ""}` }, el("span", { class: "hop-n" }, last ? icon("check") : String(i + 1)),
        el("div", null,
          el("p", { class: "hop-t" }, last ? "Root" : `Step ${i + 1}`, el("span", null, `with the sibling on the ${s.side}`)),
          el("p", { class: "hop-s", title: s.sibling }, "+ ", hx(s.sibling)),
          el("p", { class: "hop-h", title: s.hash }, "= ", hx(s.hash)))));
    });
    if (!wk.steps.length) hops[0].classList.add("root");
    list.append(...hops);
    let verdict;
    if (!match) verdict = el("div", { class: "verdict bad" }, icon("x"), el("p", null, "The path does not end at the published root. Do not use this proof."));
    else if (onChain) verdict = el("div", { class: "verdict ok" }, icon("check"), el("p", null, `The path ends at ${shortHash(wk.root, 10)}, the root posted on ${config.chainId} for gnoland-1 height ${fmt(onChain.height)}. These facts are exactly what the oracle committed to.`));
    else if (this.st) verdict = el("div", { class: "verdict warn" }, icon("info"), el("p", null, `The path ends at the published root ${shortHash(wk.root, 10)}, which is not among the roots on ${config.chainId} right now.`));
    else verdict = el("div", { class: "verdict warn" }, icon("info"), el("p", null, `The path ends at the published root ${shortHash(wk.root, 10)}. ${this.stErr?.calm ? `Vero's realm ${this.stErr.kind === "parked" ? `waits for approval on ${config.chainId}` : `is not on ${config.chainId} yet`}, so there is no root on chain to hold it against.` : "The chain could not be read to hold it against the root posted there."}`));
    const full = el("button", { class: "btn btn-ghost btn-sm", type: "button" }, "Show the full hashes");
    full.addEventListener("click", () => { const on = list.classList.toggle("full"); full.textContent = on ? "Show short hashes" : "Show the full hashes"; });
    // the realm's own Check of the same proof: a read, nothing signed or stored
    const asked = el("p", { class: "status", role: "status", "aria-live": "polite" });
    const ask = el("button", { class: "btn btn-ghost btn-sm", type: "button", id: "ask-realm" }, icon("shield"), "Ask the realm to check it");
    ask.addEventListener("click", async () => {
      ask.disabled = true;
      asked.className = "status"; asked.replaceChildren(el("span", { class: "spin", "aria-hidden": "true" }), "Asking the realm");
      try {
        const r = await check(p, { fresh: true });
        const ok = r.ok && r.wallet === this.addr;
        asked.className = `status ${ok ? "ok" : "bad"}`;
        asked.replaceChildren(ok ? `The realm's Check: valid for this wallet, person ${r.person}, contribution ${r.contribution}. Nothing was stored.` : "The realm's Check refused this proof.");
      } catch (e) { asked.className = "status"; asked.textContent = chainNote(e); }
      ask.disabled = false;
    });
    const can = !!onChain;
    box.replaceChildren(el("div", { class: "proof-grid" },
      el("div", { class: "proof-side" },
        el("p", { class: "eyebrow" }, "The leaf, as published"), el("p", { class: "leaf-box" }, p.leaf),
        verdict,
        el("p", { class: "muted small" }, `${wk.steps.length} steps: at each one, this browser hashes the running value with the sibling hash the proof carries, left or right as the tree's shape says. The same leaf, index and hashes are what Prove takes.`),
        el("div", { class: "row" }, full, can ? ask : null), can ? asked : null),
      list));
    if (animate && !reduced()) {
      hops.forEach((h, i) => setTimeout(() => h.classList.add("lit"), 70 * i));
    } else hops.forEach(h => h.classList.add("lit"));
  }

  // Actions
  // what stands between this browser and signing, as an element (a note, a switch, a connect), or null
  gate(connectToo = true) {
    if (noWalletHere()) return phoneNote();
    if (me.state === "wrong-network") return el("div", null, el("div", { class: "row" }, el("button", { class: "btn btn-sm", type: "button", onclick: () => switchNetwork() }, "Switch network"),
      el("span", { class: "muted small" }, `Adena is on ${me.networkName}; Vero is on ${config.chainId}. Nothing is sent until they match.`)),
      me.error ? el("p", { class: "status bad" }, me.error) : null);
    if (connectToo && me.state !== "ready") {
      const why = me.state === "missing" ? "This browser has no Adena extension. Add it, then reload." : me.error;
      return el("div", null, el("div", { class: "row" }, el("button", { class: "btn btn-sm", type: "button", onclick: () => connect() }, icon("wallet"), "Connect Adena"),
        el("span", { class: "muted small" }, "to act from your own wallet")), why ? el("p", { class: "status bad" }, why) : null);
    }
    return null;
  }
  // anyone may act here: the button connects first when needed
  actionOr(make) { return this.gate(false) || make(); }
  restore(status, card) { const f = this.flash[card]; if (f) status.set(f.text, f.kind); }
  button(text, cls, status, card, func, args, done, id) {
    const b = el("button", { class: `btn ${cls}`, type: "button", id: id || undefined }, text);
    b.addEventListener("click", () => this.act(b, status, card, func, args, done));
    if (me.state === "wrong-network") b.disabled = false;
    return b;
  }
  // null when the wallet can sign, else what stands in the way, in plain words
  async ready(say) {
    if (me.state === "ready") return null;
    if (noWalletHere()) return "Wallet actions need Adena in a desktop browser.";
    if (me.state !== "wrong-network") { say("Allow Vero in the Adena popup", "busy"); await connect(); }
    if (me.state === "ready") return null;
    if (me.state === "wrong-network") return `Adena is on ${me.networkName}. Switch it to ${me.want}, then try again.`;
    if (me.state === "missing") return "This browser has no Adena extension. Add it, then reload.";
    return me.error || "Adena did not connect.";
  }
  async act(btn, status, card, func, argsOrFn, done) {
    if (this.busy) { status.set("Another transaction is open in Adena. Finish it there first.", "bad"); return; }
    this.busy = true; this.flash = {};
    btn.classList.add("busy"); btn.disabled = true;
    const say = (text, kind = "") => { this.flash = { [card]: { text, kind } }; status.set(text, kind); };
    // the page stays busy (its buttons off) until the chain has been read again, so nothing is signed twice
    const end = () => {
      this.busy = false; btn.classList.remove("busy"); btn.disabled = false;
      if (this.stale && !this.dead) { this.stale = false; this.draw(); }
      else if (btn.isConnected && (!document.activeElement || document.activeElement === document.body)) btn.focus({ preventScroll: true });
    };
    const before = this.mark(func);
    const stop = await this.ready(say);
    if (stop) { say(stop, "bad"); return end(); }
    let args;
    try { args = typeof argsOrFn === "function" ? await argsOrFn() : argsOrFn; }
    catch (e) { say(e.message || "The proof could not be built.", "bad"); return end(); }
    say("Review the transaction in Adena and sign it", "busy");
    let r;
    try { r = await call(func, args); }
    catch (e) {
      if (this.dead) return;
      const words = e instanceof TxError ? e.message : (e.message || "Something went wrong.");
      if (!e.asked) { say(words, "bad"); return end(); }
      // Adena was asked: it may have sent the transaction whatever it answered, so read the chain before anything else
      say(`${words} Reading the chain to be sure.`, "busy");
      const changed = await this.refresh(func, before, e.slow ? 8 : 4);
      if (this.dead) return;
      this.flash = { [card]: changed ? { text: `${done}: the chain shows it, whatever Adena said.`, kind: "ok" } : { text: words, kind: "bad" } };
      this.busy = false; btn.classList.remove("busy");
      this.draw();
      return;
    }
    if (this.dead) return;
    if (r.confirmed) {
      say(`${done}. Reading the chain`, "busy"); toast(done, "ok");
      this.flash = { [card]: { text: `${done}.${r.hash ? ` Transaction ${r.hash.slice(0, 12)}...` : ""}`, kind: "ok" } };
    } else say("Sent. Adena replied before any block included it, so the page is looking for it on chain.", "busy");
    const changed = await this.refresh(func, before);
    if (this.dead) return;
    if (!r.confirmed) {
      this.flash = { [card]: changed ? { text: `${done}.`, kind: "ok" } : { text: "Sent, but the chain shows no change yet. It may still go through: check this page again in a minute.", kind: "bad" } };
    }
    this.busy = false;
    this.draw();
    const h = document.getElementById({ prove: "pv-h", vouch: "vo-h", agent: "ag-h" }[card]);
    if (h && (!document.activeElement || document.activeElement === document.body)) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
  }
  // the part of this wallet's on-chain state an action changes: only a change there counts as that action done
  mark(func, w = this.w) {
    if (!w) return "";
    if (func === "Prove") return JSON.stringify([w.proven, w.root, w.height]);
    if (func === "Vouch" || func === "Unvouch") return JSON.stringify(w.vouches_in.map(v => v.from));
    return JSON.stringify([w.agent && [w.agent.owner, w.agent.accepted], w.agents.map(a => [a.agent, a.accepted])]);
  }
  // the chain answers a moment after the transaction: read until that part changed (true), or give up (false)
  async refresh(func, before, tries = 8) {
    let changed = false;
    for (let i = 0; i < tries && !this.dead; i++) {
      await sleep(i ? 1500 : 600);
      try {
        const w = await walletOf(this.addr, { fresh: true });
        if (this.mark(func, w) !== before) { this.w = w; changed = true; break; }
        this.w = w;
      } catch {}
    }
    if (this.dead) return changed;
    try { this.st = await status({ fresh: true }); } catch {}
    await this.loadMine(true);
    return changed;
  }
}

function phoneNote() {
  return el("p", { class: "note", role: "note" }, icon("phone"), el("span", null, "Needs Adena in a desktop browser. Everything else on this page works here."));
}
function twin(g1, hrp) { const d = decode(g1); return d ? encode(hrp, d.bytes) : ""; }

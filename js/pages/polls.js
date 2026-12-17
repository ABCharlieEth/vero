// The example realm: people-only polls. A list of the newest polls, one poll with its results, voting (with the
// facts already on chain, or with the wallet's own proof carried into the vote), and opening a poll. Poll text
// comes from the chain: it is shown as text only, and only when it keeps to the poll realm's own character rule.
import { el, icon, fmt, short, loading, emptyState, statusLine, toast, sleep, plural, setVar } from "../ui.js";
import { config, gnowebLink, onNetwork } from "../config.js";
import { pollCount, pollResults, voteOf, walletOf, forget, chainNote, status as chainStatus } from "../chain.js";
import { snapshot } from "../data.js";
import * as F from "../formula.js";
import { wallet as me, onWallet, connect, switchNetwork, call, noWalletHere, TxError } from "../adena.js";

const SHOWN = 12;

export async function render(main, { value }, ctx) {
  if (!config.poll) return elsewhere(main);
  if (ctx.key === "poll") {
    const id = /^\d{1,4}$/.test(value) ? +value : 0;
    if (!id) { main.append(emptyState("Polls", "No such poll", "A poll is named by its number.", el("a", { class: "btn", href: "?polls" }, "All polls"))); return; }
    document.title = `Poll ${id}: Vero`;
    return one(main, id, ctx);
  }
  return list(main, ctx);
}

// On mainnet the example is not deployed: it lives on the testnet, where trying it costs no real GNOT.
function elsewhere(main) {
  main.append(el("section", { class: "wrap page-h" },
    el("p", { class: "eyebrow" }, "Example realm"),
    el("h1", null, "People-only polls"),
    el("p", { class: "lede" }, "The example poll realm runs on the testnet (onyx-1), where trying it costs no real GNOT. The oracle itself is on mainnet too, at the same path, so a mainnet realm gates votes with it the same way."),
    el("div", { class: "row" },
      el("a", { class: "btn btn-light", href: onNetwork("test") }, "Open the polls on the testnet"),
      el("a", { class: "btn", href: "?builders#poll-code" }, "Read its code"))));
}

function intro() {
  return el("section", { class: "wrap page-h" },
    el("p", { class: "eyebrow" }, "Example realm"),
    el("h1", null, "People-only polls"),
    el("p", { class: "lede" }, "One vote per wallet, and only when Vero scores it as a person at the poll's bar: a script with a thousand fresh keys gets no say, and a registered agent never votes. Built on the oracle in about a hundred lines of Gno."),
    el("p", { class: "muted small" }, el("a", { href: gnowebLink(config.poll), rel: "noopener" }, "The poll realm on gnoweb"), ", ", el("a", { href: "?builders#poll-code" }, "its code"), "."));
}

async function list(main, { isCurrent }) {
  const box = el("div", { class: "polls" }, loading("Reading the polls"));
  const openSec = el("div");
  main.append(intro(), el("section", { class: "wrap", "aria-labelledby": "pl-h" }, el("h2", { id: "pl-h", class: "vh" }, "Polls"), box), el("section", { class: "wrap sec", "aria-labelledby": "op-h" }, openSec));
  let live = false;
  const busy = { on: false };  // while an Open is under way, a wallet event must not replace the form under it
  const drawOpen = () => { if (live && !busy.on) openSec.replaceChildren(openCard(() => { forget(); list2(); }, busy)); };
  const off = onWallet(() => drawOpen());
  async function list2() {
    let n;
    try { n = await pollCount({ fresh: true }); }
    catch (e) { if (isCurrent()) box.replaceChildren(el("div", { class: `note${e.calm ? "" : " warn"}` }, icon(e.calm ? "clock" : "warn"), el("p", null, chainNote(e, "The poll realm")))); return; }
    if (!isCurrent()) return;
    if (!live) { live = true; drawOpen(); }
    if (!n) { box.replaceChildren(el("p", { class: "note" }, icon("info"), el("span", null, "No polls yet. Open the first one below."))); return; }
    const ids = [];
    for (let id = n; id >= 1 && ids.length < SHOWN; id--) ids.push(id);
    const res = await Promise.allSettled(ids.map(id => pollResults(id)));
    if (!isCurrent()) return;
    box.replaceChildren(...res.map((r, k) => r.status === "fulfilled" ? pollCard(r.value, true) : el("p", { class: "note warn" }, icon("warn"), `Poll ${ids[k]} could not be read.`)));
    if (n > SHOWN) box.append(el("p", { class: "muted small" }, `The ${SHOWN} newest of ${fmt(n)} polls.`));
  }
  await list2();
  return () => off();
}

function pollCard(p, linked, mine = 0) {
  const total = p.votes.reduce((a, b) => a + b, 0);
  return el("article", { class: "glass plain poll" },
    linked ? el("h3", null, el("a", { href: `?poll=${p.id}` }, p.question)) : null,
    el("p", { class: "poll-meta" }, `Poll ${p.id}. A voter needs a person score of ${p.bar}. ${plural(total, "vote")}.`),
    el("ul", { class: "opts" }, p.options.map((o, i) => {
      const li = el("li", { class: `opt${mine === i + 1 ? " mine" : ""}` }, el("span", { class: "opt-t" }, o, mine === i + 1 ? " (your vote)" : ""),
        el("span", { class: "opt-n" }, `${p.votes[i]}${total ? ` (${Math.round((100 * p.votes[i]) / total)}%)` : ""}`));
      setVar(li, "--w", total ? (100 * p.votes[i]) / total : 0);
      return li;
    })));
}

async function one(main, id, { isCurrent }) {
  const box = el("div", null, loading("Reading the poll"));
  main.append(el("section", { class: "wrap page-h" }, el("p", { class: "eyebrow" }, el("a", { href: "?polls" }, "Polls"), ` / ${id}`)), el("section", { class: "wrap" }, box));
  let p;
  try { p = await pollResults(id, { fresh: true }); }
  catch (e) {
    if (!isCurrent()) return;
    box.replaceChildren(el("div", { class: `note${e.calm ? "" : " warn"}` }, icon(e.calm ? "clock" : "warn"), el("p", null, /no such poll/i.test(e.message) ? "There is no poll with this number." : chainNote(e, "The poll realm"))), el("p", null, el("a", { class: "btn", href: "?polls" }, "All polls")));
    return;
  }
  if (!isCurrent()) return;
  const state = { p, mineVote: 0, flash: null, busy: false, dead: false };
  const draw = async () => {
    if (state.dead) return;
    state.mineVote = me.state === "ready" ? await voteOf(id, me.addr, { fresh: true }).catch(() => 0) : 0;
    if (state.dead || !isCurrent()) return;
    box.replaceChildren(el("h1", { class: "poll-q" }, state.p.question),
      el("p", { class: "muted small" }, "Any wallet with a person score of 50 can open a poll: its words are the opener's, not Vero's."),
      el("div", { class: "stack" }, pollCard(state.p, false, state.mineVote), await voteBox(state, id, draw)));
  };
  const off = onWallet(() => { if (!state.busy) draw(); });
  await draw();
  return () => { off(); state.dead = true; };
}

// how the connected wallet may vote here: with its facts on chain, with its own proof, or not at this bar
async function voteBox(state, id, redraw) {
  const p = state.p, status = statusLine();
  const sec = el("section", { class: "glass card", "aria-labelledby": "vt-h" }, el("h2", { class: "card-h", id: "vt-h" }, icon("poll"), "Vote"));
  if (state.flash) status.set(state.flash.text, state.flash.kind);
  if (noWalletHere()) { sec.append(phoneNote()); return sec; }
  if (me.state === "wrong-network") {
    sec.append(el("p", { class: "card-sub" }, `Adena is on ${me.networkName}; this poll is on ${config.chainId}. Nothing is sent until Adena is on ${config.chainId}.`),
      el("button", { class: "btn btn-light", type: "button", onclick: () => switchNetwork() }, "Switch network"));
    if (me.error) sec.append(el("p", { class: "status bad" }, me.error));
    return sec;
  }
  if (me.state !== "ready") {
    sec.append(el("p", { class: "card-sub" }, "Connect the wallet you vote with. The realm checks its person score against this poll's bar."),
      el("button", { class: "btn btn-light", type: "button", onclick: () => connect() }, icon("wallet"), "Connect Adena"));
    const why = me.state === "missing" ? "This browser has no Adena extension. Add it, then reload." : me.error;
    if (why) sec.append(el("p", { class: "status bad" }, why));
    return sec;
  }
  if (state.mineVote) { sec.append(el("p", null, `You voted for "${p.options[state.mineVote - 1] || state.mineVote}". One vote per wallet.`), status); return sec; }
  let w = null, snap = null, st = null;
  try { w = await walletOf(me.addr, { fresh: true }); } catch {}
  try { snap = await snapshot(); } catch {}
  try { st = await chainStatus(); } catch {}
  const agent = !!(w?.agent?.accepted), f = snap ? snap.facts(me.addr) : null;
  // a proof checks only against a root the realm keeps: the published snapshot's root must be posted
  const posted = !!(snap && st?.roots?.some(r => r.root === snap.root));
  let mode = null, estimate = w ? w.person : 0, waitRoot = false;
  if (agent) mode = null;
  else if (w && w.person >= p.bar) mode = "facts";
  else if (f && w) {
    estimate = Math.min(100, F.basePerson(f, !!w.named) + w.vouch_points);
    if (estimate >= p.bar) { if (posted) mode = "proof"; else waitRoot = true; }
  }
  sec.append(el("p", { class: "card-sub" },
    agent ? "Your wallet is a registered agent: agents never vote."
      : !w ? `Your wallet could not be read on ${config.chainId} just now, so this page cannot tell whether it may vote. Reload shortly to check again.`
      : mode === "facts" ? `Your person score on chain is ${w.person}; this poll needs ${p.bar}. Pick an answer.`
      : mode === "proof" ? `Your facts are not on chain at this score yet, so your vote carries your own proof (${estimate} from the snapshot; ${p.bar} needed). The poll checks it with the oracle and stores nothing there.`
      : waitRoot ? `Your snapshot score is ${estimate}, enough for this poll, but ${!st ? `the roots on ${config.chainId} could not be read just now` : st.roots.length ? `this snapshot's root is not among the roots on ${config.chainId} now` : `no root is posted on ${config.chainId} yet`}, so a proof cannot be checked there.`
      : `Your person score is ${estimate}; this poll needs ${p.bar}. ${f ? "" : "Your wallet is not in the snapshot. "}A username and vouches raise it; see your wallet page.`));
  if (mode) {
    const btns = el("div", { class: "vote-btns", role: "group", "aria-label": "Answers" });
    p.options.forEach((o, i) => {
      const b = el("button", { class: "btn", type: "button", id: `vote-${i + 1}` }, o);
      b.addEventListener("click", async () => {
        if (state.busy) return;
        state.busy = true; state.flash = null;
        for (const x of btns.children) x.disabled = true;
        b.classList.add("busy");
        status.set("Review the vote in Adena and sign it", "busy");
        let sent = false, confirmed = false;
        try {
          let args = [String(id), String(i + 1)];
          let func = "Vote";
          if (mode === "proof") { const pr = await snap.proof(me.addr); func = "VoteWithProof"; args = args.concat([pr.leaf, String(pr.index), pr.aunts]); }
          const r = await call(func, args, config.poll);
          sent = true; confirmed = r.confirmed;
          if (confirmed) toast("Vote counted", "ok");
          state.flash = confirmed ? { text: `Vote counted.${r.hash ? ` Transaction ${r.hash.slice(0, 12)}...` : ""}`, kind: "ok" }
            : { text: "Sent. Adena replied before any block included it, so the page is looking for it on chain.", kind: "" };
        } catch (e) {
          sent = !!e.asked;
          state.flash = { text: e instanceof TxError ? e.message : e.message || "Something went wrong.", kind: "bad" };
        }
        // read the chain until the vote shows; longer when Adena may have sent it without saying so
        if (sent) {
          for (let t = 0; t < (confirmed ? 6 : 10) && !state.dead; t++) {
            await sleep(t ? 1200 : 500);
            const mine = await voteOf(id, me.addr, { fresh: true }).catch(() => 0);
            try { state.p = await pollResults(id, { fresh: true }); } catch {}
            if (mine) {
              if (!confirmed) state.flash = { text: state.flash.kind === "bad" ? "The chain shows your vote, whatever Adena said." : "Vote counted.", kind: "ok" };
              break;
            }
          }
          if (!confirmed && state.flash.kind === "") state.flash = { text: "Sent, but the chain shows no vote yet. It may still go through: check this page again in a minute.", kind: "bad" };
        }
        state.busy = false;
        await redraw();
        document.getElementById("vt-h")?.setAttribute("tabindex", "-1");
        document.getElementById("vt-h")?.focus({ preventScroll: true });
      });
      btns.append(b);
    });
    sec.append(btns);
  }
  sec.append(status, el("p", { class: "cost" }, "A vote keeps about 0.1 GNOT as a storage deposit (0.2 with a proof), plus the gas fee."));
  return sec;
}

// open a poll: a person score of 50 on chain, at most 3 polls per wallet
function openCard(after, busy) {
  const status = statusLine();
  const sec = el("div", { class: "glass warm card" }, el("h2", { class: "card-h", id: "op-h" }, icon("poll"), "Open a poll"),
    el("p", { class: "card-sub" }, "It takes a person score of 50 on chain, and a wallet opens at most 3. Text: letters, digits, spaces and . , ? ! ' - only."));
  if (noWalletHere()) { sec.append(phoneNote()); return sec; }
  const q = el("input", { class: "input", id: "open-q", type: "text", maxlength: "140", autocomplete: "off", placeholder: "Lunch at noon?" });
  const o = el("input", { class: "input", id: "open-o", type: "text", maxlength: "220", autocomplete: "off", placeholder: "Yes, No, Later" });
  const bar = el("input", { class: "input", id: "open-bar", type: "number", min: "1", max: "100", value: "50", inputmode: "numeric" });
  const go = el("button", { class: "btn btn-light", id: "open-go", type: "button" }, "Open the poll");
  go.addEventListener("click", async () => {
    if (busy.on) return;
    const question = q.value.trim(), options = o.value.split(/[,|\n]/).map(x => x.trim()).filter(Boolean), b = +bar.value;
    if (!question || question.length > 140 || !F.POLL_TEXT.test(question)) { status.set("The question: 1 to 140 letters, digits, spaces or . , ? ! ' -", "bad"); q.focus(); return; }
    if (options.length < 2 || options.length > 5 || options.some(x => x.length > 40 || !F.POLL_TEXT.test(x))) { status.set("Answers: 2 to 5, split by commas, each up to 40 of the same characters.", "bad"); o.focus(); return; }
    if (!Number.isInteger(b) || b < 1 || b > 100) { status.set("The bar is a person score from 1 to 100.", "bad"); bar.focus(); return; }
    busy.on = true;
    go.disabled = true; go.classList.add("busy");
    const done = (text, kind) => { status.set(text, kind); busy.on = false; go.disabled = false; go.classList.remove("busy"); };
    if (me.state !== "ready") {
      status.set("Allow Vero in the Adena popup", "busy");
      await connect();
      if (me.state !== "ready") return done(me.state === "missing" ? "This browser has no Adena extension. Add it, then reload." : me.state === "wrong-network" ? `Adena is on ${me.networkName}. Switch it to ${config.chainId}, then try again.` : me.error || "Adena did not connect.", "bad");
    }
    try {
      const mine = await walletOf(me.addr, { fresh: true });
      if (mine.agent?.accepted) return done("Your wallet is a registered agent: agents cannot open polls.", "bad");
      if (mine.person < 50) return done(`Opening a poll takes a person score of 50 on chain; yours is ${mine.person}. Bring your facts on chain from your wallet page first.`, "bad");
    } catch {}  // when it cannot be read, the realm decides
    status.set("Review the poll in Adena and sign it", "busy");
    let before = 0;
    try { before = await pollCount({ fresh: true }); } catch {}
    let opened = false, asked = false, failure = "";
    try {
      const r = await call("Open", [question, options.join("|"), String(b)], config.poll);
      asked = true;
      opened = r.confirmed;
    } catch (e) { asked = !!e.asked; failure = e instanceof TxError ? e.message : e.message || "Something went wrong."; }
    // when Adena may have sent it whatever it said, the chain's count decides: never invite a second, duplicate poll
    if (!opened && asked) {
      status.set("Reading the chain to see if the poll opened", "busy");
      for (let t = 0; t < 8 && !opened; t++) {
        await sleep(t ? 1500 : 600);
        try { opened = (await pollCount({ fresh: true })) > before; } catch {}
      }
    }
    if (opened) {
      toast("Poll opened", "ok");
      q.value = ""; o.value = "";
      done(failure ? "Poll opened: the chain shows it, whatever Adena said." : "Poll opened.", "ok");
      after();
    } else done(failure || "Sent, but the chain shows no new poll yet. Check the list again in a minute before you open it again.", "bad");
  });
  sec.append(el("div", { class: "open-form" },
    el("div", { class: "field" }, el("label", { for: "open-q" }, "Question"), q),
    el("div", { class: "row2" },
      el("div", { class: "field" }, el("label", { for: "open-o" }, "Answers, split by commas"), o),
      el("div", { class: "field" }, el("label", { for: "open-bar" }, "Bar (person score)"), bar)),
    el("div", { class: "row" }, go, me.state === "ready" ? el("span", { class: "muted small" }, `As ${short(me.addr, 8, 4)}`) : null)), status,
    el("p", { class: "cost" }, "Opening keeps about 0.3 GNOT as a storage deposit, plus the gas fee."));
  return sec;
}

function phoneNote() {
  return el("p", { class: "note", role: "note" }, icon("phone"), el("span", null, "Needs Adena in a desktop browser. The results read fine here."));
}

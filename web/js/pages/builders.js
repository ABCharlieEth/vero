// For builders: the one-line gate, a claim that carries its own proof, the poll example, the realm's surface,
// reading Vero from a web page, the published files, and rebuilding a root yourself (in this browser or with
// Python). tools/snippets-check.mjs compiles the three Gno blocks against realm/oracle, holds the poll example
// to realm/poll's own code, and runs rebuild.py on a snapshot.
import { el, icon, fmt, codeBlock } from "../ui.js";
import { config, gnowebLink, pollLink, onNetwork, NETWORKS } from "../config.js";
import { latest } from "../data.js";
import { status } from "../chain.js";
import { rootOfText } from "../merkle.js";

export async function render(main) {
  const realm = config.realm;
  const toc = [["gate", "The gate"], ["proof", "Claims with a proof"], ["poll-code", "A working example"], ["api", "The realm API"], ["web", "From a web page"], ["files", "The data files"], ["rebuild", "Rebuild a root"]];
  main.append(
    el("section", { class: "wrap page-h" },
      el("p", { class: "eyebrow cold" }, "For builders"),
      el("h1", null, "Gate on people, not keys"),
      el("p", { class: "lede" }, "One import and one line keep a realm for people. The facts are public, the formula is in the realm's code, and every root can be rebuilt from the published leaves."),
      el("nav", { class: "toc", "aria-label": "On this page" }, toc.map(([id, t]) => el("a", { class: "chip", href: `#${id}` }, t)))),
    el("section", { class: "wrap sec", id: "gate", "aria-labelledby": "gate-h" },
      el("header", { class: "sec-h" }, el("h2", { id: "gate-h" }, "The gate"),
        el("p", { class: "sec-sub" }, "Bind every gate to the caller. cur.Previous() is who called your function: check IsUser() when only people may act (any address can be vouched for, a realm's included), and pass the caller's own address.")),
      el("div", { class: "grid2" },
        codeBlock("Gno", `import vero "${realm}"

// Join lets people in: other realms, agents and wallets under the bar are refused.
func Join(cur realm) {
	caller := cur.Previous()
	if !caller.IsUser() || !vero.IsHuman(caller.Address(), 50) {
		panic("people only")
	}
	// let the caller in
}

// Weigh reads any wallet's two scores and one of its raw facts.
func Weigh(addr address) (person, contribution, gnoDays int) {
	person = vero.PersonScore(addr)             // 0 to 100, vouches included
	contribution = vero.ContributionScore(addr) // 0 to 100
	if facts, ok := vero.FactsOf(addr); ok {    // weigh the raw facts your own way
		gnoDays = facts.GnoDays
	}
	return person, contribution, gnoDays
}`, "go"),
        el("div", { class: "prose" },
          el("p", null, el("strong", null, "IsHuman(addr, bar)"), " is true when the wallet is not a registered agent and its person score, vouches included, is at least the bar. A bar under 1 counts as 1, so a wallet with no evidence never passes."),
          el("p", null, "The scores are read from facts already proven on chain. A wallet whose facts are not there yet can be brought on chain by anyone from its page here, or can carry its own proof into your call (next)."),
          el("p", null, "Weights are fixed per realm version: a realm that gates on a score never sees the formula change under it. ", el("a", { href: "?formula" }, "The formula"), ".")))),
    el("section", { class: "wrap sec", id: "proof", "aria-labelledby": "proof-h" },
      el("header", { class: "sec-h" }, el("h2", { id: "proof-h" }, "Claims with a proof"),
        el("p", { class: "sec-sub" }, "Check(leaf, index, aunts) verifies a proof inside your transaction and stores nothing. Published proofs are public, so always compare the wallet with the caller.")),
      codeBlock("Gno", `import vero "${realm}"

// Claim pays once per wallet that proves a person score of 50 or more.
func Claim(cur realm, leaf string, index int, aunts string) {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic("only a wallet can claim")
	}
	wallet, person, _, ok := vero.Check(leaf, index, aunts)
	if !ok || wallet != caller.Address() {
		panic("bring a valid proof for your own wallet")
	}
	if person < 50 { // an agent's person score is 0
		panic("this drop needs a person score of 50")
	}
	// mark the caller as paid, then pay
}`, "go")),
    el("section", { class: "wrap sec", id: "poll-code", "aria-labelledby": "poll-h" },
      el("header", { class: "sec-h" }, el("h2", { id: "poll-h" }, "A working example: people-only polls"),
        el("p", { class: "sec-sub" }, "The two vote functions of ", el("a", { href: pollLink(), rel: "noopener" }, config.poll || NETWORKS.test.poll), config.poll ? "" : " (on the testnet)", ", word for word. ", el("a", { href: config.poll ? "?polls" : onNetwork("test", "?polls") }, "Use the polls"), ".")),
      codeBlock("Gno", `// Vote counts the caller's vote for option (1 to the number of options), once per wallet,
// if Vero scores the caller as a person at the poll's bar. Agents never pass.
func Vote(cur realm, id, option int) {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic(errNotUser)
	}
	p := pollOf(id)
	if !vero.IsHuman(caller.Address(), p.bar) {
		panic(errNotPerson)
	}
	p.count(id, caller.Address(), option)
}

// VoteWithProof is Vote for a wallet whose facts are not on chain yet: it carries its own
// leaf, index and proof from the latest Vero snapshot, checked here and not stored.
func VoteWithProof(cur realm, id, option int, leaf string, index int, aunts string) {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic(errNotUser)
	}
	p := pollOf(id)
	wallet, person, _, ok := vero.Check(leaf, index, aunts)
	switch {
	case !ok:
		panic(errBadProof)
	case wallet != caller.Address():
		panic(errProofFor)
	case person < p.bar: // an agent's person score is 0
		panic(errNotPerson)
	}
	p.count(id, caller.Address(), option)
}`, "go")),
    apiSection(realm),
    webSection(realm),
    filesSection(),
    rebuildSection());
}

function apiSection(realm) {
  const rows = [
    ["Gate", "IsHuman(addr, bar) bool", "Not an agent and a person score of at least bar."],
    ["Scores", "PersonScore(addr) int", "0 to 100: base plus vouches."],
    ["", "BasePersonScore(addr) int", "Facts and username only: what a voucher needs 50 of."],
    ["", "VouchPoints(addr) int", "0 to 15: 5 per voucher that counts now."],
    ["", "ContributionScore(addr) int", "0 to 100."],
    ["", "FactsOf(addr) (Facts, bool)", "The raw facts and the gnoland-1 height they were read at."],
    ["", "Check(leaf, index, aunts) (address, int, int, bool)", "Verifies a proof and scores it; stores nothing."],
    ["Anyone", "Prove(leaf, index, aunts) address", "Brings a wallet's facts on chain."],
    ["", "Vouch(target), Unvouch(target)", "A wallet at base 50 or more vouches for up to 3."],
    ["", "ClaimAgent(agent, label)", "The owner's half of an agent link."],
    ["", "AcceptOwner(owner)", "The agent's half, with its own key."],
    ["", "ReleaseAgent(agent)", "Either side ends a link or a pending claim."],
    ["Reads", "Latest() (root, total, height, inputs)", "The newest posted snapshot."],
    ["", "Status() string, Wallet(addr) string", "JSON for apps, plain ASCII."],
    ["", "AgentOwner, AgentsOf, Vouchers, VouchesBy, ProvenCount, IsAttester, Admin", ""],
    ["Attester", "PostRoot(rootHex, total, height, inputs)", "Posts a snapshot's root; only roots."],
    ["Admin", "AddAttester, RemoveAttester, SetAdmin, AcceptAdmin", "Manages attesters, never facts or scores."],
  ];
  return el("section", { class: "wrap sec", id: "api", "aria-labelledby": "api-h" },
    el("header", { class: "sec-h" }, el("h2", { id: "api-h" }, "The realm API"),
      el("p", { class: "sec-sub" }, el("code", { class: "inline-code" }, realm), ` on ${config.chainId}, and at the same path on ${config.net === "main" ? "the testnet (onyx-1)" : "mainnet (gnoland-1)"}. `, el("a", { href: gnowebLink(realm), rel: "noopener" }, "Its own page on gnoweb"), " has a wallet check, the formula and forms for Prove and Vouch.")),
    el("div", { class: "glass plain card scroll-x" }, el("table", { class: "api" },
      el("thead", null, el("tr", null, el("th", { scope: "col" }, "Kind"), el("th", { scope: "col" }, "Function"), el("th", { scope: "col" }, "What it does"))),
      el("tbody", null, rows.map(([k, f, d]) => el("tr", null, el("td", null, k), el("td", null, el("code", null, f)), el("td", null, d)))))),
    el("p", { class: "muted small" }, "Events: RootPosted, FactsProven, Vouched, Unvouched, VouchDropped, AgentClaimed, AgentAccepted, AgentReleased, AttesterAdded, AttesterRemoved, AdminOffered, AdminChanged."));
}

function webSection(realm) {
  return el("section", { class: "wrap sec", id: "web", "aria-labelledby": "web-h" },
    el("header", { class: "sec-h" }, el("h2", { id: "web-h" }, "From a web page"),
      el("p", { class: "sec-sub" }, "This site has no server: it reads the chain's public RPC straight from your browser, with vm/qeval. Any page can do the same.")),
    codeBlock("JavaScript", `// one read of the oracle over the chain's JSON-RPC (CORS is open)
async function qeval(expr) {
  const data = btoa("${realm}." + expr);
  const r = await fetch("${config.rpc}", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path: "vm/qeval", data } }),
  });
  const res = (await r.json()).result.response.ResponseBase;
  return atob(res.Data); // like ("{\\"address\\":...}" string): a Go-quoted JSON string
}
const out = await qeval('Wallet("g1...")');
const wallet = JSON.parse(JSON.parse(out.slice(1, out.lastIndexOf(" string)"))));`, "js"),
    el("p", { class: "muted small" }, "Wallet(addr) answers: address, proven, facts, root, height, person, contribution, base_person, username, agent, agents, vouches_in, vouches_out, vouch_points. Every string in it is plain ASCII with <, > and & escaped; still, treat names and labels as data, never as markup."));
}

function filesSection() {
  const box = el("ul", { class: "files" }, el("li", null, icon("file"), el("p", null, "Reading latest.json")));
  latest().then(m => {
    const now = document.getElementById("root-now");
    if (now) now.textContent = `${m.root} (gnoland-1 height ${fmt(m.height)})`;
    const f = (path, what) => el("li", null, icon("file"), el("div", null, el("a", { href: `${config.data}${path}` }, `snapshots/${path}`), el("p", null, what)));
    box.replaceChildren(...[
      f("latest.json", `The newest snapshot: height ${fmt(m.height)}, root, total, time, format and the path of its leaves.`),
      f(m.leaves, `${fmt(m.total)} leaves, one wallet a line, sorted: v1;g1...;gs=..;gd=..;... with the 13 facts in a fixed order. The tree is built over these exact bytes.`),
      f(`${m.height}/snapshot.json`, "Root, total, gnoland-1 height and block time of this snapshot."),
      m.cohorts ? f(m.cohorts, "Counts for the simulator: how claimants of past airdrops score, per band of person scores. Never a list of wallets.") : null,
    ].filter(Boolean));
  }).catch(e => box.replaceChildren(el("li", null, icon("warn"), el("p", null, e.message))));
  return el("section", { class: "wrap sec", id: "files", "aria-labelledby": "files-h" },
    el("header", { class: "sec-h" }, el("h2", { id: "files-h" }, "The data files"),
      el("p", { class: "sec-sub" }, "Published with this site. Scores, percentiles and proofs on these pages are computed in your browser from them.")),
    el("div", { class: "glass plain card" }, box));
}

function rebuildSection() {
  const out = el("div", { class: "rebuild-out", role: "status", "aria-live": "polite" });
  const btn = el("button", { class: "btn btn-light", type: "button", id: "rebuild-go" }, icon("proof"), "Rebuild the root in this browser");
  btn.addEventListener("click", async () => {
    btn.disabled = true; btn.classList.add("busy");
    out.replaceChildren(el("p", { class: "status busy" }, "Downloading the leaves"));
    const t0 = performance.now();
    try {
      const m = await latest();
      const r = await fetch(config.data + m.leaves, { cache: "no-store", credentials: "omit" });
      if (!r.ok) throw new Error("Could not download the leaves.");
      const res = await rootOfText(await r.text());
      const ms = Math.round(performance.now() - t0);
      let st = null;
      try { st = await status({ fresh: true }); } catch {}
      const onChain = st?.roots?.find(x => x.root === res.root);
      const ok = res.root === m.root;
      out.replaceChildren(el("div", { class: `verdict ${ok && onChain ? "ok" : ok ? "warn" : "bad"}` }, icon(ok ? "check" : "x"), el("p", null,
        `${fmt(res.count)} leaves give ${res.root} in ${fmt(ms)} ms. `,
        !ok ? "That is not the root latest.json names: do not trust these files." :
          onChain ? `It is the root posted on ${config.chainId} for gnoland-1 height ${fmt(onChain.height)}.` :
            st ? `It is not among the roots on ${config.chainId} right now.` : "The chain could not be read to compare.")));
    } catch (e) { out.replaceChildren(el("div", { class: "verdict bad" }, icon("x"), el("p", null, e.message))); }
    btn.disabled = false; btn.classList.remove("busy");
  });
  return el("section", { class: "wrap sec", id: "rebuild", "aria-labelledby": "rebuild-h" },
    el("header", { class: "sec-h" }, el("h2", { id: "rebuild-h" }, "Rebuild a root yourself"),
      el("p", { class: "sec-sub" }, "Download the leaves, hash them into the tree gno's crypto/merkle checks, and compare with the root the realm returns from Latest(). Leaf hash SHA-256(0x00 || leaf), inner hash SHA-256(0x01 || left || right), split at the largest power of two below the count.")),
    el("div", { class: "glass warm card" }, el("div", { class: "row" }, btn), out),
    el("div", { class: "grid2 stack" },
      codeBlock("rebuild.py", `# the root over a published leaves.txt (the Tendermint simple tree gno's crypto/merkle checks)
import hashlib, sys

def split(n):
    k = 1 << (n.bit_length() - 1)
    return k >> 1 if k == n else k

def root(leaves):
    if len(leaves) == 1:
        return hashlib.sha256(b"\\x00" + leaves[0]).digest()
    k = split(len(leaves))
    return hashlib.sha256(b"\\x01" + root(leaves[:k]) + root(leaves[k:])).digest()

leaves = open(sys.argv[1], "rb").read().split(b"\\n")
if leaves[-1] == b"":
    leaves.pop()  # the file ends with a newline
print(len(leaves), "leaves, root", root(leaves).hex())`, "py"),
      codeBlock("Shell", `curl -sO ${config.site}snapshots/<height>/leaves.txt
python3 rebuild.py leaves.txt
gnokey query vm/qeval -remote ${config.rpc} \\
  -data '${config.realm}.Latest()'`, "sh")),
    el("p", { class: "muted small" }, "Each snapshot reads every wallet's history up to one gnoland-1 height, and on AtomOne up to that block's time. GovDAO membership, the validator set and package imports are read as they stand when it is built. Root in use: ", el("span", { class: "hash", id: "root-now" }, "..."), "."));
}

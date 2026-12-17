// About: an open project, the oracle's key and how to check every root it posts, privacy, and the limits.
import { el, icon, fmt, shortHash, copyBtn } from "../ui.js";
import { config, gnowebLink } from "../config.js";
import { status, isAttester, chainNote } from "../chain.js";
import { latest } from "../data.js";

export async function render(main, _, { isCurrent }) {
  const keyState = el("p", { class: "muted small" }, "Reading the chain");
  const roots = el("div", null);
  main.append(
    el("section", { class: "wrap page-h" },
      el("p", { class: "eyebrow" }, "About"),
      el("h1", null, "An open oracle of proof"),
      el("p", { class: "lede" }, "Vero is an open project for gno.land. Its realm, this site and every snapshot are public, and the license is the GNO Network General Public License. Anyone can check what it posts.")),
    el("section", { class: "wrap sec", "aria-labelledby": "key-h" },
      el("div", { class: "grid2" },
        el("div", { class: "glass warm card" },
          el("h2", { class: "card-h", id: "key-h" }, icon("key"), "The oracle's key"),
          el("p", { class: "card-sub" }, "One key posts the roots, and only roots: it never writes a fact or a score. The realm names it as admin and attester."),
          el("div", { class: "addr-line" }, el("span", { class: "hash" }, config.oracleKey), copyBtn(config.oracleKey, "the oracle key")),
          keyState,
          el("p", { class: "muted small" }, "Check it on chain: the realm's Admin() names the admin, IsAttester(address) says who may post roots, and every posted root carries the link to its leaves.")),
        el("div", { class: "glass cool card" },
          el("h2", { class: "card-h", id: "chk-h" }, icon("proof"), "Check every root"),
          el("ol", { class: "prose small" },
            el("li", null, "Download a snapshot's leaves.txt (the inputs link posted with its root points at it)."),
            el("li", null, "Rebuild the root with SHA-256: in your browser on ", el("a", { href: "?builders#rebuild" }, "the builders page"), ", or with the ten lines of Python there."),
            el("li", null, "Compare it with the realm's Latest() or Status() on chain."),
            el("li", null, "To check the facts themselves, recompute them from public chain data: the README in the repository defines each of the 13 facts.")),
          roots))),
    el("section", { class: "wrap sec", "aria-labelledby": "priv-h" },
      el("div", { class: "glass plain card prose" },
        el("h2", { class: "card-h", id: "priv-h" }, icon("shield"), "Privacy"),
        el("ul", null,
          el("li", null, el("strong", null, "Public chain facts only. "), "Every fact is read from public data of gnoland-1, atomone-1 and cosmoshub-4. Nothing is asked of you and nothing about you is stored off chain."),
          el("li", null, el("strong", null, "No cookies, no tracking, no analytics. "), "This site keeps three settings in your browser's own storage: the theme and the network you picked, and that you connected Adena before."),
          el("li", null, el("strong", null, "No third parties. "), `The page loads nothing from anywhere else. It talks to this site for its files and to ${config.chainId}'s public RPC (${config.rpc}) to read the chain. Transactions go through your own Adena wallet, and only when you sign them. Like any website, the host of these pages and the RPC node see your IP address and which wallets you look up.`),
          el("li", null, el("strong", null, "Counts, never lists. "), "The simulator's airdrop cohorts are published as counts per band of person scores, each band holding at least 30 claimants with 3 or more who stayed and 3 or more who left, so no claimant can be picked out. A cohort too small for that is withheld.")))),
    el("section", { class: "wrap sec", "aria-labelledby": "lim-h" },
      el("div", { class: "glass plain card prose" },
        el("h2", { class: "card-h", id: "lim-h" }, icon("info"), "Limits, said plainly"),
        el("ul", null,
          el("li", null, el("strong", null, "Two networks. "), "The realm runs at the same path on gno.land mainnet (gnoland-1) and on the testnet (onyx-1), with the same roots. Scores always read gnoland-1's history; proofs, vouches and agent links are stored on the network you use, and on mainnet their deposits are real GNOT. The example poll is on the testnet only."),
          el("li", null, el("strong", null, "Snapshots. "), "Facts change only when a new snapshot is posted; the realm accepts proofs against the newest root and the one before it. GovDAO membership, the validator set and package imports are read when a snapshot is built, not at its height."),
          el("li", null, el("strong", null, "One attester. "), "The realm trusts the attester's root. The check against a wrong root is that anyone can rebuild it from the published leaves, and recompute the leaves from public data. The attester list can be handed to a DAO later."),
          el("li", null, el("strong", null, "Proven facts never expire. "), "A wallet that left GovDAO or the validator set keeps those points until someone proves its newer leaf. FactsOf tells the height they were read at."),
          el("li", null, el("strong", null, "Not a unique human. "), "Vero makes faking a person more expensive. It does not prove that one person holds only one wallet, and it labels no one."),
          el("li", null, el("strong", null, "Wallets. "), "Actions need the Adena extension in a desktop browser. On phones, checking works and actions are not offered.")),
        el("p", null, el("a", { href: config.repo, rel: "noopener" }, "The source code"), " and ", el("a", { href: gnowebLink(config.realm), rel: "noopener" }, "the realm on gnoweb"), "."))));

  const [st, meta, att] = await Promise.allSettled([status(), latest(), isAttester(config.oracleKey)]);
  if (!isCurrent()) return;
  if (st.status === "fulfilled") {
    const s = st.value;
    const role = att.status !== "fulfilled" ? "its attester role could not be read" : att.value ? "an attester" : "not an attester";
    keyState.replaceChildren(icon(att.value ? "check" : "info"),
      ` On ${config.chainId}: ${s.admin === config.oracleKey ? "the realm's admin" : `the admin is ${shortHash(s.admin, 8)}`}, ${role}, ${fmt(s.attesters)} attester${s.attesters === 1 ? "" : "s"} in all.`);
    keyState.className = "status ok";
    roots.replaceChildren(el("p", { class: "eyebrow cold" }, "Roots on chain now"), ...s.roots.map(r => el("p", { class: "small" },
      el("span", { class: "hash" }, r.root), el("br"), `gnoland-1 height ${fmt(r.height)}, ${fmt(r.total)} leaves${meta.value && meta.value.root === r.root ? ", the snapshot this site uses" : ""}.`)));
    if (!s.roots.length) roots.replaceChildren(el("p", { class: "muted small" }, "No root is posted yet."));
  } else {
    keyState.textContent = chainNote(st.reason);
    roots.replaceChildren(el("p", { class: "muted small" }, "The roots on chain show here once the realm is live."));
  }
}

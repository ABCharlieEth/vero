// The formula, version 1: every part and rule with its points, as the realm's score.gno has them.
import { el, icon } from "../ui.js";
import * as F from "../formula.js";
import { capBar } from "../viz.js";

export async function render(main) {
  const side = (title, id, ic, parts, cool, intro) => el("section", { class: "wrap sec", "aria-labelledby": id },
    el("div", { class: `glass ${cool ? "cool" : "warm"} card` },
      el("h2", { class: "card-h", id }, icon(ic), title),
      el("p", { class: "card-sub" }, intro),
      capBar(parts, cool),
      el("div", { class: "scroll-x" }, el("table", { class: "ftable" },
        el("thead", null, el("tr", null, el("th", { scope: "col" }, "Fact"), el("th", { scope: "col" }, "Rule"), el("th", { scope: "col" }, "Points"))),
        el("tbody", null, parts.flatMap(p => [
          el("tr", { class: "part" }, el("td", { colspan: "2" }, p.label, el("span", { class: "part-note" }, p.note)), el("td", null, `up to ${p.max}`)),
          ...p.keys.map(k => el("tr", null,
            el("td", null, F.RULES[k].label, " ", el("code", null, k.length === 2 ? k : "live")),
            el("td", { class: "muted" }, F.RULES[k].means),
            el("td", null, F.RULES[k].rule))),
        ]))))));
  main.append(
    el("section", { class: "wrap page-h" },
      el("p", { class: "eyebrow" }, `Formula version ${F.VERSION}`),
      el("h1", null, "Every point, and where it comes from"),
      el("p", { class: "lede" }, "The oracle posts facts, never scores. The realm computes both scores from the facts with these weights, written in its own code and fixed for its version: a realm that gates on a score never sees the formula change under it.")),
    side("Person", "fp-h", "person", F.PERSON, false, "0 to 100: how costly this wallet would be to fake. Facts alone give at most 90; the parts add up to 115 and the score stops at 100."),
    side("Contribution", "fc-h", "build", F.CONTRIBUTION, true, "0 to 100: what the wallet built and did for gno.land."),
    el("section", { class: "wrap sec", "aria-labelledby": "fr-h" },
      el("div", { class: "glass plain card prose" },
        el("h2", { class: "card-h", id: "fr-h" }, icon("info"), "The rules around the numbers"),
        el("ul", null,
          el("li", null, el("strong", null, "Base and person. "), "Base = min(100, facts + username). Person = min(100, base + vouch points). A registered agent scores 0 as a person: its owner answers for it."),
          el("li", null, el("strong", null, "Read live. "), "The username and the vouches are read on chain at every check. Every other fact comes from the snapshot and counts once proven on chain."),
          el("li", null, el("strong", null, "Vouching. "), "A wallet with proven facts, not an agent, with a base of 50 or more, may vouch for up to 3 wallets and take a vouch back at any time. A wallet keeps at most 8 vouchers. Vouch points never count toward anyone's base, so vouches cannot feed each other in a loop."),
          el("li", null, el("strong", null, "Newcomers. "), "A wallet with no proven facts can still reach 25 with a username and three vouches: a way in, under any bar set at 50."),
          el("li", null, el("strong", null, "Why these weights. "), "Almost every active gnoland-1 wallet is an old airdrop wallet, so age alone separates little and what the key does weighs most. Days and breadth count, never raw call counts, which a script inflates."),
          el("li", null, el("strong", null, "Not a verdict. "), "A high score says a key has a long, costly public history. A low score says only that the history is short or not found, which is true of every newcomer. Vero does not prove that one person holds only one wallet.")))));
}

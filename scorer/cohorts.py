"""Airdrop cohorts for the simulator: how the claimants of gnoland-1's two airdrops score as a
person, split into those who stayed and those who left, as counts that cannot single out anyone.

    python3 -I scorer/cohorts.py --check <cohorts.json>     checks a file before it is published

A claimant is a wallet that called one of an airdrop's claim functions (COHORTS) in a successful
gnoland-1 transaction. It stayed when, on a later UTC day than its first claim, it sent a successful
transaction that used gno.land beyond the airdrop: a call to a realm outside the airdrop's own
namespace, a package deploy, or a script run. Everything is cut at the snapshot's gnoland-1 height.
Scores are the formula's person score from the snapshot's facts alone (no username, no vouches), 0
for a claimant outside the snapshot. Who stayed is worked out from chain history when a snapshot is
built and never written down: only the counts below are.

Why the published file cannot single out a claimant:
Anyone can list an airdrop's claimants (the claim calls are on chain) and score each of them from
the published leaves. The file must not add who stayed. So:

1. Bands come from the claimants' person scores alone, never from who stayed: from 0 up, a band
   ends at the first multiple of STEP where it holds at least MIN_BAND claimants, and whatever
   is left at the top joins the band below it.
2. A cohort is published only when every band holds at least MIN_EACH claimants who stayed and
   MIN_EACH who left. Otherwise the file keeps only its claimant count, which is public anyway.
3. For each band's lowest score, the file says how many who stayed and how many who left score at
   least that: every number in it is a sum of per-band counts.

Swap the status of two claimants of the same band, one who stayed and one who left: no band count
changes, the bands never depended on status, so the file stays byte for byte the same. Every band
holds at least MIN_EACH of both kinds, so each claimant has at least MIN_EACH such partners: the
file fits a world where it stayed and one where it left, even for someone who knows every
claimant's score and the status of MIN_EACH - 1 other claimants. A withheld cohort says only that
some band missed the bar, which is true when everyone left and when only the one claimant in
question stayed (MIN_EACH is 2 or more). Differencing the counts, the attack of the 2026-12 audit
on the old one-point table, only gives back the per-band counts. test_cohorts.py runs that
attack and an exhaustive search over every possible status on small cohorts.
"""
import bisect
import json
import re
import sys

FORMAT = "v2"
STEP = 10      # band edges sit on multiples of this
MIN_BAND = 30  # claimants a band holds at least (a whole cohort below it is one band)
MIN_EACH = 3   # claimants who stayed, and who left, every band of a published cohort holds at least

# The two mainnet airdrops: each one's realm and its claim functions.
COHORTS = (
    {"id": "gnomic", "label": "Gnomic airdrop", "pkg": "gno.land/r/nym-thegnomic001/gnomic_airdrop",
     "funcs": ("Claim", "ClaimInstant")},
    {"id": "wiz", "label": "WIZ drop", "pkg": "gno.land/r/nym-wizards001/drop", "funcs": ("Claim",)},
)
NOTE = ("Claimants of this airdrop, by person score. Stayed: on a later day than its first claim, the wallet "
        "called a realm outside the airdrop's own namespace, deployed a package or ran code on gno.land. "
        "Left: it did none of these. Counted in score bands of at least {band} claimants, each holding at "
        "least {each} who stayed and {each} who left, so no claimant can be singled out.")
WITHHELD = "too few claimants who stayed or who left in a score band to publish without singling one out"
ADDRESS = re.compile(r"(g|atone|cosmos)1[02-9ac-hj-np-z]{38}")


def bands(scores):
    """The lowest score of each band, from the claimants' scores alone (see the module doc)."""
    cells = [0] * (100 // STEP)  # [0, 10), [10, 20), ..., [90, 100]
    for s in scores:
        cells[min(max(int(s), 0) // STEP, len(cells) - 1)] += 1
    starts, held = [0], 0
    for i, n in enumerate(cells):
        held += n
        if held >= MIN_BAND and i + 1 < len(cells):
            starts.append((i + 1) * STEP)
            held = 0
    if len(starts) > 1 and held < MIN_BAND:
        starts.pop()  # the rest at the top joins the band below
    return starts


def aggregate(spec, members, person):
    """One cohort as published. members: [(address, stayed)]; person: address to person score."""
    scores = [person.get(a, 0) for a, _ in members]
    starts = bands(scores)
    stayed, left = [0] * len(starts), [0] * len(starts)
    for (_, st), s in zip(members, scores):
        (stayed if st else left)[bisect.bisect_right(starts, s) - 1] += 1
    out = {"id": spec["id"], "label": spec["label"], "pkg": spec["pkg"], "funcs": list(spec["funcs"]),
           "note": NOTE.format(band=MIN_BAND, each=MIN_EACH), "wallets": len(members)}
    if min(stayed + left) < MIN_EACH:
        out["withheld"] = WITHHELD
        return out

    def at_least(per_band):
        return [sum(per_band[i:]) for i in range(len(per_band))]
    out.update(stayed=sum(stayed), left=sum(left), person=starts,
               pass_stayed=at_least(stayed), pass_left=at_least(left))
    return out


def check(doc, height=None):
    """What is wrong with a cohorts.json before it goes public (an empty list when nothing is):
    this format only, no address anywhere, and every band of a published cohort holding at least
    MIN_EACH claimants of each kind, worked out from the file's own numbers. The old private
    file (a list of wallets with their status) fails here."""
    problems = []
    if not isinstance(doc, dict) or set(doc) != {"format", "height", "rule", "cohorts"}:
        return ["not a v2 cohorts file (fields format, height, rule, cohorts)"]
    if doc["format"] != FORMAT:
        problems.append(f"format {doc['format']!r}, not {FORMAT!r}")
    if not isinstance(doc["height"], int) or (height is not None and doc["height"] != height):
        problems.append(f"height {doc['height']!r} is not the snapshot's ({height})")
    rule = doc["rule"]
    if not isinstance(rule, dict) or set(rule) != {"step", "min_band", "min_each"} \
            or not all(isinstance(v, int) for v in rule.values()) \
            or rule["min_each"] < MIN_EACH or rule["min_band"] < MIN_BAND or rule["step"] < STEP:
        problems.append(f"rule {rule!r} is weaker than step {STEP}, min_band {MIN_BAND}, min_each {MIN_EACH}")
        return problems
    if ADDRESS.search(json.dumps(doc)):
        problems.append("it names a wallet address")
    if not isinstance(doc["cohorts"], list):
        return problems + ["cohorts is not a list"]
    base = {"id", "label", "pkg", "funcs", "note", "wallets"}
    for c in doc["cohorts"]:
        if not isinstance(c, dict) or not base <= set(c):
            problems.append("a cohort without id, label, pkg, funcs, note and wallets")
            continue
        name = c.get("id")
        if set(c) == base | {"withheld"}:
            continue
        if set(c) != base | {"stayed", "left", "person", "pass_stayed", "pass_left"}:
            problems.append(f"{name}: unexpected fields {sorted(set(c) - base)}")
            continue
        starts, ps, pl = c["person"], c["pass_stayed"], c["pass_left"]
        lists = (starts, ps, pl)
        if not all(isinstance(x, list) and x and all(isinstance(v, int) for v in x) for x in lists) \
                or not len(starts) == len(ps) == len(pl):
            problems.append(f"{name}: person, pass_stayed and pass_left must be equal lists of whole numbers")
            continue
        if starts[0] != 0 or any(b <= a for a, b in zip(starts, starts[1:])) \
                or any(s % rule["step"] or s >= 100 for s in starts):
            problems.append(f"{name}: band starts {starts} are not 0 then rising multiples of {rule['step']}")
        if (ps[0], pl[0]) != (c["stayed"], c["left"]) or c["stayed"] + c["left"] != c["wallets"]:
            problems.append(f"{name}: totals do not add up")
        held = [0] * len(starts)
        for kind, at_least in (("stayed", ps), ("left", pl)):
            per_band = [a - b for a, b in zip(at_least, at_least[1:] + [0])]
            held = [h + n for h, n in zip(held, per_band)]
            if min(per_band) < rule["min_each"]:
                problems.append(f"{name}: a band holds {min(per_band)} who {kind}, under {rule['min_each']}")
        if len(starts) > 1 and min(held) < rule["min_band"]:
            problems.append(f"{name}: a band holds {min(held)} claimants, under {rule['min_band']}")
    return problems


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--check":
        with open(sys.argv[2]) as f:
            found = check(json.load(f))
        print("\n".join(found) or "ok")
        sys.exit(1 if found else 0)
    else:
        raise SystemExit(__doc__)

"""Airdrop cohorts (cohorts.py): the published file must not single out a claimant (audit finding M6,
2026-12)."""
import itertools
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cohorts  # noqa: E402
import leaf  # noqa: E402

SPEC = cohorts.COHORTS[1]


def addr(i):
    return leaf.bech32_encode("g", i.to_bytes(20, "big"))


def difference_attack(doc, scores):
    """The audit's attack: difference the pass counts at neighboring published minimums to get
    the stayed and left counts between them, then name every claimant whose stretch holds only one
    kind. scores: cohort id to the person score of each claimant (public: the claim calls are on
    chain, the leaves are published). Returns how many claimants it pins down."""
    pinned = 0
    for c in doc["cohorts"]:
        if "withheld" in c:
            continue
        edges = c["person"] + [101]
        for i, lo in enumerate(c["person"]):
            nxt = i + 1 < len(c["person"])
            stayed = c["pass_stayed"][i] - (c["pass_stayed"][i + 1] if nxt else 0)
            left = c["pass_left"][i] - (c["pass_left"][i + 1] if nxt else 0)
            inside = sum(lo <= s < edges[i + 1] for s in scores[c["id"]])
            if inside and (stayed == 0 or left == 0):
                pinned += inside
    return pinned


def one_point_table(members, person):
    """The old simulator's answer at every whole-number person minimum (before M6)."""
    return {"format": "old", "cohorts": [{
        "id": SPEC["id"], "person": list(range(101)),
        "pass_stayed": [sum(st and person[a] >= t for a, st in members) for t in range(101)],
        "pass_left": [sum(not st and person[a] >= t for a, st in members) for t in range(101)]}]}


def airdrop_like(n_by_band, seed=7):
    """Claimants spread like a real airdrop: low scores mostly left, high ones mostly stayed.
    n_by_band: (lowest score, stayed, left) per 10-point step."""
    members, person, i = [], {}, 0
    for lo, stayed, left in n_by_band:
        for k in range(stayed + left):
            i += 1
            a = addr(i)
            members.append((a, k < stayed))
            person[a] = lo + (i * seed) % 10
    return members, person


# made up, shaped like an airdrop: few at the ends, nearly all of the top step stayed (never real counts:
# with the public scores, real counts per step could name claimants)
GNOMIC_LIKE = ((10, 0, 2), (20, 1, 3), (30, 2, 8), (40, 10, 45), (50, 12, 40), (60, 35, 20), (70, 80, 12),
               (80, 20, 0), (90, 4, 1))


class Published(unittest.TestCase):
    def test_the_attack_works_on_the_old_table_and_not_on_the_file(self):
        members, person = airdrop_like(GNOMIC_LIKE)
        scores = {SPEC["id"]: [person[a] for a, _ in members]}
        old = difference_attack(one_point_table(members, person), scores)
        self.assertEqual(old, 41)  # the old answers pinned down 41 of these 295 claimants
        doc = {"format": "v2", "height": 1, "rule": {}, "cohorts": [cohorts.aggregate(SPEC, members, person)]}
        self.assertNotIn("withheld", doc["cohorts"][0])
        self.assertEqual(difference_attack(doc, scores), 0)
        # ten-point steps alone still pin down the 20 who all stayed at 80 to 89 and the two at 10 to 19
        ten = one_point_table(members, person)["cohorts"][0]
        steps = {"format": "ten", "cohorts": [{"id": SPEC["id"], "person": list(range(0, 100, 10)),
                                               "pass_stayed": ten["pass_stayed"][0:100:10],
                                               "pass_left": ten["pass_left"][0:100:10]}]}
        self.assertEqual(difference_attack(steps, scores), 22)

    def test_bands_depend_on_scores_only(self):
        members, person = airdrop_like(GNOMIC_LIKE)
        flipped = [(a, not st) for a, st in members]
        self.assertEqual(cohorts.aggregate(SPEC, members, person)["person"],
                         cohorts.aggregate(SPEC, flipped, person)["person"])
        self.assertEqual(cohorts.bands([person[a] for a, _ in members]), [0, 50, 60, 70])
        self.assertEqual(cohorts.bands([95] * 29), [0])            # under one band's worth: one band
        self.assertEqual(cohorts.bands([5] * 30 + [95] * 29), [0])  # the rest at the top joins the band below
        self.assertEqual(cohorts.bands([5] * 30 + [95] * 30), [0, 10])

    def test_every_possible_status_on_small_cohorts(self):
        """Exhaustive: for every way the claimants could have stayed or left, the claimants whose
        file is the same must include, for each claimant, worlds where it stayed and where it left,
        also once the status of any one other claimant is known (MIN_EACH 2 here)."""
        with mock.patch.object(cohorts, "MIN_BAND", 4), mock.patch.object(cohorts, "MIN_EACH", 2):
            for scores in ([5, 12, 18, 25, 33, 41, 47, 55, 62, 68, 74, 88],
                           [55, 56, 57, 58, 61, 62, 63, 64, 65, 91, 92, 93],
                           [70, 71, 72, 73, 74, 75, 76, 77, 78, 79]):
                people = [addr(i + 1) for i in range(len(scores))]
                person = dict(zip(people, scores))
                files = {}
                for world in itertools.product((False, True), repeat=len(people)):
                    out = json.dumps(cohorts.aggregate(SPEC, list(zip(people, world)), person), sort_keys=True)
                    files.setdefault(out, []).append(world)
                self.assertGreater(len(files), 1)
                for out, worlds in files.items():
                    for x in range(len(people)):
                        self.assertEqual({w[x] for w in worlds}, {False, True}, (scores, x, out))
                        for z in range(len(people)):
                            if z == x:
                                continue
                            for known in {w[z] for w in worlds}:
                                self.assertEqual({w[x] for w in worlds if w[z] == known}, {False, True})

    def test_a_band_of_one_kind_withholds_the_cohort(self):
        members, person = airdrop_like(((70, 40, 0), (40, 2, 40)))
        c = cohorts.aggregate(SPEC, members, person)
        self.assertEqual(set(c), {"id", "label", "pkg", "funcs", "note", "wallets", "withheld"})
        self.assertEqual(c["wallets"], 82)

    def test_check_refuses_what_could_single_someone_out(self):
        members, person = airdrop_like(GNOMIC_LIKE)
        good = {"format": "v2", "height": 9, "rule": {"step": 10, "min_band": 30, "min_each": 3},
                "cohorts": [cohorts.aggregate(SPEC, members, person)]}
        self.assertEqual(cohorts.check(good, 9), [])
        self.assertTrue(cohorts.check(good, 10))
        old = {"height": 9, "cohorts": [{"id": "wiz", "wallets": [{"a": addr(1), "stayed": True}]}]}
        self.assertTrue(cohorts.check(old))  # the private file of v1
        weak = json.loads(json.dumps(good))
        weak["rule"]["min_each"] = 1
        self.assertTrue(cohorts.check(weak))
        named = json.loads(json.dumps(good))
        named["cohorts"][0]["label"] = "claimed by " + addr(5)
        self.assertTrue(cohorts.check(named))
        thin = json.loads(json.dumps(good))
        c = thin["cohorts"][0]
        c["person"], c["pass_stayed"], c["pass_left"] = [0, 80], [c["stayed"], 25], [c["left"], 1]
        self.assertTrue(any("a band holds 1 who left" in p for p in cohorts.check(thin)))


if __name__ == "__main__":
    unittest.main()

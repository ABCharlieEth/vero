"""The static export (export.py): only snapshots whose leaves rebuild their root, files unchanged."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cohorts  # noqa: E402
import export  # noqa: E402
import leaf  # noqa: E402
import merkle  # noqa: E402


def addr(i):
    return leaf.bech32_encode("g", i.to_bytes(20, "big"))


def snapshot(data, height, n=5, cohort_doc=None, tamper=None):
    folder = os.path.join(data, str(height))
    os.makedirs(folder)
    leaves = sorted(leaf.encode(addr(i + 1), {"gs": 1, "gd": i}) for i in range(n))
    meta = {"root": merkle.Tree(leaves).root.hex(), "total": n, "height": height, "time": 1_797_000_000, "format": "v1"}
    if tamper:
        leaves, meta = tamper(leaves, meta)
    with open(os.path.join(folder, "leaves.txt"), "wb") as f:
        f.write(b"\n".join(leaves) + b"\n")
    with open(os.path.join(folder, "snapshot.json"), "w") as f:
        json.dump(meta, f, indent=1)
    if cohort_doc is not None:
        with open(os.path.join(folder, "cohorts.json"), "w") as f:
            json.dump(cohort_doc, f)
    return meta


def good_cohorts(height):
    members = [(addr(100 + i), i % 3 == 0) for i in range(40)]
    person = {a: 40 + i for i, (a, _) in enumerate(members)}
    return {"format": "v2", "height": height, "rule": {"step": 10, "min_band": 30, "min_each": 3},
            "cohorts": [cohorts.aggregate(cohorts.COHORTS[1], members, person)]}


class Export(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = os.path.join(self.tmp.name, "data")
        self.out = os.path.join(self.tmp.name, "out")
        os.makedirs(self.data)

    def tearDown(self):
        self.tmp.cleanup()

    def written(self):
        found = []
        for root, _, names in os.walk(self.out):
            found += [os.path.relpath(os.path.join(root, n), self.out) for n in names]
        return sorted(found)

    def test_the_newest_snapshot_goes_out_unchanged(self):
        snapshot(self.data, 999)
        meta = snapshot(self.data, 1000, n=7, cohort_doc=good_cohorts(1000))
        latest, _ = export.export(self.data, self.out)
        self.assertEqual(self.written(), ["snapshots/1000/cohorts.json", "snapshots/1000/leaves.txt",
                                          "snapshots/1000/snapshot.json", "snapshots/latest.json"])
        with open(os.path.join(self.out, "snapshots/latest.json")) as f:
            self.assertEqual(json.load(f), dict(meta, leaves="1000/leaves.txt", cohorts="1000/cohorts.json"))
        for name in ("leaves.txt", "snapshot.json", "cohorts.json"):
            with open(os.path.join(self.data, "1000", name), "rb") as f, \
                    open(os.path.join(self.out, "snapshots/1000", name), "rb") as g:
                self.assertEqual(f.read(), g.read())

    def test_an_older_root_still_on_chain_goes_out_without_cohorts(self):
        snapshot(self.data, 900, cohort_doc=good_cohorts(900))
        snapshot(self.data, 1000)
        latest, _ = export.export(self.data, self.out, also=[900])
        self.assertEqual(self.written(), ["snapshots/1000/leaves.txt", "snapshots/1000/snapshot.json",
                                          "snapshots/900/leaves.txt", "snapshots/900/snapshot.json",
                                          "snapshots/latest.json"])
        self.assertNotIn("cohorts", latest)

    def refused(self, **kw):
        snapshot(self.data, 500)
        with self.assertRaises(export.Refused) as e:
            export.export(self.data, self.out, **kw)
        self.assertFalse(os.path.exists(os.path.join(self.out, "snapshots", "latest.json")))
        return str(e.exception)

    def test_leaves_that_do_not_rebuild_the_root_are_refused(self):
        snapshot(self.data, 600, tamper=lambda lv, m: (lv[:-1] + [lv[-1].replace(b"gs=1", b"gs=0")], m))
        self.assertIn("do not rebuild the root", self.refused())

    def test_bad_leaves_and_meta_are_refused(self):
        cases = {
            601: lambda lv, m: (list(reversed(lv)), m),                       # not sorted
            602: lambda lv, m: (lv + [lv[-1]], dict(m, total=m["total"] + 1)),  # twice
            603: lambda lv, m: (lv, dict(m, height=1)),                       # another height
            604: lambda lv, m: (lv, dict(m, note="x")),                       # an unknown field
            605: lambda lv, m: ([lv[0] + b";xx=1"] + lv[1:], m),              # not a v1 leaf
            606: lambda lv, m: ([lv[0].replace(b";gs=1;", b";gs=01;")] + lv[1:], m),  # two spellings of 1
        }
        for h, tamper in cases.items():
            with self.subTest(height=h):
                with tempfile.TemporaryDirectory() as d:
                    snapshot(d, h, tamper=tamper)
                    with self.assertRaises(export.Refused):
                        export.export(d, os.path.join(d, "out"))

    def test_a_private_or_weak_cohort_file_is_refused(self):
        old = {"height": 700, "cohorts": [{"id": "wiz", "wallets": [{"a": addr(1), "stayed": True}]}]}
        snapshot(self.data, 700, cohort_doc=old)
        self.assertIn("cohorts.json cannot go public", self.refused())

    def test_a_published_file_never_changes(self):
        snapshot(self.data, 800)
        export.export(self.data, self.out)
        with open(os.path.join(self.out, "snapshots/800/leaves.txt"), "ab") as f:
            f.write(b"x")
        with self.assertRaises(export.Refused):
            export.export(self.data, self.out)

    def test_a_named_height_and_missing_ones(self):
        snapshot(self.data, 10)
        snapshot(self.data, 20)
        latest, _ = export.export(self.data, self.out, height=10)
        self.assertEqual(latest["height"], 10)
        with self.assertRaises(export.Refused):
            export.export(self.data, self.out, height=30)
        with self.assertRaises(export.Refused):
            export.export(self.data, self.out, also=[15])


if __name__ == "__main__":
    unittest.main()

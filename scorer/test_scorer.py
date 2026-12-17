import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import leaf  # noqa: E402
from merkle import Tree, root_from_proof, split_point  # noqa: E402


class Merkle(unittest.TestCase):
    def test_every_proof_leads_to_the_root(self):
        for n in range(1, 40):
            leaves = [f"leaf {i}".encode() for i in range(n)]
            tree = Tree(leaves)
            for i, lf in enumerate(leaves):
                self.assertEqual(root_from_proof(lf, i, n, tree.proof(i)), tree.root, (n, i))

    def test_a_changed_leaf_or_index_fails(self):
        leaves = [f"leaf {i}".encode() for i in range(7)]
        tree = Tree(leaves)
        self.assertNotEqual(root_from_proof(b"leaf 9", 3, 7, tree.proof(3)), tree.root)
        self.assertNotEqual(root_from_proof(leaves[3], 4, 7, tree.proof(3)), tree.root)
        self.assertIsNone(root_from_proof(leaves[3], 7, 7, tree.proof(3)))
        self.assertIsNone(root_from_proof(leaves[0], 0, 7, tree.proof(0)[:-1]))

    def test_split_point_is_tm2s(self):
        self.assertEqual([split_point(n) for n in (2, 3, 4, 5, 8, 9)], [1, 2, 2, 4, 4, 8])


class Formula(unittest.TestCase):
    def test_same_scores_as_the_realm_tests(self):
        # realm/oracle/oracle_test.gno TestScores pins the realm to these same numbers
        import fixture
        import score
        want = {"alice": (90, 0), "bob": (17, 0), "carol": (47, 70), "dave": (32, 0), "erin": (0, 0),
                "frank": (50, 0), "gina": (49, 0), "peer1": (57, 0)}
        for name, (p, c) in want.items():
            f = fixture.WALLETS[name]
            self.assertEqual((score.person(f), score.contribution(f)), (p, c), name)
        self.assertEqual(score.person(fixture.WALLETS["bob"], named=True), 27)
        self.assertEqual(score.person(fixture.WALLETS2["bob"]), 31)

    def test_username_and_vouches(self):
        # realm/oracle/oracle_test.gno TestPersonCases rebuilds these on chain
        import fixture
        import score
        w = fixture.WALLETS
        self.assertEqual(score.person(w["bob"], named=True, vouches=2), 37)
        self.assertEqual(score.person(w["carol"], named=True, vouches=1), 62)
        self.assertEqual(score.person(w["alice"], named=True, vouches=3), 100)
        self.assertEqual(score.person(w["erin"], vouches=3), 15)
        self.assertEqual(score.person({}, named=True, vouches=3), 25)  # a newcomer's most
        self.assertEqual(score.person(None, named=True, vouches=9), 25)  # 15 at most from vouches
        self.assertEqual(score.person(w["gina"], named=True), 59)  # over the voucher bar
        self.assertEqual(score.contribution(None), 0)
        got = {(n, named, v): p for n, named, v, p in (
            (n, named, v, score.person(w.get(n, {}), named=named, vouches=v)) for n, named, v in fixture.CASES)}
        self.assertEqual(got, {("bob", True, 2): 37, ("carol", True, 1): 62, ("alice", True, 3): 100,
                               ("erin", False, 3): 15, ("newcomer", True, 3): 25})


class Leaf(unittest.TestCase):
    G = leaf.bech32_encode("g", bytes(range(20)))  # encode takes only a real g1 address

    def test_encoding_is_fixed_order_with_every_key(self):
        got = leaf.encode(self.G, {"gd": 3, "gs": 1}).decode()
        self.assertTrue(got.startswith("v1;" + self.G + ";gs=1;gd=3;gr=0;"))
        self.assertEqual(got.count(";"), 1 + len(leaf.KEYS))

    def test_bad_facts_are_refused(self):
        with self.assertRaises(ValueError):
            leaf.encode(self.G, {"zz": 1})
        with self.assertRaises(ValueError):
            leaf.encode(self.G, {"gs": 2})
        with self.assertRaises(ValueError):
            leaf.encode(self.G, {"gd": -1})

    def test_twin_keeps_the_20_bytes(self):
        g = leaf.bech32_encode("g", bytes(range(20)))
        a = leaf.twin(g, "atone")
        self.assertTrue(a.startswith("atone1"))
        self.assertEqual(leaf.bech32_decode(a)[1], bytes(range(20)))
        self.assertEqual(leaf.twin(a, "g"), g)
        with self.assertRaises(ValueError):
            leaf.bech32_decode(g[:-1] + ("q" if g[-1] != "q" else "p"))


if __name__ == "__main__":
    unittest.main()

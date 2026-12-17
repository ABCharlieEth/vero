"""One set of facts has exactly one leaf, and it is the one the realm accepts (realm/oracle
facts.gno parseLeaf). From the 2026-12-15 realm audit: these failed before the fix."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import leaf  # noqa: E402
import post  # noqa: E402
from merkle import Tree  # noqa: E402

DAVE = "g1v3shve2lta047h6lta047h6lta047h6lel7d9l"  # testutils.TestAddress("dave")
DAVE_M = "g1v3shve2lta047h6lta047h6lta047h6lvrwpqa"  # the same key with the bech32m checksum
FACTS = dict(gd=2, gr=1, ag=1, aa=200, av=3, ak=100)
GOOD = (b"v1;" + DAVE.encode() + b";gs=0;gd=2;gr=1;ag=1;hg=0;aa=200;av=3;ak=100;pk=0;im=0;us=0;gv=0;va=0")


class OneEncoding(unittest.TestCase):
    def test_encode_is_the_fixture_leaf(self):
        self.assertEqual(leaf.encode(DAVE, FACTS), GOOD)

    def test_encode_refuses_other_spellings_of_an_address(self):
        for addr in (DAVE.upper(), DAVE_M, " " + DAVE, DAVE + "\n", DAVE + ";gs=1", "g1nope",
                     leaf.bech32_encode("atone", leaf.bech32_decode(DAVE)[1]),
                     leaf.bech32_encode("g", b"\x01" * 32)):
            with self.assertRaises(ValueError, msg=repr(addr)):
                leaf.encode(addr, FACTS)

    def test_canonical(self):
        self.assertTrue(leaf.canonical(GOOD))
        for bad in (GOOD.replace(b";gd=2;", b";gd=02;"), GOOD.replace(b";gd=2;", b";gd=+2;"),
                    GOOD.replace(b";gs=0;", b";gs=-0;"), GOOD.replace(DAVE.encode(), DAVE.upper().encode()),
                    GOOD.replace(DAVE.encode(), DAVE_M.encode()), GOOD + b";zz=1", GOOD + b"\r",
                    GOOD.replace(b";gs=0;", b";gs=2;"), GOOD.replace(b"v1;", b"v2;"), b"", b"v1;x",
                    GOOD.replace(b";gd=2;", b";gd=" + "\u0662".encode() + b";")):
            self.assertFalse(leaf.canonical(bad), bad)
        self.assertEqual(leaf.decode(GOOD), (DAVE, dict(FACTS, gs=0, hg=0, pk=0, im=0, us=0, gv=0, va=0)))


class LoadRefuses(unittest.TestCase):
    """post.load is the last gate before a root goes on chain for good."""

    def snapshot(self, d, leaves):
        with open(os.path.join(d, "leaves.txt"), "wb") as f:
            f.write(b"\n".join(leaves) + b"\n")
        with open(os.path.join(d, "snapshot.json"), "w") as f:
            json.dump({"root": Tree(leaves).root.hex(), "total": len(leaves), "height": 7}, f)

    def test_non_canonical_or_unsorted_leaves(self):
        other = leaf.encode(leaf.bech32_encode("g", b"\xff" * 20), {"gd": 1})  # g1lll..., before dave
        with tempfile.TemporaryDirectory() as d:
            self.snapshot(d, [other, GOOD])
            self.assertEqual(post.load(d)["height"], 7)
            for leaves in ([GOOD, other], [GOOD, GOOD], [other, GOOD.replace(b";gd=2;", b";gd=02;")],
                           [other, GOOD.replace(DAVE.encode(), DAVE_M.encode())]):
                self.snapshot(d, leaves)
                with self.assertRaises(SystemExit, msg=repr(leaves)):
                    post.load(d)


if __name__ == "__main__":
    unittest.main()

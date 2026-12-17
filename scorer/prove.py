"""Prints one wallet's proof from a snapshot: the arguments for the realm's Prove or Check.

    python3 -I scorer/prove.py <snapshot dir> <g1 address>
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from merkle import Tree  # noqa: E402


def proof(snapshot_dir, addr):
    with open(os.path.join(snapshot_dir, "leaves.txt"), "rb") as f:
        leaves = f.read().split(b"\n")[:-1]
    with open(os.path.join(snapshot_dir, "snapshot.json")) as f:
        meta = json.load(f)
    tree = Tree(leaves)
    if tree.root.hex() != meta["root"]:
        raise SystemExit("leaves do not rebuild the snapshot's root")
    for i, lf in enumerate(leaves):
        if lf.split(b";")[1].decode() == addr:
            return {"leaf": lf.decode(), "index": i, "aunts": b"".join(tree.proof(i)).hex()}
    return None


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    p = proof(sys.argv[1], sys.argv[2])
    if p is None:
        raise SystemExit("wallet not in this snapshot")
    print(json.dumps(p))

"""The Tendermint simple Merkle tree, byte for byte the one gno's crypto/merkle verifies.

Leaf hash SHA256(0x00 || leaf), inner hash SHA256(0x01 || left || right), split at the
largest power of two below the length (tm2/pkg/crypto/merkle). A proof is the sibling
hashes from the leaf up, which VerifySimpleProof takes as one flat byte string.
"""
import hashlib


def leaf_hash(leaf: bytes) -> bytes:
    return hashlib.sha256(b"\x00" + leaf).digest()


def inner_hash(left: bytes, right: bytes) -> bytes:
    return hashlib.sha256(b"\x01" + left + right).digest()


def split_point(n: int) -> int:
    k = 1 << (n.bit_length() - 1)
    return k >> 1 if k == n else k


class Tree:
    """All subtree hashes are kept, so each proof is a walk down, not a rebuild."""

    def __init__(self, leaves):
        self.leaves = list(leaves)
        if not self.leaves:
            raise ValueError("a tree needs at least one leaf")
        self._hashes = {}
        self.root = self._hash(0, len(self.leaves))

    def _hash(self, lo, hi):
        h = self._hashes.get((lo, hi))
        if h is None:
            if hi - lo == 1:
                h = leaf_hash(self.leaves[lo])
            else:
                k = lo + split_point(hi - lo)
                h = inner_hash(self._hash(lo, k), self._hash(k, hi))
            self._hashes[(lo, hi)] = h
        return h

    def proof(self, index):
        """Sibling hashes from the leaf up (tm2's SimpleProof.Aunts order)."""
        if not 0 <= index < len(self.leaves):
            raise IndexError(index)
        down = []
        lo, hi = 0, len(self.leaves)
        while hi - lo > 1:
            k = lo + split_point(hi - lo)
            if index < k:
                down.append(self._hash(k, hi))
                hi = k
            else:
                down.append(self._hash(lo, k))
                lo = k
        return down[::-1]


def root_from_proof(leaf: bytes, index: int, total: int, aunts):
    """What tm2's computeHashFromAunts returns; None for a malformed proof."""
    def walk(index, total, h, aunts):
        if total == 1:
            return None if aunts else h
        if not aunts:
            return None
        k = split_point(total)
        if index < k:
            left = walk(index, k, h, aunts[:-1])
            return None if left is None else inner_hash(left, aunts[-1])
        right = walk(index - k, total - k, h, aunts[:-1])
        return None if right is None else inner_hash(aunts[-1], right)

    if not 0 <= index < total:
        return None
    return walk(index, total, leaf_hash(leaf), list(aunts))

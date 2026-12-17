"""One wallet's facts as a Merkle leaf, and bech32 for the same key on other chains.

The leaf is the v1 format the realm parses (realm/oracle/facts.gno leafKeys): the version,
the g1 address, then every key in this exact order. One set of facts has one encoding, so
anyone holding a snapshot's leaves rebuilds the same root. Change KEYS and leafKeys together.
"""

VERSION = "v1"

KEYS = (
    "gs",  # in gnoland-1's genesis airdrop (0/1)
    "gd",  # distinct days with a successful gnoland-1 tx
    "gr",  # distinct realms it called on gnoland-1
    "ag",  # the same key in atomone-1's genesis airdrop (0/1)
    "hg",  # the same key in cosmoshub-4's 2021 genesis (0/1)
    "aa",  # days since the first atomone-1 tx it signed
    "av",  # atomone-1 proposals it voted on
    "ak",  # days it had ATONE staked
    "pk",  # packages it deployed on gnoland-1
    "im",  # other namespaces importing those packages
    "us",  # distinct wallets using its realms
    "gv",  # GovDAO member (0/1)
    "va",  # gnoland-1 validator operator (0/1)
)
FLAGS = {"gs", "ag", "hg", "gv", "va"}
MAX_COUNT = 1_000_000_000  # the realm refuses larger numbers


def encode(addr: str, facts: dict) -> bytes:
    unknown = set(facts) - set(KEYS)
    if unknown:
        raise ValueError(f"unknown fact keys {sorted(unknown)}")
    if not is_g1(addr):
        raise ValueError(f"not a g1 address in its one spelling (small letters, bech32): {addr!r}")
    parts = [VERSION, addr]
    for k in KEYS:
        v = int(facts.get(k, 0))
        if not 0 <= v <= (1 if k in FLAGS else MAX_COUNT):
            raise ValueError(f"{k}={v} out of range for {addr}")
        parts.append(f"{k}={v}")
    return ";".join(parts).encode()


def decode(line: bytes):
    """(address, facts) of a v1 leaf, facts as ints by key; ValueError for anything else. It takes
    more than one spelling of the same facts: canonical() says whether a line is the one."""
    parts = line.decode("ascii").split(";")
    if len(parts) != 2 + len(KEYS) or parts[0] != VERSION:
        raise ValueError("not a v1 leaf")
    facts = {}
    for k, kv in zip(KEYS, parts[2:]):
        name, sep, value = kv.partition("=")
        if name != k or not sep or not value.isdigit():
            raise ValueError(f"not a v1 leaf at {k}")
        facts[k] = int(value)
    return parts[1], facts


def canonical(line: bytes) -> bool:
    """Whether line is the one leaf encode() writes for its facts, the only one the realm takes
    (no sign or leading zero in a number, the address in small letters with the bech32 checksum)."""
    try:
        addr, facts = decode(line)
        return encode(addr, facts) == line
    except ValueError:
        return False


def is_g1(addr: str) -> bool:
    """A gno.land address of 20 bytes in the one spelling the chain gives callers."""
    try:
        hrp, raw = bech32_decode(addr)
    except ValueError:
        return False
    return hrp == "g" and len(raw) == 20 and bech32_encode("g", raw) == addr


_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def _polymod(values):
    gen = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            if (top >> i) & 1:
                chk ^= gen[i]
    return chk


def _hrp_expand(hrp):
    return [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]


def _convert(data, frm, to, pad):
    acc = bits = 0
    out = []
    for v in data:
        acc = (acc << frm) | v
        bits += frm
        while bits >= to:
            bits -= to
            out.append((acc >> bits) & ((1 << to) - 1))
    if pad and bits:
        out.append((acc << (to - bits)) & ((1 << to) - 1))
    elif not pad and (bits >= frm or (acc << (to - bits)) & ((1 << to) - 1)):
        raise ValueError("invalid padding")
    return out


def bech32_decode(addr: str):
    """(hrp, 20 raw bytes) of a bech32 address; ValueError when it is not one."""
    addr = addr.strip()
    if addr.lower() != addr or "1" not in addr:
        raise ValueError(f"not a lowercase bech32 address: {addr!r}")
    hrp, data = addr.rsplit("1", 1)
    vals = [_CHARSET.find(c) for c in data]
    if not hrp or len(vals) < 6 or -1 in vals or _polymod(_hrp_expand(hrp) + vals) != 1:
        raise ValueError(f"bad bech32 checksum: {addr!r}")
    return hrp, bytes(_convert(vals[:-6], 5, 8, False))


def bech32_encode(hrp: str, raw: bytes) -> str:
    data = _convert(raw, 8, 5, True)
    polymod = _polymod(_hrp_expand(hrp) + data + [0] * 6) ^ 1
    return hrp + "1" + "".join(_CHARSET[d] for d in data + [(polymod >> 5 * (5 - i)) & 31 for i in range(6)])


def twin(addr: str, hrp: str) -> str:
    """The same key's address on another Cosmos-style chain (same 20 bytes, coin type 118)."""
    return bech32_encode(hrp, bech32_decode(addr)[1])

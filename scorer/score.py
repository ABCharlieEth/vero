"""Formula v1 of realm/oracle/score.gno, for reports and for showing a score before a wallet is
proven. The realm is the authority. Both are pinned to the same fixture scores by their tests,
so change them together.

person(f, named, vouches): f is the wallet's facts (an empty dict for a wallet with no
proven facts), named whether it has a registered username, vouches how many of its
vouchers count right now (each still at a base person score of 50 or more and not an
agent). The base score (vouches=0) is what a voucher needs: 50.
"""

NAME_POINTS = 10
VOUCH_WORTH = 5
MAX_VOUCH_POINTS = 15
MIN_VOUCHER_BASE = 50


def facts_points(f):
    f = f or {}
    s = 12 * f.get("gs", 0) + 10 * f.get("ag", 0) + 8 * f.get("hg", 0)
    s += min(f.get("gd", 0), 10) * 2 + min(f.get("gr", 0), 5) * 3
    s += min(f.get("aa", 0) // 30, 10) + min(f.get("av", 0), 5) * 2 + min(f.get("ak", 0) // 30, 5)
    return s


def person(f, named=False, vouches=0):
    base = min(facts_points(f) + (NAME_POINTS if named else 0), 100)
    return min(base + min(max(vouches, 0) * VOUCH_WORTH, MAX_VOUCH_POINTS), 100)


def contribution(f):
    f = f or {}
    s = min(f.get("pk", 0), 3) * 5 + min(f.get("im", 0), 3) * 10
    us = f.get("us", 0)
    s += 15 if us >= 100 else 10 if us >= 25 else 5 if us >= 5 else 0
    s += 25 * f.get("gv", 0) + 15 * f.get("va", 0)
    return min(s, 100)

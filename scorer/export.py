"""The static export: the snapshot files the website reads, ready to publish.

    python3 -I scorer/export.py <data dir> <out dir> [--height H] [--also H]...

<data dir> holds one folder per snapshot, named by its gnoland-1 height, as the snapshot builder
writes them. The export takes the newest folder (or --height H) and writes:

    <out dir>/snapshots/latest.json          {"height", "root", "total", "time", "format",
                                              "leaves": "<height>/leaves.txt"}, plus
                                              "cohorts": "<height>/cohorts.json" when there is one
    <out dir>/snapshots/<height>/leaves.txt     unchanged bytes
    <out dir>/snapshots/<height>/snapshot.json  unchanged bytes
    <out dir>/snapshots/<height>/cohorts.json   unchanged bytes, when the folder has one

--also H adds an older snapshot's leaves.txt and snapshot.json (never its cohorts.json), for a
root the realm still accepts: every posted inputs link must keep working.

It refuses, and writes nothing, when a snapshot's leaves do not rebuild the root in its
snapshot.json, a line is not a v1 leaf, the leaves are not sorted and distinct, the counts or
heights disagree, a cohorts.json fails cohorts.check (the old private file of wallets included),
or a file already exported for that height has other bytes (a posted snapshot never changes).
"""
import json
import os
import re
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cohorts  # noqa: E402
import leaf  # noqa: E402
import merkle  # noqa: E402

NUMBER = rb"(0|[1-9][0-9]{0,9})"
LEAF = re.compile(rb"v1;(g1[02-9ac-hj-np-z]{38});" + rb";".join(k.encode() + b"=" + NUMBER for k in leaf.KEYS))
META_KEYS = {"root", "total", "height", "time", "format"}


class Refused(Exception):
    pass


def heights(data_dir):
    """Snapshot folders by height, newest first."""
    found = [int(n) for n in os.listdir(data_dir) if n.isdigit() and os.path.isdir(os.path.join(data_dir, n))]
    return sorted(found, reverse=True)


def verify(folder):
    """The snapshot's meta, checked against its leaves. Raises Refused with the reason."""
    name = os.path.basename(os.path.normpath(folder))
    try:
        with open(os.path.join(folder, "snapshot.json"), "rb") as f:
            meta = json.loads(f.read())
        with open(os.path.join(folder, "leaves.txt"), "rb") as f:
            raw = f.read()
    except (OSError, ValueError) as e:
        raise Refused(f"snapshot {name}: {e}")
    if not isinstance(meta, dict) or set(meta) != META_KEYS:
        raise Refused(f"snapshot {name}: snapshot.json must hold exactly {sorted(META_KEYS)}")
    if meta["format"] != leaf.VERSION or not re.fullmatch(r"[0-9a-f]{64}", str(meta["root"])) \
            or not all(isinstance(meta[k], int) and not isinstance(meta[k], bool) for k in ("total", "height", "time")):
        raise Refused(f"snapshot {name}: snapshot.json has a wrong format, root, total, height or time")
    if str(meta["height"]) != name:
        raise Refused(f"snapshot {name}: snapshot.json says height {meta['height']}")
    if not raw.endswith(b"\n"):
        raise Refused(f"snapshot {name}: leaves.txt does not end with a new line")
    lines = raw[:-1].split(b"\n")
    for i, line in enumerate(lines):
        m = LEAF.fullmatch(line)
        if not m:
            raise Refused(f"snapshot {name}: line {i + 1} is not a v1 leaf")
        values = dict(zip(leaf.KEYS, (int(v) for v in m.groups()[1:])))
        if any(values[k] > 1 for k in leaf.FLAGS) or any(v > leaf.MAX_COUNT for v in values.values()):
            raise Refused(f"snapshot {name}: line {i + 1} has a value out of range")
        try:
            hrp, key = leaf.bech32_decode(m.group(1).decode())
        except ValueError:
            hrp, key = "", b""
        if hrp != "g" or len(key) != 20:
            raise Refused(f"snapshot {name}: line {i + 1} has an address that is not a valid g1 address")
        if i and lines[i - 1] >= line:
            raise Refused(f"snapshot {name}: leaves are not sorted and distinct at line {i + 1}")
    if len(lines) != meta["total"]:
        raise Refused(f"snapshot {name}: {len(lines)} leaves, snapshot.json says {meta['total']}")
    if merkle.Tree(lines).root.hex() != meta["root"]:
        raise Refused(f"snapshot {name}: the leaves do not rebuild the root in snapshot.json")
    return meta


def cohort_file(folder, height):
    path = os.path.join(folder, "cohorts.json")
    if not os.path.exists(path):
        return None
    try:
        with open(path, "rb") as f:
            doc = json.loads(f.read())
    except (OSError, ValueError) as e:
        raise Refused(f"snapshot {height}: cohorts.json: {e}")
    problems = cohorts.check(doc, height)
    if problems:
        raise Refused(f"snapshot {height}: cohorts.json cannot go public ({'; '.join(problems)}); "
                      f"write it again with scorer/cohorts.py")
    return path


def plan(data_dir, height=None, also=()):
    """[(source path, published path)] and latest.json's content, after every check."""
    found = heights(data_dir)
    if not found:
        raise Refused(f"no snapshot folder in {data_dir}")
    main = found[0] if height is None else height
    if main not in found:
        raise Refused(f"no snapshot {main} in {data_dir}")
    files, latest = [], None
    for h in [main] + sorted(set(also) - {main}, reverse=True):
        if h not in found:
            raise Refused(f"no snapshot {h} in {data_dir}")
        folder = os.path.join(data_dir, str(h))
        meta = verify(folder)
        files += [(os.path.join(folder, n), f"snapshots/{h}/{n}") for n in ("leaves.txt", "snapshot.json")]
        if h == main:
            latest = dict(meta, leaves=f"{h}/leaves.txt")
            c = cohort_file(folder, h)
            if c:
                files.append((c, f"snapshots/{h}/cohorts.json"))
                latest["cohorts"] = f"{h}/cohorts.json"
    return files, latest


def same(a, b):
    with open(a, "rb") as f, open(b, "rb") as g:
        return f.read() == g.read()


def export(data_dir, out_dir, height=None, also=()):
    files, latest = plan(data_dir, height, also)
    for src, rel in files:
        dst = os.path.join(out_dir, rel)
        if os.path.exists(dst) and not same(src, dst):
            raise Refused(f"{dst} already holds other bytes: a published snapshot never changes")
    for src, rel in files:
        dst = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(src, dst)
    with open(os.path.join(out_dir, "snapshots", "latest.json"), "w") as f:
        json.dump({k: latest[k] for k in ("height", "root", "total", "time", "format", "leaves", "cohorts")
                   if k in latest}, f, indent=1)
        f.write("\n")
    # the copies, read back: the same checks on what will be served
    for h in {int(rel.split("/")[1]) for _, rel in files}:
        verify(os.path.join(out_dir, "snapshots", str(h)))
    return latest, [rel for _, rel in files] + ["snapshots/latest.json"]


def main(argv):
    args, height, also = [], None, []
    it = iter(argv)
    for a in it:
        if a == "--height":
            height = int(next(it))
        elif a == "--also":
            also.append(int(next(it)))
        else:
            args.append(a)
    if len(args) != 2:
        raise SystemExit(__doc__)
    try:
        latest, written = export(args[0], args[1], height, also)
    except Refused as e:
        raise SystemExit(f"refused: {e}")
    for rel in written:
        print(f"{os.path.getsize(os.path.join(args[1], rel)):>9} {rel}")
    print(f"snapshot {latest['height']}, root {latest['root']}, {latest['total']} wallets")


if __name__ == "__main__":
    main(sys.argv[1:])

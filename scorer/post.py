"""Posts a snapshot's root on chain: the realm's PostRoot(root, total, height, inputs), signed by
an attester key.

    python3 -I scorer/post.py <snapshot dir> [--inputs URL] [--chain-id ID] [--remote HOST:PORT]
        [--broadcast URL] [--realm PATH] [--key-home DIR] [--key NAME] [--password-file FILE]
        [--require-served]

Settings by env, flags win: VERO_CHAIN_ID, VERO_CHAIN_RPC, VERO_BROADCAST_RPC, VERO_REALM,
VERO_KEY_HOME, VERO_KEY_NAME, VERO_KEY_PASSWORD (a file), VERO_INPUTS_BASE
(the inputs link is <base>/<height>/leaves.txt). It refuses gnoland-1 and onyx-1 unless
--allow-public-chain is passed. Reads go to --remote; the transaction goes through --broadcast,
by default the chain's public RPC for onyx-1 (PUBLIC_RPC), else --remote. On gnoland-1 and onyx-1
it must be an https RPC: the node a transaction first shows up on is visible to its peers, so a
public chain's transaction is sent through its public RPC, not through a node of the poster's. Before sending it checks that the leaves rebuild the root,
that the key is an attester, and that the chain has no newer snapshot; a root already posted
is a no-op. With --require-served it first downloads the inputs link and refuses unless it
serves this snapshot's leaves.txt byte for byte: the link goes on chain for good, so the leaves
must be public before the root is. Prints one JSON line: what was posted and what it cost.
"""
import argparse
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gnotx  # noqa: E402
import leaf  # noqa: E402
from merkle import Tree  # noqa: E402

MAX_INPUTS = 200  # the realm's limit for the inputs link
# The public RPC a public chain's transactions are sent through (TLS on port 443).
PUBLIC_RPC = {"onyx-1": "https://rpc.onyx.testnets.gno.land:443"}
LINK_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:/.-_?=&%")


def load(snapshot_dir):
    """The snapshot's metadata, after checking its leaves rebuild its root, each leaf is the one
    encoding of its facts the realm takes, and they are sorted and distinct: one leaf per wallet."""
    with open(os.path.join(snapshot_dir, "snapshot.json")) as f:
        meta = json.load(f)
    with open(os.path.join(snapshot_dir, "leaves.txt"), "rb") as f:
        leaves = f.read().split(b"\n")[:-1]
    for i, line in enumerate(leaves):
        if not leaf.canonical(line):
            raise SystemExit(f"{snapshot_dir}: line {i + 1} is not a v1 leaf in the one encoding the realm takes")
        if i and leaves[i - 1] >= line:
            raise SystemExit(f"{snapshot_dir}: the leaves are not sorted and distinct at line {i + 1}")
    if len(leaves) != meta["total"] or Tree(leaves).root.hex() != meta["root"]:
        raise SystemExit(f"{snapshot_dir}: the leaves do not rebuild the snapshot's root")
    return meta


def plain_link(s):
    return 0 < len(s) <= MAX_INPUTS and set(s) <= LINK_CHARS


def served(snapshot_dir, inputs, timeout=20):
    """Refuses unless the inputs link serves this snapshot's leaves.txt, byte for byte."""
    with open(os.path.join(snapshot_dir, "leaves.txt"), "rb") as f:
        want = f.read()
    if not inputs.startswith(("https://", "http://")):
        raise SystemExit(f"the inputs link is not a web address: {inputs!r}")
    try:
        req = urllib.request.Request(inputs, headers={"Cache-Control": "no-cache", "Accept-Encoding": "identity"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            got = r.read(len(want) + 1)
    except OSError as e:
        raise SystemExit(f"the inputs link does not serve the leaves yet ({inputs}): {e}")
    if got != want:
        raise SystemExit(f"the inputs link serves other bytes than this snapshot's leaves.txt ({inputs})")


def latest(remote, realm):
    """The chain's newest snapshot as (root, total, height, inputs); root is '' when none."""
    root, total, height, inputs = gnotx.values(gnotx.qeval(remote, realm, "Latest()"))
    return root, total, height, inputs


def gas_fee_for(remote, gas_wanted):
    """Twice the chain's current gas price (auth/gasprice) for gas_wanted, in ugnot."""
    try:
        gp = json.loads(gnotx.abci_query(remote, "auth/gasprice", "") or "{}")
        ugnot, gas = int(gp["price"].removesuffix("ugnot")), int(gp["gas"])
    except (gnotx.ChainError, KeyError, ValueError, OSError):
        return "1000000ugnot"
    return f"{max(1, -(-gas_wanted * ugnot * 2 // gas))}ugnot"


def caught_up(remote, height, timeout=30):
    """Waits until the reading node has the block a transaction sent through another node went into."""
    deadline = time.time() + timeout
    while True:
        try:
            if int(gnotx.status(remote)["sync_info"]["latest_block_height"]) >= height:
                return
        except (OSError, KeyError, ValueError):
            pass
        if time.time() > deadline:
            raise SystemExit(f"the transaction went in at height {height}, but {remote} did not reach it in {timeout} s")
        time.sleep(0.5)


def post(snapshot_dir, inputs, *, chain_id, remote, realm, signer, allow_public=False,
         gas_wanted=10_000_000, gas_fee=None, require_served=False, broadcast=None):
    """Reads go to remote; the transaction goes through broadcast (default: remote)."""
    broadcast = broadcast or remote
    gnotx.guard(chain_id, remote, allow_public)
    gnotx.guard(chain_id, broadcast, allow_public)
    if chain_id in gnotx.PUBLIC_CHAINS and not broadcast.startswith("https://"):
        raise SystemExit(f"a transaction on {chain_id} goes through its public https RPC (--broadcast), "
                         f"not {broadcast}")
    meta = load(snapshot_dir)
    if not plain_link(inputs):
        raise SystemExit(f"inputs link must be 1 to {MAX_INPUTS} plain URL characters: {inputs!r}")
    if require_served:
        served(snapshot_dir, inputs)
    root, _, height, _ = latest(remote, realm)
    out = {"chain_id": chain_id, "realm": realm, "root": meta["root"], "total": meta["total"],
           "height": meta["height"], "inputs": inputs}
    if root == meta["root"]:
        return dict(out, posted=False, reason="this root is already the newest on chain")
    if root and height >= meta["height"]:
        raise SystemExit(f"the chain already has a snapshot at height {height}, "
                         f"not older than this one ({meta['height']})")
    who = signer.address()
    if gnotx.values(gnotx.qeval(remote, realm, f'IsAttester("{who}")')) != [True]:
        raise SystemExit(f"{who} is not an attester on {realm}")
    res = gnotx.call(signer, realm, "PostRoot", [meta["root"], meta["total"], meta["height"], inputs],
                     chain_id=chain_id, remote=broadcast, gas_wanted=gas_wanted,
                     gas_fee=gas_fee or gas_fee_for(remote, gas_wanted), allow_public=allow_public)
    if not res["ok"]:
        raise SystemExit(f"PostRoot failed: {res['error']}")
    if broadcast != remote and res["height"]:
        caught_up(remote, res["height"])
    if latest(remote, realm)[0] != meta["root"]:
        raise SystemExit("PostRoot went through but Latest() does not show the root")
    return dict(out, posted=True, gas_used=res["gas_used"], storage_bytes=res["storage_bytes"],
                storage_fee=res["storage_fee"], tx_height=res["height"], tx=res["hash"], broadcast=broadcast)


def main(argv=None):
    env = os.environ.get
    p = argparse.ArgumentParser(description="Post a snapshot's root with PostRoot.")
    p.add_argument("snapshot_dir")
    p.add_argument("--inputs", help="link to the published leaves (default <VERO_INPUTS_BASE>/<height>/leaves.txt)")
    p.add_argument("--chain-id", default=env("VERO_CHAIN_ID"))
    p.add_argument("--remote", default=env("VERO_CHAIN_RPC"), help="the node the reads go to")
    p.add_argument("--broadcast", default=env("VERO_BROADCAST_RPC"),
                   help="the RPC the transaction goes through (default: the chain's public RPC for onyx-1, "
                        "else --remote); an https one on gnoland-1 and onyx-1")
    p.add_argument("--realm", default=env("VERO_REALM", "gno.land/r/nym-veroscore001/oracle"))
    p.add_argument("--key-home", default=env("VERO_KEY_HOME"), help="the attester key's gnokey home")
    p.add_argument("--key", default=env("VERO_KEY_NAME", "vero"))
    p.add_argument("--password-file", default=env("VERO_KEY_PASSWORD"), help="a file holding the key's password")
    p.add_argument("--allow-public-chain", action="store_true",
                   help="needed to post on gnoland-1 or onyx-1; never in tests")
    p.add_argument("--require-served", action="store_true",
                   help="refuse unless the inputs link already serves these exact leaves")
    a = p.parse_args(argv)
    if not a.chain_id or not a.remote:
        p.error("set --chain-id and --remote (or VERO_CHAIN_ID and VERO_CHAIN_RPC)")
    gnotx.guard(a.chain_id, a.remote, a.allow_public_chain)
    if not a.key_home or not a.password_file:
        p.error("set --key-home and --password-file (or VERO_KEY_HOME and VERO_KEY_PASSWORD)")
    inputs = a.inputs
    if not inputs:
        base = env("VERO_INPUTS_BASE")
        if not base:
            p.error("set --inputs or VERO_INPUTS_BASE")
        with open(os.path.join(a.snapshot_dir, "snapshot.json")) as f:
            inputs = f"{base.rstrip('/')}/{json.load(f)['height']}/leaves.txt"
    signer = gnotx.Signer(a.key_home, a.key, a.password_file)
    broadcast = a.broadcast or PUBLIC_RPC.get(a.chain_id) or a.remote
    print(json.dumps(post(a.snapshot_dir, inputs, chain_id=a.chain_id, remote=a.remote, realm=a.realm,
                          signer=signer, allow_public=a.allow_public_chain,
                          require_served=a.require_served, broadcast=broadcast)))


if __name__ == "__main__":
    main()

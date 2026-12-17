import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gnotx  # noqa: E402
import leaf  # noqa: E402
import post  # noqa: E402
from merkle import Tree  # noqa: E402

OK_OUTPUT = """Enter password.
("g1abc" .uverse.address)

OK!
GAS WANTED: 50000000
GAS USED:   14712345
HEIGHT:     42
EVENTS:     [{"type":"FactsProven"}]
STORAGE DELTA:  3441 bytes
STORAGE FEE:    344100ugnot
TX HASH:    abcd==
"""

FAILED_OUTPUT = """Enter password.
GAS WANTED: 50000000
GAS USED:   1834202
HEIGHT:     0
TX HASH:
--= Error =--
Data: only the admin can do this
Msg Traces:
    0  gno/tm2/pkg/errors/errors.go:103 - deliver transaction failed: log:msg:0,success:false,log:--= Error =--
Data: errors.FmtError{format:"only the admin can do this", args:[]interface {}(nil)}
Msg Traces:
    0  /__w/gno/gno/tm2/pkg/errors/errors.go:103 - VM panic: only the admin can do this
Stacktrace:
panic: only the admin can do this
assertAdmin at gno.land/r/nym-veroscore001/oracle/oracle.gno:97
"""


class Guard(unittest.TestCase):
    def test_public_chains_need_the_flag(self):
        with mock.patch.object(gnotx, "REFUSED_PORTS", {26657}):
            for chain_id, remote in (("gnoland-1", "127.0.0.1:36000"), ("onyx-1", "127.0.0.1:36000"),
                                     ("dev", "127.0.0.1:26657"), ("dev", "localhost:26657"),
                                     ("dev", "127.0.0.1:26657/"), ("dev", "127.0.0.1:026657"),
                                     ("dev", "http://127.0.0.1:26657"), ("dev", "[::1]:26657"),
                                     ("dev", "127.0.0.1:99999"), ("dev", "127.0.0.1:x")):
                with self.assertRaises(gnotx.PublicChainRefused, msg=(chain_id, remote)):
                    gnotx.guard(chain_id, remote)
                gnotx.guard(chain_id, remote, allow_public=True)
            gnotx.guard("dev", "127.0.0.1:36000")
            gnotx.guard("dev", "127.0.0.1")


    def test_post_refuses_before_reading_anything(self):
        signer = gnotx.Signer("/nonexistent", "nobody", "/nonexistent")
        with self.assertRaises(gnotx.PublicChainRefused):
            post.post("/nonexistent", "http://x/leaves.txt", chain_id="gnoland-1", remote="127.0.0.1:1",
                      realm="gno.land/r/x/y", signer=signer)

    def test_the_command_line_refuses_too(self):
        with self.assertRaises(SystemExit) as e:
            post.main(["/nonexistent", "--chain-id", "onyx-1", "--remote", "127.0.0.1:1", "--inputs", "http://x"])
        self.assertIn("refusing", str(e.exception))

    def test_no_key_by_default(self):
        env = {k: v for k, v in os.environ.items() if not k.startswith("VERO_KEY_")}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch("sys.stderr"):
            with self.assertRaises(SystemExit) as e:
                post.main(["/nonexistent", "--chain-id", "dev", "--remote", "127.0.0.1:1", "--inputs", "http://x"])
        self.assertEqual(e.exception.code, 2)  # usage: set --key-home and --password-file


class Results(unittest.TestCase):
    def test_success_report(self):
        r = gnotx.parse_result(0, OK_OUTPUT, "")
        self.assertTrue(r["ok"])
        self.assertEqual((r["gas_used"], r["gas_wanted"], r["height"]), (14712345, 50000000, 42))
        self.assertEqual((r["storage_bytes"], r["storage_fee"]), (3441, 344100))
        self.assertEqual(r["data"], ['("g1abc" .uverse.address)'])
        self.assertEqual(r["hash"], "abcd==")

    def test_failure_names_the_panic(self):
        r = gnotx.parse_result(1, FAILED_OUTPUT, "")
        self.assertFalse(r["ok"])
        self.assertEqual(r["error"], "only the admin can do this")

    def test_refund(self):
        r = gnotx.parse_result(0, "OK!\nGAS USED: 5\nSTORAGE DELTA:  -120 bytes\nSTORAGE REFUND: 12000ugnot\n", "")
        self.assertEqual((r["storage_bytes"], r["storage_fee"]), (-120, -12000))


class Values(unittest.TestCase):
    def test_typed_values(self):
        got = gnotx.values('("29ca" string)\n(5925 int)\n(2112091 int64)\n("http://a/b" string)')
        self.assertEqual(got, ["29ca", 5925, 2112091, "http://a/b"])
        self.assertEqual(gnotx.values('("g1x" .uverse.address)\n(true bool)'), ["g1x", True])
        self.assertEqual(gnotx.values("(nil *gno.land/r/sys/users.UserData)"), ["nil"])
        self.assertEqual(gnotx.values('("" string)\n( string)\n(0 int)'), ["", "", 0])

    def test_go_strings(self):
        s = '{\\"a\\":\\"x\\\\y\\",\\"n\\":1}\\n\\u00e9\\xc3\\xa9'
        self.assertEqual(gnotx.go_unquote(s), '{"a":"x\\y","n":1}\néé')
        got = gnotx.values('("{\\"proven\\":true,\\"facts\\":null}" string)')
        self.assertEqual(json.loads(got[0]), {"proven": True, "facts": None})


class Snapshot(unittest.TestCase):
    def test_load_checks_the_root(self):
        leaves = sorted(leaf.encode(leaf.bech32_encode("g", bytes([i]) * 20), {"gd": i}) for i in (1, 2, 3))
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "leaves.txt"), "wb") as f:
                f.write(b"\n".join(leaves) + b"\n")
            meta = {"root": Tree(leaves).root.hex(), "total": 3, "height": 7}
            with open(os.path.join(d, "snapshot.json"), "w") as f:
                json.dump(meta, f)
            self.assertEqual(post.load(d)["height"], 7)
            meta["root"] = "00" * 32
            with open(os.path.join(d, "snapshot.json"), "w") as f:
                json.dump(meta, f)
            with self.assertRaises(SystemExit):
                post.load(d)

    def test_inputs_link(self):
        self.assertTrue(post.plain_link("https://example.org/snapshots/2112091/leaves.txt"))
        self.assertTrue(post.plain_link("ipfs://bafy/leaves.txt"))
        self.assertFalse(post.plain_link(""))
        self.assertFalse(post.plain_link("http://x/<script>"))
        self.assertFalse(post.plain_link("http://x/" + "a" * 200))


class FakeGnokey:
    """Stands in for gnotx's subprocess: records every gnokey command and runs none."""

    def __init__(self, addr):
        self.addr, self.cmds = addr, []

    def run(self, cmd, **kw):
        self.cmds.append(cmd)
        if cmd[1] == "list":
            out = f"0. k (local) - addr: {self.addr} pub: gpub1x, path: <nil>\n"
        else:
            out = "OK!\nGAS WANTED: 10000000\nGAS USED: 5900000\nHEIGHT: 42\nTX HASH: x\n"
        return subprocess.CompletedProcess(cmd, 0, out, "")


class Broadcast(unittest.TestCase):
    """A public chain's transaction goes through its public RPC; the reads stay on --remote."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.snap = os.path.join(self.tmp.name, "7")
        os.makedirs(self.snap)
        leaves = sorted(leaf.encode(leaf.bech32_encode("g", bytes([i]) * 20), {"gd": i}) for i in (1, 2))
        with open(os.path.join(self.snap, "leaves.txt"), "wb") as f:
            f.write(b"\n".join(leaves) + b"\n")
        self.root = Tree(leaves).root.hex()
        with open(os.path.join(self.snap, "snapshot.json"), "w") as f:
            json.dump({"root": self.root, "total": 2, "height": 7}, f)
        self.pw = os.path.join(self.tmp.name, "pw")
        open(self.pw, "w").close()
        self.addr = leaf.bech32_encode("g", bytes(20))
        self.reads, self.posted = [], False

    def tearDown(self):
        self.tmp.cleanup()

    def abci_query(self, remote, path, data):
        self.reads.append(remote)
        if data.endswith("Latest()"):
            if self.gnokey.cmds and "PostRoot" in self.gnokey.cmds[-1]:
                return f'("{self.root}" string)\n(2 int)\n(7 int64)\n("https://x/7/leaves.txt" string)'
            return "( string)\n(0 int)\n(0 int64)\n( string)"
        return "(true bool)"  # IsAttester

    def post(self, **kw):
        self.gnokey = FakeGnokey(self.addr)
        signer = gnotx.Signer(self.tmp.name, "k", self.pw)
        with mock.patch.object(gnotx, "subprocess", self.gnokey), \
                mock.patch.object(gnotx, "abci_query", self.abci_query), \
                mock.patch.object(gnotx, "status", lambda remote: {"sync_info": {"latest_block_height": "42"}}):
            return post.post(self.snap, "https://x/7/leaves.txt", realm="gno.land/r/x/y", signer=signer,
                             gas_fee="1ugnot", **kw)

    def test_the_transaction_goes_through_the_broadcast_rpc(self):
        out = self.post(chain_id="onyx-1", remote="127.0.0.1:1", allow_public=True,
                        broadcast="https://rpc.example.org:443")
        sent = [c for c in self.gnokey.cmds if c[1] == "maketx"]
        self.assertEqual(len(sent), 1)
        self.assertEqual(sent[0][sent[0].index("-remote") + 1], "https://rpc.example.org:443")
        self.assertEqual(set(self.reads), {"127.0.0.1:1"})
        self.assertEqual((out["posted"], out["broadcast"]), (True, "https://rpc.example.org:443"))

    def test_a_public_chain_needs_an_https_rpc(self):
        for chain_id in ("onyx-1", "gnoland-1"):
            with self.subTest(chain_id=chain_id), self.assertRaises(SystemExit) as e:
                self.post(chain_id=chain_id, remote="127.0.0.1:1", allow_public=True)
            self.assertIn("public https RPC", str(e.exception))
        self.assertEqual((self.reads, self.gnokey.cmds), ([], []))

    def test_a_dev_chain_sends_through_its_remote(self):
        self.post(chain_id="dev", remote="127.0.0.1:1")
        sent = [c for c in self.gnokey.cmds if c[1] == "maketx"]
        self.assertEqual(sent[0][sent[0].index("-remote") + 1], "127.0.0.1:1")

    def test_the_command_line_takes_onyx_public_rpc(self):
        seen = {}
        env = {k: v for k, v in os.environ.items() if k != "VERO_BROADCAST_RPC"}
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(post, "post", lambda *a, **kw: seen.update(kw) or {}), mock.patch("builtins.print"):
            post.main([self.snap, "--chain-id", "onyx-1", "--remote", "127.0.0.1:1", "--inputs", "https://x/7/leaves.txt",
                       "--key-home", self.tmp.name, "--password-file", self.pw, "--allow-public-chain"])
        self.assertEqual((seen["remote"], seen["broadcast"]), ("127.0.0.1:1", post.PUBLIC_RPC["onyx-1"]))
        self.assertEqual(post.PUBLIC_RPC["onyx-1"], "https://rpc.onyx.testnets.gno.land:443")


class Served(unittest.TestCase):
    """--require-served: the inputs link must serve the snapshot's leaves before the root goes on chain."""

    def setUp(self):
        import functools
        import http.server
        import threading
        self.tmp = tempfile.TemporaryDirectory()
        self.snap = os.path.join(self.tmp.name, "snap")
        self.site = os.path.join(self.tmp.name, "site")
        os.makedirs(self.snap)
        os.makedirs(os.path.join(self.site, "7"))
        with open(os.path.join(self.snap, "leaves.txt"), "wb") as f:
            f.write(b"v1;a\nv1;b\n")
        with open(os.path.join(self.site, "7", "leaves.txt"), "wb") as f:
            f.write(b"v1;a\nv1;b\n")
        with open(os.path.join(self.site, "7", "other.txt"), "wb") as f:
            f.write(b"v1;a\n")
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=self.site)
        handler.log_message = lambda *a: None
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def test_only_the_same_bytes_pass(self):
        post.served(self.snap, f"{self.base}/7/leaves.txt")
        for link in (f"{self.base}/7/other.txt", f"{self.base}/8/leaves.txt", "ftp://x/leaves.txt"):
            with self.subTest(link=link), self.assertRaises(SystemExit):
                post.served(self.snap, link)


if __name__ == "__main__":
    unittest.main()

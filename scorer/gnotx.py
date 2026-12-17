"""Talks to a gno.land chain: reads through the node's RPC (vm/qeval, vm/qrender), transactions
through gnokey, with the key's password read from a file and never shown.

Every transaction goes through guard(): it refuses the public chains (gnoland-1, onyx-1) and
the RPC ports named in VERO_REFUSE_PORTS (a validator's own, say) unless the caller passes
allow_public=True explicitly.
"""
import base64
import json
import os
import re
import subprocess
import urllib.parse
import urllib.request

PUBLIC_CHAINS = {"gnoland-1", "onyx-1"}
REFUSED_PORTS = {int(p) for p in os.environ.get("VERO_REFUSE_PORTS", "").replace(" ", "").split(",") if p.isdigit()}
GNOKEY = os.environ.get("VERO_GNOKEY", "gnokey")


class ChainError(RuntimeError):
    pass


class PublicChainRefused(SystemExit):
    pass


def port_of(remote):
    """The port of host:port or of a URL as a number (None when it names none). ValueError when
    it cannot be read: "127.0.0.1:026657" is port 26657 to the HTTP client, and so here."""
    return urllib.parse.urlsplit(remote if "://" in remote else "//" + remote).port


def guard(chain_id, remote, allow_public=False):
    """Refuses a transaction to a public chain unless it is explicitly allowed. A remote whose
    port cannot be read is refused too: the check must not be the weak part."""
    if allow_public:
        return
    try:
        port = port_of(remote)
    except ValueError:
        port = -1
    if chain_id in PUBLIC_CHAINS or port == -1 or port in REFUSED_PORTS:
        raise PublicChainRefused(
            f"refusing to send a transaction to {chain_id} at {remote}: "
            "a public chain or a refused port needs the explicit allow flag")


# Reads


def abci_query(remote, path, data):
    query = urllib.parse.urlencode([("path", '"' + path + '"'), ("data", "0x" + data.encode().hex())])
    with urllib.request.urlopen(f"http://{remote}/abci_query?{query}", timeout=15) as r:
        res = json.load(r)["result"]["response"]["ResponseBase"]
    if res.get("Error"):
        raise ChainError(_first_line(res.get("Log") or str(res["Error"])))
    return base64.b64decode(res.get("Data") or b"").decode()


def qeval(remote, pkgpath, expr):
    """The raw vm/qeval answer for pkgpath.expr, like '("abc" string)\\n(5 int)'."""
    return abci_query(remote, "vm/qeval", f"{pkgpath}.{expr}")


def qrender(remote, pkgpath, path=""):
    return abci_query(remote, "vm/qrender", f"{pkgpath}:{path}")


def status(remote):
    with urllib.request.urlopen(f"http://{remote}/status", timeout=5) as r:
        return json.load(r)["result"]


_VALUE = re.compile(r'\((?:"((?:[^"\\]|\\.)*)"|([^\s()]+)) ([^()]+?)\)$')


def values(answer):
    """qeval's typed values as Python values: strings unquoted, numbers as int, bools as bool.
    Anything else (structs, pointers, nil) comes back as its raw text."""
    out = []
    for line in answer.strip().split("\n"):
        line = line.strip()
        if not line:
            continue
        m = _VALUE.match(line)
        if not m:
            # some builds print an empty string as "( string)"
            out.append("" if line in ("( string)", "( .uverse.address)") else line)
            continue
        quoted, bare, typ = m.groups()
        if quoted is not None:
            out.append(go_unquote(quoted))
        elif typ == "bool":
            out.append(bare == "true")
        elif re.fullmatch(r"u?int(8|16|32|64)?", typ):
            out.append(int(bare))
        else:
            out.append(bare)
    return out


def go_unquote(s):
    """The inside of a Go double-quoted string literal, unescaped."""
    out, i = [], 0
    simple = {"n": "\n", "t": "\t", "r": "\r", '"': '"', "\\": "\\", "'": "'",
              "a": "\a", "b": "\b", "f": "\f", "v": "\v"}
    raw = bytearray()

    def flush():
        if raw:
            out.append(raw.decode("utf-8", "replace"))
            raw.clear()

    while i < len(s):
        c = s[i]
        if c != "\\":
            flush()
            out.append(c)
            i += 1
            continue
        e = s[i + 1]
        if e in simple:
            flush()
            out.append(simple[e])
            i += 2
        elif e == "x":
            raw.append(int(s[i + 2:i + 4], 16))
            i += 4
        elif e == "u":
            flush()
            out.append(chr(int(s[i + 2:i + 6], 16)))
            i += 6
        elif e == "U":
            flush()
            out.append(chr(int(s[i + 2:i + 10], 16)))
            i += 10
        elif e in "01234567":
            raw.append(int(s[i + 1:i + 4], 8))
            i += 4
        else:
            raise ValueError(f"bad escape \\{e}")
    flush()
    return "".join(out)


def _first_line(log):
    """The message of an abci error log: its first trace line, else its first plain line."""
    for line in log.splitlines():
        m = re.match(r"^\s*\d+\s+\S+ - (.*)$", line)
        if m:
            return m.group(1).strip()
    lines = [x.strip() for x in log.splitlines() if x.strip() and not x.startswith("--=")]
    return lines[0] if lines else log.strip()


# Transactions


class Signer:
    """A gnokey key used by path: its home, name and password file."""

    def __init__(self, home, name, password_file):
        self.home, self.name, self.password_file = home, name, password_file

    def address(self):
        r = subprocess.run([GNOKEY, "list", "-home", self.home], capture_output=True, text=True, timeout=30)
        for line in r.stdout.splitlines():
            parts = line.split()
            if len(parts) > 1 and parts[1] == self.name:
                m = re.search(r"addr: (g1[02-9ac-hj-np-z]{38})", line)
                if m:
                    return m.group(1)
        raise ChainError(f"no key {self.name} in {self.home}")


def _tx(signer, args, chain_id, remote, allow_public, timeout=120):
    guard(chain_id, remote, allow_public)
    cmd = [GNOKEY, "maketx"] + args + [
        "-broadcast", "-chainid", chain_id, "-remote", remote,
        "-home", signer.home, "-insecure-password-stdin", signer.name]
    with open(signer.password_file) as pw:
        r = subprocess.run(cmd, stdin=pw, capture_output=True, text=True, timeout=timeout)
    return parse_result(r.returncode, r.stdout, r.stderr)


def parse_result(code, stdout, stderr):
    """gnokey's broadcast report as a dict: ok, gas_wanted, gas_used, height, hash,
    storage_bytes, storage_fee (ugnot, negative for a refund), data (the call's return
    lines), error."""
    text = stdout + "\n" + stderr
    res = {"ok": code == 0 and "OK!" in stdout, "gas_wanted": None, "gas_used": None, "height": None,
           "hash": None, "storage_bytes": 0, "storage_fee": 0, "data": [], "error": None}
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("GAS WANTED:"):
            res["gas_wanted"] = int(s.split(":", 1)[1])
        elif s.startswith("GAS USED:"):
            res["gas_used"] = int(s.split(":", 1)[1])
        elif s.startswith("HEIGHT:"):
            res["height"] = int(s.split(":", 1)[1])
        elif s.startswith("TX HASH:"):
            res["hash"] = s.split(":", 1)[1].strip()
        elif s.startswith("STORAGE DELTA:"):
            res["storage_bytes"] = int(s.split(":", 1)[1].split()[0])
        elif s.startswith("STORAGE FEE:"):
            res["storage_fee"] = _ugnot(s.split(":", 1)[1])
        elif s.startswith("STORAGE REFUND:"):
            res["storage_fee"] = -_ugnot(s.split(":", 1)[1])
    if res["ok"]:
        head = stdout.split("OK!", 1)[0]
        res["data"] = [x for x in head.strip().splitlines() if x.strip() and not x.startswith("Enter password")]
    else:
        res["error"] = _error_text(text)
    return res


def _ugnot(s):
    m = re.search(r"(-?\d+)ugnot", s)
    return int(m.group(1)) if m else 0


def _error_text(text):
    """The most useful line of a failed broadcast: the realm's panic, else the error's data,
    else its first trace."""
    lines = text.splitlines()
    for line in lines:
        m = re.match(r"^\s*panic: (.+)$", line)
        if m:
            return m.group(1).strip()[:300]
    for line in lines:
        m = re.match(r"^Data: ([^{}]+)$", line.strip())
        if m:
            return m.group(1).strip()[:300]
    for line in lines:
        m = re.match(r"^\s*\d+\s+\S+ - (.*)$", line)
        if m:
            return m.group(1).strip()[:300]
    for line in text.splitlines():
        s = line.strip()
        if s.lower().startswith(("error", "panic", "unhandled panic")) or "Error:" in s:
            return s[:300]
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    return lines[0][:300] if lines else "gnokey failed with no output"


def call(signer, pkgpath, func, args, *, chain_id, remote, gas_wanted=20_000_000,
         gas_fee="1000000ugnot", send="", max_deposit="", allow_public=False):
    a = ["call", "-pkgpath", pkgpath, "-func", func, "-gas-fee", gas_fee, "-gas-wanted", str(gas_wanted)]
    if send:
        a += ["-send", send]
    if max_deposit:
        a += ["-max-deposit", max_deposit]
    for x in args:
        a += ["-args", str(x)]
    return _tx(signer, a, chain_id, remote, allow_public)


def run(signer, script, *, chain_id, remote, gas_wanted=50_000_000, gas_fee="1000000ugnot", allow_public=False):
    """MsgRun: the script's main() runs as its own ephemeral realm, not as the key."""
    a = ["run", "-gas-fee", gas_fee, "-gas-wanted", str(gas_wanted)]
    guard(chain_id, remote, allow_public)
    cmd = [GNOKEY, "maketx"] + a + [
        "-broadcast", "-chainid", chain_id, "-remote", remote,
        "-home", signer.home, "-insecure-password-stdin", signer.name, script]
    with open(signer.password_file) as pw:
        r = subprocess.run(cmd, stdin=pw, capture_output=True, text=True, timeout=120)
    return parse_result(r.returncode, r.stdout, r.stderr)


def addpkg(signer, pkgdir, pkgpath, *, chain_id, remote, gas_wanted=200_000_000,
           gas_fee="1000000ugnot", max_deposit="", allow_public=False):
    a = ["addpkg", "-pkgdir", pkgdir, "-pkgpath", pkgpath, "-gas-fee", gas_fee, "-gas-wanted", str(gas_wanted)]
    if max_deposit:
        a += ["-max-deposit", max_deposit]
    return _tx(signer, a, chain_id, remote, allow_public, timeout=300)

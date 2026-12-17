# Vero

**Oracle of Proof.** Two scores for every gno.land wallet, made from its public history and readable by
any realm on chain.

- **Person**, 0 to 100: how costly this wallet would be to fake.
- **Contribution**, 0 to 100: what it built and did for gno.land.

```go
import vero "gno.land/r/nym-veroscore001/oracle"

func Join(cur realm) {
	caller := cur.Previous()
	if !caller.IsUser() || !vero.IsHuman(caller.Address(), 50) {
		panic("people only")
	}
	// ...
}
```

Live at the same path on gno.land mainnet (gnoland-1) and on the testnet (onyx-1):
https://gno.land/r/nym-veroscore001/oracle and https://onyx.testnets.gno.land/r/nym-veroscore001/oracle .
The website: https://abcharlieeth.github.io/vero/

## Why

Anything on gno.land that gives one share per wallet (an airdrop, a poll, a faucet, an allowlist) can be
taken by one person with a script and many fresh keys. Vero does not guess who is real. It reads what
each key did in public, on gno.land and with the same key on AtomOne and the Cosmos Hub, and turns that into
two numbers a realm can gate on. Days of activity, votes, stake held for months and airdrops from years ago
cost time and money to fake, and the cost grows with every wallet.

What makes it trustworthy:

- **Two scores, not one.** "Is this costly to fake?" and "what did it build?" are different questions. A poll
  for people and a grant for builders need different gates.
- **Facts, not verdicts.** The oracle posts facts (13 numbers per wallet), never scores and never labels.
  The realm computes the scores with the formula in its own code (`score.gno`, version 1), the same for every
  caller. A realm that wants other weights reads the raw facts with `FactsOf`.
- **One root, anyone proves.** Each snapshot is one Merkle root over every wallet's facts, posted in one
  transaction. The leaves are published. Anyone brings any wallet's facts on chain with a proof, or a realm
  checks a proof inside its own transaction and stores nothing. gno verifies the proof natively
  (`crypto/merkle`), so the realm keeps one small record per snapshot (the last two), not a table of
  6,000 wallets.
- **Anyone can check the oracle.** Every fact comes from public chain data and the leaves are published:
  anyone can rebuild the root, and anyone with an indexer of the same chains can recompute the leaves.

## From history to a score

1. **Read.** A snapshot takes every gnoland-1 address that took part in a transaction up to one height, its
   snapshot height, and reads each one's facts from public chain data, as defined below. AtomOne facts stop
   at that block's time. The program that reads them is not in this repository ([Where snapshots come
   from](#where-snapshots-come-from)).
2. **Leaf.** Each wallet becomes one line, like
   `v1;g1...;gs=1;gd=4;gr=0;ag=1;hg=0;aa=617;av=0;ak=100;pk=0;im=0;us=0;gv=0;va=0`: always the same 13 keys
   in the same order, so one set of facts has exactly one encoding. Leaves are sorted.
3. **Root.** The leaves form a Tendermint simple Merkle tree: leaf hash `SHA256(0x00 || leaf)`, inner hash
   `SHA256(0x01 || left || right)`, split at the largest power of two below the count. That is the tree gno's
   `crypto/merkle.VerifySimpleProof` checks. Each snapshot's `leaves.txt` and `snapshot.json` are published,
   and an attester posts `PostRoot(root, total, height, inputs)`, where `inputs` links to those leaves.
4. **Prove.** Anyone sends `Prove(leaf, index, aunts)`: the leaf as published, its index, and the sibling
   hashes from the leaf up as one hex string. A proof passes against the newest root or the one before it.
   The realm stores the parsed facts. Or a realm calls `Check(leaf, index, aunts)` inside its own
   transaction: it verifies the same way and stores nothing.
5. **Score.** The realm scores the facts with the formula in its code. The username (from `r/sys/users`)
   and vouches are read live.

### The 13 facts

Each fact is defined by what happened on chain, never by how a database stores it, so any indexer of the
three chains (or a node and patience) gives the same numbers. A snapshot has a gnoland-1 height and that
block's time (both in its `snapshot.json`): gnoland-1 history counts up to that height, AtomOne history up
to that time. A transaction is successful when its result carries no error, and a day is a UTC calendar day
of the block time.

**The wallets** are every `g1` address that took part in a gnoland-1 transaction up to the snapshot height,
genesis transactions included: the account that sent one of its messages (a bank send, a realm call, a
script run, or a package deploy, approval or rejection), also in a failed transaction; the sender or
receiver of coins or of a GRC20 `Transfer` event; and the creator of a package. Realm addresses that
received coins or tokens are among them.

| Key | Fact | What it counts on chain |
|---|---|---|
| `gs` | In gnoland-1's genesis airdrop | 1 when gnoland-1's genesis file holds a balance for the address (an entry `"<address>=<coins>"`); the address anywhere else in that file, in a genesis package's code or as its creator, does not count |
| `gd` | Days active on gno.land | distinct days of successful gnoland-1 transactions holding a message the wallet sent: a bank send, a realm call, a script run, or a package deploy, approval or rejection |
| `gr` | Realms used | distinct realm paths the wallet called with `vm.m_call` in successful transactions |
| `ag` | Same key in AtomOne's genesis airdrop | 1 when the wallet's `atone1` twin appears in atomone-1's genesis file |
| `hg` | Same key in the Cosmos Hub's 2021 genesis | 1 when its `cosmos1` twin appears in cosmoshub-4's genesis file |
| `aa` | Age on AtomOne | whole days from the first atomone-1 transaction the twin signed, successful or not, to the snapshot time; 0 when it signed none. Receiving a transfer is not signing |
| `av` | AtomOne votes | distinct atomone-1 governance proposals the twin voted on, a vote cast for it through an authz grant included |
| `ak` | ATONE staked | whole days from the twin's first atomone-1 delegation to the snapshot time, or to its last undelegation when that came after its last delegation; 0 with no delegation. A delegation run through an authz grant counts; a redelegation counts as neither |
| `pk` | Packages deployed | distinct package paths the wallet deployed (`vm.m_addpkg`, the wallet as creator) in successful transactions and that are live: deployed in gnoland-1's genesis, or approved by a successful `vm.m_enable_pkg`. A deploy still waiting for approval, or rejected, does not count |
| `im` | Importers | distinct namespaces of other live gnoland-1 packages whose code imports one of those packages, the wallet's own namespaces left out. A namespace is the path element after `gno.land/r/` or `gno.land/p/` |
| `us` | Users | distinct other addresses that called one of those packages under `gno.land/r/` with `vm.m_call` in successful transactions |
| `gv` | GovDAO member | 1 when the address is on the member list of `gno.land/r/gov/dao/memberstore/v0`, in any tier |
| `va` | Validator | 1 when it is the operator of a `gno.land/r/gnops/valopers` profile whose signing address is in the active validator set (a node's `/validators`) |

The "same key" on another chain is the same 20 bytes of address under another prefix (`g1`, `atone1`,
`cosmos1`): one seed used on all three chains with coin type 118 gives one key. A wallet whose owner used
another seed elsewhere simply has no facts there.

`gv`, `va` and `im` are read as they stand when the snapshot is built, not as they were at its height: the
build runs right after it picks the height, but a rebuild days later can differ on those three. Every other
fact stops at the snapshot point.

### Vouches

People who already score well can bring others in. A wallet with proven facts, not an agent, whose **base**
person score (facts and username, no vouches) is 50 or more may vouch for up to 3 wallets with
`Vouch(target)`, and take a vouch back any time with `Unvouch(target)`; the place a vouch taken back frees can
be used again 30 days later, so the same vouchers cannot lift one wallet after another past a one-time gate (a
poll, an airdrop claim), each passing once before the vouches move on. A wallet keeps up to 8 vouchers. At
read time each voucher still at base 50 or more and not an agent adds 5 points, at most 15. Vouch points never
count toward anyone's base, so vouches cannot feed each other in a loop. A wallet with no proven facts can
still reach 25 with a username and three vouches: a way in for newcomers, under any bar set at 50. When a
list of 8 is full, a new vouch takes the place of the oldest voucher that no longer counts; if all 8 count,
it is refused.

### Agents

A wallet run by software can be bound to the person who answers for it. It takes both keys, in either
order: the owner claims the agent, `ClaimAgent(agent, label)`, and the agent accepts the owner with its own
key, `AcceptOwner(owner)`. Each side's word is kept under its own wallet, so no third wallet can replace,
remove or block a claim or an acceptance. A registered agent scores 0 as a person and can neither vouch nor
be vouched for; `AgentOwner(agent)` names its owner. Either side ends the binding with
`ReleaseAgent(agent)`. An owner claims at most 16 agents, waiting claims included, and a label shows only
once both sides agreed.

### No rollback

Facts from an older snapshot never replace facts from a newer one: `Prove` refuses a proof against the
previous root for a wallet whose facts on chain are newer, and `Check` scores the newer facts on chain in
that case. A proof against the same snapshot again is fine.

### What it is not

Vero makes faking a person more expensive. It does **not** prove that one person holds only one wallet,
and it labels no one: it shows facts and scores. A high score says a key has a long, costly public history;
a low score says only that the history is short or not found, which is true of every newcomer.

## The formula, version 1

The weights live in `realm/oracle/score.gno`. They are fixed per realm version on purpose: a realm that gates
on a score never sees the formula change under it.

**Person**, 0 to 100 (an agent scores 0):

| Part | Fact | Points |
|---|---|---|
| Roots, up to 30 | `gs` in gno.land's genesis airdrop | 12 |
| | `ag` same key in AtomOne's genesis airdrop | 10 |
| | `hg` same key in the Cosmos Hub's 2021 genesis | 8 |
| gno.land, up to 35 | `gd` days active | 2 a day, up to 20 |
| | `gr` realms used | 3 each, up to 15 |
| AtomOne, up to 25 | `aa` age | 1 for each 30 days, up to 10 |
| | `av` proposals voted on | 2 each, up to 10 |
| | `ak` days staked | 1 for each 30 days, up to 5 |
| Username | registered in `r/sys/users`, read live | 10 |
| Vouches | each voucher that counts | 5, up to 15 |

Base = min(100, facts + username). Person = min(100, base + vouch points). Facts alone give at most 90.

**Contribution**, 0 to 100:

| Part | Fact | Points |
|---|---|---|
| Builder, up to 60 | `pk` packages deployed | 5 each, up to 15 |
| | `im` other namespaces importing them | 10 each, up to 30 |
| | `us` wallets using its realms | 5 from 5, 10 from 25, 15 from 100 |
| Governance and network, up to 40 | `gv` GovDAO member | 25 |
| | `va` gnoland-1 validator operator | 15 |

Why these weights: most active gnoland-1 wallets are old airdrop wallets (4,888 of the 6,375 wallets in
the 2026-12-15 snapshot, about 77%, are in gnoland-1's genesis airdrop), so age alone separates little and
what the key does weighs most. Days and breadth count, never raw call counts, which a script inflates.

## Use it from a realm

Bind every gate to the caller. `cur.Previous()` is who called your function: check `IsUser()` when only
people should act (any address can be vouched for, a realm's included), and pass the caller's own address.

```go
package airdrop

import vero "gno.land/r/nym-veroscore001/oracle"

// Claim: people only. Other realms, agents and wallets under the bar are refused.
func Claim(cur realm) {
	caller := cur.Previous()
	if !caller.IsUser() || !vero.IsHuman(caller.Address(), 50) {
		panic("people only")
	}
	// ... give caller.Address() its share, once
}
```

A wallet whose facts are not on chain yet can carry its own proof, checked inside your transaction and
stored nowhere. Published proofs are public, so always compare the wallet with the caller:

```go
func ClaimWithProof(cur realm, leaf string, index int, aunts string) {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic("only a wallet can claim")
	}
	wallet, person, _, valid := vero.Check(leaf, index, aunts)
	if !valid || wallet != caller.Address() || person < 50 {
		panic("bring a valid proof for your own wallet")
	}
	// ... give caller.Address() its share, once
}
```

Other reads:

```go
person := vero.PersonScore(addr)             // 0 to 100, vouches included
base := vero.BasePersonScore(addr)           // facts and username only
contribution := vero.ContributionScore(addr) // 0 to 100
facts, ok := vero.FactsOf(addr)              // the raw facts, to weigh your own way
// facts.Height is the gnoland-1 height they were read at: how fresh they are
owner, isAgent := vero.AgentOwner(addr)
```

The realm's surface (`gno.land/r/nym-veroscore001/oracle`):

| Kind | Functions |
|---|---|
| Scores | `IsHuman(addr, bar)`, `PersonScore`, `BasePersonScore`, `VouchPoints`, `ContributionScore`, `FactsOf`, `Check(leaf, index, aunts)` |
| Anyone | `Prove(leaf, index, aunts)`, `Vouch(target)`, `Unvouch(target)`, `ClaimAgent(agent, label)`, `AcceptOwner(owner)`, `ReleaseAgent(agent)` |
| Reads | `Latest()`, `Status()` and `Wallet(addr)` (JSON for apps), `AgentOwner`, `AgentsOf`, `Vouchers`, `VouchesBy`, `VouchWaits`, `ProvenCount`, `IsAttester`, `Admin` |
| Attester | `PostRoot(rootHex, total, height, inputs)` |
| Admin | `AddAttester`, `RemoveAttester`, `RevokeRoot(rootHex)`, `SetAdmin(addr)` (an offer) and `AcceptAdmin()` (the new admin takes it) |

`IsHuman` counts a `bar` under 1 as 1, so no bar lets in a wallet with no evidence. Events: `RootPosted`,
`FactsProven`, `Vouched`, `Unvouched`, `VouchDropped`, `AgentClaimed`, `AgentAccepted`, `AgentReleased`,
`AttesterAdded`, `AttesterRemoved`, `RootRevoked`, `AdminOffered`, `AdminChanged`. The realm's own page on gnoweb has a
wallet check, every wallet's scores and facts, the formula, and forms for `Prove` and `Vouch`.

### Example: people-only polls (`realm/poll`)

`gno.land/r/nym-veroscore001/poll` is a complete realm built on the oracle. It holds no coins.

- `Open(question, options, bar)` needs a person score of 50; options are 2 to 5, split by `|`; the bar is the
  person score a voter needs, 1 to 100. A wallet opens at most 3 polls, the realm keeps at most 50.
- `Vote(id, option)` reads the facts already on chain: `vero.IsHuman(caller.Address(), bar)`.
- `VoteWithProof(id, option, leaf, index, aunts)` carries the voter's own proof through `Check`, refuses
  another wallet's proof, and stores nothing in the oracle.
- One vote per wallet; only wallets (`cur.Previous().IsUser()`): a call through another realm is refused. A
  wallet's own `maketx run` script counts as the wallet.
- Reads: `Results(id)`, `VoteOf(id, voter)`, `Count()`, `Render`.

## The website

A static site (`web/`: plain HTML, CSS and JS modules, no framework, no build step), published with the
repository on GitHub Pages at https://abcharlieeth.github.io/vero/ . There is no server: the page reads the
published snapshot files from its own folder (`snapshots/`) and the chain straight from the public RPC of
the network in use (`abci_query`, `vm/qeval`), and wallet actions go through the Adena extension. The network
is gno.land mainnet (gnoland-1) unless the visitor picks the testnet (onyx-1) with the button in the header
or a link with `net=test`; the pick is kept in the browser. Everything about where it lives (chain ids, RPCs,
gnoweb, realm paths, data folder) is in `web/js/config.js`.

- **Home** (`./`): check any `g1` address (an `atone1` or `cosmos1` address of the same key works too) or
  connect Adena; the snapshot in use, its root rebuilt in the browser and held against the root on chain, and
  how many wallets are proven; how it works; the one line a realm needs.
- **Wallet** (`?wallet=<g1>`): both scores as 100 points of light, each lit by the part that earned it, with
  percentiles; every fact in plain words with its points and how to raise it; its place among the snapshot's
  wallets; the AtomOne and Hub twins; its on-chain state (facts, username, vouches, agent links); the Merkle
  proof recomputed with SHA-256 in the browser, step by step, up to the root posted on chain, and the realm's
  own `Check` of it on request. With Adena: bring the facts on chain, vouch and take a vouch back, claim an agent
  or accept an owner (either side first; the owner's page gives the agent a link) and release.
- **Polls** (`?polls`, `?poll=<n>`): the example realm's polls and results; open one, vote with the facts on
  chain, or with the wallet's own proof when its facts are not there yet.
- **Simulate** (`?simulate&person=50&contribution=0`): how many of the snapshot's wallets pass two bars, both
  score spreads, and how claimants of past airdrops fare, from counts per score band only.
- **Builders** (`?builders`), **Formula** (`?formula`), **About** (`?about`): the realm's API with snippets
  that compile against it, reading Vero from a web page, the data files, rebuilding a root in the browser or
  with Python; every weight; the oracle key, privacy and limits.

Scores, parts, percentiles and proofs are computed in the browser from `leaves.txt` (`web/js/formula.js`, a
port of the formula held equal to `scorer/score.py` by `tools/formula-check.mjs`). The realm stays the
authority for what is on chain: proven facts, the username and vouches it reads live, agents. Before the realm
is live (not deployed yet, or parked until the chain's approvers enable it) every page still works from the
snapshot and says calmly that the on-chain parts are on their way.

Privacy: no cookies, no analytics, nothing loaded from anywhere else. The page talks to its own host and to
the chain's RPC, and keeps two settings in the browser's own storage (the theme and that Adena was connected).
Its Content-Security-Policy (a meta in `index.html`) allows scripts and styles from its own folder only and
reads from its own folder and the RPC; nothing from the chain or the address bar is ever written as markup.

## Check a root yourself

The website publishes every snapshot it uses under `snapshots/`: `latest.json` names the newest
(`{"height", "root", "total", "time", "format", "leaves"}`), and `<height>/leaves.txt` and
`<height>/snapshot.json` are the files the root was built from, byte for byte. The `inputs` link a root
carries on chain points at that same `leaves.txt`. Download it and rebuild the root with Python's
standard library alone:

```python
# rebuild.py: the root over a published leaves.txt (the tree gno's crypto/merkle checks)
import hashlib, sys

def split(n):
    k = 1 << (n.bit_length() - 1)
    return k >> 1 if k == n else k

def root(leaves):
    if len(leaves) == 1:
        return hashlib.sha256(b"\x00" + leaves[0]).digest()
    k = split(len(leaves))
    return hashlib.sha256(b"\x01" + root(leaves[:k]) + root(leaves[k:])).digest()

leaves = open(sys.argv[1], "rb").read().split(b"\n")[:-1]
print(len(leaves), "leaves, root", root(leaves).hex())
```

```sh
curl -s https://abcharlieeth.github.io/vero/snapshots/latest.json
curl -sO https://abcharlieeth.github.io/vero/snapshots/<height>/leaves.txt
python3 rebuild.py leaves.txt
gnokey query vm/qeval -remote <rpc> -data 'gno.land/r/nym-veroscore001/oracle.Latest()'
```

`Latest()` returns the newest posted root, its leaf count, its gnoland-1 height and the inputs link. One
wallet's proof from a snapshot folder: `python3 -I scorer/prove.py <snapshot dir> <g1 address>` prints
`{"leaf", "index", "aunts"}`, checked against the folder's root first.

## Where snapshots come from

The builder, the program that turns chain history into a snapshot, is not part of this repository. It reads
an indexer database of gnoland-1 and atomone-1, a gnoland-1 node and the genesis files of the three chains,
and nothing in a snapshot depends on how that indexer stores its data: the facts are defined above by what
happened on chain. So the published snapshots do not have to be taken on trust. Anyone can check that the
published leaves give the root posted on chain ([Check a root yourself](#check-a-root-yourself)), and anyone
with an indexer of the same chains can recompute every leaf of a snapshot from its height and time.

A snapshot is a folder named by its gnoland-1 height: `leaves.txt` (one leaf per line, sorted, in tree
order), `snapshot.json` (root, total, gnoland-1 height and block time, format) and `cohorts.json` (see
Privacy). The tools in `scorer/` take it from there.

**Export.** `python3 -I scorer/export.py <data dir> <site dir> [--also <older height>]` writes what the
website serves: `snapshots/latest.json` and the newest snapshot's three files, unchanged. It refuses a
snapshot whose leaves do not rebuild its root, a line that is not a v1 leaf, unsorted or repeated leaves,
and a `cohorts.json` that fails `scorer/cohorts.py --check`; it never overwrites a published file with
other bytes. Pass `--also <height>` for the previous root while the realm still accepts it, so every inputs
link on chain keeps working.

**Post.** `python3 -I scorer/post.py <snapshot dir> --inputs <link to its leaves.txt>` with `--chain-id`,
`--remote`, `--key-home`, `--key` and `--password-file` (or the `VERO_*` settings in its help). It checks
that the leaves rebuild the root, that the key is an attester and that the chain has no newer snapshot; a root
already posted is a no-op. `--require-served` also downloads the inputs link first and refuses unless it
serves those exact leaves: the link is written on chain for good. It refuses gnoland-1 and onyx-1 unless
`--allow-public-chain` is passed.

## Privacy

Vero reads only public chain data, and publishes facts, never verdicts:

- **Per wallet:** the 13 numbers of its leaf, all rebuildable from public data. No name, no label, no
  score: the realm and the website compute scores from the facts.
- **The airdrop cohorts** (`cohorts.json`, for the simulator): who claimed two past gno.land airdrops is
  public on chain, and so is each claimant's score, so the file must not add which claimant stayed
  active. It holds counts per person score band only. The bands come from the claimants' scores alone
  (from 0 up, a band ends at the first multiple of 10 where it holds at least 30 claimants; the rest at
  the top joins the band below), and a cohort is published only when every band holds at least 3
  claimants who stayed and 3 who left; otherwise only its claimant count is. Swapping the status of a
  claimant who stayed and one who left in the same band leaves the file byte for byte the same, so the
  file fits each claimant having stayed and having left, even for someone who knows every claimant's
  score and the status of two others. `scorer/test_cohorts.py` runs the differencing attack that an
  earlier table of counts at every whole score fell to (it named about a third of the claimants; plain
  ten-point steps still name some) and an exhaustive search over every possible status on small cohorts.
  The list of who stayed is never written to disk.
- **The website** reads the snapshot files from its own host and the realm's state from the chain's
  public RPC, and loads nothing else from anywhere: no fonts, scripts or analytics from third parties.

## On your own machine

Requirements: Python 3 and nothing to install for it, Node 20 or later for the website's checks, and gno
v1.9.0's `gno`, `gnoland` and `gnokey`, with `GNOROOT` pointing at the gno source tree of that version.

**Tests.**

```sh
./check.sh            # scorer tests, the realm fixture is current, gno lint and test of every realm
                      # package, then the website checks below
tools/check-web.sh    # every web module parses, index.html keeps its CSP and relative paths, no markup
                      # from strings, the formula and the Merkle tree against the scorer's, the snippets
```

**Website.** Export a snapshot (`python3 -I scorer/export.py <data dir> <out dir>`, or download
`snapshots/` from the public site), then serve `web/` with it:

```sh
node tools/serve.mjs --snapshots <out dir>/snapshots --port 8080
```

That copy reads the public chain. To point it at a local chain, add `--rpc http://127.0.0.1:<port>
--chain-id <id>`: the server widens its own copy of the CSP to that RPC and hands the page the setting, which
`web/js/config.js` honors only when the page is served from localhost or 127.0.0.1.

**A local chain.**

```sh
gnoland start -lazy -skip-genesis-sig-verification -chainid dev   # a fresh chain with the gno examples
```

The realm's admin is a fixed key (`adminKey` in `oracle.gno`). On your own chain, copy the `.gno` files of
`realm/oracle` without the tests (`*_test.gno`) and its `gnomod.toml`, set `adminKey` to a key you hold, and
deploy the copy with a funded key (on a fresh local chain any key may deploy under any namespace):

```sh
gnokey maketx addpkg -pkgdir <copy> -pkgpath gno.land/r/nym-veroscore001/oracle \
  -gas-fee 1000000ugnot -gas-wanted 120000000 -broadcast -chainid dev -remote 127.0.0.1:26657 <key>
gnokey maketx call -pkgpath gno.land/r/nym-veroscore001/oracle -func AddAttester -args <your g1> \
  -gas-fee 100000ugnot -gas-wanted 10000000 -broadcast -chainid dev -remote 127.0.0.1:26657 <key>
python3 -I scorer/post.py data/<height> --inputs https://<your site>/snapshots/<height>/leaves.txt \
  --chain-id dev --remote 127.0.0.1:26657 --key-home <gnokey home> --key <key> --password-file <file>
gnokey maketx call -pkgpath gno.land/r/nym-veroscore001/oracle -func Prove \
  -args '<leaf>' -args <index> -args <aunts> \
  -gas-fee 100000ugnot -gas-wanted 25000000 -broadcast -chainid dev -remote 127.0.0.1:26657 <key>
```

Then serve the website against it: `node tools/serve.mjs --snapshots <out dir>/snapshots --rpc
http://127.0.0.1:26657 --chain-id dev` (the export of the snapshot you posted). The poll deploys the same
way from `realm/poll` after the oracle.

## Repository map

| Path | What it holds |
|---|---|
| `realm/oracle/` | The realm, package `oracle`. `facts.gno`: the leaf format (`leafKeys`) and its parser. `score.gno`: the formula, version 1. `oracle.gno`: snapshots, `PostRoot`, `Prove`, `Check`, reads, admin, address spelling. `vouch.gno`, `agents.gno`. `json.gno`: `Status()` and `Wallet()` as JSON. `render.gno`: the gnoweb pages. Tests in `*_test.gno`, where `fixture_test.gno` comes from `scorer/fixture.py`. |
| `realm/poll/` | The people-only poll example. |
| `realm/gnowork.toml` | Makes `realm/` one gno workspace, so the poll imports the oracle from this tree. |
| `scorer/` | `leaf.py`: the leaf format and bech32 twins. `merkle.py`: the tree and its proofs. `score.py`: the formula, for reports. `cohorts.py`: the airdrop cohorts as band counts. `export.py`: the files the website serves. `prove.py`, `post.py`, `gnotx.py` (a chain client over gnokey), `fixture.py`, and the tests. |
| `web/` | The static site: `index.html`, `css/vero.css`, `img/`, `js/` (config, chain reads, snapshot data, formula, Merkle tree, bech32, Adena, the field) and `js/pages/`, one module per page. |
| `tools/` | `check-web.sh` with the checks it runs (`formula-check.mjs`, `reader-check.mjs`, `merkle-check.mjs`, `snippets-check.mjs`), and `serve.mjs`, a local static server. |
| `check.sh` | Every check, run before each commit. |

## Costs

Measured on a local gno v1.9.0 chain in the end-to-end run (2026-12-15), storage priced at 100 ugnot a
byte, the price on both public chains. Gas costs about 1 ugnot per 1,000 gas there, on onyx-1 and on
gnoland-1 (15M gas is 0.015 GNOT), so the storage deposit is most of the cost. The whole mainnet deploy
(namespace, oracle, attester, first root) took 14.55 GNOT.

| Transaction | Gas used | Storage | Deposit |
|---|---|---|---|
| addpkg, the oracle (59 KB of gno) | 98.6M | 136,343 B | 13.63 GNOT |
| AddAttester | 5.5M | 1,052 B | 0.11 GNOT |
| PostRoot | 6.3M to 6.6M | 1,595 to 1,910 B | 0.16 to 0.19 GNOT |
| RevokeRoot | 6.5M | about -400 B (the dropped snapshot) | about 0.04 GNOT back |
| Prove, first for a wallet | 14.9M to 17.4M (avg 16.4M) | 2,033 to 3,035 B | 0.20 to 0.30 GNOT |
| Prove, newer root | 16.2M to 17.1M | about 0 | about 0 |
| Vouch | 12.5M to 14.1M | 2,606 to 3,010 B | 0.26 to 0.30 GNOT |
| Unvouch | 7.5M | -1,134 B (it keeps the 30-day wait of the place) | 0.11 GNOT back |
| ClaimAgent (the owner's half) | 6.2M to 6.8M | 1,971 to 2,967 B | 0.20 to 0.30 GNOT |
| AcceptOwner (the agent's half) | 6.3M | 1,124 to 2,121 B | 0.11 to 0.21 GNOT |
| ReleaseAgent | 5.7M to 6.1M | -2,960 B (one half) to -5,076 B (both) | 0.30 to 0.51 GNOT back |
| addpkg, the poll | 27.4M | 31,241 B | 3.12 GNOT |
| poll Open | 12.6M | 4,193 B | 0.42 GNOT |
| poll Vote | 12.0M | 1,057 B | 0.11 GNOT |
| poll VoteWithProof (Check inside) | 22.1M | 2,033 B | 0.20 GNOT |
| poll Vote from the wallet's own script (MsgRun) | 19.6M | 2,033 B | 0.20 GNOT |
| Register a namespace (`r/sys/namereg/v0`) | 26.5M to 27.1M | 3,187 to 3,353 B | 0.32 to 0.34 GNOT |

A refused call still costs its gas (about 1.8M). Send about 25M gas-wanted for `Prove` and 20M for
`Vouch`. Parsing a leaf costs about 2M gas, which is why proven facts are stored parsed. Under the
"inert" code submission policy of both public chains, `addpkg` only parks a package (73.3M gas for the
oracle, 15.5M for the poll, no storage); the deposit above is taken from the deployer when the chain's
approver enables it (minutes on onyx-1, about an hour on gnoland-1 in December 2026).

## Status and limits

Done and tested on a local gno v1.9.0 chain: the realm and the poll (gno tests, plus a 143-check end-to-end
run: deploy, post, prove real wallets with the chain's scores equal to the scorer's, Check, no rollback,
agents, vouches, the poll; and a deploy rehearsal under onyx-1's "inert" code submission policy), the scorer
with a real snapshot of gnoland-1 (6,375 wallets at height 2,307,769 on 2026-12-15), and the static website
(every wallet and poll action signed for real through a mock Adena and read back from the chain, the
formula held to the scorer's on 3,000 fact sets, the browser's proofs to the scorer's at every index of 138
tree sizes, page checks at phone and desktop sizes, and the pages before the realm is live).

On that snapshot, from facts alone (no usernames or vouches): 1,311 wallets score 50 or more as a person,
2,049 score 40 or more, and 170 have a contribution score above 0.

Deployed: on onyx-1 since 2026-12-15 (the oracle and the example poll) and on gnoland-1 since 2026-12-17
(the oracle; the poll stays a testnet example), both under `gno.land/r/nym-veroscore001/` and both carrying
the 2026-12-15 root. The inputs link of each posted root points at the website's `snapshots/` folder.

Not done yet, or known limits:

- **One attester posts the roots.** The realm trusts the attester's root; the check against a wrong root is
  that anyone can rebuild it from the published leaves, and recompute the leaves from public data. `SetAdmin`
  can hand the attester list to a DAO realm later. A wrong root (a bad height, a stolen attester key) is undone
  with `RevokeRoot(rootHex)`: proofs against it stop, facts proven against it stop counting until a proof
  against a current root brings the wallet's real ones back, and the next snapshot only has to be newer than
  the roots left.
- **`gv`, `va` and `im` are read at build time**, not at the snapshot height (see the facts table).
- **Two roots are accepted.** A wallet whose facts went down in the newest snapshot (only GovDAO and validator
  can) can still present its older leaf until the next root, unless its newer facts are on chain.
- **Proven facts never expire.** Person facts only grow, so stale facts understate a person; a wallet that left
  GovDAO or the validator set keeps those points until someone proves its newer leaf. `FactsOf(addr).Height`
  says how fresh they are.
- **A realm address can be vouched for** (at most 15 points, as a realm has no username): gate with
  `IsUser()`.
- **Adena**: the call shapes follow Adena v1.22.5 and v1.23.0, but this site was tested only with a mock
  of the wallet, and phones only in Chrome's phone emulation. Phones have no Adena: the
  check works there, actions say so. Before any transaction the site checks that Adena is on the site's chain,
  and offers to switch (or to add the network) when it is not.
- **The simulator's cohorts** are counts per score band (see Privacy), so the cohort view moves in steps of
  a band, not of a point; a cohort whose bands miss the bar is withheld.
- It is not a proof of a unique human (see above).

## License

Vero is free software: you can redistribute it and modify it under the terms of the GNO Network General
Public License, either version 6 or (at your option) any later version. The full terms are in
[LICENSE.md](LICENSE.md).

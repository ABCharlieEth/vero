package oracle

import (
	"crypto/bech32"
	"strings"
	"testing"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/testutils/v0"
)

// Tests share the realm's state and run in order, so each one starts with reset(). A
// crossing call takes its caller from testing.SetRealm in the test function's own frame,
// so every SetRealm is written in the test body, never in a helper.

const usersInit = "gno.land/r/sys/users/init" // may register names in tests

var (
	attester = testutils.TestAddress("attester")
	stranger = testutils.TestAddress("stranger")
	alice    = testutils.TestAddress("alice")
	bob      = testutils.TestAddress("bob")
	carol    = testutils.TestAddress("carol")
	dave     = testutils.TestAddress("dave")
	erin     = testutils.TestAddress("erin")
	frank    = testutils.TestAddress("frank")
	gina     = testutils.TestAddress("gina")
)

func peer(i int) address { return testutils.TestAddress("peer" + string(rune('0'+i))) }

// reset puts the realm back to a fresh deploy.
func reset() {
	admin, offeredAdmin = address(adminKey), ""
	attesters = avl.NewTree()
	snapshots = nil
	proven = avl.NewTree()
	revoked = avl.NewTree()
	agents = avl.NewTree()
	owned = avl.NewTree()
	vouchesIn = avl.NewTree()
	vouchesOut = avl.NewTree()
	vouchWaits = avl.NewTree()
}

// indexIn finds a wallet's leaf in a generated snapshot (leaves are sorted).
func indexIn(leaves []string, addr address) int {
	for i, leaf := range leaves {
		if strings.Contains(leaf, ";"+addr.String()+";") {
			return i
		}
	}
	panic("no fixture leaf for " + addr.String())
}

func fixtureIndex(addr address) int { return indexIn(fixtureLeaves, addr) }

// mustAbort runs f, a crossing call, and wants it to abort with exactly the error want.
func mustAbort(t *testing.T, what string, want error, f func()) {
	wantPanic(t, what, want, revive(f))
}

// mustPanic is mustAbort for a function that does not cross: revive only catches aborts
// at a realm boundary, recover the rest.
func mustPanic(t *testing.T, what string, want error, f func()) {
	var r any
	func() {
		defer func() { r = recover() }()
		f()
	}()
	wantPanic(t, what, want, r)
}

func wantPanic(t *testing.T, what string, want error, r any) {
	if r == nil {
		t.Errorf("%s: expected a panic", what)
		return
	}
	got := "?"
	switch v := r.(type) {
	case error:
		got = v.Error()
	case string:
		got = v
	}
	if got != want.Error() {
		t.Errorf("%s: panicked with %q, want %q", what, got, want.Error())
	}
}

func TestAdmin(t *testing.T) {
	reset()
	if Admin() != "g1dgtq2gkf0v4nehawcv8jew2jyaggf0p36823n5" || !Admin().IsValid() {
		t.Fatalf("admin is %s, want the vero key", Admin().String())
	}
}

func TestParseLeaf(t *testing.T) {
	addr, f, err := parseLeaf(fixtureLeaves[fixtureIndex(alice)])
	if err != nil || addr != alice {
		t.Fatalf("alice's leaf did not parse to her address")
	}
	if !f.GnoGenesis || f.GnoDays != 14 || f.AtoneAge != 400 || f.Validator {
		t.Fatalf("alice's facts came out wrong")
	}
	good := fixtureLeaves[fixtureIndex(dave)] // gs=0;gd=2;gr=1
	bad := []string{
		"",
		"v2" + good[2:],
		strings.Replace(good, ";gs=0;", ";gs=2;", 1),
		strings.Replace(good, ";gd=2;", ";gd=-2;", 1),
		strings.Replace(good, ";gd=2;", ";gd=x;", 1),
		strings.Replace(good, ";gd=2;", ";gd=1000000001;", 1),
		strings.Replace(good, ";gd=2;", ";dg=2;", 1),
		strings.Replace(good, ";gr=1;", ";", 1),
		good + ";zz=1",
		strings.Replace(good, ";g1", ";g2", 1),
		good + strings.Repeat("x", maxLeaf),
	}
	for i, leaf := range bad {
		if _, _, err := parseLeaf(leaf); err == nil {
			t.Errorf("bad leaf %d parsed", i)
		}
	}
	vals := factValues(f)
	if len(vals) != len(leafKeys) || vals[0] != 1 || vals[1] != 14 || vals[5] != 400 || vals[12] != 0 {
		t.Errorf("fact values are not in leaf order")
	}
}

func TestScores(t *testing.T) {
	// Pinned by hand here and in scorer/test_scorer.py, and generated from score.py into
	// the fixture: the realm and the scorer must agree on every wallet.
	pinned := map[string][2]int{
		"alice": {90, 0},
		"bob":   {17, 0},
		"carol": {47, 70},
		"dave":  {32, 0},
		"erin":  {0, 0},
		"frank": {50, 0},
		"gina":  {49, 0},
		"peer1": {57, 0},
	}
	for name, w := range pinned {
		if fixtureScores[name] != w {
			t.Errorf("%s: score.py gives %v, pinned %v", name, fixtureScores[name], w)
		}
	}
	if len(fixtureScores) != fixtureTotal {
		t.Fatalf("fixture scores cover %d wallets of %d", len(fixtureScores), fixtureTotal)
	}
	for name, w := range fixtureScores {
		addr, f, err := parseLeaf(fixtureLeaves[fixtureIndex(testutils.TestAddress(name))])
		if err != nil {
			t.Fatalf("%s: leaf did not parse", name)
		}
		if p, c := personScore(addr, f), contributionScore(f); p != w[0] || c != w[1] {
			t.Errorf("%s: person %d contribution %d, want %d and %d", name, p, c, w[0], w[1])
		}
	}
}

func TestSnapshotsAndProofs(cur realm, t *testing.T) {
	reset()
	ia := fixtureIndex(alice)

	testing.SetRealm(testing.NewUserRealm(stranger))
	mustAbort(t, "stranger adds an attester", errNotAdmin, func() { AddAttester(cross(cur), stranger) })
	mustAbort(t, "stranger sets the admin", errNotAdmin, func() { SetAdmin(cross(cur), stranger) })
	mustAbort(t, "proof before any snapshot", errNoSnapshot, func() { Prove(cross(cur), fixtureLeaves[ia], ia, fixtureAunts[ia]) })
	if _, _, _, ok := Check(fixtureLeaves[ia], ia, fixtureAunts[ia]); ok {
		t.Errorf("check passed before any snapshot")
	}
	if root, total, height, inputs := Latest(); root != "" || total != 0 || height != 0 || inputs != "" {
		t.Errorf("latest before any snapshot is not empty")
	}

	testing.SetRealm(testing.NewUserRealm(Admin()))
	mustAbort(t, "an attester that is not an address", errAddress, func() { AddAttester(cross(cur), "g1nope") })
	AddAttester(cross(cur), attester)
	AddAttester(cross(cur), stranger)
	RemoveAttester(cross(cur), stranger)
	if !IsAttester(attester) || IsAttester(stranger) {
		t.Fatalf("attester list is wrong")
	}

	testing.SetRealm(testing.NewUserRealm(stranger))
	mustAbort(t, "stranger posts a root", errNotAttester, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, 100, "") })

	testing.SetRealm(testing.NewUserRealm(attester))
	mustAbort(t, "short root", errRoot, func() { PostRoot(cross(cur), fixtureRoot[:62], fixtureTotal, 100, "") })
	mustAbort(t, "root not in hex", errRoot, func() { PostRoot(cross(cur), strings.Repeat("zz", 32), fixtureTotal, 100, "") })
	mustAbort(t, "no wallets", errSnapshot, func() { PostRoot(cross(cur), fixtureRoot, 0, 100, "") })
	mustAbort(t, "markup in the inputs link", errInputs, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, 100, "x](javascript:y)") })
	mustAbort(t, "a long inputs link", errInputs, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, 100, strings.Repeat("a", maxInputs+1)) })
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "ipfs://bafytest/leaves.txt")
	mustAbort(t, "a snapshot not newer than the last", errSnapshot, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "") })

	// Anyone proves any wallet; the facts are public.
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		if got := Prove(cross(cur), leaf, i, fixtureAunts[i]); got != address(strings.Split(leaf, ";")[1]) {
			t.Fatalf("prove %d returned %s", i, got.String())
		}
	}
	if ProvenCount() != fixtureTotal {
		t.Fatalf("proven %d wallets, want %d", ProvenCount(), fixtureTotal)
	}
	if PersonScore(alice) != 90 || !IsHuman(alice, 90) || IsHuman(alice, 91) {
		t.Errorf("alice: person %d", PersonScore(alice))
	}
	if IsHuman(bob, 50) || !IsHuman(bob, 10) {
		t.Errorf("bob: person %d", PersonScore(bob))
	}
	if ContributionScore(carol) != 70 || ContributionScore(stranger) != 0 {
		t.Errorf("carol: contribution %d", ContributionScore(carol))
	}
	if IsHuman(stranger, 1) || PersonScore(stranger) != 0 || BasePersonScore(stranger) != 0 {
		t.Errorf("a wallet with nothing passed")
	}
	if f, ok := FactsOf(alice); !ok || f.Root != fixtureRoot || f.Height != fixtureHeight {
		t.Errorf("alice's facts do not name their snapshot")
	}
	if _, ok := FactsOf(stranger); ok {
		t.Errorf("facts for a wallet never proven")
	}

	tampered := strings.Replace(fixtureLeaves[ia], ";gd=14;", ";gd=99;", 1)
	mustAbort(t, "tampered leaf", errProof, func() { Prove(cross(cur), tampered, ia, fixtureAunts[ia]) })
	mustAbort(t, "wrong index", errProof, func() { Prove(cross(cur), fixtureLeaves[ia], (ia+1)%fixtureTotal, fixtureAunts[ia]) })
	mustAbort(t, "index out of range", errProof, func() { Prove(cross(cur), fixtureLeaves[ia], fixtureTotal, fixtureAunts[ia]) })
	mustAbort(t, "negative index", errProof, func() { Prove(cross(cur), fixtureLeaves[ia], -1, fixtureAunts[ia]) })
	mustAbort(t, "proof not in hex", errProof, func() { Prove(cross(cur), fixtureLeaves[ia], ia, "zz") })
	mustAbort(t, "proof too long", errProof, func() { Prove(cross(cur), fixtureLeaves[ia], ia, strings.Repeat("00", 32*maxAunts+1)) })
	mustAbort(t, "not a leaf", errLeaf, func() { Prove(cross(cur), "v1;x", 0, "") })

	// Check verifies the same way and stores nothing.
	if w, p, c, ok := Check(fixtureLeaves[ia], ia, fixtureAunts[ia]); !ok || w != alice || p != 90 || c != 0 {
		t.Errorf("check of alice's leaf failed")
	}
	if _, _, _, ok := Check(tampered, ia, fixtureAunts[ia]); ok {
		t.Errorf("check passed a tampered leaf")
	}

	// A registered agent is not a person; released, it scores again.
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), dave, "Helper")
	testing.SetRealm(testing.NewUserRealm(dave))
	AcceptOwner(cross(cur), carol)
	if IsHuman(dave, 0) || PersonScore(dave) != 0 || BasePersonScore(dave) != 0 {
		t.Errorf("an agent passed as a person")
	}
	id := fixtureIndex(dave)
	if _, p, _, _ := Check(fixtureLeaves[id], id, fixtureAunts[id]); p != 0 {
		t.Errorf("check scored an agent as a person")
	}
	ReleaseAgent(cross(cur), dave)
	if PersonScore(dave) != 32 {
		t.Errorf("dave after release: %d", PersonScore(dave))
	}

	// The previous snapshot still proves; the one before it does not.
	newest := strings.Repeat("cd", 32)
	testing.SkipHeights(10) // a later snapshot comes later: 50 seconds, up to 500 blocks
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixture2Height, "")
	if _, _, _, ok := Check(fixtureLeaves[ia], ia, fixtureAunts[ia]); !ok {
		t.Errorf("a proof against the previous snapshot failed")
	}
	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), newest, 10, 300, "")
	if _, _, _, ok := Check(fixtureLeaves[ia], ia, fixtureAunts[ia]); ok {
		t.Errorf("a proof against a dropped snapshot passed")
	}
	if PersonScore(alice) != 90 {
		t.Errorf("facts proven earlier were lost")
	}
	if root, total, height, _ := Latest(); root != newest || total != 10 || height != 300 {
		t.Errorf("latest snapshot is wrong")
	}

	// The admin can hand over the attester list, and then has no say.
	testing.SetRealm(testing.NewUserRealm(Admin()))
	mustAbort(t, "an admin that is not an address", errAddress, func() { SetAdmin(cross(cur), "g1nope") })
	SetAdmin(cross(cur), alice)
	testing.SetRealm(testing.NewUserRealm(alice))
	AcceptAdmin(cross(cur))
	testing.SetRealm(testing.NewUserRealm(address(adminKey)))
	mustAbort(t, "the old admin adds an attester", errNotAdmin, func() { AddAttester(cross(cur), bob) })
	if Admin() != alice {
		t.Errorf("admin did not change")
	}
}

// TestAdminHandover: SetAdmin only offers the role, and it moves when the new admin takes
// it with AcceptAdmin, so a wrong address never locks the admin out.
func TestAdminHandover(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	SetAdmin(cross(cur), bob)   // a mistake
	SetAdmin(cross(cur), alice) // the right one replaces it
	if Admin() != address(adminKey) {
		t.Fatalf("the admin moved before the role was taken")
	}
	AddAttester(cross(cur), attester) // the admin still acts meanwhile
	testing.SetRealm(testing.NewUserRealm(bob))
	mustAbort(t, "a replaced offer", errNotOffered, func() { AcceptAdmin(cross(cur)) })
	testing.SetRealm(testing.NewUserRealm(alice))
	AcceptAdmin(cross(cur))
	if Admin() != alice {
		t.Fatalf("alice did not become admin")
	}
	mustAbort(t, "taking it twice", errNotOffered, func() { AcceptAdmin(cross(cur)) })
	RemoveAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(address(adminKey)))
	mustAbort(t, "the old admin", errNotAdmin, func() { AddAttester(cross(cur), bob) })
}

// TestSnapshotHeights: a snapshot's gnoland-1 height runs ahead of the last one at most
// as fast as a chain makes blocks, 10 for each second of this chain's clock, so one post
// with a wild height (a typo, a time in milliseconds, a hostile attester) cannot stop
// every later snapshot and freeze the facts proven against it for good.
func TestSnapshotHeights(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	mustAbort(t, "height 0", errSnapshot, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, 0, "") })
	mustAbort(t, "a negative height", errSnapshot, func() { PostRoot(cross(cur), fixtureRoot, fixtureTotal, -5, "") })
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	mustAbort(t, "the same block", errHeightJump, func() { PostRoot(cross(cur), fixture2Root, fixture2Total, fixtureHeight+1, "") })
	testing.SkipHeights(2) // 10 seconds: up to 100 blocks ahead
	testing.SetRealm(testing.NewUserRealm(attester))
	mustAbort(t, "a time in milliseconds", errHeightJump, func() { PostRoot(cross(cur), fixture2Root, fixture2Total, 1765100000000, "") })
	mustAbort(t, "101 blocks in 10 seconds", errHeightJump, func() { PostRoot(cross(cur), fixture2Root, fixture2Total, fixtureHeight+101, "") })
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixtureHeight+100, "")
	if _, _, h, _ := Latest(); h != fixture2Height {
		t.Errorf("latest height %d", h)
	}
}

// TestIsHumanBar: a bar under 1 counts as 1, so IsHuman never passes a wallet with no
// evidence at all, whatever an integrator leaves its bar at.
func TestIsHumanBar(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	ib, ie := fixtureIndex(bob), fixtureIndex(erin)
	Prove(cross(cur), fixtureLeaves[ib], ib, fixtureAunts[ib])
	Prove(cross(cur), fixtureLeaves[ie], ie, fixtureAunts[ie]) // proven, every fact 0
	for _, min := range []int{0, -1, -100} {
		if IsHuman(stranger, min) || IsHuman(erin, min) || IsHuman("", min) || IsHuman("g1nope", min) {
			t.Errorf("a bar of %d passed a wallet with nothing", min)
		}
		if !IsHuman(bob, min) {
			t.Errorf("a bar of %d refused bob at 17", min)
		}
	}
}

// spellings are the other ways address.IsValid accepts to write addr: in capitals, and
// with the bech32m checksum in small letters or in capitals. Each is the same key.
func spellings(t *testing.T, addr address) []address {
	_, data, err := bech32.Decode(addr.String())
	if err != nil {
		t.Fatalf("decode %s: %s", addr.String(), err.Error())
	}
	m, err := bech32.EncodeM("g", data)
	if err != nil {
		t.Fatalf("encode: %s", err.Error())
	}
	out := []address{address(strings.ToUpper(addr.String())), address(m), address(strings.ToUpper(m))}
	for _, s := range out {
		if !s.IsValid() || s == addr {
			t.Fatalf("%s is not another valid spelling of %s", s.String(), addr.String())
		}
	}
	return out
}

// TestAddressSpellings: an address that names a key in this realm's state is taken only
// in the one spelling the chain gives callers, so another spelling of the same key never
// becomes a second entry (an admin nobody can act as, a vouch for oneself), and pages
// and JSON show the real wallet.
func TestAddressSpellings(cur realm, t *testing.T) {
	reset()
	for _, a := range []address{alice, bob, peer(3), Admin(), "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"} {
		if !isCanonical(a) {
			t.Errorf("%s is the chain's own spelling", a.String())
		}
		for _, s := range spellings(t, a) {
			if isCanonical(s) {
				t.Errorf("%s is another spelling of %s", s.String(), a.String())
			}
		}
	}
	for _, s := range []address{"", "g1nope", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf1", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf6"} {
		if isCanonical(s) {
			t.Errorf("%q is not an address", s.String())
		}
	}
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	for _, s := range spellings(t, Admin()) {
		mustAbort(t, "SetAdmin "+s.String(), errAddress, func() { SetAdmin(cross(cur), s) })
	}
	for _, s := range spellings(t, attester) {
		mustAbort(t, "AddAttester "+s.String(), errAddress, func() { AddAttester(cross(cur), s) })
	}
	if Admin() != address(adminKey) {
		t.Fatalf("the admin changed to %s", Admin().String())
	}
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}

	testing.SetRealm(testing.NewUserRealm(alice))
	for _, s := range spellings(t, alice) {
		mustAbort(t, "alice vouches for "+s.String(), errAddress, func() { Vouch(cross(cur), s) })
	}
	for _, s := range spellings(t, erin) {
		mustAbort(t, "alice vouches for "+s.String(), errAddress, func() { Vouch(cross(cur), s) })
	}
	if len(VouchesBy(alice)) != 0 {
		t.Errorf("alice vouches for %v", VouchesBy(alice))
	}
	testing.SetRealm(testing.NewUserRealm(carol))
	for _, s := range spellings(t, dave) {
		mustAbort(t, "carol claims "+s.String(), errAddress, func() { ClaimAgent(cross(cur), s, "") })
	}
	if len(AgentsOf(carol)) != 0 {
		t.Errorf("carol claimed %v", AgentsOf(carol))
	}

	page, json := Render(alice.String()), Wallet(alice)
	for _, s := range spellings(t, alice) {
		if Render(s.String()) != page || Render("check?addr="+s.String()) != page {
			t.Errorf("the page of %s is not alice's", s.String())
		}
		if Wallet(s) != json {
			t.Errorf("Wallet(%s) is not alice's: %s", s.String(), Wallet(s))
		}
	}
}

func TestAgents(cur realm, t *testing.T) {
	reset()
	owner := testutils.TestAddress("owner")
	bot := testutils.TestAddress("bot")
	other := testutils.TestAddress("other")

	testing.SetRealm(testing.NewUserRealm(owner))
	mustAbort(t, "markup in a label", errLabel, func() { ClaimAgent(cross(cur), bot, "<b>bot</b>") })
	mustAbort(t, "a long label", errLabel, func() { ClaimAgent(cross(cur), bot, strings.Repeat("a", maxLabel+1)) })
	mustAbort(t, "owning itself", errSelf, func() { ClaimAgent(cross(cur), owner, "") })
	mustAbort(t, "an agent that is not an address", errAddress, func() { ClaimAgent(cross(cur), "g1nope", "") })
	ClaimAgent(cross(cur), bot, "Trading bot")
	ClaimAgent(cross(cur), bot, "Trading bot 2") // a claim again keeps one place and changes the label
	if _, ok := AgentOwner(bot); ok {
		t.Errorf("a claim counted before the agent accepted")
	}
	if l := AgentsOf(owner); len(l) != 1 || l[0] != bot {
		t.Errorf("owner's agents: %v", l)
	}

	testing.SetRealm(testing.NewUserRealm(bot))
	mustAbort(t, "accepting itself", errSelf, func() { AcceptOwner(cross(cur), bot) })
	mustAbort(t, "an owner that is not an address", errAddress, func() { AcceptOwner(cross(cur), "g1nope") })
	AcceptOwner(cross(cur), other) // waits: other has not claimed it
	if _, ok := AgentOwner(bot); ok || acceptedOwner(bot) != other {
		t.Errorf("accepting an owner who did not claim it bound the agent")
	}
	AcceptOwner(cross(cur), owner) // another owner, before it binds: owner's claim binds it now
	mustAbort(t, "accepting again once bound", errTaken, func() { AcceptOwner(cross(cur), other) })
	if o, ok := AgentOwner(bot); !ok || o != owner || ownedCount(owner) != 1 || boundLabel(owner, bot) != "Trading bot 2" {
		t.Errorf("the agent does not answer to its owner")
	}
	mustAbort(t, "an agent claiming agents", errIsAgent, func() { ClaimAgent(cross(cur), other, "") })

	testing.SetRealm(testing.NewUserRealm(other))
	mustAbort(t, "claiming a taken agent", errTaken, func() { ClaimAgent(cross(cur), bot, "") })
	mustAbort(t, "a third party releasing", errNotParty, func() { ReleaseAgent(cross(cur), bot) })
	ClaimAgent(cross(cur), owner, "")

	testing.SetRealm(testing.NewUserRealm(owner))
	mustAbort(t, "an owner of agents becoming one", errOwnsAgents, func() { AcceptOwner(cross(cur), other) })
	ReleaseAgent(cross(cur), bot)
	if _, ok := AgentOwner(bot); ok || ownedCount(owner) != 0 || len(AgentsOf(owner)) != 0 || acceptedOwner(bot) != "" {
		t.Errorf("release left the binding")
	}
	if !strings.Contains(Render(other.String()), walletLink(owner)+" |  | no |") {
		t.Errorf("a claimer's page misses its waiting claim:\n%s", Render(other.String()))
	}
	testing.SetRealm(testing.NewUserRealm(stranger))
	mustAbort(t, "releasing nothing", errNoClaim, func() { ReleaseAgent(cross(cur), stranger) })

	// The agent's own release ends both halves: the owner's claim goes too.
	testing.SetRealm(testing.NewUserRealm(owner))
	AcceptOwner(cross(cur), other) // other claimed owner above: bound now
	if o, ok := AgentOwner(owner); !ok || o != other {
		t.Errorf("accepting a waiting claim did not bind")
	}
	ReleaseAgent(cross(cur), owner)
	if _, ok := AgentOwner(owner); ok || len(AgentsOf(other)) != 0 || acceptedOwner(owner) != "" {
		t.Errorf("the agent's release left a half of the binding")
	}

	// At most 16 claims per owner, waiting ones included; releasing frees a place.
	testing.SetRealm(testing.NewUserRealm(other))
	for i := 0; i < maxAgents; i++ {
		ClaimAgent(cross(cur), testutils.TestAddress("many"+string(rune('a'+i))), "")
	}
	mustAbort(t, "a 17th agent", errTooMany, func() { ClaimAgent(cross(cur), bot, "") })
	ReleaseAgent(cross(cur), testutils.TestAddress("manya"))
	ClaimAgent(cross(cur), bot, "")
	if len(AgentsOf(other)) != maxAgents {
		t.Errorf("other has %d agents", len(AgentsOf(other)))
	}
}

// TestAgentTakeover: a claim from a third wallet can neither replace nor block a waiting one.
// Each half of a binding sits under its own wallet's key, and the agent's acceptance names
// its owner, whichever side speaks first.
func TestAgentTakeover(cur realm, t *testing.T) {
	reset()
	owner := testutils.TestAddress("owner")
	thief := testutils.TestAddress("thief")
	bot := testutils.TestAddress("bot")
	bot2 := testutils.TestAddress("bot2")

	// The owner claims first, and a third wallet claims the same agent before it accepts.
	testing.SetRealm(testing.NewUserRealm(owner))
	ClaimAgent(cross(cur), bot, "Trading bot")
	testing.SetRealm(testing.NewUserRealm(thief))
	ClaimAgent(cross(cur), bot, "Thief bot")
	if l := AgentsOf(owner); len(l) != 1 || l[0] != bot {
		t.Errorf("a third wallet's claim moved the owner's: %v", l)
	}
	mustLack(t, Render(bot.String()), "the agent's page", thief.String(), "Thief bot")
	mustContain(t, Wallet(bot), "the agent's JSON", `"agent":null`)
	testing.SetRealm(testing.NewUserRealm(bot))
	AcceptOwner(cross(cur), owner)
	if o, ok := AgentOwner(bot); !ok || o != owner {
		t.Fatalf("a third wallet's claim blocked the binding")
	}
	mustContain(t, Wallet(bot), "the agent's JSON", `"agent":{"owner":"`+owner.String()+`","label":"Trading bot","accepted":true}`)
	mustContain(t, Wallet(thief), "the third wallet's JSON", `"agents":[{"agent":"`+bot.String()+`","label":"","accepted":false}]`)
	mustLack(t, Render(bot.String())+Wallet(bot)+Render(thief.String())+Wallet(thief), "pages and JSON", "Thief bot")
	testing.SetRealm(testing.NewUserRealm(thief))
	ReleaseAgent(cross(cur), bot) // ends its own claim, nothing else
	if o, ok := AgentOwner(bot); !ok || o != owner || len(AgentsOf(thief)) != 0 {
		t.Errorf("a third wallet's release touched the binding")
	}
	mustAbort(t, "claiming a bound agent", errTaken, func() { ClaimAgent(cross(cur), bot, "") })
	mustAbort(t, "a third wallet releasing a bound agent", errNotParty, func() { ReleaseAgent(cross(cur), bot) })
	mustAbort(t, "a wallet accepting an agent as its owner", errIsAgent, func() { AcceptOwner(cross(cur), bot) })

	// The agent accepts first, and a third wallet's claim in between binds nothing.
	testing.SetRealm(testing.NewUserRealm(bot2))
	AcceptOwner(cross(cur), owner)
	mustContain(t, Render(bot2.String()), "a waiting agent's page", "This wallet accepts "+walletLink(owner)+" as its owner.")
	mustContain(t, Wallet(bot2), "a waiting agent's JSON", `"agent":{"owner":"`+owner.String()+`","label":"","accepted":false}`)
	testing.SetRealm(testing.NewUserRealm(thief))
	ClaimAgent(cross(cur), bot2, "Thief bot")
	if _, ok := AgentOwner(bot2); ok {
		t.Errorf("a claim the agent did not accept bound it")
	}
	ReleaseAgent(cross(cur), bot2) // ends its own claim; the agent's acceptance stays
	if acceptedOwner(bot2) != owner {
		t.Errorf("a third wallet removed the agent's acceptance")
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	ClaimAgent(cross(cur), bot2, "Helper")
	if o, ok := AgentOwner(bot2); !ok || o != owner || ownedCount(owner) != 2 || boundLabel(owner, bot2) != "Helper" {
		t.Errorf("the owner's claim did not complete the agent's acceptance")
	}
	if IsHuman(bot2, 1) || PersonScore(bot2) != 0 {
		t.Errorf("a bound agent counts as a person")
	}
}

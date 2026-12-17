package oracle

import (
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/r/sys/users"
)

func sameList(got []address, want ...address) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestVouches(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	newcomer := testutils.TestAddress("newbie") // not score.py's "newcomer": a deleted name stays taken
	vouch := func(to address) { Vouch(cross(cur), to) }
	unvouch := func(to address) { Unvouch(cross(cur), to) }

	// Who may vouch: proven, not an agent, a base of 50 or more.
	mustAbort(t, "a wallet without facts", errVouchFacts, func() { vouch(erin) })
	testing.SetRealm(testing.NewUserRealm(bob))
	mustAbort(t, "a base of 17", errVouchBase, func() { vouch(erin) })
	testing.SetRealm(testing.NewUserRealm(gina))
	mustAbort(t, "a base of 49", errVouchBase, func() { vouch(erin) })
	testing.SetRealm(testing.NewUserRealm(alice))
	mustAbort(t, "vouching for itself", errVouchSelf, func() { vouch(alice) })
	mustAbort(t, "vouching for no address", errAddress, func() { vouch("g1nope") })
	vouch(erin)
	mustAbort(t, "vouching twice", errVouchTwice, func() { vouch(erin) })
	testing.SetRealm(testing.NewUserRealm(frank))
	vouch(erin) // a base of exactly 50 is enough
	if VouchPoints(erin) != 10 || PersonScore(erin) != 10 || BasePersonScore(erin) != 0 {
		t.Errorf("erin with two vouchers: %d points, person %d", VouchPoints(erin), PersonScore(erin))
	}
	ie := fixtureIndex(erin)
	if _, p, _, ok := Check(fixtureLeaves[ie], ie, fixtureAunts[ie]); !ok || p != 10 {
		t.Errorf("check leaves out the vouches: %d", p)
	}

	// A username lifts gina over the bar.
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.RegisterUser(cross(cur), "rm-gina", gina); err != nil {
		t.Fatalf("register: %s", err.Error())
	}
	testing.SetRealm(testing.NewUserRealm(gina))
	vouch(erin)
	if BasePersonScore(gina) != 59 || VouchPoints(erin) != 15 || PersonScore(erin) != 15 {
		t.Errorf("gina's vouch: base %d, erin %d", BasePersonScore(gina), VouchPoints(erin))
	}

	// A voucher whose base drops under 50 stops counting: gina loses her name.
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.ResolveAddress(gina).Delete(0, cur); err != nil {
		t.Fatalf("delete: %s", err.Error())
	}
	if counts(gina) || VouchPoints(erin) != 10 {
		t.Errorf("a voucher under 50 still counts: %d", VouchPoints(erin))
	}
	testing.SetRealm(testing.NewUserRealm(peer(1)))
	vouch(erin)
	if VouchPoints(erin) != 15 || !sameList(Vouchers(erin), alice, frank, gina, peer(1)) {
		t.Errorf("erin's vouchers: %v", Vouchers(erin))
	}

	// An agent's vouches stop counting; agents cannot vouch or be vouched for.
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), frank, "")
	testing.SetRealm(testing.NewUserRealm(frank))
	AcceptOwner(cross(cur), carol)
	if counts(frank) || VouchPoints(erin) != 10 {
		t.Errorf("an agent's vouch still counts: %d", VouchPoints(erin))
	}
	mustAbort(t, "an agent vouching", errVouchAgent, func() { vouch(bob) })
	testing.SetRealm(testing.NewUserRealm(alice))
	mustAbort(t, "vouching for an agent", errVouchAgent, func() { vouch(frank) })

	// Unvouch always works, even for an agent, and only for one's own vouch.
	testing.SetRealm(testing.NewUserRealm(frank))
	unvouch(erin)
	mustAbort(t, "unvouching twice", errNoVouch, func() { unvouch(erin) })
	if !sameList(Vouchers(erin), alice, gina, peer(1)) || len(VouchesBy(frank)) != 0 {
		t.Errorf("unvouch left %v", Vouchers(erin))
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	mustAbort(t, "unvouching someone else's vouch", errNoVouch, func() { unvouch(erin) })

	// At most 3 vouches given.
	testing.SetRealm(testing.NewUserRealm(alice))
	vouch(bob)
	vouch(dave)
	mustAbort(t, "a fourth vouch", errVouchesOut, func() { vouch(carol) })
	unvouch(dave)
	mustAbort(t, "a vouch in the place just taken back", errVouchWait, func() { vouch(carol) })
	testing.SkipHeights(vouchWait / 5) // 5 seconds a block in tests
	testing.SetRealm(testing.NewUserRealm(alice))
	vouch(carol)
	if !sameList(VouchesBy(alice), erin, bob, carol) || len(Vouchers(dave)) != 0 {
		t.Errorf("alice vouches for %v", VouchesBy(alice))
	}

	// A newcomer with no facts: a username and vouches, at most 25.
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.RegisterUser(cross(cur), "rm-newbie", newcomer); err != nil {
		t.Fatalf("register: %s", err.Error())
	}
	if BasePersonScore(newcomer) != 10 || !IsHuman(newcomer, 10) || IsHuman(newcomer, 11) {
		t.Errorf("a named newcomer: %d", PersonScore(newcomer))
	}
	for i := 2; i <= 5; i++ {
		testing.SetRealm(testing.NewUserRealm(peer(i)))
		vouch(newcomer)
	}
	if PersonScore(newcomer) != 25 || !IsHuman(newcomer, 25) || IsHuman(newcomer, 26) || ContributionScore(newcomer) != 0 {
		t.Errorf("a vouched newcomer: %d", PersonScore(newcomer))
	}
	if _, ok := FactsOf(newcomer); ok {
		t.Errorf("a newcomer has facts")
	}

	// At most 8 vouchers; a full list makes room only by dropping one that no longer counts.
	for i := 1; i <= 8; i++ {
		testing.SetRealm(testing.NewUserRealm(peer(i)))
		vouch(dave)
	}
	testing.SetRealm(testing.NewUserRealm(carol))
	ReleaseAgent(cross(cur), frank) // frank counts again
	testing.SetRealm(testing.NewUserRealm(frank))
	mustAbort(t, "a ninth voucher", errVouchersFull, func() { vouch(dave) })
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), peer(3), "")
	testing.SetRealm(testing.NewUserRealm(peer(3)))
	AcceptOwner(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(frank))
	vouch(dave)
	if !sameList(Vouchers(dave), peer(1), peer(2), peer(4), peer(5), peer(6), peer(7), peer(8), frank) {
		t.Errorf("dave's vouchers: %v", Vouchers(dave))
	}
	if !sameList(VouchesBy(peer(3)), newcomer) {
		t.Errorf("the dropped voucher still lists dave: %v", VouchesBy(peer(3)))
	}
	if VouchPoints(dave) != 15 || PersonScore(dave) != 47 {
		t.Errorf("dave: %d points, person %d", VouchPoints(dave), PersonScore(dave))
	}
	// An agent gets no vouch points, whoever vouched before.
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), dave, "")
	testing.SetRealm(testing.NewUserRealm(dave))
	AcceptOwner(cross(cur), carol)
	if VouchPoints(dave) != 0 || PersonScore(dave) != 0 || IsHuman(dave, 0) {
		t.Errorf("an agent kept vouch points")
	}

	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.ResolveAddress(newcomer).Delete(0, cur); err != nil {
		t.Fatalf("delete: %s", err.Error())
	}
}

// TestPersonCases rebuilds score.py's cases on chain: the same username and the same
// number of vouchers that count must give the same person score.
func TestPersonCases(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	k := 0 // vouchers in turn, so one wallet never gets two vouches from the same peer
	for _, c := range fixtureCases {
		addr := testutils.TestAddress(c.name)
		if c.named {
			testing.SetRealm(testing.NewCodeRealm(usersInit))
			if err := users.RegisterUser(cross(cur), "rm-case-"+c.name, addr); err != nil {
				t.Fatalf("register %s: %s", c.name, err.Error())
			}
		}
		for v := 0; v < c.vouches; v++ {
			testing.SetRealm(testing.NewUserRealm(peer(k%8 + 1)))
			Vouch(cross(cur), addr)
			k++
		}
		if p := PersonScore(addr); p != c.person {
			t.Errorf("%s named %v with %d vouches: person %d, score.py says %d", c.name, c.named, c.vouches, p, c.person)
		}
	}
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	for _, c := range fixtureCases {
		if u := users.ResolveAddress(testutils.TestAddress(c.name)); u != nil {
			if err := u.Delete(0, cur); err != nil {
				t.Fatalf("delete: %s", err.Error())
			}
		}
	}
}

// TestVouchEviction: a full list drops the oldest voucher that no longer counts, one per
// new vouch, and never one that counts.
func TestVouchEviction(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	for i := 1; i <= 8; i++ {
		testing.SetRealm(testing.NewUserRealm(peer(i)))
		Vouch(cross(cur), erin)
	}
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), peer(6), "")
	ClaimAgent(cross(cur), peer(3), "")
	testing.SetRealm(testing.NewUserRealm(peer(6)))
	AcceptOwner(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(peer(3)))
	AcceptOwner(cross(cur), carol)
	if VouchPoints(erin) != 15 {
		t.Errorf("six vouchers that count give %d", VouchPoints(erin))
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	Vouch(cross(cur), erin)
	if !sameList(Vouchers(erin), peer(1), peer(2), peer(4), peer(5), peer(6), peer(7), peer(8), alice) {
		t.Errorf("first drop: %v", Vouchers(erin))
	}
	testing.SetRealm(testing.NewUserRealm(frank))
	Vouch(cross(cur), erin)
	if !sameList(Vouchers(erin), peer(1), peer(2), peer(4), peer(5), peer(7), peer(8), alice, frank) {
		t.Errorf("second drop: %v", Vouchers(erin))
	}
	if len(VouchesBy(peer(3))) != 0 || len(VouchesBy(peer(6))) != 0 {
		t.Errorf("dropped vouchers still list erin")
	}
	testing.SetRealm(testing.NewUserRealm(dave)) // 32: may not vouch at all
	mustAbort(t, "dave vouches", errVouchBase, func() { Vouch(cross(cur), erin) })
	testing.SetRealm(testing.NewUserRealm(carol))
	ReleaseAgent(cross(cur), peer(6)) // counts again, and all 8 on erin's list count
	testing.SetRealm(testing.NewUserRealm(peer(6)))
	mustAbort(t, "a ninth voucher", errVouchersFull, func() { Vouch(cross(cur), erin) })
	// Unvouch frees a place for anyone, and a wrong address is simply not vouched for.
	testing.SetRealm(testing.NewUserRealm(alice))
	Unvouch(cross(cur), erin)
	mustAbort(t, "unvouch no address", errNoVouch, func() { Unvouch(cross(cur), "g1nope") })
	if len(Vouchers(erin)) != 7 || VouchPoints(erin) != 15 {
		t.Errorf("after unvouch: %v", Vouchers(erin))
	}
}

// TestNoRollback: a proof against the previous root still passes, but facts from an older
// snapshot never replace facts from a newer one.
func TestNoRollback(cur realm, t *testing.T) {
	reset()
	i1, i2 := fixtureIndex(bob), indexIn(fixture2Leaves, bob)
	ia := fixtureIndex(alice)
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	Prove(cross(cur), fixtureLeaves[i1], i1, fixtureAunts[i1])
	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixture2Height, "")
	testing.SetRealm(testing.NewUserRealm(bob))
	Prove(cross(cur), fixture2Leaves[i2], i2, fixture2Aunts[i2])
	if f, _ := FactsOf(bob); f.Height != fixture2Height || f.GnoDays != 5 || f.Root != fixture2Root || PersonScore(bob) != 31 {
		t.Fatalf("bob's newer facts did not land: %d", PersonScore(bob))
	}
	testing.SetRealm(testing.NewUserRealm(stranger))
	mustAbort(t, "rolling bob back", errOlder, func() { Prove(cross(cur), fixtureLeaves[i1], i1, fixtureAunts[i1]) })
	if f, _ := FactsOf(bob); f.Height != fixture2Height || PersonScore(bob) != 31 {
		t.Errorf("bob was rolled back")
	}
	Prove(cross(cur), fixture2Leaves[i2], i2, fixture2Aunts[i2]) // the same snapshot again is fine
	// Check keeps the same rule: an older leaf still checks, but scores the newer facts
	// already on chain (bob 31, not the 17 of his older leaf).
	if w, p, _, ok := Check(fixtureLeaves[i1], i1, fixtureAunts[i1]); !ok || w != bob || p != 31 {
		t.Errorf("check of bob's previous leaf scored %d", p)
	}
	// carol left GovDAO in the newer snapshot. Until that is on chain her older leaf still
	// checks at 70; once anyone proves the newer one, it no longer brings the 25 back.
	ic1, ic2 := fixtureIndex(carol), indexIn(fixture2Leaves, carol)
	if _, _, c, ok := Check(fixtureLeaves[ic1], ic1, fixtureAunts[ic1]); !ok || c != 70 {
		t.Errorf("carol's previous leaf before her newer facts are on chain: %d", c)
	}
	Prove(cross(cur), fixture2Leaves[ic2], ic2, fixture2Aunts[ic2])
	if w, _, c, ok := Check(fixtureLeaves[ic1], ic1, fixtureAunts[ic1]); !ok || w != carol || c != 45 || ContributionScore(carol) != 45 {
		t.Errorf("carol's previous leaf scored %d after her newer facts came on chain", c)
	}
	// A wallet without newer facts may still be proven from the previous snapshot.
	Prove(cross(cur), fixtureLeaves[ia], ia, fixtureAunts[ia])
	if f, _ := FactsOf(alice); f.Height != fixtureHeight {
		t.Errorf("alice from the previous snapshot")
	}
	ja := indexIn(fixture2Leaves, alice)
	Prove(cross(cur), fixture2Leaves[ja], ja, fixture2Aunts[ja])
	if f, _ := FactsOf(alice); f.Height != fixture2Height || ProvenCount() != 3 {
		t.Errorf("alice from the newer snapshot")
	}
}

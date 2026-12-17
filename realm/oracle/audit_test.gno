package oracle

import (
	"crypto/merkle"
	"encoding/hex"
	"strconv"
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	"gno.land/r/sys/users"
)

// Tests from the 2026-12-15 audit of the realm. Each one failed before its fix.

// auditTree is the tm2 simple Merkle tree over leaves, as the scorer builds it: the root
// and each leaf's proof (sibling hashes from the leaf up, as one hex string).
func auditTree(leaves []string) (string, []string) {
	h := make([][]byte, len(leaves))
	for i, leaf := range leaves {
		h[i] = merkle.LeafHash([]byte(leaf))
	}
	aunts := make([]string, len(leaves))
	for i := range leaves {
		aunts[i] = hex.EncodeToString(auditProof(h, i))
	}
	return hex.EncodeToString(auditRoot(h)), aunts
}

func auditSplit(n int) int {
	k := 1
	for k*2 < n {
		k *= 2
	}
	return k
}

func auditRoot(h [][]byte) []byte {
	if len(h) == 1 {
		return h[0]
	}
	k := auditSplit(len(h))
	return merkle.InnerHash(auditRoot(h[:k]), auditRoot(h[k:]))
}

func auditProof(h [][]byte, i int) []byte {
	if len(h) == 1 {
		return nil
	}
	k := auditSplit(len(h))
	if i < k {
		return append(auditProof(h[:k], i), auditRoot(h[k:])...)
	}
	return append(auditProof(h[k:], i-k), auditRoot(h[:k])...)
}

const topFacts = "gs=1;gd=30;gr=10;ag=1;hg=1;aa=400;av=7;ak=300;pk=0;im=0;us=0;gv=0;va=0" // 90

// TestOneEncoding: one set of facts has exactly one leaf the realm accepts, the one
// scorer/leaf.py writes. Numbers with a sign or a leading zero, and the address in
// capitals or with the bech32m checksum, are other spellings of the same facts.
func TestOneEncoding(t *testing.T) {
	good := fixtureLeaves[fixtureIndex(dave)] // gs=0;gd=2;gr=1
	if addr, _, err := parseLeaf(good); err != nil || addr != dave {
		t.Fatalf("dave's own leaf did not parse")
	}
	other := []string{
		strings.Replace(good, ";gd=2;", ";gd=02;", 1),
		strings.Replace(good, ";gd=2;", ";gd=+2;", 1),
		strings.Replace(good, ";gr=1;", ";gr=+1;", 1),
		strings.Replace(good, ";gs=0;", ";gs=-0;", 1),
		strings.Replace(good, ";gs=0;", ";gs=00;", 1),
		strings.Replace(good, ";gs=0;", ";gs=+0;", 1),
		strings.Replace(good, ";gd=2;", ";gd=0000000002;", 1),
	}
	for _, s := range spellings(t, dave) {
		other = append(other, strings.Replace(good, dave.String(), s.String(), 1))
	}
	for _, leaf := range other {
		if _, _, err := parseLeaf(leaf); err == nil {
			t.Errorf("another spelling of dave's facts parsed: %s", leaf)
		}
	}
	for _, leaf := range []string{
		strings.Replace(good, ";gd=2;", ";gd=1000000000;", 1), // the largest count
		strings.Replace(good, ";gd=2;", ";gd=10;", 1),
		strings.Replace(good, ";gd=2;", ";gd=0;", 1),
	} {
		if _, _, err := parseLeaf(leaf); err != nil {
			t.Errorf("a plain leaf was refused: %s", leaf)
		}
	}
}

// TestProofEdges: odd tree sizes, a single leaf, extra, missing or short sibling hashes,
// and an inner node passed off as a leaf.
func TestProofEdges(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	for _, n := range []int{1, 2, 3, 5, 7} {
		leaves := []string{}
		for i := 0; i < n; i++ { // other facts in each tree: no leaf is in two of them
			leaves = append(leaves, "v1;"+peer(i+1).String()+";"+strings.Replace(topFacts, "gd=30", "gd="+strconv.Itoa(n), 1))
		}
		root, aunts := auditTree(leaves)
		testing.SkipHeights(1)
		testing.SetRealm(testing.NewUserRealm(attester))
		PostRoot(cross(cur), root, n, int64(1000+n), "")
		for i := 0; i < n; i++ {
			if w, _, _, ok := Check(leaves[i], i, aunts[i]); !ok || w != peer(i+1) {
				t.Errorf("tree of %d: leaf %d did not check", n, i)
			}
			bad := []string{aunts[i] + strings.Repeat("ab", 32), aunts[i] + "ab"}
			if len(aunts[i]) > 0 {
				bad = append(bad, aunts[i][64:], aunts[i][:len(aunts[i])-2], strings.Repeat("ab", 32)+aunts[i])
			}
			for _, a := range bad {
				if _, _, _, ok := Check(leaves[i], i, a); ok {
					t.Errorf("tree of %d: leaf %d checked with sibling hashes %q", n, i, a)
				}
			}
			for _, j := range []int{-1, n, n + 1, i + n} {
				if _, _, _, ok := Check(leaves[i], j, aunts[i]); ok {
					t.Errorf("tree of %d: leaf %d checked at index %d", n, i, j)
				}
			}
		}
	}
	// An inner node's two children as a "leaf" never parse, whatever the proof.
	h0, h1 := merkle.LeafHash([]byte("a")), merkle.LeafHash([]byte("b"))
	if _, _, _, ok := Check(string(h0)+string(h1), 0, ""); ok {
		t.Errorf("an inner node passed as a leaf")
	}
}

// TestBadRoot: a root posted after a quiet spell with a wild height (a typo, a bug, or a
// stolen attester key) passes the height rule, then holds every later snapshot back until
// gnoland-1 reaches that height, and the made-up facts proven against it count for good.
// The admin needs a way back: RevokeRoot.
func TestBadRoot(cur realm, t *testing.T) {
	reset()
	sybil := testutils.TestAddress("sybil")
	honest := testutils.TestAddress("honest")
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	ia := fixtureIndex(alice)
	Prove(cross(cur), fixtureLeaves[ia], ia, fixtureAunts[ia])

	// A day later the attester's key posts made-up facts 800,000 blocks ahead: allowed after a
	// day (up to 864,000), about 30 days of gnoland-1 blocks.
	testing.SkipHeights(17280)
	bad := []string{"v1;" + sybil.String() + ";" + topFacts, "v1;" + alice.String() + ";" + topFacts}
	badRoot, badAunts := auditTree(bad)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), badRoot, len(bad), fixtureHeight+800000, "")
	testing.SetRealm(testing.NewUserRealm(sybil))
	Prove(cross(cur), bad[0], 0, badAunts[0])
	Prove(cross(cur), bad[1], 1, badAunts[1])
	if !IsHuman(sybil, 90) || PersonScore(alice) != 90 {
		t.Fatalf("the made-up facts did not land")
	}

	// The admin takes that key off the list, voids the root, and an honest attester posts
	// the next real snapshot two days on.
	testing.SetRealm(testing.NewUserRealm(Admin()))
	RemoveAttester(cross(cur), attester)
	AddAttester(cross(cur), honest)
	testing.SetRealm(testing.NewUserRealm(stranger))
	mustAbort(t, "a stranger revokes", errNotAdmin, func() { RevokeRoot(cross(cur), fixtureRoot) })
	testing.SetRealm(testing.NewUserRealm(Admin()))
	mustAbort(t, "a root not in hex", errRoot, func() { RevokeRoot(cross(cur), "zz") })
	RevokeRoot(cross(cur), badRoot)
	if IsHuman(sybil, 1) || PersonScore(sybil) != 0 {
		t.Errorf("facts proven against a revoked root still count: %d", PersonScore(sybil))
	}
	if _, ok := FactsOf(alice); ok || PersonScore(alice) != 0 {
		t.Errorf("alice keeps facts from a revoked root")
	}
	if root, _, h, _ := Latest(); root != fixtureRoot || h != fixtureHeight {
		t.Errorf("the revoked root is still the latest")
	}
	if _, _, _, ok := Check(bad[0], 0, badAunts[0]); ok {
		t.Errorf("a proof against a revoked root checks")
	}
	testing.SkipHeights(17280)
	testing.SetRealm(testing.NewUserRealm(honest))
	mustAbort(t, "the revoked root again", errRevoked, func() { PostRoot(cross(cur), badRoot, len(bad), fixtureHeight+900000, "") })
	r := revive(func() { PostRoot(cross(cur), fixture2Root, fixture2Total, fixtureHeight+100000, "") })
	if r != nil {
		t.Fatalf("the next real snapshot is refused: %v", r)
	}
	// alice's real facts come back with a proof against a current root; the sybil has none.
	testing.SetRealm(testing.NewUserRealm(alice))
	Prove(cross(cur), fixtureLeaves[ia], ia, fixtureAunts[ia])
	if PersonScore(alice) != 90 || !strings.Contains(Status(), `"proven":2`) {
		t.Errorf("alice after the repair: %d, %s", PersonScore(alice), Status())
	}
	mustAbort(t, "the sybil proves against the revoked root", errProof, func() { Prove(cross(cur), bad[0], 0, badAunts[0]) })
	mustContain(t, Render(sybil.String()), "the sybil's page", "No facts on chain for this wallet yet.")
	mustContain(t, Wallet(sybil), "the sybil's JSON", `"proven":false`)
}

// TestVouchRecycling: three vouchers lift at most three newcomers at a time (3 vouches each,
// 15 points from three). Taking a vouch back must not free its place at once, or the same
// three lift newcomer after newcomer past a one-time gate (a poll, an airdrop claim): each
// passes, acts, and the vouches move on to the next.
func TestVouchRecycling(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	vouchers := []address{alice, frank, peer(1)}
	var fresh []address
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	for i := 1; i <= 4; i++ {
		a := testutils.TestAddress("fresh" + strconv.Itoa(i))
		if err := users.RegisterUser(cross(cur), "rm-audit-fresh"+strconv.Itoa(i), a); err != nil {
			t.Fatalf("register: %s", err.Error())
		}
		fresh = append(fresh, a)
	}
	for _, v := range vouchers {
		testing.SetRealm(testing.NewUserRealm(v))
		for _, n := range fresh[:3] {
			Vouch(cross(cur), n)
		}
	}
	for _, n := range fresh[:3] {
		if !IsHuman(n, 25) {
			t.Fatalf("a vouched newcomer does not pass 25: %d", PersonScore(n))
		}
	}
	// The first newcomer has had its turn; its vouchers move on to a fourth.
	for _, v := range vouchers {
		testing.SetRealm(testing.NewUserRealm(v))
		Unvouch(cross(cur), fresh[0])
		mustAbort(t, "a vouch right after taking one back", errVouchWait, func() { Vouch(cross(cur), fresh[3]) })
	}
	if IsHuman(fresh[3], 25) || PersonScore(fresh[0]) != 10 {
		t.Errorf("the same three vouchers lifted a fourth newcomer at once: %d", PersonScore(fresh[3]))
	}
	if w := VouchWaits(alice); len(w) != 1 || w[0] != time.Now().Unix()+vouchWait || len(VouchesBy(alice)) != 2 {
		t.Errorf("alice's waiting places: %v", w)
	}
	// The place frees after the wait: a few lifts a month, not one per transaction.
	testing.SkipHeights(vouchWait/5 - 2) // 5 seconds a block in tests
	testing.SetRealm(testing.NewUserRealm(alice))
	mustAbort(t, "a vouch just before the wait ends", errVouchWait, func() { Vouch(cross(cur), fresh[3]) })
	testing.SkipHeights(2)
	for _, v := range vouchers {
		testing.SetRealm(testing.NewUserRealm(v))
		Vouch(cross(cur), fresh[3])
		mustAbort(t, "a fourth vouch", errVouchesOut, func() { Vouch(cross(cur), fresh[0]) })
	}
	if !IsHuman(fresh[3], 25) || len(VouchWaits(alice)) != 0 {
		t.Errorf("a vouch after the wait does not count")
	}
}

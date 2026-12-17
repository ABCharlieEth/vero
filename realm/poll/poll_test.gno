package poll

import (
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"

	vero "gno.land/r/nym-veroscore001/oracle"
)

var (
	attester = testutils.TestAddress("attester")
	strong   = testutils.TestAddress("strong")  // person 57, proven
	weak     = testutils.TestAddress("weak")    // person 17, proven
	bot      = testutils.TestAddress("bot")     // 57 by its facts, proven, strong's agent
	carrier  = testutils.TestAddress("carrier") // 57, never proven: votes with its proof
)

const (
	strongFacts = "gs=1;gd=10;gr=5;ag=1;hg=0;aa=0;av=0;ak=0;pk=0;im=0;us=0;gv=0;va=0"
	weakFacts   = "gs=1;gd=1;gr=1;ag=0;hg=0;aa=0;av=0;ak=0;pk=0;im=0;us=0;gv=0;va=0"
)

// tree is the tm2 simple Merkle tree over the leaves, as Vero's scorer builds it: the
// root and each leaf's proof (sibling hashes from the leaf up, as one hex string).
func tree(leaves []string) (string, []string) {
	h := make([][]byte, len(leaves))
	for i, leaf := range leaves {
		s := sha256.Sum256(append([]byte{0}, []byte(leaf)...))
		h[i] = s[:]
	}
	aunts := make([]string, len(leaves))
	for i := range leaves {
		aunts[i] = hex.EncodeToString(proofOf(h, i))
	}
	return hex.EncodeToString(rootOf(h)), aunts
}

// split is where tm2 cuts a list of n leaves: the largest power of two below n.
func split(n int) int {
	k := 1
	for k*2 < n {
		k *= 2
	}
	return k
}

func rootOf(h [][]byte) []byte {
	if len(h) == 1 {
		return h[0]
	}
	k := split(len(h))
	return inner(rootOf(h[:k]), rootOf(h[k:]))
}

func proofOf(h [][]byte, i int) []byte {
	if len(h) == 1 {
		return nil
	}
	k := split(len(h))
	if i < k {
		return append(proofOf(h[:k], i), rootOf(h[k:])...)
	}
	return append(proofOf(h[k:], i-k), rootOf(h[:k])...)
}

func inner(l, r []byte) []byte {
	b := append([]byte{1}, l...)
	s := sha256.Sum256(append(b, r...))
	return s[:]
}

// author(i) are more wallets that score 57, proven: no wallet opens more than 3 polls.
func author(i int) address { return testutils.TestAddress("author" + strconv.Itoa(i)) }

const authors = 16

func mustAbort(t *testing.T, what string, want error, f func()) {
	r := revive(f)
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

func mustContain(t *testing.T, page, what string, want ...string) {
	for _, w := range want {
		if !strings.Contains(page, w) {
			t.Errorf("%s misses %q:\n%s", what, w, page)
		}
	}
}

func TestPoll(cur realm, t *testing.T) {
	leaves := []string{
		"v1;" + strong.String() + ";" + strongFacts,
		"v1;" + weak.String() + ";" + weakFacts,
		"v1;" + bot.String() + ";" + strongFacts,
		"v1;" + carrier.String() + ";" + strongFacts,
	}
	for i := 1; i <= authors; i++ {
		leaves = append(leaves, "v1;"+author(i).String()+";"+strongFacts)
	}
	root, aunts := tree(leaves)
	testing.SetRealm(testing.NewUserRealm(vero.Admin()))
	vero.AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	vero.PostRoot(cross(cur), root, len(leaves), 100, "")
	testing.SetRealm(testing.NewUserRealm(strong))
	for i := range leaves {
		if i != 3 { // the carrier stays off chain
			vero.Prove(cross(cur), leaves[i], i, aunts[i])
		}
	}
	vero.ClaimAgent(cross(cur), bot, "Poll bot")
	testing.SetRealm(testing.NewUserRealm(bot))
	vero.AcceptOwner(cross(cur), strong)
	if vero.PersonScore(strong) != 57 || vero.PersonScore(weak) != 17 || vero.PersonScore(bot) != 0 {
		t.Fatalf("the oracle is not set up as the test expects")
	}
	open := func(q, o string, bar int) int { return Open(cross(cur), q, o, bar) }
	vote := func(id, option int) { Vote(cross(cur), id, option) }

	if !strings.Contains(Render(""), "No polls yet.") {
		t.Errorf("empty home page")
	}

	// Opening takes a wallet with a person score of 50, and plain text.
	testing.SetRealm(testing.NewUserRealm(weak))
	mustAbort(t, "a weak wallet opens", errOpenBar, func() { open("Lunch?", "Yes|No", 50) })
	testing.SetRealm(testing.NewUserRealm(bot))
	mustAbort(t, "an agent opens", errOpenBar, func() { open("Lunch?", "Yes|No", 50) })
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/demo/proxy"))
	mustAbort(t, "a realm opens", errNotUser, func() { open("Lunch?", "Yes|No", 50) })
	testing.SetRealm(testing.NewUserRealm(strong))
	mustAbort(t, "markup in the question", errQuestion, func() { open("<b>Lunch</b>", "Yes|No", 50) })
	mustAbort(t, "an empty question", errQuestion, func() { open("", "Yes|No", 50) })
	mustAbort(t, "a long question", errQuestion, func() { open(strings.Repeat("a", maxQuestion+1), "Yes|No", 50) })
	mustAbort(t, "one option", errOptions, func() { open("Lunch?", "Yes", 50) })
	mustAbort(t, "six options", errOptions, func() { open("Lunch?", "a|b|c|d|e|f", 50) })
	mustAbort(t, "an empty option", errOptions, func() { open("Lunch?", "Yes||No", 50) })
	mustAbort(t, "markup in an option", errOptions, func() { open("Lunch?", "Yes|[No](javascript:x)", 50) })
	mustAbort(t, "a bar of 0", errBar, func() { open("Lunch?", "Yes|No", 0) })
	mustAbort(t, "a bar of 101", errBar, func() { open("Lunch?", "Yes|No", 101) })
	id := open("Lunch at noon?", "Yes | No | Later", 50)
	if id != 1 || Count() != 1 {
		t.Fatalf("first poll is %d", id)
	}

	// Voting: people at the bar only, once each.
	testing.SetRealm(testing.NewUserRealm(weak))
	mustAbort(t, "a weak wallet votes", errNotPerson, func() { vote(id, 1) })
	testing.SetRealm(testing.NewUserRealm(bot))
	mustAbort(t, "an agent votes", errNotPerson, func() { vote(id, 1) })
	testing.SetRealm(testing.NewUserRealm(carrier))
	mustAbort(t, "a wallet without facts on chain", errNotPerson, func() { vote(id, 1) })
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/demo/proxy"))
	mustAbort(t, "a realm votes", errNotUser, func() { vote(id, 1) })
	testing.SetRealm(testing.NewUserRealm(strong))
	mustAbort(t, "option 4 of 3", errNoOption, func() { vote(id, 4) })
	mustAbort(t, "option 0", errNoOption, func() { vote(id, 0) })
	mustAbort(t, "no such poll", errNoPoll, func() { vote(2, 1) })
	vote(id, 1)
	mustAbort(t, "voting twice", errVoted, func() { vote(id, 2) })

	// A wallet whose facts are not on chain carries its own proof.
	withProof := func(i int) { VoteWithProof(cross(cur), id, 3, leaves[i], i, aunts[i]) }
	testing.SetRealm(testing.NewUserRealm(weak))
	mustAbort(t, "someone else's proof", errProofFor, func() { withProof(3) })
	mustAbort(t, "its own proof, under the bar", errNotPerson, func() { withProof(1) })
	testing.SetRealm(testing.NewUserRealm(bot))
	mustAbort(t, "an agent's own proof", errNotPerson, func() { withProof(2) })
	testing.SetRealm(testing.NewUserRealm(carrier))
	tampered := strings.Replace(leaves[3], "gd=10", "gd=99", 1)
	mustAbort(t, "a tampered leaf", errBadProof, func() { VoteWithProof(cross(cur), id, 3, tampered, 3, aunts[3]) })
	withProof(3)
	mustAbort(t, "voting twice with a proof", errVoted, func() { withProof(3) })
	if _, ok := vero.FactsOf(carrier); ok {
		t.Errorf("the proof was stored in the oracle")
	}

	q, opts, votes, bar := Results(id)
	if q != "Lunch at noon?" || len(opts) != 3 || opts[2] != "Later" || bar != 50 ||
		votes[0] != 1 || votes[1] != 0 || votes[2] != 1 {
		t.Errorf("results: %s %v %v %d", q, opts, votes, bar)
	}
	if VoteOf(id, strong) != 1 || VoteOf(id, carrier) != 3 || VoteOf(id, weak) != 0 {
		t.Errorf("votes of wallets")
	}

	// A lower bar lets the weak wallet in.
	testing.SetRealm(testing.NewUserRealm(strong))
	low := open("Coffee, or tea?", "Coffee|Tea", 10)
	testing.SetRealm(testing.NewUserRealm(weak))
	vote(low, 2)

	mustContain(t, Render(""), "home page", "| [2](/r/nym-veroscore001/poll:2) | Coffee, or tea? | 10 | 1 |",
		"| [1](/r/nym-veroscore001/poll:1) | Lunch at noon? | 50 | 2 |", "<gno-form exec=\"Open\">")
	mustContain(t, Render("1"), "poll page", "# Lunch at noon?", "needs a Vero person score of 50 or more. 2 votes so far.",
		"| 1 | Yes | 1 |", "| 2 | No | 0 |", "| 3 | Later | 1 |",
		"<gno-input name=\"id\" type=\"number\" placeholder=\"Poll number\" value=\"1\" readonly=\"true\" />")
	if Render("2?x=1") != Render("2") {
		t.Errorf("a query changes the poll page")
	}
	for _, p := range []string{"3", "0", "-1", "x", "1x", strings.Repeat("9", 40)} {
		mustContain(t, Render(p), "odd path "+p, "# No such poll")
	}

	// Text is escaped on the way out too.
	testing.SetRealm(testing.NewUserRealm(strong))
	odd := open("It's 2 - 1, isn't it?", "Yes.|No!", 50)
	mustContain(t, Render(strconv.Itoa(odd)), "escaped page", "# It\\'s 2 \\- 1, isn\\'t it?", "| 1 | Yes\\. | 0 |", "| 2 | No\\! | 0 |")

	// One wallet opens at most 3 polls, so no single wallet fills the realm.
	mustAbort(t, "a 4th poll by one wallet", errAuthorFull, func() { open("Again?", "Yes|No", 50) })

	// At most 50 polls, and the home page lists the newest 20.
	for i := 1; i <= authors && Count() < maxPolls; i++ {
		testing.SetRealm(testing.NewUserRealm(author(i)))
		for j := 0; j < maxByAuthor && Count() < maxPolls; j++ {
			open("Again?", "Yes|No", 50)
		}
	}
	if Count() != maxPolls {
		t.Fatalf("%d polls opened", Count())
	}
	mustAbort(t, "a 51st poll", errFull, func() { open("Again?", "Yes|No", 50) })
	if n := strings.Count(Render(""), "| ["); n != shownPolls {
		t.Errorf("home page lists %d polls", n)
	}
}

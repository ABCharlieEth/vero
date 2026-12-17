package oracle

import (
	"chain/runtime"
	"strconv"
	"testing"
)

func TestJSONString(t *testing.T) {
	// The escaped forms are built with interpreted strings: gno reads a backquoted \u
	// sequence of a printable rune as the rune itself.
	u := func(hex string) string { return "\\u" + hex }
	cases := [][2]string{
		{"", `""`},
		{"plain name_1-2.x", `"plain name_1-2.x"`},
		{`a"b\c`, `"a\"b\\c"`},
		{"\n\r\t\x00\x1f\x7f", `"\n\r\t` + u("0000") + u("001f") + u("007f") + `"`},
		{"<b>&</b>", `"` + u("003c") + "b" + u("003e") + u("0026") + u("003c") + "/b" + u("003e") + `"`},
		{"caf\u00e9 \u20ac", `"caf` + u("00e9") + " " + u("20ac") + `"`},
		{"\U0001F600", `"` + u("d83d") + u("de00") + `"`},
		{"\u2028\u2029", `"` + u("2028") + u("2029") + `"`},
		{"a\xffb", `"a` + u("fffd") + `b"`},
		{"\"},\"x\":{\"", `"\"},\"x\":{\""`},
	}
	for _, c := range cases {
		if got := jsonStr(c[0]); got != c[1] {
			t.Errorf("jsonStr(%q) = %s, want %s", c[0], got, c[1])
		}
	}
}

// TestPendingLabels: a claim is the claimer's word alone, so its label shows only once the
// agent accepts. Until then nobody can pin a label on a wallet's page or JSON, and a claim
// stays on the claimer's side: the claimed wallet's page and JSON do not show it.
func TestPendingLabels(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(stranger))
	ClaimAgent(cross(cur), alice, "farm bot 7")
	for _, page := range []string{Render(alice.String()), Render(stranger.String()), Wallet(alice), Wallet(stranger)} {
		mustLack(t, page, "a page with a waiting claim", "farm bot 7")
	}
	mustLack(t, Render(alice.String()), "alice's page", "## Agents", stranger.String())
	mustContain(t, Wallet(alice), "alice's JSON", `"agent":null`)
	mustContain(t, Wallet(stranger), "the claimer's JSON", `"agents":[{"agent":"`+alice.String()+`","label":"","accepted":false}]`)
	testing.SetRealm(testing.NewUserRealm(alice))
	AcceptOwner(cross(cur), stranger)
	mustContain(t, Render(alice.String()), "an agent's page", "This wallet is an agent of "+walletLink(stranger)+", labelled farm bot 7.")
	mustContain(t, Wallet(alice), "an agent's JSON", `"label":"farm bot 7","accepted":true`)
	mustContain(t, Wallet(stranger), "its owner's JSON", `"label":"farm bot 7","accepted":true`)
	ReleaseAgent(cross(cur), alice)
}

func TestStatus(cur realm, t *testing.T) {
	reset()
	want := `{"formula":"1","admin":"g1dgtq2gkf0v4nehawcv8jew2jyaggf0p36823n5","attesters":0,"proven":0,"roots":[]}`
	if got := Status(); got != want {
		t.Errorf("fresh status:\n%s\nwant\n%s", got, want)
	}
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "ipfs://bafytest/leaves.txt")
	at1 := strconv.FormatInt(runtime.ChainHeight(), 10)
	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixture2Height, "https://example.org/snapshots/200/leaves.txt")
	at2 := strconv.FormatInt(runtime.ChainHeight(), 10)
	testing.SetRealm(testing.NewUserRealm(stranger))
	Prove(cross(cur), fixtureLeaves[0], 0, fixtureAunts[0])
	want = `{"formula":"1","admin":"g1dgtq2gkf0v4nehawcv8jew2jyaggf0p36823n5","attesters":1,"proven":1,"roots":[` +
		`{"root":"` + fixture2Root + `","total":15,"height":200,"inputs":"https://example.org/snapshots/200/leaves.txt","posted_at":` + at2 + `},` +
		`{"root":"` + fixtureRoot + `","total":15,"height":100,"inputs":"ipfs://bafytest/leaves.txt","posted_at":` + at1 + `}]}`
	if got := Status(); got != want {
		t.Errorf("status:\n%s\nwant\n%s", got, want)
	}
}

func TestWallet(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), dave, "Helper")
	ClaimAgent(cross(cur), bob, "Bot one")
	testing.SetRealm(testing.NewUserRealm(bob))
	AcceptOwner(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(dave))
	AcceptOwner(cross(cur), alice) // waits: alice has not claimed dave
	testing.SetRealm(testing.NewUserRealm(alice))
	Vouch(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(peer(1)))
	Vouch(cross(cur), carol)
	Vouch(cross(cur), erin)

	want := `{"address":"` + carol.String() + `","proven":true,` +
		`"facts":{"gs":1,"gd":30,"gr":12,"ag":0,"hg":0,"aa":0,"av":0,"ak":0,"pk":4,"im":2,"us":40,"gv":1,"va":0},` +
		`"root":"` + fixtureRoot + `","height":100,"person":57,"contribution":70,"base_person":47,"username":"",` +
		`"agent":null,"agents":[{"agent":"` + dave.String() + `","label":"","accepted":false},` +
		`{"agent":"` + bob.String() + `","label":"Bot one","accepted":true}],` +
		`"vouches_in":[{"from":"` + alice.String() + `","counts":true},{"from":"` + peer(1).String() + `","counts":true}],` +
		`"vouches_out":[],"vouch_points":10}`
	if got := Wallet(carol); got != want {
		t.Errorf("carol:\n%s\nwant\n%s", got, want)
	}
	want = `{"address":"` + bob.String() + `","proven":true,` +
		`"facts":{"gs":1,"gd":1,"gr":1,"ag":0,"hg":0,"aa":0,"av":0,"ak":0,"pk":0,"im":0,"us":0,"gv":0,"va":0},` +
		`"root":"` + fixtureRoot + `","height":100,"person":0,"contribution":0,"base_person":0,"username":"",` +
		`"agent":{"owner":"` + carol.String() + `","label":"Bot one","accepted":true},"agents":[],` +
		`"vouches_in":[],"vouches_out":[],"vouch_points":0}`
	if got := Wallet(bob); got != want {
		t.Errorf("bob:\n%s\nwant\n%s", got, want)
	}
	want = `{"address":"` + dave.String() + `","proven":true,` +
		`"facts":{"gs":0,"gd":2,"gr":1,"ag":1,"hg":0,"aa":200,"av":3,"ak":100,"pk":0,"im":0,"us":0,"gv":0,"va":0},` +
		`"root":"` + fixtureRoot + `","height":100,"person":32,"contribution":0,"base_person":32,"username":"",` +
		`"agent":{"owner":"` + alice.String() + `","label":"","accepted":false},"agents":[],` +
		`"vouches_in":[],"vouches_out":[],"vouch_points":0}`
	if got := Wallet(dave); got != want {
		t.Errorf("dave:\n%s\nwant\n%s", got, want)
	}
	want = `{"address":"` + peer(1).String() + `","proven":true,` +
		`"facts":{"gs":1,"gd":10,"gr":5,"ag":1,"hg":0,"aa":0,"av":0,"ak":0,"pk":0,"im":0,"us":0,"gv":0,"va":0},` +
		`"root":"` + fixtureRoot + `","height":100,"person":57,"contribution":0,"base_person":57,"username":"",` +
		`"agent":null,"agents":[],"vouches_in":[],"vouches_out":["` + carol.String() + `","` + erin.String() + `"],"vouch_points":0}`
	if got := Wallet(peer(1)); got != want {
		t.Errorf("peer1:\n%s\nwant\n%s", got, want)
	}
	want = `{"address":"` + stranger.String() + `","proven":false,"facts":null,"root":"","height":0,` +
		`"person":0,"contribution":0,"base_person":0,"username":"","agent":null,"agents":[],` +
		`"vouches_in":[],"vouches_out":[],"vouch_points":0}`
	if got := Wallet(stranger); got != want {
		t.Errorf("stranger:\n%s\nwant\n%s", got, want)
	}
	mustPanic(t, "a wallet that is not an address", errAddress, func() { Wallet("g1nope") })
}

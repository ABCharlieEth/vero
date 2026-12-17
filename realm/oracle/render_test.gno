package oracle

import (
	"strings"
	"testing"

	"gno.land/r/sys/users"
)

func mustContain(t *testing.T, page, what string, want ...string) {
	for _, w := range want {
		if !strings.Contains(page, w) {
			t.Errorf("%s misses %q:\n%s", what, w, page)
		}
	}
}

func mustLack(t *testing.T, page, what string, unwanted ...string) {
	for _, w := range unwanted {
		if strings.Contains(page, w) {
			t.Errorf("%s shows %q:\n%s", what, w, page)
		}
	}
}

func TestRenderHome(cur realm, t *testing.T) {
	reset()
	home := Render("")
	mustContain(t, home, "empty home", "# Vero", "No snapshot posted yet.", "**0** wallets brought on chain",
		"<gno-form path=\"check\">", "import vero \"gno.land/r/nym-veroscore001/oracle\"",
		"<gno-form exec=\"Prove\">", "[How the scores are made](/r/nym-veroscore001/oracle:formula)",
		"[Check your wallet on the Vero website](https://abcharlieeth.github.io/vero/)",
		"[Source code](https://github.com/ABCharlieEth/vero)")
	// The only outside links are the project's own website and code.
	for _, part := range strings.Split(home, "](")[1:] {
		if strings.HasPrefix(part, "http") && !strings.HasPrefix(part, siteURL+")") && !strings.HasPrefix(part, codeURL+")") {
			t.Errorf("an outside link on the home page: %s", part[:strings.IndexByte(part, ')')])
		}
	}
	// The example integrators copy binds every gate to the caller: published proofs are
	// public, so a Check that is not compared with the caller lets anyone use another's.
	mustContain(t, home, "the example", "caller := cur.Previous()",
		"if !caller.IsUser() || !vero.IsHuman(caller.Address(), 50) {",
		"wallet, score, _, valid := vero.Check(leaf, index, aunts)",
		"if !valid || wallet != caller.Address() || score < 50 {")

	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "https://example.org/snapshots/100/leaves.txt")
	testing.SetRealm(testing.NewUserRealm(stranger))
	Prove(cross(cur), fixtureLeaves[0], 0, fixtureAunts[0])
	home = Render("")
	mustContain(t, home, "home", "- Root `"+fixtureRoot+"`, posted at this chain's height ",
		"- **15** wallets, their facts read at gnoland-1 height 100.\n", "**1** wallet brought on chain",
		"- Published leaves, to rebuild the root yourself: [https://example\\.org/snapshots/100/leaves\\.txt](https://example.org/snapshots/100/leaves.txt)\n")
	mustLack(t, home, "home with one snapshot", "previous root")

	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixture2Height, "ipfs://bafytest/leaves.txt")
	home = Render("")
	mustContain(t, home, "home", "- Root `"+fixture2Root+"`", "their facts read at gnoland-1 height 200.",
		"- Published leaves, to rebuild the root yourself: `ipfs://bafytest/leaves.txt`",
		"- The previous root `"+fixtureRoot[:16]+"` (height 100) still accepts proofs.")
}

func TestRenderWallet(cur realm, t *testing.T) {
	reset()
	testing.SetRealm(testing.NewUserRealm(Admin()))
	AddAttester(cross(cur), attester)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixtureRoot, fixtureTotal, fixtureHeight, "")
	testing.SetRealm(testing.NewUserRealm(stranger))
	for i, leaf := range fixtureLeaves {
		Prove(cross(cur), leaf, i, fixtureAunts[i])
	}
	// A name can be registered once per wallet in a whole test run, so each test names
	// its own wallet: here peer8.
	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.RegisterUser(cross(cur), "rm-page-peer", peer(8)); err != nil {
		t.Fatalf("register: %s", err.Error())
	}
	mustContain(t, Render(peer(8).String()), "a named wallet", "Username [@rm\\-page\\-peer](/u/rm-page-peer)",
		"| Username | 10 | 10 |", "| **Base**, facts and username | 67 | 100 |", "| Person | **67** of 100 |")
	testing.SetRealm(testing.NewUserRealm(carol))
	ClaimAgent(cross(cur), dave, "Bot one")
	ClaimAgent(cross(cur), bob, "Helper_bot.v2")
	testing.SetRealm(testing.NewUserRealm(bob))
	AcceptOwner(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(dave))
	AcceptOwner(cross(cur), alice) // waits: alice has not claimed dave
	testing.SetRealm(testing.NewUserRealm(alice))
	Vouch(cross(cur), carol)
	testing.SetRealm(testing.NewUserRealm(gina)) // 49: vouching needs 50
	mustAbort(t, "gina vouches", errVouchBase, func() { Vouch(cross(cur), carol) })
	testing.SetRealm(testing.NewUserRealm(peer(1)))
	Vouch(cross(cur), carol)
	Vouch(cross(cur), erin)
	mustContain(t, Render(peer(1).String()), "a voucher's page", "It vouches for 2 of at most 3:",
		"- "+walletLink(carol)+"\n- "+walletLink(erin)+"\n")

	page := Render(carol.String())
	mustContain(t, page, "carol's page",
		"# Wallet "+carol.String(),
		"| Person | **57** of 100 |", "| Contribution | **70** of 100 |",
		"| Roots: the same key in airdrops long ago | 12 | 30 |",
		"| gno.land: days active and realms used | 35 | 35 |",
		"| AtomOne: age, votes and stake | 0 | 25 |",
		"| Username | 0 | 10 |", "| **Base**, facts and username | 47 | 100 |",
		"| Vouches that count, 5 each | 10 | 15 |",
		"| Builder: packages, importers and users | 45 | 60 |", "| Governance and network | 25 | 40 |",
		"From snapshot `"+fixtureRoot[:16]+"`, read at gnoland-1 height 100.",
		"| Days active on gno.land | 30 | 20 |", "| Wallets using its realms | 40 | 10 |", "| GovDAO member | yes | 25 |",
		"Vouched for by 2 of at most 8.",
		"| "+walletLink(alice)+" | yes |", "| "+walletLink(peer(1))+" | yes |",
		"<gno-input name=\"target\" placeholder=\"Wallet to vouch for\" value=\""+carol.String()+"\" readonly=\"true\" />",
		"| "+walletLink(dave)+" |  | no |", "| "+walletLink(bob)+" | Helper\\_bot\\.v2 | yes |",
		"| AtomOne | `atone1vdshymmvta047h6lta047h6lta047h6lhpsxjf` |",
		"| Cosmos Hub | `cosmos1vdshymmvta047h6lta047h6lta047h6lepvpy3` |")
	mustLack(t, page, "carol's page", "A newer snapshot is posted", "[!NOTE]", "Username [", "It vouches for")

	page = Render(bob.String())
	mustContain(t, page, "an agent's page", "| Person | **0** of 100 |", "> [!NOTE]",
		"This wallet is a registered agent of "+walletLink(carol), "As an agent, its base and vouch points are 0.",
		"This wallet is an agent of "+walletLink(carol)+", labelled Helper\\_bot\\.v2.")
	mustLack(t, page, "an agent's page", "<gno-form exec=\"Vouch\">")

	page = Render(dave.String())
	mustContain(t, page, "a waiting agent's page", "This wallet accepts "+walletLink(alice)+" as its owner. It becomes that wallet's agent once",
		"| Person | **32** of 100 |")
	mustLack(t, page, "a waiting agent's page", "Bot one", walletLink(carol), "[!NOTE]")

	page = Render(stranger.String())
	mustContain(t, page, "a page without facts", "| Person | **0** of 100 |", "| Roots: the same key in airdrops long ago | no facts yet | 30 |",
		"No facts on chain for this wallet yet.", "a username and vouches only, at most 25", "No one vouches for this wallet yet.")
	mustLack(t, page, "a page without facts", "## Agents", "Username [")

	// A newer snapshot makes proven facts stale until someone refreshes them.
	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(attester))
	PostRoot(cross(cur), fixture2Root, fixture2Total, fixture2Height, "")
	mustContain(t, Render(carol.String()), "a stale page", "A newer snapshot is posted")

	// The form on the home page lands here.
	if Render("check?addr="+carol.String()) != Render(carol.String()) {
		t.Errorf("the check form does not show the wallet")
	}
	if Render("check?addr=+%20"+strings.ToUpper(carol.String())+"+&x=1") != Render(carol.String()) {
		t.Errorf("spaces around a pasted address are not dropped")
	}
	if Render("check?x=1&addr="+strings.ToUpper(carol.String())) != Render(carol.String()) {
		t.Errorf("an address in capitals is not found")
	}

	testing.SetRealm(testing.NewCodeRealm(usersInit))
	if err := users.ResolveAddress(peer(8)).Delete(0, cur); err != nil {
		t.Fatalf("delete: %s", err.Error())
	}
}

func TestRenderOtherPages(t *testing.T) {
	formula := Render("formula")
	mustContain(t, formula, "formula page", "Formula version 1", "| Days active on gno.land | 2 a day, up to 20 |",
		"| Vouches | 5 for each voucher that counts, up to 15 |", "## Vouches", "up to 3 wallets", "up to 8 vouchers",
		"can still reach 25", "Facts from an older snapshot never replace facts from a newer one",
		"When newer facts for that wallet are already on chain, it scores those.",
		"| GovDAO member | 25 |")
	if Render("formula?x=1") != formula {
		t.Errorf("a query changes the formula page")
	}
	if Render("?x=1") != Render("") {
		t.Errorf("a query changes the home page")
	}
	odd := []string{"g1nope", ":", "check", "check?", "check?addr", "check?addr=", "check?addr=<b>x</b>",
		"formula/x", strings.Repeat("g1", 3000), "g1vdshymmvta047h6lta047h6lta047h6l2asz94/x", "\x00", "\xff"}
	for _, p := range odd {
		page := Render(p)
		mustContain(t, page, "odd path "+p, "# Not a wallet", "<gno-form path=\"check\">")
		mustLack(t, page, "odd path", "<b>", "x</b>")
	}
	if got := mdText("<b>[x](javascript:y)</b> _a_ *b* `c` | # ! ~ & \" ' \\"); got !=
		"\\<b\\>\\[x\\]\\(javascript:y\\)\\</b\\> \\_a\\_ \\*b\\* \\`c\\` \\| \\# \\! \\~ \\& \\\" \\' \\\\" {
		t.Errorf("mdText: %s", got)
	}
	if inputsLink("ipfs://x/y") != "`ipfs://x/y`" || inputsLink("https://a.b/c") != "[https://a\\.b/c](https://a.b/c)" {
		t.Errorf("inputs link")
	}
	if queryValue("a=1&addr=g1x&b=2", "addr") != "g1x" || queryValue("xaddr=1", "addr") != "" {
		t.Errorf("queryValue")
	}
	for n, want := range map[int64]string{0: "0", 999: "999", 1000: "1,000", 2118800: "2,118,800", -1234: "-1,234", -123: "-123"} {
		if num(n) != want {
			t.Errorf("num(%d) = %s, want %s", n, num(n), want)
		}
	}
}

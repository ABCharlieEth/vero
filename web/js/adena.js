// Adena, the browser extension wallet, signs every realm call the site makes: Prove, Vouch, Unvouch, ClaimAgent,
// AcceptOwner and ReleaseAgent on the oracle; Open, Vote and VoteWithProof on the poll. Tested against Adena
// v1.22.5 to v1.23.x with AddEstablish, GetAccount, GetNetwork (whose chain id has to equal config.chainId) and
// DoContract carrying a single /vm.m_call with string args and commit: true. This module holds no key and signs
// nothing; every transaction is reviewed and approved inside Adena by whoever owns it.
import { config } from "./config.js";
import { status, chainNote } from "./chain.js";
import { touch, sleep } from "./ui.js";

export const wallet = { state: "idle", addr: null, chainId: null, networkName: "", want: config.chainId, error: "" };
const subs = new Set();
export const onWallet = fn => { subs.add(fn); return () => subs.delete(fn); };
const emit = () => { for (const f of subs) { try { f(wallet); } catch (e) { console.warn(e); } } };
const KEY = "vero-adena";
const G1 = /^g1[02-9ac-hj-np-z]{38}$/;
const SLOW = /timed? ?out/i;

// whether this browser connected Adena before (a setting kept in the browser, nothing else)
function remembered() {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}
function remember(on) {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch { /* storage off: the page just asks again next time */ }
}

// window.adena shows up a little after the page starts: wait up to `wait` ms before calling it absent
export async function adena(wait = 2000) {
  for (let t = 0; t < wait && !window.adena; t += 100) await sleep(100);
  return window.adena || null;
}
// phones and tablets have no Adena extension: checking works there, actions need a desktop browser
export const noWalletHere = () => !window.adena && touch();

// A deadline for the reads that should come back at once (account, network); a signature never gets one, since
// a human may take their time. An extension that hangs, after an update under this tab for instance, then gives
// null when the deadline passes, as does one that throws.
function timed(ask, ms = 10000) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, ms, null); });
  const answer = new Promise(resolve => resolve(ask())).then(value => value, () => null);
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
// Signatures and network switches: no deadline, Adena is waiting on a human. An exception reads as no answer.
async function waited(ask) {
  try { return await ask(); } catch { return null; }
}
const cancelled = x => String(x?.type || "").includes("REJECT");
const fromAdena = (x, fallback) => (x?.message ? `Adena answered: ${String(x.message).slice(0, 120)}` : fallback);

// the chain this site works with, and whether its realm answers right now
async function wantChain() {
  let up = false, why = null;
  try { await status(); up = true; } catch (e) { why = e; }
  return { id: config.chainId, realm: config.realm, up, why };
}

// the account and network Adena is on now; quiet: no error words when it does not answer
async function readWallet(quiet) {
  const ext = window.adena;
  const got = await timed(() => ext.GetAccount());
  // the address names pages and calls: only a well-formed g1 address is taken from the extension
  const address = got && got.status === "success" ? got.data?.address : undefined;
  if (!G1.test(address || "")) {
    Object.assign(wallet, { state: "idle", addr: null, chainId: null });
    if (!quiet) wallet.error = fromAdena(got, "No answer from Adena. Unlock it, then try again.");
    remember(false);
    return emit();
  }
  const net = await timed(() => ext.GetNetwork());
  const chainId = net?.data?.chainId || got.data.chainId || null;
  Object.assign(wallet, {
    addr: got.data.address, chainId: typeof chainId === "string" ? chainId.slice(0, 64) : null,
    networkName: String(net?.data?.networkName || chainId || "a different network").slice(0, 48),
    want: config.chainId, error: "", state: chainId !== config.chainId ? "wrong-network" : "ready",
  });
  remember(true);
  emit();
}

export async function connect() {
  const ext = await adena(600);
  if (!ext) {
    Object.assign(wallet, { state: touch() ? "touch" : "missing", error: "" });
    return emit();
  }
  Object.assign(wallet, { state: "connecting", error: "" }); emit();
  const res = await waited(() => ext.AddEstablish("Vero"));
  const linked = res && (res.status === "success" || res.type === "ALREADY_CONNECTED");
  if (!linked) {
    const error = cancelled(res) ? "You declined to connect in Adena." : fromAdena(res, "No answer from Adena.");
    Object.assign(wallet, { state: "idle", error });
    return emit();
  }
  await readWallet(false);
}

// Adena on another network: ask it to switch; when it does not know this chain yet, offer to add it (AddNetwork,
// the person approves it in Adena), then switch. Without either, the words say how to do it by hand.
export async function switchNetwork() {
  const ext = window.adena;
  if (!ext || !wallet.want) return;
  let res = await waited(() => ext.SwitchNetwork(wallet.want));
  const unknown = res && res.status !== "success" && /UNADDED|NOT_FOUND|NOT_EXIST/i.test(res.type || "");
  if (unknown && typeof ext.AddNetwork === "function") {
    const added = await waited(() => ext.AddNetwork({ chainId: config.chainId, chainName: config.chainName, rpcUrl: config.rpc }));
    if (added && (added.status === "success" || /ALREADY|EXIST/i.test(added.type || ""))) {
      res = await waited(() => ext.SwitchNetwork(wallet.want));
    } else if (cancelled(added)) {
      wallet.error = "You declined adding the network in Adena.";
      emit();
      return readWallet(true);
    }
  }
  const switched = res && (res.status === "success" || res.type === "REDUNDANT_CHANGE_REQUEST");
  if (!switched) {
    wallet.error = cancelled(res) ? "You declined the network switch in Adena."
      : `Adena could not switch to ${wallet.want}. In Adena, add a network with chain id ${wallet.want} and RPC ${config.rpc}, then switch to it.`;
    emit();
  }
  await readWallet(true);
}

// start: when this browser connected before, pick the account up again without a popup
export async function resume() {
  const before = remembered();
  const ext = await adena(before ? 2000 : 1200);
  if (!ext) { if (touch()) { wallet.state = "touch"; emit(); } return; }
  if (ext.On != null) for (const name of ["changedAccount", "changedNetwork"]) ext.On(name, () => readWallet(true));
  if (before) await readWallet(true);
}

// the first line of a refusal that a person can read: the realm's own error words when there are any. Shown as
// text only; the realm called is always this site's own (its path comes from config.js, never from the chain).
export function plainError(log) {
  const s = String(log || "");
  const m = /(?:panic|recovered|panicked)[:\s]+(?:"([^"\n]+)"|([^\n]+))/i.exec(s);
  let line = m ? (m[1] || m[2]) : s.split("\n").map(x => x.trim()).find(x => x && !/^--=|^Data:|^Msg Traces|^Stack|^msg:\d+,success/.test(x)) || "";
  line = line.replace(/^(?:error|Error):\s*/, "").replace(/\s+/g, " ").trim();
  if (!line) line = "rejected by the chain";
  return (line.charAt(0).toUpperCase() + line.slice(1)).slice(0, 180);
}

// The transaction hash in hex. Adena hands it back as the node's JSON does (base64), or already in hex.
const HEX = "0123456789ABCDEF";
function hashHex(h) {
  if (typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h)) return h.toUpperCase();
  let raw;
  try { raw = atob(h); } catch { return ""; }
  if (raw.length !== 32) return "";
  let out = "";
  for (let i = 0; i < raw.length; i++) { const c = raw.charCodeAt(i); out += HEX[c >> 4] + HEX[c & 15]; }
  return out;
}

// one part of the node's answer inside Adena's (check_tx or deliver_tx)
const abci = (d, part) => d[part]?.ResponseBase;
const isText = v => typeof v === "string";

// Why a transaction failed, in words a person can act on. The rules are tried top to bottom and the first that
// fits wins. f: the error type names Adena's reply carries, the realm's panic from the chain log, the reply type.
const RULES = [
  [f => f.declined, "You declined it in Adena."],
  [f => /OutOfGas|out of gas/i.test(f.errors), "The call needed more gas than it was given. Send it again: Adena estimates the gas anew each time."],
  [f => /insufficient.?(?:fee|funds|coins)/i.test(f.errors), "This wallet holds too little GNOT to pay the fee."],
  [f => /invalid.?sequence/i.test(f.errors), "Adena's sequence number for this wallet was out of date. Send it again."],
  [f => SLOW.test(f.errors), "No block confirmed it before the node gave up waiting; it can still be included."],
  [f => f.panic, f => plainError(f.panic)],
  [f => /Unauthorized/i.test(f.errors), "Refused by the chain: this wallet may not do that."],
  [f => f.errors || f.type === "TRANSACTION_FAILED", "Rejected by the chain."],
  [f => f.type === "NETWORK_TIMEOUT", "Adena's RPC node did not respond; the transaction can still be included."],
  [f => f.type === "ACCOUNT_MISMATCH", "A different account is selected in Adena now. Review the page and retry."],
];
function reasonOf(res) {
  if (!res) return "No answer from Adena.";
  const d = res.data || {};
  const errors = [d.error, abci(d, "check_tx")?.Error?.["@type"], abci(d, "deliver_tx")?.Error?.["@type"]].filter(isText).join(" ");
  const panic = [d.log, abci(d, "deliver_tx")?.Log, abci(d, "check_tx")?.Log].find(v => isText(v) && /panic/i.test(v));
  const facts = { declined: cancelled(res), errors, panic, type: res.type };
  const rule = RULES.find(([fits]) => fits(facts));
  if (!rule) return fromAdena(res, "Adena did not send the transaction.");
  return typeof rule[1] === "function" ? rule[1](facts) : rule[1];
}

// asked: Adena was asked to sign, so whatever it replied the transaction may be on its way (someone who closes the
// Adena popup after sending gets a cancel reply); the page then rereads the chain, for longer when slow (no block
// within the node's own wait)
export class TxError extends Error {
  constructor(message, asked = false, slow = false) { super(message); this.asked = asked; this.slow = slow; }
}

// one realm call, signed in Adena: resolves to {hash, height, confirmed}, or throws TxError in plain words.
// confirmed: Adena answered after the block ran it (a height); without one, it was only queued by a node.
// pkg is the oracle unless named: the poll's calls go to config.poll (on the testnet only).
const FUNCS = { [config.realm]: ["Prove", "Vouch", "Unvouch", "ClaimAgent", "AcceptOwner", "ReleaseAgent"], ...(config.poll ? { [config.poll]: ["Open", "Vote", "VoteWithProof"] } : {}) };
export async function call(func, args, pkg = config.realm) {
  if (!FUNCS[pkg]?.includes(func)) throw new TxError("This site does not make that call.");
  const ext = window.adena;
  if (!ext) throw new TxError(touch() ? "Wallet actions need the Adena extension in a desktop browser." : "This browser has no Adena extension.");
  const want = await wantChain();
  if (!want.up) throw new TxError(want.why?.calm ? `${chainNote(want.why).split(".")[0]}, so nothing was sent.` : "The chain cannot be reached right now, so nothing was sent.");
  // Adena signs with the network and account selected at that moment, so both are checked just before the request
  const net = await timed(() => ext.GetNetwork());
  if (!net) throw new TxError("No answer from Adena, so nothing was sent.");
  if (net.status !== "success") {
    throw new TxError(net.type === "WALLET_LOCKED" ? "Unlock Adena, then try again." : `Adena answered: ${String(net.message || net.type || "it cannot read its network").slice(0, 120)}`);
  }
  if (net.data?.chainId !== want.id) {
    await readWallet(true);
    throw new TxError(`Adena is on ${net.data?.networkName || net.data?.chainId || "a different network"}. Switch it to ${want.id} first.`);
  }
  const acc = await timed(() => ext.GetAccount());
  const signer = acc?.data?.address;
  if (!signer) throw new TxError("Unlock Adena, then try again.");
  if (signer !== wallet.addr) { await readWallet(true); throw new TxError("Adena switched account. Check the page again, then retry."); }
  // keys in the order of gno's MsgCall fields (caller, send, pkg_path, func, args): keep it
  const value = { caller: signer, send: "", pkg_path: pkg, func, args: args.map(String) };
  const msg = { type: "/vm.m_call", value };
  // Wait for the block: with commit set, the wallet answers only after the call has run, so a call the realm
  // refuses shows up as refused instead of looking accepted.
  const payload = { messages: [msg], memo: "", commit: true };
  const res = await waited(() => ext.DoContract(payload));
  const out = (res && res.data) || {};
  const failed = abci(out, "check_tx")?.Error || abci(out, "deliver_tx")?.Error;
  if (!res || res.status !== "success" || failed) throw new TxError(reasonOf(res), true, SLOW.test(String(out.error || "")) || res?.type === "NETWORK_TIMEOUT");
  return { hash: hashHex(out.hash), height: out.height || null, confirmed: !!out.height };
}

// The shell: routing by the query string (./?wallet=g1..., ?polls, ?poll=3, ?simulate, ?formula, ?builders, ?about),
// so every link is relative and the site works from any folder of a static host. Also the header (theme, menu,
// wallet button) and the footer line with the snapshot and the chain.
import { $, el, icon, fmt, short, shortHash, toast, touch, emptyState } from "./ui.js";
import { config, NETWORKS, onNetwork } from "./config.js";
import { latest } from "./data.js";
import { status } from "./chain.js";
import { wallet, onWallet, connect, resume, switchNetwork } from "./adena.js";
import * as home from "./pages/home.js";
import * as walletPage from "./pages/wallet.js";
import * as polls from "./pages/polls.js";
import * as simulate from "./pages/simulate.js";
import * as formula from "./pages/formula.js";
import * as builders from "./pages/builders.js";
import * as about from "./pages/about.js";

const main = $("#main");
let cleanup = null, first = true, seq = 0, shown = null;

// A static host cannot send frame-ancestors, so the page refuses to run inside another site's frame: a framed copy
// could dress the wallet actions in someone else's clothes. Inside a frame no link, button or wallet is wired.
let framed = false;
try { framed = window.top !== window.self; } catch { framed = true; }

// the first key of the query names the page; its value is the page's subject
const PAGES = {
  "": [home, "Vero: proof of person on gno.land", ""],
  wallet: [walletPage, null, "./"],
  polls: [polls, "Polls: Vero", "?polls"],
  poll: [polls, null, "?polls"],
  simulate: [simulate, "Simulate a gate: Vero", "?simulate"],
  formula: [formula, "The formula: Vero", "?formula"],
  builders: [builders, "For builders: Vero", "?builders"],
  about: [about, "About: Vero", "?about"],
};

const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_\w+|igshid|ref|ref_src|source|s|si)$/i;

export function navigate(href, { replace = false } = {}) {
  if (framed) return;
  const url = new URL(href, location.href);
  if (url.href === location.href && !replace) return;
  history[replace ? "replaceState" : "pushState"](null, "", url.pathname + url.search + url.hash);
  route();
}

async function route() {
  const my = ++seq;
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  closeMenu();
  shown = location.pathname + location.search;
  const q = new URLSearchParams(location.search);
  const keys = [...q.keys()].filter(k => k !== "net");  // net= picks the network (config.js), not a page
  // the first key that names a page; links shared elsewhere gain tracking parameters, which mean nothing here
  const key = keys.find(k => Object.hasOwn(PAGES, k)) ?? (keys.every(k => TRACKING.test(k)) ? "" : null);
  const hit = key != null ? PAGES[key] : null;
  for (const a of document.querySelectorAll(".nav a")) {
    if (hit && hit[2] && a.getAttribute("href") === hit[2]) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  main.replaceChildren();
  if (!first) {
    if (!location.hash) window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  first = false;
  if (!hit) {
    document.title = "Not found: Vero";
    main.append(emptyState("404", "No page here", "The link may be mistyped. Check a wallet from the home page.", el("a", { class: "btn btn-light", href: "./" }, "Go home")));
    return;
  }
  if (hit[1]) document.title = hit[1];
  const params = { value: key ? q.get(key) || "" : "", q };
  try {
    const c = await hit[0].render(main, params, { navigate, isCurrent: () => my === seq, key });
    if (my === seq) cleanup = c || null; else if (c) c();
  } catch (e) {
    console.warn(e);
    if (my !== seq) return;
    main.replaceChildren(emptyState("Error", "Something went wrong", e.message || "The page could not be shown.",
      el("button", { class: "btn", type: "button", onclick: () => route() }, "Try again")));
  }
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

// links inside the site change the page without a reload; an in-page anchor only moves the focus
if (!framed) document.addEventListener("click", e => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest("a[href]");
  if (!a || a.target || a.hasAttribute("download")) return;
  const href = a.getAttribute("href");
  if (href.startsWith("#")) {
    const t = document.getElementById(href.slice(1));
    if (!t) return;
    e.preventDefault();
    if (!t.hasAttribute("tabindex")) t.setAttribute("tabindex", "-1");
    t.scrollIntoView({ block: "start" }); t.focus({ preventScroll: true });
    return;
  }
  if (!(href.startsWith("?") || href === "./")) return;
  if (/[?&]net=/.test(href)) return;  // another network: a full load, since the network is read when the page starts
  e.preventDefault();
  navigate(href);
});
if (!framed) addEventListener("popstate", () => { if (location.pathname + location.search !== shown) route(); });

// Theme toggle: a click switches between light and dark and stores the pick; until someone picks, the OS setting rules.
const themeBtn = $("#theme");
const isDark = () => {
  const t = document.documentElement.getAttribute("data-theme");
  return t ? t === "dark" : !matchMedia("(prefers-color-scheme: light)").matches;
};
function themeLabel() { themeBtn.setAttribute("aria-label", isDark() ? "Switch to the light theme" : "Switch to the dark theme"); }
themeBtn.addEventListener("click", () => {
  const pick = isDark() ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", pick);
  try { localStorage.setItem("vero-theme", pick); } catch {}
  themeLabel();
});
matchMedia("(prefers-color-scheme: light)").addEventListener("change", themeLabel);
themeLabel();

// The network button: mainnet unless the visitor picked the testnet; a click opens this page on the other one
const netBtn = $("#net"), other = NETWORKS[config.net === "main" ? "test" : "main"];
$("#net-text").textContent = config.dev ? "Local" : config.label;
netBtn.classList.toggle("test", config.net === "test");
netBtn.setAttribute("aria-label", `Network: ${config.chainName}. Switch to ${other.chainName}`);
netBtn.title = `On ${config.chainName}. Click for ${other.chainName}`;
if (!framed) netBtn.addEventListener("click", () => location.assign(onNetwork(other.net)));

// The phone menu
const menuBtn = $("#menu"), nav = $("#nav");
function closeMenu() { nav.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); menuBtn.setAttribute("aria-label", "Open the menu"); }
menuBtn.addEventListener("click", () => {
  const open = !nav.classList.contains("open");
  nav.classList.toggle("open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
  menuBtn.setAttribute("aria-label", open ? "Close the menu" : "Open the menu");
  if (open) nav.querySelector("a")?.focus();
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && nav.classList.contains("open")) { closeMenu(); menuBtn.focus(); } });
document.addEventListener("click", e => { if (nav.classList.contains("open") && !nav.contains(e.target) && !menuBtn.contains(e.target)) closeMenu(); });
if (touch()) $("#nav-note").hidden = false;

// The wallet button
const cBtn = $("#connect"), cText = $("#connect-text");
function paintWallet() {
  const on = wallet.state === "ready" || wallet.state === "wrong-network";
  cBtn.firstElementChild.replaceWith(on ? el("span", { class: "dot", "aria-hidden": "true" }) : icon("wallet"));
  cBtn.classList.toggle("warn", wallet.state === "wrong-network");
  cBtn.disabled = wallet.state === "connecting";
  if (on) {
    cText.textContent = short(wallet.addr, 6, 4);
    cBtn.setAttribute("aria-label", wallet.state === "ready" ? `Your wallet ${wallet.addr}: open it` : `Adena is on ${wallet.networkName}: switch to ${wallet.want}`);
    cBtn.title = wallet.state === "ready" ? wallet.addr : `Adena is on ${wallet.networkName}, not ${wallet.want}`;
  } else {
    cText.textContent = wallet.state === "connecting" ? "Connecting" : "Connect Adena";
    cBtn.removeAttribute("aria-label"); cBtn.title = "";
  }
}
export async function connectButton() {
  if (framed) return;
  if (wallet.state === "wrong-network") { await switchNetwork(); if (wallet.state === "wrong-network") toast(wallet.error || `Switch Adena to ${wallet.want}`, "bad"); return; }
  if (wallet.state === "ready") return navigate(`?wallet=${wallet.addr}`);
  await connect();
  if (wallet.state === "ready") { toast("Adena connected", "ok"); navigate(`?wallet=${wallet.addr}`); }
  else if (wallet.state === "wrong-network") toast(`Adena is on ${wallet.networkName}. Switch it to ${wallet.want}.`, "bad");
  else if (wallet.state === "missing") toast("This browser has no Adena extension. Add it, then reload.", "bad");
  else if (wallet.state === "touch") toast("Wallet actions need Adena in a desktop browser. Checking works here.");
  else if (wallet.error) toast(wallet.error, "bad");
}
if (!framed) { cBtn.addEventListener("click", connectButton); onWallet(paintWallet); }
paintWallet();

// Footer: the snapshot in use and the chain
async function footer() {
  const f = $("#foot-meta");
  let meta = null;
  try { meta = await latest(); } catch (e) { f.textContent = e.message; return; }
  const base = `Snapshot of gnoland-1 at height ${fmt(meta.height)}, ${fmt(meta.total)} wallets, root ${shortHash(meta.root)}.`;
  let st = null, err = null;
  try { st = await status(); } catch (e) { err = e; }
  const posted = st?.roots?.some(r => r.root === meta.root);
  f.replaceChildren(el("span", { class: `live${st ? "" : err?.calm ? " soon" : " down"}`, "aria-hidden": "true" }), base,
    st ? ` Chain ${config.chainId}: ${posted ? "this root is posted" : st.roots.length ? "this root is not among its roots now" : "no root is posted yet"}, ${fmt(st.proven)} wallets proven.`
      : err?.kind === "parked" ? ` Chain ${config.chainId}: the realm waits for approval.` : err?.kind === "missing" ? ` Chain ${config.chainId}: the realm is on its way.` : ` Chain ${config.chainId}: not reachable right now.`,
    ` Formula version ${st?.formula || "1"}. `, el("a", { href: config.repo, rel: "noopener" }, "Source code"), " under the GNO Network GPL.");
}

if (framed) {
  main.replaceChildren(emptyState("Vero", "Open Vero in its own tab", "This page does not run inside another site.",
    el("a", { class: "btn btn-light", href: location.href, target: "_top", rel: "noopener" }, "Open it directly")));
} else {
  route();
  footer();
  resume();
}

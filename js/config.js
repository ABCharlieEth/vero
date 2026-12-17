// Where Vero lives, in one place: the two networks (chain id, public RPC, gnoweb), the realms, the site and its data.
// The site is static: every path is relative, so it works under /vero/ on GitHub Pages and at / on a local server.
//
// The network is gno.land mainnet (gnoland-1) unless the visitor picks the testnet (onyx-1): the header button, or a
// link with net=test (net=main goes back). The pick is kept in localStorage "vero-net". Both networks run the oracle
// at the same path with the same roots; the example poll lives on the testnet only.
//
// A local override (another RPC, such as a local dev chain) is honored only when the page itself is served from
// localhost or 127.0.0.1, never on the public site. It comes from a <meta name="vero-dev"> that a local dev server
// adds (tools/serve.mjs, which also widens its own copy of the CSP), or from localStorage "vero-dev" (JSON). A dev
// chain carries both realms, like the testnet, so an override starts from the testnet's settings unless the link
// says net=main.

const SHARED = {
  realm: "gno.land/r/nym-veroscore001/oracle",
  site: "https://abcharlieeth.github.io/vero/",
  data: "snapshots/",
  repo: "https://github.com/ABCharlieEth/vero",
  // the key the realm names as its admin and attester: it posts the roots, and only roots
  oracleKey: "g1dgtq2gkf0v4nehawcv8jew2jyaggf0p36823n5",
};

export const NETWORKS = Object.freeze({
  main: Object.freeze({
    net: "main", label: "Mainnet", chainId: "gnoland-1", chainName: "gno.land mainnet (gnoland-1)",
    rpc: "https://rpc.gno.land", gnoweb: "https://gno.land", poll: "",
  }),
  test: Object.freeze({
    net: "test", label: "Testnet", chainId: "onyx-1", chainName: "gno.land testnet (onyx-1)",
    rpc: "https://rpc.onyx.testnets.gno.land", gnoweb: "https://onyx.testnets.gno.land",
    poll: "gno.land/r/nym-veroscore001/poll",
  }),
});

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
export const isLocal = () => LOCAL_HOSTS.has(location.hostname);

// only these fields may be overridden, each with its own shape check
const FIELDS = {
  chainId: v => /^[a-z0-9][a-z0-9-]{1,30}$/.test(v),
  chainName: v => /^[\w .()-]{1,48}$/.test(v),
  rpc: v => /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(v),
  gnoweb: v => /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(v),
  realm: v => /^gno\.land\/r\/[a-z0-9_-]+(\/[a-z0-9_]+)+$/.test(v),
  poll: v => /^gno\.land\/r\/[a-z0-9_-]+(\/[a-z0-9_]+)+$/.test(v),
  data: v => /^[a-z0-9_][a-z0-9_./-]{0,63}\/$/.test(v) && !v.includes("..") && !v.includes("//"),
};

// the dev server's meta first, then localStorage on top (a test can name another realm path)
function localOverride() {
  if (!isLocal()) return {};
  const read = raw => { try { const o = JSON.parse(raw || "null"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
  let stored = null;
  try { stored = localStorage.getItem("vero-dev"); } catch {}
  const o = { ...read(document.querySelector('meta[name="vero-dev"]')?.getAttribute("content")), ...read(stored) };
  const out = {};
  for (const [k, ok] of Object.entries(FIELDS)) if (typeof o[k] === "string" && ok(o[k])) out[k] = o[k];
  return out;
}

// the network: a link's net= first (and kept for next time), then the kept pick, then mainnet
function pickNet(dev) {
  let asked = null;
  try { asked = new URLSearchParams(location.search).get("net"); } catch {}
  if (asked && Object.hasOwn(NETWORKS, asked)) {
    if (!dev) try { localStorage.setItem("vero-net", asked); } catch {}
    return asked;
  }
  if (dev) return "test";
  let kept = null;
  try { kept = localStorage.getItem("vero-net"); } catch {}
  return kept && Object.hasOwn(NETWORKS, kept) ? kept : "main";
}

const DEV = localOverride();
const isDev = Object.keys(DEV).length > 0;
export const config = Object.freeze({ ...SHARED, ...NETWORKS[pickNet(isDev)], ...DEV, dev: isDev });

// a realm's page on gnoweb, like https://gno.land/r/nym-veroscore001/oracle
export const gnowebLink = (pkg, sub = "") => `${config.gnoweb}/${pkg.replace(/^gno\.land\//, "")}${sub ? ":" + sub : ""}`;

// the example poll lives on the testnet: its gnoweb page from either network
export const pollLink = () => config.poll ? gnowebLink(config.poll)
  : `${NETWORKS.test.gnoweb}/${NETWORKS.test.poll.replace(/^gno\.land\//, "")}`;

// the same page on another network: a relative link with net= set, which the page loads in full (the network is
// read once, when the page starts)
export function onNetwork(net, href = location.search || "?") {
  const [path, hash = ""] = String(href).split("#");
  const parts = path.replace(/^[^?]*\?/, "").split("&").filter(p => p && !/^net(=|$)/.test(p));
  parts.push(`net=${net}`);
  return `?${parts.join("&")}${hash ? "#" + hash : ""}`;
}

// bech32 for addresses: check a g1 address, and turn the same key's atone1 or cosmos1 address into its g1
// address (one seed gives the same 20 bytes on every Cosmos-style chain).
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk = (chk ^ GEN[i]) >>> 0;
  }
  return chk;
}
const expand = hrp => [...[...hrp].map(c => c.charCodeAt(0) >> 5), 0, ...[...hrp].map(c => c.charCodeAt(0) & 31)];

function convert(data, from, to, pad) {
  let acc = 0, bits = 0; const out = [], max = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v; bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & max); }
  }
  if (pad) { if (bits) out.push((acc << (to - bits)) & max); }
  else if (bits >= from || ((acc << (to - bits)) & max)) return null;
  return out;
}

// a g1 address in the one spelling the realm keeps (its isCanonical): "g1", 38 small bech32 letters and the bech32
// checksum. Cheap, as it runs on every leaf of a snapshot: no arrays, the state after the prefix "g" precomputed.
const VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < 32; i++) VALUE[CHARSET.charCodeAt(i)] = i;
const AFTER_G = polymod([3, 0, 7]);  // expand("g")
export function isG1(s) {
  if (typeof s !== "string" || s.length !== 40 || s[0] !== "g" || s[1] !== "1") return false;
  let chk = AFTER_G;
  for (let i = 2; i < 40; i++) {
    const c = s.charCodeAt(i), v = c < 128 ? VALUE[c] : -1;
    if (v < 0) return false;
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let j = 0; j < 5; j++) if ((top >>> j) & 1) chk = (chk ^ GEN[j]) >>> 0;
  }
  return chk === 1;
}

// {hrp, bytes} or null
export function decode(addr) {
  if (typeof addr !== "string") return null;
  const a = addr.trim();
  if (a !== a.toLowerCase() && a !== a.toUpperCase()) return null;
  const s = a.toLowerCase(), p = s.lastIndexOf("1");
  if (p < 1 || s.length > 90 || !/^[\x21-\x7e]+$/.test(s)) return null;  // bech32: printable ASCII only
  const hrp = s.slice(0, p), data = [...s.slice(p + 1)].map(c => CHARSET.indexOf(c));
  if (data.length < 6 || data.includes(-1) || polymod([...expand(hrp), ...data]) !== 1) return null;
  const bytes = convert(data.slice(0, -6), 5, 8, false);
  return bytes ? { hrp, bytes } : null;
}

export function encode(hrp, bytes) {
  const data = convert(bytes, 8, 5, true);
  const pm = polymod([...expand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const check = Array.from({ length: 6 }, (_, i) => (pm >>> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...check].map(d => CHARSET[d]).join("");
}

// what a typed address means: {g1} for a usable one, {error} in plain words otherwise
export function readAddress(input) {
  const s = (input || "").trim();
  if (!s) return { error: "Paste a g1 address first." };
  const d = decode(s);
  if (!d) {
    if (/^g1/i.test(s)) return { error: "That g1 address has a typo: its checksum does not match." };
    return { error: "That is not an address. A gno.land address starts with g1." };
  }
  if (d.bytes.length !== 20) return { error: "That address is not a wallet address (it is not 20 bytes)." };
  if (d.hrp === "g") return { g1: s.toLowerCase() };
  if (d.hrp === "atone" || d.hrp === "cosmos") return { g1: encode("g", d.bytes), from: d.hrp };
  // the prefix comes from the URL or the clipboard: named back only when it looks like a chain's prefix
  const other = /^[a-z0-9]{1,12}$/.test(d.hrp) ? `A ${d.hrp}1 address` : "That address";
  return { error: `${other} is from another chain. Paste a g1, atone1 or cosmos1 address.` };
}

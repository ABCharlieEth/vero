// Shared page helpers. Strings from the chain, the data files or the URL are only ever set as text nodes or
// single attributes, so none of them can add elements or scripts.

export const $ = (sel, root = document) => root.querySelector(sel);

// el("div", { class: "x", onclick: f, "aria-label": "y" }, child, "text", ...)
export function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k === "props") Object.assign(e, v);
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, String(v));
  }
  add(e, kids);
  return e;
}
function add(e, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(e, k);
    else e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const NS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs, ...kids) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const k of kids) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
// one icon from the sprite in index.html
export function icon(name, cls = "i") {
  const s = svg("svg", { class: cls, "aria-hidden": "true", focusable: "false" });
  s.append(svg("use", { href: `#i-${name}` }));
  return s;
}

// a dynamic size through the CSSOM (the CSP allows no style attribute): a custom property on one element
export function setVar(e, name, value) { e.style.setProperty(name, String(value)); return e; }

export const fmt = n => (n == null || Number.isNaN(+n) ? "?" : Number(n).toLocaleString("en-US"));
export const short = (a, head = 10, tail = 6) => (a && a.length > head + tail + 3 ? `${a.slice(0, head)}...${a.slice(-tail)}` : a || "");
export const shortHash = (h, n = 8) => (h && h.length > 2 * n + 3 ? `${h.slice(0, n)}...${h.slice(-n)}` : h || "");
export const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const touch = () => matchMedia("(pointer: coarse)").matches;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function day(sec) {
  if (!sec) return "";
  return new Date(sec * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
export function ago(sec) {
  if (!sec) return "";
  const s = Math.max(0, Date.now() / 1000 - sec);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const t = el("textarea", { class: "offscreen", "aria-hidden": "true" }); t.value = text;
  document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch {}
  t.remove(); return ok;
}
export function copyBtn(text, what) {
  const b = el("button", { class: "copy", type: "button", "aria-label": `Copy ${what}`, title: `Copy ${what}` }, icon("copy"));
  b.addEventListener("click", async () => {
    const ok = await copyText(text);
    b.replaceChildren(icon(ok ? "check" : "copy"));
    b.classList.toggle("done", ok);
    toast(ok ? `Copied ${what}` : "Could not copy here", ok ? "ok" : "bad");
    setTimeout(() => { b.classList.remove("done"); b.replaceChildren(icon("copy")); }, 1600);
  });
  return b;
}

let toastT = 0;
export function toast(text, kind = "") {
  const t = $("#toast");
  if (!t) return;
  t.className = `toast on ${kind}`; t.textContent = text;
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = "toast"; }, 3600);
}

// a calm "reading" state while data comes
export function loading(text) {
  return el("div", { class: "loading", role: "status" }, el("span", { class: "pulse", "aria-hidden": "true" }), text);
}

// a section heading with an eyebrow line
export function head(id, eyebrow, title, sub) {
  return el("header", { class: "sec-h" },
    eyebrow ? el("p", { class: "eyebrow" }, eyebrow) : null,
    el("h2", { id }, title),
    sub ? el("p", { class: "sec-sub" }, sub) : null);
}

// a status line under an action: role=status, so a screen reader hears the change
export function statusLine() {
  const p = el("p", { class: "status", role: "status", "aria-live": "polite" });
  p.set = (text, kind = "") => {
    p.className = `status${kind ? " " + kind : ""}`;
    p.replaceChildren(...(kind === "busy" ? [el("span", { class: "spin", "aria-hidden": "true" })] : []), text || "");
  };
  return p;
}

// code with a copy button and light coloring of comments, strings and keywords, all as text nodes
export function codeBlock(title, code, lang = "") {
  const pre = el("pre", { tabindex: "0", "aria-label": title });
  const c = el("code");
  for (let line of code.split("\n")) {
    let tail = "";
    if (lang === "go" || lang === "py" || lang === "js" || lang === "sh") {
      const mark = lang === "py" || lang === "sh" ? "#" : "//";
      let inStr = false;
      for (let i = 0; i < line.length; i++) {
        if ((line[i] === '"' || line[i] === "`") && line[i - 1] !== "\\") inStr = !inStr;
        if (!inStr && line.startsWith(mark, i) && (i === 0 || /\s/.test(line[i - 1]))) { tail = line.slice(i); line = line.slice(0, i); break; }
      }
    }
    for (const p of line.split(/("(?:[^"\\]|\\.)*")/)) {
      if (/^".*"$/.test(p)) c.append(el("span", { class: "tk-s" }, p));
      else if (lang === "go" || lang === "js") {
        const words = p.split(/\b(import|func|if|return|panic|package|var|const|for|range|nil|true|false|await|async|function|let)\b/);
        words.forEach((w, i) => c.append(i % 2 ? el("span", { class: "tk-k" }, w) : w));
      } else c.append(p);
    }
    if (tail) c.append(el("span", { class: "tk-c" }, tail));
    c.append("\n");
  }
  if (c.lastChild && c.lastChild.nodeType === 3 && c.lastChild.data === "\n") c.lastChild.remove();
  pre.append(c);
  return el("div", { class: "code" }, el("div", { class: "code-h" }, el("span", null, title), copyBtn(code, title.toLowerCase())), pre);
}

// an empty or error state with an optional button
export function emptyState(eyebrow, title, text, ...actions) {
  return el("div", { class: "wrap empty" }, el("p", { class: "eyebrow" }, eyebrow), el("h1", null, title), el("p", null, text),
    actions.length ? el("div", { class: "row" }, ...actions) : null);
}

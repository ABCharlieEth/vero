// The score as light: 100 ticks, one per point, each lit by the part that earned it, and the parts as layers.
import { el, svg } from "./ui.js";

const WARM = ["t1", "t2", "t3", "t4", "t5"], COLD = ["u1", "u2"];
const SW_WARM = ["k1", "k2", "k3", "k4", "k5"], SW_COLD = ["v1", "v2"];

// parts: [{id, label, points, max}], in formula order; total: the score shown (it may be capped or 0 for an agent)
export function ticks(parts, total, cool, label) {
  const s = svg("svg", { class: "ticks", viewBox: "0 0 100 10", preserveAspectRatio: "none", role: "img", "aria-label": label });
  const cls = cool ? COLD : WARM;
  const lit = [];
  let left = Math.max(0, Math.min(100, total | 0));
  parts.forEach((p, k) => { for (let j = 0; j < p.points && left > 0; j++, left--) lit.push(cls[k % cls.length]); });
  for (let i = 0; i < 100; i++) s.append(svg("rect", { x: i + 0.18, y: 0, width: 0.64, height: 10, rx: 0.2, class: lit[i] ? `on ${lit[i]}` : null }));
  return s;
}

export function layers(parts, cool) {
  const sw = cool ? SW_COLD : SW_WARM;
  return el("ul", { class: "layers" }, parts.map((p, k) => el("li", { class: `layer${p.points ? "" : " zero"}` },
    el("span", { class: `sw ${sw[k % sw.length]}`, "aria-hidden": "true" }),
    el("span", { class: "lbl" }, p.label),
    el("span", { class: "pts" }, String(p.points), el("span", null, ` / ${p.max}`)))));
}

// a bar of each part's share of the most the score can hold (the formula page)
export function capBar(parts, cool, total = 100) {
  const sw = cool ? SW_COLD : SW_WARM;
  const bar = el("div", { class: "cap-bar", role: "img", "aria-label": parts.map(p => `${p.label} up to ${p.max}`).join(", ") });
  parts.forEach((p, k) => {
    const s = el("span", { class: sw[k % sw.length] });
    s.style.setProperty("--w", String((100 * p.max) / Math.max(total, parts.reduce((a, b) => a + b.max, 0))));
    bar.append(s);
  });
  return bar;
}

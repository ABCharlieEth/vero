// The field: every wallet of the snapshot as a point of light around the root at the center, brightest people
// nearest the core (a sunflower spiral sorted by person score), builders in ice. It turns slowly and a few
// points pulse, like facts being proven. Cheap on purpose: the points are drawn once to an offscreen canvas,
// each frame is one rotated copy plus a handful of pulses, at most 30 frames a second, paused when the tab is
// hidden or the field is off screen, and a single still frame under prefers-reduced-motion.
import { reduced } from "./ui.js";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function field(canvas, snap) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const n = snap ? snap.total : 1800;
  // order: highest person score first, so the core is the most costly history to fake
  const order = Array.from({ length: n }, (_, i) => i);
  const score = i => (snap ? snap.person[i] : Math.max(0, 70 - Math.sqrt(i) * 1.6 + ((i * 37) % 23)));
  const built = i => (snap ? snap.contrib[i] > 0 : i % 97 === 0);
  order.sort((a, b) => score(b) - score(a));
  let W = 0, H = 0, dpr = 1, R = 0, cx = 0, cy = 0, sprite = null, pts = null, angle = 0, colors = null;
  let raf = 0, last = 0, visible = true, running = false;
  const pulses = [];

  function readColors() {
    const t = document.documentElement.dataset.theme;
    const light = t ? t === "light" : matchMedia("(prefers-color-scheme: light)").matches;
    return light
      ? { light, warm: [184, 96, 0], cold: [0, 120, 160], dim: [40, 50, 90], core: [255, 170, 60] }
      : { light, warm: [255, 184, 92], cold: [120, 228, 255], dim: [140, 160, 230], core: [255, 214, 150] };
  }

  function layout() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    Object.assign(canvas, { width: Math.round(W * dpr), height: Math.round(H * dpr) });
    const phone = W < 700;
    R = phone ? Math.min(W * 0.62, H * 0.5) : Math.min(H * 0.62, W * 0.36);
    cx = phone ? W * 0.62 : W * 0.7; cy = phone ? H * 0.3 : H * 0.5;
    colors = readColors();
    draw();
  }

  // every point once, to an offscreen canvas the frames then turn
  function draw() {
    const S = Math.ceil(R * 2 * dpr) + 8;
    sprite = document.createElement("canvas");
    sprite.width = sprite.height = S;
    const g = sprite.getContext("2d");
    const c = S / 2, k = (R * dpr) / Math.sqrt(n + 1);
    pts = new Float32Array(n * 3);
    g.globalCompositeOperation = colors.light ? "source-over" : "lighter";
    for (let j = 0; j < n; j++) {
      const i = order[j], s = score(i) / 100, r = k * Math.sqrt(j + 0.5), t = j * GOLDEN;
      const x = c + r * Math.cos(t), y = c + r * Math.sin(t);
      pts[j * 3] = (x - c) / dpr; pts[j * 3 + 1] = (y - c) / dpr; pts[j * 3 + 2] = s;
      const rgb = built(i) ? colors.cold : s > 0.05 ? colors.warm : colors.dim;
      const a = s > 0.05 ? 0.18 + 0.82 * s : 0.16;
      const size = (0.55 + 1.9 * s) * dpr;
      if (s >= 0.5 && !colors.light) {  // the people: a soft halo of their own light
        const h = g.createRadialGradient(x, y, 0, x, y, size * 4);
        h.addColorStop(0, `rgba(${rgb},${0.22 * s})`); h.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = h; g.beginPath(); g.arc(x, y, size * 4, 0, 7); g.fill();
      }
      g.fillStyle = `rgba(${rgb},${a})`;
      g.beginPath(); g.arc(x, y, size, 0, 7); g.fill();
    }
    g.globalCompositeOperation = "source-over";
    frame(performance.now(), true);
  }

  // every ring is a bar: the wallets inside it reach that person score (the spiral is sorted by score, so the
  // first N points, inside radius k*sqrt(N), are exactly the N that pass)
  const rings = !snap ? [] : [75, 50, 25].map(bar => {
    let count = 0;
    for (let i = 0; i < n; i++) if (snap.person[i] >= bar) count++;
    return { bar, count };
  }).filter(r => r.count > 0);
  function drawRings() {
    const k = R / Math.sqrt(n + 1), wide = W >= 700;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    for (const r of rings) {
      const rr = k * Math.sqrt(r.count);
      ctx.setLineDash([2, 5]);
      ctx.strokeStyle = colors.light ? "rgba(140,70,0,.28)" : "rgba(255,190,110,.22)";
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, 7); ctx.stroke();
      if (wide) {
        const a = -Math.PI / 4, x = cx + rr * Math.cos(a), y = cy + rr * Math.sin(a);
        const label = `person ${r.bar}+  ${r.count.toLocaleString("en-US")} wallets`, tw = ctx.measureText(label).width;
        ctx.setLineDash([]);
        ctx.fillStyle = colors.light ? "rgba(238,240,245,.82)" : "rgba(6,7,11,.72)";
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x + 4, y - 19, tw + 12, 18, 5); else ctx.rect(x + 4, y - 19, tw + 12, 18);
        ctx.fill();
        ctx.fillStyle = colors.light ? "rgba(140,70,0,.9)" : "rgba(255,214,160,.85)";
        ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill();
        ctx.fillText(label, x + 10, y - 6);
      }
    }
    ctx.restore();
  }

  function frame(now, force) {
    if (!force && now - last < 33) { raf = requestAnimationFrame(frame); return; }  // at most 30 frames a second
    const dt = last ? Math.min(100, now - last) : 16;
    last = now;
    if (!reduced()) angle += dt * 0.000035;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // the root: a white-hot core
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.32);
    const [cr, cg, cb] = colors.core;
    core.addColorStop(0, `rgba(${cr},${cg},${cb},${colors.light ? 0.35 : 0.5})`); core.addColorStop(0.25, `rgba(${cr},${cg},${cb},${colors.light ? 0.12 : 0.16})`); core.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 0.32, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle);
    ctx.drawImage(sprite, -sprite.width / (2 * dpr), -sprite.height / (2 * dpr), sprite.width / dpr, sprite.height / dpr);
    ctx.restore();
    drawRings();
    if (!reduced()) pulse(now);
    if (running && visible && !document.hidden && !reduced()) raf = requestAnimationFrame(frame);
  }

  // a few points light up and fade, like facts brought on chain
  function pulse(now) {
    if (pulses.length < 7 && Math.random() < 0.09) {
      const j = Math.floor(Math.random() * Math.min(n, 1400));
      if (pts[j * 3 + 2] >= 0.3) pulses.push({ j, t0: now });
    }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    for (let p = pulses.length - 1; p >= 0; p--) {
      const q = pulses[p], age = (now - q.t0) / 1600;
      if (age >= 1) { pulses.splice(p, 1); continue; }
      const x0 = pts[q.j * 3], y0 = pts[q.j * 3 + 1];
      const x = cx + x0 * cos - y0 * sin, y = cy + x0 * sin + y0 * cos;
      const a = Math.sin(age * Math.PI), rr = 2 + 9 * age;
      const [r, g, b] = colors.warm;
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.7 * a})`; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.stroke();
      ctx.fillStyle = `rgba(${colors.light ? "120,60,0" : "255,246,230"},${0.9 * a})`;
      ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
    }
  }

  function start() {
    if (running) return;
    running = true; last = 0;
    if (!reduced()) raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; cancelAnimationFrame(raf); }
  const io = new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible && running) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); } });
  io.observe(canvas);
  const onVis = () => { if (!document.hidden && running) { cancelAnimationFrame(raf); last = 0; raf = requestAnimationFrame(frame); } };
  document.addEventListener("visibilitychange", onVis);
  let rt = 0;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(layout, 150); };
  addEventListener("resize", onResize);
  const theme = new MutationObserver(() => { colors = readColors(); draw(); });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = matchMedia("(prefers-color-scheme: light)");
  const onScheme = () => { colors = readColors(); draw(); };
  mq.addEventListener("change", onScheme);
  layout();
  start();
  return () => {
    stop(); clearTimeout(rt); io.disconnect(); theme.disconnect();
    document.removeEventListener("visibilitychange", onVis);
    removeEventListener("resize", onResize); mq.removeEventListener("change", onScheme);
  };
}

// One wallet's place in the field, drawn once on a small canvas: the snapshot as the same sunflower of light,
// this wallet's point returned (in CSS pixels) so the page can ring it. Null when it is not in the snapshot.
export function miniField(canvas, snap, index) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !snap) return null;
  const r = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
  Object.assign(canvas, { width: Math.round(W * dpr), height: Math.round(H * dpr) });
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const t = document.documentElement.dataset.theme;
  const light = t ? t === "light" : matchMedia("(prefers-color-scheme: light)").matches;
  const warm = light ? "184,96,0" : "255,184,92", cold = light ? "0,120,160" : "120,228,255", dim = light ? "40,50,90" : "140,160,230";
  const n = snap.total, order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => snap.person[b] - snap.person[a]);
  const R = Math.min(W, H) / 2 - 2, cx = W / 2, cy = H / 2, k = R / Math.sqrt(n + 1);
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.4);
  core.addColorStop(0, `rgba(${warm},${light ? 0.28 : 0.35})`); core.addColorStop(1, `rgba(${warm},0)`);
  ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 0.4, 0, 7); ctx.fill();
  let at = null;
  for (let j = 0; j < n; j++) {
    const i = order[j], s = snap.person[i] / 100, rr = k * Math.sqrt(j + 0.5), th = j * GOLDEN;
    const x = cx + rr * Math.cos(th), y = cy + rr * Math.sin(th);
    if (i === index) at = { x, y };
    ctx.fillStyle = `rgba(${snap.contrib[i] > 0 ? cold : s > 0.05 ? warm : dim},${s > 0.05 ? 0.2 + 0.75 * s : 0.16})`;
    ctx.beginPath(); ctx.arc(x, y, 0.45 + 1.1 * s, 0, 7); ctx.fill();
  }
  return at;
}

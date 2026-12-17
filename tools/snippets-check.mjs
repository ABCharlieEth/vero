// The Gno code the builders page shows must compile against the realm in this tree: the page's code blocks are
// cut out of web/js/pages/builders.js, put in a throwaway package beside a copy of realm/oracle, and linted with
// gno (the type check finds a wrong signature, a wrong field or an unused value); the poll example must be the
// poll realm's own code; the page's rebuild.py must print the newest local snapshot's root. Settings: GNO (the gno
// binary), GNOROOT and VERO_DATA. Run: node tools/snippets-check.mjs
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
let GNO = process.env.GNO || "gno", GNOROOT = process.env.GNOROOT || "";

const page = readFileSync(join(repo, "web/js/pages/builders.js"), "utf8");
const REALM = "gno.land/r/nym-veroscore001/oracle";
const blocks = [...page.matchAll(/codeBlock\("Gno", `([\s\S]*?)`, "go"\)/g)].map(m => m[1].replaceAll("${realm}", REALM));
let failures = 0;
const fail = why => { failures += 1; console.log("FAIL", why); };
if (blocks.length !== 3) fail(`expected 3 Gno blocks on the builders page, found ${blocks.length}`);

// the poll example: each function shown is the poll realm's own, word for word
const norm = s => s.replace(/\s+/g, " ").trim();
const poll = norm(readFileSync(join(repo, "realm/poll/poll.gno"), "utf8"));
for (const fn of (blocks[2] || "").split(/\n(?=\/\/ )/)) {
  const body = norm(fn.replace(/^\/\/.*\n/gm, ""));
  if (body && !poll.includes(body)) fail(`the poll example differs from realm/poll/poll.gno: ${body.slice(0, 80)}...`);
}

// the integration snippets: one package that must pass gno lint against the oracle in this tree
const ws = mkdtempSync(join(tmpdir(), "vero-snippets-"));
try {
  writeFileSync(join(ws, "gnowork.toml"), "");
  cpSync(join(repo, "realm/oracle"), join(ws, "oracle"), { recursive: true });
  mkdirSync(join(ws, "snip"));
  writeFileSync(join(ws, "snip/gnomod.toml"), 'module = "gno.land/r/nym-veroscore001/snip"\ngno = "0.9"\n');
  blocks.slice(0, 2).forEach((b, i) => writeFileSync(join(ws, `snip/s${i}.gno`), `package snip\n\n${b}\n`));
  if (!existsSync(GNO) && GNO !== "gno") { console.log(`no gno at ${GNO}: skipped the compile`); }
  else {
    const r = spawnSync(GNO, ["lint", "."], { cwd: join(ws, "snip"), encoding: "utf8", env: { ...process.env, GNOROOT } });
    if (r.error) console.log(`gno did not run (${r.error.code}): skipped the compile`);
    else if (r.status !== 0) fail(`the builders page's Gno does not compile:\n${(r.stdout + r.stderr).trim()}`);
    else console.log("the builders page's Gno compiles against realm/oracle");
  }
} finally { rmSync(ws, { recursive: true, force: true }); }
// the Python rebuild script, as the page prints it, gives the newest local snapshot's root from its leaves.txt
const py = /codeBlock\("rebuild\.py", (`[\s\S]*?`), "py"\)/.exec(page);
if (!py) fail("no rebuild.py block on the builders page");
else {
  const code = new Function(`return ${py[1]};`)();  // the template literal as the page renders it (no ${} in it)
  let roots = (process.env.VERO_DATA || "data").split(":");
  const snap = roots.filter(existsSync).flatMap(d => readdirSync(d).filter(h => /^\d+$/.test(h)).map(h => join(d, h)))
    .filter(d => existsSync(join(d, "leaves.txt")) && existsSync(join(d, "snapshot.json"))).sort((a, b) => +b.split("/").pop() - +a.split("/").pop())[0];
  if (!snap) console.log("no local snapshot: skipped rebuild.py");
  else {
    const dir = mkdtempSync(join(tmpdir(), "vero-rebuild-"));
    try {
      writeFileSync(join(dir, "rebuild.py"), code);
      const r = spawnSync("python3", ["-I", join(dir, "rebuild.py"), join(snap, "leaves.txt")], { encoding: "utf8" });
      const meta = JSON.parse(readFileSync(join(snap, "snapshot.json"), "utf8"));
      if (r.stdout.trim() !== `${meta.total} leaves, root ${meta.root}`) fail(`rebuild.py printed "${(r.stdout + r.stderr).trim().slice(0, 200)}", not the root of ${snap}`);
      else console.log(`rebuild.py gives the root of snapshot ${meta.height}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
console.log(failures ? `${failures} snippet checks failed` : "snippet checks passed");
process.exitCode = failures ? 1 : 0;

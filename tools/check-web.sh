#!/usr/bin/env bash
# Checks for the website before a commit: every module parses; index.html keeps its strict CSP (no inline script or
# style, scripts, styles and reads from 'self' and the public RPC only) and relative paths; no page code writes
# markup from strings; the site names no host but its own chain, gnoweb and repository; the browser's formula
# matches scorer/score.py and its Merkle tree scorer/merkle.py; the builders page's Gno compiles.
set -euo pipefail
cd "$(dirname "$0")/.."

for f in web/js/*.js web/js/pages/*.js; do
	node --input-type=module --check < "$f" || { echo "syntax error in $f" >&2; exit 1; }
done
for f in tools/*.mjs; do node --check "$f"; done

csp=$(grep -o '<meta http-equiv="Content-Security-Policy" content="[^"]*"' web/index.html || true)
want="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' https://rpc.gno.land https://rpc.onyx.testnets.gno.land; manifest-src 'self'; base-uri 'none'; form-action 'none'"
if [ "$csp" != "<meta http-equiv=\"Content-Security-Policy\" content=\"$want\"" ]; then
	echo "CSP: index.html must carry exactly: $want" >&2
	exit 1
fi
if grep -n 'style=' web/index.html || grep -nE '<script>|<script [^>]*>[^<]' web/index.html || grep -n '<style' web/index.html \
	|| grep -nE ' on[a-z]+="' web/index.html; then
	echo "CSP: no inline script, style element, style attribute or event attribute in index.html" >&2
	exit 1
fi
# every path relative: the site lives under a folder on its public host
if grep -nE '(href|src)="/' web/index.html; then
	echo "paths in index.html must be relative" >&2
	exit 1
fi
# chain and user strings never become markup
if grep -nE 'innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function' web/js/*.js web/js/pages/*.js; then
	echo "no markup from strings and no eval in the site's code" >&2
	exit 1
fi
# the only hosts the site names: its two chains' RPCs and gnoweb, its own public address and its repository
hosts=$(grep -ohE 'https?://[a-zA-Z0-9.-]+' web/index.html web/js/*.js web/js/pages/*.js web/css/*.css | sort -u |
	grep -vxE 'https://rpc\.gno\.land|https://gno\.land|https://rpc\.onyx\.testnets\.gno\.land|https://onyx\.testnets\.gno\.land|https://abcharlieeth\.github\.io|https://github\.com|http://www\.w3\.org|http://127\.0\.0\.1|http://localhost' || true)
if [ -n "$hosts" ]; then
	echo "the site names other hosts: $hosts" >&2
	exit 1
fi
# the browser's formula against score.py, its Merkle tree against scorer/merkle.py, its readers of outside data
node tools/formula-check.mjs
node tools/reader-check.mjs
node tools/merkle-check.mjs
# the builders page's Gno compiles against realm/oracle, and its poll example is realm/poll's own code
node tools/snippets-check.mjs
echo "web checks passed"

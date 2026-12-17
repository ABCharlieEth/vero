#!/usr/bin/env bash
# Every check before a commit: the scorer's tests, the realm fixture is current, gno lint
# and gno test of every realm package with the toolchain both chains run (v1.9.0), and the
# website's checks (tools/check-web.sh).
set -euo pipefail
cd "$(dirname "$0")"

GNO=${GNO:-gno}  # gno v1.9.0, with GNOROOT at the matching gno tree

python3 -I -m unittest discover -s scorer
if ! python3 -I scorer/fixture.py | diff -u realm/oracle/fixture_test.gno -; then
	echo "fixture is stale: python3 scorer/fixture.py > realm/oracle/fixture_test.gno" >&2
	exit 1
fi

# realm/gnowork.toml makes realm/ one workspace, so an example realm imports the oracle
# from this tree. Each package is linted and tested on its own.
for dir in realm/*/; do
	[ -f "${dir}gnomod.toml" ] || continue
	echo "gno lint and test: ${dir%/}"
	(cd "$dir" && "$GNO" lint . && "$GNO" test .)
done

bash tools/check-web.sh
echo "all checks passed"

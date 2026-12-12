#!/usr/bin/env bash
# Builds dist/pr-sidebar-v<version>.zip with only the files Chrome needs.
# Used by .github/workflows/pack.yml; also runnable locally.
# stdout is only key=value lines (GitHub step outputs); logs go to stderr.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./manifest.json').version")
OUT="dist/pr-sidebar-v${VERSION}.zip"
FILES=(manifest.json background.js github.js github-session.js github-page.js offscreen.html offscreen.js tab-group.js
       ui.css ui.js sidepanel.html sidepanel.css sidepanel.js options.html options.css options.js
       icons/*.png icons/icon.svg icons/icon-small.svg icons/ui.svg icons/tabler-license.txt)

# package.json declares these scripts as ES modules.
for f in *.js; do node --check "$f"; done

# Every file the manifest and pages point at must be in the package.
node -e '
const fs = require("fs");
const m = require("./manifest.json");
const refs = new Set([
  m.background.service_worker, m.side_panel.default_path, m.options_page,
  ...Object.values(m.icons), ...Object.values(m.action.default_icon || {}),
]);
for (const page of ["sidepanel.html", "options.html", "offscreen.html"]) {
  for (const [, ref] of fs.readFileSync(page, "utf8").matchAll(/(?:src|href)="([^"#:]+)(?:#[^"]*)?"/g)) refs.add(ref);
}
const files = new Set(process.argv.slice(1));
const missing = [...refs].filter((f) => !fs.existsSync(f) || !files.has(f));
if (missing.length) { console.error("Missing files:", missing.join(", ")); process.exit(1); }
console.error(`Manifest OK: ${refs.size} referenced files present`);
' "${FILES[@]}"

npm test >&2

mkdir -p dist
zip -q -X - "${FILES[@]}" > "$OUT"
echo "version=${VERSION}"
echo "zip=${OUT}"

#!/usr/bin/env bash
set -euo pipefail

# Reproducible font subsetting for Plankan.
# Uses pyftsubset (fonttools + brotli) from /tmp/fonttools-venv, $PYFTSUBSET, or uvx.
#
# Arimo TTF (PDF + Canvas map/sheet typography):
#   U+0020-007E  Basic Latin (ASCII printable)
#   U+00A0-00FF  Latin-1 Supplement (NBSP, åäöÅÄÖ, °, ±, ², ³, «», ·, etc.)
#   U+0100-017F  Latin Extended-A (samiska š ŋ đ ŧ ž, finska, polska, tjeckiska namn)
#   U+2010-2026  General Punctuation (hyphens, –, —, quotes, •, …)
#   U+2080-2089  Subscript digits (₀–₉)
#   U+2190-2193  Arrows (← ↑ → ↓)
#   U+2212       Minus sign (−)
#   U+2264-2265  Less-than or equal to, Greater-than or equal to (≤, ≥)
#
# UI WOFF2 (Newsreader 600, Public Sans 400/600/700, IBM Plex Mono 400):
#   Same ranges as Arimo plus:
#   U+2318       Place of interest / Command key (⌘)
#   U+2713       Check mark (✓)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -n "${PYFTSUBSET:-}" ]]; then
  RUN_PYFTSUBSET=("$PYFTSUBSET")
elif [[ -x "/tmp/fonttools-venv/bin/pyftsubset" ]]; then
  RUN_PYFTSUBSET=("/tmp/fonttools-venv/bin/pyftsubset")
elif command -v pyftsubset >/dev/null 2>&1; then
  RUN_PYFTSUBSET=("pyftsubset")
elif command -v uvx >/dev/null 2>&1; then
  RUN_PYFTSUBSET=("uvx" "--from" "fonttools" "--with" "brotli" "pyftsubset")
else
  echo "Error: pyftsubset not found. Install fonttools + brotli in /tmp/fonttools-venv or install uvx." >&2
  exit 1
fi

ARIMO_UNICODES="U+0020-007E,U+00A0-00FF,U+0100-017F,U+2010-2026,U+2080-2089,U+2190-2193,U+2212,U+2264-2265"
UI_UNICODES="${ARIMO_UNICODES},U+2318,U+2713"

# The originals in scripts/vendor/arimo are never changed, so glyph ranges
# can be widened later. Subsets go to scripts/vendor/arimo/subset/, which
# compress-assets.mjs packs into src/assets/fonts/.
ARIMO_DIR="$ROOT_DIR/scripts/vendor/arimo"
ARIMO_OUT_DIR="$ARIMO_DIR/subset"
mkdir -p "$ARIMO_OUT_DIR"
for variant in Regular Bold Italic; do
  src="$ARIMO_DIR/Arimo-${variant}.ttf"
  dest="$ARIMO_OUT_DIR/Arimo-${variant}.ttf"
  "${RUN_PYFTSUBSET[@]}" "$src" \
    --output-file="$dest" \
    --unicodes="$ARIMO_UNICODES" \
    --layout-features='*' \
    --glyph-names \
    --symbol-cmap \
    --legacy-cmap \
    --notdef-glyph \
    --notdef-outline \
    --recommended-glyphs
  echo "Subsetted Arimo-${variant}.ttf: $(wc -c < "$dest" | tr -d ' ') B"
done

UI_OUT_DIR="$ROOT_DIR/src/assets/fonts/ui"
mkdir -p "$UI_OUT_DIR"

subset_ui() {
  local src_rel="$1"
  local filename
  filename="$(basename "$src_rel")"
  local src="$ROOT_DIR/node_modules/$src_rel"
  local dest="$UI_OUT_DIR/$filename"
  "${RUN_PYFTSUBSET[@]}" "$src" \
    --output-file="$dest" \
    --unicodes="$UI_UNICODES" \
    --flavor=woff2
  echo "Subsetted $filename: $(wc -c < "$dest" | tr -d ' ') B"
}

subset_ui "@fontsource/newsreader/files/newsreader-latin-600-normal.woff2"
subset_ui "@fontsource/public-sans/files/public-sans-latin-400-normal.woff2"
subset_ui "@fontsource/public-sans/files/public-sans-latin-600-normal.woff2"
subset_ui "@fontsource/public-sans/files/public-sans-latin-700-normal.woff2"
subset_ui "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2"

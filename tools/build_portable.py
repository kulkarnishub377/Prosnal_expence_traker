#!/usr/bin/env python3
"""
Builds a single self-contained offline HTML file (`dist/personal-ledger-portable.html`)
by inlining CSS, JS, and SVG assets from `index.html`.
Zero third-party dependencies required.

Usage:
    python tools/build_portable.py
"""

import base64
import os
import re

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_DIR = os.path.join(ROOT_DIR, "dist")
OUT_FILE = os.path.join(DIST_DIR, "personal-ledger-portable.html")


def read_text(rel_path: str) -> str:
    path = os.path.join(ROOT_DIR, rel_path.lstrip("./").replace("/", os.sep))
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def svg_data_uri(rel_path: str) -> str:
    raw = read_text(rel_path).encode("utf-8")
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/svg+xml;base64,{b64}"


def font_data_uri(rel_path: str) -> str:
    path = os.path.join(ROOT_DIR, rel_path.lstrip("./").replace("/", os.sep))
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f"data:font/woff2;base64,{b64}"


def build() -> None:
    html = read_text("index.html")

    # Font preloads point at files that are inlined below
    html = re.sub(r'\s*<link rel="preload"[^>]*>', "", html)

    # Inline SVG icons so portable bundle has zero external references
    icon_uri = svg_data_uri("assets/icon.svg")
    html = html.replace("./assets/icon.svg", icon_uri)

    # Remove manifest link in single-file portable HTML
    html = re.sub(r'\s*<link rel="manifest"[^>]*>\s*', "\n", html)

    # Inline CSS stylesheets
    def replace_css(match):
        href = match.group(1)
        css_content = read_text(href)
        css_content = re.sub(
            r'url\("\.\./(assets/fonts/[^"]+)"\)',
            lambda m: 'url("' + font_data_uri(m.group(1)) + '")',
            css_content,
        )
        return f"<style>\n/* {href} */\n{css_content}\n</style>"

    html = re.sub(
        r'<link\s+rel="stylesheet"\s+href="(\./css/[^"]+)"\s*>',
        replace_css,
        html,
    )

    # Inline JS scripts (remove defer since inlined at end of body in exact order)
    def replace_js(match):
        src = match.group(1)
        js_content = read_text(src)
        # Escape </script> defensively if ever present in strings
        js_content = js_content.replace("</script>", "<\\/script>")
        return f"<script>\n/* {src} */\n{js_content}\n</script>"

    html = re.sub(
        r'<script\s+defer\s+src="(\./js/[^"]+)"\s*></script>',
        replace_js,
        html,
    )

    os.makedirs(DIST_DIR, exist_ok=True)
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        f.write(html)

    size_kb = os.path.getsize(OUT_FILE) / 1024
    print(f"Built portable offline bundle: {OUT_FILE} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    build()

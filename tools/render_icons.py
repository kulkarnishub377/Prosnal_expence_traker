#!/usr/bin/env python3
"""
Render the installable PNG icon set from assets/icon.svg.

Why: installed apps need raster icons. Chrome/Android want 192 + 512 (plus a
"maskable" one that fills the whole square so the launcher can crop it into a
circle/squircle), and iPhone needs an opaque 180x180 apple-touch-icon.

How: opens the SVG in headless Chrome/Edge at 1024px, then downsamples with
Pillow for smooth edges.

Usage:
    python tools/render_icons.py
Requires: Pillow (pip install pillow) and Chrome or Edge installed.
Override the browser with the CHROME_PATH environment variable.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    sys.exit("Pillow is required:  pip install pillow")

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SOURCE_SVG = ASSETS / "icon.svg"
RENDER_PX = 1024

BROWSER_CANDIDATES = [
    os.environ.get("CHROME_PATH", ""),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]


def find_browser() -> str:
    for candidate in BROWSER_CANDIDATES:
        if candidate and Path(candidate).exists():
            return candidate
    for name in ("google-chrome", "chromium", "chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    sys.exit("No Chrome/Edge found. Set CHROME_PATH to the browser executable.")


def full_bleed_svg(svg: str, glyph_scale: float) -> str:
    """Square background with no rounded corners, glyph kept inside the safe zone.

    Maskable icons are cropped by the launcher (circle, squircle, ...), so the
    background must fill the whole canvas and the artwork must sit inside the
    central ~80%. The glyph is scaled slightly toward the centre to be safe.
    """
    bg = '<rect width="512" height="512" rx="120" fill="url(#bg)"/>'
    if bg not in svg:
        sys.exit("icon.svg changed shape; update full_bleed_svg() in render_icons.py")
    head, tail = svg.split(bg, 1)
    body, closing = tail.rsplit("</svg>", 1)
    s = glyph_scale
    t = 256 * (1 - s)
    return (
        head
        + '<rect width="512" height="512" fill="url(#bg)"/>'
        + f'<g transform="translate({t:.2f} {t:.2f}) scale({s})">{body}</g>'
        + "</svg>"
    )


def rasterize(browser: str, svg_text: str, out_png: Path, transparent: bool) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        svg_file = tmp_path / "icon.svg"
        svg_file.write_text(svg_text, encoding="utf-8")
        html_file = tmp_path / "page.html"
        html_file.write_text(
            "<!doctype html><meta charset=utf-8>"
            "<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}"
            f"img{{display:block;width:{RENDER_PX}px;height:{RENDER_PX}px}}</style>"
            f'<img src="{svg_file.as_uri()}">',
            encoding="utf-8",
        )
        shot = tmp_path / "shot.png"
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            f"--user-data-dir={tmp_path / 'profile'}",
            f"--window-size={RENDER_PX},{RENDER_PX}",
            f"--screenshot={shot}",
        ]
        if transparent:
            cmd.append("--default-background-color=00000000")
        cmd.append(html_file.as_uri())
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
        if not shot.exists():
            sys.exit(f"Browser did not produce a screenshot for {out_png.name}")
        img = Image.open(shot).convert("RGBA")
        if img.size != (RENDER_PX, RENDER_PX):
            img = img.crop((0, 0, RENDER_PX, RENDER_PX))
        img.save(out_png)


def save_sized(master: Path, size: int, out: Path, flatten: bool = False) -> None:
    img = Image.open(master).convert("RGBA")
    img = img.resize((size, size), Image.LANCZOS)
    if flatten:  # iOS fills transparency with black, so ship an opaque image
        flat = Image.new("RGB", img.size, (255, 255, 255))
        flat.paste(img, mask=img.split()[3])
        flat.save(out, optimize=True)
    else:
        img.save(out, optimize=True)
    print(f"  {out.relative_to(ROOT)}  {size}x{size}  {out.stat().st_size // 1024 or 1} KB")


def main() -> None:
    if not SOURCE_SVG.exists():
        sys.exit(f"Missing {SOURCE_SVG}")
    browser = find_browser()
    svg = SOURCE_SVG.read_text(encoding="utf-8")
    print(f"Rendering from {SOURCE_SVG.relative_to(ROOT)} using {Path(browser).name}")

    with tempfile.TemporaryDirectory() as tmp:
        rounded_master = Path(tmp) / "rounded.png"
        bleed_master = Path(tmp) / "bleed.png"
        rasterize(browser, svg, rounded_master, transparent=True)
        rasterize(browser, full_bleed_svg(svg, glyph_scale=0.9), bleed_master, transparent=False)

        # purpose "any": the rounded artwork as designed
        save_sized(rounded_master, 192, ASSETS / "icon-192.png")
        save_sized(rounded_master, 512, ASSETS / "icon-512.png")
        save_sized(rounded_master, 32, ASSETS / "favicon-32.png")
        # purpose "maskable": full-bleed, safe-zone artwork
        save_sized(bleed_master, 512, ASSETS / "icon-maskable-512.png")
        # iPhone home screen: opaque, full-bleed (iOS applies its own rounding)
        save_sized(bleed_master, 180, ASSETS / "apple-touch-icon.png", flatten=True)
    print("Done.")


if __name__ == "__main__":
    main()

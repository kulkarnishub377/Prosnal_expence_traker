#!/usr/bin/env python3
"""
OBSOLETE: this draws the old "L" logo and would overwrite the current icons.
Use tools/render_icons.py instead (it renders assets/icon.svg).

Optional pure-Python PNG icon synthesizer (zero third-party libraries).
Generates crisp flat icon-192.png and icon-512.png in assets/ matching assets/icon.svg
if raster PNGs are desired for older iOS/Android webviews.

Usage:
    python tools/generate_icons.py
"""

import os
import struct
import zlib

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_DIR = os.path.join(ROOT_DIR, "assets")


def write_png(path: str, width: int, height: int, rgba_bytes: bytearray) -> None:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    png_data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", idat)
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png_data)


def render_icon(size: int) -> bytearray:
    buf = bytearray(size * size * 4)

    def fill_rect(rx: float, ry: float, rw: float, rh: float, rgb: tuple) -> None:
        x0 = max(0, int(round(rx * size / 512.0)))
        y0 = max(0, int(round(ry * size / 512.0)))
        x1 = min(size, int(round((rx + rw) * size / 512.0)))
        y1 = min(size, int(round((ry + rh) * size / 512.0)))
        r, g, b = rgb
        for py in range(y0, y1):
            row_off = py * size * 4
            for px in range(x0, x1):
                off = row_off + px * 4
                buf[off] = r
                buf[off + 1] = g
                buf[off + 2] = b
                buf[off + 3] = 255

    forest = (20, 83, 59)       # #14533B
    paper = (244, 244, 240)     # #F4F4F0
    charcoal = (30, 32, 30)     # #1E201E
    slate = (82, 84, 80)        # #525450
    border = (196, 196, 188)    # #C4C4BC
    soft_green = (231, 242, 236)# #E7F2EC

    fill_rect(0, 0, 512, 512, forest)
    fill_rect(88, 88, 336, 336, paper)
    fill_rect(88, 88, 76, 336, charcoal)
    fill_rect(200, 148, 180, 24, forest)
    fill_rect(200, 204, 136, 18, slate)
    fill_rect(200, 246, 180, 18, border)
    fill_rect(200, 288, 152, 18, border)
    fill_rect(200, 340, 180, 34, soft_green)
    fill_rect(212, 351, 96, 12, forest)
    for y in (152, 246, 340):
        fill_rect(116, y, 20, 20, paper)

    return buf


def main() -> None:
    os.makedirs(ASSETS_DIR, exist_ok=True)
    for sz in (192, 512):
        out_path = os.path.join(ASSETS_DIR, f"icon-{sz}.png")
        write_png(out_path, sz, sz, render_icon(sz))
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()

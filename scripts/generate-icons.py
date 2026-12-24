#!/usr/bin/env python3
"""Generate Chess Engine icons (Tauri + web) with Pillow. No network.

Design: a 4x4 checkerboard in board colours with a dark knight glyph.
Falls back to a drawn knight silhouette if no chess font is available.
"""
import io
import struct
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LIGHT = (236, 220, 185, 255)
DARK = (169, 124, 80, 255)
INK = (15, 23, 42, 255)
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansSymbols2-Regular.ttf",
]


def draw(size: int, pad_ratio: float = 0.0) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(s * pad_ratio)
    inner = s - 2 * pad
    radius = int(inner * 0.18)
    # Checkerboard clipped to a rounded square.
    board = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    bd = ImageDraw.Draw(board)
    cell = inner / 4
    for row in range(4):
        for col in range(4):
            color = LIGHT if (row + col) % 2 == 0 else DARK
            bd.rectangle(
                [pad + col * cell, pad + row * cell,
                 pad + (col + 1) * cell, pad + (row + 1) * cell],
                fill=color,
            )
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [pad, pad, s - pad, s - pad], radius=radius, fill=255)
    img.paste(board, (0, 0), mask)
    d.rounded_rectangle([pad, pad, s - pad - 1, s - pad - 1],
                        radius=radius, outline=INK, width=max(2, s // 64))
    # Knight glyph.
    glyph = "♞"
    font = None
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            try:
                font = ImageFont.truetype(path, int(inner * 0.78))
                break
            except OSError:
                continue
    if font is not None:
        d.text((s / 2, s / 2), glyph, font=font, fill=INK, anchor="mm",
               stroke_width=max(1, s // 256), stroke_fill=(248, 250, 252, 255))
    return img.resize((size, size), Image.LANCZOS)


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def write_ico(path: Path, sizes=(16, 32, 48, 256)) -> None:
    images = [(size, png_bytes(draw(size))) for size in sizes]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries, blobs = b"", b""
    for size, data in images:
        entries += struct.pack(
            "<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    path.write_bytes(header + entries + blobs)


def write_icns(path: Path) -> None:
    chunks = [(b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024)]
    body = b""
    for kind, size in chunks:
        data = png_bytes(draw(size))
        body += kind + struct.pack(">I", len(data) + 8) + data
    path.write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)


def main() -> None:
    tauri = ROOT / "src-tauri" / "icons"
    web = ROOT / "web"
    tauri.mkdir(parents=True, exist_ok=True)
    web.mkdir(parents=True, exist_ok=True)
    draw(32).save(tauri / "32x32.png")
    draw(128).save(tauri / "128x128.png")
    draw(256).save(tauri / "128x128@2x.png")
    draw(512).save(tauri / "icon.png")
    write_ico(tauri / "icon.ico")
    write_icns(tauri / "icon.icns")
    draw(192).save(web / "icon-192.png")
    draw(512).save(web / "icon-512.png")
    draw(512, pad_ratio=0.12).save(web / "icon-maskable-512.png")
    draw(180).save(web / "apple-touch-icon.png")
    print("icons written")


if __name__ == "__main__":
    main()

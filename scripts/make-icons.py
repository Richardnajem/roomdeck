"""Draw the RoomDeck PWA icons (pure black, three muted bars for PC, TV and receiver)."""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

COLORS = [(210, 160, 74), (58, 158, 166), (154, 130, 216)]


def make(size: int, maskable: bool = False) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, s, s], fill=(0, 0, 0, 255))
        scale_motif = 0.66
    else:
        r = int(s * 0.22)
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=(4, 4, 5, 255), outline=(34, 34, 40, 255), width=max(2, int(s * 0.008)))
        scale_motif = 0.80

    # Three stacked pills: width varies to suggest three different devices.
    bar_h = 0.150
    gap = 0.075
    total = 3 * bar_h + 2 * gap
    top = 0.5 - total / 2
    widths = [0.56, 0.66, 0.48]
    for i, (w, color) in enumerate(zip(widths, COLORS)):
        bw = w * scale_motif
        bh = bar_h * scale_motif
        y0 = (top + i * (bar_h + gap)) * s + (s - (total * s * scale_motif)) / 2 - (0.5 - 0.5 * scale_motif) * s * 0.0
        # Center the scaled group vertically.
        group_h = total * s * scale_motif
        y0 = (s - group_h) / 2 + i * (bar_h + gap) * s * scale_motif
        x0 = (s - bw * s) / 2
        x1 = x0 + bw * s
        y1 = y0 + bh * s
        radius = (y1 - y0) / 2
        d.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=color + (255,))
        # Dark "button" dot near the left end of each pill.
        dot_r = (y1 - y0) * 0.22
        dx = x0 + radius * 1.05
        dy = (y0 + y1) / 2
        d.ellipse([dx - dot_r, dy - dot_r, dx + dot_r, dy + dot_r], fill=(4, 4, 5, 255))
        # Small dark line on the right end to echo a remote label.
        line_x0 = x1 - radius * 1.7
        line_x1 = x1 - radius * 0.95
        line_h = (y1 - y0) * 0.10
        d.rounded_rectangle([line_x0, dy - line_h, line_x1, dy + line_h], radius=line_h, fill=(4, 4, 5, 150))
    return img.resize((size, size), Image.LANCZOS)


for size, maskable, name in [(192, False, "icon-192.png"), (512, False, "icon-512.png"), (512, True, "icon-maskable-512.png"), (180, False, "apple-touch-icon.png")]:
    make(size, maskable).save(OUT / name)
    print("wrote", OUT / name)

(OUT / "favicon.svg").write_text("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="#040405"/>
  <rect x="17" y="15" width="30" height="8" rx="4" fill="#d2a04a"/>
  <circle cx="22" cy="19" r="2" fill="#040405"/>
  <rect x="12" y="28" width="40" height="8" rx="4" fill="#3a9ea6"/>
  <circle cx="18" cy="32" r="2" fill="#040405"/>
  <rect x="20" y="41" width="24" height="8" rx="4" fill="#9a82d8"/>
  <circle cx="25" cy="45" r="2" fill="#040405"/>
</svg>
""", encoding="utf-8")
print("wrote", OUT / "favicon.svg")

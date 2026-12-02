"""Draw the Metin Zamanlayıcı icon (PNG + multi-size ICO) with the stdlib only."""
import struct
import zlib
from pathlib import Path

BG = (18, 15, 12, 255)
GOLD = (212, 167, 74, 255)
GOLD2 = (243, 212, 138, 255)
INK = (28, 24, 20, 255)
DOTS = (
    (90, 184, 255, 255),
    (255, 107, 107, 255),
    (95, 211, 138, 255),
    (192, 140, 255, 255),
)


def blend(dst, src, cover):
    sr, sg, sb, sa = src
    dr, dg, db, da = dst
    a = sa / 255 * cover
    if a <= 0:
        return dst
    out_a = a + da / 255 * (1 - a)
    if out_a <= 0:
        return (0, 0, 0, 0)

    def ch(s, d):
        return round((s * a + d * (da / 255) * (1 - a)) / out_a)

    return (ch(sr, dr), ch(sg, dg), ch(sb, db), round(out_a * 255))


def draw(size):
    px = [[BG for _ in range(size)] for _ in range(size)]
    cx = cy = (size - 1) / 2
    radius = size * 0.46
    ring_outer = size * 0.34
    ring_inner = size * 0.285
    face = size * 0.275
    samples = 4

    def coverage(fn):
        hit = 0
        for sy in range(samples):
            for sx in range(samples):
                x = (ix + (sx + 0.5) / samples) - cx
                y = (iy + (sy + 0.5) / samples) - cy
                if fn(x, y):
                    hit += 1
        return hit / (samples * samples)

    for iy in range(size):
        row = px[iy]
        for ix in range(size):
            x0 = ix - cx
            y0 = iy - cy
            # rounded plate
            cover = coverage(lambda x, y: max(abs(x), abs(y)) <= radius and (abs(x) <= radius - size * 0.08 or abs(y) <= radius - size * 0.08 or (abs(x) - (radius - size * 0.08)) ** 2 + (abs(y) - (radius - size * 0.08)) ** 2 <= (size * 0.08) ** 2))
            if cover:
                row[ix] = blend(row[ix], INK, cover)
            # gold rim of the plate
            rim = coverage(lambda x, y: (max(abs(x), abs(y)) <= radius) and (max(abs(x), abs(y)) >= radius - max(2.0, size * 0.018)) and (abs(x) <= radius - size * 0.08 or abs(y) <= radius - size * 0.08 or (abs(x) - (radius - size * 0.08)) ** 2 + (abs(y) - (radius - size * 0.08)) ** 2 <= (size * 0.08) ** 2))
            if rim:
                row[ix] = blend(row[ix], GOLD, rim)
            ring = coverage(lambda x, y: ring_inner ** 2 <= x * x + y * y <= ring_outer ** 2)
            if ring:
                row[ix] = blend(row[ix], GOLD, ring)
            face_c = coverage(lambda x, y: x * x + y * y <= face ** 2)
            if face_c:
                row[ix] = blend(row[ix], (12, 10, 8, 255), face_c)
            # hour hand (up) and minute hand (about +50 degrees, game-timer feel)
            hand = coverage(lambda x, y: (abs(x) <= size * 0.018 and -size * 0.16 <= y <= size * 0.02) or (abs(x * 0.64 + y * 0.77) <= size * 0.016 and 0 <= (x * 0.77 - y * 0.64) <= size * 0.2))
            if hand:
                row[ix] = blend(row[ix], GOLD2, hand)
            hub = coverage(lambda x, y: x * x + y * y <= (size * 0.035) ** 2)
            if hub:
                row[ix] = blend(row[ix], GOLD2, hub)
            # four channel dots under the face
            for i, color in enumerate(DOTS):
                ox = (i - 1.5) * size * 0.075
                oy = size * 0.2
                dot = coverage(lambda x, y, ox=ox, oy=oy: (x - ox) ** 2 + (y - oy) ** 2 <= (size * 0.022) ** 2)
                if dot:
                    row[ix] = blend(row[ix], color, dot)
            # diamond, same mark the site uses under the title
            dia = coverage(lambda x, y: abs(x) + abs(y + size * 0.39) <= size * 0.035)
            if dia:
                row[ix] = blend(row[ix], GOLD, dia)
    return px


def png_bytes(size, pixels):
    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for r, g, b, a in row:
            raw.extend((r, g, b, a))
    comp = zlib.compress(bytes(raw), 9)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', comp) + chunk(b'IEND', b'')


def ico_bytes(images):
    count = len(images)
    header = struct.pack('<HHH', 0, 1, count)
    entries = b''
    payload = b''
    offset = 6 + 16 * count
    for size, png in images:
        dim = 0 if size >= 256 else size
        entries += struct.pack('<BBBBHHII', dim, dim, 0, 0, 1, 32, len(png), offset)
        payload += png
        offset += len(png)
    return header + entries + payload


def main():
    root = Path(__file__).resolve().parents[1] / 'assets'
    root.mkdir(parents=True, exist_ok=True)
    images = []
    for size in (256, 48, 32, 16):
        png = png_bytes(size, draw(size))
        images.append((size, png))
        if size == 256:
            (root / 'icon.png').write_bytes(png)
    (root / 'icon.ico').write_bytes(ico_bytes(images))
    print('wrote', root / 'icon.png', 'and', root / 'icon.ico')


if __name__ == '__main__':
    main()

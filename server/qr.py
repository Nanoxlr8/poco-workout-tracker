"""Small QR encoder: byte mode, error correction L, versions 1-5 (up to 106 bytes)."""

# version: (data codewords, error-correction codewords, alignment pattern centre)
_VERSIONS = {1: (19, 7, None), 2: (34, 10, 18), 3: (55, 15, 22), 4: (80, 20, 26), 5: (108, 26, 30)}
MAX_BYTES = 106

_MASKS = [
    lambda r, c: (r + c) % 2 == 0,
    lambda r, c: r % 2 == 0,
    lambda r, c: c % 3 == 0,
    lambda r, c: (r + c) % 3 == 0,
    lambda r, c: (r // 2 + c // 3) % 2 == 0,
    lambda r, c: r * c % 2 + r * c % 3 == 0,
    lambda r, c: (r * c % 2 + r * c % 3) % 2 == 0,
    lambda r, c: ((r + c) % 2 + r * c % 3) % 2 == 0,
]


def _multiply(a, b):
    """Product in GF(256) with the QR polynomial."""
    out = 0
    while b:
        if b & 1:
            out ^= a
        a = a << 1 ^ (0x11D if a & 0x80 else 0)
        b >>= 1
    return out


def _error_correction(data, count):
    generator, root = [1], 1
    for _ in range(count):
        shifted = generator + [0]
        for i, value in enumerate(generator):
            shifted[i + 1] ^= _multiply(value, root)
        generator, root = shifted, _multiply(root, 2)
    remainder = list(data) + [0] * count
    for i in range(len(data)):
        factor = remainder[i]
        for j, value in enumerate(generator):
            remainder[i + j] ^= _multiply(value, factor)
    return remainder[-count:]


def _codewords(payload, version):
    capacity, correction, _ = _VERSIONS[version]
    bits = "0100" + format(len(payload), "08b") + "".join(format(b, "08b") for b in payload)
    bits += "0" * min(4, capacity * 8 - len(bits))
    bits += "0" * (-len(bits) % 8)
    data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    data += [(0xEC, 0x11)[i % 2] for i in range(capacity - len(data))]
    return data + _error_correction(data, correction)


def _format_bits(mask):
    value = (0b01 << 3 | mask) << 10
    rest = value
    for shift in range(4, -1, -1):
        if rest >> (shift + 10) & 1:
            rest ^= 0x537 << shift
    return (value | rest) ^ 0x5412


def _frame(version, mask):
    """Fixed patterns and format information: {(row, col): dark}."""
    size, cells = 17 + 4 * version, {}
    for top, left in ((0, 0), (0, size - 7), (size - 7, 0)):
        for r in range(-1, 8):
            for c in range(-1, 8):
                if 0 <= top + r < size and 0 <= left + c < size:
                    ring = max(abs(r - 3), abs(c - 3))
                    cells[top + r, left + c] = ring not in (2, 4)
    centre = _VERSIONS[version][2]
    if centre:
        for r in range(-2, 3):
            for c in range(-2, 3):
                cells[centre + r, centre + c] = max(abs(r), abs(c)) != 1
    for i in range(8, size - 8):
        cells[6, i] = cells[i, 6] = i % 2 == 0
    bits = _format_bits(mask)
    for i in range(15):
        dark = bool(bits >> i & 1)
        cells[(i if i < 6 else i + 1 if i < 8 else size - 15 + i), 8] = dark
        cells[8, (size - 1 - i if i < 8 else 7 if i == 8 else 14 - i)] = dark
    cells[size - 8, 8] = True
    return size, cells


def _build(words, version, mask):
    size, cells = _frame(version, mask)
    bits = (word >> i & 1 for word in words for i in range(7, -1, -1))
    upward = True
    for right in range(size - 1, 0, -2):
        if right <= 6:
            right -= 1
        for r in (range(size - 1, -1, -1) if upward else range(size)):
            for c in (right, right - 1):
                if (r, c) not in cells:
                    cells[r, c] = bool(next(bits, 0)) ^ _MASKS[mask](r, c)
        upward = not upward
    return [[cells[r, c] for c in range(size)] for r in range(size)]


def _penalty(rows):
    size, score = len(rows), 0
    for line in rows + [list(column) for column in zip(*rows)]:
        text = "".join("1" if dark else "0" for dark in line)
        run = 1
        for i in range(1, size + 1):
            if i < size and text[i] == text[i - 1]:
                run += 1
            else:
                score += run - 2 if run >= 5 else 0
                run = 1
        for pattern in ("10111010000", "00001011101"):
            score += 40 * sum(text.startswith(pattern, i) for i in range(size))
    for r in range(size - 1):
        for c in range(size - 1):
            score += 3 * (rows[r][c] == rows[r][c + 1] == rows[r + 1][c] == rows[r + 1][c + 1])
    dark = sum(map(sum, rows)) * 100 / size ** 2
    return score + 10 * int(abs(dark - 50) // 5)


def matrix(text):
    """Rows of booleans (True = dark). Raises ValueError when the text is too long."""
    payload = text.encode("utf-8")
    version = next((v for v, (capacity, _, _) in _VERSIONS.items() if len(payload) + 2 <= capacity), None)
    if version is None:
        raise ValueError("text too long for a QR code")
    words = _codewords(payload, version)
    return min((_build(words, version, mask) for mask in range(8)), key=_penalty)


def terminal(text, border=2):
    """Half-block drawing for a dark console: light modules are drawn, dark ones left empty."""
    rows = matrix(text)
    blank = [[False] * (len(rows) + 2 * border)] * border
    rows = blank + [[False] * border + row + [False] * border for row in rows] + blank
    if len(rows) % 2:
        rows.append(blank[0])
    glyphs = {(False, False): "\u2588", (False, True): "\u2580", (True, False): "\u2584", (True, True): " "}
    return "\n".join("".join(glyphs[pair] for pair in zip(top, bottom)) for top, bottom in zip(rows[::2], rows[1::2]))

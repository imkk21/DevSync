// A QR code for a link: qrMatrix(text) -> rows of booleans (true = dark), without the quiet border.
// Byte mode, error correction M, versions 1 to 6 (up to 106 bytes), which covers every DevSync link.
// ponytail: always mask 0; scanners read any mask, scoring all eight only helps odd-looking codes.
// Versions 7+ also need version blocks and more alignment marks; use a library if links ever get that long.
const VERSIONS = [null, [16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]]; // [data bytes per block, check bytes per block, blocks]

// Arithmetic in GF(256) for the check bytes (Reed-Solomon)
const EXP = [1];
for (let i = 1; i < 255; i++) EXP[i] = (EXP[i - 1] << 1) ^ (EXP[i - 1] & 128 ? 0x11d : 0);
const LOG = [];
EXP.forEach((v, i) => { LOG[v] = i; });
const multiply = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function checkBytes(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i++) generator = [...generator, 0].map((g, j) => g ^ multiply(generator[j - 1] ?? 0, EXP[i]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i];
    generator.forEach((g, j) => { rest[i + j] ^= multiply(g, lead); });
  }
  return rest.slice(data.length);
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = VERSIONS.findIndex((v) => v && v[0] * v[2] >= bytes.length + 2);
  if (version < 0) throw new Error('That link is too long for a QR code');
  const [perBlock, checks, blocks] = VERSIONS[version];

  // Mode (4 bits), length (8), the text, an end marker, then padding to fill
  let bits = `0100${bytes.length.toString(2).padStart(8, '0')}${bytes.map((b) => b.toString(2).padStart(8, '0')).join('')}0000`;
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < perBlock * blocks; i++) data.push(i % 2 ? 0x11 : 0xec);

  // Blocks take turns, so a smudge damages a little of each rather than all of one
  const parts = Array.from({ length: blocks }, (_, b) => data.slice(b * perBlock, (b + 1) * perBlock));
  const extra = parts.map((p) => checkBytes(p, checks));
  const stream = [
    ...Array.from({ length: perBlock }, (_, i) => parts.map((p) => p[i])),
    ...Array.from({ length: checks }, (_, i) => extra.map((p) => p[i])),
  ].flat();
  bits = stream.map((b) => b.toString(2).padStart(8, '0')).join('');

  const size = 17 + version * 4;
  const grid = Array.from({ length: size }, () => Array(size).fill(null)); // null: free for data
  const square = (row, col, radius, dark) => {
    for (let r = -radius; r <= radius; r++) {
      for (let c = -radius; c <= radius; c++) {
        if (grid[row + r]?.[col + c] !== undefined) grid[row + r][col + c] = dark(Math.max(Math.abs(r), Math.abs(c)));
      }
    }
  };
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(r, c, 4, (d) => d !== 2 && d !== 4); // corners
  for (let i = 8; i < size - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0; // timing lines
  if (version > 1) square(size - 7, size - 7, 2, (d) => d !== 1); // alignment mark

  // What the scanner needs first: correction level M and mask 0, written twice
  const format = [1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0].map(Boolean);
  const around = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  around.forEach(([r, c], i) => {
    grid[r][c] = format[i];
    if (i < 7) grid[size - 1 - i][8] = format[i];
    else grid[8][size - 15 + i] = format[i];
  });
  grid[size - 8][8] = true;

  // The data snakes up and down in columns two wide, from the bottom right, skipping the timing column
  let n = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i;
      for (const col of [right, right - 1]) {
        if (grid[row][col] === null) grid[row][col] = (bits[n++] === '1') !== ((row + col) % 2 === 0);
      }
    }
  }
  return grid;
}

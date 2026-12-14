/**
 * Lightweight deterministic QR-style matrix SVG generator for ticket confirmation.
 */
export function renderTicketQrSvg(payload) {
  const size = 25;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));

  const placeFinder = (ox, oy) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const border = x === 0 || x === 6 || y === 0 || y === 6;
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        grid[oy + y][ox + x] = border || inner ? 1 : 0;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(size - 7, 0);
  placeFinder(0, size - 7);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    grid[6][i] = i % 2 === 0 ? 1 : 0;
    grid[i][6] = i % 2 === 0 ? 1 : 0;
  }

  // Alignment pattern
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      const border = Math.abs(x) === 2 || Math.abs(y) === 2;
      grid[18 + y][18 + x] = border || (x === 0 && y === 0) ? 1 : 0;
    }
  }

  // Deterministic hash fill for data modules
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const inReserved = (x, y) => {
    if (x < 8 && y < 8) return true;
    if (x >= size - 8 && y < 8) return true;
    if (x < 8 && y >= size - 8) return true;
    if (x === 6 || y === 6) return true;
    if (x >= 16 && x <= 20 && y >= 16 && y <= 20) return true;
    return false;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (inReserved(x, y)) continue;
      hash ^= (x * 73856093) ^ (y * 19349663);
      hash = Math.imul(hash, 16777619);
      grid[y][x] = (hash >>> 28) & 1;
    }
  }

  let rects = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y][x]) {
        rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
      }
    }
  }

  return `<svg viewBox="-1 -1 ${size + 2} ${size + 2}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect x="-1" y="-1" width="${size + 2}" height="${size + 2}" fill="#ffffff"/><g fill="#111318">${rects}</g></svg>`;
}


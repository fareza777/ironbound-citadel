import type { FloorMap, ThemeMode } from '../types';

/**
 * Engraved architectural radar minimap with subtle blueprint grid,
 * compass ticks, connected corridor beams, and pulsing player beacon.
 */
export function renderMinimap(
  canvas: HTMLCanvasElement,
  floor: FloorMap | null,
  theme: ThemeMode
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Subtle architectural blueprint cross-grid inside minimap
  ctx.fillStyle = theme === 'light' ? 'rgba(232, 222, 202, 0.55)' : 'rgba(14, 18, 25, 0.65)';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = theme === 'light' ? 'rgba(140, 118, 78, 0.16)' : 'rgba(212, 157, 66, 0.12)';
  ctx.lineWidth = 1;
  for (let gx = 18; gx < W; gx += 18) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 18; gy < H; gy += 18) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Tiny engraved N compass indicator
  ctx.fillStyle = theme === 'light' ? '#7A5F2D' : '#C99B45';
  ctx.font = '800 8px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', W / 2, 9);

  if (!floor) return;

  const rooms = Array.from(floor.rooms.values());
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const r of rooms) {
    if (r.gx < minX) minX = r.gx;
    if (r.gx > maxX) maxX = r.gx;
    if (r.gy < minY) minY = r.gy;
    if (r.gy > maxY) maxY = r.gy;
  }

  const spanX = Math.max(1, maxX - minX + 1);
  const spanY = Math.max(1, maxY - minY + 1);
  const stepX = Math.min(25, (W - 24) / spanX);
  const stepY = Math.min(18, (H - 22) / spanY);
  const boxW = Math.max(13, stepX * 0.72);
  const boxH = Math.max(10, stepY * 0.72);
  const offX = (W - (spanX - 1) * stepX) * 0.5 - minX * stepX;
  const offY = (H - (spanY - 1) * stepY) * 0.52 - minY * stepY + 3;

  const revealed = new Set<string>();
  for (const r of rooms) {
    if (r.visited) {
      revealed.add(r.id);
      for (const nid of Object.values(r.doors)) {
        if (nid) revealed.add(nid);
      }
    }
  }

  // Corridor links
  ctx.strokeStyle = theme === 'light' ? '#7C6C54' : '#738196';
  ctx.lineWidth = 2.2;
  for (const r of rooms) {
    if (!revealed.has(r.id)) continue;
    const x1 = offX + r.gx * stepX;
    const y1 = offY + r.gy * stepY;
    for (const nid of Object.values(r.doors)) {
      if (!nid || !revealed.has(nid)) continue;
      const nb = floor.rooms.get(nid);
      if (!nb) continue;
      const x2 = offX + nb.gx * stepX;
      const y2 = offY + nb.gy * stepY;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  // Room nodes
  for (const r of rooms) {
    if (!revealed.has(r.id)) continue;
    const cx = offX + r.gx * stepX;
    const cy = offY + r.gy * stepY;
    const isCurrent = r.id === floor.currentRoomId;

    let fill = r.visited
      ? theme === 'light'
        ? '#D6C6A8'
        : '#3C4759'
      : theme === 'light'
        ? '#EFE8D8'
        : '#232A36';

    if (r.type === 'boss') fill = '#C83A2C';
    else if (r.type === 'armory') fill = '#CF952C';
    else if (r.type === 'workshop') fill = '#2E9657';
    else if (r.type === 'shop') fill = '#2E7299';
    else if (r.type === 'challenge') fill = '#BD5D26';

    ctx.fillStyle = fill;
    ctx.fillRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);

    ctx.strokeStyle = isCurrent
      ? '#C45A20'
      : theme === 'light'
        ? '#2A251D'
        : '#0E1218';
    ctx.lineWidth = isCurrent ? 2.6 : 1.2;
    ctx.strokeRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);

    const glyph =
      r.type === 'boss'
        ? 'B'
        : r.type === 'armory'
          ? 'A'
          : r.type === 'workshop'
            ? 'W'
            : r.type === 'shop'
              ? '$'
              : r.type === 'challenge'
                ? '!'
                : '';
    if (glyph) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 8px Plus Jakarta Sans, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, cx, cy + 0.5);
    } else if (isCurrent) {
      ctx.fillStyle = '#C45A20';
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

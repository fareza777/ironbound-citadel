import type { FloorMap, ThemeMode } from '../types';

/**
 * Draws a razor-sharp architectural minimap of connected rooms in the top-right HUD corner.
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
  const stepX = Math.min(24, (W - 20) / spanX);
  const stepY = Math.min(18, (H - 18) / spanY);
  const boxW = Math.max(12, stepX * 0.7);
  const boxH = Math.max(9, stepY * 0.7);
  const offX = (W - (spanX - 1) * stepX) * 0.5 - minX * stepX;
  const offY = (H - (spanY - 1) * stepY) * 0.5 - minY * stepY;

  // Determine revealed rooms (visited + direct neighbors of visited rooms)
  const revealed = new Set<string>();
  for (const r of rooms) {
    if (r.visited) {
      revealed.add(r.id);
      for (const nid of Object.values(r.doors)) {
        if (nid) revealed.add(nid);
      }
    }
  }

  // Draw corridor links
  ctx.strokeStyle = theme === 'light' ? '#8B7F6B' : '#657285';
  ctx.lineWidth = 2;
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

  // Draw room nodes
  for (const r of rooms) {
    if (!revealed.has(r.id)) continue;
    const cx = offX + r.gx * stepX;
    const cy = offY + r.gy * stepY;
    const isCurrent = r.id === floor.currentRoomId;

    let fill = r.visited
      ? theme === 'light'
        ? '#D9CCB4'
        : '#3E4859'
      : theme === 'light'
        ? '#EFE9DC'
        : '#242B36';

    if (r.type === 'boss') fill = '#C83E30';
    else if (r.type === 'armory') fill = '#D49B35';
    else if (r.type === 'workshop') fill = '#3B9A5D';
    else if (r.type === 'challenge') fill = '#B8622A';

    ctx.fillStyle = fill;
    ctx.fillRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);

    ctx.strokeStyle = isCurrent
      ? '#C46525'
      : theme === 'light'
        ? '#1F242D'
        : '#10141B';
    ctx.lineWidth = isCurrent ? 2.6 : 1.2;
    ctx.strokeRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);

    // Special room glyph or crisp current-room marker dot
    const glyph =
      r.type === 'boss' ? 'B' : r.type === 'armory' ? 'A' : r.type === 'workshop' ? 'W' : r.type === 'challenge' ? '!' : '';
    if (glyph) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, cx, cy + 0.5);
    } else if (isCurrent) {
      ctx.fillStyle = '#C46525';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

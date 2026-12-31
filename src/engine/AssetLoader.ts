import type { BiomeId, EnemyArchetype, HeroId } from '../types';

export interface SpriteSheet {
  image: HTMLImageElement;
  frameSize: number;
  frames: number;
}

export interface TileSheet {
  image: HTMLImageElement;
  tileSize: number;
  cols: number;
  rows: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load asset: ${src}`));
    img.src = src;
  });
}

export class AssetLoader {
  public biomes: Record<BiomeId, TileSheet> = {} as Record<BiomeId, TileSheet>;
  public heroes: Record<HeroId, SpriteSheet> = {} as Record<HeroId, SpriteSheet>;
  public bosses: Record<'sunforge' | 'foundry' | 'cistern' | 'obsidian', SpriteSheet> =
    {} as Record<'sunforge' | 'foundry' | 'cistern' | 'obsidian', SpriteSheet>;
  public enemies: Record<string, SpriteSheet> = {};
  public vfx!: TileSheet;
  public loaded = false;

  public async loadAll(onProgress?: (pct: number) => void): Promise<void> {
    if (this.loaded) return;
    const tasks: Array<() => Promise<void>> = [];

    const biomeIds: BiomeId[] = ['sandstone', 'foundry', 'cistern', 'obsidian'];
    for (const id of biomeIds) {
      tasks.push(async () => {
        const image = await loadImage(`assets/biomes/${id}.png`);
        this.biomes[id] = { image, tileSize: 128, cols: 3, rows: 3 };
      });
    }

    const heroIds: HeroId[] = ['vanguard', 'strider', 'bastion', 'engineer'];
    for (const id of heroIds) {
      tasks.push(async () => {
        const image = await loadImage(`assets/heroes/${id}.png`);
        this.heroes[id] = { image, frameSize: 128, frames: 14 };
      });
    }

    const bossIds: Array<'sunforge' | 'foundry' | 'cistern' | 'obsidian'> = [
      'sunforge',
      'foundry',
      'cistern',
      'obsidian',
    ];
    for (const id of bossIds) {
      tasks.push(async () => {
        const image = await loadImage(`assets/bosses/${id}.png`);
        this.bosses[id] = { image, frameSize: 192, frames: 6 };
      });
    }

    const prefixes = ['sand', 'foundry', 'cistern', 'obsidian'] as const;
    const kinds: EnemyArchetype[] = ['melee', 'ranged', 'tank', 'rusher'];
    for (const p of prefixes) {
      for (const k of kinds) {
        const key = `${p}_${k}`;
        tasks.push(async () => {
          const image = await loadImage(`assets/enemies/${key}.png`);
          this.enemies[key] = { image, frameSize: 112, frames: 6 };
        });
      }
    }

    tasks.push(async () => {
      const image = await loadImage('assets/vfx/vfx.png');
      this.vfx = { image, tileSize: 64, cols: 8, rows: 2 };
    });

    let done = 0;
    const total = tasks.length;
    await Promise.all(
      tasks.map(async (fn) => {
        await fn();
        done++;
        onProgress?.(done / total);
      })
    );
    this.loaded = true;
  }

  public drawBiomeTile(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    tileIndex: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void {
    const sheet = this.biomes[biome];
    if (!sheet) return;
    const r = Math.floor(tileIndex / sheet.cols);
    const c = tileIndex % sheet.cols;
    ctx.drawImage(
      sheet.image,
      c * sheet.tileSize,
      r * sheet.tileSize,
      sheet.tileSize,
      sheet.tileSize,
      dx,
      dy,
      dw,
      dh
    );
  }

  public drawVfx(
    ctx: CanvasRenderingContext2D,
    index: number,
    cx: number,
    cy: number,
    size: number,
    angle = 0,
    alpha = 1
  ): void {
    if (!this.vfx) return;
    const r = Math.floor(index / this.vfx.cols);
    const c = index % this.vfx.cols;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    if (angle !== 0) ctx.rotate(angle);
    ctx.drawImage(
      this.vfx.image,
      c * this.vfx.tileSize,
      r * this.vfx.tileSize,
      this.vfx.tileSize,
      this.vfx.tileSize,
      -size / 2,
      -size / 2,
      size,
      size
    );
    ctx.restore();
  }

  public drawCharacterFrame(
    ctx: CanvasRenderingContext2D,
    sheet: SpriteSheet,
    frameIdx: number,
    x: number,
    y: number,
    drawSize: number,
    facingLeft: boolean,
    scaleX = 1,
    scaleY = 1,
    flashWhite = false,
    rotation = 0
  ): void {
    const idx = Math.max(0, Math.min(sheet.frames - 1, frameIdx));
    ctx.save();
    ctx.translate(x, y);
    if (rotation !== 0) ctx.rotate(rotation);
    ctx.scale(facingLeft ? -scaleX : scaleX, scaleY);
    if (flashWhite) {
      ctx.filter = 'brightness(2.4) contrast(1.15)';
    }
    ctx.drawImage(
      sheet.image,
      idx * sheet.frameSize,
      0,
      sheet.frameSize,
      sheet.frameSize,
      -drawSize / 2,
      -drawSize + 10,
      drawSize,
      drawSize
    );
    ctx.restore();
  }
}

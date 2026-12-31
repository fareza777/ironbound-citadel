/**
 * Zero-GC Object Pool for Projectiles, Particles, Slash VFX, and Floating Combat Numbers.
 * Keeps frame pacing locked at 60 FPS across desktop & mobile webviews.
 */
export interface PooledItem {
  active: boolean;
}

export class ObjectPool<T extends PooledItem> {
  public readonly items: T[] = [];
  private factory: () => T;

  constructor(factory: () => T, prewarm = 64) {
    this.factory = factory;
    for (let i = 0; i < prewarm; i++) {
      const item = factory();
      item.active = false;
      this.items.push(item);
    }
  }

  public acquire(): T {
    for (let i = 0; i < this.items.length; i++) {
      if (!this.items[i].active) {
        this.items[i].active = true;
        return this.items[i];
      }
    }
    const fresh = this.factory();
    fresh.active = true;
    this.items.push(fresh);
    return fresh;
  }

  public clear(): void {
    for (let i = 0; i < this.items.length; i++) {
      this.items[i].active = false;
    }
  }
}

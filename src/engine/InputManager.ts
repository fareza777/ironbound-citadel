import type { Vec2 } from '../types';

export interface TouchControlState {
  visible: boolean;
  joyActive: boolean;
  joyOriginX: number;
  joyOriginY: number;
  joyCurrentX: number;
  joyCurrentY: number;
  attackPressed: boolean;
  dashPressed: boolean;
  skillPressed: boolean;
}

/**
 * Dual-mode Input Manager:
 * - Desktop: WASD/Arrows move, Mouse aim & click attack, Space/Shift/Right-click dash, P/Esc pause.
 * - Mobile Web: Auto-detected responsive touch dual virtual joystick + attack/dash buttons with strict pointerId release tracking.
 */
export class InputManager {
  private keys = new Set<string>();
  public mouseScreen: Vec2 = { x: 480, y: 288 };
  public mouseWorld: Vec2 = { x: 480, y: 288 };
  public mouseDown = false;
  public hasMouseMoved = false;
  public mouseAimTimer = 0;
  public usingTouch = false;
  public touchPreference: 'auto' | 'on' | 'off' = 'auto';

  private dashBufferTimer = 0;
  private attackBufferTimer = 0;
  private skillBufferTimer = 0;
  private interactQueued = false;
  private pauseQueued = false;

  // Touch joystick state
  private joyPointerId: number | null = null;
  private joyVec: Vec2 = { x: 0, y: 0 };
  private attackPointerId: number | null = null;
  private dashPointerId: number | null = null;
  private skillPointerId: number | null = null;
  public touchState: TouchControlState = {
    visible: false,
    joyActive: false,
    joyOriginX: 110,
    joyOriginY: 460,
    joyCurrentX: 110,
    joyCurrentY: 460,
    attackPressed: false,
    dashPressed: false,
    skillPressed: false,
  };

  private canvas: HTMLCanvasElement;
  private onAnyInteraction: () => void;

  constructor(canvas: HTMLCanvasElement, onAnyInteraction: () => void) {
    this.canvas = canvas;
    this.onAnyInteraction = onAnyInteraction;
    this.usingTouch = this.detectTouchCapable();
    this.updateTouchVisibility();
    this.bindEvents();
  }

  private detectTouchCapable(): boolean {
    return (
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches
    );
  }

  public setTouchPreference(pref: 'auto' | 'on' | 'off'): void {
    this.touchPreference = pref;
    this.updateTouchVisibility();
  }

  private updateTouchVisibility(): void {
    if (this.touchPreference === 'on') {
      this.touchState.visible = true;
    } else if (this.touchPreference === 'off') {
      this.touchState.visible = false;
    } else {
      this.touchState.visible = this.usingTouch;
    }
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      this.onAnyInteraction();
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        // Prevent portal iframe scrolling on game keys
        if (document.activeElement?.tagName !== 'INPUT') {
          e.preventDefault();
        }
      }
      if (!this.keys.has(code)) {
        if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') {
          this.dashBufferTimer = 0.14;
        }
        if (code === 'KeyJ') {
          this.attackBufferTimer = 0.12;
        }
        if (code === 'KeyQ' || code === 'KeyK') {
          this.skillBufferTimer = 0.16;
        }
        if (code === 'KeyE') {
          this.interactQueued = true;
        }
        if (code === 'Escape' || code === 'KeyP') {
          this.pauseQueued = true;
        }
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.resetAll();
    });

    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreen.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
      this.mouseScreen.y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
      this.hasMouseMoved = true;
      this.mouseAimTimer = 0.75;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.onAnyInteraction();
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreen.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
      this.mouseScreen.y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
      this.hasMouseMoved = true;
      this.mouseAimTimer = 0.9;
      if (e.button === 0) {
        this.mouseDown = true;
        this.attackBufferTimer = 0.14;
      } else if (e.button === 2) {
        this.dashBufferTimer = 0.14;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Mobile Pointer Events on canvas + dedicated touch controls
    this.canvas.addEventListener(
      'pointerdown',
      (e) => {
        this.onAnyInteraction();
        if (e.pointerType !== 'touch' && this.touchPreference !== 'on') return;
        if (e.pointerType === 'touch') {
          this.usingTouch = true;
          this.updateTouchVisibility();
        }
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        // Left half of screen = dynamic floating virtual joystick
        if (x < rect.width * 0.55 && this.joyPointerId === null) {
          this.joyPointerId = e.pointerId;
          this.touchState.joyActive = true;
          this.touchState.joyOriginX = x;
          this.touchState.joyOriginY = y;
          this.touchState.joyCurrentX = x;
          this.touchState.joyCurrentY = y;
          this.joyVec.x = 0;
          this.joyVec.y = 0;
          try {
            this.canvas.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
      },
      { passive: true }
    );

    this.canvas.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const dx = x - this.touchState.joyOriginX;
        const dy = y - this.touchState.joyOriginY;
        const maxR = 54;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(dist, maxR);
        const ang = Math.atan2(dy, dx);
        this.touchState.joyCurrentX = this.touchState.joyOriginX + Math.cos(ang) * clamped;
        this.touchState.joyCurrentY = this.touchState.joyOriginY + Math.sin(ang) * clamped;
        if (dist > 8) {
          this.joyVec.x = Math.cos(ang) * (clamped / maxR);
          this.joyVec.y = Math.sin(ang) * (clamped / maxR);
        } else {
          this.joyVec.x = 0;
          this.joyVec.y = 0;
        }
      },
      { passive: true }
    );

    const releasePointer = (e: PointerEvent) => {
      if (e.pointerId === this.joyPointerId) {
        this.joyPointerId = null;
        this.touchState.joyActive = false;
        this.joyVec.x = 0;
        this.joyVec.y = 0;
      }
      if (e.pointerId === this.attackPointerId) {
        this.attackPointerId = null;
        this.touchState.attackPressed = false;
      }
      if (e.pointerId === this.dashPointerId) {
        this.dashPointerId = null;
        this.touchState.dashPressed = false;
      }
      if (e.pointerId === this.skillPointerId) {
        this.skillPointerId = null;
        this.touchState.skillPressed = false;
      }
    };

    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);
  }

  public bindTouchButtons(
    attackBtn: HTMLElement | null,
    dashBtn: HTMLElement | null,
    skillBtn?: HTMLElement | null
  ): void {
    if (attackBtn) {
      attackBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onAnyInteraction();
        this.usingTouch = true;
        this.updateTouchVisibility();
        this.attackPointerId = e.pointerId;
        this.touchState.attackPressed = true;
        this.attackBufferTimer = 0.14;
      });
    }
    if (dashBtn) {
      dashBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onAnyInteraction();
        this.usingTouch = true;
        this.updateTouchVisibility();
        this.dashPointerId = e.pointerId;
        this.touchState.dashPressed = true;
        this.dashBufferTimer = 0.16;
      });
    }
    if (skillBtn) {
      skillBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onAnyInteraction();
        this.usingTouch = true;
        this.updateTouchVisibility();
        this.skillPointerId = e.pointerId;
        this.touchState.skillPressed = true;
        this.skillBufferTimer = 0.18;
      });
    }
  }

  public tick(dt: number): void {
    if (this.dashBufferTimer > 0) this.dashBufferTimer = Math.max(0, this.dashBufferTimer - dt);
    if (this.attackBufferTimer > 0) this.attackBufferTimer = Math.max(0, this.attackBufferTimer - dt);
    if (this.skillBufferTimer > 0) this.skillBufferTimer = Math.max(0, this.skillBufferTimer - dt);
    if (this.mouseAimTimer > 0) this.mouseAimTimer = Math.max(0, this.mouseAimTimer - dt);
  }

  public getMoveVector(): Vec2 {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;

    if (Math.abs(this.joyVec.x) > 0.05 || Math.abs(this.joyVec.y) > 0.05) {
      return { x: this.joyVec.x, y: this.joyVec.y };
    }
    const len = Math.hypot(x, y);
    if (len > 0) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  public isAttackHeld(): boolean {
    return this.mouseDown || this.keys.has('KeyJ') || this.touchState.attackPressed || this.attackBufferTimer > 0;
  }

  public consumeDash(): boolean {
    if (this.dashBufferTimer > 0) {
      this.dashBufferTimer = 0;
      return true;
    }
    return false;
  }

  public consumeSkill(): boolean {
    if (this.skillBufferTimer > 0) {
      this.skillBufferTimer = 0;
      return true;
    }
    return false;
  }

  public triggerSkillFromUI(): void {
    this.skillBufferTimer = 0.18;
  }

  public consumeInteract(): boolean {
    if (this.interactQueued) {
      this.interactQueued = false;
      return true;
    }
    return false;
  }

  public consumePause(): boolean {
    if (this.pauseQueued) {
      this.pauseQueued = false;
      return true;
    }
    return false;
  }

  public resetAll(): void {
    this.keys.clear();
    this.mouseDown = false;
    this.joyPointerId = null;
    this.attackPointerId = null;
    this.dashPointerId = null;
    this.skillPointerId = null;
    this.touchState.joyActive = false;
    this.touchState.attackPressed = false;
    this.touchState.dashPressed = false;
    this.touchState.skillPressed = false;
    this.joyVec.x = 0;
    this.joyVec.y = 0;
    this.dashBufferTimer = 0;
    this.attackBufferTimer = 0;
    this.skillBufferTimer = 0;
  }
}

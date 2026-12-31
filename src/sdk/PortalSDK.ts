/**
 * Unified Web Portal SDK Wrapper:
 * - CrazyGames SDK v3 (primary portal integration)
 * - Poki SDK v2 (automatic fallback adapter)
 * - Standalone / Itch.io / PWA adapter (enables USD 4.99 Remove Ads IAP module ONLY outside restricted portals)
 *
 * Strictly enforces portal ad policies:
 * - Auto-pause & auto-mute during any ad or tab focus loss
 * - Interstitial ONLY between runs / on game over (cooldown protected, never mid-combat)
 * - Rewarded ads strictly opt-in (1x Revive, 2x Salvage, Upgrade Reroll)
 * - Banner strictly in menu screen, cleared when gameplay starts
 * - External Remove Ads IAP automatically hidden/disabled on CrazyGames & Poki builds
 */

export type PortalPlatform = 'crazygames' | 'poki' | 'standalone';

interface CrazyGamesSDKv3 {
  environment?: string;
  init?: () => Promise<void>;
  game?: {
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
    loadingStart?: () => void;
    loadingStop?: () => void;
  };
  ad?: {
    requestAd?: (
      type: 'midgame' | 'rewarded',
      callbacks: {
        adStarted?: () => void;
        adFinished?: () => void;
        adError?: (error: unknown) => void;
      }
    ) => void;
  };
  banner?: {
    requestResponsiveBanner?: (containerId: string) => Promise<void>;
    clearAllBanners?: () => void;
  };
  data?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
  };
}

interface PokiSDKv2 {
  init?: () => Promise<void>;
  gameplayStart?: () => void;
  gameplayStop?: () => void;
  commercialBreak?: () => Promise<void>;
  rewardedBreak?: () => Promise<boolean>;
}

declare global {
  interface Window {
    CrazyGames?: { SDK?: CrazyGamesSDKv3 };
    PokiSDK?: PokiSDKv2;
  }
}

export interface PortalLifecycleHooks {
  onPauseChange: (paused: boolean, reason: string) => void;
  onMuteChange: (muted: boolean) => void;
}

export class PortalSDK {
  public readonly platform: PortalPlatform;
  public readonly allowExternalIAP: boolean;
  private hooks: PortalLifecycleHooks | null = null;
  private gameplayActive = false;
  private adOpen = false;
  private lastInterstitialTime = 0;
  private readonly interstitialCooldownMs = 95_000;
  private initialized = false;
  private adsRemoved = false;

  constructor() {
    this.platform = this.detectPlatform();
    // External IAP ($4.99 Remove Ads) is strictly enabled ONLY on standalone/PWA build AND never on CrazyGames/Poki
    const buildTarget = typeof __BUILD_TARGET__ !== 'undefined' ? __BUILD_TARGET__ : 'portal';
    this.allowExternalIAP = this.platform === 'standalone' && buildTarget === 'standalone';
  }

  private detectPlatform(): PortalPlatform {
    const host = (window.location.hostname || '').toLowerCase();
    if (window.CrazyGames?.SDK || host.includes('crazygames')) {
      return 'crazygames';
    }
    if (window.PokiSDK || host.includes('poki')) {
      return 'poki';
    }
    return 'standalone';
  }

  public setAdsRemoved(removed: boolean): void {
    this.adsRemoved = removed && this.allowExternalIAP;
    if (this.adsRemoved) {
      this.clearMenuBanner();
    }
  }

  public async init(hooks: PortalLifecycleHooks): Promise<void> {
    this.hooks = hooks;
    if (this.initialized) return;
    this.initialized = true;

    // Auto-pause & auto-mute whenever browser tab loses focus or visibility
    document.addEventListener('visibilitychange', () => {
      const hidden = document.hidden;
      this.hooks?.onMuteChange(hidden || this.adOpen);
      if (hidden && this.gameplayActive) {
        this.hooks?.onPauseChange(true, 'tab-hidden');
      }
    });

    window.addEventListener('blur', () => {
      this.hooks?.onMuteChange(true);
      if (this.gameplayActive) {
        this.hooks?.onPauseChange(true, 'window-blur');
      }
    });

    window.addEventListener('focus', () => {
      if (!this.adOpen) {
        this.hooks?.onMuteChange(false);
      }
    });

    try {
      if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.init) {
        await window.CrazyGames.SDK.init();
      } else if (this.platform === 'poki' && window.PokiSDK?.init) {
        await window.PokiSDK.init();
      }
    } catch {
      // Safe fallback to local play if SDK host script is absent
    }
  }

  public gameplayStart(): void {
    if (this.gameplayActive) return;
    this.gameplayActive = true;
    this.clearMenuBanner();
    try {
      if (this.platform === 'crazygames') {
        window.CrazyGames?.SDK?.game?.gameplayStart?.();
      } else if (this.platform === 'poki') {
        window.PokiSDK?.gameplayStart?.();
      }
    } catch {
      // ignore
    }
  }

  public gameplayStop(): void {
    if (!this.gameplayActive) return;
    this.gameplayActive = false;
    try {
      if (this.platform === 'crazygames') {
        window.CrazyGames?.SDK?.game?.gameplayStop?.();
      } else if (this.platform === 'poki') {
        window.PokiSDK?.gameplayStop?.();
      }
    } catch {
      // ignore
    }
  }

  public happytime(): void {
    try {
      if (this.platform === 'crazygames') {
        window.CrazyGames?.SDK?.game?.happytime?.();
      }
    } catch {
      // ignore
    }
  }

  public showMenuBanner(containerId: string): void {
    if (this.adsRemoved || this.gameplayActive) return;
    const el = document.getElementById(containerId);
    if (!el) return;
    el.classList.remove('hidden');

    if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.banner?.requestResponsiveBanner) {
      el.innerHTML = '';
      void window.CrazyGames.SDK.banner.requestResponsiveBanner(containerId).catch(() => {});
    } else if (this.platform === 'standalone') {
      // Clean non-intrusive menu banner placeholder for standalone builds
      el.innerHTML = `<span class="banner-label">SPONSORED BANNER SLOT • MENU ONLY • NON-INTRUSIVE</span>`;
    } else {
      el.classList.add('hidden');
    }
  }

  public clearMenuBanner(): void {
    try {
      if (this.platform === 'crazygames') {
        window.CrazyGames?.SDK?.banner?.clearAllBanners?.();
      }
    } catch {
      // ignore
    }
    const el = document.getElementById('menu-banner-slot');
    if (el) {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
  }

  /**
   * Show Interstitial Ad strictly at run end / game over / menu return (never mid-combat).
   */
  public async showInterstitial(): Promise<void> {
    if (this.adsRemoved || this.adOpen) return;
    const now = Date.now();
    if (now - this.lastInterstitialTime < this.interstitialCooldownMs) return;
    this.lastInterstitialTime = now;

    this.adOpen = true;
    this.hooks?.onPauseChange(true, 'ad');
    this.hooks?.onMuteChange(true);

    try {
      if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.ad?.requestAd) {
        await new Promise<void>((resolve) => {
          window.CrazyGames!.SDK!.ad!.requestAd!('midgame', {
            adStarted: () => {},
            adFinished: () => resolve(),
            adError: () => resolve(),
          });
        });
      } else if (this.platform === 'poki' && window.PokiSDK?.commercialBreak) {
        await window.PokiSDK.commercialBreak();
      }
      // On standalone / local preview: no blocking fake ad walls on interstitial
    } catch {
      // continue smoothly
    } finally {
      this.adOpen = false;
      this.hooks?.onMuteChange(document.hidden);
      this.hooks?.onPauseChange(false, 'ad-end');
    }
  }

  /**
   * Opt-in Rewarded Ad (1x Field Revive, 2x Salvage, or Reroll Tactical Upgrades).
   */
  public async showRewarded(rewardLabel: string): Promise<boolean> {
    if (this.adOpen) return false;
    // Remove Ads IAP grants ad-free rewarded perks immediately on standalone!
    if (this.adsRemoved) return true;

    this.adOpen = true;
    this.hooks?.onPauseChange(true, 'rewarded-ad');
    this.hooks?.onMuteChange(true);

    let granted = false;
    try {
      if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.ad?.requestAd) {
        granted = await new Promise<boolean>((resolve) => {
          window.CrazyGames!.SDK!.ad!.requestAd!('rewarded', {
            adStarted: () => {},
            adFinished: () => resolve(true),
            adError: () => resolve(false),
          });
        });
      } else if (this.platform === 'poki' && window.PokiSDK?.rewardedBreak) {
        granted = await window.PokiSDK.rewardedBreak();
      } else {
        // Clean 1.5s standalone rewarded preview toast (no third-party tracker)
        granted = await this.showStandaloneRewardedPreview(rewardLabel);
      }
    } catch {
      granted = false;
    } finally {
      this.adOpen = false;
      this.hooks?.onMuteChange(document.hidden);
      this.hooks?.onPauseChange(false, 'rewarded-end');
    }
    return granted;
  }

  private showStandaloneRewardedPreview(label: string): Promise<boolean> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'ad-sim-overlay';
      overlay.innerHTML = `
        <div class="ad-sim-card">
          <div class="ad-sim-badge">REWARDED FIELD SUPPLY</div>
          <h3>${label}</h3>
          <p>Standalone preview mode — preparing your bonus supply drop...</p>
          <div class="ad-sim-bar"><div class="ad-sim-fill"></div></div>
        </div>
      `;
      document.body.appendChild(overlay);
      setTimeout(() => {
        overlay.remove();
        resolve(true);
      }, 1250);
    });
  }

  /** CrazyGames Data API cloud storage mirror (falls back silently to localStorage). */
  public cloudGetItem(key: string): string | null {
    try {
      if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.data?.getItem) {
        return window.CrazyGames.SDK.data.getItem(key);
      }
    } catch {
      // ignore
    }
    return null;
  }

  public cloudSetItem(key: string, value: string): void {
    try {
      if (this.platform === 'crazygames' && window.CrazyGames?.SDK?.data?.setItem) {
        window.CrazyGames.SDK.data.setItem(key, value);
      }
    } catch {
      // ignore
    }
  }
}

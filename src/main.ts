import './styles.css';
import { AssetLoader } from './engine/AssetLoader';
import { AudioEngine } from './audio/AudioEngine';
import { InputManager } from './engine/InputManager';
import { PortalSDK } from './sdk/PortalSDK';
import { SaveSystem } from './save/SaveSystem';
import { GameEngine } from './game/GameEngine';
import { UIManager } from './ui/UIManager';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  const resizeCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.floor(window.innerWidth * dpr));
    const h = Math.max(240, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  const portal = new PortalSDK();
  const save = new SaveSystem(portal);
  portal.setAdsRemoved(save.data.removeAdsOwned);

  const audio = new AudioEngine();
  audio.setVolumes(save.data.settings.sfxVolume, save.data.settings.ambientVolume);

  const input = new InputManager(canvas, () => audio.unlock());
  input.setTouchPreference(save.data.settings.touchControls);

  const assets = new AssetLoader();
  const ui = new UIManager(assets, audio, input, portal, save);

  const engine = new GameEngine(canvas, assets, audio, input, save, {
    onHudUpdate: (hud) => ui.updateHud(hud),
    onUpgradeChoice: (choices, source) => ui.openUpgradeModal(choices, source),
    onWorkshopOpen: (hp, maxHp) => ui.openRoomWorkshopModal(hp, maxHp),
    onShopOpen: (runSalvage, purchases) => ui.openShopModal(runSalvage, purchases),
    onOfferRevive: (summary) => ui.openReviveModal(summary),
    onRunEnded: (summary) => ui.openRunSummaryModal(summary),
    onToast: (msg) => ui.showToast(msg),
    onTogglePause: () => {
      if (engine.state === 'playing') ui.openPauseModal();
    },
  });

  await portal.init({
    onPauseChange: (paused, reason) => {
      if (paused && engine.state === 'playing') {
        if (reason === 'ad' || reason === 'rewarded-ad') {
          engine.state = 'paused';
        } else {
          ui.openPauseModal();
        }
      } else if (!paused && (reason === 'ad-end' || reason === 'rewarded-end')) {
        if (engine.state === 'paused') {
          engine.state = 'playing';
        }
      }
    },
    onMuteChange: (muted) => {
      audio.setSystemMuted(muted);
    },
  });

  ui.attachEngine(engine);
  portal.showMenuBanner('menu-banner-slot');

  await assets.loadAll();
  ui.refreshTitleScreen();
  engine.startLoop();

  window.addEventListener('beforeunload', () => {
    save.save();
  });
}

void bootstrap();

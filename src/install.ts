// install.ts — PWA install button.
// Android/Chrome: native beforeinstallprompt API.
// iOS Safari: no API → show manual instructions modal.
// Hide button entirely if already running as installed PWA.

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const installBtn = document.getElementById('installBtn') as HTMLButtonElement;
const iosModal = document.getElementById('iosInstall') as HTMLDivElement;
const iosClose = document.getElementById('iosInstallClose') as HTMLButtonElement;

const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  window.navigator.standalone === true;

if (!isStandalone) {
  // Feature-detect iOS without UA name sniffing. iPad on iOS 13+ reports as
  // Mac; we check for touch + Safari-only quirks instead.
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.platform) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  let deferredPrompt: BeforeInstallPromptEvent | null = null;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    installBtn.hidden = false;
  });

  installBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        await deferredPrompt.userChoice;
      } catch (err) {
        console.warn('install prompt error', err);
      }
      deferredPrompt = null;
      installBtn.hidden = true;
      return;
    }
    if (isIOS) {
      iosModal.hidden = false;
    }
  });

  iosClose.addEventListener('click', () => {
    iosModal.hidden = true;
  });

  iosModal.addEventListener('click', (e: MouseEvent) => {
    if (e.target === iosModal) iosModal.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    installBtn.hidden = true;
    deferredPrompt = null;
  });

  // iOS has no install event → show button immediately so user can find it.
  if (isIOS) installBtn.hidden = false;
}

export {};

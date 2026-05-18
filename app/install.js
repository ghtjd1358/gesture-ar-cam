// install.js — PWA install button.
// Android/Chrome: native beforeinstallprompt API.
// iOS Safari: no API → show manual instructions modal.
// Hide button entirely if already running as installed PWA.

(() => {
  'use strict';

  const installBtn = document.getElementById('installBtn');
  const iosModal = document.getElementById('iosInstall');
  const iosClose = document.getElementById('iosInstallClose');

  // Already installed → never show button.
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  if (isStandalone) return;

  // Feature-detect iOS without UA sniffing-by-name. iPad on iOS 13+ reports as
  // Mac; we check for touch + Safari-only quirks instead.
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.platform) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  let deferredPrompt = null;

  // Capture the Chromium/Edge/Android install prompt.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.hidden = false;
  });

  installBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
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

  // Click backdrop closes modal
  iosModal.addEventListener('click', (e) => {
    if (e.target === iosModal) iosModal.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    installBtn.hidden = true;
    deferredPrompt = null;
  });

  // iOS has no install event → show button immediately so user can find it.
  if (isIOS) installBtn.hidden = false;
})();

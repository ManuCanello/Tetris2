// PWA wiring (S3): service worker registration + install prompt capture.
//
// registerPWA({ onInstallable }) — onInstallable(promptFn) fires when the
// browser offers installation; promptFn() shows the native prompt and resolves
// to the user's choice ('accepted' | 'dismissed' | 'unavailable').
// Optional onInstalled() fires after installation (hide the #btn-install button).
export function registerPWA({ onInstallable, onInstalled } = {}) {
  if (typeof window === 'undefined') return;

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration failed', err);
      });
    });
  }

  let deferred = null;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    if (typeof onInstallable === 'function') {
      onInstallable(async () => {
        const e = deferred;
        if (!e) return 'unavailable';
        deferred = null; // a prompt event can only be used once
        e.prompt();
        const choice = await e.userChoice;
        return choice?.outcome || 'dismissed';
      });
    }
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    if (typeof onInstalled === 'function') onInstalled();
  });
}

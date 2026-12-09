import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {purgeAllSystemNotificationsAndMediaSession} from './utils/jarvisAudio';

// Immediately wipe any lingering OS media player banner or SW notification on boot
purgeAllSystemNotificationsAndMediaSession();

// One-time cleanup of legacy caches that trapped older shells or proxy startup screens on Android
const SW_CLEAN_FLAG = 'jarvis_sw_zero_banner_v19';
try {
  if (typeof window !== 'undefined' && !localStorage.getItem(SW_CLEAN_FLAG)) {
    localStorage.setItem(SW_CLEAN_FLAG, '1');
    if ('caches' in window) {
      void caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.includes('workbox-precache') ||
                k.startsWith('jarvis-app-shell-') ||
                (k.startsWith('jarvis-nav-shell-') && k !== 'jarvis-nav-shell-v19'),
            )
            .map((k) => caches.delete(k)),
        ),
      );
    }
  }
} catch {
  // Ignore storage restrictions
}

let reloadingOnSwUpdate = false;
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    purgeAllSystemNotificationsAndMediaSession();
    if (!reloadingOnSwUpdate && sessionStorage.getItem('jarvis_sw_reloaded_v19') !== '1') {
      reloadingOnSwUpdate = true;
      sessionStorage.setItem('jarvis_sw_reloaded_v19', '1');
      window.location.reload();
    }
  });
}

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      void registration.update();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          purgeAllSystemNotificationsAndMediaSession();
          void registration.update();
        }
      });
    }
  },
  onNeedRefresh() {
    void updateSW(true);
  },
});

createRoot(document.getElementById('root')!).render(<App />);

import { useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface Window {
    __jarvisDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

function getInitialDeferredPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === "undefined") return null;
  return window.__jarvisDeferredPrompt || null;
}

function checkStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone ===
      true
  );
}

export function buildTopLevelInstallUrl(): string {
  if (typeof window === "undefined") return "/?install=1";
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("install", "1");
    url.hash = "";
    return url.toString();
  } catch {
    return "/?install=1";
  }
}

export function buildMobileShareInstallUrl(): string {
  return buildTopLevelInstallUrl();
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(getInitialDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(checkStandaloneMode);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);
  const [verifiedMobileInstallUrl, setVerifiedMobileInstallUrl] = useState<string>(
    buildTopLevelInstallUrl
  );

  useEffect(() => {
    setIsInstalled(checkStandaloneMode());

    const ua = window.navigator.userAgent.toLowerCase();
    const iosDetected =
      /iphone|ipad|ipod/.test(ua) ||
      (window.navigator.platform === "MacIntel" &&
        window.navigator.maxTouchPoints > 1);
    setIsIOS(iosDetected);
    setIsAndroid(/android/.test(ua));

    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    // Only upgrade ais-dev- -> ais-pre- if the shared endpoint is actually published & healthy (200 OK).
    // Never send the user to an unpublished ais-pre- URL that returns "Error: Page not found".
    let cancelled = false;
    try {
      const current = new URL(window.location.href);
      if (current.hostname.startsWith("ais-dev-")) {
        const sharedUrl = new URL(current.toString());
        sharedUrl.hostname = sharedUrl.hostname.replace(/^ais-dev-/, "ais-pre-");
        sharedUrl.searchParams.set("install", "1");
        sharedUrl.hash = "";
        const healthUrl = `${sharedUrl.origin}/healthz`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        void fetch(healthUrl, {
          method: "GET",
          signal: ctrl.signal,
          credentials: "omit",
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((json) => {
            if (!cancelled && json?.ok) {
              setVerifiedMobileInstallUrl(sharedUrl.toString());
            }
          })
          .catch(() => {
            // Keep verified current topLevelInstallUrl
          })
          .finally(() => clearTimeout(timer));
      }
    } catch {
      // Keep verified current topLevelInstallUrl
    }

    if (window.__jarvisDeferredPrompt) {
      setDeferredPrompt(window.__jarvisDeferredPrompt);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__jarvisDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleEarlyPromptReady = () => {
      if (window.__jarvisDeferredPrompt) {
        setDeferredPrompt(window.__jarvisDeferredPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__jarvisDeferredPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const handleDisplayModeChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("jarvis-pwa-prompt-ready", handleEarlyPromptReady);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("jarvis-pwa-installed", handleAppInstalled);
    mediaQuery.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      cancelled = true;
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener(
        "jarvis-pwa-prompt-ready",
        handleEarlyPromptReady
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("jarvis-pwa-installed", handleAppInstalled);
      mediaQuery.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, []);

  const install = async () => {
    const activePrompt = deferredPrompt || window.__jarvisDeferredPrompt;
    if (!activePrompt) return false;
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      if (outcome === "accepted") {
        window.__jarvisDeferredPrompt = null;
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
    } catch {
      // Prompt may only be called once per event instance
      window.__jarvisDeferredPrompt = null;
      setDeferredPrompt(null);
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isInIframe,
    topLevelInstallUrl: buildTopLevelInstallUrl(),
    mobileShareInstallUrl: verifiedMobileInstallUrl,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return isOnline;
}

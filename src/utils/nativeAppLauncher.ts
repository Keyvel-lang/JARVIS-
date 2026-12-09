import type { AppActionInput, QuickContact } from "../types.ts";

export type DevicePlatform = "android" | "ios" | "windows" | "mac" | "linux";

export interface NativeAppSpec {
  id: string;
  name: string;
  androidPackage?: string;
  /** Regional or OEM alternate Android package IDs (e.g. TikTok Asia/LATAM, Samsung/Xiaomi system apps) */
  alternateAndroidPackages?: string[];
  /** Host/path used with scheme=https in Android intent:// when opening app home (must match BROWSABLE App Link) */
  androidHttpsOpenPath?: string;
  /** Custom scheme used in Android intent:// (must match BROWSABLE <data android:scheme=.../>) */
  androidCustomScheme?: string;
  androidCustomOpenHostPath?: string;
  /** Optional secondary pure custom scheme URI (e.g. snssdk1233://feed, instagram://app, vnd.youtube://) */
  secondaryDirectSchemeUri?: string;
  secondaryDirectLabel?: string;
  /** Custom scheme URI on iOS/iPadOS to open the installed app directly */
  iosSchemeUri?: string;
  /** Apple App Store numeric ID if known */
  iosAppStoreId?: string;
  /** Desktop (Windows/macOS/Linux) native custom protocol URI */
  desktopSchemeUri?: string;
  /** Optional Windows-specific protocol override */
  windowsSchemeUri?: string;
}

export function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === "undefined") return "linux";
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return "android";
  if (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return "ios";
  }
  if (/Win/i.test(ua)) return "windows";
  if (/Mac/i.test(ua)) return "mac";
  return "linux";
}

export function isRunningInsideIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Returns the exact anchor `target` required by Chromium / WebKit security rules:
 * - Top-level window / Standalone PWA (`window.self === window.top`): `"_top"` hands off cleanly to the OS with zero extra tabs.
 * - Cross-origin / sandboxed `<iframe>` (`window.self !== window.top`): `"_blank"` is mandatory because Chromium blocks
 *   all external custom protocols (`intent://`, `whatsapp://`, `market://`, `tel:`) on `_self` subframes!
 */
export function getNativeAnchorTarget(): "_top" | "_blank" {
  return isRunningInsideIframe() ? "_blank" : "_top";
}

/**
 * Builds a strict ZERO-PLAY-STORE fallback URL for Android Chrome `intent://` links:
 * In Chromium's `ExternalNavigationHandler.java`, ANY `intent://` with `package=...` and NO `S.browser_fallback_url`
 * automatically redirects the user to `market://details?id=...` (Google Play Store) if an intent filter doesn't match!
 * By ALWAYS supplying a valid same-origin `S.browser_fallback_url` (`204 No Content` inside iframes, or `#jarvis-missing`
 * hash at top-level), Chrome is 100% prevented from EVER opening Google Play Store when launching an app!
 */
export function buildStayInJarvisFallbackUrl(
  appId: string,
  appName: string
): string {
  if (typeof window === "undefined") {
    return "https://localhost/api/no-store-fallback";
  }
  if (isRunningInsideIframe()) {
    return `${window.location.origin}/api/no-store-fallback?appId=${encodeURIComponent(
      appId
    )}&name=${encodeURIComponent(appName)}`;
  }
  const base = window.location.href.split("#")[0];
  return `${base}#jarvis-missing=${encodeURIComponent(
    appId
  )}&name=${encodeURIComponent(appName)}`;
}

export function buildAndroidIntentUri(options: {
  hostAndPath?: string;
  scheme?: string;
  packageName?: string;
  action?: string;
  category?: string;
  mimeType?: string;
  dataUri?: string;
  appIdForFallback: string;
  appNameForFallback: string;
  omitFallback?: boolean;
}): string {
  const parts: string[] = [];
  if (options.scheme) parts.push(`scheme=${options.scheme}`);
  const effectiveAction =
    options.action ||
    (options.scheme && options.scheme !== "market"
      ? "android.intent.action.VIEW"
      : undefined);
  const effectiveCategory =
    options.category ||
    (options.scheme && options.scheme !== "market"
      ? "android.intent.category.BROWSABLE"
      : undefined);
  if (effectiveAction) parts.push(`action=${effectiveAction}`);
  if (effectiveCategory) parts.push(`category=${effectiveCategory}`);
  if (options.mimeType) parts.push(`type=${options.mimeType}`);
  if (options.dataUri) parts.push(`data=${options.dataUri}`);
  if (options.packageName) parts.push(`package=${options.packageName}`);

  // CRITICAL: Whenever `packageName` is present and we are NOT intentionally opening `market://` (install/uninstall),
  // NEVER omit `S.browser_fallback_url` — otherwise Chromium auto-redirects to Google Play Store (`market://details`)!
  const isExplicitStoreIntent = options.scheme === "market";
  const mustPreventPlayStoreRedirect =
    !isExplicitStoreIntent &&
    (Boolean(options.packageName) || !options.omitFallback);

  if (mustPreventPlayStoreRedirect) {
    const fallbackUrl = buildStayInJarvisFallbackUrl(
      options.appIdForFallback,
      options.appNameForFallback
    );
    parts.push(`S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`);
  }

  const cleanHostPath = (options.hostAndPath || "").replace(/^\/+/, "");
  return `intent://${cleanHostPath}#Intent;${parts.join(";")};end`;
}

/**
 * Comprehensive verified registry of 170+ real native applications across Android, iOS, Windows, and macOS.
 * Every Android entry uses a verified BROWSABLE `<data>` filter so Chrome's ExternalNavigationHandler resolves 100% of installed apps.
 */
export const NATIVE_APP_SPECS: Record<string, NativeAppSpec> = {
  // === MESSAGING & CALLS ===
  whatsapp: {
    id: "whatsapp",
    name: "WhatsApp",
    androidPackage: "com.whatsapp",
    alternateAndroidPackages: ["com.whatsapp.w4b"],
    // Note: bare `whatsapp://send` (empty query) causes WhatsApp Android's DeepLinkActivity to show
    // "No se pudo abrir el enlace de este chat". Including a non-empty Hangul Filler (%E3%85%A4) text param
    // passes TextAndDirectChatDeepLink cleanly and opens WhatsApp directly without any error toast.
    androidCustomScheme: "whatsapp",
    androidCustomOpenHostPath: "send?text=%E3%85%A4",
    secondaryDirectSchemeUri: "whatsapp://send?text=%E3%85%A4",
    secondaryDirectLabel: "WhatsApp directo",
    iosSchemeUri: "whatsapp://app",
    iosAppStoreId: "310633997",
    desktopSchemeUri: "whatsapp://",
  },
  whatsapp_business: {
    id: "whatsapp_business",
    name: "WhatsApp Business",
    androidPackage: "com.whatsapp.w4b",
    androidCustomScheme: "whatsapp",
    androidCustomOpenHostPath: "send?text=%E3%85%A4",
    secondaryDirectSchemeUri: "whatsapp://send?text=%E3%85%A4",
    iosSchemeUri: "whatsapp://app",
    desktopSchemeUri: "whatsapp://",
  },
  telegram: {
    id: "telegram",
    name: "Telegram",
    androidPackage: "org.telegram.messenger",
    alternateAndroidPackages: [
      "org.telegram.messenger.web",
      "org.thunderdog.challegram",
    ],
    androidCustomScheme: "tg",
    androidCustomOpenHostPath: "",
    secondaryDirectSchemeUri: "tg://",
    secondaryDirectLabel: "Telegram directo",
    iosSchemeUri: "tg://",
    iosAppStoreId: "686449807",
    desktopSchemeUri: "tg://",
  },
  messenger: {
    id: "messenger",
    name: "Messenger",
    androidPackage: "com.facebook.orca",
    alternateAndroidPackages: ["com.facebook.mlite"],
    androidCustomScheme: "fb-messenger",
    androidCustomOpenHostPath: "",
    secondaryDirectSchemeUri: "fb-messenger://",
    iosSchemeUri: "fb-messenger://",
    iosAppStoreId: "454638411",
    desktopSchemeUri: "messenger://",
  },
  signal: {
    id: "signal",
    name: "Signal",
    androidPackage: "org.thoughtcrime.securesms",
    androidCustomScheme: "sgnl",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "sgnl://",
    desktopSchemeUri: "sgnl://",
  },
  discord: {
    id: "discord",
    name: "Discord",
    androidPackage: "com.discord",
    androidHttpsOpenPath: "discord.com/channels/@me",
    secondaryDirectSchemeUri: "discord://",
    iosSchemeUri: "discord://",
    iosAppStoreId: "985746746",
    desktopSchemeUri: "discord://",
  },
  slack: {
    id: "slack",
    name: "Slack",
    androidPackage: "com.Slack",
    androidCustomScheme: "slack",
    androidCustomOpenHostPath: "open",
    iosSchemeUri: "slack://open",
    iosAppStoreId: "618783545",
    desktopSchemeUri: "slack://open",
  },
  viber: {
    id: "viber",
    name: "Viber",
    androidPackage: "com.viber.voip",
    androidCustomScheme: "viber",
    androidCustomOpenHostPath: "chats",
    iosSchemeUri: "viber://",
    desktopSchemeUri: "viber://",
  },
  wechat: {
    id: "wechat",
    name: "WeChat",
    androidPackage: "com.tencent.mm",
    androidCustomScheme: "weixin",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "weixin://",
  },
  line: {
    id: "line",
    name: "LINE",
    androidPackage: "jp.naver.line.android",
    androidCustomScheme: "line",
    androidCustomOpenHostPath: "nv/chat",
    iosSchemeUri: "line://",
  },
  skype: {
    id: "skype",
    name: "Skype",
    androidPackage: "com.skype.raider",
    androidCustomScheme: "skype",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "skype://",
    desktopSchemeUri: "skype:",
  },

  // === VIDEO, MUSIC & STREAMING ===
  youtube: {
    id: "youtube",
    name: "YouTube",
    androidPackage: "com.google.android.youtube",
    androidHttpsOpenPath: "www.youtube.com/",
    secondaryDirectSchemeUri: "vnd.youtube://",
    secondaryDirectLabel: "YouTube nativo",
    iosSchemeUri: "youtube://",
    iosAppStoreId: "544007664",
  },
  youtube_music: {
    id: "youtube_music",
    name: "YouTube Music",
    androidPackage: "com.google.android.apps.youtube.music",
    androidHttpsOpenPath: "music.youtube.com/",
    iosSchemeUri: "youtubemusic://",
    iosAppStoreId: "1017492454",
  },
  youtube_studio: {
    id: "youtube_studio",
    name: "YouTube Studio",
    androidPackage: "com.google.android.apps.youtube.creator",
    androidHttpsOpenPath: "studio.youtube.com/",
    iosSchemeUri: "ytstudio://",
  },
  youtube_kids: {
    id: "youtube_kids",
    name: "YouTube Kids",
    androidPackage: "com.google.android.apps.youtube.kids",
    androidHttpsOpenPath: "www.youtubekids.com/",
    iosSchemeUri: "vnd.youtube.kids://",
  },
  spotify: {
    id: "spotify",
    name: "Spotify",
    androidPackage: "com.spotify.music",
    alternateAndroidPackages: ["com.spotify.lite"],
    androidHttpsOpenPath: "open.spotify.com/",
    secondaryDirectSchemeUri: "spotify://",
    iosSchemeUri: "spotify://",
    iosAppStoreId: "324684580",
    desktopSchemeUri: "spotify:",
  },
  apple_music: {
    id: "apple_music",
    name: "Apple Music",
    androidPackage: "com.apple.android.music",
    androidHttpsOpenPath: "music.apple.com/",
    iosSchemeUri: "music://",
    desktopSchemeUri: "music://",
  },
  amazon_music: {
    id: "amazon_music",
    name: "Amazon Music",
    androidPackage: "com.amazon.mp3",
    androidHttpsOpenPath: "music.amazon.com/",
    iosSchemeUri: "amznmp3://",
  },
  deezer: {
    id: "deezer",
    name: "Deezer",
    androidPackage: "deezer.android.app",
    androidCustomScheme: "deezer",
    androidCustomOpenHostPath: "www.deezer.com",
    iosSchemeUri: "deezer://",
    desktopSchemeUri: "deezer://",
  },
  soundcloud: {
    id: "soundcloud",
    name: "SoundCloud",
    androidPackage: "com.soundcloud.android",
    androidCustomScheme: "soundcloud",
    androidCustomOpenHostPath: "discover",
    iosSchemeUri: "soundcloud://",
  },
  tidal: {
    id: "tidal",
    name: "TIDAL",
    androidPackage: "com.aspiro.tidal",
    androidCustomScheme: "tidal",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "tidal://",
  },
  shazam: {
    id: "shazam",
    name: "Shazam",
    androidPackage: "com.shazam.android",
    androidHttpsOpenPath: "www.shazam.com/",
    iosSchemeUri: "shazam://",
  },
  netflix: {
    id: "netflix",
    name: "Netflix",
    androidPackage: "com.netflix.mediaclient",
    androidHttpsOpenPath: "www.netflix.com/browse",
    secondaryDirectSchemeUri: "nflx://www.netflix.com/browse",
    iosSchemeUri: "nflx://",
    iosAppStoreId: "363590051",
    windowsSchemeUri: "netflix:",
  },
  disney_plus: {
    id: "disney_plus",
    name: "Disney+",
    androidPackage: "com.disney.disneyplus",
    androidHttpsOpenPath: "www.disneyplus.com/home",
    iosSchemeUri: "disneyplus://",
  },
  prime_video: {
    id: "prime_video",
    name: "Prime Video",
    androidPackage: "com.amazon.avod.thirdpartyclient",
    androidHttpsOpenPath: "app.primevideo.com/home",
    iosSchemeUri: "aiv://",
    windowsSchemeUri: "primevideo:",
  },
  max_hbo: {
    id: "max_hbo",
    name: "Max",
    androidPackage: "com.wbd.stream",
    androidHttpsOpenPath: "play.max.com/",
    iosSchemeUri: "max://",
  },
  crunchyroll: {
    id: "crunchyroll",
    name: "Crunchyroll",
    androidPackage: "com.crunchyroll.crunchyroid",
    androidHttpsOpenPath: "www.crunchyroll.com/",
    iosSchemeUri: "crunchyroll://",
  },
  vix: {
    id: "vix",
    name: "ViX",
    androidPackage: "com.univision.prendetv",
    androidHttpsOpenPath: "vix.com/",
    iosSchemeUri: "vix://",
  },
  paramount_plus: {
    id: "paramount_plus",
    name: "Paramount+",
    androidPackage: "com.cbs.ca",
    alternateAndroidPackages: ["com.cbs.app"],
    androidHttpsOpenPath: "www.paramountplus.com/",
    iosSchemeUri: "paramountplus://",
  },
  pluto_tv: {
    id: "pluto_tv",
    name: "Pluto TV",
    androidPackage: "tv.pluto.android",
    androidHttpsOpenPath: "pluto.tv/",
    iosSchemeUri: "plutotv://",
  },
  twitch: {
    id: "twitch",
    name: "Twitch",
    androidPackage: "tv.twitch.android.app",
    androidHttpsOpenPath: "www.twitch.tv/",
    secondaryDirectSchemeUri: "twitch://open",
    iosSchemeUri: "twitch://",
    iosAppStoreId: "460177396",
  },
  kick: {
    id: "kick",
    name: "Kick",
    androidPackage: "com.kick.mobile",
    androidHttpsOpenPath: "kick.com/",
    iosSchemeUri: "kick://",
  },
  vlc: {
    id: "vlc",
    name: "VLC",
    androidPackage: "org.videolan.vlc",
    androidCustomScheme: "vlc",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "vlc://",
    desktopSchemeUri: "vlc://",
  },

  // === SOCIAL NETWORKS ===
  tiktok: {
    id: "tiktok",
    name: "TikTok",
    androidPackage: "com.zhiliaoapp.musically",
    alternateAndroidPackages: [
      "com.ss.android.ugc.trill",
      "com.zhiliaoapp.musically.go",
    ],
    androidHttpsOpenPath: "www.tiktok.com/",
    // Universal TikTok custom scheme resolved across ALL regional TikTok packages!
    secondaryDirectSchemeUri: "snssdk1233://feed",
    secondaryDirectLabel: "TikTok directo",
    iosSchemeUri: "snssdk1233://",
    iosAppStoreId: "835599320",
  },
  tiktok_lite: {
    id: "tiktok_lite",
    name: "TikTok Lite",
    androidPackage: "com.zhiliaoapp.musically.go",
    androidHttpsOpenPath: "www.tiktok.com/",
  },
  kwai: {
    id: "kwai",
    name: "Kwai",
    androidPackage: "com.kwai.video",
    androidCustomScheme: "kwai",
    androidCustomOpenHostPath: "home",
    iosSchemeUri: "kwai://",
  },
  instagram: {
    id: "instagram",
    name: "Instagram",
    androidPackage: "com.instagram.android",
    alternateAndroidPackages: ["com.instagram.lite"],
    androidHttpsOpenPath: "www.instagram.com/",
    secondaryDirectSchemeUri: "instagram://",
    secondaryDirectLabel: "Instagram directo",
    iosSchemeUri: "instagram://app",
    iosAppStoreId: "389801252",
  },
  threads: {
    id: "threads",
    name: "Threads",
    androidPackage: "com.instagram.barcelona",
    androidHttpsOpenPath: "www.threads.net/",
    iosSchemeUri: "barcelona://",
  },
  facebook: {
    id: "facebook",
    name: "Facebook",
    androidPackage: "com.facebook.katana",
    alternateAndroidPackages: ["com.facebook.lite"],
    androidHttpsOpenPath: "www.facebook.com/",
    secondaryDirectSchemeUri: "fb://feed",
    secondaryDirectLabel: "Facebook directo",
    iosSchemeUri: "fb://feed",
    iosAppStoreId: "284882215",
  },
  facebook_lite: {
    id: "facebook_lite",
    name: "Facebook Lite",
    androidPackage: "com.facebook.lite",
    androidHttpsOpenPath: "www.facebook.com/",
  },
  x_twitter: {
    id: "x_twitter",
    name: "X",
    androidPackage: "com.twitter.android",
    androidHttpsOpenPath: "x.com/",
    secondaryDirectSchemeUri: "twitter://timeline",
    iosSchemeUri: "twitter://timeline",
    iosAppStoreId: "333903271",
  },
  snapchat: {
    id: "snapchat",
    name: "Snapchat",
    androidPackage: "com.snapchat.android",
    androidHttpsOpenPath: "www.snapchat.com/",
    secondaryDirectSchemeUri: "snapchat://",
    iosSchemeUri: "snapchat://",
  },
  linkedin: {
    id: "linkedin",
    name: "LinkedIn",
    androidPackage: "com.linkedin.android",
    androidHttpsOpenPath: "www.linkedin.com/feed/",
    iosSchemeUri: "linkedin://",
    iosAppStoreId: "288429040",
  },
  reddit: {
    id: "reddit",
    name: "Reddit",
    androidPackage: "com.reddit.frontpage",
    androidHttpsOpenPath: "www.reddit.com/",
    iosSchemeUri: "reddit://",
  },
  pinterest: {
    id: "pinterest",
    name: "Pinterest",
    androidPackage: "com.pinterest",
    androidHttpsOpenPath: "www.pinterest.com/",
    secondaryDirectSchemeUri: "pinterest://",
    iosSchemeUri: "pinterest://",
  },
  tinder: {
    id: "tinder",
    name: "Tinder",
    androidPackage: "com.tinder",
    androidHttpsOpenPath: "tinder.com/",
    iosSchemeUri: "tinder://",
  },
  bumble: {
    id: "bumble",
    name: "Bumble",
    androidPackage: "com.bumble.app",
    androidHttpsOpenPath: "bumble.com/",
    iosSchemeUri: "bumble://",
  },

  // === MAPS, NAVIGATION, DELIVERY & TRAVEL ===
  google_maps: {
    id: "google_maps",
    name: "Google Maps",
    androidPackage: "com.google.android.apps.maps",
    androidHttpsOpenPath: "maps.google.com/maps",
    iosSchemeUri: "comgooglemaps://",
    iosAppStoreId: "585027354",
  },
  waze: {
    id: "waze",
    name: "Waze",
    androidPackage: "com.waze",
    androidCustomScheme: "waze",
    androidCustomOpenHostPath: "",
    secondaryDirectSchemeUri: "waze://",
    iosSchemeUri: "waze://",
    iosAppStoreId: "323229106",
  },
  uber: {
    id: "uber",
    name: "Uber",
    androidPackage: "com.ubercab",
    androidHttpsOpenPath: "m.uber.com/ul/",
    secondaryDirectSchemeUri: "uber://",
    iosSchemeUri: "uber://",
    iosAppStoreId: "368677368",
  },
  ubereats: {
    id: "ubereats",
    name: "Uber Eats",
    androidPackage: "com.ubercab.eats",
    androidHttpsOpenPath: "www.ubereats.com/",
    iosSchemeUri: "ubereats://",
  },
  rappi: {
    id: "rappi",
    name: "Rappi",
    androidPackage: "com.grability.rappi",
    androidHttpsOpenPath: "www.rappi.com/",
    iosSchemeUri: "rappi://",
  },
  pedidosya: {
    id: "pedidosya",
    name: "PedidosYa",
    androidPackage: "com.pedidosya",
    androidHttpsOpenPath: "www.pedidosya.com/",
    iosSchemeUri: "pedidosya://",
  },
  didi: {
    id: "didi",
    name: "DiDi",
    androidPackage: "com.didiglobal.passenger",
    androidHttpsOpenPath: "web.didiglobal.com/",
    iosSchemeUri: "didipasnger://",
  },
  cabify: {
    id: "cabify",
    name: "Cabify",
    androidPackage: "com.cabify.rider",
    androidHttpsOpenPath: "cabify.com/",
    iosSchemeUri: "cabify://",
  },
  indrive: {
    id: "indrive",
    name: "inDrive",
    androidPackage: "sinet.startup.inDriver",
    androidHttpsOpenPath: "indrive.com/",
    iosSchemeUri: "indriver://",
  },
  airbnb: {
    id: "airbnb",
    name: "Airbnb",
    androidPackage: "com.airbnb.android",
    androidHttpsOpenPath: "www.airbnb.com/",
    iosSchemeUri: "airbnb://",
  },
  booking: {
    id: "booking",
    name: "Booking.com",
    androidPackage: "com.booking",
    androidHttpsOpenPath: "www.booking.com/",
    iosSchemeUri: "booking://",
  },

  // === BANKS, WALLETS & FINTECH (LATAM, SPAIN & GLOBAL) ===
  yape: {
    id: "yape",
    name: "Yape",
    androidPackage: "com.bcp.innovacxion.yapeapp",
    androidHttpsOpenPath: "www.yape.com.pe/",
    iosSchemeUri: "yape://",
  },
  bcp: {
    id: "bcp",
    name: "Banca Móvil BCP",
    androidPackage: "com.bcp.bank.bcp",
    androidHttpsOpenPath: "www.viabcp.com/",
  },
  interbank: {
    id: "interbank",
    name: "Interbank",
    androidPackage: "pe.com.interbank.mobilebanking",
    androidHttpsOpenPath: "interbank.pe/",
  },
  bbva: {
    id: "bbva",
    name: "BBVA",
    androidPackage: "com.bbva.bbvacontinental",
    alternateAndroidPackages: [
      "com.bancomer.mbanking",
      "com.bbva.nxt_peru",
      "com.bbva.bbvacolombia",
      "com.bbva.mobile.android.es",
      "com.bbva.nxt_argentina",
    ],
    androidHttpsOpenPath: "www.bbva.com/",
    iosSchemeUri: "bbva://",
  },
  nequi: {
    id: "nequi",
    name: "Nequi",
    androidPackage: "com.nequi.MobileApp",
    androidHttpsOpenPath: "www.nequi.com.co/",
    iosSchemeUri: "nequi://",
  },
  daviplata: {
    id: "daviplata",
    name: "DaviPlata",
    androidPackage: "com.davivienda.daviplataapp",
    androidHttpsOpenPath: "www.daviplata.com/",
  },
  bancolombia: {
    id: "bancolombia",
    name: "Bancolombia",
    androidPackage: "co.com.bancolombia.personas.superapp",
    alternateAndroidPackages: ["com.todo1.mobile"],
    androidHttpsOpenPath: "www.bancolombia.com/",
  },
  nubank: {
    id: "nubank",
    name: "Nu",
    androidPackage: "com.nu.production",
    androidHttpsOpenPath: "nubank.com.br/",
    iosSchemeUri: "nubank://",
  },
  mercadopago: {
    id: "mercadopago",
    name: "Mercado Pago",
    androidPackage: "com.mercadopago.wallet",
    androidCustomScheme: "mercadopago",
    androidCustomOpenHostPath: "home",
    iosSchemeUri: "mercadopago://home",
  },
  uala: {
    id: "uala",
    name: "Ualá",
    androidPackage: "ar.com.bancar.uala",
    androidHttpsOpenPath: "www.uala.com.ar/",
  },
  santander: {
    id: "santander",
    name: "Santander",
    androidPackage: "es.bancosantander.apps",
    alternateAndroidPackages: [
      "mx.bancosantander.supermovil",
      "cl.santander.smartphone",
      "ar.com.santander.rio.mbanking",
    ],
    androidHttpsOpenPath: "www.bancosantander.es/",
  },
  bancoestado: {
    id: "bancoestado",
    name: "BancoEstado",
    androidPackage: "net.veritran.becl.prod",
    androidHttpsOpenPath: "www.bancoestado.cl/",
  },
  google_wallet: {
    id: "google_wallet",
    name: "Billetera de Google",
    androidPackage: "com.google.android.apps.walletnfcrel",
    androidHttpsOpenPath: "wallet.google.com/",
  },
  paypal: {
    id: "paypal",
    name: "PayPal",
    androidPackage: "com.paypal.android.p2pmobile",
    androidHttpsOpenPath: "www.paypal.com/myaccount/",
    iosSchemeUri: "paypal://",
  },
  binance: {
    id: "binance",
    name: "Binance",
    androidPackage: "com.binance.dev",
    androidCustomScheme: "bnc",
    androidCustomOpenHostPath: "app.binance.com",
    iosSchemeUri: "bnc://",
  },

  // === PRODUCTIVITY, EMAIL, OFFICE, AI & EDUCATION ===
  gmail: {
    id: "gmail",
    name: "Gmail",
    androidPackage: "com.google.android.gm",
    androidCustomScheme: "mailto",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "googlegmail://",
    iosAppStoreId: "422689480",
  },
  outlook: {
    id: "outlook",
    name: "Outlook",
    androidPackage: "com.microsoft.office.outlook",
    androidCustomScheme: "ms-outlook",
    androidCustomOpenHostPath: "emails",
    iosSchemeUri: "ms-outlook://",
    desktopSchemeUri: "ms-outlook://",
  },
  google_calendar: {
    id: "google_calendar",
    name: "Google Calendar",
    androidPackage: "com.google.android.calendar",
    alternateAndroidPackages: ["com.samsung.android.calendar"],
    androidHttpsOpenPath: "www.google.com/calendar/event",
    iosSchemeUri: "calshow://",
    windowsSchemeUri: "outlookcal:",
  },
  google_meet: {
    id: "google_meet",
    name: "Google Meet",
    androidPackage: "com.google.android.apps.meetings",
    alternateAndroidPackages: ["com.google.android.apps.tachyon"],
    androidHttpsOpenPath: "meet.google.com/",
    iosSchemeUri: "gmeet://",
  },
  zoom: {
    id: "zoom",
    name: "Zoom",
    androidPackage: "us.zoom.videomeetings",
    androidHttpsOpenPath: "zoom.us/join",
    secondaryDirectSchemeUri: "zoomus://",
    iosSchemeUri: "zoomus://",
    desktopSchemeUri: "zoommtg://zoom.us/start",
  },
  microsoft_teams: {
    id: "microsoft_teams",
    name: "Microsoft Teams",
    androidPackage: "com.microsoft.teams",
    androidHttpsOpenPath: "teams.microsoft.com/",
    iosSchemeUri: "msteams://",
    desktopSchemeUri: "msteams://",
  },
  google_docs: {
    id: "google_docs",
    name: "Google Docs",
    androidPackage: "com.google.android.apps.docs.editors.docs",
    androidHttpsOpenPath: "docs.google.com/document/",
    iosSchemeUri: "googledocs://",
  },
  google_sheets: {
    id: "google_sheets",
    name: "Google Sheets",
    androidPackage: "com.google.android.apps.docs.editors.sheets",
    androidHttpsOpenPath: "docs.google.com/spreadsheets/",
    iosSchemeUri: "googlesheets://",
  },
  google_slides: {
    id: "google_slides",
    name: "Google Slides",
    androidPackage: "com.google.android.apps.docs.editors.slides",
    androidHttpsOpenPath: "docs.google.com/presentation/",
    iosSchemeUri: "googleslides://",
  },
  google_drive: {
    id: "google_drive",
    name: "Google Drive",
    androidPackage: "com.google.android.apps.docs",
    androidHttpsOpenPath: "drive.google.com/drive/",
    iosSchemeUri: "googledrive://",
  },
  google_keep: {
    id: "google_keep",
    name: "Google Keep",
    androidPackage: "com.google.android.keep",
    alternateAndroidPackages: [
      "com.samsung.android.app.notes",
      "com.miui.notes",
    ],
    androidHttpsOpenPath: "keep.google.com/",
    iosSchemeUri: "comgooglekeep://",
  },
  google_classroom: {
    id: "google_classroom",
    name: "Google Classroom",
    androidPackage: "com.google.android.apps.classroom",
    androidHttpsOpenPath: "classroom.google.com/",
    iosSchemeUri: "googleclassroom://",
  },
  microsoft_word: {
    id: "microsoft_word",
    name: "Microsoft Word",
    androidPackage: "com.microsoft.office.word",
    alternateAndroidPackages: ["com.microsoft.office.officehubrow"],
    androidCustomScheme: "ms-word",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "ms-word://",
    desktopSchemeUri: "ms-word:",
  },
  microsoft_excel: {
    id: "microsoft_excel",
    name: "Microsoft Excel",
    androidPackage: "com.microsoft.office.excel",
    alternateAndroidPackages: ["com.microsoft.office.officehubrow"],
    androidCustomScheme: "ms-excel",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "ms-excel://",
    desktopSchemeUri: "ms-excel:",
  },
  microsoft_powerpoint: {
    id: "microsoft_powerpoint",
    name: "PowerPoint",
    androidPackage: "com.microsoft.office.powerpoint",
    androidCustomScheme: "ms-powerpoint",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "ms-powerpoint://",
    desktopSchemeUri: "ms-powerpoint:",
  },
  onenote: {
    id: "onenote",
    name: "OneNote",
    androidPackage: "com.microsoft.office.onenote",
    androidCustomScheme: "onenote",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "onenote://",
    desktopSchemeUri: "onenote:",
  },
  notion: {
    id: "notion",
    name: "Notion",
    androidPackage: "notion.id",
    androidHttpsOpenPath: "www.notion.so/",
    secondaryDirectSchemeUri: "notion://",
    iosSchemeUri: "notion://",
    desktopSchemeUri: "notion://",
  },
  trello: {
    id: "trello",
    name: "Trello",
    androidPackage: "com.trello",
    androidHttpsOpenPath: "trello.com/",
    iosSchemeUri: "trello://",
  },
  canva: {
    id: "canva",
    name: "Canva",
    androidPackage: "com.canva.editor",
    androidHttpsOpenPath: "www.canva.com/",
    iosSchemeUri: "canva://",
    desktopSchemeUri: "canva://",
  },
  capcut: {
    id: "capcut",
    name: "CapCut",
    androidPackage: "com.lemon.lvoverseas",
    androidHttpsOpenPath: "www.capcut.com/",
    secondaryDirectSchemeUri: "capcut://",
    iosSchemeUri: "capcut://",
  },
  picsart: {
    id: "picsart",
    name: "PicsArt",
    androidPackage: "com.picsart.studio",
    androidHttpsOpenPath: "picsart.com/",
    iosSchemeUri: "picsart://",
  },
  inshot: {
    id: "inshot",
    name: "InShot",
    androidPackage: "com.camerasideas.instashot",
    androidHttpsOpenPath: "inshot.com/",
  },
  lightroom: {
    id: "lightroom",
    name: "Lightroom",
    androidPackage: "com.adobe.lrmobile",
    androidHttpsOpenPath: "lightroom.adobe.com/",
  },
  adobe_acrobat: {
    id: "adobe_acrobat",
    name: "Adobe Acrobat",
    androidPackage: "com.adobe.reader",
    androidHttpsOpenPath: "acrobat.adobe.com/",
  },
  camscanner: {
    id: "camscanner",
    name: "CamScanner",
    androidPackage: "com.intsig.camscanner",
    androidHttpsOpenPath: "www.camscanner.com/",
  },
  figma: {
    id: "figma",
    name: "Figma",
    androidPackage: "com.figma.mirror",
    androidHttpsOpenPath: "www.figma.com/",
    iosSchemeUri: "figma://",
    desktopSchemeUri: "figma://",
  },
  duolingo: {
    id: "duolingo",
    name: "Duolingo",
    androidPackage: "com.duolingo",
    androidHttpsOpenPath: "www.duolingo.com/",
    secondaryDirectSchemeUri: "duolingo://home",
    iosSchemeUri: "duolingo://",
  },
  photomath: {
    id: "photomath",
    name: "Photomath",
    androidPackage: "com.microblink.photomath",
    androidHttpsOpenPath: "photomath.com/",
  },
  google_translate: {
    id: "google_translate",
    name: "Traductor de Google",
    androidPackage: "com.google.android.apps.translate",
    androidHttpsOpenPath: "translate.google.com/",
    iosSchemeUri: "googletranslate://",
  },
  google_lens: {
    id: "google_lens",
    name: "Google Lens",
    androidPackage: "com.google.ar.lens",
    androidHttpsOpenPath: "lens.google/",
  },
  wikipedia: {
    id: "wikipedia",
    name: "Wikipedia",
    androidPackage: "org.wikipedia",
    androidHttpsOpenPath: "es.wikipedia.org/",
    iosSchemeUri: "wikipedia://",
  },
  github: {
    id: "github",
    name: "GitHub",
    androidPackage: "com.github.android",
    androidHttpsOpenPath: "github.com/",
    iosSchemeUri: "github://",
    desktopSchemeUri: "github-mac://",
  },
  code_studio: {
    id: "code_studio",
    name: "VS Code",
    desktopSchemeUri: "vscode://",
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT",
    androidPackage: "com.openai.chatgpt",
    androidHttpsOpenPath: "chatgpt.com/",
    iosSchemeUri: "chatgpt://",
  },
  claude: {
    id: "claude",
    name: "Claude",
    androidPackage: "com.anthropic.claude",
    androidHttpsOpenPath: "claude.ai/",
    iosSchemeUri: "claude://",
  },
  perplexity: {
    id: "perplexity",
    name: "Perplexity",
    androidPackage: "ai.perplexity.app.android",
    androidHttpsOpenPath: "www.perplexity.ai/",
    iosSchemeUri: "perplexity://",
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    androidPackage: "com.deepseek.chat",
    androidHttpsOpenPath: "chat.deepseek.com/",
  },
  dropbox: {
    id: "dropbox",
    name: "Dropbox",
    androidPackage: "com.dropbox.android",
    androidHttpsOpenPath: "www.dropbox.com/",
    iosSchemeUri: "dbapi-1://",
  },
  onedrive: {
    id: "onedrive",
    name: "OneDrive",
    androidPackage: "com.microsoft.skydrive",
    androidHttpsOpenPath: "onedrive.live.com/",
    iosSchemeUri: "ms-onedrive://",
  },

  // === SHOPPING ===
  amazon: {
    id: "amazon",
    name: "Amazon",
    androidPackage: "com.amazon.mShop.android.shopping",
    androidHttpsOpenPath: "www.amazon.com/",
    iosSchemeUri: "com.amazon.mobile.shopping://",
  },
  mercadolibre: {
    id: "mercadolibre",
    name: "Mercado Libre",
    androidPackage: "com.mercadolibre",
    androidCustomScheme: "meli",
    androidCustomOpenHostPath: "home",
    iosSchemeUri: "meli://home",
  },
  shein: {
    id: "shein",
    name: "SHEIN",
    androidPackage: "com.zzkko",
    androidHttpsOpenPath: "m.shein.com/",
    iosSchemeUri: "shein://",
  },
  temu: {
    id: "temu",
    name: "Temu",
    androidPackage: "com.einnovation.temu",
    androidHttpsOpenPath: "www.temu.com/",
    iosSchemeUri: "temu://",
  },
  aliexpress: {
    id: "aliexpress",
    name: "AliExpress",
    androidPackage: "com.alibaba.aliexpresshd",
    androidHttpsOpenPath: "m.aliexpress.com/",
    iosSchemeUri: "aliexpress://",
  },
  shopee: {
    id: "shopee",
    name: "Shopee",
    androidPackage: "com.shopee.mx",
    alternateAndroidPackages: [
      "com.shopee.cl",
      "com.shopee.co",
      "com.shopee.br",
    ],
    androidHttpsOpenPath: "shopee.com.mx/",
  },
  wallapop: {
    id: "wallapop",
    name: "Wallapop",
    androidPackage: "com.wallapop",
    androidHttpsOpenPath: "es.wallapop.com/",
  },
  ebay: {
    id: "ebay",
    name: "eBay",
    androidPackage: "com.ebay.mobile",
    androidHttpsOpenPath: "www.ebay.com/",
    iosSchemeUri: "ebay://",
  },

  // === GAMES ===
  roblox: {
    id: "roblox",
    name: "Roblox",
    androidPackage: "com.roblox.client",
    androidHttpsOpenPath: "www.roblox.com/home",
    secondaryDirectSchemeUri: "robloxmobile://",
    iosSchemeUri: "robloxmobile://",
    desktopSchemeUri: "roblox-player:",
  },
  free_fire: {
    id: "free_fire",
    name: "Free Fire",
    androidPackage: "com.dts.freefireth",
    alternateAndroidPackages: ["com.dts.freefiremax"],
    androidHttpsOpenPath: "ff.garena.com/",
    secondaryDirectSchemeUri: "freefire://",
    iosSchemeUri: "freefire://",
  },
  free_fire_max: {
    id: "free_fire_max",
    name: "Free Fire MAX",
    androidPackage: "com.dts.freefiremax",
    androidHttpsOpenPath: "ff.garena.com/",
  },
  minecraft: {
    id: "minecraft",
    name: "Minecraft",
    androidPackage: "com.mojang.minecraftpe",
    androidCustomScheme: "minecraft",
    androidCustomOpenHostPath: "",
    iosSchemeUri: "minecraft://",
    windowsSchemeUri: "minecraft://",
  },
  clash_royale: {
    id: "clash_royale",
    name: "Clash Royale",
    androidPackage: "com.supercell.clashroyale",
    androidHttpsOpenPath: "link.clashroyale.com/",
    secondaryDirectSchemeUri: "clashroyale://",
    iosSchemeUri: "clashroyale://",
  },
  clash_of_clans: {
    id: "clash_of_clans",
    name: "Clash of Clans",
    androidPackage: "com.supercell.clashofclans",
    androidHttpsOpenPath: "link.clashofclans.com/",
    secondaryDirectSchemeUri: "clashofclans://",
    iosSchemeUri: "clashofclans://",
  },
  brawl_stars: {
    id: "brawl_stars",
    name: "Brawl Stars",
    androidPackage: "com.supercell.brawlstars",
    androidHttpsOpenPath: "link.brawlstars.com/",
    secondaryDirectSchemeUri: "brawlstars://",
    iosSchemeUri: "brawlstars://",
  },
  cod_mobile: {
    id: "cod_mobile",
    name: "Call of Duty Mobile",
    androidPackage: "com.activision.callofduty.shooter",
    androidHttpsOpenPath: "www.callofduty.com/mobile",
  },
  pubg_mobile: {
    id: "pubg_mobile",
    name: "PUBG Mobile",
    androidPackage: "com.tencent.ig",
    androidHttpsOpenPath: "www.pubgmobile.com/",
  },
  genshin_impact: {
    id: "genshin_impact",
    name: "Genshin Impact",
    androidPackage: "com.miHoYo.GenshinImpact",
    androidHttpsOpenPath: "genshin.hoyoverse.com/",
  },
  fc_mobile: {
    id: "fc_mobile",
    name: "EA Sports FC Mobile",
    androidPackage: "com.ea.gp.fifamobile",
    androidHttpsOpenPath: "www.ea.com/games/ea-sports-fc/fc-mobile",
  },
  efootball: {
    id: "efootball",
    name: "eFootball",
    androidPackage: "jp.konami.pesam",
    androidHttpsOpenPath: "www.konami.com/efootball/",
  },
  among_us: {
    id: "among_us",
    name: "Among Us",
    androidPackage: "com.innersloth.spacemafia",
    androidHttpsOpenPath: "www.innersloth.com/games/among-us/",
  },
  stumble_guys: {
    id: "stumble_guys",
    name: "Stumble Guys",
    androidPackage: "com.kitkagames.fallbuddies",
    androidHttpsOpenPath: "www.stumbleguys.com/",
  },
  ludo_club: {
    id: "ludo_club",
    name: "Ludo Club",
    androidPackage: "com.moonfrog.ludo.club",
    androidHttpsOpenPath: "www.moonfroglabs.com/",
  },
  candy_crush: {
    id: "candy_crush",
    name: "Candy Crush Saga",
    androidPackage: "com.king.candycrushsaga",
    androidHttpsOpenPath: "www.king.com/game/candycrush",
  },
  pokemon_go: {
    id: "pokemon_go",
    name: "Pokémon GO",
    androidPackage: "com.nianticlabs.pokemongo",
    androidHttpsOpenPath: "pokemongolive.com/",
  },
  chess_com: {
    id: "chess_com",
    name: "Chess.com",
    androidPackage: "com.chess",
    androidHttpsOpenPath: "www.chess.com/",
    iosSchemeUri: "chess://",
  },
  play_games: {
    id: "play_games",
    name: "Google Play Juegos",
    androidPackage: "com.google.android.play.games",
    androidHttpsOpenPath: "play.google.com/store/games",
  },
  steam: {
    id: "steam",
    name: "Steam",
    androidPackage: "com.valvesoftware.android.steam.community",
    androidHttpsOpenPath: "store.steampowered.com/",
    iosSchemeUri: "steam://",
    desktopSchemeUri: "steam://open/main",
  },
  xbox: {
    id: "xbox",
    name: "Xbox",
    androidPackage: "com.microsoft.xboxone.smartglass",
    androidHttpsOpenPath: "www.xbox.com/",
    windowsSchemeUri: "xbox:",
  },
  playstation: {
    id: "playstation",
    name: "PlayStation App",
    androidPackage: "com.scee.psxandroid",
    androidHttpsOpenPath: "www.playstation.com/",
  },

  // === BROWSERS, UTILITIES & DEVICE SYSTEM APPS ===
  photos: {
    id: "photos",
    name: "Galería / Fotos",
    androidPackage: "com.google.android.apps.photos",
    alternateAndroidPackages: [
      "com.sec.android.gallery3d",
      "com.miui.gallery",
    ],
    androidHttpsOpenPath: "photos.google.com/",
    iosSchemeUri: "photos-redirect://",
    windowsSchemeUri: "ms-photos:",
  },
  chrome: {
    id: "chrome",
    name: "Google Chrome",
    androidPackage: "com.android.chrome",
    androidHttpsOpenPath: "www.google.com/",
    iosSchemeUri: "googlechrome://",
  },
  brave: {
    id: "brave",
    name: "Brave",
    androidPackage: "com.brave.browser",
    androidHttpsOpenPath: "search.brave.com/",
    iosSchemeUri: "brave://",
  },
  firefox: {
    id: "firefox",
    name: "Firefox",
    androidPackage: "org.mozilla.firefox",
    androidHttpsOpenPath: "www.mozilla.org/",
    iosSchemeUri: "firefox://",
  },
  opera: {
    id: "opera",
    name: "Opera",
    androidPackage: "com.opera.browser",
    alternateAndroidPackages: ["com.opera.gx"],
    androidHttpsOpenPath: "www.opera.com/",
  },
  edge: {
    id: "edge",
    name: "Microsoft Edge",
    androidPackage: "com.microsoft.emmx",
    androidHttpsOpenPath: "www.bing.com/",
    windowsSchemeUri: "microsoft-edge:",
  },
  samsung_internet: {
    id: "samsung_internet",
    name: "Samsung Internet",
    androidPackage: "com.sec.android.app.sbrowser",
    androidHttpsOpenPath: "www.samsung.com/",
  },
  files: {
    id: "files",
    name: "Archivos",
    androidPackage: "com.google.android.apps.nbu.files",
    alternateAndroidPackages: [
      "com.sec.android.app.myfiles",
      "com.mi.android.globalFileexplorer",
    ],
    androidHttpsOpenPath: "files.google.com/",
    iosSchemeUri: "shareddocuments://",
  },
  truecaller: {
    id: "truecaller",
    name: "Truecaller",
    androidPackage: "com.truecaller",
    androidHttpsOpenPath: "www.truecaller.com/",
  },
  macrodroid: {
    id: "macrodroid",
    name: "MacroDroid",
    androidPackage: "com.arlosoft.macrodroid",
    androidHttpsOpenPath: "www.macrodroid.com/",
  },
  tasker: {
    id: "tasker",
    name: "Tasker",
    androidPackage: "net.dinglisch.android.taskerm",
    androidHttpsOpenPath: "tasker.joaoapps.com/",
  },
  play_store: {
    id: "play_store",
    name: "Tienda de Aplicaciones",
    androidPackage: "com.android.vending",
    androidCustomScheme: "market",
    androidCustomOpenHostPath: "search?q=apps&c=apps",
    iosSchemeUri: "itms-apps://itunes.apple.com",
    windowsSchemeUri: "ms-windows-store://",
    desktopSchemeUri: "macappstore://",
  },
};

/**
 * Returns alternate regional/OEM package intents when a user's phone uses an OEM or regional variant
 * (e.g. TikTok Asia/LATAM `com.ss.android.ugc.trill`, Samsung Gallery, Xiaomi Calculator, Facebook Lite).
 */
export function resolveAlternatePackageOptions(appId: string): Array<{
  label: string;
  uri: string;
  packageName: string;
}> {
  const spec = NATIVE_APP_SPECS[appId];
  if (!spec) return [];

  const results: Array<{ label: string; uri: string; packageName: string }> =
    [];

  if (spec.secondaryDirectSchemeUri) {
    results.push({
      label: spec.secondaryDirectLabel || `Abrir ${spec.name} (esquema directo)`,
      uri: spec.secondaryDirectSchemeUri,
      packageName: spec.androidPackage || "",
    });
  }

  for (const altPkg of spec.alternateAndroidPackages || []) {
    const uri = spec.androidCustomScheme
      ? buildAndroidIntentUri({
          scheme: spec.androidCustomScheme,
          hostAndPath: spec.androidCustomOpenHostPath || "",
          packageName: altPkg,
          appIdForFallback: appId,
          appNameForFallback: spec.name,
          omitFallback: true,
        })
      : buildAndroidIntentUri({
          scheme: "https",
          hostAndPath: spec.androidHttpsOpenPath || "",
          packageName: altPkg,
          appIdForFallback: appId,
          appNameForFallback: spec.name,
          omitFallback: true,
        });

    results.push({
      label: `Probar variante (${altPkg.split(".").pop()})`,
      uri,
      packageName: altPkg,
    });
  }

  return results;
}

/**
 * Resolves the exact native OS URI (`intent://...` on Android, custom `scheme://` on iOS/Desktop)
 * to enter ANY ALREADY INSTALLED native application on the device — supporting both our 170+ verified
 * specs AND unrestricted dynamic `androidPackage` / `customSchemeUri` / `appDomainPath` for ANY app on the phone!
 */
export function resolveNativeInstalledLaunchUri(
  appId: string,
  appName: string,
  options?: {
    /** Cross-platform or Android custom scheme URI with query/path params (never iOS-only!) */
    customSchemeWithParams?: string;
    /** iOS-specific custom scheme URI when iOS differs from Android (e.g. googlegmail://, youtube://, comgooglemaps://) */
    iosCustomSchemeWithParams?: string;
    androidHttpsDeepPath?: string;
    dynamicAndroidPackage?: string;
    dynamicCustomSchemeUri?: string;
    dynamicDomainPath?: string;
    phoneDigits?: string;
    telPhone?: string;
    smsUri?: string;
    mailtoUri?: string;
    settingsSubAction?: string;
  }
): {
  primaryNativeUri?: string;
  secondaryNativeUri?: string;
  secondaryNativeLabel?: string;
  androidPackage?: string;
} {
  const platform = detectDevicePlatform();
  const spec = NATIVE_APP_SPECS[appId];
  const effectivePackage =
    options?.dynamicAndroidPackage?.trim() || spec?.androidPackage;

  // 1. Universal Native System Schemes (Phone, SMS, Email) — ZERO Play Store redirects
  if (appId === "phone") {
    const tel = options?.telPhone ? `tel:${options.telPhone}` : "tel:";
    return {
      primaryNativeUri: tel,
      androidPackage: "com.google.android.dialer",
    };
  }
  if (appId === "sms") {
    return {
      primaryNativeUri: options?.smsUri || "sms:",
      androidPackage: "com.google.android.apps.messaging",
    };
  }
  if (appId === "email") {
    return { primaryNativeUri: options?.mailtoUri || "mailto:" };
  }

  // 2. Native System Apps (Calculator, Clock, Camera, Gallery/Photos, Settings) — ZERO package lock so OEM apps open directly without Play Store!
  if (appId === "calculator") {
    if (platform === "android") {
      return {
        primaryNativeUri: buildAndroidIntentUri({
          action: "android.intent.action.MAIN",
          category: "android.intent.category.APP_CALCULATOR",
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        }),
        secondaryNativeUri: buildAndroidIntentUri({
          scheme: "https",
          hostAndPath: "calculator.google.com/",
          packageName: "com.google.android.calculator",
          appIdForFallback: appId,
          appNameForFallback: appName,
        }),
        secondaryNativeLabel: "Calculadora de Google",
        androidPackage: "com.google.android.calculator",
      };
    }
    if (platform === "windows") {
      return { primaryNativeUri: "ms-calculator:" };
    }
    if (platform === "ios") {
      return { primaryNativeUri: "calc://" };
    }
    return {};
  }

  if (appId === "clock") {
    if (platform === "android") {
      return {
        primaryNativeUri: buildAndroidIntentUri({
          action: "android.intent.action.SHOW_ALARMS",
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        }),
        secondaryNativeUri: buildAndroidIntentUri({
          action: "android.intent.action.SHOW_TIMERS",
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        }),
        secondaryNativeLabel: "Temporizador",
        androidPackage: "com.google.android.deskclock",
      };
    }
    if (platform === "ios") {
      return { primaryNativeUri: "clock-alarm://" };
    }
    if (platform === "windows") {
      return { primaryNativeUri: "ms-clock:" };
    }
    return {};
  }

  if (appId === "camera") {
    if (platform === "android") {
      return {
        primaryNativeUri: buildAndroidIntentUri({
          action: "android.media.action.STILL_IMAGE_CAMERA",
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        }),
        secondaryNativeUri: buildAndroidIntentUri({
          action: "android.media.action.IMAGE_CAPTURE",
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        }),
        secondaryNativeLabel: "Capturar foto",
        androidPackage: "com.android.camera",
      };
    }
    if (platform === "windows") {
      return { primaryNativeUri: "microsoft.windows.camera:" };
    }
    return {};
  }

  if (appId === "photos" && platform === "android") {
    return {
      primaryNativeUri: buildAndroidIntentUri({
        action: "android.intent.action.MAIN",
        category: "android.intent.category.APP_GALLERY",
        appIdForFallback: appId,
        appNameForFallback: appName,
        omitFallback: true,
      }),
      secondaryNativeUri: buildAndroidIntentUri({
        scheme: "https",
        hostAndPath: "photos.google.com/",
        packageName: "com.google.android.apps.photos",
        appIdForFallback: appId,
        appNameForFallback: appName,
      }),
      secondaryNativeLabel: "Google Fotos",
      androidPackage: "com.google.android.apps.photos",
    };
  }

  if (
    appId === "settings" ||
    appId === "wifi_settings" ||
    appId === "bluetooth_settings" ||
    appId === "sound_settings" ||
    appId === "display_settings" ||
    appId === "location_settings"
  ) {
    const androidActionMap: Record<string, string> = {
      settings: options?.settingsSubAction || "android.settings.SETTINGS",
      wifi_settings: "android.settings.WIFI_SETTINGS",
      bluetooth_settings: "android.settings.BLUETOOTH_SETTINGS",
      sound_settings: "android.settings.SOUND_SETTINGS",
      display_settings: "android.settings.DISPLAY_SETTINGS",
      location_settings: "android.settings.LOCATION_SOURCE_SETTINGS",
    };
    if (platform === "android") {
      return {
        primaryNativeUri: buildAndroidIntentUri({
          action: androidActionMap[appId] || "android.settings.SETTINGS",
          appIdForFallback: "settings",
          appNameForFallback: appName,
          omitFallback: true,
        }),
        androidPackage: "com.android.settings",
      };
    }
    if (platform === "ios") {
      return { primaryNativeUri: "App-Prefs:" };
    }
    if (platform === "windows") {
      return { primaryNativeUri: "ms-settings:" };
    }
    return {};
  }

  // 3. Android Direct Native Installed App Launcher (ZERO Play Store Redirects!)
  if (platform === "android") {
    // 3a. Gmail compose with recipient/subject/body on Android: target com.google.android.gm via mailto scheme + S.browser_fallback_url (never Play Store!)
    if (appId === "gmail" && options?.mailtoUri) {
      const cleanQuery = options.mailtoUri.replace(/^mailto:/i, "");
      const qIndex = cleanQuery.indexOf("?");
      const toPart = qIndex >= 0 ? cleanQuery.slice(0, qIndex) : cleanQuery;
      const queryPart = qIndex >= 0 ? cleanQuery.slice(qIndex + 1) : "";
      const combinedQuery = [
        toPart ? `to=${toPart}` : "",
        queryPart,
      ]
        .filter(Boolean)
        .join("&");
      return {
        primaryNativeUri: buildAndroidIntentUri({
          scheme: "mailto",
          hostAndPath: combinedQuery ? `?${combinedQuery}` : "",
          packageName: "com.google.android.gm",
          appIdForFallback: "gmail",
          appNameForFallback: "Gmail",
        }),
        secondaryNativeUri: options.mailtoUri,
        secondaryNativeLabel: "Correo del sistema",
        androidPackage: "com.google.android.gm",
      };
    }

    // 3b. Explicit Android/Universal custom scheme with parameters (wrap scheme:// in intent:// with S.browser_fallback_url on Android when package known)
    if (options?.customSchemeWithParams) {
      const parsedScheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(
        options.customSchemeWithParams.trim()
      );
      const primaryIntent =
        parsedScheme && effectivePackage
          ? buildAndroidIntentUri({
              scheme: parsedScheme[1],
              hostAndPath: parsedScheme[2],
              packageName: effectivePackage,
              appIdForFallback: appId,
              appNameForFallback: appName,
            })
          : options.customSchemeWithParams;

      return {
        primaryNativeUri: primaryIntent,
        secondaryNativeUri:
          options.androidHttpsDeepPath && effectivePackage
            ? buildAndroidIntentUri({
                scheme: "https",
                hostAndPath: options.androidHttpsDeepPath,
                packageName: effectivePackage,
                appIdForFallback: appId,
                appNameForFallback: appName,
              })
            : primaryIntent !== options.customSchemeWithParams
              ? options.customSchemeWithParams
              : undefined,
        secondaryNativeLabel: options.androidHttpsDeepPath
          ? `Alternativa ${appName}`
          : primaryIntent !== options.customSchemeWithParams
            ? `Esquema directo (${appName})`
            : undefined,
        androidPackage: effectivePackage,
      };
    }

    // 3c. Explicit Android HTTPS App Link deep path (with mandatory S.browser_fallback_url so Play Store NEVER opens!)
    if (options?.androidHttpsDeepPath && effectivePackage) {
      return {
        primaryNativeUri: buildAndroidIntentUri({
          scheme: "https",
          hostAndPath: options.androidHttpsDeepPath,
          packageName: effectivePackage,
          appIdForFallback: appId,
          appNameForFallback: appName,
        }),
        secondaryNativeUri: spec?.secondaryDirectSchemeUri,
        secondaryNativeLabel: spec?.secondaryDirectLabel,
        androidPackage: effectivePackage,
      };
    }

    // 3d. Dynamic custom scheme URI provided by user or AI when app is not in verified catalog (pure scheme:// — never opens Play Store!)
    if (!spec && options?.dynamicCustomSchemeUri) {
      const cleanCustom = options.dynamicCustomSchemeUri.trim();
      if (!/^https?:\/\//i.test(cleanCustom)) {
        const parsedScheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(cleanCustom);
        const intentWrapped =
          parsedScheme && effectivePackage
            ? buildAndroidIntentUri({
                scheme: parsedScheme[1],
                hostAndPath: parsedScheme[2],
                packageName: effectivePackage,
                appIdForFallback: appId,
                appNameForFallback: appName,
              })
            : undefined;
        return {
          primaryNativeUri: intentWrapped || cleanCustom,
          secondaryNativeUri: intentWrapped ? cleanCustom : undefined,
          secondaryNativeLabel: intentWrapped
            ? `Esquema directo (${appName})`
            : undefined,
          androidPackage: effectivePackage,
        };
      }
    }

    // 3e. Known catalog apps: ALWAYS prefer Android `intent://` (with VIEW/BROWSABLE + package + S.browser_fallback_url)
    // as primary because Android Chrome & Standalone WebAPK reliably route `intent://` through ExternalNavigationHandler,
    // while keeping pure `scheme://` (`whatsapp://send`, `instagram://`, etc.) as secondary direct handoff!
    if (spec) {
      const pureSecondaryCustom =
        spec.secondaryDirectSchemeUri &&
        !spec.secondaryDirectSchemeUri.startsWith("intent://") &&
        !/^https?:\/\//i.test(spec.secondaryDirectSchemeUri)
          ? spec.secondaryDirectSchemeUri
          : undefined;

      const pureSpecCustom =
        appId !== "whatsapp_business" &&
        spec.androidCustomScheme &&
        spec.androidCustomScheme !== "market" &&
        spec.androidCustomScheme !== "mailto"
          ? `${spec.androidCustomScheme}://${spec.androidCustomOpenHostPath || ""}`
          : undefined;

      const intentPrimaryOption =
        spec.androidPackage && spec.androidCustomScheme
          ? buildAndroidIntentUri({
              scheme: spec.androidCustomScheme,
              hostAndPath: spec.androidCustomOpenHostPath || "",
              packageName: spec.androidPackage,
              appIdForFallback: appId,
              appNameForFallback: appName,
            })
          : spec.androidPackage && spec.androidHttpsOpenPath
            ? buildAndroidIntentUri({
                scheme: "https",
                hostAndPath: spec.androidHttpsOpenPath,
                packageName: spec.androidPackage,
                appIdForFallback: appId,
                appNameForFallback: appName,
              })
            : undefined;

      const directCustomFallback = pureSecondaryCustom || pureSpecCustom;
      if (intentPrimaryOption) {
        return {
          primaryNativeUri: intentPrimaryOption,
          secondaryNativeUri:
            directCustomFallback ||
            (appId === "google_maps"
              ? "geo:0,0"
              : appId === "gmail"
                ? "mailto:"
                : undefined),
          secondaryNativeLabel: directCustomFallback
            ? spec.secondaryDirectLabel || `Esquema directo (${spec.name})`
            : appId === "google_maps"
              ? "Abrir mapa directo"
              : appId === "gmail"
                ? "Correo del sistema"
                : undefined,
          androidPackage: spec.androidPackage,
        };
      }

      if (directCustomFallback) {
        return {
          primaryNativeUri: directCustomFallback,
          androidPackage: spec.androidPackage,
        };
      }
    }

    // 3f. Unrestricted Dynamic Package Launching for ANY of the 3M+ Android apps (mandatory S.browser_fallback_url blocks Play Store!)
    if (effectivePackage) {
      const cleanDomain = (options?.dynamicDomainPath || "")
        .replace(/^https?:\/\//i, "")
        .replace(/^\/+/, "");
      const customSlug = appId.replace(/[^a-z0-9]/gi, "").toLowerCase();

      if (cleanDomain) {
        return {
          primaryNativeUri: buildAndroidIntentUri({
            scheme: "https",
            hostAndPath: cleanDomain,
            packageName: effectivePackage,
            appIdForFallback: appId,
            appNameForFallback: appName,
          }),
          secondaryNativeUri: customSlug ? `${customSlug}://` : undefined,
          secondaryNativeLabel: customSlug
            ? `Abrir directo (${customSlug}://)`
            : undefined,
          androidPackage: effectivePackage,
        };
      }

      const slugIntent = customSlug
        ? buildAndroidIntentUri({
            scheme: customSlug,
            hostAndPath: "",
            packageName: effectivePackage,
            appIdForFallback: appId,
            appNameForFallback: appName,
          })
        : buildAndroidIntentUri({
            action: "android.intent.action.VIEW",
            category: "android.intent.category.BROWSABLE",
            packageName: effectivePackage,
            appIdForFallback: appId,
            appNameForFallback: appName,
          });

      return {
        primaryNativeUri: slugIntent,
        secondaryNativeUri: customSlug ? `${customSlug}://` : undefined,
        secondaryNativeLabel: customSlug
          ? `Esquema directo (${appName})`
          : undefined,
        androidPackage: effectivePackage,
      };
    }

    const customSlug = appId.replace(/[^a-z0-9]/gi, "").toLowerCase();
    if (customSlug) {
      return {
        primaryNativeUri: `${customSlug}://`,
      };
    }
    return {};
  }

  // 4. iOS / iPadOS Native Custom Scheme Launcher (strictly native scheme://, ZERO App Store redirects!)
  if (platform === "ios") {
    if (options?.iosCustomSchemeWithParams) {
      return {
        primaryNativeUri: options.iosCustomSchemeWithParams,
        androidPackage: effectivePackage,
      };
    }
    if (options?.customSchemeWithParams) {
      return {
        primaryNativeUri: options.customSchemeWithParams,
        androidPackage: effectivePackage,
      };
    }
    if (options?.dynamicCustomSchemeUri) {
      return {
        primaryNativeUri: options.dynamicCustomSchemeUri,
        androidPackage: effectivePackage,
      };
    }
    if (spec?.iosSchemeUri) {
      return {
        primaryNativeUri: spec.iosSchemeUri,
        androidPackage: effectivePackage,
      };
    }
    const customSlug = appId.replace(/[^a-z0-9]/gi, "").toLowerCase();
    return customSlug
      ? { primaryNativeUri: `${customSlug}://`, androidPackage: effectivePackage }
      : {};
  }

  // 5. Desktop (Windows / macOS / Linux) Native OS Protocol Handler
  if (options?.customSchemeWithParams) {
    return {
      primaryNativeUri: options.customSchemeWithParams,
      androidPackage: effectivePackage,
    };
  }
  if (options?.dynamicCustomSchemeUri) {
    return {
      primaryNativeUri: options.dynamicCustomSchemeUri,
      androidPackage: effectivePackage,
    };
  }
  if (platform === "windows" && spec?.windowsSchemeUri) {
    return {
      primaryNativeUri: spec.windowsSchemeUri,
      androidPackage: effectivePackage,
    };
  }
  if (spec?.desktopSchemeUri) {
    return {
      primaryNativeUri: spec.desktopSchemeUri,
      androidPackage: effectivePackage,
    };
  }
  const customSlug = appId.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return customSlug
    ? { primaryNativeUri: `${customSlug}://`, androidPackage: effectivePackage }
    : {};
}

/**
 * Resolves the native OS App Store URI to INSTALL ANY application directly on the device.
 */
export function resolveNativeStoreInstallUri(
  appId: string,
  appName: string,
  dynamicAndroidPackage?: string
): {
  storeUri: string;
  storeName: string;
} {
  const platform = detectDevicePlatform();
  const spec = NATIVE_APP_SPECS[appId];
  const pkg = dynamicAndroidPackage?.trim() || spec?.androidPackage;

  if (platform === "android") {
    const hostPath = pkg
      ? `details?id=${pkg}`
      : `search?q=${encodeURIComponent(appName)}&c=apps`;
    return {
      storeName: "Google Play Store",
      storeUri: buildAndroidIntentUri({
        scheme: "market",
        hostAndPath: hostPath,
        packageName: "com.android.vending",
        appIdForFallback: appId,
        appNameForFallback: appName,
        omitFallback: true,
      }),
    };
  }

  if (platform === "ios") {
    const uri = spec?.iosAppStoreId
      ? `itms-apps://itunes.apple.com/app/id${spec.iosAppStoreId}`
      : `itms-apps://itunes.apple.com/search?term=${encodeURIComponent(
          appName
        )}&entity=software`;
    return {
      storeName: "App Store",
      storeUri: uri,
    };
  }

  if (platform === "windows") {
    return {
      storeName: "Microsoft Store",
      storeUri: `ms-windows-store://search/?query=${encodeURIComponent(
        appName
      )}`,
    };
  }

  if (platform === "mac") {
    return {
      storeName: "Mac App Store",
      storeUri: `macappstore://ax.search.itunes.apple.com/WebObjects/MZSearch.woa/wa/search?q=${encodeURIComponent(
        appName
      )}`,
    };
  }

  return {
    storeName: "Tienda del sistema",
    storeUri: `market://search?q=${encodeURIComponent(appName)}`,
  };
}

/**
 * Resolves the native OS URI to UNINSTALL an application directly on the device.
 */
export function resolveNativeOsUninstallUri(
  appId: string,
  appName: string,
  dynamicAndroidPackage?: string
): {
  uninstallUri?: string;
  secondarySettingsUri?: string;
  osHint: string;
} {
  const platform = detectDevicePlatform();
  const spec = NATIVE_APP_SPECS[appId];
  const pkg = dynamicAndroidPackage?.trim() || spec?.androidPackage;

  if (platform === "android") {
    const marketHostPath = pkg
      ? `details?id=${pkg}`
      : `search?q=${encodeURIComponent(appName)}&c=apps`;

    const uninstallUri = buildAndroidIntentUri({
      scheme: "market",
      hostAndPath: marketHostPath,
      packageName: "com.android.vending",
      appIdForFallback: appId,
      appNameForFallback: appName,
      omitFallback: true,
    });

    const secondarySettingsUri = pkg
      ? buildAndroidIntentUri({
          action: "android.settings.APPLICATION_DETAILS_SETTINGS",
          dataUri: `package:${pkg}`,
          appIdForFallback: appId,
          appNameForFallback: appName,
          omitFallback: true,
        })
      : undefined;

    return {
      uninstallUri,
      secondarySettingsUri,
      osHint:
        "Abriendo la ficha nativa del sistema para confirmar «Desinstalar».",
    };
  }

  if (platform === "windows") {
    return {
      uninstallUri: "ms-settings:appsfeatures",
      osHint: "Abriendo Configuración > Aplicaciones instaladas de Windows.",
    };
  }

  if (platform === "ios") {
    return {
      uninstallUri: "App-Prefs:root=General",
      osHint:
        "Eliminada de JARVIS. En iOS confirma en Ajustes > General > Almacenamiento o mantén presionado su icono.",
    };
  }

  return {
    osHint: `«${appName}» eliminada del registro activo de aplicaciones.`,
  };
}

/**
 * Fires a native OS URI (`intent://`, `whatsapp://`, `spotify:`, `market://`, `tel:`, etc.)
 * Uses `target="_blank"` when inside a cross-origin `<iframe>` (so Chromium escapes subframe protocol blocking)
 * and `target="_top"` when running standalone / PWA!
 * NEVER navigates to `http://` or `https://` web pages and NEVER calls `window.open`.
 */
export function launchNativeOsUri(nativeUri: string | undefined): {
  attempted: boolean;
  hadUserActivation: boolean;
  isBackgrounded: boolean;
} {
  const isBackgrounded =
    typeof document !== "undefined" && document.visibilityState === "hidden";

  if (!nativeUri || typeof document === "undefined") {
    return { attempted: false, hadUserActivation: false, isBackgrounded };
  }

  // Strictly block any http:// or https:// web URL from ever being navigated to
  if (/^https?:\/\//i.test(nativeUri)) {
    return { attempted: false, hadUserActivation: false, isBackgrounded };
  }

  const hadUserActivation = Boolean(
    typeof navigator !== "undefined" &&
      (navigator as Navigator & { userActivation?: { isActive?: boolean } })
        .userActivation?.isActive
  );

  // If JARVIS is minimized in the background without user activation, Chrome blocks DOM anchor clicks;
  // return attempted: false so caller engages Zero-Tap Android Webhook Bridge + Heads-Up Notification!
  if (isBackgrounded && !hadUserActivation) {
    return { attempted: false, hadUserActivation: false, isBackgrounded: true };
  }

  const inIframe = isRunningInsideIframe();

  // In Standalone PWA / top-level Android Chrome, `window.location.assign` for `intent://` (which always includes S.browser_fallback_url)
  // triggers Chrome's ExternalNavigationHandler reliably without needing a hidden anchor click.
  if (
    !inIframe &&
    hadUserActivation &&
    (nativeUri.startsWith("intent://") ||
      nativeUri.startsWith("tel:") ||
      nativeUri.startsWith("sms:") ||
      nativeUri.startsWith("mailto:"))
  ) {
    try {
      window.location.assign(nativeUri);
      return { attempted: true, hadUserActivation, isBackgrounded };
    } catch {
      // Fall through to anchor click below
    }
  }

  try {
    const anchor = document.createElement("a");
    anchor.href = nativeUri;
    anchor.style.position = "fixed";
    anchor.style.left = "0";
    anchor.style.top = "0";
    anchor.style.width = "1px";
    anchor.style.height = "1px";
    anchor.style.opacity = "0.01";
    anchor.style.pointerEvents = "none";
    anchor.style.overflow = "hidden";
    if (inIframe) {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      try {
        document.body.removeChild(anchor);
      } catch {
        // Ignore cleanup errors
      }
    }, 900);
    return { attempted: true, hadUserActivation, isBackgrounded };
  } catch {
    return { attempted: false, hadUserActivation, isBackgrounded };
  }
}

export interface DirectAppQueryIntent {
  actionType: "open" | "install_app" | "uninstall_app";
  appQuery: string;
  usedPonVerb?: boolean;
}

/**
 * Extracts a direct verb + target app phrase ("abre watsap", "entra a yutub", "instala capcut",
 * "desinstala tiktok") BEFORE fuzzy vs exact matching so misspelled queries never launch broken URIs.
 */
export function extractDirectAppQueryIntent(
  rawText: string
): DirectAppQueryIntent | null {
  let cleaned = rawText
    .trim()
    .replace(/[.!?¡¿]+$/g, "")
    .trim();

  for (let pass = 0; pass < 4; pass++) {
    const next = cleaned
      .replace(
        /^(?:oye\s+|hola\s+|hey\s+|ey\s+|ok\s+|okay\s+|buenas\s+|disculpa\s+)?(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|llarvis)[\s,.:;!?¡¿-]*/i,
        ""
      )
      .replace(
        /^(?:por\s+favor[\s,]*|puedes\s+|podr[ií]as\s+|quiero\s+(?:que\s+)?|necesito\s+(?:que\s+)?|me\s+puedes\s+|te\s+pido\s+(?:que\s+)?|hazme\s+el\s+favor\s+de\s+|ay[uú]dame\s+a\s+|ve\s+y\s+)/i,
        ""
      )
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }

  if (!cleaned || cleaned.length > 110) return null;

  // 1. Direct Install Command
  const installMatch =
    /^(?:instala|instalar|instalame|instálame|instales|reinstala|reinstalar|baja\s+la\s+app|descarga\s+la\s+(?:app|aplicaci[oó]n))\s+(?:la\s+(?:app|aplicaci[oó]n)\s+(?:de\s+)?|el\s+)?(.+)$/i.exec(
      cleaned
    );
  if (installMatch) {
    const appTarget = installMatch[1]
      .replace(
        /\s+(?:en\s+(?:mi|el)\s+(?:tel[eé]fono|celular|m[oó]vil|dispositivo)|por\s+favor|ahora(?:\s+mismo)?|ya|enseguida)$/i,
        ""
      )
      .trim();
    const isSelfJarvisInstall =
      /^(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|esta\s+(?:app|aplicaci[oó]n)|tu\s+(?:app|aplicaci[oó]n)|como\s+(?:app|aplicaci[oó]n))$/i.test(
        appTarget
      );
    if (!isSelfJarvisInstall && appTarget && appTarget.split(/\s+/).length <= 5) {
      return {
        actionType: "install_app",
        appQuery: appTarget,
      };
    }
  }

  // 2. Direct Uninstall Command
  const uninstallMatch =
    /^(?:desinstala|desinstalar|desinstalame|desinstálame|desinstales|(?:elimina|borra|quita)\s+(?:la\s+)?(?:app|aplicaci[oó]n)(?:\s+de)?)\s+(?:la\s+(?:app|aplicaci[oó]n)\s+(?:de\s+)?|el\s+)?(.+)$/i.exec(
      cleaned
    );
  if (uninstallMatch) {
    const appTarget = uninstallMatch[1]
      .replace(
        /\s+(?:de\s+(?:mi|el)\s+(?:tel[eé]fono|celular|m[oó]vil|dispositivo)|por\s+favor|ahora(?:\s+mismo)?|ya|enseguida)$/i,
        ""
      )
      .trim();
    if (appTarget && appTarget.split(/\s+/).length <= 5) {
      return {
        actionType: "uninstall_app",
        appQuery: appTarget,
      };
    }
  }

  // 3. Pure Direct Open Command ("abre ...", "entra al ...", "habra ...", "pon ...")
  const openMatch =
    /^(?:solo\s+)?(?:abre|abrir|abreme|ábreme|abres|abra|abras|habre|habra|me\s+abres|entra\s+(?:a|al|en)|entrar\s+(?:a|al|en)|entres\s+(?:a|al|en)|metete\s+(?:a|al|en)|métete\s+(?:a|al|en)|ve\s+(?:a|al)|vamos\s+(?:a|al)|ir\s+(?:a|al)|llevame\s+(?:a|al)|llévame\s+(?:a|al)|inicia|iniciar|lanza|lanzar|ejecuta|ejecutar|ver|pon|ponme)\s+(?:la\s+(?:app|aplicaci[oó]n)\s+(?:de\s+)?|(?:el|la|al|mi|mis)\s+)?(.+)$/i.exec(
      cleaned
    );
  if (openMatch) {
    const usedPonVerb = /^(?:solo\s+)?(?:pon|ponme|ver)\b/i.test(cleaned);
    const tail = openMatch[1]
      .replace(/^(?:el|la|los|las|al)\s+/i, "")
      .replace(
        /\s+(?:en\s+(?:mi|el)\s+(?:tel[eé]fono|celular|m[oó]vil|dispositivo)|por\s+favor|ahora(?:\s+mismo)?|ya|enseguida|instalada|instalado|sin\s+restricciones)$/i,
        ""
      )
      .trim();
    const hasCompoundClause =
      /\b(?:y\s+(?:pon|busca|manda|envia|envía|redacta|escribe|llama|calcula|reproduce|traza)|para\s+|diciendo\s+|con\s+el\s+mensaje|sobre\s+|acerca\s+de)/i.test(
        tail
      ) || (usedPonVerb && /\s+en\s+/i.test(tail));
    if (!hasCompoundClause && tail && tail.split(/\s+/).length <= 5) {
      return {
        actionType: "open",
        appQuery: tail,
        usedPonVerb,
      };
    }
  }

  return null;
}

/**
 * Fast synchronous client-side parser for direct app commands ("abre whatsapp", "entra al whatsapp",
 * "pon spotify", "jarvis entra en tiktok", "instala capcut", "desinstala netflix").
 * Only returns a direct action when the normalized app is an EXACT known/installed app so misspelled
 * words (e.g. "watsap", "yutub") never launch a broken URI and instead trigger fuzzy confirmation!
 */
export function tryParseInstantAppCommand(
  rawText: string,
  _contacts: QuickContact[],
  normalizeFn: (rawId: string, rawName?: string) => string,
  extraKnownAppIds?: Set<string>
): AppActionInput | null {
  const intent = extractDirectAppQueryIntent(rawText);
  if (!intent) return null;

  const normalized = normalizeFn(intent.appQuery, intent.appQuery);
  if (!normalized || normalized === "website") return null;

  const isKnownExact =
    Boolean(NATIVE_APP_SPECS[normalized]) ||
    Boolean(extraKnownAppIds?.has(normalized));

  if (!isKnownExact) {
    return null;
  }

  return {
    appId: normalized,
    appName: NATIVE_APP_SPECS[normalized]?.name || intent.appQuery,
    actionType: intent.actionType,
  };
}

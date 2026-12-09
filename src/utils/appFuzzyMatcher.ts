import type {
  AppMatchCandidate,
  InstalledAppRecord,
} from "../types.ts";
import { NATIVE_APP_SPECS } from "./nativeAppLauncher.ts";

export function normalizeAppLookupText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifyAppLookup(text: string): string {
  return normalizeAppLookupText(text)
    .replace(/[\s.-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/**
 * Spanish + English phonetic normalization so rapid voice transcripts and typos
 * ("guasap", "watsap", "yutub", "espotifi", "feisbuk", "netflis", "instagran", "roblocks")
 * score accurately against real app names and trigger "¿Esta es la aplicación que quiso decir, señor?".
 */
export function toSpanishPhoneticKey(raw: string): string {
  let s = normalizeAppLookupText(raw).replace(/[^a-z0-9]/g, "");
  if (!s) return "";

  s = s
    .replace(/wh/g, "w")
    .replace(/gu(?=[aeiou])/g, "w")
    .replace(/ph/g, "f")
    .replace(/qu/g, "k")
    .replace(/c(?=[aou])/g, "k")
    .replace(/c(?=[ei])/g, "s")
    .replace(/z/g, "s")
    .replace(/v/g, "b")
    .replace(/ll/g, "y")
    .replace(/ck/g, "k")
    .replace(/x/g, "ks")
    .replace(/(?<!c)h/g, "")
    .replace(/ai/g, "i")
    .replace(/ay/g, "i")
    .replace(/ei/g, "i")
    .replace(/ey/g, "i")
    .replace(/ou/g, "u")
    .replace(/oo/g, "u")
    .replace(/ee/g, "i")
    .replace(/(.)\1+/g, "$1");

  // Strip common Spanish prosthetic "e" before s+consonant ("espotifi" -> "spotifi")
  if (/^es[ptckfmn]/.test(s)) {
    s = s.slice(1);
  }
  return s;
}

export const CANONICAL_APP_ALIASES: Record<string, string> = {
  wa: "whatsapp",
  wsp: "whatsapp",
  whats: "whatsapp",
  whatsapp_web: "whatsapp",
  whatsapp_business: "whatsapp_business",
  tg: "telegram",
  mensajes: "sms",
  mensajes_sms: "sms",
  mensaje_de_texto: "sms",
  telefono: "phone",
  llamada: "phone",
  llamadas: "phone",
  llamar: "phone",
  marcador: "phone",
  fb_messenger: "messenger",
  correo: "gmail",
  google_mail: "gmail",
  mail: "email",
  calendar: "google_calendar",
  calendario: "google_calendar",
  agenda: "google_calendar",
  meet: "google_meet",
  docs: "google_docs",
  documentos: "google_docs",
  sheets: "google_sheets",
  excel: "google_sheets",
  hojas_de_calculo: "google_sheets",
  slides: "google_slides",
  presentaciones: "google_slides",
  drive: "google_drive",
  keep: "google_keep",
  notas: "google_keep",
  teams: "microsoft_teams",
  yt: "youtube",
  yt_music: "youtube_music",
  musica: "spotify",
  disney: "disney_plus",
  disneyplus: "disney_plus",
  prime: "prime_video",
  amazon_prime: "prime_video",
  hbo: "max_hbo",
  hbo_max: "max_hbo",
  max: "max_hbo",
  maps: "google_maps",
  mapas: "google_maps",
  uber_eats: "ubereats",
  in_drive: "indrive",
  twitter: "x_twitter",
  x: "x_twitter",
  ig: "instagram",
  insta: "instagram",
  fb: "facebook",
  mercado_libre: "mercadolibre",
  meli: "mercadolibre",
  mercado_pago: "mercadopago",
  ali_express: "aliexpress",
  traductor: "google_translate",
  traductor_de_google: "google_translate",
  translate: "google_translate",
  wiki: "wikipedia",
  enciclopedia: "wikipedia",
  calculadora: "calculator",
  calculadora_cientifica: "calculator",
  calc: "calculator",
  reloj: "clock",
  alarma: "clock",
  alarmas: "clock",
  temporizador: "clock",
  cronometro: "clock",
  timer: "clock",
  camara: "camera",
  foto: "camera",
  fotos: "photos",
  galeria: "photos",
  google_fotos: "photos",
  google_photos: "photos",
  archivos: "files",
  mis_archivos: "files",
  gestor_de_archivos: "files",
  ajustes: "settings",
  configuracion: "settings",
  configuraciones: "settings",
  preferencias: "settings",
  wifi: "wifi_settings",
  ajustes_de_wifi: "wifi_settings",
  ajustes_wifi: "wifi_settings",
  configuracion_wifi: "wifi_settings",
  bluetooth: "bluetooth_settings",
  ajustes_de_bluetooth: "bluetooth_settings",
  ajustes_bluetooth: "bluetooth_settings",
  sonido: "sound_settings",
  volumen: "sound_settings",
  ajustes_de_sonido: "sound_settings",
  brillo: "display_settings",
  pantalla: "display_settings",
  ajustes_de_pantalla: "display_settings",
  ubicacion: "location_settings",
  gps: "location_settings",
  play_store: "play_store",
  google_play: "play_store",
  playstore: "play_store",
  app_store: "play_store",
  appstore: "play_store",
  microsoft_store: "play_store",
  tienda: "play_store",
  tienda_de_aplicaciones: "play_store",
  navegador: "chrome",
  google_chrome: "chrome",
  samsung_browser: "samsung_internet",
  internet_de_samsung: "samsung_internet",
  microsoft_edge: "edge",
  vs_code: "code_studio",
  vscode: "code_studio",
  visual_studio_code: "code_studio",
  cap_cut: "capcut",
  pics_art: "picsart",
  in_shot: "inshot",
  adobe_reader: "adobe_acrobat",
  acrobat: "adobe_acrobat",
  lector_pdf: "adobe_acrobat",
  pdf: "adobe_acrobat",
  cam_scanner: "camscanner",
  escaner: "camscanner",
  word: "microsoft_word",
  power_point: "microsoft_powerpoint",
  powerpoint: "microsoft_powerpoint",
  one_note: "onenote",
  classroom: "google_classroom",
  clases: "google_classroom",
  lens: "google_lens",
  photo_math: "photomath",
  freefire: "free_fire",
  garena_free_fire: "free_fire",
  free_fire_max: "free_fire_max",
  clashroyale: "clash_royale",
  clash_of_clans: "clash_of_clans",
  coc: "clash_of_clans",
  brawlstars: "brawl_stars",
  call_of_duty: "cod_mobile",
  cod: "cod_mobile",
  pubg: "pubg_mobile",
  genshin: "genshin_impact",
  fifa: "fc_mobile",
  ea_fc: "fc_mobile",
  fc_24: "fc_mobile",
  fc_25: "fc_mobile",
  pes: "efootball",
  amongus: "among_us",
  stumbleguys: "stumble_guys",
  ludo: "ludo_club",
  candycrush: "candy_crush",
  pokemongo: "pokemon_go",
  ajedrez: "chess_com",
  chess: "chess_com",
  play_juegos: "play_games",
  google_play_juegos: "play_games",
  ps_app: "playstation",
  ps5: "playstation",
  pedidos_ya: "pedidosya",
  banca_movil_bcp: "bcp",
  banco_bcp: "bcp",
  bbva_continental: "bbva",
  bbva_mexico: "bbva",
  bancomer: "bbva",
  davi_plata: "daviplata",
  nu: "nubank",
  banco_estado: "bancoestado",
  billetera: "google_wallet",
  billetera_de_google: "google_wallet",
  wallet: "google_wallet",
  chat_gpt: "chatgpt",
  deep_seek: "deepseek",
  macro_droid: "macrodroid",
  portapapeles: "system_clipboard",
  clipboard: "system_clipboard",
  compartir: "system_share",
  share: "system_share",
  descargar: "system_download",
  archivo: "system_download",
  guardar_contacto: "save_contact",
  contacto: "save_contact",
};

/**
 * Extra spoken/Spanish search terms per appId used ONLY for fuzzy scoring
 * (so "guasap", "yutu", "calcu", etc. match cleanly with "¿Esta es la aplicación que quiso decir, señor?").
 */
const APP_DISPLAY_SYNONYMS: Record<string, string[]> = {
  whatsapp: ["WhatsApp"],
  whatsapp_business: ["WhatsApp Business"],
  youtube: ["YouTube"],
  youtube_music: ["YouTube Music"],
  spotify: ["Spotify"],
  tiktok: ["TikTok"],
  instagram: ["Instagram"],
  facebook: ["Facebook"],
  telegram: ["Telegram"],
  messenger: ["Messenger"],
  gmail: ["Gmail", "Correo"],
  google_maps: ["Google Maps", "Mapas"],
  calculator: ["Calculadora"],
  camera: ["Cámara"],
  clock: ["Reloj", "Alarma"],
  photos: ["Galería", "Fotos"],
  settings: ["Ajustes", "Configuración"],
  google_calendar: ["Calendario", "Google Calendar"],
  google_translate: ["Traductor"],
  free_fire: ["Free Fire"],
  roblox: ["Roblox"],
  minecraft: ["Minecraft"],
  netflix: ["Netflix"],
  disney_plus: ["Disney+"],
  prime_video: ["Prime Video"],
  mercadolibre: ["Mercado Libre"],
  mercadopago: ["Mercado Pago"],
  play_store: ["Play Store"],
};

function damerauLevenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function similarityRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  const dist = damerauLevenshteinDistance(a, b);
  return Math.max(0, 1 - dist / maxLen);
}

export interface FuzzyAppMatchOutcome {
  kind: "exact" | "fuzzy" | "unknown";
  cleanedQuery: string;
  exactAppId?: string;
  exactAppName?: string;
  candidates: AppMatchCandidate[];
}

export function matchAppNameWithFuzzySuggestions(
  rawQuery: string,
  installedApps: InstalledAppRecord[] = [],
  uninstalledIds: string[] = []
): FuzzyAppMatchOutcome {
  const cleanedQuery = normalizeAppLookupText(rawQuery)
    .replace(/^(?:la\s+(?:app|aplicacion)(?:\s+de)?|el|la|al|mi|mis)\s+/i, "")
    .replace(/\s+(?:app|aplicacion)$/i, "")
    .trim();

  const slug = slugifyAppLookup(cleanedQuery);
  const uninstalledSet = new Set(uninstalledIds);
  const installedMap = new Map<string, InstalledAppRecord>();
  for (const app of installedApps) {
    installedMap.set(app.id, app);
  }

  // Build unified index of all known catalog + user-installed apps
  const candidateMetaMap = new Map<
    string,
    {
      appId: string;
      appName: string;
      androidPackage?: string;
      isInstalled: boolean;
      deviceVerified?: "verified" | "not_found" | "untested";
      terms: string[];
    }
  >();

  for (const spec of Object.values(NATIVE_APP_SPECS)) {
    const installedRec = installedMap.get(spec.id);
    const terms = new Set<string>([
      spec.name,
      spec.id.replace(/_/g, " "),
      ...(APP_DISPLAY_SYNONYMS[spec.id] || []),
    ]);
    candidateMetaMap.set(spec.id, {
      appId: spec.id,
      appName: spec.name,
      androidPackage: installedRec?.androidPackage || spec.androidPackage,
      isInstalled: Boolean(installedRec) && !uninstalledSet.has(spec.id),
      deviceVerified: installedRec?.deviceVerified,
      terms: Array.from(terms),
    });
  }

  for (const rec of installedApps) {
    const existing = candidateMetaMap.get(rec.id);
    if (existing) {
      if (!existing.terms.includes(rec.name)) {
        existing.terms.push(rec.name);
      }
      existing.isInstalled = !uninstalledSet.has(rec.id);
      existing.deviceVerified = rec.deviceVerified;
    } else {
      candidateMetaMap.set(rec.id, {
        appId: rec.id,
        appName: rec.name,
        androidPackage: rec.androidPackage,
        isInstalled: !uninstalledSet.has(rec.id),
        deviceVerified: rec.deviceVerified,
        terms: [rec.name, rec.id.replace(/_/g, " ")],
      });
    }
  }

  // Add canonical aliases as exact-matchable terms for their target appId
  for (const [aliasKey, targetId] of Object.entries(CANONICAL_APP_ALIASES)) {
    const meta = candidateMetaMap.get(targetId);
    if (meta) {
      const spaced = aliasKey.replace(/_/g, " ");
      if (!meta.terms.includes(spaced)) {
        meta.terms.push(spaced);
      }
    }
  }

  // 1. Exact check
  const directAliasId = CANONICAL_APP_ALIASES[slug];
  if (directAliasId && candidateMetaMap.has(directAliasId)) {
    const meta = candidateMetaMap.get(directAliasId)!;
    return {
      kind: "exact",
      cleanedQuery,
      exactAppId: meta.appId,
      exactAppName: meta.appName,
      candidates: [
        {
          appId: meta.appId,
          appName: meta.appName,
          score: 1,
          isInstalled: meta.isInstalled,
          deviceVerified: meta.deviceVerified,
          androidPackage: meta.androidPackage,
        },
      ],
    };
  }

  if (slug && candidateMetaMap.has(slug)) {
    const meta = candidateMetaMap.get(slug)!;
    return {
      kind: "exact",
      cleanedQuery,
      exactAppId: meta.appId,
      exactAppName: meta.appName,
      candidates: [
        {
          appId: meta.appId,
          appName: meta.appName,
          score: 1,
          isInstalled: meta.isInstalled,
          deviceVerified: meta.deviceVerified,
          androidPackage: meta.androidPackage,
        },
      ],
    };
  }

  for (const meta of candidateMetaMap.values()) {
    for (const term of meta.terms) {
      if (slugifyAppLookup(term) === slug || normalizeAppLookupText(term) === cleanedQuery) {
        return {
          kind: "exact",
          cleanedQuery,
          exactAppId: meta.appId,
          exactAppName: meta.appName,
          candidates: [
            {
              appId: meta.appId,
              appName: meta.appName,
              score: 1,
              isInstalled: meta.isInstalled,
              deviceVerified: meta.deviceVerified,
              androidPackage: meta.androidPackage,
              matchedAlias: term,
            },
          ],
        };
      }
    }
  }

  // 2. Fuzzy + Phonetic similarity scoring for misspelled / mispronounced app names
  const queryCompact = cleanedQuery.replace(/[^a-z0-9]/g, "");
  const queryPhonetic = toSpanishPhoneticKey(cleanedQuery);
  const scored: AppMatchCandidate[] = [];

  if (queryCompact.length >= 2) {
    for (const meta of candidateMetaMap.values()) {
      let bestScore = 0;
      let bestTerm = meta.appName;

      for (const term of meta.terms) {
        const termNorm = normalizeAppLookupText(term);
        const termCompact = termNorm.replace(/[^a-z0-9]/g, "");
        const termPhonetic = toSpanishPhoneticKey(term);
        if (!termCompact) continue;

        const rawSim = similarityRatio(queryCompact, termCompact);
        const phonSim =
          queryPhonetic && termPhonetic
            ? similarityRatio(queryPhonetic, termPhonetic)
            : 0;

        let prefixSim = 0;
        if (
          queryCompact.length >= 3 &&
          (termCompact.startsWith(queryCompact) ||
            queryCompact.startsWith(termCompact))
        ) {
          const minL = Math.min(queryCompact.length, termCompact.length);
          const maxL = Math.max(queryCompact.length, termCompact.length);
          prefixSim = 0.62 + 0.28 * (minL / maxL);
        } else if (
          queryPhonetic.length >= 3 &&
          termPhonetic &&
          (termPhonetic.startsWith(queryPhonetic) ||
            queryPhonetic.startsWith(termPhonetic))
        ) {
          const minL = Math.min(queryPhonetic.length, termPhonetic.length);
          const maxL = Math.max(queryPhonetic.length, termPhonetic.length);
          prefixSim = 0.6 + 0.26 * (minL / maxL);
        }

        // Exact phonetic equality ("watsap" -> "watsap") scores very high (~0.94)
        const phoneticExactBonus =
          queryPhonetic && termPhonetic && queryPhonetic === termPhonetic
            ? 0.94
            : 0;

        const candidateTermScore = Math.max(
          rawSim,
          phonSim * 0.96,
          prefixSim,
          phoneticExactBonus
        );

        if (candidateTermScore > bestScore) {
          bestScore = candidateTermScore;
          bestTerm = term;
        }
      }

      if (bestScore >= 0.42) {
        let adjusted = Math.min(0.98, bestScore);
        if (meta.isInstalled) adjusted = Math.min(0.99, adjusted + 0.035);
        if (meta.deviceVerified === "verified") {
          adjusted = Math.min(0.99, adjusted + 0.025);
        }
        scored.push({
          appId: meta.appId,
          appName: meta.appName,
          score: Number(adjusted.toFixed(3)),
          isInstalled: meta.isInstalled,
          deviceVerified: meta.deviceVerified,
          androidPackage: meta.androidPackage,
          matchedAlias: bestTerm,
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const topCandidates = scored.slice(0, 3);
  const best = topCandidates[0];

  if (best && best.score >= 0.56) {
    return {
      kind: "fuzzy",
      cleanedQuery,
      candidates: topCandidates,
    };
  }

  return {
    kind: "unknown",
    cleanedQuery,
    candidates: topCandidates.filter((c) => c.score >= 0.45),
  };
}

export interface DiagnosticIntentResult {
  isDiagnosticRequest: boolean;
  wantsAutoOpen: boolean;
  targetAppQuery?: string;
}

/**
 * Detects user requests asking JARVIS to run a diagnostic of installed apps
 * and optionally open the verified/requested app (including typos like "habrá esa aplicación").
 */
export function parseAppDiagnosticIntent(rawText: string): DiagnosticIntentResult {
  const norm = normalizeAppLookupText(rawText)
    .replace(
      /^(?:oye\s+|hola\s+|hey\s+|ey\s+|ok\s+|okay\s+|buenas\s+|disculpa\s+)?(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|llarvis)[\s,.:;!?¡¿-]*/i,
      ""
    )
    .trim();

  const hasDiagWord =
    /\b(diagnostico|diagnosticar|diagnostica|escaneo|escanear|escanea|analiza|analizar|verifica|verificar|checa|checar|comprueba|comprobar|revisa|revisar|detecta|detectar|lista|listar)\b/i.test(
      norm
    );
  const hasInstalledAppContext =
    /\b(?:aplicacion(?:es)?|apps?)\b/i.test(norm) &&
    /\b(?:instalada|instaladas|instalado|instalados|tengo|disponibles|dispositivo|telefono|celular|movil|equipo)\b/i.test(
      norm
    );
  const explicitDiagPhrase =
    /\b(?:diagnostico|escaneo|chequeo|verificacion|revisar|revisa|checa|detectar|detecta)\s+(?:de\s+|las\s+|mis\s+)?(?:que\s+|las\s+|mis\s+)?(?:aplicacion(?:es)?|apps?)\b/i.test(
      norm
    ) ||
    /\b(?:diagnostico|diagnosticar|diagnostica|escaneo|escanear|escanea|verifica|verificar|checa|checar|comprueba|comprobar|revisa|revisar)\b.*\bsi\s+tengo\s+.+?\b(?:instalad[ao]s?)?\b/i.test(
      norm
    ) ||
    /\bque\s+(?:aplicacion(?:es)?|apps?)\s+tengo(?:\s+instalada(?:s)?)?\b/i.test(
      norm
    );

  if (!explicitDiagPhrase && !(hasDiagWord && hasInstalledAppContext)) {
    return { isDiagnosticRequest: false, wantsAutoOpen: false };
  }

  // Detect "y abre / y ábrela / y habrá esa aplicación / y abrir esa"
  const wantsAutoOpen =
    /\b(?:y\s+)?(?:abre|abreme|abrela|abrelo|abrir|abrirl[ao]|abra|habra|entra|entrar|ejecuta|lanza|inicia)\b/i.test(
      norm
    );

  // Extract optional explicit app target after "si tengo <app>" or "abre <app>"
  let targetAppQuery: string | undefined;
  const specificPatterns = [
    /\bsi\s+tengo\s+(?:instalad[ao]\s+)?(?:la\s+(?:app|aplicacion)\s+(?:de\s+)?)?([a-z0-9\s.+_-]{2,40}?)(?:\s+instalad[ao]|\s+y\s+|\s+en\s+|$)/i,
    /\b(?:abre|abrir|abra|habra|entra\s+(?:a|al|en))\s+(?:la\s+(?:app|aplicacion)\s+(?:de\s+)?)?([a-z0-9\s.+_-]{2,40}?)(?:\s+por\s+favor|\s+ahora|\s+en\s+|$)/i,
  ];

  for (const pat of specificPatterns) {
    const m = pat.exec(norm);
    if (m && m[1]) {
      const candidate = m[1].trim();
      const isGenericPronoun =
        /^(?:esa|ese|eso|esta|este|esa\s+aplicacion|esa\s+app|esta\s+aplicacion|la\s+aplicacion|la\s+app|las\s+aplicaciones|las\s+apps|mis\s+aplicaciones|las\s+instaladas|alguna|una)$/i.test(
          candidate
        );
      if (!isGenericPronoun) {
        targetAppQuery = candidate;
        break;
      }
    }
  }

  return {
    isDiagnosticRequest: true,
    wantsAutoOpen,
    targetAppQuery,
  };
}

export interface PendingSuggestionReplyDecision {
  kind: "confirm" | "reject" | "select_index" | "unrelated";
  candidateIndex?: number;
}

export function parsePendingSuggestionReply(
  rawText: string,
  candidates: AppMatchCandidate[]
): PendingSuggestionReplyDecision {
  const norm = normalizeAppLookupText(rawText)
    .replace(
      /^(?:oye\s+|hey\s+|ok\s+)?(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|llarvis)[\s,.:;!?¡¿-]*/i,
      ""
    )
    .replace(/[,]+/g, " ")
    .replace(/[.!?¡¿]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!norm) return { kind: "unrelated" };

  if (
    /^(?:si|sí|claro|si claro|correcto|exacto|asi es|así es|esa|ese|esa misma|ese mismo|si esa|si ese|si por favor|abre|abrela|abrelo|abreme|abra|entra|entrar|adelante|ok|okay|dale|vale|bueno|confirmo|afirmativo|por favor)$/i.test(
      norm
    )
  ) {
    return { kind: "confirm", candidateIndex: 0 };
  }

  if (
    /^(?:no|no es esa|no es ese|ninguna|otra|otro|cancelar|cancela|negativo|equivocada|nop|no gracias)$/i.test(
      norm
    )
  ) {
    return { kind: "reject" };
  }

  if (/^(?:la\s+)?(?:primera|uno|1)$/i.test(norm)) {
    return { kind: "select_index", candidateIndex: 0 };
  }
  if (/^(?:la\s+)?(?:segunda|dos|2)$/i.test(norm) && candidates.length >= 2) {
    return { kind: "select_index", candidateIndex: 1 };
  }
  if (/^(?:la\s+)?(?:tercera|tres|3)$/i.test(norm) && candidates.length >= 3) {
    return { kind: "select_index", candidateIndex: 2 };
  }

  // If the user explicitly repeated one of the candidate names cleanly
  const slug = slugifyAppLookup(norm);
  const directIdx = candidates.findIndex(
    (c) =>
      c.appId === slug ||
      slugifyAppLookup(c.appName) === slug ||
      normalizeAppLookupText(c.appName) === norm
  );
  if (directIdx >= 0) {
    return { kind: "select_index", candidateIndex: directIdx };
  }

  return { kind: "unrelated" };
}

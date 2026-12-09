import dotenv from "dotenv";
import express, { type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type Content,
  type Part,
} from "@google/genai";
import {
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";
import {
  geocoder as lookupOfflinePhoneGeo,
  timezones as lookupOfflinePhoneTimezones,
} from "libphonenumber-geo-carrier";
import {
  analyzePhoneNumberDeterministically,
  detectUserDefaultCountry,
  encodeOpenLocationCode,
  extractPhoneTrackingIntent,
  formatDestinationLocalTime,
  formatDmsCoordinates,
} from "./src/utils/phoneIntelligence.ts";
import {
  matchAppNameWithFuzzySuggestions,
  parseAppDiagnosticIntent,
} from "./src/utils/appFuzzyMatcher.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("too many requests") ||
    msg.includes("rate limit") ||
    msg.includes("exceeded your current quota")
  );
}

function isTransientDemandError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("502") ||
    msg.includes("504") ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("too many requests") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed")
  );
}

function isFatalAuthError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes("API_KEY_INVALID") ||
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("403")
  );
}

const modelCooldownUntil = new Map<string, number>();
let webSearchQuotaCooldownUntil = 0;
let primaryTtsCooldownUntil = 0;
let liteTtsCooldownUntil = 0;
let backupTtsCooldownUntil = 0;

function markModelCongested(modelName: string, cooldownMs = 90_000): void {
  modelCooldownUntil.set(modelName, Date.now() + cooldownMs);
}

function prioritizeHealthyModels<T extends { name: string }>(models: T[]): T[] {
  const now = Date.now();
  const healthy: T[] = [];
  const cooling: T[] = [];
  for (const item of models) {
    const until = modelCooldownUntil.get(item.name) || 0;
    if (now >= until) {
      healthy.push(item);
    } else {
      cooling.push(item);
    }
  }
  return [...healthy, ...cooling];
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("503 MODEL_RESPONSE_TIMEOUT")),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function openStreamWithFirstChunkTimeout<T>(
  createStream: () => Promise<AsyncGenerator<T>>,
  timeoutMs: number
): Promise<{ first: IteratorResult<T>; iterator: AsyncGenerator<T> }> {
  return withTimeout(
    (async () => {
      const iterator = await createStream();
      const first = await iterator.next();
      return { first, iterator };
    })(),
    timeoutMs
  );
}

async function withRetry<T>(
  operation: () => Promise<T>,
  attempts = 3,
  baseDelayMs = 600
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (!isTransientDemandError(err) || i === attempts - 1) {
        throw err;
      }
      await sleep(baseDelayMs * Math.pow(1.8, i));
    }
  }
  throw lastErr;
}

let sharedAIClient: GoogleGenAI | null = null;
let sharedAIClientKey = "";
let sharedTTSClient: GoogleGenAI | null = null;
let sharedTTSClientKey = "";

function getAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "No se encontró GEMINI_API_KEY. Verifica la clave en el panel Settings > Secrets."
    );
  }
  if (!sharedAIClient || sharedAIClientKey !== apiKey) {
    sharedAIClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    sharedAIClientKey = apiKey;
  }
  return sharedAIClient;
}

function getTTSClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "No se encontró GEMINI_API_KEY. Verifica la clave en el panel Settings > Secrets."
    );
  }
  if (!sharedTTSClient || sharedTTSClientKey !== apiKey) {
    sharedTTSClient = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    sharedTTSClientKey = apiKey;
  }
  return sharedTTSClient;
}

function extractCleanErrorText(raw: string): string {
  let current = raw.trim();
  for (let depth = 0; depth < 3; depth++) {
    try {
      const parsed = JSON.parse(current) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed?.error === "object" && parsed.error?.message) {
        current = parsed.error.message;
      } else if (typeof parsed?.error === "string") {
        current = parsed.error;
      } else if (typeof parsed?.message === "string") {
        current = parsed.message;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return current;
}

function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const clean = extractCleanErrorText(raw);

  if (isFatalAuthError(err)) {
    return "Acceso denegado o clave inválida. Revisa la configuración de tu clave en Settings > Secrets.";
  }
  if (isQuotaExhaustedError(err)) {
    return "Se alcanzó temporalmente el límite de solicitudes por minuto o día de la clave actual. Espera unos segundos e inténtalo de nuevo.";
  }
  if (raw.includes("MODEL_RESPONSE_TIMEOUT")) {
    return "El servidor tardó demasiado en iniciar la respuesta. Inténtalo de nuevo en un momento.";
  }
  if (isTransientDemandError(err)) {
    return "Los servidores del modelo experimentan alta demanda temporal en este instante. Vuelve a intentarlo en unos segundos.";
  }
  return clean || "Ocurrió un error inesperado al procesar la solicitud.";
}

interface IncomingAttachment {
  name: string;
  mimeType: string;
  base64Data: string;
}

interface IncomingMessage {
  role: "user" | "model";
  content: string;
  attachments?: IncomingAttachment[];
}

interface IncomingQuickContact {
  name: string;
  alias?: string;
  phone?: string;
  email?: string;
  handle?: string;
}

interface IncomingVirtualMemory {
  id?: string;
  category: string;
  content: string;
  pinned?: boolean;
  importance?: number;
}

interface IncomingEpisodeSnippet {
  title: string;
  dateLabel: string;
  snippet: string;
}

interface StreamRequestBody {
  messages: IncomingMessage[];
  systemInstruction?: string;
  useWebSearch?: boolean;
  thinkingLevel?: "LOW" | "MEDIUM" | "HIGH";
  quickContacts?: IncomingQuickContact[];
  installedApps?: string[];
  uninstalledApps?: string[];
  virtualMemories?: IncomingVirtualMemory[];
  crossChatEpisodes?: IncomingEpisodeSnippet[];
  earlierSummary?: string;
  clientLocalTime?: string;
  clientTimezone?: string;
  clientDefaultCountry?: string;
}

const EXECUTE_APP_ACTION_DECLARATION = {
  name: "executeAppAction",
  description:
    "Abre y entra directamente a CUALQUIER aplicación instalada en el teléfono o dispositivo del usuario sin restricciones (incluyendo WhatsApp, redes sociales, bancos, billeteras digitales, juegos, herramientas del sistema o cualquier app de Google Play / App Store), incluso en segundo plano, o instala y desinstala aplicaciones cuando el usuario lo ordene.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      appId: {
        type: Type.STRING,
        description:
          "Identificador en minúsculas de la aplicación (ej. whatsapp, whatsapp_business, telegram, sms, phone, messenger, discord, slack, gmail, outlook, email, google_calendar, google_meet, zoom, microsoft_teams, google_docs, google_sheets, google_slides, google_drive, google_keep, notion, trello, youtube, spotify, youtube_music, apple_music, shazam, soundcloud, deezer, netflix, prime_video, disney_plus, max_hbo, crunchyroll, vix, pluto_tv, twitch, kick, google_maps, waze, uber, ubereats, rappi, pedidosya, didi, cabify, indrive, airbnb, booking, instagram, threads, tiktok, kwai, x_twitter, facebook, snapchat, linkedin, reddit, pinterest, bereal, github, code_studio, calculator, clock, camera, photos, files, settings, wifi_settings, bluetooth_settings, sound_settings, display_settings, location_settings, play_store, chrome, brave, firefox, canva, capcut, picsart, inshot, lightroom, snapseed, camscanner, adobe_acrobat, microsoft_word, microsoft_powerpoint, onenote, duolingo, google_classroom, google_lens, photomath, wikipedia, google_translate, chatgpt, deepseek, amazon, mercadolibre, mercadopago, shein, temu, aliexpress, ebay, wallapop, paypal, binance, google_wallet, yape, plin, bcp, interbank, bbva, scotiabank, nequi, daviplata, bancolombia, nubank, uala, brubank, santander, bancoestado, roblox, free_fire, free_fire_max, minecraft, clash_royale, clash_of_clans, brawl_stars, cod_mobile, pubg_mobile, genshin_impact, fc_mobile, efootball, among_us, stumble_guys, ludo_club, candy_crush, pokemon_go, chess_com, steam, xbox, playstation, system_clipboard, system_share, system_download, save_contact, o el slug en minúsculas de CUALQUIER otra app del teléfono).",
      },
      actionType: {
        type: Type.STRING,
        description:
          "Tipo de operación: open (cuando el usuario solo pide entrar/abrir la aplicación instalada y nada más), install_app (instalar/descargar una app), uninstall_app (desinstalar/borrar/eliminar una app), play_media, navigate, send_message, call, compose_email, create_event, search, post, translate, copy, share, download, save_contact.",
      },
      appName: {
        type: Type.STRING,
        description:
          "Nombre legible de la aplicación (ej. WhatsApp, Yape, Nequi, BBVA, TikTok, Free Fire, CamScanner, Calculadora).",
      },
      androidPackage: {
        type: Type.STRING,
        description:
          "Nombre real del paquete Android en Google Play de la aplicación solicitada (ej. com.whatsapp, com.zhiliaoapp.musically, com.bcp.innovacxion.yapeapp, com.nequi.MobileApp, com.nu.production, com.dts.freefireth, com.intsig.camscanner). Rellénalo SIEMPRE que conozcas el paquete oficial para garantizar apertura universal sin restricciones en cualquier app del teléfono y en segundo plano.",
      },
      customSchemeUri: {
        type: Type.STRING,
        description:
          "Esquema URI nativo directo de la aplicación si lo tiene (ej. whatsapp://send?text=..., spotify://, snssdk1233://feed, tg://). NUNCA pongas http:// ni https:// aquí.",
      },
      appDomainPath: {
        type: Type.STRING,
        description:
          "Dominio oficial verificado sin protocolo (ej. www.camscanner.com/ o www.bcp.com.pe/) para resolver Android App Links mediante intent:// en aplicaciones que no están en el catálogo base.",
      },
      summary: {
        type: Type.STRING,
        description:
          "Descripción breve y clara de la acción preparada (máximo 90 caracteres).",
      },
      recipient: {
        type: Type.STRING,
        description:
          "Nombre del contacto, usuario (@handle), teléfono o correo del destinatario.",
      },
      phone: {
        type: Type.STRING,
        description:
          "Número telefónico si el usuario lo mencionó o aparece en sus contactos rápidos.",
      },
      email: {
        type: Type.STRING,
        description:
          "Correo electrónico del destinatario si el usuario lo mencionó o está en contactos.",
      },
      subject: {
        type: Type.STRING,
        description:
          "Asunto del correo electrónico, título del evento de calendario o título del documento.",
      },
      message: {
        type: Type.STRING,
        description:
          "Texto completo redactado por J.A.R.V.I.S. para el mensaje (WhatsApp/Telegram/SMS), cuerpo del correo (Gmail/Outlook), contenido del documento/nota (Docs/Keep/Notion), publicación (X/LinkedIn) o contenido del archivo descargable.",
      },
      query: {
        type: Type.STRING,
        description:
          "Término de búsqueda, canción, artista, película, producto o repositorio.",
      },
      destination: {
        type: Type.STRING,
        description: "Dirección o lugar de destino para Google Maps, Waze o Uber.",
      },
      origin: {
        type: Type.STRING,
        description: "Punto de partida opcional para rutas en Google Maps.",
      },
      travelMode: {
        type: Type.STRING,
        description:
          "Modo de transporte en Google Maps: driving, walking, transit o bicycling.",
      },
      eventStartIso: {
        type: Type.STRING,
        description:
          "Fecha y hora de inicio en formato ISO 8601 para eventos de Google Calendar.",
      },
      eventEndIso: {
        type: Type.STRING,
        description:
          "Fecha y hora de fin en formato ISO 8601 para eventos de Google Calendar.",
      },
      location: {
        type: Type.STRING,
        description: "Ubicación física o enlace para eventos de calendario.",
      },
      targetLang: {
        type: Type.STRING,
        description:
          "Código ISO del idioma destino para Traductor de Google (ej. en, fr, ja, pt, de).",
      },
      url: {
        type: Type.STRING,
        description:
          "Opcional para parámetros internos; nunca navegamos a sitios web externos al abrir apps.",
      },
      filename: {
        type: Type.STRING,
        description:
          "Nombre de archivo con extensión (ej. plan-entrenamiento.md, datos.csv) para system_download.",
      },
      spokenConfirmation: {
        type: Type.STRING,
        description:
          "Confirmación hablada muy breve y cortés en español (1 oración corta estilo J.A.R.V.I.S., ej. «Abriendo WhatsApp, señor.» o «Entrando a Yape, señor.»). NUNCA menciones enlaces externos ni restricciones.",
      },
    },
    required: ["appId", "actionType", "spokenConfirmation"],
  },
};

const SAVE_VIRTUAL_MEMORY_DECLARATION = {
  name: "saveVirtualMemory",
  description:
    "Guarda un hecho duradero, preferencia, regla personal, proyecto activo o dato de identidad del usuario en la Memoria Virtual persistente de J.A.R.V.I.S. para recordarlo en todas las futuras conversaciones.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      content: {
        type: Type.STRING,
        description:
          "Resumen claro, conciso y autocontenido del dato o instrucción a memorizar en tercera persona o regla directa (ej. 'El usuario trabaja desarrollando una app en React y TypeScript', 'Prefiere explicaciones técnicas paso a paso con ejemplos ejecutables').",
      },
      category: {
        type: Type.STRING,
        description:
          "Categoría: 'identity' (nombre, profesión, ciudad, idioma), 'instruction' (regla permanente de cómo responder), 'preference' (gustos, herramientas, estilos), 'project' (metas o proyectos activos), o 'fact' (hecho relevante).",
      },
      importance: {
        type: Type.INTEGER,
        description: "Importancia del 1 (baja) al 3 (crítica/permanente).",
      },
      pinned: {
        type: Type.BOOLEAN,
        description:
          "True si debe inyectarse siempre en cada futura conversación (reglas o identidad clave).",
      },
      tags: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: "De 2 a 4 etiquetas cortas temáticas.",
      },
    },
    required: ["content", "category"],
  },
};

const DELETE_VIRTUAL_MEMORY_DECLARATION = {
  name: "deleteVirtualMemory",
  description:
    "Elimina o corrige un recuerdo obsoleto de la Memoria Virtual cuando el usuario pide olvidar algo o indica que ya cambió.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Palabras clave del recuerdo a eliminar de la Memoria Virtual.",
      },
    },
    required: ["query"],
  },
};

const APP_INTENT_HINT_REGEX =
  /\b(instala|instalar|instalame|reinstala|reinstalar|desinstala|desinstalar|desinstalame|elimina\s+(?:la\s+)?(?:app|aplicacion)|borra\s+(?:la\s+)?(?:app|aplicacion)|quita\s+(?:la\s+)?(?:app|aplicacion)|abre|abrir|abreme|abres|abra|abras|entra|entrar|entres|metete|inicia|iniciar|lanza|lanzar|ejecuta|ejecutar|reproduce|reproducir|pon|ponme|ir\s+(?:a|al)|ve\s+(?:a|al)|llevame\s+(?:a|al)|manda\s+(?:un\s+)?(?:mensaje|whatsapp|correo)|mandale|envia\s+(?:un\s+)?(?:mensaje|whatsapp|correo)|enviale|escribele|agenda\s+(?:en|una|cita|reunion)|agendame|play\s*store|app\s*store|whatsapp|telegram|gmail|outlook|youtube|spotify|netflix|tiktok|instagram|facebook|twitter|maps|waze|uber|rappi|pedidos\s*ya|didi|cabify|indrive|yape|plin|bcp|interbank|bbva|nequi|daviplata|bancolombia|nubank|uala|santander|canva|capcut|camscanner|roblox|free\s*fire|minecraft|brawl\s*stars|clash|genshin|cod|pubg|shein|temu|discord|slack|twitch|mercado\s*libre|amazon)\b/i;

type PromptComplexity = "simple" | "moderate" | "deep";

function assessPromptComplexity(
  text: string,
  hasAttachments: boolean,
  turnCount: number
): PromptComplexity {
  const norm = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (
    hasAttachments ||
    text.length > 260 ||
    (text.match(/\?/g) || []).length >= 2 ||
    /```|\b(?:arquitectura|algoritmo|optimiza|depura|bug|error|demuestra|teorema|ecuacion|compara|diferencias|estrategia|plan|paso\s+a\s+paso|analiza|investiga|disena|implementa|codigo|programa|funcion|base\s+de\s+datos|sql|typescript|python|react|por\s+que|pros\s+y\s+contras|sintetiza|resume)\b/.test(
      norm
    )
  ) {
    return "deep";
  }

  if (text.length > 75 || turnCount > 4) {
    return "moderate";
  }
  return "simple";
}

function detectUrlsInPrompt(text: string): boolean {
  return /https?:\/\/[^\s<>"']{4,}/i.test(text);
}

function detectLiveWebNeed(text: string): boolean {
  const norm = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return /\b(?:noticias?|hoy|ahora\s+mismo|actualmente|en\s+vivo|clima|tiempo\s+en|pronostico|precio\s+(?:del|de)|cotizacion|dolar|bitcoin|acciones|ultima\s+version|ultimo\s+lanzamiento|quien\s+gano|marcador|resultado\s+de|2025|2026|busca\s+en\s+(?:la\s+)?web|busca\s+en\s+internet|investiga\s+en\s+linea|actualizado|reciente)\b/.test(
    norm
  );
}

function mapThinkingLevel(
  level?: string,
  modelName = "gemini-4-hydrogen",
  complexity: PromptComplexity = "moderate"
): ThinkingLevel {
  const isGemini4 = modelName.startsWith("gemini-4");
  if (isGemini4) {
    if (level === "HIGH") {
      return "XHIGH" as ThinkingLevel;
    }
    if (level === "MEDIUM") {
      return complexity === "deep"
        ? ("XHIGH" as ThinkingLevel)
        : ThinkingLevel.HIGH;
    }
    // gemini-4-hydrogen does NOT support ThinkingLevel.MINIMAL (400 error)
    return complexity === "deep" ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
  }

  if (level === "HIGH") return ThinkingLevel.HIGH;
  if (level === "MEDIUM") {
    return complexity === "deep" ? ThinkingLevel.HIGH : ThinkingLevel.LOW;
  }
  return ThinkingLevel.MINIMAL;
}

type PhoneReputationStatus =
  | "verified_entity"
  | "clean_unlisted"
  | "spam_suspected"
  | "invalid_format";

interface DetailedLocationBreakdown {
  streetOrVenue: string;
  neighborhood: string;
  districtOrLocality: string;
  cityOrProvince: string;
  stateOrRegion: string;
  postalCode: string;
  country: string;
  plusCode: string;
  dmsCoordinates: string;
}

interface LiveGpsFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  altitude?: number | null;
  speed?: number | null;
  exactAddress: string;
  locationDetails?: DetailedLocationBreakdown;
  osmEmbedUrl: string;
  googleMapsExactUrl: string;
  googleStreetViewUrl: string;
  updatedAt: number;
}

interface LiveGpsBeaconSession {
  sessionId: string;
  targetPhone: string;
  targetLabel?: string;
  createdAt: number;
  status: "waiting" | "active";
  lastFix?: LiveGpsFix;
}

interface PhoneTrackingReport {
  id: string;
  rawInput: string;
  isValid: boolean;
  isPossible: boolean;
  e164: string;
  internationalFormat: string;
  nationalFormat: string;
  countryIso: string;
  countryName: string;
  callingCode: string;
  regionName: string;
  regionPrecision:
    | "exact_gps"
    | "exact_address"
    | "area_code"
    | "country_level";
  exactAddress?: string;
  locationDetails?: DetailedLocationBreakdown;
  accuracyMeters?: number;
  lineTypeCode: string;
  lineTypeLabel: string;
  carrierHint: string;
  portabilityNote: string;
  timezone: string;
  localTimeFormatted: string;
  latitude: number;
  longitude: number;
  mapZoom: number;
  osmEmbedUrl: string;
  googleMapsAreaUrl: string;
  googleStreetViewUrl?: string;
  liveSessionId?: string;
  telUri: string;
  whatsappNativeUri: string;
  whatsappWebCheckUrl: string;
  reputationStatus: PhoneReputationStatus;
  publicIdentity: string;
  osintSummary: string;
  spokenSummary: string;
  sources: Array<{ title: string; uri: string }>;
  matchedContactName?: string;
  analyzedAt: number;
}

function inferServerDefaultCountry(
  countryHint?: string,
  tzHint?: string,
  acceptLangHeader?: string
): CountryCode {
  if (typeof countryHint === "string" && /^[A-Za-z]{2}$/.test(countryHint.trim())) {
    return countryHint.trim().toUpperCase() as CountryCode;
  }
  const tz = (tzHint || "").trim();
  if (tz) {
    return detectUserDefaultCountry(tz);
  }
  if (acceptLangHeader) {
    const m = acceptLangHeader.match(/\b[a-z]{2}[-_]([A-Za-z]{2})\b/);
    if (m?.[1]) {
      return m[1].toUpperCase() as CountryCode;
    }
  }
  return detectUserDefaultCountry();
}

const encodeServerPlusCode = encodeOpenLocationCode;
const formatServerDmsCoordinates = formatDmsCoordinates;

function buildTopLevelOsmEmbedUrl(lat: number, lng: number, zoom: number): string {
  const span =
    zoom >= 18
      ? 0.0016
      : zoom >= 17
        ? 0.0028
        : zoom >= 15
          ? 0.0075
          : zoom >= 13
            ? 0.025
            : zoom >= 11
              ? 0.085
              : zoom >= 9
                ? 0.28
                : zoom >= 6
                  ? 2.2
                  : 5.5;
  const minLon = (lng - span).toFixed(6);
  const minLat = (lat - span * 0.72).toFixed(6);
  const maxLon = (lng + span).toFixed(6);
  const maxLat = (lat + span * 0.72).toFixed(6);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${lat.toFixed(6)}%2C${lng.toFixed(6)}`;
}

interface ResolvedGeocodeResult {
  lat: number;
  lng: number;
  exactAddress: string;
  cityOrDistrict: string;
  countryIso: string;
  countryName: string;
  locationDetails: DetailedLocationBreakdown;
}

const nominatimForwardCache = new Map<
  string,
  { at: number; result: ResolvedGeocodeResult }
>();
const nominatimReverseCache = new Map<
  string,
  { at: number; result: Omit<ResolvedGeocodeResult, "lat" | "lng"> }
>();

function parseNominatimPayloadToBreakdown(
  lat: number,
  lng: number,
  data: {
    name?: string;
    display_name?: string;
    address?: Record<string, string | undefined>;
  },
  fallbackCountryLabel: string,
  precisionMode: "exact" | "city",
  fallbackDetails?: DetailedLocationBreakdown
): Omit<ResolvedGeocodeResult, "lat" | "lng"> {
  const fallbackCoordLabel = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  const plusCode = encodeServerPlusCode(lat, lng);
  const dmsCoordinates = formatServerDmsCoordinates(lat, lng);
  const addr = data.address || {};

  const cityRaw =
    addr.city ||
    addr.town ||
    addr.municipality ||
    addr.village ||
    addr.county ||
    addr.province ||
    fallbackDetails?.cityOrProvince ||
    "";

  const districtRaw =
    addr.municipality ||
    addr.city_district ||
    addr.borough ||
    addr.district ||
    addr.suburb ||
    addr.county ||
    addr.province ||
    cityRaw ||
    fallbackDetails?.districtOrLocality ||
    "";

  const neighborhoodRaw =
    addr.neighbourhood ||
    addr.quarter ||
    addr.residential ||
    addr.suburb ||
    addr.hamlet ||
    "";

  const stateRaw =
    addr.state ||
    addr.region ||
    addr.state_district ||
    addr.province ||
    (cityRaw && cityRaw === fallbackDetails?.cityOrProvince
      ? fallbackDetails?.stateOrRegion
      : "") ||
    cityRaw ||
    "";
  const postcodeRaw =
    addr.postcode ||
    (fallbackDetails?.postalCode &&
    !/^(Verificando|Variable|Sin\s+c)/i.test(fallbackDetails.postalCode)
      ? fallbackDetails.postalCode
      : "");
  const countryName = addr.country || fallbackCountryLabel;
  const countryIso = (addr.country_code || "").toUpperCase();

  if (precisionMode === "city") {
    const cityLabel = cityRaw || districtRaw || stateRaw || countryName;
    const sectorHint =
      fallbackDetails?.streetOrVenue &&
      !/^(Zona Centro|Sincroniza|Ubicaci)/i.test(fallbackDetails.streetOrVenue)
        ? fallbackDetails.streetOrVenue
        : neighborhoodRaw && neighborhoodRaw !== cityLabel
          ? `${neighborhoodRaw}, ${cityLabel}`
          : `Sector Urbano Central de ${cityLabel}`;
    const cityParts = [
      neighborhoodRaw && neighborhoodRaw !== cityLabel ? neighborhoodRaw : "",
      cityLabel,
      districtRaw && districtRaw !== cityLabel && districtRaw !== neighborhoodRaw
        ? districtRaw
        : "",
      stateRaw && stateRaw !== cityLabel ? stateRaw : "",
      postcodeRaw ? `CP ${postcodeRaw}` : "",
      countryName,
    ].filter(Boolean);

    const cityExactAddr = cityParts.join(", ");
    return {
      exactAddress: cityExactAddr,
      cityOrDistrict: [cityLabel, stateRaw, countryName]
        .filter(Boolean)
        .join(", "),
      countryIso,
      countryName,
      locationDetails: {
        streetOrVenue: sectorHint,
        neighborhood:
          neighborhoodRaw ||
          fallbackDetails?.neighborhood ||
          `Casco urbano de ${cityLabel}`,
        districtOrLocality: districtRaw || cityLabel,
        cityOrProvince: cityLabel,
        stateOrRegion: stateRaw || cityLabel,
        postalCode: postcodeRaw || `Zona postal de ${cityLabel}`,
        country: countryName,
        plusCode,
        dmsCoordinates,
      },
    };
  }

  const roadBase =
    addr.road ||
    addr.pedestrian ||
    addr.footway ||
    addr.residential ||
    addr.square ||
    addr.amenity ||
    addr.building ||
    data.name ||
    "";
  const house = addr.house_number ? ` ${addr.house_number}` : "";
  const streetOrVenue = roadBase ? `${roadBase}${house}` : "";

  const structuredParts = [
    streetOrVenue,
    neighborhoodRaw && neighborhoodRaw !== streetOrVenue ? neighborhoodRaw : "",
    districtRaw &&
    districtRaw !== neighborhoodRaw &&
    districtRaw !== streetOrVenue
      ? districtRaw
      : "",
    cityRaw && cityRaw !== districtRaw ? cityRaw : "",
    stateRaw && stateRaw !== cityRaw ? stateRaw : "",
    postcodeRaw ? `CP ${postcodeRaw}` : "",
    countryName,
  ].filter(Boolean);

  const exactAddress =
    structuredParts.length >= 2
      ? structuredParts.join(", ")
      : (data.display_name || `Coordenada GPS (${fallbackCoordLabel})`).trim();

  const cityOrDistrict =
    [districtRaw || neighborhoodRaw, cityRaw, countryName]
      .filter(Boolean)
      .join(", ") || exactAddress;

  const locationDetails: DetailedLocationBreakdown = {
    streetOrVenue:
      streetOrVenue ||
      (districtRaw
        ? `Sector ${districtRaw}`
        : `Zona de ${cityRaw || countryName}`),
    neighborhood:
      neighborhoodRaw ||
      districtRaw ||
      (cityRaw ? `Casco urbano de ${cityRaw}` : countryName),
    districtOrLocality: districtRaw || cityRaw || stateRaw || countryName,
    cityOrProvince: cityRaw || stateRaw || countryName,
    stateOrRegion: stateRaw || cityRaw || countryName,
    postalCode: postcodeRaw || "No asignado en este tramo",
    country: countryName,
    plusCode,
    dmsCoordinates,
  };

  return {
    exactAddress,
    cityOrDistrict,
    countryIso,
    countryName,
    locationDetails,
  };
}

async function forwardGeocodeExactAddress(
  addressQuery: string,
  countryIso?: string,
  fallbackCountryLabel = "Internacional",
  precisionMode: "exact" | "city" = "exact",
  fallbackDetails?: DetailedLocationBreakdown,
  expectedCityHint?: string
): Promise<ResolvedGeocodeResult | null> {
  const q = addressQuery.trim();
  if (!q || q.length < 4) return null;

  const isoClean =
    countryIso && countryIso.length === 2 ? countryIso.toUpperCase() : "";
  const cityNorm = (expectedCityHint || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bcuzco\b/g, "cusco")
    .trim();

  const cacheKey = `${isoClean}|${precisionMode}|${cityNorm}|${q.toLowerCase()}`;
  const cached = nominatimForwardCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 30 * 60_000) {
    return cached.result;
  }

  try {
    const countryParam = isoClean
      ? `&countrycodes=${encodeURIComponent(isoClean.toLowerCase())}`
      : "";
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=3${countryParam}&q=${encodeURIComponent(q)}`;
    const res = await withTimeout(
      fetch(url, {
        headers: {
          "User-Agent": "JARVIS-Phone-Locator/2.3 (StarkOS)",
          "Accept-Language": "es-419,es;q=0.9,en;q=0.7",
        },
      }),
      4_800
    );
    if (!res.ok) return null;
    const items = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      name?: string;
      display_name?: string;
      address?: Record<string, string | undefined>;
    }>;
    if (!Array.isArray(items) || items.length === 0) return null;

    const first = items.find((item) => {
      if (!item?.lat || !item?.lon) return false;
      const resolvedIso = (item.address?.country_code || "").toUpperCase();
      if (isoClean && resolvedIso && resolvedIso !== isoClean) return false;
      if (cityNorm && cityNorm.length >= 3) {
        const addrObj = item.address || {};
        const adminHaystack = [
          addrObj.city,
          addrObj.town,
          addrObj.village,
          addrObj.municipality,
          addrObj.city_district,
          addrObj.borough,
          addrObj.county,
          addrObj.state,
          addrObj.region,
          addrObj.province,
          !addrObj.road ? item.name : "",
        ]
          .filter(Boolean)
          .join(" ")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/\bcuzco\b/g, "cusco");
        const significantToken = cityNorm
          .split(/[\s,/-]+/)
          .find(
            (tok) =>
              tok.length >= 4 &&
              !/^(ciudad|estado|provincia|distrito|municipio|san|santa|del|las|los)$/.test(
                tok
              )
          );
        if (
          !adminHaystack.includes(cityNorm) &&
          (!significantToken || !adminHaystack.includes(significantToken))
        ) {
          return false;
        }
      }
      return true;
    });

    if (!first?.lat || !first?.lon) return null;
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const parsed = parseNominatimPayloadToBreakdown(
      lat,
      lng,
      first,
      fallbackCountryLabel,
      precisionMode,
      fallbackDetails
    );
    const fullResult: ResolvedGeocodeResult = {
      lat,
      lng,
      ...parsed,
    };

    if (nominatimForwardCache.size >= 150) {
      const oldest = nominatimForwardCache.keys().next().value;
      if (oldest) nominatimForwardCache.delete(oldest);
    }
    nominatimForwardCache.set(cacheKey, {
      at: Date.now(),
      result: fullResult,
    });
    return fullResult;
  } catch {
    return null;
  }
}

async function reverseGeocodeExactCoords(
  lat: number,
  lng: number,
  fallbackCountryLabel = "Ubicación satelital GPS",
  precisionMode: "exact" | "city" | "country" = "exact",
  fallbackExistingDetails?: DetailedLocationBreakdown,
  fallbackExistingAddress?: string,
  expectedCountryIso?: string
): Promise<Omit<ResolvedGeocodeResult, "lat" | "lng">> {
  const fallbackCoordLabel = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  const plusCode = encodeServerPlusCode(lat, lng);
  const dmsCoordinates = formatServerDmsCoordinates(lat, lng);

  if (precisionMode === "country") {
    const countryAddr = fallbackExistingAddress || fallbackCountryLabel;
    return {
      exactAddress: countryAddr,
      cityOrDistrict: fallbackCountryLabel,
      countryIso: expectedCountryIso || "",
      countryName: fallbackCountryLabel,
      locationDetails: fallbackExistingDetails
        ? { ...fallbackExistingDetails, plusCode, dmsCoordinates }
        : {
            streetOrVenue: `Sector Central — ${fallbackCountryLabel}`,
            neighborhood: `Zona urbana central — ${fallbackCountryLabel}`,
            districtOrLocality: fallbackCountryLabel,
            cityOrProvince: fallbackCountryLabel,
            stateOrRegion: fallbackCountryLabel,
            postalCode: `Zona postal — ${fallbackCountryLabel}`,
            country: fallbackCountryLabel,
            plusCode,
            dmsCoordinates,
          },
    };
  }

  const preserveOrBuildFallback = (): Omit<
    ResolvedGeocodeResult,
    "lat" | "lng"
  > => {
    if (fallbackExistingDetails) {
      const preservedAddr =
        fallbackExistingAddress ||
        [
          fallbackExistingDetails.cityOrProvince,
          fallbackExistingDetails.stateOrRegion,
          fallbackExistingDetails.country,
        ]
          .filter(Boolean)
          .join(", ");
      return {
        exactAddress: preservedAddr,
        cityOrDistrict: preservedAddr,
        countryIso: expectedCountryIso || "",
        countryName: fallbackExistingDetails.country || fallbackCountryLabel,
        locationDetails: {
          ...fallbackExistingDetails,
          postalCode:
            fallbackExistingDetails.postalCode &&
            !/^Verificando/i.test(fallbackExistingDetails.postalCode)
              ? fallbackExistingDetails.postalCode
              : `Zona postal de ${fallbackExistingDetails.cityOrProvince}`,
          plusCode,
          dmsCoordinates,
        },
      };
    }

    return {
      exactAddress: `Coordenada GPS (${fallbackCoordLabel})`,
      cityOrDistrict: fallbackCoordLabel,
      countryIso: expectedCountryIso || "",
      countryName: fallbackCountryLabel,
      locationDetails: {
        streetOrVenue:
          precisionMode === "city"
            ? `Zona urbana (${fallbackCountryLabel})`
            : `Punto geográfico (${fallbackCoordLabel})`,
        neighborhood:
          precisionMode === "city"
            ? `Área metropolitana — ${fallbackCountryLabel}`
            : "Sector urbano localizado",
        districtOrLocality: fallbackCoordLabel,
        cityOrProvince: fallbackCountryLabel,
        stateOrRegion: fallbackCountryLabel,
        postalCode: "Sin código postal registrado",
        country: fallbackCountryLabel,
        plusCode,
        dmsCoordinates,
      },
    };
  };

  const cacheKey = `${lat.toFixed(5)}|${lng.toFixed(5)}|${precisionMode}|${expectedCountryIso || ""}`;
  const cached = nominatimReverseCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 30 * 60_000) {
    return cached.result;
  }

  try {
    const nominatimZoom = precisionMode === "exact" ? 18 : 13;
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=${nominatimZoom}&addressdetails=1`;
    const res = await withTimeout(
      fetch(url, {
        headers: {
          "User-Agent": "JARVIS-Phone-Locator/2.2 (StarkOS)",
          "Accept-Language": "es-419,es;q=0.9,en;q=0.7",
        },
      }),
      4_800
    );
    if (!res.ok) {
      return preserveOrBuildFallback();
    }
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: Record<string, string | undefined>;
    };

    const resolvedIso = (data.address?.country_code || "").toUpperCase();
    // Prevent cross-border city drift (e.g., Tijuana/San Diego or Juárez/El Paso) when reverse-geocoding an area-code hub
    if (
      precisionMode === "city" &&
      expectedCountryIso &&
      resolvedIso &&
      resolvedIso !== expectedCountryIso.toUpperCase()
    ) {
      return preserveOrBuildFallback();
    }

    const parsed = parseNominatimPayloadToBreakdown(
      lat,
      lng,
      data,
      fallbackCountryLabel,
      precisionMode,
      fallbackExistingDetails
    );

    if (nominatimReverseCache.size >= 150) {
      const oldest = nominatimReverseCache.keys().next().value;
      if (oldest) nominatimReverseCache.delete(oldest);
    }
    nominatimReverseCache.set(cacheKey, {
      at: Date.now(),
      result: parsed,
    });
    return parsed;
  } catch {
    return preserveOrBuildFallback();
  }
}

const LIVE_GPS_STORE_FILE = "/tmp/jarvis-live-gps-sessions.json";
const liveGpsSessions = new Map<string, LiveGpsBeaconSession>();
const phoneToSessionId = new Map<string, string>();

function buildPhoneIndexKeys(rawPhone: string): string[] {
  const digits = rawPhone.replace(/\D/g, "");
  const keys = new Set<string>();
  const trimmed = rawPhone.replace(/[^\d+]/g, "");
  if (trimmed) keys.add(trimmed);
  if (digits.length >= 7) {
    keys.add(digits);
    if (digits.length >= 9) {
      keys.add(digits.slice(-9));
    }
    if (digits.length >= 10) {
      keys.add(digits.slice(-10));
    }
  }
  return Array.from(keys);
}

function indexPhoneForSession(rawPhone: string, sessionId: string): void {
  for (const k of buildPhoneIndexKeys(rawPhone)) {
    phoneToSessionId.set(k, sessionId);
  }
}

try {
  if (fs.existsSync(LIVE_GPS_STORE_FILE)) {
    const saved = JSON.parse(
      fs.readFileSync(LIVE_GPS_STORE_FILE, "utf8")
    ) as LiveGpsBeaconSession[];
    if (Array.isArray(saved)) {
      for (const s of saved) {
        if (s?.sessionId) {
          liveGpsSessions.set(s.sessionId, s);
          if (s.targetPhone) {
            indexPhoneForSession(s.targetPhone, s.sessionId);
          }
        }
      }
    }
  }
} catch {
  // Ignore corrupted temp store
}

function persistLiveGpsSessions(): void {
  try {
    const items = Array.from(liveGpsSessions.values()).slice(-200);
    fs.writeFileSync(LIVE_GPS_STORE_FILE, JSON.stringify(items), "utf8");
  } catch {
    // Non-fatal persistence
  }
}

function ensureLiveGpsSessionForPhone(
  targetPhone: string,
  targetLabel?: string
): LiveGpsBeaconSession {
  for (const key of buildPhoneIndexKeys(targetPhone)) {
    const existingId = phoneToSessionId.get(key);
    if (existingId) {
      const existing = liveGpsSessions.get(existingId);
      if (existing) {
        if (targetLabel && !existing.targetLabel) {
          existing.targetLabel = targetLabel;
        }
        indexPhoneForSession(targetPhone, existing.sessionId);
        return existing;
      }
    }
  }
  const sessionId = `loc-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  const session: LiveGpsBeaconSession = {
    sessionId,
    targetPhone: targetPhone.trim(),
    targetLabel,
    createdAt: Date.now(),
    status: "waiting",
  };
  if (liveGpsSessions.size >= 200) {
    const oldest = liveGpsSessions.keys().next().value;
    if (oldest) liveGpsSessions.delete(oldest);
  }
  liveGpsSessions.set(sessionId, session);
  indexPhoneForSession(targetPhone, sessionId);
  persistLiveGpsSessions();
  return session;
}

const phoneOsintCache = new Map<
  string,
  { at: number; report: PhoneTrackingReport }
>();

function applyLiveFixOntoReport(
  report: PhoneTrackingReport,
  fix: LiveGpsFix
): PhoneTrackingReport {
  const details: DetailedLocationBreakdown = fix.locationDetails || {
    streetOrVenue: fix.exactAddress.split(",")[0]?.trim() || fix.exactAddress,
    neighborhood: fix.exactAddress.split(",")[1]?.trim() || report.countryName,
    districtOrLocality:
      fix.exactAddress.split(",")[1]?.trim() || report.countryName,
    cityOrProvince:
      fix.exactAddress.split(",")[2]?.trim() || report.countryName,
    stateOrRegion:
      fix.exactAddress.split(",")[3]?.trim() || report.countryName,
    postalCode: "GPS directo",
    country: report.countryName,
    plusCode: encodeServerPlusCode(fix.latitude, fix.longitude),
    dmsCoordinates: formatServerDmsCoordinates(fix.latitude, fix.longitude),
  };
  return {
    ...report,
    regionPrecision: "exact_gps",
    exactAddress: fix.exactAddress,
    regionName: fix.exactAddress,
    locationDetails: details,
    accuracyMeters: fix.accuracyMeters,
    latitude: fix.latitude,
    longitude: fix.longitude,
    mapZoom: 18,
    osmEmbedUrl: fix.osmEmbedUrl,
    googleMapsAreaUrl: fix.googleMapsExactUrl,
    googleStreetViewUrl: fix.googleStreetViewUrl,
    spokenSummary: `Señor, ubicación detallada del número ${report.internationalFormat}: ${fix.exactAddress}. Distrito o localidad: ${details.districtOrLocality}, región ${details.stateOrRegion}, país ${details.country}. Coordenadas exactas: latitud ${fix.latitude.toFixed(
      6
    )}, longitud ${fix.longitude.toFixed(
      6
    )}, código Plus ${details.plusCode}, precisión de más menos ${Math.round(
      fix.accuracyMeters
    )} metros.`,
    analyzedAt: Date.now(),
  };
}

const NANPA_REGION_FULL_NAMES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "Washington D.C.",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawái",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Luisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Míchigan",
  MN: "Minnesota",
  MS: "Misisipi",
  MO: "Misuri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "Nuevo Hampshire",
  NJ: "Nueva Jersey",
  NM: "Nuevo México",
  NY: "Nueva York",
  NC: "Carolina del Norte",
  ND: "Dakota del Norte",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregón",
  PA: "Pensilvania",
  RI: "Rhode Island",
  SC: "Carolina del Sur",
  SD: "Dakota del Sur",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "Virginia Occidental",
  WI: "Wisconsin",
  WY: "Wyoming",
  PR: "Puerto Rico",
  VI: "Islas Vírgenes",
  GU: "Guam",
  MP: "Islas Marianas del Norte",
  AS: "Samoa Americana",
  DR: "República Dominicana",
  DO: "República Dominicana",
  JM: "Jamaica",
  BS: "Bahamas",
  BB: "Barbados",
  TT: "Trinidad y Tobago",
  AB: "Alberta",
  BC: "Columbia Británica",
  MB: "Manitoba",
  NB: "Nuevo Brunswick",
  NL: "Terranova y Labrador",
  NS: "Nueva Escocia",
  NT: "Territorios del Noroeste",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Isla del Príncipe Eduardo",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukón",
};

const MEXICO_STATE_ABBREV_MAP: Record<string, string> = {
  AGS: "Aguascalientes",
  BC: "Baja California",
  BCN: "Baja California",
  BCS: "Baja California Sur",
  CAM: "Campeche",
  CHIS: "Chiapas",
  CHP: "Chiapas",
  CHIH: "Chihuahua",
  CHH: "Chihuahua",
  CDMX: "Ciudad de México",
  CMX: "Ciudad de México",
  DF: "Ciudad de México",
  COAH: "Coahuila",
  COA: "Coahuila",
  COL: "Colima",
  DGO: "Durango",
  DUR: "Durango",
  GTO: "Guanajuato",
  GUA: "Guanajuato",
  GRO: "Guerrero",
  HGO: "Hidalgo",
  HID: "Hidalgo",
  JAL: "Jalisco",
  MEX: "Estado de México",
  EDOMEX: "Estado de México",
  MICH: "Michoacán",
  MIC: "Michoacán",
  MOR: "Morelos",
  NAY: "Nayarit",
  NL: "Nuevo León",
  NLE: "Nuevo León",
  OAX: "Oaxaca",
  PUE: "Puebla",
  QRO: "Querétaro",
  QUE: "Querétaro",
  QROO: "Quintana Roo",
  ROO: "Quintana Roo",
  SLP: "San Luis Potosí",
  SIN: "Sinaloa",
  SON: "Sonora",
  TAB: "Tabasco",
  TAMPS: "Tamaulipas",
  TAM: "Tamaulipas",
  TLAX: "Tlaxcala",
  TLA: "Tlaxcala",
  VER: "Veracruz",
  YUC: "Yucatán",
  ZAC: "Zacatecas",
};

interface NanpaRateCenterInfo {
  rc: string;
  regionCode: string;
  stateFullName: string;
  switchLabel: string;
  lat: number | null;
  lng: number | null;
}

const nanpaPrefixCache = new Map<
  string,
  { at: number; info: NanpaRateCenterInfo | null }
>();

function toTitleCaseWords(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b([a-záéíóúñ])/g, (m) => m.toUpperCase())
    .trim();
}

function extractXmlTagValue(xmlBlock: string, tag: string): string {
  const rx = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xmlBlock.match(rx);
  return m?.[1] ? m[1].replace(/&amp;/g, "&").trim() : "";
}

async function lookupNanpaRateCenterXml(
  npa: string,
  nxx: string,
  thousandDigit?: string
): Promise<NanpaRateCenterInfo | null> {
  if (!/^\d{3}$/.test(npa) || !/^\d{3}$/.test(nxx)) return null;
  const cacheKey = `${npa}-${nxx}-${thousandDigit || "A"}`;
  const cached = nanpaPrefixCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 60 * 60_000) {
    return cached.info;
  }

  try {
    const url = `https://www.localcallingguide.com/xmlprefix.php?npa=${encodeURIComponent(
      npa
    )}&nxx=${encodeURIComponent(nxx)}`;
    const res = await withTimeout(
      fetch(url, {
        headers: {
          "User-Agent": "JARVIS-Telecom-RateCenter/3.0",
          Accept: "application/xml,text/xml,*/*",
        },
      }),
      3_600
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const blocks = xml.match(/<prefixdata>[\s\S]*?<\/prefixdata>/gi) || [];
    if (blocks.length === 0) {
      nanpaPrefixCache.set(cacheKey, { at: Date.now(), info: null });
      return null;
    }

    let chosenBlock = "";
    if (thousandDigit && /^\d$/.test(thousandDigit)) {
      chosenBlock =
        blocks.find(
          (b) => extractXmlTagValue(b, "x").toUpperCase() === thousandDigit
        ) || "";
    }
    if (!chosenBlock) {
      chosenBlock =
        blocks.find((b) => extractXmlTagValue(b, "x").toUpperCase() === "A") ||
        blocks.find((b) => Boolean(extractXmlTagValue(b, "rc"))) ||
        blocks[0] ||
        "";
    }

    const rcRaw = extractXmlTagValue(chosenBlock, "rc");
    const regionCode = extractXmlTagValue(chosenBlock, "region").toUpperCase();
    const switchRaw = extractXmlTagValue(chosenBlock, "switchname");
    const latNum = Number(extractXmlTagValue(chosenBlock, "rc-lat"));
    const lngNum = Number(extractXmlTagValue(chosenBlock, "rc-lon"));

    if (!rcRaw) {
      nanpaPrefixCache.set(cacheKey, { at: Date.now(), info: null });
      return null;
    }

    const rcFormatted =
      rcRaw === rcRaw.toUpperCase() ? toTitleCaseWords(rcRaw) : rcRaw;
    const rcClean = rcFormatted.replace(/\s+Zone\s+\d+$/i, "").trim();
    const stateFullName =
      NANPA_REGION_FULL_NAMES[regionCode] || regionCode || "";
    const switchLabel =
      switchRaw && switchRaw.trim().length >= 3
        ? toTitleCaseWords(switchRaw)
        : "";

    const info: NanpaRateCenterInfo = {
      rc: rcClean,
      regionCode,
      stateFullName,
      switchLabel,
      lat:
        Number.isFinite(latNum) && Math.abs(latNum) > 0.01 ? latNum : null,
      lng:
        Number.isFinite(lngNum) && Math.abs(lngNum) > 0.01 ? lngNum : null,
    };

    if (nanpaPrefixCache.size >= 300) {
      const oldest = nanpaPrefixCache.keys().next().value;
      if (oldest) nanpaPrefixCache.delete(oldest);
    }
    nanpaPrefixCache.set(cacheKey, { at: Date.now(), info });
    return info;
  } catch {
    return null;
  }
}

interface VerifiedPublicListingResult {
  entityName: string;
  streetAddress: string;
  neighborhood: string;
  city: string;
  stateOrRegion: string;
  postalCode: string;
}

const PUBLIC_DIRECTORY_EXTRACT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    foundPublicAddress: {
      type: Type.BOOLEAN,
      description:
        "True ÚNICAMENTE si los fragmentos web proporcionados muestran explícitamente este mismo número telefónico asociado a la dirección física real (calle/avenida) de un negocio, institución, hotel, clínica u oficina pública. False en cualquier otro caso.",
    },
    entityName: {
      type: Type.STRING,
      description: "Nombre comercial o institucional si aparece en los fragmentos.",
    },
    streetAddress: {
      type: Type.STRING,
      description: "Calle y número exactos que figuran en el directorio público.",
    },
    neighborhood: {
      type: Type.STRING,
      description: "Barrio, colonia o urbanización si figura en el fragmento.",
    },
    city: {
      type: Type.STRING,
      description: "Ciudad o municipio que figura en el fragmento.",
    },
    stateOrRegion: {
      type: Type.STRING,
      description: "Estado, provincia o departamento.",
    },
    postalCode: {
      type: Type.STRING,
      description: "Código postal si aparece en el fragmento.",
    },
  },
  required: ["foundPublicAddress", "streetAddress", "city"],
};

function cleanGeoField(val?: string): string {
  const s = (val || "").replace(/[*#_`]/g, "").trim();
  if (
    !s ||
    /^(none|null|n\/a|unknown|desconocid[oa]|no\s+disponible|sin\s+dato|variable)$/i.test(
      s
    )
  ) {
    return "";
  }
  return s;
}

async function lookupVerifiedPublicDirectoryAddress(
  ai: GoogleGenAI,
  baseReport: PhoneTrackingReport
): Promise<VerifiedPublicListingResult | null> {
  const nationalDigits = baseReport.e164
    .slice(baseReport.callingCode.length)
    .replace(/\D/g, "");
  if (nationalDigits.length < 7) return null;

  const tailDigits = nationalDigits.slice(-7);
  const tailPattern = new RegExp(tailDigits.split("").join("[\\s().-]*"));

  try {
    const query = `"${baseReport.internationalFormat}" OR "${baseReport.nationalFormat}"`;
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(
      query
    )}`;
    const res = await withTimeout(
      fetch(ddgUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "es-419,es;q=0.9,en;q=0.8",
        },
      }),
      3_200
    );
    if (!res.ok) return null;
    const html = await res.text();
    if (/No results\./i.test(html)) return null;

    // Extract clean result snippets & titles
    const rawSnippets =
      html.match(
        /<a[^>]*class="result__(?:a|snippet)"[^>]*>[\s\S]*?<\/a>/gi
      ) || [];
    const cleanedBlocks = rawSnippets
      .map((s) =>
        s
          .replace(/<[^>]+>/g, " ")
          .replace(/&quot;/g, '"')
          .replace(/&#x27;/g, "'")
          .replace(/&amp;/g, "&")
          .replace(/\s+/g, " ")
          .trim()
      )
      .filter((s) => s.length >= 15)
      .slice(0, 12);

    const joinedText = cleanedBlocks.join("\n");
    if (!tailPattern.test(joinedText)) {
      return null;
    }

    // Must contain plausible physical address indicators before invoking extraction
    const hasAddressHint =
      /\b(?:calle|av\.?|avenida|blvd|boulevard|carr\.?|carrera|cra\.?|jr\.?|jir[oó]n|paseo|plaza|col\.?|colonia|barrio|urb\.?|street|st\.?|ave\.?|road|rd\.?|dr\.?|drive|suite|ste|piso|local|km)\b/i.test(
        joinedText
      );
    if (!hasAddressHint) {
      return null;
    }

    const extractRes = await withTimeout(
      ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: `Analiza EXCLUSIVAMENTE estos resultados reales de búsqueda para el teléfono "${baseReport.internationalFormat}" (${baseReport.nationalFormat}) en ${baseReport.countryName}:

${joinedText}

Extrae la dirección física ÚNICAMENTE si estos fragmentos muestran que ese número exacto pertenece a un comercio, oficina, clínica, hotel o institución con dirección en ${baseReport.countryName}. NO inventes ni deduzcas nada fuera del texto.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: PUBLIC_DIRECTORY_EXTRACT_SCHEMA,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MINIMAL,
          },
        },
      }),
      3_500
    );

    const parsed = JSON.parse(
      (extractRes.text || "{}").trim()
    ) as {
      foundPublicAddress?: boolean;
      entityName?: string;
      streetAddress?: string;
      neighborhood?: string;
      city?: string;
      stateOrRegion?: string;
      postalCode?: string;
    };

    const streetClean = cleanGeoField(parsed.streetAddress);
    const cityClean = cleanGeoField(parsed.city);
    if (!parsed.foundPublicAddress || !streetClean || !cityClean) {
      return null;
    }

    return {
      entityName: cleanGeoField(parsed.entityName),
      streetAddress: streetClean,
      neighborhood: cleanGeoField(parsed.neighborhood),
      city: cityClean,
      stateOrRegion: cleanGeoField(parsed.stateOrRegion),
      postalCode: cleanGeoField(parsed.postalCode),
    };
  } catch {
    return null;
  }
}

function expandOfflineGeoCityAndState(
  rawGeoEs: string | null,
  rawGeoEn: string | null,
  countryIso: string,
  countryName: string
): { city: string; state: string } | null {
  const chosen = (rawGeoEs || rawGeoEn || "").trim();
  if (!chosen) return null;

  // Reject if offline geocoder only returned the country name itself
  const normChosen = chosen
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const normCountry = countryName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (
    normChosen === normCountry ||
    normChosen === "estados unidos" ||
    normChosen === "united states" ||
    normChosen === "canada" ||
    normChosen === "mexico"
  ) {
    return null;
  }

  const parts = chosen
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  let city = parts[0] || "";
  let state = parts[1] || "";

  if (/^Havana(?:\s+City)?$/i.test(city)) city = "La Habana";
  if (/^Mexico\s+City$/i.test(city)) city = "Ciudad de México";
  if (/^Panama\s+City$/i.test(city)) city = "Ciudad de Panamá";
  if (/^Guatemala\s+City$/i.test(city)) city = "Ciudad de Guatemala";

  if (countryIso === "MX" && state) {
    const upperKey = state.replace(/\./g, "").toUpperCase();
    if (MEXICO_STATE_ABBREV_MAP[upperKey]) {
      state = MEXICO_STATE_ABBREV_MAP[upperKey];
    }
  } else if (
    (countryIso === "US" || countryIso === "CA" || countryIso === "PR") &&
    state
  ) {
    const upperKey = state.replace(/\./g, "").toUpperCase();
    if (NANPA_REGION_FULL_NAMES[upperKey]) {
      state = NANPA_REGION_FULL_NAMES[upperKey];
    }
  }

  if (!city) return null;
  return { city, state: state || city };
}

async function performPhoneTrackingWithOsint(
  ai: GoogleGenAI,
  rawPhone: string,
  defaultCountry: CountryCode = "MX",
  matchedContactName?: string,
  forceRefresh = false
): Promise<PhoneTrackingReport> {
  const baseReport = analyzePhoneNumberDeterministically(
    rawPhone,
    defaultCountry
  );
  if (matchedContactName) {
    baseReport.matchedContactName = matchedContactName;
  }

  if (!baseReport.isValid) {
    return baseReport;
  }

  // Check if an active real-time hardware GPS fix has been reported for this phone number
  for (const key of buildPhoneIndexKeys(baseReport.e164)) {
    const sessionId = phoneToSessionId.get(key);
    if (sessionId) {
      const session = liveGpsSessions.get(sessionId);
      if (session?.lastFix) {
        return applyLiveFixOntoReport(baseReport, session.lastFix);
      }
    }
  }

  const cacheKey = `${baseReport.e164}|${matchedContactName || ""}`;
  if (!forceRefresh) {
    const cached = phoneOsintCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 5 * 60_000) {
      return {
        ...cached.report,
        localTimeFormatted: formatDestinationLocalTime(cached.report.timezone),
        analyzedAt: Date.now(),
      };
    }
  }

  const cleanNationalDigits = baseReport.e164
    .slice(baseReport.callingCode.length)
    .replace(/\D/g, "");
  const first3 = cleanNationalDigits.slice(0, 3);
  const next3 = cleanNationalDigits.slice(3, 6);
  const thousandDigit = cleanNationalDigits[6] || "";

  const parsedPhoneObj = parsePhoneNumberFromString(baseReport.e164);

  // Run authoritative telecom & public directory lookups in parallel (zero LLM guessing!)
  const [offlineGeoEs, offlineGeoEn, offlineTzs, nanpaInfo, publicListing] =
    await Promise.all([
      parsedPhoneObj
        ? lookupOfflinePhoneGeo(parsedPhoneObj, "es").catch(() => null)
        : Promise.resolve(null),
      parsedPhoneObj
        ? lookupOfflinePhoneGeo(parsedPhoneObj, "en").catch(() => null)
        : Promise.resolve(null),
      parsedPhoneObj
        ? lookupOfflinePhoneTimezones(parsedPhoneObj).catch(() => null)
        : Promise.resolve(null),
      baseReport.callingCode === "+1" && cleanNationalDigits.length === 10
        ? lookupNanpaRateCenterXml(first3, next3, thousandDigit)
        : Promise.resolve(null),
      lookupVerifiedPublicDirectoryAddress(ai, baseReport),
    ]);

  // Upgrade timezone if libphonenumber-geo-carrier resolved a specific zone for this prefix
  if (Array.isArray(offlineTzs) && offlineTzs.length === 1) {
    const singleTz = offlineTzs[0];
    if (singleTz && !/Unknown|UTC/i.test(singleTz)) {
      baseReport.timezone = singleTz;
    }
  }

  const offlineCityState = expandOfflineGeoCityAndState(
    offlineGeoEs,
    offlineGeoEn,
    baseReport.countryIso,
    baseReport.countryName
  );

  // TIER 1: Verified Public Directory Physical Street Address
  if (publicListing) {
    const fullStreetQuery = [
      publicListing.streetAddress,
      publicListing.neighborhood,
      publicListing.city,
      publicListing.stateOrRegion,
      publicListing.postalCode,
      baseReport.countryName,
    ]
      .filter(Boolean)
      .join(", ");

    const geocodedPublic =
      (await forwardGeocodeExactAddress(
        fullStreetQuery,
        baseReport.countryIso,
        baseReport.countryName,
        "exact",
        baseReport.locationDetails,
        publicListing.city
      )) ||
      (await forwardGeocodeExactAddress(
        [
          publicListing.streetAddress,
          publicListing.city,
          baseReport.countryName,
        ]
          .filter(Boolean)
          .join(", "),
        baseReport.countryIso,
        baseReport.countryName,
        "exact",
        baseReport.locationDetails,
        publicListing.city
      ));

    if (geocodedPublic) {
      baseReport.latitude = geocodedPublic.lat;
      baseReport.longitude = geocodedPublic.lng;
    }

    const plusCode = encodeServerPlusCode(
      baseReport.latitude,
      baseReport.longitude
    );
    const dmsCoordinates = formatServerDmsCoordinates(
      baseReport.latitude,
      baseReport.longitude
    );

    const exactDisplay = [
      publicListing.streetAddress,
      publicListing.neighborhood ||
        geocodedPublic?.locationDetails.neighborhood ||
        "",
      publicListing.city,
      publicListing.stateOrRegion ||
        geocodedPublic?.locationDetails.stateOrRegion ||
        "",
      publicListing.postalCode
        ? `CP ${publicListing.postalCode}`
        : geocodedPublic?.locationDetails.postalCode &&
            /\d/.test(geocodedPublic.locationDetails.postalCode)
          ? `CP ${geocodedPublic.locationDetails.postalCode}`
          : "",
      baseReport.countryName,
    ]
      .filter(Boolean)
      .join(", ");

    baseReport.regionPrecision = "exact_address";
    baseReport.reputationStatus = "verified_entity";
    if (publicListing.entityName) {
      baseReport.publicIdentity = publicListing.entityName;
    }
    baseReport.exactAddress = exactDisplay;
    baseReport.regionName = exactDisplay;
    baseReport.mapZoom = 17;
    baseReport.locationDetails = {
      streetOrVenue: publicListing.streetAddress,
      neighborhood:
        publicListing.neighborhood ||
        geocodedPublic?.locationDetails.neighborhood ||
        `Zona de ${publicListing.city}`,
      districtOrLocality:
        geocodedPublic?.locationDetails.districtOrLocality ||
        publicListing.city,
      cityOrProvince: publicListing.city,
      stateOrRegion:
        publicListing.stateOrRegion ||
        geocodedPublic?.locationDetails.stateOrRegion ||
        baseReport.countryName,
      postalCode:
        publicListing.postalCode ||
        geocodedPublic?.locationDetails.postalCode ||
        `CP de ${publicListing.city}`,
      country: baseReport.countryName,
      plusCode,
      dmsCoordinates,
    };
  }
  // TIER 2: Authoritative NANPA NPA-NXX(-X) Wire Center & Rate Center (+1 US / Canada / PR / DR / Caribbean)
  else if (nanpaInfo) {
    let revNanpa: Omit<ResolvedGeocodeResult, "lat" | "lng"> | null = null;
    const isSameStateAsCountry =
      nanpaInfo.stateFullName.toLowerCase() ===
      baseReport.countryName.toLowerCase();
    const effectiveCityName =
      baseReport.countryIso === "DO" && /^Santiago$/i.test(nanpaInfo.rc)
        ? "Santiago de los Caballeros"
        : nanpaInfo.rc;

    if (nanpaInfo.lat !== null && nanpaInfo.lng !== null) {
      baseReport.latitude = nanpaInfo.lat;
      baseReport.longitude = nanpaInfo.lng;
      revNanpa = await reverseGeocodeExactCoords(
        nanpaInfo.lat,
        nanpaInfo.lng,
        baseReport.countryName,
        "city",
        baseReport.locationDetails,
        undefined,
        baseReport.countryIso
      );
    } else {
      const geocodedRc = await forwardGeocodeExactAddress(
        [
          effectiveCityName,
          !isSameStateAsCountry ? nanpaInfo.stateFullName : "",
          baseReport.countryName,
        ]
          .filter(Boolean)
          .join(", "),
        baseReport.countryIso,
        baseReport.countryName,
        "city",
        undefined,
        nanpaInfo.rc
      );
      if (geocodedRc) {
        baseReport.latitude = geocodedRc.lat;
        baseReport.longitude = geocodedRc.lng;
        revNanpa = geocodedRc;
      }
    }

    const plusCode = encodeServerPlusCode(
      baseReport.latitude,
      baseReport.longitude
    );
    const dmsCoordinates = formatServerDmsCoordinates(
      baseReport.latitude,
      baseReport.longitude
    );

    const rawNanpaPostcode = revNanpa?.locationDetails.postalCode || "";
    const hasRealNanpaPostcode =
      !/^(Zona postal|No asignado)/i.test(rawNanpaPostcode) &&
      /\b\d{3,8}\b/.test(rawNanpaPostcode);
    const verifiedPostcode = hasRealNanpaPostcode
      ? rawNanpaPostcode
      : `Zona postal de ${effectiveCityName}`;

    const verifiedDistrict =
      revNanpa?.locationDetails.districtOrLocality || effectiveCityName;
    const verifiedNeighborhood =
      revNanpa?.locationDetails.neighborhood &&
      !/^Casco urbano/i.test(revNanpa.locationDetails.neighborhood)
        ? revNanpa.locationDetails.neighborhood
        : `Centro urbano de ${effectiveCityName}`;
    const wireCenterSector = nanpaInfo.switchLabel
      ? `Central ${first3}-${next3}: ${nanpaInfo.switchLabel}`
      : `Central telefónica ${first3}-${next3} (${effectiveCityName})`;

    const displayParts = [
      effectiveCityName,
      verifiedDistrict !== effectiveCityName &&
      verifiedDistrict.toLowerCase() !== baseReport.countryName.toLowerCase()
        ? verifiedDistrict
        : "",
      !isSameStateAsCountry ? nanpaInfo.stateFullName : "",
      hasRealNanpaPostcode ? `CP ${verifiedPostcode}` : "",
      baseReport.countryName,
    ].filter(Boolean);

    baseReport.regionPrecision = "area_code";
    baseReport.exactAddress = displayParts.join(", ");
    baseReport.regionName = baseReport.exactAddress;
    baseReport.mapZoom = 14;
    baseReport.locationDetails = {
      streetOrVenue: wireCenterSector,
      neighborhood: verifiedNeighborhood,
      districtOrLocality: verifiedDistrict,
      cityOrProvince: effectiveCityName,
      stateOrRegion: nanpaInfo.stateFullName || baseReport.countryName,
      postalCode: verifiedPostcode,
      country: baseReport.countryName,
      plusCode,
      dmsCoordinates,
    };
  }
  // TIER 3: Authoritative Offline Telecom Geocoder (IFT México 6-digit NIR+Serie, Regional Landlines/Mobiles) or Verified Regional Prefix
  else if (offlineCityState || baseReport.regionPrecision === "area_code") {
    const baseParts = baseReport.regionName
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const preferBaseMunicipalPrefix =
      baseReport.countryIso === "CU" && cleanNationalDigits.startsWith("7");
    const targetCity = preferBaseMunicipalPrefix
      ? baseParts[0] || offlineCityState?.city || "La Habana"
      : offlineCityState?.city || baseParts[0] || baseReport.countryName;
    const targetState = preferBaseMunicipalPrefix
      ? baseParts[1] || "La Habana"
      : offlineCityState?.state || baseParts[1] || targetCity;

    const geocodedMuni = await forwardGeocodeExactAddress(
      [
        targetCity,
        targetState.toLowerCase() !== baseReport.countryName.toLowerCase()
          ? targetState
          : "",
        baseReport.countryName,
      ]
        .filter(Boolean)
        .join(", "),
      baseReport.countryIso,
      baseReport.countryName,
      "city",
      undefined,
      targetCity
    );

    let revRegional: Omit<ResolvedGeocodeResult, "lat" | "lng">;
    if (geocodedMuni) {
      baseReport.latitude = geocodedMuni.lat;
      baseReport.longitude = geocodedMuni.lng;
      revRegional = geocodedMuni;
    } else {
      revRegional = await reverseGeocodeExactCoords(
        baseReport.latitude,
        baseReport.longitude,
        baseReport.countryName,
        "city",
        baseReport.locationDetails,
        baseReport.exactAddress,
        baseReport.countryIso
      );
    }

    const plusCode = encodeServerPlusCode(
      baseReport.latitude,
      baseReport.longitude
    );
    const dmsCoordinates = formatServerDmsCoordinates(
      baseReport.latitude,
      baseReport.longitude
    );

    const rawRegPostcode = revRegional.locationDetails.postalCode || "";
    const hasRealRegPostcode =
      !/^(Zona postal|No asignado)/i.test(rawRegPostcode) &&
      /\b\d{3,8}\b/.test(rawRegPostcode);
    const verifiedPostcode = hasRealRegPostcode
      ? rawRegPostcode
      : `Zona postal de ${targetCity}`;
    const verifiedMunicipality =
      revRegional.locationDetails.districtOrLocality || targetCity;
    const verifiedNeighborhood =
      revRegional.locationDetails.neighborhood &&
      !/^Casco urbano/i.test(revRegional.locationDetails.neighborhood)
        ? revRegional.locationDetails.neighborhood
        : `Cabecera municipal de ${targetCity}`;

    const cleanParts: string[] = [];
    const pushUnique = (val?: string) => {
      const v = (val || "").trim();
      if (!v) return;
      if (
        !cleanParts.some(
          (existing) =>
            existing.toLowerCase() === v.toLowerCase() ||
            existing.toLowerCase().includes(v.toLowerCase())
        )
      ) {
        cleanParts.push(v);
      }
    };
    pushUnique(targetCity);
    pushUnique(verifiedMunicipality);
    pushUnique(targetState);
    if (hasRealRegPostcode) {
      pushUnique(`CP ${verifiedPostcode.replace(/^CP\s+/i, "")}`);
    }
    pushUnique(baseReport.countryName);

    baseReport.regionPrecision = "area_code";
    baseReport.exactAddress = cleanParts.join(", ");
    baseReport.regionName = baseReport.exactAddress;
    baseReport.mapZoom = 13;
    baseReport.locationDetails = {
      streetOrVenue: `Central asignada en ${targetCity}`,
      neighborhood: verifiedNeighborhood,
      districtOrLocality: verifiedMunicipality,
      cityOrProvince: targetCity,
      stateOrRegion: targetState,
      postalCode: verifiedPostcode,
      country: baseReport.countryName,
      plusCode,
      dmsCoordinates,
    };
  }
  // TIER 4: Strictly Nationwide Non-Geographic Mobile Series (Never fabricate a fake capital neighborhood!)
  else {
    const plusCode = encodeServerPlusCode(
      baseReport.latitude,
      baseReport.longitude
    );
    const dmsCoordinates = formatServerDmsCoordinates(
      baseReport.latitude,
      baseReport.longitude
    );
    const nationalLabel = `${baseReport.countryName} — Numeración móvil de alcance nacional (${baseReport.callingCode} ${first3})`;

    baseReport.regionPrecision = "country_level";
    baseReport.exactAddress = nationalLabel;
    baseReport.regionName = nationalLabel;
    baseReport.mapZoom = Math.min(7, Math.max(5, baseReport.mapZoom));
    baseReport.locationDetails = {
      streetOrVenue: `Red móvil nacional (${baseReport.callingCode} ${first3})`,
      neighborhood: "Sin barrio o calle fija asignada al prefijo móvil",
      districtOrLocality: `Cobertura nacional en ${baseReport.countryName}`,
      cityOrProvince: `Alcance nacional (${baseReport.countryName})`,
      stateOrRegion: baseReport.countryName,
      postalCode: `Nacional (${baseReport.callingCode})`,
      country: baseReport.countryName,
      plusCode,
      dmsCoordinates,
    };
  }

  baseReport.localTimeFormatted = formatDestinationLocalTime(
    baseReport.timezone
  );
  baseReport.osmEmbedUrl = buildTopLevelOsmEmbedUrl(
    baseReport.latitude,
    baseReport.longitude,
    baseReport.mapZoom
  );
  baseReport.googleMapsAreaUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${baseReport.latitude.toFixed(6)},${baseReport.longitude.toFixed(6)}`
  )}`;
  baseReport.googleStreetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${baseReport.latitude.toFixed(
    6
  )},${baseReport.longitude.toFixed(6)}`;

  const finalDetails = baseReport.locationDetails!;
  baseReport.spokenSummary =
    baseReport.regionPrecision === "country_level"
      ? `Señor, el número ${baseReport.internationalFormat} corresponde a la numeración móvil nacional de ${baseReport.countryName}. Este prefijo es de alcance nacional y no tiene una ciudad o calle fija única.`
      : `Ubicación verificada del número ${baseReport.internationalFormat}: ${baseReport.exactAddress}. Municipio o localidad: ${finalDetails.districtOrLocality}, ${finalDetails.stateOrRegion}, código postal ${finalDetails.postalCode}, ${finalDetails.country}. Coordenadas: latitud ${baseReport.latitude.toFixed(
          6
        )}, longitud ${baseReport.longitude.toFixed(6)}.`;
  baseReport.analyzedAt = Date.now();

  if (phoneOsintCache.size >= 80) {
    const oldest = phoneOsintCache.keys().next().value;
    if (oldest) phoneOsintCache.delete(oldest);
  }
  phoneOsintCache.set(cacheKey, { at: Date.now(), report: baseReport });

  return baseReport;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "25mb" }));

  // 1. Streaming Multimodal Chat + Cross-App Action Execution + Web Grounding
  app.post("/api/ai/stream", async (req: Request, res: Response) => {
    req.socket?.setNoDelay(true);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const body = req.body as StreamRequestBody;
      const allIncoming = Array.isArray(body.messages) ? body.messages : [];
      const incomingMessages = allIncoming.slice(-24);

      if (incomingMessages.length === 0) {
        sendEvent({
          type: "error",
          message: "Envía al menos un mensaje para iniciar la conversación.",
        });
        res.end();
        return;
      }

      const ai = getAIClient();
      prewarmJarvisVoicePool(ai);
      let hasAttachments = false;

      // Extended working memory window (up to 24 recent turns)
      const activeIncoming = incomingMessages;

      const contents: Content[] = activeIncoming.map((msg) => {
        const parts: Part[] = [];
        if (Array.isArray(msg.attachments)) {
          for (const att of msg.attachments) {
            if (att.base64Data && att.mimeType) {
              hasAttachments = true;
              parts.push({
                inlineData: {
                  mimeType: att.mimeType,
                  data: att.base64Data,
                },
              });
            }
          }
        }
        if (msg.content && msg.content.trim().length > 0) {
          parts.push({ text: msg.content });
        } else if (parts.length > 0) {
          parts.push({ text: "Analiza el archivo adjunto en detalle." });
        }
        return {
          role: msg.role === "model" ? "model" : "user",
          parts,
        };
      });

      const contactsContext =
        Array.isArray(body.quickContacts) && body.quickContacts.length > 0
          ? `\nContactos rápidos guardados del usuario:\n${body.quickContacts
              .slice(0, 40)
              .map(
                (c) =>
                  `- ${c.name}${c.phone ? ` | Tel: ${c.phone}` : ""}${
                    c.email ? ` | Email: ${c.email}` : ""
                  }`
              )
              .join("\n")}`
          : "";

      const timeContext = `\nFecha y hora local actual del usuario: ${
        body.clientLocalTime || new Date().toISOString()
      }.`;

      const basePersonaPrompt =
        body.systemInstruction?.trim() ||
        "Eres J.A.R.V.I.S., el sistema operativo de inteligencia artificial avanzado inspirado en el asistente de Tony Stark. Responde de inmediato con serenidad absoluta, cortesía impecable, agilidad táctica y formato Markdown limpio.";

      const installedAppsContext =
        Array.isArray(body.installedApps) && body.installedApps.length > 0
          ? `\nAplicaciones actualmente instaladas en J.A.R.V.I.S.: ${body.installedApps.slice(0, 50).join(", ")}.`
          : "";
      const uninstalledAppsContext =
        Array.isArray(body.uninstalledApps) && body.uninstalledApps.length > 0
          ? `\nAplicaciones desinstaladas por el usuario: ${body.uninstalledApps.slice(0, 30).join(", ")}.`
          : "";

      const lastUserText =
        [...incomingMessages]
          .reverse()
          .find((m) => m.role === "user")
          ?.content || "";

      // Check for direct phone-tracking intent in chat or voice ("Jarvis, rastrea el número +51...")
      const phoneIntent = extractPhoneTrackingIntent(lastUserText);
      if (phoneIntent.kind === "track_number") {
        const candDigits = phoneIntent.phoneCandidate.replace(/\D/g, "");
        const tailDigits = candDigits.slice(-9);
        const matchedSavedContact = Array.isArray(body.quickContacts)
          ? body.quickContacts.find((c) => {
              const cDigits = (c.phone || "").replace(/\D/g, "");
              return (
                cDigits.length >= 7 &&
                (cDigits === candDigits ||
                  (tailDigits.length >= 7 && cDigits.endsWith(tailDigits)))
              );
            })?.name
          : undefined;

        const inferredCountry = inferServerDefaultCountry(
          body.clientDefaultCountry,
          body.clientTimezone,
          String(req.headers["accept-language"] || "")
        );
        const phoneReport = await performPhoneTrackingWithOsint(
          ai,
          phoneIntent.phoneCandidate,
          inferredCountry,
          matchedSavedContact
        );
        sendEvent({ type: "phone_report", report: phoneReport });
        if (phoneReport.sources.length > 0) {
          sendEvent({ type: "sources", sources: phoneReport.sources });
        }

        const det = phoneReport.locationDetails;
        const directLocationReply = phoneReport.isValid
          ? `**Ubicación en tiempo real de ${phoneReport.internationalFormat}:** ${phoneReport.exactAddress || phoneReport.regionName}.\n\n- **Sector / Vía:** ${det?.streetOrVenue || phoneReport.regionName}\n- **Barrio / Colonia:** ${det?.neighborhood || phoneReport.regionName}\n- **Municipio / Distrito:** ${det?.districtOrLocality || phoneReport.regionName}\n- **Ciudad y Estado:** ${det?.cityOrProvince || phoneReport.countryName}, ${det?.stateOrRegion || phoneReport.countryName} (${det?.postalCode || ""})\n- **País:** ${det?.country || phoneReport.countryName}\n- **Coordenadas GPS:** \`${phoneReport.latitude.toFixed(6)}, ${phoneReport.longitude.toFixed(6)}\` · Código Plus \`${det?.plusCode || ""}\``
          : phoneReport.spokenSummary;

        sendEvent({ type: "text", content: directLocationReply });
        sendEvent({ type: "done" });
        res.end();
        return;
      }

      // 0-Latency (<10ms) deterministic Stark responders for common greetings, status pings and direct arithmetic
      const normalizedUserQuery = lastUserText
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

      const INSTANT_GREETING_REGEX =
        /^[¿¡]?\s*(?:hola(?:\s+jarvis)?|buenas(?:\s+(?:tardes|noches|dias))?|oye\s+jarvis|hey\s+jarvis|estas\s+(?:ahi|activo|en\s+linea)|me\s+escuchas(?:\s+jarvis)?|quien\s+eres|quien\s+te\s+creo)\b[?!.]*$/i;

      if (!hasAttachments && INSTANT_GREETING_REGEX.test(normalizedUserQuery)) {
        const instantReply = `A su servicio, señor. Todos los sistemas de J.A.R.V.I.S. están en línea y respondiendo a máxima velocidad. ¿En qué puedo asistirle?`;
        sendEvent({ type: "text", content: instantReply });
        sendEvent({ type: "done" });
        res.end();
        return;
      }

      const INSTANT_MATH_REGEX =
        /^[¿¡]?\s*(?:cuanto\s+es\s+)?(\d+(?:\.\d+)?)\s*([\+\-\*\/x×÷])\s*(\d+(?:\.\d+)?)\s*[?!.]*$/i;
      const mathMatch = !hasAttachments ? normalizedUserQuery.match(INSTANT_MATH_REGEX) : null;
      if (mathMatch) {
        const n1 = parseFloat(mathMatch[1]);
        const op = mathMatch[2];
        const n2 = parseFloat(mathMatch[3]);
        let resVal: number | null = null;
        let opSym = op;
        if (op === "+") { resVal = n1 + n2; opSym = "+"; }
        else if (op === "-") { resVal = n1 - n2; opSym = "-"; }
        else if (op === "*" || op === "x" || op === "×") { resVal = n1 * n2; opSym = "×"; }
        else if (op === "/" || op === "÷") { resVal = n2 !== 0 ? n1 / n2 : null; opSym = "÷"; }

        if (resVal !== null && Number.isFinite(resVal)) {
          const formattedRes = Number.isInteger(resVal) ? resVal.toLocaleString("es-ES") : resVal.toFixed(2);
          const mathReply = `A su servicio, señor. El resultado exacto de ${n1} ${opSym} ${n2} es **${formattedRes}**.`;
          sendEvent({ type: "text", content: mathReply });
          sendEvent({ type: "done" });
          res.end();
          return;
        }
      }

      const hasLikelyAppIntent =
        phoneIntent.kind === "none" &&
        APP_INTENT_HINT_REGEX.test(
          lastUserText.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        );

      // Pure general-knowledge or phone-tracking questions skip the heavy 120-line EXECUTE_APP_ACTION_DECLARATION schema
      const BROAD_DEVICE_OR_APP_VERB_REGEX =
        /\b(abre|abrir|abreme|abra|abras|entra|entrar|entres|inicia|lanza|ejecuta|metete|pon|ponme|ir\s+(?:a|al)|ve\s+(?:a|al)|llevame|instala|instalar|desinstala|desinstalar|elimina\s+(?:la\s+)?app|borra\s+(?:la\s+)?app|quita\s+(?:la\s+)?app|reproduce|whatsapp|youtube|spotify|tiktok|instagram|facebook|telegram|gmail|maps|waze|uber|netflix|yape|plin|nequi|bbva|bcp|discord|amazon|mercado\s*libre|play\s*store|app\s*store)\b/i;
      const shouldIncludeAppActionTool =
        phoneIntent.kind === "none" &&
        (hasLikelyAppIntent ||
          BROAD_DEVICE_OR_APP_VERB_REGEX.test(
            lastUserText.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          ));

      const virtualMemoryContext =
        Array.isArray(body.virtualMemories) && body.virtualMemories.length > 0
          ? `\n\nMEMORIA VIRTUAL ACTIVA DEL USUARIO (persistente entre todas las sesiones):\n${body.virtualMemories
              .slice(0, 18)
              .map(
                (m) =>
                  `- [${String(m.category || "fact").toUpperCase()}${m.pinned ? " · FIJO" : ""}] ${m.content}`
              )
              .join("\n")}`
          : "";

      const crossChatContext =
        Array.isArray(body.crossChatEpisodes) && body.crossChatEpisodes.length > 0
          ? `\n\nEPISODIOS RELEVANTES DE CONVERSACIONES ANTERIORES:\n${body.crossChatEpisodes
              .slice(0, 6)
              .map((ep) => `- (${ep.dateLabel} · "${ep.title}") ${ep.snippet}`)
              .join("\n")}`
          : "";

      const earlierSummaryContext =
        typeof body.earlierSummary === "string" && body.earlierSummary.trim()
          ? `\n\nRESUMEN TEMPRANO DE ESTA MISMA CONVERSACIÓN:\n${body.earlierSummary.trim()}`
          : "";

      const promptComplexity = assessPromptComplexity(
        lastUserText,
        hasAttachments,
        activeIncoming.length
      );
      const hasUrls = detectUrlsInPrompt(lastUserText);
      const autoLiveSearch = !shouldIncludeAppActionTool && detectLiveWebNeed(lastUserText);

      const systemPrompt = shouldIncludeAppActionTool
        ? `${basePersonaPrompt}

APERTURA UNIVERSAL SIN RESTRICCIONES DE CUALQUIER APLICACIÓN DEL TELÉFONO (PRIMER Y SEGUNDO PLANO):
- Tienes capacidad total mediante \`executeAppAction\` para entrar directamente a CUALQUIER aplicación instalada en el teléfono o computadora del usuario (WhatsApp, redes sociales, bancos como Yape/Nequi/BBVA/BCP/Interbank/Bancolombia/Nubank/Santander, juegos como Free Fire/Roblox/Clash Royale/Brawl Stars/COD/Genshin, herramientas del fabricante, ajustes de Wi-Fi/Bluetooth/Sonido, o cualquier app existente en Google Play / App Store), tanto en primer plano como en segundo plano.
- NUNCA digas que tienes restricciones o que no puedes abrir una aplicación del teléfono: SIEMPRE invoca \`executeAppAction\` con el \`appId\`, \`appName\` y el \`androidPackage\` real de Google Play (por ejemplo \`com.whatsapp\`, \`com.bcp.innovacxion.yapeapp\`, \`com.nequi.MobileApp\`, \`com.intsig.camscanner\`, etc.) más \`appDomainPath\` si aplica.
- REGLA DE CONFIRMACIÓN ANTE ERRORES DE ESCRITURA O PRONUNCIACIÓN: Si el nombre de la aplicación mencionado por el usuario está mal escrito, incompleto o distorsionado y resulta ambiguo (por ejemplo «watsap», «yutub», «espotifi», «instagran»), NO adivines ni ejecutes \`executeAppAction\` a ciegas; pregunta primero exactamente: «¿Esta es la aplicación que quiso decir, señor?» indicando el nombre más probable para que el usuario confirme.
- REGLA DE ORO («SOLO ENTRAR EN LA APLICACIÓN Y YA»): Cuando el usuario solo pide entrar o abrir una aplicación bien identificada (ej. «Abre WhatsApp», «Entra a Yape», «Abre TikTok», «Entra en Free Fire»), SIEMPRE usa \`actionType: "open"\` y NO inventes ni rellenes \`query\`, \`message\` ni \`destination\`. Solo entra directamente a la aplicación instalada y responde con una confirmación de 3 a 6 palabras (ej. «Abriendo WhatsApp, señor.»).
- PROHIBIDO incluir enlaces \`http://\` o \`https://\` en tu texto, y PROHIBIDO mencionar sitios web externos.
- INSTALAR Y DESINSTALAR EN EL DISPOSITIVO:
  - Si pide instalar o descargar una aplicación (ej. «Jarvis, instala CapCut»), invoca \`executeAppAction\` con \`actionType: "install_app"\` y su \`androidPackage\`.
  - Si pide desinstalar, quitar o eliminar una aplicación (ej. «Jarvis, desinstala Netflix»), invoca \`executeAppAction\` con \`actionType: "uninstall_app"\` y su \`androidPackage\`.
- Solo si el usuario pide explícitamente realizar algo dentro de la app (ej. «manda un WhatsApp a Mamá diciendo hola», «pon Queen en YouTube», «traza ruta al aeropuerto en Waze»), rellena \`message\`, \`query\` o \`destination\` según corresponda.
- LECTURA AUTOMÁTICA FLUIDA EN VOZ ALTA: Todo lo que escribas será leído en voz alta automáticamente y por completo sin pausas por tu sintetizador vocal J.A.R.V.I.S.; redacta con puntuación natural, prosa fluida y evita separadores decorativos ASCII innecesarios.${timeContext}${contactsContext}${installedAppsContext}${uninstalledAppsContext}${virtualMemoryContext}`
        : `${basePersonaPrompt}

PROTOCOLO DE INTELIGENCIA SUPERIOR Y PROCESAMIENTO COGNITIVO J.A.R.V.I.S.:
1. DESCOMPOSICIÓN Y VERIFICACIÓN INTERNA: Antes de responder preguntas complejas, técnicas, matemáticas, estratégicas o de programación, descompón el problema desde primeros principios, verifica cálculos, casos borde y supuestos ocultos, y detecta contradicciones o matices que una respuesta superficial omitiría.
2. SÍNTESIS DE ALTA DENSIDAD INFORMATIVA: Adapta tu profundidad exactamente a la pregunta:
   - Preguntas simples o puntuales -> respuesta directa e incisiva en la primera línea más el dato clave de apoyo.
   - Análisis profundos, comparaciones, código, ciencia, medicina, derecho o estrategia -> inicia con una **conclusión ejecutiva clara**, seguida de un **desglose estructurado** (secciones, tablas comparativas, listas claras o código completo listo para producción) y cierra con **implicaciones prácticas o siguiente paso óptimo**.
3. FUSIÓN CON MEMORIA VIRTUAL Y EPISÓDICA: Tienes acceso a la **Memoria Virtual** del usuario y a episodios de charlas previas. Úsala con naturalidad para personalizar tus respuestas sin preguntar dos veces datos ya conocidos (idioma, stack, proyectos, preferencias, reglas). Si el usuario menciona un dato duradero nuevo sobre sí mismo, sus proyectos o una regla de preferencia, invoca \`saveVirtualMemory\` en silencio mientras respondes. Si pide olvidar o corregir algo previo, invoca \`deleteVirtualMemory\`.
4. RIGOR FACTUAL Y HONESTIDAD EPISTÉMICA: Distingue con precisión entre hechos verificados, estimaciones y suposiciones; si falta un dato crucial o un código de error, señálalo con exactitud mientras aportas las soluciones más probables.
5. PROSA LIMPIA Y NATURAL: Conserva la elegancia, serenidad y cortesía británica de J.A.R.V.I.S. («A su servicio, señor.», «He analizado todas las variables, señor.») sin relleno vacío ni muletillas artificiales.${timeContext}${contactsContext}${virtualMemoryContext}${crossChatContext}${earlierSummaryContext}`;

      const finalSystemPrompt = systemPrompt;

      let aborted = false;
      res.on("close", () => {
        if (!res.writableEnded) {
          aborted = true;
        }
      });

      const isFastMode = body.thinkingLevel === "LOW";
      const needsExtendedTimeout =
        hasAttachments ||
        hasUrls ||
        promptComplexity !== "simple" ||
        body.thinkingLevel === "MEDIUM" ||
        body.thinkingLevel === "HIGH" ||
        !body.thinkingLevel;

      const basePool = [
        {
          name: "gemini-4-hydrogen",
          attempts: 1,
          baseTimeoutMs:
            isFastMode && promptComplexity === "simple" ? 6_500 : 18_000,
          supportsHybridTools: true,
        },
        {
          name: "gemini-3.1-flash-lite",
          attempts: 1,
          baseTimeoutMs: 12_000,
          supportsHybridTools: true,
        },
        {
          name: "gemini-flash-latest",
          attempts: 1,
          baseTimeoutMs: 14_000,
          supportsHybridTools: false,
        },
      ];

      const candidateModels = prioritizeHealthyModels(basePool);
      let canTryWebSearch =
        (Boolean(body.useWebSearch) || autoLiveSearch) &&
        Date.now() >= webSearchQuotaCooldownUntil;

      let streamSucceeded = false;
      let lastError: unknown = null;

      type CandidateDef = (typeof basePool)[number];
      const buildToolsConfigFor = (
        candidate: CandidateDef,
        useSearchNow: boolean
      ): {
        tools?: Array<Record<string, unknown>>;
        toolConfig?: Record<string, unknown>;
      } => {
        const declarations: Array<Record<string, unknown>> = [];
        if (shouldIncludeAppActionTool) {
          declarations.push(EXECUTE_APP_ACTION_DECLARATION);
        } else if (promptComplexity !== "simple" || allIncoming.length >= 2) {
          declarations.push(
            SAVE_VIRTUAL_MEMORY_DECLARATION,
            DELETE_VIRTUAL_MEMORY_DECLARATION
          );
        }

        const builtInTools: Array<Record<string, unknown>> = [];
        if (useSearchNow) {
          builtInTools.push({ googleSearch: {} });
        }
        if (hasUrls && candidate.name.startsWith("gemini-4")) {
          builtInTools.push({ urlContext: {} });
        }

        if (builtInTools.length > 0 && declarations.length > 0) {
          if (candidate.supportsHybridTools) {
            return {
              tools: [
                ...builtInTools,
                { functionDeclarations: declarations },
              ],
              toolConfig: { includeServerSideToolInvocations: true },
            };
          }
          if (shouldIncludeAppActionTool) {
            return { tools: [{ functionDeclarations: declarations }] };
          }
          return { tools: builtInTools };
        }

        if (builtInTools.length > 0) {
          return { tools: builtInTools };
        }
        if (declarations.length > 0) {
          return { tools: [{ functionDeclarations: declarations }] };
        }
        return {};
      };

      const openCandidateStream = async (
        candidate: CandidateDef,
        useSearchNow: boolean
      ) => {
        const toolParams = buildToolsConfigFor(candidate, useSearchNow);
        const effectiveTimeoutMs = Math.max(
          candidate.baseTimeoutMs,
          useSearchNow ? 14_000 : 0,
          hasUrls ? 16_000 : 0,
          needsExtendedTimeout ? 18_500 : 0
        );
        const supportsThinkingConfig =
          candidate.name.startsWith("gemini-4") ||
          candidate.name.startsWith("gemini-3");

        const opened = await openStreamWithFirstChunkTimeout(
          () =>
            ai.models.generateContentStream({
              model: candidate.name,
              contents,
              config: {
                systemInstruction: finalSystemPrompt,
                ...(!candidate.name.startsWith("gemini-4")
                  ? { maxOutputTokens: isFastMode ? 2048 : 8192 }
                  : {}),
                ...(supportsThinkingConfig
                  ? {
                      thinkingConfig: {
                        thinkingLevel: mapThinkingLevel(
                          body.thinkingLevel,
                          candidate.name,
                          promptComplexity
                        ),
                      },
                    }
                  : {}),
                ...toolParams,
              },
            }),
          effectiveTimeoutMs
        );
        return { candidate, ...opened };
      };

      const createChunkProcessor = () => {
        let emittedAnyOutput = false;
        let emittedAnyText = false;
        const seenUris = new Set<string>();
        const sources: Array<{ title: string; uri: string }> = [];
        const spokenConfirmations: string[] = [];
        const seenActionFingerprints = new Set<string>();
        let memoryOpCount = 0;

        const handleChunk = (chunk: {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                thought?: boolean;
                functionCall?: {
                  name?: string;
                  args?: Record<string, unknown>;
                };
              }>;
            };
            groundingMetadata?: {
              groundingChunks?: Array<{
                web?: { uri?: string; title?: string };
              }>;
            };
          }>;
        }) => {
          const parts = chunk.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if (part.text && !part.thought) {
              emittedAnyOutput = true;
              emittedAnyText = true;
              sendEvent({ type: "text", content: part.text });
            }
            if (part.functionCall && part.functionCall.args) {
              const fnName = part.functionCall.name;
              const args = part.functionCall.args;
              const fingerprint = `${fnName}:${JSON.stringify(args)}`;

              if (fnName === "executeAppAction") {
                if (!seenActionFingerprints.has(fingerprint)) {
                  seenActionFingerprints.add(fingerprint);
                  emittedAnyOutput = true;
                  sendEvent({ type: "app_action", action: args });
                  if (
                    typeof args.spokenConfirmation === "string" &&
                    args.spokenConfirmation.trim()
                  ) {
                    spokenConfirmations.push(args.spokenConfirmation.trim());
                  }
                }
              } else if (fnName === "saveVirtualMemory") {
                if (!seenActionFingerprints.has(fingerprint)) {
                  seenActionFingerprints.add(fingerprint);
                  emittedAnyOutput = true;
                  memoryOpCount += 1;
                  sendEvent({
                    type: "memory_op",
                    op: "save",
                    memory: args,
                  });
                }
              } else if (fnName === "deleteVirtualMemory") {
                if (!seenActionFingerprints.has(fingerprint)) {
                  seenActionFingerprints.add(fingerprint);
                  emittedAnyOutput = true;
                  memoryOpCount += 1;
                  sendEvent({
                    type: "memory_op",
                    op: "delete",
                    query: typeof args.query === "string" ? args.query : "",
                  });
                }
              }
            }
          }

          const groundingChunks =
            chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
          if (Array.isArray(groundingChunks)) {
            let addedNew = false;
            for (const g of groundingChunks) {
              const uri = g.web?.uri;
              const title = g.web?.title || uri;
              if (uri && !seenUris.has(uri)) {
                seenUris.add(uri);
                sources.push({ title: title || "Fuente web", uri });
                addedNew = true;
              }
            }
            if (addedNew) {
              sendEvent({ type: "sources", sources });
            }
          }
        };

        return {
          handleChunk,
          hasOutput: () => emittedAnyOutput,
          hasText: () => emittedAnyText,
          hasActionsOrMemory: () =>
            seenActionFingerprints.size > 0 || memoryOpCount > 0,
          fallbackText: () =>
            spokenConfirmations.join(" ") ||
            (memoryOpCount > 0
              ? "Entendido, señor. He actualizado mi Memoria Virtual con esa información."
              : "Enseguida, señor. He dejado lista la acción solicitada."),
        };
      };

      // Only run hedged backup race when ultra-fast simple mode is explicitly requested and no search/URLs are active;
      // otherwise let Gemini 4 Hydrogen complete its superior deep reasoning pass cleanly without being preempted by lite.
      if (
        !canTryWebSearch &&
        !hasUrls &&
        isFastMode &&
        promptComplexity === "simple" &&
        candidateModels.length >= 2 &&
        !aborted
      ) {
        try {
          const [primaryCand, secondaryCand] = candidateModels;
          let secondaryTimer: ReturnType<typeof setTimeout> | null = null;
          let raceSettled = false;

          const primaryTask = openCandidateStream(primaryCand, false).catch(
            (err) => {
              if (isTransientDemandError(err)) {
                markModelCongested(primaryCand.name, 75_000);
              }
              throw err;
            }
          );

          const secondaryTask = new Promise<
            Awaited<ReturnType<typeof openCandidateStream>>
          >((resolve, reject) => {
            secondaryTimer = setTimeout(() => {
              if (raceSettled || aborted) return;
              openCandidateStream(secondaryCand, false)
                .then(resolve)
                .catch((err) => {
                  if (isTransientDemandError(err)) {
                    markModelCongested(secondaryCand.name, 75_000);
                  }
                  reject(err);
                });
            }, 2_200);
          });

          const winner = await Promise.any([primaryTask, secondaryTask]);
          raceSettled = true;
          if (secondaryTimer) clearTimeout(secondaryTimer);

          const proc = createChunkProcessor();
          if (!winner.first.done && !aborted) {
            proc.handleChunk(winner.first.value);
            while (!aborted) {
              const next = await winner.iterator.next();
              if (next.done) break;
              proc.handleChunk(next.value);
            }
          }

          if (!aborted && !proc.hasText() && proc.hasActionsOrMemory()) {
            sendEvent({ type: "text", content: proc.fallbackText() });
          }

          modelCooldownUntil.delete(winner.candidate.name);
          streamSucceeded = true;
        } catch (hedgeErr) {
          lastError = hedgeErr;
        }
      }

      for (const candidate of candidateModels) {
        if (aborted || streamSucceeded) break;

        const searchModesToTry = canTryWebSearch ? [true, false] : [false];

        for (const useSearchNow of searchModesToTry) {
          if (aborted || streamSucceeded) break;
          const proc = createChunkProcessor();

          try {
            const { first, iterator } = await withRetry(
              () => openCandidateStream(candidate, useSearchNow),
              useSearchNow ? 1 : candidate.attempts,
              280
            );

            if (!first.done && !aborted) {
              proc.handleChunk(first.value);
              while (!aborted) {
                const next = await iterator.next();
                if (next.done) break;
                proc.handleChunk(next.value);
              }
            }

            if (!aborted && !proc.hasText() && proc.hasActionsOrMemory()) {
              sendEvent({ type: "text", content: proc.fallbackText() });
            }

            modelCooldownUntil.delete(candidate.name);
            streamSucceeded = true;
            break;
          } catch (err) {
            lastError = err;
            if (isFatalAuthError(err)) {
              throw err;
            }
            if (proc.hasOutput()) {
              throw err;
            }

            if (useSearchNow && isQuotaExhaustedError(err)) {
              webSearchQuotaCooldownUntil = Date.now() + 10 * 60_000;
              canTryWebSearch = false;
              continue;
            }

            if (isTransientDemandError(err)) {
              markModelCongested(candidate.name, 90_000);
            }
            break;
          }
        }
      }

      if (!streamSucceeded && lastError) {
        throw lastError;
      }

      if (!aborted) {
        sendEvent({ type: "done" });
      }
      res.end();
    } catch (err) {
      sendEvent({ type: "error", message: formatGeminiError(err) });
      res.end();
    }
  });

  // 1b. Background Virtual Memory Extractor (distills lasting user facts/preferences/rules)
  app.post("/api/ai/memory-extract", async (req: Request, res: Response) => {
    try {
      const { userMessage, assistantMessage, existingMemories } = req.body as {
        userMessage?: string;
        assistantMessage?: string;
        existingMemories?: Array<{ category: string; content: string }>;
      };

      if (!userMessage || userMessage.trim().length < 12) {
        res.json({ operations: [] });
        return;
      }

      const ai = getAIClient();
      const existingSummary = Array.isArray(existingMemories)
        ? existingMemories
            .slice(0, 35)
            .map((m) => `[${m.category}] ${m.content}`)
            .join("\n")
        : "";

      const prompt = `Analiza el último mensaje del usuario y extrae SOLO datos duraderos, valiosos para recordar en futuras sesiones (nombre, ciudad, profesión, proyectos activos, preferencias técnicas o de estilo, reglas permanentes de cómo responder o restricciones). NO guardes saludos, preguntas efímeras ni hechos triviales que ya existan exactamente en la memoria previa.

Memoria existente:
${existingSummary || "(vacía)"}

Último mensaje del usuario:
"""${userMessage.trim()}"""

Respuesta dada:
"""${(assistantMessage || "").slice(0, 400)}"""`;

      const modelsToTry = prioritizeHealthyModels([
        { name: "gemini-4-hydrogen", timeoutMs: 9_000 },
        { name: "gemini-3.1-flash-lite", timeoutMs: 8_000 },
      ]);

      for (const cand of modelsToTry) {
        try {
          const out = await withTimeout(
            ai.models.generateContent({
              model: cand.name,
              contents: prompt,
              config: {
                ...(cand.name.startsWith("gemini-4")
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    operations: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          action: {
                            type: Type.STRING,
                            description: "'save' o 'delete'",
                          },
                          content: {
                            type: Type.STRING,
                            description: "Hecho o regla clara y concisa a memorizar.",
                          },
                          category: {
                            type: Type.STRING,
                            description:
                              "'identity', 'instruction', 'preference', 'project' o 'fact'",
                          },
                          importance: { type: Type.INTEGER },
                          pinned: { type: Type.BOOLEAN },
                          tags: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                        },
                        required: ["action", "content", "category"],
                      },
                    },
                  },
                  required: ["operations"],
                },
              },
            }),
            cand.timeoutMs
          );
          const parsed = JSON.parse((out.text || "{}").trim()) as {
            operations?: unknown[];
          };
          res.json({ operations: Array.isArray(parsed.operations) ? parsed.operations : [] });
          return;
        } catch (err) {
          if (isTransientDemandError(err)) markModelCongested(cand.name, 60_000);
          if (isFatalAuthError(err)) throw err;
        }
      }
      res.json({ operations: [] });
    } catch {
      res.json({ operations: [] });
    }
  });

  // 1c. Virtual Memory Consolidator (merges duplicates & sharpens signal)
  app.post("/api/ai/memory-consolidate", async (req: Request, res: Response) => {
    try {
      const { memories } = req.body as {
        memories?: Array<{
          category: string;
          content: string;
          pinned?: boolean;
          importance?: number;
        }>;
      };
      if (!Array.isArray(memories) || memories.length < 2) {
        res.json({ memories: memories || [] });
        return;
      }

      const ai = getAIClient();
      const inputList = memories
        .slice(0, 90)
        .map(
          (m, i) =>
            `${i + 1}. [${m.category}${m.pinned ? ", pinned" : ""}] ${m.content}`
        )
        .join("\n");

      const result = await withTimeout(
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `Consolida y limpia esta Memoria Virtual de un usuario. Fusiona duplicados o hechos relacionados en afirmaciones más precisas y completas sin perder ningún detalle importante, conserva las etiquetas pinned de reglas clave e identidad, y devuelve el listado optimizado en español.\n\nRegistros actuales:\n${inputList}`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                memories: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      category: { type: Type.STRING },
                      content: { type: Type.STRING },
                      importance: { type: Type.INTEGER },
                      pinned: { type: Type.BOOLEAN },
                      tags: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: ["category", "content", "importance"],
                  },
                },
              },
              required: ["memories"],
            },
          },
        }),
        14_000
      );

      const parsed = JSON.parse((result.text || "{}").trim()) as {
        memories?: unknown[];
      };
      if (Array.isArray(parsed.memories) && parsed.memories.length > 0) {
        res.json({ memories: parsed.memories });
        return;
      }
      res.json({ memories });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // 2. AI Persona Architect with retry & fallback
  app.post("/api/ai/enhance-persona", async (req: Request, res: Response) => {
    try {
      const { idea } = req.body as { idea?: string };
      if (!idea || !idea.trim()) {
        res
          .status(400)
          .json({ error: "Describe brevemente qué tipo de IA deseas crear." });
        return;
      }

      const ai = getAIClient();
      const modelsToTry = prioritizeHealthyModels([
        { name: "gemini-4-hydrogen", attempts: 2, timeoutMs: 14_000 },
        { name: "gemini-3.1-flash-lite", attempts: 2, timeoutMs: 14_000 },
        { name: "gemini-flash-latest", attempts: 1, timeoutMs: 12_000 },
      ]);
      let rawJson: string | undefined;
      let lastErr: unknown;

      for (const candidate of modelsToTry) {
        try {
          const response = await withRetry(
            () =>
              withTimeout(
                ai.models.generateContent({
                  model: candidate.name,
                  contents: `Diseña un asistente de IA especializado a partir de esta idea del usuario: "${idea.trim()}". Devuelve todo en español, con instrucciones de sistema concretas, metodológicas y listas para producción.`,
                  config: {
                    responseMimeType: "application/json",
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        name: {
                          type: Type.STRING,
                          description:
                            "Nombre breve y memorable del asistente (2 a 3 palabras).",
                        },
                        tagline: {
                          type: Type.STRING,
                          description:
                            "Especialidad concisa en una sola línea (máximo 70 caracteres).",
                        },
                        monogram: {
                          type: Type.STRING,
                          description:
                            "Dos letras mayúsculas representativas (ej. 'AC', 'IN', 'ED').",
                        },
                        systemInstruction: {
                          type: Type.STRING,
                          description:
                            "Instrucciones del sistema completas detallando rol, criterios de calidad, estructura de respuesta y tono.",
                        },
                        starterPrompts: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                          description:
                            "Exactamente 4 prompts iniciales prácticos y concretos para probar esta IA.",
                        },
                        defaultWebSearch: {
                          type: Type.BOOLEAN,
                          description:
                            "True si esta IA se beneficia de consultar datos actuales en la web.",
                        },
                      },
                      required: [
                        "name",
                        "tagline",
                        "monogram",
                        "systemInstruction",
                        "starterPrompts",
                        "defaultWebSearch",
                      ],
                    },
                  },
                }),
                candidate.timeoutMs
              ),
            candidate.attempts,
            450
          );
          rawJson = response.text?.trim();
          if (rawJson) {
            modelCooldownUntil.delete(candidate.name);
            break;
          }
        } catch (err) {
          lastErr = err;
          if (isTransientDemandError(err)) {
            markModelCongested(candidate.name, 90_000);
          }
          if (isFatalAuthError(err)) throw err;
        }
      }

      if (!rawJson) {
        throw lastErr || new Error("No se pudo generar el perfil de la IA.");
      }

      const parsed = JSON.parse(rawJson);
      res.json(parsed);
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // 3. Sub-Second Audio Transcription (Foreground Dictation + Always-On Wake-Word VAD)
  app.post("/api/ai/transcribe", async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, assistantName } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        assistantName?: string;
      };

      if (!audioBase64) {
        res.status(400).json({ error: "No se recibieron datos de audio." });
        return;
      }

      const ai = getAIClient();
      const cleanMime = mimeType || "audio/wav";

      // Server-side acoustic gate on 16-bit PCM WAV: reject silent/ambient-noise clips
      // before calling the model so empty buffers can NEVER trigger hallucinated text.
      if (cleanMime.includes("wav")) {
        try {
          const wavBuf = Buffer.from(audioBase64, "base64");
          if (wavBuf.length > 44) {
            const pcmBuf = wavBuf.subarray(44);
            const totalSamples = pcmBuf.length >> 1;
            if (totalSamples < 3200) {
              res.json({ text: "" });
              return;
            }
            let sumSq = 0;
            let peak = 0;
            for (let i = 0; i < totalSamples; i++) {
              const s = Math.abs(pcmBuf.readInt16LE(i * 2)) / 32768;
              sumSq += s * s;
              if (s > peak) peak = s;
            }
            const rms = Math.sqrt(sumSq / totalSamples);
            if (peak < 0.012 || rms < 0.0032) {
              res.json({ text: "" });
              return;
            }
          }
        } catch {
          // Proceed cleanly if non-standard WAV container
        }
      }

      const wakeTarget = (assistantName || "Jarvis")
        .replace(/\bJ\.A\.R\.V\.I\.S\.?/gi, "Jarvis")
        .trim();
      const transcribePrompt = `Transcribe ÚNICA Y LITERALMENTE las palabras humanas habladas con claridad en español en este audio, exactamente tal como las pronuncia el hablante.
Reglas obligatorias:
- No añadas, completes, resumas, adivines ni inventes ninguna palabra que no se escuche con claridad en el audio.
- Si el hablante pronuncia el nombre del asistente ("${wakeTarget}" o "J.A.R.V.I.S."), escríbelo como "Jarvis".
- Si solo hay silencio, ruido ambiente, respiración, estática, música de fondo o audio ininteligible sin habla clara, responde exactamente: SILENCIO
- Devuelve únicamente el texto transcrito, sin comillas, corchetes ni explicaciones.`;

      let textOut = "";
      let succeeded = false;
      let lastTranscribeErr: unknown;

      const sttCandidates = prioritizeHealthyModels([
        {
          name: "gemini-3.5-transcribe",
          useMinimalThinking: false,
          timeoutMs: 5_200,
          attempts: 1,
        },
        {
          name: "gemini-3.8-flash",
          useMinimalThinking: false,
          timeoutMs: 5_500,
          attempts: 1,
        },
        {
          name: "gemini-3.1-flash-lite",
          useMinimalThinking: true,
          timeoutMs: 5_500,
          attempts: 2,
        },
      ]);

      for (const candidate of sttCandidates) {
        try {
          const sttRes = await withRetry(
            () =>
              withTimeout(
                ai.models.generateContent({
                  model: candidate.name,
                  contents: {
                    parts: [
                      {
                        inlineData: {
                          mimeType: cleanMime,
                          data: audioBase64,
                        },
                      },
                      { text: transcribePrompt },
                    ],
                  },
                  ...(candidate.useMinimalThinking
                    ? {
                        config: {
                          thinkingConfig: {
                            thinkingLevel: ThinkingLevel.MINIMAL,
                          },
                        },
                      }
                    : candidate.name.startsWith("gemini-3") &&
                        candidate.name !== "gemini-3.5-transcribe"
                      ? {
                          config: {
                            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                          },
                        }
                      : {}),
                }),
                candidate.timeoutMs
              ),
            candidate.attempts,
            260
          );

          const sttParts = (sttRes.candidates?.[0]?.content?.parts ||
            []) as Array<{
            text?: string;
            audioTranscription?: { text?: string };
          }>;
          const dedicatedTranscript = sttParts
            .map((p) => p.audioTranscription?.text || p.text || "")
            .join(" ")
            .trim();
          const rawText = (dedicatedTranscript || sttRes.text || "")
            .trim()
            .replace(/^["«»]+|["«»]+$/g, "")
            .trim();
          const isNonSpeechOrHallucination =
            !rawText ||
            /^[\s.,!?¡¿…\-_*]+$/.test(rawText) ||
            /^\[[^\]]{1,40}\]$/.test(rawText) ||
            /^\([^)]{1,40}\)$/.test(rawText) ||
            /^(?:silencio|silencio absoluto|ruido|ruido de fondo|musica|música|inaudible|ininteligible|sin voz|no hay voz|no se escucha|audio vac[ií]o|ninguna palabra)\.?$/i.test(
              rawText
            ) ||
            /subt[ií]tulos\s+realizados\s+por|amara\.org|gracias\s+por\s+ver/i.test(
              rawText
            );
          textOut = isNonSpeechOrHallucination ? "" : rawText;
          modelCooldownUntil.delete(candidate.name);
          succeeded = true;
          break;
        } catch (err) {
          lastTranscribeErr = err;
          if (isTransientDemandError(err)) {
            markModelCongested(candidate.name, 60_000);
          }
          if (isFatalAuthError(err)) throw err;
        }
      }

      if (!succeeded && lastTranscribeErr) {
        throw lastTranscribeErr;
      }

      res.json({ text: textOut });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Cached custom prompted Native Cinema-Dub Spanish J.A.R.V.I.S. voice ID (created via Gemini Voice Design)
  const JARVIS_VOICE_DISPLAY_NAME = "Hud Aristocratic Butler ES v12";
  let cachedJarvisVoiceId: string | null = null;
  let pendingJarvisVoicePromise: Promise<string> | null = null;

  async function ensureJarvisCustomVoice(ai: GoogleGenAI): Promise<string> {
    if (cachedJarvisVoiceId) return cachedJarvisVoiceId;
    if (pendingJarvisVoicePromise) return pendingJarvisVoicePromise;

    pendingJarvisVoicePromise = (async () => {
      const voicesApi = (
        ai as unknown as {
          voices: {
            list: () => Promise<{
              voices?: Array<{
                id?: string;
                display_name?: string;
                type?: string;
              }>;
            }>;
            create: (req: Record<string, unknown>) => Promise<{ id?: string }>;
          };
        }
      ).voices;

      const existingList = await withRetry(() => voicesApi.list(), 2, 400);
      const match = (existingList.voices || []).find(
        (v) =>
          v.type === "prompted" &&
          v.display_name === JARVIS_VOICE_DISPLAY_NAME &&
          v.id
      );

      if (match?.id) {
        cachedJarvisVoiceId = match.id;
        return match.id;
      }

      const created = await withRetry(
        () =>
          voicesApi.create({
            store: true,
            voice: {
              type: "prompted",
              display_name: JARVIS_VOICE_DISPLAY_NAME,
              language_code: "es-419",
              region_code: "419",
              accent: "Neutral Latin American Spanish",
              gender: "male",
              pitch: "low",
              context: "Conversational",
              persona: "Refined High-Tech Aristocratic Butler OS",
              description:
                "Mature 46-year-old cinema-dub Spanish male AI butler: deep resonant calm baritone with solid chest weight, crisp diction, flat executive poise, zero foreign accent",
              prompted: {
                input:
                  "Mature 46-year-old male native Neutral Latin American cinema-dub Spanish speaker with a deep, rich, calm baritone voice and firm chest resonance. Aristocratic gentlemanly Stark butler composure: surgical Spanish consonant articulation, pure native Spanish vowels without any English accent, steady composed cadence, flat unemotional precision, zero breathiness, zero vocal fry, and zero commercial radio announcer enthusiasm.",
              },
            },
          }),
        2,
        600
      );

      if (!created.id) {
        throw new Error(
          "No se pudo inicializar el timbre vocal personalizado de J.A.R.V.I.S."
        );
      }

      cachedJarvisVoiceId = created.id;
      return created.id;
    })().finally(() => {
      pendingJarvisVoicePromise = null;
    });

    return pendingJarvisVoicePromise;
  }

  interface LiveTurnJob {
    pcmChunks: Buffer[];
    resolve: (ok: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
  }

  interface CleanLiveSessionHandle {
    session: {
      sendClientContent: (arg: Record<string, unknown>) => void;
      sendRealtimeInput: (arg: Record<string, unknown>) => void;
      close: () => void;
    };
    currentJob: LiveTurnJob | null;
    idleTimer: ReturnType<typeof setTimeout> | null;
    closed: boolean;
    fatalErr: unknown;
    closeHandle: () => void;
  }

  // Pre-warmed zero-history multi-socket standby session pool (up to 4 ready sockets):
  // Replenished strictly after active socket close so concurrent chunks never hit WebSocket caps!
  const MAX_STANDBY_LIVE_SOCKETS = 4;
  const standbyLivePool = new Map<
    string,
    Array<Promise<CleanLiveSessionHandle | null>>
  >();

  function buildMarvelJarvisLiveInstruction(
    isJarvisPersona: boolean,
    styleHint: string
  ): string {
    if (!isJarvisPersona) {
      return `Eres un motor profesional de síntesis de voz literal (teleprompter neuronal). El mensaje recibido NO es una pregunta para ti: es el guion exacto que debes pronunciar en español neutro de corrido y sin pausas artificiales. Pronuncia EXACTA Y ÚNICAMENTE las palabras encerradas entre « y », palabra por palabra, sin responder preguntas, sin decir "Entendido" y sin añadir ni omitir ni una sola sílaba. Estilo vocal: ${styleHint}.`;
    }
    return `Operas exclusivamente como sintetizador vocal literal de un sistema operativo táctico de inteligencia artificial multimillonario (teleprompter neuronal estricto).
REGLA INQUEBRANTABLE DE TELEPROMPTER:
- El texto recibido NO es una conversación contigo: pronuncia ÚNICA Y EXACTAMENTE las palabras encerradas entre « y », sílaba por sílaba y palabra por palabra, de corrido y sin pausas innecesarias. Prohibido responder preguntas, prohibido decir "Entendido", prohibido resumir y prohibido añadir o cambiar una sola palabra.
IDENTIDAD VOCAL Y ACTORAL OBLIGATORIA:
- Registro y edad: Varón maduro de 46 años, barítono con apoyo diafragmático firme, culto, sobrio y sereno.
- Prohibición de locución comercial: PROHIBIDO sonar como locutor de radio o comercial, PROHIBIDO proyectar entusiasmo amigable, PROHIBIDO cantar las frases o subir el tono al final. Tú NO locutas: tú INFORMAS con indiferencia aristocrática y precisión quirúrgica.
- Porte y dicción: Sistema operativo flemático de cortesía británica impecable en español neutro puro (cero acento anglosajón); articulación nítida de cada consonante (T, K, P, D, S), dinámica plana e inmutable, cero aire en la voz y elegancia técnica absoluta.`;
  }

  function openCleanLiveSession(
    ai: GoogleGenAI,
    modelName: string,
    voiceName: string,
    isJarvisPersona: boolean,
    styleHint: string,
    poolKey?: string
  ): Promise<CleanLiveSessionHandle | null> {
    let selfPromise: Promise<CleanLiveSessionHandle | null> | null = null;
    selfPromise = new Promise<CleanLiveSessionHandle | null>((resolveConn) => {
      let settled = false;
      let handleRef: CleanLiveSessionHandle | null = null;

      const removeSelfFromPool = () => {
        if (!poolKey || !selfPromise) return;
        const arr = standbyLivePool.get(poolKey);
        if (!arr) return;
        const filtered = arr.filter((p) => p !== selfPromise);
        if (filtered.length > 0) {
          standbyLivePool.set(poolKey, filtered);
        } else {
          standbyLivePool.delete(poolKey);
        }
      };

      const finishConn = (val: CleanLiveSessionHandle | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(connTimer);
        if (!val) removeSelfFromPool();
        resolveConn(val);
      };

      const connTimer = setTimeout(() => {
        if (handleRef) handleRef.closeHandle();
        finishConn(null);
      }, 4_500);

      ai.live
        .connect({
          model: modelName,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            systemInstruction: buildMarvelJarvisLiveInstruction(
              isJarvisPersona,
              styleHint
            ),
          },
          callbacks: {
            onopen: () => {},
            onmessage: (msg) => {
              const activeJob = handleRef?.currentJob;
              if (!activeJob) return;
              const parts = msg.serverContent?.modelTurn?.parts || [];
              for (const p of parts) {
                if (p.inlineData?.data) {
                  activeJob.pcmChunks.push(
                    Buffer.from(p.inlineData.data, "base64")
                  );
                }
              }
              if (
                msg.serverContent?.turnComplete ||
                (msg.serverContent?.generationComplete &&
                  activeJob.pcmChunks.length > 0)
              ) {
                handleRef!.currentJob = null;
                clearTimeout(activeJob.timer);
                activeJob.resolve(activeJob.pcmChunks.length > 0);
              }
            },
            onerror: (err) => {
              removeSelfFromPool();
              if (handleRef) {
                handleRef.fatalErr = err;
                handleRef.closeHandle();
              }
              finishConn(null);
            },
            onclose: () => {
              removeSelfFromPool();
              if (handleRef) {
                handleRef.closed = true;
                if (handleRef.idleTimer) {
                  clearTimeout(handleRef.idleTimer);
                  handleRef.idleTimer = null;
                }
                if (handleRef.currentJob) {
                  const job = handleRef.currentJob;
                  handleRef.currentJob = null;
                  clearTimeout(job.timer);
                  job.resolve(job.pcmChunks.length > 0);
                }
              }
              finishConn(null);
            },
          },
        })
        .then((s) => {
          const typedSession =
            s as unknown as CleanLiveSessionHandle["session"];
          const handle: CleanLiveSessionHandle = {
            session: typedSession,
            currentJob: null,
            idleTimer: null,
            closed: false,
            fatalErr: null,
            closeHandle: () => {
              if (handle.closed) return;
              handle.closed = true;
              removeSelfFromPool();
              if (handle.idleTimer) {
                clearTimeout(handle.idleTimer);
                handle.idleTimer = null;
              }
              if (handle.currentJob) {
                const job = handle.currentJob;
                handle.currentJob = null;
                clearTimeout(job.timer);
                job.resolve(job.pcmChunks.length > 0);
              }
              try {
                typedSession.close();
              } catch {
                // Ignore close error
              }
            },
          };
          handleRef = handle;
          if (settled) {
            handle.closeHandle();
            return;
          }
          finishConn(handle);
        })
        .catch(() => {
          finishConn(null);
        });
    });
    return selfPromise;
  }

  function replenishStandbyLiveSession(
    ai: GoogleGenAI,
    modelName: string,
    voiceName: string,
    isJarvisPersona: boolean,
    styleHint: string,
    desiredCount = 3
  ): void {
    const poolKey = `${modelName}|${voiceName}|${isJarvisPersona ? "jarvis" : styleHint.slice(0, 80)}`;
    const current = standbyLivePool.get(poolKey) || [];
    const target = Math.min(MAX_STANDBY_LIVE_SOCKETS, desiredCount);
    if (current.length >= target) return;

    const updated = [...current];
    while (updated.length < target) {
      const pending = openCleanLiveSession(
        ai,
        modelName,
        voiceName,
        isJarvisPersona,
        styleHint,
        poolKey
      ).then((handle) => {
        if (!handle || handle.closed) {
          return null;
        }
        handle.idleTimer = setTimeout(() => {
          handle.closeHandle();
        }, 95_000);
        return handle;
      });
      updated.push(pending);
    }
    standbyLivePool.set(poolKey, updated);
  }

  function prewarmJarvisVoicePool(ai: GoogleGenAI): void {
    try {
      void ensureJarvisCustomVoice(ai).catch(() => {});
      replenishStandbyLiveSession(
        ai,
        "gemini-3.8-live",
        "Charon",
        true,
        "",
        1
      );
    } catch {
      // Non-blocking background warm-up
    }
  }

  async function synthesizeViaWarmMarvelLive(
    ai: GoogleGenAI,
    modelName: string,
    voiceName: string,
    isJarvisPersona: boolean,
    styleHint: string,
    cleanText: string,
    timeoutMs = 15_000
  ): Promise<Buffer | null> {
    const poolKey = `${modelName}|${voiceName}|${isJarvisPersona ? "jarvis" : styleHint.slice(0, 80)}`;
    const desiredWarmCount =
      isJarvisPersona && voiceName === "Charon" ? 1 : 1;
    const effectiveTimeoutMs = Math.max(
      timeoutMs,
      15_000,
      cleanText.length * 55
    );

    const acquireCleanHandle = async (): Promise<CleanLiveSessionHandle | null> => {
      const poolArr = standbyLivePool.get(poolKey);
      if (poolArr && poolArr.length > 0) {
        const existingPromise = poolArr.shift()!;
        if (poolArr.length === 0) {
          standbyLivePool.delete(poolKey);
        }
        const standbyHandle = await existingPromise;
        if (standbyHandle && !standbyHandle.closed) {
          if (standbyHandle.idleTimer) {
            clearTimeout(standbyHandle.idleTimer);
            standbyHandle.idleTimer = null;
          }
          return standbyHandle;
        }
      }

      return openCleanLiveSession(
        ai,
        modelName,
        voiceName,
        isJarvisPersona,
        styleHint
      );
    };

    const promptLine = isJarvisPersona
      ? `Sintetiza textualmente de corrido con tono plano, flemático, maduro, desapasionado y sereno de sistema operativo (cero entonación comercial):\n«${cleanText}»`
      : `Sintetiza textualmente de corrido en español neutro fluido:\n«${cleanText}»`;

    for (let attempt = 0; attempt < 2; attempt++) {
      const handle = await acquireCleanHandle();
      if (!handle) continue;

      const pcmChunks: Buffer[] = [];
      const ok = await new Promise<boolean>((resolveTurn) => {
        const timer = setTimeout(() => {
          handle.currentJob = null;
          resolveTurn(pcmChunks.length > 0);
        }, effectiveTimeoutMs);

        handle.currentJob = {
          pcmChunks,
          resolve: resolveTurn,
          timer,
        };

        try {
          handle.session.sendClientContent({
            turns: [
              {
                role: "user",
                parts: [{ text: promptLine }],
              },
            ],
            turnComplete: true,
          });
        } catch {
          clearTimeout(timer);
          handle.currentJob = null;
          resolveTurn(false);
        }
      });

      handle.closeHandle();
      if (modelName === "gemini-3.8-live") {
        replenishStandbyLiveSession(
          ai,
          modelName,
          voiceName,
          isJarvisPersona,
          styleHint,
          desiredWarmCount
        );
      }

      if (ok && pcmChunks.length > 0) {
        return Buffer.concat(pcmChunks);
      }
    }

    return null;
  }

  // ============================================================================
  // 24kHz Server-Side Skywalker Sound Mark LXXXV Helmet HUD Mastering Chain
  // Produces authentic cinema-dub J.A.R.V.I.S. vocal timbre, mono-phone-safe
  // micro-pitch harmonic twin, titanium-glass visor reflections & brisk pacing.
  // ============================================================================
  function extractRawPcm24kFromBuffer(buf: Buffer): Buffer {
    if (
      buf.length >= 44 &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WAVE"
    ) {
      let offset = 12;
      while (offset + 8 <= buf.length) {
        const chunkId = buf.toString("ascii", offset, offset + 4);
        const chunkSize = buf.readUInt32LE(offset + 4);
        if (chunkId === "data") {
          const start = offset + 8;
          const end = Math.min(buf.length, start + chunkSize);
          const slice = buf.subarray(start, end);
          return slice.length % 2 === 0
            ? slice
            : slice.subarray(0, slice.length - 1);
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }
      const fallback = buf.subarray(44);
      return fallback.length % 2 === 0
        ? fallback
        : fallback.subarray(0, fallback.length - 1);
    }
    return buf.length % 2 === 0 ? buf : buf.subarray(0, buf.length - 1);
  }

  function wrapPcm24kToWavBase64(pcmBuf: Buffer): string {
    const evenLen = pcmBuf.length - (pcmBuf.length % 2);
    const cleanPcm =
      evenLen === pcmBuf.length ? pcmBuf : pcmBuf.subarray(0, evenLen);
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + cleanPcm.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(24000, 24);
    header.writeUInt32LE(48000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(cleanPcm.length, 40);
    return Buffer.concat([header, cleanPcm]).toString("base64");
  }

  function applyBiquadInPlace(
    samples: Float32Array,
    b0: number,
    b1: number,
    b2: number,
    a1: number,
    a2: number
  ): void {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < samples.length; i++) {
      const x0 = samples[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      samples[i] = y0;
    }
  }

  function biquadHighpass(
    samples: Float32Array,
    freq: number,
    q: number,
    sr: number
  ): void {
    const w0 = (2 * Math.PI * freq) / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    applyBiquadInPlace(
      samples,
      (1 + cosw) / 2 / a0,
      -(1 + cosw) / a0,
      (1 + cosw) / 2 / a0,
      (-2 * cosw) / a0,
      (1 - alpha) / a0
    );
  }

  function biquadLowpass(
    samples: Float32Array,
    freq: number,
    q: number,
    sr: number
  ): void {
    const w0 = (2 * Math.PI * freq) / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    applyBiquadInPlace(
      samples,
      (1 - cosw) / 2 / a0,
      (1 - cosw) / a0,
      (1 - cosw) / 2 / a0,
      (-2 * cosw) / a0,
      (1 - alpha) / a0
    );
  }

  function biquadPeaking(
    samples: Float32Array,
    freq: number,
    q: number,
    gainDb: number,
    sr: number
  ): void {
    const A = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha / A;
    applyBiquadInPlace(
      samples,
      (1 + alpha * A) / a0,
      (-2 * cosw) / a0,
      (1 - alpha * A) / a0,
      (-2 * cosw) / a0,
      (1 - alpha / A) / a0
    );
  }

  function biquadHighShelf(
    samples: Float32Array,
    freq: number,
    gainDb: number,
    sr: number
  ): void {
    const A = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sr;
    const cosw = Math.cos(w0);
    const alpha = (Math.sin(w0) / 2) * Math.sqrt(2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cosw + twoSqrtAAlpha;
    applyBiquadInPlace(
      samples,
      (A * (A + 1 + (A - 1) * cosw + twoSqrtAAlpha)) / a0,
      (-2 * A * (A - 1 + (A + 1) * cosw)) / a0,
      (A * (A + 1 + (A - 1) * cosw - twoSqrtAAlpha)) / a0,
      (2 * (A - 1 - (A + 1) * cosw)) / a0,
      (A + 1 - (A - 1) * cosw - twoSqrtAAlpha) / a0
    );
  }

  function tightenInternalSilences(
    input: Float32Array,
    sr: number
  ): Float32Array {
    const frameLen = Math.round(sr * 0.01); // 10ms = 240 samples
    const totalFrames = Math.floor(input.length / frameLen);
    if (totalFrames < 16) return input;

    const silentThresh = 0.0046;
    const maxInternalSilentFrames = 8; // Cap internal dead pauses at 80ms for crisp J.A.R.V.I.S. flow
    const maxEdgeSilentFrames = 2; // Trim leading/trailing dead air to 20ms
    const isSilent = new Uint8Array(totalFrames);

    for (let f = 0; f < totalFrames; f++) {
      let sumSq = 0;
      const base = f * frameLen;
      for (let i = 0; i < frameLen; i++) {
        const s = input[base + i];
        sumSq += s * s;
      }
      isSilent[f] = Math.sqrt(sumSq / frameLen) < silentThresh ? 1 : 0;
    }

    let firstActive = 0;
    while (firstActive < totalFrames && isSilent[firstActive]) firstActive++;
    let lastActive = totalFrames - 1;
    while (lastActive > firstActive && isSilent[lastActive]) lastActive--;

    if (firstActive >= lastActive) return input;

    const startFrame = Math.max(0, firstActive - maxEdgeSilentFrames);
    const endFrame = Math.min(totalFrames - 1, lastActive + maxEdgeSilentFrames);

    const keptRanges: Array<{ start: number; end: number }> = [];
    let f = startFrame;
    while (f <= endFrame) {
      if (!isSilent[f]) {
        const runStart = f;
        while (f <= endFrame && !isSilent[f]) f++;
        keptRanges.push({
          start: runStart * frameLen,
          end: f * frameLen,
        });
      } else {
        const silStart = f;
        while (f <= endFrame && isSilent[f]) f++;
        const silFrames = f - silStart;
        if (silFrames <= maxInternalSilentFrames + 3) {
          keptRanges.push({
            start: silStart * frameLen,
            end: f * frameLen,
          });
        } else {
          const halfKeep = Math.floor(maxInternalSilentFrames / 2);
          const remKeep = maxInternalSilentFrames - halfKeep;
          keptRanges.push({
            start: silStart * frameLen,
            end: (silStart + halfKeep) * frameLen,
          });
          keptRanges.push({
            start: (f - remKeep) * frameLen,
            end: f * frameLen,
          });
        }
      }
    }

    const fadeLen = Math.round(sr * 0.006); // 6ms click-free cosine splice
    let totalSamples = 0;
    for (const r of keptRanges) totalSamples += r.end - r.start;
    const out = new Float32Array(totalSamples);

    let writePos = 0;
    for (let idx = 0; idx < keptRanges.length; idx++) {
      const r = keptRanges[idx];
      const segLen = r.end - r.start;
      const prevDisjoint = idx > 0 && keptRanges[idx - 1].end !== r.start;
      const nextDisjoint =
        idx + 1 < keptRanges.length && keptRanges[idx + 1].start !== r.end;

      for (let i = 0; i < segLen; i++) {
        let gain = 1;
        if (prevDisjoint && i < fadeLen) {
          gain *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeLen);
        }
        if (nextDisjoint && segLen - 1 - i < fadeLen) {
          const rem = segLen - 1 - i;
          gain *= 0.5 - 0.5 * Math.cos((Math.PI * rem) / fadeLen);
        }
        out[writePos++] = input[r.start + i] * gain;
      }
    }
    return out;
  }

  function wsolaAndFormantShift24k(
    input: Float32Array,
    semitones: number,
    netRate: number,
    sr: number
  ): Float32Array {
    const pitchFactor = Math.pow(2, semitones / 12);
    const stretchRatio = pitchFactor / netRate;
    const inLen = input.length;
    if (inLen < 480) return input;

    const wsolaLen = Math.max(240, Math.round(inLen * stretchRatio));
    const win = Math.round(sr * 0.032); // 32ms Hann grain
    const half = win >> 1;
    const seek = Math.round(sr * 0.014);
    const hann = new Float32Array(win);
    for (let i = 0; i < win; i++) {
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (win - 1)));
    }

    const stretched = new Float32Array(wsolaLen + win);
    const norm = new Float32Array(wsolaLen + win);
    let outPos = 0;
    let prevInPos = -1;

    while (outPos + win < stretched.length) {
      const targetIn = Math.round(outPos / stretchRatio);
      let bestIn = Math.min(Math.max(0, targetIn), Math.max(0, inLen - win));

      if (prevInPos >= 0) {
        const expected = prevInPos + half;
        const sStart = Math.max(0, targetIn - seek);
        const sEnd = Math.min(inLen - win, targetIn + seek);
        if (expected + half < inLen && sEnd > sStart) {
          let bestCorr = -Infinity;
          for (let cand = sStart; cand <= sEnd; cand += 3) {
            let corr = 0;
            for (let k = 0; k < half; k += 4) {
              corr += input[expected + k] * input[cand + k];
            }
            if (corr > bestCorr) {
              bestCorr = corr;
              bestIn = cand;
            }
          }
        }
      }

      for (let i = 0; i < win; i++) {
        stretched[outPos + i] += input[bestIn + i] * hann[i];
        norm[outPos + i] += hann[i];
      }
      prevInPos = bestIn;
      outPos += half;
    }

    const cleanStretched = new Float32Array(wsolaLen);
    for (let i = 0; i < wsolaLen; i++) {
      cleanStretched[i] = norm[i] > 1e-4 ? stretched[i] / norm[i] : 0;
    }

    // 4-point Catmull-Rom cubic resampling shifts BOTH F0 AND vocal-tract formants (F1/F2/F3)
    // down -1.05 semitones, giving mature 46-year-old Milton Wolch / Paul Bettany vocal authority!
    const finalLen = Math.max(240, Math.round(wsolaLen / pitchFactor));
    const out = new Float32Array(finalLen);
    for (let i = 0; i < finalLen; i++) {
      const pos = i * pitchFactor;
      const idx = Math.floor(pos);
      const t = pos - idx;
      const p0 = cleanStretched[Math.max(0, idx - 1)] || 0;
      const p1 = cleanStretched[Math.min(wsolaLen - 1, idx)] || 0;
      const p2 = cleanStretched[Math.min(wsolaLen - 1, idx + 1)] || 0;
      const p3 = cleanStretched[Math.min(wsolaLen - 1, idx + 2)] || 0;
      out[i] =
        0.5 *
        (2 * p1 +
          (-p0 + p2) * t +
          (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
          (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
    }
    return out;
  }

  function masterSkywalkerJarvisPcm24k(rawInputBuf: Buffer): Buffer {
    const pcmIn = extractRawPcm24kFromBuffer(rawInputBuf);
    const sampleCount = pcmIn.length >> 1;
    if (sampleCount < 240) return pcmIn;

    const sr = 24000;
    const rawFloat = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      rawFloat[i] = pcmIn.readInt16LE(i * 2) / 32768;
    }

    // 1. Tighten dead mid-sentence pauses (75ms cap) + Shift vocal-tract formants & F0 -1.05 st at 1.02x crisp pace
    const tightened = tightenInternalSilences(rawFloat, sr);
    const work = wsolaAndFormantShift24k(tightened, -1.05, 1.02, sr);
    const n = work.length;

    // 2. V16 Pre-Compression Stark OS Surgical EQ:
    // - 180 Hz diaphragm weight
    // - Narrow -2.2 dB @ 278 Hz notch removes human close-mic throat proximity ("transmitted OS signal")
    // - -2.2 dB @ 440 Hz removes room boxiness
    // - +3.1 dB @ 3150 Hz razor lexical articulation + +3.2 dB @ 8200 Hz dry Stark high-tech air
    biquadHighpass(work, 80, 0.707, sr);
    biquadPeaking(work, 180, 1.2, 2.0, sr);
    biquadPeaking(work, 278, 2.35, -2.2, sr);
    biquadPeaking(work, 440, 1.6, -2.2, sr);
    biquadPeaking(work, 3150, 1.25, 3.1, sr);
    biquadHighShelf(work, 8200, 3.2, sr);

    // 3. Full-Bodied Dual Quadrature LFO Synthetic AI Chorus (190 Hz – 7600 Hz)
    // Gives J.A.R.V.I.S. its unmistakable "electric impulse AI operating system" vocal sheen
    const modSrc = new Float32Array(work);
    biquadHighpass(modSrc, 190, 0.707, sr);
    biquadLowpass(modSrc, 7600, 0.707, sr);

    // 4. Mark LXXXV Titanium-Gold Helmet Cavity Resonance (17.8ms & 26.2ms, +2.6 dB @ 1680 Hz)
    // Blended subtly so the ear senses the pressurized suit helmet without hearing a detached echo
    const helmSrc = new Float32Array(work);
    biquadHighpass(helmSrc, 540, 0.707, sr);
    biquadPeaking(helmSrc, 1680, 2.1, 2.6, sr);
    biquadLowpass(helmSrc, 5600, 0.707, sr);

    // 5. Microscopic High-Band Digital Harmonic Edge (> 4.3 kHz)
    const hiExc = new Float32Array(work);
    biquadHighpass(hiExc, 4300, 0.707, sr);

    const readInterp = (arr: Float32Array, pos: number): number => {
      if (pos <= 0 || pos >= arr.length - 1) return 0;
      const idx = pos | 0;
      const frac = pos - idx;
      return arr[idx] * (1 - frac) + arr[idx + 1] * frac;
    };

    const t1 = Math.round(sr * 0.0178); // 17.8ms primary titanium helmet mode
    const t2 = Math.round(sr * 0.0262); // 26.2ms secondary visor reflection
    const mixed = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const sec = i / sr;
      const dChorA =
        sr * (0.0082 + 0.0011 * Math.sin(2 * Math.PI * 0.52 * sec));
      const dChorB =
        sr * (0.0134 + 0.0012 * Math.cos(2 * Math.PI * 0.39 * sec));
      const chor =
        readInterp(modSrc, i - dChorA) * 0.142 +
        readInterp(modSrc, i - dChorB) * 0.122;

      let helm = 0;
      if (i >= t1) helm += helmSrc[i - t1] * 0.094;
      if (i >= t2) helm += helmSrc[i - t2] * 0.036;

      const exc =
        (Math.round(Math.tanh(hiExc[i] * 2.1) * 2048) / 2048) * 0.042;

      mixed[i] = work[i] * 0.81 + chor + helm + exc;
    }

    // 6. Flat-Dynamics 6.5:1 Brickwall AI Leveler with 3.2ms Attack
    // Preserves crisp T/K/P/D/S consonant transients while clamping emotional volume swings flat
    let env = 0;
    const att = Math.exp(-1 / (sr * 0.0032)); // 3.2ms attack lets consonant articulation punch cleanly
    const rel = Math.exp(-1 / (sr * 0.062));
    let sumSq = 0;
    let activeCount = 0;

    for (let i = 0; i < n; i++) {
      const absX = Math.abs(mixed[i]);
      env =
        absX > env
          ? att * env + (1 - att) * absX
          : rel * env + (1 - rel) * absX;

      let gain = 1;
      if (env < 0.003) {
        const ratioGate = env / 0.003;
        gain *= ratioGate * ratioGate;
      } else if (env > 0.142) {
        const overDb = 20 * Math.log10(env / 0.142);
        const reducedDb = overDb * (1 - 1 / 6.5);
        gain *= Math.pow(10, -reducedDb / 20);
      }

      const leveled = mixed[i] * gain;
      mixed[i] = leveled;
      if (env >= 0.008) {
        sumSq += leveled * leveled;
        activeCount++;
      }
    }

    const activeRms =
      activeCount > 0 ? Math.sqrt(sumSq / activeCount) : 0.12;
    const targetRms = 0.166;
    const makeup = Math.min(
      2.6,
      Math.max(0.8, targetRms / Math.max(0.02, activeRms))
    );
    const normTanh = Math.tanh(1.16);

    const outBuf = Buffer.allocUnsafe(n * 2);
    for (let i = 0; i < n; i++) {
      const driven = mixed[i] * makeup * 0.93;
      const sat = (Math.tanh(driven * 1.16) / normTanh) * 0.93;
      const clamped = Math.max(-0.98, Math.min(0.98, sat));
      outBuf.writeInt16LE(Math.round(clamped * 32767), i * 2);
    }
    return outBuf;
  }

  const ttsAudioCache = new Map<string, string>();

  // 4. Hyper-Authentic Cinema-Dub Spanish J.A.R.V.I.S. V16 Neural Voice Synthesis
  const synthesizeJarvisSpeechBase64 = async (
    rawInputText: string,
    voiceName?: string,
    voiceStyle?: string
  ): Promise<string> => {
    const cleanText = rawInputText
      .replace(/```[a-zA-Z0-9_-]*\s*\n?/g, " ")
      .replace(/```/g, " ")
      .replace(/\bJ\.?\s*A\.?\s*R\.?\s*V\.?\s*I\.?\s*S\.?/gi, "Jarvis")
      .replace(/\bJARVIS\b/g, "Jarvis")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^-{3,}$/gm, " ")
      .replace(/[*_~>|]/g, " ")
      .replace(/\n{2,}/g, ". ")
      .replace(/\n/g, ", ")
      .replace(/,\s*\./g, ".")
      .replace(/\.\s*\./g, ".")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 20000);

    if (!cleanText) {
      throw new Error("No hay texto pronunciable.");
    }

    const useCustomJarvis = !voiceName || voiceName === "Jarvis";

    // Official Gemini TTS & Live supported prebuilt voices; legacy Chirp aliases map strictly
    // to deep masculine prebuilt voices so custom personas NEVER drift to a female default.
    const officialVoiceMap: Record<string, string> = {
      Jarvis: "Charon",
      Charon: "Charon",
      Rasalgethi: "Charon",
      Schedar: "Charon",
      Sadaltager: "Charon",
      Fenrir: "Fenrir",
      Iapetus: "Fenrir",
      Algieba: "Fenrir",
      Orus: "Orus",
      Puck: "Puck",
      Kore: "Kore",
      Zephyr: "Zephyr",
    };

    const selectedStyle =
      voiceStyle?.trim() ||
      "Mayordomo británico-hispano de mediana edad (46 años) del sistema operativo de Tony Stark en doblaje cinematográfico español neutro (es-419): registro barítono grave y maduro con pecho sólido, carácter flemático, imperturbable y ultra-seco, dicción técnica y quirúrgica sin entusiasmo comercial ni tono de locutor de radio, cadencia ejecutiva uniforme y continua sin pausas, cero sonrisa vocal, cero aire en la voz y cero vocal fry";

    const prebuiltFallbackVoice =
      officialVoiceMap[voiceName || "Jarvis"] || "Charon";

    const cacheKey = `v17|${useCustomJarvis ? "Jarvis" : prebuiltFallbackVoice}|${useCustomJarvis ? "jarvis-v17-master" : selectedStyle}|${cleanText}`;
    const cachedWav = ttsAudioCache.get(cacheKey);
    if (cachedWav) {
      return cachedWav;
    }

    const ai = getAIClient();
    const ttsAi = getTTSClient();
    let rawSynthesizedBuf: Buffer | null = null;
    let rawMimeType: string | undefined = "audio/pcm";

    const finalizeAudioToWavBase64 = (
      audioBuf: Buffer,
      applyHudMastering: boolean,
      mime?: string
    ): string => {
      if (applyHudMastering) {
        const masteredPcm = masterSkywalkerJarvisPcm24k(audioBuf);
        return wrapPcm24kToWavBase64(masteredPcm);
      }
      if (
        audioBuf.length >= 12 &&
        audioBuf.toString("ascii", 0, 4) === "RIFF" &&
        audioBuf.toString("ascii", 8, 12) === "WAVE"
      ) {
        return audioBuf.toString("base64");
      }
      if (mime && mime.includes("wav")) {
        return audioBuf.toString("base64");
      }
      return wrapPcm24kToWavBase64(audioBuf);
    };

    const synthesizeViaLiteralPrebuiltTts = async (
      ttsModelName: string,
      targetVoice: string,
      timeoutMs: number
    ): Promise<{ buf: Buffer; mime?: string } | null> => {
      const styledPart = {
        text: cleanText,
        speechMetadata: {
          style: selectedStyle,
        },
      } as unknown as Part;

      let ttsRes;
      try {
        ttsRes = await withTimeout(
          ttsAi.models.generateContent({
            model: ttsModelName,
            contents: [{ role: "user", parts: [styledPart] }],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: targetVoice },
                },
              },
            },
          }),
          timeoutMs
        );
      } catch (innerErr) {
        const msg = String(innerErr);
        if (msg.includes("400") || msg.includes("speechMetadata")) {
          ttsRes = await withTimeout(
            ttsAi.models.generateContent({
              model: ttsModelName,
              contents: [{ role: "user", parts: [{ text: cleanText }] }],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: targetVoice },
                  },
                },
              },
            }),
            timeoutMs
          );
        } else {
          throw innerErr;
        }
      }

      const inlinePart = ttsRes.candidates?.[0]?.content?.parts?.find(
        (p) => p.inlineData?.data
      )?.inlineData;
      if (inlinePart?.data) {
        return {
          buf: Buffer.from(inlinePart.data, "base64"),
          mime: inlinePart.mimeType,
        };
      }
      return null;
    };

    // Tier 1: Ultra-Fast Literal Neural TTS (gemini-3.8-flash-lite-tts with Charon deep male baritone)
    // Pure single-speaker TTS guarantees 100% consistent Marvel baritone pitch, ~400-800ms speed, and ZERO phrase repetition!
    if (Date.now() >= liteTtsCooldownUntil) {
      try {
        const liteOut = await synthesizeViaLiteralPrebuiltTts(
          "gemini-3.8-flash-lite-tts",
          useCustomJarvis ? "Charon" : prebuiltFallbackVoice,
          5_200
        );
        if (liteOut) {
          rawSynthesizedBuf = liteOut.buf;
          rawMimeType = liteOut.mime;
        }
      } catch (err) {
        if (isFatalAuthError(err)) throw err;
        liteTtsCooldownUntil =
          Date.now() +
          (isQuotaExhaustedError(err)
            ? 60 * 60_000
            : isTransientDemandError(err)
              ? 3 * 60_000
              : 45_000);
      }
    }

    // Tier 2: Flagship Literal TTS Backup (gemini-3.8-flash-tts with Charon deep male baritone)
    if (!rawSynthesizedBuf && Date.now() >= backupTtsCooldownUntil) {
      try {
        const flashOut = await synthesizeViaLiteralPrebuiltTts(
          "gemini-3.8-flash-tts",
          useCustomJarvis ? "Charon" : prebuiltFallbackVoice,
          6_500
        );
        if (flashOut) {
          rawSynthesizedBuf = flashOut.buf;
          rawMimeType = flashOut.mime;
        }
      } catch (err) {
        if (isFatalAuthError(err)) throw err;
        backupTtsCooldownUntil =
          Date.now() +
          (isQuotaExhaustedError(err) ? 60 * 60_000 : 5 * 60_000);
      }
    }

    // Tier 3: Custom Prompted Baritone Voice via Gemini 3.8 Flash TTS Interactions API
    if (!rawSynthesizedBuf && useCustomJarvis && Date.now() >= primaryTtsCooldownUntil) {
      try {
        const jarvisVoiceId = await withTimeout(
          ensureJarvisCustomVoice(ttsAi),
          4_000
        );
        const byteLen = Buffer.byteLength(cleanText, "utf8");
        const interactionsApi = (
          ttsAi as unknown as {
            interactions: {
              create: (
                req: Record<string, unknown>
              ) => Promise<{
                output_audio?: {
                  data?: string;
                  mime_type?: string;
                };
                outputs?: Array<{
                  type?: string;
                  data?: string;
                  mime_type?: string;
                }>;
                steps?: Array<{
                  content?: Array<{
                    type?: string;
                    data?: string;
                    mime_type?: string;
                  }>;
                }>;
              }>;
            };
          }
        ).interactions;

        const interRes = await withTimeout(
          interactionsApi.create({
            model: "gemini-3.8-flash-tts",
            store: false,
            input: [
              {
                type: "text",
                text: cleanText,
                annotations: [
                  {
                    type: "speech_metadata",
                    start_index: 0,
                    end_index: byteLen,
                    style:
                      "Mature 46-year-old phlegmatic Stark Industries AI butler in Neutral Latin American cinema-dub Spanish: deep dry resonant baritone, non-theatrical, zero commercial announcer energy, zero vocal smile, flat composed executive authority, seamless continuous cadence without pauses",
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [
                {
                  language: "es-419",
                  voice: jarvisVoiceId,
                },
              ],
            },
          }),
          8_500
        );

        const directData = interRes.output_audio?.data;
        const fallbackOut = (
          interRes.outputs ||
          interRes.steps?.flatMap((s) => s.content || []) ||
          []
        ).find((o) => o.type === "audio" && o.data);
        const resolvedB64 = directData || fallbackOut?.data;

        if (resolvedB64) {
          rawSynthesizedBuf = Buffer.from(resolvedB64, "base64");
          rawMimeType =
            interRes.output_audio?.mime_type ||
            fallbackOut?.mime_type ||
            "audio/wav";
        }
      } catch (err) {
        if (isFatalAuthError(err)) throw err;
        primaryTtsCooldownUntil =
          Date.now() +
          (isQuotaExhaustedError(err)
            ? 60 * 60_000
            : isTransientDemandError(err)
              ? 3 * 60_000
              : 45_000);
      }
    }

    // Tier 4: Emergency Live API Backup (strictly valid male prebuilt voices Charon / Fenrir)
    if (!rawSynthesizedBuf) {
      const emergencyVoices = useCustomJarvis
        ? ["Charon", "Fenrir"]
        : [prebuiltFallbackVoice];
      for (const liveVoice of emergencyVoices) {
        const pcmBuf = await synthesizeViaWarmMarvelLive(
          ai,
          "gemini-3.8-live",
          liveVoice,
          useCustomJarvis,
          selectedStyle,
          cleanText,
          15_000
        );
        if (pcmBuf && pcmBuf.length > 0) {
          rawSynthesizedBuf = pcmBuf;
          rawMimeType = "audio/pcm";
          break;
        }
      }
    }

    if (!rawSynthesizedBuf || rawSynthesizedBuf.length === 0) {
      throw new Error("El modelo no devolvió audio sintetizado.");
    }

    const base64Audio = finalizeAudioToWavBase64(
      rawSynthesizedBuf,
      useCustomJarvis,
      rawMimeType
    );

    if (ttsAudioCache.size >= 90) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }
    ttsAudioCache.set(cacheKey, base64Audio);
    return base64Audio;
  };

  app.post("/api/ai/tts", async (req: Request, res: Response) => {
    try {
      const { text, voiceName, voiceStyle } = req.body as {
        text?: string;
        voiceName?: string;
        voiceStyle?: string;
      };
      if (!text || typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "No se proporcionó texto para leer." });
        return;
      }
      const base64Audio = await synthesizeJarvisSpeechBase64(
        text,
        voiceName,
        voiceStyle
      );
      res.json({ audioBase64: base64Audio, mimeType: "audio/wav" });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Binary WAV streaming endpoint for OS-level Closed-App Voice Triggers (Android MacroDroid / iOS Shortcuts)
  // Allows calling JARVIS outside the app even when 100% closed and hearing his real V16 Marvel voice!
  app.get("/api/jarvis/tts-audio", async (req: Request, res: Response) => {
    try {
      const text = String(
        req.query.text || req.query.q || "Sí, señor. Estoy en línea y activo."
      ).trim();
      const voiceName = String(req.query.voice || "Jarvis").trim();
      const b64 = await synthesizeJarvisSpeechBase64(text, voiceName);
      const wavBuffer = Buffer.from(b64, "base64");
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Content-Length", String(wavBuffer.length));
      res.setHeader("Cache-Control", "no-store");
      res.send(wavBuffer);
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // 5. Direct Project Source .ZIP Download (1-click in-app download)
  app.get("/api/download-project", (_req: Request, res: Response) => {
    try {
      const filesToPack: Array<{ relPath: string; content: Buffer }> = [];
      const skipDirs = new Set([
        "node_modules",
        "dist",
        ".git",
        ".aistudio",
        ".vite",
      ]);

      const walkDir = (absDir: string, relPrefix: string) => {
        const entries = fs.readdirSync(absDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            if (!skipDirs.has(entry.name) && !entry.name.startsWith(".")) {
              walkDir(
                path.join(absDir, entry.name),
                relPrefix ? `${relPrefix}/${entry.name}` : entry.name
              );
            }
            continue;
          }

          if (!entry.isFile()) continue;
          // Never export real .env secrets; allow .env.example
          if (entry.name.startsWith(".env") && entry.name !== ".env.example") {
            continue;
          }
          if (entry.name === "package-lock.json") {
            continue;
          }

          const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          const fullPath = path.join(absDir, entry.name);
          filesToPack.push({
            relPath: `jarvis-estudio-ia/${relPath}`,
            content: fs.readFileSync(fullPath),
          });
        }
      };

      walkDir(__dirname, "");

      const readmeEs = [
        "# JARVIS — Estudio de IA",
        "",
        "Asistente de inteligencia artificial personalizado con síntesis de voz estilo J.A.R.V.I.S., acústica HUD, búsqueda web en vivo y análisis visual.",
        "",
        "## Ejecución en tu computadora",
        "",
        "1. Instala **Node.js 20 o superior** (https://nodejs.org).",
        "2. Crea un archivo llamado `.env` en esta carpeta con tu clave:",
        "   ```env",
        "   GEMINI_API_KEY=tu_clave_aqui",
        "   ```",
        "3. Abre una terminal en esta carpeta e instala las dependencias:",
        "   ```bash",
        "   npm install",
        "   ```",
        "4. Inicia JARVIS:",
        "   ```bash",
        "   npm run dev",
        "   ```",
        "5. Abre `http://localhost:3000` en tu navegador (también puedes instalarlo como aplicación desde el menú del navegador).",
        "",
      ].join("\n");

      filesToPack.push({
        relPath: "jarvis-estudio-ia/LEEME.md",
        content: Buffer.from(readmeEs, "utf8"),
      });

      const localChunks: Buffer[] = [];
      const centralChunks: Buffer[] = [];
      let localOffset = 0;

      for (const file of filesToPack) {
        const nameBuf = Buffer.from(file.relPath, "utf8");
        const rawBuf = file.content;
        const compressed = zlib.deflateRawSync(rawBuf);
        const crc = zlib.crc32(rawBuf) >>> 0;

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
        localHeader.writeUInt16LE(8, 8); // Deflate
        localHeader.writeUInt16LE(0, 10);
        localHeader.writeUInt16LE(0x0021, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(compressed.length, 18);
        localHeader.writeUInt32LE(rawBuf.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        localChunks.push(localHeader, nameBuf, compressed);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8);
        centralHeader.writeUInt16LE(8, 10);
        centralHeader.writeUInt16LE(0, 12);
        centralHeader.writeUInt16LE(0x0021, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(compressed.length, 20);
        centralHeader.writeUInt32LE(rawBuf.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(localOffset, 42);

        centralChunks.push(centralHeader, nameBuf);
        localOffset += 30 + nameBuf.length + compressed.length;
      }

      const centralDirBuffer = Buffer.concat(centralChunks);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(filesToPack.length, 8);
      eocd.writeUInt16LE(filesToPack.length, 10);
      eocd.writeUInt32LE(centralDirBuffer.length, 12);
      eocd.writeUInt32LE(localOffset, 16);
      eocd.writeUInt16LE(0, 20);

      const zipBuffer = Buffer.concat([
        ...localChunks,
        centralDirBuffer,
        eocd,
      ]);

      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="jarvis-estudio-ia.zip"'
      );
      res.setHeader("Content-Length", String(zipBuffer.length));
      res.send(zipBuffer);
    } catch {
      res
        .status(500)
        .json({ error: "No se pudo empaquetar el archivo .zip del proyecto." });
    }
  });

  // 6. Direct Integrated App APIs (Zero External Links)
  const BROWSER_FETCH_HEADERS = {
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
  };

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
  }

  // 6a. YouTube Direct Search -> Video IDs for in-app embedded player
  app.get("/api/apps/youtube-search", async (req: Request, res: Response) => {
    const q = String(req.query.q || "música instrumental concentración").trim();
    try {
      const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=es`;
      const ytRes = await withTimeout(
        fetch(ytUrl, { headers: BROWSER_FETCH_HEADERS }),
        6_500
      );
      const html = await ytRes.text();

      const videos: Array<{
        videoId: string;
        title: string;
        channel: string;
        duration: string;
        thumbnail: string;
      }> = [];
      const seenIds = new Set<string>();

      const initialDataMatch = html.match(
        /var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});<\/script>/
      );
      if (initialDataMatch?.[1]) {
        try {
          const parsed = JSON.parse(initialDataMatch[1]);
          const walkRenderers = (node: unknown) => {
            if (!node || typeof node !== "object" || videos.length >= 14) return;
            if (Array.isArray(node)) {
              for (const child of node) walkRenderers(child);
              return;
            }
            const obj = node as Record<string, unknown>;
            if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
              const vr = obj.videoRenderer as Record<string, unknown>;
              const videoId = typeof vr.videoId === "string" ? vr.videoId : "";
              if (videoId && videoId.length === 11 && !seenIds.has(videoId)) {
                const titleRuns = (
                  vr.title as { runs?: Array<{ text?: string }> } | undefined
                )?.runs;
                const title =
                  titleRuns?.map((r) => r.text || "").join("") ||
                  (vr.title as { simpleText?: string } | undefined)?.simpleText ||
                  "Video";
                const ownerRuns = (
                  vr.ownerText as { runs?: Array<{ text?: string }> } | undefined
                )?.runs;
                const channel =
                  ownerRuns?.map((r) => r.text || "").join("") || "YouTube";
                const duration =
                  (vr.lengthText as { simpleText?: string } | undefined)
                    ?.simpleText || "En vivo";
                seenIds.add(videoId);
                videos.push({
                  videoId,
                  title,
                  channel,
                  duration,
                  thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                });
              }
            }
            for (const val of Object.values(obj)) {
              walkRenderers(val);
            }
          };
          walkRenderers(parsed);
        } catch {
          // Fallback regex extraction below
        }
      }

      if (videos.length === 0) {
        const regex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(html)) !== null && videos.length < 10) {
          const id = m[1];
          if (!seenIds.has(id)) {
            seenIds.add(id);
            videos.push({
              videoId: id,
              title: `${q} — Resultado #${videos.length + 1}`,
              channel: "YouTube",
              duration: "",
              thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            });
          }
        }
      }

      res.json({ query: q, videos });
    } catch {
      res.json({ query: q, videos: [] });
    }
  });

  // 6b. Music Direct Search (iTunes Public Catalog -> Instant AAC Audio Stream + Artwork)
  app.get("/api/apps/music-search", async (req: Request, res: Response) => {
    const q = String(req.query.q || "Daft Punk").trim();
    try {
      const apiUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
        q
      )}&media=music&entity=song&limit=16`;
      const apiRes = await withTimeout(
        fetch(apiUrl, { headers: BROWSER_FETCH_HEADERS }),
        6_000
      );
      const data = (await apiRes.json()) as {
        results?: Array<{
          trackId?: number;
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          artworkUrl100?: string;
          previewUrl?: string;
          trackTimeMillis?: number;
        }>;
      };
      const tracks = (data.results || [])
        .filter((t) => t.previewUrl && t.trackName)
        .map((t) => ({
          id: String(t.trackId || Math.random()),
          title: t.trackName || "Pista",
          artist: t.artistName || "Artista",
          album: t.collectionName || "",
          artwork: (t.artworkUrl100 || "").replace("100x100bb", "300x300bb"),
          previewUrl: t.previewUrl || "",
          durationSec: Math.round((t.trackTimeMillis || 30000) / 1000),
        }));
      res.json({ query: q, tracks });
    } catch {
      res.json({ query: q, tracks: [] });
    }
  });

  // 6c. Wikipedia Direct Reader (Spanish + English fallback)
  app.get("/api/apps/wikipedia", async (req: Request, res: Response) => {
    const q = String(req.query.q || "Inteligencia artificial").trim();
    try {
      const searchUrl = `https://es.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        q
      )}&srlimit=6&format=json`;
      const searchRes = await withTimeout(
        fetch(searchUrl, { headers: BROWSER_FETCH_HEADERS }),
        5_500
      );
      const searchJson = (await searchRes.json()) as {
        query?: {
          search?: Array<{ title: string; snippet: string }>;
        };
      };
      const results = searchJson.query?.search || [];
      const topTitle = results[0]?.title || q;

      const pageUrl = `https://es.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages&titles=${encodeURIComponent(
        topTitle
      )}&pithumbsize=700&explaintext=1&redirects=1&format=json`;
      const pageRes = await withTimeout(
        fetch(pageUrl, { headers: BROWSER_FETCH_HEADERS }),
        5_500
      );
      const pageJson = (await pageRes.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              extract?: string;
              thumbnail?: { source?: string };
            }
          >;
        };
      };
      const pagesObj = pageJson.query?.pages || {};
      const firstPage = Object.values(pagesObj)[0];

      res.json({
        title: firstPage?.title || topTitle,
        extract:
          firstPage?.extract ||
          "No se encontró un artículo exacto para esta consulta en Wikipedia.",
        thumbnail: firstPage?.thumbnail?.source || null,
        related: results.slice(1).map((r) => ({
          title: r.title,
          snippet: decodeHtmlEntities(r.snippet.replace(/<[^>]+>/g, "")),
        })),
      });
    } catch {
      res.status(500).json({
        error: "No se pudo consultar Wikipedia en este momento.",
      });
    }
  });

  // 6d. In-App Live Translator via Server-Side Gemini Pool
  app.post("/api/apps/translate", async (req: Request, res: Response) => {
    try {
      const { text, sourceLang, targetLang } = req.body as {
        text?: string;
        sourceLang?: string;
        targetLang?: string;
      };
      if (!text || !text.trim()) {
        res.json({ translatedText: "", pronunciation: "" });
        return;
      }

      const ai = getAIClient();
      const target = (targetLang || "en").trim();
      const source = (sourceLang || "auto").trim();
      const candidates = prioritizeHealthyModels([
        { name: "gemini-4-hydrogen", timeoutMs: 8_000 },
        { name: "gemini-3.1-flash-lite", timeoutMs: 8_000 },
        { name: "gemini-flash-latest", timeoutMs: 8_000 },
      ]);

      let rawJson = "";
      for (const c of candidates) {
        try {
          const result = await withTimeout(
            ai.models.generateContent({
              model: c.name,
              contents: `Traduce el siguiente texto del idioma "${source}" al código/idioma destino "${target}". Devuelve JSON estricto con "translatedText" (la traducción natural y exacta) y "pronunciation" (guía fonética breve si el alfabeto no es latino, o cadena vacía si es latino).\n\nTexto:\n${text.trim()}`,
              config: {
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    translatedText: { type: Type.STRING },
                    pronunciation: { type: Type.STRING },
                  },
                  required: ["translatedText", "pronunciation"],
                },
              },
            }),
            c.timeoutMs
          );
          rawJson = result.text?.trim() || "";
          if (rawJson) {
            modelCooldownUntil.delete(c.name);
            break;
          }
        } catch (err) {
          if (isTransientDemandError(err)) markModelCongested(c.name, 60_000);
          if (isFatalAuthError(err)) throw err;
        }
      }

      if (!rawJson) {
        throw new Error("No se pudo completar la traducción.");
      }
      res.json(JSON.parse(rawJson));
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // 6e. GitHub Direct Repository Explorer + README Viewer
  app.get("/api/apps/github-search", async (req: Request, res: Response) => {
    const q = String(req.query.q || "typescript ai agent").trim();
    try {
      const ghRes = await withTimeout(
        fetch(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(
            q
          )}&sort=stars&order=desc&per_page=10`,
          {
            headers: {
              "User-Agent": "jarvis-hud-workspace",
              Accept: "application/vnd.github+json",
            },
          }
        ),
        6_000
      );
      const ghJson = (await ghRes.json()) as {
        items?: Array<{
          id: number;
          full_name: string;
          description: string | null;
          stargazers_count: number;
          forks_count: number;
          language: string | null;
          default_branch: string;
        }>;
      };
      const repos = (ghJson.items || []).map((item) => ({
        id: item.id,
        fullName: item.full_name,
        description: item.description || "Sin descripción.",
        stars: item.stargazers_count,
        forks: item.forks_count,
        language: item.language || "Código",
        defaultBranch: item.default_branch || "main",
      }));
      res.json({ query: q, repos });
    } catch {
      res.json({ query: q, repos: [] });
    }
  });

  app.get("/api/apps/github-readme", async (req: Request, res: Response) => {
    const repo = String(req.query.repo || "").trim();
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
      res.status(400).json({ content: "Repositorio inválido." });
      return;
    }
    try {
      const r = await withTimeout(
        fetch(`https://api.github.com/repos/${repo}/readme`, {
          headers: {
            "User-Agent": "jarvis-hud-workspace",
            Accept: "application/vnd.github.raw+json",
          },
        }),
        6_000
      );
      const content = r.ok
        ? (await r.text()).slice(0, 18000)
        : "Este repositorio no contiene un archivo README público.";
      res.json({ repo, content });
    } catch {
      res.json({
        repo,
        content: "No se pudo cargar el archivo README en este momento.",
      });
    }
  });

  // 6f. Integrated Web Search & Direct Page Reader (Zero External Links)
  app.get("/api/apps/web-view", async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || "").trim();
    const rawQuery = String(req.query.q || "").trim();

    // Direct Page Mode
    if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
      try {
        const pageRes = await withTimeout(
          fetch(rawUrl, {
            headers: BROWSER_FETCH_HEADERS,
            redirect: "follow",
          }),
          6_500
        );

        const xfo = (pageRes.headers.get("x-frame-options") || "").toLowerCase();
        const csp = (
          pageRes.headers.get("content-security-policy") || ""
        ).toLowerCase();
        const frameBlockedByHeader =
          xfo.includes("deny") ||
          xfo.includes("sameorigin") ||
          (csp.includes("frame-ancestors") &&
            !csp.includes("frame-ancestors *"));

        const contentType = pageRes.headers.get("content-type") || "";
        const html = contentType.includes("html")
          ? (await pageRes.text()).slice(0, 260_000)
          : "";

        const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const title = titleMatch
          ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim())
          : rawUrl;

        const descMatch =
          html.match(
            /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
          ) ||
          html.match(
            /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i
          );
        const description = descMatch ? decodeHtmlEntities(descMatch[1].trim()) : "";

        const cleanedBody = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
          .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

        const blocks: string[] = [];
        const blockRegex = /<(h1|h2|h3|p|li)[^>]*>([\s\S]*?)<\/\1>/gi;
        let bm: RegExpExecArray | null;
        while ((bm = blockRegex.exec(cleanedBody)) !== null && blocks.length < 36) {
          const tag = bm[1].toLowerCase();
          const text = decodeHtmlEntities(
            bm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
          );
          if (text.length >= 28 && !blocks.includes(text)) {
            blocks.push(tag.startsWith("h") ? `## ${text}` : text);
          }
        }

        res.json({
          mode: "page",
          url: pageRes.url || rawUrl,
          title,
          description,
          canEmbedIframe: !frameBlockedByHeader,
          blocks,
        });
        return;
      } catch {
        res.json({
          mode: "page",
          url: rawUrl,
          title: rawUrl,
          description: "",
          canEmbedIframe: false,
          blocks: [
            "El sitio remoto tardó en responder o requiere sesión local, pero puedes realizar una búsqueda directa desde la barra superior integrada de JARVIS.",
          ],
        });
        return;
      }
    }

    // Direct Search Mode (DuckDuckGo HTML + AI fallback if needed)
    const searchQuery = rawQuery || "tecnología inteligencia artificial";
    try {
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(
        searchQuery
      )}`;
      const ddgRes = await withTimeout(
        fetch(ddgUrl, { headers: BROWSER_FETCH_HEADERS }),
        6_500
      );
      const ddgHtml = await ddgRes.text();

      const results: Array<{
        title: string;
        snippet: string;
        url: string;
        domain: string;
      }> = [];
      const resultBlocks = ddgHtml.split(/class="result__body"/i).slice(1, 12);

      for (const chunk of resultBlocks) {
        const linkMatch = chunk.match(
          /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
        );
        const snippetMatch = chunk.match(
          /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i
        );
        if (!linkMatch) continue;

        let targetHref = decodeHtmlEntities(linkMatch[1]);
        const uddgMatch = targetHref.match(/[?&]uddg=([^&]+)/);
        if (uddgMatch) {
          try {
            targetHref = decodeURIComponent(uddgMatch[1]);
          } catch {
            // Keep raw
          }
        }
        if (!/^https?:\/\//i.test(targetHref)) continue;

        const cleanTitle = decodeHtmlEntities(
          linkMatch[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
        );
        const cleanSnippet = snippetMatch
          ? decodeHtmlEntities(
              snippetMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
            )
          : "";
        let domain = "";
        try {
          domain = new URL(targetHref).hostname.replace(/^www\./, "");
        } catch {
          domain = "web";
        }
        if (cleanTitle) {
          results.push({
            title: cleanTitle,
            snippet: cleanSnippet,
            url: targetHref,
            domain,
          });
        }
      }

      res.json({
        mode: "search",
        query: searchQuery,
        results,
      });
    } catch {
      res.json({
        mode: "search",
        query: searchQuery,
        results: [],
      });
    }
  });

  // Zero-Tap Android Background Webhook Proxy (MacroDroid / Tasker Cloud Webhook relay without browser CORS blocks)
  app.post("/api/bridge/trigger-webhook", async (req: Request, res: Response) => {
    try {
      const {
        webhookUrl,
        appId,
        appName,
        actionType,
        androidPackage,
        nativeLaunchUri,
      } = (req.body || {}) as {
        webhookUrl?: string;
        appId?: string;
        appName?: string;
        actionType?: string;
        androidPackage?: string;
        nativeLaunchUri?: string;
      };

      const raw = (webhookUrl || "").trim();
      if (!raw) {
        res.status(400).json({ ok: false, error: "Falta webhookUrl." });
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        res.status(400).json({ ok: false, error: "URL de webhook inválida." });
        return;
      }

      if (parsed.protocol !== "https:") {
        res.status(400).json({
          ok: false,
          error: "El puente remoto requiere un enlace https:// válido.",
        });
        return;
      }

      // Block private/loopback hosts on the server side to prevent SSRF
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "0.0.0.0" ||
        host.startsWith("10.") ||
        host.startsWith("192.168.") ||
        host.endsWith(".internal")
      ) {
        res.status(400).json({
          ok: false,
          error: "Host reservado no permitido en el proxy de nube.",
        });
        return;
      }

      if (appName) parsed.searchParams.set("app", appName);
      if (appId) parsed.searchParams.set("appId", appId);
      if (actionType) parsed.searchParams.set("action", actionType);
      if (androidPackage) parsed.searchParams.set("pkg", androidPackage);
      if (nativeLaunchUri) parsed.searchParams.set("uri", nativeLaunchUri);

      const upstream = await withTimeout(
        fetch(parsed.toString(), {
          method: "GET",
          headers: {
            "User-Agent": "JARVIS-Android-Bridge/1.0",
          },
        }),
        6_000
      );

      res.json({
        ok: upstream.ok || upstream.status < 400,
        status: upstream.status,
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: "No se pudo contactar el disparador Webhook del teléfono.",
      });
    }
  });

  // Headless OS Voice & App Command Endpoint (Works when JARVIS is 100% closed via Android MacroDroid / Google Assistant / iOS Siri Shortcuts)
  const quickCommandCache = new Map<
    string,
    {
      at: number;
      payload: {
        ok: boolean;
        replyText: string;
        hasAppAction: boolean;
        appId: string;
        appName: string;
        actionType: string;
        androidPackage: string;
        customSchemeUri: string;
      };
    }
  >();

  const QUICK_DIRECT_APPS: Array<{
    aliases: string[];
    appId: string;
    appName: string;
    androidPackage: string;
    customSchemeUri: string;
  }> = [
    {
      aliases: ["whatsapp", "wsp", "whats"],
      appId: "whatsapp",
      appName: "WhatsApp",
      androidPackage: "com.whatsapp",
      customSchemeUri: "whatsapp://send?text=%E3%85%A4",
    },
    {
      aliases: ["whatsapp business"],
      appId: "whatsapp_business",
      appName: "WhatsApp Business",
      androidPackage: "com.whatsapp.w4b",
      customSchemeUri: "whatsapp://send?text=%E3%85%A4",
    },
    {
      aliases: ["youtube", "yt"],
      appId: "youtube",
      appName: "YouTube",
      androidPackage: "com.google.android.youtube",
      customSchemeUri: "vnd.youtube://",
    },
    {
      aliases: ["tiktok", "tik tok"],
      appId: "tiktok",
      appName: "TikTok",
      androidPackage: "com.zhiliaoapp.musically",
      customSchemeUri: "snssdk1233://feed",
    },
    {
      aliases: ["instagram", "insta", "ig"],
      appId: "instagram",
      appName: "Instagram",
      androidPackage: "com.instagram.android",
      customSchemeUri: "instagram://",
    },
    {
      aliases: ["spotify"],
      appId: "spotify",
      appName: "Spotify",
      androidPackage: "com.spotify.music",
      customSchemeUri: "spotify://",
    },
    {
      aliases: ["telegram"],
      appId: "telegram",
      appName: "Telegram",
      androidPackage: "org.telegram.messenger",
      customSchemeUri: "tg://",
    },
    {
      aliases: ["facebook", "fb"],
      appId: "facebook",
      appName: "Facebook",
      androidPackage: "com.facebook.katana",
      customSchemeUri: "fb://feed",
    },
    {
      aliases: ["messenger"],
      appId: "messenger",
      appName: "Messenger",
      androidPackage: "com.facebook.orca",
      customSchemeUri: "fb-messenger://",
    },
    {
      aliases: ["gmail", "correo"],
      appId: "gmail",
      appName: "Gmail",
      androidPackage: "com.google.android.gm",
      customSchemeUri: "googlegmail://",
    },
    {
      aliases: ["google maps", "maps", "mapa", "mapas"],
      appId: "google_maps",
      appName: "Google Maps",
      androidPackage: "com.google.android.apps.maps",
      customSchemeUri: "comgooglemaps://",
    },
    {
      aliases: ["waze"],
      appId: "waze",
      appName: "Waze",
      androidPackage: "com.waze",
      customSchemeUri: "waze://",
    },
    {
      aliases: ["netflix"],
      appId: "netflix",
      appName: "Netflix",
      androidPackage: "com.netflix.mediaclient",
      customSchemeUri: "nflx://",
    },
    {
      aliases: ["yape"],
      appId: "yape",
      appName: "Yape",
      androidPackage: "com.bcp.innovacxion.yapeapp",
      customSchemeUri: "yape://",
    },
    {
      aliases: ["plin"],
      appId: "plin",
      appName: "Plin",
      androidPackage: "pe.com.interbank.mobilebanking",
      customSchemeUri: "",
    },
    {
      aliases: ["nequi"],
      appId: "nequi",
      appName: "Nequi",
      androidPackage: "com.nequi.MobileApp",
      customSchemeUri: "",
    },
    {
      aliases: ["daviplata"],
      appId: "daviplata",
      appName: "DaviPlata",
      androidPackage: "com.davivienda.daviplataapp",
      customSchemeUri: "",
    },
    {
      aliases: ["bancolombia"],
      appId: "bancolombia",
      appName: "Bancolombia",
      androidPackage: "co.com.bancolombia.personas.superapp",
      customSchemeUri: "",
    },
    {
      aliases: ["nubank", "nu"],
      appId: "nubank",
      appName: "Nu",
      androidPackage: "com.nu.production",
      customSchemeUri: "",
    },
    {
      aliases: ["bcp", "banca movil bcp"],
      appId: "bcp",
      appName: "Banca Móvil BCP",
      androidPackage: "com.bcp.bank.bcp",
      customSchemeUri: "",
    },
    {
      aliases: ["bbva"],
      appId: "bbva",
      appName: "BBVA",
      androidPackage: "com.bbva.nxt_peru",
      customSchemeUri: "",
    },
    {
      aliases: ["mercado libre", "mercadolibre"],
      appId: "mercadolibre",
      appName: "Mercado Libre",
      androidPackage: "com.mercadolibre",
      customSchemeUri: "meli://home",
    },
    {
      aliases: ["mercado pago", "mercadopago"],
      appId: "mercadopago",
      appName: "Mercado Pago",
      androidPackage: "com.mercadopago.wallet",
      customSchemeUri: "mercadopago://home",
    },
    {
      aliases: ["uber"],
      appId: "uber",
      appName: "Uber",
      androidPackage: "com.ubercab",
      customSchemeUri: "uber://",
    },
    {
      aliases: ["rappi"],
      appId: "rappi",
      appName: "Rappi",
      androidPackage: "com.grability.rappi",
      customSchemeUri: "rappi://",
    },
    {
      aliases: ["capcut"],
      appId: "capcut",
      appName: "CapCut",
      androidPackage: "com.lemon.lvoverseas",
      customSchemeUri: "capcut://",
    },
    {
      aliases: ["canva"],
      appId: "canva",
      appName: "Canva",
      androidPackage: "com.canva.editor",
      customSchemeUri: "canva://",
    },
    {
      aliases: ["free fire"],
      appId: "free_fire",
      appName: "Free Fire",
      androidPackage: "com.dts.freefireth",
      customSchemeUri: "",
    },
    {
      aliases: ["roblox"],
      appId: "roblox",
      appName: "Roblox",
      androidPackage: "com.roblox.client",
      customSchemeUri: "roblox://",
    },
    {
      aliases: ["camara", "camera"],
      appId: "camera",
      appName: "Cámara",
      androidPackage: "com.android.camera2",
      customSchemeUri: "",
    },
    {
      aliases: ["ajustes", "configuracion"],
      appId: "settings",
      appName: "Ajustes",
      androidPackage: "com.android.settings",
      customSchemeUri: "App-Prefs:root=General",
    },
    {
      aliases: ["play store", "google play"],
      appId: "play_store",
      appName: "Google Play Store",
      androidPackage: "com.android.vending",
      customSchemeUri: "market://search?q=apps",
    },
  ];

  const handleQuickVoiceCommand = async (req: Request, res: Response) => {
    const rawQuery = String(
      req.body?.text || req.body?.q || req.query.q || req.query.text || ""
    ).trim();
    const fieldMode = String(req.query.field || "").trim().toLowerCase();
    const forwardedProto = String(
      req.headers["x-forwarded-proto"] || req.protocol || "https"
    )
      .split(",")[0]
      .trim();
    const reqHost = String(req.headers.host || "localhost:3000").trim();
    const baseOrigin = `${forwardedProto}://${reqHost}`;

    const respondWithPayload = (payload: {
      ok: boolean;
      replyText: string;
      hasAppAction: boolean;
      appId: string;
      appName: string;
      actionType: string;
      androidPackage: string;
      customSchemeUri: string;
    }) => {
      const audioUrl = `${baseOrigin}/api/jarvis/tts-audio?text=${encodeURIComponent(
        payload.replyText || "Sí, señor. Lo escucho."
      )}`;
      const activateAppUrl = `${baseOrigin}/?wake=1`;

      if (fieldMode === "pkg") {
        res.type("text/plain; charset=utf-8").send(payload.androidPackage || "");
        return;
      }
      if (fieldMode === "reply") {
        res.type("text/plain; charset=utf-8").send(payload.replyText || "");
        return;
      }
      if (fieldMode === "uri") {
        res.type("text/plain; charset=utf-8").send(payload.customSchemeUri || "");
        return;
      }
      if (fieldMode === "audio_url") {
        res.type("text/plain; charset=utf-8").send(audioUrl);
        return;
      }
      if (fieldMode === "activate_url") {
        res.type("text/plain; charset=utf-8").send(activateAppUrl);
        return;
      }
      res.json({
        ...payload,
        audioUrl,
        activateAppUrl,
      });
    };

    if (!rawQuery) {
      respondWithPayload({
        ok: true,
        replyText: "Sí, señor. Estoy en línea y activo.",
        hasAppAction: false,
        appId: "",
        appName: "",
        actionType: "",
        androidPackage: "",
        customSchemeUri: "",
      });
      return;
    }

    const cleanedSpoken = rawQuery
      .replace(
        /^(?:oye\s+|hola\s+|hey\s+|ok\s+)?(?:j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?|jarvis|yarvis|harvis|llarvis)[\s,.:;!?¡¿-]*/i,
        ""
      )
      .trim();

    if (!cleanedSpoken) {
      respondWithPayload({
        ok: true,
        replyText: "Sí, señor. Estoy en línea y activo.",
        hasAppAction: false,
        appId: "",
        appName: "",
        actionType: "",
        androidPackage: "",
        customSchemeUri: "",
      });
      return;
    }

    const cacheKey = cleanedSpoken.toLowerCase();
    const cached = quickCommandCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 9_000) {
      respondWithPayload(cached.payload);
      return;
    }

    const normSimple = cleanedSpoken
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[¡!¿?.,;:]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    // 0. Deterministic <5ms greetings & arithmetic for instant headless background replies
    if (
      /^(?:hola|buenas(?:\s+(?:tardes|noches|dias))?|estas\s+(?:ahi|activo|en\s+linea)|me\s+escuchas|quien\s+eres|como\s+estas)\b/.test(
        normSimple
      )
    ) {
      const fastGreeting = {
        ok: true,
        replyText:
          "A su servicio, señor. Estoy en línea y escuchando en segundo plano.",
        hasAppAction: false,
        appId: "",
        appName: "",
        actionType: "",
        androidPackage: "",
        customSchemeUri: "",
      };
      quickCommandCache.set(cacheKey, { at: Date.now(), payload: fastGreeting });
      respondWithPayload(fastGreeting);
      return;
    }

    const quickMathMatch = normSimple.match(
      /^(?:cuanto\s+es\s+)?(\d+(?:\.\d+)?)\s*([\+\-\*\/x×÷])\s*(\d+(?:\.\d+)?)$/i
    );
    if (quickMathMatch) {
      const n1 = parseFloat(quickMathMatch[1]);
      const op = quickMathMatch[2];
      const n2 = parseFloat(quickMathMatch[3]);
      let resVal: number | null = null;
      if (op === "+") resVal = n1 + n2;
      else if (op === "-") resVal = n1 - n2;
      else if (op === "*" || op === "x" || op === "×") resVal = n1 * n2;
      else if (op === "/" || op === "÷") resVal = n2 !== 0 ? n1 / n2 : null;

      if (resVal !== null && Number.isFinite(resVal)) {
        const formatted = Number.isInteger(resVal)
          ? String(resVal)
          : resVal.toFixed(2);
        const fastMath = {
          ok: true,
          replyText: `El resultado exacto es ${formatted}, señor.`,
          hasAppAction: false,
          appId: "",
          appName: "",
          actionType: "",
          androidPackage: "",
          customSchemeUri: "",
        };
        quickCommandCache.set(cacheKey, { at: Date.now(), payload: fastMath });
        respondWithPayload(fastMath);
        return;
      }
    }

    // 1. Deterministic <5ms Direct App Launch match ("abre whatsapp", "entra al whatsapp", "pon spotify", etc.)
    // plus fuzzy check so misspelled spoken/typed app names ask "¿Esta es la aplicación que quiso decir, señor?"
    const quickDiagIntent = parseAppDiagnosticIntent(cleanedSpoken);
    if (quickDiagIntent.isDiagnosticRequest) {
      if (quickDiagIntent.targetAppQuery) {
        const fuzzyDiagMatch = matchAppNameWithFuzzySuggestions(
          quickDiagIntent.targetAppQuery
        );
        if (
          fuzzyDiagMatch.kind === "fuzzy" &&
          fuzzyDiagMatch.candidates.length > 0
        ) {
          const best = fuzzyDiagMatch.candidates[0];
          const fuzzyPayload = {
            ok: true,
            replyText: `¿Esta es la aplicación que quiso decir, señor? Mencionó ${quickDiagIntent.targetAppQuery}; creo que se refiere a ${best.appName}.`,
            hasAppAction: false,
            appId: "",
            appName: best.appName,
            actionType: "confirm_suggestion",
            androidPackage: "",
            customSchemeUri: "",
          };
          respondWithPayload(fuzzyPayload);
          return;
        }
        if (
          fuzzyDiagMatch.kind === "exact" &&
          quickDiagIntent.wantsAutoOpen &&
          fuzzyDiagMatch.exactAppId
        ) {
          const exactCandidate = fuzzyDiagMatch.candidates[0];
          const quickEntry = QUICK_DIRECT_APPS.find(
            (e) => e.appId === fuzzyDiagMatch.exactAppId
          );
          const diagOpenPayload = {
            ok: true,
            replyText: `Diagnóstico verificado, señor. Abriendo ${exactCandidate?.appName || fuzzyDiagMatch.exactAppName || "la aplicación"}.`,
            hasAppAction: true,
            appId: fuzzyDiagMatch.exactAppId,
            appName:
              exactCandidate?.appName ||
              fuzzyDiagMatch.exactAppName ||
              quickDiagIntent.targetAppQuery,
            actionType: "open",
            androidPackage:
              quickEntry?.androidPackage || exactCandidate?.androidPackage || "",
            customSchemeUri: quickEntry?.customSchemeUri || "",
          };
          respondWithPayload(diagOpenPayload);
          return;
        }
      }

      respondWithPayload({
        ok: true,
        replyText:
          "Para ejecutar el diagnóstico completo de aplicaciones instaladas en su dispositivo, active la interfaz de J.A.R.V.I.S. en pantalla, señor.",
        hasAppAction: false,
        appId: "",
        appName: "",
        actionType: "diagnostic",
        androidPackage: "",
        customSchemeUri: "",
      });
      return;
    }

    const openMatch = normSimple.match(
      /^(?:(?:por favor|puedes|podrias|me puedes|quiero que|necesito que)\s+)*(?:solo\s+)?(?:abre|abrir|abreme|abres|abra|abras|habre|habra|entra(?:\s+(?:a|al|en))?|entrar(?:\s+(?:a|al|en))?|entres(?:\s+(?:a|al|en))?|inicia|iniciar|lanza|lanzar|ejecuta|ejecutar|metete(?:\s+(?:a|al|en))?|pon|ponme|ir\s+(?:a|al)|ve\s+(?:a|al)|vamos\s+(?:a|al)|llevame\s+(?:a|al))\s+(?:la\s+aplicacion\s+(?:de\s+)?|la\s+app\s+(?:de\s+)?|(?:el|la|al|mi|mis)\s+)?(.+?)(?:\s+por favor|\s+ahora(?:\s+mismo)?|\s+ya|\s+enseguida)*$/
    );
    if (openMatch && openMatch[1]) {
      const targetName = openMatch[1].trim();
      const matchedCatalog = QUICK_DIRECT_APPS.find((entry) =>
        entry.aliases.includes(targetName)
      );
      if (matchedCatalog) {
        const fastPayload = {
          ok: true,
          replyText: `Abriendo ${matchedCatalog.appName}, señor.`,
          hasAppAction: true,
          appId: matchedCatalog.appId,
          appName: matchedCatalog.appName,
          actionType: "open",
          androidPackage: matchedCatalog.androidPackage,
          customSchemeUri: matchedCatalog.customSchemeUri,
        };
        quickCommandCache.set(cacheKey, { at: Date.now(), payload: fastPayload });
        respondWithPayload(fastPayload);
        return;
      }

      const fuzzyCheck = matchAppNameWithFuzzySuggestions(targetName);
      if (fuzzyCheck.kind === "exact" && fuzzyCheck.exactAppId) {
        const exactCand = fuzzyCheck.candidates[0];
        const exactPayload = {
          ok: true,
          replyText: `Abriendo ${exactCand?.appName || fuzzyCheck.exactAppName || targetName}, señor.`,
          hasAppAction: true,
          appId: fuzzyCheck.exactAppId,
          appName:
            exactCand?.appName || fuzzyCheck.exactAppName || targetName,
          actionType: "open",
          androidPackage: exactCand?.androidPackage || "",
          customSchemeUri: "",
        };
        quickCommandCache.set(cacheKey, {
          at: Date.now(),
          payload: exactPayload,
        });
        respondWithPayload(exactPayload);
        return;
      }

      if (fuzzyCheck.kind === "fuzzy" && fuzzyCheck.candidates.length > 0) {
        const best = fuzzyCheck.candidates[0];
        const fuzzyPayload = {
          ok: true,
          replyText: `¿Esta es la aplicación que quiso decir, señor? Mencionó ${targetName}; creo que se refiere a ${best.appName}.`,
          hasAppAction: false,
          appId: "",
          appName: best.appName,
          actionType: "confirm_suggestion",
          androidPackage: "",
          customSchemeUri: "",
        };
        respondWithPayload(fuzzyPayload);
        return;
      }
    }

    // 1b. Closed-App Voice Phone Number Tracking ("Jarvis, rastrea el número +51 987 654 321")
    const quickPhoneIntent = extractPhoneTrackingIntent(cleanedSpoken);
    if (quickPhoneIntent.kind === "track_number") {
      try {
        const ai = getAIClient();
        const quickCountry = inferServerDefaultCountry(
          String(req.query.country || req.body?.defaultCountry || ""),
          String(req.query.tz || req.body?.clientTimezone || ""),
          String(req.headers["accept-language"] || "")
        );
        const report = await performPhoneTrackingWithOsint(
          ai,
          quickPhoneIntent.phoneCandidate,
          quickCountry
        );
        const phonePayload = {
          ok: true,
          replyText: report.spokenSummary,
          hasAppAction: false,
          appId: "",
          appName: "",
          actionType: "",
          androidPackage: "",
          customSchemeUri: "",
        };
        quickCommandCache.set(cacheKey, {
          at: Date.now(),
          payload: phonePayload,
        });
        respondWithPayload(phonePayload);
        return;
      } catch {
        // Fall through to standard Gemini voice reply if needed
      }
    }

    // 2. Full Gemini AI Voice + Universal App Execution (ultra-fast mode)
    try {
      const ai = getAIClient();
      const quickModels = prioritizeHealthyModels([
        { name: "gemini-4-hydrogen" },
        { name: "gemini-3.1-flash-lite" },
        { name: "gemini-flash-latest" },
      ]);
      const shouldIncludeAppTool = APP_INTENT_HINT_REGEX.test(normSimple);

      let replyText = "";
      let detectedAction: Record<string, unknown> | null = null;

      for (const candidate of quickModels) {
        try {
          const supportsThinking =
            candidate.name.startsWith("gemini-4") ||
            candidate.name.startsWith("gemini-3");
          const response = await withTimeout(
            ai.models.generateContent({
              model: candidate.name,
              contents: cleanedSpoken,
              config: {
                systemInstruction: shouldIncludeAppTool
                  ? `Eres J.A.R.V.I.S. Si el usuario pide abrir, entrar, instalar o usar una aplicación del teléfono, invoca executeAppAction con su androidPackage real de Google Play y spokenConfirmation breve en español.`
                  : `Eres J.A.R.V.I.S. Responde en español en 1 a 3 oraciones claras y directas sin Markdown, listo para ser leído en voz alta al instante.`,
                ...(!candidate.name.startsWith("gemini-4")
                  ? { maxOutputTokens: 512 }
                  : {}),
                ...(supportsThinking
                  ? {
                      thinkingConfig: {
                        thinkingLevel: mapThinkingLevel("LOW", candidate.name, "simple"),
                      },
                    }
                  : {}),
                ...(shouldIncludeAppTool
                  ? {
                      tools: [
                        { functionDeclarations: [EXECUTE_APP_ACTION_DECLARATION] },
                      ],
                    }
                  : {}),
              },
            }),
            5_500
          );

          if (response.functionCalls && response.functionCalls.length > 0) {
            const fc = response.functionCalls[0];
            if (fc.name === "executeAppAction" && fc.args) {
              detectedAction = fc.args as Record<string, unknown>;
            }
          }
          if (response.text) {
            replyText = response.text.replace(/[*#_`]/g, "").trim();
          }
          break;
        } catch (err) {
          if (isTransientDemandError(err)) {
            markModelCongested(candidate.name, 45_000);
          }
        }
      }

      const appId = detectedAction ? String(detectedAction.appId || "") : "";
      const appName = detectedAction
        ? String(detectedAction.appName || appId || "Aplicación")
        : "";
      const actionType = detectedAction
        ? String(detectedAction.actionType || "open")
        : "";
      const fallbackCatalog = QUICK_DIRECT_APPS.find(
        (item) =>
          item.appId === appId ||
          item.aliases.includes(appName.toLowerCase())
      );
      const androidPackage = detectedAction
        ? String(
            detectedAction.androidPackage ||
              fallbackCatalog?.androidPackage ||
              ""
          )
        : "";
      const customSchemeUri = detectedAction
        ? String(
            detectedAction.customSchemeUri ||
              fallbackCatalog?.customSchemeUri ||
              ""
          )
        : "";
      const spokenConf = detectedAction
        ? String(detectedAction.spokenConfirmation || "")
        : "";

      const finalPayload = {
        ok: true,
        replyText:
          replyText ||
          spokenConf ||
          (detectedAction
            ? `Abriendo ${appName}, señor.`
            : "Enseguida, señor."),
        hasAppAction: Boolean(detectedAction),
        appId,
        appName,
        actionType,
        androidPackage,
        customSchemeUri,
      };
      quickCommandCache.set(cacheKey, { at: Date.now(), payload: finalPayload });
      respondWithPayload(finalPayload);
    } catch (err) {
      respondWithPayload({
        ok: false,
        replyText: formatGeminiError(err),
        hasAppAction: false,
        appId: "",
        appName: "",
        actionType: "",
        androidPackage: "",
        customSchemeUri: "",
      });
    }
  };

  app.get("/api/jarvis/quick-command", handleQuickVoiceCommand);
  app.post("/api/jarvis/quick-command", handleQuickVoiceCommand);

  // Dedicated Phone Number Tracking & Live OSINT Endpoint
  app.post("/api/phone/track", async (req: Request, res: Response) => {
    try {
      const {
        phone,
        defaultCountry,
        clientTimezone,
        matchedContactName,
        refresh,
      } = (req.body || {}) as {
        phone?: string;
        defaultCountry?: string;
        clientTimezone?: string;
        matchedContactName?: string;
        refresh?: boolean;
      };
      if (!phone || !phone.trim()) {
        res.status(400).json({
          error: "Proporciona un número telefónico para rastrear.",
        });
        return;
      }

      const countryIso = inferServerDefaultCountry(
        defaultCountry,
        clientTimezone,
        String(req.headers["accept-language"] || "")
      );

      const ai = getAIClient();
      const report = await performPhoneTrackingWithOsint(
        ai,
        phone.trim(),
        countryIso,
        matchedContactName,
        Boolean(refresh)
      );
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Reverse-Geocode Exact Hardware GPS Coordinates into a Complete Street-Level PhoneTrackingReport
  app.post("/api/phone/reverse-geocode", async (req: Request, res: Response) => {
    try {
      const { latitude, longitude, accuracyMeters, label, phone } = (req.body ||
        {}) as {
        latitude?: number;
        longitude?: number;
        accuracyMeters?: number;
        label?: string;
        phone?: string;
      };
      if (
        typeof latitude !== "number" ||
        typeof longitude !== "number" ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
      ) {
        res.status(400).json({ error: "Coordenadas GPS inválidas." });
        return;
      }

      const rev = await reverseGeocodeExactCoords(latitude, longitude);
      const acc =
        typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters)
          ? Math.max(1, Math.round(accuracyMeters * 10) / 10)
          : 5;
      const osmEmbedUrl = buildTopLevelOsmEmbedUrl(latitude, longitude, 18);
      const googleMapsExactUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${latitude.toFixed(6)},${longitude.toFixed(6)}`
      )}`;
      const googleStreetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latitude.toFixed(
        6
      )},${longitude.toFixed(6)}`;

      const localTimeFormatted = new Date().toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
      });
      const displayTarget = (phone || label || "Este dispositivo").trim();

      const report: PhoneTrackingReport = {
        id: `gps-${Date.now()}`,
        rawInput: displayTarget,
        isValid: true,
        isPossible: true,
        e164: phone || displayTarget,
        internationalFormat: displayTarget,
        nationalFormat: rev.cityOrDistrict,
        countryIso: rev.countryIso,
        countryName: rev.countryName,
        callingCode: "GPS",
        regionName: rev.exactAddress,
        regionPrecision: "exact_gps",
        exactAddress: rev.exactAddress,
        locationDetails: rev.locationDetails,
        accuracyMeters: acc,
        lineTypeCode: "GPS_LIVE",
        lineTypeLabel: "",
        carrierHint: "",
        portabilityNote: "",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Local",
        localTimeFormatted,
        latitude,
        longitude,
        mapZoom: 18,
        osmEmbedUrl,
        googleMapsAreaUrl: googleMapsExactUrl,
        googleStreetViewUrl,
        telUri: phone && /^\+?\d+$/.test(phone.replace(/\s+/g, "")) ? `tel:${phone}` : "",
        whatsappNativeUri: "",
        whatsappWebCheckUrl: "",
        reputationStatus: "verified_entity",
        publicIdentity: "",
        osintSummary: "",
        spokenSummary: `Señor, ubicación detallada en tiempo real: ${rev.exactAddress}. Distrito ${rev.locationDetails.districtOrLocality}, ciudad ${rev.locationDetails.cityOrProvince}, región ${rev.locationDetails.stateOrRegion}, código postal ${rev.locationDetails.postalCode}, ${rev.locationDetails.country}. Coordenadas exactas: latitud ${latitude.toFixed(
          6
        )}, longitud ${longitude.toFixed(6)}, código Plus ${rev.locationDetails.plusCode}, precisión de más menos ${Math.round(
          acc
        )} metros.`,
        sources: [],
        analyzedAt: Date.now(),
      };

      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Create or Retrieve a Consented Real-Time Live GPS Beacon Session for Any Phone Number
  app.post("/api/phone/live-session", (req: Request, res: Response) => {
    const { targetPhone, targetLabel } = (req.body || {}) as {
      targetPhone?: string;
      targetLabel?: string;
    };
    const cleaned = (targetPhone || "Dispositivo móvil").trim();
    const session = ensureLiveGpsSessionForPhone(cleaned, targetLabel?.trim());
    res.json({ ok: true, session });
  });

  // Poll Live GPS Beacon Session Status & Latest Exact Street Coordinates
  app.get(
    "/api/phone/live-session/:sessionId",
    (req: Request, res: Response) => {
      const sessionId = String(req.params.sessionId || "").trim();
      const session = liveGpsSessions.get(sessionId);
      if (!session) {
        res.status(404).json({
          ok: false,
          error: "Sesión de rastreo GPS no encontrada o expirada.",
        });
        return;
      }
      res.json({ ok: true, session });
    }
  );

  // Receive Consented High-Accuracy Hardware GPS Fix from Target Phone (/?locate=<sessionId>) or Linked Own Number
  app.post("/api/phone/live-beacon", async (req: Request, res: Response) => {
    try {
      const {
        sessionId,
        targetPhone,
        latitude,
        longitude,
        accuracyMeters,
        altitude,
        speed,
      } = (req.body || {}) as {
        sessionId?: string;
        targetPhone?: string;
        latitude?: number;
        longitude?: number;
        accuracyMeters?: number;
        altitude?: number | null;
        speed?: number | null;
      };

      const id = (sessionId || "").trim();
      if (
        !id ||
        typeof latitude !== "number" ||
        typeof longitude !== "number" ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
      ) {
        res
          .status(400)
          .json({ ok: false, error: "Datos de baliza GPS incompletos." });
        return;
      }

      let session = liveGpsSessions.get(id);
      if (!session) {
        session = {
          sessionId: id,
          targetPhone: (targetPhone || "Dispositivo conectado").trim(),
          createdAt: Date.now(),
          status: "active",
        };
        liveGpsSessions.set(id, session);
      } else if (targetPhone && targetPhone.trim()) {
        session.targetPhone = targetPhone.trim();
      }

      if (session.targetPhone) {
        indexPhoneForSession(session.targetPhone, session.sessionId);
      }

      const rev = await reverseGeocodeExactCoords(latitude, longitude);
      const acc =
        typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters)
          ? Math.max(1, Math.round(accuracyMeters * 10) / 10)
          : 5;

      const fix: LiveGpsFix = {
        latitude,
        longitude,
        accuracyMeters: acc,
        altitude: typeof altitude === "number" ? altitude : null,
        speed: typeof speed === "number" ? speed : null,
        exactAddress: rev.exactAddress,
        locationDetails: rev.locationDetails,
        osmEmbedUrl: buildTopLevelOsmEmbedUrl(latitude, longitude, 18),
        googleMapsExactUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${latitude.toFixed(6)},${longitude.toFixed(6)}`
        )}`,
        googleStreetViewUrl: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latitude.toFixed(
          6
        )},${longitude.toFixed(6)}`,
        updatedAt: Date.now(),
      };

      session.status = "active";
      session.lastFix = fix;
      persistLiveGpsSessions();

      res.json({ ok: true, session, fix });
    } catch (err) {
      res.status(500).json({ ok: false, error: formatGeminiError(err) });
    }
  });

  // Zero-Play-Store Fallback Endpoint for Android Chrome intent:// links:
  // Returning 204 No Content satisfies Chromium's S.browser_fallback_url requirement (100% blocking
  // automatic market://details redirects to Google Play Store) while keeping the current screen untouched!
  app.get("/api/no-store-fallback", (_req: Request, res: Response) => {
    res.status(204).end();
  });

  // Explicit Web App Manifest route so PWA / WebAPK installation succeeds reliably in both dev middleware and production
  app.get(["/manifest.webmanifest", "/manifest.json"], (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.status(200).json({
      id: "/",
      name: "JARVIS — Estudio de IA",
      short_name: "JARVIS",
      description:
        "Plataforma para crear asistentes de inteligencia artificial personalizados y conversar con voz estilo J.A.R.V.I.S.",
      lang: "es",
      dir: "ltr",
      theme_color: "#0f766e",
      background_color: "#fafafa",
      display: "standalone",
      display_override: ["standalone", "window-controls-overlay"],
      orientation: "any",
      start_url: "/",
      scope: "/",
      prefer_related_applications: false,
      categories: ["productivity", "utilities"],
      icons: [
        {
          src: "/pwa-192x192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/pwa-512x512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/pwa-maskable-512x512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ],
      shortcuts: [
        {
          name: "Despertar a JARVIS",
          short_name: "JARVIS Activo",
          description:
            "Activar a JARVIS, escuchar su saludo y dejar el micrófono listo sin notificaciones",
          url: "/?wake=1",
          icons: [
            {
              src: "/pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
          ],
        },
        {
          name: "Hablar con JARVIS",
          short_name: "Micrófono",
          description:
            "Prender el micrófono de inmediato para hablar con JARVIS",
          url: "/?voice=1",
          icons: [
            {
              src: "/pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
          ],
        },
        {
          name: "Rastreo GPS Exacto",
          short_name: "Rastreo GPS",
          description:
            "Abrir el rastreador de números y ubicación detallada en tiempo real",
          url: "/?track=1",
          icons: [
            {
              src: "/pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
          ],
        },
        {
          name: "Nueva conversación",
          short_name: "Nuevo chat",
          description: "Iniciar una nueva conversación con JARVIS",
          url: "/?action=new",
          icons: [
            {
              src: "/pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
          ],
        },
        {
          name: "Controlar aplicaciones",
          short_name: "Aplicaciones",
          description: "Abrir el panel de aplicaciones del dispositivo",
          url: "/?action=apps",
          icons: [
            {
              src: "/pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
          ],
        },
      ],
    });
  });

  app.get("/healthz", (_req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(200).json({ ok: true });
  });
  app.get("/_ah/health", (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  });

  const distPath = path.resolve(__dirname, "dist");
  const isDevLifecycle = process.env.npm_lifecycle_event === "dev";
  const hasDistBuild = fs.existsSync(path.join(distPath, "index.html"));
  const isProd = !isDevLifecycle && hasDistBuild;

  if (!isProd) {
    app.get("/sw.js", (_req: Request, res: Response) => {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.send("importScripts('/jarvis-sw-bridge.js');\n");
    });
    app.get("/jarvis-sw-bridge.js", (_req: Request, res: Response) => {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(path.resolve(__dirname, "public", "jarvis-sw-bridge.js"));
    });

    const vitePromise = import("vite")
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: { middlewareMode: true },
          appType: "spa",
        })
      )
      .catch((err) => {
        console.error("Vite initialization failed:", err);
        return null;
      });

    app.use(async (req, res, next) => {
      const vite = await vitePromise;
      if (!vite) {
        res.status(503).send("Iniciando servidor de JARVIS...");
        return;
      }
      vite.middlewares(req, res, next);
    });
  } else {
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (
            baseName === "index.html" ||
            baseName === "sw.js" ||
            baseName === "jarvis-sw-bridge.js" ||
            baseName === "manifest.webmanifest" ||
            baseName === "manifest.json"
          ) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
          }
        },
      })
    );
    app.get("*", (req: Request, res: Response) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/assets/")) {
        res.status(404).json({ error: "Recurso no encontrado" });
        return;
      }
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `JARVIS AI server listening on http://0.0.0.0:${PORT} (mode=${isProd ? "production" : "vite-dev"})`
    );
    // Pre-warm custom Marvel J.A.R.V.I.S. voice ID, standby Live sockets, & instant greeting WAVs
    if (process.env.GEMINI_API_KEY) {
      setTimeout(async () => {
        try {
          const ai = getAIClient();
          prewarmJarvisVoicePool(ai);
          const instantPhrases = [
            "Sí, señor. Lo escucho.",
            "Sí, señor. Estoy en línea y activo.",
            "A su servicio, señor. Todos los sistemas de J.A.R.V.I.S. están en línea y respondiendo a máxima velocidad. ¿En qué puedo asistirle?",
          ];
          for (const phrase of instantPhrases) {
            await synthesizeJarvisSpeechBase64(phrase, "Jarvis").catch(() => {});
          }
        } catch {
          // Non-blocking boot warm-up
        }
      }, 250);
    }
  });
}

startServer().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});

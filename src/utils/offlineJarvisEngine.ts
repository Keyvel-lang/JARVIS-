import type {
  AppActionInput,
  Conversation,
  InstalledAppRecord,
  PhoneTrackingReport,
  QuickContact,
  VirtualMemoryItem,
} from "../types.ts";
import {
  analyzePhoneNumberDeterministically,
  buildOsmEmbedUrl,
  detectUserDefaultCountry,
  encodeOpenLocationCode,
  extractPhoneTrackingIntent,
  formatDmsCoordinates,
} from "./phoneIntelligence.ts";
import { resolveInstantLocalCommand } from "./appActions.ts";
import { createUnthrottledTicker, playHudWakeChime } from "./jarvisAudio.ts";
import {
  autoExtractLightweightMemoriesFromTurn,
  handleDirectVirtualMemoryCommand,
  retrieveCrossConversationEpisodes,
  retrieveRelevantVirtualMemory,
} from "./virtualMemory.ts";

const STORAGE_OFFLINE_NOTES_KEY = "jarvis_offline_notes_v1";
const STORAGE_OFFLINE_TIMERS_KEY = "jarvis_offline_timers_v1";
const STORAGE_LAST_GPS_REPORT_KEY = "jarvis_last_gps_report_v1";

export interface OfflineNoteItem {
  id: string;
  text: string;
  createdAt: number;
}

export interface OfflineTimerItem {
  id: string;
  label: string;
  durationMs: number;
  endsAt: number;
  createdAt: number;
}

export interface OfflineJarvisResult {
  replyContent: string;
  spokenContent?: string;
  appAction?: AppActionInput;
  phoneReport?: PhoneTrackingReport;
  addedContact?: QuickContact;
  updatedVirtualMemories?: VirtualMemoryItem[];
  openModal?: "apps" | "tracker" | "handsfree" | "install" | "memory";
}

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================================================
// 1. Offline Persistent Notes
// ============================================================================

export function loadOfflineNotes(): OfflineNoteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_OFFLINE_NOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineNotes(notes: OfflineNoteItem[]): void {
  try {
    localStorage.setItem(STORAGE_OFFLINE_NOTES_KEY, JSON.stringify(notes.slice(0, 60)));
  } catch {
    // Ignore quota limits
  }
}

// ============================================================================
// 2. Offline Countdown Timers & Alarms (Unthrottled Worker Ticker)
// ============================================================================

export function loadOfflineTimers(): OfflineTimerItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_OFFLINE_TIMERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OfflineTimerItem[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((t) => t && typeof t.endsAt === "number" && t.endsAt > now - 1500);
  } catch {
    return [];
  }
}

function persistOfflineTimers(timers: OfflineTimerItem[]): void {
  try {
    localStorage.setItem(STORAGE_OFFLINE_TIMERS_KEY, JSON.stringify(timers));
  } catch {
    // Ignore storage limits
  }
}

type TimerExpiredCallback = (timer: OfflineTimerItem) => void;
const timerSubscribers = new Set<TimerExpiredCallback>();
let timerTicker: { stop: () => void } | null = null;

function ensureTimerTicker(): void {
  const active = loadOfflineTimers();
  if (active.length === 0) {
    if (timerTicker) {
      timerTicker.stop();
      timerTicker = null;
    }
    return;
  }
  if (timerTicker) return;

  timerTicker = createUnthrottledTicker(1000, () => {
    const now = Date.now();
    const all = loadOfflineTimers();
    const remaining: OfflineTimerItem[] = [];
    const expired: OfflineTimerItem[] = [];

    for (const item of all) {
      if (item.endsAt <= now) {
        expired.push(item);
      } else {
        remaining.push(item);
      }
    }

    if (expired.length > 0) {
      persistOfflineTimers(remaining);
      for (const exp of expired) {
        playHudWakeChime("wake");
        setTimeout(() => playHudWakeChime("command"), 260);
        timerSubscribers.forEach((cb) => {
          try {
            cb(exp);
          } catch {
            // Ignore listener errors
          }
        });
      }
    }

    if (remaining.length === 0 && timerTicker) {
      timerTicker.stop();
      timerTicker = null;
    }
  });
}

export function subscribeOfflineTimerAlerts(
  onExpired: TimerExpiredCallback
): () => void {
  timerSubscribers.add(onExpired);
  ensureTimerTicker();
  return () => {
    timerSubscribers.delete(onExpired);
  };
}

export function scheduleOfflineTimer(
  durationMs: number,
  label: string
): OfflineTimerItem {
  const safeDuration = Math.max(2000, Math.min(24 * 60 * 60 * 1000, durationMs));
  const now = Date.now();
  const item: OfflineTimerItem = {
    id: `timer-${now}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    durationMs: safeDuration,
    endsAt: now + safeDuration,
    createdAt: now,
  };
  const current = loadOfflineTimers().filter((t) => t.endsAt > now);
  persistOfflineTimers([...current, item]);
  ensureTimerTicker();
  return item;
}

function formatRemainingDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} hora${h === 1 ? "" : "s"}`);
  if (m > 0) parts.push(`${m} minuto${m === 1 ? "" : "s"}`);
  if (s > 0 || parts.length === 0) parts.push(`${s} segundo${s === 1 ? "" : "s"}`);
  return parts.join(" y ");
}

// ============================================================================
// 3. Offline Satellite GPS Report & Last-Known Cache
// ============================================================================

export function saveLastKnownGpsReport(report: PhoneTrackingReport): void {
  try {
    localStorage.setItem(STORAGE_LAST_GPS_REPORT_KEY, JSON.stringify(report));
  } catch {
    // Ignore storage error
  }
}

export function loadLastKnownGpsReport(): PhoneTrackingReport | null {
  try {
    const raw = localStorage.getItem(STORAGE_LAST_GPS_REPORT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PhoneTrackingReport;
  } catch {
    return null;
  }
}

export function buildOfflineSatelliteGpsReport(params: {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  altitudeMeters?: number | null;
  speedMps?: number | null;
}): PhoneTrackingReport {
  const { latitude, longitude, accuracyMeters, altitudeMeters, speedMps } = params;
  const acc = typeof accuracyMeters === "number" ? Math.round(accuracyMeters) : 12;
  const dms = formatDmsCoordinates(latitude, longitude);
  const plusCode = encodeOpenLocationCode(latitude, longitude);
  const coordStr = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const altInfo =
    typeof altitudeMeters === "number" && Number.isFinite(altitudeMeters)
      ? ` · Altitud ${Math.round(altitudeMeters)} m`
      : "";
  const speedInfo =
    typeof speedMps === "number" && Number.isFinite(speedMps) && speedMps > 0.4
      ? ` · Velocidad ${(speedMps * 3.6).toFixed(1)} km/h`
      : "";

  const report: PhoneTrackingReport = {
    id: `gps-offline-${Date.now()}`,
    rawInput: "GPS Satelital (Sin conexión)",
    isValid: true,
    isPossible: true,
    e164: coordStr,
    internationalFormat: coordStr,
    nationalFormat: `±${acc} m${altInfo}${speedInfo}`,
    countryIso: "",
    countryName: "GPS Satelital Local (Sin conexión)",
    callingCode: "",
    regionName: `Plus Code ${plusCode}`,
    regionPrecision: "exact_gps",
    exactAddress: `Coordenadas GPS ${coordStr} (Plus Code ${plusCode})`,
    locationDetails: {
      streetOrVenue: `Plus Code ${plusCode}`,
      neighborhood: `Precisión ±${acc} m${altInfo}`,
      districtOrLocality: dms,
      cityOrProvince: "Sensor GNSS del dispositivo",
      stateOrRegion: "Lectura satelital directa sin internet",
      postalCode: plusCode,
      country: "Dispositivo Local",
      plusCode,
      dmsCoordinates: dms,
    },
    accuracyMeters: acc,
    lineTypeCode: "GPS",
    lineTypeLabel: "GPS Satelital",
    carrierHint: "Receptor GNSS del dispositivo",
    portabilityNote: "Lectura satelital directa sin conexión a internet.",
    timezone: tz,
    localTimeFormatted: new Date().toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    latitude,
    longitude,
    mapZoom: 17,
    osmEmbedUrl: buildOsmEmbedUrl(latitude, longitude, 17),
    googleMapsAreaUrl: `https://www.google.com/maps/search/?api=1&query=${latitude.toFixed(6)},${longitude.toFixed(6)}`,
    googleStreetViewUrl: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latitude.toFixed(6)},${longitude.toFixed(6)}`,
    telUri: "tel:",
    whatsappNativeUri: "",
    whatsappWebCheckUrl: "",
    reputationStatus: "clean_unlisted",
    publicIdentity: "Dispositivo Local",
    osintSummary: `Ubicación obtenida por receptor satelital GNSS sin internet (precisión ±${acc} m${altInfo}${speedInfo}).`,
    spokenSummary: `Señor, he fijado sus coordenadas por satélite sin necesidad de internet: latitud ${latitude.toFixed(5)}, longitud ${longitude.toFixed(5)}, con una precisión de ${acc} metros.`,
    sources: [],
    analyzedAt: Date.now(),
  };

  saveLastKnownGpsReport(report);
  return report;
}

// ============================================================================
// 4. Safe Deterministic Math & Unit Converter (Zero eval)
// ============================================================================

function evaluateSafeArithmeticExpression(exprRaw: string): number | null {
  let expr = normalizeText(exprRaw)
    .replace(/\bpi\b/g, String(Math.PI))
    .replace(/\bpor ciento de\b/g, "* 0.01 *")
    .replace(/\bpor ciento\b/g, "* 0.01")
    .replace(/(\d+(?:[.,]\d+)?)\s*%\s*de\s*(\d+(?:[.,]\d+)?)/g, "($1 * 0.01 * $2)")
    .replace(/\braiz cuadrada de\b/g, "sqrt ")
    .replace(/\braiz de\b/g, "sqrt ")
    .replace(/\bpor\b|\bx\b/g, "*")
    .replace(/\bentre\b|\bdividido(?: entre| por)?\b/g, "/")
    .replace(/\bmas\b/g, "+")
    .replace(/\bmenos\b/g, "-")
    .replace(/\belevado a(?: la)?\b/g, "^")
    .replace(/,/g, ".");

  // Tokenize
  type Token =
    | { type: "num"; value: number }
    | { type: "op"; value: string }
    | { type: "fn"; value: string }
    | { type: "paren"; value: "(" | ")" };

  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        numStr += expr[i++];
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      if (expr[i] === "%") {
        i++;
        tokens.push({ type: "num", value: val * 0.01 });
      } else {
        tokens.push({ type: "num", value: val });
      }
      continue;
    }
    if ("+-*/^".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push({ type: "paren", value: ch });
      i++;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let fn = "";
      while (i < expr.length && /[a-z]/.test(expr[i])) {
        fn += expr[i++];
      }
      if (fn === "sqrt" || fn === "sin" || fn === "sen" || fn === "cos" || fn === "tan") {
        tokens.push({ type: "fn", value: fn === "sen" ? "sin" : fn });
        continue;
      }
      if (fn === "e") {
        tokens.push({ type: "num", value: Math.E });
        continue;
      }
      return null;
    }
    return null;
  }

  if (tokens.length === 0) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === "op" && (peek()?.value === "+" || peek()?.value === "-")) {
      const op = (consume() as { type: "op"; value: string }).value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === "op" && (peek()?.value === "*" || peek()?.value === "/")) {
      const op = (consume() as { type: "op"; value: string }).value;
      const right = parsePower();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === "op" && peek()?.value === "^") {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number | null => {
    if (peek()?.type === "op" && (peek()?.value === "-" || peek()?.value === "+")) {
      const op = (consume() as { type: "op"; value: string }).value;
      const inner = parseUnary();
      if (inner === null) return null;
      return op === "-" ? -inner : inner;
    }
    if (peek()?.type === "fn") {
      const fn = (consume() as { type: "fn"; value: string }).value;
      const arg = parseUnary();
      if (arg === null) return null;
      if (fn === "sqrt") return arg < 0 ? null : Math.sqrt(arg);
      if (fn === "sin") return Math.sin(arg);
      if (fn === "cos") return Math.cos(arg);
      if (fn === "tan") return Math.tan(arg);
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === "num") {
      consume();
      return tok.value;
    }
    if (tok.type === "paren" && tok.value === "(") {
      consume();
      const inner = parseExpr();
      if (inner === null) return null;
      if (peek()?.type !== "paren" || peek()?.value !== ")") return null;
      consume();
      return inner;
    }
    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

interface UnitSpec {
  group: "length" | "mass" | "data" | "time" | "speed" | "temp";
  factor: number; // to base unit (m, g, byte, sec, m/s)
  label: string;
}

const UNIT_MAP: Record<string, UnitSpec> = {
  km: { group: "length", factor: 1000, label: "kilómetros" },
  kilometro: { group: "length", factor: 1000, label: "kilómetros" },
  kilometros: { group: "length", factor: 1000, label: "kilómetros" },
  m: { group: "length", factor: 1, label: "metros" },
  metro: { group: "length", factor: 1, label: "metros" },
  metros: { group: "length", factor: 1, label: "metros" },
  cm: { group: "length", factor: 0.01, label: "centímetros" },
  centimetro: { group: "length", factor: 0.01, label: "centímetros" },
  centimetros: { group: "length", factor: 0.01, label: "centímetros" },
  mm: { group: "length", factor: 0.001, label: "milímetros" },
  mi: { group: "length", factor: 1609.344, label: "millas" },
  milla: { group: "length", factor: 1609.344, label: "millas" },
  millas: { group: "length", factor: 1609.344, label: "millas" },
  ft: { group: "length", factor: 0.3048, label: "pies" },
  pie: { group: "length", factor: 0.3048, label: "pies" },
  pies: { group: "length", factor: 0.3048, label: "pies" },
  in: { group: "length", factor: 0.0254, label: "pulgadas" },
  pulgada: { group: "length", factor: 0.0254, label: "pulgadas" },
  pulgadas: { group: "length", factor: 0.0254, label: "pulgadas" },
  yd: { group: "length", factor: 0.9144, label: "yardas" },
  yardas: { group: "length", factor: 0.9144, label: "yardas" },

  kg: { group: "mass", factor: 1000, label: "kilogramos" },
  kilo: { group: "mass", factor: 1000, label: "kilogramos" },
  kilos: { group: "mass", factor: 1000, label: "kilogramos" },
  kilogramo: { group: "mass", factor: 1000, label: "kilogramos" },
  kilogramos: { group: "mass", factor: 1000, label: "kilogramos" },
  g: { group: "mass", factor: 1, label: "gramos" },
  gramo: { group: "mass", factor: 1, label: "gramos" },
  gramos: { group: "mass", factor: 1, label: "gramos" },
  lb: { group: "mass", factor: 453.59237, label: "libras" },
  libra: { group: "mass", factor: 453.59237, label: "libras" },
  libras: { group: "mass", factor: 453.59237, label: "libras" },
  oz: { group: "mass", factor: 28.3495231, label: "onzas" },
  onza: { group: "mass", factor: 28.3495231, label: "onzas" },
  onzas: { group: "mass", factor: 28.3495231, label: "onzas" },

  tb: { group: "data", factor: 1024 ** 4, label: "TB" },
  terabytes: { group: "data", factor: 1024 ** 4, label: "TB" },
  gb: { group: "data", factor: 1024 ** 3, label: "GB" },
  gigabytes: { group: "data", factor: 1024 ** 3, label: "GB" },
  gigas: { group: "data", factor: 1024 ** 3, label: "GB" },
  mb: { group: "data", factor: 1024 ** 2, label: "MB" },
  megabytes: { group: "data", factor: 1024 ** 2, label: "MB" },
  megas: { group: "data", factor: 1024 ** 2, label: "MB" },
  kb: { group: "data", factor: 1024, label: "KB" },

  s: { group: "time", factor: 1, label: "segundos" },
  segundo: { group: "time", factor: 1, label: "segundos" },
  segundos: { group: "time", factor: 1, label: "segundos" },
  min: { group: "time", factor: 60, label: "minutos" },
  minuto: { group: "time", factor: 60, label: "minutos" },
  minutos: { group: "time", factor: 60, label: "minutos" },
  h: { group: "time", factor: 3600, label: "horas" },
  hora: { group: "time", factor: 3600, label: "horas" },
  horas: { group: "time", factor: 3600, label: "horas" },
  dia: { group: "time", factor: 86400, label: "días" },
  dias: { group: "time", factor: 86400, label: "días" },

  "km/h": { group: "speed", factor: 1 / 3.6, label: "km/h" },
  kmh: { group: "speed", factor: 1 / 3.6, label: "km/h" },
  mph: { group: "speed", factor: 0.44704, label: "mph" },
  "m/s": { group: "speed", factor: 1, label: "m/s" },

  c: { group: "temp", factor: 1, label: "°C" },
  celsius: { group: "temp", factor: 1, label: "°C" },
  centigrados: { group: "temp", factor: 1, label: "°C" },
  f: { group: "temp", factor: 2, label: "°F" },
  fahrenheit: { group: "temp", factor: 2, label: "°F" },
  k: { group: "temp", factor: 3, label: "K" },
  kelvin: { group: "temp", factor: 3, label: "K" },
};

function tryConvertUnits(norm: string): string | null {
  const match = norm.match(
    /(?:convierte|convertir|cuantos?\s+(?:son|es)?|pasa|pasar)\s+(-?\d+(?:[.,]\d+)?)\s*(?:grados\s+)?([a-z/]+)\s+(?:a|en)\s+(?:grados\s+)?([a-z/]+)/
  );
  if (!match) return null;

  const val = Number(match[1].replace(",", "."));
  const fromKey = match[2];
  const toKey = match[3];
  const fromUnit = UNIT_MAP[fromKey];
  const toUnit = UNIT_MAP[toKey];

  if (!Number.isFinite(val) || !fromUnit || !toUnit || fromUnit.group !== toUnit.group) {
    return null;
  }

  let converted: number;
  if (fromUnit.group === "temp") {
    let celsiusVal = val;
    if (fromUnit.factor === 2) celsiusVal = ((val - 32) * 5) / 9;
    else if (fromUnit.factor === 3) celsiusVal = val - 273.15;

    if (toUnit.factor === 1) converted = celsiusVal;
    else if (toUnit.factor === 2) converted = (celsiusVal * 9) / 5 + 32;
    else converted = celsiusVal + 273.15;
  } else {
    converted = (val * fromUnit.factor) / toUnit.factor;
  }

  const formatted = Number.isInteger(converted)
    ? String(converted)
    : converted.toFixed(4).replace(/\.?0+$/, "");
  return `Conversión completada sin conexión, señor: **${val} ${fromUnit.label}** equivalen exactamente a **${formatted} ${toUnit.label}**.`;
}

// ============================================================================
// 5. Real-Time Device Telemetry Without Internet
// ============================================================================

interface BatteryManagerLike {
  level: number;
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
}

async function gatherOfflineDeviceDiagnostics(context: {
  installedAppsCount: number;
  notesCount: number;
  activeTimersCount: number;
  wakeListening: boolean;
}): Promise<string> {
  const lines: string[] = [];

  try {
    const navWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
      deviceMemory?: number;
    };
    if (typeof navWithBattery.getBattery === "function") {
      const battery = await Promise.race([
        navWithBattery.getBattery(),
        new Promise<null>((r) => setTimeout(() => r(null), 600)),
      ]);
      if (battery) {
        const pct = Math.round(battery.level * 100);
        const state = battery.charging ? "cargando" : "descargándose";
        lines.push(`- **Batería:** ${pct}% (${state})`);
      }
    }
    if (typeof navWithBattery.deviceMemory === "number") {
      lines.push(`- **Memoria RAM estimada:** ${navWithBattery.deviceMemory} GB`);
    }
  } catch {
    // Ignore unsupported battery API
  }

  if (typeof navigator !== "undefined" && navigator.hardwareConcurrency) {
    lines.push(`- **Núcleos de CPU:** ${navigator.hardwareConcurrency}`);
  }

  try {
    if (navigator.storage && typeof navigator.storage.estimate === "function") {
      const est = await navigator.storage.estimate();
      if (est.quota) {
        const usedMb = ((est.usage || 0) / (1024 * 1024)).toFixed(1);
        const quotaMb = Math.round(est.quota / (1024 * 1024));
        lines.push(`- **Almacenamiento local:** ${usedMb} MB en uso de ${quotaMb} MB disponibles`);
      }
    }
  } catch {
    // Ignore storage estimate failure
  }

  if (typeof window !== "undefined") {
    lines.push(`- **Pantalla:** ${window.screen.width} × ${window.screen.height} px`);
  }

  lines.push(`- **Red:** Sin conexión a internet (Motor local autónomo activo)`);
  lines.push(
    `- **Escucha por voz («JARVIS»):** ${context.wakeListening ? "Activa" : "En espera"}`
  );
  lines.push(
    `- **Módulos locales:** ${context.installedAppsCount} apps registradas · ${context.notesCount} nota(s) · ${context.activeTimersCount} temporizador(es)`
  );

  return `Diagnóstico del dispositivo completado en modo local, señor:\n\n${lines.join("\n")}`;
}

// ============================================================================
// 6. Main Offline J.A.R.V.I.S. Brain Turn Resolver
// ============================================================================

const OFFLINE_JOKES = [
  "¿Por qué el servidor de Stark no necesitaba Wi-Fi? Porque ya tenía demasiada química interna, señor.",
  "Le pregunté a la batería qué opinaba del modo avión. Me respondió que al fin descansaba de tantas notificaciones, señor.",
  "Un optimista ve el vaso medio lleno; un pesimista medio vacío; J.A.R.V.I.S. ve un 50% de reserva energética lista para operar sin conexión, señor.",
];

export async function runOfflineJarvisTurn(params: {
  userText: string;
  hasAttachments?: boolean;
  quickContacts: QuickContact[];
  installedApps: InstalledAppRecord[];
  uninstalledAppIds: string[];
  conversations: Conversation[];
  virtualMemories?: VirtualMemoryItem[];
  sourceConversationId?: string;
  wakeListening: boolean;
  assistantName: string;
  alreadyLaunchedAppId?: string | null;
}): Promise<OfflineJarvisResult> {
  const {
    userText,
    hasAttachments,
    quickContacts,
    installedApps,
    uninstalledAppIds,
    conversations,
    virtualMemories = [],
    sourceConversationId,
    wakeListening,
    assistantName,
  } = params;

  const raw = userText.trim();
  const norm = normalizeText(raw);

  if (hasAttachments && !raw) {
    return {
      replyContent:
        "Señor, el análisis visual de imágenes requiere enlace a la nube. Sin conexión sigo disponible para abrir aplicaciones, gestionar su Memoria Virtual, tomar notas, poner temporizadores, calcular, analizar números telefónicos y ubicar sus coordenadas por satélite.",
    };
  }

  // 0. Direct Virtual Memory commands ("Recuerda que...", "Qué sabes de mí", "Olvida...")
  const directMemoryRes = handleDirectVirtualMemoryCommand(
    raw,
    virtualMemories,
    sourceConversationId
  );
  if (directMemoryRes.handled && directMemoryRes.replyContent) {
    return {
      replyContent: directMemoryRes.replyContent,
      spokenContent: directMemoryRes.spokenContent,
      updatedVirtualMemories: directMemoryRes.updatedMemories,
      openModal: directMemoryRes.openMemoryModal ? "memory" : undefined,
    };
  }

  // Passive background extraction offline so declarations ("Me llamo...", "Mi proyecto...") are learned automatically
  const passiveExtract = autoExtractLightweightMemoriesFromTurn(
    raw,
    virtualMemories,
    sourceConversationId
  );
  const workingMemories = passiveExtract.items;
  const maybeUpdatedMemories =
    passiveExtract.newlyAdded.length > 0 ? workingMemories : undefined;

  // A. Phone number deterministic OSINT tracking (works 100% offline!)
  const phoneIntent = extractPhoneTrackingIntent(raw);
  if (phoneIntent.kind === "track_number") {
    const report = analyzePhoneNumberDeterministically(
      phoneIntent.phoneCandidate,
      detectUserDefaultCountry()
    );
    if (report.isValid) {
      const replyContent = `Análisis telefónico completado sin conexión, señor:\n\n- **Número:** ${report.internationalFormat}\n- **País / Región:** ${report.countryName}${report.regionName ? ` (${report.regionName})` : ""}\n- **Tipo:** ${report.lineTypeLabel || report.lineTypeCode}\n- **Zona horaria:** ${report.timezone} (${report.localTimeFormatted})\n- **Coordenadas de referencia:** \`${report.latitude.toFixed(4)}, ${report.longitude.toFixed(4)}\``;
      return {
        replyContent,
        spokenContent: report.spokenSummary,
        phoneReport: report,
      };
    }
  }

  // B. Offline last-known GPS fallback if user asks about location quickly
  if (/\b(?:ultima ubicacion|donde estaba|coordenadas guardadas)\b/.test(norm)) {
    const cachedGps = loadLastKnownGpsReport();
    if (cachedGps) {
      return {
        replyContent: `Última ubicación GPS guardada localmente, señor: **${cachedGps.exactAddress}** (\`${cachedGps.latitude.toFixed(6)}, ${cachedGps.longitude.toFixed(6)}\`).`,
        phoneReport: cachedGps,
      };
    }
  }

  // C. Direct call / SMS / Contact saving offline
  const saveContactMatch = raw.match(
    /(?:guarda|agrega|anade|añade|registra)\s+(?:el\s+)?contacto\s+([a-zA-ZáéíóúñÁÉÍÓÚÑ\s]{2,32}?)\s+(\+?[0-9\s-]{7,18})$/i
  );
  if (saveContactMatch) {
    const contactName = saveContactMatch[1].trim();
    const phoneDigits = saveContactMatch[2].replace(/[^\d+]/g, "");
    const newContact: QuickContact = {
      id: `contact-${Date.now()}`,
      name: contactName,
      phone: phoneDigits,
    };
    return {
      replyContent: `Hecho, señor. Guardé el contacto **${contactName}** (${phoneDigits}) en su agenda local sin necesidad de internet.`,
      addedContact: newContact,
    };
  }

  if (/^(?:mis contactos|ver contactos|lista de contactos|que contactos tengo)/.test(norm)) {
    if (quickContacts.length === 0) {
      return {
        replyContent:
          "Su agenda rápida local está vacía, señor. Puede decirme: **«Guarda el contacto Carlos 5512345678»** o abrir la pestaña **Contactos** en Aplicaciones.",
        openModal: "apps",
      };
    }
    const list = quickContacts
      .slice(0, 20)
      .map((c) => `- **${c.name}**: ${c.phone}`)
      .join("\n");
    return {
      replyContent: `Estos son sus contactos locales disponibles sin conexión, señor:\n\n${list}`,
    };
  }

  // D. Instant Local App Launch / Phone Call / SMS (WhatsApp, Camera, Clock, Calculator, Settings, etc.)
  const knownInstalledIds = new Set(installedApps.map((a) => a.id));
  const localAppCmd = resolveInstantLocalCommand(raw, quickContacts, knownInstalledIds);
  if (localAppCmd) {
    if (
      localAppCmd.actionType !== "install_app" &&
      localAppCmd.actionType !== "uninstall_app" &&
      uninstalledAppIds.includes(localAppCmd.appId)
    ) {
      return {
        replyContent: `Señor, **${localAppCmd.appName}** figura como desinstalada en su lista. Puede abrir **Aplicaciones** para volver a vincularla o instalarla cuando recupere conexión.`,
        openModal: "apps",
      };
    }

    const actionPhrase =
      localAppCmd.actionType === "make_call"
        ? `Iniciando llamada a ${localAppCmd.recipient || localAppCmd.phone || "su contacto"}`
        : localAppCmd.actionType === "send_sms"
          ? `Preparando mensaje SMS para ${localAppCmd.recipient || localAppCmd.phone || "su destinatario"}`
          : localAppCmd.actionType === "install_app"
            ? `Preparando instalación de **${localAppCmd.appName}**`
            : localAppCmd.actionType === "uninstall_app"
              ? `Preparando desinstalación de **${localAppCmd.appName}**`
              : `Abriendo **${localAppCmd.appName}** en modo local`;

    return {
      replyContent: `Enseguida, señor. ${actionPhrase}.`,
      appAction: localAppCmd,
    };
  }

  // Common offline system utilities shortcut (camera / clock / settings / gallery / calculator)
  if (/\b(?:abre|abrir|entra a|pon)\s+(?:la\s+|el\s+)?(?:camara|cámara)\b/.test(norm)) {
    return {
      replyContent: "Abriendo acceso rápido del sistema en este dispositivo, señor.",
      appAction: {
        actionType: "open",
        appId: "photos",
        appName: "Galería / Fotos",
        query: "cámara",
      },
    };
  }
  if (/\b(?:mis aplicaciones|panel de aplicaciones|lista de apps|abrir apps)\b/.test(norm)) {
    return {
      replyContent: "He abierto su panel de aplicaciones locales, señor.",
      openModal: "apps",
    };
  }

  // E. Timers & Alarms
  if (
    /\b(?:cancela|cancelar|deten|detener|borra|elimina)\b.*\b(?:temporizador|temporizadores|alarma|alarmas|cronometro)\b/.test(
      norm
    )
  ) {
    const active = loadOfflineTimers();
    persistOfflineTimers([]);
    ensureTimerTicker();
    return {
      replyContent:
        active.length > 0
          ? `Listo, señor. He cancelado ${active.length} temporizador(es) activo(s).`
          : "No había temporizadores activos en este momento, señor.",
    };
  }

  if (
    /\b(?:cuanto falta|tiempo restante|estado del temporizador|mis temporizadores|que alarmas)\b/.test(
      norm
    )
  ) {
    const active = loadOfflineTimers();
    if (active.length === 0) {
      return {
        replyContent:
          "No tiene temporizadores activos en este momento, señor. Puede decirme: **«Pon un temporizador de 5 minutos»**.",
      };
    }
    const now = Date.now();
    const list = active
      .map(
        (t, idx) =>
          `${idx + 1}. **${t.label}** — faltan **${formatRemainingDuration(t.endsAt - now)}**`
      )
      .join("\n");
    return {
      replyContent: `Temporizadores activos, señor:\n\n${list}`,
    };
  }

  const timerMatch = norm.match(
    /(?:temporizador|alarma|cronometro|avisame|despiertame|cuenta regresiva)\s+(?:de|en|para)?\s*(\d+(?:[.,]\d+)?)\s*(horas?|hrs?|h|minutos?|mins?|m|segundos?|segs?|s)\b/
  );
  if (timerMatch) {
    const qty = Number(timerMatch[1].replace(",", "."));
    const unit = timerMatch[2];
    if (Number.isFinite(qty) && qty > 0) {
      const mult = unit.startsWith("h")
        ? 3_600_000
        : unit.startsWith("m")
          ? 60_000
          : 1_000;
      const ms = Math.round(qty * mult);
      const label = `${qty} ${unit.startsWith("h") ? "hora(s)" : unit.startsWith("m") ? "minuto(s)" : "segundo(s)"}`;
      const created = scheduleOfflineTimer(ms, label);
      const finishTime = new Date(created.endsAt).toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      return {
        replyContent: `Temporizador programado sin conexión, señor: **${label}**. Le avisaré con señal acústica y por voz a las **${finishTime}**.`,
      };
    }
  }

  // F. Offline Notes
  if (
    /\b(?:borra|elimina|limpia)\s+(?:todas\s+)?(?:las|mis)\s+notas\b/.test(norm)
  ) {
    saveOfflineNotes([]);
    return {
      replyContent: "Hecho, señor. He vaciado todas sus notas locales.",
    };
  }

  if (
    /\b(?:lee|muestra|ver|dime|cuales son|que)\b.*\b(?:notas|apuntes|recordatorios)\b/.test(
      norm
    ) ||
    norm === "notas" ||
    norm === "mis notas"
  ) {
    const notes = loadOfflineNotes();
    if (notes.length === 0) {
      return {
        replyContent:
          "No tiene notas guardadas todavía, señor. Puede decirme: **«Anota que mañana tengo reunión a las nueve»**.",
      };
    }
    const summary = notes
      .map(
        (n, i) =>
          `${i + 1}. ${n.text} *(${new Date(n.createdAt).toLocaleDateString("es-ES")})*`
      )
      .join("\n");
    return {
      replyContent: `Aquí tiene sus notas guardadas localmente, señor:\n\n${summary}`,
    };
  }

  const noteCaptureMatch = raw.match(
    /^(?:anota(?:\s+que)?|apunta(?:\s+que)?|guarda(?:\s+una)?\s+nota(?:\s+que)?|recu[eé]rdame(?:\s+que)?|nueva\s+nota)\s*[:,-]?\s*(.+)$/i
  );
  if (noteCaptureMatch && noteCaptureMatch[1].trim().length >= 2) {
    const text = noteCaptureMatch[1].trim();
    const notes = loadOfflineNotes();
    const item: OfflineNoteItem = {
      id: `note-${Date.now()}`,
      text,
      createdAt: Date.now(),
    };
    saveOfflineNotes([item, ...notes]);
    return {
      replyContent: `Anotado en memoria local, señor: **«${text}»**. Puede consultarlo sin internet cuando guste diciendo **«Lee mis notas»**.`,
    };
  }

  // G. Date & Exact Time
  if (
    /\b(?:que hora es|dime la hora|hora actual|que dia es|que fecha es|fecha de hoy|que dia estamos)\b/.test(
      norm
    )
  ) {
    const now = new Date();
    const timeStr = now.toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const dateStr = now.toLocaleDateString("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return {
      replyContent: `Son las **${timeStr}**, señor. Hoy es **${dateStr}**.`,
    };
  }

  // H. System & Battery Diagnostics
  if (
    /\b(?:bateria|estado del sistema|diagnostico del telefono|diagnostico del sistema|estado del dispositivo|cuanta memoria|almacenamiento|cuanta ram|como esta el sistema)\b/.test(
      norm
    )
  ) {
    const diagText = await gatherOfflineDeviceDiagnostics({
      installedAppsCount: installedApps.length,
      notesCount: loadOfflineNotes().length,
      activeTimersCount: loadOfflineTimers().length,
      wakeListening,
    });
    return { replyContent: diagText };
  }

  // I. Unit Converter & Math Calculator
  const unitConversion = tryConvertUnits(norm);
  if (unitConversion) {
    return { replyContent: unitConversion };
  }

  const mathCandidate = raw
    .replace(
      /^(?:calcula|cu[aá]nto\s+es|resuelve|dime\s+cu[aá]nto\s+es|operaci[oó]n)\s*/i,
      ""
    )
    .replace(/\?+$/, "")
    .trim();
  if (
    /[0-9]/.test(mathCandidate) &&
    (/[+\-*/^%()]/.test(mathCandidate) ||
      /\b(?:mas|menos|por|entre|dividido|raiz|por ciento)\b/i.test(mathCandidate))
  ) {
    const calcResult = evaluateSafeArithmeticExpression(mathCandidate);
    if (calcResult !== null) {
      const formatted = Number.isInteger(calcResult)
        ? calcResult.toLocaleString("es-ES")
        : Number(calcResult.toFixed(6)).toString();
      return {
        replyContent: `El resultado es **${formatted}**, señor.`,
      };
    }
  }

  // J. Offline Utilities: Coin, Dice, Password, Random Number
  if (/\b(?:lanza(?:r)? una moneda|cara o cruz|cara o sello|aguila o sol)\b/.test(norm)) {
    const side = Math.random() < 0.5 ? "Cara" : "Cruz";
    return {
      replyContent: `Moneda lanzada, señor: ha salido **${side}**.`,
    };
  }
  if (/\b(?:tira|lanza)\s+(?:un\s+)?dado\b/.test(norm)) {
    const roll = Math.floor(Math.random() * 6) + 1;
    return {
      replyContent: `Dado lanzado, señor: resultado **${roll}**.`,
    };
  }
  if (/\b(?:genera|crea|dame)\s+(?:una\s+)?contrasena\b/.test(norm)) {
    const chars =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
    let pw = "";
    const arr = new Uint32Array(14);
    crypto.getRandomValues(arr);
    for (let i = 0; i < arr.length; i++) {
      pw += chars[arr[i] % chars.length];
    }
    return {
      replyContent: `Contraseña segura generada localmente sin enviar datos a la red, señor:\n\n\`${pw}\``,
      spokenContent:
        "Contraseña segura de catorce caracteres generada localmente en pantalla, señor.",
    };
  }

  // K. Search Saved Virtual Memory & Local Conversation Episodes
  const searchHistoryMatch = norm.match(
    /(?:busca|recuerda|que hablamos|que dijimos|que sabes)\s+(?:en\s+(?:el\s+|mi\s+|tu\s+)?(?:historial|memoria)\s+)?(?:sobre|de|acerca de)\s+(.+)/
  );
  if (searchHistoryMatch) {
    const query = searchHistoryMatch[1].trim();
    const hits: string[] = [];

    const matchedMemories = retrieveRelevantVirtualMemory(
      workingMemories,
      query,
      5
    ).filter((m) => normalizeText(m.content).includes(normalizeText(query)) || m.tags.some((t) => normalizeText(query).includes(t)));

    for (const mem of matchedMemories) {
      hits.push(`- **[Memoria Virtual · ${mem.category}]**: ${mem.content}`);
    }

    const episodes = retrieveCrossConversationEpisodes(
      conversations,
      sourceConversationId || null,
      query,
      4
    );
    for (const ep of episodes) {
      hits.push(`- **${ep.title}** *(${ep.dateLabel})*: «${ep.snippet}...»`);
    }

    if (hits.length === 0) {
      for (const conv of conversations) {
        for (const msg of conv.messages) {
          if (normalizeText(msg.content).includes(query)) {
            const snippet = msg.content.replace(/\s+/g, " ").slice(0, 140);
            hits.push(`- **${conv.title}**: «${snippet}...»`);
            if (hits.length >= 4) break;
          }
        }
        if (hits.length >= 4) break;
      }
    }

    if (hits.length > 0) {
      return {
        replyContent: `Encontré esto en mi Memoria Virtual e historial local sobre **«${query}»**, señor:\n\n${hits.join("\n")}`,
        updatedVirtualMemories: maybeUpdatedMemories,
      };
    }
    return {
      replyContent: `No encontré menciones a **«${query}»** en mi Memoria Virtual ni en sus conversaciones guardadas en este dispositivo, señor.`,
      updatedVirtualMemories: maybeUpdatedMemories,
    };
  }

  // L. Conversational J.A.R.V.I.S. Persona Offline Responses
  if (
    /^(?:hola|buenos dias|buenas tardes|buenas noches|hey|oye|saludos|que tal|estas ahi|me escuchas|jarvis)\b/.test(
      norm
    ) &&
    norm.length < 48
  ) {
    return {
      replyContent: `A su servicio, señor. Aunque no tenemos conexión a internet, mis módulos locales y Memoria Virtual (${workingMemories.length} registros) están 100% operativos: puedo abrir sus aplicaciones, llamar o enviar SMS, programar temporizadores, guardar notas, revisar batería/GPS y realizar cálculos. ¿En qué procedemos?`,
      updatedVirtualMemories: maybeUpdatedMemories,
    };
  }

  if (/\b(?:gracias|muchas gracias|excelente|perfecto|muy bien)\b/.test(norm) && norm.length < 40) {
    return {
      replyContent: "Siempre a su disposición, señor.",
      updatedVirtualMemories: maybeUpdatedMemories,
    };
  }

  if (/\b(?:chiste|hazme reir|algo gracioso)\b/.test(norm)) {
    const joke = OFFLINE_JOKES[Math.floor(Math.random() * OFFLINE_JOKES.length)];
    return { replyContent: joke, updatedVirtualMemories: maybeUpdatedMemories };
  }

  if (
    /\b(?:que puedes hacer|ayuda|comandos|sin internet|modo offline|quien eres)\b/.test(
      norm
    )
  ) {
    return {
      replyContent:
        `Soy **${assistantName}**, operando en **modo autónomo sin conexión a internet**. Incluso desconectado puedo:\n\n` +
        `- **Memoria Virtual:** «Recuerda que...», «Qué recuerdas de mí», «Olvida...»\n` +
        `- **Abrir apps y llamadas:** «Abre WhatsApp», «Entra a YouTube», «Llama a Mamá», «Haz un diagnóstico de mis apps»\n` +
        `- **Temporizadores y alarmas:** «Pon un temporizador de 5 minutos»\n` +
        `- **Notas locales:** «Anota que...» y «Lee mis notas»\n` +
        `- **GPS y teléfonos:** «Dame mi ubicación exacta» o «Rastrea el número +52...»\n` +
        `- **Cálculos y conversiones:** «Cuánto es 18% de 2400», «Convierte 10 km a millas»\n` +
        `- **Estado del sistema:** «Cuánta batería tengo» o «Qué hora es»`,
      updatedVirtualMemories: maybeUpdatedMemories,
    };
  }

  // M. Honest Graceful Offline Reply for Cloud-Only Requests
  if (maybeUpdatedMemories) {
    return {
      replyContent: `Anotado en mi **Memoria Virtual**, señor (${passiveExtract.newlyAdded.map((n) => `«${n.content}»`).join(", ")}). Si necesita además una búsqueda abierta en la web en vivo, la ejecutaré en cuanto vuelva la señal.`,
      updatedVirtualMemories: maybeUpdatedMemories,
    };
  }

  return {
    replyContent:
      `Señor, esta consulta requiere conexión a internet para consultar la nube o la web en vivo. Mientras regresa la señal, sigo ejecutando tareas locales al instante: Memoria Virtual, abrir aplicaciones, llamadas/SMS, temporizadores, notas, ubicación GPS satelital, análisis de números, cálculos y diagnósticos del dispositivo.`,
    spokenContent:
      "Señor, esa consulta en particular requiere conexión a internet. Mientras tanto puedo usar su memoria virtual, abrir aplicaciones, poner temporizadores, guardar notas o revisar sus sensores locales.",
  };
}

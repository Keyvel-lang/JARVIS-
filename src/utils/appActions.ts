import {
  type AppActionCategory,
  type AppActionInput,
  type AppDiagnosticEntry,
  type AppDiagnosticReport,
  type ExecutedAppAction,
  type InstalledAppRecord,
  type QuickContact,
} from "../types";
import {
  detectDevicePlatform,
  launchNativeOsUri,
  NATIVE_APP_SPECS,
  resolveNativeInstalledLaunchUri,
  resolveNativeOsUninstallUri,
  resolveNativeStoreInstallUri,
  tryParseInstantAppCommand,
} from "./nativeAppLauncher";
import {
  loadAndroidBridgeConfig,
  showBackgroundLaunchNotification,
  triggerZeroTapAndroidBackgroundBridge,
} from "./backgroundAppBridge";
import {
  CANONICAL_APP_ALIASES,
  matchAppNameWithFuzzySuggestions,
} from "./appFuzzyMatcher";

export const QUICK_CONTACTS_STORAGE_KEY = "jarvis_quick_contacts_v1";
export const AUTO_EXECUTE_APPS_STORAGE_KEY = "jarvis_auto_execute_apps_v1";
export const INSTALLED_APPS_STORAGE_KEY = "jarvis_installed_apps_v2";
export const UNINSTALLED_APP_IDS_STORAGE_KEY = "jarvis_uninstalled_app_ids_v2";
export const COMMAND_HISTORY_STORAGE_KEY = "jarvis_command_history_v1";

export interface CatalogAppItem {
  id: string;
  name: string;
  category: AppActionCategory;
  capabilities: string;
  samplePrompt: string;
  preinstalled?: boolean;
  version?: string;
  sizeMb?: number;
}

export const CATEGORY_LABELS: Record<AppActionCategory, string> = {
  messaging: "Mensajería y llamadas",
  productivity: "Correo, agenda y oficina",
  media: "Música y entretenimiento",
  navigation: "Mapas y transporte",
  social: "Redes y comunidades",
  shopping: "Compras y finanzas",
  system: "Sistema y herramientas",
};

export const SUPPORTED_APPS_CATALOG: CatalogAppItem[] = [
  // Messaging & Calls
  {
    id: "whatsapp",
    name: "WhatsApp",
    category: "messaging",
    capabilities: "Entrar directamente a tu app WhatsApp instalada o abrir un chat",
    samplePrompt: "Abre WhatsApp",
  },
  {
    id: "telegram",
    name: "Telegram",
    category: "messaging",
    capabilities: "Abrir directamente la app Telegram instalada en tu dispositivo",
    samplePrompt: "Entra a Telegram",
  },
  {
    id: "messenger",
    name: "Messenger",
    category: "messaging",
    capabilities: "Entrar directamente a la app Messenger instalada",
    samplePrompt: "Abre Messenger",
  },
  {
    id: "sms",
    name: "Mensajes SMS",
    category: "messaging",
    capabilities: "Abrir la aplicación nativa de Mensajes SMS del dispositivo",
    samplePrompt: "Abre Mensajes SMS",
  },
  {
    id: "phone",
    name: "Teléfono",
    category: "messaging",
    capabilities: "Abrir el marcador telefónico nativo o iniciar una llamada",
    samplePrompt: "Abre el Teléfono",
  },
  {
    id: "discord",
    name: "Discord",
    category: "messaging",
    capabilities: "Entrar directamente a la aplicación Discord instalada",
    samplePrompt: "Abre Discord",
  },
  {
    id: "slack",
    name: "Slack",
    category: "messaging",
    capabilities: "Abrir directamente tu aplicación Slack instalada",
    samplePrompt: "Entra a Slack",
  },

  // Media & Entertainment
  {
    id: "youtube",
    name: "YouTube",
    category: "media",
    capabilities: "Entrar directamente a tu app YouTube instalada o reproducir contenido",
    samplePrompt: "Entra a YouTube",
  },
  {
    id: "spotify",
    name: "Spotify",
    category: "media",
    capabilities: "Abrir directamente tu app Spotify instalada o reproducir música",
    samplePrompt: "Abre Spotify",
  },
  {
    id: "youtube_music",
    name: "YouTube Music",
    category: "media",
    capabilities: "Entrar directamente a la app YouTube Music instalada",
    samplePrompt: "Abre YouTube Music",
  },
  {
    id: "netflix",
    name: "Netflix",
    category: "media",
    capabilities: "Abrir directamente tu app Netflix instalada en el dispositivo",
    samplePrompt: "Abre Netflix",
  },
  {
    id: "disney_plus",
    name: "Disney+",
    category: "media",
    capabilities: "Entrar directamente a tu app Disney+ instalada",
    samplePrompt: "Abre Disney+",
  },
  {
    id: "prime_video",
    name: "Prime Video",
    category: "media",
    capabilities: "Abrir directamente tu app Prime Video instalada",
    samplePrompt: "Abre Prime Video",
  },
  {
    id: "twitch",
    name: "Twitch",
    category: "media",
    capabilities: "Entrar directamente a la app Twitch instalada",
    samplePrompt: "Abre Twitch",
  },

  // Social
  {
    id: "tiktok",
    name: "TikTok",
    category: "social",
    capabilities: "Entrar directamente a tu aplicación TikTok instalada",
    samplePrompt: "Abre TikTok",
  },
  {
    id: "instagram",
    name: "Instagram",
    category: "social",
    capabilities: "Entrar directamente a tu aplicación Instagram instalada",
    samplePrompt: "Abre Instagram",
  },
  {
    id: "facebook",
    name: "Facebook",
    category: "social",
    capabilities: "Entrar directamente a tu aplicación Facebook instalada",
    samplePrompt: "Abre Facebook",
  },
  {
    id: "x_twitter",
    name: "X (Twitter)",
    category: "social",
    capabilities: "Abrir directamente tu aplicación X instalada",
    samplePrompt: "Abre X",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    category: "social",
    capabilities: "Entrar directamente a tu app LinkedIn instalada",
    samplePrompt: "Abre LinkedIn",
  },
  {
    id: "github",
    name: "GitHub",
    category: "social",
    capabilities: "Abrir directamente tu aplicación GitHub instalada",
    samplePrompt: "Abre GitHub",
  },

  // Navigation & Mobility
  {
    id: "google_maps",
    name: "Google Maps",
    category: "navigation",
    capabilities: "Entrar directamente a tu app Google Maps instalada o trazar ruta",
    samplePrompt: "Abre Google Maps",
  },
  {
    id: "waze",
    name: "Waze",
    category: "navigation",
    capabilities: "Abrir directamente tu aplicación Waze instalada",
    samplePrompt: "Abre Waze",
  },
  {
    id: "uber",
    name: "Uber",
    category: "navigation",
    capabilities: "Entrar directamente a tu aplicación Uber instalada",
    samplePrompt: "Abre Uber",
  },

  // Productivity
  {
    id: "gmail",
    name: "Gmail",
    category: "productivity",
    capabilities: "Entrar directamente a tu app Gmail instalada o redactar correo",
    samplePrompt: "Abre Gmail",
  },
  {
    id: "outlook",
    name: "Outlook",
    category: "productivity",
    capabilities: "Entrar directamente a tu app Microsoft Outlook instalada",
    samplePrompt: "Abre Outlook",
  },
  {
    id: "google_calendar",
    name: "Google Calendar",
    category: "productivity",
    capabilities: "Abrir directamente tu app de Calendario instalada o agendar evento",
    samplePrompt: "Abre el Calendario",
  },
  {
    id: "google_meet",
    name: "Google Meet",
    category: "productivity",
    capabilities: "Entrar directamente a tu aplicación Google Meet instalada",
    samplePrompt: "Abre Google Meet",
  },
  {
    id: "zoom",
    name: "Zoom",
    category: "productivity",
    capabilities: "Abrir directamente tu aplicación Zoom instalada",
    samplePrompt: "Abre Zoom",
  },
  {
    id: "google_drive",
    name: "Google Drive",
    category: "productivity",
    capabilities: "Entrar directamente a tu app Google Drive instalada",
    samplePrompt: "Abre Google Drive",
  },
  {
    id: "google_docs",
    name: "Google Docs",
    category: "productivity",
    capabilities: "Abrir directamente tu app Google Docs instalada",
    samplePrompt: "Abre Google Docs",
  },
  {
    id: "google_sheets",
    name: "Google Sheets",
    category: "productivity",
    capabilities: "Abrir directamente tu app Google Sheets instalada",
    samplePrompt: "Abre Google Sheets",
  },
  {
    id: "google_keep",
    name: "Google Keep / Notas",
    category: "productivity",
    capabilities: "Entrar directamente a tu aplicación de Notas instalada",
    samplePrompt: "Abre Google Keep",
  },
  {
    id: "notion",
    name: "Notion",
    category: "productivity",
    capabilities: "Entrar directamente a tu aplicación Notion instalada",
    samplePrompt: "Abre Notion",
  },
  {
    id: "canva",
    name: "Canva",
    category: "productivity",
    capabilities: "Abrir directamente tu aplicación Canva instalada",
    samplePrompt: "Abre Canva",
  },
  {
    id: "capcut",
    name: "CapCut",
    category: "media",
    capabilities: "Entrar directamente a tu aplicación CapCut instalada",
    samplePrompt: "Abre CapCut",
  },

  // Shopping
  {
    id: "mercadolibre",
    name: "Mercado Libre",
    category: "shopping",
    capabilities: "Entrar directamente a tu app Mercado Libre instalada",
    samplePrompt: "Abre Mercado Libre",
  },
  {
    id: "amazon",
    name: "Amazon",
    category: "shopping",
    capabilities: "Entrar directamente a tu aplicación Amazon instalada",
    samplePrompt: "Abre Amazon",
  },
  {
    id: "google_translate",
    name: "Traductor",
    category: "shopping",
    capabilities: "Abrir directamente la app Traductor instalada en tu dispositivo",
    samplePrompt: "Abre el Traductor",
  },

  // System Apps
  {
    id: "calculator",
    name: "Calculadora",
    category: "system",
    capabilities: "Abrir la Calculadora nativa instalada en tu dispositivo",
    samplePrompt: "Abre la Calculadora",
  },
  {
    id: "clock",
    name: "Reloj y Alarma",
    category: "system",
    capabilities: "Abrir la app nativa de Reloj y Alarmas de tu dispositivo",
    samplePrompt: "Abre el Reloj",
  },
  {
    id: "camera",
    name: "Cámara",
    category: "system",
    capabilities: "Abrir la Cámara nativa instalada en tu dispositivo",
    samplePrompt: "Abre la Cámara",
  },
  {
    id: "photos",
    name: "Galería / Fotos",
    category: "system",
    capabilities: "Abrir la Galería o Google Fotos instalada en tu dispositivo",
    samplePrompt: "Abre la Galería",
  },
  {
    id: "settings",
    name: "Ajustes del dispositivo",
    category: "system",
    capabilities: "Entrar directamente a Configuración / Ajustes del sistema",
    samplePrompt: "Abre Ajustes",
  },
  {
    id: "play_store",
    name: "Tienda de Aplicaciones",
    category: "system",
    capabilities: "Abrir directamente Google Play Store / App Store / Microsoft Store",
    samplePrompt: "Abre Play Store",
  },
];

function normalizeLookup(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function loadQuickContacts(): QuickContact[] {
  try {
    const raw = localStorage.getItem(QUICK_CONTACTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QuickContact[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQuickContacts(contacts: QuickContact[]): void {
  try {
    localStorage.setItem(QUICK_CONTACTS_STORAGE_KEY, JSON.stringify(contacts));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAutoExecutePreference(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_EXECUTE_APPS_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "true";
  } catch {
    return true;
  }
}

export function saveAutoExecutePreference(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_EXECUTE_APPS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage quota errors
  }
}

function computeDeterministicSizeMb(appId: string): number {
  let hash = 0;
  for (let i = 0; i < appId.length; i++) {
    hash = (hash * 31 + appId.charCodeAt(i)) % 997;
  }
  return Math.round((12 + (hash % 480) / 10) * 10) / 10;
}

export function normalizeAppId(rawId: string, rawName?: string): string {
  const key = normalizeLookup(rawId || rawName || "")
    .replace(/[\s.-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");

  return CANONICAL_APP_ALIASES[key] || key || "play_store";
}

export function normalizeAppIdentifier(rawId: string, rawName?: string): string {
  return normalizeAppId(rawId, rawName);
}

export function resolveCatalogOrCustomApp(
  rawAppId: string,
  rawAppName?: string,
  customUrl?: string,
  dynamicAndroidPackage?: string,
  dynamicCustomSchemeUri?: string
): InstalledAppRecord {
  const normalizedId = normalizeAppId(rawAppId, rawAppName);
  const catalogMatch = SUPPORTED_APPS_CATALOG.find((a) => a.id === normalizedId);
  const nativeSpec = NATIVE_APP_SPECS[normalizedId];

  if (catalogMatch) {
    return {
      id: catalogMatch.id,
      name: catalogMatch.name,
      category: catalogMatch.category,
      capabilities: catalogMatch.capabilities,
      samplePrompt: catalogMatch.samplePrompt,
      version: catalogMatch.version || "4.0",
      sizeMb: catalogMatch.sizeMb || computeDeterministicSizeMb(catalogMatch.id),
      installedAt: Date.now(),
      customUrl,
      androidPackage: dynamicAndroidPackage || nativeSpec?.androidPackage,
      customSchemeUri: dynamicCustomSchemeUri,
    };
  }

  if (nativeSpec) {
    return {
      id: nativeSpec.id,
      name: nativeSpec.name,
      category: "system",
      capabilities: `Abrir directamente la aplicación instalada ${nativeSpec.name}`,
      samplePrompt: `Abre ${nativeSpec.name}`,
      version: "4.0",
      sizeMb: computeDeterministicSizeMb(nativeSpec.id),
      installedAt: Date.now(),
      customUrl,
      androidPackage: dynamicAndroidPackage || nativeSpec.androidPackage,
      customSchemeUri: dynamicCustomSchemeUri,
    };
  }

  const cleanName =
    (rawAppName || rawAppId || "Aplicación")
      .trim()
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase()) || "Aplicación";
  const slugId =
    normalizeLookup(rawAppName || rawAppId)
      .replace(/[\s.-]+/g, "_")
      .replace(/[^a-z0-9_]/g, "") || `app_${Date.now()}`;

  return {
    id: slugId,
    name: cleanName,
    category: "system",
    capabilities: `Abrir directamente la aplicación instalada ${cleanName}`,
    samplePrompt: `Abre ${cleanName}`,
    version: "1.0",
    sizeMb: computeDeterministicSizeMb(slugId),
    installedAt: Date.now(),
    customUrl,
    androidPackage: dynamicAndroidPackage,
    customSchemeUri: dynamicCustomSchemeUri,
  };
}

export function buildDefaultInstalledApps(): InstalledAppRecord[] {
  return SUPPORTED_APPS_CATALOG.filter((item) => item.preinstalled !== false).map(
    (item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      capabilities: item.capabilities,
      samplePrompt: item.samplePrompt,
      version: item.version || "4.0",
      sizeMb: item.sizeMb || computeDeterministicSizeMb(item.id),
      installedAt: 1735689600000,
    })
  );
}

export function loadInstalledApps(): InstalledAppRecord[] {
  try {
    const raw = localStorage.getItem(INSTALLED_APPS_STORAGE_KEY);
    if (!raw) return buildDefaultInstalledApps();
    const parsed = JSON.parse(raw) as InstalledAppRecord[];
    return Array.isArray(parsed) && parsed.length > 0
      ? parsed
      : buildDefaultInstalledApps();
  } catch {
    return buildDefaultInstalledApps();
  }
}

export function saveInstalledApps(apps: InstalledAppRecord[]): void {
  try {
    localStorage.setItem(INSTALLED_APPS_STORAGE_KEY, JSON.stringify(apps));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadUninstalledAppIds(): string[] {
  try {
    const raw = localStorage.getItem(UNINSTALLED_APP_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUninstalledAppIds(ids: string[]): void {
  try {
    localStorage.setItem(UNINSTALLED_APP_IDS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCommandHistory(): ExecutedAppAction[] {
  try {
    const raw = localStorage.getItem(COMMAND_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ExecutedAppAction[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCommandHistory(items: ExecutedAppAction[]): void {
  try {
    localStorage.setItem(
      COMMAND_HISTORY_STORAGE_KEY,
      JSON.stringify(items.slice(0, 40))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function findMatchingContact(
  query: string | undefined,
  contacts: QuickContact[]
): QuickContact | undefined {
  if (!query || contacts.length === 0) return undefined;
  const target = normalizeLookup(query);
  if (!target) return undefined;

  return (
    contacts.find(
      (c) =>
        normalizeLookup(c.name) === target ||
        (c.alias && normalizeLookup(c.alias) === target)
    ) ||
    contacts.find(
      (c) =>
        normalizeLookup(c.name).includes(target) ||
        target.includes(normalizeLookup(c.name)) ||
        (c.alias &&
          (normalizeLookup(c.alias).includes(target) ||
            target.includes(normalizeLookup(c.alias))))
    )
  );
}

function sanitizeWhatsAppDigits(rawPhone?: string): string {
  if (!rawPhone) return "";
  return rawPhone.replace(/[^\d]/g, "");
}

function sanitizeTelPhone(rawPhone?: string): string {
  if (!rawPhone) return "";
  return rawPhone.replace(/[^\d+*#]/g, "");
}

function toGoogleCalendarStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function buildCalendarDatesAndIcs(input: AppActionInput): {
  datesParam: string;
  humanRange: string;
  icsContent: string;
} {
  let start = input.eventStartIso ? new Date(input.eventStartIso) : new Date();
  if (Number.isNaN(start.getTime())) {
    start = new Date(Date.now() + 60 * 60 * 1000);
    start.setMinutes(0, 0, 0);
  }
  let end = input.eventEndIso
    ? new Date(input.eventEndIso)
    : new Date(start.getTime() + 60 * 60 * 1000);
  if (Number.isNaN(end.getTime()) || end <= start) {
    end = new Date(start.getTime() + 60 * 60 * 1000);
  }

  const startStamp = toGoogleCalendarStamp(start);
  const endStamp = toGoogleCalendarStamp(end);
  const title = input.subject || input.query || "Evento programado con JARVIS";
  const details = input.message || "";
  const location = input.location || input.destination || "";

  const humanRange = `${start.toLocaleString("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
  })} – ${end.toLocaleTimeString("es-ES", { timeStyle: "short" })}`;

  const escapeIcs = (str: string) =>
    str.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, "\\$&");

  const icsLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//JARVIS AI//ES",
    "BEGIN:VEVENT",
    `UID:jarvis-${Date.now()}@jarvis.local`,
    `DTSTAMP:${toGoogleCalendarStamp(new Date())}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${escapeIcs(title)}`,
    details ? `DESCRIPTION:${escapeIcs(details)}` : "",
    location ? `LOCATION:${escapeIcs(location)}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);

  return {
    datesParam: `${startStamp}/${endStamp}`,
    humanRange,
    icsContent: icsLines.join("\r\n"),
  };
}

export function resolveInstantLocalCommand(
  rawText: string,
  contacts: QuickContact[],
  extraKnownAppIds?: Set<string>
): AppActionInput | null {
  return tryParseInstantAppCommand(
    rawText,
    contacts,
    normalizeAppId,
    extraKnownAppIds
  );
}

export function buildExecutedAppAction(
  input: AppActionInput,
  contacts: QuickContact[]
): ExecutedAppAction {
  const core = buildCoreExecutedAppAction(input, contacts);
  return {
    ...core,
    rawInput: input,
    executedAt: Date.now(),
  };
}

function buildCoreExecutedAppAction(
  input: AppActionInput,
  contacts: QuickContact[]
): ExecutedAppAction {
  const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const rawActionType = (input.actionType || "open").toLowerCase().trim();
  const appId = normalizeAppId(
    input.appId,
    input.appName || input.query || input.recipient
  );

  // 1. INSTALL APPLICATION ON DEVICE (Opens native Play Store / App Store / Microsoft Store directly)
  if (rawActionType === "install_app" || rawActionType === "install") {
    const resolvedMeta = resolveCatalogOrCustomApp(
      input.appId || input.appName || input.query || "",
      input.appName || input.query,
      input.url,
      input.androidPackage,
      input.customSchemeUri
    );
    const { storeUri, storeName } = resolveNativeStoreInstallUri(
      resolvedMeta.id,
      resolvedMeta.name,
      resolvedMeta.androidPackage
    );
    return {
      id,
      appId: resolvedMeta.id,
      appName: resolvedMeta.name,
      category: resolvedMeta.category,
      actionType: "install_app",
      summary:
        input.summary ||
        `Abriendo ${storeName} para instalar «${resolvedMeta.name}» en el dispositivo`,
      primaryLabel: `Instalar en ${storeName}`,
      nativeLaunchUri: storeUri,
      androidPackage: resolvedMeta.androidPackage,
      installStatus: "installed",
      metadataPairs: [
        { label: "Tienda nativa", value: storeName },
        { label: "Aplicación", value: resolvedMeta.name },
      ],
    };
  }

  // 2. UNINSTALL APPLICATION ON DEVICE (Opens native OS App Info / Play Store Uninstall screen directly)
  if (
    rawActionType === "uninstall_app" ||
    rawActionType === "uninstall" ||
    rawActionType === "remove_app"
  ) {
    const resolvedMeta = resolveCatalogOrCustomApp(
      input.appId || input.appName || input.query || "",
      input.appName || input.query,
      input.url,
      input.androidPackage,
      input.customSchemeUri
    );
    const { uninstallUri, secondarySettingsUri, osHint } =
      resolveNativeOsUninstallUri(
        resolvedMeta.id,
        resolvedMeta.name,
        resolvedMeta.androidPackage
      );

    return {
      id,
      appId: resolvedMeta.id,
      appName: resolvedMeta.name,
      category: resolvedMeta.category,
      actionType: "uninstall_app",
      summary: input.summary || osHint,
      primaryLabel: `Desinstalar ${resolvedMeta.name} en el dispositivo`,
      nativeLaunchUri: uninstallUri,
      secondaryNativeUri: secondarySettingsUri,
      secondaryNativeLabel: secondarySettingsUri
        ? "Ajustes de la aplicación"
        : undefined,
      androidPackage: resolvedMeta.androidPackage,
      installStatus: "uninstalled",
      metadataPairs: [{ label: "Aplicación", value: resolvedMeta.name }],
    };
  }

  // 3. Save Quick Contact
  const matchedContact = findMatchingContact(input.recipient, contacts);
  const resolvedPhone =
    input.phone ||
    (input.recipient && /\d{7,}/.test(input.recipient) ? input.recipient : "") ||
    matchedContact?.phone ||
    "";
  const resolvedEmail =
    input.email ||
    (input.recipient && input.recipient.includes("@") ? input.recipient : "") ||
    matchedContact?.email ||
    "";
  const resolvedHandle =
    matchedContact?.handle ||
    (input.recipient ? input.recipient.replace(/^@/, "").trim() : "");

  if (appId === "save_contact" || rawActionType === "save_contact") {
    const contactName = (input.recipient || input.query || "Contacto").trim();
    const savedContact: QuickContact = {
      id: `cnt-${Date.now()}`,
      name: contactName,
      phone: resolvedPhone || undefined,
      email: resolvedEmail || undefined,
    };
    const metadataPairs: Array<{ label: string; value: string }> = [
      { label: "Nombre", value: contactName },
    ];
    if (savedContact.phone) {
      metadataPairs.push({ label: "Teléfono", value: savedContact.phone });
    }
    if (savedContact.email) {
      metadataPairs.push({ label: "Correo", value: savedContact.email });
    }
    return {
      id,
      appId: "save_contact",
      appName: "Contactos de JARVIS",
      category: "system",
      actionType: "save_contact",
      summary:
        input.summary || `Contacto «${contactName}» guardado en tu agenda`,
      primaryLabel: "Contacto guardado",
      savedContact,
      metadataPairs,
    };
  }

  // 4. System Clipboard / Share / Local File Download
  const textBody = (input.message || "").trim();
  const queryText = (input.query || "").trim();
  const destText = (input.destination || input.location || "").trim();

  if (appId === "system_clipboard" || rawActionType === "copy") {
    const copyVal = textBody || queryText;
    return {
      id,
      appId: "system_clipboard",
      appName: "Portapapeles del sistema",
      category: "system",
      actionType: "copy",
      summary: input.summary || "Contenido copiado al portapapeles",
      primaryLabel: "Copiar al portapapeles",
      copyText: copyVal,
      shareText: copyVal || undefined,
    };
  }

  if (appId === "system_share" || rawActionType === "share") {
    const shareVal = textBody || queryText;
    return {
      id,
      appId: "system_share",
      appName: "Compartir en dispositivo",
      category: "system",
      actionType: "share",
      summary:
        input.summary || "Listo para enviar a cualquier aplicación instalada",
      primaryLabel: "Compartir con app instalada",
      shareTitle: input.subject || "JARVIS",
      shareText: shareVal,
      copyText: shareVal || undefined,
    };
  }

  if (appId === "system_download" || rawActionType === "download") {
    const filename = (input.filename || "jarvis-documento.md").trim();
    return {
      id,
      appId: "system_download",
      appName: "Archivo local",
      category: "system",
      actionType: "download",
      summary: input.summary || `Archivo «${filename}» descargado`,
      primaryLabel: `Guardar ${filename}`,
      downloadFilename: filename,
      downloadContent: textBody || queryText,
      copyText: textBody || undefined,
      metadataPairs: [{ label: "Archivo", value: filename }],
    };
  }

  const resolvedMeta = resolveCatalogOrCustomApp(
    appId,
    input.appName,
    input.url,
    input.androidPackage,
    input.customSchemeUri
  );

  // 5. Phone & SMS Native Dialer / Messages
  if (appId === "phone") {
    const tel = sanitizeTelPhone(resolvedPhone || queryText);
    const launch = resolveNativeInstalledLaunchUri("phone", "Teléfono", {
      telPhone: tel,
    });
    return {
      id,
      appId,
      appName: "Teléfono",
      category: "messaging",
      actionType: tel ? "call" : "open",
      summary:
        input.summary ||
        (tel
          ? `Entrando a Teléfono con ${matchedContact?.name || tel}`
          : "Entrando a la aplicación Teléfono instalada"),
      primaryLabel: tel ? `Llamar a ${tel}` : "Entrar a Teléfono",
      nativeLaunchUri: launch.primaryNativeUri,
      androidPackage: launch.androidPackage,
      metadataPairs: tel
        ? [
            {
              label: "Número",
              value: matchedContact ? `${matchedContact.name} (${tel})` : tel,
            },
          ]
        : undefined,
    };
  }

  if (appId === "sms") {
    const tel = sanitizeTelPhone(resolvedPhone);
    const sep = /iPad|iPhone|iPod/i.test(
      typeof navigator !== "undefined" ? navigator.userAgent : ""
    )
      ? "&"
      : "?";
    const smsUri =
      tel || textBody
        ? `sms:${tel}${textBody ? `${sep}body=${encodeURIComponent(textBody)}` : ""}`
        : "sms:";
    return {
      id,
      appId,
      appName: "Mensajes SMS",
      category: "messaging",
      actionType: textBody || tel ? "send_sms" : "open",
      summary:
        input.summary ||
        (textBody || tel
          ? "Abriendo Mensajes SMS con borrador listo"
          : "Entrando a la aplicación Mensajes SMS instalada"),
      primaryLabel: "Entrar a Mensajes SMS",
      nativeLaunchUri: smsUri,
      androidPackage: "com.google.android.apps.messaging",
      copyText: textBody || undefined,
      metadataPairs: textBody
        ? [{ label: "Mensaje", value: textBody }]
        : undefined,
    };
  }

  // 6. WhatsApp & WhatsApp Business (Pure Open vs Chat/Message)
  if (appId === "whatsapp" || appId === "whatsapp_business") {
    const digits = sanitizeWhatsAppDigits(resolvedPhone);
    const hasSpecificPayload = Boolean(digits || textBody);
    const encodedMsg = encodeURIComponent(textBody);

    const launch = hasSpecificPayload
      ? resolveNativeInstalledLaunchUri(appId, resolvedMeta.name, {
          customSchemeWithParams: digits
            ? `whatsapp://send?phone=${digits}${textBody ? `&text=${encodedMsg}` : ""}`
            : `whatsapp://send?text=${encodedMsg}`,
        })
      : resolveNativeInstalledLaunchUri(appId, resolvedMeta.name);

    const meta: Array<{ label: string; value: string }> = [];
    if (digits || input.recipient) {
      meta.push({
        label: "Contacto",
        value: digits
          ? `${matchedContact?.name || input.recipient} (${resolvedPhone})`
          : String(input.recipient),
      });
    }
    if (textBody) meta.push({ label: "Mensaje", value: textBody });

    return {
      id,
      appId,
      appName: resolvedMeta.name,
      category: "messaging",
      actionType: hasSpecificPayload ? "send_message" : "open",
      summary:
        input.summary ||
        (hasSpecificPayload
          ? `Entrando a ${resolvedMeta.name} con mensaje preparado`
          : `Entrando directamente a ${resolvedMeta.name}`),
      primaryLabel: `Entrar a ${resolvedMeta.name}`,
      nativeLaunchUri: launch.primaryNativeUri,
      secondaryNativeUri: launch.secondaryNativeUri,
      secondaryNativeLabel: launch.secondaryNativeLabel,
      androidPackage: launch.androidPackage,
      copyText: textBody || undefined,
      shareText: textBody || undefined,
      metadataPairs: meta.length > 0 ? meta : undefined,
    };
  }

  // 7. Telegram (Pure Open vs Specific User/Message)
  if (appId === "telegram") {
    const cleanUser =
      resolvedHandle && !/\s/.test(resolvedHandle)
        ? resolvedHandle.replace(/^@/, "")
        : "";
    const hasPayload = Boolean(cleanUser || textBody);
    const launch = hasPayload
      ? resolveNativeInstalledLaunchUri("telegram", "Telegram", {
          customSchemeWithParams: cleanUser
            ? `tg://resolve?domain=${encodeURIComponent(cleanUser)}${
                textBody ? `&text=${encodeURIComponent(textBody)}` : ""
              }`
            : `tg://msg?text=${encodeURIComponent(textBody)}`,
        })
      : resolveNativeInstalledLaunchUri("telegram", "Telegram");

    return {
      id,
      appId,
      appName: "Telegram",
      category: "messaging",
      actionType: hasPayload ? "send_message" : "open",
      summary:
        input.summary ||
        (hasPayload
          ? "Entrando a Telegram con mensaje listo"
          : "Entrando directamente a Telegram"),
      primaryLabel: "Entrar a Telegram",
      nativeLaunchUri: launch.primaryNativeUri,
      secondaryNativeUri: launch.secondaryNativeUri,
      secondaryNativeLabel: launch.secondaryNativeLabel,
      androidPackage: launch.androidPackage,
      copyText: textBody || undefined,
      metadataPairs: textBody
        ? [{ label: "Mensaje", value: textBody }]
        : undefined,
    };
  }

  // 8. Gmail / Outlook / Native Email (Pure Open vs Compose)
  if (appId === "gmail" || appId === "outlook" || appId === "email") {
    const subject = (input.subject || "").trim();
    const hasEmailDraft = Boolean(resolvedEmail || subject || textBody);

    if (!hasEmailDraft && rawActionType === "open") {
      const launch = resolveNativeInstalledLaunchUri(appId, resolvedMeta.name);
      return {
        id,
        appId,
        appName: resolvedMeta.name,
        category: "productivity",
        actionType: "open",
        summary: input.summary || `Entrando directamente a ${resolvedMeta.name}`,
        primaryLabel: `Entrar a ${resolvedMeta.name}`,
        nativeLaunchUri: launch.primaryNativeUri,
      };
    }

    const mailtoUri = `mailto:${encodeURIComponent(resolvedEmail)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(textBody)}`;

    const launch =
      appId === "gmail"
        ? resolveNativeInstalledLaunchUri("gmail", "Gmail", {
            mailtoUri,
            iosCustomSchemeWithParams: `googlegmail:///co?to=${encodeURIComponent(
              resolvedEmail
            )}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
              textBody
            )}`,
          })
        : appId === "outlook"
          ? resolveNativeInstalledLaunchUri("outlook", "Outlook", {
              customSchemeWithParams: `ms-outlook://compose?to=${encodeURIComponent(
                resolvedEmail
              )}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
                textBody
              )}`,
            })
          : { primaryNativeUri: mailtoUri };

    const meta: Array<{ label: string; value: string }> = [];
    if (resolvedEmail) meta.push({ label: "Para", value: resolvedEmail });
    if (subject) meta.push({ label: "Asunto", value: subject });
    if (textBody) meta.push({ label: "Mensaje", value: textBody });

    return {
      id,
      appId,
      appName: resolvedMeta.name,
      category: "productivity",
      actionType: hasEmailDraft ? "compose_email" : "open",
      summary:
        input.summary ||
        (hasEmailDraft
          ? `Abriendo ${resolvedMeta.name} con correo preparado`
          : `Entrando directamente a ${resolvedMeta.name}`),
      primaryLabel: `Entrar a ${resolvedMeta.name}`,
      nativeLaunchUri: launch.primaryNativeUri || mailtoUri,
      secondaryNativeUri: appId !== "email" ? mailtoUri : undefined,
      secondaryNativeLabel:
        appId !== "email" ? "App de correo del sistema" : undefined,
      copyText: textBody || undefined,
      metadataPairs: meta.length > 0 ? meta : undefined,
    };
  }

  // 9. Google Calendar (Pure Open vs Create Event)
  if (appId === "google_calendar") {
    const isCreatingEvent =
      rawActionType === "create_event" ||
      Boolean(input.eventStartIso || input.subject);

    if (!isCreatingEvent) {
      const launch = resolveNativeInstalledLaunchUri(
        "google_calendar",
        "Google Calendar"
      );
      return {
        id,
        appId,
        appName: "Google Calendar",
        category: "productivity",
        actionType: "open",
        summary: input.summary || "Entrando directamente a Calendario",
        primaryLabel: "Entrar a Calendario",
        nativeLaunchUri: launch.primaryNativeUri,
      };
    }

    const title = input.subject || queryText || "Evento";
    const { datesParam, humanRange, icsContent } = buildCalendarDatesAndIcs(input);
    const launch = resolveNativeInstalledLaunchUri(
      "google_calendar",
      "Google Calendar",
      {
        androidHttpsDeepPath: `calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
          title
        )}&dates=${datesParam}${
          textBody ? `&details=${encodeURIComponent(textBody)}` : ""
        }${destText ? `&location=${encodeURIComponent(destText)}` : ""}`,
      }
    );

    return {
      id,
      appId,
      appName: "Google Calendar",
      category: "productivity",
      actionType: "create_event",
      summary: input.summary || `Abriendo Calendario con «${title}»`,
      primaryLabel: "Entrar a Calendario",
      nativeLaunchUri: launch.primaryNativeUri,
      icsContent,
      metadataPairs: [
        { label: "Evento", value: title },
        { label: "Horario", value: humanRange },
      ],
    };
  }

  // 10. YouTube / Spotify / YouTube Music
  if (appId === "youtube") {
    const launch = queryText
      ? resolveNativeInstalledLaunchUri("youtube", "YouTube", {
          customSchemeWithParams: `vnd.youtube://results?search_query=${encodeURIComponent(
            queryText
          )}`,
          iosCustomSchemeWithParams: `youtube://results?search_query=${encodeURIComponent(
            queryText
          )}`,
          androidHttpsDeepPath: `www.youtube.com/results?search_query=${encodeURIComponent(
            queryText
          )}`,
        })
      : resolveNativeInstalledLaunchUri("youtube", "YouTube");

    return {
      id,
      appId,
      appName: "YouTube",
      category: "media",
      actionType: queryText ? "play_media" : "open",
      summary:
        input.summary ||
        (queryText
          ? `Entrando a YouTube con «${queryText}»`
          : "Entrando directamente a YouTube"),
      primaryLabel: "Entrar a YouTube",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: queryText
        ? [{ label: "Búsqueda", value: queryText }]
        : undefined,
    };
  }

  if (appId === "spotify") {
    const launch = queryText
      ? resolveNativeInstalledLaunchUri("spotify", "Spotify", {
          customSchemeWithParams: `spotify://search/${encodeURIComponent(
            queryText
          )}`,
        })
      : resolveNativeInstalledLaunchUri("spotify", "Spotify");

    return {
      id,
      appId,
      appName: "Spotify",
      category: "media",
      actionType: queryText ? "play_media" : "open",
      summary:
        input.summary ||
        (queryText
          ? `Entrando a Spotify con «${queryText}»`
          : "Entrando directamente a Spotify"),
      primaryLabel: "Entrar a Spotify",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: queryText
        ? [{ label: "Música", value: queryText }]
        : undefined,
    };
  }

  if (appId === "youtube_music") {
    const launch = queryText
      ? resolveNativeInstalledLaunchUri("youtube_music", "YouTube Music", {
          androidHttpsDeepPath: `music.youtube.com/search?q=${encodeURIComponent(
            queryText
          )}`,
        })
      : resolveNativeInstalledLaunchUri("youtube_music", "YouTube Music");

    return {
      id,
      appId,
      appName: "YouTube Music",
      category: "media",
      actionType: queryText ? "play_media" : "open",
      summary:
        input.summary ||
        (queryText
          ? `Entrando a YouTube Music con «${queryText}»`
          : "Entrando directamente a YouTube Music"),
      primaryLabel: "Entrar a YouTube Music",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: queryText
        ? [{ label: "Música", value: queryText }]
        : undefined,
    };
  }

  // 11. Google Maps / Waze / Uber
  if (appId === "google_maps") {
    const targetPlace = destText || queryText;
    const mode = input.travelMode || "driving";
    const launch = targetPlace
      ? resolveNativeInstalledLaunchUri("google_maps", "Google Maps", {
          customSchemeWithParams:
            rawActionType === "navigate" || Boolean(destText)
              ? `google.navigation:q=${encodeURIComponent(targetPlace)}`
              : `geo:0,0?q=${encodeURIComponent(targetPlace)}`,
          iosCustomSchemeWithParams: `comgooglemaps://?q=${encodeURIComponent(
            targetPlace
          )}`,
          androidHttpsDeepPath:
            rawActionType === "navigate" || Boolean(destText)
              ? `www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                  targetPlace
                )}&travelmode=${mode}`
              : `www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  targetPlace
                )}`,
        })
      : resolveNativeInstalledLaunchUri("google_maps", "Google Maps");

    return {
      id,
      appId,
      appName: "Google Maps",
      category: "navigation",
      actionType: targetPlace ? "navigate" : "open",
      summary:
        input.summary ||
        (targetPlace
          ? `Entrando a Google Maps hacia «${targetPlace}»`
          : "Entrando directamente a Google Maps"),
      primaryLabel: "Entrar a Google Maps",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: targetPlace
        ? [{ label: "Destino", value: targetPlace }]
        : undefined,
    };
  }

  if (appId === "waze") {
    const targetPlace = destText || queryText;
    const launch = targetPlace
      ? resolveNativeInstalledLaunchUri("waze", "Waze", {
          customSchemeWithParams: `waze://?q=${encodeURIComponent(
            targetPlace
          )}&navigate=yes`,
        })
      : resolveNativeInstalledLaunchUri("waze", "Waze");

    return {
      id,
      appId,
      appName: "Waze",
      category: "navigation",
      actionType: targetPlace ? "navigate" : "open",
      summary:
        input.summary ||
        (targetPlace
          ? `Entrando a Waze rumbo a «${targetPlace}»`
          : "Entrando directamente a Waze"),
      primaryLabel: "Entrar a Waze",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: targetPlace
        ? [{ label: "Destino", value: targetPlace }]
        : undefined,
    };
  }

  if (appId === "uber") {
    const targetPlace = destText || queryText;
    const launch = targetPlace
      ? resolveNativeInstalledLaunchUri("uber", "Uber", {
          androidHttpsDeepPath: `m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[formatted_address]=${encodeURIComponent(
            targetPlace
          )}`,
        })
      : resolveNativeInstalledLaunchUri("uber", "Uber");

    return {
      id,
      appId,
      appName: "Uber",
      category: "navigation",
      actionType: targetPlace ? "navigate" : "open",
      summary:
        input.summary ||
        (targetPlace
          ? `Entrando a Uber hacia «${targetPlace}»`
          : "Entrando directamente a Uber"),
      primaryLabel: "Entrar a Uber",
      nativeLaunchUri: launch.primaryNativeUri,
      metadataPairs: targetPlace
        ? [{ label: "Destino", value: targetPlace }]
        : undefined,
    };
  }

  // 12. Instagram / TikTok / X / Facebook & ANY Installed Native App on the Device (Unrestricted!)
  let deepOptions: {
    customSchemeWithParams?: string;
    androidHttpsDeepPath?: string;
    dynamicAndroidPackage?: string;
    dynamicCustomSchemeUri?: string;
    dynamicDomainPath?: string;
  } = {
    dynamicAndroidPackage: input.androidPackage || resolvedMeta.androidPackage,
    dynamicCustomSchemeUri:
      input.customSchemeUri || resolvedMeta.customSchemeUri,
    dynamicDomainPath: input.appDomainPath,
  };

  if (appId === "instagram" && (resolvedHandle || queryText)) {
    const handle = (resolvedHandle || queryText).replace(/^@/, "").trim();
    if (handle && !/\s/.test(handle)) {
      deepOptions = {
        ...deepOptions,
        customSchemeWithParams: `instagram://user?username=${encodeURIComponent(
          handle
        )}`,
      };
    }
  } else if (appId === "tiktok" && queryText) {
    deepOptions = {
      ...deepOptions,
      androidHttpsDeepPath: `www.tiktok.com/search?q=${encodeURIComponent(
        queryText
      )}`,
    };
  } else if (appId === "x_twitter" && (textBody || queryText)) {
    deepOptions = textBody
      ? {
          ...deepOptions,
          customSchemeWithParams: `twitter://post?message=${encodeURIComponent(
            textBody
          )}`,
        }
      : {
          ...deepOptions,
          customSchemeWithParams: `twitter://search?query=${encodeURIComponent(
            queryText
          )}`,
        };
  } else if (appId === "amazon" && queryText) {
    deepOptions = {
      ...deepOptions,
      androidHttpsDeepPath: `www.amazon.com/s?k=${encodeURIComponent(
        queryText
      )}`,
    };
  } else if (appId === "mercadolibre" && queryText) {
    const slug = queryText.replace(/\s+/g, "-");
    deepOptions = {
      ...deepOptions,
      androidHttpsDeepPath: `listado.mercadolibre.com.mx/${encodeURIComponent(
        slug
      )}`,
    };
  } else if (appId === "google_translate" && (textBody || queryText)) {
    const tl = (input.targetLang || "en").slice(0, 5).toLowerCase();
    const srcText = textBody || queryText;
    deepOptions = {
      ...deepOptions,
      androidHttpsDeepPath: `translate.google.com/?sl=auto&tl=${encodeURIComponent(
        tl
      )}&text=${encodeURIComponent(srcText)}&op=translate`,
    };
  }

  const genericLaunch = resolveNativeInstalledLaunchUri(
    resolvedMeta.id,
    resolvedMeta.name,
    deepOptions
  );

  const metaPairs: Array<{ label: string; value: string }> = [];
  if (queryText) metaPairs.push({ label: "Parámetro", value: queryText });
  if (textBody) {
    metaPairs.push({
      label: "Texto copiado",
      value: textBody.length > 160 ? `${textBody.slice(0, 160)}...` : textBody,
    });
  }

  return {
    id,
    appId: resolvedMeta.id,
    appName: resolvedMeta.name,
    category: resolvedMeta.category,
    actionType: input.actionType || "open",
    summary:
      input.summary || `Entrando directamente a ${resolvedMeta.name}`,
    primaryLabel: `Entrar a ${resolvedMeta.name}`,
    nativeLaunchUri: genericLaunch.primaryNativeUri,
    secondaryNativeUri: genericLaunch.secondaryNativeUri,
    secondaryNativeLabel: genericLaunch.secondaryNativeLabel,
    androidPackage: genericLaunch.androidPackage || resolvedMeta.androidPackage,
    copyText: textBody || undefined,
    metadataPairs: metaPairs.length > 0 ? metaPairs : undefined,
  };
}

export function downloadLocalTextFile(filename: string, content: string): void {
  const mime = filename.endsWith(".ics")
    ? "text/calendar;charset=utf-8"
    : filename.endsWith(".csv")
      ? "text/csv;charset=utf-8"
      : filename.endsWith(".macro") || filename.endsWith(".json")
        ? "application/json;charset=utf-8"
        : "text/plain;charset=utf-8";
  const blob = new Blob([content], { type: mime });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(blobUrl);
}

/**
 * Executes the native OS installed-application launch across foreground AND background!
 * - In background (`document.hidden`):
 *   1. If Zero-Tap Android Bridge (MacroDroid/Tasker/Companion) is enabled -> launches the app automatically with 0 taps!
 *   2. Otherwise -> immediately pops a Service Worker Vibrating Heads-Up Notification (`[ Entrar a App ]`) + sets 1-tap launch ready.
 * - In foreground without touch (voice command):
 *   1. If Zero-Tap Android Bridge is enabled -> launches automatically with 0 taps!
 *   2. Attempts `launchNativeOsUri` AND prepares 1-tap launch card if mobile browser requires user touch.
 */
export async function executeClientSideAppAction(
  action: ExecutedAppAction,
  options: { allowAutoOpen: boolean; alreadyLaunched?: boolean }
): Promise<{
  launched: boolean;
  bridgeTriggered: boolean;
  needsTouchToLaunch: boolean;
}> {
  if (
    action.copyText &&
    typeof navigator !== "undefined" &&
    navigator.clipboard
  ) {
    try {
      await navigator.clipboard.writeText(action.copyText);
    } catch {
      // Clipboard may require focus if tab is hidden
    }
  }

  if (action.downloadFilename && typeof action.downloadContent === "string") {
    try {
      downloadLocalTextFile(action.downloadFilename, action.downloadContent);
      return {
        launched: true,
        bridgeTriggered: false,
        needsTouchToLaunch: false,
      };
    } catch {
      return {
        launched: false,
        bridgeTriggered: false,
        needsTouchToLaunch: false,
      };
    }
  }

  if (
    action.appId === "system_share" &&
    action.shareText &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function"
  ) {
    try {
      await navigator.share({
        title: action.shareTitle || "JARVIS",
        text: action.shareText,
      });
      return {
        launched: true,
        bridgeTriggered: false,
        needsTouchToLaunch: false,
      };
    } catch {
      return {
        launched: false,
        bridgeTriggered: false,
        needsTouchToLaunch: false,
      };
    }
  }

  if (options.alreadyLaunched) {
    return {
      launched: true,
      bridgeTriggered: false,
      needsTouchToLaunch: false,
    };
  }

  if (!options.allowAutoOpen || !action.nativeLaunchUri) {
    return {
      launched: false,
      bridgeTriggered: false,
      needsTouchToLaunch: false,
    };
  }

  const isBackgrounded =
    typeof document !== "undefined" && document.visibilityState === "hidden";
  const hasUserGesture = Boolean(
    typeof navigator !== "undefined" &&
      (navigator as Navigator & { userActivation?: { isActive?: boolean } })
        .userActivation?.isActive
  );

  // 1. If in background OR voice-triggered without finger tap, try Zero-Tap Android Background Bridge first!
  const bridgeCfg = loadAndroidBridgeConfig();
  if (bridgeCfg.enabled && (isBackgrounded || !hasUserGesture)) {
    const bridged = await triggerZeroTapAndroidBackgroundBridge(action);
    if (bridged) {
      return {
        launched: true,
        bridgeTriggered: true,
        needsTouchToLaunch: false,
      };
    }
  }

  // 2. If running minimized in the background (`document.hidden`), pop high-priority Service Worker Heads-Up Notification!
  if (isBackgrounded) {
    void showBackgroundLaunchNotification(action);
    return {
      launched: false,
      bridgeTriggered: false,
      needsTouchToLaunch: true,
    };
  }

  // 3. Foreground native OS URI handoff (`intent://`, `whatsapp://`, `spotify:`, etc.)
  const { attempted, hadUserActivation } = launchNativeOsUri(
    action.nativeLaunchUri
  );

  const isMobile =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");

  return {
    launched: attempted,
    bridgeTriggered: false,
    needsTouchToLaunch: Boolean(isMobile && !hadUserActivation),
  };
}

interface RelatedInstalledAppInfo {
  id?: string;
  platform?: string;
  url?: string;
  version?: string;
}

/**
 * Runs a real device/browser app diagnostic using:
 * 1. W3C `navigator.getInstalledRelatedApps()` (detects related native/TWA packages when available)
 * 2. Real runtime launch verification (`deviceVerified`: "verified" | "not_found" | "untested")
 * 3. User-registered & catalog NATIVE_APP_SPECS packages + Zero-Tap Android bridge status.
 * Zero mock data: each app's verification badge strictly reflects actual device evidence.
 */
export async function runInstalledAppsDiagnostic(
  installedApps: InstalledAppRecord[],
  uninstalledIds: string[],
  options?: {
    targetAppQuery?: string;
    wantsAutoOpen?: boolean;
  }
): Promise<AppDiagnosticReport> {
  const platform = detectDevicePlatform();
  const uninstalledSet = new Set(uninstalledIds);
  const installedMap = new Map<string, InstalledAppRecord>();
  for (const rec of installedApps) {
    installedMap.set(rec.id, rec);
  }

  // 1. Real W3C Related Installed Apps probe
  let relatedPackages = new Set<string>();
  try {
    const nav =
      typeof navigator !== "undefined"
        ? (navigator as Navigator & {
            getInstalledRelatedApps?: () => Promise<RelatedInstalledAppInfo[]>;
          })
        : null;
    if (nav && typeof nav.getInstalledRelatedApps === "function") {
      const found = await Promise.race([
        nav.getInstalledRelatedApps(),
        new Promise<RelatedInstalledAppInfo[]>((resolve) =>
          setTimeout(() => resolve([]), 900)
        ),
      ]);
      if (Array.isArray(found)) {
        relatedPackages = new Set(
          found
            .map((item) => (item?.id || "").trim().toLowerCase())
            .filter(Boolean)
        );
      }
    }
  } catch {
    // API unsupported or denied in iframe
  }

  // 2. Collect unified entries (user-installed records + key NATIVE_APP_SPECS)
  const seenIds = new Set<string>();
  const rawRecords: Array<{
    appId: string;
    appName: string;
    androidPackage?: string;
    customSchemeUri?: string;
    deviceVerified?: "verified" | "not_found" | "untested";
    verifiedAt?: number;
  }> = [];

  for (const rec of installedApps) {
    seenIds.add(rec.id);
    const spec = NATIVE_APP_SPECS[rec.id];
    rawRecords.push({
      appId: rec.id,
      appName: rec.name,
      androidPackage: rec.androidPackage || spec?.androidPackage,
      customSchemeUri: rec.customSchemeUri,
      deviceVerified: rec.deviceVerified,
      verifiedAt: rec.verifiedAt,
    });
  }

  for (const spec of Object.values(NATIVE_APP_SPECS)) {
    if (seenIds.has(spec.id)) continue;
    if (installedMap.has(spec.id) || uninstalledSet.has(spec.id)) {
      seenIds.add(spec.id);
      rawRecords.push({
        appId: spec.id,
        appName: spec.name,
        androidPackage: spec.androidPackage,
      });
    }
  }

  // Resolve target app if user asked for a specific app inside the diagnostic
  let resolvedTargetId: string | undefined;
  if (options?.targetAppQuery) {
    const matchRes = matchAppNameWithFuzzySuggestions(
      options.targetAppQuery,
      installedApps,
      uninstalledIds
    );
    if (matchRes.kind === "exact" && matchRes.exactAppId) {
      resolvedTargetId = matchRes.exactAppId;
      if (!seenIds.has(resolvedTargetId)) {
        const spec = NATIVE_APP_SPECS[resolvedTargetId];
        rawRecords.unshift({
          appId: resolvedTargetId,
          appName: matchRes.exactAppName || spec?.name || options.targetAppQuery,
          androidPackage: spec?.androidPackage,
        });
      }
    }
  }

  const entries: AppDiagnosticEntry[] = rawRecords.map((item) => {
    const pkgLower = (item.androidPackage || "").toLowerCase();
    const isMatchedByRelatedApi = Boolean(
      pkgLower && relatedPackages.has(pkgLower)
    );
    let status: AppDiagnosticEntry["status"];
    let verifiedAt = item.verifiedAt;

    if (uninstalledSet.has(item.appId)) {
      status = "uninstalled";
    } else if (item.deviceVerified === "verified" || isMatchedByRelatedApi) {
      status = "verified";
      verifiedAt = verifiedAt || Date.now();
    } else if (item.deviceVerified === "not_found") {
      status = "not_found";
    } else {
      status = "ready";
    }

    const launch = resolveNativeInstalledLaunchUri(item.appId, item.appName, {
      dynamicAndroidPackage: item.androidPackage,
      dynamicCustomSchemeUri: item.customSchemeUri,
    });

    return {
      appId: item.appId,
      appName: item.appName,
      androidPackage: item.androidPackage || launch.androidPackage,
      status,
      verifiedAt,
      nativeLaunchUri: launch.primaryNativeUri,
    };
  });

  const statusOrder: Record<AppDiagnosticEntry["status"], number> = {
    verified: 0,
    ready: 1,
    not_found: 2,
    uninstalled: 3,
  };

  entries.sort((a, b) => {
    if (resolvedTargetId) {
      if (a.appId === resolvedTargetId && b.appId !== resolvedTargetId) return -1;
      if (b.appId === resolvedTargetId && a.appId !== resolvedTargetId) return 1;
    }
    const rankDiff = statusOrder[a.status] - statusOrder[b.status];
    if (rankDiff !== 0) return rankDiff;
    if (a.status === "verified" && b.status === "verified") {
      return (b.verifiedAt || 0) - (a.verifiedAt || 0);
    }
    return a.appName.localeCompare(b.appName, "es");
  });

  const verifiedCount = entries.filter((e) => e.status === "verified").length;
  const readyCount = entries.filter((e) => e.status === "ready").length;
  const notFoundCount = entries.filter((e) => e.status === "not_found").length;
  const bridgeConfigured = loadAndroidBridgeConfig().enabled;

  // Determine genuine auto-open target if requested
  let autoOpenTargetAppId: string | undefined;
  let autoOpenTargetAppName: string | undefined;

  if (options?.wantsAutoOpen) {
    if (resolvedTargetId) {
      const targetEntry = entries.find((e) => e.appId === resolvedTargetId);
      if (targetEntry && targetEntry.status !== "uninstalled") {
        autoOpenTargetAppId = targetEntry.appId;
        autoOpenTargetAppName = targetEntry.appName;
      }
    } else {
      const topVerified = entries.find((e) => e.status === "verified");
      if (topVerified) {
        autoOpenTargetAppId = topVerified.appId;
        autoOpenTargetAppName = topVerified.appName;
      }
    }
  }

  return {
    id: `diag-${Date.now()}`,
    platform,
    scannedAt: Date.now(),
    totalCatalogCount: Object.keys(NATIVE_APP_SPECS).length,
    verifiedCount,
    readyCount,
    notFoundCount,
    relatedApiAppsCount: relatedPackages.size,
    bridgeConfigured,
    autoOpenTargetAppId,
    autoOpenTargetAppName,
    entries,
  };
}

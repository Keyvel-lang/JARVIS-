export enum ReasoningDepth {
  LOW = "LOW",
  MEDIUM = "MEDIUM",
  HIGH = "HIGH",
}

export type VoiceName =
  | "Jarvis"
  | "Rasalgethi"
  | "Schedar"
  | "Sadaltager"
  | "Iapetus"
  | "Charon"
  | "Fenrir"
  | "Puck"
  | "Kore"
  | "Zephyr";

export interface AIPersona {
  id: string;
  name: string;
  tagline: string;
  monogram: string;
  systemInstruction: string;
  starterPrompts: string[];
  voiceName: VoiceName;
  voiceStyle?: string;
  voiceRate?: number;
  voicePitch?: number;
  hudResonance?: boolean;
  defaultWebSearch: boolean;
  defaultReasoning: ReasoningDepth;
  isCustom?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export type AppActionCategory =
  | "messaging"
  | "productivity"
  | "media"
  | "navigation"
  | "social"
  | "shopping"
  | "system";

export interface QuickContact {
  id: string;
  name: string;
  alias?: string;
  phone?: string;
  email?: string;
  handle?: string;
}

export interface AppActionInput {
  appId: string;
  actionType: string;
  appName?: string;
  /** Exact Android package ID (e.g. com.whatsapp, com.bcp.innovacxion.yapeapp) for unrestricted launching of any app */
  androidPackage?: string;
  /** Native custom URI scheme (e.g. whatsapp://send, vlc://, snssdk1233://) */
  customSchemeUri?: string;
  /** Official verified App Link host/path (e.g. www.duolingo.com/) */
  appDomainPath?: string;
  summary?: string;
  recipient?: string;
  phone?: string;
  email?: string;
  query?: string;
  message?: string;
  subject?: string;
  url?: string;
  destination?: string;
  origin?: string;
  travelMode?: "driving" | "walking" | "transit" | "bicycling";
  eventStartIso?: string;
  eventEndIso?: string;
  location?: string;
  targetLang?: string;
  filename?: string;
}

export interface InstalledAppRecord {
  id: string;
  name: string;
  category: AppActionCategory;
  capabilities: string;
  samplePrompt: string;
  version: string;
  sizeMb: number;
  installedAt: number;
  customUrl?: string;
  androidPackage?: string;
  customSchemeUri?: string;
  deviceVerified?: "verified" | "not_found" | "untested";
  verifiedAt?: number;
}

export interface ExecutedAppAction {
  id: string;
  appId: string;
  appName: string;
  category: AppActionCategory;
  actionType: string;
  summary: string;
  primaryLabel: string;
  /** Pure native OS URI (intent://, whatsapp://, spotify:, market://, tel:, etc. — NEVER https://) */
  nativeLaunchUri?: string;
  secondaryNativeUri?: string;
  secondaryNativeLabel?: string;
  androidPackage?: string;
  primaryUrl?: string;
  nativeSchemeUrl?: string;
  secondaryLabel?: string;
  secondaryUrl?: string;
  copyText?: string;
  shareTitle?: string;
  shareText?: string;
  icsContent?: string;
  downloadFilename?: string;
  downloadContent?: string;
  savedContact?: QuickContact;
  autoTriggered?: boolean;
  /** True when Android Zero-Tap Background Bridge (Webhook/Companion) executed the launch automatically */
  bridgeTriggered?: boolean;
  /** True when voice command fired without screen touch so mobile OS requires 1 tap on native URI */
  needsTouchToLaunch?: boolean;
  installStatus?: "installed" | "uninstalled" | "blocked_uninstalled";
  metadataPairs?: Array<{ label: string; value: string }>;
  rawInput?: AppActionInput;
  executedAt?: number;
}

export type PhoneReputationStatus =
  | "verified_entity"
  | "clean_unlisted"
  | "spam_suspected"
  | "invalid_format";

export interface DetailedLocationBreakdown {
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

export interface LiveGpsFix {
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

export interface LiveGpsBeaconSession {
  sessionId: string;
  targetPhone: string;
  targetLabel?: string;
  createdAt: number;
  status: "waiting" | "active";
  lastFix?: LiveGpsFix;
}

export interface PhoneTrackingReport {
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
  sources: GroundingSource[];
  matchedContactName?: string;
  analyzedAt: number;
}

export interface AppMatchCandidate {
  appId: string;
  appName: string;
  score: number;
  isInstalled: boolean;
  deviceVerified?: "verified" | "not_found" | "untested";
  androidPackage?: string;
  matchedAlias?: string;
}

export interface AppSuggestionPrompt {
  id: string;
  spokenQuery: string;
  originalActionType: string;
  originalText: string;
  candidates: AppMatchCandidate[];
  resolvedAppId?: string;
  dismissed?: boolean;
}

export interface AppDiagnosticEntry {
  appId: string;
  appName: string;
  androidPackage?: string;
  status: "verified" | "ready" | "not_found" | "uninstalled";
  verifiedAt?: number;
  nativeLaunchUri?: string;
}

export interface AppDiagnosticReport {
  id: string;
  platform: string;
  scannedAt: number;
  totalCatalogCount: number;
  verifiedCount: number;
  readyCount: number;
  notFoundCount: number;
  relatedApiAppsCount: number;
  bridgeConfigured: boolean;
  autoOpenTargetAppId?: string;
  autoOpenTargetAppName?: string;
  entries: AppDiagnosticEntry[];
}

export type VirtualMemoryCategory =
  | "identity"
  | "preference"
  | "project"
  | "instruction"
  | "fact";

export interface VirtualMemoryItem {
  id: string;
  category: VirtualMemoryCategory;
  content: string;
  tags: string[];
  importance: 1 | 2 | 3;
  pinned?: boolean;
  sourceConversationId?: string;
  createdAt: number;
  updatedAt: number;
  accessCount: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  content: string;
  createdAt: number;
  attachments?: Attachment[];
  sources?: GroundingSource[];
  actions?: ExecutedAppAction[];
  phoneReport?: PhoneTrackingReport;
  appSuggestion?: AppSuggestionPrompt;
  appDiagnostic?: AppDiagnosticReport;
  memoryUpdates?: Array<{ action: "saved" | "deleted"; summary: string }>;
  reasoningUsed?: ReasoningDepth;
  webSearchUsed?: boolean;
  isError?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  personaId: string;
  messages: ChatMessage[];
  updatedAt: number;
}

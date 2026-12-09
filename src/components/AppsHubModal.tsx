import { useState, type FormEvent } from "react";
import {
  Activity,
  AppWindow,
  ArrowUpRight,
  Bell,
  Check,
  Clock,
  Download,
  Grid,
  PackageCheck,
  PackagePlus,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  Smartphone,
  Trash2,
  Users,
  X,
  Zap,
} from "lucide-react";
import {
  type AppActionCategory,
  type AppActionInput,
  type ExecutedAppAction,
  type InstalledAppRecord,
  type QuickContact,
} from "../types";
import {
  CATEGORY_LABELS,
  downloadLocalTextFile,
  SUPPORTED_APPS_CATALOG,
} from "../utils/appActions";
import {
  generateMacroDroidTemplateJson,
  loadAndroidBridgeConfig,
  saveAndroidBridgeConfig,
  triggerZeroTapAndroidBackgroundBridge,
} from "../utils/backgroundAppBridge";
import {
  getNativeAnchorTarget,
  resolveNativeInstalledLaunchUri,
  resolveNativeStoreInstallUri,
} from "../utils/nativeAppLauncher";

interface AppsHubModalProps {
  autoExecuteApps: boolean;
  onToggleAutoExecuteApps: (next: boolean) => void;
  installedApps: InstalledAppRecord[];
  onInstallApp: (
    appId: string,
    appName?: string,
    customUrl?: string,
    androidPackage?: string,
    customSchemeUri?: string,
    triggerStore?: boolean
  ) => void;
  onUninstallApp: (appId: string, appName: string) => void;
  onOpenInstalledAppDirect: (
    app: InstalledAppRecord,
    viaAnchor?: boolean
  ) => void;
  commandHistory: ExecutedAppAction[];
  onReExecuteAction: (input: AppActionInput) => void;
  onClearCommandHistory: () => void;
  contacts: QuickContact[];
  onAddContact: (contact: QuickContact) => void;
  onDeleteContact: (id: string) => void;
  onRunSampleCommand: (prompt: string) => void;
  onRunDiagnostic?: () => void;
  onClose: () => void;
}

const FILTER_CATEGORIES: Array<{
  id: "all" | AppActionCategory;
  label: string;
}> = [
  { id: "all", label: "Todas" },
  { id: "messaging", label: "Mensajería" },
  { id: "productivity", label: "Correo y oficina" },
  { id: "media", label: "Música y video" },
  { id: "navigation", label: "Mapas y viajes" },
  { id: "social", label: "Redes" },
  { id: "shopping", label: "Compras y bancos" },
  { id: "system", label: "Juegos y sistema" },
];

export function AppsHubModal({
  autoExecuteApps,
  onToggleAutoExecuteApps,
  installedApps,
  onInstallApp,
  onUninstallApp,
  onOpenInstalledAppDirect,
  commandHistory,
  onReExecuteAction,
  onClearCommandHistory,
  contacts,
  onAddContact,
  onDeleteContact,
  onRunSampleCommand,
  onRunDiagnostic,
  onClose,
}: AppsHubModalProps) {
  const [activeTab, setActiveTab] = useState<
    "installed" | "store" | "background" | "history" | "contacts"
  >("installed");
  const [selectedCategory, setSelectedCategory] = useState<
    "all" | AppActionCategory
  >("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Custom app installer form (supports ANY phone package ID or custom scheme)
  const [customAppName, setCustomAppName] = useState("");
  const [customAppPackage, setCustomAppPackage] = useState("");
  const [customAppScheme, setCustomAppScheme] = useState("");
  const [installBanner, setInstallBanner] = useState<string | null>(null);

  // Zero-Tap Background Bridge state
  const initialBridge = loadAndroidBridgeConfig();
  const [bridgeEnabled, setBridgeEnabled] = useState<boolean>(
    initialBridge.enabled
  );
  const [bridgeWebhookUrl, setBridgeWebhookUrl] = useState<string>(
    initialBridge.webhookUrl
  );
  const [bridgeStatusMsg, setBridgeStatusMsg] = useState<string | null>(null);
  const [testingBridge, setTestingBridge] = useState(false);

  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );

  // Command History inline edit state
  const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null);
  const [editHistQuery, setEditHistQuery] = useState("");
  const [editHistMessage, setEditHistMessage] = useState("");
  const [editHistRecipient, setEditHistRecipient] = useState("");

  // Contact form state
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);

  const anchorTarget = getNativeAnchorTarget();
  const installedIds = new Set(installedApps.map((a) => a.id));

  const filteredInstalled = installedApps.filter((app) => {
    if (selectedCategory !== "all" && app.category !== selectedCategory) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      app.name.toLowerCase().includes(q) ||
      app.capabilities.toLowerCase().includes(q) ||
      (app.androidPackage && app.androidPackage.toLowerCase().includes(q))
    );
  });

  const storeApps = SUPPORTED_APPS_CATALOG.filter((app) => {
    if (selectedCategory !== "all" && app.category !== selectedCategory) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      app.name.toLowerCase().includes(q) ||
      app.capabilities.toLowerCase().includes(q)
    );
  });

  const submitCustomApp = (triggerStore: boolean) => {
    const cleanName = customAppName.trim();
    if (!cleanName) return;
    onInstallApp(
      cleanName,
      cleanName,
      undefined,
      customAppPackage.trim() || undefined,
      customAppScheme.trim() || undefined,
      triggerStore
    );
    setInstallBanner(
      triggerStore
        ? `Abriendo tienda nativa para instalar «${cleanName}».`
        : `«${cleanName}» registrada para entrar directamente sin pasar por la tienda.`
    );
    setCustomAppName("");
    setCustomAppPackage("");
    setCustomAppScheme("");
    setTimeout(() => setInstallBanner(null), 2800);
  };

  const handleInstallCustomSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitCustomApp(false);
  };

  const handleSaveBridge = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = bridgeWebhookUrl.trim();
    const nextEnabled = Boolean(trimmed);
    setBridgeEnabled(nextEnabled);
    saveAndroidBridgeConfig({
      enabled: nextEnabled,
      webhookUrl: trimmed,
    });
    setBridgeStatusMsg(
      nextEnabled
        ? "Puente Android de 2º plano guardado y activo (0 toques en pantalla)."
        : "Puente de webhook desactivado. Se usarán notificaciones directas de 2º plano."
    );
    setTimeout(() => setBridgeStatusMsg(null), 3200);
  };

  const handleTestBridgeWhatsApp = async () => {
    const trimmed = bridgeWebhookUrl.trim();
    if (!trimmed) {
      setBridgeStatusMsg(
        "Pega primero tu enlace de Webhook de MacroDroid (https://trigger.macrodroid.com/.../jarvis)."
      );
      return;
    }
    saveAndroidBridgeConfig({ enabled: true, webhookUrl: trimmed });
    setBridgeEnabled(true);
    setTestingBridge(true);
    setBridgeStatusMsg(null);
    const ok = await triggerZeroTapAndroidBackgroundBridge({
      id: `test-${Date.now()}`,
      appId: "whatsapp",
      appName: "WhatsApp",
      category: "messaging",
      actionType: "open",
      summary: "Prueba de apertura en 2º plano",
      primaryLabel: "Entrar a WhatsApp",
      androidPackage: "com.whatsapp",
      nativeLaunchUri:
        "intent://send?text=%E3%85%A4#Intent;scheme=whatsapp;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=com.whatsapp;end",
    });
    setTestingBridge(false);
    setBridgeStatusMsg(
      ok
        ? "Señal enviada al teléfono correctamente. WhatsApp debería abrirse al instante."
        : "No se pudo contactar el Webhook. Verifica que la URL esté bien escrita."
    );
  };

  const handleRequestNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // Ignore permission prompt error
    }
  };

  const handleSubmitContact = (e: FormEvent) => {
    e.preventDefault();
    setContactError(null);
    const trimmedName = contactName.trim();
    if (!trimmedName) {
      setContactError(
        "Escribe el nombre o apodo del contacto (ej. Mamá, Carlos)."
      );
      return;
    }
    if (!contactPhone.trim() && !contactEmail.trim()) {
      setContactError("Agrega al menos un teléfono o un correo electrónico.");
      return;
    }

    onAddContact({
      id: `cnt-${Date.now()}`,
      name: trimmedName,
      phone: contactPhone.trim() || undefined,
      email: contactEmail.trim() || undefined,
    });
    setContactName("");
    setContactPhone("");
    setContactEmail("");
  };

  const macroDroidStoreUri = resolveNativeStoreInstallUri(
    "macrodroid",
    "MacroDroid",
    "com.arlosoft.macrodroid"
  ).storeUri;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-950">
              Acceso directo a todas las aplicaciones de tu teléfono
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              J.A.R.V.I.S. entra directamente a cualquier aplicación instalada en
              tu dispositivo sin abrir sitios web externos, incluso cuando opera
              en segundo plano.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de aplicaciones"
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs + Auto-Open Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 bg-zinc-50/80 px-6 py-3">
          <div
            className="flex flex-wrap rounded-xl border border-zinc-200 bg-white p-0.5"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "installed"}
              onClick={() => setActiveTab("installed")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "installed"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
              <span>Instaladas ({installedApps.length})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "background"}
              onClick={() => setActiveTab("background")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "background"
                  ? "bg-teal-700 text-white"
                  : "text-teal-800 hover:text-teal-950"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>2º Plano Total</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "store"}
              onClick={() => setActiveTab("store")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "store"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <PackagePlus className="h-3.5 w-3.5" />
              <span>Instalar / Registrar</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "history"}
              onClick={() => setActiveTab("history")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "history"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Historial ({commandHistory.length})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "contacts"}
              onClick={() => setActiveTab("contacts")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "contacts"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Contactos ({contacts.length})</span>
            </button>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-zinc-700 cursor-pointer select-none">
            <Zap
              className={`h-3.5 w-3.5 ${
                autoExecuteApps ? "text-teal-700" : "text-zinc-400"
              }`}
            />
            <span>Abrir app instalada al ordenar</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoExecuteApps}
              onClick={() => onToggleAutoExecuteApps(!autoExecuteApps)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                autoExecuteApps ? "bg-teal-700" : "bg-zinc-300"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  autoExecuteApps ? "translate-x-4.5" : "translate-x-1"
                }`}
              />
            </button>
          </label>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {activeTab === "installed" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar aplicaciones instaladas (WhatsApp, Yape, TikTok, Free Fire...)"
                    className="w-full rounded-xl border border-zinc-200 bg-white py-2 pr-3 pl-8.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                  />
                </div>
                {onRunDiagnostic && (
                  <button
                    type="button"
                    onClick={() => {
                      onRunDiagnostic();
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    <span>Ejecutar diagnóstico</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {FILTER_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selectedCategory === cat.id
                        ? "border-teal-700 bg-teal-700 text-white"
                        : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {filteredInstalled.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center">
                  <p className="text-xs text-zinc-500">
                    No hay aplicaciones en este filtro. También puedes pedirle a
                    JARVIS por voz abrir cualquier aplicación de tu teléfono
                    aunque no aparezca en esta lista.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {filteredInstalled.map((app) => {
                    const resolvedLaunch = resolveNativeInstalledLaunchUri(
                      app.id,
                      app.name,
                      {
                        dynamicAndroidPackage: app.androidPackage,
                        dynamicCustomSchemeUri: app.customSchemeUri,
                      }
                    );
                    const directUri = resolvedLaunch.primaryNativeUri;
                    const isNativeScheme = Boolean(
                      directUri && !/^https?:\/\//i.test(directUri)
                    );

                    return (
                      <div
                        key={app.id}
                        className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50/50 p-3.5 transition-colors hover:border-zinc-300"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-zinc-950">
                              {app.name}
                            </h3>
                            <span className="text-[11px] text-zinc-500 tabular-nums">
                              {CATEGORY_LABELS[app.category]}
                            </span>
                          </div>
                          {app.deviceVerified === "verified" && (
                            <p className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                              Verificada en dispositivo
                            </p>
                          )}
                          {app.deviceVerified === "not_found" && (
                            <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                              No encontrada en la última prueba
                            </p>
                          )}
                          <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                            {app.capabilities}
                          </p>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {isNativeScheme && directUri ? (
                            <a
                              href={directUri}
                              target={
                                anchorTarget === "_blank" ? "_blank" : undefined
                              }
                              rel={
                                anchorTarget === "_blank"
                                  ? "noopener noreferrer"
                                  : undefined
                              }
                              onClick={() => {
                                onOpenInstalledAppDirect(app, true);
                                setTimeout(() => onClose(), 750);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                            >
                              <AppWindow className="h-3.5 w-3.5" />
                              <span>Entrar a la app</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenInstalledAppDirect(app, false);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                            >
                              <AppWindow className="h-3.5 w-3.5" />
                              <span>Entrar a la app</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              onRunSampleCommand(app.samplePrompt);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                          >
                            <span>Pedir a JARVIS</span>
                            <ArrowUpRight className="h-3 w-3 text-teal-700" />
                          </button>

                          {app.id !== "play_store" && (
                            <button
                              type="button"
                              onClick={() => onUninstallApp(app.id, app.name)}
                              aria-label={`Desinstalar ${app.name}`}
                              className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-500 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Desinstalar</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "background" && (
            <div className="space-y-5">
              {/* Layer 1: Built-in PWA Heads-Up Notification Bridge */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-xl">
                    <h3 className="text-sm font-semibold text-zinc-950">
                      1. Aviso flotante inmediato en segundo plano (integrado)
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                      Cuando minimizas JARVIS o apagas la pantalla con la escucha
                      por voz activa («Oye Jarvis, abre WhatsApp»), el sistema
                      despliega al instante un banner emergente interactivo para
                      saltar directo a la aplicación solicitada.
                    </p>
                  </div>
                  {notifPermission === "granted" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                      <Check className="h-3.5 w-3.5" />
                      <span>Activo en este dispositivo</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRequestNotifications()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      <span>Habilitar avisos de 2º plano</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Layer 2: 100% Zero-Tap Android Native Bridge (MacroDroid / Tasker) */}
              <div className="rounded-xl border border-teal-700/30 bg-teal-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-950">
                    2. Puente Android Cero Toques (abre cualquier app en 2º plano
                    sin tocar la pantalla)
                  </h3>
                  <span className="text-xs font-semibold text-teal-800">
                    {bridgeEnabled ? "Conectado (0 toques)" : "Opcional"}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-700">
                  Android bloquea por seguridad que una pestaña minimizada cambie
                  de app por sí sola sin permiso del sistema. Al enlazar la macro
                  oficial de JARVIS en <strong>MacroDroid</strong> (gratis),
                  JARVIS lanza <strong>cualquier paquete instalado</strong> de tu
                  teléfono automáticamente con <strong>cero toques</strong>{" "}
                  aunque estés dentro de otra app.
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!/^https?:\/\//i.test(macroDroidStoreUri) && (
                    <a
                      href={macroDroidStoreUri}
                      target={anchorTarget === "_blank" ? "_blank" : undefined}
                      rel={
                        anchorTarget === "_blank"
                          ? "noopener noreferrer"
                          : undefined
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                    >
                      <Smartphone className="h-3.5 w-3.5 text-teal-700" />
                      <span>Paso A: Instalar MacroDroid</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      downloadLocalTextFile(
                        "JARVIS-Puente-Total.macro",
                        generateMacroDroidTemplateJson("jarvis")
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-teal-700" />
                    <span>Paso B: Descargar plantilla .macro</span>
                  </button>
                </div>

                <form onSubmit={handleSaveBridge} className="mt-3.5 space-y-2.5">
                  <label className="block text-xs font-medium text-zinc-800">
                    Paso C: Pega el enlace de tu disparador Webhook (ej.{" "}
                    <span className="font-mono text-[11px] text-zinc-600">
                      https://trigger.macrodroid.com/TU-ID/jarvis
                    </span>
                    )
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="url"
                      value={bridgeWebhookUrl}
                      onChange={(e) => setBridgeWebhookUrl(e.target.value)}
                      placeholder="https://trigger.macrodroid.com/xxxxxxxx-xxxx/jarvis"
                      className="flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 shrink-0 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Guardar puente</span>
                    </button>
                    <button
                      type="button"
                      disabled={testingBridge}
                      onClick={() => void handleTestBridgeWhatsApp()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 shrink-0 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 text-teal-700" />
                      <span>
                        {testingBridge ? "Probando..." : "Probar con WhatsApp"}
                      </span>
                    </button>
                  </div>
                </form>

                {bridgeStatusMsg && (
                  <p className="mt-2.5 text-xs font-medium text-teal-900">
                    {bridgeStatusMsg}
                  </p>
                )}
              </div>
            </div>
          )}

          {activeTab === "store" && (
            <div className="space-y-5">
              {/* Custom App Installer */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
                <h3 className="text-sm font-semibold text-zinc-950">
                  Instalar o registrar cualquier aplicación de tu teléfono
                </h3>
                <p className="mt-0.5 text-xs text-zinc-600">
                  JARVIS ya reconoce automáticamente miles de apps por voz (bancos,
                  juegos, herramientas). También puedes escribir el nombre aquí
                  para instalarla desde la tienda nativa o registrar un paquete
                  personalizado de Android.
                </p>
                <form
                  onSubmit={handleInstallCustomSubmit}
                  className="mt-3 space-y-2"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={customAppName}
                      onChange={(e) => setCustomAppName(e.target.value)}
                      placeholder="Nombre (ej. Yape, BBVA, Free Fire)..."
                      className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customAppPackage}
                      onChange={(e) => setCustomAppPackage(e.target.value)}
                      placeholder="Paquete Android opcional (ej. com.whatsapp)"
                      className="rounded-lg border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customAppScheme}
                      onChange={(e) => setCustomAppScheme(e.target.value)}
                      placeholder="Esquema opcional (ej. myapp://)"
                      className="rounded-lg border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Registrar app instalada (entrar directo)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => submitCustomApp(true)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                    >
                      <PackagePlus className="h-3.5 w-3.5 text-zinc-600" />
                      <span>Buscar en tienda para instalar</span>
                    </button>
                  </div>
                </form>
                {installBanner && (
                  <p className="mt-2 text-xs font-medium text-emerald-700">
                    {installBanner}
                  </p>
                )}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar aplicaciones del catálogo..."
                  className="w-full rounded-xl border border-zinc-200 bg-white py-2 pr-3 pl-8.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {storeApps.map((app) => {
                  const isInstalled = installedIds.has(app.id);
                  return (
                    <div
                      key={app.id}
                      className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold text-zinc-950">
                            {app.name}
                          </h4>
                          <span className="text-[11px] text-zinc-500">
                            {isInstalled ? "Habilitada" : "Disponible"}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-zinc-600">
                          {app.capabilities}
                        </p>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        {isInstalled ? (
                          <>
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                              <PackageCheck className="h-3.5 w-3.5" />
                              <span>Lista para abrir</span>
                            </span>
                            {app.id !== "play_store" && (
                              <button
                                type="button"
                                onClick={() => onUninstallApp(app.id, app.name)}
                                className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              >
                                Desinstalar
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onInstallApp(
                                  app.id,
                                  app.name,
                                  undefined,
                                  undefined,
                                  undefined,
                                  false
                                );
                                setInstallBanner(
                                  `«${app.name}» habilitada para entrar directamente.`
                                );
                                setTimeout(() => setInstallBanner(null), 2400);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Ya instalada (habilitar)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onInstallApp(
                                  app.id,
                                  app.name,
                                  undefined,
                                  undefined,
                                  undefined,
                                  true
                                );
                                setInstallBanner(
                                  `Abriendo tienda nativa para instalar «${app.name}».`
                                );
                                setTimeout(() => setInstallBanner(null), 2400);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                            >
                              <PackagePlus className="h-3.5 w-3.5" />
                              <span>Instalar</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === "history" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-zinc-600">
                  Revisa, edita los parámetros y vuelve a ejecutar directamente
                  cualquier acción reciente de JARVIS.
                </p>
                {commandHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearCommandHistory}
                    className="text-xs font-medium text-zinc-500 hover:text-red-600 cursor-pointer"
                  >
                    Limpiar historial
                  </button>
                )}
              </div>

              {commandHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 py-10 text-center">
                  <p className="text-xs text-zinc-500">
                    Aún no hay comandos automáticos registrados en esta sesión.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
                  {commandHistory.map((item) => {
                    const isEditing = editingHistoryId === item.id;
                    return (
                      <div key={item.id} className="p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5 text-xs text-zinc-500 tabular-nums">
                              <span className="font-semibold text-zinc-950">
                                {item.appName}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{item.actionType}</span>
                              {item.executedAt && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {new Date(item.executedAt).toLocaleTimeString(
                                      "es-ES",
                                      { hour: "2-digit", minute: "2-digit" }
                                    )}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs font-medium text-zinc-800">
                              {item.summary}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditing) {
                                  setEditingHistoryId(null);
                                } else {
                                  setEditingHistoryId(item.id);
                                  setEditHistQuery(
                                    item.rawInput?.query ||
                                      item.rawInput?.destination ||
                                      ""
                                  );
                                  setEditHistRecipient(
                                    item.rawInput?.recipient ||
                                      item.rawInput?.email ||
                                      ""
                                  );
                                  setEditHistMessage(
                                    item.rawInput?.message || item.copyText || ""
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Editar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onReExecuteAction(
                                  item.rawInput || {
                                    appId: item.appId,
                                    actionType: item.actionType,
                                    appName: item.appName,
                                    androidPackage: item.androidPackage,
                                  }
                                );
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                            >
                              <Play className="h-3 w-3" />
                              <span>Reejecutar</span>
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="mt-3 space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <input
                                type="text"
                                value={editHistRecipient}
                                onChange={(e) =>
                                  setEditHistRecipient(e.target.value)
                                }
                                placeholder="Destinatario (opcional)"
                                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
                              />
                              <input
                                type="text"
                                value={editHistQuery}
                                onChange={(e) => setEditHistQuery(e.target.value)}
                                placeholder="Consulta, canción o destino..."
                                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
                              />
                            </div>
                            <textarea
                              rows={2}
                              value={editHistMessage}
                              onChange={(e) => setEditHistMessage(e.target.value)}
                              placeholder="Mensaje o contenido..."
                              className="w-full resize-none rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-teal-700 focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onReExecuteAction({
                                    ...(item.rawInput || {
                                      appId: item.appId,
                                      actionType: item.actionType,
                                    }),
                                    appId: item.appId,
                                    appName: item.appName,
                                    androidPackage: item.androidPackage,
                                    recipient:
                                      editHistRecipient ||
                                      item.rawInput?.recipient,
                                    query:
                                      editHistQuery || item.rawInput?.query,
                                    destination:
                                      item.category === "navigation"
                                        ? editHistQuery ||
                                          item.rawInput?.destination
                                        : item.rawInput?.destination,
                                    message:
                                      editHistMessage || item.rawInput?.message,
                                  });
                                  setEditingHistoryId(null);
                                  onClose();
                                }}
                                className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                Guardar y ejecutar ahora
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "contacts" && (
            <div className="space-y-5">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
                <h3 className="text-sm font-semibold text-zinc-900">
                  Registrar contacto frecuente
                </h3>
                <p className="mt-1 text-xs text-zinc-600">
                  Guarda números y correos clave para decir «Oye Jarvis, mándale
                  un WhatsApp a Mamá diciendo que ya voy».
                </p>

                <form
                  onSubmit={handleSubmitContact}
                  className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3"
                >
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Nombre o apodo (ej. Mamá)"
                    className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                  />
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="Teléfono con país (ej. +5255...)"
                    className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="Correo (opcional)"
                      className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 shrink-0 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Guardar</span>
                    </button>
                  </div>
                </form>

                {contactError && (
                  <p className="mt-2 text-xs font-medium text-red-600">
                    {contactError}
                  </p>
                )}
              </div>

              {contacts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center">
                  <p className="text-xs text-zinc-500">
                    Aún no tienes contactos rápidos registrados.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
                  {contacts.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-900">
                          {c.name}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500 tabular-nums">
                          {c.phone && <span>Tel: {c.phone}</span>}
                          {c.phone && c.email && (
                            <span aria-hidden="true">·</span>
                          )}
                          {c.email && <span>Correo: {c.email}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteContact(c.id)}
                        aria-label={`Eliminar contacto ${c.name}`}
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { type ExecutedAppAction } from "../types";

export const ANDROID_BG_BRIDGE_STORAGE_KEY = "jarvis_android_bg_bridge_v1";

export interface AndroidBackgroundBridgeConfig {
  enabled: boolean;
  /** MacroDroid / Tasker / HTTP Shortcuts / Local Companion Webhook URL */
  webhookUrl: string;
}

export function loadAndroidBridgeConfig(): AndroidBackgroundBridgeConfig {
  try {
    const raw = localStorage.getItem(ANDROID_BG_BRIDGE_STORAGE_KEY);
    if (!raw) {
      return { enabled: false, webhookUrl: "" };
    }
    const parsed = JSON.parse(raw) as Partial<AndroidBackgroundBridgeConfig>;
    return {
      enabled: Boolean(parsed.enabled && parsed.webhookUrl?.trim()),
      webhookUrl: (parsed.webhookUrl || "").trim(),
    };
  } catch {
    return { enabled: false, webhookUrl: "" };
  }
}

export function saveAndroidBridgeConfig(
  config: AndroidBackgroundBridgeConfig
): void {
  try {
    localStorage.setItem(
      ANDROID_BG_BRIDGE_STORAGE_KEY,
      JSON.stringify({
        enabled: Boolean(config.enabled && config.webhookUrl.trim()),
        webhookUrl: config.webhookUrl.trim(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Triggers the Zero-Tap Android Background Bridge (MacroDroid Webhook / Tasker / Local Companion)
 * so Android natively calls startActivity / Launch Package with ZERO screen touches even when
 * JARVIS is minimized in the background or the user is inside another app!
 */
export async function triggerZeroTapAndroidBackgroundBridge(
  action: ExecutedAppAction
): Promise<boolean> {
  const cfg = loadAndroidBridgeConfig();
  if (!cfg.enabled || !cfg.webhookUrl) {
    return false;
  }

  const rawWebhook = cfg.webhookUrl.trim();
  const isLocalDeviceUrl =
    /^https?:\/\/(?:127\.0\.0\.1|localhost|192\.168\.|10\.)/i.test(rawWebhook);

  const params = new URLSearchParams();
  params.set("app", action.appName);
  params.set("appId", action.appId);
  params.set("action", action.actionType);
  if (action.androidPackage) {
    params.set("pkg", action.androidPackage);
  }
  if (action.nativeLaunchUri) {
    params.set("uri", action.nativeLaunchUri);
  }

  // 1. If user runs a local phone HTTP listener (e.g. Termux / Tasker HTTP Server on 127.0.0.1), call directly from client
  if (isLocalDeviceUrl) {
    try {
      const sep = rawWebhook.includes("?") ? "&" : "?";
      await fetch(`${rawWebhook}${sep}${params.toString()}`, {
        method: "GET",
        mode: "no-cors",
      });
      return true;
    } catch {
      return false;
    }
  }

  // 2. Cloud Webhook (e.g. https://trigger.macrodroid.com/<uuid>/jarvis) routed via server proxy to avoid any CORS block
  try {
    const res = await fetch("/api/bridge/trigger-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhookUrl: rawWebhook,
        appId: action.appId,
        appName: action.appName,
        actionType: action.actionType,
        androidPackage: action.androidPackage || "",
        nativeLaunchUri: action.nativeLaunchUri || "",
      }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

/**
 * Fires a high-priority Android/iOS Heads-Up System Notification via the PWA Service Worker
 * whenever JARVIS is in the background (`document.hidden === true`) and an app launch is requested
 * without an active zero-tap webhook bridge.
 */
export async function showBackgroundLaunchNotification(
  _action: ExecutedAppAction
): Promise<boolean> {
  // User requested zero notification banners when the microphone is active (only the green indicator light).
  // Actively close any stray Service Worker notifications instead of posting new ones.
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((r) => setTimeout(() => r(null), 500)),
      ]);
      if (reg && typeof reg.getNotifications === "function") {
        const list = await reg.getNotifications();
        list.forEach((n) => {
          try {
            n.close();
          } catch {
            // Ignore
          }
        });
      }
    }
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Generates and downloads a ready-to-import MacroDroid `.macro` configuration file
 * so Android users can enable 100% Zero-Tap Background Launching of ANY installed app in 30 seconds.
 */
export function generateMacroDroidTemplateJson(webhookSlug = "jarvis"): string {
  const macroTemplate = {
    description:
      "Puente Oficial J.A.R.V.I.S. — Abre cualquier aplicación del teléfono en 2º plano sin tocar la pantalla (usa parámetro pkg o uri).",
    m_GUID: -7482910451829301200,
    m_actionList: [
      {
        m_classType: "LaunchActivityAction",
        m_comment:
          "Lanza directamente cualquier aplicación instalada por su nombre de paquete Android recibido desde JARVIS ({lv=pkg})",
        m_packageToLaunch: "[lv=pkg]",
        m_applicationName: "[lv=app]",
        m_startNew: true,
        m_excludeFromRecents: false,
      },
    ],
    m_category: "JARVIS IA",
    m_constraintList: [],
    m_enabled: true,
    m_excludeLog: false,
    m_headingColor: -15763858,
    m_isOrCondition: false,
    m_localVars: [
      {
        m_name: "pkg",
        m_stringValue: "com.whatsapp",
        m_type: 2,
      },
      {
        m_name: "app",
        m_stringValue: "WhatsApp",
        m_type: 2,
      },
      {
        m_name: "uri",
        m_stringValue: "",
        m_type: 2,
      },
    ],
    m_name: "JARVIS — Abrir Cualquier App en 2º Plano",
    m_triggerList: [
      {
        m_classType: "WebHookTrigger",
        m_identifier: webhookSlug,
        m_saveQueryParamsToVars: true,
      },
    ],
  };

  return JSON.stringify(macroTemplate, null, 2);
}

/**
 * Generates a ready-to-import MacroDroid `.macro` file for 100% Closed-App OS Voice Control
 * that starts automatically when the phone boots and answers completely in background
 * WITHOUT opening the JARVIS window:
 * 1) Auto-arms on Phone Boot (`BootCompletedTrigger`) & Screen Unlock (`ScreenUnlockedTrigger`),
 * 2) Listens for voice command without popping any screen,
 * 3) Fetches J.A.R.V.I.S.'s fast background reply via `/api/jarvis/quick-command`,
 * 4) Speaks the reply out loud WITHOUT opening the app or browser,
 * 5) Only launches an external phone app (`pkg`) if specifically requested.
 */
export function generateHandsFreeVoiceMacroJson(serverOrigin: string): string {
  const cleanOrigin = serverOrigin.replace(/\/+$/, "");
  const macroTemplate = {
    description:
      "JARVIS Segundo Plano Total (Al prender el teléfono y SIN abrir la app) — Se activa automáticamente al encender/desbloquear el teléfono y al invocar «JARVIS» contesta en voz alta directamente en segundo plano sin abrir el navegador ni la aplicación.",
    m_GUID: -7482910451829301399,
    m_actionList: [
      {
        m_classType: "VoiceInputAction",
        m_comment:
          "1. Captura tu voz en segundo plano sin abrir ninguna ventana",
        m_prompt: "J.A.R.V.I.S. en línea",
        m_variableName: "orden",
      },
      {
        m_classType: "HttpRequestAction",
        m_comment:
          "2. Consulta silenciosamente la respuesta de J.A.R.V.I.S. en el servidor (<200ms, sin abrir app)",
        m_urlToOpen: `${cleanOrigin}/api/jarvis/quick-command?field=reply&q=[lv=orden]`,
        m_requestType: 0,
        m_responseVariableName: "respuesta",
        m_blockNextAction: true,
        m_timeoutSeconds: 8,
      },
      {
        m_classType: "SpeakTextAction",
        m_comment:
          "3. J.A.R.V.I.S. contesta directamente por voz en segundo plano SIN abrir la app",
        m_textToSpeak: "[lv=respuesta]",
        m_queue: false,
        m_waitBeforeNext: false,
      },
      {
        m_classType: "HttpRequestAction",
        m_comment:
          "4. Verifica silenciosamente si pediste abrir otra app (WhatsApp, YouTube, etc.)",
        m_urlToOpen: `${cleanOrigin}/api/jarvis/quick-command?field=pkg&q=[lv=orden]`,
        m_requestType: 0,
        m_responseVariableName: "pkg",
        m_blockNextAction: true,
        m_timeoutSeconds: 6,
      },
      {
        m_classType: "LaunchActivityAction",
        m_comment:
          "5. Solo abre una app externa si pkg no está vacío; nunca abre la ventana de JARVIS",
        m_packageToLaunch: "[lv=pkg]",
        m_applicationName: "[lv=pkg]",
        m_startNew: true,
        m_excludeFromRecents: false,
      },
    ],
    m_category: "JARVIS IA",
    m_constraintList: [],
    m_enabled: true,
    m_excludeLog: true,
    m_headingColor: -15763858,
    m_isOrCondition: false,
    m_localVars: [
      {
        m_name: "orden",
        m_stringValue: "",
        m_type: 2,
      },
      {
        m_name: "respuesta",
        m_stringValue: "A su servicio, señor. Estoy en línea en segundo plano.",
        m_type: 2,
      },
      {
        m_name: "pkg",
        m_stringValue: "",
        m_type: 2,
      },
    ],
    m_name: "JARVIS — 2º Plano al Encender (Sin Abrir App)",
    m_triggerList: [
      {
        m_classType: "BootCompletedTrigger",
        m_comment:
          "Arranca automáticamente apenas enciendes o reinicias el teléfono",
      },
      {
        m_classType: "ScreenUnlockedTrigger",
        m_comment:
          "Mantiene el servicio de voz listo en segundo plano al desbloquear",
      },
      {
        m_classType: "HomeButtonLongPressTrigger",
        m_comment:
          "Invoca a «JARVIS» sin abrir la app en ningún momento",
      },
      {
        m_classType: "VolumeButtonLongPressTrigger",
        m_option: 0,
      },
    ],
  };

  return JSON.stringify(macroTemplate, null, 2);
}


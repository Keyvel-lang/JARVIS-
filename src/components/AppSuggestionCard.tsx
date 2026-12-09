import { Check, HelpCircle, Smartphone, X } from "lucide-react";
import { type AppMatchCandidate, type AppSuggestionPrompt } from "../types";

interface AppSuggestionCardProps {
  prompt: AppSuggestionPrompt;
  onConfirmCandidate: (
    prompt: AppSuggestionPrompt,
    candidate: AppMatchCandidate
  ) => void;
  onDismiss: (prompt: AppSuggestionPrompt) => void;
}

function actionVerbLabel(actionType: string): string {
  if (actionType === "install_app") return "instalar";
  if (actionType === "uninstall_app") return "desinstalar";
  return "abrir";
}

export function AppSuggestionCard({
  prompt,
  onConfirmCandidate,
  onDismiss,
}: AppSuggestionCardProps) {
  const best = prompt.candidates[0];
  const others = prompt.candidates.slice(1, 3);
  const verb = actionVerbLabel(prompt.originalActionType);

  const resolvedCandidate = prompt.resolvedAppId
    ? prompt.candidates.find((c) => c.appId === prompt.resolvedAppId)
    : undefined;

  return (
    <div className="my-3 rounded-xl border border-teal-700/30 bg-teal-50/40 p-4">
      <div className="flex items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-teal-700/20 bg-white">
          <HelpCircle className="h-4 w-4 text-teal-700" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-zinc-950">
            ¿Esta es la aplicación que quiso decir, señor?
          </p>
          <p className="mt-0.5 text-xs text-zinc-600">
            Escuché o leí{" "}
            <span className="font-medium text-zinc-900">
              «{prompt.spokenQuery}»
            </span>
            . Confirme con un toque o responda por voz («sí», «no» o «la segunda»).
          </p>
        </div>
      </div>

      {prompt.resolvedAppId ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-medium text-emerald-800">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>
            Confirmado: ejecutando «
            {resolvedCandidate?.appName || prompt.resolvedAppId}».
          </span>
        </div>
      ) : prompt.dismissed ? (
        <div className="mt-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-600">
          Sugerencia descartada. Indíqueme el nombre exacto de la aplicación o
          pida un diagnóstico.
        </div>
      ) : (
        <div className="mt-3.5 space-y-2.5">
          {best && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-950">
                  {best.appName}
                </p>
                <p className="text-[11px] text-zinc-500">
                  {best.deviceVerified === "verified"
                    ? "Verificada en dispositivo"
                    : best.isInstalled
                      ? "Habilitada en tu lista"
                      : "Catálogo del sistema"}
                  {best.androidPackage ? ` · ${best.androidPackage}` : ""}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onConfirmCandidate(prompt, best)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>
                  Sí, {verb} {best.appName}
                </span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {others.map((alt) => (
              <button
                key={alt.appId}
                type="button"
                onClick={() => onConfirmCandidate(prompt, alt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5 text-teal-700" />
                <span>
                  {verb === "abrir" ? "Abrir" : "Elegir"} {alt.appName}
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => onDismiss(prompt)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 whitespace-nowrap cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>No, es otra aplicación</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

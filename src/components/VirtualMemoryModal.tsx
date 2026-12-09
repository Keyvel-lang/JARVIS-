import { useMemo, useState } from "react";
import {
  Brain,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { VirtualMemoryCategory, VirtualMemoryItem } from "../types";

interface VirtualMemoryModalProps {
  memories: VirtualMemoryItem[];
  isOnline: boolean;
  onAddMemory: (content: string, category: VirtualMemoryCategory, pinned: boolean) => void;
  onTogglePin: (id: string) => void;
  onDeleteMemory: (id: string) => void;
  onClearAll: () => void;
  onConsolidate: () => Promise<number>;
  onClose: () => void;
}

const CATEGORY_META: Record<
  VirtualMemoryCategory,
  { label: string; badgeClass: string }
> = {
  identity: {
    label: "Identidad",
    badgeClass: "bg-teal-50 text-teal-900 border-teal-700/20",
  },
  instruction: {
    label: "Regla fija",
    badgeClass: "bg-zinc-900 text-white border-zinc-900",
  },
  preference: {
    label: "Preferencia",
    badgeClass: "bg-sky-50 text-sky-900 border-sky-700/20",
  },
  project: {
    label: "Proyecto",
    badgeClass: "bg-amber-50 text-amber-900 border-amber-700/20",
  },
  fact: {
    label: "Hecho",
    badgeClass: "bg-zinc-100 text-zinc-800 border-zinc-300",
  },
};

export function VirtualMemoryModal({
  memories,
  isOnline,
  onAddMemory,
  onTogglePin,
  onDeleteMemory,
  onClearAll,
  onConsolidate,
  onClose,
}: VirtualMemoryModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<
    "all" | VirtualMemoryCategory
  >("all");
  const [newContent, setNewContent] = useState("");
  const [newCategory, setNewCategory] =
    useState<VirtualMemoryCategory>("preference");
  const [newPinned, setNewPinned] = useState(true);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.content.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [memories, searchQuery, selectedCategory]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    onAddMemory(newContent.trim(), newCategory, newPinned);
    setNewContent("");
    setStatusMessage("Recuerdo guardado en la Memoria Virtual.");
  };

  const handleConsolidate = async () => {
    if (isConsolidating || memories.length < 2) return;
    setIsConsolidating(true);
    setStatusMessage(null);
    try {
      const reducedCount = await onConsolidate();
      setStatusMessage(
        reducedCount > 0
          ? `Memoria optimizada: se consolidaron ${reducedCount} registro(s) redundantes.`
          : "La Memoria Virtual ya está optimizada y libre de duplicados."
      );
    } catch {
      setStatusMessage("No se pudo consolidar en este momento.");
    } finally {
      setIsConsolidating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Brain className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-zinc-950">
                Memoria Virtual de J.A.R.V.I.S.
              </h2>
              <p className="text-xs text-zinc-500">
                {memories.length} recuerdo(s) persistentes entre todas tus
                conversaciones (online y sin conexión)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar memoria virtual"
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add Memory Form */}
        <form
          onSubmit={handleSubmit}
          className="border-b border-zinc-200 bg-zinc-50/70 px-5 py-3.5"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Ej: Mi proyecto usa React + TypeScript, o respóndeme siempre con ejemplos prácticos..."
              className="flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
            />
            <select
              value={newCategory}
              onChange={(e) =>
                setNewCategory(e.target.value as VirtualMemoryCategory)
              }
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-800 focus:border-teal-700 focus:outline-none"
            >
              <option value="identity">Identidad</option>
              <option value="instruction">Regla fija</option>
              <option value="preference">Preferencia</option>
              <option value="project">Proyecto</option>
              <option value="fact">Hecho</option>
            </select>
            <button
              type="submit"
              disabled={!newContent.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Guardar</span>
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 cursor-pointer">
              <input
                type="checkbox"
                checked={newPinned}
                onChange={(e) => setNewPinned(e.target.checked)}
                className="rounded border-zinc-300 text-teal-700 focus:ring-teal-700"
              />
              <span>Fijar siempre en cada consulta</span>
            </label>
            <span className="text-[11px] text-zinc-500">
              También puedes decir: «JARVIS, recuerda que...»
            </span>
          </div>
        </form>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-5 py-3">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: "Todas" },
                { id: "identity", label: "Identidad" },
                { id: "instruction", label: "Reglas" },
                { id: "preference", label: "Preferencias" },
                { id: "project", label: "Proyectos" },
                { id: "fact", label: "Hechos" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedCategory(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  selectedCategory === tab.id
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar recuerdo..."
              className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pr-3 pl-8 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        {statusMessage && (
          <div className="border-b border-teal-700/15 bg-teal-50/75 px-5 py-2 text-xs font-medium text-teal-900">
            {statusMessage}
          </div>
        )}

        {/* Memory List */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {filteredMemories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 px-6 py-10 text-center">
              <Brain className="mx-auto mb-2.5 h-7 w-7 text-zinc-400" />
              <p className="text-sm font-semibold text-zinc-800">
                {memories.length === 0
                  ? "Memoria Virtual lista para aprender sobre ti"
                  : "No hay coincidencias con tu filtro"}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                J.A.R.V.I.S. guarda automáticamente datos importantes, reglas y
                preferencias mientras conversas, o puedes añadirlos arriba.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredMemories.map((item) => {
                const meta = CATEGORY_META[item.category];
                return (
                  <div
                    key={item.id}
                    className="group flex items-start justify-between gap-3 rounded-xl border border-zinc-200 bg-white p-3.5 transition-colors hover:border-zinc-300"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        {item.pinned && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700">
                            <Pin className="h-3 w-3" />
                            <span>Fijado</span>
                          </span>
                        )}
                        <span className="text-[11px] text-zinc-400 tabular-nums">
                          {new Date(item.updatedAt).toLocaleDateString("es-ES")}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-zinc-900">
                        {item.content}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTogglePin(item.id)}
                        title={
                          item.pinned
                            ? "Quitar fijación permanente"
                            : "Fijar siempre en contexto"
                        }
                        className={`rounded-lg p-1.5 transition-colors cursor-pointer ${
                          item.pinned
                            ? "bg-teal-50 text-teal-700 hover:bg-teal-100"
                            : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
                        }`}
                      >
                        {item.pinned ? (
                          <Pin className="h-3.5 w-3.5" />
                        ) : (
                          <PinOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMemory(item.id)}
                        title="Eliminar recuerdo"
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConsolidate()}
              disabled={isConsolidating || memories.length < 2}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-teal-700" />
              <span>
                {isConsolidating
                  ? "Optimizando..."
                  : isOnline
                    ? "Consolidar con IA"
                    : "Deduplicar local"}
              </span>
            </button>
            {memories.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Vaciar memoria</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-zinc-900 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

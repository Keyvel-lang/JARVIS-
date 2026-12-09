import { useState } from "react";
import {
  Brain,
  Download,
  Grid,
  MessageSquarePlus,
  Plus,
  Radar,
  Radio,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { type AIPersona, type Conversation } from "../types";

interface SidebarProps {
  personas: AIPersona[];
  activePersonaId: string;
  conversations: Conversation[];
  activeConversationId: string | null;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectPersona: (personaId: string) => void;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onOpenCreatePersona: () => void;
  onOpenEditPersona: (persona: AIPersona) => void;
  onOpenAppsModal: () => void;
  onOpenMemoryModal: () => void;
  virtualMemoriesCount?: number;
  onOpenPhoneTrackerModal: () => void;
  onOpenHandsFreeModal: () => void;
  onOpenInstallModal: () => void;
  isInstalled?: boolean;
}

function formatRelativeDate(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return date.toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return date.toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
  });
}

export function Sidebar({
  personas,
  activePersonaId,
  conversations,
  activeConversationId,
  isOpenMobile,
  onCloseMobile,
  onSelectPersona,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onOpenCreatePersona,
  onOpenEditPersona,
  onOpenAppsModal,
  onOpenMemoryModal,
  virtualMemoriesCount = 0,
  onOpenPhoneTrackerModal,
  onOpenHandsFreeModal,
  onOpenInstallModal,
  isInstalled = false,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filteredConversations = conversations.filter((conv) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      conv.title.toLowerCase().includes(q) ||
      conv.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  const content = (
    <aside className="flex h-full w-[276px] flex-col border-r border-zinc-200 bg-zinc-100/75 select-none">
      {/* Brand + Mobile Close */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <button
          type="button"
          onClick={onNewConversation}
          className="font-display text-xl font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer text-left"
        >
          JARVIS
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 lg:hidden cursor-pointer"
          aria-label="Cerrar menú lateral"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Action: New Chat */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <MessageSquarePlus className="h-4 w-4" />
          <span>Nueva conversación</span>
        </button>
      </div>

      {/* Search Filter */}
      <div className="px-3 pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar conversaciones..."
            className="w-full rounded-lg border border-zinc-200/90 bg-white py-1.5 pr-3 pl-8 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-teal-700 focus:outline-none"
          />
        </div>
      </div>

      {/* Scrollable Workspace Navigation */}
      <div className="flex-1 space-y-6 overflow-y-auto px-3 py-2">
        {/* AI Personas Section */}
        <div>
          <div className="mb-2 flex items-center justify-between px-1.5">
            <span className="text-xs font-semibold text-zinc-500">
              Asistentes de IA
            </span>
            <button
              type="button"
              onClick={onOpenCreatePersona}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Crear IA</span>
            </button>
          </div>

          <div className="space-y-1">
            {personas.map((persona) => {
              const isSelected = persona.id === activePersonaId;
              return (
                <div
                  key={persona.id}
                  className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition-colors ${
                    isSelected
                      ? "bg-white text-zinc-950 border border-zinc-200/90"
                      : "text-zinc-700 hover:bg-zinc-200/55 border border-transparent"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPersona(persona.id);
                      onCloseMobile();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-semibold ${
                        isSelected
                          ? "bg-teal-700 text-white"
                          : "bg-zinc-200/80 text-zinc-700"
                      }`}
                    >
                      {persona.monogram}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">
                        {persona.name}
                      </p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {persona.tagline}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenEditPersona(persona)}
                    title="Configurar IA"
                    aria-label={`Configurar ${persona.name}`}
                    className="ml-1 rounded-md p-1 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-100 hover:text-zinc-800 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Conversation History */}
        <div>
          <div className="mb-2 px-1.5">
            <span className="text-xs font-semibold text-zinc-500">
              Historial reciente
            </span>
          </div>

          {filteredConversations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 px-3 py-5 text-center">
              <p className="text-xs text-zinc-500">
                {searchQuery.trim()
                  ? "Sin resultados para tu búsqueda."
                  : "Tus conversaciones aparecerán aquí automáticamente."}
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredConversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const persona = personas.find((p) => p.id === conv.personaId);
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition-colors ${
                      isActive
                        ? "bg-white text-zinc-950 border border-zinc-200/90"
                        : "text-zinc-700 hover:bg-zinc-200/55 border border-transparent"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onCloseMobile();
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="truncate text-xs font-medium text-zinc-900">
                        {conv.title}
                      </p>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 tabular-nums">
                        <span className="truncate">
                          {persona?.name || "JARVIS"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">
                          {formatRelativeDate(conv.updatedAt)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(conv.id)}
                      aria-label={`Eliminar ${conv.title}`}
                      className="ml-1 rounded-md p-1 text-zinc-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Sidebar Footer: Hands-Free Voice, Connected Apps & App Install */}
      <div className="space-y-2 border-t border-zinc-200/80 p-3">
        <button
          type="button"
          onClick={() => {
            onOpenHandsFreeModal();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-teal-700/30 bg-teal-50/75 px-3 py-2 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Radio className="h-3.5 w-3.5 text-teal-700" />
          <span>Voz «JARVIS» sin abrir app</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenPhoneTrackerModal();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-teal-700/30 bg-white px-3 py-2 text-xs font-semibold text-zinc-900 transition-colors hover:bg-teal-50/60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Radar className="h-3.5 w-3.5 text-teal-700" />
          <span>Rastreo GPS y ubicación exacta</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenMemoryModal();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-teal-700/25 bg-white px-3 py-2 text-xs font-semibold text-zinc-900 transition-colors hover:bg-teal-50/60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Brain className="h-3.5 w-3.5 text-teal-700" />
          <span>
            Memoria Virtual
            {virtualMemoriesCount > 0 ? ` (${virtualMemoriesCount})` : ""}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenAppsModal();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Grid className="h-3.5 w-3.5 text-teal-700" />
          <span>Aplicaciones y contactos</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenInstallModal();
            onCloseMobile();
          }}
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            isInstalled
              ? "border border-zinc-200 bg-white font-medium text-zinc-800 hover:bg-zinc-50"
              : "bg-zinc-900 text-white hover:bg-zinc-800"
          }`}
        >
          <Download
            className={`h-3.5 w-3.5 ${
              isInstalled ? "text-teal-700" : "text-white"
            }`}
          />
          <span>
            {isInstalled ? "Descargar paquete / Audio" : "Instalar JARVIS como app"}
          </span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop Permanent Sidebar */}
      <div className="hidden lg:block lg:h-full lg:shrink-0">{content}</div>

      {/* Mobile Slide-Over Sidebar */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}

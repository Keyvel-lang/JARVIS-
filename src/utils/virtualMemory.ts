import type {
  Conversation,
  VirtualMemoryCategory,
  VirtualMemoryItem,
} from "../types.ts";

const STORAGE_VIRTUAL_MEMORY_KEY = "jarvis_virtual_memory_v1";
const MAX_VIRTUAL_MEMORIES = 180;

const SPANISH_STOPWORDS = new Set([
  "el",
  "la",
  "los",
  "las",
  "un",
  "una",
  "unos",
  "unas",
  "de",
  "del",
  "al",
  "a",
  "en",
  "y",
  "o",
  "que",
  "es",
  "son",
  "con",
  "por",
  "para",
  "mi",
  "mis",
  "tu",
  "tus",
  "su",
  "sus",
  "me",
  "te",
  "se",
  "le",
  "lo",
  "como",
  "sobre",
  "esto",
  "esta",
  "ese",
  "esa",
  "eso",
  "hoy",
  "ahora",
  "ya",
  "mas",
  "muy",
  "pero",
  "sin",
  "si",
  "no",
  "jarvis",
  "senor",
  "recuerda",
  "memoria",
  "porfa",
  "favor",
  "hola",
]);

export function normalizeMemoryText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\sáéíóúñ+.#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSignificant(raw: string): string[] {
  const norm = normalizeMemoryText(raw);
  return norm
    .split(" ")
    .filter((w) => w.length >= 2 && !SPANISH_STOPWORDS.has(w));
}

export function loadVirtualMemories(): VirtualMemoryItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_VIRTUAL_MEMORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VirtualMemoryItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function persistVirtualMemories(items: VirtualMemoryItem[]): void {
  try {
    localStorage.setItem(
      STORAGE_VIRTUAL_MEMORY_KEY,
      JSON.stringify(items.slice(0, MAX_VIRTUAL_MEMORIES))
    );
  } catch {
    // Ignore storage quota limits
  }
}

export function classifyMemoryCategory(text: string): VirtualMemoryCategory {
  const norm = normalizeMemoryText(text);
  if (
    /\b(?:me llamo|mi nombre|soy\s+(?:un|una|el|la)?\s*[a-z]|tengo\s+\d+\s+anos|vivo en|naci en|trabajo como|mi correo|mi telefono|mi cumpleanos)\b/.test(
      norm
    )
  ) {
    return "identity";
  }
  if (
    /\b(?:siempre\s+(?:responde|dime|usa|escribe|hablame|explica)|nunca\s+(?:uses|digas|hagas)|a partir de ahora|regla|cuando te pida|formato preferido)\b/.test(
      norm
    )
  ) {
    return "instruction";
  }
  if (
    /\b(?:prefiero|me gusta|me encanta|odio|no me gusta|mi favorito|suelo usar|uso principalmente)\b/.test(
      norm
    )
  ) {
    return "preference";
  }
  if (
    /\b(?:proyecto|estoy construyendo|estoy creando|estoy desarrollando|mi app|mi negocio|mi empresa|meta|objetivo|examen|tesis|curso)\b/.test(
      norm
    )
  ) {
    return "project";
  }
  return "fact";
}

function extractTagsFromText(text: string, category: VirtualMemoryCategory): string[] {
  const tokens = Array.from(new Set(tokenizeSignificant(text)));
  return [category, ...tokens.slice(0, 5)];
}

function jaccardSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function upsertVirtualMemory(
  existing: VirtualMemoryItem[],
  candidate: {
    content: string;
    category?: VirtualMemoryCategory;
    tags?: string[];
    importance?: 1 | 2 | 3;
    pinned?: boolean;
    sourceConversationId?: string;
  }
): { items: VirtualMemoryItem[]; savedItem: VirtualMemoryItem; isUpdate: boolean } {
  const cleanContent = candidate.content.trim().replace(/\s+/g, " ");
  const category = candidate.category || classifyMemoryCategory(cleanContent);
  const newTokens = tokenizeSignificant(cleanContent);
  const normNew = normalizeMemoryText(cleanContent);
  const now = Date.now();

  let matchedIndex = -1;
  let bestScore = 0;
  for (let i = 0; i < existing.length; i++) {
    const item = existing[i];
    const normOld = normalizeMemoryText(item.content);
    if (
      normOld === normNew ||
      (normNew.length >= 10 && normOld.includes(normNew)) ||
      (normOld.length >= 10 && normNew.includes(normOld))
    ) {
      matchedIndex = i;
      bestScore = 1;
      break;
    }
    if (item.category === category) {
      const sim = jaccardSimilarity(newTokens, tokenizeSignificant(item.content));
      if (sim > 0.68 && sim > bestScore) {
        bestScore = sim;
        matchedIndex = i;
      }
    }
  }

  const tags =
    candidate.tags && candidate.tags.length > 0
      ? Array.from(new Set(candidate.tags.map((t) => normalizeMemoryText(t)).filter(Boolean))).slice(0, 6)
      : extractTagsFromText(cleanContent, category);

  if (matchedIndex >= 0) {
    const prev = existing[matchedIndex];
    const updated: VirtualMemoryItem = {
      ...prev,
      content: cleanContent,
      category,
      tags: Array.from(new Set([...prev.tags, ...tags])).slice(0, 8),
      importance: Math.max(prev.importance, candidate.importance ?? 2) as 1 | 2 | 3,
      pinned: candidate.pinned ?? prev.pinned,
      sourceConversationId: candidate.sourceConversationId ?? prev.sourceConversationId,
      updatedAt: now,
      accessCount: prev.accessCount + 1,
    };
    const next = [...existing];
    next[matchedIndex] = updated;
    next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
    return { items: next, savedItem: updated, isUpdate: true };
  }

  const created: VirtualMemoryItem = {
    id: `mem-${now}-${Math.random().toString(36).slice(2, 7)}`,
    category,
    content: cleanContent,
    tags,
    importance: candidate.importance ?? (category === "instruction" || category === "identity" ? 3 : 2),
    pinned: candidate.pinned ?? category === "instruction",
    sourceConversationId: candidate.sourceConversationId,
    createdAt: now,
    updatedAt: now,
    accessCount: 1,
  };

  const next = [created, ...existing]
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt)
    .slice(0, MAX_VIRTUAL_MEMORIES);

  return { items: next, savedItem: created, isUpdate: false };
}

export function deleteVirtualMemoryByQuery(
  existing: VirtualMemoryItem[],
  query: string
): { items: VirtualMemoryItem[]; removed: VirtualMemoryItem[] } {
  const qTokens = tokenizeSignificant(query);
  const normQ = normalizeMemoryText(query);
  if (!normQ) return { items: existing, removed: [] };

  const kept: VirtualMemoryItem[] = [];
  const removed: VirtualMemoryItem[] = [];

  for (const item of existing) {
    const normItem = normalizeMemoryText(item.content);
    const directMatch = normItem.includes(normQ) || (normQ.length >= 5 && normQ.includes(normItem));
    const overlap = jaccardSimilarity(qTokens, tokenizeSignificant(item.content));
    const tokenHits = qTokens.filter((t) => normItem.includes(t)).length;
    const hitRatio = qTokens.length > 0 ? tokenHits / qTokens.length : 0;

    if (directMatch || overlap >= 0.45 || (qTokens.length >= 1 && hitRatio >= 0.75)) {
      removed.push(item);
    } else {
      kept.push(item);
    }
  }

  return { items: kept, removed };
}

/**
 * Ranks and retrieves the most pertinent Virtual Memories for the current user turn.
 * Always keeps pinned rules and critical identity memories active, then fills remaining
 * budget by semantic overlap + importance + recency.
 */
export function retrieveRelevantVirtualMemory(
  allMemories: VirtualMemoryItem[],
  query: string,
  maxItems = 14
): VirtualMemoryItem[] {
  if (allMemories.length === 0) return [];
  const qTokens = tokenizeSignificant(query);
  const normQ = normalizeMemoryText(query);
  const now = Date.now();

  const scored = allMemories.map((item) => {
    const normItem = normalizeMemoryText(`${item.content} ${item.tags.join(" ")}`);
    const itemTokens = tokenizeSignificant(`${item.content} ${item.tags.join(" ")}`);
    let relevance = 0;

    for (const qt of qTokens) {
      if (itemTokens.includes(qt)) relevance += 4;
      else if (normItem.includes(qt)) relevance += 2;
    }
    if (normQ && normItem.includes(normQ)) relevance += 6;

    const ageDays = Math.max(0, (now - item.updatedAt) / (1000 * 60 * 60 * 24));
    const recencyBoost = Math.max(0, 3 - ageDays * 0.08);
    const categoryBoost =
      item.category === "instruction"
        ? 6
        : item.category === "identity"
          ? 4.5
          : item.category === "project"
            ? 2
            : 1;
    const pinnedBoost = item.pinned ? 12 : 0;
    const importanceBoost = item.importance * 2.2;

    return {
      item,
      score: pinnedBoost + categoryBoost + importanceBoost + relevance + recencyBoost,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxItems).map((s) => s.item);
}

/**
 * Searches past conversation threads (cross-conversation episodic recall) so J.A.R.V.I.S.
 * preserves knowledge discussed in other chats even after starting a new conversation.
 */
export function retrieveCrossConversationEpisodes(
  conversations: Conversation[],
  activeConversationId: string | null,
  query: string,
  maxEpisodes = 5
): Array<{ title: string; dateLabel: string; snippet: string }> {
  const qTokens = tokenizeSignificant(query);
  if (qTokens.length === 0) return [];

  const scoredEpisodes: Array<{
    score: number;
    title: string;
    dateLabel: string;
    snippet: string;
  }> = [];

  for (const conv of conversations) {
    if (conv.id === activeConversationId) continue;
    if (!conv.messages || conv.messages.length === 0) continue;

    let bestMsgScore = 0;
    let bestText = "";

    for (const msg of conv.messages) {
      if (!msg.content || msg.isError) continue;
      const normMsg = normalizeMemoryText(msg.content);
      let hits = 0;
      for (const qt of qTokens) {
        if (normMsg.includes(qt)) hits += 1;
      }
      if (hits > bestMsgScore) {
        bestMsgScore = hits;
        const clean = msg.content.replace(/\s+/g, " ").trim();
        bestText = `${msg.role === "user" ? "Usuario" : "JARVIS"}: ${clean.slice(0, 220)}`;
      }
    }

    if (bestMsgScore >= Math.min(2, qTokens.length)) {
      scoredEpisodes.push({
        score: bestMsgScore + (conv.updatedAt / 1e13),
        title: conv.title || "Conversación previa",
        dateLabel: new Date(conv.updatedAt).toLocaleDateString("es-ES"),
        snippet: bestText,
      });
    }
  }

  scoredEpisodes.sort((a, b) => b.score - a.score);
  return scoredEpisodes.slice(0, maxEpisodes).map(({ title, dateLabel, snippet }) => ({
    title,
    dateLabel,
    snippet,
  }));
}

export interface DirectMemoryCommandResult {
  handled: boolean;
  replyContent?: string;
  spokenContent?: string;
  updatedMemories?: VirtualMemoryItem[];
  openMemoryModal?: boolean;
}

/**
 * Deterministic immediate Virtual Memory commands that work equally online & offline:
 * - "Recuerda que...", "Guarda en tu memoria...", "Ten presente..."
 * - "Olvida...", "Borra de tu memoria..."
 * - "Qué recuerdas de mí", "Muestra tu memoria virtual"
 */
export function handleDirectVirtualMemoryCommand(
  rawText: string,
  existing: VirtualMemoryItem[],
  sourceConversationId?: string
): DirectMemoryCommandResult {
  const raw = rawText.trim();
  const norm = normalizeMemoryText(raw);

  // 1. Inspect Virtual Memory
  if (
    /^(?:(?:jarvis|oye jarvis)\s+)?(?:que\s+(?:sabes|recuerdas)\s+de\s+mi|que\s+tienes\s+en\s+(?:tu\s+)?memoria|muestra\s+(?:tu\s+)?memoria(?:\s+virtual)?|ver\s+(?:tu\s+)?memoria(?:\s+virtual)?|abre\s+(?:tu\s+)?memoria(?:\s+virtual)?|cuales\s+son\s+(?:tus|mis)\s+recuerdos)\b/.test(
      norm
    )
  ) {
    if (existing.length === 0) {
      return {
        handled: true,
        replyContent:
          "Mi **Memoria Virtual** está lista pero aún vacía, señor. Puede decirme en cualquier momento: **«Recuerda que prefiero respuestas técnicas en TypeScript»** o abrir el panel de **Memoria Virtual**.",
        openMemoryModal: true,
      };
    }

    const categoryTitles: Record<VirtualMemoryCategory, string> = {
      identity: "Identidad",
      instruction: "Reglas permanentes",
      preference: "Preferencias",
      project: "Proyectos",
      fact: "Hechos guardados",
    };

    const lines = existing
      .slice(0, 15)
      .map(
        (m, idx) =>
          `${idx + 1}. **[${categoryTitles[m.category]}]** ${m.content}${m.pinned ? " *(fijado)*" : ""}`
      )
      .join("\n");

    return {
      handled: true,
      replyContent: `Tengo **${existing.length} registro(s)** activos en mi **Memoria Virtual**, señor:\n\n${lines}`,
      spokenContent: `Tengo ${existing.length} registros activos en mi memoria virtual, señor. He abierto el resumen en pantalla.`,
      openMemoryModal: norm.includes("abre") || norm.includes("muestra") || norm.includes("ver"),
    };
  }

  // 2. Clear / Forget specific or all virtual memories
  if (
    /^(?:(?:jarvis|oye jarvis)\s+)?(?:borra|elimina|vacia|limpia|olvida)\s+(?:toda\s+)?(?:tu\s+)?memoria(?:\s+virtual)?\s*$/.test(
      norm
    )
  ) {
    return {
      handled: true,
      replyContent:
        "Memoria Virtual reiniciada por completo, señor. Todos los recuerdos almacenados han sido purgados.",
      updatedMemories: [],
    };
  }

  const forgetMatch = raw.match(
    /^(?:(?:j\.?a\.?r\.?v\.?i\.?s\.?|oye\s+jarvis)\s*[,:]?\s*)?(?:olvida(?:\s+que)?|borra\s+de\s+tu\s+memoria(?:\s+que)?|elimina\s+el\s+recuerdo\s+(?:de|sobre))\s+(.+)$/i
  );
  if (forgetMatch && forgetMatch[1].trim().length >= 2) {
    const query = forgetMatch[1].trim();
    const { items, removed } = deleteVirtualMemoryByQuery(existing, query);
    if (removed.length > 0) {
      return {
        handled: true,
        replyContent: `Eliminado de mi Memoria Virtual, señor (${removed.length} registro${removed.length === 1 ? "" : "s"}): **«${removed.map((r) => r.content).join("»**, **«")}»**.`,
        updatedMemories: items,
      };
    }
    return {
      handled: true,
      replyContent: `No encontré ningún registro coincidente con **«${query}»** en mi Memoria Virtual, señor.`,
    };
  }

  // 3. Explicit "Remember that..." rule or fact
  const rememberMatch = raw.match(
    /^(?:(?:j\.?a\.?r\.?v\.?i\.?s\.?|oye\s+jarvis)\s*[,:]?\s*)?(?:recuerda(?:\s+siempre)?(?:\s+que)?|guarda\s+en\s+(?:tu\s+)?memoria(?:\s+que)?|aprende(?:\s+que)?|ten\s+presente(?:\s+que)?|memoriza(?:\s+que)?)\s*[:,-]?\s*(.+)$/i
  );
  if (rememberMatch && rememberMatch[1].trim().length >= 3) {
    const factText = rememberMatch[1].trim();
    const { items, savedItem, isUpdate } = upsertVirtualMemory(existing, {
      content: factText,
      importance: 3,
      pinned: true,
      sourceConversationId,
    });
    return {
      handled: true,
      replyContent: `${isUpdate ? "Memoria Virtual actualizada" : "Grabado en mi Memoria Virtual permanente"}, señor: **«${savedItem.content}»**. Lo aplicaré automáticamente en esta y en futuras conversaciones, incluso sin internet.`,
      spokenContent: `${isUpdate ? "Memoria virtual actualizada" : "Grabado en mi memoria virtual"}, señor. Lo tendré presente en futuras conversaciones.`,
      updatedMemories: items,
    };
  }

  return { handled: false };
}

/**
 * Passive heuristic extraction for natural user disclosures (works offline and as zero-cost online backup).
 */
export function autoExtractLightweightMemoriesFromTurn(
  userText: string,
  existing: VirtualMemoryItem[],
  sourceConversationId?: string
): { items: VirtualMemoryItem[]; newlyAdded: VirtualMemoryItem[] } {
  const clean = userText.trim();
  if (clean.length < 8 || clean.length > 420) {
    return { items: existing, newlyAdded: [] };
  }

  const patterns: Array<{ regex: RegExp; category: VirtualMemoryCategory; prefix: string }> = [
    {
      regex: /\b(?:mi nombre es|me llamo)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]{2,24}(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]{2,24})?)/i,
      category: "identity",
      prefix: "El usuario se llama ",
    },
    {
      regex: /\b(?:vivo en|estoy viviendo en|soy de)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ\s,]{3,40}?)(?:[.!?\n]|$)/i,
      category: "identity",
      prefix: "Ubicación / origen del usuario: ",
    },
    {
      regex: /\b(?:trabajo como\s+[a-záéíóúñ\s]{3,40}|soy\s+(?:ingeniero|programadora?|desarrolladora?|doctora?|medico|abogada?|disenadora?|estudiante|profesora?|arquitecta?|emprendedora?)[a-záéíóúñ\s]{0,30})(?=[.!?\n,]|$)/i,
      category: "identity",
      prefix: "Perfil profesional del usuario: ",
    },
    {
      regex: /\b(?:mi proyecto(?:\s+actual)?\s+es|estoy desarrollando)\s+([^.!?\n]{5,90})/i,
      category: "project",
      prefix: "Proyecto activo: ",
    },
    {
      regex: /\b(?:siempre\s+(?:prefiero|responde|escribe|usa)\s+[^.!?\n]{5,90})/i,
      category: "instruction",
      prefix: "",
    },
  ];

  let working = existing;
  const newlyAdded: VirtualMemoryItem[] = [];

  for (const pat of patterns) {
    const match = clean.match(pat.regex);
    if (match) {
      const fragment = (match[1] || match[0]).trim();
      const factStr = pat.prefix ? `${pat.prefix}${fragment}` : fragment;
      const beforeIds = new Set(working.map((m) => m.id));
      const { items, savedItem } = upsertVirtualMemory(working, {
        content: factStr,
        category: pat.category,
        importance: pat.category === "instruction" ? 3 : 2,
        sourceConversationId,
      });
      working = items;
      if (!beforeIds.has(savedItem.id)) {
        newlyAdded.push(savedItem);
      }
    }
  }

  return { items: working, newlyAdded };
}

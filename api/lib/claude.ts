// Thin compatibility layer over Zao's engine (./zao.ts) for the one-shot
// callers — the Scan Plant photo check, Premium recommendations and the
// legacy tRPC chat endpoints. Returns null (never throws) on any failure,
// including no API key, so callers can fall back to rule-based text.
import { askZao, type ChatTurn, type Lang, type ZaoMemory } from "./zao";

export type { ChatTurn, ChatTurnContent } from "./zao";

export async function generateAiResponse(
  turns: ChatTurn[],
  lang: Lang,
  profileContext?: string,
  opts: { extra?: string; memory?: ZaoMemory } = {},
): Promise<string | null> {
  if (turns.length === 0) return null;
  const r = await askZao(turns, { lang, profile: profileContext, extra: opts.extra, memory: opts.memory });
  return r && r.text ? r.text : null;
}

// Conversation storage helpers for Zao — shared by the streaming chat
// endpoint (api/zao-chat.ts) and the tRPC advisory router.
import { advisoryMessages, chatConversations, plantings, listings, nextSeq } from "@db/schema";
import type { ChatTurn, Lang } from "./zao";

export const HISTORY_MESSAGES = 20; // prior messages given to the model per reply

export function autoTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 48 ? t.slice(0, 46).trimEnd() + "…" : t;
}

export function messageToTurn(m: { direction: string; content: string; messageType?: string; metadata?: any }): ChatTurn {
  return {
    role: m.direction === "outgoing" ? "user" : "assistant",
    content: m.messageType === "image" ? { photoDataUrl: m.content, caption: m.metadata?.caption || undefined } : m.content,
  };
}

// A short summary of what the account itself tells us: profile location,
// farm size, crops logged in the planting calendar, marketplace interests.
export async function buildProfileContext(user: any): Promise<string | undefined> {
  const [activePlantings, favoriteListings] = await Promise.all([
    plantings.find({ farmerId: user.id, status: "active" }).lean(),
    user.favoriteListingIds?.length ? listings.find({ id: { $in: user.favoriteListingIds } }).lean() : Promise.resolve([]),
  ]);
  const growing = [...new Set(activePlantings.map((p: any) => p.cropName))];
  const favorited = [...new Set((favoriteListings as any[]).map((l) => l.cropName))];
  const searched = (user.recentSearches ?? []).slice(0, 5);

  const bits: string[] = [];
  if (user.name) bits.push(`Name: ${String(user.name).split(" ")[0]}`);
  const place = [user.ward, user.location].filter(Boolean).join(", ");
  if (place) bits.push(`Location in their profile: ${place}`);
  if (user.farmSizeAcres) bits.push(`Farm size in their profile: ${user.farmSizeAcres} acres`);
  if (growing.length) bits.push(`Logged in their planting calendar: ${growing.join(", ")}`);
  if (favorited.length) bits.push(`Favourited in the marketplace: ${favorited.join(", ")}`);
  if (searched.length) bits.push(`Recently searched the marketplace for: ${searched.join(", ")}`);
  return bits.length ? bits.join("\n") : undefined;
}

// Web chat messages from before conversations existed are gathered into one
// "Earlier chat" conversation the first time the farmer opens the new chat,
// so nothing they said to Zao is lost. Runs once per user (only when they
// have no conversations yet); WhatsApp log rows stay out of the web chat.
export async function migrateLegacyMessages(userId: number, lang: Lang): Promise<void> {
  const already = await chatConversations.exists({ userId });
  if (already) return;
  const legacy = await advisoryMessages.find({ userId, conversationId: { $exists: false } }).sort({ id: 1 }).lean();
  if (!legacy.length) return;
  const first = legacy.find((m: any) => m.direction === "outgoing" && m.messageType !== "image");
  const id = await nextSeq("chat_conversations");
  await chatConversations.create({
    id,
    userId,
    title: first ? autoTitle((first as any).content) : (lang === "sw" ? "Mazungumzo ya awali" : "Earlier chat"),
    lang,
    messageCount: legacy.length,
    lastMessageAt: (legacy[legacy.length - 1] as any).createdAt ?? new Date(),
    legacy: true,
  });
  await advisoryMessages.updateMany({ userId, conversationId: { $exists: false }, id: { $in: legacy.map((m: any) => m.id) } }, { $set: { conversationId: id } });
}

export async function recentTopics(userId: number, excludeId?: number): Promise<string[]> {
  const rows = await chatConversations
    .find({ userId, ...(excludeId ? { id: { $ne: excludeId } } : {}) })
    .sort({ lastMessageAt: -1 })
    .limit(5)
    .lean();
  return rows.map((r: any) => r.title).filter(Boolean);
}

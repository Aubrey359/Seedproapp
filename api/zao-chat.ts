// POST /api/zao/chat — Zao's streaming chat endpoint (Server-Sent Events).
//
// The browser sends one message (text, a photo, or both) and receives the
// reply as it is written:
//   event: meta    {conversationId}                 — first, always
//   event: status  {status: thinking|searching|writing}
//   event: delta   {t: "…text…"}                     — repeated
//   event: done    {messageId, content, suggestions, sources, title, memory, createdAt}
//   event: error   {code, message}
//
// Signed-in farmers: the conversation lives in MongoDB (chatConversations +
// advisoryMessages). Guests: nothing is stored; the browser keeps its own
// history and sends the recent turns back with each message.
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { randomUUID } from "crypto";
import { advisoryMessages, chatConversations, users, nextSeq } from "@db/schema";
import { authenticateRequest } from "./kimi/auth";
import { connectDb } from "./lib/db";
import { checkRateLimit } from "./lib/rate-limit";
import { streamZao, mergeMemory, sanitizeMemory, ZaoError, type ChatTurn, type Lang, type ZaoMemory } from "./lib/zao";
import { autoTitle, buildProfileContext, messageToTurn, recentTopics, HISTORY_MESSAGES } from "./lib/zao-store";
import { generateAdvisoryResponse } from "./advisory-router";

const GUEST_MAX_PER_HOUR = 20;
const USER_MAX_PER_HOUR = 60;
const HOUR = 60 * 60 * 1000;

const imageDataUrl = z.string().max(900_000).regex(/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/);

const bodySchema = z.object({
  conversationId: z.number().int().positive().nullish(),
  content: z.string().max(4000).optional().default(""),
  image: imageDataUrl.optional(),
  lang: z.enum(["en", "sw"]).default("en"),
  regenerate: z.boolean().optional(),
  // Guests only: their recent turns (text) and what Zao remembered so far.
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(16).optional(),
  memory: z.record(z.string(), z.any()).optional(),
});

const MSG: Record<string, Record<Lang, string>> = {
  busy: {
    en: "Zao is very busy right now. Please try again in a minute.",
    sw: "Zao ana shughuli nyingi sasa hivi. Tafadhali jaribu tena baada ya dakika moja.",
  },
  failed: {
    en: "Something went wrong while Zao was answering. Please try again.",
    sw: "Hitilafu imetokea Zao alipokuwa akijibu. Tafadhali jaribu tena.",
  },
  refused: {
    en: "I can't help with that request. Ask me about your crops, animals, soil or farm business instead.",
    sw: "Siwezi kusaidia na ombi hilo. Niulize kuhusu mazao, mifugo, udongo au biashara ya shamba lako.",
  },
  limit: {
    en: "You've sent a lot of messages this hour. Please take a short break and try again soon.",
    sw: "Umetuma ujumbe mwingi saa hii. Tafadhali pumzika kidogo kisha ujaribu tena.",
  },
};

function clientIp(c: Context): string {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function zaoChatHandler(c: Context) {
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await c.req.json());
  } catch {
    return c.json({ error: "Invalid message" }, 400);
  }
  const lang = body.lang;
  const text = body.content.trim();
  if (!body.regenerate && !text && !body.image) return c.json({ error: "Empty message" }, 400);

  await connectDb();
  let user: any = null;
  try { user = await authenticateRequest(c.req.raw.headers); } catch { /* guest */ }

  const allowed = user
    ? checkRateLimit(`zao-user:${user.id}`, USER_MAX_PER_HOUR, HOUR)
    : checkRateLimit(`guest-chat:${clientIp(c)}`, GUEST_MAX_PER_HOUR, HOUR);
  if (!allowed) return c.json({ error: MSG.limit[lang], code: "rate_limited" }, 429);

  // ── Assemble the conversation ───────────────────────────────────────
  let conv: any = null;
  let turns: ChatTurn[];
  let memory: ZaoMemory;
  let profile: string | undefined;
  let topics: string[] = [];
  let lastUserText = text;
  let genToken = "";

  if (user) {
    if (body.conversationId) {
      conv = await chatConversations.findOne({ id: body.conversationId, userId: user.id }).lean();
      if (!conv) return c.json({ error: "Conversation not found" }, 404);
    } else {
      if (body.regenerate) return c.json({ error: "Nothing to regenerate" }, 400);
      conv = (await chatConversations.create({
        id: await nextSeq("chat_conversations"),
        userId: user.id,
        title: text ? autoTitle(text) : (lang === "sw" ? "Picha ya shamba" : "Farm photo"),
        lang,
        messageCount: 0,
        lastMessageAt: new Date(),
      })).toObject();
    }

    // Claim the conversation for this reply first, so a reply still being
    // written from an earlier request can't save after this one starts.
    genToken = randomUUID();
    await chatConversations.updateOne({ id: conv.id }, { $set: { activeGen: genToken } });

    if (body.regenerate) {
      // Drop every reply after the farmer's last message.
      const lastOut: any = await advisoryMessages.findOne({ conversationId: conv.id, direction: "outgoing" }).sort({ id: -1 }).lean();
      const del = await advisoryMessages.deleteMany({ conversationId: conv.id, direction: "incoming", ...(lastOut ? { id: { $gt: lastOut.id } } : {}) });
      if (del.deletedCount) await chatConversations.updateOne({ id: conv.id }, { $inc: { messageCount: -del.deletedCount } });
    } else {
      await advisoryMessages.create({
        id: await nextSeq("advisory_messages"),
        userId: user.id,
        conversationId: conv.id,
        direction: "outgoing",
        content: body.image ?? text,
        messageType: body.image ? "image" : "text",
        metadata: body.image && text ? { caption: text } : undefined,
      });
      await chatConversations.updateOne({ id: conv.id }, { $inc: { messageCount: 1 }, $set: { lastMessageAt: new Date(), lang } });
    }

    const history = await advisoryMessages.find({ conversationId: conv.id }).sort({ id: -1 }).limit(HISTORY_MESSAGES).lean();
    turns = history.reverse().map((m: any) => messageToTurn(m));
    const lastOut: any = history.filter((m: any) => m.direction === "outgoing").pop();
    if (lastOut) lastUserText = lastOut.messageType === "image" ? (lastOut.metadata?.caption ?? "") : lastOut.content;

    memory = mergeMemory(user.zaoProfile as ZaoMemory, conv.memory as ZaoMemory);
    [profile, topics] = await Promise.all([buildProfileContext(user), recentTopics(user.id, conv.id)]);
  } else {
    turns = (body.history ?? []).map((h) => ({ role: h.role, content: h.content }));
    if (!body.regenerate) {
      turns.push({ role: "user", content: body.image ? { photoDataUrl: body.image, caption: text || undefined } : text });
    } else {
      const lastUser = [...turns].reverse().find((t) => t.role === "user");
      lastUserText = typeof lastUser?.content === "string" ? lastUser.content : "";
      while (turns.length && turns[turns.length - 1].role === "assistant") turns.pop();
    }
    memory = sanitizeMemory(body.memory);
  }

  if (!turns.length || turns[turns.length - 1].role !== "user") return c.json({ error: "Nothing to answer" }, 400);

  // ── Stream the reply ────────────────────────────────────────────────
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache, no-transform");
  return streamSSE(c, async (stream) => {
    const ac = new AbortController();
    stream.onAbort(() => ac.abort());
    let queue = Promise.resolve();
    const send = (event: string, data: unknown) => {
      queue = queue.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => {});
      return queue;
    };
    const ping = setInterval(() => { queue = queue.then(() => stream.write(": ping\n\n")).then(() => {}).catch(() => {}); }, 15_000);

    const saveReply = async (content: string, metadata: Record<string, unknown>, memUpdate?: ZaoMemory, title?: string) => {
      const createdAt = new Date();
      if (!user || !conv) return { messageId: null as number | null, createdAt, stale: false };
      const set: Record<string, unknown> = { lastMessageAt: createdAt };
      if (memUpdate && Object.keys(memUpdate).length) set.memory = mergeMemory(conv.memory, memUpdate);
      // The model names the conversation after its first exchange, unless
      // the farmer renamed it themselves.
      if (title && !conv.titleSetByUser && (conv.messageCount ?? 0) <= 1) set.title = title;
      // Only the newest generation for this conversation may save.
      const claimed = await chatConversations.updateOne({ id: conv.id, activeGen: genToken }, { $set: set, $inc: { messageCount: 1 } });
      if (!claimed.matchedCount) return { messageId: null, createdAt, stale: true };
      const messageId = await nextSeq("advisory_messages");
      await advisoryMessages.create({ id: messageId, userId: user.id, conversationId: conv.id, direction: "incoming", content, messageType: "text", metadata });
      if (memUpdate && Object.keys(memUpdate).length) {
        await users.updateOne({ id: user.id }, { $set: { zaoProfile: mergeMemory(user.zaoProfile, memUpdate) } });
      }
      return { messageId, createdAt };
    };

    try {
      await send("meta", { conversationId: conv?.id ?? null });
      const r = await streamZao(turns, { lang, memory, profile, recentTopics: topics, meta: true }, {
        signal: ac.signal,
        onText: (t) => { void send("delta", { t }); },
        onStatus: (s) => { void send("status", { status: s }); },
      });
      const metadata = { suggestions: r.meta.suggestions, sources: r.sources };
      const { messageId, createdAt } = await saveReply(r.text, metadata, r.meta.memory, r.meta.title);
      const newTitle = r.meta.title && conv && !conv.titleSetByUser && (conv.messageCount ?? 0) <= 1 ? r.meta.title : undefined;
      await send("done", {
        messageId, content: r.text, suggestions: r.meta.suggestions, sources: r.sources,
        title: newTitle ?? (user ? undefined : r.meta.title), memory: user ? undefined : mergeMemory(memory, r.meta.memory), createdAt,
      });
    } catch (err) {
      const e = err instanceof ZaoError ? err : new ZaoError("unknown", String(err));
      if (e.kind === "aborted") {
        // Farmer pressed stop: keep what was already written.
        if (e.partial.trim()) await saveReply(e.partial.trim(), { stopped: true }).catch(() => {});
      } else if (e.kind === "no_key") {
        // No AI configured: the built-in rule-based advisor answers instead.
        const fb = generateAdvisoryResponse(lastUserText || "", lang);
        const suggestions: string[] = (fb.metadata?.quickReplies as string[]) ?? [];
        await send("delta", { t: fb.content });
        const { messageId, createdAt } = await saveReply(fb.content, { suggestions, offline: true });
        await send("done", { messageId, content: fb.content, suggestions, sources: [], createdAt, offline: true });
      } else {
        const msg = e.kind === "refused" ? MSG.refused[lang] : e.kind === "rate_limited" || e.kind === "overloaded" ? MSG.busy[lang] : MSG.failed[lang];
        await send("error", { code: e.kind, message: msg });
      }
    } finally {
      clearInterval(ping);
      await queue;
    }
  });
}

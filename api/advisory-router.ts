import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { crops, cropGuides, spraySchedules, diagnoses, advisoryMessages, chatConversations, plantings, listings, users, nextSeq, omitMongo } from "@db/schema";
import { buildProfileContext, messageToTurn as toTurn, migrateLegacyMessages } from "./lib/zao-store";
import { generateAiResponse, type ChatTurn } from "./lib/claude";
import { checkRateLimit } from "./lib/rate-limit";
import { isPremiumActive } from "./lib/premium";

const RECOMMENDATION_REFRESH_COOLDOWN_MS = 60 * 60 * 1000;

// Public guest chat has no sign-in to deter abuse, and every message here can
// now trigger a real, billed Claude API call — cap it so a script can't quietly
// run up the bill. Signed-in farmers (sendMessage) are already gated by phone
// verification, so they aren't rate-limited here.
const GUEST_MAX_MESSAGES_PER_HOUR = 20;
const GUEST_RATE_WINDOW_MS = 60 * 60 * 1000;

// Same reasoning as the guest chat limit above, but tracked separately since
// it's a different action — a photo+vision call, on the Scan Plant page.
const SCAN_MAX_PER_HOUR = 15;
const SCAN_RATE_WINDOW_MS = 60 * 60 * 1000;

// How many prior turns to give Claude as context — enough for a coherent
// conversation without letting cost/latency grow unbounded on a long history.
const AI_HISTORY_TURNS = 12;

// Same idea for guests, but client-supplied (see sendGuestMessage) rather
// than read from the database — kept smaller since it rides along in every
// request body instead of being fetched server-side.
const GUEST_HISTORY_TURNS = 8;

// Most-recent-first Shop search terms kept per user — enough to be a useful
// "what are they looking for" signal without growing unbounded.
const RECENT_SEARCHES_MAX = 8;

export const advisoryRouter = createRouter({
  // ─── Crops ───
  listCrops: publicQuery.query(async () => {
    return omitMongo(await crops.find().sort({ name: 1 }).lean());
  }),

  getCrop: publicQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const crop = await crops.findOne({ id: input.id }).lean();
      return crop ? omitMongo(crop) : null;
    }),

  // ─── Crop Guides ───
  getGuides: publicQuery
    .input(z.object({ cropId: z.number(), stage: z.string().optional() }))
    .query(async ({ input }) => {
      const filter: any = { cropId: input.cropId };
      if (input.stage) filter.stage = input.stage;
      return omitMongo(await cropGuides.find(filter).sort({ stageOrder: 1 }).lean());
    }),

  // ─── Spray Schedules ───
  getSchedule: publicQuery
    .input(z.object({ cropId: z.number() }))
    .query(async ({ input }) => {
      return omitMongo(await spraySchedules.find({ cropId: input.cropId }).sort({ dayFrom: 1 }).lean());
    }),

  // ─── Diagnoses ───
  createDiagnosis: authedQuery
    .input(
      z.object({
        cropName: z.string(),
        photoUrl: z.string(),
        description: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const id = await nextSeq("diagnoses");
      await diagnoses.create({
        id,
        farmerId: ctx.user.id,
        cropName: input.cropName,
        photoUrl: input.photoUrl,
        description: input.description ?? null,
        status: "pending",
      });
      return { id };
    }),

  getMyDiagnoses: authedQuery.query(async ({ ctx }) => {
    return omitMongo(await diagnoses.find({ farmerId: ctx.user.id }).sort({ createdAt: -1 }).lean());
  }),

  // Powers the "Check Your Plant's Health" (Scan Plant) camera flow — a real
  // Claude vision call on the captured photo, instead of the fake progress
  // bar it used to show before just filing the photo away for a listing.
  // Public (no sign-in needed to scan, matching how that page always
  // worked), so it's rate-limited by IP the same way guest chat is.
  // Signed-in farmers additionally get the result saved to their diagnosis
  // history via the existing `diagnoses` collection above.
  //
  // cropName is optional — a farmer who already knows what they're growing
  // gets a targeted health check; one who doesn't gets Claude to identify
  // the plant first (like a plant-ID app), then check its health too.
  scanPlant: publicQuery
    .input(z.object({
      cropName: z.string().optional(),
      photoDataUrl: z.string().min(1).max(500_000),
      lang: z.enum(["en", "sw"]).default("en"),
    }))
    .mutation(async ({ ctx, input }) => {
      const ip = ctx.req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      if (!checkRateLimit(`scan-plant:${ip}`, SCAN_MAX_PER_HOUR, SCAN_RATE_WINDOW_MS)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many scans — please try again in a bit." });
      }

      // This is a one-shot result screen, not the chat — there's no reply
      // box, so a response that ends in a question to the farmer is a dead
      // end. Told explicitly, since the model doesn't otherwise know that.
      const noReplyNote = t(
        input.lang,
        ` This is a one-time photo check, not a chat — I won't be able to reply to any follow-up questions you ask, so please give your complete best assessment now rather than asking me anything. If it'd genuinely help to discuss further, say so and suggest I use the separate "Uliza Zao" chat for that — but don't end with an open question expecting an answer.`,
        ` Huu ni ukaguzi wa picha wa mara moja, si mazungumzo — sitaweza kujibu maswali yoyote ya ufuatiliaji, hivyo tafadhali toa tathmini yako kamili zaidi sasa badala ya kuniuliza chochote. Ikiwa itasaidia kweli kuzungumza zaidi, sema hivyo na pendekeza nitumie mazungumzo tofauti ya "Uliza Zao" kwa hilo — lakini usimalize kwa swali wazi linalotarajia jibu.`,
      );
      const caption = (input.cropName
        ? t(
            input.lang,
            `This is a photo of my ${input.cropName} plant. Please check it closely for any visible pest damage, disease symptoms, nutrient deficiency signs, or other health issues, and tell me what you see and what I should do about it.`,
            `Hii ni picha ya mmea wangu wa ${input.cropName}. Tafadhali angalia kwa makini kama kuna dalili za wadudu, ugonjwa, upungufu wa virutubisho, au tatizo lingine la afya, kisha niambie unachokiona na nifanye nini.`,
          )
        : t(
            input.lang,
            `I don't know what this plant is — please identify it first (the crop/species, and the variety too if you can tell), then check it closely for any visible pest damage, disease symptoms, nutrient deficiency signs, or other health issues, and tell me what you see and what I should do about it.`,
            `Sijui mmea huu ni upi — tafadhali kwanza unitambulishe (zao/aina, na aina mahususi kama unaweza kujua), kisha uangalie kwa makini kama kuna dalili za wadudu, ugonjwa, upungufu wa virutubisho, au tatizo lingine la afya, kisha niambie unachokiona na nifanye nini.`,
          )) + noReplyNote;
      const turn: ChatTurn = { role: "user", content: { photoDataUrl: input.photoDataUrl, caption } };
      const aiText = await generateAiResponse([turn], input.lang);

      const result = aiText ?? t(
        input.lang,
        "I couldn't complete an automatic check just now, but your photo has been saved — feel free to ask me about any specific symptoms you're seeing in the chat.",
        "Sikuweza kukamilisha ukaguzi wa kiotomatiki kwa sasa, lakini picha yako imehifadhiwa — jisikie huru kuniuliza kuhusu dalili zozote unazoona kwenye mazungumzo.",
      );

      if (ctx.user) {
        await diagnoses.create({
          id: await nextSeq("diagnoses"),
          farmerId: ctx.user.id,
          cropName: input.cropName || undefined,
          photoUrl: input.photoDataUrl,
          diagnosis: result,
          status: aiText ? "diagnosed" : "pending",
        });
      }

      return { result, analyzed: !!aiText };
    }),

  // ─── Zao conversations (the chat itself streams via POST /api/zao/chat) ───
  listConversations: authedQuery
    .input(z.object({ lang: z.enum(["en", "sw"]).default("en") }).optional())
    .query(async ({ ctx, input }) => {
      await migrateLegacyMessages(ctx.user.id, input?.lang ?? "en");
      const rows = await chatConversations
        .find({ userId: ctx.user.id })
        .sort({ lastMessageAt: -1, id: -1 })
        .limit(100)
        .lean();
      return rows.map((r: any) => ({
        id: r.id, title: r.title, lang: r.lang, messageCount: r.messageCount ?? 0,
        lastMessageAt: r.lastMessageAt ?? r.updatedAt, createdAt: r.createdAt,
      }));
    }),

  getConversation: authedQuery
    .input(z.object({ id: z.number().int() }))
    .query(async ({ ctx, input }) => {
      const conv: any = await chatConversations.findOne({ id: input.id, userId: ctx.user.id }).lean();
      if (!conv) throw new TRPCError({ code: "NOT_FOUND", message: "Conversation not found" });
      const msgs = await advisoryMessages.find({ conversationId: conv.id, userId: ctx.user.id }).sort({ id: -1 }).limit(200).lean();
      return {
        conversation: { id: conv.id, title: conv.title, lang: conv.lang, memory: conv.memory ?? {}, lastMessageAt: conv.lastMessageAt },
        messages: omitMongo(msgs.reverse()),
      };
    }),

  renameConversation: authedQuery
    .input(z.object({ id: z.number().int(), title: z.string().trim().min(1).max(60) }))
    .mutation(async ({ ctx, input }) => {
      const r = await chatConversations.updateOne({ id: input.id, userId: ctx.user.id }, { $set: { title: input.title, titleSetByUser: true } });
      if (!r.matchedCount) throw new TRPCError({ code: "NOT_FOUND", message: "Conversation not found" });
      return { success: true };
    }),

  deleteConversation: authedQuery
    .input(z.object({ id: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      const conv = await chatConversations.findOne({ id: input.id, userId: ctx.user.id }).lean();
      if (!conv) throw new TRPCError({ code: "NOT_FOUND", message: "Conversation not found" });
      await advisoryMessages.deleteMany({ conversationId: input.id, userId: ctx.user.id });
      await chatConversations.deleteOne({ id: input.id, userId: ctx.user.id });
      return { success: true };
    }),

  // ─── Advisory Messages (legacy single-thread chat; kept for older clients) ───
  getMessages: authedQuery.query(async ({ ctx }) => {
    return omitMongo(
      await advisoryMessages
        .find({ userId: ctx.user.id })
        .sort({ createdAt: 1 })
        .limit(100)
        .lean(),
    );
  }),

  sendMessage: authedQuery
    .input(
      z.object({
        content: z.string().min(1).max(500_000), // generous — a compressed photo data URL is much longer than any real text message
        cropId: z.number().optional(),
        messageType: z.enum(["text", "image", "quick_reply", "product_card", "guide"]).default("text"),
        metadata: z.record(z.string(), z.any()).optional(),
        // Which language to reply in — defaults to English so older clients
        // that don't send this yet keep working unchanged.
        lang: z.enum(["en", "sw"]).default("en"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Store outgoing message
      await advisoryMessages.create({
        id: await nextSeq("advisory_messages"),
        userId: ctx.user.id,
        cropId: input.cropId ?? null,
        direction: "outgoing",
        content: input.content,
        messageType: input.messageType,
        metadata: input.metadata ?? null,
      });

      // Try the real AI first, with recent history for context; fall back to
      // the local rule-based responses if no API key is configured or the
      // call fails for any reason (network, rate limit, etc.) — a farmer
      // should never be left with a blank reply because of that.
      const history = await advisoryMessages
        .find({ userId: ctx.user.id })
        .sort({ createdAt: -1 })
        .limit(AI_HISTORY_TURNS)
        .lean();
      const turns = history.reverse().map(toTurn);
      const profileContext = await buildProfileContext(ctx.user);
      const aiText = await generateAiResponse(turns, input.lang, profileContext);

      const response = aiText
        ? { content: aiText, messageType: "text" as const, metadata: undefined as Record<string, any> | undefined }
        : input.messageType === "image"
          ? photoAcknowledgmentResponse(input.lang)
          : generateAdvisoryResponse(input.content, input.lang, input.cropId);

      // Store incoming (bot) response
      await advisoryMessages.create({
        id: await nextSeq("advisory_messages"),
        userId: ctx.user.id,
        cropId: input.cropId ?? null,
        direction: "incoming",
        content: response.content,
        messageType: response.messageType as any,
        metadata: response.metadata ?? null,
      });

      return { success: true };
    }),

  // Public, ephemeral version of sendMessage — lets anyone chat with the
  // Farm Assistant without signing in first (e.g. for a live demo where
  // receiving an OTP isn't practical). Nothing is persisted: there's no
  // farmer account to attribute a guest message to. Now that a real Claude
  // call can happen here, it's rate-limited by IP — this used to be a pure,
  // free local function with no abuse surface, but a public endpoint that
  // can trigger a billed API call needs a cap. Signed-in farmers keep using
  // sendMessage/getMessages above, which still saves their history.
  sendGuestMessage: publicQuery
    .input(z.object({
      content: z.string().min(1).max(500_000),
      messageType: z.enum(["text", "image"]).default("text"),
      lang: z.enum(["en", "sw"]).default("en"),
      // Guests have no server-side history to draw on (nothing is persisted
      // below), so the client resends its own locally-stored recent turns
      // for continuity — otherwise every message is answered in isolation
      // and a natural follow-up ("just a few plants, is that bad?") gets a
      // reply with no idea what "that" refers to. Text only — the client
      // already stores photo turns as a short placeholder, not the full
      // data URL, so this stays small.
      history: z.array(z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(2000),
      })).max(GUEST_HISTORY_TURNS).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const ip = ctx.req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      if (!checkRateLimit(`guest-chat:${ip}`, GUEST_MAX_MESSAGES_PER_HOUR, GUEST_RATE_WINDOW_MS)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many messages — please try again in a bit." });
      }

      const priorTurns: ChatTurn[] = (input.history ?? []).map((h) => ({ role: h.role, content: h.content }));
      const turn: ChatTurn = { role: "user", content: input.messageType === "image" ? { photoDataUrl: input.content } : input.content };
      const aiText = await generateAiResponse([...priorTurns, turn], input.lang);
      if (aiText) return { content: aiText, messageType: "text" as const };

      return input.messageType === "image"
        ? photoAcknowledgmentResponse(input.lang)
        : generateAdvisoryResponse(input.content, input.lang);
    }),

  // Premium-only "AI Recommendations" — a standalone generated insight
  // based on the farmer's real data (location, farm size, current
  // plantings), deliberately separate from the free Uliza Zao chat so that
  // feature's "Free for Farmers" branding stays true. Cached per-farmer and
  // refreshed at most hourly to bound Claude API cost.
  getRecommendation: authedQuery
    .input(z.object({ lang: z.enum(["en", "sw"]).default("en"), refresh: z.boolean().default(false) }))
    .query(async ({ ctx, input }) => {
      if (!isPremiumActive(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "AI Recommendations is a Premium feature" });
      }

      const user: any = await users.findOne({ id: ctx.user.id }).lean();
      const ageMs = user?.lastRecommendationAt ? Date.now() - new Date(user.lastRecommendationAt).getTime() : Infinity;

      if (user?.lastRecommendation && !input.refresh) {
        return { text: user.lastRecommendation, cropsContext: user.lastRecommendationCropName ?? null, generatedAt: user.lastRecommendationAt };
      }
      if (user?.lastRecommendation && input.refresh && ageMs < RECOMMENDATION_REFRESH_COOLDOWN_MS) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "You can refresh this once an hour — your last one is still fresh." });
      }

      const activePlantings = await plantings.find({ farmerId: ctx.user.id, status: "active" }).lean();
      const cropNames = [...new Set(activePlantings.map((p: any) => p.cropName))];
      const placeText = [user?.ward, user?.location].filter(Boolean).join(", ") || (input.lang === "sw" ? "Kenya" : "Kenya");

      // Favorites + recent searches are a "what they're actually interested
      // in" signal beyond just what's currently planted — e.g. a farmer who
      // keeps searching avocado but hasn't logged any plantings yet.
      const favoriteListings = user?.favoriteListingIds?.length
        ? await listings.find({ id: { $in: user.favoriteListingIds } }).lean()
        : [];
      const favoriteCrops = [...new Set((favoriteListings as any[]).map((l: any) => l.cropName))];
      const recentSearches = (user?.recentSearches ?? []).slice(0, 5);
      const interestBits: string[] = [];
      if (favoriteCrops.length) interestBits.push(t(input.lang, `favorited ${favoriteCrops.join(", ")}`, `amependekeza ${favoriteCrops.join(", ")}`));
      if (recentSearches.length) interestBits.push(t(input.lang, `recently searched for ${recentSearches.join(", ")}`, `hivi karibuni alitafuta ${recentSearches.join(", ")}`));
      const interestText = interestBits.length
        ? t(input.lang, ` They have also ${interestBits.join(" and ")} in the marketplace — factor this in if it points to something more worth covering than the default.`, ` Pia ${interestBits.join(" na ")} kwenye soko — zingatia hili ikiwa linaonyesha jambo linalofaa zaidi kushughulikia.`)
        : "";

      const prompt = t(
        input.lang,
        `Give this farmer one focused, genuinely useful recommendation for right now. Their farm: location ${placeText}; farm size ${user?.farmSizeAcres ?? "not set"} acres; currently growing: ${cropNames.length ? cropNames.join(", ") : "nothing logged yet in the app"}. Cover whichever is most useful given this — a timely crop-care action for what they're already growing, an input/fertilizer tip, or (if nothing is logged) a suggestion for what to plant given their location and the current season in Kenya. 3-5 sentences, concrete and specific, no generic filler or disclaimers.`,
        `Mpe mkulima huyu pendekezo moja linalofaa kwa sasa. Shamba lake: eneo ${placeText}; ukubwa wa shamba ekari ${user?.farmSizeAcres ?? "haijawekwa"}; anavyolima sasa: ${cropNames.length ? cropNames.join(", ") : "hakuna kilichowekwa kwenye app bado"}. Shughulikia lolote linalofaa zaidi kwa hali hii — hatua ya wakati muafaka ya utunzaji wa mazao anayolima, ushauri wa mbolea, au (kama hakuna kilichowekwa) pendekezo la nini apande kulingana na eneo lake na msimu wa sasa Kenya. Sentensi 3-5, mahususi na dhahiri, bila maneno ya jumla.`,
      ) + interestText;

      const aiText = await generateAiResponse([{ role: "user", content: prompt }], input.lang);
      const text = aiText ?? t(
        input.lang,
        "We couldn't generate a fresh recommendation right now — please try again shortly.",
        "Hatukuweza kutoa pendekezo jipya sasa hivi — tafadhali jaribu tena hivi karibuni.",
      );
      // The full list of what they're growing, for display context — not
      // which single crop the advice happens to focus on, since Claude
      // picks whichever is most timely and that isn't always the first one.
      const cropsContext = cropNames.length ? cropNames.join(", ") : null;
      const generatedAt = new Date();

      await users.updateOne(
        { id: ctx.user.id },
        { $set: { lastRecommendation: text, lastRecommendationCropName: cropsContext, lastRecommendationAt: generatedAt } },
      );

      return { text, cropsContext, generatedAt };
    }),

  // Logs one Shop search term for the signed-in user — a lightweight
  // interest signal (alongside favorites and active plantings) fed to
  // getRecommendation and the Uliza Zao chat. Most-recent-first, deduped
  // against the immediately-preceding entry so repeated keystrokes on the
  // same term while a farmer is still typing don't spam the list.
  recordSearch: authedQuery
    .input(z.object({ query: z.string().trim().min(2).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const existing = (ctx.user.recentSearches ?? []).filter((q) => q.toLowerCase() !== input.query.toLowerCase());
      const updated = [input.query, ...existing].slice(0, RECENT_SEARCHES_MAX);
      await users.updateOne({ id: ctx.user.id }, { $set: { recentSearches: updated } });
      return { success: true };
    }),
});

type Lang = "en" | "sw";

// The one place every bilingual response funnels through, so a stray branch
// can't accidentally skip translation.
function t(lang: Lang, en: string, sw: string): string {
  return lang === "sw" ? sw : en;
}

// True if any of the given (already-lowercased) keywords appear in text.
// Bilingual by design: a farmer might type — or tap a quick-reply chip — in
// English or Kiswahili regardless of which language the UI currently shows,
// so both are always checked here; only the RESPONSE text/labels below
// follow the selected `lang`.
function hasAny(text: string, words: string[]): boolean {
  return words.some((w) => text.includes(w));
}

// A farmer can now actually attach a photo in chat (previously the disease
// response told them to "upload a photo" with no way to do it). There's no
// real vision model behind this though — running keyword matching against a
// base64 data URL would be meaningless, and fabricating a diagnosis from an
// image never analyzed would be actively misleading. Acknowledge honestly
// and redirect to the description-based path, which does work.
function photoAcknowledgmentResponse(lang: Lang): { content: string; messageType: string; metadata?: Record<string, any> } {
  return {
    content: t(
      lang,
      `📸 Thanks for the photo! I can't fully analyze images yet, but I'm good with descriptions — tell me what you're seeing (spots, yellowing, wilting, holes, powdery coating) and I'll help from there.`,
      `📸 Asante kwa picha! Bado sijaweza kuchambua picha kikamilifu, lakini ninaweza kusaidia kwa maelezo — niambie unachokiona (madoa, njano, kunyauka, mashimo, ganda jeupe) nami nitakusaidia kutoka hapo.`,
    ),
    messageType: "text",
  };
}

// Advisory response generator
export function generateAdvisoryResponse(content: string, lang: Lang = "en", _cropId?: number): {
  content: string;
  messageType: string;
  metadata?: Record<string, any>;
} {
  const lower = content.toLowerCase();

  // Pest/disease/symptom responses — checked before crop-name matching so a
  // message like "my tomato has brown spots" gets the actual symptom
  // response instead of always falling into the generic crop intro below.
  // Keywords match what this response itself lists as example symptoms.
  if (
    hasAny(lower, [
      "pest", "disease", "problem", "spot", "yellow", "wilt", "hole", "powder", "mold", "rot", "bug", "insect",
      "wadudu", "ugonjwa", "tatizo", "shida", "doa", "madoa", "njano", "manjano", "nyauka", "shimo", "mashimo", "ukungu", "oza", "mdudu",
    ])
  ) {
    return {
      content: t(
        lang,
        `I'm here to help with crop problems! 🔍\n\nPlease **upload a photo** of the affected plant, and I'll help diagnose the issue. You can also describe the symptoms:\n- Yellowing leaves?\n- Brown spots?\n- Wilting?\n- Holes in leaves?\n- White powdery coating?`,
        `Niko hapa kukusaidia na matatizo ya mazao! 🔍\n\nTafadhali **pakia picha** ya mmea ulioathirika, nami nitakusaidia kubaini tatizo. Unaweza pia kueleza dalili:\n- Majani kugeuka manjano?\n- Madoa ya kahawia?\n- Kunyauka?\n- Mashimo kwenye majani?\n- Ganda jeupe kama unga?`,
      ),
      messageType: "text",
      metadata: {
        actions: t(lang, "Upload Photo,Describe Symptoms", "Pakia Picha,Eleza Dalili").split(","),
      },
    };
  }

  // Crop selection responses
  if (hasAny(lower, ["tomato", "nyanya"])) {
    return {
      content: t(lang, `Great choice! Tomatoes are high-value crops. What stage are your tomatoes at?`, `Chaguo zuri! Nyanya ni zao lenye thamani kubwa. Nyanya zako ziko katika hatua gani?`),
      messageType: "quick_reply",
      metadata: {
        quickReplies: t(
          lang,
          "Nursery/Seedling,Vegetative,Flowering,Fruiting,Harvest",
          "Kitalu/Miche,Ukuaji wa Majani,Kuchanua Maua,Kuzaa Matunda,Mavuno",
        ).split(","),
      },
    };
  }

  if (hasAny(lower, ["onion", "kitunguu", "vitunguu"])) {
    return {
      content: t(lang, `Excellent! Onions store well and have steady demand. What stage are your onions at?`, `Vizuri sana! Vitunguu huhifadhika vizuri na vina soko la uhakika. Vitunguu vyako viko katika hatua gani?`),
      messageType: "quick_reply",
      metadata: {
        quickReplies: t(
          lang,
          "Nursery/Seedling,Vegetative,Bulbing,Maturing,Harvest",
          "Kitalu/Miche,Ukuaji wa Majani,Kutengeneza Vitunguu,Kukomaa,Mavuno",
        ).split(","),
      },
    };
  }

  if (hasAny(lower, ["maize", "corn", "mahindi"])) {
    return {
      content: t(lang, `Maize is a staple crop with great market potential! What stage are your maize plants at?`, `Mahindi ni zao kuu lenye soko zuri! Mahindi yako yako katika hatua gani?`),
      messageType: "quick_reply",
      metadata: {
        quickReplies: t(
          lang,
          "Germination,Vegetative,Tasseling,Grain Filling,Harvest",
          "Kuota,Ukuaji wa Majani,Kutoa Singa,Kujaza Nafaka,Mavuno",
        ).split(","),
      },
    };
  }

  if (hasAny(lower, ["coffee", "kahawa"])) {
    return {
      content: t(lang, `Coffee farming is rewarding! What stage are your coffee trees at?`, `Kilimo cha kahawa kina faida nzuri! Mikahawa yako iko katika hatua gani?`),
      messageType: "quick_reply",
      metadata: {
        quickReplies: t(
          lang,
          "Pruning,Flowering,Berry Development,Harvest,Processing",
          "Kupogoa,Kuchanua Maua,Kukua kwa Matunda,Mavuno,Uchakataji",
        ).split(","),
      },
    };
  }

  if (hasAny(lower, ["potato", "viazi"])) {
    return {
      content: t(lang, `Potatoes are profitable root crops! What stage are your potatoes at?`, `Viazi ni zao la mizizi lenye faida! Viazi vyako viko katika hatua gani?`),
      messageType: "quick_reply",
      metadata: {
        quickReplies: t(
          lang,
          "Planting,Sprouting,Tuber Initiation,Tuber Bulking,Harvest",
          "Kupanda,Kuchipua,Kuanza kwa Mizizi,Kukua kwa Mizizi,Mavuno",
        ).split(","),
      },
    };
  }

  // Stage-specific responses
  if (hasAny(lower, ["flowering", "kuchanua", "maua"])) {
    return {
      content: t(
        lang,
        `**Flowering Stage Guide** 🍅\n\n1. **Watering**: Keep soil moist, not waterlogged. 2-3 times/week.\n2. **Fertilizer**: Top-dress at the rate on the bag label or from your soil test\n3. **Pest Watch**: Check for whiteflies and aphids daily\n4. **Support**: Stake plants to prevent lodging\n\nWould you like help with pests at this stage?`,
        `**Mwongozo wa Hatua ya Kuchanua Maua** 🍅\n\n1. **Kumwagilia**: Weka udongo unyevu, sio kujaa maji. Mara 2-3 kwa wiki.\n2. **Mbolea**: Ongeza mbolea kwa kiwango kilicho kwenye mfuko au kutoka kipimo cha udongo\n3. **Ufuatiliaji wa Wadudu**: Angalia inzi weupe na vidukari kila siku\n4. **Msaada**: Weka vigingi kuzuia mimea kulala chini\n\nUngependa msaada kuhusu wadudu katika hatua hii?`,
      ),
      messageType: "text",
      metadata: {
        actions: t(lang, "View Full Calendar,Set Reminder,Ask About Pests", "Ona Ratiba Kamili,Weka Ukumbusho,Uliza Kuhusu Wadudu").split(","),
      },
    };
  }

  if (hasAny(lower, ["nursery", "seedling", "kitalu", "miche"])) {
    return {
      content: t(
        lang,
        `**Nursery/Seedling Stage Guide** 🌱\n\n1. **Seed Selection**: Use certified seeds for best germination\n2. **Seedbed Prep**: Mix soil with compost (3:1 ratio)\n3. **Sowing**: Plant seeds 1cm deep, 2cm apart\n4. **Watering**: Light misting twice daily\n5. **Protection**: Use shade net (50%) for first 2 weeks\n\nGermination typically takes 5-10 days. Ready for transplant at 4-6 weeks!`,
        `**Mwongozo wa Hatua ya Kitalu/Miche** 🌱\n\n1. **Uchaguzi wa Mbegu**: Tumia mbegu bora zilizothibitishwa kwa kuota vizuri\n2. **Maandalizi ya Kitalu**: Changanya udongo na mboji (uwiano wa 3:1)\n3. **Kupanda**: Panda mbegu kina cha sentimita 1, umbali wa sentimita 2\n4. **Kumwagilia**: Nyunyizia maji kidogo mara mbili kwa siku\n5. **Kinga**: Tumia wavu wa kivuli (50%) kwa wiki 2 za kwanza\n\nKuota huchukua siku 5-10. Tayari kupandikizwa baada ya wiki 4-6!`,
      ),
      messageType: "text",
      metadata: {
        actions: t(lang, "View Full Calendar,Ask About Transplanting", "Ona Ratiba Kamili,Uliza Kuhusu Kupandikiza").split(","),
      },
    };
  }

  if (hasAny(lower, ["harvest", "mavuno", "vuna"])) {
    return {
      content: t(
        lang,
        `**Harvest Stage Guide** 🌾\n\n1. **Timing**: Harvest early morning for best shelf life\n2. **Tools**: Use clean sharp knives/cutters\n3. **Handling**: Avoid bruising - handle with care\n4. **Sorting**: Grade by size and quality\n5. **Storage**: Keep in shaded, ventilated area\n\nPost your harvest on the marketplace to connect with buyers!`,
        `**Mwongozo wa Hatua ya Mavuno** 🌾\n\n1. **Wakati**: Vuna asubuhi na mapema ili yadumu zaidi\n2. **Vifaa**: Tumia visu/mikasi safi na yenye ncha kali\n3. **Utunzaji**: Epuka kubonyeza - shughulikia kwa uangalifu\n4. **Upangaji**: Panga kwa ukubwa na ubora\n5. **Uhifadhi**: Weka mahali penye kivuli na hewa ya kutosha\n\nWeka mavuno yako sokoni ili kuungana na wanunuzi!`,
      ),
      messageType: "text",
      metadata: {
        actions: t(lang, "Post to Marketplace,View Buyer Prices", "Weka Sokoni,Ona Bei za Wanunuzi").split(","),
      },
    };
  }

  // Product recommendations
  // Honest fertiliser guidance — no invented products or prices.
  if (hasAny(lower, ["product", "recommend", "fertilizer", "fertiliser", "bidhaa", "pendekezo", "mbolea"])) {
    return {
      content: t(
        lang,
        `**Choosing fertiliser** 🌱\n\n1. **Test your soil first** if you can — KALRO and private labs test for pH and nutrients, so you buy only what the soil needs.\n2. **At planting:** a phosphorus-rich fertiliser (e.g. DAP or NPK 23:23:0) or well-rotted manure/compost helps roots establish.\n3. **Top-dressing:** a nitrogen fertiliser (e.g. CAN) during fast growth.\n4. **Rates:** follow the bag label, your soil test or your extension officer — they depend on the crop, soil and expected yield.\n\nPrices vary by area — compare at your local agrovet. Tell me your crop and county and I'll be more specific.`,
        `**Kuchagua mbolea** 🌱\n\n1. **Pima udongo wako kwanza** ukiweza — KALRO na maabara binafsi hupima pH na virutubisho, ili ununue kile tu udongo unahitaji.\n2. **Wakati wa kupanda:** mbolea yenye fosforasi nyingi (k.m. DAP au NPK 23:23:0) au samadi/mboji iliyooza vizuri husaidia mizizi.\n3. **Kuongeza mbolea (top-dressing):** mbolea ya naitrojeni (k.m. CAN) wakati mmea unakua haraka.\n4. **Viwango:** fuata maelezo ya mfuko, kipimo cha udongo au afisa wa kilimo — hutegemea zao, udongo na mavuno unayotarajia.\n\nBei hutofautiana kwa eneo — linganisha kwenye agrovet iliyo karibu nawe. Niambie zao lako na kaunti yako nikupe ushauri mahususi zaidi.`,
      ),
      messageType: "text",
    };
  }

  // Photo/diagnosis upload
  if (hasAny(lower, ["photo", "picture", "image", "picha"])) {
    return {
      content: t(
        lang,
        `Please upload a clear photo of the affected crop. For best results:\n\n1. Take photo in good daylight\n2. Include both healthy and affected areas\n3. Focus on the specific problem area\n4. Include a leaf/stem close-up\n\nI'll analyze it and provide diagnosis and treatment recommendations!`,
        `Tafadhali pakia picha safi ya zao lililoathirika. Kwa matokeo bora:\n\n1. Piga picha wakati wa mchana wenye mwanga mzuri\n2. Jumuisha sehemu zenye afya na zilizoathirika\n3. Lenga sehemu maalum yenye tatizo\n4. Jumuisha picha ya karibu ya jani/shina\n\nNitachambua na kutoa uchunguzi na mapendekezo ya matibabu!`,
      ),
      messageType: "text",
      metadata: {
        actions: t(lang, "Take Photo,Choose from Gallery", "Piga Picha,Chagua kwenye Picha Zako").split(","),
      },
    };
  }

  // Default greeting/help response
  return {
    content: t(
      lang,
      `Welcome to Shamba Sokoni Advisory! 🌱 I'm your farming assistant.\n\nHow can I help you today?\n\n**Quick Options:**\n• Select a crop for stage-by-stage guidance\n• Diagnose crop problems (upload a photo)\n• Get spray & fertilizer schedules\n• View market prices\n• Connect with buyers\n\nWhat crop are you growing?`,
      `Karibu kwenye Ushauri wa Shamba Sokoni! 🌱 Mimi ni msaidizi wako wa kilimo.\n\nNaweza kukusaidiaje leo?\n\n**Chaguo za Haraka:**\n• Chagua zao kupata mwongozo wa hatua kwa hatua\n• Bainisha matatizo ya mazao (pakia picha)\n• Pata ratiba za dawa na mbolea\n• Ona bei za soko\n• Ungana na wanunuzi\n\nUnalima zao gani?`,
    ),
    messageType: "quick_reply",
    metadata: {
      quickReplies: t(lang, "Tomato,Onion,Maize,Potato,Coffee,Other", "Nyanya,Kitunguu,Mahindi,Viazi,Kahawa,Nyingine").split(","),
    },
  };
}

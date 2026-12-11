import { authRouter } from "./auth-router";
import { marketRouter } from "./market-router";
import { advisoryRouter } from "./advisory-router";
import { pricesRouter } from "./prices-router";
import { ratingsRouter } from "./ratings-router";
import { mpesaRouter } from "./mpesa-router";
import { settingsRouter } from "./settings-router";
import { paypalRouter } from "./paypal-router";
import { pesapalRouter } from "./pesapal-router";
import { plantingRouter } from "./planting-router";
import { announcementsRouter } from "./announcements-router";
import { farmerPostsRouter } from "./farmer-posts-router";
import { verificationRouter } from "./verification-router";
import { pushRouter } from "./push-router";
import { businessRouter } from "./business-router";
import { createRouter, publicQuery } from "./middleware";

export const appRouter = createRouter({
  ping:          publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth:          authRouter,
  market:        marketRouter,
  advisory:      advisoryRouter,
  prices:        pricesRouter,
  ratings:       ratingsRouter,
  mpesa:         mpesaRouter,
  settings:      settingsRouter,
  paypal:        paypalRouter,
  pesapal:       pesapalRouter,
  planting:      plantingRouter,
  announcements: announcementsRouter,
  farmerPosts:   farmerPostsRouter,
  verification:  verificationRouter,
  push:          pushRouter,
  business:      businessRouter,
});

export type AppRouter = typeof appRouter;

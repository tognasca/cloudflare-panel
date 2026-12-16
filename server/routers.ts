import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getUserByOpenId, upsertUser } from "./db";
import { LOCAL_ADMIN_ID, LOCAL_SESSION_MS, localAdminSessionAppId, verifyLocalAdminPassword } from "./_core/local-auth";
import { sdk } from "./_core/sdk";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { cloudflareRouter } from "./routers/cloudflare";
import { deploymentRouter } from "./routers/deployment";
import { infrastructureRouter } from "./routers/infrastructure";
import { publicationRouter } from "./routers/publication";

// Re-export types for deployment
export type { SitesConfig, Deployments, DeploymentLogs } from "../drizzle/schema";

// A bounded global window also covers access through a shared reverse proxy.
let loginWindowEnds = 0;
let loginAttempts = 0;

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    localEnabled: publicProcedure.query(() => Boolean(localAdminSessionAppId())),
    localLogin: publicProcedure.input(z.object({ password: z.string().min(1).max(256) })).mutation(async ({ ctx, input }) => {
      const appId = localAdminSessionAppId();
      if (!appId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Login local indisponível." });
      const cookies = getSessionCookieOptions(ctx.req);
      const origin = ctx.req.get("Origin");
      const host = ctx.req.get("Host");
      const loopback = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin ?? "");
      if (!cookies.secure && (!loopback || new URL(origin!).host !== host)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Use localhost ou o endereço HTTPS do painel." });
      }
      const now = Date.now();
      if (now >= loginWindowEnds) {
        loginAttempts = 0;
        loginWindowEnds = now + 60_000;
      }
      if (loginAttempts >= 10) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Aguarde um minuto e tente de novo." });
      loginAttempts++;
      if (!await verifyLocalAdminPassword(input.password)) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Senha incorreta." });
      }
      const name = "Administrador local";
      await upsertUser({ openId: LOCAL_ADMIN_ID, name, role: "admin", loginMethod: "local" });
      const user = await getUserByOpenId(LOCAL_ADMIN_ID);
      if (!user || user.role !== "admin") throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
      const token = await sdk.signSession({ openId: LOCAL_ADMIN_ID, appId, name }, { expiresInMs: LOCAL_SESSION_MS });
      ctx.res.cookie(COOKIE_NAME, token, { ...cookies, sameSite: "lax", maxAge: LOCAL_SESSION_MS });
      return user;
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      const sameSite = ctx.user?.loginMethod === "local" || !cookieOptions.secure ? "lax" : cookieOptions.sameSite;
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, sameSite, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  cloudflare: cloudflareRouter,
  deployment: deploymentRouter,
  infrastructure: infrastructureRouter,
  publication: publicationRouter,
});

export type AppRouter = typeof appRouter;

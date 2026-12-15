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

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  cloudflare: cloudflareRouter,
  deployment: deploymentRouter,
  infrastructure: infrastructureRouter,
  publication: publicationRouter,
});

export type AppRouter = typeof appRouter;

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { parsePublication, savePublicationJson, signPublication } from "../../ops/publish-protocol.mjs";
import { adminProcedure, router } from "../_core/trpc";

const request = z.object({
  name: z.string().max(40), image: z.string().max(255), hostname: z.string().max(253),
  port: z.number(), containerPort: z.number(), healthPath: z.string().max(128), postgres: z.boolean(),
});

function settings() {
  const directory = process.env.CFP_PUBLISH_QUEUE;
  const key = process.env.CFP_PUBLISH_KEY;
  return directory && key && Buffer.byteLength(key) >= 32 ? { directory, key } : null;
}

function plan(input: z.infer<typeof request>) {
  try {
    return parsePublication(input);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Revise o nome, a imagem com digest, o domínio, as portas e o caminho HTTP." });
  }
}

export const publicationRouter = router({
  configuration: adminProcedure.query(() => ({ configured: Boolean(settings()) })),
  preview: adminProcedure.input(request).mutation(({ input }) => plan(input)),
  submit: adminProcedure.input(request).mutation(async ({ input, ctx }) => {
    const config = settings();
    if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Conecte o agente de publicação primeiro." });
    const id = randomUUID();
    const job = { id, actor: ctx.user!.id, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), spec: plan(input) };
    await savePublicationJson(join(config.directory, `${id}.request.json`), signPublication(job, config.key));
    return { id };
  }),
  status: adminProcedure.input(z.uuid()).query(async ({ input }) => {
    const config = settings();
    if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    try {
      const raw = await readFile(join(config.directory, `${input}.result.json`), "utf8");
      return z.object({ id: z.uuid(), status: z.string().max(40), updatedAt: z.iso.datetime() }).parse(JSON.parse(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const raw = await readFile(join(config.directory, `${input}.request.json`), "utf8");
      const { expiresAt } = JSON.parse(JSON.parse(raw).body);
      return { id: input, status: Date.parse(expiresAt) <= Date.now() ? "expired" : "queued", updatedAt: null };
    }
  }),
});

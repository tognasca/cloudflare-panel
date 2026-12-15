import { open } from "node:fs/promises";
import { z } from "zod";
import { findPortConflicts } from "../port-conflicts";
import { protectedProcedure, router } from "../_core/trpc";

const container = z.object({
  id: z.string(), name: z.string(), image: z.string(), state: z.string(),
  health: z.string().nullable(), project: z.string().nullable(), service: z.string().nullable(),
  restartCount: z.number(), exitCode: z.number(),
  ports: z.record(z.string(), z.array(z.object({ HostIp: z.string(), HostPort: z.string() })).nullable()).nullable(),
});
const probe = z.object({
  ok: z.boolean(), code: z.number().nullable(), reason: z.string().nullable(), latencyMs: z.number(),
});
const snapshot = z.object({
  observedAt: z.iso.datetime(),
  dockerStatus: z.enum(["available", "unavailable"]),
  incidents: z.array(z.object({
    id: z.uuid(), cause: z.string(), affected: z.array(z.string()),
    openedAt: z.iso.datetime(), closedAt: z.iso.datetime().nullable(), lastSeenAt: z.iso.datetime(),
  })),
  containers: z.array(container).nullable(),
  resources: z.object({
    images: z.array(z.string()).nullable(), networks: z.array(z.string()).nullable(),
    volumes: z.array(z.string()).nullable(),
  }).nullish(),
  host: z.object({
    cpuPercent: z.number().nullable(), memoryFreeBytes: z.number(), memoryTotalBytes: z.number(),
    storage: z.object({ totalBytes: z.number(), freeBytes: z.number() }).nullable(),
    uptimeSeconds: z.number(),
  }).optional(),
  cloudflaredWindowsService: z.string().nullable(),
  projects: z.array(z.object({
    name: z.string(), composeFiles: z.array(z.string()),
    branch: z.string().nullable(), commit: z.string().nullable(), dirty: z.boolean().nullable(),
  })),
  systems: z.array(z.object({
    name: z.string(), project: z.string(), environment: z.string(),
    state: z.enum(["operational", "unavailable", "degraded", "maintenance", "disabled", "unknown"]),
    local: probe.nullable(), external: probe.nullable(),
    services: z.array(z.object({ name: z.string(), container: container.nullable() })),
    lastRecovery: z.object({ at: z.iso.datetime(), result: z.string() }).nullable(),
  })),
});

export const infrastructureRouter = router({
  inventory: protectedProcedure.query(async () => {
    const filename = process.env.INFRA_SNAPSHOT_PATH;
    if (!filename) return { status: "unconfigured" as const, data: null };
    try {
      const file = await open(filename, "r");
      try {
        const limit = 4 * 1024 * 1024;
        const buffer = Buffer.alloc(limit + 1);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        if (bytesRead > limit) return { status: "invalid" as const, data: null };
        const data = snapshot.parse(JSON.parse(buffer.toString("utf8", 0, bytesRead)));
        const age = Date.now() - Date.parse(data.observedAt);
        const status = age < -60_000 || age > 120_000 ? "stale" as const : "current" as const;
        return { status, data: { ...data, portConflicts: findPortConflicts(data.containers ?? []) } };
      } finally {
        await file.close();
      }
    } catch (error) {
      const status = (error as NodeJS.ErrnoException).code === "ENOENT" ? "waiting" as const : "invalid" as const;
      return { status, data: null };
    }
  }),
});

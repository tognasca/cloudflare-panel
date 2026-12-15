import { eq, and, desc, sql } from "drizzle-orm";
import { sitesConfig, deployments, deploymentLogs, type InsertSitesConfig, type InsertDeployments, type InsertDeploymentLogs } from "../drizzle/schema";
import { getDb } from "./db";

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  return db;
}

export async function getSitesConfig(userId: number) {
  return (await database()).select().from(sitesConfig).where(eq(sitesConfig.userId, String(userId)));
}

export async function getSiteConfigById(userId: number, siteId: number) {
  const rows = await (await database()).select().from(sitesConfig)
    .where(and(eq(sitesConfig.userId, String(userId)), eq(sitesConfig.id, siteId))).limit(1);
  return rows[0] ?? null;
}

type ImportedSite = Pick<InsertSitesConfig, "name" | "type" | "port" | "dockerEnabled" | "domain" | "deploymentMethod">;

export async function importSites(userId: number, sites: ImportedSite[]) {
  const owner = String(userId);
  await (await database()).transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(913087, ${userId})`);
    for (const site of sites) {
      const domain = site.domain.trim().toLowerCase();
      const match = and(eq(sitesConfig.userId, owner), sql`lower(trim(${sitesConfig.domain})) = ${domain}`);
      const existing = await tx.select({ id: sitesConfig.id }).from(sitesConfig).where(match).limit(2);
      if (existing.length > 1) throw new Error(`Domínio duplicado no catálogo: ${domain}`);
      const values = { ...site, domain };
      if (existing.length === 1) {
        await tx.update(sitesConfig).set({ ...values, updatedAt: new Date() })
          .where(eq(sitesConfig.id, existing[0].id));
      } else {
        await tx.insert(sitesConfig).values({ ...values, userId: owner });
      }
    }
  });
}

export async function getDeployments(userId: number, limit = 50) {
  return (await database()).select().from(deployments)
    .where(eq(deployments.userId, String(userId))).orderBy(desc(deployments.startedAt)).limit(limit);
}

export async function saveDeployment(deployment: InsertDeployments) {
  const rows = await (await database()).insert(deployments).values(deployment).returning();
  return rows[0];
}

export async function updateDeployment(deploymentId: number, updates: Partial<InsertDeployments>) {
  return (await database()).update(deployments).set(updates).where(eq(deployments.id, deploymentId));
}

export async function saveDeploymentLog(log: InsertDeploymentLogs) {
  return (await database()).insert(deploymentLogs).values(log);
}

export async function getDeploymentLogs(deploymentId: number, limit = 100) {
  return (await database()).select().from(deploymentLogs)
    .where(eq(deploymentLogs.deploymentId, deploymentId)).orderBy(desc(deploymentLogs.createdAt)).limit(limit);
}

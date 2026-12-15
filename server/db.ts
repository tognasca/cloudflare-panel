import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "node:path";
import { decryptCloudflareToken, encryptCloudflareToken } from "./token-vault";
import {
  cfSettings,
  commandHistory,
  type InsertCfSettings,
  type InsertCommandHistory,
  type InsertUser,
  users,
} from "../drizzle/schema";

export async function migrateDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for migrations");
  const client = postgres(url, { max: 1, connect_timeout: 5 });
  try {
    // The advisory lock and migration share the only pooled connection.
    await client`select pg_advisory_lock(913087, 1)`;
    await migrate(drizzle(client), { migrationsFolder: resolve("drizzle/postgres") });
  } finally {
    await client.end();
  }
}

export async function checkDatabase() {
  const db = await getDb();
  if (!db) throw new Error("Database not configured");
  await db.execute(sql`select 1 from public.users limit 1`);
}

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const client = postgres(process.env.DATABASE_URL, { connect_timeout: 5, connection: { statement_timeout: 5000 } });
      _db = drizzle(client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }
  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];
    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    }

    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();

    await db
      .insert(users)
      .values(values)
      .onConflictDoUpdate({
        target: users.openId,
        set: updateSet,
      });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}

// --- Cloudflare Settings ---

export async function getCfSettings(userId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(cfSettings)
    .where(eq(cfSettings.userId, String(userId)))
    .limit(1);
  const settings = result[0];
  return settings ? { ...settings, apiToken: decryptCloudflareToken(settings.apiToken) } : null;
}

export async function saveCfSettings(data: InsertCfSettings) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const apiToken = encryptCloudflareToken(data.apiToken);
  const existing = await db
    .select()
    .from(cfSettings)
    .where(eq(cfSettings.userId, data.userId))
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(cfSettings)
      .set({
        apiToken,
        accountId: data.accountId,
        baseDomain: data.baseDomain,
        updatedAt: new Date(),
      })
      .where(eq(cfSettings.userId, data.userId));
  } else {
    await db.insert(cfSettings).values({ ...data, apiToken });
  }
}

// --- Command History ---

export async function saveCommandHistory(data: InsertCommandHistory) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(commandHistory).values(data).returning();
  return result[0];
}

export async function updateCommandHistory(
  id: number,
  output: string,
  status: "success" | "error"
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(commandHistory)
    .set({ output, status })
    .where(eq(commandHistory.id, id));
}

export async function getCommandHistory(userId: number, limit = 50) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(commandHistory)
    .where(eq(commandHistory.userId, String(userId)))
    .limit(limit);
}
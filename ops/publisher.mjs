import { portAvailable, runPublicationTool } from "./publication-tools.mjs";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { localTunnel } from "./local-tunnel.mjs";
import { parsePublication, savePublicationJson, verifyPublication } from "./publish-protocol.mjs";

const execute = promisify(execFile);
const runDocker = args => execute("docker", args, {
  timeout: 180000, windowsHide: true, maxBuffer: 1024 * 1024,
});
const uuid = /^[a-f0-9-]{36}$/;

export function insertIngress(config, hostname, port) {
  const ingress = config?.ingress;
  const fallback = ingress?.at(-1);
  if (!Array.isArray(ingress) || !fallback?.service || fallback.hostname || fallback.path ||
      ingress.slice(0, -1).some(rule => !rule.hostname || rule.hostname === hostname ||
        (rule.hostname.startsWith("*.") && hostname.endsWith(rule.hostname.slice(1))))) {
    throw new Error("O Tunnel não tem fallback válido ou já atende o hostname");
  }
  return { ...config, ingress: [...ingress.slice(0, -1), { hostname, service: `http://127.0.0.1:${port}` }, fallback] };
}

export function composeFor(spec, password) {
  const services = {
    app: {
      image: spec.image,
      ports: [`127.0.0.1:${spec.port}:${spec.containerPort}`],
      restart: "unless-stopped",
    },
  };
  if (!spec.postgres) return { services };
  services.db = {
    image: "postgres:16-alpine",
    environment: { POSTGRES_USER: "app", POSTGRES_DB: "app", POSTGRES_PASSWORD: password },
    healthcheck: { test: ["CMD", "pg_isready", "-U", "app", "-d", "app"], interval: "5s", timeout: "3s", retries: 12 },
    volumes: ["database:/var/lib/postgresql/data"],
    restart: "unless-stopped",
  };
  services.app.environment = { DATABASE_URL: `postgres://app:${password}@db:5432/app` };
  services.app.depends_on = { db: { condition: "service_healthy" } };
  return { services, volumes: { database: {} } };
}

function cloudflare(settings) {
  return async (path, method = "GET", body) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      method, redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${settings.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(`Cloudflare recusou a operação (HTTP ${response.status})`);
    return payload.result;
  };
}

async function waitHttp(url) {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(4000) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch { /* wait for the application or ingress */ }
    if (attempt < 14) await delay(2000);
  }
  throw new Error("A sondagem HTTP não retornou sucesso");
}

export async function publish(job, path, settings, progress, adapters = {}) {
  const spec = parsePublication(job.spec);
  if (!spec.hostname.endsWith(`.${settings.domain}`)) throw new Error("Domínio fora da zona autorizada");
  if (!settings.imagePrefixes.some(prefix => spec.image.startsWith(`${prefix}/`))) {
    throw new Error("Imagem fora dos registros autorizados");
  }
  const cf = adapters.cloudflare ?? cloudflare(settings);
  const tunnel = `/accounts/${settings.account}/cfd_tunnel/${settings.tunnel}`;
  const dns = `/zones/${settings.zone}/dns_records`;
  const configPath = `${tunnel}/configurations`;
  const project = `cfp-${spec.name}`;
  const file = join(path, "compose.yml");
  const docker = adapters.docker ?? runDocker;
  const checkHttp = adapters.checkHttp ?? waitHttp;
  const compose = (...args) => docker(["compose", "--project-name", project, "-f", file, ...args]);
  let started = false;
  let configApplied = false;
  let recordId;
  await progress("preflight");
  if (!await (adapters.portAvailable ?? portAvailable)(spec.port)) {
    await progress("port_unavailable");
    return;
  }
  const current = await cf(tunnel);
  if (current.config_src !== (settings.localConfig ? "local" : "cloudflare") || current.status !== "healthy") {
    throw new Error("Tunnel indisponível ou com modo de gerenciamento diferente");
  }
  const local = settings.localConfig ? await localTunnel(settings, adapters) : null;
  const readConfig = () => local ? local.read() : cf(configPath);
  const applyConfig = config => local ? local.apply(config) : cf(configPath, "PUT", { config });
  const { config: original } = await readConfig();
  const candidate = insertIngress(original, spec.hostname, spec.port);
  const existing = await cf(`${dns}?name=${encodeURIComponent(spec.hostname)}`);
  if (existing.length) throw new Error("O hostname já possui DNS");
  const { stdout } = await docker(["ps", "-aq", "--filter", `label=com.docker.compose.project=${project}`]);
  if (stdout.trim()) throw new Error("O projeto Docker já existe");
  await writeFile(file, JSON.stringify(composeFor(spec, randomBytes(24).toString("hex")), null, 2), { flag: "wx", mode: 0o600 });
  if (local) await local.backup(join(path, "ingress-backup.yml"));
  else await writeFile(join(path, "ingress-backup.json"), JSON.stringify(original), { flag: "wx", mode: 0o600 });
  try {
    await progress("starting");
    started = true;
    await compose("up", "-d", "--wait", "--wait-timeout", "100");
    await progress("local_check");
    await checkHttp(`http://127.0.0.1:${spec.port}${spec.healthPath}`);
    const latest = await readConfig();
    if (!isDeepStrictEqual(latest.config, original)) throw new Error("O Tunnel mudou durante a publicação");
    await progress("routing");
    configApplied = true;
    await applyConfig(candidate);
    const record = await cf(dns, "POST", {
      type: "CNAME", name: spec.hostname, content: `${settings.tunnel}.cfargotunnel.com`, proxied: true, ttl: 1,
      comment: `Cloudflare Panel ${job.id}`,
    });
    recordId = record.id;
    await progress("public_check");
    await checkHttp(`https://${spec.hostname}${spec.healthPath}`);
    await progress("published");
  } catch {
    let clean = true;
    if (configApplied) {
      try {
        const records = await cf(`${dns}?name=${encodeURIComponent(spec.hostname)}`);
        const owned = records.find(record => record.comment === `Cloudflare Panel ${job.id}` &&
          record.content === `${settings.tunnel}.cfargotunnel.com` && (!recordId || record.id === recordId));
        if (owned && /^[a-f0-9]{32}$/.test(owned.id)) await cf(`${dns}/${owned.id}`, "DELETE");
      } catch { clean = false; }
      try {
        const latest = await readConfig();
        if (isDeepStrictEqual(latest.config, candidate)) await applyConfig(original);
        else if (!isDeepStrictEqual(latest.config, original)) clean = false;
      } catch { clean = false; }
    }
    if (started) {
      try { await compose("stop"); } catch { clean = false; }
    }
    await progress(clean ? "failed_rolled_back" : "manual_review");
  }
}

export async function processPublications(directory, privateDirectory, env = process.env, adapters) {
  const settings = {
    key: env.CFP_PUBLISH_KEY, token: env.CFP_PUBLISH_CF_TOKEN,
    account: env.CFP_PUBLISH_CF_ACCOUNT, zone: env.CFP_PUBLISH_CF_ZONE,
    tunnel: env.CFP_PUBLISH_CF_TUNNEL, domain: env.CFP_PUBLISH_DOMAIN,
    localConfig: env.CFP_PUBLISH_LOCAL_CONFIG, cloudflaredBin: env.CFP_PUBLISH_CLOUDFLARED_BIN,
    imagePrefixes: (env.CFP_PUBLISH_IMAGE_PREFIXES ?? "").split(",").map(prefix => prefix.trim()).filter(Boolean),
  };
  if (Buffer.byteLength(settings.key ?? "") < 32) return;
  const publishConfigured = settings.token &&
    [settings.account, settings.zone].every(id => /^[a-f0-9]{32}$/.test(id ?? "")) &&
    uuid.test(settings.tunnel ?? "") && settings.domain && settings.imagePrefixes.length &&
    (!settings.localConfig || (settings.cloudflaredBin && process.platform === "win32"));
  const jobs = await readdir(directory).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const filename of jobs.sort()) {
    if (!filename.endsWith(".request.json")) continue;
    const id = filename.slice(0, -".request.json".length);
    if (!uuid.test(id)) continue;
    const path = resolve(privateDirectory, id);
    const progress = (status, result) => savePublicationJson(join(directory, `${id}.result.json`), {
      id, status, result, updatedAt: new Date().toISOString(),
    });
    let job;
    try {
      job = verifyPublication(JSON.parse(await readFile(join(directory, filename), "utf8")), settings.key);
      if (job.id !== id || !Number.isFinite(Date.parse(job.expiresAt)) || Date.parse(job.expiresAt) <= Date.now()) continue;
    } catch { continue; }
    await mkdir(privateDirectory, { recursive: true });
    try { await mkdir(path); } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
    try {
      if (job.tool) {
        await progress("tool_check");
        const result = await runPublicationTool(job.tool, settings, adapters?.docker ?? runDocker);
        await progress("tool_ready", result);
      } else if (publishConfigured) {
        await publish(job, path, settings, progress, adapters);
      } else {
        await progress("agent_configuration_missing");
      }
    } catch {
      await progress(job.tool ? "tool_failed" : "rejected");
    }
    break;
  }
}

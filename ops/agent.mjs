import { processPublications } from "./publisher.mjs";
import { dispatchIncidentWebhook, webhookSettings } from "./incident-webhook.mjs";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, statfs, writeFile } from "node:fs/promises";
import { cpus, freemem, totalmem, uptime } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const hostOptions = { timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true };
const composeNames = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];
// Use Docker's JSON encoder for all strings, including labels from third-party containers.
const dockerFormat = `{"id":{{json .Id}},"name":{{json .Name}},"state":{{json .State.Status}},"health":{{with index .State "Health"}}{{json .Status}}{{else}}null{{end}},"project":{{with index .Config "Labels"}}{{json (index . "com.docker.compose.project")}}{{else}}null{{end}},"service":{{with index .Config "Labels"}}{{json (index . "com.docker.compose.service")}}{{else}}null{{end}},"restartCount":{{.RestartCount}},"exitCode":{{.State.ExitCode}},"ports":{{with index .NetworkSettings "Ports"}}{{json .}}{{else}}{{json (index .HostConfig "PortBindings")}}{{end}},"image":{{json .Config.Image}}}`;

async function docker(args) {
  const { stdout } = await execute("docker", args, hostOptions);
  return stdout.trim();
}

async function listContainers() {
  const ids = (await docker(["ps", "-aq", "--no-trunc"])).split(/\s+/).filter(Boolean);
  const containers = [];
  for (let index = 0; index < ids.length; index += 100) {
    const output = await docker(["inspect", "--type", "container", "--format", dockerFormat, ...ids.slice(index, index + 100)]);
    containers.push(...output.split(/\r?\n/).map(line => JSON.parse(line)));
  }
  return containers;
}

function cpuTimes() {
  return cpus().reduce((sum, cpu) => ({
    idle: sum.idle + cpu.times.idle,
    total: sum.total + Object.values(cpu.times).reduce((time, value) => time + value, 0),
  }), { idle: 0, total: 0 });
}

async function diskUsage(root) {
  const disk = await statfs(root).catch(() => null);
  return disk ? { totalBytes: disk.blocks * disk.bsize, freeBytes: disk.bavail * disk.bsize } : null;
}

async function dockerResources(available) {
  if (!available) return null;
  const [images, networks, volumes] = await Promise.all([
    ["image", "ls", "--format", "{{.Repository}}:{{.Tag}}"],
    ["network", "ls", "--format", "{{.Name}}"],
    ["volume", "ls", "--format", "{{.Name}}"],
  ].map(args => docker(args).then(output => [...new Set(output.split(/\r?\n/).filter(Boolean))]).catch(() => null)));
  return { images, networks, volumes };
}

async function cloudflaredService() {
  if (process.platform !== "win32") return null;
  const command = "$service = Get-Service -Name cloudflared -ErrorAction SilentlyContinue; if ($service) { $service.Status.ToString() }";
  try {
    const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], hostOptions);
    return stdout.trim() || "not_installed";
  } catch {
    return "unknown";
  }
}

async function discover(root) {
  const projects = [];
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (!item.isDirectory() || item.name.startsWith(".")) continue;
    const directory = join(root, item.name);
    const paths = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const composeFiles = paths.filter(entry => entry.isFile() && composeNames.includes(entry.name))
      .map(entry => entry.name).sort();
    const hasGit = paths.some(entry => entry.name === ".git");
    if (!hasGit && !composeFiles.length) continue;
    let branch = null;
    let commit = null;
    let dirty = null;
    if (hasGit) {
      branch = await execute("git", ["-C", directory, "branch", "--show-current"], hostOptions)
        .then(result => result.stdout.trim() || null).catch(() => null);
      commit = await execute("git", ["-C", directory, "rev-parse", "HEAD"], hostOptions)
        .then(result => result.stdout.trim()).catch(() => null);
      dirty = await execute("git", ["--no-optional-locks", "-C", directory, "status", "--porcelain"], hostOptions)
        .then(result => Boolean(result.stdout.trim())).catch(() => null);
    }
    projects.push({ name: item.name, composeFiles, branch, commit, dirty });
  }
  return projects.sort((first, second) => first.name.localeCompare(second.name));
}

export async function probe(check) {
  if (!check) return null;
  const started = performance.now();
  try {
    const response = await fetch(check.url, {
      method: check.method ?? "GET",
      signal: AbortSignal.timeout(5000),
      redirect: "manual",
    });
    await response.body?.cancel();
    const expected = check.expected ?? [200];
    return {
      ok: expected.includes(response.status),
      code: response.status,
      latencyMs: Math.round(performance.now() - started),
      reason: expected.includes(response.status) ? null : `http_${response.status}`,
    };
  } catch (error) {
    const code = error.cause?.code ?? error.code;
    let reason = "connection";
    if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) reason = "dns";
    if (/CERT|TLS|SSL/.test(code ?? "")) reason = "tls";
    if (error.name === "TimeoutError") reason = "timeout";
    return { ok: false, code: null, latencyMs: Math.round(performance.now() - started), reason };
  }
}

function validateCheck(check, local) {
  if (!check) return;
  const url = new URL(check.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("URL de monitoramento inválida");
  }
  if (local && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("A sonda local deve usar loopback");
  }
  if (!["GET", "HEAD"].includes(check.method ?? "GET") ||
      (check.expected && (!Array.isArray(check.expected) || !check.expected.length ||
        check.expected.some(code => !Number.isInteger(code) || code < 100 || code > 499)))) {
    throw new Error("Método ou códigos HTTP inválidos");
  }
}

function validatePolicy(config) {
  if (!Array.isArray(config.systems) || !config.root || !config.snapshot) throw new Error("Configuração incompleta");
  const identifiers = new Set();
  for (const system of config.systems) {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(system.project) || identifiers.has(system.project) ||
        !["production", "staging", "development", "disabled"].includes(system.environment) ||
        !Array.isArray(system.services) || !system.services.length ||
        new Set(system.services).size !== system.services.length ||
        system.services.some(service => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(service)) ||
        !["off", "simulate", "start"].includes(system.recovery ?? "off")) {
      throw new Error("Política de sistema inválida ou duplicada");
    }
    if (system.maintenanceWindows && (!Array.isArray(system.maintenanceWindows) ||
        system.maintenanceWindows.some(window => {
          const explicitZone = /(?:Z|[+-]\d{2}:\d{2})$/;
          return !explicitZone.test(window.start) || !explicitZone.test(window.end) ||
            !(Date.parse(window.start) < Date.parse(window.end));
        }))) throw new Error("Janela de manutenção inválida");
    validateCheck(system.local, true);
    validateCheck(system.public, false);
    if (system.recovery && system.recovery !== "off" && (!system.local || !system.public)) {
      throw new Error("Recuperação exige sondas local e pública");
    }
    identifiers.add(system.project);
  }
}

function inMaintenance(system, now = Date.now()) {
  return system.maintenance === true || (system.maintenanceWindows ?? []).some(window =>
    Date.parse(window.start) <= now && now < Date.parse(window.end)
  );
}

export function updateIncidents(incidents, systems, dockerStatus, observedAt) {
  const failures = new Map();
  if (dockerStatus === "unavailable") {
    failures.set("docker", {
      cause: "docker_unavailable",
      affected: systems.filter(({ state }) => !["disabled", "maintenance"].includes(state))
        .map(({ config }) => config.project),
    });
  } else {
    for (const { config, selected, local, external, state } of systems) {
      if (!["degraded", "unavailable"].includes(state)) continue;
      const issue = selected?.find(container => !container || container.state !== "running" || container.health === "unhealthy");
      const cause = issue ? (issue.state !== "running" ? `container_${issue.state}` : "container_unhealthy")
        : selected?.includes(null) ? "container_missing_or_ambiguous"
        : local?.reason ?? external?.reason ?? "health_pending";
      failures.set(`system:${config.project}`, { cause, affected: [config.project] });
    }
  }
  for (const incident of incidents) {
    if (incident.closedAt) continue;
    const current = failures.get(incident.key);
    if (current) {
      Object.assign(incident, current, { lastSeenAt: observedAt });
      failures.delete(incident.key);
    } else if (incident.key === "docker" || dockerStatus === "available") {
      const monitored = systems.find(({ config }) => incident.key === `system:${config.project}`);
      if (incident.key === "docker" || monitored?.state === "operational") incident.closedAt = observedAt;
    }
  }
  for (const [key, failure] of failures) {
    incidents.push({ id: randomUUID(), key, ...failure, openedAt: observedAt, lastSeenAt: observedAt, closedAt: null });
  }
  const open = incidents.filter(incident => !incident.closedAt);
  const closed = incidents.filter(incident => incident.closedAt).slice(-100);
  return [...open, ...closed];
}

export function systemState(system, containers, local, external) {
  if (system.environment === "disabled") return "disabled";
  if (inMaintenance(system)) return "maintenance";
  if (!containers) return "unknown";
  if (containers.some(container => !container || container.state !== "running" || container.health === "unhealthy") ||
      local?.ok === false) return "unavailable";
  if (external?.ok === false || containers.some(container => container.health === "starting")) return "degraded";
  if (!local?.ok) return "unknown";
  return "operational";
}

export function recoveryPlan(system, containers, state, history, now) {
  if (system.environment !== "production" || inMaintenance(system, now) || !system.local || !system.public ||
      !["simulate", "start"].includes(system.recovery) || state !== "unavailable" || !containers ||
      history.consecutive < 2 || history.attempts >= 3 || now < history.nextAttempt) return null;
  // Only start existing, uniquely identified services. Refuse partial or ambiguous inventories.
  if (containers.some(container => !container || !/^[a-f0-9]{64}$/.test(container.id))) return null;
  const stopped = containers.findIndex(container => ["created", "exited"].includes(container.state));
  if (stopped < 0 || containers.some(container => !["running", "created", "exited"].includes(container.state))) return null;
  if (containers.slice(0, stopped).some(container => container.state !== "running" || container.health !== "healthy")) return null;
  return containers[stopped].id;
}

async function saveJson(filename, data) {
  await mkdir(dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
  await rename(temporary, filename);
}

async function loadHistory(filename) {
  try {
    return new Map(Object.entries(JSON.parse(await readFile(filename, "utf8"))));
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
}

async function run(configPath, once) {
  const startup = JSON.parse(await readFile(configPath, "utf8"));
  validatePolicy(startup);
  const snapshotPath = resolve(startup.snapshot);
  const statePath = join(dirname(configPath), "recovery-state.json");
  const history = await loadHistory(statePath);
  const webhookPath = join(dirname(configPath), "incident-webhook-state.json");
  const incidentPath = join(dirname(configPath), "incidents.json");
  let previousCpu = cpuTimes();
  let publishing;
  let incidents = await readFile(incidentPath, "utf8").then(JSON.parse).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  do {
    const config = JSON.parse(await readFile(configPath, "utf8"));
    validatePolicy(config);
    let containers = null;
    let dockerStatus = "available";
    try {
      containers = await listContainers();
    } catch {
      dockerStatus = "unavailable";
    }

    const systems = await Promise.all(config.systems.map(async system => {
      const selected = containers && system.services.map(service => {
        const matches = containers.filter(container => container.project === system.project && container.service === service);
        return matches.length === 1 ? matches[0] : null;
      });
      const skip = system.environment === "disabled" || inMaintenance(system);
      const [local, external] = skip ? [null, null] : await Promise.all([probe(system.local), probe(system.public)]);
      const state = systemState(system, selected, local, external);
      return { config: system, selected, state, local, external };
    }));
    const observedAt = new Date().toISOString();
    const nextCpu = cpuTimes();
    const elapsedCpu = nextCpu.total - previousCpu.total;
    const cpuPercent = elapsedCpu > 0
      ? Math.max(0, Math.min(100, 100 * (1 - (nextCpu.idle - previousCpu.idle) / elapsedCpu)))
      : null;
    previousCpu = nextCpu;
    const [projects, storage, resources, service] = await Promise.all([
      discover(resolve(config.root)), diskUsage(resolve(config.root)),
      dockerResources(dockerStatus === "available"), cloudflaredService(),
    ]);
    // A failed snapshot path prevents write actions. The backend treats old snapshots as stale.
    incidents = updateIncidents(incidents, systems, dockerStatus, observedAt);
    await saveJson(incidentPath, incidents);
    await saveJson(snapshotPath, {
      observedAt,
      dockerStatus,
      incidents,
      projects,
      resources,
      host: { cpuPercent, memoryFreeBytes: freemem(), memoryTotalBytes: totalmem(), storage, uptimeSeconds: uptime() },
      cloudflaredWindowsService: service,
      containers,
      systems: systems.map(({ config: system, state, local, external, selected }) => ({
        name: system.name ?? system.project,
        project: system.project,
        environment: system.environment,
        state,
        local,
        external,
        services: system.services.map((name, index) => ({ name, container: selected?.[index] ?? null })),
        lastRecovery: history.get(system.project)?.lastRecovery ?? null,
      })),
    });
    for (const { config: system, selected, state, local, external } of systems) {
      const entry = history.get(system.project) ?? { attempts: 0, consecutive: 0, nextAttempt: 0 };
      if (state === "operational" && local?.ok && external?.ok) {
        if (entry.lastRecovery?.result === "started_pending_health") {
          entry.lastRecovery.result = "validated";
          entry.lastRecovery.validatedAt = observedAt;
          console.log(JSON.stringify({ action: "recovery_validation", project: system.project, ...entry.lastRecovery }));
        }
        entry.attempts = 0;
        entry.nextAttempt = 0;
      }
      entry.consecutive = state === "unavailable" ? entry.consecutive + 1 : 0;
      history.set(system.project, entry);
      const now = Date.now();
      const id = recoveryPlan(system, selected, state, entry, now);
      if (!id) continue;
      entry.attempts += 1;
      entry.nextAttempt = now + 60_000 * 2 ** (entry.attempts - 1);
      entry.lastRecovery = { at: observedAt, result: "pending", container: id };
      await saveJson(statePath, Object.fromEntries(history));
      let result = "simulated";
      if (system.recovery === "start") {
        try {
          await docker(["start", id]);
          result = "started_pending_health";
        } catch {
          result = "start_failed";
        }
      }
      entry.lastRecovery.result = result;
      console.log(JSON.stringify({ action: "recovery", project: system.project, ...entry.lastRecovery }));
      await saveJson(statePath, Object.fromEntries(history));
    }
    await saveJson(statePath, Object.fromEntries(history));
    if (config.incidentWebhook === true) {
      try {
        const settings = webhookSettings(true);
        const state = await readFile(webhookPath, "utf8").then(JSON.parse).catch(error => {
          if (error.code === "ENOENT") return { enabledAt: observedAt, records: {} };
          throw error;
        });
        const event = await dispatchIncidentWebhook({ incidents, state, settings, persist: data => saveJson(webhookPath, data) });
        if (event) console.log(JSON.stringify(event));
      } catch {
        console.error("Falha na configuração ou persistência de alertas por webhook");
      }
    }
    if (!once && !publishing && typeof config.publicationQueue === "string") {
      publishing = processPublications(resolve(config.publicationQueue), join(dirname(configPath), ".publications"))
        .catch(() => console.error("Falha no processamento da fila de publicação"))
        .finally(() => { publishing = undefined; });
    }
    if (!once) await delay(15_000);
  } while (!once);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configPath = resolve(process.argv[2] ?? "ops/agent.json");
  run(configPath, process.argv.includes("--once")).catch(error => {
    console.error(`Agent failure (${basename(configPath)}): ${error.code ?? error.name}`);
    process.exitCode = 1;
  });
}

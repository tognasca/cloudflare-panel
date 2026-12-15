import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { processPublications } from "../ops/publisher.mjs";

const execute = promisify(execFile);
const queue = process.env.CFP_TEST_PUBLICATION_QUEUE;
const image = process.env.CFP_TEST_PUBLICATION_IMAGE;

test("publishes a site from the screen through Docker and an isolated ingress gateway", async ({ page }, info) => {
  test.skip(!queue || !image, "Requires Docker and explicit isolated test inputs");
  test.setTimeout(180_000);

  const suffix = randomBytes(4).toString("hex");
  const name = `e2e-${suffix}`;
  const project = `cfp-${name}`;
  const hostname = `${name}.example.test`;
  const folder = join(queue!, "claims");
  await mkdir(folder, { recursive: true });
  const tunnel = "10000000-0000-4000-8000-000000000001";
  const old = { hostname: "existing.example.test", service: "http://127.0.0.1:39999" };
  const fallback = { service: "http_status:404" };
  let ingress = [old, fallback];
  let dns: { id: string; name: string; content: string; comment: string } | undefined;
  let composeFile: string | undefined;

  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolveClose, reject) => listener.close(error => error ? reject(error) : resolveClose()));

  const gateway = createServer(async (request, response) => {
    const host = request.headers["x-test-route-host"];
    const origin = ingress.find(route => route.hostname === host);
    if (!origin || dns?.name !== host || dns.content !== `${tunnel}.cfargotunnel.com`) {
      response.writeHead(404).end();
      return;
    }
    try {
      const proxied = await fetch(new URL(request.url ?? "/", origin.service), { signal: AbortSignal.timeout(3000) });
      response.writeHead(proxied.status).end(await proxied.text());
    } catch {
      response.writeHead(502).end();
    }
  }).listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const gatewayUrl = `http://127.0.0.1:${(gateway.address() as { port: number }).port}`;

  try {
    await page.goto("/publication");
    await page.getByLabel("Nome do projeto").fill(name);
    await page.getByLabel("Imagem OCI com digest SHA-256").fill(image!);
    await page.getByLabel("Subdomínio").fill(hostname);
    await page.getByLabel("Porta local", { exact: true }).fill(String(port));
    await page.getByLabel("Porta no container").fill("8080");
    await page.getByLabel("Caminho de saúde").fill("/");
    await page.getByRole("button", { name: "Revisar publicação" }).click();
    await expect(page.getByRole("region", { name: "Revisão" })).toContainText(`${hostname} → 127.0.0.1:${port}`);
    await page.getByRole("button", { name: "Confirmar e publicar" }).click();
    await expect(page.getByRole("status")).toHaveText("Aguardando agente");

    const id = await page.evaluate(() => sessionStorage.getItem("publicationId"));
    expect(id).toBeTruthy();
    composeFile = join(folder, id!, "compose.yml");
    await processPublications(queue!, folder, {
      CFP_PUBLISH_KEY: "isolated-playwright-test-key-32-bytes",
      CFP_PUBLISH_CF_TOKEN: "fixture-only",
      CFP_PUBLISH_CF_ACCOUNT: "a".repeat(32),
      CFP_PUBLISH_CF_ZONE: "b".repeat(32),
      CFP_PUBLISH_CF_TUNNEL: tunnel,
      CFP_PUBLISH_DOMAIN: "example.test",
      CFP_PUBLISH_IMAGE_PREFIXES: image!.split("/").slice(0, -1).join("/"),
    }, {
      cloudflare: async (url: string, method = "GET", body: { config?: { ingress: typeof ingress }; name?: string; content?: string; comment?: string } = {}) => {
        if (url.endsWith(tunnel)) return { config_src: "cloudflare", status: "healthy" };
        if (url.endsWith("/configurations")) {
          if (method === "PUT") ingress = body.config!.ingress;
          return { config: { ingress } };
        }
        if (url.includes("/dns_records?")) return dns ? [dns] : [];
        if (url.endsWith("/dns_records") && method === "POST") {
          dns = { id: "c".repeat(32), name: body.name!, content: body.content!, comment: body.comment! };
          return dns;
        }
        if (method === "DELETE" && url.endsWith(`/dns_records/${"c".repeat(32)}`)) {
          dns = undefined;
          return {};
        }
        throw new Error(`Unexpected Cloudflare fixture call: ${method} ${url}`);
      },
      checkHttp: async (url: string) => {
        const target = new URL(url);
        const viaGateway = target.protocol === "https:";
        await expect.poll(async () => {
          try {
            const reply = await fetch(viaGateway ? new URL(target.pathname, gatewayUrl) : target, {
              headers: viaGateway ? { "x-test-route-host": target.hostname } : undefined,
              signal: AbortSignal.timeout(3000),
            });
            return reply.ok && (await reply.text()).includes("Welcome to nginx");
          } catch { return false; }
        }, { timeout: 15_000 }).toBe(true);
      },
    });
    await expect(page.getByRole("status")).toHaveText("Publicado", { timeout: 10_000 });
    const compose = JSON.parse(await readFile(composeFile, "utf8"));
    expect(compose.services.app.ports).toEqual([`127.0.0.1:${port}:8080`]);
    expect(compose.services.db.ports).toBeUndefined();
    expect(compose.services.db.volumes).toEqual(["database:/var/lib/postgresql/data"]);
    expect(ingress).toEqual([old, { hostname, service: `http://127.0.0.1:${port}` }, fallback]);
    expect(dns).toMatchObject({ name: hostname, content: `${tunnel}.cfargotunnel.com` });
    const { stdout } = await execute("docker", [
      "compose", "-p", project, "-f", composeFile, "exec", "-T", "db", "psql", "-U", "app", "-d", "app", "-At", "-c", "SELECT 1",
    ]);
    expect(stdout.trim()).toBe("1");
    const evidence = info.outputPath("publication-evidence.json");
    await writeFile(evidence, JSON.stringify({
      project, hostname, port, ingress, dns, postgres: "SELECT 1", status: "published",
      site: "nginx real em Docker", cloudflare: "gateway isolado de teste",
    }, null, 2));
    await info.attach("publication-evidence", { path: evidence, contentType: "application/json" });
  } finally {
    gateway.close();
    if (composeFile && await access(composeFile).then(() => true, () => false)) {
      await execute("docker", ["compose", "-p", project, "-f", composeFile, "down", "-v"], { timeout: 70000 });
    }
  }
});

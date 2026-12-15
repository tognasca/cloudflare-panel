import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { z } from "zod";
import * as deploymentDb from "../deployment-db";
import * as YAML from "yaml";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

// ==========================
// SCHEMAS
// ==========================
const YamlSiteSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["react", "angular", "mvc", "static", "node", "python"]),
  port: z.number().int().min(1).max(65535),
  docker: z.boolean().default(false),
  domain: z.string().min(1),
  deploymentMethod: z.enum(["tunnel", "pages", "workers"]).default("tunnel"),
});

// ==========================
// HELPERS
// ==========================

// 🔥 CONVERTE QUALQUER YAML → sites
function parseYamlToSites(yamlContent: string) {
  const parsed: any = YAML.parse(yamlContent);

  // formato padrão
  if (Array.isArray(parsed?.sites)) {
    return z.array(YamlSiteSchema).parse(parsed.sites);
  }

  // formato cloudflare tunnel
  if (Array.isArray(parsed?.ingress)) {
    return z.array(YamlSiteSchema).parse(parsed.ingress
      .filter((r: any) => typeof r.hostname === "string" && typeof r.service === "string" && /^https?:\/\//.test(r.service))
      .map((r: any) => {
        const port = Number(new URL(r.service).port || (r.service.startsWith("https:") ? 443 : 80));

        return {
          name: r.hostname.split(".")[0],
          type: "node" as const,
          port,
          docker: false,
          domain: r.hostname,
          deploymentMethod: "tunnel",
        };
      }));
  }

  throw new Error("YAML inválido: formato não suportado");
}

export function prepareTunnelCandidate(source: string, domain: string, port: number) {
  const hostname = domain.toLowerCase();
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname)) {
    throw new Error("Hostname inválido");
  }
  const document = YAML.parseDocument(source);
  if (document.errors.length) throw new Error("YAML Cloudflare inválido");
  const ingress = document.get("ingress");
  if (!YAML.isSeq(ingress) || ingress.items.length === 0) {
    throw new Error("A configuração precisa ter uma regra ingress padrão");
  }

  const seen = new Set<string>();
  const rules = ingress.items.map((node, index) => {
    if (!YAML.isMap(node) || typeof node.get("service") !== "string") {
      throw new Error("Regra ingress inválida");
    }
    const host = node.get("hostname");
    const routePath = node.get("path");
    if (host != null && typeof host !== "string") throw new Error("Hostname ingress inválido");
    if (routePath != null && typeof routePath !== "string") throw new Error("Caminho ingress inválido");
    if (!host && !routePath && index !== ingress.items.length - 1) {
      throw new Error("A regra ingress padrão deve ficar no final");
    }
    const key = JSON.stringify([host?.toLowerCase() ?? "", routePath ?? ""]);
    if (seen.has(key)) throw new Error("Regras ingress duplicadas");
    seen.add(key);
    return { host: host?.toLowerCase(), routePath };
  });
  const fallback = rules.at(-1)!;
  if (fallback.host || fallback.routePath) throw new Error("Regra ingress padrão ausente");
  if (rules.some(rule => rule.host === hostname)) {
    throw new Error("Já existem regras para esse hostname. Revise-as antes de alterar.");
  }
  const firstWildcard = rules.findIndex(rule => rule.host?.startsWith("*.") && hostname.endsWith(rule.host.slice(1)));
  const firstPathOnly = rules.findIndex(rule => !rule.host && rule.routePath);
  const position = Math.min(...[firstWildcard, firstPathOnly, rules.length - 1].filter(index => index >= 0));
  ingress.items.splice(position, 0, document.createNode({
    hostname,
    service: `http://localhost:${port}`,
  }));
  return document.toString();
}

export const deploymentRouter = router({
  // ==========================
  // UPLOAD YAML
  // ==========================
  uploadYaml: protectedProcedure
    .input(z.object({ yamlContent: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        const sites = parseYamlToSites(input.yamlContent);
        const domains = sites.map(site => site.domain.trim().toLowerCase());
        if (domains.some(domain => !domain) || new Set(domains).size !== domains.length) {
          throw new Error("O arquivo contém domínio vazio ou duplicado");
        }
        await deploymentDb.importSites(ctx.user.id, sites.map((site, index) => ({
          name: site.name,
          type: site.type,
          port: site.port,
          dockerEnabled: site.docker ? 1 : 0,
          domain: domains[index],
          deploymentMethod: site.deploymentMethod,
        })));
        return { success: true, count: sites.length };
      } catch (err) {
        throw new Error(`Erro YAML: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),

  deployToPages: protectedProcedure
    .input(z.object({ siteId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const site = await deploymentDb.getSiteConfigById(ctx.user.id, input.siteId);
      if (!site) throw new Error("Site não encontrado");
      throw new Error("Cloudflare Pages ainda não está integrado. Nenhum deploy foi realizado.");
    }),

  // ==========================
  // LISTAR SITES
  // ==========================
  listSites: protectedProcedure.query(async ({ ctx }) => {
    const sites = await deploymentDb.getSitesConfig(ctx.user.id);
    return sites.map((s) => ({
      id: s.id,
      name: s.name,
      type: s.type,
      port: s.port,
      domain: s.domain,
      status: s.status,
      deploymentMethod: s.deploymentMethod,
      dockerEnabled: s.dockerEnabled === 1,
    }));
  }),

  // ==========================
  // DEPLOY TUNNEL REAL
  // ==========================
  deployToTunnel: adminProcedure
    .input(z.object({ siteId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const site = await deploymentDb.getSiteConfigById(ctx.user.id, input.siteId);
      if (!site) throw new Error("Site não encontrado");
      if (site.deploymentMethod !== "tunnel") throw new Error("O site não utiliza Tunnel");
      const configuredPath = process.env.TUNNEL_CONFIG_PATH;
      if (!configuredPath) throw new Error("Configure TUNNEL_CONFIG_PATH com o YAML existente");
      const configPath = path.resolve(configuredPath);
      const source = await fs.readFile(configPath, "utf8");
      const candidate = prepareTunnelCandidate(source, site.domain, site.port);
      const sourceHash = createHash("sha256").update(source).digest("hex");
      const deploymentResult = await deploymentDb.saveDeployment({
        userId: String(ctx.user.id),
        siteId: input.siteId,
        status: "in_progress",
        deploymentMethod: "tunnel",
      });

      const deploymentId = deploymentResult.id;

      try {
        const candidatePath = `${configPath}.candidate-${deploymentId}.yml`;
        await fs.writeFile(candidatePath, candidate, { flag: "wx", mode: 0o600 });
        await deploymentDb.saveDeploymentLog({
          deploymentId,
          level: "warn",
          message: `Candidato ${path.basename(candidatePath)} preparado. SHA-256 da origem: ${sourceHash}. Valide com cloudflared antes de aplicar.`,
        });

        await deploymentDb.updateDeployment(deploymentId, {
          status: "in_progress",
          tunnelUrl: `https://${site.domain}`,
        });

        return {
          success: true,
          tunnelUrl: `https://${site.domain}`,
          requiresServiceRestart: true,
          deploymentId,
        };
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);

        await deploymentDb.updateDeployment(deploymentId, {
          status: "error",
          errorMessage: errorMsg,
          completedAt: new Date(),
        });

        throw err;
      }
    }),

  startSite: protectedProcedure
    .input(z.object({ siteId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const site = await deploymentDb.getSiteConfigById(ctx.user.id, input.siteId);
      if (!site) throw new Error("Site não encontrado");
      throw new Error("Iniciar site requer integração com o gerenciador de serviços; nenhuma alteração de status foi realizada.");
    }),

  stopSite: protectedProcedure
    .input(z.object({ siteId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const site = await deploymentDb.getSiteConfigById(ctx.user.id, input.siteId);
      if (!site) throw new Error("Site não encontrado");
      throw new Error("Parar site requer integração com o gerenciador de serviços; nenhuma alteração de status foi realizada.");
    }),
  getDeploymentLogs: protectedProcedure
    .input(z.object({ deploymentId: z.number() }))
    .query(async ({ ctx, input }) => {
      const deployments = await deploymentDb.getDeployments(ctx.user.id, 1000);
      if (!deployments.some(d => d.id === input.deploymentId)) throw new Error("Deployment não encontrado");
      const logs = await deploymentDb.getDeploymentLogs(input.deploymentId);

      return logs.map((log) => ({
        id: log.id,
        level: log.level,
        message: log.message,
        createdAt: log.createdAt,
      }));
    }),


});
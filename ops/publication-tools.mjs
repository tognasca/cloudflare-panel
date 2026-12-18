import { createServer } from "node:net";

export function parsePublicationTool(value) {
  if (value?.type === "ports" && (value.port == null || (Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535))) {
    return { type: "ports", port: value.port ?? null };
  }
  if (value?.type === "digest" && typeof value.image === "string" && value.image.length <= 200 &&
      /^[a-z0-9]+(?:[.-][a-z0-9]+)+(?:\:\d{1,5})?\/(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*:[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(value.image)) {
    return { type: "digest", image: value.image };
  }
  throw new Error("Informe uma porta válida ou uma imagem como ghcr.io/empresa/site:1.0.");
}

export function portAvailable(port) {
  return new Promise(resolve => {
    const socket = createServer();
    socket.once("error", () => resolve(false));
    socket.listen({ host: "127.0.0.1", port, exclusive: true }, () => socket.close(error => resolve(!error)));
  });
}

export async function runPublicationTool(input, settings, docker) {
  const tool = parsePublicationTool(input);
  if (tool.type === "ports") {
    const candidates = Array.from({ length: 24 }, (_, index) => 5186 + index);
    const results = await Promise.all(candidates.map(async port => ({ port, free: await portAvailable(port) })));
    return {
      ports: results.filter(item => item.free).map(item => item.port).slice(0, 8),
      available: tool.port === null ? null : await portAvailable(tool.port),
    };
  }
  if (!settings.imagePrefixes.some(prefix => tool.image.startsWith(`${prefix}/`))) {
    throw new Error("Registro de imagens não autorizado no agente.");
  }
  const { stdout } = await docker(["buildx", "imagetools", "inspect", tool.image]);
  const digest = stdout.match(/^Digest:\s*(sha256:[a-f0-9]{64})\s*$/m)?.[1];
  if (!digest) throw new Error("Digest indisponível.");
  return { image: `${tool.image.slice(0, tool.image.lastIndexOf(":"))}@${digest}` };
}

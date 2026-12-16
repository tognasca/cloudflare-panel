import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { isDeepStrictEqual, promisify } from "node:util";

const execute = promisify(execFile);

export async function localTunnel(settings, adapters = {}) {
  const { parseDocument } = await import("yaml");
  const path = settings.localConfig;
  const run = adapters.execute ?? ((file, args) => execute(file, args, { timeout: 30000, windowsHide: true }));
  const validate = file => run(settings.cloudflaredBin, ["tunnel", "--config", file, "ingress", "validate"]);
  const restart = () => run("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "Restart-Service -Name cloudflared -ErrorAction Stop; (Get-Service -Name cloudflared).WaitForStatus('Running', [TimeSpan]::FromSeconds(15))",
  ]);
  const replace = adapters.replace ?? ((temporary, destination) => execute("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference = 'Stop'; [IO.File]::Replace($env:CFP_TEMP_YAML, $env:CFP_TARGET_YAML, [NullString]::Value)",
  ], {
    env: { ...process.env, CFP_TEMP_YAML: temporary, CFP_TARGET_YAML: destination },
    timeout: 30000, windowsHide: true,
  }));
  const originalSource = await readFile(path, "utf8");
  const readDocument = source => {
    const document = parseDocument(source, { uniqueKeys: true });
    if (document.errors.length || document.get("tunnel") !== settings.tunnel) {
      throw new Error("YAML inválido ou Tunnel diferente do configurado");
    }
    return document;
  };
  const original = readDocument(originalSource).toJS({ maxAliasCount: 50 });
  let candidateSource;

  return {
    async read() {
      return { config: readDocument(await readFile(path, "utf8")).toJS({ maxAliasCount: 50 }) };
    },
    async apply(config) {
      const current = await readFile(path, "utf8");
      const restoring = isDeepStrictEqual(config, original);
      if (current !== (restoring ? candidateSource : originalSource)) throw new Error("O YAML mudou durante a publicação");
      let source = originalSource;
      if (!restoring) {
        const document = readDocument(originalSource);
        const ingress = document.get("ingress");
        ingress.items.splice(ingress.items.length - 1, 0, document.createNode(config.ingress.at(-2)));
        source = document.toString();
        if (!isDeepStrictEqual(readDocument(source).toJS({ maxAliasCount: 50 }), config)) {
          throw new Error("O candidato alteraria a configuração existente");
        }
        candidateSource = source;
      }
      const temporary = `${path}.${randomUUID()}.tmp.yml`;
      try {
        await writeFile(temporary, source, { flag: "wx", mode: 0o600 });
        await validate(temporary);
        if ((await readFile(path, "utf8")) !== current) throw new Error("O YAML mudou durante a validação");
        await replace(temporary, path);
        await restart();
      } finally {
        await rm(temporary, { force: true });
      }
    },
    async backup(destination) {
      await writeFile(destination, originalSource, { flag: "wx", mode: 0o600 });
    },
  };
}

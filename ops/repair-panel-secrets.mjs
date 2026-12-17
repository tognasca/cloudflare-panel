import { randomBytes, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const envPath = ".env";
const journalPath = ".env.credential-rotation";
const rotationTemp = ".env.credential-rotation.tmp";
const safePassword = /^[a-zA-Z0-9_.-]+$/;

export function prepareRotation(source) {
  const current = parseEnv(source);
  if (!safePassword.test(current.POSTGRES_PASSWORD ?? "")) {
    throw new Error("POSTGRES_PASSWORD ausente ou fora do formato compatível com este reparo.");
  }
  const key = current.CLOUDFLARE_TOKEN_KEY ?? "";
  const validKey = Buffer.from(key, "base64").length === 32;
  const password = randomBytes(32).toString("hex");
  const adminPassword = randomBytes(24).toString("base64url");
  const salt = randomBytes(16);
  const hash = scryptSync(adminPassword, salt, 64);
  const updates = {
    POSTGRES_PASSWORD: password,
    JWT_SECRET: randomBytes(32).toString("hex"),
    PANEL_LOCAL_ADMIN_HASH: `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`,
    ...(!validKey && { CLOUDFLARE_TOKEN_KEY: randomBytes(32).toString("base64") }),
  };
  let next = source;
  for (const [name, value] of Object.entries(updates)) {
    const entry = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=[^\\r\\n]*`, "gm");
    next = next.replace(entry, "").trimEnd() + `\n${name}=${value}\n`;
  }
  return { source, next, oldPassword: current.POSTGRES_PASSWORD, password, adminPassword, replacedKey: !validKey };
}

function docker(args, input) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("docker", args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    child.once("error", reject);
    child.once("close", code => resolvePromise(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function writeEnvironment(value) {
  await writeFile(rotationTemp, value, { mode: 0o600 });
  await rename(rotationTemp, envPath);
}

async function run(args) {
  if (args.length === 0 || args.includes("--help")) {
    console.log("Uso: node ops/repair-panel-secrets.mjs -p NOME -f docker-compose.yml [-f ARQUIVO]");
    return;
  }
  if (Object.hasOwn(process.env, "POSTGRES_PASSWORD")) {
    throw new Error("Remova POSTGRES_PASSWORD do ambiente do terminal antes de executar o reparo.");
  }
  const compose = (command, input) => docker(["compose", ...args, ...command], input);
  const psql = (password, sql) => compose([
    "exec", "-T", "db", "sh", "-c",
    'IFS= read -r PGPASSWORD && export PGPASSWORD && exec psql -w -h db -U cloudflare -d cloudflare_panel -v ON_ERROR_STOP=1 -q',
  ], `${password}\n${sql}\n`);
  const check = password => psql(password, "SELECT 1;");
  const change = (oldPassword, password) => psql(oldPassword, `ALTER ROLE cloudflare PASSWORD '${password}';`);
  const restart = () => compose(["up", "-d", "--no-deps", "--wait", "--wait-timeout", "120", "backend"]);

  if (await check(randomBytes(32).toString("hex"))) {
    throw new Error("O PostgreSQL aceitou uma senha aleatória. A rotação exige autenticação por senha para o serviço db.");
  }
  let journal;
  try {
    journal = JSON.parse(await readFile(journalPath, "utf8"));
    if (JSON.stringify(journal.args) !== JSON.stringify(args)) throw new Error("Repita o reparo com os mesmos argumentos Compose.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const plan = prepareRotation(await readFile(envPath, "utf8"));
    if (!await check(plan.oldPassword)) throw new Error("O banco existente não aceitou a senha atual. Confira o projeto Compose e se o serviço db está em execução.");
    journal = { ...plan, args };
    await writeFile(journalPath, JSON.stringify(journal), { flag: "wx", mode: 0o600 });
  }

  const { source, next, oldPassword, password, adminPassword, replacedKey } = journal;
  if (![oldPassword, password].every(value => typeof value === "string" && safePassword.test(value))) {
    throw new Error("Arquivo de recuperação inválido.");
  }
  const active = await readFile(envPath, "utf8");
  if (active !== source && active !== next) throw new Error("O .env foi alterado durante o reparo. Preserve o arquivo de recuperação antes de continuar.");

  if (!await check(password) && !(await check(oldPassword) && await change(oldPassword, password) && await check(password))) {
    throw new Error("Falha ao validar a troca de senha do banco. O arquivo de recuperação foi preservado.");
  }
  try {
    await writeEnvironment(next);
    if (!await restart()) throw new Error("Backend não ficou saudável com a nova configuração.");
  } catch (error) {
    if (await change(password, oldPassword) && await check(oldPassword)) {
      await writeEnvironment(source);
      if (await restart()) {
        await rm(journalPath);
        throw new Error(`${error.message} A configuração anterior foi restaurada.`);
      }
    }
    throw new Error("Falha ao validar a recuperação. Preserve .env.credential-rotation e repita com os mesmos argumentos Compose.");
  }
  if (await check(oldPassword)) throw new Error("O PostgreSQL ainda aceita a senha anterior. Confira o método de autenticação.");
  console.log("PostgreSQL aceita a nova senha e o backend está saudável.");
  console.log(`Nova senha local de administrador: ${adminPassword}`);
  if (replacedKey) console.log("Chave Cloudflare corrigida. Cadastre o novo token no painel.");
  await rm(journalPath);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

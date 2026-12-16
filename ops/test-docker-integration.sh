#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
workspace=$(mktemp -d)
project="cfp-audit-$(basename "$workspace" | tr '[:upper:]' '[:lower:]' | tr -cd '[:alnum:]')"
password="$(openssl rand -hex 24)"
session_secret="$(openssl rand -hex 32)"
db="$project-db"
backend="$project-backend"
volume="$project-data"

cleanup() {
  local status=$?
  if (( status != 0 )) && [[ -f "$workspace/inventory.json" ]]; then
    node --input-type=module - "$workspace/inventory.json" <<'NODE'
import { readFileSync } from "node:fs";
const { dockerStatus, systems } = JSON.parse(readFileSync(process.argv[2], "utf8"));
console.error(JSON.stringify({ dockerStatus, systems }, null, 2));
NODE
  fi
  docker rm -f "$backend" "$db" >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null 2>&1 || true
  # Remove only the disposable volume created by this test.
  docker volume rm "$volume" >/dev/null 2>&1 || true
  rm -rf "$workspace"
}
trap cleanup EXIT

docker network create "$project" >/dev/null
docker volume create "$volume" >/dev/null
docker run -d --name "$db" --network "$project" --network-alias db \
  --label "com.docker.compose.project=$project" --label com.docker.compose.service=db \
  --mount "type=volume,source=$volume,target=/var/lib/postgresql/data" \
  --health-cmd 'pg_isready -U panel -d panel' --health-interval 1s \
  -e POSTGRES_USER=panel -e POSTGRES_DB=panel -e POSTGRES_PASSWORD="$password" \
  postgres:16-alpine >/dev/null
for ((attempt=0; attempt<45; attempt++)); do
  if [[ $(docker inspect --format '{{.State.Health.Status}}' "$db") == healthy ]]; then break; fi
  sleep 1
done
[[ $(docker inspect --format '{{.State.Health.Status}}' "$db") == healthy ]]
runtime_args=()
if [[ ${CFP_TEST_HOST_BUILD:-false} == true ]]; then
  runtime_args=(--mount "type=bind,source=$PWD,target=/app,readonly")
fi
if [[ ${CFP_TEST_LOCAL_LOGIN:-false} == true ]]; then
  local_password="$(openssl rand -hex 24)"
  local_hash=$(LOCAL_TEST_PASSWORD="$local_password" node --input-type=module -e '
    import { randomBytes, scryptSync } from "node:crypto";
    const salt = randomBytes(16);
    console.log(`scrypt:${salt.toString("hex")}:${scryptSync(process.env.LOCAL_TEST_PASSWORD, salt, 64).toString("hex")}`);
  ')
  runtime_args+=(-e "PANEL_LOCAL_ADMIN_HASH=$local_hash")
fi
test_port=$(node -e 'require("node:net").createServer().listen(0, "127.0.0.1", function () { console.log(this.address().port); this.close(); });')
docker run -d --name "$backend" --network "$project" -p "127.0.0.1:$test_port:3001" \
  --label "com.docker.compose.project=$project" --label com.docker.compose.service=backend \
  --mount "type=bind,source=$workspace,target=/agent,readonly" \
  -e INFRA_SNAPSHOT_PATH=/agent/inventory.json -e VITE_APP_ID=integration -e "JWT_SECRET=$session_secret" \
  -e "DATABASE_URL=postgres://panel:$password@db:5432/panel" -e MIGRATE_ON_START=true \
  "${runtime_args[@]}" "${1:-cloudflare-panel-audit:local}" node dist/index.js >/dev/null

address=$(docker port "$backend" 3001/tcp)
probe="http://$address/api/ready"
wait_ready() {
  for ((attempt=0; attempt<45; attempt++)); do
    if curl --silent --fail --max-time 6 "$probe" >/dev/null; then return; fi
    sleep 1
  done
  docker logs --tail 20 "$backend" >&2
  return 1
}
wait_ready
docker exec "$db" psql -v ON_ERROR_STOP=1 -U panel -d panel -c \
  'INSERT INTO users ("openId", name) VALUES ('"'"'integration'"'"', '"'"'Preservado'"'"');' >/dev/null
[[ $(docker exec "$db" psql -At -U panel -d panel -c 'SELECT count(*) FROM drizzle.__drizzle_migrations') == 1 ]]
echo 'Migração PostgreSQL e prontidão inicial: OK'

if [[ ${CFP_TEST_LOCAL_LOGIN:-false} == true ]]; then
  LOCAL_TEST_URL="http://$address" LOCAL_TEST_PASSWORD="$local_password" node --input-type=module <<'NODE'
import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage();
  await page.goto(process.env.LOCAL_TEST_URL);
  const password = page.getByLabel("Senha do administrador");
  await password.fill("incorrect");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(page.getByRole("alert")).toHaveText("Senha incorreta.");
  await password.fill(process.env.LOCAL_TEST_PASSWORD);
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  await page.goto(process.env.LOCAL_TEST_URL + "/publication");
  await expect(page.getByRole("heading", { name: "Nova publicação" })).toBeVisible();
  await expect(page.getByText("Configure a fila e a chave do agente no servidor.")).toBeVisible();
  await page.getByRole("button", { name: /sair/i }).click();
  await expect(password).toBeVisible();
  await page.reload();
  await expect(password).toBeVisible();
} finally {
  await browser.close();
}
NODE
  echo 'Login local, acesso administrativo e logout em Chromium: OK'
fi

docker stop "$db" >/dev/null
[[ $(curl --silent --max-time 12 -o /dev/null -w '%{http_code}' "$probe") == 503 ]]
echo 'Banco indisponível retorna prontidão 503: OK'

# Simulate a simultaneous host outage by stopping only this test's panel.
docker stop "$backend" >/dev/null
node --input-type=module - "$workspace" "$project" "$probe" <<'NODE'
import { writeFileSync } from "node:fs";
const [, , root, project, url] = process.argv;
writeFileSync(`${root}/agent.json`, JSON.stringify({
  root, snapshot: `${root}/inventory.json`,
  systems: [{ project, environment: "production", services: ["db", "backend"],
    recovery: "start", local: { url }, public: { url } }],
}));
NODE
node ops/agent.mjs "$workspace/agent.json" --once
[[ $(docker inspect --format '{{.State.Status}}' "$db") == exited ]]
node ops/agent.mjs "$workspace/agent.json" --once
for ((attempt=0; attempt<45; attempt++)); do
  if [[ $(docker inspect --format '{{.State.Health.Status}}' "$db") == healthy ]]; then break; fi
  sleep 1
done
[[ $(docker inspect --format '{{.State.Health.Status}}' "$db") == healthy ]]
[[ $(docker inspect --format '{{.State.Status}}' "$backend") == exited ]]

# Expire the test wait window only. The unit suite covers the actual cooldown check.
node --input-type=module - "$workspace/recovery-state.json" "$project" <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
const [, , path, project] = process.argv;
const state = JSON.parse(readFileSync(path, "utf8"));
state[project].nextAttempt = 0;
writeFileSync(path, JSON.stringify(state));
NODE
node ops/agent.mjs "$workspace/agent.json" --once
wait_ready
node ops/agent.mjs "$workspace/agent.json" --once
node ops/agent.mjs "$workspace/agent.json" --once
node --input-type=module - "$workspace/inventory.json" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { systems } = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert.equal(systems[0].state, "operational");
assert.equal(systems[0].lastRecovery.result, "validated");
NODE
[[ $(docker exec "$db" psql -At -U panel -d panel -c 'SELECT name FROM users WHERE "openId" = '"'"'integration'"'"';') == Preservado ]]
[[ $(docker exec "$db" psql -At -U panel -d panel -c 'SELECT count(*) FROM drizzle.__drizzle_migrations') == 1 ]]
inventory="http://$address/api/trpc/infrastructure.inventory"
[[ $(curl --silent --max-time 12 -o /dev/null -w '%{http_code}' "$inventory") == 401 ]]
session=$(JWT_SECRET="$session_secret" node --input-type=module <<'NODE'
import { SignJWT } from "jose";
const token = await new SignJWT({ openId: "integration", name: "Preservado", appId: "integration" })
  .setProtectedHeader({ alg: "HS256" })
  .setExpirationTime("5m")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET));
console.log(token);
NODE
)
curl --silent --fail --cookie "app_session_id=$session" "$inventory" | node --input-type=module -e '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  const body = JSON.parse(readFileSync(0, "utf8"));
  assert.equal(body.result.data.json.status, "current");
  assert.equal(body.result.data.json.data.systems[0].state, "operational");
  assert.ok(body.result.data.json.data.host.memoryTotalBytes > 0);
  assert.ok(body.result.data.json.data.resources.volumes.length > 0);
'
echo 'API rejeita sessão ausente e entrega inventário real a usuário autenticado: OK'
echo 'Agente recuperou banco e painel em ordem, confirmou HTTP e preservou volume e registro de migração: OK'

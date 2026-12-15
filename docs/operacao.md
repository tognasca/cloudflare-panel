# Operação do Cloudflare Panel

## Instalação ou atualização no Windows

Use PowerShell no servidor com Docker Desktop iniciado e Node.js 22 ou posterior no PATH do usuário do Docker. Antes de atualizar, compare a cópia local com o GitHub e identifique o projeto Compose que possui o banco atual. Use o mesmo nome de projeto e contexto para manter o volume em uso.

```powershell
Set-Location C:\git\cloudflare-panel
git status --short --branch
git rev-parse HEAD
docker context show
docker compose ls
docker compose ps -a
docker compose config --services
Get-Service cloudflared
```

Em instalação nova, copie `.env.example` para `.env`. Preencha senha PostgreSQL, chave de sessão aleatória de pelo menos 32 bytes, chave `CLOUDFLARE_TOKEN_KEY` (32 bytes aleatórios em Base64), portal OAuth, identificador do aplicativo, origem canônica do painel e `OWNER_OPEN_ID` do administrador. Em instalação existente, preserve o arquivo e a senha do volume. A porta padrão do painel fica em loopback. Proteja com ACL NTFS a configuração do agente, o arquivo de ambiente, o diretório do inventário e os backups.

Em instalação nova execute `docker compose up -d --build`. Em instalações existentes, salve novamente o token Cloudflare para adotar a criptografia. Guarde a chave protegida junto à estratégia de backup. Em produção, execute o procedimento de publicação abaixo. A inicialização do backend no Compose aplica a migração PostgreSQL em `drizzle/postgres`. A migração inicial adota tabelas PostgreSQL preexistentes com esquema compatível. Teste primeiro uma cópia restaurada se houver alterações manuais ou se o banco tiver origem MySQL. O histórico de SQL MySQL permanece no repositório para referência.

```powershell
Invoke-RestMethod http://127.0.0.1:3001/api/health
Invoke-RestMethod http://127.0.0.1:3001/api/ready
docker compose ps
```

`/api/health` verifica o processo. `/api/ready` também verifica o acesso ao esquema do banco.

## Agente e recuperação

```powershell
Copy-Item .\ops\agent.example.json .\ops\agent.json
New-Item -ItemType Directory -Path .\.agent-data -Force
notepad .\ops\agent.json
node .\ops\agent.mjs .\ops\agent.json --once
Get-Content .\.agent-data\inventory.json -Raw | ConvertFrom-Json
.\ops\install-agent.ps1
Start-ScheduledTask -TaskName 'Cloudflare Panel Agent'
Get-ScheduledTaskInfo -TaskName 'Cloudflare Panel Agent'
```

A instalação registra uma tarefa para o logon do usuário atual. O Agendador impede instâncias simultâneas da tarefa e tenta reiniciá-la após falhas. Execute diagnósticos manuais após parar a tarefa para evitar disputas pelo estado persistente. A inicialização antes do logon depende de uma instalação do Docker capaz de atender nessa condição. Valide o comportamento do Docker Desktop nessa máquina com um reinício isolado. A tarefa usa o PATH e contexto Docker do usuário.

Use o nome real do projeto e serviço Compose. O agente identifica containers pelos rótulos `com.docker.compose.project` e `com.docker.compose.service`. A ordem de `services` é a ordem de inicialização. Serviços anteriores precisam declarar health check e estar saudáveis. A amostra inicia com recuperação desligada. Use `simulate` para revisar o plano. Para produção aprovada, configure sondas local e pública e altere para `start`. Use `maintenance: true` durante a janela ou informe `maintenanceWindows` com objetos `start` e `end` em ISO 8601 com fuso horário ou `environment: "disabled"` para sistemas fora de serviço. A sonda pública sai da mesma máquina do agente.

A recuperação confirma duas falhas consecutivas e só inicia containers existentes com associação única. O agente tenta até três ações por sequência de falhas, com esperas de 60, 120 e 240 segundos. A sequência é liberada após sucesso das duas sondas. A última tentativa é persistida em `ops/recovery-state.json`. Se o limite for atingido, corrija a causa, valide ambas as sondas e confira o estado na visão geral. Instalar ou recriar containers removidos é uma operação manual. O painel só recebe o arquivo de inventário por montagem somente leitura.

## Publicação do painel

1. Confirme a saúde dos sistemas existentes, a revisão instalada e que as alterações locais foram preservadas. Registre o ID da imagem atual com `docker compose images backend`.
2. Faça backup de `.env`, Compose e configuração Cloudflare para um diretório protegido. Use `pg_dump` em formato custom para o banco atual. Para o serviço padrão, `docker compose exec -T db pg_dump -U cloudflare -d cloudflare_panel -Fc -f /tmp/painel.dump` seguido de `docker compose cp db:/tmp/painel.dump C:\Backups\painel.dump`. Verifique o arquivo com `pg_restore --list` e teste a restauração em banco isolado.
3. Execute `corepack pnpm install --frozen-lockfile`, `corepack pnpm check`, `corepack pnpm test`, `corepack pnpm exec playwright install chromium` e `corepack pnpm test:e2e` na revisão candidata.
4. Execute `docker compose build backend`. Atualize apenas o backend com `docker compose up -d --no-deps backend`, com o banco já saudável. Confira `docker compose ps`, `docker compose logs --tail 100 backend`, `/api/ready`, OAuth e a origem pública. Registre o commit e o ID da imagem.
5. Para rollback do binário, use a última imagem validada com um override Compose que fixe `services.backend.image`. Aplique com `docker compose -f docker-compose.yml -f rollback.yml up -d --no-deps --no-build backend`. Use esse procedimento somente se a imagem anterior aceitar o esquema atual. Restauração do banco requer teste e autorização próprios.

## Alteração e rollback de ingress

A ação Tunnel prepara um candidato separado a partir de um YAML acessível ao backend. Configure `TUNNEL_CONFIG_PATH` para uma cópia de trabalho do YAML, mantenha-a atualizada e conceda escrita apenas no diretório de trabalho. A configuração ativa costuma estar em `C:\Windows\System32\config\systemprofile\.cloudflared\config.yml`. O painel mantém o arquivo ativo no host sob controle do operador.

No PowerShell, confirme que o hash SHA-256 do arquivo ativo coincide com o hash da origem registrado no deploy. Crie backup antes de alterar, compare o candidato e valide o YAML com o mesmo executável que atende o serviço.

```powershell
$bin = 'C:\Cloudflared\bin\cloudflared.exe'
$active = 'C:\Windows\System32\config\systemprofile\.cloudflared\config.yml'
$candidate = 'C:\Backups\config-candidate.yml'
Get-FileHash $active -Algorithm SHA256
& $bin tunnel --config $candidate ingress validate
if ($LASTEXITCODE -ne 0) { throw 'Validação de ingress falhou' }
Compare-Object (Get-Content $active) (Get-Content $candidate)
```

Registre a disponibilidade de todas as rotas afetadas antes da aplicação. Em janela autorizada, faça backup com `Copy-Item`, aplique o candidato e reinicie o serviço correto. Valide todas as origens locais e domínios públicos. Se uma rota regredir, restaure a cópia de backup, valide o YAML, reinicie o serviço e verifique novamente todos os sistemas atendidos.

A página Cloudflare lista túneis e resume conexões quando a conta e o token permitem a leitura. Para triagem de instâncias Cloudflared, compare o estado de `Get-Service cloudflared`, os processos `Get-Process cloudflared` e os containers do Docker com as conexões no Zero Trust. A execução simultânea, sozinha, é insuficiente para atribuir cada conexão a uma instância.

## Alertas de incidentes por webhook

Configure a URL HTTPS `CFP_INCIDENT_WEBHOOK_URL` e o segredo aleatório `CFP_INCIDENT_WEBHOOK_SECRET` (ao menos 32 bytes) no ambiente do usuário que executa a tarefa. Confirme que a tarefa recebe essas variáveis antes de habilitar `"incidentWebhook": true` em `ops/agent.json`. Faça o primeiro teste com um receptor de homologação. Os alertas são opcionais e funcionam mesmo com a recuperação em modo `off`.

O agente envia um POST JSON por ciclo para abertura e encerramento. O receptor deve verificar `X-CFP-Signature` com HMAC-SHA256 sobre `X-CFP-Timestamp`, um ponto e o corpo bruto. Valide o timestamp e use a chave `Idempotency-Key` para aceitar reenvios sem repetir o processamento. Responda com HTTP 2xx após persistir o evento. O agente preserva a chave entre tentativas, aplica backoff, respeita `Retry-After` em HTTP 429 e interrompe após cinco tentativas. O estado fica junto à configuração em `incident-webhook-state.json`. O endpoint e o segredo ficam fora do inventário.

Para a primeira implantação Windows, execute o agente com `recovery: "off"` e o webhook desligado. Compare os projetos e containers descobertos com as saídas de `docker compose ls` e `docker ps -a`, confirme o serviço Cloudflared, a sonda local e os domínios públicos. Valide a tarefa após logon em janela autorizada. Revise o resultado de `simulate` para cada política antes de autorizar `start`.

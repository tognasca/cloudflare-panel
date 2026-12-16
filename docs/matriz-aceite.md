# Auditoria e matriz de aceite

Base auditada: `1f1d79acf8b2ef55dbb4cfc5a35b08aba2c4eb4e`, branch `main`, cópia Cloud limpa. A árvore e o histórico recentes foram inventariados. A máquina Windows e seu checkout em `C:\git` precisam de inspeção própria para confirmar alterações locais, configurações e estado de produção.

## Componentes existentes

O painel usa React, Vite, Wouter, tRPC, Express e Drizzle. Reaproveitar OAuth, gerenciamento de zonas e DNS, configurações Cloudflare por usuário, importação YAML, histórico de deploy e visualizador de logs. O console interpreta comandos Cloudflare predefinidos. As tabelas em uso são definidas para PostgreSQL, enquanto o histórico de SQL publicado é MySQL. O Compose não executa migrações na inicialização. O layout fixa uma identidade de desenvolvimento mesmo quando a API exige OAuth. Start/stop e Pages informam indisponibilidade da integração. O deploy Tunnel gera YAML completo e exige reinício manual.

| Prioridade | Entrega | Critério de aceite |
| --- | --- | --- |
| P0 | Painel e migrações | Banco novo e banco existente aceitam inicialização repetida, login funcional e saúde falha com banco indisponível. |
| P0 | Inventário | Descobrir projetos, Compose, Git e Docker sem duplicatas. Confirmar associações e catálogo real no Windows. |
| P0 | Monitoramento | Distinguir container parado, reiniciando, banco fora, 502, manutenção e sistema desativado. Medir local e público separadamente. |
| P0 | Agente e recuperação | Agente independente restaura apenas produção autorizada, com limites, dependências e confirmação local/pública. Validar com Docker Desktop após reinício isolado. |
| P0 | Segurança | Alterações exigem autorização no servidor, operações têm trilha e agente não recebe comandos arbitrários. |
| P1 | NOC, incidentes e alertas | Exibir estado e disponibilidade com histórico, agrupar falha Docker e deduplicar notificações. |
| P1 | Cloudflare e portas | Comparar alterações, validar ingress e portas, preservar rotas existentes e validar rollback. |
| P1 | Publicação Git | Preservar alterações locais e dados, validar publicação e rollback com aplicações isoladas. |
| P2 | Backup e observabilidade | Restaurar backup isolado e verificar integridade. Exibir topologia, logs e relatórios com retenção. |
| Geral | Regressão | Executar build, testes unitários, integração e Playwright. Exercitar as 18 falhas previstas em ambiente isolado e registrar evidências. |

## Resultado da primeira entrega

| Cenário | Evidência | Situação |
| --- | --- | --- |
| Banco PostgreSQL novo, migração e prontidão | Docker isolado, migração `0000_baseline`, registro de migração único e HTTP 200 inicial. | Validado no Cloud |
| Banco e painel parados | Docker isolado, HTTP 503, agente respeitou duas detecções consecutivas e iniciou o PostgreSQL antes do painel. | Validado no Cloud |
| Dados e volumes preservados | Registro inserido antes da falha permaneceu no volume original depois da recuperação. | Validado no Cloud |
| Docker indisponível e incidentes correlacionados | Teste da regra de agrupamento e encerramento. | Cobertura automatizada |
| Monitoramento HTTP, 502 e 404 previsto | Servidor HTTP isolado com respostas reais nos testes do agente. | Cobertura automatizada |
| Produção, homologação, desativação e manutenção | Testes da política, cooldown, bloqueio por tentativas e dependência com health check. | Cobertura automatizada |
| Preservação do YAML Cloudflare | Testes de candidato com wildcard, comentários, opções de origem, duplicatas e fallback. | Cobertura automatizada. Aplicação e rollback no Cloudflare dependem de validação externa. |
| Autorização | Testes de bloqueio de mutação DNS por visualizador, criptografia e POST originado em outro site. | Cobertura automatizada |
| Interface | Playwright em Chromium com navegação Cloudflare, tela estreita, alternância de tema e rejeição de POST cross-site. | 3 cenários aprovados |
| Inventário Windows e reinício | Agente, amostra de política e tarefa agendada entregues. | Pendente em `C:\git` com Docker Desktop e Cloudflared reais |
| Sonda externa | Sonda pública executada no host do agente. | Sonda em infraestrutura independente pendente |
| Operação ampliada | Incidentes abertos, inventário, imagens, redes, volumes, recursos do servidor, portas e conflitos potenciais estão visíveis no painel. | Pendentes NOC histórico, alertas, controles Docker, atribuição de instâncias a conexões de túneis, reservas de portas, publicação Git automatizada, backups e observabilidade avançada |

Comandos de reprodução: `corepack pnpm check`, `corepack pnpm test` (35 testes), `corepack pnpm build`, `corepack pnpm test:e2e` e `bash ops/test-docker-integration.sh <imagem-local>`. A integração usa ambiente Docker descartável. A sonda chamada pública no teste aponta para a mesma instância isolada. O teste expira artificialmente o cooldown entre as duas ações de recuperação e a suíte de unidade valida o bloqueio durante o cooldown.

A visão Cloudflare consulta túneis e resumos de conexão com o Account ID e o token do usuário. A chamada é coberta por teste de contrato. A autorização e os resultados da conta de produção dependem do token real de leitura.

## Segunda entrega

O agente envia alertas de abertura e encerramento por webhook HTTPS opcional com assinatura HMAC, estado persistente de entrega, deduplicação, limite de tentativas e backoff. Testes cobrem POST e assinatura em receptor HTTP isolado, reabertura do estado, supressão de eventos encerrados anteriores à ativação e `Retry-After`. O receptor HTTPS real e as demais integrações de notificação dependem da implantação.

## Publicação pela tela

A tela revisa e enfileira publicações assinadas para imagens OCI. O agente aceita os prefixos autorizados, inicia Compose para um novo projeto, espera a saúde local, configura ingress e DNS em um Tunnel remotamente gerenciado e verifica a URL pública. Os testes isolados cobrem assinatura, restrições, revisão/encaminhamento no navegador e rollback contra adaptadores de teste. A homologação do conector Windows, conta Cloudflare e domínio reais ainda depende de acesso a esses recursos.

O Compose gerado foi executado em projeto Docker descartável. A aplicação respondeu ao health check local e o PostgreSQL respondeu a uma consulta SQL. A suíte encerrou com 44 testes automatizados e quatro cenários Playwright aprovados.

A publicação foi percorrida dinamicamente a partir do formulário em Chromium. O agente leu o trabalho assinado, gerou `compose.yml`, iniciou Nginx e PostgreSQL no Docker do Cloud, integrou a porta ao gateway de teste e exibiu **Publicado** após a sondagem. O PostgreSQL respondeu a `SELECT 1`. O gateway confirmou a regra nova, a preservação da regra anterior e o apontamento DNS de teste. A execução usa um adaptador Cloudflare isolado e sua evidência omite credenciais.

O agente também permite gerenciamento do ingress do Windows por YAML. Um teste isolado confirmou a rejeição de candidato inválido, a preservação dos comentários e das rotas e a restauração exata do conteúdo original. O serviço do Windows e o DNS da zona real aguardam homologação no host.

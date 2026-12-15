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

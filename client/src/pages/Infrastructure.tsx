import { Activity, Box, FolderGit2, Server } from "lucide-react";
import { trpc } from "@/lib/trpc";

const stateLabels = {
  operational: "Operacional",
  unavailable: "Indisponível",
  degraded: "Degradado",
  maintenance: "Manutenção",
  disabled: "Desativado",
  unknown: "Desconhecido",
};

const snapshotMessages = {
  unconfigured: "Defina INFRA_SNAPSHOT_PATH na configuração do servidor.",
  waiting: "Aguardando o primeiro inventário do agente local.",
  invalid: "O inventário do agente não pôde ser lido.",
  stale: "O agente parou de atualizar o inventário. Os dados exibidos são históricos.",
};

function probeLabel(probe: { ok: boolean; code: number | null; reason: string | null; latencyMs: number } | null) {
  if (!probe) return "Sem medição";
  const result = probe.code ? `HTTP ${probe.code}` : (probe.reason ?? "Falha");
  return `${result} · ${probe.latencyMs} ms`;
}

const gib = (value: number) => `${(value / 1024 ** 3).toLocaleString("pt-BR", {
  maximumFractionDigits: 1,
})} GiB`;

export default function Infrastructure() {
  const inventory = trpc.infrastructure.inventory.useQuery(undefined, { refetchInterval: 15_000 });
  const data = inventory.data?.data;
  const status = inventory.data?.status;
  const live = status === "current";
  const running = data?.containers?.filter(container => container.state === "running").length;
  const restarting = data?.containers?.filter(container => container.state === "restarting").length;
  const openIncidents = data?.incidents.filter(incident => !incident.closedAt);
  const totals = [
    { label: "Sistemas monitorados", value: data?.systems.length, icon: Activity },
    { label: "Projetos descobertos", value: data?.projects.length, icon: FolderGit2 },
    { label: "Containers ativos", value: running, icon: Box },
    { label: "Containers reiniciando", value: restarting, icon: Server },
    { label: "Incidentes abertos", value: openIncidents?.length, icon: Activity },
  ];
  return (
    <div className="mx-auto max-w-7xl space-y-8 p-5 md:p-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">Visão geral</h1>
          <p className="mt-2 text-sm text-muted-foreground">Inventário e disponibilidade dos sistemas do servidor</p>
        </div>
        {data && (
          <time className="text-sm text-muted-foreground" dateTime={data.observedAt}>
            Atualizado às {new Date(data.observedAt).toLocaleTimeString("pt-BR")}
          </time>
        )}
      </header>

      {inventory.isPending && <p role="status">Consultando inventário…</p>}
      {inventory.isError && <p role="alert">Falha ao consultar o inventário. A consulta será repetida.</p>}
      {status && status !== "current" && (
        <p role="status" className="rounded-md border border-amber-500/40 bg-card p-4">{snapshotMessages[status]}</p>
      )}
      {live && data?.dockerStatus === "unavailable" && (
        <p role="alert" className="rounded-md border border-destructive/50 bg-card p-4">Docker indisponível para o agente.</p>
      )}

      {data?.cloudflaredWindowsService && (
        <p className="text-sm text-muted-foreground">Serviço Cloudflared no Windows · {data.cloudflaredWindowsService}</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {totals.map(({ label, value, icon: Icon }) => (
          <div key={label} className="rounded-lg border bg-card p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon size={16} />{label}</div>
            <div className="mt-3 text-3xl font-semibold tabular-nums">{value ?? "—"}</div>
          </div>
        ))}
      </div>

      {data?.host && (
        <section aria-labelledby="host-title" className="space-y-3">
          <h2 id="host-title" className="text-lg font-semibold">Servidor</h2>
          <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-3">
            <div><dt className="text-muted-foreground">CPU</dt><dd>{data.host.cpuPercent == null ? "—" : `${data.host.cpuPercent.toFixed(1)}%`}</dd></div>
            <div><dt className="text-muted-foreground">Memória em uso</dt><dd>{gib(data.host.memoryTotalBytes - data.host.memoryFreeBytes)} / {gib(data.host.memoryTotalBytes)}</dd></div>
            <div><dt className="text-muted-foreground">Armazenamento livre</dt><dd>{data.host.storage ? gib(data.host.storage.freeBytes) : "Indisponível"}</dd></div>
          </dl>
          {data.resources && (
            <p className="text-sm text-muted-foreground">
              {data.resources.images?.length ?? "—"} imagens · {data.resources.networks?.length ?? "—"} redes · {data.resources.volumes?.length ?? "—"} volumes
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="systems-title" className="space-y-4">
        <h2 id="systems-title" className="text-lg font-semibold">Sistemas</h2>
        {data?.systems.length === 0 && <p className="text-muted-foreground">Nenhuma política de monitoramento cadastrada no agente.</p>}
        <div className="grid gap-4 xl:grid-cols-2">
          {data?.systems.map(system => (
            <article key={system.project} className="space-y-4 rounded-lg border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{system.name}</h3>
                <span className="rounded border px-2 py-1 text-xs">{stateLabels[live ? system.state : "unknown"]}</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-muted-foreground">Sonda local</dt><dd>{probeLabel(system.local)}</dd></div>
                <div><dt className="text-muted-foreground">Sonda pública</dt><dd>{probeLabel(system.external)}</dd></div>
              </dl>
              <ul className="space-y-1 text-sm">
                {system.services.map(service => (
                  <li key={service.name}>
                    {service.name} · {service.container?.state ?? "sem container identificado"}
                    {service.container?.health && ` · ${service.container.health}`}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="incidents-title">
        <h2 id="incidents-title" className="mb-4 text-lg font-semibold">Incidentes abertos</h2>
        {openIncidents?.length === 0 && <p className="text-muted-foreground">Nenhum incidente aberto.</p>}
        {Boolean(openIncidents?.length) && (
          <ul className="divide-y rounded-lg border bg-card">
            {openIncidents?.map(incident => (
              <li key={incident.id} className="grid gap-2 p-4 text-sm sm:grid-cols-3">
                <span className="font-medium">{incident.cause.replaceAll("_", " ")}</span>
                <span className="break-words">{incident.affected.join(", ") || "Infraestrutura"}</span>
                <time className="text-muted-foreground" dateTime={incident.openedAt}>
                  {new Date(incident.openedAt).toLocaleString("pt-BR")}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="projects-title">
        <h2 id="projects-title" className="mb-4 text-lg font-semibold">Projetos descobertos</h2>
        {data?.projects.length === 0 && <p className="text-muted-foreground">Nenhum projeto encontrado no diretório configurado.</p>}
        <ul className="divide-y rounded-lg border bg-card">
          {data?.projects.map(project => (
            <li key={project.name} className="grid gap-2 p-4 text-sm sm:grid-cols-3">
              <span className="font-medium">{project.name}</span>
              <span className="break-all text-muted-foreground">{project.composeFiles.join(", ") || "Sem Compose"}</span>
              <span className="break-all text-muted-foreground">{[project.branch, project.commit?.slice(0, 8)].filter(Boolean).join(" · ") || "Sem revisão Git"}{project.dirty && " · alterações locais"}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="containers-title">
        <h2 id="containers-title" className="mb-4 text-lg font-semibold">Containers e portas</h2>
        {data?.portConflicts.map(conflict => (
          <p role="status" key={conflict.port} className="mb-2 rounded border border-amber-500/40 p-3 text-sm">
            Conflito potencial em {conflict.port} · {conflict.containers.map(name => name.replace(/^\//, "")).join(", ")}
          </p>
        ))}
        {data?.containers?.length === 0 && <p className="text-muted-foreground">Nenhum container encontrado.</p>}
        <ul className="divide-y rounded-lg border bg-card">
          {data?.containers?.map(container => {
            const ports = Object.entries(container.ports ?? {}).flatMap(([internal, bindings]) =>
              (bindings ?? []).map(binding => `${binding.HostIp || "*"} · ${binding.HostPort || "dinâmica"} → ${internal}`)
            );
            return (
              <li key={container.id} className="grid gap-2 p-4 text-sm sm:grid-cols-3">
                <span className="break-all font-medium">{container.name.replace(/^\//, "")}</span>
                <span className="text-muted-foreground">{container.state} · {container.restartCount} reinícios</span>
                <span className="break-all text-muted-foreground">{ports.join(", ") || "Sem portas publicadas"}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

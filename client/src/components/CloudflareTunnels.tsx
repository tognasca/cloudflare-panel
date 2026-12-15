import { useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

const tunnelStates: Record<string, string> = {
  healthy: "Saudável",
  degraded: "Degradado",
  down: "Desconectado",
  inactive: "Inativo",
};

export default function CloudflareTunnels() {
  const [page, setPage] = useState(1);
  const tunnels = trpc.cloudflare.listTunnels.useQuery({ page }, {
    retry: false,
    refetchInterval: 60_000,
  });
  return (
    <section className="mt-6 space-y-3 rounded-lg border bg-card p-4" aria-labelledby="cloudflare-tunnels-title">
      <h2 id="cloudflare-tunnels-title" className="text-lg font-semibold">Túneis Cloudflare</h2>
      {tunnels.isPending && <p className="text-sm text-muted-foreground">Consultando túneis…</p>}
      {tunnels.isError && <p role="alert" className="text-sm">Falha ao consultar túneis. Confira o acesso de leitura do token e a conta Cloudflare.</p>}
      {tunnels.data === null && <p className="text-sm text-muted-foreground">Informe o token e o Account ID em <Link href="/settings" className="text-primary underline">Configurações</Link>.</p>}
      {tunnels.data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhum túnel nesta página.</p>}
      {Boolean(tunnels.data?.length) && (
        <ul className="divide-y">
          {tunnels.data?.map(tunnel => {
            const connections = tunnel.connections ?? [];
            const active = connections.filter(connection => connection.is_pending_reconnect === false).length;
            const locations = Array.from(new Set(connections.map(connection => connection.colo_name).filter(Boolean)));
            return (
              <li key={tunnel.id} className="grid gap-2 py-3 text-sm sm:grid-cols-3">
                <div className="min-w-0">
                  <p className="break-words font-medium">{tunnel.name}</p>
                  <p className="break-all text-xs text-muted-foreground">{tunnel.id}</p>
                </div>
                <span>{tunnelStates[tunnel.status ?? ""] ?? tunnel.status ?? "Desconhecido"}</span>
                <span className="text-muted-foreground">
                  {tunnel.connections ? `${active} conexões ativas` : "Conexões não informadas"}
                  {locations.length > 0 && ` · ${locations.join(", ")}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {(page > 1 || tunnels.data?.length === 50) && (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span className="text-sm">Página {page}</span>
          <Button variant="outline" size="sm" disabled={tunnels.data?.length !== 50 || page >= 1000} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>
      )}
    </section>
  );
}

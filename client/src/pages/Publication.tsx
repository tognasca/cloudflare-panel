import { useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initial = {
  name: "", image: "", hostname: "", port: "5186", containerPort: "3000", healthPath: "/health", postgres: true,
};
const fields = [
  ["name", "Nome do projeto", "meu-site", "Escolha um nome curto, com letras minúsculas, números ou hífens."],
  ["image", "Imagem OCI com digest SHA-256", "ghcr.io/empresa/site:1.0", "Copie a referência do registro Docker. Se ela tiver uma tag, use Resolver digest."],
  ["hostname", "Subdomínio", "site.exemplo.com.br", "Escolha um subdomínio novo na zona Cloudflare configurada no agente."],
  ["port", "Porta local", "5186", "Porta no servidor que recebe o tráfego do Tunnel. Use uma sugestão verificada no host."],
  ["containerPort", "Porta no container", "3000", "Confira a documentação da imagem ou a porta em que a aplicação escuta."],
  ["healthPath", "Caminho de saúde", "/health", "Use um caminho que devolva HTTP 2xx, como /health ou / para um site estático."],
] as const;
const statusLabels: Record<string, string> = {
  queued: "Aguardando agente", expired: "Solicitação expirada", preflight: "Conferindo Docker, DNS e Tunnel",
  starting: "Iniciando serviços", local_check: "Validando origem local", routing: "Aplicando rota e DNS",
  public_check: "Validando domínio público", published: "Publicado",
  port_unavailable: "Porta local indisponível. Escolha outra e revise a publicação.",
  agent_configuration_missing: "O agente ainda precisa das configurações de publicação.",
  rejected: "Solicitação rejeitada no servidor", failed_rolled_back: "Falhou. Rota revertida e serviços parados",
  manual_review: "Falhou. Confira o rollback no servidor",
};

export default function Publication() {
  const [form, setForm] = useState(initial);
  const [id, setId] = useState(() => sessionStorage.getItem("publicationId") ?? "");
  const configuration = trpc.publication.configuration.useQuery(undefined, { retry: false });
  const preview = trpc.publication.preview.useMutation();
  const submit = trpc.publication.submit.useMutation({
    onSuccess: result => {
      sessionStorage.setItem("publicationId", result.id);
      setId(result.id);
      preview.reset();
    },
  });
  const status = trpc.publication.status.useQuery(id, {
    enabled: Boolean(id), retry: false, refetchInterval: 3000,
  });

  const [toolJob, setToolJob] = useState<{ id: string; type: "digest" | "ports"; input: string }>();
  const tools = trpc.publication.tool.useMutation();
  const toolStatus = trpc.publication.status.useQuery(toolJob?.id ?? "", {
    enabled: Boolean(toolJob), retry: false,
    refetchInterval: query => !query.state.data || ["queued", "tool_check"].includes(query.state.data.status) ? 1500 : false,
  });
  const result = toolStatus.data?.result;
  const waiting = Boolean(toolJob && (!toolStatus.data || ["queued", "tool_check"].includes(toolStatus.data.status)) && !toolStatus.error);

  useEffect(() => {
    if (!result?.image || toolJob?.type !== "digest") return;
    setForm(previous => previous.image.trim() === toolJob.input ? { ...previous, image: result.image! } : previous);
  }, [result?.image, toolJob]);

  function change(name: keyof typeof form, value: string | boolean) {
    preview.reset();
    setForm(previous => ({ ...previous, [name]: value }));
  }

  function requestTool(type: "digest" | "ports") {
    const input = type === "digest" ? form.image.trim() : form.port;
    preview.reset();
    setToolJob(undefined);
    tools.mutate(type === "digest" ? { type, image: input } : { type, port: input ? Number(input) : undefined }, {
      onSuccess: response => setToolJob({ id: response.id, type, input }),
    });
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit.reset();
    preview.mutate({ ...form, port: Number(form.port), containerPort: Number(form.containerPort) });
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 text-foreground sm:p-6 md:p-10">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Nova publicação</h1>
        <p className="mt-2 text-muted-foreground">Publique uma imagem de aplicação em um subdomínio com PostgreSQL opcional.</p>
        <Link href="/deploy" className="text-sm text-primary underline">Publicações por YAML</Link>
      </header>
      {configuration.isError && <p role="alert">A página requer acesso de administrador.</p>}
      {configuration.data?.configured === false && <p role="status">Configure a fila e a chave do agente no servidor.</p>}
      <form onSubmit={review} className="grid gap-5 rounded-xl border bg-card p-5 text-card-foreground sm:grid-cols-2 sm:p-7">
        {fields.map(([name, label, placeholder, hint]) => (
          <div key={name} className={name === "image" ? "space-y-2 sm:col-span-2" : "space-y-2"}>
            <label htmlFor={`publication-${name}`} className="block text-sm font-semibold">{label}</label>
            <div className="flex flex-wrap gap-2">
              <Input id={`publication-${name}`} className="min-w-0 flex-1 border-border bg-background text-foreground"
                required placeholder={placeholder} aria-describedby={`publication-hint-${name}`}
                value={form[name]} onChange={event => change(name, event.target.value)} />
              {name === "image" && <Button type="button" variant="outline" onClick={() => requestTool("digest")}
                disabled={!form.image.trim() || waiting || tools.isPending || !configuration.data?.configured}>Resolver digest</Button>}
              {name === "port" && <Button type="button" variant="outline" onClick={() => requestTool("ports")}
                disabled={waiting || tools.isPending || !configuration.data?.configured}>Verificar e sugerir</Button>}
            </div>
            <p id={`publication-hint-${name}`} className="text-sm text-muted-foreground">{hint}</p>
            {name === "port" && toolJob?.type === "ports" && result && (
              <div className="space-y-2 rounded-lg border bg-background p-3 text-sm text-foreground">
                {toolJob.input === form.port && result.available != null &&
                  <p>{result.available ? "Porta disponível no momento da consulta." : "Porta em uso ou indisponível. Selecione outra."}</p>}
                {result.ports?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {result.ports.map(port => <Button key={port} type="button" size="sm" variant="outline"
                      onClick={() => change("port", String(port))}>{port}</Button>)}
                  </div>
                ) : <p>Nenhuma porta livre encontrada na faixa consultada.</p>}
              </div>
            )}
          </div>
        ))}
        {waiting && <p aria-live="polite" className="text-sm sm:col-span-2">Consultando o agente…</p>}
        {(tools.error || toolStatus.error || toolStatus.data?.status === "tool_failed" || toolStatus.data?.status === "expired") &&
          <p role="alert" className="rounded border bg-background p-3 text-sm sm:col-span-2">
            {tools.error?.message ?? "O agente não concluiu a consulta. Confira a conexão, o registro autorizado e a tag ou tente novamente."}
          </p>}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.postgres} onChange={event => {
            preview.reset();
            setForm(previous => ({ ...previous, postgres: event.target.checked }));
          }} />
          Criar PostgreSQL com volume persistente
        </label>
        <Button disabled={preview.isPending || !configuration.data?.configured || (toolJob?.type === "ports" && toolJob.input === form.port && result?.available === false)}>Revisar publicação</Button>
      </form>
      {preview.data && (
        <section className="space-y-3 rounded-lg border bg-card p-5" aria-label="Revisão">
          <h2 className="font-semibold">Revisão</h2>
          <p className="break-all">{preview.data.hostname} → 127.0.0.1:{preview.data.port}</p>
          <p className="break-all text-sm">{preview.data.image}</p>
          <p className="text-sm">{preview.data.postgres ? "Aplicação e PostgreSQL com volume próprio." : "Somente aplicação."}</p>
          <Button onClick={() => { if (preview.data) submit.mutate(preview.data); }} disabled={submit.isPending}>
            Confirmar e publicar
          </Button>
        </section>
      )}
      {(preview.error || submit.error || status.error) && <p role="alert">{(preview.error || submit.error || status.error)?.message}</p>}
      {status.data && <p role="status" className="rounded-lg border bg-card p-4">{statusLabels[status.data.status] ?? status.data.status}</p>}
    </main>
  );
}

import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initial = {
  name: "", image: "", hostname: "", port: "5186", containerPort: "3000", healthPath: "/health", postgres: true,
};
const fields = [
  ["name", "Nome do projeto"], ["image", "Imagem OCI com digest SHA-256"], ["hostname", "Subdomínio"],
  ["port", "Porta local"], ["containerPort", "Porta no container"], ["healthPath", "Caminho de saúde"],
] as const;
const statusLabels: Record<string, string> = {
  queued: "Aguardando agente", expired: "Solicitação expirada", preflight: "Conferindo Docker, DNS e Tunnel",
  starting: "Iniciando serviços", local_check: "Validando origem local", routing: "Aplicando rota e DNS",
  public_check: "Validando domínio público", published: "Publicado",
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

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit.reset();
    preview.mutate({ ...form, port: Number(form.port), containerPort: Number(form.containerPort) });
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 md:p-10">
      <header>
        <h1 className="text-2xl font-semibold">Nova publicação</h1>
        <p className="mt-2 text-muted-foreground">Publique uma imagem de aplicação em um subdomínio com PostgreSQL opcional.</p>
        <Link href="/deploy" className="text-sm text-primary underline">Publicações por YAML</Link>
      </header>
      {configuration.isError && <p role="alert">A página requer acesso de administrador.</p>}
      {configuration.data?.configured === false && <p role="status">Configure a fila e a chave do agente no servidor.</p>}
      <form onSubmit={review} className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-2">
        {fields.map(([name, label]) => (
          <label key={name} className="space-y-1 text-sm">
            <span>{label}</span>
            <Input required value={form[name]} onChange={event => {
              preview.reset();
              setForm(previous => ({ ...previous, [name]: event.target.value }));
            }} />
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.postgres} onChange={event => {
            preview.reset();
            setForm(previous => ({ ...previous, postgres: event.target.checked }));
          }} />
          Criar PostgreSQL com volume persistente
        </label>
        <Button disabled={preview.isPending || !configuration.data?.configured}>Revisar publicação</Button>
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

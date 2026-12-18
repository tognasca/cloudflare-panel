import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function Settings() {
  const [token, setToken] = useState("");
  const [accountId, setAccountId] = useState("");
  const [baseDomain, setBaseDomain] = useState("ademartognasca.com.br");
  const [showToken, setShowToken] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string }>();
  const settings = trpc.cloudflare.getSettings.useQuery(undefined, { retry: false });
  const zones = trpc.cloudflare.listZones.useQuery(undefined, { enabled: false, retry: false });
  const save = trpc.cloudflare.saveSettings.useMutation({
    onSuccess: () => {
      toast.success("Configurações salvas.");
      setToken("");
      setTestResult(undefined);
      void settings.refetch();
    },
    onError: error => toast.error(error.message),
  });

  useEffect(() => {
    if (!settings.data) return;
    setAccountId(settings.data.accountId ?? "");
    setBaseDomain(settings.data.baseDomain ?? "ademartognasca.com.br");
  }, [settings.data]);

  function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!token.trim() && !settings.data?.apiToken) {
      toast.error("Informe o token da API do Cloudflare.");
      return;
    }
    save.mutate({ apiToken: token.trim() || "__KEEP__", accountId: accountId.trim() || undefined, baseDomain: baseDomain.trim() });
  }

  async function testConnection() {
    const result = await zones.refetch();
    setTestResult(result.isSuccess
      ? { ok: true, message: `${result.data.length} zona(s) encontrada(s): ${result.data.map(zone => zone.name).join(", ")}` }
      : { ok: false, message: result.error?.message ?? "Falha ao consultar as zonas." });
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4 text-foreground sm:p-6 md:p-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Configurações do Cloudflare</h1>
        <p className="text-muted-foreground">Conecte a conta que gerencia seus domínios e túneis.</p>
      </header>
      <form onSubmit={handleSave} className="space-y-5 rounded-xl border bg-card p-5 text-card-foreground sm:p-7">
        <div className="space-y-2">
          <label className="block text-sm font-semibold" htmlFor="cloudflare-token">Token da API</label>
          <div className="flex gap-2">
            <Input id="cloudflare-token" className="min-w-0 border-border bg-background text-foreground"
              type={showToken ? "text" : "password"} value={token} onChange={event => setToken(event.target.value)}
              placeholder={settings.data?.apiToken ? "Token já cadastrado" : "Cole o token da API"} autoComplete="off"
              aria-describedby="cloudflare-token-hint" />
            <Button type="button" variant="outline" onClick={() => setShowToken(value => !value)}>{showToken ? "Ocultar" : "Mostrar"}</Button>
          </div>
          <p id="cloudflare-token-hint" className="text-sm text-muted-foreground">
            Gere em Meu perfil → Tokens de API. Inclua leitura da zona para DNS e leitura do Cloudflare Tunnel para listar túneis.
            Se já existe um token salvo, deixar o campo vazio mantém o atual.
          </p>
          <a className="text-sm text-primary underline" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">Abrir Tokens de API</a>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-sm font-semibold" htmlFor="cloudflare-account">Account ID</label>
            <Input id="cloudflare-account" className="border-border bg-background text-foreground" value={accountId}
              onChange={event => setAccountId(event.target.value)} placeholder="32 caracteres hexadecimais" aria-describedby="cloudflare-account-hint" />
            <p className="text-sm text-muted-foreground" id="cloudflare-account-hint">Abra o domínio no Cloudflare → Visão geral → API → Account ID. O Zone ID aparece na mesma seção.</p>
          </div>
          <div className="space-y-2">
            <label className="block text-sm font-semibold" htmlFor="cloudflare-domain">Domínio base</label>
            <Input id="cloudflare-domain" className="border-border bg-background text-foreground" value={baseDomain}
              onChange={event => setBaseDomain(event.target.value)} placeholder="exemplo.com.br" aria-describedby="cloudflare-domain-hint" />
            <p className="text-sm text-muted-foreground" id="cloudflare-domain-hint">Digite o domínio que aparece em Sites na Cloudflare, sem protocolo nem caminho.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3 border-t pt-4">
          <Button disabled={save.isPending}>Salvar configurações</Button>
          <Button type="button" variant="outline" onClick={() => void testConnection()} disabled={zones.isFetching || !settings.data?.apiToken}>Testar DNS</Button>
        </div>
        {settings.error && <p role="alert">{settings.error.message}</p>}
        {testResult && <p role={testResult.ok ? "status" : "alert"} className="rounded-lg border bg-background p-3 text-sm">{testResult.message}</p>}
      </form>
    </main>
  );
}

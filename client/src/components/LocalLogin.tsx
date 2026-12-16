import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function LocalLogin({ oauthUrl }: { oauthUrl: string | null }) {
  const [password, setPassword] = useState("");
  const enabled = trpc.auth.localEnabled.useQuery(undefined, { retry: false });
  const cache = trpc.useUtils();
  const login = trpc.auth.localLogin.useMutation({
    onSuccess: user => {
      setPassword("");
      cache.auth.me.setData(undefined, user);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate({ password });
  }

  return (
    <>
      {enabled.data && (
        <form onSubmit={submit} className="space-y-3 text-left">
          <label className="block space-y-1">
            <span>Senha do administrador</span>
            <Input type="password" autoComplete="current-password" required maxLength={256}
              value={password} onChange={event => setPassword(event.target.value)} />
          </label>
          <Button className="w-full" disabled={login.isPending}>Entrar no painel</Button>
          {login.error && <p role="alert">{login.error.message}</p>}
        </form>
      )}
      {oauthUrl && <a className="text-primary underline" href={oauthUrl}>Entrar com OAuth</a>}
      {!oauthUrl && enabled.data === false && <p>Configure o login local ou o portal OAuth.</p>}
      {enabled.isError && !oauthUrl && <p role="alert">Falha ao consultar os métodos de login.</p>}
    </>
  );
}

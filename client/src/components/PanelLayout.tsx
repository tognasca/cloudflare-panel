import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useTheme } from "@/contexts/ThemeContext";
import {
  Globe,
  Server,
  Terminal as TerminalIcon,
  Settings,
  LayoutDashboard,
  LogOut,
  ChevronRight,
  Cloud,
} from "lucide-react";

const navItems = [
  { path: "/", label: "VISÃO GERAL", icon: LayoutDashboard, desc: "Infraestrutura" },
  { path: "/cloudflare", label: "CLOUDFLARE", icon: Cloud, desc: "Visão das zonas" },
  { path: "/dns", label: "DNS RECORDS", icon: Globe, desc: "Registros DNS" },
  { path: "/services", label: "SERVIÇOS", icon: Server, desc: "Zonas & Status" },
  { path: "/deploy", label: "DEPLOY", icon: Cloud, desc: "Upload YAML" },
  { path: "/publication", label: "NOVA PUBLICAÇÃO", icon: Cloud, desc: "Docker e Cloudflare" },
  { path: "/terminal", label: "TERMINAL", icon: TerminalIcon, desc: "Console CLI" },
  { path: "/settings", label: "CONFIG", icon: Settings, desc: "API Token" },
];

export default function PanelLayout({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const { loading, isAuthenticated, user, logout, error } = useAuth();
  const handleLogout = () => { void logout().catch(console.error); };
  const [location, navigate] = useLocation();
  const hasTokenQuery = trpc.cloudflare.hasToken.useQuery(undefined, { enabled: isAuthenticated });

  if (loading) {
    return (
      <div className="min-h-screen blueprint-bg flex items-center justify-center">
        <div className="text-center">
          <div className="font-display text-primary text-xl tracking-widest mb-4 text-glow">
            CF PANEL
          </div>
          <div className="font-mono-tech text-muted-foreground text-sm">
            INICIALIZANDO SISTEMA<span className="cursor-blink">_</span>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const loginUrl = getLoginUrl();
    return (
      <main className="min-h-screen grid place-items-center blueprint-bg p-6">
        <section className="cad-frame p-8 text-center space-y-4" aria-label="Acesso ao painel">
          <h1 className="font-display text-2xl">Cloudflare Panel</h1>
          {error && <p role="alert">Falha ao consultar a sessão.</p>}
          {loginUrl ? (
            <a className="text-primary underline" href={loginUrl}>Entrar</a>
          ) : (
            <p>Configure o portal OAuth para acessar o painel.</p>
          )}
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-background">
      {/* Sidebar */}
      <aside
        className="w-full md:w-64 flex-shrink-0 flex flex-col border-b md:border-b-0 md:border-r bg-sidebar text-sidebar-foreground"
      >
        {/* Logo */}
        <div className="p-5 border-b">
          <div className="font-display text-primary text-xl font-bold tracking-widest text-glow">
            CF PANEL
          </div>
          <div className="font-mono-tech text-xs text-muted-foreground mt-1 opacity-70">
            Central de infraestrutura
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div
              className="w-2 h-2 rounded-full pulse-dot"
              style={{ background: hasTokenQuery.data?.hasToken ? "oklch(0.70 0.18 145)" : "oklch(0.80 0.18 75)" }}
            />
            <span className="font-mono-tech text-xs" style={{ color: hasTokenQuery.data?.hasToken ? "oklch(0.70 0.18 145)" : "oklch(0.80 0.18 75)" }}>
              {hasTokenQuery.data?.hasToken ? "API CONECTADA" : "TOKEN PENDENTE"}
            </span>
          </div>
        </div>

        {/* Domain info */}
        <div className="px-5 py-3 border-b">
          <div className="font-mono-tech text-xs text-muted-foreground opacity-60 mb-1">DOMÍNIO BASE</div>
          <div className="font-mono-tech text-xs text-primary truncate">ademartognasca.com.br</div>
        </div>

        {/* Navigation */}
        <nav className="grid grid-cols-2 md:block flex-1 py-4">
          {navItems.map((item) => {
            const isActive = location === item.path || (item.path !== "/" && location.startsWith(item.path));
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                onClick={() => navigate(item.path)}
                className={`w-full flex items-center gap-3 border-l-2 px-5 py-3 text-left transition-colors hover:bg-accent ${isActive ? "border-primary bg-primary/10 text-primary" : "border-transparent text-muted-foreground"}`}
                aria-current={isActive ? "page" : undefined}
              >
                <Icon size={16} className={isActive ? "text-primary" : ""} />
                <div className="flex-1 min-w-0">
                  <div className="font-display text-xs font-bold tracking-wider">{item.label}</div>
                  <div className="font-mono-tech text-xs opacity-50">{item.desc}</div>
                </div>
                {isActive && <ChevronRight size={12} className="text-primary opacity-60" />}
              </button>
            );
          })}
        </nav>

        {/* User info */}
        <div className="p-4 border-t">
          <div className="flex items-center gap-3 mb-3">
            <div
              className="w-8 h-8 flex items-center justify-center font-display text-xs font-bold"
              style={{ background: "oklch(0.72 0.18 210 / 0.2)", border: "1px solid oklch(0.72 0.18 210 / 0.4)", color: "oklch(0.72 0.18 210)" }}
            >
              {user?.name?.charAt(0)?.toUpperCase() || "U"}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-ui text-sm font-semibold truncate">{user?.name || "Usuário"}</div>
              <div className="font-mono-tech text-xs text-muted-foreground opacity-60 truncate">{user?.email || ""}</div>
            </div>
          </div>
          <button type="button" onClick={toggleTheme} className="mb-2 w-full rounded border px-3 py-2 text-left text-xs">
            {theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 font-display text-xs tracking-wider transition-all duration-150 hover:text-destructive"
            style={{ border: "1px solid oklch(0.28 0.10 240)", color: "oklch(0.55 0.06 230)" }}
          >
            <LogOut size={12} />
            SAIR DO SISTEMA
          </button>
        </div>

      </aside>

      {/* Main content */}
      <main className="min-w-0 flex-1 overflow-auto">
        {children}
      </main>
    </div>
  );
}

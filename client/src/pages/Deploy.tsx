import { useState, useRef, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Upload, Play, Square, Zap, Cloud, AlertCircle, CheckCircle, Clock, Eye } from "lucide-react";
import LogViewer, { type LogEntry } from "@/components/LogViewer";

type Site = {
  id: number;
  name: string;
  type: string;
  port: number;
  domain: string;
  status: "stopped" | "running" | "error";
  deploymentMethod: "tunnel" | "pages" | "workers";
  dockerEnabled: boolean;
};

export default function Deploy() {
  const [yamlContent, setYamlContent] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [showLogViewer, setShowLogViewer] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadYamlMut = trpc.deployment.uploadYaml.useMutation();
  const listSitesQuery = trpc.deployment.listSites.useQuery();
  const startSiteMut = trpc.deployment.startSite.useMutation();
  const stopSiteMut = trpc.deployment.stopSite.useMutation();
  const deployToTunnelMut = trpc.deployment.deployToTunnel.useMutation();
  const deployToPagesMut = trpc.deployment.deployToPages.useMutation();
  const getDeploymentLogsQuery = trpc.deployment.getDeploymentLogs.useQuery(
    { deploymentId: selectedDeploymentId || 0 },
    { enabled: selectedDeploymentId !== null && showLogViewer }
  );

  const sites = (listSitesQuery.data as Site[]) || [];
  const logs = (getDeploymentLogsQuery.data as LogEntry[]) || [];
  const selectedSite = sites.find(s => s.id === selectedSiteId);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setYamlContent(content);
    };
    reader.readAsText(file);
  };

  const handleUploadYaml = async () => {
    if (!yamlContent.trim()) {
      toast.error("Cole ou selecione um arquivo YAML");
      return;
    }

    setIsUploading(true);
    try {
      const result = await uploadYamlMut.mutateAsync({ yamlContent });
      toast.success(`✓ ${result.count} sites carregados!`);
      setYamlContent("");
      listSitesQuery.refetch();
    } catch (err) {
      toast.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsUploading(false);
    }
  };

  const handleStartSite = async (siteId: number, siteName: string) => {
    try {
      await startSiteMut.mutateAsync({ siteId });
    } catch (err) {
      toast.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleStopSite = async (siteId: number, siteName: string) => {
    try {
      await stopSiteMut.mutateAsync({ siteId });
      toast.success(`✓ ${siteName} parado`);
      listSitesQuery.refetch();
    } catch (err) {
      toast.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeployToTunnel = async (siteId: number, siteName: string) => {
    try {
      const result = await deployToTunnelMut.mutateAsync({ siteId });
      setSelectedSiteId(siteId);
      setSelectedDeploymentId(result.deploymentId || null);
      setShowLogViewer(true);
      toast.info(`Configuração preparada: ${result.tunnelUrl}. Revise o candidato e valide todas as rotas antes de aplicar.`);
      listSitesQuery.refetch();
    } catch (err) {
      toast.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeployToPages = async (siteId: number, siteName: string) => {
    try {
      await deployToPagesMut.mutateAsync({ siteId });
    } catch (err) {
      toast.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleViewLogs = (siteId: number, deploymentId: number) => {
    setSelectedSiteId(siteId);
    setSelectedDeploymentId(deploymentId);
    setShowLogViewer(true);
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "running":
        return <CheckCircle size={16} className="text-green-500" />;
      case "error":
        return <AlertCircle size={16} className="text-red-500" />;
      default:
        return <Clock size={16} className="text-yellow-500" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "running":
        return "var(--status-success)";
      case "error":
        return "var(--status-error)";
      default:
        return "var(--status-warning)";
    }
  };

  return (
    <div className="p-6 min-h-full">
      <p className="mb-5 rounded-lg border bg-card p-4 text-sm text-card-foreground">
        O upload aceita o YAML com a lista <code>sites</code>. Se o Cloudflared roda como serviço com
        o <code>config.yml</code> em <code>systemprofile</code>, configure esse caminho no agente e use
        a tela <a href="/publication" className="text-primary underline">Nova publicação</a>.
      </p>
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-1 h-8" style={{ background: "var(--primary)" }} />
          <div>
            <h1 className="font-display text-2xl font-bold tracking-widest text-glow">DEPLOYMENT</h1>
            <p className="font-mono-tech text-xs text-muted-foreground mt-1">
              UPLOAD YAML // GERENCIAR SITES // DEPLOY AUTOMÁTICO
            </p>
          </div>
        </div>
      </div>

      {/* YAML Upload Section */}
      <div
        className="mb-6 p-4"
        style={{ background: "var(--card)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2 mb-3">
          <Upload size={14} className="text-primary" />
          <span className="font-display text-xs tracking-wider">UPLOAD YAML</span>
        </div>

        <textarea
          value={yamlContent}
          onChange={(e) => setYamlContent(e.target.value)}
          placeholder="Cole seu YAML aqui ou selecione um arquivo..."
          className="w-full h-32 p-3 font-mono-tech text-xs bg-transparent border rounded"
          style={{ borderColor: "var(--border)", color: "oklch(0.92 0.04 220)" }}
        />

        <div className="flex gap-2 mt-3">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 px-3 py-2 font-display text-xs tracking-wider transition-all"
            style={{ background: "oklch(0.72 0.18 210 / 0.2)", border: "1px solid oklch(0.72 0.18 210 / 0.4)", color: "var(--primary)" }}
          >
            <Upload size={12} />
            SELECIONAR ARQUIVO
          </button>
          <button
            onClick={handleUploadYaml}
            disabled={isUploading || !yamlContent.trim()}
            className="flex items-center gap-2 px-3 py-2 font-display text-xs tracking-wider transition-all disabled:opacity-40"
            style={{ background: "oklch(0.72 0.18 210 / 0.2)", border: "1px solid oklch(0.72 0.18 210 / 0.4)", color: "var(--primary)" }}
          >
            {isUploading ? "PROCESSANDO..." : "CARREGAR YAML"}
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".yaml,.yml"
          onChange={handleFileUpload}
          className="hidden"
        />
      </div>

      {/* Sites Grid */}
      <div className="mb-6">
        <div className="flex items-center gap-2 mb-3">
          <Zap size={14} className="text-primary" />
          <span className="font-display text-xs tracking-wider">SITES CONFIGURADOS ({sites.length})</span>
        </div>

        {sites.length === 0 ? (
          <div
            className="p-4 text-center"
            style={{ background: "var(--card)", border: "1px dashed var(--border)" }}
          >
            <p className="font-mono-tech text-xs text-muted-foreground">Nenhum site configurado. Carregue um YAML para começar.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {sites.map((site) => (
              <div
                key={site.id}
                className="p-4"
                style={{ background: "var(--card)", border: "1px solid var(--border)" }}
              >
                {/* Site Header */}
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      {getStatusIcon(site.status)}
                      <span className="font-display text-sm font-bold tracking-wider">{site.name}</span>
                    </div>
                    <p className="font-mono-tech text-xs text-muted-foreground">
                      {site.type} • porta {site.port}
                    </p>
                  </div>
                  <span
                    className="font-mono-tech text-xs px-2 py-1 rounded"
                    style={{ background: `color-mix(in oklab, ${getStatusColor(site.status)} 13%, transparent)`, color: getStatusColor(site.status), border: `1px solid ${getStatusColor(site.status)}` }}
                  >
                    {site.status.toUpperCase()}
                  </span>
                </div>

                {/* Domain */}
                <div className="mb-3 pb-3 border-b" style={{ borderColor: "oklch(0.22 0.08 250)" }}>
                  <p className="font-mono-tech text-xs text-muted-foreground mb-1">DOMÍNIO:</p>
                  <p className="font-mono-tech text-xs" style={{ color: "var(--primary)" }}>
                    {site.domain}
                  </p>
                </div>

                {/* Controls */}
                <div className="flex gap-2 flex-wrap">
                  {site.status === "running" ? (
                    <button
                      onClick={() => handleStopSite(site.id, site.name)}
                      disabled={stopSiteMut.isPending}
                      className="flex items-center gap-1 px-2 py-1 font-mono-tech text-xs transition-all"
                      style={{ background: "color-mix(in oklab, var(--status-error) 20%, transparent)", border: "1px solid color-mix(in oklab, var(--status-error) 40%, transparent)", color: "var(--status-error)" }}
                    >
                      <Square size={10} />
                      PARAR
                    </button>
                  ) : (
                    <button
                      onClick={() => handleStartSite(site.id, site.name)}
                      disabled={startSiteMut.isPending}
                      className="flex items-center gap-1 px-2 py-1 font-mono-tech text-xs transition-all"
                      style={{ background: "color-mix(in oklab, var(--status-success) 20%, transparent)", border: "1px solid color-mix(in oklab, var(--status-success) 40%, transparent)", color: "var(--status-success)" }}
                    >
                      <Play size={10} />
                      INICIAR
                    </button>
                  )}

                  {site.deploymentMethod === "tunnel" && (
                    <button
                      onClick={() => handleDeployToTunnel(site.id, site.name)}
                      disabled={deployToTunnelMut.isPending}
                      className="flex items-center gap-1 px-2 py-1 font-mono-tech text-xs transition-all"
                      style={{ background: "oklch(0.72 0.18 210 / 0.2)", border: "1px solid oklch(0.72 0.18 210 / 0.4)", color: "var(--primary)" }}
                    >
                      <Cloud size={10} />
                      TUNNEL
                    </button>
                  )}

                  {site.deploymentMethod === "pages" && (
                    <button
                      onClick={() => handleDeployToPages(site.id, site.name)}
                      disabled={deployToPagesMut.isPending}
                      className="flex items-center gap-1 px-2 py-1 font-mono-tech text-xs transition-all"
                      style={{ background: "oklch(0.72 0.18 210 / 0.2)", border: "1px solid oklch(0.72 0.18 210 / 0.4)", color: "var(--primary)" }}
                    >
                      <Cloud size={10} />
                      PAGES
                    </button>
                  )}

                  <button
                    onClick={() => handleViewLogs(site.id, site.id)}
                    className="flex items-center gap-1 px-2 py-1 font-mono-tech text-xs transition-all ml-auto"
                    style={{ background: "color-mix(in oklab, var(--status-warning) 20%, transparent)", border: "1px solid color-mix(in oklab, var(--status-warning) 40%, transparent)", color: "var(--status-warning)" }}
                  >
                    <Eye size={10} />
                    LOGS
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Example YAML */}
      <div
        className="p-4"
        style={{ background: "var(--card)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2 mb-3">
          <AlertCircle size={14} className="text-primary" />
          <span className="font-display text-xs tracking-wider">EXEMPLO DE YAML</span>
        </div>
        <pre className="font-mono-tech text-xs overflow-x-auto p-3 bg-black/20 rounded" style={{ color: "oklch(0.92 0.04 220)" }}>
{`sites:
  - name: meu-site-react
    type: react
    port: 3000
    docker: true
    domain: site1.ademartognasca.com.br
    deploymentMethod: tunnel
    
  - name: meu-site-angular
    type: angular
    port: 4200
    docker: true
    domain: site2.ademartognasca.com.br
    deploymentMethod: pages
    
  - name: meu-mvc
    type: mvc
    port: 8080
    docker: true
    domain: site3.ademartognasca.com.br
    deploymentMethod: tunnel`}
        </pre>
      </div>

      {/* Log Viewer Modal */}
      <LogViewer
        logs={logs}
        isOpen={showLogViewer}
        onClose={() => setShowLogViewer(false)}
        siteName={selectedSite?.name || "Site"}
        isLoading={getDeploymentLogsQuery.isLoading}
      />
    </div>
  );
}

import { describe, expect, it, vi, beforeEach } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

// Mock deployment db
vi.mock("./deployment-db", () => ({
  getSitesConfig: vi.fn(),
  getSiteConfigById: vi.fn(),
  importSites: vi.fn(),
  getDeployments: vi.fn(),
  saveDeployment: vi.fn(),
  updateDeployment: vi.fn(),
  saveDeploymentLog: vi.fn(),
  getDeploymentLogs: vi.fn(),
}));

import * as deploymentDb from "./deployment-db";

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createAuthContext(): TrpcContext {
  const user: AuthenticatedUser = {
    id: 42,
    openId: "test-user-openid",
    email: "test@example.com",
    name: "Test User",
    loginMethod: "manus",
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  return {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: vi.fn() } as unknown as TrpcContext["res"],
  };
}

describe("deployment.uploadYaml", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parses and saves YAML configuration", async () => {
    vi.mocked(deploymentDb.getSitesConfig).mockResolvedValue([]);
    vi.mocked(deploymentDb.importSites).mockResolvedValue(undefined);

    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    const yamlContent = `sites:
  - name: test-react
    type: react
    port: 3000
    docker: true
    domain: test.com
    deploymentMethod: tunnel`;

    const result = await caller.deployment.uploadYaml({ yamlContent });

    expect(result.success).toBe(true);
    expect(result.count).toBe(1);
    expect(deploymentDb.importSites).toHaveBeenCalledWith(42, [expect.objectContaining({ domain: "test.com" })]);
  });

  it("rejects invalid YAML", async () => {
    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    await expect(
      caller.deployment.uploadYaml({ yamlContent: "invalid: yaml: content:" })
    ).rejects.toThrow();
  });

  it("rejects duplicate domains before importing", async () => {
    const caller = appRouter.createCaller(createAuthContext());
    const yamlContent = `sites:
  - { name: first, type: angular, port: 4200, domain: new.com }
  - { name: second, type: react, port: 3000, domain: NEW.com }`;
    await expect(caller.deployment.uploadYaml({ yamlContent })).rejects.toThrow("duplicado");
    expect(deploymentDb.importSites).not.toHaveBeenCalled();
  });
});

describe("deployment.listSites", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns list of configured sites", async () => {
    const mockSites = [
      {
        id: 1,
        userId: 42,
        name: "site1",
        type: "react",
        port: 3000,
        domain: "site1.com",
        status: "stopped",
        deploymentMethod: "tunnel",
        dockerEnabled: 1,
      },
    ];
    vi.mocked(deploymentDb.getSitesConfig).mockResolvedValue(mockSites as any);

    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    const result = await caller.deployment.listSites();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: "site1",
      type: "react",
      port: 3000,
      dockerEnabled: true,
    });
  });
});

describe("deployment.startSite", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects start without a service manager", async () => {
    const mockSite = {
      id: 1,
      userId: 42,
      name: "test-site",
      type: "react",
      port: 3000,
      domain: "test.com",
      status: "stopped",
      deploymentMethod: "tunnel",
    };

    vi.mocked(deploymentDb.getSiteConfigById).mockResolvedValue(mockSite as any);

    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    await expect(caller.deployment.startSite({ siteId: 1 })).rejects.toThrow("gerenciador de serviços");
    expect(deploymentDb.saveDeployment).not.toHaveBeenCalled();
  });

  it("throws error when site not found", async () => {
    vi.mocked(deploymentDb.getSiteConfigById).mockResolvedValue(null);

    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    await expect(caller.deployment.startSite({ siteId: 999 })).rejects.toThrow("Site não encontrado");
  });
});

describe("deployment.stopSite", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects stop without a service manager", async () => {
    const mockSite = {
      id: 1,
      userId: 42,
      name: "test-site",
      status: "running",
    };

    vi.mocked(deploymentDb.getSiteConfigById).mockResolvedValue(mockSite as any);

    const ctx = createAuthContext();
    const caller = appRouter.createCaller(ctx);

    await expect(caller.deployment.stopSite({ siteId: 1 })).rejects.toThrow("gerenciador de serviços");
    expect(deploymentDb.saveDeployment).not.toHaveBeenCalled();
  });
});

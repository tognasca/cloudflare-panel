import { expect, it } from "vitest";
import { parse } from "yaml";
import { prepareTunnelCandidate } from "./routers/deployment";

const source = `tunnel: original
# Preservar as opções em produção
originRequest:
  connectTimeout: 10s
ingress:
  - hostname: old.example.com
    service: http://localhost:3000
  - hostname: "*.example.com"
    service: http://localhost:5000
  - service: http_status:404
`;

it("preserves existing configuration and inserts before a matching wildcard", () => {
  const candidate = prepareTunnelCandidate(source, "new.example.com", 5186);
  const original = parse(source);
  const prepared = parse(candidate);
  expect(candidate).toContain("# Preservar as opções em produção");
  expect(prepared).toEqual({
    ...original,
    ingress: [
      original.ingress[0],
      { hostname: "new.example.com", service: "http://localhost:5186" },
      ...original.ingress.slice(1),
    ],
  });
});

it("rejects existing routes and missing fallback", () => {
  expect(() => prepareTunnelCandidate(source, "OLD.example.com", 5186)).toThrow("Já existem");
  expect(() => prepareTunnelCandidate(
    source.replace("  - service: http_status:404", ""), "new.example.com", 5186,
  )).toThrow("padrão ausente");
});

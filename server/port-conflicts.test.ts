import { expect, it } from "vitest";
import { findPortConflicts } from "./port-conflicts";

const binding = (id: string, address: string, protocol = "tcp") => ({
  id, name: id, ports: { [`3000/${protocol}`]: [{ HostIp: address, HostPort: "8080" }] },
});

it("flags overlapping Docker host bindings and preserves TCP/UDP separation", () => {
  expect(findPortConflicts([
    binding("web", "0.0.0.0"),
    binding("admin", "127.0.0.1"),
    binding("udp", "0.0.0.0", "udp"),
  ])).toEqual([{ port: "8080/tcp", containers: ["web", "admin"] }]);
  expect(findPortConflicts([
    binding("web", "127.0.0.1"),
    binding("admin", "192.0.2.1"),
    binding("v6", "::"),
  ])).toEqual([]);
});

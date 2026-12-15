type Binding = { HostIp: string; HostPort: string };
type ContainerBindings = {
  id: string;
  name: string;
  ports: Record<string, Binding[] | null> | null;
};

function overlaps(first: string, second: string) {
  if (!first || !second || first === second) return true;
  if (first.includes(":") !== second.includes(":")) return false;
  return [first, second].some(address => address === "::" || address === "0.0.0.0");
}

export function findPortConflicts(containers: ContainerBindings[]) {
  const bindings = new Map<string, Array<{ id: string; name: string; address: string }>>();
  for (const container of containers) {
    for (const [target, published] of Object.entries(container.ports ?? {})) {
      const protocol = target.split("/")[1];
      for (const binding of published ?? []) {
        if (!/^[0-9]+$/.test(binding.HostPort) || Number(binding.HostPort) === 0) continue;
        const key = `${Number(binding.HostPort)}/${protocol}`;
        const group = bindings.get(key) ?? [];
        group.push({ id: container.id, name: container.name, address: binding.HostIp });
        bindings.set(key, group);
      }
    }
  }
  return Array.from(bindings).flatMap(([port, group]) => {
    const affected = group.filter((binding, index) => group.some((other, otherIndex) =>
      index !== otherIndex && binding.id !== other.id && overlaps(binding.address, other.address)
    ));
    return affected.length ? [{ port, containers: Array.from(new Set(affected.map(binding => binding.name))) }] : [];
  });
}

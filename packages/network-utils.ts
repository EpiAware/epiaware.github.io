// Pure helpers for the package network (packages/fetch-network.ts).
// Tested in network-utils.test.ts.

export interface Layer {
  id: string;
  name: string;
  colour: string;
  blurb?: string;
}

export interface Tier {
  id: string;
  name: string;
  blurb?: string;
}

export interface EcosystemEntry {
  name: string;
  layer: string;
  tier: string;
  group?: string;
  ideas?: string[];
  repo?: string;
  package?: string;
  docs?: string;
  description?: string;
}

export interface Ecosystem {
  layers: Layer[];
  tiers: Tier[];
  packages: EcosystemEntry[];
}

// The fields used from packages.yml.
export interface SitePackage {
  name: string;
  package?: string;
  repo: string;
  docs: string;
  description: string;
}

// The fields used from built-on.yml: packages outside EpiAware that use it.
export interface BuiltOn {
  name: string;
  repo: string;
  docs?: string;
  description?: string;
  "builds-on"?: string[];
  "works-with"?: string[];
}

// Layer and tier given to built-on.yml packages that ecosystem.yml does not
// list itself.
export const DOWNSTREAM = { layer: "downstream", tier: "one-off" };

export interface Node {
  id: string;
  name: string;
  julia: string;
  layer: string;
  tier: string;
  group: string | null;
  repo: string | null;
  docs: string | null;
  description: string | null;
  ideas: string[];
  planned: boolean;
}

export type EdgeKind = "dep" | "weak";

export interface Edge {
  from: string;
  to: string;
  kind: EdgeKind;
  // A hard dependency on a package in a higher layer.
  upward: boolean;
  // A hard dependency that is part of a cycle of hard dependencies.
  // Weak dependencies (extensions) may form cycles, so they never are.
  cycle?: boolean;
}

// Julia package name: explicit `package`, otherwise `name` without .jl.
export const juliaName = (p: { name: string; package?: string }) =>
  (p.package ?? p.name).replace(/\.jl$/, "");

export const nodeId = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// One node per ecosystem entry, then one per built-on.yml package that
// ecosystem.yml does not list, in the downstream layer. Details come from
// packages.yml or built-on.yml where the package is listed there. Entries
// with an unknown layer or tier, or with a duplicate name, are an error:
// the data file is wrong.
export function buildNodes(
  eco: Ecosystem,
  site: SitePackage[],
  builtOn: BuiltOn[] = [],
): Node[] {
  const layers = new Set(eco.layers.map((l) => l.id));
  const tiers = new Set(eco.tiers.map((t) => t.id));
  const listed = new Set(eco.packages.map((e) => e.name));
  const entries: EcosystemEntry[] = [
    ...eco.packages,
    ...builtOn.filter((b) => !listed.has(b.name)).map((b) => ({
      name: b.name,
      ...DOWNSTREAM,
    })),
  ];
  const known = new Map<string, Partial<SitePackage>>(
    [...builtOn, ...site].map((p) => [p.name, p]),
  );
  const seen = new Set<string>();
  return entries.map((e) => {
    if (!layers.has(e.layer)) {
      throw new Error(`${e.name}: unknown layer "${e.layer}"`);
    }
    if (!tiers.has(e.tier)) {
      throw new Error(`${e.name}: unknown tier "${e.tier}"`);
    }
    const id = nodeId(e.name);
    if (seen.has(id)) throw new Error(`${e.name}: listed twice`);
    seen.add(id);
    const p = known.get(e.name);
    const repo = e.repo ?? p?.repo ?? null;
    return {
      id,
      name: e.name,
      julia: juliaName({ name: e.name, package: e.package ?? p?.package }),
      layer: e.layer,
      tier: e.tier,
      group: e.group ?? null,
      repo,
      docs: e.docs ?? p?.docs ?? (repo ? `https://github.com/${repo}` : null),
      description: e.description ?? p?.description ?? null,
      ideas: e.ideas ?? [],
      planned: !repo,
    };
  });
}

// Edges out of one node, from its parsed Project.toml. Only dependencies
// on other nodes count. A package in both [deps] and [weakdeps] counts as
// a hard dependency.
export function edgesFrom(
  node: Node,
  project: Record<string, unknown>,
  nodes: Node[],
  layerOrder: string[],
): Edge[] {
  const byJulia = new Map(nodes.map((n) => [n.julia, n]));
  const rank = (n: Node) => layerOrder.indexOf(n.layer);
  const names = (key: string) =>
    Object.keys((project[key] as Record<string, unknown>) ?? {});
  const hard = new Set(names("deps"));
  const out: Edge[] = [];
  const add = (julia: string, kind: EdgeKind) => {
    const to = byJulia.get(julia);
    if (!to || to.id === node.id) return;
    out.push({
      from: node.id,
      to: to.id,
      kind,
      upward: kind === "dep" && rank(to) > rank(node),
    });
  };
  for (const n of [...hard].sort()) add(n, "dep");
  for (const n of names("weakdeps").sort()) if (!hard.has(n)) add(n, "weak");
  return out;
}

// Edges a built-on.yml package declares: builds-on as dependencies and
// works-with as weak ones. Used when its Project.toml cannot be read, for
// example for an R package.
export function declaredEdges(
  node: Node,
  builtOn: BuiltOn[],
  nodes: Node[],
  layerOrder: string[],
): Edge[] {
  const b = builtOn.find((x) => x.name === node.name);
  if (!b) return [];
  const julia = (names?: string[]) =>
    Object.fromEntries((names ?? []).map((n) => [juliaName({ name: n }), ""]));
  return edgesFrom(
    node,
    {
      deps: julia(b["builds-on"]),
      weakdeps: julia(b["works-with"]),
    },
    nodes,
    layerOrder,
  );
}

// packages.yml entries that ecosystem.yml does not place, so the network
// leaves them out.
export function unplaced(eco: Ecosystem, site: SitePackage[]): string[] {
  const placed = new Set(eco.packages.map((e) => e.name));
  return site.map((p) => p.name).filter((n) => !placed.has(n));
}

// Marks hard dependencies that lie on a cycle of hard dependencies: an
// edge a -> b where b can reach a through [deps] alone. Extensions may
// form cycles, which Julia allows, so weak edges are left alone.
export function markCycles(edges: Edge[]): Edge[] {
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind === "dep") out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  }
  const reaches = (from: string, target: string) => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === target) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(out.get(n) ?? []));
    }
    return false;
  };
  return edges.map((e) => {
    const { cycle: _, ...rest } = e;
    return e.kind === "dep" && reaches(e.to, e.from)
      ? { ...rest, cycle: true }
      : rest;
  });
}

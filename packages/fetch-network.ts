// Quarto pre-render script: builds packages/network.json, the data behind
// the package network page (packages/network.qmd).
//
// Nodes, layers and tiers come from packages/ecosystem.yml,
// packages/packages.yml and packages/built-on.yml. Edges come from each
// package's Project.toml: [deps] are dependencies and [weakdeps] (which
// extensions load) are weak dependencies. A built-on.yml package without a
// readable Project.toml, such as an R package, uses its builds-on and
// works-with lists instead. Like fetch-releases.ts, it only contacts
// GitHub in GitHub Actions or with EPIAWARE_REFRESH_PACKAGES=1, keeps each
// package's last known edges when its Project.toml cannot be read, and
// never fails the build.

import {
  buildNodes,
  type BuiltOn,
  declaredEdges,
  type Ecosystem,
  type Edge,
  edgesFrom,
  type Node,
  type SitePackage,
} from "./network-utils.ts";

const DIR = "packages";
const OUT = `${DIR}/network.json`;
const TIMEOUT_MS = 15000;

export type ProjectFetcher = (
  repo: string,
) => Promise<Record<string, unknown> | null>;

interface Network {
  layers: Ecosystem["layers"];
  tiers: Ecosystem["tiers"];
  nodes: Node[];
  edges: Edge[];
}

// Builds the network. `fetchProject` returns a parsed Project.toml, null
// when the repository has none, or throws when it cannot be reached; it is
// undefined when the build should not contact GitHub.
export async function build(
  eco: Ecosystem,
  site: SitePackage[],
  builtOn: BuiltOn[],
  previous: Network | null,
  fetchProject?: ProjectFetcher,
): Promise<{ network: Network; fresh: number; kept: number }> {
  const nodes = buildNodes(eco, site, builtOn);
  const ids = new Set(nodes.map((n) => n.id));
  const order = eco.layers.map((l) => l.id);
  const rank = new Map(nodes.map((n) => [n.id, order.indexOf(n.layer)]));
  const edges: Edge[] = [];
  let fresh = 0;
  let kept = 0;
  for (const node of nodes) {
    if (!node.repo) continue;
    let project: Record<string, unknown> | null | undefined;
    if (fetchProject) {
      try {
        project = await fetchProject(node.repo);
      } catch (err) {
        console.warn(
          `  edges for ${node.name} kept: ${(err as Error).message}`,
        );
      }
    }
    const last = (previous?.edges ?? []).filter((e) =>
      e.from === node.id && ids.has(e.to)
    );
    if (project) {
      edges.push(...edgesFrom(node, project, nodes, order));
      fresh++;
    } else if (project === undefined && last.length) {
      // Not refreshed: keep the last known edges, re-checked against the
      // current nodes and layers.
      edges.push(...last.map((e) => ({
        ...e,
        upward: e.kind === "dep" &&
          (rank.get(e.to) ?? 0) > (rank.get(e.from) ?? 0),
      })));
      kept++;
    } else {
      edges.push(...declaredEdges(node, builtOn, nodes, order));
    }
  }
  return {
    network: { layers: eco.layers, tiers: eco.tiers, nodes, edges },
    fresh,
    kept,
  };
}

async function main() {
  const refresh = Deno.env.get("EPIAWARE_REFRESH_PACKAGES") === "1" ||
    Deno.env.get("GITHUB_ACTIONS") === "true";
  const { parse: parseYaml } = await import("stdlib/yaml");
  const { parse: parseToml } = await import("stdlib/toml");
  const eco = parseYaml(
    await Deno.readTextFile(`${DIR}/ecosystem.yml`),
  ) as Ecosystem;
  const site = parseYaml(
    await Deno.readTextFile(`${DIR}/packages.yml`),
  ) as SitePackage[];
  const builtOn = parseYaml(
    await Deno.readTextFile(`${DIR}/built-on.yml`),
  ) as BuiltOn[];
  const old = await Deno.readTextFile(OUT).catch(() => "");
  const previous = old ? JSON.parse(old) as Network : null;

  const fetchProject: ProjectFetcher = async (repo) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${repo}/HEAD/Project.toml`,
      {
        headers: { "User-Agent": "epiaware-site" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    return parseToml(await res.text()) as Record<string, unknown>;
  };

  const { network, fresh, kept } = await build(
    eco,
    site,
    builtOn,
    previous,
    refresh ? fetchProject : undefined,
  );
  const text = JSON.stringify(network, null, 2) + "\n";
  if (text !== old) await Deno.writeTextFile(OUT, text);
  console.log(
    refresh
      ? `Package network: read ${fresh} Project.toml files` +
        (kept ? `, kept last known edges for ${kept}.` : ".")
      : "Package network: using the saved edges " +
        "(set EPIAWARE_REFRESH_PACKAGES=1 to refresh).",
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    // Never fail the build over the network; the last network.json stays.
    console.warn(`Package network: skipped (${(err as Error).message}).`);
  }
}

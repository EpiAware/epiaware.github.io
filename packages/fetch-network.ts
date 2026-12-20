// Quarto pre-render script: builds packages/network.json, the data behind
// the package network page (packages/network.qmd).
//
// Nodes, layers and tiers come from packages/ecosystem.yml,
// packages/packages.yml and packages/built-on.yml. Edges come from each
// package's Project.toml on its default branch, which is what users
// install: [deps] are dependencies and [weakdeps] (which extensions load)
// are weak dependencies. A built-on.yml package without a readable
// Project.toml, such as an R package, uses its builds-on and works-with
// lists instead. Like fetch-releases.ts, it only contacts GitHub in GitHub
// Actions or with EPIAWARE_REFRESH_PACKAGES=1, and keeps each package's
// last known edges when its Project.toml cannot be read. GitHub being slow
// or down never fails the build; a mistake in the data files does.

import {
  buildNodes,
  type BuiltOn,
  declaredEdges,
  type Ecosystem,
  type Edge,
  edgesFrom,
  markCycles,
  type Node,
  type SitePackage,
  unplaced,
} from "./network-utils.ts";

const DIR = "packages";
const OUT = `${DIR}/network.json`;
const TIMEOUT_MS = 8000;
// Project.toml files read at once.
const CONCURRENCY = 6;
// Branches tried in turn. HEAD is the default branch (main), which is what
// users install, rather than dev.
const BRANCHES = ["HEAD"];

export type ProjectFetcher = (
  repo: string,
) => Promise<Record<string, unknown> | null>;

interface Network {
  layers: Ecosystem["layers"];
  tiers: Ecosystem["tiers"];
  nodes: Node[];
  edges: Edge[];
  // packages.yml entries the network leaves out until they are placed.
  unplaced?: { name: string; docs: string | null }[];
}

// Runs `f` over `items` with at most `limit` running at once, keeping order.
export async function pool<T, R>(
  items: T[],
  limit: number,
  f: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

// Reads a repository's Project.toml from the first of `branches` that has
// one. Returns null when none has it, and throws when GitHub answers with
// an error, times out, or the file is not valid TOML.
export function projectFetcher(
  get: (url: string) => Promise<Response>,
  parseToml: (text: string) => unknown,
  branches = BRANCHES,
): ProjectFetcher {
  return async (repo) => {
    for (const branch of branches) {
      const res = await get(
        `https://raw.githubusercontent.com/${repo}/${branch}/Project.toml`,
      );
      if (res.status === 404) {
        await res.body?.cancel();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`HTTP ${res.status} for ${branch}`);
      }
      return parseToml(await res.text()) as Record<string, unknown>;
    }
    return null;
  };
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
  let fresh = 0;
  let kept = 0;
  const edgesOf = async (node: Node): Promise<Edge[]> => {
    if (!node.repo) return [];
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
      fresh++;
      return edgesFrom(node, project, nodes, order);
    }
    if (project === undefined && last.length) {
      // Not refreshed: keep the last known edges, re-checked against the
      // current nodes and layers.
      kept++;
      return last.map((e) => ({
        ...e,
        upward: e.kind === "dep" &&
          (rank.get(e.to) ?? 0) > (rank.get(e.from) ?? 0),
      }));
    }
    return declaredEdges(node, builtOn, nodes, order);
  };
  const edges = (await pool(nodes, CONCURRENCY, edgesOf)).flat();
  return {
    network: {
      layers: eco.layers,
      tiers: eco.tiers,
      nodes,
      edges: markCycles(edges),
      unplaced: unplaced(eco, site).map((name) => {
        const p = site.find((x) => x.name === name);
        return { name, docs: p?.docs ?? null };
      }),
    },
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
  for (const name of unplaced(eco, site)) {
    console.warn(
      `  ${name} is in packages.yml but not in ecosystem.yml, ` +
        "so it is not in the package network.",
    );
  }
  const old = await Deno.readTextFile(OUT).catch(() => "");
  let previous: Network | null = null;
  try {
    previous = old ? JSON.parse(old) as Network : null;
  } catch {
    console.warn(`  ${OUT} could not be read; starting without it.`);
  }

  const fetchProject = projectFetcher(
    (url) =>
      fetch(url, {
        headers: { "User-Agent": "epiaware-site" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    parseToml,
  );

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

// Network failures are handled per package inside build(), so an error
// here is a mistake in the data files and should fail the build.
if (import.meta.main) await main();

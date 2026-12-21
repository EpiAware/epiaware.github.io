import assert from "node:assert/strict";
import {
  buildNodes,
  declaredEdges,
  type Ecosystem,
  edgesFrom,
  juliaName,
  markCycles,
  nodeId,
  unplaced,
} from "./network-utils.ts";
import { build, pool, projectFetcher } from "./fetch-network.ts";

const eco: Ecosystem = {
  layers: [
    { id: "low", name: "Low", colour: "#000000" },
    { id: "high", name: "High", colour: "#ffffff" },
  ],
  tiers: [{ id: "supported", name: "Supported" }],
  packages: [
    { name: "Base.jl", layer: "low", tier: "supported" },
    { name: "Top.jl", layer: "high", tier: "supported", ideas: ["One idea."] },
    {
      name: "Outside.jl",
      layer: "high",
      tier: "supported",
      repo: "someone/Outside.jl",
    },
    { name: "Planned", layer: "high", tier: "supported" },
  ],
};

const site = [
  {
    name: "Base.jl",
    repo: "EpiAware/Base.jl",
    docs: "https://base.example/",
    description: "The base.",
  },
  {
    name: "Top.jl",
    repo: "EpiAware/Top.jl",
    docs: "https://top.example/",
    description: "The top.",
  },
];

Deno.test("juliaName and nodeId turn display names into keys", () => {
  assert.equal(juliaName({ name: "Base.jl" }), "Base");
  assert.equal(
    juliaName({ name: "EpiAware/skills", package: "Skills" }),
    "Skills",
  );
  assert.equal(nodeId("Planned model package (#8)"), "planned-model-package-8");
});

Deno.test("buildNodes fills details from packages.yml", () => {
  const nodes = buildNodes(eco, site);
  assert.equal(nodes.length, 4);
  assert.equal(nodes[0].repo, "EpiAware/Base.jl");
  assert.equal(nodes[0].docs, "https://base.example/");
  assert.deepEqual(nodes[1].ideas, ["One idea."]);
  assert.equal(nodes[2].docs, "https://github.com/someone/Outside.jl");
  assert.equal(nodes[3].planned, true);
  assert.equal(nodes[3].repo, null);
});

Deno.test("buildNodes rejects unknown layers, tiers and duplicates", () => {
  const bad = (packages: Ecosystem["packages"]) => () =>
    buildNodes({ ...eco, packages }, site);
  assert.throws(bad([{ name: "A", layer: "nope", tier: "supported" }]));
  assert.throws(bad([{ name: "A", layer: "low", tier: "nope" }]));
  assert.throws(bad([
    { name: "A", layer: "low", tier: "supported" },
    { name: "A", layer: "low", tier: "supported" },
  ]));
});

Deno.test("edgesFrom reads deps and weakdeps, and marks upward deps", () => {
  const nodes = buildNodes(eco, site);
  const order = eco.layers.map((l) => l.id);
  const top = edgesFrom(
    nodes[1],
    {
      deps: { Base: "uuid", Random: "uuid" },
      weakdeps: { Outside: "uuid", Base: "uuid" },
    },
    nodes,
    order,
  );
  assert.deepEqual(top, [
    { from: "top-jl", to: "base-jl", kind: "dep", upward: false },
    { from: "top-jl", to: "outside-jl", kind: "weak", upward: false },
  ]);
  const base = edgesFrom(
    nodes[0],
    {
      deps: { Top: "uuid" },
      weakdeps: { Outside: "uuid" },
    },
    nodes,
    order,
  );
  assert.deepEqual(base, [
    { from: "base-jl", to: "top-jl", kind: "dep", upward: true },
    { from: "base-jl", to: "outside-jl", kind: "weak", upward: false },
  ]);
  assert.deepEqual(edgesFrom(nodes[0], { name: "Base" }, nodes, order), []);
});

Deno.test("build keeps last known edges for packages it cannot read", async () => {
  const previous = {
    layers: eco.layers,
    tiers: eco.tiers,
    nodes: [],
    edges: [
      { from: "top-jl", to: "base-jl", kind: "dep" as const, upward: false },
      { from: "top-jl", to: "gone-jl", kind: "dep" as const, upward: false },
    ],
  };
  const { network, fresh, kept } = await build(
    eco,
    site,
    [],
    previous,
    (repo) => {
      if (repo === "EpiAware/Top.jl") throw new Error("offline");
      if (repo === "EpiAware/Base.jl") return Promise.resolve({ deps: {} });
      return Promise.resolve(null);
    },
  );
  assert.equal(fresh, 1);
  assert.equal(kept, 1);
  assert.deepEqual(network.edges, [
    { from: "top-jl", to: "base-jl", kind: "dep", upward: false },
  ]);
  const offline = await build(eco, site, [], previous);
  assert.equal(offline.kept, 1);
  assert.equal(offline.network.edges.length, 1);
});

const builtOn = [
  {
    name: "Outside.jl",
    repo: "someone/Outside.jl",
    "builds-on": ["Top.jl"],
  },
  {
    name: "UserR",
    repo: "someone/UserR",
    description: "An R package.",
    "builds-on": ["Base.jl"],
    "works-with": ["Top.jl"],
  },
];

Deno.test("built-on.yml packages join the downstream layer", () => {
  const withDownstream: Ecosystem = {
    ...eco,
    layers: [...eco.layers, { id: "downstream", name: "D", colour: "#999" }],
    tiers: [...eco.tiers, { id: "one-off", name: "One-off" }],
  };
  const nodes = buildNodes(withDownstream, site, builtOn);
  assert.equal(nodes.length, 5);
  // Listed in ecosystem.yml, so it keeps that layer.
  assert.equal(nodes.find((n) => n.name === "Outside.jl")?.layer, "high");
  const r = nodes.find((n) => n.name === "UserR")!;
  assert.equal(r.layer, "downstream");
  assert.equal(r.tier, "one-off");
  assert.equal(r.description, "An R package.");
  assert.equal(r.docs, "https://github.com/someone/UserR");
  const order = withDownstream.layers.map((l) => l.id);
  assert.deepEqual(declaredEdges(r, builtOn, nodes, order), [
    { from: "userr", to: "base-jl", kind: "dep", upward: false },
    { from: "userr", to: "top-jl", kind: "weak", upward: false },
  ]);
  // Unknown layer for built-on packages when the data has none.
  assert.throws(() => buildNodes(eco, site, builtOn));
});

Deno.test("build uses declared edges when a Project.toml is missing", async () => {
  const withDownstream: Ecosystem = {
    ...eco,
    layers: [...eco.layers, { id: "downstream", name: "D", colour: "#999" }],
    tiers: [...eco.tiers, { id: "one-off", name: "One-off" }],
  };
  const { network } = await build(
    withDownstream,
    site,
    builtOn,
    null,
    () => Promise.resolve(null),
  );
  assert.deepEqual(network.edges, [
    { from: "outside-jl", to: "top-jl", kind: "dep", upward: false },
    { from: "userr", to: "base-jl", kind: "dep", upward: false },
    { from: "userr", to: "top-jl", kind: "weak", upward: false },
  ]);
});

Deno.test("unplaced lists packages.yml entries missing from the data", () => {
  assert.deepEqual(unplaced(eco, site), []);
  const more = [...site, { ...site[0], name: "Loose.jl" }];
  assert.deepEqual(unplaced(eco, more), ["Loose.jl"]);
});

Deno.test("build fails on a data file mistake", async () => {
  const bad: Ecosystem = {
    ...eco,
    packages: [{ name: "A", layer: "nope", tier: "supported" }],
  };
  await assert.rejects(() => build(bad, site, [], null));
});

Deno.test("pool keeps order and limits how many run at once", async () => {
  let running = 0;
  let most = 0;
  const out = await pool([1, 2, 3, 4, 5], 2, async (x) => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 5 - x));
    running--;
    return x * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.equal(most, 2);
});

Deno.test("projectFetcher tries branches in turn", async () => {
  const seen: string[] = [];
  const answers: Record<string, Response | (() => Response)> = {};
  const get = (url: string) => {
    seen.push(url);
    const a = answers[url];
    return Promise.resolve(
      typeof a === "function" ? a() : a ?? new Response("", { status: 404 }),
    );
  };
  const parse = (text: string) => {
    if (text === "bad") throw new Error("not TOML");
    return { name: text };
  };
  const raw = (repo: string, branch: string) =>
    `https://raw.githubusercontent.com/${repo}/${branch}/Project.toml`;
  const fetchProject = projectFetcher(get, parse, ["dev", "HEAD"]);

  answers[raw("o/Dev.jl", "dev")] = new Response("Dev");
  assert.deepEqual(await fetchProject("o/Dev.jl"), { name: "Dev" });

  answers[raw("o/Main.jl", "HEAD")] = new Response("Main");
  assert.deepEqual(await fetchProject("o/Main.jl"), { name: "Main" });
  assert.deepEqual(seen.slice(-2), [
    raw("o/Main.jl", "dev"),
    raw("o/Main.jl", "HEAD"),
  ]);

  assert.equal(await fetchProject("o/None"), null);

  answers[raw("o/Down.jl", "dev")] = new Response("", { status: 500 });
  await assert.rejects(() => fetchProject("o/Down.jl"), /HTTP 500/);

  answers[raw("o/Bad.jl", "dev")] = new Response("bad");
  await assert.rejects(() => fetchProject("o/Bad.jl"), /not TOML/);
});

Deno.test("projectFetcher reads the default branch by default", async () => {
  const seen: string[] = [];
  const fetchProject = projectFetcher((url) => {
    seen.push(url);
    return Promise.resolve(new Response("x"));
  }, (t) => ({ name: t }));
  await fetchProject("o/P.jl");
  assert.deepEqual(seen, [
    "https://raw.githubusercontent.com/o/P.jl/HEAD/Project.toml",
  ]);
});

Deno.test("markCycles flags only hard dependencies on a hard cycle", () => {
  const e = (from: string, to: string, kind: "dep" | "weak") => ({
    from,
    to,
    kind,
    upward: false,
  });
  const out = markCycles([
    e("a", "b", "dep"),
    e("b", "c", "dep"),
    e("c", "a", "dep"),
    e("c", "d", "dep"),
    // Weak cycles are allowed and never flagged.
    e("x", "y", "weak"),
    e("y", "x", "weak"),
    // A weak edge closing a hard path is not a hard cycle.
    e("d", "e", "dep"),
    e("e", "d", "weak"),
  ]);
  assert.deepEqual(out.map((x) => x.cycle ?? false), [
    true,
    true,
    true,
    false,
    false,
    false,
    false,
    false,
  ]);
  // A stale flag from a saved network is cleared.
  assert.deepEqual(markCycles([{ ...e("a", "b", "dep"), cycle: true }]), [
    e("a", "b", "dep"),
  ]);
});

Deno.test("build lists packages.yml entries the data file leaves out", async () => {
  const more = [...site, { ...site[0], name: "Loose.jl", docs: "https://l/" }];
  const { network } = await build(eco, more, [], null);
  assert.deepEqual(network.unplaced, [{
    name: "Loose.jl",
    docs: "https://l/",
  }]);
});

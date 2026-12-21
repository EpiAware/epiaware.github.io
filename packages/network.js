// Package network: draws packages/network.json as a layered graph in SVG.
// No library: layers are bands, lowest at the bottom, and each package's
// dependencies sit below or beside it. Click, tap or press Enter on a
// package for its card. Colours follow the light and dark themes through
// CSS (see .pkg-network in styles.css).
(() => {
  const root = document.getElementById("pkg-network");
  if (!root) return;
  const SVG = "http://www.w3.org/2000/svg";
  const W = 960; // viewBox width
  const PAD = 24;
  const NODE_W = 204;
  const NODE_H = 40;
  const GAP_X = 20;
  const GAP_Y = 18;
  const BAND_HEAD = 30;
  const BAND_GAP = 26;
  const PER_ROW = 4;

  const el = (name, attrs = {}, parent) => {
    const e = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const html = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const short = (name) => name.replace(/\.jl$/, "");
  // Only hard dependencies are flagged: up a layer, or in a cycle of hard
  // dependencies. Extensions may form cycles, which Julia allows.
  const flagged = (e) => e.kind === "dep" && (e.upward || e.cycle);

  function layout(net) {
    const order = net.layers.map((l) => l.id);
    const byLayer = new Map(order.map((id) => [id, []]));
    for (const n of net.nodes) byLayer.get(n.layer)?.push(n);
    const pos = new Map();
    const bands = [];
    let y = PAD;
    // Highest layer first, at the top.
    for (const id of [...order].reverse()) {
      const nodes = byLayer.get(id);
      if (!nodes.length) continue;
      const rows = Math.ceil(nodes.length / PER_ROW);
      const h = BAND_HEAD + rows * NODE_H + (rows - 1) * GAP_Y + 16;
      bands.push({ layer: net.layers.find((l) => l.id === id), y, h, nodes });
      y += h + BAND_GAP;
    }
    const place = (band) => {
      band.nodes.forEach((n, i) => {
        const row = Math.floor(i / PER_ROW);
        const inRow = Math.min(PER_ROW, band.nodes.length - row * PER_ROW);
        const rowW = inRow * NODE_W + (inRow - 1) * GAP_X;
        const x0 = (W - rowW) / 2;
        pos.set(n.id, {
          x: x0 + (i % PER_ROW) * (NODE_W + GAP_X),
          y: band.y + BAND_HEAD + row * (NODE_H + GAP_Y),
        });
      });
    };
    bands.forEach(place);
    // Order each group within its band by where its neighbours sit, to
    // cut down crossings. Groups keep the order of the data file.
    const near = new Map(net.nodes.map((n) => [n.id, []]));
    for (const e of net.edges) {
      near.get(e.from)?.push(e.to);
      near.get(e.to)?.push(e.from);
    }
    const centre = (id) => pos.get(id).x + NODE_W / 2;
    for (let sweep = 0; sweep < 3; sweep++) {
      for (const band of bands) {
        const groups = [];
        for (const n of band.nodes) {
          let g = groups.find((x) => x.key === (n.group ?? ""));
          if (!g) groups.push(g = { key: n.group ?? "", nodes: [] });
          g.nodes.push(n);
        }
        const score = (n) => {
          const xs = near.get(n.id).map(centre);
          return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : W / 2;
        };
        band.nodes = groups.flatMap((g) =>
          g.nodes
            .map((n, i) => ({ n, i, s: score(n) }))
            .sort((a, b) => a.s - b.s || a.i - b.i)
            .map((x) => x.n)
        );
        place(band);
      }
    }
    return { pos, bands, height: y - BAND_GAP + PAD };
  }

  function edgePath(a, b) {
    // From the dependent to its dependency, leaving the side that faces it.
    const ax = a.x + NODE_W / 2;
    const bx = b.x + NODE_W / 2;
    if (Math.abs(a.y - b.y) < 1) {
      // Same row: arc below both.
      const y = a.y + NODE_H;
      const dip = 26 + Math.abs(ax - bx) / 12;
      return `M ${ax} ${y} C ${ax} ${y + dip}, ${bx} ${y + dip}, ${bx} ${
        y + 2
      }`;
    }
    const down = b.y > a.y;
    const y1 = down ? a.y + NODE_H : a.y;
    const y2 = down ? b.y - 2 : b.y + NODE_H + 2;
    const mid = (y1 + y2) / 2;
    return `M ${ax} ${y1} C ${ax} ${mid}, ${bx} ${mid}, ${bx} ${y2}`;
  }

  function draw(net) {
    const { pos, bands, height } = layout(net);
    const layerOf = new Map(net.layers.map((l) => [l.id, l]));
    const tierOf = new Map(net.tiers.map((t) => [t.id, t]));
    const nodeOf = new Map(net.nodes.map((n) => [n.id, n]));

    const wrap = html("div", "pkg-network-graph");
    const svg = el("svg", {
      viewBox: `0 0 ${W} ${height}`,
      role: "group",
      "aria-label": "EpiAware package network",
    }, wrap);
    const defs = el("defs", {}, svg);
    for (
      const [id, cls] of [["arrow", "edge-arrow"], [
        "arrow-up",
        "edge-arrow upward",
      ], ["arrow-on", "edge-arrow on"]]
    ) {
      const m = el("marker", {
        id: `pkg-net-${id}`,
        viewBox: "0 0 10 10",
        refX: 9,
        refY: 5,
        markerWidth: 7,
        markerHeight: 7,
        orient: "auto-start-reverse",
      }, defs);
      el("path", { d: "M 0 0 L 10 5 L 0 10 z", class: cls }, m);
    }

    for (const band of bands) {
      const g = el("g", { class: "band" }, svg);
      el("rect", {
        x: PAD / 2,
        y: band.y,
        width: W - PAD,
        height: band.h,
        rx: 12,
        fill: band.layer.colour,
        class: "band-bg",
      }, g);
      const t = el("text", { x: PAD, y: band.y + 20, class: "band-label" }, g);
      t.textContent = band.layer.name;
    }

    // Edges are hairlines until a package is selected or focused. Edges
    // into the lowest layer, which nearly everything uses, are fainter still.
    const lowest = net.layers[0]?.id;
    const edgeG = el("g", { class: "edges" }, svg);
    const edgeEls = net.edges.map((e) => {
      const low = nodeOf.get(e.to)?.layer === lowest ? " to-lowest" : "";
      const p = el("path", {
        d: edgePath(pos.get(e.from), pos.get(e.to)),
        class: `edge ${e.kind}${flagged(e) ? " upward" : ""}${low}`,
        "marker-end": `url(#pkg-net-${flagged(e) ? "arrow-up" : "arrow"})`,
      }, edgeG);
      return { e, p };
    });

    const nodeG = el("g", { class: "nodes" }, svg);
    const nodeEls = new Map();
    // Tab order follows the picture: top layer first, left to right.
    for (const n of bands.flatMap((b) => b.nodes)) {
      const { x, y } = pos.get(n.id);
      const layer = layerOf.get(n.layer);
      const g = el("g", {
        class: `node tier-${n.tier}${n.planned ? " planned" : ""}`,
        transform: `translate(${x} ${y})`,
        tabindex: 0,
        role: "button",
        "aria-pressed": "false",
        "aria-label": `${n.name}, ${layer.name}, ${tierOf.get(n.tier).name}`,
      }, nodeG);
      // Opaque underlay so edges do not show through the tinted box.
      el(
        "rect",
        { width: NODE_W, height: NODE_H, rx: 8, class: "node-under" },
        g,
      );
      el("rect", {
        width: NODE_W,
        height: NODE_H,
        rx: 8,
        stroke: layer.colour,
        fill: layer.colour,
        class: "node-box",
      }, g);
      const t = el("text", {
        x: NODE_W / 2,
        y: NODE_H / 2 + 1,
        class: "node-label",
      }, g);
      t.textContent = short(n.name);
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        select(n.id);
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          select(n.id);
        }
      });
      // Hover and keyboard focus both preview a package's links.
      g.addEventListener("mouseenter", () => highlight(n.id));
      g.addEventListener("mouseleave", () => highlight(selected));
      g.addEventListener("focus", () => highlight(n.id));
      g.addEventListener("blur", () => highlight(selected));
      nodeEls.set(n.id, g);
    }

    const card = html("div", "pkg-network-card");
    // Screen readers hear a one-line summary, not the whole card.
    const status = html("p", "visually-hidden");
    status.setAttribute("aria-live", "polite");
    let selected = null;

    function highlight(id) {
      svg.classList.toggle("focused", !!id);
      const linked = new Set(id ? [id] : []);
      for (const { e, p } of edgeEls) {
        const on = id && (e.from === id || e.to === id);
        p.classList.toggle("on", !!on);
        p.setAttribute(
          "marker-end",
          `url(#pkg-net-${
            on ? "arrow-on" : flagged(e) ? "arrow-up" : "arrow"
          })`,
        );
        if (on) {
          linked.add(e.from);
          linked.add(e.to);
        }
      }
      for (const [nid, g] of nodeEls) {
        g.classList.toggle("on", linked.has(nid));
        g.classList.toggle("selected", nid === selected);
        g.setAttribute("aria-pressed", String(nid === selected));
      }
    }

    function list(title, ids) {
      if (!ids.length) return null;
      const box = html("div", "card-list");
      box.appendChild(html("h6", "", title));
      const p = html("p");
      ids.forEach((id, i) => {
        const a = html("button", "card-link", short(nodeOf.get(id).name));
        a.type = "button";
        // The card is rebuilt on select, so move focus to the package's
        // node rather than lose it with the removed button.
        a.addEventListener("click", () => {
          select(id, true);
          nodeEls.get(id)?.focus();
        });
        p.appendChild(a);
        if (i < ids.length - 1) p.appendChild(document.createTextNode(", "));
      });
      box.appendChild(p);
      return box;
    }

    function showCard(id) {
      card.replaceChildren();
      if (!id) {
        card.appendChild(
          html(
            "p",
            "card-hint",
            "Select a package to see what it is for, its key ideas and its links.",
          ),
        );
        return;
      }
      const n = nodeOf.get(id);
      const layer = layerOf.get(n.layer);
      card.appendChild(html("h5", "", n.name));
      const meta = html("p", "card-meta");
      const chip = html("span", "card-layer", layer.name);
      chip.style.setProperty("--layer", layer.colour);
      meta.appendChild(chip);
      meta.appendChild(
        html(
          "span",
          `card-tier tier-${n.tier}`,
          n.planned ? "Planned" : tierOf.get(n.tier).name,
        ),
      );
      card.appendChild(meta);
      if (n.description) card.appendChild(html("p", "", n.description));
      if (n.ideas.length) {
        const ul = html("ul", "card-ideas");
        for (const idea of n.ideas) ul.appendChild(html("li", "", idea));
        card.appendChild(ul);
      }
      const out = net.edges.filter((e) => e.from === id);
      const used = net.edges.filter((e) => e.to === id).map((e) => e.from);
      for (
        const part of [
          list(
            "Depends on",
            out.filter((e) => e.kind === "dep").map((e) => e.to),
          ),
          list(
            "Extends with",
            out.filter((e) => e.kind === "weak").map((e) => e.to),
          ),
          list("Used by", [...new Set(used)]),
        ]
      ) if (part) card.appendChild(part);
      const links = html("p", "card-links");
      if (n.docs) {
        const a = html("a", "", "Docs");
        a.href = n.docs;
        links.appendChild(a);
      }
      if (n.repo && !(n.docs ?? "").includes(n.repo)) {
        const a = html("a", "", "Repository");
        a.href = `https://github.com/${n.repo}`;
        links.appendChild(a);
      }
      if (links.childNodes.length) card.appendChild(links);
    }

    // `keep` selects `id` even when it is already selected.
    function select(id, keep = false) {
      selected = selected === id && !keep ? null : id;
      highlight(selected);
      showCard(selected);
      const n = selected && nodeOf.get(selected);
      status.textContent = n
        ? `${n.name} selected: ${layerOf.get(n.layer).name}, ` +
          `${n.planned ? "planned" : tierOf.get(n.tier).name}.`
        : "No package selected.";
    }
    svg.addEventListener("click", () => select(null));
    root.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && selected) select(null);
    });

    // Legend.
    const legend = html("div", "pkg-network-legend");
    for (const l of net.layers) {
      const s = html("span", "legend-layer", l.name);
      s.style.setProperty("--layer", l.colour);
      s.title = l.blurb ?? "";
      legend.appendChild(s);
    }
    for (const t of net.tiers) {
      const s = html("span", `legend-tier tier-${t.id}`, t.name);
      s.title = t.blurb ?? "";
      legend.appendChild(s);
    }
    legend.appendChild(html("span", "legend-edge dep", "Depends on"));
    legend.appendChild(
      html("span", "legend-edge weak", "Extension (weak dependency)"),
    );
    if (net.edges.some(flagged)) {
      legend.appendChild(
        html(
          "span",
          "legend-edge upward",
          "Hard dependency up a layer or in a cycle",
        ),
      );
    }

    root.replaceChildren(legend, html("div", "pkg-network-body"));
    root.lastChild.append(wrap, card);
    // Packages listed on the site that the data file has not placed yet.
    if (net.unplaced?.length) {
      const p = html("p", "pkg-network-unplaced");
      p.append("Not yet placed (see ");
      const prop = html("a", "", "ProjectProposals#10");
      prop.href = "https://github.com/EpiAware/ProjectProposals/issues/10";
      p.append(prop, "): ");
      net.unplaced.forEach((u, i) => {
        const a = html("a", "", u.name);
        if (u.docs) a.href = u.docs;
        p.append(a);
        if (i < net.unplaced.length - 1) p.append(", ");
      });
      p.append(".");
      root.appendChild(p);
    }
    root.appendChild(status);
    showCard(null);
  }

  fetch(root.dataset.src ?? "network.json")
    .then((r) => r.json())
    .then(draw)
    .catch((err) => {
      root.textContent =
        `The package network could not be loaded (${err.message}).`;
    });
})();

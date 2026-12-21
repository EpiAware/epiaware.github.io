// "Swap a part": a small composed outbreak model on the home page.
//
// Four parts make the model: an Rt path, a generation time, a delay and an
// observation model. Infections come from a renewal equation, reports from
// a discrete convolution of infections with the delay, and cases from the
// observation model. Each part is a block of options; swap one and the
// plot, the delay panel, the readout and the Julia code all update.
//
// The band comes from a few hundred draws with fixed seeds. Each draw keeps
// its random numbers when a part is swapped, so only the swapped part moves
// the result. Everything runs in the page; there is no backend.
(() => {
  const root = document.getElementById("swap-a-part");
  if (!root) return;

  // ---- Settings ---------------------------------------------------------
  const T = 60; // days up to the "now" line
  const SEED = 10; // daily infections before day 1
  const DRAWS = 300;
  const GT_LAGS = 15; // renewal kernel covers lags 1..14
  const DELAY_LAGS = 30; // convolution kernel covers lags 0..29
  const CLUSTER = 0.1; // negative binomial: variance mu + 0.1 mu^2
  const WEEKDAY = [1.1, 1.1, 1.05, 1.0, 1.0, 0.85, 0.9];
  const reduceMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  // ---- Distributions ----------------------------------------------------
  function lgamma(z) {
    // Lanczos approximation, enough for densities.
    const g = 7;
    const c = [
      0.99999999999980993, 676.5203681218851, -1259.1392167224028,
      771.32342877765313, -176.61502916214059, 12.507343278686905,
      -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
    ];
    if (z < 0.5) {
      return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
    }
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t +
      Math.log(x);
  }
  const gammaPdf = (k, theta) => (x) =>
    x <= 0 ? 0 : Math.exp(
      (k - 1) * Math.log(x) - x / theta - lgamma(k) - k * Math.log(theta),
    );
  const lognormalPdf = (mu, sigma) => (x) =>
    x <= 0 ? 0 : Math.exp(
      -((Math.log(x) - mu) ** 2) / (2 * sigma * sigma),
    ) / (x * sigma * Math.sqrt(2 * Math.PI));

  // A distribution for the page: a density, its Julia spelling and its
  // parameters. Gamma uses shape and scale, LogNormal the log mean and sd.
  const gammaDist = (mean, sd) => {
    const k = (mean / sd) ** 2;
    const theta = (sd * sd) / mean;
    return {
      pdf: gammaPdf(k, theta),
      julia: `Gamma(${fmt(k)}, ${fmt(theta)})`,
      mean,
    };
  };
  const lognormalDist = (mean, sd) => {
    const s2 = Math.log(1 + (sd / mean) ** 2);
    const mu = Math.log(mean) - s2 / 2;
    return {
      pdf: lognormalPdf(mu, Math.sqrt(s2)),
      julia: `LogNormal(${fmt(mu)}, ${fmt(Math.sqrt(s2))})`,
      mean,
    };
  };
  function fmt(x) {
    const s = x.toFixed(2).replace(/0+$/, "").replace(/\.$/, ".0");
    return s.includes(".") ? s : s + ".0";
  }

  // The density of a sum of two delays, on a fine grid.
  function sumPdf(a, b) {
    const h = 0.05;
    const n = Math.ceil(DELAY_LAGS / h) + 40;
    const fa = Array.from({ length: n }, (_, i) => a.pdf((i + 0.5) * h));
    const fb = Array.from({ length: n }, (_, i) => b.pdf((i + 0.5) * h));
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (!fa[i]) continue;
      for (let j = 0; i + j < n; j++) out[i + j] += fa[i] * fb[j] * h;
    }
    return (x) => {
      const i = Math.floor(x / h);
      return i < 0 || i >= n ? 0 : out[i];
    };
  }

  // Daily masses as double interval censoring gives them: a uniform
  // primary event within a day and a daily secondary interval, so lag d
  // weights the density with a triangle over (d - 1, d + 1).
  function masses(pdf, lags) {
    const steps = 40;
    const p = [];
    for (let d = 0; d < lags; d++) {
      let s = 0;
      for (let j = 0; j < steps; j++) {
        const u = -1 + (2 * (j + 0.5)) / steps;
        s += pdf(d + u) * (1 - Math.abs(u));
      }
      p.push((s * 2) / steps);
    }
    return p;
  }

  // ---- Seeded random numbers --------------------------------------------
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const normal = (u) =>
    Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  function gammaDraw(u, k) {
    // Marsaglia and Tsang.
    if (k < 1) return gammaDraw(u, k + 1) * u() ** (1 / k);
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const z = normal(u);
      const v = (1 + c * z) ** 3;
      if (v > 0 && Math.log(u()) < 0.5 * z * z + d - d * v + Math.log(v)) {
        return d * v;
      }
    }
  }
  function poissonDraw(u, lambda) {
    if (lambda <= 0) return 0;
    if (lambda > 40) {
      return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(u)));
    }
    const l = Math.exp(-lambda);
    let k = 0;
    let p = u();
    while (p > l) {
      k++;
      p *= u();
    }
    return k;
  }

  // Every draw keeps its own stream for each source of noise, so a swap
  // reuses the same numbers.
  const NOISE = Array.from({ length: DRAWS }, (_, i) => {
    const u = rng(20261221 + 7919 * i);
    const walk = [];
    let w = 0.05 * normal(u);
    for (let t = 0; t < T; t++) {
      w += 0.01 * normal(u);
      walk.push(w);
    }
    return { walk, seed: Math.exp(0.25 * normal(u)), obs: 99991 + 31 * i };
  });

  // ---- The parts --------------------------------------------------------
  const PARTS = [
    {
      id: "rt",
      name: "Rt path",
      colour: "violet",
      options: [
        { id: "constant", label: "Constant", rt: () => 1.1 },
        {
          id: "declining",
          label: "Declining",
          rt: (t) => 1.5 - (0.7 * (t - 1)) / (T - 1),
        },
        {
          id: "step",
          label: "Intervention",
          rt: (t) => (t < 30 ? 1.4 : 0.7),
        },
      ],
    },
    {
      id: "gt",
      name: "Generation time",
      colour: "sky",
      options: [
        { id: "gamma", label: "Gamma", make: gammaDist },
        { id: "lognormal", label: "LogNormal", make: lognormalDist },
      ],
      extra: {
        id: "gtmean",
        label: "Mean",
        options: [
          { id: "short", label: "Short (4 days)", mean: 4, sd: 1.8 },
          { id: "long", label: "Long (7 days)", mean: 7, sd: 3 },
        ],
      },
    },
    {
      id: "delay",
      name: "Delay",
      colour: "emerald",
      options: [
        { id: "single", label: "Incubation only" },
        { id: "convolved", label: "Incubation + reporting" },
      ],
    },
    {
      id: "obs",
      name: "Observation",
      colour: "rose",
      options: [
        { id: "poisson", label: "Poisson" },
        { id: "negbin", label: "Negative binomial" },
      ],
      toggles: [
        { id: "weekday", label: "Day of week effect" },
        { id: "truncation", label: "Right truncation at now" },
      ],
    },
  ];

  const state = {
    rt: 2,
    gt: 0,
    gtmean: 0,
    delay: 1,
    obs: 1,
    weekday: false,
    truncation: true,
  };

  const incubation = gammaDist(5, 2.5);
  const reporting = lognormalDist(3, 1.6);

  // ---- The model --------------------------------------------------------
  function compose() {
    const rtPart = PARTS[0].options[state.rt];
    const gtPart = PARTS[1].options[state.gt];
    const gtMean = PARTS[1].extra.options[state.gtmean];
    const gt = gtPart.make(gtMean.mean, gtMean.sd);
    const gtMass = masses(gt.pdf, GT_LAGS).slice(1);
    const gtSum = gtMass.reduce((a, b) => a + b, 0);
    const kernel = gtMass.map((x) => x / gtSum);

    const convolved = PARTS[2].options[state.delay].id === "convolved";
    const delayPdf = convolved
      ? sumPdf(incubation, reporting)
      : incubation.pdf;
    const delay = masses(delayPdf, DELAY_LAGS);
    const incMass = masses(incubation.pdf, DELAY_LAGS);
    const repMass = masses(reporting.pdf, DELAY_LAGS);
    const complete = [];
    let c = 0;
    for (const m of repMass) complete.push((c += m));

    const rt = Array.from({ length: T }, (_, t) => rtPart.rt(t + 1));
    return {
      rt, kernel, delay, incMass, repMass, complete, convolved, gt,
      negbin: PARTS[3].options[state.obs].id === "negbin",
    };
  }

  function simulate(m) {
    const H = DELAY_LAGS - 1;
    const inf = [];
    const rep = [];
    const cases = [];
    for (let i = 0; i < DRAWS; i++) {
      const nz = NOISE[i];
      const x = new Array(H + T).fill(SEED * nz.seed);
      for (let t = 0; t < T; t++) {
        let s = 0;
        for (let k = 0; k < m.kernel.length; k++) {
          s += x[H + t - 1 - k] * m.kernel[k];
        }
        x[H + t] = m.rt[t] * Math.exp(nz.walk[t]) * s;
      }
      const mu = [];
      for (let t = 0; t < T; t++) {
        let s = 0;
        for (let d = 0; d < m.delay.length; d++) s += x[H + t - d] * m.delay[d];
        if (state.weekday) s *= WEEKDAY[t % 7];
        if (state.truncation) s *= m.complete[Math.min(T - 1 - t, H)];
        mu.push(s);
      }
      const u = rng(nz.obs);
      const y = mu.map((v) =>
        m.negbin
          ? poissonDraw(u, gammaDraw(u, 1 / CLUSTER) * CLUSTER * v)
          : poissonDraw(u, v)
      );
      inf.push(x.slice(H));
      rep.push(mu);
      cases.push(y);
    }
    const q = (rows, p) =>
      Array.from({ length: T }, (_, t) => {
        const col = rows.map((r) => r[t]).sort((a, b) => a - b);
        return col[Math.min(col.length - 1, Math.floor(p * col.length))];
      });
    const summary = (rows) => ({
      lo: q(rows, 0.05), q1: q(rows, 0.25), med: q(rows, 0.5),
      q3: q(rows, 0.75), hi: q(rows, 0.95),
    });
    return {
      infections: summary(inf),
      cases: summary(cases),
      example: cases[0],
    };
  }

  // ---- Julia composition ------------------------------------------------
  function julia(m) {
    const rtLine = {
      constant: "rt = fill(1.1, T)",
      declining: "rt = range(1.5, 0.8; length = T)",
      step: "rt = [t < 30 ? 1.4 : 0.7 for t in 1:T]",
    }[PARTS[0].options[state.rt].id];
    const lines = [
      ["using ComposableRecurrences, ConvolvedDistributions", ""],
      ["using CensoredDistributions, Distributions", ""],
    ];
    if (m.negbin) {
      lines.push(["using ReparameterisedDistributions", "obs"]);
    }
    lines.push(
      ["", ""],
      ["T = 60", ""],
      [rtLine, "rt"],
      [`gi = ${m.gt.julia}`, "gt"],
      ["renewal = Recurrence(gi; lags = 15)", ""],
      ["infections = renewal(rt; history = fill(10.0, 14))", ""],
      ["", ""],
      [`incubation = ${incubation.julia}`, "delay"],
    );
    if (m.convolved) {
      lines.push(
        [`reporting = ${reporting.julia}`, "delay"],
        ["delay = convolved(incubation, reporting)", "delay"],
      );
    } else {
      lines.push(["delay = incubation", "delay"]);
    }
    if (state.weekday) {
      lines.push(
        [`weekday = [${WEEKDAY.map(fmt).join(", ")}]`, "obs"],
        ["gain = weekday[mod1.(1:T, 7)]", "obs"],
      );
    }
    lines.push([
      "expected = Convolution(delay; lags = 30)(" +
        (state.weekday ? "\n    " : "") +
        "infections; history = fill(10.0, 29)" +
        (state.weekday ? ", gain" : "") + ")",
      state.weekday ? "obs" : "delay",
    ]);
    if (state.truncation) {
      if (!m.convolved) lines.push([`reporting = ${reporting.julia}`, "obs"]);
      lines.push(
        ["reported = double_interval_censored(reporting; interval = 1)", "obs"],
        ["observed = expected .* cdf.(reported, T:-1:1)", "obs"],
      );
    }
    const mean = state.truncation ? "observed" : "expected";
    if (m.negbin) {
      lines.push(
        [
          "nb(μ) = reparameterise(NegativeBinomial; mean = μ, " +
          `overdispersion = ${CLUSTER})`,
          "obs",
        ],
        [`cases = rand.(nb.(${mean}))`, "obs"],
      );
    } else {
      lines.push([`cases = rand.(Poisson.(${mean}))`, "obs"]);
    }
    return lines;
  }

  // ---- Building the page ------------------------------------------------
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") e.textContent = v;
      else e.setAttribute(k, v);
    }
    e.append(...kids);
    return e;
  };
  const NS = "http://www.w3.org/2000/svg";
  const svgEl = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };

  const buttons = {};
  function optionGroup(key, label, options) {
    const group = el("div", {
      class: "sap-options",
      role: "group",
      "aria-label": label,
    });
    buttons[key] = options.map((opt, j) => {
      const b = el("button", {
        type: "button",
        class: "sap-option",
        text: opt.label,
      });
      b.addEventListener("click", () => set(key, j));
      group.appendChild(b);
      return b;
    });
    return group;
  }

  const blocks = el("div", { class: "sap-blocks" });
  for (const part of PARTS) {
    const block = el("fieldset", { class: `sap-block sap-${part.colour}` });
    block.appendChild(
      el("legend", { class: "sap-block-name", text: part.name }),
    );
    block.appendChild(optionGroup(part.id, part.name, part.options));
    if (part.extra) {
      block.appendChild(
        optionGroup(
          part.extra.id,
          `${part.name}: ${part.extra.label.toLowerCase()}`,
          part.extra.options,
        ),
      );
    }
    for (const tog of part.toggles ?? []) {
      const input = el("input", { type: "checkbox", id: `sap-${tog.id}` });
      input.checked = state[tog.id];
      input.addEventListener("change", () => set(tog.id, input.checked));
      block.appendChild(
        el("label", { class: "sap-toggle", for: `sap-${tog.id}` },
          input, ` ${tog.label}`),
      );
    }
    blocks.appendChild(block);
  }

  // Main plot.
  // A narrower plot on phones, so its text stays readable.
  const narrow = root.clientWidth < 560;
  const W = narrow ? 380 : 640;
  const PH = narrow ? 280 : 300;
  const P = { l: 44, r: 12, t: 16, b: 30 };
  const X_MAX = T + 3;
  const main = svgEl("svg", {
    viewBox: `0 0 ${W} ${PH}`,
    class: "sap-plot",
    role: "img",
  });
  svgEl("rect", {
    class: "sap-panel",
    x: P.l,
    y: P.t,
    width: W - P.l - P.r,
    height: PH - P.t - P.b,
  }, main);
  const grid = svgEl("g", { class: "sap-grid" }, main);
  const marks = svgEl("g", {}, main);
  const infBand90 = svgEl("path", { class: "sap-band sap-inf o90" }, marks);
  const infBand50 = svgEl("path", { class: "sap-band sap-inf o50" }, marks);
  const casBand90 = svgEl("path", { class: "sap-band sap-cas o90" }, marks);
  const casBand50 = svgEl("path", { class: "sap-band sap-cas o50" }, marks);
  const infLine = svgEl("path", { class: "sap-line sap-inf" }, marks);
  const casLine = svgEl("path", { class: "sap-line sap-cas" }, marks);
  const dots = svgEl("g", { class: "sap-dots" }, marks);
  const nowG = svgEl("g", { class: "sap-now" }, main);
  const xNow = (t) => P.l + (t / X_MAX) * (W - P.l - P.r);
  svgEl("line", {
    x1: xNow(T + 0.5), x2: xNow(T + 0.5), y1: P.t, y2: PH - P.b,
  }, nowG);
  svgEl("text", {
    x: xNow(T + 0.5) - 4, y: P.t + 12, "text-anchor": "end",
  }, nowG).textContent = "now";
  const interventionG = svgEl("g", { class: "sap-intervention" }, main);
  svgEl("line", {
    x1: xNow(29.5), x2: xNow(29.5), y1: P.t, y2: PH - P.b,
  }, interventionG);
  svgEl("text", { x: xNow(29.5) + 4, y: P.t + 12 }, interventionG)
    .textContent = "intervention";
  svgEl("text", {
    x: (P.l + W - P.r) / 2, y: PH - 4, "text-anchor": "middle",
    class: "sap-axis",
  }, main).textContent = "Day";
  for (let i = 0; i < T; i++) svgEl("circle", { r: 2.1 }, dots);

  const legend = el("div", { class: "sap-legend" },
    el("span", { class: "sap-key sap-inf" }, "Latent infections"),
    el("span", { class: "sap-key sap-cas" }, "Reported cases"),
    el("span", { class: "sap-key sap-dot" }, "One simulated dataset"),
    el("span", { class: "sap-key-note", text: "Bands: 50% and 90% of " +
      `${DRAWS} draws` }),
  );

  // Delay panel.
  const DW = 260;
  const DH = 140;
  const DP = { l: 8, r: 8, t: 26, b: 22 };
  const delaySvg = svgEl("svg", {
    viewBox: `0 0 ${DW} ${DH}`,
    class: "sap-delay",
    role: "img",
  });
  const delayTitle = svgEl("text", { x: DP.l, y: 13, class: "sap-small" },
    delaySvg);
  const delayBars = svgEl("g", { class: "sap-delay-bars" }, delaySvg);
  const incLine = svgEl("path", { class: "sap-delay-part inc" }, delaySvg);
  const repLine = svgEl("path", { class: "sap-delay-part rep" }, delaySvg);
  const delayKey = svgEl("g", { class: "sap-small" }, delaySvg);
  [["inc", "incubation"], ["rep", "reporting"]].forEach(([cls, name], i) => {
    const y = DP.t + 6 + i * 13;
    svgEl("line", {
      x1: DW - DP.r - 78, x2: DW - DP.r - 64, y1: y - 3, y2: y - 3,
      class: `sap-delay-part ${cls}`,
    }, delayKey);
    svgEl("text", { x: DW - DP.r - 60, y }, delayKey).textContent = name;
  });
  svgEl("text", {
    x: DW - DP.r, y: DH - 6, "text-anchor": "end", class: "sap-small",
  }, delaySvg).textContent = "days";
  for (const d of [0, 10, 20]) {
    svgEl("text", {
      x: DP.l + ((d + 0.5) / DELAY_LAGS) * (DW - DP.l - DP.r),
      y: DH - 6, "text-anchor": "middle", class: "sap-small",
    }, delaySvg).textContent = d;
  }
  for (let d = 0; d < DELAY_LAGS; d++) svgEl("rect", {}, delayBars);

  const readout = el("dl", { class: "sap-readout", "aria-live": "polite" });

  const codeBody = el("code", {});
  const code = el("div", { class: "sap-code" },
    el("div", { class: "sap-code-title", text: "The same model in Julia" }),
    el("pre", {}, codeBody),
  );

  root.replaceChildren(
    blocks,
    el("div", { class: "sap-figure" },
      el("div", { class: "sap-main" }, main, legend),
      el("div", { class: "sap-side" }, delaySvg, readout)),
    code,
  );
  root.classList.add("is-ready");

  // ---- Drawing ----------------------------------------------------------
  const niceMax = (v) => {
    const p = 10 ** Math.floor(Math.log10(v || 1));
    return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((f) => f * p)
      .find((x) => x >= v);
  };
  const path = (xs, ys) =>
    ys.map((v, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${v.toFixed(1)}`)
      .join("");
  const area = (xs, lo, hi) =>
    path(xs, hi) +
    lo.map((v, i) => i).reverse()
      .map((i) => `L${xs(i).toFixed(1)},${lo[i].toFixed(1)}`).join("") + "Z";

  function drawMain(sim, yMax) {
    const y = (v) => PH - P.b - (Math.min(v, yMax * 1.2) / yMax) *
      (PH - P.t - P.b);
    const xs = (i) => xNow(i + 0.5);
    grid.replaceChildren();
    for (let k = 0; k <= 4; k++) {
      const v = (yMax * k) / 4;
      svgEl("line", { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v) }, grid);
      svgEl("text", {
        x: P.l - 6, y: y(v) + 4, "text-anchor": "end", class: "sap-axis",
      }, grid).textContent = Math.round(v).toLocaleString("en-GB");
    }
    for (let d = 0; d <= T; d += 10) {
      svgEl("line", {
        x1: xNow(d + 0.5), x2: xNow(d + 0.5), y1: P.t, y2: PH - P.b,
        class: "v",
      }, grid);
      svgEl("text", {
        x: xNow(d + 0.5), y: PH - P.b + 14, "text-anchor": "middle",
        class: "sap-axis",
      }, grid).textContent = d;
    }
    const s = (q) => q.map(y);
    const I = sim.infections;
    const C = sim.cases;
    infBand90.setAttribute("d", area(xs, s(I.lo), s(I.hi)));
    infBand50.setAttribute("d", area(xs, s(I.q1), s(I.q3)));
    casBand90.setAttribute("d", area(xs, s(C.lo), s(C.hi)));
    casBand50.setAttribute("d", area(xs, s(C.q1), s(C.q3)));
    infLine.setAttribute("d", path(xs, s(I.med)));
    casLine.setAttribute("d", path(xs, s(C.med)));
    sim.example.forEach((v, t) => {
      const c = dots.childNodes[t];
      c.setAttribute("cx", xs(t).toFixed(1));
      c.setAttribute("cy", y(v).toFixed(1));
    });
  }

  function drawDelay(m) {
    const max = Math.max(
      ...m.delay, ...(m.convolved ? [...m.incMass, ...m.repMass] : []),
    ) * 1.1;
    const bw = (DW - DP.l - DP.r) / DELAY_LAGS;
    const y = (v) => DH - DP.b - (v / max) * (DH - DP.t - DP.b);
    m.delay.forEach((v, d) => {
      const r = delayBars.childNodes[d];
      r.setAttribute("x", (DP.l + d * bw + bw * 0.12).toFixed(1));
      r.setAttribute("width", (bw * 0.76).toFixed(1));
      r.setAttribute("y", y(v).toFixed(1));
      r.setAttribute("height", Math.max(0, DH - DP.b - y(v)).toFixed(1));
    });
    const xs = (d) => DP.l + (d + 0.5) * bw;
    const line = (p) => path(xs, p.map(y));
    delayKey.style.display = m.convolved ? "" : "none";
    incLine.setAttribute("d", m.convolved ? line(m.incMass) : "");
    repLine.setAttribute("d", m.convolved ? line(m.repMass) : "");
    const mean = m.delay.reduce((a, p, d) => a + p * d, 0);
    delayTitle.textContent = m.convolved
      ? `Composed delay, mean ${mean.toFixed(1)} days`
      : `Incubation period, mean ${mean.toFixed(1)} days`;
    delaySvg.setAttribute(
      "aria-label",
      m.convolved
        ? "Delay from infection to report: incubation convolved with " +
          `reporting, mean ${mean.toFixed(1)} days.`
        : `Delay from infection to onset, mean ${mean.toFixed(1)} days.`,
    );
  }

  function drawReadout(m, sim) {
    const med = sim.infections.med;
    const r = Math.log(med[T - 1] / med[T - 8]) / 7;
    const days = Math.log(2) / Math.abs(r);
    const rows = [
      ["Rt at now", m.rt[T - 1].toFixed(2)],
      [
        "Growth rate",
        `${r >= 0 ? "+" : "−"}${Math.abs(r * 100).toFixed(1)}% a day`,
      ],
      [
        r >= 0 ? "Doubling time" : "Halving time",
        days > 365 ? "over a year" : `${days.toFixed(1)} days`,
      ],
    ];
    readout.replaceChildren(
      ...rows.flatMap(([k, v]) => [
        el("dt", { text: k }),
        el("dd", { text: v }),
      ]),
    );
    return { r, days };
  }

  let shown = null;
  function drawCode(m) {
    const lines = julia(m);
    const before = shown;
    shown = new Set(lines.map((l) => l[0]));
    codeBody.replaceChildren(
      ...lines.map(([text, part]) => {
        const span = el("span", { class: "sap-code-line", text: text + "\n" });
        if (part) span.dataset.part = part;
        if (before && text && !before.has(text) && !reduceMotion) {
          span.classList.add("is-new");
        }
        return span;
      }),
    );
  }

  let cache = null;
  let frame = 0;
  function render(animate) {
    const m = compose();
    const sim = simulate(m);
    const yMax = niceMax(
      Math.max(...sim.infections.hi, ...sim.cases.hi, ...sim.example) * 1.02,
    );
    const g = drawReadout(m, sim);
    drawDelay(m);
    drawCode(m);
    interventionG.style.display =
      PARTS[0].options[state.rt].id === "step" ? "" : "none";
    main.setAttribute(
      "aria-label",
      `Simulated latent infections and reported cases over ${T} days. ` +
        `Rt path ${PARTS[0].options[state.rt].label.toLowerCase()}, ` +
        `infections ${g.r >= 0 ? "doubling" : "halving"} every ` +
        `${g.days.toFixed(1)} days at the now line.`,
    );
    for (const [key, list] of Object.entries(buttons)) {
      list.forEach((b, j) =>
        b.setAttribute("aria-pressed", String(j === state[key]))
      );
    }
    cancelAnimationFrame(frame);
    if (!animate || !cache || reduceMotion) {
      cache = { sim, yMax };
      drawMain(sim, yMax);
      return;
    }
    const from = cache;
    const start = performance.now();
    const mixQ = (a, b, e) => {
      const out = {};
      for (const k of Object.keys(a)) {
        out[k] = a[k].map((v, i) => v + (b[k][i] - v) * e);
      }
      return out;
    };
    const step = (now) => {
      const k = Math.min(1, (now - start) / 420);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const mid = {
        infections: mixQ(from.sim.infections, sim.infections, e),
        cases: mixQ(from.sim.cases, sim.cases, e),
        example: from.sim.example.map((v, i) => v + (sim.example[i] - v) * e),
      };
      const ym = from.yMax + (yMax - from.yMax) * e;
      drawMain(mid, ym);
      if (k < 1) {
        frame = requestAnimationFrame(step);
      } else {
        cache = { sim, yMax };
      }
    };
    frame = requestAnimationFrame(step);
  }

  function set(key, value) {
    if (state[key] === value) return;
    state[key] = value;
    render(true);
  }

  render(false);
})();

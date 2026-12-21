// "Swap a part": a small explorable on the home page. Reported cases come
// from three parts, transmission, delay and observation; pick a chip to
// swap one part and the curve moves to the new model while the other two
// stay put. The simulation is a renewal process convolved with a reporting
// delay, then observed with noise, all in plain JS. The noise draws are
// fixed, so a swap changes only the part you swapped.
(() => {
  const root = document.getElementById("swap-a-part");
  if (!root) return;

  const DAYS = 70;
  const SEED_CASES = 20;
  const W = 600;
  const H = 240;
  const PAD = { l: 44, r: 12, t: 12, b: 28 };
  const reduceMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  // Discretised gamma with the given mean and standard deviation, as daily
  // probabilities over 0..max days.
  function gamma(mean, sd, max = 30) {
    const k = (mean / sd) ** 2;
    const theta = sd * sd / mean;
    const dens = (x) => x <= 0 ? 0 : Math.exp((k - 1) * Math.log(x) - x / theta);
    const p = [];
    for (let d = 0; d <= max; d++) {
      let s = 0;
      for (let j = 0; j < 10; j++) s += dens(d + (j + 0.5) / 10);
      p.push(s);
    }
    const total = p.reduce((a, b) => a + b, 0);
    return p.map((x) => x / total);
  }

  function convolve(a, b) {
    const out = new Array(a.length + b.length - 1).fill(0);
    a.forEach((x, i) => b.forEach((y, j) => (out[i + j] += x * y)));
    return out;
  }

  const generation = gamma(5, 2, 15);

  // Each slot lists its options. `pkg` is the package the part comes from.
  const SLOTS = [
    {
      id: "transmission",
      label: "Transmission",
      options: [
        {
          id: "constant",
          label: "Renewal, constant R",
          pkg: "ComposableRecurrences.jl",
          r: () => 1.15,
        },
        {
          id: "changing",
          label: "Renewal, R falls",
          pkg: "ComposableRecurrences.jl",
          r: (t) => (t < 30 ? 1.4 : 0.8),
        },
      ],
    },
    {
      id: "delay",
      label: "Delay",
      options: [
        {
          id: "short",
          label: "Short gamma",
          pkg: "Distributions.jl",
          pmf: () => gamma(3, 1.5),
        },
        {
          id: "long",
          label: "Long gamma",
          pkg: "Distributions.jl",
          pmf: () => gamma(9, 3),
        },
        {
          id: "two-step",
          label: "Incubation + reporting",
          pkg: "ConvolvedDistributions.jl",
          pmf: () => convolve(gamma(5, 2), gamma(3, 2)),
        },
      ],
    },
    {
      id: "observation",
      label: "Observation",
      options: [
        {
          id: "poisson",
          label: "Poisson",
          pkg: "Distributions.jl",
          variance: (mu) => mu,
          weekday: false,
        },
        {
          id: "negbin",
          label: "Negative binomial",
          pkg: "Distributions.jl",
          variance: (mu) => mu + mu * mu / 8,
          weekday: false,
        },
        {
          id: "weekday",
          label: "Neg. binomial + day of week",
          pkg: "ModifiedDistributions.jl",
          variance: (mu) => mu + mu * mu / 8,
          weekday: true,
        },
      ],
    },
  ];

  // Fixed standard normal draws (seeded), shared by every model.
  function normals(n, seed) {
    let s = seed >>> 0;
    const u = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return Array.from({ length: n }, () =>
      Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u())
    );
  }
  const Z = normals(DAYS, 20261221);
  // Weekday reporting, Monday first, averaging 1.
  const WEEK = [1.15, 1.2, 1.1, 1.05, 1.0, 0.8, 0.7];

  function simulate(choice) {
    const [tr, de, ob] = SLOTS.map((s, i) => s.options[choice[i]]);
    const delay = de.pmf();
    // Seed long enough before day 0 that the delay never reaches past it.
    const burn = Math.max(generation.length, delay.length);
    const inf = new Array(DAYS + burn).fill(0);
    for (let t = 0; t < burn; t++) inf[t] = SEED_CASES;
    for (let t = burn; t < DAYS + burn; t++) {
      let s = 0;
      for (let k = 1; k < generation.length; k++) s += inf[t - k] * generation[k];
      inf[t] = tr.r(t - burn) * s;
    }
    const expected = [];
    for (let t = 0; t < DAYS; t++) {
      let s = 0;
      for (let d = 0; d < delay.length; d++) s += inf[t + burn - d] * delay[d];
      expected.push(ob.weekday ? s * WEEK[t % 7] : s);
    }
    const observed = expected.map((mu, t) =>
      Math.max(0, Math.round(mu + Math.sqrt(ob.variance(mu)) * Z[t]))
    );
    return { expected, observed };
  }

  // Build the controls.
  const choice = [0, 0, 0];
  const slotsEl = document.createElement("div");
  slotsEl.className = "swap-slots";
  const chips = SLOTS.map((slot, i) => {
    const group = document.createElement("div");
    group.className = "swap-slot";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", slot.label);
    const name = document.createElement("span");
    name.className = "swap-slot-name";
    name.textContent = slot.label;
    group.appendChild(name);
    const buttons = slot.options.map((opt, j) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swap-chip";
      b.textContent = opt.label;
      b.addEventListener("click", () => pick(i, j));
      group.appendChild(b);
      return b;
    });
    slotsEl.appendChild(group);
    return buttons;
  });

  // The chart.
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "swap-chart");
  svg.setAttribute("role", "img");
  const mk = (tag, attrs, parent = svg) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    parent.appendChild(e);
    return e;
  };
  const gridG = mk("g", { class: "swap-grid" });
  const bars = mk("g", { class: "swap-bars" });
  const line = mk("path", { class: "swap-line" });
  mk("text", { x: W - PAD.r, y: H - 6, "text-anchor": "end", class: "swap-axis" })
    .textContent = "Day";

  const caption = document.createElement("p");
  caption.className = "swap-caption";
  caption.setAttribute("aria-live", "polite");

  root.replaceChildren(slotsEl, svg, caption);

  const x = (t) => PAD.l + (t + 0.5) * (W - PAD.l - PAD.r) / DAYS;
  const barW = (W - PAD.l - PAD.r) / DAYS * 0.7;
  const niceMax = (m) => {
    const p = 10 ** Math.floor(Math.log10(m || 1));
    return [1, 2, 2.5, 5, 10].map((f) => f * p).find((v) => v >= m);
  };

  function draw(series, yMax) {
    const y = (v) => H - PAD.b - (v / yMax) * (H - PAD.t - PAD.b);
    gridG.replaceChildren();
    for (const f of [0, 0.5, 1]) {
      const v = yMax * f;
      mk("line", { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v) }, gridG);
      mk("text", { x: PAD.l - 6, y: y(v) + 4, "text-anchor": "end", class: "swap-axis" }, gridG)
        .textContent = Math.round(v).toLocaleString("en-GB");
    }
    if (bars.childNodes.length !== DAYS) {
      bars.replaceChildren();
      for (let t = 0; t < DAYS; t++) mk("rect", { width: barW }, bars);
    }
    series.observed.forEach((v, t) => {
      const r = bars.childNodes[t];
      r.setAttribute("x", x(t) - barW / 2);
      r.setAttribute("y", y(v));
      r.setAttribute("height", Math.max(0, H - PAD.b - y(v)));
    });
    line.setAttribute(
      "d",
      series.expected.map((v, t) => `${t ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`)
        .join(""),
    );
  }

  let current = null;
  let currentMax = 1;
  let frame = 0;

  function describe() {
    const parts = SLOTS.map((s, i) => s.options[choice[i]]);
    caption.textContent =
      `Transmission from ${parts[0].pkg}, delay from ${parts[1].pkg} and ` +
      `observation from ${parts[2].pkg}; swap a part and only that part changes.`;
    svg.setAttribute(
      "aria-label",
      `Simulated reported cases over ${DAYS} days: ` +
        parts.map((p) => p.label.toLowerCase()).join(", ") + ".",
    );
    chips.forEach((buttons, i) =>
      buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(j === choice[i])))
    );
  }

  function show(animate) {
    const next = simulate(choice);
    const nextMax = niceMax(Math.max(...next.observed, ...next.expected) * 1.05);
    describe();
    cancelAnimationFrame(frame);
    if (!animate || !current || reduceMotion) {
      current = next;
      currentMax = nextMax;
      draw(current, currentMax);
      return;
    }
    const from = current;
    const fromMax = currentMax;
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 450);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const mix = (a, b) => a.map((v, i) => v + (b[i] - v) * e);
      current = { expected: mix(from.expected, next.expected), observed: mix(from.observed, next.observed) };
      currentMax = fromMax + (nextMax - fromMax) * e;
      draw(current, currentMax);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function pick(slot, option) {
    if (choice[slot] === option) return;
    choice[slot] = option;
    show(true);
  }

  show(false);
})();

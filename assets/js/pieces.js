// Simple pieces, layered model: the home page animation.
//
// Small model pieces on the left feed the levels of one model on the
// right: the reproduction number, infections and reported cases. The dots
// are the data, and are there throughout. The model starts as one smooth
// curve that misses them. Pieces then join one at a time, each at its own
// level, and what they change passes down to the levels below:
//
//   random walk: the reproduction number varies, so infections and cases do
//   delay: cases come some days after infections, and line up with the data
//   day of week: fewer cases are reported at weekends
//   reporting: recent counts are incomplete, so the present is uncertain
//
// Then the pieces leave together and it starts again. Time moves on slowly
// throughout, so new cases keep arriving. Every frame is a run of the same
// renewal model with the pieces that have joined so far. Shows a still
// frame if motion is reduced, and stops when off screen.
(() => {
  const canvas = document.getElementById("pieces-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  // Seeded random numbers, so the outbreak is the same on every visit.
  let seed = 23;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const normal = () =>
    Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-9))) *
    Math.cos(2 * Math.PI * rand());

  const clamp = (v) => Math.max(0, Math.min(1, v));
  const smooth = (v) => {
    const u = clamp(v);
    return u * u * (3 - 2 * u);
  };

  // ---- The outbreak ------------------------------------------------------
  // It repeats every PERIOD days, a whole number of weeks, so the animation
  // can loop without a jump.
  const PERIOD = 63;
  const day = (t) => ((t % PERIOD) + PERIOD) % PERIOD;
  const daily = (f) => Array.from({ length: PERIOD }, (_, t) => f(t));

  // Gamma-shaped delay over `n` days.
  const gammaShape = (d, { mean, shape }) =>
    d ** (shape - 1) * Math.exp((-d * shape) / mean);
  const gammaMasses = (dist, n) => {
    const w = Array.from({ length: n }, (_, d) => gammaShape(d + 0.5, dist));
    const total = w.reduce((a, b) => a + b, 0);
    return w.map((v) => v / total);
  };
  const GENERATION = { mean: 6, shape: 4 };
  const DELAY = { mean: 7, shape: 3 };
  const generation = gammaMasses(GENERATION, 16);
  const DELAY_DAYS = 22;
  const delay = gammaMasses(DELAY, DELAY_DAYS);

  // Noise that changes slowly from day to day and repeats with the outbreak.
  const walk = (keep) => {
    const steps = daily(normal);
    const z = [];
    let prev = 0;
    for (let t = 0; t < 3 * PERIOD; t++) {
      prev = keep * prev + Math.sqrt(1 - keep * keep) * steps[day(t)];
      z[day(t)] = prev;
    }
    return z;
  };

  const turn = (2 * Math.PI) / PERIOD;
  const rough = walk(0.9);
  const logR = daily((t) =>
    0.2 * Math.sin(turn * t) + 0.6 * Math.sin(2 * turn * t + 1.1) +
    0.1 * Math.sin(3 * turn * t + 2) + 0.02 * rough[t]);
  // Infections, after centring the reproduction number so that they repeat.
  const infected = daily(() => 1);
  for (let pass = 0; pass < 60; pass++) {
    const before = infected[PERIOD - 1];
    for (let t = 0; t < PERIOD; t++) {
      infected[t] = Math.exp(logR[t]) *
        generation.reduce((f, g, k) => f + g * infected[day(t - k - 1)], 0);
    }
    const growth = Math.log(infected[PERIOD - 1] / before) / PERIOD;
    for (let t = 0; t < PERIOD; t++) logR[t] -= growth * GENERATION.mean;
  }
  const top = Math.max(...infected);
  for (let t = 0; t < PERIOD; t++) infected[t] /= top;

  const WEEK = [1.08, 1.07, 1.03, 1.02, 1.04, 0.9, 0.84];
  const counts = daily((t) =>
    delay.reduce((c, w, k) => c + w * infected[day(t - k)], 0) *
    WEEK[t % 7] * Math.exp(0.11 * normal()));
  // Share of a day's cases reported `age` days later.
  const reportedShare = (age) => 1 - Math.exp(-(age + 0.3) / 3);

  // ---- The model ---------------------------------------------------------
  const SAMPLES = 12;
  const AHEAD = 12; // days shown past the last report
  const LEAD = 44; // days run before the first day shown
  const PLAIN = 0.12; // log reproduction number before it varies
  const PLAIN_START = 0.12; // infections at the left edge before then
  const plain = (u) =>
    PLAIN_START * Math.exp((PLAIN / GENERATION.mean) * u);
  // Extremes are drawn in, so that every line stays inside its level.
  const mild = (z) => z.map((v) => 1.35 * Math.tanh(v / 1.35));
  const walks = Array.from({ length: SAMPLES }, () => mild(walk(0.94)));
  // How far each sample's past infections sit from the middle.
  const offsets = Array.from({ length: SAMPLES }, () => mild(walk(0.97)));

  let view = 84; // days shown
  // Strength of each piece, from 0 (absent) to 1 (joined), as a function of
  // days since the left edge.
  let strength = {};

  // One run of the model. `s` picks a sample, or is -1 for the middle.
  // Days count from `from`, the first day shown; `past` is how far that day
  // is before the left edge.
  function run(s, from, past, middle) {
    const n = LEAD + view + 2;
    const R = new Float64Array(n), I = new Float64Array(n);
    const C = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = from + i - LEAD, u = i - LEAD - past;
      const varies = strength.walk(u, 0), below = strength.walk(u, 1);
      const unsure = 0.05 + 0.065 * strength.reporting(u) *
        smooth((u - view + AHEAD + 16) / 26);
      const z = s < 0 ? 0 : walks[s][day(t)] * unsure;
      R[i] = PLAIN + varies * (logR[day(t)] + 1.6 * z - PLAIN);
      const offset = s < 0 ? 1 : Math.exp(0.14 * offsets[s][day(t)]);
      if (i < LEAD - 12) {
        // The past, already settled.
        I[i] = plain(u) ** (1 - below) * infected[day(t)] ** below * offset;
      } else {
        let f = 0;
        for (let k = 0; k < generation.length; k++) {
          f += I[i - k - 1] * generation[k];
        }
        const settle = smooth((u + 12) / 14);
        I[i] = f * Math.exp(
          PLAIN + below * (logR[day(t)] + settle * z - PLAIN),
        );
        // Older reports are complete, so they hold the samples to a steady
        // spread around the middle.
        if (middle) {
          const held = 0.16 * smooth((view - AHEAD - 6 - u) / 12);
          I[i] *= (middle[1][i] * offset / I[i]) ** held;
        }
      }
      if (i >= delay.length) {
        const late = strength.delay(u);
        let c = 0;
        for (let k = 0; k < delay.length; k++) c += I[i - k] * delay[k];
        // The rhythm fades in at the left edge, so the join there is steady.
        const rhythm = strength.week(u) * smooth(u / 6);
        C[i] = (I[i] + late * (c - I[i])) * WEEK[day(t) % 7] ** rhythm;
      }
      R[i] = Math.exp(R[i]);
    }
    return [R, I, C];
  }

  // ---- Drawing -----------------------------------------------------------
  let ink, teal, amber, rule, font;
  const themeColours = () => {
    const css = getComputedStyle(canvas);
    ink = css.color;
    font = css.fontFamily;
    teal = css.getPropertyValue("--epi-primary").trim();
    amber = css.getPropertyValue("--epi-accent").trim();
    rule = css.getPropertyValue("--border-color").trim();
  };

  let width = 0, height = 0, small = false;
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    small = width < 600;
    view = small ? 58 : 84;
    height = small ? 350 : Math.round(Math.min(440, 310 + width * 0.11));
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const stroke = (colour, alpha, lineWidth) => {
    ctx.strokeStyle = colour;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  const dot = (x, y, r) => {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, 2 * Math.PI);
  };
  const label = (text, x, y, alpha = 1) => {
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.65 * alpha;
    ctx.font = `${small ? 11 : 13}px ${font}`;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  };

  // The pieces, from top to bottom, and the level each one feeds.
  const STEPS = [0.1, 0.3, 0.15, 0.5, 0.75, 0.6, 0.85, 0.55, 0.4, 0.6, 0.35,
    0.45, 0.2];
  const COUNTS = [0.62, 0.8, 0.9, 0.86, 0.92, 0.84, 0.66, 0.42, 0.15];
  const PIECES = [
    { key: "walk", name: "Random walk", level: 0 },
    { key: "generation", name: "Generation time", level: 1 },
    { key: "delay", name: "Delay", level: 2 },
    { key: "week", name: "Day of week", level: 2 },
    { key: "reporting", name: "Reporting", level: 2 },
  ];

  // One piece in the box at (x, y), drawn in as `on` goes from 0 to 1.
  function piece(key, x, y, w, h, on) {
    const base = y + h;
    const line = (n, f) => {
      ctx.beginPath();
      for (let i = 0; i <= n * on; i++) ctx.lineTo(x + (w * i) / n, f(i / n));
      stroke(teal, 1, 1.6);
    };
    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.lineTo(x + w * on, base);
    stroke(rule, 1, 1);
    if (key === "walk") {
      line(STEPS.length - 1, (u) =>
        base - h * STEPS[Math.round(u * (STEPS.length - 1))]);
    } else if (key === "generation" || key === "delay") {
      const dist = key === "delay" ? DELAY : GENERATION;
      const peak = gammaShape(dist.mean * (1 - 1 / dist.shape), dist);
      // Both delays share an axis, so their shapes can be compared.
      line(60, (u) =>
        base - (0.95 * h * gammaShape(u * DELAY_DAYS, dist)) / peak);
    } else if (key === "week") {
      ctx.beginPath();
      WEEK.forEach((v, k) => {
        const grow = smooth(on * 2 - k / 7);
        const px = x + 3 + ((w - 6) * k) / 6;
        ctx.moveTo(px, base);
        ctx.lineTo(px, base - grow * h * (2.6 * v - 1.85));
      });
      stroke(teal, 1, 1.6);
    } else {
      ctx.beginPath();
      COUNTS.forEach((v, k) => {
        const grow = smooth(on * 2 - k / COUNTS.length);
        if (grow > 0) dot(x + 2 + ((w - 4) * k) / 8, base - v * h, 1.9 * grow);
      });
      ctx.fillStyle = amber;
      ctx.fill();
    }
  }

  const LINK_STEPS = 40; // segments in the line from a piece to its level
  const LEVELS = [
    { name: "Reproduction number", low: 0.3, high: 2.35 },
    { name: "Infections", low: 0, high: 1.72 },
    { name: "Reported cases", low: 0, high: 1.52 },
  ];

  function draw({ joined, linked, scroll }) {
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = "round";
    const pw = small ? 46 : 84, ph = small ? 20 : 26;
    const x0 = small ? 120 : Math.max(230, width * 0.22);
    const from = Math.floor(scroll), past = scroll - from;
    const x = (i) => x0 + ((i - LEAD - past) / (view - 1)) * (width - x0);
    const space = small ? 22 : 30;
    const tall = (height - 3 * space) / 3;
    const y = (level, v) => {
      const { low, high } = LEVELS[level];
      return (level + 1) * (tall + space) - 4 -
        ((v - low) / (high - low)) * tall;
    };

    const middle = run(-1, from, past);
    const spread = joined.walk;
    const samples = spread > 0
      ? walks.map((_, s) => run(s, from, past, middle))
      : [];

    LEVELS.forEach(({ name }, level) => {
      label(name, x0 + 2, level * (tall + space) + 13);
      const rest = level ? 0 : 1;
      ctx.beginPath();
      ctx.moveTo(x0, y(level, rest));
      ctx.lineTo(width, y(level, rest));
      stroke(rule, 1, 1);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y(level, LEVELS[level].high) - 6, width - x0, tall + 12);
      ctx.clip();
      const line = (v) => {
        ctx.beginPath();
        for (let i = LEAD - 1; i < v.length; i++) {
          ctx.lineTo(x(i), y(level, v[i]));
        }
      };
      for (const sample of samples) {
        line(sample[level]);
        stroke(teal, 0.26 * smooth(spread), 1);
      }
      line(middle[level]);
      stroke(teal, 1 - 0.55 * smooth(spread), 1.6 - 0.4 * spread);

      if (level === 2) {
        const last = scroll + view - AHEAD;
        ctx.beginPath();
        for (let t = from; t <= last; t++) {
          const v = counts[day(t)] * reportedShare(last - t);
          dot(x(LEAD + t - from), y(2, v),
            (small ? 1.4 : 2) * smooth((last - t) * 1.5));
        }
        ctx.fillStyle = amber;
        ctx.fill();
      }
      ctx.restore();
    });

    // Today, the last day with reports.
    const today = x(LEAD + past + view - AHEAD);
    ctx.beginPath();
    ctx.moveTo(today, 20);
    ctx.lineTo(today, height - space / 3);
    ctx.setLineDash([1, 4]);
    stroke(ink, 0.4, 1);
    ctx.setLineDash([]);
    ctx.textAlign = "center";
    label("today", today, 13, 0.8);
    ctx.textAlign = "left";

    // Each piece, and the line that carries it to its level.
    const rowGap = (height - 10) / PIECES.length;
    PIECES.forEach(({ key, name, level }, row) => {
      if (joined[key] <= 0) return;
      const py = row * rowGap + (small ? 20 : 24);
      label(name, 0, py - (small ? 7 : 9), smooth(joined[key]));
      piece(key, 0, py, pw, ph, smooth(joined[key]));
      const a = pw + 10, b = py + ph / 2, bend = (x0 - a) * (small ? 0.8 : 0.5);
      const edge = middle[level];
      const end = y(level, edge[LEAD] + past * (edge[LEAD + 1] - edge[LEAD]));
      const n = LINK_STEPS * smooth(linked[key]);
      if (n <= 0) return;
      ctx.beginPath();
      for (let k = 0; k <= n; k++) {
        const u = k / LINK_STEPS, v = 1 - u;
        ctx.lineTo(
          v ** 3 * a + 3 * v * v * u * (a + bend) +
            3 * v * u * u * (x0 - bend) + u ** 3 * x0,
          v * v * (v + 3 * u) * b + u * u * (u + 3 * v) * end,
        );
      }
      stroke(teal, 0.35, 1);
    });
  }

  // ---- Timing, in seconds ------------------------------------------------
  const FIRST = 1.6, EVERY = 4.4, DRAW = 1.1, LINK = 0.8, SWEEP = 2.8;
  const LEAVE = FIRST + 4 * EVERY + 6, EASE = 2.8;
  const CYCLE = LEAVE + EASE + 1.2;
  const ORDER = ["walk", "delay", "week", "reporting"];

  function stateAt(now) {
    const stay = 1 - smooth((now - LEAVE) / EASE);
    const joined = { generation: 1 }, linked = { generation: 1 };
    strength = {};
    ORDER.forEach((key, i) => {
      const since = now - FIRST - i * EVERY;
      joined[key] = clamp(since / DRAW) * stay;
      linked[key] = clamp((since - DRAW * 0.8) / LINK) * stay;
      const front = (since - DRAW * 0.8 - LINK * 0.8) / SWEEP;
      // The change passes along a level from left to right, and reaches
      // lower levels a little later.
      strength[key] = (u, lower = 0) =>
        smooth((front - 0.3 * lower) * 1.6 - (0.6 * u) / view) * stay;
    });
    return { joined, linked, scroll: (now / CYCLE) * PERIOD };
  }

  let now = 0, last = 0, frame = 0, visible = false;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const render = () => draw(stateAt(still.matches ? LEAVE - 1 : now));
  const tick = (ms) => {
    frame = 0;
    if (!visible || still.matches) return;
    // About 30 frames a second is plenty for something this slow.
    if (ms - last > 30) {
      // The cap covers a hidden tab, which pauses frames without warning.
      now = (now + Math.min(ms - last, 60) / 1000) % CYCLE;
      last = ms;
      render();
    }
    frame = requestAnimationFrame(tick);
  };
  const start = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const refresh = () => {
    themeColours();
    resize();
    render();
  };
  refresh();
  document.fonts?.ready.then(refresh);
  new ResizeObserver(() => {
    if (canvas.clientWidth !== width) refresh();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
  }).observe(canvas);
  still.addEventListener("change", () => {
    render();
    start();
  });

  // Quarto changes the body class when the theme switches, and the theme's
  // stylesheet may load after that.
  new MutationObserver(refresh)
    .observe(document.body, { attributes: true, attributeFilter: ["class"] });
  document.querySelectorAll("link.quarto-color-scheme")
    .forEach((sheet) => sheet.addEventListener("load", refresh));
})();

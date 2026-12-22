// Simple pieces, rich outbreak: the home page animation.
//
// Five small model pieces sit on the left. They join one at a time, and
// each change runs through the outbreak on the right from its first day to
// its last. Everything on the right is one renewal model, rerun every
// frame with the pieces that have joined so far:
//
//   1. generation time: infections grow along one smooth curve
//   2. reproduction number: growth comes and goes, giving waves
//   3. delay: cases follow infections (the faint line) some days later
//   4. reporting: daily counts, incomplete and so uncertain near the end
//   5. places: linked outbreaks, each with its own timing
//
// Then the pieces leave together and it starts again. Shows a still frame
// if motion is reduced, and stops when off screen.
(() => {
  const canvas = document.getElementById("pieces-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  // Seeded random numbers, so the outbreak is the same on every visit.
  let seed = 11;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const normal = () =>
    Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-9))) *
    Math.cos(2 * Math.PI * rand());
  // Noise that changes slowly from day to day.
  const walk = (n, keep) => {
    let prev = normal();
    return Array.from({ length: n }, () => {
      prev = keep * prev + Math.sqrt(1 - keep * keep) * normal();
      return prev;
    });
  };

  const clamp = (v) => Math.max(0, Math.min(1, v));
  const smooth = (v) => {
    const u = clamp(v);
    return u * u * (3 - 2 * u);
  };

  // Gamma-shaped delay over `n` days.
  const gammaShape = (d, mean, shape) =>
    d ** (shape - 1) * Math.exp((-d * shape) / mean);
  const gammaMasses = (mean, shape, n) => {
    const w = Array.from({ length: n }, (_, d) =>
      gammaShape(d + 0.5, mean, shape));
    const total = w.reduce((a, b) => a + b, 0);
    return w.map((v) => v / total);
  };

  // ---- The model ---------------------------------------------------------
  const DAYS = 116;
  const NOW = 98; // last day with any reports
  const PLACES = 7;
  const SAMPLES = 7;
  const MIDDLE = (PLACES - 1) / 2;
  const GENERATION = { mean: 6, shape: 4, n: 18 };
  const DELAY = { mean: 8, shape: 2.5, n: 28 };
  const generation = gammaMasses(...Object.values(GENERATION));
  const delay = gammaMasses(...Object.values(DELAY));

  const places = Array.from({ length: PLACES }, (_, p) => ({
    // Outbreaks start later further from the middle place.
    lag: Math.abs(p - MIDDLE) * 4 + 3 * rand(),
    phase: (p - MIDDLE) * 0.8 + 0.8 * normal(),
    phase2: 2 * Math.PI * rand(),
    size: 0.8 + 0.5 * rand(),
    noise: Array.from({ length: DAYS }, normal),
    walks: Array.from({ length: SAMPLES }, () => walk(DAYS, 0.93)),
  }));
  places[MIDDLE].lag = places[MIDDLE].phase = places[MIDDLE].phase2 = 0;

  // Each piece's strength on each day, from 0 (absent) to 1 (joined).
  const strength = Array.from({ length: 5 }, () => new Float64Array(DAYS));

  // log reproduction number for place `p` on day `t`. `drift` moves the
  // waves along slowly, so a finished model is never quite still.
  const logR = (p, t, varies, apart, drift) => {
    const q = places[p];
    const s = t + drift - apart * q.lag;
    const wave = 0.8 * Math.sin((2 * Math.PI * s) / 43 - apart * q.phase) +
      0.42 * Math.sin((2 * Math.PI * s) / 27 + 0.6 + apart * q.phase2);
    const start = 1.45 * Math.exp(-(((t - apart * q.lag) / 15) ** 2));
    return (1 - varies) * 0.21 +
      varies * ((1 + apart * (q.size - 1)) * wave + start);
  };

  const makeSeries = () => Array.from({ length: PLACES }, () =>
    new Float64Array(DAYS));
  const infections = Array.from({ length: SAMPLES + 1 }, makeSeries);
  const cases = Array.from({ length: SAMPLES + 1 }, makeSeries);
  const peak = new Float64Array(PLACES);

  // Noise for place `p`, shared by every place until they come apart.
  const own = (p, t, noise) => {
    const shared = noise(places[MIDDLE]);
    return shared + strength[4][t] * (noise(places[p]) - shared);
  };

  // Run the model. Series 0 is the outbreak itself; the others are samples
  // that agree with the reports and spread out where reports are missing.
  function run(drift) {
    const [, varies, delayed, reported, apart] = strength;
    const force = new Float64Array(PLACES);
    for (let s = 0; s <= SAMPLES; s++) {
      const I = infections[s], C = cases[s];
      for (let t = 0; t < DAYS; t++) {
        const unsure = reported[t] *
          (0.026 + 0.12 * smooth((t - NOW + 18) / 30));
        for (let p = 0; p < PLACES; p++) {
          let f = 0;
          for (let k = 0; k < generation.length; k++) {
            // Slow growth before the first day shown.
            const past = t - k - 1;
            f += generation[k] *
              (past < 0 ? 0.1 * Math.exp(0.036 * past) : I[p][past]);
          }
          force[p] = f;
        }
        for (let p = 0; p < PLACES; p++) {
          const near = ((force[p - 1] ?? force[p]) +
            (force[p + 1] ?? force[p])) / 2;
          const f = 0.95 * force[p] + 0.05 * near;
          const z = s ? own(p, t, (q) => q.walks[s - 1][t]) : 0;
          I[p][t] = f *
            Math.exp(logR(p, t, varies[t], apart[t], drift) + unsure * z);
          let c = 0;
          for (let k = 0; k < delay.length && k <= t; k++) {
            c += I[p][t - k] * delay[k];
          }
          C[p][t] = I[p][t] + delayed[t] * (c - I[p][t]);
        }
      }
    }
    // Scale each place by a smooth maximum, so the scale never jumps.
    for (let p = 0; p < PLACES; p++) {
      let total = 0;
      for (let t = 0; t < DAYS; t++) total += cases[0][p][t] ** 8;
      peak[p] = total ** (1 / 8) || 1;
    }
  }

  // Share of a day's cases reported so far, with fewer at weekends.
  const reportedShare = (t) =>
    (1 - Math.exp(-(NOW - t + 0.6) / 3.5)) * (t % 7 < 2 ? 0.86 : 1.03);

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
    height = small ? 330 : Math.round(Math.min(430, 300 + width * 0.11));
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

  // Draw y = f(u) for u from 0 to `upto`, across a box of width w.
  const curve = (x0, w, upto, f) => {
    ctx.beginPath();
    for (let i = 0; i <= 60 * upto; i++) {
      ctx.lineTo(x0 + (w * i) / 60, f(i / 60));
    }
  };

  const NODES = [
    [0.04, 0.62], [0.32, 0.12], [0.45, 0.85], [0.72, 0.3], [0.98, 0.78],
  ];
  const LINKS = [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4]];
  const COUNTS = [0.42, 0.6, 0.74, 0.86, 0.93, 0.88, 0.72, 0.46, 0.18];

  // One piece in the box at (x, y), drawn in as `on` goes from 0 to 1.
  function piece(i, x, y, w, h, on, drift) {
    const base = y + h;
    if (i < 4) {
      const mid = i === 1 ? y + h / 2 : base;
      ctx.beginPath();
      ctx.moveTo(x, mid);
      ctx.lineTo(x + w * on, mid);
      stroke(rule, 1, 1);
    }
    if (i === 0 || i === 2) {
      const { mean, shape } = i ? DELAY : GENERATION;
      const top = gammaShape((mean * (shape - 1)) / shape, mean, shape);
      curve(x, w, on, (u) =>
        base - (h * 0.95 * gammaShape(u * 24, mean, shape)) / top);
      stroke(teal, 1, 1.6);
    } else if (i === 1) {
      curve(x, w, on, (u) =>
        y + h / 2 - (h / 2.4) * logR(MIDDLE, 30 + u * 70, 1, 0, drift));
      stroke(teal, 1, 1.6);
    } else if (i === 3) {
      ctx.beginPath();
      COUNTS.forEach((v, k) => {
        const grow = smooth(on * 2 - k / COUNTS.length);
        if (grow > 0) dot(x + 2 + ((w - 4) * k) / 8, base - v * h, 1.9 * grow);
      });
      ctx.fillStyle = amber;
      ctx.fill();
    } else {
      const at = ([u, v]) => [x + 2 + u * (w - 5), y + v * h];
      ctx.beginPath();
      LINKS.forEach(([a, b], k) => {
        const grow = smooth(on * 2 - k / LINKS.length);
        const [ax, ay] = at(NODES[a]), [bx, by] = at(NODES[b]);
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + (bx - ax) * grow, ay + (by - ay) * grow);
      });
      stroke(teal, 0.45, 1);
      ctx.beginPath();
      NODES.forEach((n, k) => {
        const grow = smooth(on * 2 - k / NODES.length);
        if (grow > 0) dot(...at(n), 2.6 * grow);
      });
      ctx.fillStyle = teal;
      ctx.fill();
    }
  }

  // `joined[i]` is how far piece i is drawn in, `linked[i]` how far its
  // line has reached towards the outbreak.
  function draw({ joined, linked, drift }) {
    run(drift);
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = "round";
    const names = ["Generation time", small ? "Rt" : "Reproduction number",
      "Delay", "Reporting", "Places"];
    const pw = small ? 46 : 84, ph = small ? 22 : 28;
    const text = small ? 11 : 13;
    const rowGap = (height - 14) / 5;
    const joinX = small ? 104 : Math.max(230, width * 0.23);
    const joinY = height * 0.59;

    for (let i = 0; i < 5; i++) {
      if (joined[i] <= 0) continue;
      const y = 6 + i * rowGap + text + 8;
      ctx.fillStyle = ink;
      ctx.globalAlpha = 0.65 * smooth(joined[i]);
      ctx.font = `${text}px ${font}`;
      ctx.fillText(names[i], 0, y - 9);
      ctx.globalAlpha = 1;
      piece(i, 0, y, pw, ph, smooth(joined[i]), drift);
      // The line from the piece into the outbreak.
      if (linked[i] > 0) {
        const x0 = pw + 10, y0 = y + ph / 2, bend = (joinX - x0) * 0.55;
        const n = 40 * smooth(linked[i]);
        ctx.beginPath();
        for (let k = 0; k <= n; k++) {
          const u = k / 40, v = 1 - u;
          ctx.lineTo(
            v ** 3 * x0 + 3 * v * v * u * (x0 + bend) +
              3 * v * u * u * (joinX - bend) + u ** 3 * joinX,
            v * v * (v + 3 * u) * y0 + u * u * (u + 3 * v) * joinY,
          );
        }
        stroke(teal, 0.3, 1);
      }
    }

    // The outbreak.
    const x = (t) => joinX + (t / (DAYS - 1)) * (width - joinX);
    const apart = strength[4];
    const gap = (height * 0.67) / PLACES;
    const tall = height * 0.5, short = gap * 2.2;
    const y = (p, t, v) => joinY +
      apart[t] * (p - MIDDLE) * gap * smooth(t / 26) -
      (tall + apart[t] * (short - tall)) * (v / peak[p]) * smooth((t + 1) / 9);
    const line = (p, v, from = 0) => {
      ctx.beginPath();
      for (let t = from; t < DAYS; t++) ctx.lineTo(x(t), y(p, t, v[t]));
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(joinX - 2, 0, width - joinX + 2, height);
    ctx.clip();
    for (let p = 0; p < PLACES; p++) {
      // Until places join, every place is the same, so draw only one.
      const show = p === MIDDLE ? 1 : smooth(apart[0] * 1.5);
      if (show <= 0) continue;
      if (joined[2] > 0 && apart[0] < 1 && p === MIDDLE) {
        line(p, infections[0][p]);
        stroke(ink, 0.25 * smooth(linked[2] * 2) * (1 - apart[0]), 1);
      }
      if (joined[3] > 0) {
        for (let s = 1; s <= SAMPLES; s++) {
          line(p, cases[s][p]);
          stroke(teal, 0.28 * show, 1);
        }
      }
      line(p, cases[0][p]);
      const faded = strength[3][0];
      stroke(teal, (1 - 0.6 * faded) * show, 1.6 - 0.5 * faded);
      if (joined[3] > 0) {
        ctx.beginPath();
        for (let t = 1; t <= NOW; t += small ? 3 : 1) {
          const v = cases[0][p][t] * reportedShare(t) *
            (1 + 0.06 * own(p, t, (q) => q.noise[t]));
          const r = (small ? 0.9 : 1.6 - 0.35 * apart[t]) *
            strength[3][t] * smooth(t / 30);
          if (r > 0.05) dot(x(t), y(p, t, v), r);
        }
        ctx.fillStyle = amber;
        ctx.globalAlpha = show;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  // ---- Timing, in seconds ------------------------------------------------
  const FIRST = -1.6, EVERY = 3.9, DRAW = 1.1, LINK = 0.8, SWEEP = 2.2;
  const LEAVE = FIRST + 5 * EVERY + 8, EASE = 2.6;
  const CYCLE = LEAVE + EASE + 0.6;

  // Set every piece's strength at time `now` and say how much of it shows.
  function stateAt(now) {
    const stay = 1 - smooth((now - LEAVE) / EASE);
    const joined = [], linked = [];
    for (let i = 0; i < 5; i++) {
      const since = now - FIRST - i * EVERY;
      const keep = i ? stay : 1;
      joined.push(i ? clamp(since / DRAW) * keep : 1);
      linked.push(i ? clamp((since - DRAW * 0.8) / LINK) * keep : 1);
      const front = (since - DRAW * 0.8 - LINK * 0.8) / SWEEP;
      for (let t = 0; t < DAYS; t++) {
        // The change passes along the outbreak from left to right.
        strength[i][t] = i
          ? smooth(front * 1.6 - (0.6 * t) / DAYS) * keep
          : 1;
      }
    }
    return { joined, linked, drift: now * 0.9 };
  }

  let now = 0, last = 0, frame = 0, visible = false;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const render = () => draw(stateAt(still.matches ? LEAVE - 1 : now));
  const tick = (ms) => {
    frame = 0;
    if (!visible || still.matches) return;
    // About 30 frames a second is plenty for something this slow.
    if (ms - last > 30) {
      now = (now + Math.min(ms - last, 60) / 1000) % CYCLE;
      last = ms;
      render();
    }
    frame = requestAnimationFrame(tick);
  };
  const start = () => {
    if (!frame) frame = requestAnimationFrame(tick);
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

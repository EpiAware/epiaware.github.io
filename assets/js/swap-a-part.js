// "Swap a part": a quiet animation for the home page.
//
// A simulated outbreak runs forward a day at a time. Points are cases
// reported so far; recent days are incomplete because reports arrive with
// a delay. Thin lines are sampled nowcast and forecast trajectories, and
// the reproduction numbers they imply. Each pass uses the same data with
// one part of the model swapped, named in the caption below the plot.
// Shows a still frame if motion is reduced.
(() => {
  const canvas = document.getElementById("swap-a-part-canvas");
  const caption = document.getElementById("swap-a-part-parts");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  let ink, past, future, grid;
  const themeColours = () => {
    const css = getComputedStyle(canvas);
    [ink, past, future, grid] = ["ink", "past", "future", "grid"]
      .map((name) => css.getPropertyValue(`--sap-${name}`).trim());
  };

  // Seeded random numbers, so the outbreak is the same on every visit.
  let seed = 11;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const normal = () => {
    const u = Math.max(rand(), 1e-9);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  };

  // Daily masses of a gamma-shaped delay with the given mean, over lags
  // from `from` to `to`.
  const gammaMasses = (mean, shape, from, to) => {
    const scale = mean / shape;
    const w = [];
    for (let d = from; d <= to; d++) {
      const x = Math.max(d, 0.5);
      w.push(x ** (shape - 1) * Math.exp(-x / scale));
    }
    const total = w.reduce((a, b) => a + b, 0);
    return w.map((v) => v / total);
  };
  const cumulative = (p) => {
    let c = 0;
    return p.map((v) => (c += v));
  };

  // The outbreak: a renewal process with two waves, cases at onset an
  // incubation period later, and a reporting delay.
  const days = 100;
  const trueGi = gammaMasses(5, 4, 1, 14);
  const rt = (t) => 0.82 + 0.7 * Math.exp(-(((t - 10) / 18) ** 2)) +
    0.48 * Math.exp(-(((t - 62) / 11) ** 2));
  const inf = [];
  for (let t = 0; t < days; t++) {
    let force = 0;
    for (let k = 0; k < trueGi.length; k++) {
      force += (inf[t - k - 1] ?? 3) * trueGi[k];
    }
    inf.push(rt(t) * force);
  }
  const incubation = gammaMasses(5, 5, 0, 14);
  const onsets = inf.map((_, t) =>
    incubation.reduce((s, w, d) => s + w * (inf[t - d] ?? 3), 0)
  );
  const cases = onsets.map((m) =>
    Math.max(0, Math.round(m * Math.exp(0.08 * normal())))
  );
  const reportDelay = cumulative(gammaMasses(4, 2, 0, 20));
  const reportedBy = (t, today) =>
    t > today ? 0 : cases[t] * reportDelay[Math.min(today - t, 20)];

  // The parts. Each pass flips one of them, in turn.
  const PARTS = [
    {
      name: "generation time",
      options: [
        { label: "Gamma generation time", gi: gammaMasses(5, 4, 1, 14) },
        { label: "LogNormal generation time", gi: gammaMasses(6, 2.5, 1, 14) },
      ],
    },
    {
      name: "delay",
      options: [
        {
          label: "convolved incubation and reporting delay",
          complete: reportDelay,
        },
        {
          label: "single reporting delay",
          complete: cumulative(gammaMasses(3, 2, 0, 20)),
        },
      ],
    },
    {
      name: "observation",
      options: [
        { label: "negative binomial cases", spread: 0.18 },
        { label: "Poisson cases", spread: 0.07 },
      ],
    },
  ];
  const choice = PARTS.map(() => 0);
  let swapped = -1;

  // Smooth noise for each sampled trajectory, fixed per day so the lines
  // do not flicker between frames.
  const nsamples = 20;
  const walk = Array.from({ length: nsamples }, () => {
    let prev = normal();
    return Array.from({ length: days + 20 }, () => {
      prev = 0.85 * prev + 0.53 * normal();
      return prev;
    });
  });

  const CASE_MAX = Math.max(...cases) * 1.3;
  const horizon = 14;
  const start = 24;
  const end = days - horizon - 1;
  let today = start;

  // Sampled trajectories of cases and Rt at `today` under the current
  // composition.
  function sample() {
    const gi = PARTS[0].options[choice[0]].gi;
    const complete = PARTS[1].options[choice[1]].complete;
    const spread = PARTS[2].options[choice[2]].spread;
    const from = 0;
    return walk.map((z) => {
      const est = [];
      for (let t = 0; t <= today; t++) {
        const c = complete[Math.min(today - t, 20)];
        const nowcast = reportedBy(t, today) / Math.max(c, 0.06);
        est.push(nowcast * Math.exp((spread + 0.25 * (1 - c)) * z[t] * 0.6));
      }
      const force = (series, t) =>
        gi.reduce((s, w, k) => s + w * (series[t - k - 1] ?? series[0]), 0);
      const r = [];
      for (let t = 0; t <= today; t++) {
        let num = 0;
        let den = 0;
        for (let j = Math.max(0, t - 6); j <= t; j++) {
          num += est[j];
          den += force(est, j);
        }
        r.push(den > 0 ? num / den : 1);
      }
      const rNow = r[today] * Math.exp(0.04 * z[today]);
      for (let h = 1; h <= horizon; h++) {
        const t = today + h;
        const rh = rNow * Math.exp(0.02 * h * z[t] * 0.3);
        est.push(rh * force(est, t) * Math.exp(spread * z[t] * 0.5));
        r.push(rh);
      }
      return { est: est.slice(from), r: r.slice(from), from };
    });
  }

  // ---- Drawing ----------------------------------------------------------
  let width = 0;
  let height = 0;
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = Math.round(width * (width < 480 ? 0.85 : 0.62));
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const label = (text, x, y, align = "left") => {
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.7;
    ctx.font = "12px system-ui, -apple-system, sans-serif";
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  };

  function draw() {
    const pad = { l: 6, r: 6, t: 20, gap: 26, b: 6 };
    const top = pad.t;
    const casesH = (height - pad.t - pad.gap - pad.b) * 0.68;
    const rTop = top + casesH + pad.gap;
    const rH = height - rTop - pad.b;
    const x0 = 0;
    const x1 = days - 1;
    const x = (t) => pad.l + ((t - x0 + 0.5) / (x1 - x0 + 1)) *
      (width - pad.l - pad.r);
    const samples = sample();

    // A fixed scale; the widest forecasts run off the top.
    const yMax = CASE_MAX;
    const y = (v) => top + casesH - Math.min(v / yMax, 1.05) * casesH;
    const rMax = 2.2;
    const ry = (v) => rTop + rH - Math.min(Math.max(v, 0) / rMax, 1) * rH;

    themeColours();
    ctx.clearRect(0, 0, width, height);

    // The line at Rt = 1.
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, ry(1));
    ctx.lineTo(width - pad.r, ry(1));
    ctx.stroke();

    const lines = (key, yf, split, first = 0) => {
      ctx.lineWidth = 1.2;
      for (const s of samples) {
        const vals = s[key];
        for (const [colour, a, b] of [
          [past, first, split - s.from],
          [future, split - s.from, vals.length - 1],
        ]) {
          ctx.strokeStyle = colour;
          ctx.globalAlpha = 0.28;
          ctx.beginPath();
          for (let i = a; i <= b; i++) {
            const px = x(s.from + i);
            const py = yf(vals[i]);
            if (i === a) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top - 4, width, casesH + 4);
    ctx.clip();
    lines("est", y, today);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, rTop, width, rH);
    ctx.clip();
    lines("r", ry, today, 7);
    ctx.restore();

    // Cases reported so far.
    ctx.fillStyle = ink;
    for (let t = x0; t <= today; t++) {
      ctx.beginPath();
      ctx.arc(x(t), y(reportedBy(t, today)), 2, 0, 2 * Math.PI);
      ctx.fill();
    }

    // Today.
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x(today + 0.5), top - 6);
    ctx.lineTo(x(today + 0.5), height - pad.b);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    label("Cases", pad.l, 13);
    label("today", x(today + 0.5) + 4, 13);
    label("Rt", pad.l, rTop - 8);
    label("1", width - pad.r, ry(1) - 4, "right");
  }

  function describe() {
    if (!caption) return;
    caption.replaceChildren(
      ...PARTS.map((part, i) => {
        const span = document.createElement("span");
        span.className = "sap-part" + (i === swapped ? " is-swapped" : "");
        span.textContent = part.options[choice[i]].label;
        return span;
      }),
    );
  }

  // ---- Running ----------------------------------------------------------
  const reduceMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  let timer = 0;
  let visible = true;
  let paused = false;

  function step() {
    if (today < end) {
      today++;
      draw();
      timer = setTimeout(tick, 110);
      return;
    }
    // Hold the last day, then swap the next part and start again.
    timer = setTimeout(() => {
      swapped = (swapped + 1) % PARTS.length;
      choice[swapped] = 1 - choice[swapped];
      today = start;
      describe();
      draw();
      timer = setTimeout(tick, 600);
    }, 2200);
  }
  function tick() {
    if (visible && !paused && !document.hidden) step();
    else timer = setTimeout(tick, 300);
  }

  themeColours();
  resize();
  describe();
  if (reduceMotion) {
    today = end;
    draw();
  } else {
    draw();
    timer = setTimeout(tick, 600);
    new IntersectionObserver(([e]) => (visible = e.isIntersecting))
      .observe(canvas);
    const toggle = () => (paused = !paused);
    canvas.addEventListener("click", toggle);
    canvas.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        toggle();
      }
    });
  }
  window.addEventListener("resize", () => {
    resize();
    draw();
  });
  // Redraw in the new colours when the colour scheme changes.
  new MutationObserver(draw)
    .observe(document.body, { attributes: true, attributeFilter: ["class"] });
  void timer;
})();

/* ============================================================
 * CortexLab — app.js
 * Router, views, session orchestration, charts, science page.
 * ============================================================ */
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };

  let mode = "balanced";
  const ASSESS_TASKS = ["choice_rt", "gonogo_assess"];

  /* ================= boot ================= */
  async function boot() {
    Store.onStatus = (err) => {
      const dot = $("#dbDot"), txt = $("#dbText");
      if (!err) { dot.classList.add("ok"); txt.textContent = "SQLite: local, offline"; }
      else { dot.classList.add("err"); txt.textContent = "DB error — in-memory only"; }
    };
    await Store.init();

    mode = Store.getMeta("mode", "balanced");
    syncModeButtons();

    $("#nav").addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-item");
      if (btn) showView(btn.dataset.view);
    });
    $("#modeButtons").addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      mode = btn.dataset.mode;
      Store.setMeta("mode", mode);
      syncModeButtons();
      renderToday();
    });
    $("#stageQuit").addEventListener("click", () => Stage.hide());
    // fullscreen training: removes browser UI and page distractions
    $("#stageFull").addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    });

    // redraw progress charts when the window is resized
    let resizeT = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeT);
      resizeT = setTimeout(() => {
        if (!$("#view-progress").classList.contains("hidden")) renderProgress();
      }, 200);
    });

    showView("today");
  }

  function syncModeButtons() {
    document.querySelectorAll("#modeButtons button").forEach((b) =>
      b.classList.toggle("active", b.dataset.mode === mode));
  }

  function showView(name) {
    document.querySelectorAll(".nav-item").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === name));
    document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
    $("#view-" + name).classList.remove("hidden");
    const renderers = { today: renderToday, tasks: renderTasks, progress: renderProgress,
      science: renderScience, settings: renderSettings };
    renderers[name] && renderers[name]();
  }

  /* ================= Today ================= */
  function renderToday() {
    const v = $("#view-today");
    v.innerHTML = "";
    const rec = Engine.recommend(mode);

    v.appendChild(el("h2", "view-title", "Today's Protocol"));
    v.appendChild(el("div", "view-sub",
      new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })));

    const hero = el("div", "card hero");
    const isAssess = rec.type === "assessment";
    hero.appendChild(el("div", "task-head",
      `<h3>${isAssess ? "Baseline / Scheduled Re-Assessment" : "Recommended Training Session"}</h3>
       <span class="badge ${isAssess ? "assess" : "dim"}">${isAssess ? "Assessment" : "3 blocks ≈ 30 min"}</span>`));
    hero.appendChild(el("p", "why-note", rec.rationale));

    const plan = el("div", "hero-plan");
    rec.plan.forEach((p, i) => {
      const t = TaskRegistry.get(p.taskId);
      const item = el("div", "plan-item " + (t.domain === "focus" ? "focus" : ""));
      item.innerHTML =
        `<div class="num">${i + 1}</div>
         <div class="pi-body">
           <div class="pi-name">${t.name}</div>
           <div class="pi-why">${p.reason}</div>
         </div>
         <div class="pi-dur">~${p.estMin} min</div>`;
      plan.appendChild(item);
    });
    hero.appendChild(plan);

    const actions = el("div");
    const startBtn = el("button", "btn", isAssess ? "Begin Assessment" : "Begin Session");
    startBtn.onclick = () => runPlan(rec);
    actions.appendChild(startBtn);
    hero.appendChild(actions);
    v.appendChild(hero);

    // adherence strip
    const ad = Engine.adherence();
    const strip = el("div", "stat-row");
    strip.innerHTML =
      stat("Total training", ad.sessions + " sessions", `${ad.totalMin} min cumulative`) +
      stat("Current streak", ad.streak + (ad.streak === 1 ? " day" : " days"),
        "daily consistency drives dose") +
      stat("Program week", Math.max(1, Math.ceil(ad.totalMin / 150)), "target: ≥ 4 weeks · ≥ 15 h total (Lampit 2014)");
    v.appendChild(strip);

    // recent note
    const recent = Store.allSessions(5);
    if (recent.length) {
      const c = el("div", "card");
      c.innerHTML = `<h3>Recent activity</h3>`;
      c.appendChild(sessionTable(recent, 5));
      v.appendChild(c);
    }
  }

  function stat(k, v, d) {
    return `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
  }

  /* ================= session runner ================= */
  async function runPlan(rec) {
    Stage.show(rec.type === "assessment" ? "Baseline Assessment" : "Training Session");
    const results = [];
    const t0 = performance.now();

    for (let i = 0; i < rec.plan.length; i++) {
      const p = rec.plan[i];
      const task = TaskRegistry.get(p.taskId);
      Stage.step(`Block ${i + 1} of ${rec.plan.length} — ${task.name}`);
      Stage.clear();

      let runOpts = { mode: p.kind === "assess" ? "assess" : "train" };
      if (p.kind === "train" && task.usesDifficulty) {
        runOpts.difficulty = Engine.taskDifficulty(task.id, task.defaultDifficulty);
      }
      let res;
      try {
        res = await task.run(document.getElementById("stageBody"), runOpts);
      } catch (err) {
        console.error("[task]", err);
        Stage.msg({ title: "Task error", body: String(err), cta: "Continue" });
        continue;
      }
      // user pressed Quit mid-task: abort remaining plan
      if (document.getElementById("stage").classList.contains("hidden")) return;

      const blockSec = Math.round((performance.now() - t0) / 1000 / (i + 1));
      if (p.kind === "assess") {
        results.push({ taskId: task.id, metrics: res.metrics });
        Store.addSession({ kind: "assess", task: task.id, domain: task.domain,
          metrics: res.metrics, difficulty: res.difficulty, duration_s: blockSec,
          trials: res.trials });
      } else {
        Store.addSession({ kind: "train", task: task.id, domain: task.domain,
          metrics: res.metrics, difficulty: res.difficulty, duration_s: blockSec,
          trials: res.trials });
        if (task.usesDifficulty && res.difficulty != null) {
          Engine.saveTaskDifficulty(task.id, res.difficulty);
        }
        // capture first-session anchor for trainable tasks (MOT, UFOV, …)
        Engine.ensureTaskBaseline(task.id, res.metrics);
      }

      // per-block summary
      if (i < rec.plan.length - 1) {
        await Stage.msg({
          title: `Block ${i + 1} complete`,
          body: `${task.name}: ${summarize(task, res)}<br><br>Next up: <b>${TaskRegistry.get(rec.plan[i + 1].taskId).name}</b>`,
          cta: "Continue",
        });
      }
    }

    if (rec.type === "assessment" && results.length === 3) {
      const map = {};
      results.forEach((r) => (map[r.taskId] = r.metrics));
      Engine.saveBaseline(map);
      Stage.hide();
      showBaselineModal(map);
    } else {
      await Stage.msg({
        title: "Session complete",
        body: "All blocks saved to SQLite. Results are integrated into your next recommendation.",
        cta: "Finish",
      });
      Stage.hide();
    }
    showView("today");
  }

  function summarize(task, res) {
    const m = res.metrics;
    const bits = [];
    if (m.medianRT != null) bits.push(`median RT <b>${m.medianRT} ms</b>`);
    if (m.speedScore != null) bits.push(`speed score <b>${m.speedScore}</b>`);
    if (m.finalSpeed != null) bits.push(`tracking threshold <b>${m.finalSpeed}</b>`);
    if (m.finalSetSize != null) bits.push(`final set size <b>${m.finalSetSize}</b>`);
    if (m.commissionRate != null) bits.push(`commission errors <b>${Math.round(m.commissionRate * 100)}%</b>`);
    if (m.nLevel != null) bits.push(`reached <b>${m.nLevel}-back</b>`);
    if (m.lapses != null) bits.push(`lapses <b>${m.lapses}</b>`);
    if (res.difficulty != null && !bits.length) bits.push(`threshold <b>${res.difficulty}</b>`);
    return bits.join(" · ") || "saved";
  }

  function showBaselineModal(map) {
    const card = $("#modalCard");
    const fmt = (v, u) => (v == null ? "—" : v + (u || ""));
    card.innerHTML = `
      <h2>Baseline recorded</h2>
      <p>This anchors all your progress indices. Re-assessment is scheduled automatically every 7 days or 10 sessions (ACTIVE-style booster).</p>
      <table>
        <tr><td>PVT median RT</td><td class="num">${fmt(map.pvt && map.pvt.medianRT, " ms")}</td></tr>
        <tr><td>PVT lapses</td><td class="num">${fmt(map.pvt && map.pvt.lapses)}</td></tr>
        <tr><td>Choice RT median</td><td class="num">${fmt(map.choice_rt && map.choice_rt.medianRT, " ms")}</td></tr>
        <tr><td>Choice RT accuracy</td><td class="num">${fmt(map.choice_rt && Math.round(map.choice_rt.accuracy * 100), "%")}</td></tr>
        <tr><td>Go/No-Go median RT</td><td class="num">${fmt(map.gonogo_assess && map.gonogo_assess.medianRT, " ms")}</td></tr>
        <tr><td>Commission errors</td><td class="num">${fmt(map.gonogo_assess && Math.round(map.gonogo_assess.commissionRate * 100), "%")}</td></tr>
      </table>
      <div class="row"><button class="btn" id="modalOk">Start training</button></div>`;
    $("#modal").classList.remove("hidden");
    $("#modalOk").onclick = () => { $("#modal").classList.add("hidden"); showView("today"); };
  }

  /* ================= Tasks view ================= */
  function renderTasks() {
    const v = $("#view-tasks");
    v.innerHTML = "";
    v.appendChild(el("h2", "view-title", "Training Tasks"));
    v.appendChild(el("div", "view-sub",
      "Every task implements a clinically documented paradigm. Difficulty adapts via psychophysical staircase; thresholds are stored per session."));

    const grid = el("div", "grid2");
    for (const t of TaskRegistry.list()) {
      if (ASSESS_TASKS.includes(t.id)) continue;
      const hist = Store.sessionsFor(t.id, 20).filter((x) => x.kind === "train");
      const best = hist.map((h) => h.difficulty).filter((x) => x != null);
      const last = hist[0];

      const card = el("div", "card task-card");
      card.innerHTML =
        `<div class="task-head">
           <h3>${t.name}</h3>
           <span class="badge ${t.domain}">${t.domain}</span>
         </div>
         <div class="task-src">${t.source}</div>
         <div class="desc">
           ${best.length ? `Personal best threshold: <b>${fmtMetric(t.id, Math.max(...best))}</b>` : "Not trained yet"}
           ${last ? ` · Last: ${new Date(last.ts).toLocaleDateString()} (${summarize(t, { metrics: last.metrics, difficulty: last.difficulty })})` : ""}
         </div>`;

      const actions = el("div", "task-actions");
      const b = el("button", "btn small", "Practice now");
      b.onclick = () => runPlan({
        type: "training",
        plan: [{ taskId: t.id, kind: "train", estMin: 10, reason: "On-demand practice" }],
        rationale: "On-demand single-task practice.",
      });
      actions.appendChild(b);
      card.appendChild(actions);
      grid.appendChild(card);
    }
    v.appendChild(grid);
  }

  function fmtMetric(taskId, d) {
    if (taskId === "mot") return "speed " + d;
    if (taskId === "ufov") return "speed " + d;
    if (taskId === "nback") return d + "-back";
    if (taskId === "periphery") return d + " distractors";
    if (taskId === "gonogo") return d + "/s rate";
    return String(d);
  }

  /* ================= Progress ================= */
  function renderProgress() {
    const v = $("#view-progress");
    v.innerHTML = "";
    v.appendChild(el("h2", "view-title", "Progress"));
    v.appendChild(el("div", "view-sub",
      "One composite index per training emphasis (Reaction / Focus). 100 = your first baseline; above 100 means improvement. Indices update only from training in the last 7 days."));
    const idx = Engine.indices();
    const ad = Engine.adherence();
    const tod = Engine.timeOfDay();

    if (idx.baselineMissing) {
      v.appendChild(el("div", "card",
        `<h3>No baseline yet</h3><div class="desc">Complete today's assessment to unlock progress tracking.</div>`));
    } else {
      const row = el("div", "stat-row");
      row.innerHTML =
        indexStat("Reaction Index", idx.reaction, "100 = baseline · PVT · choice RT · speed · periphery") +
        indexStat("Focus Index", idx.focus, "100 = baseline · MOT · inhibition · n-back · lapses · sign slips (focus mode)") +
        stat("Sessions", ad.sessions, ad.totalMin + " min total") +
        stat("Streak", ad.streak + " d", "consecutive training days");
      v.appendChild(row);
    }

    // circadian consistency: RT measures are time-of-day sensitive
    if (tod.hour != null) {
      const hh = String(Math.floor(tod.hour)).padStart(2, "0");
      const mm = String(Math.round((tod.hour % 1) * 60)).padStart(2, "0");
      const warn = tod.consistency < 60
        ? " · train at a consistent time — PVT is circadian-sensitive" : "";
      v.appendChild(el("div", "card",
        `<h3>When you train</h3><div class="desc">Typical time <b>${hh}:${mm}</b> ` +
        `(consistency ${tod.consistency}% over ${tod.n} sessions${warn})</div>`));
    }

    // training trajectory: weekly dose for the last 8 weeks
    const doseCard = el("div", "card");
    doseCard.innerHTML = `<h3>Training trajectory</h3>
      <div class="desc">Minutes trained per week (last 8 weeks) — consistency first, intensity second.</div>`;
    const doseWrap = el("div", "canvas-wrap");
    const doseCv = document.createElement("canvas");
    doseCv.height = 120;
    doseWrap.appendChild(doseCv);
    doseCard.appendChild(doseWrap);
    v.appendChild(doseCard);
    drawWeeklyDose(doseCv);

    // per-task charts with regression trend
    const chartCard = el("div", "card");
    chartCard.innerHTML = `<h3>Task performance over time</h3>
      <div class="desc">Solid line: each session. Dashed orange: linear trend. Dashed teal: your starting level. The badge shows the per-week change (▲ improving / ▼ declining).</div>`;
    const trainTasks = TaskRegistry.list().filter((t) => !ASSESS_TASKS.includes(t.id));
    for (const t of trainTasks) {
      const hist = Store.sessionsFor(t.id, 30).filter((x) => x.kind === "train").reverse();
      if (!hist.length) continue;
      const wrap = el("div", "canvas-wrap");
      const cv = document.createElement("canvas");
      cv.height = 150;
      wrap.appendChild(cv);
      const tr = trendInfo(hist, t.id);
      const label = el("div", "legend",
        `<span><span class="sw" style="background:#4f8cff"></span>${t.name} — ${chartMetric(t.id)}</span>` +
        (tr ? `<span class="trend trend-${tr.good ? "good" : "bad"}">${tr.good ? "▲" : "▼"} ${tr.perWeek.toFixed(2)}/wk</span>` : ""));
      chartCard.appendChild(wrap);
      chartCard.appendChild(label);
      drawChart(cv, hist, t.id);
    }
    v.appendChild(chartCard);

    // log
    const logCard = el("div", "card");
    logCard.innerHTML = `<h3>Session log</h3>`;
    logCard.appendChild(sessionTable(Store.allSessions(20), 20));
    v.appendChild(logCard);
  }

  function indexStat(k, obj, d) {
    let cls = "", txt = "—";
    if (obj.value != null) {
      txt = obj.value;
      cls = obj.deltaPct > 0 ? "up" : obj.deltaPct < 0 ? "down" : "";
      txt += `<span style="font-size:12px;color:var(--dim)"> (${obj.deltaPct > 0 ? "+" : ""}${obj.deltaPct}%)</span>`;
    }
    return `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${txt}</div><div class="d">${d}</div></div>`;
  }

  function chartMetric(taskId) {
    return { mot: "speed threshold ↑", ufov: "processing speed ↑", periphery: "set size ↑",
      gonogo: "stimulus rate ↑", nback: "n level ↑", pvt: "median RT ↓" }[taskId] || "difficulty";
  }

  /* Linear regression over (ts, value) points; slope expressed per week.
   * Direction of "good" respects the metric: RT tasks improve downward. */
  function trendInfo(sessions, taskId) {
    const higherBetter = taskId !== "pvt";
    const pts = sessions.map((s) => ({
      ts: s.ts,
      v: taskId === "pvt" ? (s.metrics.medianRT || null) : s.difficulty,
    })).filter((p) => p.v != null);
    if (pts.length < 2) return null;
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p.ts, 0) / n;
    const mv = pts.reduce((a, p) => a + p.v, 0) / n;
    let cov = 0, varx = 0;
    for (const p of pts) { cov += (p.ts - mx) * (p.v - mv); varx += (p.ts - mx) * (p.ts - mx); }
    if (!varx) return null;
    const slopePerMs = cov / varx;
    const perWeek = slopePerMs * 7 * 86400000;
    const good = higherBetter ? perWeek > 0.5 : perWeek < -0.5; // dead-band: flat = no verdict
    return { slopePerMs, perWeek, good, mx, mv, pts };
  }

  function drawWeeklyDose(canvas) {
    const WEEK = 7 * 86400000;
    const now = Date.now();
    const start = now - 7 * WEEK; // 8 buckets covering the last 8 weeks
    const buckets = new Array(8).fill(0);
    for (const s of Store.sessionsSince(start)) {
      if (s.kind !== "train") continue;
      const idx = Math.min(7, Math.floor((s.ts - start) / WEEK));
      buckets[idx] += (s.duration_s || 0) / 60;
    }
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600;
    canvas.width = w * dpr;
    canvas.height = 120 * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, 120);
    const pad = { l: 40, r: 12, t: 16, b: 18 };
    const max = Math.max(...buckets, 30);
    const Y = (v) => pad.t + (1 - v / max) * (120 - pad.t - pad.b);
    const bw = (w - pad.l - pad.r) / 8;
    ctx.strokeStyle = "#232d40";
    ctx.beginPath(); ctx.moveTo(pad.l, Y(0) + 0.5); ctx.lineTo(w - pad.r, Y(0) + 0.5); ctx.stroke();
    buckets.forEach((v, i) => {
      const x = pad.l + i * bw + 4;
      const bwid = bw - 8;
      ctx.fillStyle = i === 7 ? "#37d2b2" : "#4f8cff";
      const y = Y(v);
      ctx.fillRect(x, y, bwid, Y(0) - y);
      if (v >= 1) {
        ctx.fillStyle = "#8b96ab";
        ctx.font = "10px Segoe UI";
        ctx.textAlign = "center";
        ctx.fillText(Math.round(v), x + bwid / 2, y - 4);
        ctx.textAlign = "left";
      }
      if (i % 2 === 0 || i === 7) {
        const d = new Date(start + (i + 1) * WEEK - 86400000);
        ctx.fillStyle = "#8b96ab";
        ctx.font = "10px Segoe UI";
        ctx.fillText((d.getMonth() + 1) + "/" + d.getDate(), x + bwid / 2 - 12, 118);
      }
    });
    // y-axis ticks
    ctx.fillStyle = "#8b96ab";
    ctx.font = "10px Segoe UI";
    for (const v of [0, max / 2, max]) ctx.fillText(Math.round(v), 8, Y(v) + 3);
  }

  function drawChart(canvas, sessions, taskId) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600;
    canvas.width = w * dpr;
    canvas.height = 150 * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, 150);
    const pts = sessions.map((s) => ({
      ts: s.ts,
      v: taskId === "pvt" ? (s.metrics.medianRT || null) : s.difficulty,
    })).filter((p) => p.v != null);
    if (pts.length < 2) {
      ctx.fillStyle = "#8b96ab";
      ctx.font = "12px Segoe UI";
      ctx.fillText("Not enough data points yet", 14, 80);
      return;
    }
    const values = pts.map((p) => p.v);
    const pad = { l: 46, r: 12, t: 14, b: 20 };
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || 1;
    const X = (i) => pad.l + (i / (values.length - 1)) * (w - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v - min) / span) * (150 - pad.t - pad.b);

    // grid
    ctx.strokeStyle = "#232d40";
    ctx.fillStyle = "#8b96ab";
    ctx.font = "10px Segoe UI";
    for (let i = 0; i <= 3; i++) {
      const v = min + (span * i) / 3;
      const y = Y(v);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.fillText(Math.round(v), 6, y + 3);
    }
    // line
    ctx.strokeStyle = "#4f8cff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, i) => i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)));
    ctx.stroke();
    // dashed reference at the starting level
    ctx.strokeStyle = "#37d2b2";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.l, Y(values[0]));
    ctx.lineTo(w - pad.r, Y(values[0]));
    ctx.stroke();
    // dashed regression trend line
    const tr = trendInfo(sessions, taskId);
    if (tr) {
      const p0 = tr.mv + tr.slopePerMs * (tr.pts[0].ts - tr.mx);
      const p1 = tr.mv + tr.slopePerMs * (tr.pts[tr.pts.length - 1].ts - tr.mx);
      ctx.strokeStyle = "#ffb454";
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(X(0), Y(p0));
      ctx.lineTo(X(values.length - 1), Y(p1));
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.setLineDash([]);
    }
    // points
    ctx.fillStyle = "#37d2b2";
    values.forEach((v, i) => {
      ctx.beginPath(); ctx.arc(X(i), Y(v), 3, 0, 7); ctx.fill();
    });
    // dates
    const first = new Date(sessions[0].ts).toLocaleDateString().slice(0, 5);
    const lastD = new Date(sessions[sessions.length - 1].ts).toLocaleDateString().slice(0, 5);
    ctx.fillStyle = "#8b96ab";
    ctx.fillText(first, pad.l, 148);
    ctx.fillText(lastD, w - pad.r - 30, 148);
  }

  function sessionTable(sessions, n) {
    const tbl = el("table", "log");
    tbl.innerHTML =
      `<tr><th>Date</th><th>Kind</th><th>Task</th><th>Key result</th></tr>` +
      sessions.slice(0, n).map((s) => {
        const t = TaskRegistry.get(s.task);
        return `<tr>
          <td>${new Date(s.ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
          <td><span class="badge ${s.kind === "assess" ? "assess" : s.domain}">${s.kind}</span></td>
          <td>${t ? t.name : s.task}</td>
          <td class="num">${summarize(t || { id: s.task }, { metrics: s.metrics, difficulty: s.difficulty })}</td>
        </tr>`;
      }).join("");
    return tbl;
  }

  /* ================= Science ================= */
  function renderScience() {
    const v = $("#view-science");
    v.innerHTML = "";
    v.appendChild(el("h2", "view-title", "The Science"));
    v.appendChild(el("div", "view-sub",
      "Only paradigms with randomized-controlled or meta-analytic evidence are included. Honest scope: gains transfer most reliably to tasks similar to training (near transfer)."));

    const CITES = [
      {
        au: "Ball, K., et al. (2002)",
        ti: "Effects of Cognitive Training Interventions With Older Adults: The ACTIVE Randomized Controlled Trial",
        jr: "JAMA 288(18):2271–2281",
        ev: "2,802 older adults randomized to speed-of-processing (UFOV), memory, or reasoning training. Speed training produced durable gains at 5-year follow-up; the basis of this app's Speed of Processing task.",
        url: "https://pubmed.ncbi.nlm.nih.gov/12425704/",
      },
      {
        au: "Edwards, J.D., et al. (2017)",
        ti: "Speed of processing training results in lower risk of dementia",
        jr: "Alzheimer's & Dementia: Translational Research & Clinical Interventions 3(4):603–611",
        ev: "10-year ACTIVE follow-up: speed-of-processing training with boosters associated with 25-29% reduced dementia risk — the strongest clinical protection signal of any cognitive training to date.",
        url: "https://pubmed.ncbi.nlm.nih.gov/29201994/",
      },
      {
        au: "Dye, M.W.G., Green, C.S., Bavelier, D. (2009)",
        ti: "Increasing Speed of Processing With Action Video Games",
        jr: "Current Directions in Psychological Science 18(6):321–326",
        ev: "Review: action-game play reduces reaction times across tasks without accuracy cost, and widens the attentional field. Basis of the Peripheral Strike task.",
        url: "https://pubmed.ncbi.nlm.nih.gov/20485453/",
      },
      {
        au: "Faubert, J. (2013)",
        ti: "Professional athletes have extraordinary skills for rapidly learning complex and neutral dynamic visual scenes",
        jr: "Scientific Reports 3:1154",
        ev: "3D-MOT with adaptive speed thresholds trains dynamic attention; perceptual-cognitive learning curves demonstrated across populations (Faubert & Sidebottom 2012). Basis of the 3D-MOT task.",
        url: "https://pubmed.ncbi.nlm.nih.gov/23378899/",
      },
      {
        au: "Sohlberg, M.M., Mateer, C.A. (1987)",
        ti: "Effectiveness of an attention-training program",
        jr: "Journal of Clinical & Experimental Neuropsychology 9(2):117–130",
        ev: "Attention Process Training: hierarchical remediation across focused → sustained → selective → alternating → divided attention. Our recommendation engine rotates tasks along this hierarchy.",
        url: "https://pubmed.ncbi.nlm.nih.gov/3558744/",
      },
      {
        au: "Jaeggi, S.M., et al. (2008)",
        ti: "Improving fluid intelligence with training on working memory",
        jr: "PNAS 105(19):6829–6832",
        ev: "Adaptive n-back training; dose-response with training days. Basis of the Spatial N-Back task.",
        url: "https://pubmed.ncbi.nlm.nih.gov/18443283/",
      },
      {
        au: "Au, J., et al. (2015)",
        ti: "Improving fluid intelligence with training on working memory: a meta-analysis",
        jr: "Psychonomic Bulletin & Review 22:366–377",
        ev: "20 studies: small but significant far-transfer effect (g ≈ 0.24).",
        url: "https://pubmed.ncbi.nlm.nih.gov/25102926/",
      },
      {
        au: "Soveri, A., et al. (2017)",
        ti: "Working memory training revisited: A multi-level meta-analysis of n-back training studies",
        jr: "Psychonomic Bulletin & Review 24(4):1077–1096",
        ev: "33 RCTs: robust near transfer to untrained n-back (g ≈ 0.44); smaller effects to other tasks.",
        url: "https://pubmed.ncbi.nlm.nih.gov/28116702/",
      },
      {
        au: "Dinges, D.F., Powell, J.W. (1985)",
        ti: "Microcomputer analyses of performance on a portable, simple visual RT task",
        jr: "Behavior Research Methods, Instruments, & Computers 17(6):652–655",
        ev: "The Psychomotor Vigilance Task — gold-standard, luminance-independent measure of vigilance. Our assessment anchor.",
        url: "https://link.springer.com/article/10.3758/BF03200977",
      },
      {
        au: "Basner, M., Dinges, D.F. (2011)",
        ti: "Maximizing sensitivity of the PVT to sleep loss",
        jr: "Sleep 34(5):581–590",
        ev: "Validated the 3-minute PVT-B brief form used for baseline assessment.",
        url: "https://pubmed.ncbi.nlm.nih.gov/21532951/",
      },
      {
        au: "Lampit, A., Hallock, H., Valenzuela, M. (2014)",
        ti: "Computerized cognitive training in cognitively healthy older adults: a systematic review and meta-analysis of effect modifiers",
        jr: "PLOS Medicine 11(11):e1001756",
        ev: "Training dose matters: sessions ≥30 min, totals >15 h, programs ≥4 weeks are associated with efficacy. Our 3×10-min daily session and weekly structure follow this dosing.",
        url: "https://pubmed.ncbi.nlm.nih.gov/25405755/",
      },
      {
        au: "Melby-Lervåg, M., Hulme, C. (2013)",
        ti: "Is working memory training effective? A meta-analytic review",
        jr: "Developmental Psychology 49(2):270–291",
        ev: "Honest counterpoint: reliable near transfer; weak evidence for far transfer to intelligence or academic outcomes. We do not promise IQ gains.",
        url: "https://pubmed.ncbi.nlm.nih.gov/22612437/",
      },
      {
        au: "Levitt, H. (1971)",
        ti: "Transformed up-down methods in psychoacoustics",
        jr: "Journal of the Acoustical Society of America 49:467–477",
        ev: "The 1-up-2-down adaptive staircase (~70.7% convergence) used in every difficulty engine here.",
        url: "https://pubmed.ncbi.nlm.nih.gov/5541744/",
      },
    ];

    for (const c of CITES) {
      const div = el("div", "cite");
      div.innerHTML =
        `<div class="au">${c.au}</div><div class="ti">${c.ti}</div>
         <div class="jr">${c.jr}</div>
         <div class="ev">${c.ev}</div>
         <a href="${c.url}" target="_blank" rel="noopener">PubMed / source ↗</a>`;
      v.appendChild(div);
    }

    // timing & hardware transparency
    const timing = el("div", "card");
    timing.innerHTML = `<h3>Timing precision &amp; hardware</h3>
      <div class="desc">
        <b>What the app controls (software):</b><br>
        · Stimulus onset is anchored to the <code>requestAnimationFrame</code> timestamp of the frame that
        actually paints it (removes the 0–1 frame flip-time error).<br>
        · Responses use the input event's <code>timeStamp</code> (same monotonic clock as
        <code>performance.now()</code>), eliminating handler-scheduling jitter.<br>
        · Inter-stimulus intervals run on single-shot timers (±4 ms), not polling loops (±30–50 ms).<br><br>
        <b>What hardware adds (irreducible in a browser):</b><br>
        · Display refresh quantization: ±8 ms @ 120 Hz, ±17 ms @ 60 Hz per frame.<br>
        · Input device latency: keyboard scan/debounce ~1–10 ms; mouse USB polling 1–8 ms (125–1000 Hz).<br>
        · Panel response time (~1–5 ms) and OS/browser scheduling (occasional 5–20 ms spikes, e.g. GC).<br><br>
        <b>Practical guidance:</b> use a wired keyboard (lower latency than mouse clicks), prefer a
        ≥120 Hz display if available, keep the tab focused, and compare your progress on the
        <b>same device</b> — absolute cross-device comparisons are not meaningful at millisecond resolution.
      </div>`;
    v.appendChild(timing);

    v.appendChild(el("p", "disclaimer",
      "CortexLab is a training tool, not a medical device or diagnostic instrument. " +
      "It does not diagnose ADHD or any clinical condition, and individual Go/No-Go scores have limited " +
      "diagnostic utility (see Wright et al. 2014 meta-analyses). If you have concerns about attention or " +
      "cognitive health, consult a qualified clinician."));
  }

  /* ================= Settings ================= */
  function renderSettings() {
    const v = $("#view-settings");
    v.innerHTML = "";
    v.appendChild(el("h2", "view-title", "Data & Settings"));
    v.appendChild(el("div", "view-sub",
      "All data lives in a real SQLite database (sql.js/WASM). Nothing leaves your machine."));

    const MODE_LABEL = {
      file: "data file (cortexlab.sqlite — written on every save)",
      server: "server file (data/cortexlab.sqlite via node serve.js)",
      indexeddb: "browser storage (IndexedDB fallback — no localStorage)",
    };
    const c1 = el("div", "card");
    c1.innerHTML = `<h3>Database</h3>
      <div class="desc">Status: <b>${Store.status === "ok" ? "connected (offline SQLite)" : Store.status}</b>.
      Saved to: <b>${MODE_LABEL[Store.mode] || Store.mode}</b>.<br>
      For a true file on disk, run <code>node serve.js</code> (automatic), or pick a data file below.</div>`;
    const bFile = el("button", "btn small", "Use a data file…");
    bFile.onclick = async () => {
      try {
        await Store.attachFile();
        renderSettings();
      } catch (e) {
        if (e && e.name !== "AbortError") alert(e.message);
      }
    };
    const b1 = el("button", "btn small", "Export .sqlite file");
    b1.onclick = () => Store.download();
    const b2 = el("button", "btn small danger", "Erase all data");
    b2.onclick = () => {
      const card = $("#modalCard");
      card.innerHTML = `<h2>Erase all data?</h2>
        <p>Every session, baseline and threshold will be permanently deleted. Export first if unsure.</p>
        <div class="row">
          <button class="btn ghost" id="mCancel">Cancel</button>
          <button class="btn danger" id="mConfirm">Erase</button>
        </div>`;
      $("#modal").classList.remove("hidden");
      $("#mCancel").onclick = () => $("#modal").classList.add("hidden");
      $("#mConfirm").onclick = () => {
        Store.wipe();
        $("#modal").classList.add("hidden");
        renderSettings();
      };
    };
    const row = el("div", "task-actions");
    row.style.marginTop = "12px";
    row.append(bFile, b1, b2);
    c1.appendChild(row);
    v.appendChild(c1);

    const c2 = el("div", "card");
    c2.innerHTML = `<h3>Training emphasis</h3>
      <div class="desc">Drives which domain gets more blocks in each 30-min session. Emphasis affects <i>allocation</i>, not availability — all tasks remain in rotation.</div>`;
    const mb = el("div", "mode-buttons");
    mb.style.maxWidth = "320px";
    mb.innerHTML = `<button data-mode="reaction">Reaction</button>
      <button data-mode="balanced">Balanced</button>
      <button data-mode="focus">Focus</button>`;
    mb.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    mb.onclick = (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      mode = btn.dataset.mode;
      Store.setMeta("mode", mode);
      syncModeButtons();
      renderSettings();
    };
    c2.appendChild(mb);
    v.appendChild(c2);

    const c3 = el("div", "card");
    c3.innerHTML = `<h3>About</h3>
      <div class="desc">
        CortexLab v1.0 — offline evidence-based cognitive training.<br>
        Stack: HTML + Three.js (WebGL) + SQLite via sql.js WASM. 100% local, no network required.<br><br>
        <b>Running offline:</b> double-click <code>index.html</code> — all libraries (Three.js, sql.js WASM)
        are bundled locally. Optionally serve the folder with <code>node serve.js</code> (port 8765).
        Data is saved in your browser's IndexedDB and can be exported as a real .sqlite file.
      </div>`;
    v.appendChild(c3);
  }

  boot();
})();

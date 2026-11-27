/* ============================================================
 * CortexLab — engine.js
 * Adaptive difficulty (psychophysical staircase) + training
 * recommendation engine grounded in the dosing of:
 *   - Lampit et al. 2014 (PLOS ONE)  : >=30 min/session, >=4 weeks
 *   - Ball et al. 2002 / ACTIVE      : 10 x 60 min + boosters
 *   - Faubert & Sidebottom 2012      : adaptive 3D-MOT thresholds
 * ============================================================ */
(function () {
  "use strict";

  const DAY = 86400000;

  /* ---------------- Psychophysical staircase ----------------
   * 1-up-2-down rule targets ~70.7% success rate (Levitt, 1971).
   * Used inside tasks to adapt difficulty trial-by-trial. */
  function makeStaircase(cfg) {
    // cfg: {start, min, max, stepBig, stepSmall, dirUpMeansHarder}
    const s = {
      val: cfg.start,
      consecFail: 0,
      history: [],
      stepBig: cfg.stepBig || 2,
      stepSmall: cfg.stepSmall || 1,
      min: cfg.min, max: cfg.max,
    };
    return {
      get value() { return s.val; },
      record(success) {
        s.history.push(s.val);
        if (success) {
          s.consecFail = 0;
          s.val = Math.min(s.max, s.val + s.stepBig);
        } else {
          s.consecFail++;
          if (s.consecFail >= 2) {
            s.val = Math.max(s.min, s.val - s.stepSmall);
            s.consecFail = 0;
          }
        }
        return s.val;
      },
      final: () => s.history.length > 4
        ? s.history.slice(4).reduce((a, b) => a + b, 0) / (s.history.length - 4)
        : s.val,
    };
  }

  /* ---------------- Task difficulty persistence ---------------- */
  function taskDifficulty(taskId, dflt) {
    const v = Store.getMeta("diff_" + taskId, null);
    return v === null ? dflt : parseFloat(v);
  }
  function saveTaskDifficulty(taskId, val) {
    Store.setMeta("diff_" + taskId, String(val));
  }

  /* ---------------- Assessment need ---------------- */
  function shouldAssess() {
    const ts = Store.getMeta("baseline_ts", null);
    if (!ts) return true;
    const nTrain = Store.countTrainSessions();
    const reAssessEvery = 10; // booster-style re-assessment
    return Date.now() - parseInt(ts, 10) > 7 * DAY ||
           nTrain - parseInt(Store.getMeta("baseline_ntrain", "0"), 10) >= reAssessEvery;
  }

  /* ---------------- Domain / task scoring ----------------
   * "Room to improve" score per task, 0..1. Considers:
   *  - exposure (novel tasks need practice: dose-response, Lampit 2014)
   *  - current threshold vs personal best (regression => re-train)
   *  - recency (spaced practice beats massed: rotation)      */
  function taskScores() {
    const scores = {};
    for (const t of TaskRegistry.list()) {
      if (t.id === "choice_rt" || t.id === "gonogo_assess") continue; // assess-only tasks excluded
      const hist = Store.sessionsFor(t.id, 20).filter((x) => x.kind === "train");
      let s = 0.5;
      if (hist.length === 0) {
        s = 0.9; // never trained: high priority exposure
      } else {
        // recency penalty
        const last = hist[0].ts;
        const daysSince = (Date.now() - last) / DAY;
        s += Math.min(0.3, daysSince / 14); // up to +0.3 for a fortnight gap
        // performance regression vs personal best threshold
        const th = hist.map((h) => h.difficulty).filter((x) => x != null);
        if (th.length) {
          const best = Math.max(...th);
          const recent = th[0];
          s += Math.max(0, (best - recent) / Math.max(1, best)) * 0.5;
        }
        // diminishing returns for massed practice on same task
        const trainedRecently = hist.filter((h) => Date.now() - h.ts < 3 * DAY).length;
        s -= Math.min(0.4, trainedRecently * 0.15);
      }
      scores[t.id] = { task: t, score: Math.max(0.05, Math.min(1, s)) };
    }
    return scores;
  }

  /* ---------------- Recommendation ---------------- */
  /* mode: 'reaction' | 'focus' | 'balanced'
   * Plan = 3 blocks x ~10 min = ~30 min (Lampit 2014 dose). */
  function recommend(mode) {
    if (shouldAssess()) {
      return {
        type: "assessment",
        rationale:
          "A baseline (or scheduled re-assessment) is required first. " +
          "Baselines anchor every progress metric; ACTIVE-style programs re-test periodically to quantify transfer.",
        plan: [
          { taskId: "pvt", kind: "assess", estMin: 4, reason: "PVT-B (3-min brief form): gold-standard vigilance baseline" },
          { taskId: "choice_rt", kind: "assess", estMin: 4, reason: "Choice Reaction Time: processing-speed baseline" },
          { taskId: "gonogo_assess", kind: "assess", estMin: 4, reason: "Go/No-Go: inhibition & sustained-attention baseline" },
        ],
      };
    }

    const scores = taskScores();
    const entries = Object.values(scores);

    const pick = (domain, n, exclude) => {
      const pool = entries
        .filter((e) => e.task.domain === domain && !exclude.has(e.task.id))
        .sort((a, b) => b.score - a.score);
      const out = pool.slice(0, n).map((e) => e.task.id);
      pool.slice(0, n).forEach((e) => exclude.add(e.task.id));
      return out;
    };

    let rQuota = 0, fQuota = 0;
    if (mode === "reaction") { rQuota = 3; fQuota = 0; }
    else if (mode === "focus") { rQuota = 0; fQuota = 3; }
    else {
      // balanced: 2 blocks for the weaker/less-trained domain
      const rAvg = avgScore("reaction", scores);
      const fAvg = avgScore("focus", scores);
      if (rAvg >= fAvg) { rQuota = 2; fQuota = 1; } else { rQuota = 1; fQuota = 2; }
    }

    const exclude = new Set();
    const reactIds = pick("reaction", rQuota, exclude);
    const focusIds = pick("focus", fQuota, exclude);
    const ids = [...reactIds, ...focusIds];

    const plan = ids.map((id) => {
      const t = TaskRegistry.get(id);
      return {
        taskId: id,
        kind: "train",
        estMin: 10,
        reason: planReason(id, scores[id].score),
      };
    });

    return {
      type: "training",
      rationale: buildRationale(mode, rQuota, fQuota, ids),
      plan,
    };
  }

  function avgScore(domain, scores) {
    const arr = Object.values(scores).filter((e) => e.task.domain === domain);
    if (!arr.length) return 0;
    return arr.reduce((a, b) => a + b.score, 0) / arr.length;
  }

  function planReason(id, score) {
    const hist = Store.sessionsFor(id, 1);
    if (!hist.length || score >= 0.85) return "Highest training priority — new task or largest room for improvement";
    if (score >= 0.6) return "Due for spaced practice — performance has room to grow";
    return "Scheduled rotation to consolidate gains (spaced practice)";
  }

  function buildRationale(mode, rQ, fQ, ids) {
    const names = ids.map((i) => TaskRegistry.get(i).name).join(", ");
    const head =
      mode === "reaction" ? "Reaction emphasis" :
      mode === "focus" ? "Focus emphasis" :
      "Balanced emphasis";
    return `${head}: ${rQ} reaction + ${fQ} attention block(s) selected by priority score ` +
      `(exposure, spacing, regression vs. personal best). Today: ${names || "—"}. ` +
      `Total ≈ 30 min, matching the dose associated with efficacy in Lampit et al. (2014).`;
  }

  /* ---------------- Composite indices ----------------
   * Both indices are expressed relative to the user's permanent first
   * baseline (100 = baseline). Each part contributes a ratio > 1 when
   * performance improved; the index is the mean of available ratios.
   * Reaction: PVT median RT, Choice RT, UFOV speed, periphery set size.
   * Focus: MOT speed, Go/No-Go commission rate, n-back level, PVT lapses. */
  function indices() {
    const base = safeJSON(Store.getMeta("baseline", "{}"));
    const recent = recentMetrics(7); // last 7 days

    const out = {
      reaction: domainIndex([], {}),
      focus: domainIndex([], {}),
      baselineMissing: !Store.getMeta("baseline_ts", null),
    };

    // ratio > 1 means improvement
    const rLower = (cur, b) => (cur != null && b ? b / cur : null);      // lower is better
    const rHigher = (cur, b) => (cur != null && b ? cur / b : null);     // higher is better

    const rs = [];
    const pvtCur = medianOf(recent, "pvt", "medianRT");
    let r = rLower(pvtCur, base.pvt && base.pvt.medianRT);
    if (r != null && isFinite(r)) rs.push({ name: "pvtRT", r, cur: pvtCur });

    const crtCur = medianOf(recent, "choice_rt", "medianRT");
    r = rLower(crtCur, base.choice_rt && base.choice_rt.medianRT);
    if (r != null && isFinite(r)) rs.push({ name: "choiceRT", r, cur: crtCur });

    const ufovCur = maxOf(recent, "ufov", "speedScore");
    r = rHigher(ufovCur, base.ufov && base.ufov.speedScore);
    if (r != null && isFinite(r)) rs.push({ name: "ufovSpeed", r, cur: ufovCur });

    const perCur = maxOf(recent, "periphery", "finalSetSize"); // set size
    r = rHigher(perCur, base.periphery && base.periphery.finalSetSize);
    if (r != null && isFinite(r)) rs.push({ name: "periphery", r, cur: perCur });
    out.reaction = domainIndex(rs);

    const fs = [];
    const motCur = maxOf(recent, "mot", "finalSpeed"); // tracking speed
    r = rHigher(motCur, base.mot && base.mot.finalSpeed);
    if (r != null && isFinite(r)) fs.push({ name: "mot", r, cur: motCur });

    const gngBase = base.gonogo_assess && base.gonogo_assess.commissionRate;
    const gngVals = [minOf(recent, "gonogo", "commissionRate"),
                     minOf(recent, "gonogo_assess", "commissionRate")].filter((v) => v != null);
    const gngCur = gngVals.length ? Math.min(...gngVals) : null;
    r = rLower(gngCur, gngBase);
    if (r != null && isFinite(r)) fs.push({ name: "commission", r, cur: gngCur });

    const nbCur = maxOf(recent, "nback", "nLevel"); // n level
    r = rHigher(nbCur, base.nback && base.nback.nLevel);
    if (r != null && isFinite(r)) fs.push({ name: "nback", r, cur: nbCur });

    const lapseBase = base.pvt && base.pvt.lapseRate;
    const lapseCur = minOf(recent, "pvt", "lapseRate");
    r = rLower(lapseCur, lapseBase);
    if (r != null && isFinite(r)) fs.push({ name: "lapses", r, cur: lapseCur });

    // sign slips: speed threshold of the signed-arithmetic verification task
    const sgCur = maxOf(recent, "sign_check", "speedScore");
    r = rHigher(sgCur, base.sign_check && base.sign_check.speedScore);
    if (r != null && isFinite(r)) fs.push({ name: "signGuard", r, cur: sgCur });
    out.focus = domainIndex(fs);
    return out;
  }

  function domainIndex(parts) {
    if (!parts.length) return { value: null, deltaPct: null, parts: {} };
    const m = mean(parts.map((p) => p.r));
    const o = { value: Math.round(100 * m), deltaPct: Math.round((m - 1) * 1000) / 10, parts: {} };
    parts.forEach((p) => (o.parts[p.name] = p.cur));
    return o;
  }

  /* ---------------- Baseline capture ----------------
   * The assessment establishes anchors for PVT / Choice RT / Go-NoGo.
   * Training tasks (MOT, UFOV, periphery, n-back) capture their own
   * anchor from the first post-baseline session so every trainable
   * metric can appear in the composite indices. */
  function ensureTaskBaseline(taskId, metrics) {
    if (!Store.getMeta("baseline_ts", null)) return false;
    const map = safeJSON(Store.getMeta("baseline", "{}"));
    if (map[taskId]) return false;
    map[taskId] = metrics;
    Store.setMeta("baseline", JSON.stringify(map));
    return true;
  }

  function recentMetrics(days) {
    const since = Date.now() - days * DAY;
    const all = Store.sessionsSince(since);
    const m = {};
    for (const s of all) {
      if (!m[s.task]) m[s.task] = [];
      m[s.task].push(s.metrics);
    }
    return m;
  }
  function medianOf(map, task, key) {
    if (!map[task]) return null;
    const vals = map[task].map((x) => x[key]).filter((v) => v != null && !isNaN(v));
    return vals.length ? median(vals) : null;
  }
  function maxOf(map, task, key) {
    const vals = (map[task] || []).map((x) => x[key]).filter((v) => v != null && !isNaN(v));
    return vals.length ? Math.max(...vals) : null;
  }
  function minOf(map, task, key) {
    const vals = (map[task] || []).map((x) => x[key]).filter((v) => v != null && !isNaN(v));
    return vals.length ? Math.min(...vals) : null;
  }
  function safeJSON(s) { try { return JSON.parse(s || "{}"); } catch (e) { return {}; } }
  function mean(a) { return a.reduce((x, y) => x + y, 0) / a.length; }
  function median(a) {
    const s = [...a].sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /* ---------------- Baseline storage ---------------- */
  function saveBaseline(metricsByTask) {
    // The first baseline is the permanent anchor for all indices;
    // periodic re-assessments are stored separately as checkpoints.
    if (!Store.getMeta("baseline", null)) {
      Store.setMeta("baseline", JSON.stringify(metricsByTask));
    } else {
      Store.setMeta("latest_assessment", JSON.stringify(metricsByTask));
    }
    Store.setMeta("baseline_ts", String(Date.now()));
    Store.setMeta("baseline_ntrain", String(Store.countTrainSessions()));
  }

  /* ---------------- Streak / adherence ---------------- */
  /* Time-of-day consistency (circular statistics over the last 30 days of
   * training). PVT and RT measures are circadian-sensitive, so training at
   * a consistent hour matters for valid progress tracking.
   * Returns { hour: modal local hour (0-24), consistency: 0-100, n }. */
  function timeOfDay() {
    const s = Store.sessionsSince(Date.now() - 30 * 86400000)
      .filter((x) => x.kind === "train");
    if (s.length < 3) return { hour: null, consistency: null, n: s.length };
    let sx = 0, sy = 0;
    for (const sess of s) {
      const d = new Date(sess.ts);
      const h = d.getHours() + d.getMinutes() / 60;
      const a = (h / 24) * 2 * Math.PI;
      sx += Math.cos(a); sy += Math.sin(a);
    }
    const R = Math.hypot(sx, sy) / s.length; // resultant length 0..1
    let mean = (Math.atan2(sy, sx) / (2 * Math.PI)) * 24;
    if (mean < 0) mean += 24;
    return {
      hour: Math.round(mean * 10) / 10,
      consistency: Math.round(R * 100),
      n: s.length,
    };
  }

  function adherence() {
    const n = Store.countTrainSessions();
    const baseTs = Store.getMeta("baseline_ts", null);
    let streak = 0;
    if (baseTs) {
      const daySet = new Set(
        Store.allSessions(500)
          .filter((s) => s.kind === "train")
          .map((s) => new Date(s.ts).toDateString())
      );
      let d = new Date();
      // count back from today (or yesterday if today has none yet)
      if (!daySet.has(d.toDateString())) d.setDate(d.getDate() - 1);
      while (daySet.has(d.toDateString())) {
        streak++;
        d.setDate(d.getDate() - 1);
      }
    }
    const totalMin = Store.allSessions(500)
      .filter((s) => s.kind === "train")
      .reduce((a, s) => a + (s.duration_s || 0), 0) / 60;
    return { sessions: n, streak, totalMin: Math.round(totalMin) };
  }

  window.Engine = {
    makeStaircase,
    taskDifficulty,
    saveTaskDifficulty,
    shouldAssess,
    recommend,
    indices,
    saveBaseline,
    ensureTaskBaseline,
    adherence,
    timeOfDay,
  };
})();

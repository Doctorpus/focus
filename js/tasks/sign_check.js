/* ============================================================
 * CortexLab — sign_check.js
 * Sign Guard — signed-arithmetic verification task.
 *
 * Targets the classic algebra slips: dropped minus signs and
 * swapped operations (+/-). Rapid verification with traps that
 * mirror those exact error types, under adaptive speed pressure
 * (1-up-2-down staircase converges to ~75% accuracy).
 *
 * Evidence basis: these errors are procedural slips linked to
 * inhibitory control over prepotent responses and vigilance
 * lapses (Norman 1981; Reason 1990; arithmetic operand-intrusion
 * literature), not a lack of computation ability. Automatizing
 * signed-number inspection reduces the WM load that produces
 * the slips. Signal detection: d' / bias c reported.
 * ============================================================ */
(function () {
  "use strict";

  const N_TRIALS = 30;
  const RESP_WINDOW_MS = 5000; // per-trial response window
  const DUR_MIN = 400, DUR_MAX = 3000;

  /* ---------- pure item generator (unit-tested in Node) ---------- */
  window.SignGen = {
    /* Builds one verification item. Returns:
     * { a, op, b, correct, shown, truth, err } where err names the
     * planted slip type for false items (null for true items). */
    makeItem(rand, randInt) {
      for (;;) {
        const a = randInt(1, 9) * (rand() < 0.5 ? -1 : 1);
        const b = randInt(1, 9) * (rand() < 0.5 ? -1 : 1);
        const op = rand() < 0.5 ? "+" : "-";
        const correct = op === "+" ? a + b : a - b;
        if (correct === 0) continue; // avoid zero results

        // candidate slip types (deduplicated against the true answer)
        const slips = [];
        if (correct < 0) slips.push("dropSign");   // the missed minus
        if (correct !== 0) slips.push("flipResult"); // result sign flipped
        const swapped = op === "+" ? a - b : a + b;  // +/- swapped
        if (swapped !== correct) slips.push("opSwap");

        if (rand() < 0.5) { // true item
          return { a, op, b, correct, shown: correct, truth: true, err: null };
        }
        const err = slips[Math.floor(rand() * slips.length)];
        const shown =
          err === "dropSign" ? Math.abs(correct) :
          err === "flipResult" ? -correct : swapped;
        return { a, op, b, correct, shown, truth: false, err };
      }
    },
  };

  /* ---------- runner ---------- */
  async function run(container, opts = {}) {
    const { rand, randInt, median, dprime } = CL;
    const Stage_ = Stage;
    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    // adaptive presentation duration (lower = harder speed pressure)
    let dur = opts.difficulty ? 1000 / opts.difficulty : 1200;
    dur = Math.max(DUR_MIN, Math.min(DUR_MAX, dur));
    const durHist = [];
    let consec = 0;

    const card = document.createElement("div");
    card.className = "sign-card";
    card.innerHTML =
      '<div class="sign-eq"></div>' +
      '<div class="sign-keys">J = TRUE&nbsp;&nbsp;·&nbsp;&nbsp;F = FALSE</div>';
    container.appendChild(card);
    const eqEl = card.querySelector(".sign-eq");

    const fmt = (n) => (n < 0 ? "−" + -n : String(n));

    // DOM-only frame anchor (same monotonic clock as event.timeStamp)
    const frameTick = () => new Promise((res) => requestAnimationFrame(res));

    let pending = null;
    const respond = (isTrue) => (ev) => {
      if (pending) pending(ev, isTrue);
    };
    function keyHandler(e) {
      if (e.code === "KeyJ") { e.preventDefault(); respond(true)(e); }
      else if (e.code === "KeyF") { e.preventDefault(); respond(false)(e); }
    }
    document.addEventListener("keydown", keyHandler);

    Stage_.msg({
      title: "Sign Guard",
      body:
        `Signed equations will flash briefly. Decide <b>fast</b> whether each one is ` +
        `mathematically true.<br><br>` +
        `Press <kbd>J</kbd> = TRUE, <kbd>F</kbd> = FALSE.<br><br>` +
        `The traps are the classic algebra slips: a dropped minus sign ` +
        `(<i>5 − 8 = 3</i>) and a swapped operation (<i>−2 + 7 = −9</i>). ` +
        `Presentation gets faster as you improve.`,
      cta: "Begin",
    });

    const trials = [];
    let correctN = 0;
    const rts = [];
    const nFalse = { total: 0, accepted: 0, byType: { dropSign: [0, 0], flipResult: [0, 0], opSwap: [0, 0] } };
    let nTrue = 0, trueJudgedFalse = 0;

    for (let i = 0; i < N_TRIALS && running; i++) {
      Stage_.progress(i / N_TRIALS);
      Stage_.hud([
        ["Equation", `${i + 1}/${N_TRIALS}`],
        ["Flash", Math.round(dur) + " ms"],
      ]);
      const item = SignGen.makeItem(rand, randInt);
      eqEl.textContent =
        `${fmt(item.a)} ${item.op} ${fmt(item.b)} = ${fmt(item.shown)}`;
      eqEl.style.visibility = "hidden";

      // ISI: brief blank fixation before the flash
      await CL.wait(600 + rand() * 900, () => !running);
      if (!running) break;

      eqEl.style.visibility = "visible";
      const start = await frameTick(); // onset = frame that paints it

      let judgedTrue = null, rt = null;
      await new Promise((res) => {
        let done = false;
        const to = setTimeout(() => {
          if (!done) { done = true; pending = null; res(); }
        }, RESP_WINDOW_MS);
        pending = (ev, isTrue) => {
          if (done) return;
          done = true;
          clearTimeout(to);
          pending = null;
          judgedTrue = isTrue;
          rt = Math.max(0, (ev && ev.timeStamp ? ev.timeStamp : performance.now()) - start);
          res();
        };
      });
      eqEl.style.visibility = "hidden";
      if (!running) break;

      const right = judgedTrue === item.truth;
      if (right) { correctN++; if (rt != null) rts.push(rt); }
      trials.push({
        a: item.a, op: item.op, b: item.b,
        correct: item.correct, shown: item.shown,
        truth: item.truth, err: item.err,
        judgedTrue, rt: rt == null ? null : Math.round(rt),
      });

      if (item.truth) {
        nTrue++;
        if (judgedTrue === false) trueJudgedFalse++;
        Stage_.feedback(right ? "✓" : "It was TRUE", right ? "ok" : "bad");
      } else {
        nFalse.total++;
        const bt = nFalse.byType[item.err] || null;
        if (bt) bt[0]++;
        if (judgedTrue === true) { // accepted a planted slip
          nFalse.accepted++;
          if (bt) bt[1]++;
          Stage_.feedback("SLIP ACCEPTED", "bad");
        } else {
          Stage_.feedback(right ? "CAUGHT" : "It was FALSE", right ? "ok" : "bad");
        }
      }

      // 1-up-2-down staircase on presentation duration
      if (right) {
        consec++;
        if (consec >= 2) { dur = Math.max(DUR_MIN, dur * 0.85); consec = 0; }
      } else {
        consec = 0;
        dur = Math.min(DUR_MAX, dur * 1.3);
      }
      durHist.push(dur);
      await CL.wait(500, () => !running);
    }

    document.removeEventListener("keydown", keyHandler);
    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    card.remove();

    const finalDur = durHist.length > 4
      ? durHist.slice(4).reduce((a, b) => a + b, 0) / (durHist.length - 4) : dur;
    const speed = Math.round(1000 / Math.max(DUR_MIN, finalDur));
    const sd = nFalse.total && nTrue ? dprime(nFalse.total - nFalse.accepted, nFalse.total, trueJudgedFalse, nTrue) : null;
    const metrics = {
      nTrials: trials.length,
      accuracy: trials.length ? Math.round((correctN / trials.length) * 100) / 100 : null,
      medianRT: rts.length ? Math.round(median(rts)) : null,
      slipAcceptRate: nFalse.total ? Math.round((nFalse.accepted / nFalse.total) * 100) / 100 : null,
      errTypes: {
        dropSign: nFalse.byType.dropSign,    // [shown, accepted]
        flipResult: nFalse.byType.flipResult,
        opSwap: nFalse.byType.opSwap,
      },
      speedScore: speed,
      dprime: sd ? sd.dprime : null,
      biasC: sd ? sd.biasC : null,
    };
    return { metrics, difficulty: speed, trials };
  }

  TaskRegistry.register({
    id: "sign_check",
    name: "Sign Guard — Signed Arithmetic",
    domain: "focus",
    source: "Verification paradigm; slips: Norman (1981), Reason (1990)",
    usesDifficulty: true,
    defaultDifficulty: 1.0,
    run,
  });
})();

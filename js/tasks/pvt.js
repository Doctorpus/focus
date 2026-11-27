/* ============================================================
 * CortexLab — tasks/pvt.js
 * Psychomotor Vigilance Task (PVT).
 *   Dinges & Powell (1985), Behav Res Methods Instrum.
 * Gold-standard measure of sustained attention / vigilance.
 *  - Assessment : PVT-B brief form, 3 min, ISI 1–3 s (Basner et al. 2011)
 *  - Training   : 5 min, standard ISI 2–10 s
 * Metrics: median RT, mean 1/RT (reciprocal RT), lapses (RT>500 ms),
 * false starts (RT<100 ms).
 * ============================================================ */
(function () {
  "use strict";

  async function run(container, opts = {}) {
    const assess = opts.mode === "assess";
    const durMs = assess ? 3 * 60 * 1000 : 5 * 60 * 1000;
    const isi = assess ? [1, 3] : [2, 10];
    // Lapse thresholds follow the literature: PVT-B (Basner et al. 2011)
    // defines lapses as RT >= 355 ms; the standard PVT uses 500 ms.
    // The stimulus terminates at 1 s without a response (a lapse).
    const LAPSE_MS = assess ? 355 : 500;
    const STIM_MAX_MS = 1000;
    const results = []; // {rt} or {rt:null} lapse, or {falseStart:true}

    // 3D backdrop: slow starfield for a stable, low-stimulation field
    const env = ThreeEnv(container, { camZ: 12 });
    const stars = new THREE.Group();
    const g = new THREE.SphereGeometry(0.06, 6, 6);
    const m = new THREE.MeshBasicMaterial({ color: 0x2a3a55 });
    for (let i = 0; i < 220; i++) {
      const s = new THREE.Mesh(g, m);
      s.position.set(CL.rand(-20, 20), CL.rand(-12, 12), CL.rand(-14, 4));
      stars.add(s);
    }
    env.scene.add(stars);
    env.onFrame((t) => { stars.rotation.z = t * 0.00001; });

    // fixation cross
    const fix = document.createElement("div");
    fix.className = "stage-msg";
    fix.style.cssText = "pointer-events:none; gap:0;";
    fix.innerHTML = `<div style="color:var(--dim);font-size:26px;">+</div>`;
    container.appendChild(fix);

    // millisecond counter
    const counter = document.createElement("div");
    counter.className = "pvt-counter";
    counter.style.display = "none";
    container.appendChild(counter);

    const hudPairs = [["Time left", "--"], ["Trials", "0"], ["Lapses", "0"]];
    Stage.hud(hudPairs);
    Stage.progress(0);

    let running = true;
    const quitBtn = document.getElementById("stageQuit");
    const onQuit = () => { running = false; };
    quitBtn.addEventListener("click", onQuit);

    const respond = (e) => { if (pending) pending(e); };
    document.addEventListener("keydown", keyHandler);
    container.addEventListener("pointerdown", respond);
    function keyHandler(e) {
      if (e.code === "Space") { e.preventDefault(); respond(e); }
    }

    let pending = null;

    await Stage.msg({
      title: assess ? "PVT — Brief Form (3 min)" : "PVT — Vigilance Training (5 min)",
      body:
        "A millisecond counter will start at unpredictable moments. " +
        "Press <kbd>Space</kbd> (or click) as fast as possible the instant it appears. " +
        `Reactions faster than 100 ms count as false starts; slower than ${LAPSE_MS} ms ` +
        "or no response within 1 s counts as a lapse.",
      cta: "Begin",
    });

    const t0 = performance.now();
    while (running) {
      const elapsed = performance.now() - t0;
      if (elapsed >= durMs) break;
      Stage.progress(elapsed / durMs);
      hudPairs[0][1] = Math.ceil((durMs - elapsed) / 1000) + "s";
      hudPairs[1][1] = String(results.length);
      hudPairs[2][1] = String(results.filter((r) => r.lapse).length);
      Stage.hud(hudPairs);

      // random ISI: blank field
      counter.style.display = "none";
      await clampedWait(CL.rand(isi[0], isi[1]) * 1000, () => !running);
      if (!running) break;

      // counter rises — onset anchored to the frame that actually paints it
      const trial = { rt: null, falseStart: false, lapse: false };
      counter.style.display = "block";
      const start = await CL.nextFrame(env);
      let rafId;
      const tick = () => {
        counter.textContent = Math.round(performance.now() - start);
        rafId = requestAnimationFrame(tick);
      };
      tick();

      await new Promise((res) => {
        let timed = false;
        const to = setTimeout(() => { timed = true; res(); }, STIM_MAX_MS);
        pending = (ev) => {
          if (timed) return;
          clearTimeout(to);
          const rt = Math.max(0, (ev && ev.timeStamp ? ev.timeStamp : performance.now()) - start);
          pending = null;
          res();
          trial.rt = rt;
          trial.falseStart = rt < 100;
          trial.lapse = rt >= LAPSE_MS;
          counter.textContent = Math.round(rt);
        };
      });
      cancelAnimationFrame(rafId);
      if (!running) break;

      if (trial.rt == null) { trial.lapse = true; trial.rt = STIM_MAX_MS; }
      if (trial.falseStart) {
        counter.textContent = "FS";
        Stage.feedback("FALSE START", "bad");
      } else if (trial.lapse) {
        Stage.feedback("LAPSE", "warn");
      } else {
        Stage.feedback(Math.round(trial.rt) + " ms", "ok");
      }
      results.push(trial);
      await clampedWait(1000, () => !running);
    }

    document.removeEventListener("keydown", keyHandler);
    container.removeEventListener("pointerdown", respond);
    quitBtn.removeEventListener("click", onQuit);
    counter.remove(); fix.remove();
    env.dispose();

    const valid = results.filter((r) => !r.falseStart);
    const rts = valid.map((r) => r.rt);
    const lapses = valid.filter((r) => r.lapse).length;
    const falseStarts = results.filter((r) => r.falseStart).length;
    const metrics = {
      nTrials: results.length,
      lapseThresholdMs: LAPSE_MS,
      medianRT: rts.length ? Math.round(CL.median(rts)) : null,
      meanRecipRT: rts.length ? Math.round(1000 * CL.median(rts.map((r) => 1 / r))) : null,
      lapses,
      lapseRate: valid.length ? lapses / valid.length : null,
      falseStarts,
    };
    // trial-level data: enables RT distribution / ex-Gaussian analysis
    const trials = results.map((r) => ({
      rt: Math.round(r.rt), falseStart: r.falseStart, lapse: r.lapse,
    }));
    return { metrics, difficulty: null, trials };
  }

  function clampedWait(ms, cancelled) {
    return CL.wait(ms, cancelled);
  }

  TaskRegistry.register({
    id: "pvt",
    name: "PVT — Psychomotor Vigilance",
    domain: "reaction",
    source: "Dinges & Powell (1985); PVT-B: Basner et al. (2011)",
    usesDifficulty: false,
    run,
  });
})();

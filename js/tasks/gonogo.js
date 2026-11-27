/* ============================================================
 * CortexLab — tasks/gonogo.js
 * Go / No-Go — sustained attention & inhibitory control.
 * Canonical continuous-performance paradigm used in CPT
 * assessments; ~25% no-go trials with fixed ISI for assessment.
 * Training version adapts stimulus rate (ISI 1.6s -> 0.55s).
 * difficulty = trial rate = 1/ISI (higher = harder).
 *
 * Registered twice:
 *   'gonogo'         — adaptive training task
 *   'gonogo_assess'  — fixed-parameter baseline (3 min)
 * ============================================================ */
(function () {
  "use strict";

  async function run(container, opts = {}) {
    consecOk = 0;
    const assess = opts.mode === "assess";
    const durMs = assess ? 3 * 60 * 1000 : 6 * 60 * 1000;

    let isi = assess ? 1.15 : (opts.difficulty ? 1 / opts.difficulty : 1.3);
    isi = Math.max(0.55, Math.min(1.7, isi));

    const STIM_MS = 0.8;
    const env = ThreeEnv(container, { camZ: 10 });
    env.scene.add(new THREE.AmbientLight(0xffffff, .7));
    const dl = new THREE.DirectionalLight(0xffffff, 1.2);
    dl.position.set(4, 6, 9);
    env.scene.add(dl);

    const goMat = new THREE.MeshStandardMaterial({ color: 0x3ecf8e, roughness: .35,
      emissive: 0x1d5c40, emissiveIntensity: 1 });
    const nogoMat = new THREE.MeshStandardMaterial({ color: 0xff5d6c, roughness: .35,
      emissive: 0x7c1f28, emissiveIntensity: 1 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.15, 26, 26), goMat);
    sphere.visible = false;
    env.scene.add(sphere);

    const fix = document.createElement("div");
    fix.className = "stage-msg";
    fix.style.cssText = "pointer-events:none; gap:0;";
    fix.innerHTML = `<div style="color:var(--dim);font-size:24px;">+</div>`;
    container.appendChild(fix);

    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    let pendingResp = null;
    function keyHandler(e) {
      if (e.code === "Space") { e.preventDefault(); if (pendingResp) pendingResp(e); }
    }
    document.addEventListener("keydown", keyHandler);
    container.addEventListener("pointerdown", (e) => { if (pendingResp) pendingResp(e); });

    await Stage.msg({
      title: assess ? "Go/No-Go — Baseline (3 min)" : "Go/No-Go — Inhibition Training",
      body:
        `Press <kbd>Space</kbd> (or click) when a <b style="color:#3ecf8e">GREEN</b> sphere appears.<br>` +
        `Withhold when it is <b style="color:#ff5d6c">RED</b>.<br><br>` +
        `Hits = speed; withholding on red = inhibitory control. In training, stimulus rate ` +
        `increases as your control improves.`,
      cta: "Begin",
    });

    let hits = 0, commission = 0, omission = 0, nogoOk = 0, nogoTot = 0, goTot = 0;
    const rts = [], trials = [];
    const t0 = performance.now();

    while (running) {
      const elapsed = performance.now() - t0;
      if (elapsed >= durMs) break;
      Stage.progress(elapsed / durMs);
      Stage.hud([["Time left", Math.ceil((durMs - elapsed) / 1000) + "s"],
        ["Rate", (1 / isi).toFixed(2) + "/s"],
        ["Commission", String(commission)]]);

      // blank ISI
      await wait(CL.rand(isi * 0.7, isi * 1.3) * 1000, () => !running);
      if (!running) break;

      const isGo = Math.random() < 0.75;
      sphere.material = isGo ? goMat : nogoMat;
      sphere.visible = true;
      // onset anchored to the frame that paints the sphere
      const start = await CL.nextFrame(env);

      let responded = false, rt = null, done = false;
      const result = await new Promise((res) => {
        pendingResp = (ev) => {
          if (done) return;
          done = true;
          responded = true;
          rt = Math.max(0, (ev && ev.timeStamp ? ev.timeStamp : performance.now()) - start);
          pendingResp = null;
          res();
        };
        setTimeout(() => {
          if (!done) { done = true; pendingResp = null; res(); }
        }, STIM_MS * 1000);
      });
      sphere.visible = false;
      if (!running) break;

      if (isGo) {
        goTot++;
        if (responded && rt >= 100) { hits++; rts.push(rt); Stage.feedback(Math.round(rt) + " ms", "ok"); }
        else if (responded) { Stage.feedback("FALSE START", "warn"); }
        else { omission++; Stage.feedback("MISS", "bad"); }
      } else {
        nogoTot++;
        if (responded) { commission++; Stage.feedback("COMMISSION", "bad"); }
        else { nogoOk++; Stage.feedback("WITHHELD ✓", "ok"); }
      }

      trials.push({ go: isGo, responded,
        rt: responded && rt != null ? Math.round(rt) : null });

      // adaptive: 2 consecutive fully-correct trials -> faster
      if (!assess) {
        const trialOk = isGo ? (responded && rt >= 100) : !responded;
        if (trialOk) {
          consecOk++;
          if (consecOk >= 2) { isi = Math.max(0.55, isi * 0.92); consecOk = 0; }
        } else {
          consecOk = 0;
          isi = Math.min(1.7, isi * 1.12);
        }
      }
      await wait(250, () => !running);
    }

    document.removeEventListener("keydown", keyHandler);
    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    fix.remove();
    env.dispose();

    // signal detection: hits on Go trials, false alarms = commission errors
    const sd = goTot && nogoTot ? CL.dprime(hits, goTot, commission, nogoTot) : null;
    const metrics = {
      nTrials: goTot + nogoTot,
      medianRT: rts.length ? Math.round(CL.median(rts)) : null,
      omissionRate: goTot ? omission / goTot : null,
      commissionRate: nogoTot ? commission / nogoTot : null,
      discriminability: nogoTot && goTot
        ? Math.round(((hits / goTot) - (commission / Math.max(1, nogoTot))) * 100) / 100 : null,
      dprime: sd ? sd.dprime : null,      // sensitivity (higher = better)
      biasC: sd ? sd.biasC : null,        // response bias (negative = liberal/fast)
    };
    return { metrics, difficulty: assess ? null : Math.round((1 / isi) * 100) / 100, trials };
  }

  let consecOk = 0;
  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "gonogo",
    name: "Go/No-Go Inhibition",
    domain: "focus",
    source: "CPT Go/No-Go paradigm (Rosvold et al. 1956)",
    usesDifficulty: true,
    defaultDifficulty: 0.85,
    run,
  });

  TaskRegistry.register({
    id: "gonogo_assess",
    name: "Go/No-Go — Baseline",
    domain: "focus",
    source: "CPT Go/No-Go paradigm (Rosvold et al. 1956)",
    usesDifficulty: false,
    run: (c, o) => run(c, { ...o, mode: "assess" }),
  });
})();

/* ============================================================
 * CortexLab — tasks/ufov.js
 * Speed-of-Processing / Useful Field of View (UFOV) style task.
 *   Ball et al. (2002) JAMA — ACTIVE trial; Edwards et al. (2017).
 * Dual simultaneous judgement:
 *   1) CENTRAL: identify the fixation object (box vs torus)
 *   2) PERIPHERAL: locate the flashed target on an 8-position ring
 * Stimulus duration adapts (psychophysical threshold) — the exact
 * quantity trained in ACTIVE speed-of-processing exercises.
 * difficulty metric = processing speed = 1000/duration(ms).
 * ============================================================ */
(function () {
  "use strict";

  const N_TRIALS = 24;
  const RING = 5.2;

  async function run(container, opts = {}) {
    let dur = opts.difficulty ? 1000 / opts.difficulty : 300; // ms, lower=harder
    dur = Math.max(16, Math.min(500, dur));
    const durHist = [];
    let consec = 0;

    const env = ThreeEnv(container, { camZ: 11 });

    env.scene.add(new THREE.AmbientLight(0xffffff, .6));
    const dl = new THREE.DirectionalLight(0xffffff, 1);
    dl.position.set(4, 6, 9);
    env.scene.add(dl);

    // 8 ring positions (dim placeholder spheres)
    const geo = new THREE.SphereGeometry(.55, 20, 20);
    const dimMat = () => new THREE.MeshStandardMaterial({ color: 0x1c2436, roughness: .8 });
    const ringMats = [];
    const ring = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(geo, dimMat());
      s.position.set(Math.cos(a) * RING, Math.sin(a) * RING, 0);
      env.scene.add(s);
      ring.push(s);
      ringMats.push(s.material);
    }

    // central object: box OR torus
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1),
      new THREE.MeshStandardMaterial({ color: 0x4f8cff, roughness: .4 }));
    const torus = new THREE.Mesh(new THREE.TorusGeometry(.75, .3, 14, 40),
      new THREE.MeshStandardMaterial({ color: 0x37d2b2, roughness: .4 }));
    box.position.z = torus.position.z = 0;
    box.visible = torus.visible = false;
    env.scene.add(box, torus);

    const maskMat = new THREE.MeshStandardMaterial({ color: 0x9aa7bd, roughness: .3 });
    const masks = ring.map((s) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(.9, .9, .9), maskMat);
      m.position.copy(s.position);
      m.visible = false;
      env.scene.add(m);
      return m;
    });

    Stage.progress(0);
    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    await Stage.msg({
      title: "Speed of Processing (UFOV)",
      body:
        `Keep your eyes on the <b>center</b>. On every trial, two things happen at once:<br><br>` +
        `1. A central object appears — <b style="color:#7dabff">BOX</b> (press <kbd>Z</kbd>) or ` +
        `<b style="color:#56e2c3">RING</b> (press <kbd>M</kbd>).<br>` +
        `2. One of the 8 outer spheres flashes — then all positions are masked.<br><br>` +
        `Answer the center first, then <b>click the sphere</b> where the flash was. ` +
        `The flash gets faster as you improve — that threshold is your processing-speed score.`,
      cta: "Begin",
    });

    let stats = { central: 0, peripheral: 0, both: 0 };
    const trials = [];

    for (let i = 0; i < N_TRIALS && running; i++) {
      Stage.progress(i / N_TRIALS);
      Stage.hud([["Flash", Math.round(dur) + " ms"], ["Trial", `${i + 1}/${N_TRIALS}`],
        ["Speed score", Math.round(1000 / dur)]]);

      const isBox = Math.random() < .5;
      const target = CL.randInt(0, 7);

      // stimulus window: central + peripheral simultaneously
      // flash duration is measured from the frame that paints it
      (isBox ? box : torus).visible = true;
      ringMats[target].color.set(0xffb454);
      ringMats[target].emissive = new THREE.Color(0xffb454);
      ringMats[target].emissiveIntensity = 2;
      await CL.nextFrame(env);

      await wait(dur, () => !running);

      (isBox ? box : torus).visible = false;
      ringMats[target].color.set(0x1c2436);
      ringMats[target].emissiveIntensity = 0;

      // mask
      masks.forEach((m) => (m.visible = true));
      await wait(400, () => !running);
      masks.forEach((m) => (m.visible = false));
      if (!running) break;

      // 1) central response (5 s timeout = error, prevents deadlock)
      const centralOk = await new Promise((res) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; cleanup(); res(v); } };
        const to = setTimeout(() => finish(false), 5000);
        const handler = (e) => {
          if (e.code === "KeyZ") { e.preventDefault(); finish(isBox); }
          else if (e.code === "KeyM") { e.preventDefault(); finish(!isBox); }
        };
        function cleanup() { document.removeEventListener("keydown", handler); clearTimeout(to); }
        document.addEventListener("keydown", handler);
        Stage.hud([["Flash", Math.round(dur) + " ms"], ["Trial", `${i + 1}/${N_TRIALS}`],
          ["Answer center: Z = box, M = ring (5 s)"]]);
      });
      Stage.feedback(centralOk ? "✓" : "✗", centralOk ? "ok" : "bad");

      // 2) peripheral response — click or number key 1–8 (5 s timeout = miss)
      const periphOk = await new Promise((res) => {
        let done = false;
        const el = env.renderer.domElement;
        const finish = (v) => { if (!done) { done = true; cleanup(); res(v); } };
        const to = setTimeout(() => finish(false), 5000);
        function handler(e) {
          const rect = el.getBoundingClientRect();
          const mouse = new THREE.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1
          );
          const ray = new THREE.Raycaster();
          ray.setFromCamera(mouse, env.camera);
          const hit = ray.intersectObjects(ring)[0];
          if (hit) finish(ring.indexOf(hit.object) === target);
        }
        // keyboard alternative: keys 1–8 map to the ring positions
        const keyHandler = (e) => {
          const m = /^Digit([1-8])$/.exec(e.code);
          if (m) { e.preventDefault(); finish(parseInt(m[1], 10) - 1 === target); }
        };
        function cleanup() {
          el.removeEventListener("pointerdown", handler);
          document.removeEventListener("keydown", keyHandler);
          clearTimeout(to);
        }
        el.addEventListener("pointerdown", handler);
        document.addEventListener("keydown", keyHandler);
        Stage.hud([["Click the flashed sphere or press its number key 1–8 (5 s)"]]);
      });
      Stage.feedback(periphOk ? "LOCATED" : "MISSED", periphOk ? "ok" : "bad");
      trials.push({ centralOk, periphOk, durMs: Math.round(dur), target });

      if (centralOk) stats.central++;
      if (periphOk) stats.peripheral++;
      const bothOk = centralOk && periphOk;
      if (bothOk) stats.both++;

      // adaptive duration (lower = harder): 2 consecutive both-correct -> faster
      if (bothOk) {
        consec++;
        if (consec >= 2) { dur = Math.max(16, dur * 0.72); consec = 0; }
      } else {
        consec = 0;
        dur = Math.min(500, dur * 1.5);
      }
      durHist.push(dur);
      await wait(500, () => !running);
    }

    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    env.dispose();

    const finalDur = durHist.length > 4
      ? durHist.slice(4).reduce((a, b) => a + b, 0) / (durHist.length - 4) : dur;
    const speed = Math.round(1000 / Math.max(16, finalDur));
    const metrics = {
      nTrials: N_TRIALS,
      centralAcc: stats.central / N_TRIALS,
      peripheralAcc: stats.peripheral / N_TRIALS,
      bothAcc: stats.both / N_TRIALS,
      stimDurMs: Math.round(finalDur),
      speedScore: speed,
    };
    return { metrics, difficulty: speed, trials };
  }

  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "ufov",
    name: "Speed of Processing (UFOV)",
    domain: "reaction",
    source: "Ball et al. (2002) JAMA — ACTIVE trial; Edwards et al. (2017)",
    usesDifficulty: true,
    defaultDifficulty: 3.3, // ~300 ms
    run,
  });
})();

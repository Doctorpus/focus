/* ============================================================
 * CortexLab — tasks/periphery.js
 * Dual-task periphery training in the action-video-game tradition.
 *   Dye, Green & Bavelier (2009), Curr Dir Psychol Sci —
 *   action-game play reduces RT without accuracy cost and widens
 *   the attentional field (center + periphery divided attention).
 * Central arrow judgement + simultaneous peripheral target
 * localization among distractors. Adaptive: distractor set size.
 * difficulty = set size (2..7 distractors).
 * ============================================================ */
(function () {
  "use strict";

  const N_TRIALS = 28;
  const RING = 5.6;
  const STIM_MS = 260;

  async function run(container, opts = {}) {
    let setSize = Math.round(opts.difficulty || 2);
    setSize = Math.max(2, Math.min(7, setSize));

    const env = ThreeEnv(container, { camZ: 11 });
    env.scene.add(new THREE.AmbientLight(0xffffff, .6));
    const dl = new THREE.DirectionalLight(0xffffff, 1);
    dl.position.set(4, 6, 9);
    env.scene.add(dl);

    const geo = new THREE.SphereGeometry(.42, 18, 18);
    const discMat = () => new THREE.MeshStandardMaterial({ color: 0x1c2436, roughness: .8 });
    const slots = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(geo, discMat());
      s.position.set(Math.cos(a) * RING, Math.sin(a) * RING, 0);
      env.scene.add(s);
      slots.push(s);
    }

    // central arrow (made of two boxes)
    const arrowGrp = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.9, .34, .34),
      new THREE.MeshBasicMaterial({ color: 0xe8edf6 }));
    const headR = new THREE.Mesh(new THREE.ConeGeometry(.42, .8, 4),
      new THREE.MeshBasicMaterial({ color: 0xe8edf6 }));
    headR.rotation.z = -Math.PI / 2;
    headR.position.x = 1.25;
    const headL = new THREE.Mesh(new THREE.ConeGeometry(.42, .8, 4),
      new THREE.MeshBasicMaterial({ color: 0xe8edf6 }));
    headL.rotation.z = Math.PI / 2;
    headL.position.x = -1.25;
    arrowGrp.add(shaft, headR, headL);
    arrowGrp.visible = false;
    env.scene.add(arrowGrp);

    Stage.progress(0);
    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    await Stage.msg({
      title: "Peripheral Strike",
      body:
        `Fixate the <b>center</b> at all times. Each trial:<br><br>` +
        `1. A brief central arrow points <b>left</b> (press <kbd>←</kbd>) or <b>right</b> (press <kbd>→</kbd>).<br>` +
        `2. Simultaneously, ONE sphere on the outer ring lights up among ${setSize} distractors.<br><br>` +
        `Answer the arrow first, then <b>click the lit sphere</b>. Distractors increase as you improve — ` +
        `this widens your useful field of view, the mechanism by which action-game training speeds reactions ` +
        `(Dye, Green &amp; Bavelier, 2009).`,
      cta: "Begin",
    });

    let stats = { central: 0, periph: 0, both: 0 };
    let consec = 0;
    const trials = [];

    for (let i = 0; i < N_TRIALS && running; i++) {
      Stage.progress(i / N_TRIALS);
      Stage.hud([["Distractors", String(setSize)], ["Trial", `${i + 1}/${N_TRIALS}`]]);

      const arrowLeft = Math.random() < .5;
      const positions = CL.shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, setSize + 1);
      const targetPos = positions[0];

      arrowGrp.visible = true;
      headR.visible = !arrowLeft;
      headL.visible = arrowLeft;
      slots[targetPos].material.color.set(0xffb454);
      slots[targetPos].material.emissive = new THREE.Color(0xffb454);
      slots[targetPos].material.emissiveIntensity = 2.2;
      await CL.nextFrame(env); // flash measured from painted frame

      await wait(STIM_MS, () => !running);

      arrowGrp.visible = false;
      slots[targetPos].material.color.set(0x1c2436);
      slots[targetPos].material.emissiveIntensity = 0;
      if (!running) break;

      // central arrow response (5 s timeout = error)
      const centralOk = await new Promise((res) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; cleanup(); res(v); } };
        const to = setTimeout(() => finish(false), 5000);
        const handler = (e) => {
          if (e.code === "ArrowLeft") { e.preventDefault(); finish(arrowLeft); }
          else if (e.code === "ArrowRight") { e.preventDefault(); finish(!arrowLeft); }
        };
        function cleanup() { document.removeEventListener("keydown", handler); clearTimeout(to); }
        document.addEventListener("keydown", handler);
      });
      Stage.feedback(centralOk ? "✓" : "✗", centralOk ? "ok" : "bad");

      // peripheral response — click or number key 1–8 (5 s timeout = miss)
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
          const hit = ray.intersectObjects(slots)[0];
          if (hit) finish(slots.indexOf(hit.object) === targetPos);
        }
        // keyboard alternative: keys 1–8 map to the slot positions
        const keyHandler = (e) => {
          const m = /^Digit([1-8])$/.exec(e.code);
          if (m) { e.preventDefault(); finish(parseInt(m[1], 10) - 1 === targetPos); }
        };
        function cleanup() {
          el.removeEventListener("pointerdown", handler);
          document.removeEventListener("keydown", keyHandler);
          clearTimeout(to);
        }
        el.addEventListener("pointerdown", handler);
        document.addEventListener("keydown", keyHandler);
        Stage.hud([["Click the lit sphere or press its number key 1–8 (5 s)"]]);
      });
      Stage.feedback(periphOk ? "HIT" : "MISS", periphOk ? "ok" : "bad");
      trials.push({ centralOk, periphOk, setSize, targetPos, arrowLeft });

      if (centralOk) stats.central++;
      if (periphOk) stats.periph++;
      const bothOk = centralOk && periphOk;
      if (bothOk) stats.both++;

      if (bothOk) {
        consec++;
        if (consec >= 2) { setSize = Math.min(7, setSize + 1); consec = 0; }
      } else {
        consec = 0;
        setSize = Math.max(2, setSize - 1);
      }
      await wait(450, () => !running);
    }

    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    env.dispose();

    const metrics = {
      nTrials: N_TRIALS,
      centralAcc: stats.central / N_TRIALS,
      peripheralAcc: stats.periph / N_TRIALS,
      bothAcc: stats.both / N_TRIALS,
      finalSetSize: setSize,
    };
    return { metrics, difficulty: setSize, trials };
  }

  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "periphery",
    name: "Peripheral Strike",
    domain: "reaction",
    source: "Paradigm per Dye, Green & Bavelier (2009)",
    usesDifficulty: true,
    defaultDifficulty: 2,
    run,
  });
})();

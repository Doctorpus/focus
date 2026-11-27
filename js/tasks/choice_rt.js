/* ============================================================
 * CortexLab — tasks/choice_rt.js  (assessment only)
 * Four-choice Reaction Time. 40 trials, 4 spatially mapped keys.
 * Classical choice-RT paradigm (Hick-type) used to baseline
 * processing speed beyond simple vigilance.
 * ============================================================ */
(function () {
  "use strict";

  const KEYS = ["KeyD", "KeyF", "KeyJ", "KeyK"];
  const KEY_LABELS = ["D", "F", "J", "K"];
  const N_TRIALS = 40;

  async function run(container, opts = {}) {
    const env = ThreeEnv(container, { camZ: 9 });
    const geo = new THREE.SphereGeometry(0.9, 24, 24);
    const mats = [
      new THREE.MeshStandardMaterial({ color: 0x1a2232, roughness: .5 }),
      new THREE.MeshStandardMaterial({ color: 0x1a2232, roughness: .5 }),
      new THREE.MeshStandardMaterial({ color: 0x1a2232, roughness: .5 }),
      new THREE.MeshStandardMaterial({ color: 0x1a2232, roughness: .5 }),
    ];
    env.scene.add(new THREE.AmbientLight(0xffffff, .55));
    const dl = new THREE.DirectionalLight(0xffffff, 1.1);
    dl.position.set(3, 6, 8);
    env.scene.add(dl);

    const spheres = [];
    const X = [-4.2, -1.4, 1.4, 4.2];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(geo, mats[i]);
      s.position.set(X[i], 0, 0);
      env.scene.add(s);
      spheres.push(s);
    }

    // key labels
    const labels = document.createElement("div");
    labels.className = "stage-msg";
    labels.style.cssText = "pointer-events:none; justify-content:flex-end; padding-bottom:8%; gap:6px;";
    labels.innerHTML = `<div style="display:flex; gap:80px; color:var(--dim); font-size:13px;">` +
      KEY_LABELS.map((k) => `<kbd>${k}</kbd>`).join("") + `</div>`;
    container.appendChild(labels);

    Stage.progress(0);
    let pending = null;
    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    function keyHandler(e) {
      const idx = KEYS.indexOf(e.code);
      if (idx >= 0 && pending) { e.preventDefault(); pending(idx, e); }
    }
    document.addEventListener("keydown", keyHandler);
    const clickHandler = (e) => {
      const rect = env.renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const ray = new THREE.Raycaster();
      ray.setFromCamera(mouse, env.camera);
      const hit = ray.intersectObjects(spheres)[0];
      if (hit && pending) pending(spheres.indexOf(hit.object), e);
    };
    env.renderer.domElement.addEventListener("pointerdown", clickHandler);

    await Stage.msg({
      title: "Four-Choice Reaction Time",
      body:
        "One of the four spheres will flash <b style='color:#7dabff'>blue</b>. " +
        `Respond with the matching key: <kbd>D</kbd> <kbd>F</kbd> <kbd>J</kbd> <kbd>K</kbd> — or click the sphere. ` +
        `${N_TRIALS} trials. Accuracy matters as much as speed.`,
      cta: "Begin",
    });

    const rts = [], errs = [], trials = [];
    let correct = 0;

    for (let i = 0; i < N_TRIALS && running; i++) {
      Stage.progress(i / N_TRIALS);
      const target = CL.randInt(0, 3);
      await wait(CL.rand(1000, 2200), () => !running);
      if (!running) break;

      // onset anchored to the frame that paints the flash
      spheres[target].material.color.set(0x4f8cff);
      const start = await CL.nextFrame(env);
      let respTs = null;
      const idx = await new Promise((res) => {
        let answered = false;
        const to = setTimeout(() => { if (!answered) { answered = true; res(-1); } }, 2000);
        pending = (k, ev) => {
          if (answered) return;
          answered = true;
          clearTimeout(to);
          pending = null;
          respTs = ev && ev.timeStamp ? ev.timeStamp : performance.now();
          res(k);
        };
      });
      if (!running) break;
      const rt = respTs != null ? Math.max(0, respTs - start) : null;
      spheres[target].material.color.set(0x1a2232);

      if (idx === target) {
        correct++; rts.push(rt);
        Stage.feedback(Math.round(rt) + " ms", "ok");
      } else {
        errs.push(idx === -1 ? "miss" : "wrong");
        Stage.feedback(idx === -1 ? "MISS" : "WRONG KEY", "bad");
      }
      trials.push({ rt: rt == null ? null : Math.round(rt), key: idx, target,
        correct: idx === target });
      await wait(600, () => !running);
    }

    document.removeEventListener("keydown", keyHandler);
    env.renderer.domElement.removeEventListener("pointerdown", clickHandler);
    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    labels.remove();
    env.dispose();

    const metrics = {
      nTrials: N_TRIALS,
      medianRT: rts.length ? Math.round(CL.median(rts)) : null,
      accuracy: correct / N_TRIALS,
      intraSpread: rts.length > 3
        ? Math.round(d75(rts) - d25(rts)) : null,
    };
    return { metrics, difficulty: null, trials };
  }

  function d25(a) { return a.slice().sort((x, y) => x - y)[Math.floor(a.length * .25)]; }
  function d75(a) { return a.slice().sort((x, y) => x - y)[Math.floor(a.length * .75)]; }
  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "choice_rt",
    name: "Four-Choice RT",
    domain: "reaction",
    source: "Hick (1952) paradigm — assessment",
    usesDifficulty: false,
    run,
  });
})();

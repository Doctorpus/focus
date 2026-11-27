/* ============================================================
 * CortexLab — tasks/nback.js
 * Spatial n-back in 3D — adaptive working-memory load.
 *   Jaeggi et al. (2008) PNAS; Au et al. (2015) meta-analysis
 *   (Hedges' g ≈ 0.24, small-but-significant);
 *   Soveri et al. (2017) — strong near transfer (g ≈ 0.44).
 * A 3x3 lattice of nodes; respond when the lit node matches the
 * one from n steps earlier. n (1..3) and ISI adapt by accuracy.
 * difficulty = n level.
 * ============================================================ */
(function () {
  "use strict";

  const BLOCKS = 2;
  const TRIALS_PER_BLOCK = 22;

  async function run(container, opts = {}) {
    let n = Math.max(1, Math.min(3, Math.round(opts.difficulty || 1)));
    let isi = 2.0;
    const STIM_MS = 520;

    const env = ThreeEnv(container, { camZ: 12, fov: 55 });
    env.scene.add(new THREE.AmbientLight(0xffffff, .6));
    const dl = new THREE.DirectionalLight(0xffffff, 1);
    dl.position.set(5, 7, 10);
    env.scene.add(dl);

    // 3x3 lattice, slightly tilted for depth
    const nodes = [];
    const nodeGeo = new THREE.SphereGeometry(.34, 18, 18);
    const offMat = new THREE.MeshStandardMaterial({ color: 0x232d40, roughness: .7 });
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const m = new THREE.Mesh(nodeGeo, offMat.clone());
        m.position.set((c - 1) * 2.6, (1 - r) * 2.6, 0);
        env.scene.add(m);
        nodes.push(m);
      }
    }
    const gridGrp = new THREE.Group();
    env.scene.add(gridGrp);
    gridGrp.rotation.x = -0.28;
    nodes.forEach((nd) => gridGrp.attach(nd));

    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    let pendingResp = null;
    function keyHandler(e) {
      if (e.code === "Space") { e.preventDefault(); if (pendingResp) pendingResp(); }
    }
    document.addEventListener("keydown", keyHandler);
    container.addEventListener("pointerdown", () => { if (pendingResp) pendingResp(); });

    await Stage.msg({
      title: "Spatial N-Back",
      body:
        `A node lights up on the 3×3 lattice every ~${Math.round(isi * 1000)} ms.<br>` +
        `Press <kbd>Space</kbd> <b>only when the lit node matches the one from n steps back</b>.<br><br>` +
        `The level N adapts to your accuracy — up to 3-back. Working-memory load is the trainable variable ` +
        `(Jaeggi et al. 2008; Au et al. 2015).`,
      cta: "Begin",
    });

    let totals = { hits: 0, fa: 0, misses: 0, corrRej: 0 };
    let consecGood = 0;
    const blockResults = [], trials = [];

    for (let b = 0; b < BLOCKS && running; b++) {
      // build sequence with ~30% targets
      const seqLen = TRIALS_PER_BLOCK + n;
      const seq = [];
      for (let i = 0; i < seqLen; i++) {
        if (i >= n && Math.random() < 0.3) seq.push(seq[i - n]);
        else seq.push(CL.randInt(0, 8));
      }

      let blockHits = 0, blockFa = 0, blockTargets = 0;

      for (let i = 0; i < seqLen && running; i++) {
        const isTarget = i >= n && seq[i] === seq[i - n];
        if (isTarget) blockTargets++;
        Stage.hud([["Level", n + "-back"], ["Trial", `${Math.max(0, i - n + 1)}/${TRIALS_PER_BLOCK}`],
          ["Hits", String(totals.hits)], ["False alarms", String(totals.fa)]]);

        // response window during stimulus + brief tail
        let responded = false;
        pendingResp = () => { responded = true; };

        // light the node
        nodes[seq[i]].material.color.set(0x4f8cff);
        nodes[seq[i]].material.emissive = new THREE.Color(0x2a5ca8);
        nodes[seq[i]].material.emissiveIntensity = 1.4;

        await wait(STIM_MS, () => !running);

        nodes[seq[i]].material.color.set(0x232d40);
        nodes[seq[i]].material.emissiveIntensity = 0;
        if (!running) break;

        await wait(isi * 1000 - STIM_MS, () => !running);
        pendingResp = null;
        if (!running) break;

        if (isTarget) {
          if (responded) { totals.hits++; blockHits++; Stage.feedback("HIT ✓", "ok"); }
          else { totals.misses++; Stage.feedback("MISS", "bad"); }
        } else {
          if (responded) { totals.fa++; blockFa++; Stage.feedback("FALSE ALARM", "bad"); }
          else { totals.corrRej++; }
        }
        trials.push({ target: isTarget, responded });
      }
      if (!running) break;

      const blockAcc = blockTargets
        ? blockHits / blockTargets : 1;
      blockResults.push({ n, hits: blockHits, fa: blockFa, targets: blockTargets });

      // adaptive n (between blocks)
      const faRate = blockFa / Math.max(1, TRIALS_PER_BLOCK - blockTargets);
      const good = blockAcc >= 0.8 && faRate <= 0.15;
      if (good) {
        consecGood++;
        if (consecGood >= 1 && n < 3) { n++; consecGood = 0; }
      } else if (blockAcc < 0.6 && n > 1) {
        n--;
        consecGood = 0;
      }
    }

    document.removeEventListener("keydown", keyHandler);
    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    env.dispose();

    const nTargets = totals.hits + totals.misses;
    const nNon = totals.fa + totals.corrRej;
    // signal detection with log-linear correction (Stanislaw & Todorov 1999)
    const sd = nTargets && nNon ? CL.dprime(totals.hits, nTargets, totals.fa, nNon) : null;
    const metrics = {
      nLevel: n,
      hitRate: nTargets ? Math.round((totals.hits / nTargets) * 100) / 100 : null,
      faRate: nNon ? Math.round((totals.fa / nNon) * 100) / 100 : null,
      overallAcc: Math.round(((totals.hits + totals.corrRej) /
        Math.max(1, totals.hits + totals.fa + totals.misses + totals.corrRej)) * 100) / 100,
      dprime: sd ? sd.dprime : null,      // sensitivity (higher = better)
      biasC: sd ? sd.biasC : null,        // response bias (negative = liberal)
      blocks: blockResults,
    };
    return { metrics, difficulty: n, trials };
  }

  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "nback",
    name: "Spatial N-Back",
    domain: "focus",
    source: "Jaeggi et al. (2008); Au et al. (2015); Soveri et al. (2017)",
    usesDifficulty: true,
    defaultDifficulty: 1,
    run,
  });
})();

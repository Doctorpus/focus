/* ============================================================
 * CortexLab — tasks/mot.js
 * 3D Multiple Object Tracking (3D-MOT).
 *   Faubert & Sidebottom (2012) — NeuroTracker paradigm.
 * 8 spheres, 4 become targets, all move & collide inside a
 * virtual volume, then the 4 targets must be identified.
 * Adaptive speed threshold via 1-up-2-down staircase
 * (~70.7% convergence, Levitt 1971) — the standard outcome
 * measure in Faubert lab studies.
 * difficulty = speed threshold (higher = harder).
 * ============================================================ */
(function () {
  "use strict";

  const N_OBJECTS = 8;
  const N_TARGETS = 4;
  const N_TRIALS = 8;
  const TRACK_SEC = 8;
  const RADIUS = 4.6;      // tracking volume (sphere)
  const OBJ_R = 0.55;

  async function run(container, opts = {}) {
    const stair = Engine.makeStaircase({
      start: opts.difficulty || 1.0,
      min: 0.5, max: 3.5,
      stepBig: 0.15, stepSmall: 0.1,
    });

    const env = ThreeEnv(container, { camZ: 13, fov: 55 });
    env.scene.add(new THREE.AmbientLight(0xffffff, .7));
    const dl = new THREE.DirectionalLight(0xffffff, 1);
    dl.position.set(5, 8, 10);
    env.scene.add(dl);

    // translucent volume boundary
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(RADIUS + OBJ_R, 32, 32),
      new THREE.MeshBasicMaterial({ color: 0x223048, wireframe: true, transparent: true, opacity: .28 })
    );
    env.scene.add(shell);

    const geo = new THREE.SphereGeometry(OBJ_R, 22, 22);
    const whiteProto = new THREE.MeshStandardMaterial({ color: 0xcdd6e4, roughness: .45 });
    const greenProto = new THREE.MeshStandardMaterial({ color: 0x37d2b2, roughness: .35,
      emissive: 0x1a6e5d, emissiveIntensity: .8 });

    // each object owns its materials: selection must never recolor all spheres
    const objs = [];
    for (let i = 0; i < N_OBJECTS; i++) {
      const m = new THREE.Mesh(geo, whiteProto.clone());
      env.scene.add(m);
      objs.push({ mesh: m, v: new THREE.Vector3(), white: m.material, green: greenProto.clone() });
    }

    let selection = new Set();
    let phase = "idle";
    let targets = [];

    function placeObjects() {
      // non-overlapping start positions
      const pts = [];
      let guard = 0;
      while (pts.length < N_OBJECTS && guard++ < 4000) {
        const p = randInSphere(RADIUS - OBJ_R - .3);
        if (pts.every((q) => q.distanceTo(p) > OBJ_R * 3.1)) pts.push(p);
      }
      objs.forEach((o, i) => {
        o.mesh.position.copy(pts[i % pts.length]);
        const dir = new THREE.Vector3(CL.rand(-1, 1), CL.rand(-1, 1), CL.rand(-1, 1)).normalize();
        o.v.copy(dir.multiplyScalar(2 * stair.value));
      });
    }

    function randInSphere(r) {
      const v = new THREE.Vector3(CL.rand(-1, 1), CL.rand(-1, 1), CL.rand(-1, 1));
      return v.normalize().multiplyScalar(Math.cbrt(Math.random()) * r);
    }

    // per-frame movement + elastic collisions with volume boundary
    env.onFrame((_, dtMs) => {
      const dt = Math.min(.05, dtMs / 1000);
      if (phase !== "track") return;
      for (const o of objs) {
        o.mesh.position.addScaledVector(o.v, dt);
        const d = o.mesh.position.length();
        if (d > RADIUS - OBJ_R) {
          const n = o.mesh.position.clone().normalize();
          o.v.sub(n.multiplyScalar(2 * o.v.dot(n)));
          o.mesh.position.setLength(RADIUS - OBJ_R);
        }
      }
      // object-object elastic push
      for (let i = 0; i < objs.length; i++) {
        for (let j = i + 1; j < objs.length; j++) {
          const a = objs[i].mesh.position, b = objs[j].mesh.position;
          const dist = a.distanceTo(b);
          if (dist < OBJ_R * 2.1) {
            const n = b.clone().sub(a).normalize();
            objs[i].v.sub(n.clone().multiplyScalar(objs[i].v.dot(n)));
            const push = (OBJ_R * 2.1 - dist) / 2;
            a.addScaledVector(n, -push);
            b.addScaledVector(n, push);
          }
        }
      }
    });

    // selection clicks
    const clickHandler = (e) => {
      if (phase !== "respond") return;
      const rect = env.renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const ray = new THREE.Raycaster();
      ray.setFromCamera(mouse, env.camera);
      const hit = ray.intersectObjects(objs.map((o) => o.mesh))[0];
      if (!hit) return;
      const idx = objs.findIndex((o) => o.mesh === hit.object);
      if (selection.has(idx)) selection.delete(idx);
      else if (selection.size < N_TARGETS) selection.add(idx);
      objs.forEach((o, i) => {
        o.mesh.material.color.set(selection.has(i) ? 0x4f8cff : 0xcdd6e4);
        o.mesh.material.emissive = new THREE.Color(selection.has(i) ? 0x2a5ca8 : 0x000000);
        o.mesh.material.emissiveIntensity = selection.has(i) ? .9 : 0;
      });
      Stage.hud([["Selected", `${selection.size}/${N_TARGETS}`],
        ["Confirm with Space"]]);
    };
    env.renderer.domElement.addEventListener("pointerdown", clickHandler);

    let running = true;
    const onQuit = () => { running = false; };
    document.getElementById("stageQuit").addEventListener("click", onQuit);

    await Stage.msg({
      title: "3D Multiple Object Tracking",
      body:
        `${N_OBJECTS} spheres drift inside a virtual volume. Each trial:<br><br>` +
        `1. <b>${N_TARGETS}</b> spheres highlight <b style="color:#56e2c3">green</b> — memorize them.<br>` +
        `2. They turn white and <b>everything starts moving</b>. Keep tracking your 4.<br>` +
        `3. Motion stops — click your ${N_TARGETS} targets, press <kbd>Space</kbd> to confirm.<br><br>` +
        `Speed adapts to your threshold, exactly as in Faubert's 3D-MOT protocols.`,
      cta: "Begin",
    });

    let correct = 0;
    const speeds = [], trials = [];

    for (let t = 0; t < N_TRIALS && running; t++) {
      Stage.progress(t / N_TRIALS);
      Stage.hud([["Speed", stair.value.toFixed(2)], ["Trial", `${t + 1}/${N_TRIALS}`]]);

      phase = "idle";
      placeObjects();
      targets = CL.shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, N_TARGETS);
      objs.forEach((o) => {
        o.mesh.material = o.white;
        o.white.color.set(0xcdd6e4);
        o.white.emissive = new THREE.Color(0x000000);
        o.white.emissiveIntensity = 0;
      });
      targets.forEach((i) => {
        objs[i].mesh.material = objs[i].green;
      });

      // highlight phase
      await wait(2500, () => !running);
      if (!running) break;
      targets.forEach((i) => {
        objs[i].mesh.material = objs[i].white;
      });

      // tracking phase
      phase = "track";
      await wait(TRACK_SEC * 1000, () => !running);
      phase = "idle";
      if (!running) break;

      // response phase
      selection = new Set();
      phase = "respond";
      Stage.hud([["Selected", `0/${N_TARGETS}`], ["Click your targets, Space = confirm"]]);
      await new Promise((res) => {
        const handler = (e) => {
          if (e.code === "Space") {
            e.preventDefault();
            document.removeEventListener("keydown", handler);
            res();
          }
        };
        document.addEventListener("keydown", handler);
      });
      if (!running) break;
      phase = "idle";

      const hitCount = [...selection].filter((i) => targets.includes(i)).length;
      const acc = hitCount / N_TARGETS;
      if (acc === 1) correct++;
      trials.push({ hits: hitCount, nTargets: N_TARGETS, speed: Math.round(stair.value * 100) / 100 });
      Stage.feedback(`${hitCount}/${N_TARGETS} correct`, acc === 1 ? "ok" : acc >= 2 ? "warn" : "bad");

      // reveal targets
      targets.forEach((i) => {
        objs[i].mesh.material.color.set(0x37d2b2);
        objs[i].mesh.material.emissive = new THREE.Color(0x1a6e5d);
        objs[i].mesh.material.emissiveIntensity = .8;
      });

      // 1-up-2-down staircase on speed
      stair.record(acc >= 0.75); // criterion: >=3/4 targets
      speeds.push(stair.value);
      await wait(1400, () => !running);
    }

    env.renderer.domElement.removeEventListener("pointerdown", clickHandler);
    document.getElementById("stageQuit").removeEventListener("click", onQuit);
    env.dispose();

    const finalSpeed = Math.round(stair.final() * 100) / 100;
    const metrics = {
      nTrials: N_TRIALS,
      perfectTrials: correct,
      meanAcc: Math.round((correct / Math.max(1, N_TRIALS)) * 100) / 100,
      finalSpeed,
    };
    return { metrics, difficulty: finalSpeed, trials };
  }

  function wait(ms, cancelled) { return CL.wait(ms, cancelled); }

  TaskRegistry.register({
    id: "mot",
    name: "3D-MOT — Multiple Object Tracking",
    domain: "focus",
    source: "Faubert & Sidebottom (2012); staircase per Levitt (1971)",
    usesDifficulty: true,
    defaultDifficulty: 1.0,
    run,
  });
})();

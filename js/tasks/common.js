/* ============================================================
 * CortexLab — tasks/common.js
 * Shared runtime: full-screen Stage UI + Three.js environment.
 * ============================================================ */
(function () {
  "use strict";

  const stageBody = () => document.getElementById("stageBody");

  /* ---------------- Stage: user-facing overlay helpers ---------------- */
  const Stage = {
    show(title) {
      document.getElementById("stage").classList.remove("hidden");
      document.getElementById("stageTitle").textContent = title;
      document.getElementById("stageStep").textContent = "";
      this.clear();
    },
    hide() {
      document.getElementById("stage").classList.add("hidden");
      this.clear();
    },
    step(txt) { document.getElementById("stageStep").textContent = txt; },

    clear() {
      stageBody().innerHTML = "";
      this.hud([]);
      this.progress(0);
    },

    /* Informational screen. Resolves on button click / Space / Enter. */
    msg({ title, body, cta = "Start", auto = 0 }) {
      return new Promise((res) => {
        const wrap = document.createElement("div");
        wrap.className = "stage-msg";
        wrap.innerHTML = `<h2>${title}</h2><p>${body}</p>`;
        let btn = null;
        if (!auto) {
          btn = document.createElement("button");
          btn.className = "btn";
          btn.textContent = cta;
          wrap.appendChild(btn);
        }
        stageBody().appendChild(wrap);
        const done = () => {
          document.removeEventListener("keydown", key);
          wrap.remove();
          res();
        };
        const key = (e) => {
          if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); done(); }
        };
        if (btn) btn.onclick = done;
        document.addEventListener("keydown", key);
        if (auto) setTimeout(done, auto);
      });
    },

    /* Big 3-2-1 countdown */
    countdown(n = 3) {
      return new Promise((res) => {
        const wrap = document.createElement("div");
        wrap.className = "stage-msg";
        const el = document.createElement("div");
        el.className = "big-num";
        wrap.appendChild(el);
        stageBody().appendChild(wrap);
        let i = n;
        el.textContent = i;
        const iv = setInterval(() => {
          i--;
          if (i <= 0) { clearInterval(iv); wrap.remove(); res(); }
          else el.textContent = i;
        }, 800);
      });
    },

    /* HUD chips: [["Median RT", "342 ms"], ...] */
    hud(pairs) {
      let el = stageBody().querySelector(".hud");
      if (!pairs.length) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement("div"); el.className = "hud"; stageBody().appendChild(el); }
      el.innerHTML = pairs.map(([k, v]) => `<span>${k}: <b>${v}</b></span>`).join("");
    },

    /* Transient big feedback text: ok | bad */
    feedback(text, cls) {
      let el = stageBody().querySelector(".feedback");
      if (!el) { el = document.createElement("div"); el.className = "feedback"; stageBody().appendChild(el); }
      el.textContent = text;
      el.style.color = cls === "bad" ? "var(--bad)" : cls === "warn" ? "var(--warn)" : "var(--good)";
      el.classList.remove("show");
      void el.offsetWidth; // restart animation
      el.classList.add("show");
    },

    progress(p) {
      let bar = stageBody().querySelector(".blockbar");
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "blockbar";
        bar.innerHTML = "<i></i>";
        stageBody().appendChild(bar);
      }
      bar.querySelector("i").style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + "%";
    },
  };

  /* ---------------- Three.js environment ---------------- */
  function ThreeEnv(container, opts = {}) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.className = "scene";
    container.insertBefore(renderer.domElement, container.firstChild);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(opts.bg || 0x05070c);

    const camera = new THREE.PerspectiveCamera(
      opts.fov || 62, container.clientWidth / container.clientHeight, 0.1, 200
    );
    camera.position.z = opts.camZ || 10;

    let frameCbs = [];
    let raf = null;
    let disposed = false;
    let lastT = 0;
    function loop(t) {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      const dt = lastT ? Math.min(100, t - lastT) : 16;
      lastT = t;
      for (const cb of frameCbs.slice()) cb(t, dt);
      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(loop);

    function onResize() {
      if (disposed) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    }
    window.addEventListener("resize", onResize);

    return {
      scene, camera, renderer,
      onFrame(cb) { frameCbs.push(cb); },
      offFrame(cb) { frameCbs = frameCbs.filter((f) => f !== cb); },
      dispose() {
        disposed = true;
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) {
            (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
          }
        });
        renderer.domElement.remove();
        renderer.dispose();
      },
    };
  }

  /* ---------------- shared math helpers ---------------- */
  function median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  /* Inverse normal CDF (Acklam's rational approximation, |err| < 1.15e-9). */
  function probit(p) {
    const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
      1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
      6.680131188771972e+01, -1.328068155288572e+01];
    const c = [-7.784894993002960e-03, -3.223964580411365e-01, -2.400758277161838e+00,
      -2.549732539343734e+00, 4.374664141513968e+00, 2.938163982698783e+00];
    const d = [7.784695709041462e-03, 3.224671257799984e-01, 2.445134137142996e+00,
      3.754408661907416e+00];
    const pl = 0.02425, ph = 1 - pl;
    if (p <= 0 || p >= 1) return NaN;
    let q, r;
    if (p < pl) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > ph) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  /* Signal-detection d' and response bias c with log-linear correction
   * (Stanislaw & Todorov 1999) so 0% and 100% rates stay finite. */
  function dprime(hits, targets, falseAlarms, nontargets) {
    const H = (hits + 0.5) / (targets + 1);
    const F = (falseAlarms + 0.5) / (nontargets + 1);
    const zH = probit(H), zF = probit(F);
    if (isNaN(zH) || isNaN(zF)) return null;
    return { dprime: Math.round((zH - zF) * 100) / 100, biasC: Math.round(-0.5 * (zH + zF) * 100) / 100 };
  }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function sample(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---- timing helpers (precision matters for RT measurement) ----
   * nextFrame(env): resolves with the rAF timestamp of the frame that
   *   will actually paint a stimulus change just made. Anchoring onset
   *   here removes the 0–1 frame (up to ~17 ms @ 60 Hz) error you get
   *   from timestamping at flip time.
   * wait(ms, cancelled): precise single setTimeout (±4 ms) instead of
   *   30–50 ms interval polling; a 100 ms interval watches cancellation
   *   so Quit stays responsive.
   * Responses should prefer e.timeStamp (same monotonic clock as
   * performance.now) — it avoids handler-scheduling jitter. */
  function nextFrame(env) {
    return new Promise((res) => {
      const cb = (t) => { env.offFrame(cb); res(t); };
      env.onFrame(cb);
    });
  }
  function wait(ms, cancelled) {
    return new Promise((res) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(to); clearInterval(iv);
        res();
      };
      const to = setTimeout(finish, ms);
      const iv = setInterval(() => { if (cancelled && cancelled()) finish(); }, 60);
    });
  }

  window.Stage = Stage;
  window.ThreeEnv = ThreeEnv;
  window.CL = { median, rand, randInt, sample, shuffle, nextFrame, wait, probit, dprime };
})();

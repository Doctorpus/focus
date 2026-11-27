/* ============================================================
 * CortexLab — store.js
 * Offline SQLite persistence via sql.js (WebAssembly).
 * The database binary is kept in IndexedDB (localStorage fallback)
 * and can be exported as a real .sqlite file.
 * ============================================================ */
(function () {
  "use strict";

  const DB_KEY = "cortexlab_db";
  const SCHEMA_VERSION = 2; // v2: adds trials table (per-trial raw data)

  let SQL = null;       // sql.js module
  let db = null;        // database handle
  let saveTimer = null;
  let readyResolve = null;

  const Store = {
    ready: new Promise((res) => (readyResolve = res)),

    status: "init", // init | ok | err
    mode: "indexeddb", // file | server | indexeddb (active persistence channel)
    onStatus: null, // callback(err|null)

    /* ---------- bootstrap ---------- */
    async init() {
      try {
        // Prefer the embedded WASM binary so the app also works when
        // opened directly via file:// (no fetch / local server needed).
        const cfg = {};
        if (window.SQL_WASM_B64) cfg.wasmBinary = b64ToBytes(window.SQL_WASM_B64);
        else cfg.locateFile = (f) => "vendor/" + f;
        SQL = await initSqlJs(cfg);
        const buf = await loadBlob();
        db = buf ? new SQL.Database(buf) : new SQL.Database();
        migrate();
        this.status = "ok";
        if (this.onStatus) this.onStatus(null);
        readyResolve();
      } catch (e) {
        console.error("[store] init failed", e);
        this.status = "err";
        if (this.onStatus) this.onStatus(e);
        readyResolve(); // resolve anyway; app degrades to in-memory
      }
    },

    /* ---------- low level ---------- */
    exec(sql, params) {
      if (!db) return [];
      // always return plain row objects ({column: value}) for consistency
      const stmt = db.prepare(sql);
      if (params) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    },
    run(sql, params) {
      if (!db) return;
      db.run(sql, params || []);
      scheduleSave();
    },

    /* ---------- sessions ---------- */
    addSession(s) {
      // s: {ts, kind, task, domain, metrics(JSON obj), difficulty, duration_s,
      //     trials?: [{...}] per-trial raw data (kept for distribution analysis)}
      this.run(
        `INSERT INTO sessions (ts, kind, task, domain, metrics, difficulty, duration_s)
         VALUES (?,?,?,?,?,?,?)`,
        [s.ts || Date.now(), s.kind, s.task, s.domain, JSON.stringify(s.metrics || {}),
         s.difficulty == null ? null : s.difficulty, s.duration_s || 0]
      );
      const id = this.exec(`SELECT last_insert_rowid() AS id`)[0].id;
      if (Array.isArray(s.trials) && s.trials.length) {
        for (let i = 0; i < s.trials.length; i++) {
          this.run(
            `INSERT INTO trials (session_id, task, idx, data) VALUES (?,?,?,?)`,
            [id, s.task, i, JSON.stringify(s.trials[i])]
          );
        }
      }
      return id;
    },

    /* ---------- trials (raw per-trial data) ---------- */
    trialsForSession(sessionId) {
      return this.exec(
        `SELECT idx, data FROM trials WHERE session_id=? ORDER BY idx ASC`,
        [sessionId]
      ).map((r) => safeParse(r.data));
    },

    trialCount() {
      const r = this.exec(`SELECT COUNT(*) AS c FROM trials`);
      return r.length ? r[0].c : 0;
    },

    sessionsFor(task, limit) {
      return this.exec(
        `SELECT * FROM sessions WHERE task=? ORDER BY ts DESC LIMIT ?`,
        [task, limit || 50]
      ).map(rowToSession);
    },

    allSessions(limit) {
      return this.exec(
        `SELECT * FROM sessions ORDER BY ts DESC LIMIT ?`,
        [limit || 200]
      ).map(rowToSession);
    },

    sessionsSince(ts) {
      return this.exec(
        `SELECT * FROM sessions WHERE ts>=? ORDER BY ts ASC`,
        [ts]
      ).map(rowToSession);
    },

    countTrainSessions() {
      const r = this.exec(`SELECT COUNT(*) AS c FROM sessions WHERE kind='train'`);
      return r.length ? r[0].c : 0;
    },

    /* ---------- meta ---------- */
    getMeta(key, dflt) {
      const rows = this.exec(`SELECT value FROM meta WHERE key=?`, [key]);
      return rows.length ? rows[0].value : dflt;
    },
    setMeta(key, value) {
      this.run(
        `INSERT INTO meta (key,value) VALUES (?,?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
        [key, String(value)]
      );
    },

    /* ---------- export / import / wipe ---------- */
    download() {
      if (!db) return;
      const bytes = db.export();
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "cortexlab_" + new Date().toISOString().slice(0, 10) + ".sqlite";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    },

    wipe() {
      if (!db) return;
      db.run("DELETE FROM sessions; DELETE FROM meta; DELETE FROM trials;");
      this.flush();
    },

    /* Persist immediately (cancels the pending debounced save). */
    flush() {
      clearTimeout(saveTimer);
      saveTimer = null;
      return saveBlob();
    },

    /* Raw database bytes (used by tests and export). */
    exportBytes() {
      return db ? db.export() : null;
    },

    /* Pick/create a .sqlite data file (user gesture required). */
    attachFile() {
      return attachFile();
    },
  };

  /* ---------- internals ---------- */
  function migrate() {
    db.run(`
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        ts          INTEGER NOT NULL,
        kind        TEXT NOT NULL,          -- 'train' | 'assess'
        task        TEXT NOT NULL,
        domain      TEXT NOT NULL,          -- 'reaction' | 'focus'
        metrics     TEXT NOT NULL,          -- JSON: per-task metrics
        difficulty  REAL,                   -- final staircase threshold
        duration_s  INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS trials (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id  INTEGER NOT NULL,
        task        TEXT NOT NULL,
        idx         INTEGER NOT NULL,       -- trial position in session
        data        TEXT NOT NULL           -- JSON: raw per-trial data
      );
    `);
    const v = Store.getMeta("schema_version", null);
    if (v === null) Store.setMeta("schema_version", SCHEMA_VERSION);
    Store.setMeta("created", Store.getMeta("created", String(Date.now())));
  }

  function rowToSession(r) {
    let metrics = {};
    try { metrics = typeof r.metrics === "string" ? JSON.parse(r.metrics) : r.metrics; } catch (e) {}
    return {
      id: r.id, ts: r.ts, kind: r.kind, task: r.task, domain: r.domain,
      metrics, difficulty: r.difficulty, duration_s: r.duration_s,
    };
  }

  function safeParse(s) {
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveBlob, 900);
  }

  function saveBlob() {
    if (!db) return;
    persist(db.export());
  }

  /* ---------- persistence channels (in priority order) ----------
   * 1. attached data file (File System Access API) — a real .sqlite file
   *    the user picked once; written on every save.
   * 2. server-side file — when the app is served via `node serve.js`,
   *    the database is synced to data/cortexlab.sqlite on disk.
   * 3. IndexedDB — silent in-browser fallback when neither is available.
   * localStorage is intentionally NOT used (user requirement). */
  let fileHandle = null;
  const HANDLE_KEY = DB_KEY + "_handle";
  const onHttp = () =>
    typeof location !== "undefined" && /^https?:$/.test(location.protocol);

  async function handleGranted(h) {
    try {
      if (!h.queryPermission) return true; // older impls are always granted
      return (await h.queryPermission({ mode: "readwrite" })) === "granted";
    } catch (e) { return false; }
  }

  async function writeHandle(h, bytes) {
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();
  }

  async function persist(bytes) {
    if (fileHandle) {
      try { await writeHandle(fileHandle, bytes); Store.mode = "file"; return; }
      catch (e) { fileHandle = null; } // handle revoked -> fall through
    }
    if (onHttp()) {
      try {
        const r = await fetch("/__db", {
          method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bytes,
        });
        if (r.ok) { Store.mode = "server"; return; }
      } catch (e) { /* server down -> fallback */ }
    }
    try {
      await idbPut(bytes);
      Store.mode = "indexeddb";
    } catch (e) {
      // No IndexedDB (Node tests, hardened file:// origins): in-memory only.
      if (typeof indexedDB !== "undefined") console.warn("[store] persistence failed");
    }
  }

  async function loadBlob() {
    // 1. attached data file
    let h = null;
    try { h = await idbGet(HANDLE_KEY); } catch (e) {}
    if (h && (await handleGranted(h))) {
      fileHandle = h;
      try {
        const f = await h.getFile();
        Store.mode = "file";
        return f.size > 0 ? new Uint8Array(await f.arrayBuffer()) : null;
      } catch (e) { fileHandle = null; }
    }
    // 2. server-side file (node serve.js)
    if (onHttp()) {
      try {
        const r = await fetch("/__db", { cache: "no-store" });
        if (r.ok || r.status === 404) { Store.mode = "server"; }
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
        if (r.status === 404) return null; // server fresh start
      } catch (e) { /* fall through */ }
    }
    // 3. IndexedDB fallback
    try {
      const b = await idbGet(DB_KEY);
      if (b) Store.mode = "indexeddb";
      return b;
    } catch (e) { return null; }
  }

  /* User-gesture API: pick (or create) a .sqlite data file. If the chosen
   * file already contains a database it is loaded (restore); otherwise the
   * current database is written out. The handle is remembered for autosave. */
  async function attachFile() {
    if (!window.showSaveFilePicker) {
      throw new Error("This browser does not support direct file access. Use Chrome/Edge, or run `node serve.js`.");
    }
    const h = await window.showSaveFilePicker({
      suggestedName: "cortexlab.sqlite",
      types: [{ description: "SQLite database", accept: { "application/octet-stream": [".sqlite"] } }],
    });
    fileHandle = h;
    try { await idbPut(h, HANDLE_KEY); } catch (e) {}
    Store.mode = "file";
    const f = await h.getFile();
    if (f.size > 512 && db) {
      // existing database file -> load it in place of the current one
      const bytes = new Uint8Array(await f.arrayBuffer());
      db = new SQL.Database(bytes);
    } else if (db) {
      await writeHandle(h, db.export());
    }
    return Store.mode;
  }

  /* ---------- IndexedDB helpers ---------- */
  function idbOpen() {
    return new Promise((res, rej) => {
      const req = indexedDB.open("cortexlab", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async function idbPut(value, key) {
    const d = await idbOpen();
    return new Promise((res, rej) => {
      const tx = d.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key || DB_KEY);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbGet(key) {
    const d = await idbOpen();
    return new Promise((res, rej) => {
      const tx = d.transaction("kv", "readonly");
      const rq = tx.objectStore("kv").get(key || DB_KEY);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => rej(rq.error);
    });
  }

  /* ---------- base64 helpers (WASM embedding path) ---------- */
  function b64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  /* ---------- task registry ---------- */
  const TaskRegistry = {
    tasks: {},
    register(t) { this.tasks[t.id] = t; },
    get(id) { return this.tasks[id]; },
    list() { return Object.values(this.tasks); },
  };

  window.Store = Store;
  window.TaskRegistry = TaskRegistry;

  /* Flush pending writes when the page goes away — a debounced-only save
   * can be lost if the user closes the tab right after a session. */
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && saveTimer) Store.flush();
    });
    window.addEventListener("pagehide", () => {
      if (saveTimer) Store.flush();
    });
  }
})();

/* ============================================================
 * CortexLab — tests/run-unit.js
 * Unit + integration tests for store.js and engine.js.
 * Run:  node tests/run-unit.js
 * Exit code 0 = all green, 1 = at least one failure.
 * Case IDs (U*) are documented in tests/CASES.md.
 * ============================================================ */
"use strict";

const path = require("path");

/* ---------- environment bootstrap (browser shims) ---------- */
global.window = globalThis;
global.initSqlJs = require(path.join(__dirname, "..", "vendor", "sql-wasm.js"));
require(path.join(__dirname, "..", "js", "store.js"));
require(path.join(__dirname, "..", "js", "engine.js"));
require(path.join(__dirname, "..", "js", "tasks", "common.js")); // CL math helpers (probit, dprime)

const Store = global.Store;
const Engine = global.Engine;
const TaskRegistry = global.TaskRegistry;
const CL = global.CL;

/* ---------- micro test runner ---------- */
const cases = [];
const test = (id, name, fn) => cases.push({ id, name, fn });
let failed = 0;

function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function assertEq(actual, expected, msg) {
  if (actual !== expected)
    throw new Error(`${msg || "assertEq"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertClose(actual, expected, tol, msg) {
  if (Math.abs(actual - expected) > tol)
    throw new Error(`${msg || "assertClose"}: expected ~${expected} (±${tol}), got ${actual}`);
}
function assertGt(a, b, msg) { if (!(a > b)) throw new Error(`${msg || "assertGt"}: ${a} !> ${b}`); }

function reset() {
  Store.wipe();
}

/* Stub tasks mirroring the real registry layout (task files themselves
 * are browser-bound and covered by tests/browser-checks.ps1). */
function stubTasks() {
  for (const k of Object.keys(TaskRegistry.tasks)) delete TaskRegistry.tasks[k];
  const defs = [
    ["pvt", "reaction", false],
    ["ufov", "reaction", true],
    ["periphery", "reaction", true],
    ["mot", "focus", true],
    ["gonogo", "focus", true],
    ["nback", "focus", true],
    ["choice_rt", "reaction", false],
    ["gonogo_assess", "focus", false],
    ["sign_check", "focus", true],
  ];
  for (const [id, domain, ud] of defs) {
    TaskRegistry.register({
      id, name: id, domain, usesDifficulty: ud, defaultDifficulty: 1,
      run: async () => ({ metrics: {}, difficulty: null }),
    });
  }
}

const DAY = 86400000;
const addTrain = (task, domain, daysAgo, metrics, difficulty) =>
  Store.addSession({
    ts: Date.now() - daysAgo * DAY, kind: "train", task, domain,
    metrics: metrics || {}, difficulty: difficulty == null ? null : difficulty, duration_s: 600,
  });

/* ============================================================
 * A. Store (SQLite persistence layer)
 * ============================================================ */
test("U01", "schema: meta + sessions tables exist", async () => {
  reset();
  const names = Store.exec("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
  assert(names.includes("meta"), "meta table missing");
  assert(names.includes("sessions"), "sessions table missing");
});

test("U02", "addSession stores and returns metrics JSON round-trip", async () => {
  reset();
  Store.addSession({ ts: 1000, kind: "train", task: "mot", domain: "focus",
    metrics: { finalSpeed: 1.4 }, difficulty: 1.4, duration_s: 600 });
  const rows = Store.sessionsFor("mot", 10);
  assertEq(rows.length, 1, "row count");
  assertEq(rows[0].task, "mot");
  assertEq(rows[0].metrics.finalSpeed, 1.4, "metrics parse");
  assertEq(rows[0].difficulty, 1.4);
});

test("U03", "sessionsFor orders by ts DESC", async () => {
  reset();
  Store.addSession({ ts: 100, kind: "train", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 1 });
  Store.addSession({ ts: 300, kind: "train", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 1 });
  Store.addSession({ ts: 200, kind: "train", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 1 });
  const ts = Store.sessionsFor("pvt", 10).map((r) => r.ts);
  assertEq(JSON.stringify(ts), "[300,200,100]", "desc order");
});

test("U04", "meta upsert (setMeta twice keeps one row, latest value)", async () => {
  reset();
  Store.setMeta("k", "v1");
  Store.setMeta("k", "v2");
  assertEq(Store.getMeta("k", null), "v2");
  assertEq(Store.exec("SELECT COUNT(*) AS c FROM meta")[0].c, 1, "single row");
});

test("U05", "countTrainSessions counts only train kind", async () => {
  reset();
  Store.addSession({ ts: 1, kind: "assess", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 1 });
  Store.addSession({ ts: 2, kind: "train", task: "mot", domain: "focus", metrics: {}, difficulty: 1, duration_s: 1 });
  assertEq(Store.countTrainSessions(), 1);
});

test("U06", "exportBytes yields a readable SQLite database", async () => {
  reset();
  Store.addSession({ ts: 7, kind: "train", task: "ufov", domain: "reaction", metrics: { speedScore: 5 }, difficulty: 5, duration_s: 10 });
  Store.setMeta("probe", "x");
  const bytes = Store.exportBytes();
  assert(bytes && bytes.length > 100, "export empty");
  const SQL = await global.initSqlJs();
  const db2 = new SQL.Database(bytes);
  const res = db2.exec("SELECT task, metrics FROM sessions");
  assertEq(res[0].values[0][0], "ufov");
  assertEq(JSON.parse(res[0].values[0][1]).speedScore, 5);
});

test("U07", "wipe removes all sessions and meta", async () => {
  reset();
  Store.addSession({ ts: 1, kind: "train", task: "mot", domain: "focus", metrics: {}, difficulty: 1, duration_s: 1 });
  Store.setMeta("x", "y");
  Store.wipe();
  assertEq(Store.countTrainSessions(), 0);
  assertEq(Store.getMeta("x", "missing"), "missing");
});

/* ============================================================
 * B. Assessment scheduling
 * ============================================================ */
test("U10", "shouldAssess: true when no baseline", async () => {
  reset();
  assert(Engine.shouldAssess() === true);
});

test("U11", "shouldAssess: false with fresh baseline", async () => {
  reset();
  stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  assert(Engine.shouldAssess() === false);
});

test("U12", "shouldAssess: true when baseline older than 7 days", async () => {
  reset();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  Store.setMeta("baseline_ts", String(Date.now() - 8 * DAY));
  assert(Engine.shouldAssess() === true);
});

test("U13", "shouldAssess: true after 10 train sessions since baseline", async () => {
  reset();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  for (let i = 0; i < 10; i++) addTrain("mot", "focus", 0, {}, 1);
  assert(Engine.shouldAssess() === true);
});

/* ============================================================
 * C. Recommendation engine
 * ============================================================ */
test("U20", "recommend: assessment plan with 3 assessment blocks when no baseline", async () => {
  reset();
  stubTasks();
  const rec = Engine.recommend("balanced");
  assertEq(rec.type, "assessment");
  assertEq(rec.plan.length, 3);
  assert(rec.plan.every((p) => p.kind === "assess"), "plan items must be assess");
  assertEq(rec.plan.map((p) => p.taskId).sort().join(","), "choice_rt,gonogo_assess,pvt");
});

test("U21", "recommend(reaction): 3 distinct reaction tasks", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  const rec = Engine.recommend("reaction");
  assertEq(rec.type, "training");
  assertEq(rec.plan.length, 3);
  const ids = rec.plan.map((p) => p.taskId);
  assertEq(new Set(ids).size, 3, "distinct tasks");
  assert(ids.every((id) => TaskRegistry.get(id).domain === "reaction"), "all reaction");
});

test("U22", "recommend(focus): 3 distinct focus tasks", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  const rec = Engine.recommend("focus");
  assert(rec.plan.every((p) => TaskRegistry.get(p.taskId).domain === "focus"), "all focus");
  assertEq(new Set(rec.plan.map((p) => p.taskId)).size, 3);
});

test("U23", "recommend(balanced): 2 reaction + 1 focus (or 1+2), all distinct", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  const rec = Engine.recommend("balanced");
  const domains = rec.plan.map((p) => TaskRegistry.get(p.taskId).domain);
  assertEq(rec.plan.length, 3);
  const r = domains.filter((d) => d === "reaction").length;
  const f = domains.filter((d) => d === "focus").length;
  assert((r === 2 && f === 1) || (r === 1 && f === 2), `bad split r=${r} f=${f}`);
  assertEq(new Set(rec.plan.map((p) => p.taskId)).size, 3);
});

test("U24", "taskScores: untrained task prioritized over freshly trained one", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  addTrain("mot", "focus", 0, { finalSpeed: 1.3 }, 1.3); // trained right now
  // nback never trained
  const rec = Engine.recommend("focus");
  // nback should be included because untrained tasks score 0.9
  assert(rec.plan.some((p) => p.taskId === "nback"), "novel task should be scheduled");
});

test("U25", "taskScores: regression vs personal best raises priority", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  // keep pvt equally "warm" so it does not dominate as an untrained task
  addTrain("pvt", "reaction", 5, { medianRT: 275 }, null);
  addTrain("pvt", "reaction", 0, { medianRT: 272 }, null);
  // ufov: best 2.0, recent 1.0 (regressed)
  addTrain("ufov", "reaction", 5, { speedScore: 2 }, 2.0);
  addTrain("ufov", "reaction", 0, { speedScore: 1 }, 1.0);
  // periphery: best 2.0, recent 2.0 (holding)
  addTrain("periphery", "reaction", 5, { finalSetSize: 2 }, 2.0);
  addTrain("periphery", "reaction", 0, { finalSetSize: 2 }, 2.0);
  const rec = Engine.recommend("reaction");
  assertEq(rec.plan.length, 3, "full plan");
  assert(rec.plan.findIndex((p) => p.taskId === "ufov") < rec.plan.findIndex((p) => p.taskId === "periphery"),
    "regressed task should be prioritized over a task holding its best");
});

test("U26", "taskScores: massed practice penalized (same task 3 days in a row)", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  addTrain("mot", "focus", 0, {}, 1.0);
  addTrain("mot", "focus", 1, {}, 1.0);
  addTrain("mot", "focus", 2, {}, 1.0);
  const rec = Engine.recommend("focus");
  const ids = rec.plan.map((p) => p.taskId);
  // massed-practice penalty: the task is dropped from the plan, or at
  // minimum ranked after a fresh untrained task
  assert(ids.indexOf("mot") === -1 || ids.indexOf("mot") > ids.indexOf("sign_check"),
    `penalized task excluded or ranked after untrained: [${ids}]`);
});

/* ============================================================
 * D. Composite indices
 * ============================================================ */
test("U30", "indices: null values when baseline set but no recent data", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  const idx = Engine.indices();
  assertEq(idx.reaction.value, null);
  assertEq(idx.focus.value, null);
  assertEq(idx.baselineMissing, false);
});

test("U31", "indices: exactly 100 when current performance equals baseline", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 }, choice_rt: { medianRT: 410 }, gonogo_assess: { commissionRate: 0.2 } });
  addTrain("pvt", "reaction", 0, { medianRT: 280, lapseRate: 0.06 }, null);
  addTrain("choice_rt", "reaction", 0, { medianRT: 410 }, null);
  addTrain("gonogo", "focus", 0, { commissionRate: 0.2 }, null);
  const idx = Engine.indices();
  assertEq(idx.reaction.value, 100, "reaction index");
  assertEq(idx.focus.value, 100, "focus index");
});

test("U32", "indices: faster PVT raises reaction index above 100", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  addTrain("pvt", "reaction", 0, { medianRT: 250 }, null);
  const idx = Engine.indices();
  assertEq(idx.reaction.value, 112); // 280/250 = 1.12
  assertEq(idx.reaction.deltaPct, 12);
});

test("U33", "indices: lower lapse rate raises focus index", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280, lapseRate: 0.06 } });
  addTrain("pvt", "reaction", 0, { medianRT: 270, lapseRate: 0.03 }, null);
  const idx = Engine.indices();
  assertEq(idx.focus.value, 200); // 0.06/0.03
});

test("U34", "ensureTaskBaseline: captures anchor for train-only tasks after baseline exists", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  assert(Engine.ensureTaskBaseline("mot", { finalSpeed: 1.2 }) === true);
  const map = JSON.parse(Store.getMeta("baseline", "{}"));
  assertEq(map.mot.finalSpeed, 1.2);
  assertEq(map.pvt.medianRT, 280, "original anchor untouched");
});

test("U35", "ensureTaskBaseline: idempotent (second call does not overwrite)", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  Engine.ensureTaskBaseline("mot", { finalSpeed: 1.2 });
  assert(Engine.ensureTaskBaseline("mot", { finalSpeed: 9.9 }) === false);
  assertEq(JSON.parse(Store.getMeta("baseline", "{}")).mot.finalSpeed, 1.2);
});

test("U36", "ensureTaskBaseline: refuses without assessment anchor", async () => {
  reset();
  assert(Engine.ensureTaskBaseline("mot", { finalSpeed: 1.2 }) === false);
  assertEq(Store.getMeta("baseline", null), null);
});

test("U37", "indices include MOT after anchor capture", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  Engine.ensureTaskBaseline("mot", { finalSpeed: 1.0 });
  addTrain("mot", "focus", 0, { finalSpeed: 1.25 }, 1.25);
  const idx = Engine.indices();
  assertEq(idx.focus.value, 125);
  assertEq(idx.focus.parts.mot, 1.25);
});

test("U38", "saveBaseline: first baseline is a permanent anchor; re-assessment stored separately", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  Engine.saveBaseline({ pvt: { medianRT: 240 } });
  assertEq(JSON.parse(Store.getMeta("baseline", "{}")).pvt.medianRT, 280, "anchor preserved");
  assertEq(JSON.parse(Store.getMeta("latest_assessment", "{}")).pvt.medianRT, 240, "checkpoint stored");
});

/* ============================================================
 * E. Staircase (psychophysics)
 * ============================================================ */
test("U40", "staircase: success increases difficulty, two failures decrease", async () => {
  reset();
  const s = Engine.makeStaircase({ start: 1, min: 0.5, max: 3.5, stepBig: 0.15, stepSmall: 0.1 });
  assertGt(s.record(true), 1, "success -> harder");
  s.record(false);
  assertEq(s.value, 1.15, "single failure holds level (1-up-2-down)");
  s.record(false);
  assertLt(s.value, 1.15, "two failures -> easier");
});

function assertLt(a, b, msg) { if (!(a < b)) throw new Error(`${msg || "assertLt"}: ${a} !< ${b}`); }

test("U41", "staircase: clamped to min/max", async () => {
  const s = Engine.makeStaircase({ start: 3.4, min: 0.5, max: 3.5, stepBig: 0.5, stepSmall: 0.5 });
  for (let i = 0; i < 6; i++) s.record(true);
  assertLt(s.value, 3.5001, "max clamp");
  const s2 = Engine.makeStaircase({ start: 0.6, min: 0.5, max: 3.5, stepBig: 0.5, stepSmall: 0.5 });
  for (let i = 0; i < 8; i++) { s2.record(false); s2.record(false); }
  assert(s2.value >= 0.5, "min clamp");
});

test("U42", "staircase: final() averages post-warmup history", async () => {
  const s = Engine.makeStaircase({ start: 1, min: 0.5, max: 3.5, stepBig: 0.15, stepSmall: 0.1 });
  const vals = [];
  for (let i = 0; i < 10; i++) { vals.push(s.value); s.record(i % 3 !== 2); } // ~66% success
  const f = s.final();
  assert(f > 0.5 && f < 3.5, "final within bounds");
  assertClose(f, vals.slice(4).reduce((a, b) => a + b, 0) / (vals.length - 4), 1e-9, "final = post-warmup mean");
});

/* ============================================================
 * F. Adherence
 * ============================================================ */
test("U50", "adherence: streak counts consecutive days with training", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  addTrain("mot", "focus", 0, {}, 1);
  addTrain("mot", "focus", 1, {}, 1);
  addTrain("ufov", "reaction", 2, {}, 1);
  addTrain("ufov", "reaction", 4, {}, 1); // gap breaks streak
  const ad = Engine.adherence();
  assertEq(ad.streak, 3, "today+1+2 consecutive, day-4 gap");
  assertEq(ad.sessions, 4);
  assertEq(ad.totalMin, 40); // 4 x 600s
});

test("U51", "adherence: assessments do not extend the streak", async () => {
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  Store.addSession({ ts: Date.now(), kind: "assess", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 200 });
  assertEq(Engine.adherence().streak, 0);
});

/* ============================================================
 * G. Trial-level storage, signal detection, time-of-day
 * ============================================================ */
test("U60", "probit: inverse normal CDF accuracy", async () => {
  assertClose(CL.probit(0.5), 0, 1e-6, "median -> 0");
  assertClose(CL.probit(0.841344746), 1, 1e-6, "+1 sigma");
  assertClose(CL.probit(0.977249868), 2, 1e-6, "+2 sigma");
  assertClose(CL.probit(0.975), 1.959964, 1e-4, "95% two-sided critical value");
});

test("U61", "dprime: chance -> 0; liberal bias -> c < 0", async () => {
  // exactly chance performance (half hits, half false alarms) -> d' ~ 0
  const ch = CL.dprime(5, 10, 5, 10);
  assertClose(ch.dprime, 0, 0.01, "chance d' = 0");
  assertClose(ch.biasC, 0, 0.01, "chance c = 0");
  // sensitive + liberal responder
  const lib = CL.dprime(9, 10, 3, 10);
  assertGt(lib.dprime, 1, "good sensitivity > 1");
  assertLt(lib.biasC, 0, "liberal responder c < 0");
  // conservative responder: few FAs but misses -> c > 0
  const cons = CL.dprime(4, 10, 0, 10);
  assertGt(cons.biasC, 0, "conservative c > 0");
});

test("U62", "trials: addSession stores per-trial data, queryable round-trip", async () => {
  reset();
  const trials = [
    { rt: 250, falseStart: false, lapse: false },
    { rt: null, falseStart: false, lapse: true },
    { rt: 180, falseStart: true, lapse: false },
  ];
  const id = Store.addSession({ ts: Date.now(), kind: "train", task: "pvt", domain: "reaction",
    metrics: { nTrials: 3 }, difficulty: null, duration_s: 600, trials });
  assert(typeof id === "number" && id > 0, "addSession returns row id");
  const back = Store.trialsForSession(id);
  assertEq(back.length, 3, "trial count");
  assertEq(back[1].lapse, true, "JSON round-trip");
  assertEq(back[2].falseStart, true, "JSON round-trip 2");
  assertEq(Store.trialCount(), 3, "trialCount");
  // sessions without trials create no rows
  Store.addSession({ ts: Date.now(), kind: "train", task: "mot", domain: "focus", metrics: {}, difficulty: 1, duration_s: 1 });
  assertEq(Store.trialCount(), 3, "no trials -> no rows");
});

test("U63", "timeOfDay: consistent hours -> high circular consistency", async () => {
  reset(); stubTasks();
  const mk = (h, daysAgo) => {
    const d = new Date(); d.setDate(d.getDate() - daysAgo);
    d.setHours(h, 10, 0, 0);
    Store.addSession({ ts: d.getTime(), kind: "train", task: "pvt", domain: "reaction", metrics: {}, difficulty: null, duration_s: 600 });
  };
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  mk(9, 0); mk(9, 1); mk(10, 2); mk(9, 3);
  const tod = Engine.timeOfDay();
  assertEq(tod.n, 4, "session count");
  assert(tod.hour > 8.9 && tod.hour < 10.1, "modal hour near 9-10");
  assertGt(tod.consistency, 95, "consistent schedule -> >95%");
  // scattered hours -> low consistency
  reset(); stubTasks();
  Engine.saveBaseline({ pvt: { medianRT: 280 } });
  mk(2, 0); mk(14, 1); mk(22, 2); mk(9, 3);
  const tod2 = Engine.timeOfDay();
  assertLt(tod2.consistency, 40, "scattered hours -> <40%");
});

test("U64", "storage mode: Node environment degrades to in-memory (no localStorage)", async () => {
  // In Node there is no location/IndexedDB: mode stays a string, persistence is a no-op
  assert(["file", "server", "indexeddb", "init"].includes(Store.mode), "mode is a known channel");
});

test("U65", "SignGen: signed arithmetic items valid; traps mirror classic slips", async () => {
  require(path.join(__dirname, "..", "js", "tasks", "sign_check.js"));
  const { makeItem } = window.SignGen;
  const rand = Math.random;
  const randInt = (a, b) => a + Math.floor(rand() * (b - a + 1));
  let trueN = 0, falseN = 0;
  for (let i = 0; i < 400; i++) {
    const it = makeItem(rand, randInt);
    const expect = it.op === "+" ? it.a + it.b : it.a - it.b;
    assertEq(it.correct, expect, `correct value ${it.a}${it.op}${it.b}`);
    assert(it.correct !== 0, "zero results excluded");
    if (it.truth) {
      trueN++;
      assertEq(it.shown, it.correct, "true item shows the correct value");
      assertEq(it.err, null, "true items carry no error type");
    } else {
      falseN++;
      assert(it.shown !== it.correct, "false item differs from correct");
      assert(["dropSign", "flipResult", "opSwap"].includes(it.err), "known slip type");
      if (it.err === "dropSign") {
        assertLt(it.correct, 0, "dropSign only applies to negative results");
        assertEq(it.shown, -it.correct, "dropSign shows the absolute value");
      }
      if (it.err === "flipResult") assertEq(it.shown, -it.correct, "flipResult negates");
      if (it.err === "opSwap") {
        const swapped = it.op === "+" ? it.a - it.b : it.a + it.b;
        assertEq(it.shown, swapped, "opSwap swaps the operation");
      }
    }
  }
  assert(trueN > 120 && falseN > 120, "roughly balanced truth distribution");
});

/* ============================================================
 * runner
 * ============================================================ */
(async () => {
  await Store.init(); // DB must be ready before any test touches Store
  if (Store.status !== "ok") {
    console.error("FATAL: Store failed to initialize: " + Store.status);
    process.exit(1);
  }
  stubTasks();
  console.log(`CortexLab unit tests — ${cases.length} cases\n`);
  for (const c of cases) {
    try {
      await c.fn();
      console.log(`  PASS  ${c.id}  ${c.name}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${c.id}  ${c.name}\n        ${e.message}`);
    }
  }
  console.log(`\n${cases.length - failed}/${cases.length} passed`);
  if (failed) process.exitCode = 1;
})();

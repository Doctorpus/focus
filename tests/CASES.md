# CortexLab — Test Case Specification

Every development change must pass **all** cases before delivery.

| Suite | Runner | Scope |
|---|---|---|
| Unit (U*) | `node tests/run-unit.js` | store.js (SQLite layer), engine.js (staircase, scheduling, indices, adherence) |
| Browser (B*) | `powershell -File tests/browser-checks.ps1` | boot, registry parity, full assessment flow, indices, charts, mode switching, wipe, console hygiene |

Both runners exit non-zero on any failure.

---

## A. Storage layer (SQLite via sql.js)

| ID | Case | Expected |
|---|---|---|
| U01 | Schema creation on fresh DB | `meta` + `sessions` tables exist |
| U02 | `addSession` round-trip | Row returned with parsed `metrics` object, difficulty, duration |
| U03 | Ordering | `sessionsFor` returns rows by `ts` DESC |
| U04 | `meta` upsert | Two `setMeta` on same key → 1 row, latest value |
| U05 | Kind filter | `countTrainSessions` ignores `assess` rows |
| U06 | Export integrity | `exportBytes()` reopens as valid SQLite; data readable |
| U07 | Wipe | All sessions + meta removed |

## B. Assessment scheduling

| ID | Case | Expected |
|---|---|---|
| U10 | No baseline | `shouldAssess() === true` |
| U11 | Fresh baseline (< 7 days, < 10 sessions) | `false` |
| U12 | Baseline older than 7 days | `true` (ACTIVE-style booster) |
| U13 | ≥ 10 train sessions since baseline | `true` |

## C. Recommendation engine

| ID | Case | Expected |
|---|---|---|
| U20 | No baseline | `assessment` plan: exactly `pvt`, `choice_rt`, `gonogo_assess` |
| U21 | `reaction` emphasis | 3 distinct reaction-domain tasks |
| U22 | `focus` emphasis | 3 distinct focus-domain tasks |
| U23 | `balanced` emphasis | 2 reaction + 1 focus **or** 1 + 2, all distinct |
| U24 | Exposure priority | Never-trained task (0.9) outranks freshly trained task |
| U25 | Regression priority | Task regressed vs personal best outranks task holding best |
| U26 | Spaced practice | Task trained 3 days consecutively is scheduled last |

## D. Composite indices

| ID | Case | Expected |
|---|---|---|
| U30 | Baseline but no recent data | Both index values `null` |
| U31 | Current == baseline | Both indices exactly 100 |
| U32 | PVT 280 → 250 ms | Reaction index 112 (+12%) |
| U33 | Lapse rate 0.06 → 0.03 | Focus index 200 |
| U34 | `ensureTaskBaseline` capture | Anchor merged; existing anchors untouched |
| U35 | Idempotence | Second capture call returns false, no overwrite |
| U36 | No anchor yet | Capture refused, no baseline written |
| U37 | MOT integration | Focus index includes MOT ratio after anchor capture |
| U38 | Re-assessment | First baseline preserved; checkpoint → `latest_assessment` |

## E. Psychophysical staircase (1-up-2-down, Levitt 1971)

| ID | Case | Expected |
|---|---|---|
| U40 | Step logic | Success → harder; single failure holds; two failures → easier |
| U41 | Bounds | Clamped to `[min, max]` under sustained success/failure |
| U42 | `final()` | Mean of post-warmup (first 4) history values |

## F. Adherence

| ID | Case | Expected |
|---|---|---|
| U50 | Streak | Today + 2 previous consecutive days → streak 3; gap breaks it; `totalMin` sums durations |
| U51 | Assessments excluded | Assessment sessions do not extend streak |
| U60 | probit | `CL.probit(0.5)=0`, ±1/2σ and 97.5th percentile accurate to 1e-6/1e-4 |
| U61 | d′ / bias c | Chance → d′≈0, c≈0; liberal responder c<0; conservative c>0 (log-linear correction) |
| U62 | Trial-level storage | `addSession({trials})` returns row id; `trialsForSession` JSON round-trip; sessions without trials create no rows |
| U63 | Time-of-day | Circular consistency >95% for a consistent schedule, <40% for scattered hours |
| U64 | Storage mode | Node env degrades to in-memory; `Store.mode` is always a known channel |
| U65 | SignGen | 400 generated items: correct arithmetic, no zero results, truth balanced; traps are dropSign/flipResult/opSwap with consistent semantics |

## G. Browser end-to-end (file:// offline)

| ID | Case | Expected |
|---|---|---|
| B01 | Bootstrap over `file://` | `Store.status === 'ok'` (embedded WASM) |
| B02 | Registry parity | 8 paradigms registered: pvt, choice_rt, ufov, periphery, mot, gonogo, gonogo_assess, nback |
| B03 | Cold start | No baseline → assessment recommended |
| B04 | Assessment flow (stubbed tasks) | 3 blocks → "Baseline recorded" modal |
| B05 | Persistence | 3 `assess` sessions in SQLite |
| B06 | Anchor values | `baseline.pvt.medianRT` matches stub output |
| B07 | State transition | Stage closes; recommendation switches to `training` |
| B08 | Index integration | MOT anchor captured; train session (finalSpeed 1.4 vs 1.0) + equal stub parts → focus index = 113 |
| B09 | Charts | ≥ 1 threshold chart canvas rendered |
| B18 | Terminology | Progress labels read "Reaction Index" / "Focus Index" — never "Attention Index" (labels match mode names) |
| B19 | Storage channels | On `file://` without a server: `Store.mode === "indexeddb"` (localStorage removed); `#stageFull` button exists |
| B20 | Server file persistence | `node serve.js` → `Store.mode === "server"`; session + trials written to `data/cortexlab.sqlite`, survive reload |
| B21a/b/c | Sign Guard pipeline | `.sign-eq` mounts; KeyJ answered within window via 25 ms in-page probe; feedback rendered after judgment |
| B22 | Citation integrity | Science-page links contain no known-wrong PMIDs (each PMID verified against PubMed esummary; 8 were corrected) |
| B23a/b | Training trajectory | Regression trend badge (improving arrow + per-week value, dead-band ±0.5/wk) computed from seeded sessions; weekly-dose "Training trajectory" chart rendered |
| B10 | Emphasis switch | Focus mode → 3 focus blocks |
| B13a | PVT counter mounted | `.pvt-counter` element exists in stage DOM once task starts |
| B13b | PVT counter visible | Counter reaches `display:block` within one ISI; in-page 25 ms probe responds within the 1 s stimulus window |
| B14 | PVT RT pipeline | Space keydown while counter visible → HUD Trials = 1 |
| B17 | RT plausibility | Feedback shows `FALSE START` or a numeric ms < 500 (frame-anchored onset + event timeStamp produce sane RT) |
| B15 | PVT 1 s stimulus cap | Next unattended trial → HUD Lapses ≥ 1 within 6 s (a 10 s window would fail) |
| B16 | All-task boot smoke | Each of the 6 training tasks mounts a WebGL `<canvas>` + instruction screen on launch |
| B11 | Destructive wipe | Erase persists across reload; state returns to assessment |
| B12 | Console hygiene | Zero `[error]` lines in browser console |

---

## Notes for maintainers

- Unit tests stub the task registry with matching ids/domains; the real task
  implementations are covered by the browser suite (B02–B10).
- When adding a task: register it, add it to B02's expected list, and extend
  the domain quotas in U21–U23 if the pool size changes.
- When changing index composition: update U31–U33/U37 expectations and the
  Science page description together.

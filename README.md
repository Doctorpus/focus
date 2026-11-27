# CortexLab — Cognitive Training & Assessment · User Guide

> 📖 [中文说明 (README_CN.md)](README_CN.md)

## 1. What is this?

A fully offline single-page web app with **7 cognitive training tasks** and **3 baseline assessments**:

- **A training tool** — like a gym, but for attention and reaction speed
- **An assessment tool** — validated psychology paradigms (PVT, Go/No-Go, etc.) re-tested regularly so you can see whether you are actually improving

> ⚠️ This is not a medical device and cannot diagnose ADHD or any condition. If you have concerns about attention or cognitive health, consult a qualified clinician.

All data stays on your own machine. Nothing is uploaded anywhere.

## 2. How to run it

**Option 1 (simplest)**: double-click `index.html` in Chrome or Edge.

**Option 2 (recommended)**: run `node serve.js`, then open `http://localhost:8765`.

The only difference is where your data lives:

| Option | Data storage |
|---|---|
| Double-click | Browser IndexedDB (not localStorage). Optionally click **Use a data file…** on the Data & Settings page and pick a `cortexlab.sqlite` file — every session is then written to that real file. Note: choosing an existing file loads its history. |
| `node serve.js` | Saved automatically to `data/cortexlab.sqlite`, written to disk on every save. Copy it to back up; take it with you to migrate. |

## 3. First run: do the assessment

On first launch the app walks you through a **baseline assessment** — 3 tests, ~4 minutes each:

| Test | What you do | What it measures |
|---|---|---|
| **PVT** (Psychomotor Vigilance Task) | A counter rises — press `Space` the instant you see it | Reaction speed and attention lapses |
| **Choice RT** | One of four spheres flashes — press the matching arrow key | Raw processing speed |
| **Go/No-Go** | Press `Space` on green, hold back on red | Your "brakes" (inhibitory control) |

Why assess first? Because "improvement" needs a starting point. Every index afterwards uses your **first assessment as 100** — above 100 means real progress.

## 4. Daily training

After the baseline, the home page recommends **3 blocks (~10 min each) per day**. You can also pick tasks manually on the Tasks page.

Three training emphases (switchable): **Reaction**, **Focus**, **Balanced**.

### The 7 training tasks

| Task | What you do | Controls |
|---|---|---|
| **UFOV** (Useful Field of View) | Identify the central shape *and* which peripheral position flashed; the flash gets shorter as you improve | Number keys `1`–`8` or mouse |
| **Peripheral Strike** | Fixate the central arrow while remembering which periphery lit up | Number keys `1`–`8` or mouse |
| **3D-MOT** (3D Multiple Object Tracking) | Track moving spheres, then pick them out; speed increases as you improve | Mouse |
| **Go/No-Go** | Same as the assessment, faster pace | `Space` |
| **Spatial N-Back** | Is this the position from *n* steps ago? Difficulty climbs to 2-back, 3-back | `Space` |
| **Choice RT** | Same as the assessment | Arrow keys |
| **Sign Guard** | Rapidly judge signed equations as true/false — the traps are exactly the classic algebra slips (dropped minus, swapped +/−) | `J` = true, `F` = false |

> 💡 Keyboard responses are 20–50 ms faster than mouse clicks — prefer keys.

## 5. Tracking progress (Progress page)

- **Reaction Index / Focus Index**: each is the mean of 4–5 components divided by your personal baseline — 100 = baseline
- **Streak**: consecutive training days. Consistency beats intensity
- **Training trajectory**: minutes trained per week over the last 8 weeks — consistency first, intensity second
- **Task performance over time**: per-task history curves with an orange dashed regression trend and a per-week badge (▲ improving / ▼ declining; RT tasks are scored in reverse — faster is better). The teal dashed line marks your starting level
- **When you train**: your typical training hour and its consistency. Reaction measures are circadian-sensitive — train at a consistent time or noise will mask real progress

> ⚠️ Compare yourself on the **same device with the same input method**. Absolute millisecond values are not comparable across devices — but as a longitudinal self-reference they are perfectly valid (your baseline already anchored out your hardware latency).

## 6. Data & privacy

- The database is a real **SQLite file** (sql.js/WASM), not an opaque proprietary format
- All **raw trial-level data** (every keypress RT, every trial's correctness) is archived for deeper distribution analysis
- After 10 training sessions or 7 days, the app asks you to re-assess and refresh the baseline
- The **Data & Settings** page can export the `.sqlite` file or wipe everything

## 7. The science — and honest limits

- Every task is a well-studied paradigm; the Science page lists 12 references (each PubMed link individually verified)
- **Honest expectation**: near transfer — trained-task scores improve clearly; far transfer to everyday school/work has limited evidence. We do not promise IQ gains
- **Timing precision**: stimulus onset is anchored to the video frame that actually paints it; responses use input-event timestamps — millisecond-level accuracy (see *Timing precision & hardware* on the Science page)
- Grounded in public literature: the ACTIVE trial (JAMA 2002), dose–response meta-analysis (PLOS Med 2014), the 1-up-2-down staircase (JASA 1971), and more

## 8. FAQ

**Q: How long should I train each day?**
A: 3 × 10 minutes by default. Total dose (weeks × hours) matters more than single-session length — sticking with it matters most.

**Q: Why is an index empty?**
A: No training data for that domain in the last 7 days. Indices reflect recent state only.

**Q: I changed browsers / computers and my data is gone?**
A: The double-click option stores data inside that browser. For migration use `serve.js`, or export the `.sqlite` file and load it via **Use a data file…** on the new setup.

**Q: How do I run the tests?**

```bash
node tests/run-unit.js                        # unit tests
powershell -File tests/browser-checks.ps1     # browser regression
```

# ============================================================
# CortexLab — tests/browser-checks.ps1
# End-to-end browser regression (cases B01..B20, see CASES.md).
# Prereqs: agent-browser installed; no server needed for B01-B19 (file://).
# B20 briefly starts node serve.js and tests server-side file persistence.
# Run:  powershell -File tests/browser-checks.ps1
# Exit code 0 = all green.
# ============================================================
$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$URL = "file:///" + ($repoRoot -replace "\\", "/") + "/index.html"
$script:total = 0
$script:failed = 0

function Check([string]$id, [string]$name, [bool]$ok, [string]$detail = "") {
  $script:total++
  if ($ok) { Write-Host ("  PASS  {0}  {1}" -f $id, $name) }
  else { $script:failed++; Write-Host ("  FAIL  {0}  {1}   {2}" -f $id, $name, $detail) }
}

function Ev([string]$js) {
  $out = & agent-browser eval $js 2>$null
  $s = ($out | Out-String).Trim()
  if ($s.Length -ge 2 -and $s.StartsWith('"') -and $s.EndsWith('"')) {
    $s = $s.Substring(1, $s.Length - 2)
  }
  return $s
}

function Goto([string]$view) {
  Ev ("document.querySelector('.nav-item[data-view={0}]').click(); 'ok'" -f $view) | Out-Null
  Start-Sleep -Milliseconds 400
}

Write-Host "CortexLab browser regression — file:// offline mode"
& agent-browser open $URL 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800

# ---- B01 bootstrap ----
Check "B01" "Store initializes over file:// (SQLite ok)" ((Ev "Store.status") -eq "ok")

# ---- B02 task registry parity ----
$ids = Ev "Object.keys(TaskRegistry.tasks).sort().join(',')"
Check "B02" "task registry contains all 9 paradigms" `
  ($ids -eq "choice_rt,gonogo,gonogo_assess,mot,nback,periphery,pvt,sign_check,ufov") $ids

# ---- B03 clean state -> assessment flow ----
Ev "Store.wipe(); 'wiped'" | Out-Null
Start-Sleep -Milliseconds 1200
& agent-browser reload 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800
$s = Ev "(Engine.shouldAssess() ? 'T' : 'F') + '|' + Engine.recommend('balanced').type"
Check "B03" "no baseline -> assessment recommended" ($s -eq "T|assessment") $s

# ---- B04 assessment end-to-end (stubbed tasks) ----
Ev "(function(){Store.setMeta('baseline_ts',String(Date.now()-8*86400000));['pvt','choice_rt','gonogo_assess'].forEach(function(id,i){TaskRegistry.get(id).run=function(){return Promise.resolve({metrics:{medianRT:250+i,accuracy:0.95,lapseRate:0.03,commissionRate:0.1,lapses:1,falseStarts:0},difficulty:null});};});return 'patched';})()" | Out-Null
Goto "today"
Ev "(function(){var b=[].slice.call(document.querySelectorAll('#view-today button')).filter(function(x){return x.textContent.indexOf('Assessment')>=0})[0]; b.click(); return 'clicked';})()" | Out-Null
Start-Sleep -Milliseconds 900
Ev "document.querySelector('#stageBody .stage-msg .btn').click(); 'ok'" | Out-Null
Start-Sleep -Milliseconds 500
Ev "document.querySelector('#stageBody .stage-msg .btn').click(); 'ok'" | Out-Null
Start-Sleep -Milliseconds 500
$title = Ev "(document.querySelector('#modal h2') || {textContent:'none'}).textContent"
Check "B04" "assessment completes into 'Baseline recorded' modal" ($title -eq "Baseline recorded") $title

# ---- B05 assess sessions logged ----
$n = Ev "Store.allSessions(20).filter(function(s){return s.kind==='assess'}).length"
Check "B05" "3 assessment sessions persisted" ($n -eq "3") $n

# ---- B06 baseline anchor values ----
$rt = Ev "JSON.parse(Store.getMeta('baseline','{}')).pvt.medianRT"
Check "B06" "baseline anchor stores PVT median RT" ($rt -eq "250") $rt

# ---- B07 stage closes, recommendation switches to training ----
Ev "document.querySelector('#modalOk').click(); 'ok'" | Out-Null
Start-Sleep -Milliseconds 500
$stageHidden = Ev "!document.getElementById('stage').classList.contains('hidden') ? 'open' : 'hidden'"
$type = Ev "Engine.recommend('balanced').type"
Check "B07" "after baseline: stage closed + training recommended" `
  (($stageHidden -eq "hidden") -and ($type -eq "training")) "$stageHidden/$type"

# ---- B08 composite indices integrate train-only tasks (MOT) ----
# parts: mot 1.4/1.0, commission 0.1/0.1, lapses 0.03/0.03 -> mean = 113
Ev "Engine.ensureTaskBaseline('mot',{finalSpeed:1.0}); 'ok'" | Out-Null
$val = Ev "(function(){var add=Store.addSession.bind(Store);add({ts:Date.now(),kind:'train',task:'mot',domain:'focus',metrics:{finalSpeed:1.4},difficulty:1.4,duration_s:600});return Engine.indices().focus.value;})()"
Check "B08" "focus index integrates MOT with captured anchor (=113)" ($val -eq "113") $val

# ---- B09 progress charts render ----
Goto "progress"
Start-Sleep -Milliseconds 600
$nc = Ev "document.querySelectorAll('#view-progress canvas').length"
$idx = Ev "(function(){var i=Engine.indices();return (i.reaction.value!=null?'R':'-')+(i.focus.value!=null?'F':'-');})()"
Check "B09" "progress view draws threshold charts" ([int]$nc -ge 1) "canvas=$nc idx=$idx"
# terminology consistency: index labels match mode names (Reaction / Focus)
$labels = Ev "(function(){var ks=[].slice.call(document.querySelectorAll('#view-progress .stat .k')).map(function(e){return e.textContent;});return ks.join('|');})()"
Check "B18" "index labels use Reaction/Focus terminology" `
  (($labels -like "*Reaction Index*") -and ($labels -like "*Focus Index*") -and ($labels -notlike "*Attention*")) $labels

# ---- B10 mode switch changes plan composition ----
Goto "today"
Ev "document.querySelector('#modeButtons button[data-mode=focus]').click(); 'ok'" | Out-Null
Start-Sleep -Milliseconds 400
$domains = Ev "(function(){var r=Engine.recommend('focus');return r.plan.map(function(p){return TaskRegistry.get(p.taskId).domain;}).join(',');})()"
Check "B10" "focus mode -> 3 focus blocks" ($domains -eq "focus,focus,focus") $domains

# ---- B13/B14 PVT counter visibility & RT pipeline ----
# Regression: the ms counter was created but never appended to the DOM,
# so users saw a blank field and every trial silently became a lapse.
# Reload first: B04's task stubs must not leak into this test.
& agent-browser reload 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800
Goto "tasks"
Ev "(function(){window.__origCLRand=CL.rand;CL.rand=function(a,b){return Math.min(a,b);};return 'shortISI';})()" | Out-Null
Ev "(function(){var c=[].slice.call(document.querySelectorAll('#view-tasks .card')).filter(function(x){return x.textContent.indexOf('PVT')>=0})[0];var b=[].slice.call(c.querySelectorAll('button')).filter(function(x){return x.textContent.indexOf('Practice')>=0})[0];b.click();return 'started';})()" | Out-Null
Start-Sleep -Milliseconds 700
$exists = Ev "document.querySelector('#stageBody .pvt-counter') ? 'yes' : 'no'"
Check "B13a" "PVT counter element is mounted in the stage" ($exists -eq "yes") $exists
Ev "document.querySelector('#stageBody .stage-msg .btn').click(); 'begin'" | Out-Null
# In-page polling (25 ms) catches the 1 s stimulus window and responds in
# the same JS turn — no CLI round-trip latency can make the test flaky.
$probe = Ev "(function(){return new Promise(function(res){var t0=performance.now();var iv=setInterval(function(){var el=document.querySelector('#stageBody .pvt-counter');if(el&&el.style.display==='block'){clearInterval(iv);document.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));res('visible+responded');}else if(performance.now()-t0>9000){clearInterval(iv);res('timeout');}},25);});})()"
Check "B13b" "counter becomes visible and accepts Space within 1 s stimulus" ($probe -eq "visible+responded") $probe
Start-Sleep -Milliseconds 1800  # HUD refreshes at the next trial start (1 s inter-trial wait)
$trials = Ev "document.querySelectorAll('#stageBody .hud b')[1].textContent"
Check "B14" "Space response records a trial (HUD Trials=1)" ($trials -eq "1") $trials
$fb = Ev "(function(){var el=document.querySelector('#stageBody .feedback');return el?el.textContent:'none';})()"
Check "B17" "RT feedback is a plausible fast value (no spurious LAPSE)" `
  ($fb -match "^(FALSE START|\d{1,3} ms)$") $fb
# next unattended trial must lapse within ~1 s (standard PVT), not 10 s
$lapse = Ev "(function(){return new Promise(function(res){var t0=performance.now();var iv=setInterval(function(){var b=document.querySelectorAll('#stageBody .hud b')[2];if(b&&b.textContent!=='0'){clearInterval(iv);res('lapsed');}else if(performance.now()-t0>6000){clearInterval(iv);res('never');}},50);});})()"
Check "B15" "unattended stimulus lapses within ~1 s (not 10 s)" ($lapse -eq "lapsed") $lapse
Ev "document.getElementById('stageQuit').click(); 'quit'" | Out-Null
Start-Sleep -Milliseconds 500
Ev "(function(){CL.rand=window.__origCLRand;return 'restored';})()" | Out-Null

# ---- B16 all training tasks boot cleanly (mount + instructions) ----
# sign_check (index 6) is DOM-only: it mounts the .sign-card instead of a canvas
$smoke = @()
$taskIdx = @(0, 1, 2, 3, 4, 5, 6)
foreach ($i in $taskIdx) {
  $r = Ev "(function(){document.querySelector('.nav-item[data-view=tasks]').click();var cards=[].slice.call(document.querySelectorAll('#view-tasks .card'));var b=cards[$i].querySelector('button');b.click();var s=document.getElementById('stage'),b2=document.getElementById('stageBody');var ok=!s.classList.contains('hidden')&&(!!b2.querySelector('canvas')||!!b2.querySelector('.sign-card'))&&!!b2.querySelector('.stage-msg');document.getElementById('stageQuit').click();return ok?'ok':'bad';})()"
  $smoke += $r
  & agent-browser reload 2>$null | Out-Null
  & agent-browser wait --load networkidle 2>$null | Out-Null
  Start-Sleep -Milliseconds 500
}
Check "B16" "all 7 training tasks mount stage content + instruction screen" `
  (($smoke -join ",") -eq "ok,ok,ok,ok,ok,ok,ok") ($smoke -join ",")

# ---- B21 Sign Guard functional pipeline ----
& agent-browser reload 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800
Goto "tasks"
Ev "(function(){var c=[].slice.call(document.querySelectorAll('#view-tasks .card')).filter(function(x){return x.textContent.indexOf('Sign Guard')>=0})[0];var b=[].slice.call(c.querySelectorAll('button'))[0];b.click();return 'started';})()" | Out-Null
Start-Sleep -Milliseconds 700
$mounted = Ev "document.querySelector('#stageBody .sign-eq') ? 'yes' : 'no'"
Check "B21a" "Sign Guard mounts its equation element" ($mounted -eq "yes") $mounted
Ev "(function(){document.querySelector('#stageBody .stage-msg .btn').click(); return 'begin';})()" | Out-Null
# in-page poll: wait for the equation to paint, then answer TRUE (J)
$resp = Ev "(function(){return new Promise(function(res){var t0=performance.now();var iv=setInterval(function(){var eq=document.querySelector('#stageBody .sign-eq');if(eq&&eq.style.visibility==='visible'){clearInterval(iv);document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyJ'}));res('answered');}else if(performance.now()-t0>9000){clearInterval(iv);res('timeout');}},25);});})()"
Check "B21b" "J response accepted within the response window" ($resp -eq "answered") $resp
Start-Sleep -Milliseconds 600
$fb = Ev "(function(){var el=document.querySelector('#stageBody .feedback');return el?el.textContent:'none';})()"
Check "B21c" "feedback after first judgment" ($fb -ne "none") $fb
Ev "document.getElementById('stageQuit').click(); 'quit'" | Out-Null
Start-Sleep -Milliseconds 400

# ---- B22 citation links verified against PubMed (regression lock) ----
Goto "science"
$hrefs = Ev "(function(){return [].slice.call(document.querySelectorAll('#view-science .cite a')).map(function(a){return a.getAttribute('href');}).join('|');})()"
# previously-wrong PMIDs that resolved to unrelated papers must never reappear
$wrongIds = @("12404367","29056648","20046897","23044179","28321754","21461324","22963261","5545464","23969579")
$bad = $wrongIds | Where-Object { $hrefs -like "*$_*" }
Check "B22" "Science citations contain no known-wrong PMIDs" (($bad | Measure-Object).Count -eq 0) ($bad -join ",")

# ---- B11 settings wipe resets everything ----
Goto "settings"
Ev "(function(){var bs=[].slice.call(document.querySelectorAll('#view-settings button'));bs.filter(function(b){return b.textContent.indexOf('Erase all data')>=0})[0].click();document.querySelector('#mConfirm').click();return 'wiped';})()" | Out-Null
Start-Sleep -Milliseconds 1200
& agent-browser reload 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800
$count = Ev "Store.countTrainSessions()"
$assess = Ev "Engine.shouldAssess() ? 'T' : 'F'"
Check "B11" "wipe persists across reload; back to assessment state" `
  (($count -eq "0") -and ($assess -eq "T")) "count=$count assess=$assess"

# ---- B12 console error scan ----
$consoleOut = (& agent-browser console 2>$null | Out-String)
$errs = ($consoleOut -split "`n" | Where-Object { $_ -match "\[error\]" } | Measure-Object).Count
Check "B12" "no JS errors in console" ($errs -eq 0) "$errs error lines"

# ---- B19 storage channels: file:// -> IndexedDB fallback, fullscreen button mounted ----
# (localStorage was removed; file:// without a server falls back to IndexedDB)
$mode = Ev "Store.mode"
$full = Ev "!!document.getElementById('stageFull')"
Check "B19" "file:// falls back to IndexedDB (no localStorage) + fullscreen button exists" `
  (($mode -eq "indexeddb") -and ($full -eq "True")) "mode=$mode full=$full"

# ---- B23 training trajectory: trend regression + weekly dose chart ----
& agent-browser reload 2>$null | Out-Null
& agent-browser wait --load networkidle 2>$null | Out-Null
Start-Sleep -Milliseconds 800
# seed 3 MOT sessions over the past week with rising difficulty (improving)
Ev "(function(){var add=Store.addSession.bind(Store);var now=Date.now();[[7,1.0],[3,1.4],[0,1.8]].forEach(function(p){add({ts:now-p[0]*86400000,kind:'train',task:'mot',domain:'focus',metrics:{finalSpeed:p[1]},difficulty:p[1],duration_s:600});});return 'seeded';})()" | Out-Null
Goto "progress"
$trend = Ev "(function(){var els=[].slice.call(document.querySelectorAll('#view-progress .trend'));return els.length+'|'+(els[0]?els[0].textContent.charCodeAt(0)+':'+els[0].textContent.slice(1):'none');})()"
Check "B23a" "regression trend badge: 1 task, improving arrow, per-week value" `
  ($trend -match "^1\|9650:\s*\d+\.\d+/wk$") $trend
$dose = Ev "(function(){return [].slice.call(document.querySelectorAll('#view-progress .card h3')).some(function(h){return h.textContent.indexOf('Training trajectory')>=0;})?'yes':'no';})()"
Check "B23b" "weekly dose trajectory chart rendered" ($dose -eq "yes") $dose
Ev "(function(){Store.wipe();return 'cleaned';})()" | Out-Null

& agent-browser close 2>$null | Out-Null

# ---- B20 server file persistence: node serve.js -> data/cortexlab.sqlite ----
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ($node) {
  $srv = Start-Process -FilePath $node -ArgumentList "serve.js" -WorkingDirectory $repoRoot `
    -WindowStyle Hidden -PassThru
  try {
    Start-Sleep -Seconds 1
    & agent-browser open "http://localhost:8765" 2>$null | Out-Null
    & agent-browser wait --load networkidle 2>$null | Out-Null
    Start-Sleep -Milliseconds 800
    $smode = Ev "Store.mode"
    $sid = Ev "(function(){var add=Store.addSession.bind(Store);var id=add({ts:Date.now(),kind:'train',task:'pvt',domain:'reaction',metrics:{medianRT:270},difficulty:null,duration_s:600,trials:[{rt:270,falseStart:false,lapse:false}]});Store.flush();return id;})()"
    Start-Sleep -Milliseconds 500
    $dbFile = Join-Path $repoRoot "data\cortexlab.sqlite"
    $onDisk = Test-Path $dbFile
    & agent-browser reload 2>$null | Out-Null
    & agent-browser wait --load networkidle 2>$null | Out-Null
    Start-Sleep -Milliseconds 800
    $cnt = Ev "Store.countTrainSessions()"
    $tr = Ev "(function(){var s=Store.allSessions(1)[0];return s?(s.metrics.medianRT===270&&Store.trialsForSession(s.id).length===1)?'ok':'bad':'none';})()"
    Check "B20" "server mode persists to data/cortexlab.sqlite (file on disk, reload-safe, trials included)" `
      (($smode -eq "server") -and $onDisk -and ($cnt -eq "1") -and ($tr -eq "ok")) `
      "mode=$smode file=$onDisk count=$cnt trials=$tr"
    Ev "Store.wipe(); 'wiped'" | Out-Null
  } finally {
    Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
    & agent-browser close 2>$null | Out-Null
    Start-Sleep -Milliseconds 400
  }
  # cleanup: remove the test data file so the repo stays clean
  Remove-Item (Join-Path $repoRoot "data") -Recurse -Force -ErrorAction SilentlyContinue
} else {
  Write-Host "  SKIP  B20  node not available"
}

Write-Host ""
Write-Host ("{0}/{1} passed" -f ($script:total - $script:failed), $script:total)
if ($script:failed -gt 0) { exit 1 } else { exit 0 }

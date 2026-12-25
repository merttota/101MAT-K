// ── 101MAT-K Application UI & Controller ──
(function () {
  const { calc } = window.ScoreDB;

  let currentTab = "scores";
  let historyScope = "season"; // "season" | "all"
  let statsScope = "season"; // "season" | "all"
  let activeDetailGameId = null;
  let detailEditMode = false;
  let detailDraft = null;
  let saveDebounceTimer = null;
  let activeGameDirty = false;
  let currentEditingGameSnapshot = null;
  let calculatedGameId = null;
  let calculatedSignature = null;
  let prizeManualMode = false;
  let prizeManualRound = null;
  let padState = { open: false, roundIdx: 0, team: 1, expr: "", replaceOnDigit: false };

  // Pure expression parser supporting signed numbers with + / - (no eval)
  function evalScoreExpr(exprStr) {
    const raw = String(exprStr ?? "").trim();
    if (raw === "" || raw === "+" || raw === "-") {
      return { empty: true, hasOp: false, value: null };
    }
    if (!/^[\d.\s+\-]+$/.test(raw)) {
      return { empty: true, hasOp: false, value: null };
    }
    // Strip trailing incomplete operator so "45 +" previews/commits 45
    const cleaned = raw.replace(/[+\-]\s*$/, "").trim();
    if (cleaned === "" || cleaned === "+" || cleaned === "-") {
      return { empty: true, hasOp: false, value: null };
    }
    const terms = cleaned.match(/[+-]?\s*\d+(?:\.\d+)?/g);
    if (!terms || terms.length === 0) {
      return { empty: true, hasOp: false, value: null };
    }
    let sum = 0;
    for (const t of terms) {
      const n = Number(t.replace(/\s+/g, ""));
      if (!Number.isFinite(n)) continue;
      sum += n;
    }
    const rounded = Math.round(sum * 100) / 100;
    return { empty: false, hasOp: terms.length > 1, value: rounded };
  }

  function gameScoreSignature(game) {
    if (!game) return "";
    return JSON.stringify({
      id: game.id,
      rounds: game.rounds,
      team1: game.team1,
      team2: game.team2,
      s1: game.s1,
      s2: game.s2,
      prizes: game.prizes,
    });
  }

  function isGameCalculated(game) {
    return Boolean(game && calculatedGameId === game.id && calculatedSignature === gameScoreSignature(game));
  }

  function clearCalculated() {
    calculatedGameId = null;
    calculatedSignature = null;
  }

  function resetPrizeManualMode() {
    prizeManualMode = false;
    prizeManualRound = null;
  }

  function getLastScoredRoundInfo(game) {
    if (!game) return { round: 1, hasAny: false };
    for (let i = game.rounds - 1; i >= 0; i--) {
      if (game.s1[i] !== null || game.s2[i] !== null) {
        return { round: i + 1, hasAny: true };
      }
    }
    return { round: 1, hasAny: false };
  }

  function getLastScoredRound(game) {
    return getLastScoredRoundInfo(game).round;
  }

  function getPrizeTargetRound(game) {
    const maxR = Math.max(1, game?.rounds || 1);
    if (!prizeManualMode) return getLastScoredRound(game);
    const val = prizeManualRound !== null ? prizeManualRound : getLastScoredRound(game);
    return Math.max(1, Math.min(maxR, val));
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────
  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtNum(n) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
    const num = Number(n);
    return Number.isInteger(num) ? String(num) : Number(num.toFixed(1)).toString();
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return (
      d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) +
      " " +
      d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    );
  }

  function fmtShortDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }

  function showToast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(showToast._tm);
    showToast._tm = setTimeout(() => t.classList.remove("show"), 2600);
  }

  function modal({
    title,
    body,
    withInput = false,
    inputValue = "",
    inputPlaceholder = "",
    confirmText = "OK",
    cancelText = "Cancel",
    danger = false,
    alertOnly = false,
  }) {
    return new Promise((resolve) => {
      const overlay = document.getElementById("modalOverlay");
      const inputEl = document.getElementById("modalInput");
      const confirmBtn = document.getElementById("modalConfirmBtn");
      const cancelBtn = document.getElementById("modalCancelBtn");

      document.getElementById("modalTitle").textContent = title;
      document.getElementById("modalBody").textContent = body || "";
      inputEl.style.display = withInput ? "block" : "none";
      inputEl.value = inputValue;
      inputEl.placeholder = inputPlaceholder;
      confirmBtn.textContent = confirmText;
      confirmBtn.className = "btn " + (danger ? "btn-danger" : "btn-accent");
      cancelBtn.textContent = cancelText;
      cancelBtn.style.display = alertOnly ? "none" : "inline-flex";

      overlay.classList.add("show");
      if (withInput) setTimeout(() => inputEl.focus(), 60);

      function cleanup(result) {
        overlay.classList.remove("show");
        confirmBtn.onclick = null;
        cancelBtn.onclick = null;
        overlay.onclick = null;
        inputEl.onkeydown = null;
        resolve(result);
      }
      confirmBtn.onclick = () => cleanup(withInput ? inputEl.value : true);
      cancelBtn.onclick = () => cleanup(null);
      overlay.onclick = (e) => {
        if (e.target === overlay && !alertOnly) cleanup(null);
      };
      if (withInput) {
        inputEl.onkeydown = (e) => {
          if (e.key === "Enter") cleanup(inputEl.value);
        };
      }
    });
  }

  function openRichModal(title, htmlContent, large = false) {
    const overlay = document.getElementById("richModalOverlay");
    const box = document.getElementById("richModalBox");
    box.classList.toggle("modal-lg", Boolean(large));
    document.getElementById("richModalTitle").textContent = title;
    document.getElementById("richModalContent").innerHTML = htmlContent;
    overlay.classList.add("show");
    overlay.onclick = (e) => {
      if (e.target === overlay) closeRichModal();
    };
  }

  function closeRichModal() {
    document.getElementById("richModalOverlay").classList.remove("show");
    activeDetailGameId = null;
    detailEditMode = false;
    detailDraft = null;
  }

  // ─── PIN Guard & Unlock Modal ─────────────────────────────────────────────
  function promptPinUnlock(message) {
    return new Promise((resolve) => {
      const hint = message || "Enter the Table PIN to edit scores, seasons, or payments. Viewing stays open to everyone.";
      openRichModal(
        "Unlock Table Editing",
        `
        <p class="modal-body">${esc(hint)}</p>
        <label class="field">
          Table PIN
          <input type="password" id="pinUnlockInput" placeholder="Enter PIN" autocomplete="off" />
        </label>
        <p id="pinUnlockErr" style="color: var(--danger); font-size: 12px; margin-top: 8px; min-height: 16px;"></p>
        <div class="modal-actions">
          <button type="button" class="btn" id="pinCancelBtn">Cancel</button>
          <button type="button" class="btn btn-accent" id="pinSubmitBtn">Unlock</button>
        </div>
        `,
        false
      );

      const input = document.getElementById("pinUnlockInput");
      const errEl = document.getElementById("pinUnlockErr");
      const cancelBtn = document.getElementById("pinCancelBtn");
      const submitBtn = document.getElementById("pinSubmitBtn");

      setTimeout(() => input && input.focus(), 60);

      let settled = false;
      function finish(ok) {
        if (settled) return;
        settled = true;
        closeRichModal();
        resolve(ok);
      }

      async function tryUnlock() {
        const pin = (input.value || "").trim();
        if (!pin) {
          errEl.textContent = "Please enter the PIN.";
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = "Checking…";
        errEl.textContent = "";
        try {
          const valid = await window.ScoreDB.verifyAndUnlock(pin);
          if (valid) {
            showToast("Editing unlocked");
            finish(true);
          } else {
            errEl.textContent = "Incorrect PIN. Please try again.";
            submitBtn.disabled = false;
            submitBtn.textContent = "Unlock";
            input.select();
          }
        } catch (err) {
          errEl.textContent = `Could not verify PIN: ${err.message || err}`;
          submitBtn.disabled = false;
          submitBtn.textContent = "Unlock";
        }
      }

      submitBtn.onclick = tryUnlock;
      cancelBtn.onclick = () => finish(false);
      input.onkeydown = (e) => {
        if (e.key === "Enter") tryUnlock();
      };
      document.getElementById("richModalOverlay").onclick = (e) => {
        if (e.target === document.getElementById("richModalOverlay")) finish(false);
      };
    });
  }

  async function withPinGuard(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err && err.code === "PIN_REQUIRED") {
        const ok = await promptPinUnlock("This action requires the Table PIN.");
        if (!ok) {
          // Restore inputs from canonical DB state if rejected
          renderAll({ preserveFocus: false });
          return null;
        }
        return await fn();
      }
      console.error(err);
      showToast(err?.message || "Something went wrong");
      throw err;
    }
  }

  async function handlePinPillClick() {
    if (!window.ScoreDB.isCloudMode()) return;
    if (window.ScoreDB.isUnlocked()) {
      const ok = await modal({
        title: "Lock this device?",
        body: "You will switch back to read-only live view until you enter the Table PIN again.",
        confirmText: "Lock",
      });
      if (ok) {
        window.ScoreDB.lock();
        showToast("Device locked (read-only)");
      }
    } else {
      await promptPinUnlock();
    }
  }

  // ─── Status & Cloud Panel ─────────────────────────────────────────────────
  function updateStatusUI(status, detail, queueCount) {
    const el = document.getElementById("saveStatus");
    const txt = document.getElementById("saveStatusText");
    if (el && txt) {
      el.className = "save-status " + (status || "local");
      txt.textContent = detail || (status === "local" ? "Local mode" : "Synced");
      el.title = queueCount > 0 ? `${queueCount} queued change(s) waiting to sync` : detail || status;
    }

    const pinBtn = document.getElementById("pinStatusBtn");
    const pinIcon = document.getElementById("pinStatusIcon");
    const pinTxt = document.getElementById("pinStatusText");
    const isCloud = window.ScoreDB.isCloudMode();
    const unlocked = window.ScoreDB.isUnlocked();
    if (pinBtn) {
      pinBtn.classList.toggle("hidden", !isCloud);
      pinBtn.classList.toggle("unlocked", unlocked);
      pinBtn.classList.toggle("locked", !unlocked);
      pinIcon.textContent = unlocked ? "🔓" : "🔒";
      pinTxt.textContent = unlocked ? "Unlocked" : "Locked";
    }

    const badge = document.getElementById("cloudModeBadge");
    const cText = document.getElementById("cloudStatusText");
    if (badge) {
      badge.className = "cloud-mode-badge" + (isCloud ? " live" : "");
      badge.textContent = isCloud ? (unlocked ? "Live · Unlocked" : "Live · Read-only") : "Local mode";
    }
    if (cText) {
      cText.textContent = isCloud
        ? `Connected to Supabase. Status: ${detail || status}.`
        : "Currently saving only in this browser. Connect Supabase for live sync & shared history.";
    }
  }

  function syncCloudInputs() {
    const cfg = window.ScoreDB.getSupabaseConfig();
    const urlEl = document.getElementById("sbUrlInput");
    const keyEl = document.getElementById("sbKeyInput");
    if (urlEl) urlEl.value = cfg.url || "";
    if (keyEl) keyEl.value = cfg.key || "";

    const hasLegacy = calc.hasLegacyLocalData();
    const banner = document.getElementById("legacyBanner");
    const box = document.getElementById("cloudMigrationBox");
    if (banner) banner.classList.toggle("hidden", !hasLegacy);
    if (box) box.style.display = hasLegacy ? "block" : "none";
  }

  async function saveCloudConfig() {
    const url = (document.getElementById("sbUrlInput").value || "").trim();
    const key = (document.getElementById("sbKeyInput").value || "").trim();
    if (!url || !key) {
      showToast("Enter both Project URL and Anon Key");
      return;
    }
    await window.ScoreDB.setSupabaseConfig(url, key);
    syncCloudInputs();
    renderAll({ preserveFocus: false });
    showToast("Connected to Supabase");
  }

  async function clearCloudConfig() {
    const ok = await modal({
      title: "Switch to Local Mode?",
      body: "This clears the custom URL/Key saved on this device and reverts to js/config.js (or localStorage if js/config.js is empty).",
      confirmText: "Switch",
    });
    if (!ok) return;
    await window.ScoreDB.setSupabaseConfig("", "");
    syncCloudInputs();
    renderAll({ preserveFocus: false });
    showToast("Updated connection mode");
  }

  async function manualRefreshCloud() {
    try {
      await window.ScoreDB.refresh();
      showToast("Data refreshed");
    } catch (err) {
      showToast("Refresh failed: " + (err.message || err));
    }
  }

  // ─── Panel Toggles ────────────────────────────────────────────────────────
  function togglePanel(panelId, btnId) {
    document.getElementById(panelId)?.classList.toggle("open");
    document.getElementById(btnId)?.classList.toggle("open");
  }

  // ─── Active Game Helpers ──────────────────────────────────────────────────
  function getGame() {
    if (activeGameDirty && currentEditingGameSnapshot) return currentEditingGameSnapshot;
    const g = window.ScoreDB.getActiveGame();
    if (g) {
      currentEditingGameSnapshot = structuredClone(g);
    }
    return g;
  }

  function scheduleActiveGameSave() {
    activeGameDirty = true;
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(() => {
      flushActiveGameSave();
    }, 500);
  }

  async function flushActiveGameSave() {
    clearTimeout(saveDebounceTimer);
    if (!activeGameDirty || !currentEditingGameSnapshot) return;
    const toSave = structuredClone(currentEditingGameSnapshot);
    activeGameDirty = false;
    try {
      await withPinGuard(() => window.ScoreDB.saveActiveGame(toSave));
    } catch {
      // Errors toasted by withPinGuard
    }
  }

  // ─── Main Render Pipeline ─────────────────────────────────────────────────
  function renderAll(opts = {}) {
    const preserveFocus = Boolean(opts.preserveFocus);
    const snap = window.ScoreDB.getStateSnapshot();
    const season = window.ScoreDB.getActiveSeason();
    const game = window.ScoreDB.getActiveGame();
    if (!season || !game) return;

    if (!activeGameDirty) {
      currentEditingGameSnapshot = structuredClone(game);
    }

    renderHero(snap, season);
    syncSettingsInputs(season, currentEditingGameSnapshot || game, preserveFocus);
    renderScores(currentEditingGameSnapshot || game, preserveFocus);
    renderPrizes(currentEditingGameSnapshot || game);
    renderPaycheck(snap, season);
    renderResult(currentEditingGameSnapshot || game);
    if (currentTab === "graphs") renderActiveCharts(currentEditingGameSnapshot || game);
    if (currentTab === "history") renderHistory(snap);
    if (currentTab === "stats") renderStats(snap);
    syncCloudInputs();
  }

  function renderHero(snap, season) {
    const sel = document.getElementById("seasonSelect");
    if (sel) {
      const optionsHtml = snap.seasons
        .map((s) => `<option value="${esc(s.id)}"${s.id === season.id ? " selected" : ""}>${esc(s.name)}</option>`)
        .join("");
      if (sel.innerHTML !== optionsHtml) sel.innerHTML = optionsHtml;
      sel.value = season.id;
    }

    const series = calc.computeSeasonSeries(season, snap.games);
    document.getElementById("ov1NameDisplay").textContent = season.team1;
    document.getElementById("ov2NameDisplay").textContent = season.team2;
    document.getElementById("ov1ScoreDisplay").textContent = series.series1;
    document.getElementById("ov2ScoreDisplay").textContent = series.series2;

    const sub1 = series.baseline1 > 0 ? `${series.wins1} won + ${series.baseline1} base` : `${series.wins1} won`;
    const sub2 = series.baseline2 > 0 ? `${series.wins2} won + ${series.baseline2} base` : `${series.wins2} won`;
    document.getElementById("ov1SubDisplay").textContent = sub1;
    document.getElementById("ov2SubDisplay").textContent = sub2;
    document.getElementById("heroEyebrow").textContent = `Series score · ${series.finishedCount} archived`;
  }

  function syncSettingsInputs(season, game, preserveFocus) {
    const activeEl = document.activeElement;
    const setIfFree = (id, val) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (preserveFocus && el === activeEl) return;
      el.value = val;
    };
    setIfFree("gameTitleInput", game.title);
    setIfFree("team1Input", game.team1);
    setIfFree("team2Input", game.team2);
    setIfFree("roundsInput", game.rounds);
    const players = calc.normalizePlayers(season.players);
    for (let i = 0; i < 4; i++) {
      setIfFree(`p${i + 1}Input`, players[i]);
    }
  }

  function getCellPrizeCount(game, roundNum, team) {
    return (game?.prizes || []).filter((p) => p.round === roundNum && p.team === team).length;
  }

  function renderSingleScoreCell(game, idx, team) {
    const btn = document.getElementById(`cell_${team}_${idx}`);
    if (!btn) return;
    const val = team === 1 ? game.s1[idx] : game.s2[idx];
    const hasPrize = getCellPrizeCount(game, idx + 1, team) > 0;
    const isActive = padState.open && padState.roundIdx === idx && padState.team === team;

    btn.classList.toggle("is-empty", val === null);
    btn.classList.toggle("is-neg", val !== null && val < 0);
    btn.classList.toggle("is-active", isActive);
    btn.innerHTML = `${val === null ? "—" : esc(fmtNum(val))}${hasPrize ? '<span class="cell-prize-pip">♦</span>' : ""}`;
  }

  function renderScores(game, preserveFocus) {
    document.getElementById("gameTitleDisplay").textContent = game.title;
    document.getElementById("th1").textContent = game.team1;
    document.getElementById("th2").textContent = game.team2;
    updateLiveTotalsBadge(game);

    const tb = document.getElementById("scoreBody");
    const existingRows = tb.querySelectorAll("tr").length;

    // Fast in-place update on Realtime refresh while preserving active pad cell display
    if (preserveFocus && existingRows === game.rounds) {
      for (let i = 0; i < game.rounds; i++) {
        if (!(padState.open && padState.roundIdx === i && padState.team === 1)) {
          renderSingleScoreCell(game, i, 1);
        }
        if (!(padState.open && padState.roundIdx === i && padState.team === 2)) {
          renderSingleScoreCell(game, i, 2);
        }
      }
      refreshPrizeMarkers(game);
      if (padState.open) renderPadUI();
      return;
    }

    tb.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (let i = 0; i < game.rounds; i++) {
      const r = i + 1;
      const hp = game.prizes.some((p) => p.round === r);
      const isRowActive = padState.open && padState.roundIdx === i;
      const tr = document.createElement("tr");
      if (hp) tr.classList.add("prize-marked");
      if (isRowActive) tr.classList.add("row-active");

      const v1 = game.s1[i];
      const v2 = game.s2[i];
      const p1 = getCellPrizeCount(game, r, 1) > 0;
      const p2 = getCellPrizeCount(game, r, 2) > 0;
      const cls1 = `score-cell${v1 === null ? " is-empty" : ""}${v1 !== null && v1 < 0 ? " is-neg" : ""}${isRowActive && padState.team === 1 ? " is-active" : ""}`;
      const cls2 = `score-cell${v2 === null ? " is-empty" : ""}${v2 !== null && v2 < 0 ? " is-neg" : ""}${isRowActive && padState.team === 2 ? " is-active" : ""}`;

      tr.innerHTML = `
        <td class="round-num">${r}${hp ? " 🏆" : ""}</td>
        <td><button type="button" class="${cls1}" id="cell_1_${i}" onclick="openScorePad(${i},1)">${v1 === null ? "—" : esc(fmtNum(v1))}${p1 ? '<span class="cell-prize-pip">♦</span>' : ""}</button></td>
        <td><button type="button" class="${cls2}" id="cell_2_${i}" onclick="openScorePad(${i},2)">${v2 === null ? "—" : esc(fmtNum(v2))}${p2 ? '<span class="cell-prize-pip">♦</span>' : ""}</button></td>`;
      frag.appendChild(tr);
    }
    tb.appendChild(frag);
    if (padState.open) renderPadUI();
  }

  function updateLiveTotalsBadge(game) {
    const el = document.getElementById("liveTotalsDisplay");
    if (!el) return;
    const gs = calc.computeGameStats(game);
    if (gs.playedRounds === 0) {
      el.textContent = "No rounds yet";
      return;
    }
    if (!isGameCalculated(game)) {
      el.textContent = `${gs.playedRounds}/${game.rounds} rds · tap Calculate`;
      return;
    }
    el.innerHTML = `<span class="t1">${fmtNum(gs.net1)}</span> &ndash; <span class="t2">${fmtNum(gs.net2)}</span> · ${gs.playedRounds}/${game.rounds} rds`;
  }

  function refreshPrizeMarkers(game) {
    const g = game || getGame();
    if (!g) return;
    for (let i = 0; i < g.rounds; i++) {
      const r = i + 1;
      const hp = g.prizes.some((p) => p.round === r);
      const tr = document.getElementById(`cell_1_${i}`)?.closest("tr");
      if (!tr) continue;
      tr.classList.toggle("prize-marked", hp);
      tr.querySelector(".round-num").textContent = r + (hp ? " 🏆" : "");
      if (!(padState.open && padState.roundIdx === i && padState.team === 1)) {
        renderSingleScoreCell(g, i, 1);
      }
      if (!(padState.open && padState.roundIdx === i && padState.team === 2)) {
        renderSingleScoreCell(g, i, 2);
      }
    }
  }

  function updateScoreCellHighlight() {
    document.querySelectorAll("#scoreBody tr.row-active").forEach((tr) => tr.classList.remove("row-active"));
    document.querySelectorAll("#scoreBody .score-cell.is-active").forEach((btn) => btn.classList.remove("is-active"));
    if (!padState.open) return;
    const activeBtn = document.getElementById(`cell_${padState.team}_${padState.roundIdx}`);
    if (activeBtn) {
      activeBtn.classList.add("is-active");
      activeBtn.closest("tr")?.classList.add("row-active");
    }
  }

  function renderPadUI() {
    const game = getGame();
    if (!game) return;
    const roundNum = padState.roundIdx + 1;
    const teamName = padState.team === 1 ? game.team1 : game.team2;
    const prizeCount = getCellPrizeCount(game, roundNum, padState.team);

    const roundEl = document.getElementById("padRoundLabel");
    const teamEl = document.getElementById("padTeamLabel");
    const prizeBadge = document.getElementById("padPrizeBadge");
    const exprEl = document.getElementById("padExprDisplay");
    const previewEl = document.getElementById("padPreviewDisplay");

    if (roundEl) roundEl.textContent = `R${roundNum}`;
    if (teamEl) {
      teamEl.textContent = teamName;
      teamEl.className = `pad-team-name t${padState.team}`;
    }
    if (prizeBadge) {
      prizeBadge.classList.toggle("is-hidden", prizeCount === 0);
      prizeBadge.textContent = `♦ ${prizeCount}`;
    }

    const displayExpr = String(padState.expr || "").replace(/-/g, "−");
    if (exprEl) {
      if (!displayExpr.trim()) {
        exprEl.innerHTML = `<span class="pad-placeholder">—</span>`;
      } else {
        exprEl.textContent = displayExpr;
        exprEl.scrollLeft = exprEl.scrollWidth;
      }
    }
    if (previewEl) {
      const res = evalScoreExpr(padState.expr);
      if (res.hasOp && !res.empty) {
        previewEl.textContent = `= ${fmtNum(res.value)}`;
      } else {
        previewEl.textContent = "";
      }
    }
  }

  function ensurePadCellVisible(roundIdx, team) {
    requestAnimationFrame(() => {
      const btn = document.getElementById(`cell_${team}_${roundIdx}`);
      const pad = document.getElementById("scorePad");
      if (!btn || !pad) return;

      const wrap = btn.closest(".score-wrap");
      if (wrap) {
        const wRect = wrap.getBoundingClientRect();
        const bRect = btn.getBoundingClientRect();
        const desiredTop = wRect.top + wRect.height / 2 - bRect.height / 2;
        wrap.scrollTop += bRect.top - desiredTop;
      }

      // Also scroll main viewport if the cell sits below the top edge of the open numpad
      requestAnimationFrame(() => {
        const rect = btn.getBoundingClientRect();
        const padTop = pad.getBoundingClientRect().top;
        if (rect.bottom > padTop - 16) {
          window.scrollBy({ top: rect.bottom - (padTop - 28), behavior: "smooth" });
        } else if (rect.top < 16) {
          window.scrollBy({ top: rect.top - 24, behavior: "smooth" });
        }
      });
    });
  }

  async function openScorePad(roundIdx, team) {
    const game = getGame();
    if (!game) return;
    if (padState.open && (padState.roundIdx !== roundIdx || padState.team !== team)) {
      await flushActiveGameSave();
    }
    const clampedIdx = Math.max(0, Math.min(game.rounds - 1, parseInt(roundIdx, 10) || 0));
    const t = team === 2 ? 2 : 1;
    const currentVal = t === 1 ? game.s1[clampedIdx] : game.s2[clampedIdx];

    padState = {
      open: true,
      roundIdx: clampedIdx,
      team: t,
      expr: currentVal === null ? "" : String(currentVal),
      replaceOnDigit: currentVal !== null,
    };

    document.body.classList.add("pad-open");
    const pad = document.getElementById("scorePad");
    if (pad) {
      pad.classList.add("open");
      pad.setAttribute("aria-hidden", "false");
    }

    updateScoreCellHighlight();
    renderPadUI();
    ensurePadCellVisible(clampedIdx, t);
  }

  async function closeScorePad() {
    if (!padState.open) return;
    applyPadExprToGame(false);
    padState.open = false;
    padState.replaceOnDigit = false;
    document.body.classList.remove("pad-open");
    const pad = document.getElementById("scorePad");
    if (pad) {
      pad.classList.remove("open");
      pad.setAttribute("aria-hidden", "true");
    }
    updateScoreCellHighlight();
    await flushActiveGameSave();
  }

  function applyPadExprToGame(updateUi = true) {
    const game = getGame();
    if (!game) return;
    const res = evalScoreExpr(padState.expr);
    const nextVal = res.empty ? null : res.value;
    const prevVal = padState.team === 1 ? game.s1[padState.roundIdx] : game.s2[padState.roundIdx];
    const changed = nextVal !== prevVal;

    if (changed) {
      if (padState.team === 1) game.s1[padState.roundIdx] = nextVal;
      else game.s2[padState.roundIdx] = nextVal;
      currentEditingGameSnapshot = game;
      renderSingleScoreCell(game, padState.roundIdx, padState.team);
      updateLiveTotalsBadge(game);
      renderPrizeControls(game);
      updatePrizeAddButtons(game);
      if (!isGameCalculated(game)) {
        renderResult(game);
        if (currentTab === "graphs") renderActiveCharts(game);
      }
      scheduleActiveGameSave();
    }
    if (updateUi) renderPadUI();
  }

  function padDigit(d) {
    if (!padState.open) return;
    if (padState.replaceOnDigit) {
      padState.expr = "";
      padState.replaceOnDigit = false;
    }
    // Avoid useless leading zero like "05" on the current term
    const cur = padState.expr;
    if (cur === "0") {
      padState.expr = d;
    } else if (cur === "-0") {
      padState.expr = "-" + d;
    } else if (/(?:[+\-]\s+)0$/.test(cur)) {
      padState.expr = cur.slice(0, -1) + d;
    } else {
      padState.expr += d;
    }
    applyPadExprToGame();
  }

  function padOp(op) {
    if (!padState.open) return;
    padState.replaceOnDigit = false;
    const e = padState.expr.trim();
    if (e === "") {
      if (op === "-") {
        padState.expr = "-";
        renderPadUI();
      }
      return;
    }
    if (e === "-") {
      if (op === "+") {
        padState.expr = "";
        renderPadUI();
      }
      return;
    }
    if (/[+\-]$/.test(e)) {
      padState.expr = e.slice(0, -1).trimEnd() + ` ${op} `;
    } else {
      padState.expr = `${e} ${op} `;
    }
    renderPadUI();
  }

  function padPreset(delta) {
    if (!padState.open) return;
    padState.replaceOnDigit = false;
    const e = padState.expr.trim();
    const signStr = delta < 0 ? "-" : "+";
    const absStr = String(Math.abs(delta));
    if (e === "" || e === "-") {
      padState.expr = String(delta);
    } else if (/[+\-]$/.test(e)) {
      padState.expr = `${e.slice(0, -1).trimEnd()} ${signStr} ${absStr}`;
    } else {
      padState.expr = `${e} ${signStr} ${absStr}`;
    }
    applyPadExprToGame();
  }

  function padToggleSign() {
    if (!padState.open) return;
    padState.replaceOnDigit = false;
    const e = padState.expr.trim();
    if (e === "") {
      padState.expr = "-";
      renderPadUI();
      return;
    }
    if (e === "-") {
      padState.expr = "";
      renderPadUI();
      return;
    }
    const res = evalScoreExpr(e);
    if (!res.empty && res.value !== null) {
      padState.expr = String(res.value === 0 ? 0 : -res.value);
      applyPadExprToGame();
    }
  }

  function padBackspace() {
    if (!padState.open) return;
    padState.replaceOnDigit = false;
    const trimmed = padState.expr.replace(/\s+$/, "");
    if (!trimmed) {
      padState.expr = "";
    } else {
      padState.expr = trimmed.slice(0, -1).replace(/\s+$/, "");
    }
    applyPadExprToGame();
  }

  function padClear() {
    if (!padState.open) return;
    padState.replaceOnDigit = false;
    padState.expr = "";
    applyPadExprToGame();
  }

  async function padNext() {
    if (!padState.open) return;
    applyPadExprToGame(false);
    await flushActiveGameSave();
    const game = getGame();
    if (!game) return;
    if (padState.team === 1) {
      await openScorePad(padState.roundIdx, 2);
    } else if (padState.roundIdx + 1 < game.rounds) {
      await openScorePad(padState.roundIdx + 1, 1);
    } else {
      await closeScorePad();
      showToast("Reached last round");
    }
  }

  async function padAddPrize() {
    if (!padState.open) return;
    applyPadExprToGame(false);
    await flushActiveGameSave();
    const t = padState.team;
    const r = padState.roundIdx + 1;
    await applyPrizeToRound(t, r);
    const updated = getGame();
    if (updated && padState.open) {
      const nextVal = t === 1 ? updated.s1[r - 1] : updated.s2[r - 1];
      padState.expr = nextVal === null ? "" : String(nextVal);
      padState.replaceOnDigit = nextVal !== null;
      renderPadUI();
    }
  }

  function parseScoreText(raw) {
    const t = String(raw ?? "").trim();
    if (t === "") return { valid: true, value: null };
    if (t === "-" || t === "+" || t === "." || t === "-." || t === "+.") return { valid: false, partial: true };
    const n = Number(t);
    if (!Number.isFinite(n)) return { valid: false, partial: false };
    return { valid: true, value: n };
  }

  // ─── Prizes ───────────────────────────────────────────────────────────────
  function renderPrizeControls(game) {
    const g = game || getGame();
    if (!g) return;
    const toggle = document.getElementById("prizeManualToggle");
    const autoBadge = document.getElementById("prizeAutoTarget");
    const picker = document.getElementById("prizeManualPicker");
    const input = document.getElementById("prizeManualRoundInput");
    const info = getLastScoredRoundInfo(g);
    const maxR = Math.max(1, g.rounds || 1);

    if (prizeManualRound === null) {
      prizeManualRound = info.round;
    } else {
      prizeManualRound = Math.max(1, Math.min(maxR, prizeManualRound));
    }

    if (toggle) toggle.checked = prizeManualMode;
    if (autoBadge) {
      autoBadge.classList.toggle("is-hidden", prizeManualMode);
      autoBadge.textContent = info.hasAny ? `Auto → Round ${info.round}` : "Auto → Round 1 (no scores yet)";
    }
    if (picker) {
      picker.classList.toggle("is-hidden", !prizeManualMode);
    }
    if (input) {
      input.max = String(maxR);
      if (document.activeElement !== input) {
        input.value = String(prizeManualRound);
      }
    }
  }

  function updatePrizeAddButtons(game) {
    const g = game || getGame();
    if (!g) return;
    const targetR = getPrizeTargetRound(g);
    document.querySelectorAll(".prize-add-btn").forEach((btn) => {
      btn.textContent = `+ Add (R${targetR})`;
    });
  }

  function togglePrizeManualMode(enabled) {
    prizeManualMode = Boolean(enabled);
    const game = getGame();
    if (prizeManualMode && game) {
      prizeManualRound = getLastScoredRound(game);
    }
    renderPrizes(game);
  }

  function setPrizeManualRound(raw) {
    const game = getGame();
    if (!game) return;
    const maxR = Math.max(1, game.rounds || 1);
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) return;
    prizeManualRound = Math.max(1, Math.min(maxR, parsed));
    updatePrizeAddButtons(game);
  }

  function stepPrizeManualRound(delta) {
    const game = getGame();
    if (!game) return;
    const maxR = Math.max(1, game.rounds || 1);
    const base = prizeManualRound !== null ? prizeManualRound : getLastScoredRound(game);
    prizeManualRound = Math.max(1, Math.min(maxR, base + delta));
    const input = document.getElementById("prizeManualRoundInput");
    if (input) input.value = String(prizeManualRound);
    updatePrizeAddButtons(game);
  }

  function renderPrizes(game) {
    const container = document.getElementById("prizeSection");
    if (!container || !game) return;
    renderPrizeControls(game);
    container.innerHTML = renderPrizeTeamHtml(game, 1) + renderPrizeTeamHtml(game, 2);
  }

  function renderPrizeTeamHtml(game, team) {
    const name = team === 1 ? game.team1 : game.team2;
    const targetR = getPrizeTargetRound(game);
    const list = game.prizes.filter((p) => p.team === team).sort((a, b) => a.round - b.round);
    const total = list.reduce((a, p) => a + p.pts, 0);
    const items =
      list.length === 0
        ? `<div class="prize-empty">No prizes yet</div>`
        : list
            .map(
              (p) => `<div class="prize-item">
          <div class="prize-item-left">
            <span class="prize-dot">♦</span>
            <span>Round <strong>${p.round}</strong></span>
            <span class="prize-round-label">&minus;${p.pts} pts</span>
          </div>
          <button type="button" class="prize-del" onclick="removePrize('${esc(String(p.id))}')" aria-label="Remove prize">&#10005;</button>
        </div>`
            )
            .join("");

    return `<div class="prize-team-block">
      <div class="prize-team-header">
        <div>
          <div class="prize-team-name">${esc(name)}</div>
          <div class="prize-meta">${list.length} prize(s) &mdash; total &minus;${total} pts</div>
        </div>
        <button type="button" class="btn btn-accent btn-sm prize-add-btn" onclick="addPrize(${team})">+ Add (R${targetR})</button>
      </div>
      <div class="prize-list">${items}</div>
    </div>`;
  }

  async function applyPrizeToRound(team, roundNum) {
    const game = getGame();
    if (!game) return;
    const maxR = Math.max(1, game.rounds || 1);
    const r = Math.max(1, Math.min(maxR, parseInt(roundNum, 10) || 1));

    await withPinGuard(async () => {
      const next = structuredClone(game);
      next.prizes.push({ team, round: r, pts: 100, id: Date.now() + Math.floor(Math.random() * 1000) });
      if (team === 1) next.s1[r - 1] = (next.s1[r - 1] ?? 0) - 100;
      else next.s2[r - 1] = (next.s2[r - 1] ?? 0) - 100;
      currentEditingGameSnapshot = next;
      activeGameDirty = false;
      await window.ScoreDB.saveActiveGame(next);
      renderAll({ preserveFocus: false });
      showToast(`Prize added — Round ${r} (−100)`);
    });
  }

  async function addPrize(team) {
    await flushActiveGameSave();
    const game = getGame();
    if (!game) return;
    const maxR = Math.max(1, game.rounds || 1);
    let r;
    if (prizeManualMode) {
      const inputVal = parseInt(document.getElementById("prizeManualRoundInput")?.value, 10);
      if (Number.isNaN(inputVal) || inputVal < 1 || inputVal > maxR) {
        showToast(`Enter a round between 1 and ${maxR}`);
        return;
      }
      r = inputVal;
      prizeManualRound = r;
    } else {
      r = getLastScoredRound(game);
    }

    await applyPrizeToRound(team, r);
  }

  async function removePrize(idStr) {
    await flushActiveGameSave();
    const game = getGame();
    if (!game) return;
    const prize = game.prizes.find((p) => String(p.id) === String(idStr));
    if (!prize) return;

    await withPinGuard(async () => {
      const next = structuredClone(game);
      const target = next.prizes.find((p) => String(p.id) === String(idStr));
      if (!target) return;
      if (target.team === 1) next.s1[target.round - 1] = (next.s1[target.round - 1] ?? 0) + target.pts;
      else next.s2[target.round - 1] = (next.s2[target.round - 1] ?? 0) + target.pts;
      next.prizes = next.prizes.filter((p) => String(p.id) !== String(idStr));
      currentEditingGameSnapshot = next;
      activeGameDirty = false;
      await window.ScoreDB.saveActiveGame(next);
      renderAll({ preserveFocus: false });
      showToast("Prize removed");
    });
  }

  // ─── Paycheck (Global Ledger) ─────────────────────────────────────────────
  function renderPaycheck(snap, season) {
    const paylog = snap.paylog || [];
    const players = calc.normalizePlayers(season.players);
    const last = paylog.length > 0 ? paylog[0] : null;
    document.getElementById("lastPayerBadge").textContent = last
      ? `💰 ${last.player_name} (${last.team_name}) — ${fmtDate(last.paid_at)}`
      : "— No record yet";

    const grid = document.getElementById("playersGrid");
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 4; i++) {
      const name = players[i];
      const teamName = i < 2 ? season.team1 : season.team2;
      const isLast = last && last.player_idx === i;
      const myLog = paylog.filter((e) => e.player_idx === i).slice(0, 5);
      const miniHtml =
        myLog.length === 0
          ? `<div style="font-size:11px;color:var(--muted-dim)">No payments</div>`
          : myLog.map((e) => `<div class="player-mini-log-entry">${esc(fmtDate(e.paid_at))}</div>`).join("");

      const block = document.createElement("div");
      block.className = "player-block" + (isLast ? " last-paid-block" : "");
      block.innerHTML = `
        <div class="player-block-header">
          <div>
            <div class="player-name-display">${esc(name)}</div>
            <div class="player-team-tag">${esc(teamName)}</div>
          </div>
          ${isLast ? '<div class="last-paid-chip">Last paid</div>' : ""}
        </div>
        <button type="button" class="player-pay-btn${isLast ? " active-payer" : ""}" onclick="markPaid(${i})">💰 Mark as paid</button>
        <div class="player-mini-log">${miniHtml}</div>`;
      frag.appendChild(block);
    }
    grid.appendChild(frag);

    const logEl = document.getElementById("payLogFull");
    if (paylog.length === 0) {
      logEl.innerHTML = `<div class="pay-empty">No payments recorded yet</div>`;
      return;
    }
    logEl.innerHTML = paylog
      .slice(0, 100)
      .map(
        (e, idx) => `
      <div class="pay-entry">
        <div>
          <div class="pay-entry-team">${idx === 0 ? "💰 " : ""}${esc(e.player_name)}</div>
          <div style="font-size:11px;color:var(--muted-dim)">${esc(e.team_name)}</div>
        </div>
        <div class="pay-entry-right">
          <div class="pay-entry-meta">${esc(fmtDate(e.paid_at))}</div>
          <button type="button" class="row-del-btn" onclick="deletePayEntry('${esc(e.id)}')" title="Remove entry" aria-label="Remove payment entry">&#10005;</button>
        </div>
      </div>`
      )
      .join("");
  }

  async function markPaid(playerIdx) {
    const season = window.ScoreDB.getActiveSeason();
    if (!season) return;
    const players = calc.normalizePlayers(season.players);
    const player_name = players[playerIdx];
    const team = playerIdx < 2 ? 1 : 2;
    const team_name = team === 1 ? season.team1 : season.team2;

    await withPinGuard(async () => {
      await window.ScoreDB.addPayEntry({ player_idx: playerIdx, player_name, team, team_name });
      showToast(`${player_name} marked as paid`);
    });
  }

  async function deletePayEntry(id) {
    const ok = await modal({
      title: "Delete payment record?",
      body: "Remove this entry from the global payment log?",
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;
    await withPinGuard(async () => {
      await window.ScoreDB.deletePayEntry(id);
      showToast("Payment removed");
    });
  }

  async function clearPayLog() {
    const snap = window.ScoreDB.getStateSnapshot();
    if (!snap.paylog.length) return;
    const ok = await modal({
      title: "Clear payment log?",
      body: "This removes the entire global payment history across all devices. It can't be undone.",
      confirmText: "Clear log",
      danger: true,
    });
    if (!ok) return;
    await withPinGuard(async () => {
      await window.ScoreDB.clearPayLog();
      showToast("Payment log cleared");
    });
  }

  // ─── Result ───────────────────────────────────────────────────────────────
  function renderResult(game) {
    const gs = calc.computeGameStats(game);
    const wb = document.getElementById("winnerBanner");
    const body = document.getElementById("resultBody");
    if (!isGameCalculated(game)) {
      wb.classList.remove("show");
      if (gs.playedRounds === 0) {
        body.innerHTML = `<div class="result-empty"><span class="glyph">♥</span>Enter round scores and tap Calculate to see the result.</div>`;
      } else {
        const msg =
          calculatedGameId === game.id
            ? "Scores updated — tap Calculate to view the result."
            : `${gs.playedRounds} round(s) entered — tap Calculate to view the result.`;
        body.innerHTML = `<div class="result-empty"><span class="glyph">♥</span><p>${esc(msg)}</p><button type="button" class="btn btn-accent btn-sm" style="margin-top:12px" onclick="calculateResult(true)">&#9654; Calculate</button></div>`;
      }
      return;
    }

    if (gs.winnerTeam === 0) {
      wb.textContent = "It's a tie!";
      wb.style.color = "var(--muted)";
      wb.style.borderColor = "var(--border)";
      wb.style.background = "var(--surface2)";
    } else {
      wb.textContent = `🏆 ${gs.winnerTeam === 1 ? game.team1 : game.team2} leads!`;
      wb.style.color = "var(--accent2)";
      wb.style.borderColor = "rgba(111,176,155,0.3)";
      wb.style.background = "rgba(111,176,155,0.08)";
    }
    wb.classList.add("show");

    let rowsHtml = "";
    let r1 = 0;
    let r2 = 0;
    for (let i = 0; i <= gs.lastPlayedIdx; i++) {
      const v1 = game.s1[i];
      const v2 = game.s2[i];
      r1 += v1 ?? 0;
      r2 += v2 ?? 0;
      const diff = r1 - r2;
      let lead = `<span class="tie-c">Tie</span>`;
      if (diff < 0) lead = `<span class="lead-t1">${esc(game.team1)} +${fmtNum(Math.abs(diff))}</span>`;
      else if (diff > 0) lead = `<span class="lead-t2">${esc(game.team2)} +${fmtNum(diff)}</span>`;
      rowsHtml += `<tr><td class="round-num">${i + 1}</td><td>${fmtNum(r1)}</td><td>${fmtNum(r2)}</td><td style="font-size:12px">${lead}</td></tr>`;
    }

    body.innerHTML = `
      <div class="result-cards">
        <div class="result-card ${gs.winnerTeam === 1 ? "winner" : ""}">
          <div class="result-team">${esc(game.team1)} ${gs.winnerTeam === 1 ? "🏆" : ""}</div>
          <div class="result-score">${fmtNum(gs.net1)}</div>
          <div class="result-detail">raw ${fmtNum(gs.raw1)} &minus; prizes ${fmtNum(gs.prize1)}</div>
        </div>
        <div class="result-card ${gs.winnerTeam === 2 ? "winner" : ""}">
          <div class="result-team">${esc(game.team2)} ${gs.winnerTeam === 2 ? "🏆" : ""}</div>
          <div class="result-score">${fmtNum(gs.net2)}</div>
          <div class="result-detail">raw ${fmtNum(gs.raw2)} &minus; prizes ${fmtNum(gs.prize2)}</div>
        </div>
      </div>
      <p class="section-label">Cumulative score by played round (${gs.playedRounds} played)</p>
      <div class="running-wrap">
        <table>
          <thead>
            <tr><th>Round</th><th>${esc(game.team1)}</th><th>${esc(game.team2)}</th><th>Lead</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;
  }

  async function calculateResult(stayOnTab = false) {
    await flushActiveGameSave();
    const game = getGame();
    if (!game) return;
    if (calc.computeGameStats(game).playedRounds === 0) {
      showToast("Enter at least one round score first");
      if (!stayOnTab) switchTab("result");
      return;
    }
    calculatedGameId = game.id;
    calculatedSignature = gameScoreSignature(game);
    updateLiveTotalsBadge(game);
    renderResult(game);
    if (stayOnTab) {
      if (currentTab === "graphs") renderActiveCharts(game);
    } else {
      switchTab("result");
    }
  }

  // ─── Graphs (Browser Canvas) ──────────────────────────────────────────────
  function renderActiveCharts(game) {
    const g = game || getGame();
    if (!g) return;
    const waitingEl = document.getElementById("graphsWaiting");
    const contentEl = document.getElementById("graphsContent");
    const waitingTextEl = document.getElementById("graphsWaitingText");
    const gs = calc.computeGameStats(g);

    if (!isGameCalculated(g) || gs.playedRounds === 0) {
      if (waitingEl) waitingEl.classList.remove("is-hidden");
      if (contentEl) contentEl.classList.add("is-hidden");
      if (waitingTextEl) {
        if (gs.playedRounds === 0) {
          waitingTextEl.textContent = "Enter round scores and tap Calculate to generate graphs.";
        } else if (calculatedGameId === g.id) {
          waitingTextEl.textContent = "Scores updated — tap Calculate to regenerate graphs.";
        } else {
          waitingTextEl.textContent = "Tap Calculate first to generate graphs for this game.";
        }
      }
      return;
    }

    if (waitingEl) waitingEl.classList.add("is-hidden");
    if (contentEl) contentEl.classList.remove("is-hidden");

    window.ScoreCharts.renderAnaliz(document.getElementById("analizCanvas"), {
      team1: g.team1,
      team2: g.team2,
      s1: g.s1,
      s2: g.s2,
    });
    window.ScoreCharts.renderFark(document.getElementById("farkCanvas"), {
      team1: g.team1,
      team2: g.team2,
      s1: g.s1,
      s2: g.s2,
    });
  }

  function downloadActiveChart(type) {
    const game = getGame();
    if (!isGameCalculated(game)) {
      showToast("Tap Calculate first to generate graphs");
      return;
    }
    const title = (game?.title || "game").replace(/\s+/g, "_");
    const canvas = document.getElementById(type === "fark" ? "farkCanvas" : "analizCanvas");
    window.ScoreCharts.downloadCanvas(canvas, `${title}_${type}.png`);
  }

  // ─── History Tab ──────────────────────────────────────────────────────────
  function setHistoryScope(scope) {
    historyScope = scope;
    document.getElementById("histScopeSeason").classList.toggle("active", scope === "season");
    document.getElementById("histScopeAll").classList.toggle("active", scope === "all");
    renderHistory(window.ScoreDB.getStateSnapshot());
  }

  function renderHistory(snap) {
    const listEl = document.getElementById("historyList");
    const countEl = document.getElementById("historyCount");
    const seasonMap = new Map(snap.seasons.map((s) => [s.id, s.name]));

    let games = snap.games.filter((g) => g.status === "finished");
    if (historyScope === "season") {
      games = games.filter((g) => g.season_id === snap.activeSeasonId);
    }
    games.sort((a, b) => new Date(b.finished_at || b.started_at || 0).getTime() - new Date(a.finished_at || a.started_at || 0).getTime());

    countEl.textContent = `${games.length} game${games.length === 1 ? "" : "s"}`;

    if (games.length === 0) {
      listEl.innerHTML = `<div class="result-empty"><span class="glyph">◷</span>No archived games yet.<br>Tap <strong>Finish &amp; Archive Game</strong> when a game ends.</div>`;
      return;
    }

    listEl.innerHTML = games
      .map((g) => {
        const gs = calc.computeGameStats(g);
        const sName = seasonMap.get(g.season_id) || "";
        const badgeClass = gs.winnerTeam === 1 ? "win1" : gs.winnerTeam === 2 ? "win2" : "";
        const winnerTxt =
          gs.winnerTeam === 0
            ? "Tie"
            : `🏆 ${gs.winnerTeam === 1 ? g.team1 : g.team2}`;
        return `
        <button type="button" class="history-card" onclick="openGameDetail('${esc(g.id)}')">
          <div class="hc-top">
            <div class="hc-title">${esc(g.title)}</div>
            <div class="hc-date">${esc(fmtShortDate(g.finished_at || g.started_at))}</div>
          </div>
          <div class="hc-score-row">
            <div class="hc-teams">
              <span class="hc-team-t1">${esc(g.team1)} ${fmtNum(gs.net1)}</span>
              <span class="hc-vs">vs</span>
              <span class="hc-team-t2">${fmtNum(gs.net2)} ${esc(g.team2)}</span>
            </div>
          </div>
          <div class="hc-meta">
            <span class="hc-badge ${badgeClass}">${esc(winnerTxt)}</span>
            <span class="hc-badge">${gs.playedRounds} rds</span>
            ${gs.prizeCount1 + gs.prizeCount2 > 0 ? `<span class="hc-badge">♦ ${gs.prizeCount1 + gs.prizeCount2} prize(s)</span>` : ""}
            ${historyScope === "all" && sName ? `<span class="hc-badge">${esc(sName)}</span>` : ""}
          </div>
          ${g.note ? `<div class="hc-note">${esc(g.note)}</div>` : ""}
        </button>`;
      })
      .join("");
  }

  // ─── Stats Tab ────────────────────────────────────────────────────────────
  function setStatsScope(scope) {
    statsScope = scope;
    document.getElementById("statsScopeSeason").classList.toggle("active", scope === "season");
    document.getElementById("statsScopeAll").classList.toggle("active", scope === "all");
    renderStats(window.ScoreDB.getStateSnapshot());
  }

  function renderStats(snap) {
    const body = document.getElementById("statsBody");
    const season = window.ScoreDB.getActiveSeason();
    let finished = snap.games.filter((g) => g.status === "finished");
    if (statsScope === "season") {
      finished = finished.filter((g) => g.season_id === snap.activeSeasonId);
    }

    if (finished.length === 0) {
      body.innerHTML = `<div class="result-empty"><span class="glyph">★</span>Archive at least one game to unlock detailed statistics.</div>`;
      return;
    }

    const st = calc.computeStats(finished, season?.team1, season?.team2);
    const total = Math.max(1, st.wins1 + st.wins2 + st.ties);
    const p1 = (st.wins1 / total) * 100;
    const pt = (st.ties / total) * 100;
    const p2 = (st.wins2 / total) * 100;

    const streakTxt =
      st.currentStreak.count === 0
        ? "No streak"
        : `${st.currentStreak.team === 1 ? st.team1 : st.team2} · ${st.currentStreak.count}W`;

    const fmtRecGame = (r) => (r ? `${fmtNum(r.score)} <span style="color:var(--muted-dim);font-weight:400">(${esc(r.title)})</span>` : "—");
    const fmtRecRound = (r) => (r ? `${fmtNum(r.score)} <span style="color:var(--muted-dim);font-weight:400">(${esc(r.title)} R${r.round})</span>` : "—");

    body.innerHTML = `
      <div class="h2h-wrap">
        <div class="h2h-labels">
          <span class="hc-team-t1">${esc(st.team1)} · ${st.wins1}W (${st.winRate1}%)</span>
          <span class="hc-team-t2">${st.wins2}W (${st.winRate2}%) · ${esc(st.team2)}</span>
        </div>
        <div class="h2h-bar">
          <div class="h2h-seg-t1" style="width:${p1}%"></div>
          <div class="h2h-seg-tie" style="width:${pt}%"></div>
          <div class="h2h-seg-t2" style="width:${p2}%"></div>
        </div>
        <div class="h2h-sub">
          <span>${st.gamesCount} archived game${st.gamesCount === 1 ? "" : "s"}</span>
          <span>${st.ties} tie${st.ties === 1 ? "" : "s"}</span>
          <span>${st.totalPlayedRounds} rounds played</span>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-label">Current Streak</div>
          <div class="stat-val">${esc(streakTxt)}</div>
          <div class="stat-sub">Best: ${st.bestStreak1}W vs ${st.bestStreak2}W</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Total Prizes</div>
          <div class="stat-val">${st.totalPrizes1} <span style="color:var(--muted-dim)">—</span> ${st.totalPrizes2}</div>
          <div class="stat-sub">&minus;${st.totalPrizePts1} vs &minus;${st.totalPrizePts2} pts</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">${esc(st.team1)} Avg</div>
          <div class="stat-val t1">${fmtNum(st.avgGame1)}</div>
          <div class="stat-sub">${fmtNum(st.avgRound1)} pts / round</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">${esc(st.team2)} Avg</div>
          <div class="stat-val t2">${fmtNum(st.avgGame2)}</div>
          <div class="stat-sub">${fmtNum(st.avgRound2)} pts / round</div>
        </div>
      </div>

      <p class="section-label">Records (lowest score wins in 101)</p>
      <div class="records-list">
        <div class="record-row">
          <span class="record-title">Best Game — ${esc(st.team1)}</span>
          <span class="record-value lead-t1">${fmtRecGame(st.bestGame1)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Best Game — ${esc(st.team2)}</span>
          <span class="record-value lead-t2">${fmtRecGame(st.bestGame2)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Worst Game — ${esc(st.team1)}</span>
          <span class="record-value">${fmtRecGame(st.worstGame1)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Worst Game — ${esc(st.team2)}</span>
          <span class="record-value">${fmtRecGame(st.worstGame2)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Best Single Round — ${esc(st.team1)}</span>
          <span class="record-value lead-t1">${fmtRecRound(st.bestRound1)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Best Single Round — ${esc(st.team2)}</span>
          <span class="record-value lead-t2">${fmtRecRound(st.bestRound2)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Worst Single Round — ${esc(st.team1)}</span>
          <span class="record-value">${fmtRecRound(st.worstRound1)}</span>
        </div>
        <div class="record-row">
          <span class="record-title">Worst Single Round — ${esc(st.team2)}</span>
          <span class="record-value">${fmtRecRound(st.worstRound2)}</span>
        </div>
      </div>`;
  }

  // ─── Game Detail & Edit Modal ─────────────────────────────────────────────
  function openGameDetail(gameId, startInEdit = false) {
    const snap = window.ScoreDB.getStateSnapshot();
    const game = snap.games.find((g) => g.id === gameId);
    if (!game) return;
    activeDetailGameId = gameId;
    detailEditMode = Boolean(startInEdit);
    detailDraft = structuredClone(game);
    renderGameDetailModal();
  }

  function renderGameDetailModal() {
    const snap = window.ScoreDB.getStateSnapshot();
    const game = detailEditMode ? detailDraft : snap.games.find((g) => g.id === activeDetailGameId);
    if (!game) {
      closeRichModal();
      return;
    }

    const gs = calc.computeGameStats(game);
    const season = snap.seasons.find((s) => s.id === game.season_id);

    if (!detailEditMode) {
      let roundsRows = "";
      let r1 = 0;
      let r2 = 0;
      const limit = gs.lastPlayedIdx >= 0 ? gs.lastPlayedIdx : -1;
      for (let i = 0; i <= limit; i++) {
        const s1v = game.s1[i];
        const s2v = game.s2[i];
        r1 += s1v ?? 0;
        r2 += s2v ?? 0;
        const hp = game.prizes.some((p) => p.round === i + 1);
        roundsRows += `<tr class="${hp ? "prize-marked" : ""}">
          <td class="round-num">${i + 1}${hp ? " 🏆" : ""}</td>
          <td>${s1v === null ? "—" : fmtNum(s1v)}</td>
          <td>${s2v === null ? "—" : fmtNum(s2v)}</td>
          <td style="font-size:11.5px;color:var(--muted);font-family:var(--mono)">${fmtNum(r1)} / ${fmtNum(r2)}</td>
        </tr>`;
      }

      const winnerLabel = gs.winnerTeam === 0 ? "Tie" : `🏆 ${gs.winnerTeam === 1 ? game.team1 : game.team2}`;
      const prizeHtml =
        game.prizes.length === 0
          ? `<div class="prize-empty" style="padding:8px 0">No prizes in this game</div>`
          : game.prizes
              .slice()
              .sort((a, b) => a.round - b.round)
              .map(
                (p) => `<div class="prize-item">
                <div class="prize-item-left"><span class="prize-dot">♦</span><span>${esc(p.team === 1 ? game.team1 : game.team2)} · Round ${p.round}</span></div>
                <span class="prize-round-label">&minus;${p.pts} pts</span>
              </div>`
              )
              .join("");

      openRichModal(
        game.title,
        `
        <div class="hc-meta" style="margin-bottom:10px">
          <span class="hc-badge ${gs.winnerTeam === 1 ? "win1" : gs.winnerTeam === 2 ? "win2" : ""}">${esc(winnerLabel)}</span>
          <span class="hc-badge">${esc(fmtDate(game.finished_at || game.started_at))}</span>
          ${season ? `<span class="hc-badge">${esc(season.name)}</span>` : ""}
        </div>
        ${game.note ? `<div class="hc-note" style="margin-bottom:12px">${esc(game.note)}</div>` : ""}

        <div class="result-cards">
          <div class="result-card ${gs.winnerTeam === 1 ? "winner" : ""}">
            <div class="result-team">${esc(game.team1)}</div>
            <div class="result-score">${fmtNum(gs.net1)}</div>
            <div class="result-detail">raw ${fmtNum(gs.raw1)} &minus; prizes ${fmtNum(gs.prize1)}</div>
          </div>
          <div class="result-card ${gs.winnerTeam === 2 ? "winner" : ""}">
            <div class="result-team">${esc(game.team2)}</div>
            <div class="result-score">${fmtNum(gs.net2)}</div>
            <div class="result-detail">raw ${fmtNum(gs.raw2)} &minus; prizes ${fmtNum(gs.prize2)}</div>
          </div>
        </div>

        <div class="detail-section">
          <p class="section-label">Charts</p>
          <div class="chart-stack">
            <div class="chart-card">
              <div class="chart-card-head">
                <span>ANALİZ</span>
                <button type="button" class="btn btn-xs" onclick="downloadDetailChart('analiz')">↓ PNG</button>
              </div>
              <canvas id="detailAnalizCanvas" width="900" height="520"></canvas>
            </div>
            <div class="chart-card">
              <div class="chart-card-head">
                <span>FARK</span>
                <button type="button" class="btn btn-xs" onclick="downloadDetailChart('fark')">↓ PNG</button>
              </div>
              <canvas id="detailFarkCanvas" width="900" height="520"></canvas>
            </div>
          </div>
        </div>

        <div class="detail-section">
          <p class="section-label">Round Breakdown (${gs.playedRounds} played)</p>
          ${
            limit < 0
              ? `<div class="prize-empty">No round scores recorded</div>`
              : `<div class="running-wrap">
                  <table>
                    <thead><tr><th>Round</th><th>${esc(game.team1)}</th><th>${esc(game.team2)}</th><th>Cumul.</th></tr></thead>
                    <tbody>${roundsRows}</tbody>
                  </table>
                </div>`
          }
        </div>

        <div class="detail-section">
          <p class="section-label">Prizes</p>
          <div class="prize-list">${prizeHtml}</div>
        </div>

        <div class="modal-actions" style="justify-content:space-between">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-sm" onclick="enterDetailEdit()">✎ Edit</button>
            <button type="button" class="btn btn-sm" onclick="reopenArchivedGame('${esc(game.id)}')">↺ Reopen</button>
            <button type="button" class="btn btn-green btn-sm" onclick="exportGameExcelById('${esc(game.id)}')">↓ Excel</button>
            <button type="button" class="btn btn-sm" onclick="shareGameWhatsAppById('${esc(game.id)}')">🔗 WA</button>
          </div>
          <button type="button" class="btn btn-danger btn-sm" onclick="deleteArchivedGame('${esc(game.id)}')">Delete</button>
        </div>
        `,
        true
      );

      requestAnimationFrame(() => {
        window.ScoreCharts.renderAnaliz(document.getElementById("detailAnalizCanvas"), {
          team1: game.team1,
          team2: game.team2,
          s1: game.s1,
          s2: game.s2,
        });
        window.ScoreCharts.renderFark(document.getElementById("detailFarkCanvas"), {
          team1: game.team1,
          team2: game.team2,
          s1: game.s1,
          s2: game.s2,
        });
      });
    } else {
      let editRows = "";
      for (let i = 0; i < detailDraft.rounds; i++) {
        const v1 = detailDraft.s1[i] === null ? "" : String(detailDraft.s1[i]);
        const v2 = detailDraft.s2[i] === null ? "" : String(detailDraft.s2[i]);
        const hp = detailDraft.prizes.some((p) => p.round === i + 1);
        editRows += `<tr class="${hp ? "prize-marked" : ""}">
          <td class="round-num">${i + 1}${hp ? " 🏆" : ""}</td>
          <td><input class="score-input" type="text" inputmode="text" placeholder="—" value="${esc(v1)}" oninput="updDetailScore(${i},1,this.value)"></td>
          <td><input class="score-input" type="text" inputmode="text" placeholder="—" value="${esc(v2)}" oninput="updDetailScore(${i},2,this.value)"></td>
        </tr>`;
      }

      const editPrizes =
        detailDraft.prizes.length === 0
          ? `<div class="prize-empty" style="padding:8px 0">No prizes</div>`
          : detailDraft.prizes
              .slice()
              .sort((a, b) => a.round - b.round)
              .map(
                (p) => `<div class="prize-item">
                <div class="prize-item-left"><span class="prize-dot">♦</span><span>${esc(p.team === 1 ? detailDraft.team1 : detailDraft.team2)} · Round ${p.round} (&minus;${p.pts})</span></div>
                <button type="button" class="prize-del" onclick="removeDetailPrize('${esc(String(p.id))}')">&#10005;</button>
              </div>`
              )
              .join("");

      openRichModal(
        `Edit: ${detailDraft.title}`,
        `
        <div class="form-grid">
          <label class="field full">Title<input type="text" id="detTitleInput" value="${esc(detailDraft.title)}" oninput="detailDraft.title=this.value"></label>
          <label class="field">Team 1<input type="text" id="detTeam1Input" value="${esc(detailDraft.team1)}" oninput="detailDraft.team1=this.value"></label>
          <label class="field">Team 2<input type="text" id="detTeam2Input" value="${esc(detailDraft.team2)}" oninput="detailDraft.team2=this.value"></label>
          <label class="field full">Note<textarea id="detNoteInput" oninput="detailDraft.note=this.value">${esc(detailDraft.note)}</textarea></label>
        </div>

        <div class="detail-section">
          <p class="section-label">Round Scores (blank = unplayed)</p>
          <div class="score-wrap" style="max-height:280px">
            <table>
              <thead><tr><th>Round</th><th>${esc(detailDraft.team1)}</th><th>${esc(detailDraft.team2)}</th></tr></thead>
              <tbody>${editRows}</tbody>
            </table>
          </div>
        </div>

        <div class="detail-section">
          <p class="section-label">Prizes</p>
          <div class="prize-list">${editPrizes}</div>
          <div class="detail-edit-prize-row">
            <label class="field" style="flex:1;min-width:120px">Team
              <select id="detPrizeTeam">
                <option value="1">${esc(detailDraft.team1)}</option>
                <option value="2">${esc(detailDraft.team2)}</option>
              </select>
            </label>
            <label class="field" style="width:90px">Round
              <input type="number" id="detPrizeRound" min="1" max="${detailDraft.rounds}" value="1">
            </label>
            <button type="button" class="btn btn-sm" onclick="addDetailPrize()">+ Prize (−100)</button>
          </div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn" onclick="cancelDetailEdit()">Cancel</button>
          <button type="button" class="btn btn-accent" onclick="saveDetailEdit()">Save changes</button>
        </div>
        `,
        true
      );
    }
  }

  function downloadDetailChart(type) {
    const title = (detailDraft?.title || "game").replace(/\s+/g, "_");
    const canvas = document.getElementById(type === "fark" ? "detailFarkCanvas" : "detailAnalizCanvas");
    window.ScoreCharts.downloadCanvas(canvas, `${title}_${type}.png`);
  }

  function enterDetailEdit() {
    const snap = window.ScoreDB.getStateSnapshot();
    const g = snap.games.find((x) => x.id === activeDetailGameId);
    if (!g) return;
    detailDraft = structuredClone(g);
    detailEditMode = true;
    renderGameDetailModal();
  }

  function cancelDetailEdit() {
    detailEditMode = false;
    renderGameDetailModal();
  }

  function updDetailScore(i, team, raw) {
    if (!detailDraft) return;
    const parsed = parseScoreText(raw);
    if (!parsed.valid) return;
    if (team === 1) detailDraft.s1[i] = parsed.value;
    else detailDraft.s2[i] = parsed.value;
  }

  function addDetailPrize() {
    if (!detailDraft) return;
    const team = parseInt(document.getElementById("detPrizeTeam").value, 10) === 2 ? 2 : 1;
    const r = Math.max(1, Math.min(detailDraft.rounds, parseInt(document.getElementById("detPrizeRound").value, 10) || 1));
    detailDraft.prizes.push({ team, round: r, pts: 100, id: Date.now() + Math.floor(Math.random() * 1000) });
    if (team === 1) detailDraft.s1[r - 1] = (detailDraft.s1[r - 1] ?? 0) - 100;
    else detailDraft.s2[r - 1] = (detailDraft.s2[r - 1] ?? 0) - 100;
    renderGameDetailModal();
  }

  function removeDetailPrize(idStr) {
    if (!detailDraft) return;
    const p = detailDraft.prizes.find((x) => String(x.id) === String(idStr));
    if (!p) return;
    if (p.team === 1) detailDraft.s1[p.round - 1] = (detailDraft.s1[p.round - 1] ?? 0) + p.pts;
    else detailDraft.s2[p.round - 1] = (detailDraft.s2[p.round - 1] ?? 0) + p.pts;
    detailDraft.prizes = detailDraft.prizes.filter((x) => String(x.id) !== String(idStr));
    renderGameDetailModal();
  }

  async function saveDetailEdit() {
    if (!detailDraft) return;
    await withPinGuard(async () => {
      await window.ScoreDB.updateFinishedGame(detailDraft.id, {
        title: detailDraft.title.trim() || "Game",
        team1: detailDraft.team1.trim() || "Team 1",
        team2: detailDraft.team2.trim() || "Team 2",
        note: detailDraft.note.trim(),
        s1: detailDraft.s1,
        s2: detailDraft.s2,
        prizes: detailDraft.prizes,
      });
      detailEditMode = false;
      renderGameDetailModal();
      showToast("Game updated — series & stats recalculated");
    });
  }

  async function deleteArchivedGame(gameId) {
    const ok = await modal({
      title: "Delete archived game?",
      body: "This permanently removes this game and recalculates the season series score and stats.",
      confirmText: "Delete game",
      danger: true,
    });
    if (!ok) return;
    await withPinGuard(async () => {
      await window.ScoreDB.deleteGame(gameId);
      closeRichModal();
      showToast("Archived game deleted");
    });
  }

  async function reopenArchivedGame(gameId) {
    const snap = window.ScoreDB.getStateSnapshot();
    const target = snap.games.find((g) => g.id === gameId);
    if (!target) return;
    const currentActive = snap.games.find((g) => g.season_id === target.season_id && g.status === "active");
    const activeStats = currentActive ? calc.computeGameStats(currentActive) : null;

    let mode = "discard_current";
    if (activeStats && activeStats.playedRounds > 0) {
      openRichModal(
        "Reopen Archived Game?",
        `
        <p class="modal-body">
          You have an in-progress active game (<strong>${esc(currentActive.title)}</strong>, ${activeStats.playedRounds} rounds played).
          What should happen to it before reopening <strong>${esc(target.title)}</strong>?
        </p>
        <div class="modal-actions" style="flex-direction:column;align-items:stretch">
          <button type="button" class="btn btn-accent" id="reopenArchiveBtn">Archive "${esc(currentActive.title)}" &amp; reopen "${esc(target.title)}"</button>
          <button type="button" class="btn btn-danger" id="reopenDiscardBtn">Discard "${esc(currentActive.title)}" &amp; reopen "${esc(target.title)}"</button>
          <button type="button" class="btn" id="reopenCancelBtn">Cancel</button>
        </div>
        `,
        false
      );
      document.getElementById("reopenArchiveBtn").onclick = async () => {
        await withPinGuard(async () => {
          activeGameDirty = false;
          clearCalculated();
          resetPrizeManualMode();
          await window.ScoreDB.reopenGame(gameId, "archive_current");
          closeRichModal();
          switchTab("scores");
          showToast(`${target.title} reopened`);
        });
      };
      document.getElementById("reopenDiscardBtn").onclick = async () => {
        await withPinGuard(async () => {
          activeGameDirty = false;
          clearCalculated();
          resetPrizeManualMode();
          await window.ScoreDB.reopenGame(gameId, "discard_current");
          closeRichModal();
          switchTab("scores");
          showToast(`${target.title} reopened`);
        });
      };
      document.getElementById("reopenCancelBtn").onclick = () => renderGameDetailModal();
      return;
    }

    const ok = await modal({
      title: `Reopen "${target.title}"?`,
      body: "This moves the archived game back into Scores so you can continue playing it.",
      confirmText: "Reopen",
    });
    if (!ok) return;
    await withPinGuard(async () => {
      activeGameDirty = false;
      clearCalculated();
      resetPrizeManualMode();
      await window.ScoreDB.reopenGame(gameId, mode);
      closeRichModal();
      switchTab("scores");
      showToast(`${target.title} reopened`);
    });
  }

  // ─── Finish & Archive Game ────────────────────────────────────────────────
  async function openFinishGameModal() {
    await closeScorePad();
    await flushActiveGameSave();
    const game = getGame();
    if (!game) return;
    const gs = calc.computeGameStats(game);
    const summary =
      gs.playedRounds === 0
        ? "No rounds have been entered yet."
        : `${game.team1}: ${fmtNum(gs.net1)} vs ${game.team2}: ${fmtNum(gs.net2)} (${gs.playedRounds} rounds played)`;
    const outcome =
      gs.winnerTeam === 0
        ? "Tie — series score will not change."
        : `${gs.winnerTeam === 1 ? game.team1 : game.team2} wins — series score increments by +1.`;

    openRichModal(
      `Finish & Archive: ${game.title}`,
      `
      <p class="modal-body" style="margin-bottom:8px"><strong>${esc(summary)}</strong><br>${esc(outcome)}</p>
      <p class="modal-body" style="font-size:12px">All round scores and prizes will be permanently saved in History, and a fresh empty game will open.</p>
      <label class="field">
        Optional note
        <textarea id="finishNoteInput" placeholder="e.g. Epic comeback in R19, tea bet night…"></textarea>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeRichModal()">Cancel</button>
        <button type="button" class="btn btn-accent" id="confirmFinishBtn">✓ Finish &amp; Archive</button>
      </div>
      `,
      false
    );

    document.getElementById("confirmFinishBtn").onclick = async () => {
      const note = document.getElementById("finishNoteInput").value || "";
      await withPinGuard(async () => {
        activeGameDirty = false;
        clearCalculated();
        resetPrizeManualMode();
        const { finishedGame, nextGame } = await window.ScoreDB.finishAndArchiveGame(game, note);
        currentEditingGameSnapshot = structuredClone(nextGame);
        closeRichModal();
        switchTab("history");
        showToast(`${finishedGame.title} archived — ${nextGame.title} ready`);
      });
    };
  }

  // ─── Season Switcher & Modal ──────────────────────────────────────────────
  async function handleSeasonChange(seasonId) {
    await closeScorePad();
    await flushActiveGameSave();
    activeGameDirty = false;
    clearCalculated();
    resetPrizeManualMode();
    await window.ScoreDB.setActiveSeason(seasonId);
    showToast("Season switched");
  }

  async function updBaseline(team, delta) {
    const season = window.ScoreDB.getActiveSeason();
    if (!season) return;
    await withPinGuard(async () => {
      const field = team === 1 ? "baseline1" : "baseline2";
      const nextVal = Math.max(0, (season[field] || 0) + delta);
      if (nextVal === (season[field] || 0)) return;
      await window.ScoreDB.updateSeason(season.id, { [field]: nextVal });
    });
  }

  function openSeasonModal(isEdit) {
    closeScorePad();
    const snap = window.ScoreDB.getStateSnapshot();
    const s = isEdit
      ? window.ScoreDB.getActiveSeason()
      : {
          name: `Season ${snap.seasons.length + 1}`,
          team1: "Yusuf-Yüksel",
          team2: "Ahmet-Mete",
          players: ["Yusuf", "Yüksel", "Ahmet", "Mete"],
          default_rounds: 21,
          baseline1: 0,
          baseline2: 0,
        };
    if (!s) return;
    const players = calc.normalizePlayers(s.players);

    openRichModal(
      isEdit ? "Edit Season" : "New Season",
      `
      <div class="form-grid">
        <label class="field full">Season name<input type="text" id="smName" value="${esc(s.name)}" placeholder="e.g. 2026 Winter Series"></label>
        <label class="field">Team 1<input type="text" id="smTeam1" value="${esc(s.team1)}"></label>
        <label class="field">Team 2<input type="text" id="smTeam2" value="${esc(s.team2)}"></label>
        <label class="field">Player 1 (Team 1)<input type="text" id="smP1" value="${esc(players[0])}"></label>
        <label class="field">Player 2 (Team 1)<input type="text" id="smP2" value="${esc(players[1])}"></label>
        <label class="field">Player 3 (Team 2)<input type="text" id="smP3" value="${esc(players[2])}"></label>
        <label class="field">Player 4 (Team 2)<input type="text" id="smP4" value="${esc(players[3])}"></label>
        <label class="field">Default rounds<input type="number" id="smRounds" min="1" max="200" value="${s.default_rounds}"></label>
        <div></div>
        <label class="field">Baseline wins (${esc(s.team1)})<input type="number" id="smBase1" min="0" value="${s.baseline1 || 0}"></label>
        <label class="field">Baseline wins (${esc(s.team2)})<input type="number" id="smBase2" min="0" value="${s.baseline2 || 0}"></label>
      </div>
      <p class="cloud-hint" style="margin-top:10px">Baseline wins let you include older matches played before archiving started. Series score = baseline + archived wins.</p>
      <div class="modal-actions" style="justify-content:space-between">
        <div>
          ${isEdit && snap.seasons.length > 1 ? `<button type="button" class="btn btn-danger btn-sm" id="smDeleteBtn">Delete season</button>` : ""}
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn" onclick="closeRichModal()">Cancel</button>
          <button type="button" class="btn btn-accent" id="smSaveBtn">${isEdit ? "Save" : "Create"}</button>
        </div>
      </div>
      `,
      false
    );

    document.getElementById("smSaveBtn").onclick = async () => {
      const payload = {
        name: document.getElementById("smName").value.trim() || "Season",
        team1: document.getElementById("smTeam1").value.trim() || "Team 1",
        team2: document.getElementById("smTeam2").value.trim() || "Team 2",
        players: [
          document.getElementById("smP1").value.trim() || "Player 1",
          document.getElementById("smP2").value.trim() || "Player 2",
          document.getElementById("smP3").value.trim() || "Player 3",
          document.getElementById("smP4").value.trim() || "Player 4",
        ],
        default_rounds: Math.max(1, Math.min(200, parseInt(document.getElementById("smRounds").value, 10) || 21)),
        baseline1: Math.max(0, parseInt(document.getElementById("smBase1").value, 10) || 0),
        baseline2: Math.max(0, parseInt(document.getElementById("smBase2").value, 10) || 0),
      };
      await withPinGuard(async () => {
        if (isEdit) {
          await window.ScoreDB.updateSeason(s.id, payload);
          showToast("Season updated");
        } else {
          activeGameDirty = false;
          clearCalculated();
          resetPrizeManualMode();
          await window.ScoreDB.createSeason(payload);
          showToast(`Created ${payload.name}`);
        }
        closeRichModal();
      });
    };

    const delBtn = document.getElementById("smDeleteBtn");
    if (delBtn) {
      delBtn.onclick = async () => {
        const ok = await modal({
          title: `Delete "${s.name}"?`,
          body: "All archived and active games inside this season will be permanently deleted. The global payment log is kept.",
          confirmText: "Delete season",
          danger: true,
        });
        if (!ok) return;
        await withPinGuard(async () => {
          activeGameDirty = false;
          clearCalculated();
          resetPrizeManualMode();
          await window.ScoreDB.deleteSeason(s.id);
          closeRichModal();
          showToast("Season deleted");
        });
      };
    }
  }

  // ─── Settings Apply ───────────────────────────────────────────────────────
  async function applySettings() {
    await flushActiveGameSave();
    const season = window.ScoreDB.getActiveSeason();
    const game = getGame();
    if (!season || !game) return;

    const newR = Math.max(1, Math.min(200, parseInt(document.getElementById("roundsInput").value, 10) || 21));
    const title = document.getElementById("gameTitleInput").value.trim() || "Game-1";
    const team1 = document.getElementById("team1Input").value.trim() || "Team 1";
    const team2 = document.getElementById("team2Input").value.trim() || "Team 2";
    const players = [
      document.getElementById("p1Input").value.trim() || "Player 1",
      document.getElementById("p2Input").value.trim() || "Player 2",
      document.getElementById("p3Input").value.trim() || "Player 3",
      document.getElementById("p4Input").value.trim() || "Player 4",
    ];

    await withPinGuard(async () => {
      const nextGame = structuredClone(game);
      nextGame.title = title;
      nextGame.team1 = team1;
      nextGame.team2 = team2;
      if (newR !== nextGame.rounds) {
        if (newR > nextGame.rounds) {
          nextGame.s1 = [...nextGame.s1, ...Array(newR - nextGame.rounds).fill(null)];
          nextGame.s2 = [...nextGame.s2, ...Array(newR - nextGame.rounds).fill(null)];
        } else {
          nextGame.s1 = nextGame.s1.slice(0, newR);
          nextGame.s2 = nextGame.s2.slice(0, newR);
          nextGame.prizes = nextGame.prizes.filter((p) => p.round <= newR);
        }
        nextGame.rounds = newR;
      }

      await window.ScoreDB.updateSeason(season.id, { team1, team2, players, default_rounds: newR });
      currentEditingGameSnapshot = nextGame;
      activeGameDirty = false;
      await window.ScoreDB.saveActiveGame(nextGame);
      renderAll({ preserveFocus: false });
      showToast("Settings applied");
    });
  }

  // ─── Reset Active Game Scores ─────────────────────────────────────────────
  async function resetGame() {
    await closeScorePad();
    const game = getGame();
    if (!game) return;
    const ok = await modal({
      title: "Reset current game scores?",
      body: "Only the current active game's rounds and prizes will be cleared. Archived games, series score, and payment log are kept.",
      confirmText: "Reset scores",
      danger: true,
    });
    if (!ok) return;

    await withPinGuard(async () => {
      clearTimeout(saveDebounceTimer);
      activeGameDirty = false;
      clearCalculated();
      resetPrizeManualMode();
      const cleared = await window.ScoreDB.resetActiveGame(game);
      currentEditingGameSnapshot = structuredClone(cleared);
      switchTab("scores");
      showToast("Active game scores reset");
    });
  }

  // ─── Legacy localStorage Migration Modal ──────────────────────────────────
  function openMigrationModal() {
    closeScorePad();
    const legacy = calc.parseLegacyLocalData();
    if (!legacy) {
      showToast("No legacy data found");
      return;
    }

    openRichModal(
      "Import Legacy Data",
      `
      <p class="modal-body">
        We found your previous single-device save (<code>localStorage["game-data"]</code>). Choose what to import into the current season:
      </p>
      ${
        legacy.overall1 > 0 || legacy.overall2 > 0
          ? `<label class="check-row">
              <input type="checkbox" id="migBaseline" checked>
              <div>
                <strong>Series score baseline (${legacy.overall1} — ${legacy.overall2})</strong>
                <div class="check-sub">Adds these past wins to ${esc(window.ScoreDB.getActiveSeason()?.name || "current season")} baseline.</div>
              </div>
            </label>`
          : ""
      }
      ${
        legacy.hasScores
          ? `<label class="check-row">
              <input type="checkbox" id="migGame" checked>
              <div>
                <strong>Game "${esc(legacy.title)}" (${legacy.playedRounds} rounds, ${legacy.prizes.length} prizes)</strong>
                <div class="check-sub">Duplicates are automatically skipped.</div>
              </div>
            </label>
            <label class="check-row" style="margin-left:20px">
              <input type="checkbox" id="migArchive" checked>
              <div>
                <strong>Import as archived game in History</strong>
                <div class="check-sub">Uncheck to load it into the active Scores tab instead.</div>
              </div>
            </label>`
          : ""
      }
      ${
        legacy.paylog.length > 0
          ? `<label class="check-row">
              <input type="checkbox" id="migPay" checked>
              <div>
                <strong>Payment log (${legacy.paylog.length} entries)</strong>
                <div class="check-sub">Imported into the global Paycheck ledger (deduplicated).</div>
              </div>
            </label>`
          : ""
      }
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeRichModal()">Cancel</button>
        <button type="button" class="btn btn-accent" id="migRunBtn">Import selected</button>
      </div>
      `,
      false
    );

    document.getElementById("migRunBtn").onclick = async () => {
      const importBaseline = Boolean(document.getElementById("migBaseline")?.checked);
      const importCurrentGame = Boolean(document.getElementById("migGame")?.checked);
      const archiveImportedGame = Boolean(document.getElementById("migArchive")?.checked);
      const importPaylog = Boolean(document.getElementById("migPay")?.checked);

      await withPinGuard(async () => {
        activeGameDirty = false;
        clearCalculated();
        resetPrizeManualMode();
        const res = await window.ScoreDB.migrateLegacyData({
          importBaseline,
          importCurrentGame,
          archiveImportedGame,
          importPaylog,
        });
        closeRichModal();
        showToast(
          `Imported: ${res.importedBaseline ? "baseline " : ""}${res.importedGame ? "game " : ""}${res.importedPayCount} payments`
        );
      });
    };
  }

  function dismissLegacyBanner() {
    calc.dismissLegacyBanner();
    syncCloudInputs();
  }

  // ─── Tabs ─────────────────────────────────────────────────────────────────
  const TAB_MAP = ["scores", "prizes", "paycheck", "result", "graphs", "history", "stats"];
  async function switchTab(id) {
    if (currentTab === "scores" && id !== "scores") {
      if (padState.open) await closeScorePad();
      else if (activeGameDirty) await flushActiveGameSave();
    }
    currentTab = id;
    document.querySelectorAll(".tab").forEach((t, idx) => t.classList.toggle("active", TAB_MAP[idx] === id));
    document.querySelectorAll(".tab-content").forEach((el) => el.classList.toggle("active", el.id === "tab-" + id));

    const snap = window.ScoreDB.getStateSnapshot();
    const game = getGame();
    if (id === "result" && game) renderResult(game);
    if (id === "graphs" && game) renderActiveCharts(game);
    if (id === "history") renderHistory(snap);
    if (id === "stats") renderStats(snap);
  }

  // ─── Excel Export & WhatsApp Share (Active or Archived) ───────────────────
  function exportGameExcel(game) {
    if (!game) return;
    if (typeof XLSX === "undefined") {
      showToast("Excel library not loaded (offline?)");
      return;
    }
    const snap = window.ScoreDB.getStateSnapshot();
    const gs = calc.computeGameStats(game);
    const rows = [["Round", game.team1, game.team2]];
    for (let i = 0; i < game.rounds; i++) {
      rows.push([`Round ${i + 1}`, game.s1[i] === null ? "" : game.s1[i], game.s2[i] === null ? "" : game.s2[i]]);
    }
    rows.push([`Total ${game.team1}: ${gs.raw1} (After Prizes: ${gs.net1})`, `Prizes = ${gs.prizeCount1}`, `Prizes = ${gs.prizeCount2}`]);
    rows.push([`Total ${game.team2}: ${gs.raw2} (After Prizes: ${gs.net2})`, "", ""]);

    const ws1 = XLSX.utils.aoa_to_sheet(rows);
    ws1["!cols"] = [{ wch: 40 }, { wch: 15 }, { wch: 15 }];

    const pr = [["Team", "Round", "Points Deducted"]];
    game.prizes
      .slice()
      .sort((a, b) => a.round - b.round)
      .forEach((p) => pr.push([p.team === 1 ? game.team1 : game.team2, `Round ${p.round}`, p.pts]));
    const ws2 = XLSX.utils.aoa_to_sheet(pr);
    ws2["!cols"] = [{ wch: 20 }, { wch: 12 }, { wch: 16 }];

    const pa = [["Player", "Team", "Timestamp"]];
    (snap.paylog || []).forEach((e) => pa.push([e.player_name, e.team_name, fmtDate(e.paid_at)]));
    const ws3 = XLSX.utils.aoa_to_sheet(pa);
    ws3["!cols"] = [{ wch: 18 }, { wch: 18 }, { wch: 22 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws1, "Game Results");
    XLSX.utils.book_append_sheet(wb, ws2, "Prizes");
    XLSX.utils.book_append_sheet(wb, ws3, "Payments");
    XLSX.writeFile(wb, `${game.title.replace(/[^\w\-]+/g, "_")}_results.xlsx`);
    showToast("Excel file downloaded");
  }

  function exportActiveExcel() {
    exportGameExcel(getGame());
  }

  function exportGameExcelById(id) {
    const g = window.ScoreDB.getStateSnapshot().games.find((x) => x.id === id);
    exportGameExcel(g);
  }

  function shareGameWhatsApp(game) {
    if (!game) return;
    const snap = window.ScoreDB.getStateSnapshot();
    const season = snap.seasons.find((s) => s.id === game.season_id) || window.ScoreDB.getActiveSeason();
    const series = season ? calc.computeSeasonSeries(season, snap.games) : { series1: 0, series2: 0 };
    const gs = calc.computeGameStats(game);
    const winner = gs.winnerTeam === 0 ? "Tie" : gs.winnerTeam === 1 ? game.team1 : game.team2;
    const lp =
      snap.paylog.length > 0
        ? `Last paid: ${snap.paylog[0].player_name} (${snap.paylog[0].team_name}) at ${fmtDate(snap.paylog[0].paid_at)}`
        : "No payment record";
    const noteLine = game.note ? `\nNote: ${game.note}\n` : "";
    const msg = `*${game.title}*${season ? ` (${season.name})` : ""}\n\n${game.team1}: ${fmtNum(gs.net1)} pts (raw ${fmtNum(gs.raw1)}, prizes −${fmtNum(gs.prize1)})\n${game.team2}: ${fmtNum(gs.net2)} pts (raw ${fmtNum(gs.raw2)}, prizes −${fmtNum(gs.prize2)})\n\n🏆 Winner: ${winner}${noteLine}\nSeries Score: ${season ? season.team1 : game.team1} [${series.series1}] - [${series.series2}] ${season ? season.team2 : game.team2}\n\n${lp}`;
    window.open("https://wa.me/?text=" + encodeURIComponent(msg), "_blank");
  }

  function shareActiveWhatsApp() {
    shareGameWhatsApp(getGame());
  }

  function shareGameWhatsAppById(id) {
    const g = window.ScoreDB.getStateSnapshot().games.find((x) => x.id === id);
    shareGameWhatsApp(g);
  }

  // ─── Expose Handlers for HTML inline attributes ───────────────────────────
  Object.assign(window, {
    handlePinPillClick,
    openMigrationModal,
    dismissLegacyBanner,
    handleSeasonChange,
    openSeasonModal,
    updBaseline,
    togglePanel,
    saveCloudConfig,
    clearCloudConfig,
    manualRefreshCloud,
    applySettings,
    switchTab,
    openScorePad,
    closeScorePad,
    padDigit,
    padOp,
    padPreset,
    padToggleSign,
    padBackspace,
    padClear,
    padNext,
    padAddPrize,
    togglePrizeManualMode,
    setPrizeManualRound,
    stepPrizeManualRound,
    addPrize,
    removePrize,
    markPaid,
    deletePayEntry,
    clearPayLog,
    calculateResult,
    downloadActiveChart,
    setHistoryScope,
    setStatsScope,
    openGameDetail,
    downloadDetailChart,
    enterDetailEdit,
    cancelDetailEdit,
    updDetailScore,
    addDetailPrize,
    removeDetailPrize,
    saveDetailEdit,
    deleteArchivedGame,
    reopenArchivedGame,
    openFinishGameModal,
    resetGame,
    exportActiveExcel,
    exportGameExcelById,
    shareActiveWhatsApp,
    shareGameWhatsAppById,
    closeRichModal,
  });

  // Desktop keyboard shortcuts while the Score Numpad is open
  document.addEventListener("keydown", (e) => {
    if (!padState.open) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      padDigit(e.key);
    } else if (e.key === "+" || e.key === "-") {
      e.preventDefault();
      padOp(e.key);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      padBackspace();
    } else if (e.key === "Delete") {
      e.preventDefault();
      padClear();
    } else if (e.key === "Enter") {
      e.preventDefault();
      padNext();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeScorePad();
    }
  });

  // ─── Boot ─────────────────────────────────────────────────────────────────
  window.ScoreDB.init({
    onStateChange(_snap, meta) {
      const isRemote = meta && (meta.source === "realtime" || meta.source === "cloud");
      if (isRemote && activeGameDirty) {
        // Keep user's in-progress score edits visible while refreshing everything else
        renderAll({ preserveFocus: true });
      } else {
        if (meta && meta.source === "season_switch") {
          activeGameDirty = false;
        }
        renderAll({ preserveFocus: meta?.source === "realtime" });
      }
      if (activeDetailGameId && !detailEditMode && isRemote) {
        renderGameDetailModal();
      }
    },
    onStatusChange(status, detail, queueCount) {
      updateStatusUI(status, detail, queueCount);
    },
    onPinInvalid() {
      showToast("Table PIN is invalid or changed — switched to read-only");
    },
  }).finally(() => {
    syncCloudInputs();
    renderAll({ preserveFocus: false });
    document.getElementById("loadOverlay")?.classList.add("hidden");
  });
})();

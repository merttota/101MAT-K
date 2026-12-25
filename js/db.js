// ── 101MAT-K Data, Calculations, Supabase Realtime & Offline Queue Layer ──
(function () {
  const KEYS = {
    CACHE: "scoresheet-v2-cache",
    QUEUE: "scoresheet-v2-queue",
    PIN: "scoresheet-v2-pin",
    SB_URL: "scoresheet-v2-sb-url",
    SB_KEY: "scoresheet-v2-sb-key",
    ACTIVE_SEASON: "scoresheet-v2-active-season",
    LEGACY: "game-data",
    LEGACY_DISMISSED: "scoresheet-v2-legacy-dismissed",
  };

  const DEFAULT_TEAM1 = "Yusuf-Yüksel";
  const DEFAULT_TEAM2 = "Ahmet-Mete";
  const DEFAULT_PLAYERS = ["Yusuf", "Yüksel", "Ahmet", "Mete"];
  const DEFAULT_ROUNDS = 21;

  function uuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function safeReadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function safeWriteJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error("localStorage write failed:", key, err);
      return false;
    }
  }

  // ─── Pure Calculation Helpers ─────────────────────────────────────────────
  const calc = {
    normalizeScores(arr, rounds) {
      const r = Math.max(1, Math.min(200, parseInt(rounds, 10) || DEFAULT_ROUNDS));
      const src = Array.isArray(arr) ? arr : [];
      const out = new Array(r);
      for (let i = 0; i < r; i++) {
        const v = src[i];
        if (v === null || v === undefined || v === "") {
          out[i] = null;
        } else {
          const n = Number(v);
          out[i] = Number.isFinite(n) ? n : null;
        }
      }
      return out;
    },

    normalizePrizes(prizes, rounds) {
      if (!Array.isArray(prizes)) return [];
      const maxR = Math.max(1, Math.min(200, parseInt(rounds, 10) || DEFAULT_ROUNDS));
      return prizes
        .filter((p) => p && (p.team === 1 || p.team === 2) && Number(p.round) >= 1 && Number(p.round) <= maxR)
        .map((p) => ({
          id: p.id != null ? p.id : Date.now() + Math.floor(Math.random() * 1000),
          team: Number(p.team),
          round: parseInt(p.round, 10),
          pts: Number.isFinite(Number(p.pts)) ? Number(p.pts) : 100,
        }));
    },

    normalizePlayers(players) {
      const src = Array.isArray(players) ? players : [];
      const out = [];
      for (let i = 0; i < 4; i++) {
        const name = src[i] !== undefined && src[i] !== null ? String(src[i]).trim() : "";
        out.push(name || DEFAULT_PLAYERS[i] || `Player ${i + 1}`);
      }
      return out;
    },

    computeGameStats(game) {
      const rounds = Math.max(1, Math.min(200, parseInt(game.rounds, 10) || DEFAULT_ROUNDS));
      const s1 = calc.normalizeScores(game.s1, rounds);
      const s2 = calc.normalizeScores(game.s2, rounds);
      const prizes = calc.normalizePrizes(game.prizes, rounds);

      let playedRounds = 0;
      let lastPlayedIdx = -1;
      let net1 = 0;
      let net2 = 0;

      for (let i = 0; i < rounds; i++) {
        const has1 = s1[i] !== null;
        const has2 = s2[i] !== null;
        if (has1 || has2) {
          playedRounds++;
          lastPlayedIdx = i;
        }
        if (has1) net1 += s1[i];
        if (has2) net2 += s2[i];
      }

      const prizeList1 = prizes.filter((p) => p.team === 1);
      const prizeList2 = prizes.filter((p) => p.team === 2);
      const prize1 = prizeList1.reduce((acc, p) => acc + p.pts, 0);
      const prize2 = prizeList2.reduce((acc, p) => acc + p.pts, 0);

      const raw1 = net1 + prize1;
      const raw2 = net2 + prize2;
      const winnerTeam = net1 === net2 ? 0 : net1 < net2 ? 1 : 2;

      return {
        playedRounds,
        lastPlayedIdx,
        net1,
        net2,
        raw1,
        raw2,
        prize1,
        prize2,
        prizeCount1: prizeList1.length,
        prizeCount2: prizeList2.length,
        winnerTeam,
      };
    },

    computeSeasonSeries(season, games) {
      const sid = season ? season.id : null;
      const baseline1 = Math.max(0, parseInt(season?.baseline1, 10) || 0);
      const baseline2 = Math.max(0, parseInt(season?.baseline2, 10) || 0);
      let wins1 = 0;
      let wins2 = 0;
      let ties = 0;
      let finishedCount = 0;

      (games || []).forEach((g) => {
        if (g.season_id !== sid || g.status !== "finished") return;
        finishedCount++;
        const wt = g.winner_team !== null && g.winner_team !== undefined
          ? Number(g.winner_team)
          : calc.computeGameStats(g).winnerTeam;
        if (wt === 1) wins1++;
        else if (wt === 2) wins2++;
        else ties++;
      });

      return {
        wins1,
        wins2,
        ties,
        finishedCount,
        baseline1,
        baseline2,
        series1: baseline1 + wins1,
        series2: baseline2 + wins2,
      };
    },

    computeStats(finishedGames, fallbackTeam1, fallbackTeam2) {
      const sorted = [...(finishedGames || [])].sort((a, b) => {
        const ta = new Date(a.finished_at || a.started_at || 0).getTime();
        const tb = new Date(b.finished_at || b.started_at || 0).getTime();
        return ta - tb;
      });

      let wins1 = 0;
      let wins2 = 0;
      let ties = 0;
      let sumNet1 = 0;
      let sumNet2 = 0;
      let sumPlayedRounds = 0;
      let sumRoundScore1 = 0;
      let countRound1 = 0;
      let sumRoundScore2 = 0;
      let countRound2 = 0;
      let totalPrizes1 = 0;
      let totalPrizes2 = 0;
      let totalPrizePts1 = 0;
      let totalPrizePts2 = 0;

      let bestGame1 = null;
      let worstGame1 = null;
      let bestGame2 = null;
      let worstGame2 = null;
      let bestRound1 = null;
      let worstRound1 = null;
      let bestRound2 = null;
      let worstRound2 = null;

      let curStreakTeam = 0;
      let curStreakCount = 0;
      let bestStreak1 = 0;
      let bestStreak2 = 0;

      for (const g of sorted) {
        const gs = calc.computeGameStats(g);
        const s1 = calc.normalizeScores(g.s1, g.rounds);
        const s2 = calc.normalizeScores(g.s2, g.rounds);
        const date = g.finished_at || g.started_at || null;

        if (gs.winnerTeam === 1) {
          wins1++;
          if (curStreakTeam === 1) curStreakCount++;
          else {
            curStreakTeam = 1;
            curStreakCount = 1;
          }
          if (curStreakCount > bestStreak1) bestStreak1 = curStreakCount;
        } else if (gs.winnerTeam === 2) {
          wins2++;
          if (curStreakTeam === 2) curStreakCount++;
          else {
            curStreakTeam = 2;
            curStreakCount = 1;
          }
          if (curStreakCount > bestStreak2) bestStreak2 = curStreakCount;
        } else {
          ties++;
          curStreakTeam = 0;
          curStreakCount = 0;
        }

        sumNet1 += gs.net1;
        sumNet2 += gs.net2;
        sumPlayedRounds += gs.playedRounds;
        totalPrizes1 += gs.prizeCount1;
        totalPrizes2 += gs.prizeCount2;
        totalPrizePts1 += gs.prize1;
        totalPrizePts2 += gs.prize2;

        // Lowest score is best in 101 Okey
        if (!bestGame1 || gs.net1 < bestGame1.score) {
          bestGame1 = { score: gs.net1, title: g.title, date, id: g.id };
        }
        if (!worstGame1 || gs.net1 > worstGame1.score) {
          worstGame1 = { score: gs.net1, title: g.title, date, id: g.id };
        }
        if (!bestGame2 || gs.net2 < bestGame2.score) {
          bestGame2 = { score: gs.net2, title: g.title, date, id: g.id };
        }
        if (!worstGame2 || gs.net2 > worstGame2.score) {
          worstGame2 = { score: gs.net2, title: g.title, date, id: g.id };
        }

        for (let i = 0; i < s1.length; i++) {
          if (s1[i] !== null) {
            sumRoundScore1 += s1[i];
            countRound1++;
            if (!bestRound1 || s1[i] < bestRound1.score) {
              bestRound1 = { score: s1[i], round: i + 1, title: g.title };
            }
            if (!worstRound1 || s1[i] > worstRound1.score) {
              worstRound1 = { score: s1[i], round: i + 1, title: g.title };
            }
          }
          if (s2[i] !== null) {
            sumRoundScore2 += s2[i];
            countRound2++;
            if (!bestRound2 || s2[i] < bestRound2.score) {
              bestRound2 = { score: s2[i], round: i + 1, title: g.title };
            }
            if (!worstRound2 || s2[i] > worstRound2.score) {
              worstRound2 = { score: s2[i], round: i + 1, title: g.title };
            }
          }
        }
      }

      const gamesCount = sorted.length;
      const decided = wins1 + wins2;
      const lastGame = sorted.length > 0 ? sorted[sorted.length - 1] : null;

      return {
        team1: fallbackTeam1 || (lastGame ? lastGame.team1 : DEFAULT_TEAM1),
        team2: fallbackTeam2 || (lastGame ? lastGame.team2 : DEFAULT_TEAM2),
        gamesCount,
        totalPlayedRounds: sumPlayedRounds,
        wins1,
        wins2,
        ties,
        winRate1: decided > 0 ? Math.round((wins1 / decided) * 100) : 0,
        winRate2: decided > 0 ? Math.round((wins2 / decided) * 100) : 0,
        currentStreak: { team: curStreakTeam, count: curStreakCount },
        bestStreak1,
        bestStreak2,
        avgGame1: gamesCount > 0 ? sumNet1 / gamesCount : null,
        avgGame2: gamesCount > 0 ? sumNet2 / gamesCount : null,
        avgRound1: countRound1 > 0 ? sumRoundScore1 / countRound1 : null,
        avgRound2: countRound2 > 0 ? sumRoundScore2 / countRound2 : null,
        bestGame1,
        worstGame1,
        bestGame2,
        worstGame2,
        bestRound1,
        worstRound1,
        bestRound2,
        worstRound2,
        totalPrizes1,
        totalPrizes2,
        totalPrizePts1,
        totalPrizePts2,
      };
    },

    nextGameTitle(existingGamesInSeason, currentTitle) {
      const titles = new Set((existingGamesInSeason || []).map((g) => String(g.title || "").trim().toLowerCase()));
      const m = String(currentTitle || "").trim().match(/^(.*?)(\d+)$/);
      if (m) {
        const prefix = m[1];
        let num = parseInt(m[2], 10) + 1;
        while (titles.has(`${prefix}${num}`.toLowerCase())) num++;
        return `${prefix}${num}`;
      }
      let n = (existingGamesInSeason || []).length + 1;
      while (titles.has(`game-${n}`)) n++;
      return `Game-${n}`;
    },

    parseLegacyDate(tsStr) {
      if (!tsStr || typeof tsStr !== "string") return new Date().toISOString();
      // Legacy format: "DD/MM/YYYY HH:MM"
      const m = tsStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
      if (m) {
        const day = parseInt(m[1], 10);
        const month = parseInt(m[2], 10) - 1;
        const year = parseInt(m[3], 10);
        const hour = parseInt(m[4] || "12", 10);
        const minute = parseInt(m[5] || "0", 10);
        const d = new Date(year, month, day, hour, minute);
        if (!Number.isNaN(d.getTime())) return d.toISOString();
      }
      const parsed = new Date(tsStr);
      return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
    },

    parseLegacyLocalData() {
      const raw = safeReadJSON(KEYS.LEGACY, null);
      if (!raw || typeof raw !== "object") return null;

      const rounds = Math.max(1, Math.min(200, parseInt(raw.rounds, 10) || DEFAULT_ROUNDS));
      const rawS1 = Array.isArray(raw.s1) ? raw.s1 : [];
      const rawS2 = Array.isArray(raw.s2) ? raw.s2 : [];
      const prizes = calc.normalizePrizes(raw.prizes, rounds);

      // Find last non-zero or prize-bearing round so trailing zeros become null
      let lastMeaningful = -1;
      for (let i = 0; i < rounds; i++) {
        const v1 = Number(rawS1[i] || 0);
        const v2 = Number(rawS2[i] || 0);
        const hasPrize = prizes.some((p) => p.round === i + 1);
        if (v1 !== 0 || v2 !== 0 || hasPrize) lastMeaningful = i;
      }

      const s1 = new Array(rounds).fill(null);
      const s2 = new Array(rounds).fill(null);
      for (let i = 0; i <= lastMeaningful; i++) {
        const v1 = Number(rawS1[i]);
        const v2 = Number(rawS2[i]);
        s1[i] = Number.isFinite(v1) ? v1 : 0;
        s2[i] = Number.isFinite(v2) ? v2 : 0;
      }

      const paylog = Array.isArray(raw.paylog)
        ? raw.paylog
            .filter((e) => e && e.playerName)
            .map((e, idx) => ({
              player_idx: Math.max(0, Math.min(3, parseInt(e.playerIdx, 10) || 0)),
              player_name: String(e.playerName),
              team: e.team === 2 ? 2 : 1,
              team_name: String(e.teamName || (e.team === 2 ? raw.team2 || DEFAULT_TEAM2 : raw.team1 || DEFAULT_TEAM1)),
              paid_at: calc.parseLegacyDate(e.ts),
              client_ref: `legacy-pay-${e.id != null ? e.id : idx}-${e.playerIdx || 0}`,
            }))
        : [];

      const overall1 = Math.max(0, parseInt(raw.overall1, 10) || 0);
      const overall2 = Math.max(0, parseInt(raw.overall2, 10) || 0);
      const hasScores = lastMeaningful >= 0 || prizes.length > 0;

      return {
        title: String(raw.title || "Game-1").trim() || "Game-1",
        team1: String(raw.team1 || DEFAULT_TEAM1).trim() || DEFAULT_TEAM1,
        team2: String(raw.team2 || DEFAULT_TEAM2).trim() || DEFAULT_TEAM2,
        players: calc.normalizePlayers(raw.players),
        rounds,
        s1,
        s2,
        prizes,
        overall1,
        overall2,
        paylog,
        hasScores,
        playedRounds: lastMeaningful + 1,
        client_ref: `legacy-game-${raw.title || "game1"}-${lastMeaningful + 1}-${s1.slice(0, Math.max(0, lastMeaningful + 1)).join(",")}`,
      };
    },

    hasLegacyLocalData() {
      if (localStorage.getItem(KEYS.LEGACY_DISMISSED) === "1") return false;
      const parsed = calc.parseLegacyLocalData();
      if (!parsed) return false;
      return parsed.hasScores || parsed.overall1 > 0 || parsed.overall2 > 0 || parsed.paylog.length > 0;
    },

    dismissLegacyBanner() {
      localStorage.setItem(KEYS.LEGACY_DISMISSED, "1");
    },

    clearLegacyDismissed() {
      localStorage.removeItem(KEYS.LEGACY_DISMISSED);
    },
  };

  // ─── Internal Client, State & Queue ───────────────────────────────────────
  let client = null;
  let realtimeChannel = null;
  let state = {
    seasons: [],
    games: [],
    paylog: [],
    activeSeasonId: null,
  };
  let callbacks = {
    onStateChange: () => {},
    onStatusChange: () => {},
    onPinInvalid: () => {},
  };
  let isFlushingQueue = false;
  let currentSyncStatus = "local"; // "local" | "syncing" | "synced" | "offline" | "error" | "locked"
  let currentSyncDetail = "";

  function emitStatus(status, detail) {
    currentSyncStatus = status;
    currentSyncDetail = detail || "";
    callbacks.onStatusChange(status, detail || "", getQueue().length);
  }

  function emitState(meta) {
    saveCache();
    callbacks.onStateChange(getStateSnapshot(), meta || {});
  }

  function saveCache() {
    safeWriteJSON(KEYS.CACHE, state);
    if (state.activeSeasonId) {
      localStorage.setItem(KEYS.ACTIVE_SEASON, state.activeSeasonId);
    }
  }

  function loadCache() {
    const cached = safeReadJSON(KEYS.CACHE, null);
    if (cached && Array.isArray(cached.seasons) && Array.isArray(cached.games) && Array.isArray(cached.paylog)) {
      state = {
        seasons: cached.seasons.map(normalizeSeasonRow),
        games: cached.games.map(normalizeGameRow),
        paylog: cached.paylog.map(normalizePayRow),
        activeSeasonId: cached.activeSeasonId || localStorage.getItem(KEYS.ACTIVE_SEASON) || null,
      };
      return true;
    }
    return false;
  }

  function getQueue() {
    const q = safeReadJSON(KEYS.QUEUE, []);
    return Array.isArray(q) ? q : [];
  }

  function saveQueue(q) {
    safeWriteJSON(KEYS.QUEUE, q);
  }

  function enqueueMutation(op) {
    const q = getQueue();
    if (op.type === "upsert_game" && op.payload?.id) {
      // Coalesce repeated edits of the same game to the latest payload
      const idx = q.findIndex((item) => item.type === "upsert_game" && item.payload?.id === op.payload.id);
      if (idx >= 0) {
        q[idx] = op;
      } else {
        q.push(op);
      }
    } else if (op.type === "update_season" && op.id) {
      const idx = q.findIndex((item) => item.type === "update_season" && item.id === op.id);
      if (idx >= 0) {
        q[idx] = { ...q[idx], payload: { ...q[idx].payload, ...op.payload } };
      } else {
        q.push(op);
      }
    } else {
      q.push(op);
    }
    saveQueue(q);
  }

  function normalizeSeasonRow(row) {
    return {
      id: row.id,
      name: String(row.name || "Season 1"),
      team1: String(row.team1 || DEFAULT_TEAM1),
      team2: String(row.team2 || DEFAULT_TEAM2),
      players: calc.normalizePlayers(row.players),
      default_rounds: Math.max(1, Math.min(200, parseInt(row.default_rounds, 10) || DEFAULT_ROUNDS)),
      baseline1: Math.max(0, parseInt(row.baseline1, 10) || 0),
      baseline2: Math.max(0, parseInt(row.baseline2, 10) || 0),
      is_active: Boolean(row.is_active),
      created_at: row.created_at || new Date().toISOString(),
      updated_at: row.updated_at || new Date().toISOString(),
    };
  }

  function normalizeGameRow(row) {
    const rounds = Math.max(1, Math.min(200, parseInt(row.rounds, 10) || DEFAULT_ROUNDS));
    const s1 = calc.normalizeScores(row.s1, rounds);
    const s2 = calc.normalizeScores(row.s2, rounds);
    const prizes = calc.normalizePrizes(row.prizes, rounds);
    const base = {
      id: row.id,
      season_id: row.season_id,
      title: String(row.title || "Game-1"),
      team1: String(row.team1 || DEFAULT_TEAM1),
      team2: String(row.team2 || DEFAULT_TEAM2),
      rounds,
      s1,
      s2,
      prizes,
      status: row.status === "finished" ? "finished" : "active",
      winner_team: row.winner_team !== undefined && row.winner_team !== null ? Number(row.winner_team) : null,
      net1: row.net1 !== undefined && row.net1 !== null ? Number(row.net1) : null,
      net2: row.net2 !== undefined && row.net2 !== null ? Number(row.net2) : null,
      played_rounds: parseInt(row.played_rounds, 10) || 0,
      note: String(row.note || ""),
      started_at: row.started_at || new Date().toISOString(),
      finished_at: row.finished_at || null,
      updated_at: row.updated_at || new Date().toISOString(),
      client_ref: row.client_ref || null,
    };
    if (base.status === "finished" && base.winner_team === null) {
      const gs = calc.computeGameStats(base);
      base.winner_team = gs.winnerTeam;
      base.net1 = gs.net1;
      base.net2 = gs.net2;
      base.played_rounds = gs.playedRounds;
    }
    return base;
  }

  function normalizePayRow(row) {
    return {
      id: row.id,
      player_idx: Math.max(0, Math.min(3, parseInt(row.player_idx, 10) || 0)),
      player_name: String(row.player_name || "Player"),
      team: Number(row.team) === 2 ? 2 : 1,
      team_name: String(row.team_name || ""),
      paid_at: row.paid_at || new Date().toISOString(),
      client_ref: row.client_ref || null,
    };
  }

  function gameToDbPayload(g) {
    const gs = calc.computeGameStats(g);
    return {
      id: g.id,
      season_id: g.season_id,
      title: g.title,
      team1: g.team1,
      team2: g.team2,
      rounds: g.rounds,
      s1: calc.normalizeScores(g.s1, g.rounds),
      s2: calc.normalizeScores(g.s2, g.rounds),
      prizes: calc.normalizePrizes(g.prizes, g.rounds),
      status: g.status,
      winner_team: g.status === "finished" ? gs.winnerTeam : null,
      net1: gs.net1,
      net2: gs.net2,
      played_rounds: gs.playedRounds,
      note: String(g.note || ""),
      started_at: g.started_at || new Date().toISOString(),
      finished_at: g.status === "finished" ? g.finished_at || new Date().toISOString() : null,
      client_ref: g.client_ref || null,
    };
  }

  function seedDefaultLocalState() {
    const sId = uuid();
    const gId = uuid();
    const now = new Date().toISOString();
    state = {
      seasons: [
        normalizeSeasonRow({
          id: sId,
          name: "Season 1",
          team1: DEFAULT_TEAM1,
          team2: DEFAULT_TEAM2,
          players: [...DEFAULT_PLAYERS],
          default_rounds: DEFAULT_ROUNDS,
          baseline1: 0,
          baseline2: 0,
          is_active: true,
          created_at: now,
          updated_at: now,
        }),
      ],
      games: [
        normalizeGameRow({
          id: gId,
          season_id: sId,
          title: "Game-1",
          team1: DEFAULT_TEAM1,
          team2: DEFAULT_TEAM2,
          rounds: DEFAULT_ROUNDS,
          s1: Array(DEFAULT_ROUNDS).fill(null),
          s2: Array(DEFAULT_ROUNDS).fill(null),
          prizes: [],
          status: "active",
          started_at: now,
          updated_at: now,
        }),
      ],
      paylog: [],
      activeSeasonId: sId,
    };
    saveCache();
  }

  function getSupabaseConfig() {
    const overrideUrl = (localStorage.getItem(KEYS.SB_URL) || "").trim().replace(/\/$/, "");
    const overrideKey = (localStorage.getItem(KEYS.SB_KEY) || "").trim();
    const cfg = window.APP_CONFIG || {};
    const cfgUrl = String(cfg.SUPABASE_URL || "").trim().replace(/\/$/, "");
    const cfgKey = String(cfg.SUPABASE_ANON_KEY || "").trim();
    if (overrideUrl || overrideKey) {
      return { url: overrideUrl, key: overrideKey, isOverride: true, hasConfigFile: Boolean(cfgUrl && cfgKey) };
    }
    return { url: cfgUrl, key: cfgKey, isOverride: false, hasConfigFile: Boolean(cfgUrl && cfgKey) };
  }

  function isCloudMode() {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("local") === "1") {
      return false;
    }
    const { url, key } = getSupabaseConfig();
    return Boolean(url && key && window.supabase && typeof window.supabase.createClient === "function");
  }

  function getStoredPin() {
    return localStorage.getItem(KEYS.PIN) || "";
  }

  function isUnlocked() {
    if (!isCloudMode()) return true;
    return Boolean(getStoredPin());
  }

  function createSupabaseClient(pin) {
    const { url, key } = getSupabaseConfig();
    if (!url || !key || !window.supabase) return null;
    const opts = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    if (pin) {
      opts.global = { headers: { "x-table-pin": pin } };
    }
    return window.supabase.createClient(url, key, opts);
  }

  function isNetworkError(err) {
    if (typeof navigator !== "undefined" && !navigator.onLine) return true;
    if (!err) return false;
    const msg = String(err.message || err.details || err).toLowerCase();
    return (
      err.name === "TypeError" ||
      msg.includes("failed to fetch") ||
      msg.includes("networkerror") ||
      msg.includes("load failed") ||
      msg.includes("fetch") && msg.includes("error")
    );
  }

  function isPermissionError(err) {
    if (!err) return false;
    const code = String(err.code || "");
    const status = Number(err.status || 0);
    const msg = String(err.message || "").toLowerCase();
    return (
      code === "42501" ||
      status === 401 ||
      status === 403 ||
      msg.includes("row-level security") ||
      msg.includes("permission denied")
    );
  }

  function requireUnlocked() {
    if (isCloudMode() && !getStoredPin()) {
      const err = new Error("Table PIN required");
      err.code = "PIN_REQUIRED";
      throw err;
    }
  }

  function getStateSnapshot() {
    return {
      seasons: state.seasons,
      games: state.games,
      paylog: state.paylog,
      activeSeasonId: state.activeSeasonId,
      cloudMode: isCloudMode(),
      unlocked: isUnlocked(),
      syncStatus: currentSyncStatus,
      syncDetail: currentSyncDetail,
      pendingQueueCount: getQueue().length,
    };
  }

  function ensureLocalActiveReferences() {
    if (state.seasons.length === 0) {
      seedDefaultLocalState();
      return;
    }
    let activeSeason = state.seasons.find((s) => s.id === state.activeSeasonId);
    if (!activeSeason) {
      activeSeason = state.seasons.find((s) => s.is_active) || state.seasons[0];
      state.activeSeasonId = activeSeason.id;
    }
    const activeGame = state.games.find((g) => g.season_id === activeSeason.id && g.status === "active");
    if (!activeGame) {
      const seasonGames = state.games.filter((g) => g.season_id === activeSeason.id);
      const now = new Date().toISOString();
      const newGame = normalizeGameRow({
        id: uuid(),
        season_id: activeSeason.id,
        title: calc.nextGameTitle(seasonGames, ""),
        team1: activeSeason.team1,
        team2: activeSeason.team2,
        rounds: activeSeason.default_rounds,
        s1: Array(activeSeason.default_rounds).fill(null),
        s2: Array(activeSeason.default_rounds).fill(null),
        prizes: [],
        status: "active",
        started_at: now,
        updated_at: now,
      });
      state.games.push(newGame);
    }
  }

  function getActiveSeason() {
    return state.seasons.find((s) => s.id === state.activeSeasonId) || state.seasons[0] || null;
  }

  function getActiveGame(seasonId) {
    const sid = seasonId || state.activeSeasonId;
    return state.games.find((g) => g.season_id === sid && g.status === "active") || null;
  }

  // ─── Remote Execution Helpers ─────────────────────────────────────────────
  async function execOp(op) {
    if (!client) return;
    switch (op.type) {
      case "upsert_season": {
        const { error } = await client.from("seasons").upsert(op.payload, { onConflict: "id" });
        if (error) throw error;
        break;
      }
      case "update_season": {
        const { error } = await client.from("seasons").update(op.payload).eq("id", op.id);
        if (error) throw error;
        break;
      }
      case "delete_season": {
        const { error } = await client.from("seasons").delete().eq("id", op.id);
        if (error) throw error;
        break;
      }
      case "upsert_game": {
        const { error } = await client.from("games").upsert(op.payload, { onConflict: "id" });
        if (error) throw error;
        break;
      }
      case "delete_game": {
        const { error } = await client.from("games").delete().eq("id", op.id);
        if (error) throw error;
        break;
      }
      case "upsert_pay": {
        const { error } = await client.from("paylog").upsert(op.payload, { onConflict: "id" });
        if (error) throw error;
        break;
      }
      case "delete_pay": {
        const { error } = await client.from("paylog").delete().eq("id", op.id);
        if (error) throw error;
        break;
      }
      case "clear_pay": {
        const { error } = await client.from("paylog").delete().not("id", "is", null);
        if (error) throw error;
        break;
      }
      case "migrate_game_ref": {
        const { error } = await client
          .from("games")
          .upsert(op.payload, { onConflict: "client_ref", ignoreDuplicates: true });
        if (error) throw error;
        break;
      }
      case "migrate_pay_ref": {
        const { error } = await client
          .from("paylog")
          .upsert(op.payload, { onConflict: "client_ref", ignoreDuplicates: true });
        if (error) throw error;
        break;
      }
      default:
        break;
    }
  }

  async function runOrQueue(ops, label) {
    if (!isCloudMode()) {
      emitStatus("local", "Local mode");
      return;
    }
    requireUnlocked();
    const list = Array.isArray(ops) ? ops : [ops];
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      list.forEach(enqueueMutation);
      emitStatus("offline", `Offline (${getQueue().length} queued)`);
      return;
    }

    emitStatus("syncing", label || "Syncing…");
    for (let i = 0; i < list.length; i++) {
      const op = list[i];
      try {
        await execOp(op);
      } catch (err) {
        if (isPermissionError(err)) {
          handleInvalidPin();
          const pErr = new Error("Table PIN is invalid or changed.");
          pErr.code = "PIN_REQUIRED";
          throw pErr;
        }
        if (isNetworkError(err)) {
          for (let j = i; j < list.length; j++) enqueueMutation(list[j]);
          emitStatus("offline", `Offline (${getQueue().length} queued)`);
          return;
        }
        console.error("Supabase write error:", err, op);
        emitStatus("error", err.message || "Sync error");
        throw err;
      }
    }
    if (getQueue().length > 0) {
      emitStatus("offline", `${getQueue().length} pending`);
    } else {
      emitStatus("synced", "Live synced");
    }
  }

  function handleInvalidPin() {
    localStorage.removeItem(KEYS.PIN);
    client = createSupabaseClient(null);
    emitStatus("locked", "PIN required");
    callbacks.onPinInvalid();
  }

  async function flushQueue() {
    if (!isCloudMode() || !client || isFlushingQueue) return false;
    const q = getQueue();
    if (q.length === 0) return true;
    if (!getStoredPin()) {
      emitStatus("locked", `PIN needed (${q.length} queued)`);
      return false;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      emitStatus("offline", `Offline (${q.length} queued)`);
      return false;
    }

    isFlushingQueue = true;
    emitStatus("syncing", `Syncing ${q.length} queued…`);
    const remaining = [];
    for (let i = 0; i < q.length; i++) {
      try {
        await execOp(q[i]);
      } catch (err) {
        if (isPermissionError(err)) {
          saveQueue(q.slice(i));
          isFlushingQueue = false;
          handleInvalidPin();
          return false;
        }
        if (isNetworkError(err)) {
          remaining.push(...q.slice(i));
          break;
        }
        console.error("Dropping failed queued mutation:", q[i], err);
      }
    }
    saveQueue(remaining);
    isFlushingQueue = false;
    if (remaining.length > 0) {
      emitStatus("offline", `Offline (${remaining.length} queued)`);
      return false;
    }
    emitStatus("synced", "Live synced");
    return true;
  }

  async function fetchAllFromCloud() {
    if (!client) return;
    emitStatus("syncing", "Loading live data…");
    const [sRes, gRes, pRes] = await Promise.all([
      client.from("seasons").select("*").order("created_at", { ascending: true }),
      client.from("games").select("*").order("started_at", { ascending: false }),
      client.from("paylog").select("*").order("paid_at", { ascending: false }),
    ]);

    if (sRes.error) throw sRes.error;
    if (gRes.error) throw gRes.error;
    if (pRes.error) throw pRes.error;

    const prevActive = state.activeSeasonId || localStorage.getItem(KEYS.ACTIVE_SEASON);
    state.seasons = (sRes.data || []).map(normalizeSeasonRow);
    state.games = (gRes.data || []).map(normalizeGameRow);
    state.paylog = (pRes.data || []).map(normalizePayRow);

    if (state.seasons.length === 0) {
      // Cloud database exists but is empty; seed only if unlocked
      if (isUnlocked()) {
        seedDefaultLocalState();
        const s = state.seasons[0];
        const g = state.games[0];
        await runOrQueue([
          { type: "upsert_season", payload: seasonToDbPayload(s) },
          { type: "upsert_game", payload: gameToDbPayload(g) },
        ]);
      }
    } else {
      const keep = state.seasons.find((s) => s.id === prevActive);
      state.activeSeasonId = keep ? keep.id : (state.seasons.find((s) => s.is_active) || state.seasons[0]).id;
      // Ensure active season has an active game locally (and in cloud if unlocked)
      const activeGame = getActiveGame(state.activeSeasonId);
      if (!activeGame) {
        const s = getActiveSeason();
        const seasonGames = state.games.filter((g) => g.season_id === s.id);
        const now = new Date().toISOString();
        const ng = normalizeGameRow({
          id: uuid(),
          season_id: s.id,
          title: calc.nextGameTitle(seasonGames, ""),
          team1: s.team1,
          team2: s.team2,
          rounds: s.default_rounds,
          s1: Array(s.default_rounds).fill(null),
          s2: Array(s.default_rounds).fill(null),
          prizes: [],
          status: "active",
          started_at: now,
          updated_at: now,
        });
        state.games.push(ng);
        if (isUnlocked()) {
          await runOrQueue({ type: "upsert_game", payload: gameToDbPayload(ng) });
        }
      }
    }

    emitState({ source: "cloud" });
    const qLen = getQueue().length;
    if (qLen > 0) emitStatus("offline", `${qLen} pending`);
    else emitStatus(isUnlocked() ? "synced" : "synced", isUnlocked() ? "Live synced" : "Read-only (Live)");
  }

  function unsubscribeRealtime() {
    if (realtimeChannel && client) {
      try {
        client.removeChannel(realtimeChannel);
      } catch {}
    }
    realtimeChannel = null;
  }

  function subscribeRealtime() {
    unsubscribeRealtime();
    if (!client) return;

    realtimeChannel = client
      .channel("scoresheet-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "seasons" }, (payload) => {
        applyRealtimeSeason(payload);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "games" }, (payload) => {
        applyRealtimeGame(payload);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "paylog" }, (payload) => {
        applyRealtimePay(payload);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (getQueue().length === 0) {
            emitStatus("synced", isUnlocked() ? "Live synced" : "Read-only (Live)");
          }
        }
      });
  }

  function applyRealtimeSeason(payload) {
    const evt = payload.eventType;
    if (evt === "DELETE" && payload.old?.id) {
      state.seasons = state.seasons.filter((s) => s.id !== payload.old.id);
      if (state.activeSeasonId === payload.old.id && state.seasons.length > 0) {
        state.activeSeasonId = state.seasons[0].id;
      }
    } else if (payload.new?.id) {
      const row = normalizeSeasonRow(payload.new);
      const idx = state.seasons.findIndex((s) => s.id === row.id);
      if (idx >= 0) state.seasons[idx] = row;
      else state.seasons.push(row);
    }
    emitState({ source: "realtime", table: "seasons" });
  }

  function applyRealtimeGame(payload) {
    const evt = payload.eventType;
    if (evt === "DELETE" && payload.old?.id) {
      state.games = state.games.filter((g) => g.id !== payload.old.id);
    } else if (payload.new?.id) {
      const row = normalizeGameRow(payload.new);
      // Skip overwriting locally-pending edits for the exact same game
      const hasQueued = getQueue().some((op) => op.type === "upsert_game" && op.payload?.id === row.id);
      if (hasQueued) return;
      const idx = state.games.findIndex((g) => g.id === row.id);
      if (idx >= 0) state.games[idx] = row;
      else state.games.unshift(row);
    }
    emitState({ source: "realtime", table: "games" });
  }

  function applyRealtimePay(payload) {
    const evt = payload.eventType;
    if (evt === "DELETE" && payload.old?.id) {
      state.paylog = state.paylog.filter((p) => p.id !== payload.old.id);
    } else if (payload.new?.id) {
      const row = normalizePayRow(payload.new);
      const idx = state.paylog.findIndex((p) => p.id === row.id);
      if (idx >= 0) state.paylog[idx] = row;
      else state.paylog.push(row);
      state.paylog.sort((a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime());
    }
    emitState({ source: "realtime", table: "paylog" });
  }

  function seasonToDbPayload(s) {
    return {
      id: s.id,
      name: s.name,
      team1: s.team1,
      team2: s.team2,
      players: calc.normalizePlayers(s.players),
      default_rounds: Math.max(1, Math.min(200, parseInt(s.default_rounds, 10) || DEFAULT_ROUNDS)),
      baseline1: Math.max(0, parseInt(s.baseline1, 10) || 0),
      baseline2: Math.max(0, parseInt(s.baseline2, 10) || 0),
      is_active: Boolean(s.is_active),
    };
  }

  let onlineListenerBound = false;
  function bindOnlineListener() {
    if (onlineListenerBound) return;
    onlineListenerBound = true;
    window.addEventListener("online", async () => {
      if (!isCloudMode()) return;
      const ok = await flushQueue();
      if (ok) {
        try {
          await fetchAllFromCloud();
        } catch (err) {
          console.warn("Refresh on online failed:", err);
        }
      }
    });
    window.addEventListener("offline", () => {
      if (isCloudMode()) {
        const qLen = getQueue().length;
        emitStatus("offline", qLen > 0 ? `Offline (${qLen} queued)` : "Offline mode");
      }
    });
  }

  // ─── Public Lifecycle & Config API ────────────────────────────────────────
  async function init(cbs) {
    callbacks = Object.assign({}, callbacks, cbs || {});
    bindOnlineListener();

    const hadCache = loadCache();
    if (!hadCache) {
      seedDefaultLocalState();
    } else {
      ensureLocalActiveReferences();
    }

    if (!isCloudMode()) {
      unsubscribeRealtime();
      client = null;
      emitStatus("local", "Local mode");
      emitState({ source: "local" });
      return getStateSnapshot();
    }

    // Emit cache immediately for instant render, then connect to Supabase
    emitState({ source: "cache" });
    await connectCloud();
    return getStateSnapshot();
  }

  async function connectCloud() {
    unsubscribeRealtime();
    const storedPin = getStoredPin();
    client = createSupabaseClient(storedPin || null);
    if (!client) {
      emitStatus("local", "Local mode");
      return;
    }

    emitStatus("syncing", "Connecting…");
    try {
      // Silently verify stored PIN if online
      if (storedPin) {
        const { data: valid, error: pinErr } = await client.rpc("verify_pin", { candidate: storedPin });
        if (!pinErr && valid === false) {
          localStorage.removeItem(KEYS.PIN);
          client = createSupabaseClient(null);
          callbacks.onPinInvalid();
        }
      }

      if (getStoredPin()) {
        await flushQueue();
      }
      await fetchAllFromCloud();
      subscribeRealtime();
    } catch (err) {
      console.error("Supabase connect error:", err);
      if (isNetworkError(err)) {
        emitStatus("offline", "Offline (using cache)");
      } else {
        emitStatus("error", err.message || "Connection failed");
      }
      ensureLocalActiveReferences();
      emitState({ source: "cache" });
    }
  }

  async function setSupabaseConfig(url, key) {
    const cleanUrl = String(url || "").trim().replace(/\/$/, "");
    const cleanKey = String(key || "").trim();
    if (cleanUrl || cleanKey) {
      localStorage.setItem(KEYS.SB_URL, cleanUrl);
      localStorage.setItem(KEYS.SB_KEY, cleanKey);
    } else {
      localStorage.removeItem(KEYS.SB_URL);
      localStorage.removeItem(KEYS.SB_KEY);
    }
    // Reset stored PIN when changing projects
    localStorage.removeItem(KEYS.PIN);
    saveQueue([]);
    if (isCloudMode()) {
      await connectCloud();
    } else {
      unsubscribeRealtime();
      client = null;
      if (!loadCache()) seedDefaultLocalState();
      ensureLocalActiveReferences();
      emitStatus("local", "Local mode");
      emitState({ source: "local" });
    }
    return getStateSnapshot();
  }

  async function verifyAndUnlock(pin) {
    if (!isCloudMode()) return true;
    const candidate = String(pin || "").trim();
    if (!candidate) return false;
    const probe = createSupabaseClient(null);
    const { data, error } = await probe.rpc("verify_pin", { candidate });
    if (error) {
      throw error;
    }
    if (data === true) {
      localStorage.setItem(KEYS.PIN, candidate);
      client = createSupabaseClient(candidate);
      subscribeRealtime();
      await flushQueue();
      try {
        await fetchAllFromCloud();
      } catch (err) {
        console.warn("Post-unlock refresh failed:", err);
      }
      emitStatus("synced", "Live synced");
      emitState({ source: "unlock" });
      return true;
    }
    return false;
  }

  function lock() {
    localStorage.removeItem(KEYS.PIN);
    if (isCloudMode()) {
      client = createSupabaseClient(null);
      subscribeRealtime();
      emitStatus("synced", "Read-only (Live)");
      emitState({ source: "lock" });
    }
  }

  async function refresh() {
    if (!isCloudMode()) {
      emitState({ source: "local" });
      return;
    }
    await flushQueue();
    await fetchAllFromCloud();
  }

  // ─── CRUD Mutations ───────────────────────────────────────────────────────
  async function createSeason({ name, team1, team2, players, default_rounds, baseline1, baseline2 }) {
    requireUnlocked();
    const now = new Date().toISOString();
    const r = Math.max(1, Math.min(200, parseInt(default_rounds, 10) || DEFAULT_ROUNDS));
    const s = normalizeSeasonRow({
      id: uuid(),
      name: String(name || `Season ${state.seasons.length + 1}`).trim() || `Season ${state.seasons.length + 1}`,
      team1: String(team1 || DEFAULT_TEAM1).trim() || DEFAULT_TEAM1,
      team2: String(team2 || DEFAULT_TEAM2).trim() || DEFAULT_TEAM2,
      players: calc.normalizePlayers(players),
      default_rounds: r,
      baseline1: Math.max(0, parseInt(baseline1, 10) || 0),
      baseline2: Math.max(0, parseInt(baseline2, 10) || 0),
      is_active: true,
      created_at: now,
      updated_at: now,
    });
    const g = normalizeGameRow({
      id: uuid(),
      season_id: s.id,
      title: "Game-1",
      team1: s.team1,
      team2: s.team2,
      rounds: r,
      s1: Array(r).fill(null),
      s2: Array(r).fill(null),
      prizes: [],
      status: "active",
      started_at: now,
      updated_at: now,
    });

    const ops = [];
    state.seasons.forEach((old) => {
      if (old.is_active) {
        old.is_active = false;
        ops.push({ type: "update_season", id: old.id, payload: { is_active: false } });
      }
    });
    state.seasons.push(s);
    state.games.push(g);
    state.activeSeasonId = s.id;
    ops.push({ type: "upsert_season", payload: seasonToDbPayload(s) });
    ops.push({ type: "upsert_game", payload: gameToDbPayload(g) });

    emitState({ source: "local_mutation" });
    await runOrQueue(ops, "Creating season…");
    return s;
  }

  async function updateSeason(seasonId, patch) {
    requireUnlocked();
    const idx = state.seasons.findIndex((s) => s.id === seasonId);
    if (idx < 0) return null;
    const prev = state.seasons[idx];
    const updated = normalizeSeasonRow({
      ...prev,
      ...patch,
      updated_at: new Date().toISOString(),
    });
    state.seasons[idx] = updated;
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "update_season", id: seasonId, payload: seasonToDbPayload(updated) }, "Saving season…");
    return updated;
  }

  async function deleteSeason(seasonId) {
    requireUnlocked();
    if (state.seasons.length <= 1) {
      throw new Error("At least one season must remain.");
    }
    state.seasons = state.seasons.filter((s) => s.id !== seasonId);
    state.games = state.games.filter((g) => g.season_id !== seasonId);
    if (state.activeSeasonId === seasonId) {
      state.activeSeasonId = state.seasons[0].id;
      state.seasons[0].is_active = true;
    }
    ensureLocalActiveReferences();
    emitState({ source: "local_mutation" });
    await runOrQueue([
      { type: "delete_season", id: seasonId },
      { type: "update_season", id: state.activeSeasonId, payload: { is_active: true } },
    ], "Deleting season…");
  }

  async function setActiveSeason(seasonId) {
    const target = state.seasons.find((s) => s.id === seasonId);
    if (!target) return;
    state.activeSeasonId = seasonId;
    const hadActiveGame = Boolean(getActiveGame(seasonId));
    ensureLocalActiveReferences();
    emitState({ source: "season_switch" });

    if (isCloudMode() && isUnlocked()) {
      const ops = [];
      state.seasons.forEach((s) => {
        const shouldBe = s.id === seasonId;
        if (s.is_active !== shouldBe) {
          s.is_active = shouldBe;
          ops.push({ type: "update_season", id: s.id, payload: { is_active: shouldBe } });
        }
      });
      if (!hadActiveGame) {
        const ng = getActiveGame(seasonId);
        if (ng) ops.push({ type: "upsert_game", payload: gameToDbPayload(ng) });
      }
      if (ops.length > 0) {
        try {
          await runOrQueue(ops, "Switching season…");
        } catch (err) {
          console.warn("Season active flag sync skipped:", err);
        }
      }
    }
  }

  async function saveActiveGame(game) {
    requireUnlocked();
    const normalized = normalizeGameRow({ ...game, updated_at: new Date().toISOString() });
    const idx = state.games.findIndex((g) => g.id === normalized.id);
    if (idx >= 0) state.games[idx] = normalized;
    else state.games.push(normalized);
    saveCache();
    await runOrQueue({ type: "upsert_game", payload: gameToDbPayload(normalized) }, "Saving…");
    return normalized;
  }

  async function resetActiveGame(game) {
    requireUnlocked();
    const rounds = Math.max(1, Math.min(200, parseInt(game.rounds, 10) || DEFAULT_ROUNDS));
    const cleared = normalizeGameRow({
      ...game,
      s1: Array(rounds).fill(null),
      s2: Array(rounds).fill(null),
      prizes: [],
      net1: 0,
      net2: 0,
      played_rounds: 0,
      updated_at: new Date().toISOString(),
    });
    const idx = state.games.findIndex((g) => g.id === cleared.id);
    if (idx >= 0) state.games[idx] = cleared;
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "upsert_game", payload: gameToDbPayload(cleared) }, "Resetting scores…");
    return cleared;
  }

  async function finishAndArchiveGame(game, note) {
    requireUnlocked();
    const now = new Date().toISOString();
    const gs = calc.computeGameStats(game);
    const season = state.seasons.find((s) => s.id === game.season_id) || getActiveSeason();

    const finishedGame = normalizeGameRow({
      ...game,
      status: "finished",
      winner_team: gs.winnerTeam,
      net1: gs.net1,
      net2: gs.net2,
      played_rounds: gs.playedRounds,
      note: String(note || "").trim(),
      finished_at: now,
      updated_at: now,
    });

    const seasonGames = state.games.filter((g) => g.season_id === finishedGame.season_id);
    const nextRounds = season ? season.default_rounds : finishedGame.rounds;
    const nextGame = normalizeGameRow({
      id: uuid(),
      season_id: finishedGame.season_id,
      title: calc.nextGameTitle(seasonGames, finishedGame.title),
      team1: season ? season.team1 : finishedGame.team1,
      team2: season ? season.team2 : finishedGame.team2,
      rounds: nextRounds,
      s1: Array(nextRounds).fill(null),
      s2: Array(nextRounds).fill(null),
      prizes: [],
      status: "active",
      started_at: now,
      updated_at: now,
    });

    const idx = state.games.findIndex((g) => g.id === finishedGame.id);
    if (idx >= 0) state.games[idx] = finishedGame;
    else state.games.push(finishedGame);
    state.games.push(nextGame);

    emitState({ source: "local_mutation" });

    // IMPORTANT: Update current game to 'finished' FIRST to respect idx_one_active_game_per_season
    await runOrQueue([
      { type: "upsert_game", payload: gameToDbPayload(finishedGame) },
      { type: "upsert_game", payload: gameToDbPayload(nextGame) },
    ], "Archiving game…");

    return { finishedGame, nextGame };
  }

  async function updateFinishedGame(gameId, patch) {
    requireUnlocked();
    const idx = state.games.findIndex((g) => g.id === gameId);
    if (idx < 0) return null;
    const merged = normalizeGameRow({
      ...state.games[idx],
      ...patch,
      updated_at: new Date().toISOString(),
    });
    const gs = calc.computeGameStats(merged);
    if (merged.status === "finished") {
      merged.winner_team = gs.winnerTeam;
    }
    merged.net1 = gs.net1;
    merged.net2 = gs.net2;
    merged.played_rounds = gs.playedRounds;

    state.games[idx] = merged;
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "upsert_game", payload: gameToDbPayload(merged) }, "Updating game…");
    return merged;
  }

  async function deleteGame(gameId) {
    requireUnlocked();
    const target = state.games.find((g) => g.id === gameId);
    if (!target) return;
    state.games = state.games.filter((g) => g.id !== gameId);
    const ops = [{ type: "delete_game", id: gameId }];

    if (target.status === "active") {
      const season = state.seasons.find((s) => s.id === target.season_id);
      const seasonGames = state.games.filter((g) => g.season_id === target.season_id);
      const r = season ? season.default_rounds : DEFAULT_ROUNDS;
      const replacement = normalizeGameRow({
        id: uuid(),
        season_id: target.season_id,
        title: calc.nextGameTitle(seasonGames, ""),
        team1: season ? season.team1 : DEFAULT_TEAM1,
        team2: season ? season.team2 : DEFAULT_TEAM2,
        rounds: r,
        s1: Array(r).fill(null),
        s2: Array(r).fill(null),
        prizes: [],
        status: "active",
        started_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      state.games.push(replacement);
      ops.push({ type: "upsert_game", payload: gameToDbPayload(replacement) });
    }

    emitState({ source: "local_mutation" });
    await runOrQueue(ops, "Deleting game…");
  }

  async function reopenGame(targetGameId, mode) {
    // mode: 'discard_current' | 'archive_current'
    requireUnlocked();
    const targetIdx = state.games.findIndex((g) => g.id === targetGameId);
    if (targetIdx < 0) return null;
    const target = state.games[targetIdx];
    const currentActive = state.games.find((g) => g.season_id === target.season_id && g.status === "active" && g.id !== target.id);
    const now = new Date().toISOString();
    const ops = [];

    // IMPORTANT: Clear existing active game FIRST before setting target to 'active'
    if (currentActive) {
      if (mode === "archive_current") {
        const gs = calc.computeGameStats(currentActive);
        const archived = normalizeGameRow({
          ...currentActive,
          status: "finished",
          winner_team: gs.winnerTeam,
          net1: gs.net1,
          net2: gs.net2,
          played_rounds: gs.playedRounds,
          finished_at: now,
          updated_at: now,
        });
        const cIdx = state.games.findIndex((g) => g.id === currentActive.id);
        state.games[cIdx] = archived;
        ops.push({ type: "upsert_game", payload: gameToDbPayload(archived) });
      } else {
        state.games = state.games.filter((g) => g.id !== currentActive.id);
        ops.push({ type: "delete_game", id: currentActive.id });
      }
    }

    const reopened = normalizeGameRow({
      ...target,
      status: "active",
      winner_team: null,
      finished_at: null,
      updated_at: now,
    });
    const newTargetIdx = state.games.findIndex((g) => g.id === targetGameId);
    state.games[newTargetIdx] = reopened;
    state.activeSeasonId = reopened.season_id;
    ops.push({ type: "upsert_game", payload: gameToDbPayload(reopened) });

    emitState({ source: "local_mutation" });
    await runOrQueue(ops, "Reopening game…");
    return reopened;
  }

  async function addPayEntry({ player_idx, player_name, team, team_name }) {
    requireUnlocked();
    const entry = normalizePayRow({
      id: uuid(),
      player_idx,
      player_name,
      team,
      team_name,
      paid_at: new Date().toISOString(),
    });
    state.paylog.unshift(entry);
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "upsert_pay", payload: entry }, "Saving payment…");
    return entry;
  }

  async function deletePayEntry(id) {
    requireUnlocked();
    state.paylog = state.paylog.filter((p) => p.id !== id);
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "delete_pay", id }, "Deleting payment…");
  }

  async function clearPayLog() {
    requireUnlocked();
    state.paylog = [];
    emitState({ source: "local_mutation" });
    await runOrQueue({ type: "clear_pay" }, "Clearing payments…");
  }

  async function migrateLegacyData({ importBaseline, importCurrentGame, archiveImportedGame, importPaylog }) {
    requireUnlocked();
    const legacy = calc.parseLegacyLocalData();
    if (!legacy) return { importedBaseline: false, importedGame: false, importedPayCount: 0 };

    const season = getActiveSeason();
    const ops = [];
    let importedBaseline = false;
    let importedGame = false;
    let importedPayCount = 0;

    if (importBaseline && (legacy.overall1 > 0 || legacy.overall2 > 0)) {
      const updated = normalizeSeasonRow({
        ...season,
        team1: legacy.team1,
        team2: legacy.team2,
        players: legacy.players,
        baseline1: (season.baseline1 || 0) + legacy.overall1,
        baseline2: (season.baseline2 || 0) + legacy.overall2,
        updated_at: new Date().toISOString(),
      });
      const sIdx = state.seasons.findIndex((s) => s.id === season.id);
      state.seasons[sIdx] = updated;
      ops.push({ type: "update_season", id: season.id, payload: seasonToDbPayload(updated) });
      importedBaseline = true;
    }

    if (importCurrentGame && legacy.hasScores) {
      const now = new Date().toISOString();
      const existsLocally = state.games.some((g) => g.client_ref === legacy.client_ref);
      if (!existsLocally) {
        if (archiveImportedGame) {
          const temp = {
            id: uuid(),
            season_id: season.id,
            title: legacy.title,
            team1: legacy.team1,
            team2: legacy.team2,
            rounds: legacy.rounds,
            s1: legacy.s1,
            s2: legacy.s2,
            prizes: legacy.prizes,
            status: "finished",
            note: "Imported from local storage",
            started_at: now,
            finished_at: now,
            updated_at: now,
            client_ref: legacy.client_ref,
          };
          const gs = calc.computeGameStats(temp);
          temp.winner_team = gs.winnerTeam;
          temp.net1 = gs.net1;
          temp.net2 = gs.net2;
          temp.played_rounds = gs.playedRounds;
          const row = normalizeGameRow(temp);
          state.games.unshift(row);
          ops.push({ type: "migrate_game_ref", payload: gameToDbPayload(row) });
          importedGame = true;
        } else {
          const currentActive = getActiveGame(season.id);
          const merged = normalizeGameRow({
            ...(currentActive || { id: uuid(), season_id: season.id, started_at: now }),
            title: legacy.title,
            team1: legacy.team1,
            team2: legacy.team2,
            rounds: legacy.rounds,
            s1: legacy.s1,
            s2: legacy.s2,
            prizes: legacy.prizes,
            status: "active",
            updated_at: now,
            client_ref: legacy.client_ref,
          });
          const gIdx = state.games.findIndex((g) => g.id === merged.id);
          if (gIdx >= 0) state.games[gIdx] = merged;
          else state.games.push(merged);
          ops.push({ type: "upsert_game", payload: gameToDbPayload(merged) });
          importedGame = true;
        }
      }
    }

    if (importPaylog && legacy.paylog.length > 0) {
      const existingRefs = new Set(state.paylog.map((p) => p.client_ref).filter(Boolean));
      for (const entry of legacy.paylog) {
        if (existingRefs.has(entry.client_ref)) continue;
        const row = normalizePayRow({ id: uuid(), ...entry });
        state.paylog.push(row);
        existingRefs.add(row.client_ref);
        ops.push({ type: "migrate_pay_ref", payload: row });
        importedPayCount++;
      }
      state.paylog.sort((a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime());
    }

    calc.dismissLegacyBanner();
    emitState({ source: "migration" });
    if (ops.length > 0) {
      await runOrQueue(ops, "Migrating legacy data…");
    }
    return { importedBaseline, importedGame, importedPayCount };
  }

  window.ScoreDB = {
    calc,
    init,
    refresh,
    getStateSnapshot,
    getActiveSeason,
    getActiveGame,
    getSupabaseConfig,
    setSupabaseConfig,
    isCloudMode,
    isUnlocked,
    verifyAndUnlock,
    lock,
    createSeason,
    updateSeason,
    deleteSeason,
    setActiveSeason,
    saveActiveGame,
    resetActiveGame,
    finishAndArchiveGame,
    updateFinishedGame,
    deleteGame,
    reopenGame,
    addPayEntry,
    deletePayEntry,
    clearPayLog,
    migrateLegacyData,
    flushQueue,
  };
})();

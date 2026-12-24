// ── Poker-table felt high-DPI Canvas charts (replaces Flask Matplotlib backend) ──
(function () {
  const PALETTE = {
    BG: "#0b3d2e",
    PANEL: "#0e4735",
    GRID: "#1f6b4f",
    GOLD: "#d4af37",
    GOLD_DIM: "#8a7328",
    TEXT_MAIN: "#f4ead1",
    TEXT_DIM: "#9fcdb6",
    C1: "#e0483e",
    C1_FILL: "rgba(224, 72, 62, 0.14)",
    C1_FILL_STRONG: "rgba(224, 72, 62, 0.18)",
    C2: "#f4ead1",
    C2_FILL: "rgba(244, 234, 209, 0.12)",
    C2_FILL_STRONG: "rgba(244, 234, 209, 0.16)",
    SUIT_1: "♥",
    SUIT_2: "♠",
    FONT_MONO: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    FONT_DISPLAY: '"Fraunces", Georgia, serif',
  };

  const LOGICAL_W = 900;
  const LOGICAL_H = 520;

  function extractSeries(s1, s2) {
    const a1 = Array.isArray(s1) ? s1 : [];
    const a2 = Array.isArray(s2) ? s2 : [];
    const len = Math.max(a1.length, a2.length);
    let lastPlayedIdx = -1;
    for (let i = 0; i < len; i++) {
      const v1 = a1[i];
      const v2 = a2[i];
      if ((v1 !== null && v1 !== undefined && v1 !== "" && Number.isFinite(Number(v1))) ||
          (v2 !== null && v2 !== undefined && v2 !== "" && Number.isFinite(Number(v2)))) {
        lastPlayedIdx = i;
      }
    }
    if (lastPlayedIdx < 0) {
      return { count: 0, rounds: [], cum1: [], cum2: [], diff: [] };
    }
    const count = lastPlayedIdx + 1;
    const rounds = [];
    const cum1 = [];
    const cum2 = [];
    const diff = [];
    let r1 = 0;
    let r2 = 0;
    for (let i = 0; i < count; i++) {
      const v1 = a1[i] !== null && a1[i] !== undefined && Number.isFinite(Number(a1[i])) ? Number(a1[i]) : 0;
      const v2 = a2[i] !== null && a2[i] !== undefined && Number.isFinite(Number(a2[i])) ? Number(a2[i]) : 0;
      r1 += v1;
      r2 += v2;
      rounds.push(`R${i + 1}`);
      cum1.push(r1);
      cum2.push(r2);
      diff.push(r1 - r2);
    }
    return { count, rounds, cum1, cum2, diff };
  }

  function setupCanvas(canvas) {
    const dpr = Math.max(window.devicePixelRatio || 1, 2);
    canvas.width = LOGICAL_W * dpr;
    canvas.height = LOGICAL_H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = "middle";
    return ctx;
  }

  function drawFrame(ctx, titleText, rightText) {
    // Full felt background
    ctx.fillStyle = PALETTE.BG;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Subtle outer gold rail border
    ctx.strokeStyle = PALETTE.GOLD_DIM;
    ctx.lineWidth = 2;
    ctx.strokeRect(11, 11, LOGICAL_W - 22, LOGICAL_H - 22);

    // Title
    ctx.font = `bold 21px ${PALETTE.FONT_MONO}`;
    ctx.fillStyle = PALETTE.GOLD;
    ctx.textAlign = "left";
    ctx.fillText(`♣  ${titleText}  ♦`, 38, 42);

    // Right score summary text
    if (rightText) {
      ctx.font = `bold 20px ${PALETTE.FONT_MONO}`;
      ctx.fillStyle = PALETTE.GOLD;
      ctx.textAlign = "right";
      ctx.fillText(rightText, LOGICAL_W - 38, 42);
    }

    // Gold horizontal rule
    ctx.strokeStyle = PALETTE.GOLD_DIM;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(38, 62);
    ctx.lineTo(LOGICAL_W - 38, 62);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawEmptyState(ctx, titleText) {
    drawFrame(ctx, titleText, null);
    const px = 38;
    const py = 78;
    const pw = LOGICAL_W - 76;
    const ph = LOGICAL_H - 122;

    ctx.fillStyle = PALETTE.PANEL;
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = PALETTE.GOLD_DIM;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(px, py, pw, ph);

    ctx.font = `italic 19px ${PALETTE.FONT_DISPLAY}`;
    ctx.fillStyle = PALETTE.TEXT_DIM;
    ctx.textAlign = "center";
    ctx.fillText("Enter at least one round score to generate chart", LOGICAL_W / 2, py + ph / 2);
  }

  function drawPanelAndGrid(ctx, plot, xMap, count) {
    // Panel fill
    ctx.fillStyle = PALETTE.PANEL;
    ctx.fillRect(plot.x, plot.y, plot.w, plot.h);

    // Felt dashed grid lines
    ctx.save();
    ctx.strokeStyle = PALETTE.GRID;
    ctx.lineWidth = 0.9;
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([5, 5]);

    const hLines = 5;
    for (let i = 1; i < hLines; i++) {
      const gy = plot.y + (plot.h * i) / hLines;
      ctx.beginPath();
      ctx.moveTo(plot.x, gy);
      ctx.lineTo(plot.x + plot.w, gy);
      ctx.stroke();
    }

    const vStep = labelStep(count);
    for (let i = 0; i < count; i++) {
      if (i % vStep !== 0 && i !== count - 1) continue;
      const gx = xMap(i);
      ctx.beginPath();
      ctx.moveTo(gx, plot.y);
      ctx.lineTo(gx, plot.y + plot.h);
      ctx.stroke();
    }
    ctx.restore();

    // Panel border
    ctx.strokeStyle = PALETTE.GOLD_DIM;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);
  }

  function labelStep(count) {
    if (count <= 22) return 1;
    if (count <= 44) return 2;
    if (count <= 75) return 5;
    return Math.ceil(count / 15);
  }

  function drawXAxis(ctx, plot, xMap, rounds) {
    const count = rounds.length;
    const step = labelStep(count);
    ctx.font = `12px ${PALETTE.FONT_MONO}`;
    ctx.fillStyle = PALETTE.TEXT_DIM;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i < count; i++) {
      if (i % step !== 0 && i !== count - 1) continue;
      // Skip second-to-last if too close to last
      if (i !== count - 1 && count - 1 - i < step * 0.55 && count > 22) continue;
      ctx.fillText(rounds[i], xMap(i), plot.y + plot.h + 10);
    }
    ctx.textBaseline = "middle";
  }

  function makeXMap(plot, count) {
    const padX = Math.min(44, Math.max(24, plot.w * 0.045));
    if (count <= 1) {
      return () => plot.x + plot.w / 2;
    }
    const usableW = plot.w - padX * 2;
    return (i) => plot.x + padX + (usableW * i) / (count - 1);
  }

  function makeYMap(plot, minVal, maxVal, extraPadFraction) {
    let lo = minVal;
    let hi = maxVal;
    if (lo === hi) {
      const bump = Math.max(Math.abs(lo) * 0.25, 60);
      lo -= bump;
      hi += bump;
    }
    const span = hi - lo;
    const pad = span * (extraPadFraction || 0.22);
    const vMin = lo - pad;
    const vMax = hi + pad;
    return (v) => plot.y + plot.h - ((v - vMin) / (vMax - vMin)) * plot.h;
  }

  function drawGlowLine(ctx, pts, color) {
    if (pts.length === 0) return;
    if (pts.length === 1) {
      return;
    }
    const passes = [
      { lw: 13, alpha: 0.06 },
      { lw: 7, alpha: 0.10 },
      { lw: 3.5, alpha: 0.16 },
      { lw: 1.9, alpha: 0.90 },
    ];
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const p of passes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = p.lw;
      ctx.globalAlpha = p.alpha;
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  // Exact polygon fills between two piecewise-linear curves with crossover interpolation
  function fillBetweenCurves(ctx, xMap, yMap, y1Arr, y2Arr, posColor, negColor) {
    if (y1Arr.length < 2) return;
    for (let i = 0; i < y1Arr.length - 1; i++) {
      const xa = xMap(i);
      const xb = xMap(i + 1);
      const a1 = y1Arr[i];
      const b1 = y1Arr[i + 1];
      const a2 = y2Arr[i];
      const b2 = y2Arr[i + 1];
      const da = a1 - a2;
      const db = b1 - b2;

      if ((da >= 0 && db >= 0) || (da <= 0 && db <= 0)) {
        const isPos = da + db >= 0;
        ctx.fillStyle = isPos ? posColor : negColor;
        ctx.beginPath();
        ctx.moveTo(xa, yMap(a1));
        ctx.lineTo(xb, yMap(b1));
        ctx.lineTo(xb, yMap(b2));
        ctx.lineTo(xa, yMap(a2));
        ctx.closePath();
        ctx.fill();
      } else {
        // Curves cross at fraction t in (0, 1)
        const t = da / (da - db);
        const xc = xa + (xb - xa) * t;
        const yc = a1 + (b1 - a1) * t;

        ctx.fillStyle = da >= 0 ? posColor : negColor;
        ctx.beginPath();
        ctx.moveTo(xa, yMap(a1));
        ctx.lineTo(xc, yMap(yc));
        ctx.lineTo(xa, yMap(a2));
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = db >= 0 ? posColor : negColor;
        ctx.beginPath();
        ctx.moveTo(xc, yMap(yc));
        ctx.lineTo(xb, yMap(b1));
        ctx.lineTo(xb, yMap(b2));
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function drawSuitMarker(ctx, x, y, suit, color, size) {
    ctx.save();
    ctx.font = `${size || 19}px Georgia, "Apple Color Emoji", "Segoe UI Symbol", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = color === PALETTE.C2 ? "rgba(0,0,0,0.6)" : PALETTE.BG;
    ctx.strokeText(suit, x, y);
    ctx.fillStyle = color;
    ctx.fillText(suit, x, y);
    ctx.restore();
  }

  function drawValueLabel(ctx, x, y, val, color, offsetPx, bold) {
    const rounded = Number.isInteger(val) ? String(val) : Number(val.toFixed(1)).toString();
    ctx.save();
    ctx.font = `${bold ? "bold " : ""}12px ${PALETTE.FONT_MONO}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = PALETTE.BG;
    ctx.strokeText(rounded, x, y + offsetPx);
    ctx.fillStyle = color;
    ctx.fillText(rounded, x, y + offsetPx);
    ctx.restore();
  }

  function drawLegend(ctx, plot, team1, team2) {
    ctx.save();
    ctx.font = `bold 13px ${PALETTE.FONT_MONO}`;
    const l1 = `${PALETTE.SUIT_1} ${team1 || "Team 1"}`;
    const l2 = `${PALETTE.SUIT_2} ${team2 || "Team 2"}`;
    const w1 = ctx.measureText(l1).width;
    const w2 = ctx.measureText(l2).width;
    const boxW = Math.min(plot.w, w1 + w2 + 96);
    const boxH = 30;
    const bx = plot.x + (plot.w - boxW) / 2;
    const by = LOGICAL_H - boxH - 22;

    ctx.fillStyle = "rgba(14, 71, 53, 0.94)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = PALETTE.GOLD_DIM;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(bx, by, boxW, boxH);

    const swatchW = 14;
    const totalInner = swatchW + 7 + w1 + 26 + swatchW + 7 + w2;
    let cx = plot.x + (plot.w - totalInner) / 2;
    const cy = by + boxH / 2;

    ctx.fillStyle = PALETTE.C1;
    ctx.fillRect(cx, cy - 5, swatchW, 10);
    cx += swatchW + 7;
    ctx.fillStyle = PALETTE.TEXT_MAIN;
    ctx.textAlign = "left";
    ctx.fillText(l1, cx, cy);
    cx += w1 + 26;

    ctx.fillStyle = PALETTE.C2;
    ctx.fillRect(cx, cy - 5, swatchW, 10);
    cx += swatchW + 7;
    ctx.fillStyle = PALETTE.TEXT_MAIN;
    ctx.fillText(l2, cx, cy);
    ctx.restore();
  }

  function fmtNum(n) {
    return Number.isInteger(n) ? String(n) : Number(n.toFixed(1)).toString();
  }

  function renderAnaliz(canvas, { team1, team2, s1, s2 }) {
    if (!canvas) return;
    const ctx = setupCanvas(canvas);
    const series = extractSeries(s1, s2);
    if (series.count === 0) {
      drawEmptyState(ctx, "ANALİZ");
      return;
    }

    const { count, rounds, cum1, cum2 } = series;
    const rightText = `${fmtNum(cum1[count - 1])}  —  ${fmtNum(cum2[count - 1])}`;
    drawFrame(ctx, "ANALİZ", rightText);

    const plot = { x: 38, y: 78, w: LOGICAL_W - 76, h: LOGICAL_H - 166 };
    const xMap = makeXMap(plot, count);
    const allVals = cum1.concat(cum2);
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const yMap = makeYMap(plot, minVal, maxVal, 0.24);

    drawPanelAndGrid(ctx, plot, xMap, count);
    fillBetweenCurves(ctx, xMap, yMap, cum1, cum2, PALETTE.C1_FILL, PALETTE.C2_FILL);

    const pts1 = cum1.map((v, i) => ({ x: xMap(i), y: yMap(v) }));
    const pts2 = cum2.map((v, i) => ({ x: xMap(i), y: yMap(v) }));
    drawGlowLine(ctx, pts1, PALETTE.C1);
    drawGlowLine(ctx, pts2, PALETTE.C2);

    const step = labelStep(count);
    for (let i = 0; i < count; i++) {
      const showLbl = count <= 18 || i % step === 0 || i === count - 1;
      const y1 = pts1[i].y;
      const y2 = pts2[i].y;
      // Place higher-on-screen label above and lower-on-screen label below to reduce collisions
      const c1Above = y1 <= y2;
      drawSuitMarker(ctx, pts1[i].x, y1, PALETTE.SUIT_1, PALETTE.C1, count > 28 ? 14 : 18);
      drawSuitMarker(ctx, pts2[i].x, y2, PALETTE.SUIT_2, PALETTE.C2, count > 28 ? 14 : 18);
      if (showLbl) {
        drawValueLabel(ctx, pts1[i].x, y1, cum1[i], PALETTE.C1, c1Above ? -21 : 21, true);
        drawValueLabel(ctx, pts2[i].x, y2, cum2[i], PALETTE.C2, c1Above ? 21 : -21, true);
      }
    }

    drawXAxis(ctx, plot, xMap, rounds);
    drawLegend(ctx, plot, team1, team2);
  }

  function renderFark(canvas, { team1, team2, s1, s2 }) {
    if (!canvas) return;
    const ctx = setupCanvas(canvas);
    const series = extractSeries(s1, s2);
    if (series.count === 0) {
      drawEmptyState(ctx, "FARK");
      return;
    }

    const { count, rounds, diff } = series;
    const finalDiff = diff[count - 1];
    const leadLabel =
      finalDiff === 0
        ? "TIE  0"
        : finalDiff < 0
        ? `${PALETTE.SUIT_1} ${fmtNum(Math.abs(finalDiff))}`
        : `${PALETTE.SUIT_2} ${fmtNum(finalDiff)}`;
    drawFrame(ctx, "FARK", leadLabel);

    const plot = { x: 38, y: 78, w: LOGICAL_W - 76, h: LOGICAL_H - 122 };
    const xMap = makeXMap(plot, count);
    const minVal = Math.min(...diff, 0);
    const maxVal = Math.max(...diff, 0);
    const yMap = makeYMap(plot, minVal, maxVal, 0.24);

    drawPanelAndGrid(ctx, plot, xMap, count);

    const zeros = diff.map(() => 0);
    fillBetweenCurves(ctx, xMap, yMap, diff, zeros, PALETTE.C1_FILL_STRONG, PALETTE.C2_FILL_STRONG);

    // Dashed gold zero baseline
    if (minVal <= 0 && maxVal >= 0) {
      const y0 = yMap(0);
      ctx.save();
      ctx.strokeStyle = PALETTE.GOLD_DIM;
      ctx.lineWidth = 1.2;
      ctx.globalAlpha = 0.72;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(plot.x, y0);
      ctx.lineTo(plot.x + plot.w, y0);
      ctx.stroke();
      ctx.restore();
    }

    const pts = diff.map((v, i) => ({ x: xMap(i), y: yMap(v) }));
    drawGlowLine(ctx, pts, PALETTE.GOLD);

    const step = labelStep(count);
    for (let i = 0; i < count; i++) {
      const v = diff[i];
      const isPos = v >= 0;
      const suit = isPos ? PALETTE.SUIT_1 : PALETTE.SUIT_2;
      const color = isPos ? PALETTE.C1 : PALETTE.C2;
      drawSuitMarker(ctx, pts[i].x, pts[i].y, suit, color, count > 28 ? 14 : 17);
      if (count <= 18 || i % step === 0 || i === count - 1) {
        drawValueLabel(ctx, pts[i].x, pts[i].y, v, color, isPos ? -21 : 21, true);
      }
    }

    drawXAxis(ctx, plot, xMap, rounds);
    // Small legend explaining sign (lower score wins in 101)
    ctx.save();
    ctx.font = `11.5px ${PALETTE.FONT_MONO}`;
    ctx.fillStyle = PALETTE.TEXT_DIM;
    ctx.textAlign = "right";
    ctx.fillText(`(${team1 || "Team 1"} − ${team2 || "Team 2"})`, plot.x + plot.w - 10, plot.y + plot.h - 10);
    ctx.restore();
  }

  function downloadCanvas(canvas, filename) {
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = filename || "chart.png";
    link.href = canvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  window.ScoreCharts = {
    extractSeries,
    renderAnaliz,
    renderFark,
    downloadCanvas,
  };
})();

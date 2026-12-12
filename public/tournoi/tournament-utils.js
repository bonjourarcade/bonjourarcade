const TournoiUtils = {
  formatTimer(seconds) {
    if (seconds < 0) seconds = 0;
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (d > 0) return `${d}j ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  },

  getRemainingSeconds(roundStartTime, durationSec) {
    if (!roundStartTime) return 0;
    let start;
    if (roundStartTime.toMillis) start = roundStartTime.toMillis();
    else if (roundStartTime.seconds != null || roundStartTime._seconds != null) {
      const sec = roundStartTime.seconds != null ? roundStartTime.seconds : roundStartTime._seconds;
      const nano = roundStartTime.nanoseconds != null ? roundStartTime.nanoseconds : roundStartTime._nanoseconds;
      start = sec * 1000 + (nano || 0) / 1e6;
    } else start = new Date(roundStartTime).getTime();
    const elapsed = Math.floor((Date.now() - start) / 1000);
    return Math.max(0, durationSec - elapsed);
  },

  async callFunction(name, data) {
    const fn = window.httpsCallable(window.firebaseFunctions, name);
    const result = await fn(data);
    return result.data;
  },

  // Mirrors isJoinable() in the Cloud Functions backend (tournaments/utils.ts) — keep both in sync.
  isJoinable(tournament) {
    if (tournament.status === 'registration') return true;
    if (tournament.status !== 'active') return false;
    if (tournament.type === 'percentage') return true;
    if (tournament.currentRoundIndex !== 0) return false;
    return TournoiUtils.getRemainingSeconds(tournament.roundStartTime, tournament.roundDurationSec) > 0;
  },

  computeRoundCutoff(remainingPlayers, currentRound, totalRounds) {
    if (!totalRounds || currentRound >= totalRounds - 1) return null;
    const roundsLeft = totalRounds - currentRound;
    if (remainingPlayers <= roundsLeft) return remainingPlayers;
    const isPenultimate = currentRound === totalRounds - 2;
    const minFinal = isPenultimate && remainingPlayers > 3 ? 3 : 1;
    return Math.min(remainingPlayers, Math.max(minFinal, Math.ceil(remainingPlayers * (roundsLeft - 1) / roundsLeft)));
  },

  computePercentages(participants, totalRounds) {
    const roundTotals = Array(totalRounds).fill(0);
    participants.forEach(p => {
      for (let r = 0; r < totalRounds; r++) {
        roundTotals[r] += (p.scores?.[r] || 0);
      }
    });

    return participants.map(p => {
      const pctScores = Array(totalRounds).fill(0);
      let totalPct = 0;
      let totalScoreRaw = 0;
      for (let r = 0; r < totalRounds; r++) {
        const score = p.scores?.[r] || 0;
        totalScoreRaw += score;
        const pct = roundTotals[r] > 0 ? (score / roundTotals[r]) * 100 : 0;
        pctScores[r] = pct;
        totalPct += pct;
      }
      return { ...p, pctScores, totalPct, totalScoreRaw, roundTotals };
    });
  },

  // Team standings (teamMode): a team's % for a game is its members' summed score over the game's
  // total, i.e. the sum of its members' percentages. `rows` must already carry pctScores/totalPct
  // (see computePercentages) plus the participant's `team`/`teamKey`.
  computeTeamStandings(rows) {
    const teams = new Map();
    rows.forEach(r => {
      if (!r.teamKey) return;
      const t = teams.get(r.teamKey) || { name: r.team, members: [], totalPct: 0, totalScoreRaw: 0, hasMe: false, pctScores: [], scores: [] };
      t.members.push(r.name);
      t.totalPct += r.totalPct || 0;
      t.totalScoreRaw += r.totalScoreRaw || 0;
      (r.pctScores || []).forEach((v, i) => { t.pctScores[i] = (t.pctScores[i] || 0) + (v || 0); });
      (r.scores || []).forEach((v, i) => { t.scores[i] = (t.scores[i] || 0) + (v || 0); });
      if (r.isMe) t.hasMe = true;
      teams.set(r.teamKey, t);
    });
    return [...teams.values()].sort((a, b) => b.totalPct - a.totalPct);
  },

  // Stable colour per team: derived from the accent-/case-insensitive team name so every view
  // (host, players, results) shows the same colour without storing anything.
  teamKeyOfName(name) {
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  },

  // Punchy, maximally distinct hues (one green only). Colours are handed out by alphabetical order
  // of the teams seen on the page, so teams never share a colour while there are <= 8 of them.
  _teamKeys: [],
  registerTeams(names) {
    const keys = new Set(TournoiUtils._teamKeys);
    (names || []).forEach(n => { const k = TournoiUtils.teamKeyOfName(n); if (k) keys.add(k); });
    TournoiUtils._teamKeys = [...keys].sort();
  },

  teamColor(name) {
    const palette = ['#ff2d2d', '#1e78ff', '#ffd400', '#00c853', '#ff7a00', '#ff2bd6', '#00e5ff', '#9d4dff'];
    const key = TournoiUtils.teamKeyOfName(name);
    let i = TournoiUtils._teamKeys.indexOf(key);
    if (i < 0) { TournoiUtils.registerTeams([name]); i = TournoiUtils._teamKeys.indexOf(key); }
    return palette[i % palette.length];
  },

  // Shared table styles: crosshair hover, column separators, best-score star, and rows tinted with
  // the team colour (forced light text whatever the colour/theme so it stays readable).
  ensureTeamRowStyles() {
    if (typeof document === 'undefined' || document.getElementById('team-row-styles')) return;
    const st = document.createElement('style');
    st.id = 'team-row-styles';
    st.textContent = `
      .combined-table td.score-cell, .combined-table th.round-header, .combined-table td.total-cell, .combined-table th.total-head { border-left: 1px solid rgba(255,255,255,.09); }
      .combined-table td.total-cell, .combined-table th.total-head { border-left: 2px solid rgba(255,255,255,.28); }
      .combined-table tbody tr:hover { filter: brightness(1.18); }
      .combined-table td.col-hl, .combined-table th.col-hl { background-image: linear-gradient(rgba(255,255,255,.08), rgba(255,255,255,.08)); }
      .combined-table .best-star { font-size:.85em; margin-right:3px; text-shadow:none; }
      .combined-table .best-score .num { font-weight: 800; }
      .combined-table tr.team-bg-row td { color:#fff !important; border-bottom-color: rgba(255,255,255,.18); text-shadow: 0 1px 2px rgba(0,0,0,.55); }
      .combined-table tr.team-bg-row .dim, .combined-table tr.team-bg-row .rank-cell, .combined-table tr.team-bg-row .score-cell.zero { color: rgba(255,255,255,.78) !important; }
      .combined-table tr.team-bg-row .total-cell { background: rgba(0,0,0,.3) !important; color:#fff !important; }
      .combined-table tr.team-bg-row a { color:#fff !important; }
      .combined-table tr.team-bg-row.me-row { outline: none !important; }`;
    document.head.appendChild(st);
  },

  // Column highlight on hover (the row part is pure CSS). Document-level delegation, installed once.
  initTableCrosshair() {
    if (typeof document === 'undefined' || TournoiUtils._xhairReady) return;
    TournoiUtils._xhairReady = true;
    const clear = () => document.querySelectorAll('.combined-table .col-hl').forEach(c => c.classList.remove('col-hl'));
    document.addEventListener('mouseover', (e) => {
      const cell = e.target.closest && e.target.closest('.combined-table td, .combined-table th');
      clear();
      if (!cell || cell.cellIndex < 2) return;
      const table = cell.closest('table');
      table.querySelectorAll('tr').forEach(tr => { const c = tr.cells[cell.cellIndex]; if (c) c.classList.add('col-hl'); });
    });
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('.combined-table')) clear(); });
  },

  // Instant custom tooltip for elements carrying data-team-tip (HTML). One shared floating box,
  // document-level delegation so it survives re-renders; click also shows it (touch screens).
  initTeamBarTooltips() {
    if (typeof document === 'undefined' || TournoiUtils._tipReady) return;
    TournoiUtils._tipReady = true;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;z-index:10000;pointer-events:none;display:none;max-width:260px;padding:8px 10px;border-radius:6px;background:#111;color:#fff;border:1px solid rgba(255,255,255,.25);font-size:0.82rem;line-height:1.35;box-shadow:0 4px 14px rgba(0,0,0,.5);';
    document.body.appendChild(box);
    const place = (e) => {
      const pad = 12;
      let x = e.clientX + pad, y = e.clientY + pad;
      const r = box.getBoundingClientRect();
      if (x + r.width > window.innerWidth - 4) x = e.clientX - r.width - pad;
      if (y + r.height > window.innerHeight - 4) y = e.clientY - r.height - pad;
      box.style.left = Math.max(4, x) + 'px';
      box.style.top = Math.max(4, y) + 'px';
    };
    const show = (e) => {
      const el = e.target.closest && e.target.closest('[data-team-tip]');
      if (!el) { box.style.display = 'none'; return; }
      box.innerHTML = el.getAttribute('data-team-tip');
      box.style.display = 'block';
      place(e);
    };
    document.addEventListener('mouseover', show);
    document.addEventListener('mousemove', (e) => { if (box.style.display === 'block') place(e); });
    document.addEventListener('click', show);
    document.addEventListener('scroll', () => { box.style.display = 'none'; }, true);
  },

  // opts.games/opts.gamelist: when given, the bar is split per game (hover a segment to see that
  // game's contribution to the team's total).
  renderTeamStandingsHtml(teams, opts = {}) {
    const { games = null, gamelist = null } = opts;
    TournoiUtils.registerTeams((teams || []).map(t => t.name));
    if (!teams || teams.length === 0) return '<div style="color:var(--muted);font-size:0.9rem;">Aucune équipe pour l\'instant.</div>';
    const esc = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const medals = ['🥇', '🥈', '🥉'];
    const top = teams[0].totalPct || 1;
    const gameTitle = (r) => {
      const id = games ? games[r] : null;
      const g = id && gamelist ? gamelist.find(x => x.id === id) : null;
      return g ? (g.title || id) : 'Jeu ' + (r + 1);
    };
    // One segment per game, widths proportional to the game's share; alternating brightness keeps
    // neighbours distinguishable without adding colours.
    const segments = (t) => {
      const pcts = t.pctScores || [];
      const total = pcts.reduce((n, v) => n + (v || 0), 0);
      const colour = TournoiUtils.teamColor(t.name);
      if (!total) return `<div style="width:100%;background:${colour};"></div>`;
      return pcts.map((v, r) => {
        if (!v) return '';
        const tip = `<strong>${esc(gameTitle(r))}</strong><br>${v.toFixed(1)} %`;
        return `<div data-team-tip="${esc(tip)}" style="flex:${v} 1 0;min-width:0;background:${colour};filter:brightness(${r % 2 ? 0.72 : 1.08});border-right:1px solid rgba(0,0,0,0.35);cursor:help;display:flex;align-items:center;padding:0 5px;box-sizing:border-box;"><span style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:0.68rem;font-weight:600;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.8);">${esc(gameTitle(r))}</span></div>`;
      }).join('');
    };
    TournoiUtils.initTeamBarTooltips();
    return teams.map((t, i) => `
      <div class="team-row${t.hasMe ? ' team-row-me' : ''}" style="margin:8px 0;padding-left:8px;border-left:4px solid ${TournoiUtils.teamColor(t.name)};">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
          <span><strong>${medals[i] || (i + 1) + '.'} ${esc(t.name)}</strong> <span style="color:var(--muted);font-size:0.8rem;">· ${t.members.length} joueur${t.members.length > 1 ? 's' : ''}</span></span>
          <span><strong>${t.totalPct.toFixed(1)}%</strong> <span style="color:var(--muted);font-size:0.8rem;">(${t.totalScoreRaw.toLocaleString()} pts)</span></span>
        </div>
        <div style="display:flex;height:22px;border-radius:4px;background:var(--border);margin-top:4px;overflow:hidden;width:${Math.max(2, (t.totalPct / top) * 100).toFixed(1)}%;">${segments(t)}</div>
        <div style="color:var(--muted);font-size:0.78rem;margin-top:2px;">${t.members.map(esc).join(', ')}</div>
      </div>`).join('');
  },

  getGameUrl(gameId) {
    return `/b/${gameId}`;
  },

  escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  // Renders the combined per-round scoreboard/results table (columns: #, Joueur, R1..Rn, Total %).
  // Used both for the live in-progress round view (pass roundIdx) and the finished-results view
  // (omit roundIdx — every non-eliminated player is treated as having reached the last round).
  //
  // Ranking (opts.rankBy, default 'survival'):
  //  - 'survival': players who went further (higher eliminatedRound, or still active) rank above
  //    those eliminated earlier. Players eliminated in the same round are tied-broken by their
  //    score in that specific round. This matches an 'elimination'-type tournament.
  //  - 'totalPct': ranked purely by cumulative percentage across all rounds, ignoring elimination
  //    status. Use this for 'percentage'-type tournaments, where nobody is ever eliminated and the
  //    accumulated % across rounds is what decides the standings.
  renderCombinedTableHtml(rows, totalRounds, opts = {}) {
    const { roundIdx = null, highlightUid = null, cutoff = 0, bestEntryByRound = {}, rankBy = 'survival', games = null, gamelist = null, tournamentId = null, showTeams = false, showGameNames = false } = opts;
    const referenceRound = roundIdx != null ? roundIdx : totalRounds - 1;
    if (showTeams) TournoiUtils.registerTeams(rows.map(r => r.team));
    TournoiUtils.ensureTeamRowStyles();
    TournoiUtils.initTableCrosshair();
    // Best score per game (ties share the star), only meaningful with at least two players.
    const bestPerRound = [];
    for (let r = 0; r < totalRounds; r++) bestPerRound[r] = rows.length > 1 ? Math.max(0, ...rows.map(x => x.scores?.[r] || 0)) : 0;

    const sorted = [...rows].sort((a, b) => {
      if (rankBy === 'totalPct') return (b.totalPct || 0) - (a.totalPct || 0);
      const aRound = a.eliminated ? (a.eliminatedRound ?? -1) : referenceRound;
      const bRound = b.eliminated ? (b.eliminatedRound ?? -1) : referenceRound;
      if (bRound !== aRound) return bRound - aRound;
      const aScore = bestEntryByRound[aRound]?.[a.uid]?.score ?? a.scores?.[aRound] ?? 0;
      const bScore = bestEntryByRound[bRound]?.[b.uid]?.score ?? b.scores?.[bRound] ?? 0;
      return bScore - aScore;
    });

    let html = '<table class="combined-table"><thead><tr><th>#</th><th>Joueur</th>';
    for (let r = 0; r < totalRounds; r++) {
      const gameId = games ? games[r] : null;
      const game = gameId && gamelist ? gamelist.find(g => g.id === gameId) : null;
      const roundStarted = roundIdx == null || r <= roundIdx;
      if (game && roundStarted) {
        const title = TournoiUtils.escapeHtml(game.title || gameId);
        const cover = game.coverArt ? TournoiUtils.escapeHtml(game.coverArt) : '';
        const url = tournamentId != null
          ? `${TournoiUtils.getGameUrl(gameId)}?t=${tournamentId}&r=${r}`
          : TournoiUtils.getGameUrl(gameId);
        html += `<th class="round-header" data-game-url="${TournoiUtils.escapeHtml(url)}" data-game-title="${title}" data-game-cover="${cover}"${showGameNames ? ' style="max-width:110px;white-space:normal;font-size:0.75rem;line-height:1.15;"' : ''}>${showGameNames ? title : 'R' + (r + 1)}</th>`;
      } else {
        html += `<th>R${r + 1}</th>`;
      }
    }
    html += '<th class="total-head">Total %</th></tr></thead><tbody>';

    const renderRow = (r, i) => {
      const isMe = highlightUid && r.uid === highlightUid;
      const isActive = !r.eliminated;
      const isDanger = roundIdx != null && isActive && cutoff > 0 && i >= cutoff;

      let rowClass = '';
      if (r.eliminated) rowClass = 'eliminated-row';
      else if (isDanger) rowClass = 'danger-row';
      if (isMe) rowClass += ' me-row';

      const nameCell = r.uid
        ? `<a href="/profil/?uid=${r.uid}" style="color:inherit;text-decoration:none;">${r.name}</a>`
        : r.name;

      const teamColour = showTeams && r.team ? TournoiUtils.teamColor(r.team) : null;
      // The logged-in player's row is filled with the team colour; everyone else keeps a coloured edge.
      const filled = !!(teamColour && isMe);
      const colourStyle = !teamColour ? ''
        : filled ? ` style="background:color-mix(in srgb, ${teamColour} 55%, #0d0d18);"`
        : ` style="box-shadow:inset 5px 0 0 ${teamColour};"`;
      if (filled) rowClass += ' team-bg-row';
      html += `<tr class="${rowClass}"${colourStyle}>`;
      html += `<td class="rank-cell">${i + 1}</td>`;
      const teamLabel = teamColour ? `<div style="font-size:0.7rem;${filled ? 'font-weight:500;opacity:.9;' : `color:${teamColour};`}line-height:1.1;">${TournoiUtils.escapeHtml(r.team)}</div>` : '';
      html += `<td class="player-cell">${nameCell}${teamLabel}${isDanger ? ' <span class="at-risk" title="Ce joueur est en danger d&#39;élimination">⚠️</span>' : ''}</td>`;

      for (let rr = 0; rr < totalRounds; rr++) {
        const score = r.scores?.[rr] || 0;
        if (score > 0) {
          let gsAttr = '';
          let addClass = '';
          const roundEntry = bestEntryByRound[rr]?.[r.uid];
          if (roundEntry?.gameScoreId) {
            gsAttr = ` data-game-score-id="${roundEntry.gameScoreId}"`;
            addClass = ' has-proof';
          }
          const pct = r.pctScores ? r.pctScores[rr] : 0;
          const isBest = bestPerRound[rr] > 0 && score === bestPerRound[rr];
          if (isBest) addClass += ' best-score';
          html += `<td class="score-cell${addClass}"${gsAttr}><span class="num">${isBest ? '<span class="best-star" title="Meilleur score du jeu">👑</span>' : ''}${score.toLocaleString()}</span><span class="dim">(${pct.toFixed(1)}%)</span></td>`;
        } else if (roundIdx == null || rr < roundIdx) {
          html += `<td class="score-cell zero"><span class="num">0</span><span class="dim">(0%)</span></td>`;
        } else if (rr === roundIdx) {
          html += `<td class="score-cell zero">—</td>`;
        } else {
          html += `<td class="score-cell future"></td>`;
        }
      }

      html += `<td class="total-cell"><span class="num">${(r.totalPct || 0).toFixed(1)}%</span> <span class="dim">(${(r.totalScoreRaw || 0).toLocaleString()})</span>${r.hasUnverified ? ' <span class="pending-badge" title="En attente de validation">⏳</span>' : ''}</td>`;
      html += '</tr>';
    };

    sorted.forEach((r, i) => renderRow(r, i));

    html += '</tbody></table>';
    return html;
  },

  renderScoreboardHtml(roundScores, participants, currentRoundIndex, cutoffs, totalRounds, tournamentType = 'elimination') {
    const bestEntryMap = {};
    roundScores.forEach(rs => {
      if (!bestEntryMap[rs.userId] || rs.score > bestEntryMap[rs.userId].score) {
        bestEntryMap[rs.userId] = { score: rs.score, gameScoreId: rs.gameScoreId };
      }
    });

    const ranked = Object.entries(participants)
      .map(([uid, p]) => ({
        uid,
        name: p.displayName,
        photoURL: p.photoURL,
        score: bestEntryMap[uid]?.score || 0,
        gameScoreId: bestEntryMap[uid]?.gameScoreId || null,
        eliminated: p.eliminated,
      }))
      .sort((a, b) => b.score - a.score);

    const hasScore = ranked.some(p => p.score > 0);
    if (!hasScore) {
      return '<div style="color:#aaa;text-align:center;padding:20px;">Aucun score pour cette ronde</div>';
    }

    const isLastRound = totalRounds && currentRoundIndex >= totalRounds - 1;
    const active = ranked.filter(p => !p.eliminated);
    const eliminated = ranked.filter(p => p.eliminated);

    const storedCutoff = (cutoffs && typeof cutoffs[currentRoundIndex] === 'number') ? cutoffs[currentRoundIndex] : null;
    const computedCutoff = TournoiUtils.computeRoundCutoff(active.length, currentRoundIndex, totalRounds);
    const cutoff = tournamentType === 'percentage' ? 0 : (computedCutoff !== null ? computedCutoff : storedCutoff);

    let html = '';

    if (cutoff && active.length > cutoff) {
      html += `<div style="color:#aaa;font-size:0.85rem;text-align:center;margin-bottom:8px;">Seuil de qualification : Top ${cutoff} — ⚠️ ${active.length - cutoff} joueur(s) en danger</div>`;
    }

    active.forEach((p, i) => {
      const rank = i + 1;
      let statusClass = 'safe';

      if (isLastRound && rank <= 3) {
        const medalClasses = ['gold', 'silver', 'bronze'];
        statusClass = medalClasses[rank - 1];
      } else if (cutoff && rank > cutoff) {
        statusClass = 'danger';
      }

      const avatar = p.photoURL || '../assets/default-avatar.png';
      const gsAttr = p.gameScoreId ? ` data-game-score-id="${p.gameScoreId}"` : '';
      const medalEmoji = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '';
      html += `<div class="entry ${statusClass}"${gsAttr}>
        <span class="rank">${rank}.</span>
        <img src="${avatar}" class="avatar">
        <span class="name"><a href="/profil/?uid=${p.uid}" style="color:inherit;text-decoration:none;">${p.name}</a></span>
        ${!isLastRound && cutoff && rank > cutoff ? '<span class="entry-label at-risk">⚠️ En danger</span>' : ''}
        ${isLastRound && rank <= 3 ? `<span class="entry-label medal">${medalEmoji}</span>` : ''}
        <span class="score">${p.score.toLocaleString()}</span>
      </div>`;
    });

    if (eliminated.length > 0) {
      html += '<div class="section-title eliminated-title">Éliminés</div>';
      eliminated.forEach((p, i) => {
        const avatar = p.photoURL || '../assets/default-avatar.png';
        const gsAttr = p.gameScoreId ? ` data-game-score-id="${p.gameScoreId}"` : '';
        html += `<div class="entry eliminated"${gsAttr}>
          <span class="rank">${active.length + i + 1}.</span>
          <img src="${avatar}" class="avatar">
          <span class="name"><a href="/profil/?uid=${p.uid}" style="color:inherit;text-decoration:none;">${p.name}</a></span>
          <span class="score">${p.score.toLocaleString()}</span>
        </div>`;
      });
    }
    return html;
  },

  _gameScoreCache: {},

  async enrichScoreboardEntries(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const cellMap = {};
    container.querySelectorAll('[data-game-score-id]').forEach(el => {
      const id = el.dataset.gameScoreId;
      if (id) cellMap[id] = el;
    });

    const ids = Object.keys(cellMap);
    if (ids.length === 0) return;

    const db = window.firebaseDb;
    const { doc, getDoc } = window.Firestore;
    const cache = TournoiUtils._gameScoreCache;

    const applyToCell = (id, data) => {
      const cell = cellMap[id];
      if (!cell || !data) return;

      // Set comment as tooltip on the cell
      if (data.comment) {
        cell.title = data.comment;
        cell.classList.add('has-comment');
      }

      // Make cell clickable for screenshot
      if (data.screenshotUrl) {
        cell.style.cursor = 'pointer';
        cell.classList.add('has-screenshot');
        cell.addEventListener('click', (e) => {
          e.stopPropagation();
          TournoiUtils.openScreenshotModal(data.screenshotUrl);
        });
      }
    };

    const idsToFetch = ids.filter(id => !(id in cache));

    await Promise.all(idsToFetch.map(async id => {
      try {
        const snap = await getDoc(doc(db, 'game-scores', id));
        cache[id] = snap.exists() ? snap.data() : null;
      } catch (e) {
        cache[id] = null;
      }
    }));

    ids.forEach(id => applyToCell(id, cache[id]));
  },

  // Hover/tap popover for round-header cells (shows the round's game cover + title,
  // clickable to launch the game). Rendered as a single floating element appended to
  // <body> instead of living inside the table, so it can never affect the table's
  // layout/sizing (an absolutely-positioned element inside a <th> can otherwise make
  // the whole table resize on hover in some browsers' auto table-layout algorithm).
  _roundHeaderPopover: null,
  _roundHeaderHideTimer: null,

  _ensureRoundHeaderPopover() {
    if (TournoiUtils._roundHeaderPopover) return TournoiUtils._roundHeaderPopover;
    const pop = document.createElement('a');
    pop.className = 'round-header-popover';
    pop.target = '_blank';
    pop.rel = 'noopener';
    pop.innerHTML = '<img alt="" loading="lazy"><span></span>';
    pop.addEventListener('mouseenter', () => clearTimeout(TournoiUtils._roundHeaderHideTimer));
    pop.addEventListener('mouseleave', () => TournoiUtils._hideRoundHeaderPopover());
    document.body.appendChild(pop);
    window.addEventListener('scroll', () => TournoiUtils._hideRoundHeaderPopover(true), true);
    window.addEventListener('resize', () => TournoiUtils._hideRoundHeaderPopover(true));
    TournoiUtils._roundHeaderPopover = pop;
    return pop;
  },

  _hideRoundHeaderPopover(immediate = false) {
    clearTimeout(TournoiUtils._roundHeaderHideTimer);
    const pop = TournoiUtils._roundHeaderPopover;
    if (!pop) return;
    if (immediate) { pop.classList.remove('is-visible'); return; }
    TournoiUtils._roundHeaderHideTimer = setTimeout(() => pop.classList.remove('is-visible'), 150);
  },

  // Call once after injecting combined-table HTML (built with opts.games/opts.gamelist)
  // into `containerId`, to make the round headers' cover-art popover interactive.
  initRoundHeaderTooltips(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const pop = TournoiUtils._ensureRoundHeaderPopover();

    container.querySelectorAll('th.round-header[data-game-url]').forEach(th => {
      const show = () => {
        clearTimeout(TournoiUtils._roundHeaderHideTimer);
        pop.href = th.dataset.gameUrl;
        const img = pop.querySelector('img');
        const label = pop.querySelector('span');
        if (th.dataset.gameCover) { img.src = th.dataset.gameCover; img.style.display = 'block'; }
        else { img.removeAttribute('src'); img.style.display = 'none'; }
        label.textContent = th.dataset.gameTitle || '';

        pop.classList.add('is-visible');
        const rect = th.getBoundingClientRect();
        const popRect = pop.getBoundingClientRect();
        const half = popRect.width / 2;
        const left = Math.max(half + 8, Math.min(rect.left + rect.width / 2, window.innerWidth - half - 8));
        pop.style.left = `${left}px`;
        pop.style.top = `${rect.bottom + 6}px`;
      };
      th.addEventListener('mouseenter', show);
      th.addEventListener('mouseleave', () => TournoiUtils._hideRoundHeaderPopover());
      th.addEventListener('click', show);
    });
  },

  openScreenshotModal(url) {
    const modal = document.getElementById('screenshot-modal');
    if (!modal) return;
    const img = document.getElementById('screenshot-modal-img') || modal.querySelector('img');
    if (!img) return;
    modal.classList.add('is-loading');
    modal.style.display = 'flex';
    const done = () => { modal.classList.remove('is-loading'); };
    img.onload = done;
    img.onerror = done;
    img.src = url;
    modal.onclick = () => {
      modal.style.display = 'none';
      modal.classList.remove('is-loading');
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };
  },
};

window.TournoiUtils = TournoiUtils;

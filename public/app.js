'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const INITIAL = [
  { row: 5, col: 6, color: 1 }, { row: 6, col: 5, color: 1 },
  { row: 5, col: 5, color: 2 }, { row: 6, col: 6, color: 2 }
];
const COLOR_NAME = { 1: '黑方', 2: '白方' };
const REASONS = {
  five_in_a_row: '五连获胜', draw: '满盘和棋', resigned: '一方认输', imported: '导入对局',
  server_restarted: '服务重启，可创建分支续弈', timeout: '超时应判负', illegal_move: '非法落子'
};

const state = {
  view: 'arena', algorithms: [], history: [], game: null, cursor: 0, insightTab: 'moves',
  setupMode: 'human', setupHumanColor: 1,
  setupAlgo: { 1: 'builtin-dssbrain', 2: 'builtin-dssbrain' },
  branchMode: 'human', branchHumanColor: 1, branchCursor: 0,
  branchAlgo: { 1: 'builtin-dssbrain', 2: 'builtin-dssbrain' },
  busy: false, auto: false, replayPlaying: false, uploadSlot: null, pendingUpload: null, logFilename: 'pasted-log.txt',
  autoTimer: null, replayTimer: null, hover: null, boardSize: 0,
  tournaments: [], tournament: null, tournamentTimer: null, tournamentFocus: null,
  learnLesson: (typeof LESSONS !== 'undefined' && LESSONS[0]) ? LESSONS[0].id : 'basics', learnFilter: '',
  tournamentDraft: { name: '', gamesPerPair: 2, parallelism: 1, selected: [] }, reopenTournamentAfterCompile: false
};

const canvas = $('#gomoku-board');
const ctx = canvas.getContext('2d');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function stone(color, className = '') {
  return `<i class="stone-dot ${color === 1 ? 'black' : 'white'} ${className}"></i>`;
}

function algoName(id) {
  return state.algorithms.find(item => item.id === id)?.name || id || '未指定算法';
}

function playerName(game, color) {
  return color === 1 ? game?.black?.name || '黑方' : game?.white?.name || '白方';
}

function currentColor(game = state.game) {
  return game ? game.moves.length % 2 + 1 : 1;
}

function currentPlayer(game = state.game, color = currentColor(game)) {
  return color === 1 ? game?.black : game?.white;
}

function isLatest() {
  return !state.game || state.cursor === state.game.moves.length;
}

function isImportedGame(game = state.game) {
  return Boolean(game?.events?.some(event => event.type === 'imported'));
}

function canPlayLive(game = state.game) {
  return Boolean(game && !isImportedGame(game));
}

function formatMs(value) {
  const ms = Number(value || 0);
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} s`;
}

function formatDuration(value) {
  const total = Math.max(0, Math.round(Number(value || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours) return `${hours} 小时 ${minutes} 分`;
  if (minutes) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

function tournamentEtaText(tournament) {
  const timing = tournament.timing;
  if (!timing) return '';
  if (!timing.remainingGames) return '全部结束';
  if (tournament.status === 'paused') {
    return timing.etaMs == null ? `已暂停 · 剩余 ${timing.remainingGames} 局` : `已暂停 · 预计还需 ${formatDuration(timing.etaMs)}`;
  }
  if (timing.etaMs == null) return '预计剩余：计算中';
  return `预计剩余 ${formatDuration(timing.etaMs)}`;
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  return bytes > 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function formatDate(value, withTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {})
  }).format(date).replaceAll('/', '-');
}

function toast(message, type = 'info', duration = 3600) {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.textContent = message;
  $('#toast-stack').append(node);
  setTimeout(() => node.remove(), duration);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error?.message || `请求失败 (${response.status})`);
    error.code = data.error?.code;
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function setBusy(value) {
  state.busy = value;
  renderBoardMeta();
  renderPlayback();
  renderPlayers();
  renderSetup();
}

const VIEWS = ['arena', 'algorithms', 'tournaments', 'history', 'rules', 'learn'];

function switchView(view) {
  state.view = view;
  $$('.app-view').forEach(node => node.classList.toggle('active', node.id === `view-${view}`));
  $$('.nav-tab').forEach(node => node.classList.toggle('active', node.dataset.view === view));
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  if (view === 'history') loadHistory();
  if (view === 'algorithms') renderAlgorithms();
  if (view === 'tournaments') openTournamentView();
  else stopTournamentPolling();
  if (view === 'learn') renderLearnView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function algorithmOptions(selected) {
  if (!state.algorithms.length) return '<option value="">正在准备内置算法…</option>';
  return state.algorithms.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(item.name)}${item.builtIn ? ' · 内置' : ''}</option>`).join('');
}

function modeSwitch(context, selected) {
  return `<div class="mode-switch" data-mode-context="${context}">
    <button class="mode-option ${selected === 'human' ? 'active' : ''}" data-mode="human" data-context="${context}">人机对局</button>
    <button class="mode-option ${selected === 'ai' ? 'active' : ''}" data-mode="ai" data-context="${context}">算法对局</button>
    <button class="mode-option ${selected === 'local' ? 'active' : ''}" data-mode="local" data-context="${context}">双人对局</button>
  </div>`;
}

const MODE_LABEL = { human: '人机对局', ai: '算法对局', local: '双人对局' };

function playerConfig(color, mode, humanColor, algo, context) {
  const isHuman = mode === 'local' || (mode === 'human' && humanColor === color);
  return `<div class="player-config">
    <div class="player-config-title">
      <span class="player-color">${stone(color)}${COLOR_NAME[color]}</span>
      <span class="player-type-tag">${isHuman ? (mode === 'local' ? 'LOCAL HUMAN' : 'HUMAN') : 'C++ ALGORITHM'}</span>
    </div>
    ${isHuman ? `<div class="form-label"><strong>${mode === 'local' ? `本地玩家 · ${COLOR_NAME[color]}` : '本地人类玩家'}</strong><span>点击棋盘落子</span></div>` : `
      <select class="select" data-algo-select="${color}" data-context="${context}" aria-label="${COLOR_NAME[color]}算法">${algorithmOptions(algo)}</select>
      <button class="upload-inline" data-upload-slot="${context}-${color}">${icon('upload')}导入 ${COLOR_NAME[color]} C++ 文件</button>`}
  </div>`;
}

function renderSetup() {
  const humanSelector = state.setupMode === 'human' ? `<div class="form-section">
    <label class="form-label" for="human-color"><strong>我的执子</strong><span>黑方先行</span></label>
    <select id="human-color" class="select">
      <option value="1" ${state.setupHumanColor === 1 ? 'selected' : ''}>执黑 · 我先落子</option>
      <option value="2" ${state.setupHumanColor === 2 ? 'selected' : ''}>执白 · 算法先落子</option>
    </select>
  </div>` : state.setupMode === 'local' ? `<div class="form-section local-hint">
    <label class="form-label"><strong>两位玩家 · 同一设备</strong><span>黑方先行</span></label>
    <p>双方轮流点击棋盘落子，无需导入算法；每一步都会记录耗时并自动保存。</p>
  </div>` : '';
  const activeHumanGame = state.game?.status === 'playing' && [state.game.black, state.game.white].some(p => p.type === 'human');
  const startLabel = state.setupMode === 'local' ? '开始双人对局' : state.setupMode === 'human' ? '开始人机对局' : '开始算法对局';
  const needsAlgorithm = state.setupMode !== 'local';
  $('#setup-content').innerHTML = `
    ${modeSwitch('setup', state.setupMode)}
    ${humanSelector}
    ${playerConfig(1, state.setupMode, state.setupHumanColor, state.setupAlgo[1], 'setup')}
    ${playerConfig(2, state.setupMode, state.setupHumanColor, state.setupAlgo[2], 'setup')}
    <div class="setup-actions">
      <button id="start-game" class="button button-primary button-full" ${state.busy || (needsAlgorithm && !state.algorithms.length) ? 'disabled' : ''}>${icon('play')}${startLabel}</button>
      ${state.setupMode === 'ai' ? `<button id="swap-algorithms" class="button button-ghost button-small button-full mirror-button">${icon('swap')}交换双方算法版本</button>` : ''}
      ${activeHumanGame ? `<button id="resign-game" class="button button-ghost button-small button-full">${state.setupMode === 'local' || state.game?.mode === 'local' ? '当前行棋方认输' : '当前人类方认输'}</button>` : ''}
    </div>
    <p class="setup-footnote">C++17 · 自动判胜 · 全程保存</p>`;
}

function renderBoardMeta() {
  const game = state.game;
  $('#export-game').disabled = !game;
  $('#open-branch').disabled = !game || !game.moves;
  $('#branch-current').disabled = !game;
  $('#board-overlay').classList.toggle('hidden', Boolean(game));
  $('#board-card').classList.toggle('empty-board', !game);
  if (!game) {
    $('#game-title').textContent = '自由对局';
    $('#game-subtitle').textContent = '选择模式与算法，开始一场可复盘的实验';
    $('#game-status-badge').className = 'status-badge waiting';
    $('#game-status-badge').textContent = '等待开始';
    return;
  }
  $('#game-title').textContent = game.title || '未命名对局';
  $('#game-title').title = game.title || '';
  const badge = $('#game-status-badge');
  let statusText = '';
  if (game.status === 'playing') {
    const color = currentColor(game);
    const player = currentPlayer(game, color);
    statusText = state.busy ? `${COLOR_NAME[color]}计算中` : isLatest() ? `轮到${COLOR_NAME[color]}` : '复盘查看中';
    badge.className = 'status-badge live';
  } else if (game.status === 'finished') {
    statusText = game.winner ? `${COLOR_NAME[game.winner]}胜` : '和棋';
    badge.className = 'status-badge finished';
  } else {
    statusText = '对局中断';
    badge.className = 'status-badge error';
  }
  badge.textContent = statusText;
  const detail = isImportedGame(game)
    ? `导入复盘 · 共 ${game.moves.length} 手 · 选择一手后点击“残局续弈”`
    : game.status === 'finished'
      ? `${REASONS[game.resultReason] || game.resultReason || '对局结束'} · 共 ${game.moves.length} 手`
      : game.status === 'error'
        ? game.error?.message || '可从历史局面创建分支'
        : `${MODE_LABEL[game.mode] || '对局'} · 第 ${game.moves.length + 1} 手 · ${currentPlayer()?.type === 'human' ? (game.mode === 'local' ? `等待${COLOR_NAME[currentColor(game)]}落子` : '等待人类落子') : '等待算法落子'}`;
  $('#game-subtitle').textContent = detail;
  $('#game-subtitle').title = detail;
}

function renderPlayers() {
  const game = state.game;
  for (const color of [1, 2]) {
    const target = color === 1 ? $('#black-player-strip') : $('#white-player-strip');
    const player = color === 1 ? game?.black : game?.white;
    const stats = game?.stats?.[color === 1 ? 'black' : 'white'];
    const active = game?.status === 'playing' && currentColor(game) === color && isLatest();
    target.innerHTML = `<div class="player-main">${stone(color)}<span class="player-name">${escapeHtml(player?.name || (color === 1 ? '黑方' : '白方'))}</span><span class="player-meta">${player ? (player.type === 'human' ? '人类' : 'C++') : '等待加入'}</span></div>
      ${active ? `<span class="thinking">${state.busy ? '正在计算' : player?.type === 'human' ? '等待落子' : '准备落子'}</span>` : `<span class="player-meta">${stats ? `${stats.moves} 手 · ${formatMs(stats.totalMs)}` : '0 手'}</span>`}`;
  }
}

function renderPlayback() {
  const game = state.game;
  const count = game?.moves.length || 0;
  const hasGame = Boolean(game);
  $('#replay-first').disabled = !hasGame || state.cursor === 0;
  $('#replay-prev').disabled = !hasGame || state.cursor === 0;
  $('#replay-next').disabled = !hasGame || state.cursor === count;
  $('#replay-last').disabled = !hasGame || state.cursor === count;
  $('#replay-play').disabled = !hasGame || count === 0;
  $('#replay-play').innerHTML = icon(state.replayPlaying ? 'pause' : 'play');
  $('#replay-play').title = state.replayPlaying ? '暂停复盘' : '自动复盘';
  const timeline = $('#timeline');
  timeline.disabled = !hasGame;
  timeline.max = count;
  timeline.value = state.cursor;
  $('#timeline-label').textContent = `${state.cursor} / ${count} 手`;
  $('#branch-hint').classList.toggle('hidden', !hasGame || isLatest());
  const canTurn = hasGame && canPlayLive(game) && game.status === 'playing' && currentPlayer()?.type === 'algorithm' && !state.busy;
  $('#step-ai').disabled = !canTurn;
  $('#auto-ai').disabled = !canTurn && !state.auto;
  $('#auto-ai').innerHTML = icon(state.auto ? 'pause' : 'play') + (state.auto ? '暂停对局' : '连续对局');
  canvas.classList.toggle('can-play', Boolean(hasGame && canPlayLive(game) && game.status === 'playing' && isLatest() && currentPlayer()?.type === 'human' && !state.busy));
}

function renderInsight() {
  const game = state.game;
  const moves = game?.moves || [];
  $('#move-counter').textContent = `${state.cursor} 手`;
  if (!game) {
    $('#move-insight').className = 'move-insight empty-state-compact';
    $('#move-insight').innerHTML = `<span class="mini-board-icon">${icon('more')}</span><p>落子后，这里会展示坐标、来源与耗时。</p>`;
  } else if (state.cursor === 0) {
    $('#move-insight').className = 'move-insight';
    $('#move-insight').innerHTML = `<div class="initial-card"><strong>作业指定 · 初始四子</strong><p>黑 (5,6)、(6,5)<br>白 (5,5)、(6,6)<br>接下来由黑方落第 1 手。</p></div>`;
  } else {
    const move = moves[state.cursor - 1];
    $('#move-insight').className = 'move-insight';
    $('#move-insight').innerHTML = `<div class="current-move-card">
      <div class="move-place">${stone(move.color)}<div><strong>(${move.row}, ${move.col})</strong><small>第 ${state.cursor} 手 · ${move.source === 'human' ? '人类落子' : move.source === 'algorithm' ? '算法落子' : '日志导入'}</small></div></div>
      <div class="move-time"><strong>${formatMs(move.elapsedMs)}</strong><small>单手耗时</small></div>
    </div>`;
  }
  const stats = game?.stats;
  $('#side-stats').innerHTML = [1, 2].map(color => {
    const side = stats?.[color === 1 ? 'black' : 'white'] || { totalMs: 0, maxElapsedMs: 0, moves: 0 };
    return `<div class="side-stat"><div class="side-stat-title">${stone(color)}${COLOR_NAME[color]}</div><strong>${formatMs(side.totalMs)}</strong><small>最长 ${formatMs(side.maxElapsedMs)} · ${side.moves} 手</small><div class="time-budget"><i style="width:${Math.min(100, side.totalMs / 900)}%"></i></div></div>`;
  }).join('');
  $$('.insight-tab').forEach(button => button.classList.toggle('active', button.dataset.insightTab === state.insightTab));
  $('#move-list-caption').textContent = state.insightTab === 'moves' ? '坐标 / 耗时' : '时间 / 详情';
  if (state.insightTab === 'moves') {
    $('#move-list').innerHTML = moves.length ? moves.map((move, index) => `<div class="move-row ${state.cursor === index + 1 ? 'active' : ''}" data-move-index="${index + 1}">
      <span class="move-number">${index + 1}</span><span class="move-coordinate">${stone(move.color)}(${move.row}, ${move.col})</span><span class="move-elapsed">${move.source === 'import' ? '导入' : formatMs(move.elapsedMs)}</span><button class="move-branch" data-branch-index="${index + 1}" title="从这一手创建分支">${icon('branch')}</button>
    </div>`).join('') : '<div class="list-empty">暂无动态着法</div>';
  } else {
    const labels = { created: '创建对局', branched: '创建分支', imported: '导入日志', algorithmDebug: '算法 DEBUG', finished: '对局结束', error: '异常', resigned: '认输' };
    const events = (game?.events || []).filter(event => event.type !== 'move').slice().reverse();
    $('#move-list').innerHTML = events.length ? events.map(event => `<div class="event-row"><span class="event-dot ${event.type === 'algorithmDebug' ? 'debug' : ''}"></span><div><strong>${escapeHtml(labels[event.type] || event.type)}${event.color ? ` · ${COLOR_NAME[event.color]}` : ''}</strong><p>${escapeHtml(event.message || (event.type === 'branched' ? `从第 ${event.branchFrom} 手创建` : event.filename || '已记录到对局日志'))}</p></div><time>${formatDate(event.at)}</time></div>`).join('') : '<div class="list-empty">暂无事件或 DEBUG 输出</div>';
  }
  renderBoardMeta();
  renderPlayback();
  renderPlayers();
}

function renderAll() {
  renderSetup();
  renderInsight();
  drawBoard();
}

function setGame(game, cursor = game.moves.length) {
  stopAuto();
  stopReplay();
  state.game = game;
  state.cursor = Math.max(0, Math.min(cursor, game.moves.length));
  state.hover = null;
  if (['human', 'ai', 'local'].includes(game.mode)) state.setupMode = game.mode;
  renderAll();
}

function visibleStones() {
  const stones = INITIAL.map(item => ({ ...item, initial: true }));
  if (state.game) stones.push(...state.game.moves.slice(0, state.cursor).map((move, index) => ({ ...move, number: index + 1 })));
  return stones;
}

function boardFromVisible() {
  const board = Array.from({ length: 12 }, () => Array(12).fill(0));
  for (const move of visibleStones()) board[move.row][move.col] = move.color;
  return board;
}

function winningSegment(board, move) {
  if (!move) return null;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [{ row: move.row, col: move.col }];
    for (const sign of [-1, 1]) {
      let row = move.row + dr * sign, col = move.col + dc * sign;
      while (row >= 0 && row < 12 && col >= 0 && col < 12 && board[row][col] === move.color) {
        cells.push({ row, col }); row += dr * sign; col += dc * sign;
      }
    }
    if (cells.length >= 5) return cells;
  }
  return null;
}

function drawBoard() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  const dpr = window.devicePixelRatio || 1;
  const size = Math.round(rect.width);
  if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
    canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
  }
  state.boardSize = size;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const background = ctx.createLinearGradient(0, 0, size, size);
  background.addColorStop(0, '#eee9d9'); background.addColorStop(1, '#e4deca');
  ctx.fillStyle = background; ctx.fillRect(0, 0, size, size);
  const pad = size * .063;
  const cell = (size - pad * 2) / 11;
  const point = (row, col) => ({ x: pad + col * cell, y: pad + row * cell });
  ctx.strokeStyle = '#989682'; ctx.lineWidth = Math.max(.55, size / 900);
  ctx.beginPath();
  for (let index = 0; index < 12; index++) {
    const a = point(index, 0), b = point(index, 11), c = point(0, index), d = point(11, index);
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y);
  }
  ctx.stroke();
  ctx.fillStyle = '#777c70'; ctx.font = `${Math.max(8, size * .014)}px ${getComputedStyle(document.body).fontFamily}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let index = 0; index < 12; index++) {
    const top = point(0, index), left = point(index, 0);
    ctx.fillText(String(index), top.x, pad * .38);
    ctx.fillText(String(index), pad * .34, left.y);
    ctx.fillText(String(index), top.x, size - pad * .35);
    ctx.fillText(String(index), size - pad * .34, left.y);
  }
  ctx.fillStyle = '#8c8b78';
  for (const [row, col] of [[2, 2], [2, 9], [9, 2], [9, 9]]) {
    const p = point(row, col); ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.6, size * .003), 0, Math.PI * 2); ctx.fill();
  }
  const stones = visibleStones();
  const board = boardFromVisible();
  const last = stones.at(-1);
  const winning = state.game?.status === 'finished' && state.game.winner && isLatest() ? winningSegment(board, last) : null;
  const winKeys = new Set((winning || []).map(p => `${p.row},${p.col}`));
  for (const move of stones) {
    const p = point(move.row, move.col), radius = cell * .405;
    ctx.save();
    ctx.shadowColor = 'rgba(34, 41, 30, .25)'; ctx.shadowBlur = radius * .28; ctx.shadowOffsetY = radius * .13;
    const gradient = ctx.createRadialGradient(p.x - radius * .35, p.y - radius * .42, radius * .08, p.x, p.y, radius);
    if (move.color === 1) {
      gradient.addColorStop(0, '#59645e'); gradient.addColorStop(.45, '#303c36'); gradient.addColorStop(1, '#13221b');
    } else {
      gradient.addColorStop(0, '#ffffff'); gradient.addColorStop(.6, '#f6f4e9'); gradient.addColorStop(1, '#d5d4c8');
    }
    ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    if (move.initial) {
      ctx.strokeStyle = move.color === 1 ? 'rgba(215,196,146,.55)' : 'rgba(107,107,91,.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, radius * .72, 0, Math.PI * 2); ctx.stroke();
    }
    if (move.number && radius >= 10) {
      ctx.fillStyle = move.color === 1 ? '#d8d9cb' : '#68736b'; ctx.font = `${Math.max(8, radius * .67)}px Georgia`;
      ctx.fillText(String(move.number), p.x, p.y + .5);
    }
    if (move === last && !move.initial) {
      ctx.fillStyle = move.color === 1 ? '#d4b977' : '#9b7c3f'; ctx.beginPath(); ctx.arc(p.x, p.y + radius * .72, Math.max(1.4, radius * .09), 0, Math.PI * 2); ctx.fill();
    }
    if (winKeys.has(`${move.row},${move.col}`)) {
      ctx.strokeStyle = '#c09b4c'; ctx.lineWidth = Math.max(1.5, size * .0025); ctx.beginPath(); ctx.arc(p.x, p.y, radius * 1.09, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
  if (winning?.length) {
    const a = point(winning[0].row, winning[0].col), b = point(winning.at(-1).row, winning.at(-1).col);
    ctx.strokeStyle = 'rgba(174, 139, 67, .75)'; ctx.lineWidth = Math.max(1, size * .002); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  if (state.hover && canPlayLive() && state.game?.status === 'playing' && isLatest() && currentPlayer()?.type === 'human' && !state.busy && !board[state.hover.row][state.hover.col]) {
    const p = point(state.hover.row, state.hover.col);
    ctx.globalAlpha = .38; ctx.fillStyle = currentColor() === 1 ? '#183e33' : '#fffef5'; ctx.beginPath(); ctx.arc(p.x, p.y, cell * .38, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  }
}

function eventToCell(event) {
  const rect = canvas.getBoundingClientRect();
  const size = rect.width, pad = size * .063, cell = (size - pad * 2) / 11;
  const col = Math.round((event.clientX - rect.left - pad) / cell);
  const row = Math.round((event.clientY - rect.top - pad) / cell);
  if (row < 0 || row > 11 || col < 0 || col > 11) return null;
  const x = pad + col * cell, y = pad + row * cell;
  if (Math.hypot(event.clientX - rect.left - x, event.clientY - rect.top - y) > cell * .48) return null;
  return { row, col };
}

async function startNewGame() {
  if (state.busy) return;
  setBusy(true);
  try {
    const isLocal = state.setupMode === 'local';
    const body = {
      mode: state.setupMode,
      title: isLocal ? '本地双人对局' : state.setupMode === 'human' ? '人机算法实验' : `${algoName(state.setupAlgo[1])} vs ${algoName(state.setupAlgo[2])}`,
      black: isLocal || (state.setupMode === 'human' && state.setupHumanColor === 1)
        ? { type: 'human', name: isLocal ? '黑方玩家' : '人类玩家' }
        : { type: 'algorithm', algorithmId: state.setupAlgo[1] },
      white: isLocal || (state.setupMode === 'human' && state.setupHumanColor === 2)
        ? { type: 'human', name: isLocal ? '白方玩家' : '人类玩家' }
        : { type: 'algorithm', algorithmId: state.setupAlgo[2] }
    };
    const { game } = await api('/api/games', { method: 'POST', body: JSON.stringify(body) });
    setGame(game, 0);
    toast(isLocal ? '双人对局已创建，黑方先行。' : '对局已创建，默认四子开局已载入。');
    if (state.setupMode === 'ai') {
      state.auto = true; renderPlayback(); scheduleAuto(350);
    } else if (currentPlayer()?.type === 'algorithm') {
      state.autoTimer = setTimeout(runAiTurn, 350);
    }
    loadHistory(false);
  } catch (error) {
    toast(error.message, 'error', 6000);
  } finally { setBusy(false); }
}

async function humanMove(row, col) {
  if (!state.game || !canPlayLive() || state.busy || state.game.status !== 'playing' || !isLatest() || currentPlayer()?.type !== 'human') return;
  setBusy(true);
  try {
    const { game } = await api(`/api/games/${state.game.id}/human`, { method: 'POST', body: JSON.stringify({ row, col }) });
    setGame(game);
    if (game.status === 'playing' && currentPlayer()?.type === 'algorithm') state.autoTimer = setTimeout(runAiTurn, 300);
    else onGameEnded(game);
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(false); }
}

async function runAiTurn() {
  clearTimeout(state.autoTimer);
  if (!state.game || state.busy || state.game.status !== 'playing' || currentPlayer()?.type !== 'algorithm') return;
  if (!isLatest()) { state.cursor = state.game.moves.length; renderInsight(); drawBoard(); }
  setBusy(true);
  try {
    const { game } = await api(`/api/games/${state.game.id}/turn`, { method: 'POST', body: '{}' });
    const wasAuto = state.auto;
    setGame(game);
    state.auto = wasAuto;
    if (game.status === 'playing' && state.auto) scheduleAuto();
    else onGameEnded(game);
  } catch (error) {
    state.auto = false;
    toast(error.message, 'error', 6000);
    try { const { game } = await api(`/api/games/${state.game.id}`); setGame(game); } catch {}
  } finally { setBusy(false); renderPlayback(); }
}

function scheduleAuto(delay = 450) {
  clearTimeout(state.autoTimer);
  if (!state.auto) return;
  state.autoTimer = setTimeout(runAiTurn, delay);
}

function stopAuto() {
  state.auto = false;
  clearTimeout(state.autoTimer);
  state.autoTimer = null;
}

function onGameEnded(game) {
  if (game.status !== 'playing') {
    stopAuto();
    if (game.status === 'finished') toast(game.winner ? `${COLOR_NAME[game.winner]}获胜，对局已保存。` : '对局结束，记录已保存。');
    loadHistory(false);
  }
}

function stopReplay() {
  state.replayPlaying = false;
  clearTimeout(state.replayTimer);
  state.replayTimer = null;
}

function toggleReplay() {
  if (!state.game) return;
  if (state.replayPlaying) { stopReplay(); renderPlayback(); return; }
  stopAuto();
  if (state.cursor >= state.game.moves.length) state.cursor = 0;
  state.replayPlaying = true;
  renderInsight(); drawBoard();
  const tick = () => {
    if (!state.replayPlaying || !state.game) return;
    if (state.cursor >= state.game.moves.length) { stopReplay(); renderPlayback(); return; }
    state.cursor++;
    renderInsight(); drawBoard();
    state.replayTimer = setTimeout(tick, 650);
  };
  state.replayTimer = setTimeout(tick, 300);
}

function setCursor(cursor) {
  if (!state.game) return;
  stopAuto(); stopReplay();
  state.cursor = Math.max(0, Math.min(Number(cursor), state.game.moves.length));
  state.hover = null;
  renderInsight(); drawBoard();
}

function openModal(id) {
  $('#modal-backdrop').classList.remove('hidden');
  $('#modal-backdrop').setAttribute('aria-hidden', 'false');
  $$('.modal').forEach(node => node.classList.toggle('hidden', node.id !== id));
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  $('#modal-backdrop').classList.add('hidden');
  $('#modal-backdrop').setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

function openBranch(cursor = state.cursor) {
  if (!state.game) return;
  stopAuto(); stopReplay();
  state.branchCursor = Math.max(0, Math.min(cursor, state.game.moves.length));
  state.branchMode = ['ai', 'local'].includes(state.game.mode) ? state.game.mode : 'human';
  state.branchHumanColor = state.game.black.type === 'human' ? 1 : state.game.white.type === 'human' ? 2 : 1;
  state.branchAlgo = {
    1: state.game.black.algorithmId || state.setupAlgo[1] || 'builtin-dssbrain',
    2: state.game.white.algorithmId || state.setupAlgo[2] || 'builtin-dssbrain'
  };
  renderBranch();
  openModal('branch-modal');
}

function renderBranch() {
  const game = state.game;
  if (!game) return;
  const move = state.branchCursor ? game.moves[state.branchCursor - 1] : null;
  $('#branch-position').innerHTML = `<div><strong>${escapeHtml(game.title)}</strong><small>父局 ${escapeHtml(game.id.slice(0, 12))} · 原记录完整保留</small></div><span>${state.branchCursor} / ${game.moves.length} 手</span>`;
  $('#branch-cursor').max = game.moves.length;
  $('#branch-cursor').value = state.branchCursor;
  $('#branch-cursor-label').textContent = move ? `第 ${state.branchCursor} 手 (${move.row},${move.col})` : '初始四子';
  $('#branch-setup').innerHTML = `${modeSwitch('branch', state.branchMode)}
    ${state.branchMode === 'human' ? `<div class="form-section"><label class="form-label"><strong>人类执子</strong></label><select id="branch-human-color" class="select"><option value="1" ${state.branchHumanColor === 1 ? 'selected' : ''}>人类执黑</option><option value="2" ${state.branchHumanColor === 2 ? 'selected' : ''}>人类执白</option></select></div>` : state.branchMode === 'local' ? `<p class="setup-footnote">两位玩家本地轮流落子，从第 ${state.branchCursor} 手继续。</p>` : ''}
    <div class="branch-player-grid">${playerConfig(1, state.branchMode, state.branchHumanColor, state.branchAlgo[1], 'branch')}${playerConfig(2, state.branchMode, state.branchHumanColor, state.branchAlgo[2], 'branch')}</div>
    <p class="setup-footnote">${state.branchMode === 'local' ? '分支对局与原对局独立保存，可随时复盘。' : '将逐手校验 C++ 内部棋盘；无法复现时不会继续。'}</p>`;
}

async function confirmBranch() {
  if (!state.game || state.busy) return;
  const button = $('#confirm-branch');
  button.disabled = true; button.innerHTML = '<span class="loading-spinner"></span>正在同步棋盘';
  try {
    const isLocal = state.branchMode === 'local';
    const body = {
      cursor: state.branchCursor, mode: state.branchMode,
      title: `${state.game.title} · 第${state.branchCursor}手分支`,
      black: isLocal || (state.branchMode === 'human' && state.branchHumanColor === 1)
        ? { type: 'human', name: isLocal ? '黑方玩家' : '人类玩家' }
        : { type: 'algorithm', algorithmId: state.branchAlgo[1] },
      white: isLocal || (state.branchMode === 'human' && state.branchHumanColor === 2)
        ? { type: 'human', name: isLocal ? '白方玩家' : '人类玩家' }
        : { type: 'algorithm', algorithmId: state.branchAlgo[2] }
    };
    const { game } = await api(`/api/games/${state.game.id}/branch`, { method: 'POST', body: JSON.stringify(body) });
    closeModal(); setGame(game, game.moves.length);
    toast(`已从第 ${state.branchCursor} 手创建分支，原对局仍保留。`);
    if (game.status === 'playing' && currentPlayer()?.type === 'algorithm') {
      if (state.branchMode === 'ai') { state.auto = true; renderPlayback(); }
      state.autoTimer = setTimeout(runAiTurn, 350);
    }
  } catch (error) {
    toast(error.message, 'error', error.code === 'SYNC_MISMATCH' ? 9000 : 5000);
  } finally {
    button.disabled = false; button.innerHTML = `${icon('branch')}创建分支对局`;
  }
}

async function importLog() {
  const log = $('#log-text').value.trim();
  if (!log) { toast('请先选择日志文件或粘贴日志内容。', 'error'); return; }
  const button = $('#confirm-import');
  button.disabled = true; button.innerHTML = '<span class="loading-spinner"></span>正在解析';
  try {
    const result = await api('/api/games/import', { method: 'POST', body: JSON.stringify({ log, filename: state.logFilename }) });
    const games = Array.isArray(result.games) && result.games.length ? result.games : [result.game];
    closeModal(); setGame(games[0], 0); switchView('arena');
    $('#log-text').value = '';
    toast(games.length > 1
      ? `已导入 ${games.length} 局对局，当前打开 ${games[0].gameNo || ''}，其余可在历史与复盘中查看。`
      : `已导入 ${games[0].moves.length} 手，可逐步复盘或创建残局分支。`);
    loadHistory(false);
  } catch (error) { toast(error.message, 'error', 6000); }
  finally { button.disabled = false; button.textContent = '导入并复盘'; }
}

async function uploadCpp(file, name) {
  if (!file) return;
  if (file.size > 1024 * 1024) { toast('C++ 源文件不能超过 1 MiB。', 'error'); return; }
  const slot = state.uploadSlot;
  const algorithmName = String(name || '').trim() || file.name.replace(/\.(cpp|cc|cxx)$/i, '');
  toast(`正在编译 ${algorithmName}，请稍候…`);
  const confirmButton = $('#confirm-algorithm-upload');
  if (confirmButton) { confirmButton.disabled = true; confirmButton.innerHTML = '<span class="loading-spinner"></span>正在编译'; }
  closeModal();
  try {
    const source = await file.text();
    const result = await api('/api/algorithms', { method: 'POST', body: JSON.stringify({ name: algorithmName, filename: file.name, source }) });
    await loadAlgorithms();
    const color = slot?.endsWith('-1') ? 1 : slot?.endsWith('-2') ? 2 : null;
    if (slot?.startsWith('setup') && color) state.setupAlgo[color] = result.algorithm.id;
    if (slot?.startsWith('branch') && color) state.branchAlgo[color] = result.algorithm.id;
    if (slot === 'tournament') {
      if (!state.tournamentDraft.selected.includes(result.algorithm.id)) state.tournamentDraft.selected.push(result.algorithm.id);
      state.reopenTournamentAfterCompile = true;
      renderTournamentPicker();
    }
    if (slot === 'tournament-add' && state.tournament) await addTournamentParticipant(result.algorithm.id);
    renderSetup(); renderBranch(); renderAlgorithms();
    $('#compile-result').innerHTML = `<div class="compile-success">${icon('check')} <strong>${escapeHtml(result.algorithm.name)}</strong> 编译成功，已加入算法库。</div><pre class="compile-log">${escapeHtml(result.compileLog || 'Compilation successful.')}</pre>`;
    openModal('compile-modal');
  } catch (error) {
    $('#compile-result').innerHTML = `<div class="compile-error">${escapeHtml(error.message)}</div><pre class="compile-log">${escapeHtml(error.data?.compileLog || '未获得编译器输出。')}</pre>`;
    openModal('compile-modal');
  } finally {
    state.pendingUpload = null;
    if (confirmButton) { confirmButton.disabled = false; confirmButton.innerHTML = `${icon('upload')}编译并加入算法库`; }
  }
}

function prepareAlgorithmUpload(file) {
  if (!file) return;
  if (file.size > 1024 * 1024) { toast('C++ 源文件不能超过 1 MiB。', 'error'); return; }
  state.pendingUpload = { file };
  const fallback = file.name.replace(/\.(cpp|cc|cxx)$/i, '');
  $('#algorithm-file-info').innerHTML = `<span class="file-chip">${icon('file')}${escapeHtml(file.name)}</span><small>${formatBytes(file.size)} · 编译使用 g++ -O2 -std=c++17</small>`;
  $('#algorithm-name').value = fallback;
  openModal('algorithm-name-modal');
  setTimeout(() => { $('#algorithm-name').focus(); $('#algorithm-name').select(); }, 60);
}

async function loadAlgorithms() {
  const { algorithms } = await api('/api/algorithms');
  state.algorithms = algorithms;
  $('#algorithm-count').textContent = algorithms.length;
  if (!algorithms.some(a => a.id === state.setupAlgo[1])) state.setupAlgo[1] = algorithms[0]?.id || '';
  if (!algorithms.some(a => a.id === state.setupAlgo[2])) state.setupAlgo[2] = algorithms[0]?.id || '';
  if (!algorithms.some(a => a.id === state.branchAlgo[1])) state.branchAlgo[1] = algorithms[0]?.id || '';
  if (!algorithms.some(a => a.id === state.branchAlgo[2])) state.branchAlgo[2] = algorithms[0]?.id || '';
  renderSetup(); renderAlgorithms();
  if (!$('#tournament-modal').classList.contains('hidden')) renderTournamentPicker();
  if (state.view === 'tournaments' && state.tournament) renderTournamentDetail();
}

async function deleteAlgorithm(id) {
  const item = state.algorithms.find(algorithm => algorithm.id === id);
  if (!item) return;
  if (item.builtIn) { toast('内置算法不能删除。', 'error'); return; }
  if (!window.confirm(`确定删除算法“${item.name}”吗？\n源码副本与编译产物会被移除，历史对局复盘不受影响。此操作无法撤销。`)) return;
  const button = document.querySelector(`[data-delete-algo="${id}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/algorithms/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast(`算法“${item.name}”已删除。`);
    await loadAlgorithms();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message, 'error', 6000);
  }
}

function renderAlgorithms() {
  $('#algorithm-grid').innerHTML = state.algorithms.length ? state.algorithms.map(item => `<article class="algorithm-card">
    <div class="algorithm-card-top"><span class="algorithm-icon">${icon('code')}</span><span class="version-tag">${item.engine ? '内置引擎' : item.builtIn ? '内置测试版' : '本地导入'}</span></div>
    <h3>${escapeHtml(item.name)}</h3><div class="algorithm-filename">${escapeHtml(item.filename)}</div>
    <div class="algorithm-meta"><div><small>${item.engine ? '引擎大小' : '源码大小'}</small><strong>${formatBytes(item.size)}</strong></div><div><small>SHA-256</small><strong>${escapeHtml(item.hash.slice(0, 12))}</strong></div><div><small>导入日期</small><strong>${formatDate(item.createdAt, false)}</strong></div></div>
    <div class="algorithm-card-actions"><button class="button button-outline button-small" data-test-algo="${escapeHtml(item.id)}">${icon('play')}人机测试</button><button class="button button-ghost button-small" data-match-algo="${escapeHtml(item.id)}">参与算法对局</button><button class="icon-button algorithm-download" data-source-algo="${escapeHtml(item.id)}" title="下载源码 ${escapeHtml(item.sourceFilename || item.filename)}" aria-label="下载 ${escapeHtml(item.name)} 源码">${icon('download')}</button><button class="icon-button algorithm-delete" data-delete-algo="${escapeHtml(item.id)}" ${item.builtIn ? 'disabled title="内置算法不可删除"' : 'title="删除此算法"'} aria-label="删除算法 ${escapeHtml(item.name)}">${icon('trash')}</button></div>
  </article>`).join('') : '<div class="empty-history"><h3>正在准备内置算法</h3><p>首次启动需要编译 DSsBrain C++ 源码。</p></div>';
}

async function loadHistory(render = true) {
  try {
    const { games } = await api('/api/history');
    state.history = games;
    if (render) renderHistory();
  } catch (error) { if (render) toast(error.message, 'error'); }
}

async function exportFilteredHistory() {
  const filters = currentHistoryFilters();
  const games = filteredHistory(filters);
  if (!games.length) { toast('当前筛选没有可导出的对局。', 'error'); return; }
  const button = $('#export-algorithm-games');
  button.disabled = true;
  try {
    const params = new URLSearchParams();
    if (filters.query) params.set('q', filters.query);
    if (filters.mode !== 'all') params.set('mode', filters.mode);
    if (filters.result !== 'all') params.set('result', filters.result);
    if (filters.algorithm !== 'all') params.set('algorithm', filters.algorithm);
    const search = params.toString();
    const response = await fetch(`/api/history/export${search ? `?${search}` : ''}`);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error?.message || `导出失败 (${response.status})`);
    }
    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') || '';
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    const plain = /filename="([^"]+)"/i.exec(disposition);
    const filename = encoded ? decodeURIComponent(encoded[1]) : plain ? plain[1] : `gomoku-history-${Date.now()}.json`;
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`已导出当前所列对局，共 ${games.length} 局。`);
  } catch (error) {
    toast(error.message, 'error', 6000);
  } finally {
    button.disabled = false;
  }
}

async function deleteFilteredHistory() {
  const filters = currentHistoryFilters();
  const games = filteredHistory(filters);
  if (!games.length) { toast('当前筛选没有可删除的对局。', 'error'); return; }
  const running = games.filter(game => game.status === 'playing').length;
  const noFilters = !filters.query && filters.mode === 'all' && filters.result === 'all' && filters.algorithm === 'all';
  const detail = [
    noFilters
      ? `当前没有任何筛选条件，将删除全部 ${games.length} 局对局。`
      : `确定删除当前筛选列出的 ${games.length} 局对局吗？`,
    '',
    ...(running ? [`其中 ${running} 局仍在进行，删除会立即终止其算法进程。`, ''] : []),
    '将同时移除这些对局的历史记录与复盘数据，且无法撤销。',
    '删除前会自动在 data/backups/ 生成完整备份，可用于人工恢复。',
    '未列出的分支对局会保留，但其父对局链接将失效。'
  ].join('\n');
  if (!window.confirm(detail)) return;

  const button = $('#delete-filtered-games');
  const exportButton = $('#export-algorithm-games');
  button.disabled = true;
  exportButton.disabled = true;
  try {
    const payload = {
      q: filters.query,
      mode: filters.mode,
      result: filters.result,
      algorithm: filters.algorithm,
      confirmAll: noFilters
    };
    const result = await api('/api/history/delete', { method: 'POST', body: JSON.stringify(payload) });
    const removed = new Set(result.ids || games.map(game => game.id));
    state.history = state.history.filter(game => !removed.has(game.id));
    if (state.game && removed.has(state.game.id)) {
      stopAuto(); stopReplay();
      state.game = null;
      state.cursor = 0;
      renderAll();
    }
    renderHistory();
    const backup = result.backup ? `，备份：${result.backup}` : '';
    toast(`已删除 ${result.deleted ?? removed.size} 局对局，剩余 ${state.history.length} 条记录${backup}。`, 'success', 8000);
  } catch (error) {
    toast(error.message, 'error', 6000);
  } finally {
    renderHistory();
  }
}

async function deleteHistoryGame(id) {  const game = state.history.find(item => item.id === id);
  if (!game) return;
  if (!window.confirm(`确定删除对局“${game.title}”吗？\n此操作只删除该条历史记录，且无法撤销。`)) return;
  const button = document.querySelector(`[data-delete-id="${id}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/games/${id}`, { method: 'DELETE' });
    state.history = state.history.filter(item => item.id !== id);
    if (state.game?.id === id) {
      stopAuto(); stopReplay();
      state.game = null;
      state.cursor = 0;
      renderAll();
    }
    renderHistory();
    toast('历史对局已删除。');
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message, 'error');
  }
}

function resultLabel(game) {
  if (game.status === 'playing') return '<span class="history-result unfinished">进行中</span>';
  if (game.status === 'error') return '<span class="history-result unfinished">已中断</span>';
  if (game.winner === 1) return '<span class="history-result black-win">黑方胜</span>';
  if (game.winner === 2) return '<span class="history-result white-win">白方胜</span>';
  return '<span class="history-result unfinished">和棋</span>';
}

function algorithmKey(player) {
  if (!player || player.type !== 'algorithm') return null;
  return player.algorithmId ? `id:${player.algorithmId}` : `name:${player.name}`;
}

function updateAlgorithmFilter() {
  const select = $('#history-algorithm');
  const current = select.value;
  const options = new Map();
  for (const game of state.history) {
    for (const player of [game.black, game.white]) {
      const key = algorithmKey(player);
      if (key && !options.has(key)) options.set(key, player.name);
    }
  }
  const sorted = [...options.entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-Hans-CN'));
  const nameCounts = new Map();
  for (const [, name] of sorted) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  const labelFor = (key, name) => nameCounts.get(name) > 1
    ? `${name} · ${key.replace(/^(id|name):/, '').slice(0, 13)}`
    : name;
  select.innerHTML = `<option value="all">全部算法</option>${sorted.map(([key, name]) => `<option value="${escapeHtml(key)}">${escapeHtml(labelFor(key, name))}</option>`).join('')}`;
  select.value = sorted.some(([key]) => key === current) ? current : 'all';
}

function currentHistoryFilters() {
  return {
    query: $('#history-search').value.trim(),
    mode: $('#history-mode').value,
    result: $('#history-result').value,
    algorithm: $('#history-algorithm').value
  };
}

function filteredHistory(filters = currentHistoryFilters()) {
  const keyword = filters.query.toLowerCase();
  return state.history.filter(game => {
    const text = `${game.title} ${game.id} ${game.black.name} ${game.white.name}`.toLowerCase();
    const matchesAlgorithm = filters.algorithm === 'all'
      || algorithmKey(game.black) === filters.algorithm
      || algorithmKey(game.white) === filters.algorithm;
    return (!keyword || text.includes(keyword))
      && (filters.mode === 'all' || game.mode === filters.mode)
      && (filters.result === 'all' || String(game.winner) === filters.result)
      && matchesAlgorithm;
  });
}

function describeHistoryFilters(filters, count) {
  const parts = [];
  if (filters.query) parts.push(`关键词“${filters.query}”`);
  if (filters.mode !== 'all') parts.push(MODE_LABEL[filters.mode] || filters.mode);
  if (filters.result !== 'all') parts.push({ '1': '黑方胜', '2': '白方胜', '0': '和棋 / 未完' }[filters.result] || filters.result);
  if (filters.algorithm !== 'all') {
    const option = $('#history-algorithm').selectedOptions[0];
    parts.push(option ? `算法“${option.textContent}”` : '指定算法');
  }
  return `按当前筛选（${parts.length ? parts.join(' · ') : '无附加条件'}）导出所列 ${count} 局对局的完整数据`;
}

function renderHistory() {
  const games = state.history;
  const completed = games.filter(g => g.status === 'finished');
  const totalMoves = games.reduce((sum, g) => sum + g.moves.length, 0);
  $('#history-summary').innerHTML = [
    ['全部对局', games.length], ['人机对局', games.filter(g => g.mode === 'human').length],
    ['算法对局', games.filter(g => g.mode === 'ai').length], ['双人对局', games.filter(g => g.mode === 'local').length],
    ['已完成', completed.length], ['累计记录着法', totalMoves]
  ].map(([label, value]) => `<div class="summary-card"><small>${label}</small><strong>${value}</strong></div>`).join('');
  updateAlgorithmFilter();
  const filters = currentHistoryFilters();
  const filtered = filteredHistory(filters);
  const exportButton = $('#export-algorithm-games');
  exportButton.disabled = !filtered.length;
  exportButton.title = filtered.length ? describeHistoryFilters(filters, filtered.length) : '当前筛选没有可导出的对局';
  $('#export-count').textContent = filtered.length;
  $('#export-count').hidden = !filtered.length;
  const deleteButton = $('#delete-filtered-games');
  deleteButton.disabled = !filtered.length;
  deleteButton.title = filtered.length
    ? `删除当前筛选列出的 ${filtered.length} 局对局（不可撤销）`
    : '当前筛选没有可删除的对局';
  $('#delete-count').textContent = filtered.length;
  $('#delete-count').hidden = !filtered.length;
  $('#history-list').innerHTML = filtered.length ? `<div class="history-header"><span>对局</span><span>双方</span><span>结果</span><span>手数</span><span>更新时间</span><span></span></div>${filtered.map(game => `<div class="history-row">
    <div class="history-title"><strong>${escapeHtml(game.title)}</strong><small>${escapeHtml(game.gameNo || `#${game.id.slice(0, 6)}`)} · ${MODE_LABEL[game.mode] || '对局'}${game.tournament ? ' · 排位赛' : ''} · ${escapeHtml(game.id.slice(0, 8))}${game.parentId ? ` · 第 ${game.branchFrom} 手分支` : ''}</small></div>
    <div class="history-players"><span>黑 · ${escapeHtml(game.black.name)}</span><span>白 · ${escapeHtml(game.white.name)}</span></div>
    ${resultLabel(game)}<span>${game.moves.length} 手</span><span class="history-date">${formatDate(game.updatedAt)}</span>
    <div class="history-actions"><button class="button button-outline button-small" data-replay-id="${game.id}">${icon('history')}复盘</button><button class="button button-ghost button-small" data-endgame-id="${game.id}">${icon('branch')}残局</button><button class="icon-button history-delete" data-delete-id="${game.id}" title="删除此历史对局" aria-label="删除对局 ${escapeHtml(game.title)}">${icon('trash')}</button></div>
  </div>`).join('')}` : `<div class="empty-history">${icon('history')}<h3>${games.length ? '没有符合筛选条件的对局' : '还没有对局记录'}</h3><p>${games.length ? '尝试调整关键词或筛选条件。' : '开始一场对局，或导入已有日志。'}</p></div>`;
}

async function loadGame(id, branch = false) {
  try {
    const { game } = await api(`/api/games/${id}`);
    setGame(game, branch ? game.moves.length : 0);
    switchView('arena');
    if (branch) openBranch(game.moves.length);
  } catch (error) { toast(error.message, 'error'); }
}

function renderOpeningDemo() {
  $('#opening-demo').innerHTML = Array.from({ length: 25 }, (_, index) => {
    const stones = { 11: 'white', 12: 'black', 16: 'black', 17: 'white' };
    return `<i class="${stones[index] || ''}"></i>`;
  }).join('');
}

const TOURNAMENT_STATUS = { running: '进行中', paused: '已暂停', finished: '已结束' };
const MATCH_STATUS = { pending: '待赛', running: '进行中', done: '已结束', error: '异常中断' };

function tournamentPercent(progress) {
  const total = progress?.matches || 0;
  if (!total) return 0;
  return Math.min(100, Math.round(((progress.done || 0) + (progress.error || 0)) / total * 100));
}

async function openTournamentView() {
  try {
    await loadTournaments();
    if (state.tournament && state.tournaments.some(item => item.id === state.tournament.id)) {
      await openTournament(state.tournament.id);
    } else if (state.tournaments.length) {
      await openTournament(state.tournaments[0].id);
    } else {
      state.tournament = null;
      renderTournamentDetail();
    }
  } catch (error) {
    toast(error.message, 'error', 6000);
    renderTournamentDetail();
  }
  startTournamentPolling();
}

async function loadTournaments(render = true) {
  const { tournaments } = await api('/api/tournaments');
  state.tournaments = tournaments;
  $('#tournament-count').textContent = tournaments.length;
  if (render) renderTournamentList();
}

async function openTournament(id, render = true) {
  const { tournament } = await api(`/api/tournaments/${encodeURIComponent(id)}`);
  if (state.tournament && state.tournament.id !== id) state.tournamentFocus = null;
  state.tournament = tournament;
  if (render) {
    renderTournamentList();
    renderTournamentDetail();
  }
}

function startTournamentPolling() {
  stopTournamentPolling();
  state.tournamentTimer = setInterval(async () => {
    if (state.view !== 'tournaments') { stopTournamentPolling(); return; }
    try {
      await loadTournaments(false);
      if (!state.tournament) { renderTournamentList(); return; }
      const previous = JSON.stringify(state.tournament);
      const { tournament } = await api(`/api/tournaments/${encodeURIComponent(state.tournament.id)}`);
      state.tournament = tournament;
      if (JSON.stringify(tournament) !== previous) {
        renderTournamentList();
        renderTournamentDetail();
      }
    } catch {}
  }, 3000);
}

function stopTournamentPolling() {
  clearInterval(state.tournamentTimer);
  state.tournamentTimer = null;
}

function renderLearnView() {
  const list = $('#learn-list');
  const article = $('#learn-article');
  if (!list || !article || typeof renderLessonArticle !== 'function') return;
  list.innerHTML = renderLessonList(state.learnLesson, state.learnFilter);
  article.innerHTML = renderLessonArticle(state.learnLesson);
  const count = $('#learn-count');
  if (count) count.textContent = String(LESSONS.length);
}

function openLesson(id) {
  if (!LESSONS.some(item => item.id === id)) return;
  state.learnLesson = id;
  renderLearnView();
  const article = $('#learn-article');
  if (article && state.view === 'learn') article.scrollIntoView({ behavior: 'smooth', block: 'start' });
  history.replaceState(null, '', `#learn&lesson=${id}`);
}

function copyCode(button) {
  const block = button.closest('.code-block');
  const code = block ? block.querySelector('code') : null;
  if (!code) return;
  const text = code.textContent;
  const done = () => {
    const label = button.textContent;
    button.textContent = '已复制';
    setTimeout(() => { button.textContent = label; }, 1400);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, done) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); done(); } catch { toast('复制失败，请手动选择代码', 'error'); }
  document.body.removeChild(area);
}

function renderTournamentList() {
  const list = state.tournaments;
  $('#tournament-count').textContent = list.length;
  $('#tournament-list').innerHTML = list.length ? list.map(item => `<button class="tournament-chip ${state.tournament?.id === item.id ? 'active' : ''}" data-tournament-id="${escapeHtml(item.id)}">
    <div class="chip-top"><strong>${escapeHtml(item.name)}</strong><span class="chip-status ${item.status}">${TOURNAMENT_STATUS[item.status] || item.status}</span></div>
    <div class="chip-meta"><span>${item.participantCount} 个算法</span><span>${item.progress.done}/${item.progress.matches} 场</span></div>
    <div class="chip-progress"><i style="width:${tournamentPercent(item.progress)}%"></i></div>
    <div class="chip-foot">${item.leader ? `领先 · ${escapeHtml(item.leader.name)} ${item.leader.points} 分` : '尚无成绩'}</div>
  </button>`).join('') : `<div class="list-empty">还没有排位赛。点击右上角“新建排位赛”开始。</div>`;
}

function gameChipLabel(game, index) {
  if (!game.winner) return `<i class="chip-stone draw"></i>第 ${index + 1} 局 <span class="chip-side">和棋</span>`;
  const isBlack = game.winner === 1;
  return `<i class="chip-stone ${isBlack ? 'black' : 'white'}"></i>第 ${index + 1} 局 <span class="chip-side">${game.winnerIsA ? '左方胜' : '右方胜'}</span><em>${isBlack ? '黑' : '白'}</em>`;
}

function gameChipTitle(game, index, match) {
  const blackName = game.aIsBlack ? match.aName : match.bName;
  const whiteName = game.aIsBlack ? match.bName : match.aName;
  const winner = !game.winner
    ? '和棋'
    : `${game.winnerIsA ? '左方' : '右方'}（${game.winnerIsA ? match.aName : match.bName}）胜`;
  return `第 ${index + 1} 局 · 黑方 ${blackName} · 白方 ${whiteName} · ${winner} · ${game.moves} 手`;
}

function renderTournamentDetail() {
  const box = $('#tournament-detail');
  const tournament = state.tournament;
  if (!tournament) {
    box.innerHTML = `<div class="panel empty-tournament"><span class="mini-board-icon">${icon('trophy')}</span><h3>还没有选中赛事</h3><p>新建一场排位赛，让多个算法两两对弈并排出名次。</p><button class="button button-primary" data-open-tournament-modal>${icon('plus')}新建排位赛</button></div>`;
    return;
  }
  const keepValue = $('#tournament-add-algorithm')?.value || '';
  const progress = tournament.progress;
  const settled = progress.done + progress.error;
  const available = state.algorithms.filter(item => !tournament.participants.some(p => p.algorithmId === item.id));
  const runningMatches = (tournament.currentMatches && tournament.currentMatches.length)
    ? tournament.currentMatches
    : (tournament.matches || []).filter(match => match.status === 'running');
  const currentBlock = runningMatches.length
    ? `<div class="current-matches">${runningMatches.map(match => `<div class="current-match-bar"><span class="pulse-dot"></span><div><strong>${escapeHtml(match.a)} vs ${escapeHtml(match.b)}</strong><small>正在进行第 ${Math.min(match.progress + 1, tournament.gamesPerPair)}/${tournament.gamesPerPair} 局 · 当前比分 ${match.winsA} : ${match.winsB}</small></div></div>`).join('')}</div>`
    : tournament.status === 'finished'
      ? `<div class="current-match-bar finished"><span>${icon('check')}</span><div><strong>全部对阵已结束</strong><small>共 ${settled} 场，可在下方点击任意一局复盘</small></div></div>`
      : '';
  const parallel = Number(tournament.parallelism) || 1;
  const timing = tournament.timing || null;
  const averageNote = timing && timing.averageGameMs
    ? ` · 平均每局 ${formatDuration(timing.averageGameMs)}`
    : '';
  const statsBlock = `<div class="tournament-stats">
    <div class="parallel-stepper" role="group" aria-label="同时进行的比赛场数">
      <span>并行</span>
      <button type="button" class="step-btn" data-parallel-delta="-1" ${parallel <= 1 ? 'disabled' : ''} aria-label="减少并行场数">−</button>
      <strong>${parallel}</strong>
      <button type="button" class="step-btn" data-parallel-delta="1" ${parallel >= 4 ? 'disabled' : ''} aria-label="增加并行场数">+</button>
      <span>场</span>
    </div>
    <span class="stats-divider"></span>
    <span class="eta-line">${icon('clock')}${tournamentEtaText(tournament)}</span>
    <span class="stats-note">已完成 ${timing ? timing.doneGames : 0}/${timing ? timing.totalGames : 0} 局${averageNote}</span>
  </div>`;
  const standings = tournament.standings || [];
  const standingsHtml = standings.length ? `<table class="standings-table">
    <thead><tr><th>名次</th><th>算法</th><th>积分</th><th>场次</th><th>胜 / 平 / 负</th><th>局分</th><th>最近一局</th></tr></thead>
    <tbody>${standings.map(row => {
      const alias = algoName(row.algorithmId);
      return `<tr class="${row.rank === 1 && row.played ? 'top-rank' : ''}${state.tournamentFocus === row.id ? ' focused' : ''}">
      <td><span class="rank-badge rank-${row.rank <= 3 ? row.rank : 'rest'}">${row.rank}</span></td>
      <td class="standings-name"><button type="button" class="name-btn" data-focus-participant="${escapeHtml(row.id)}" title="查看该算法在本赛事的全部对局"><strong>${escapeHtml(row.name)}</strong></button>${alias && alias !== row.name ? `<small>${escapeHtml(alias)}</small>` : ''}</td>
      <td><strong class="points">${row.points}</strong></td>
      <td>${row.played}</td>
      <td><span class="record win">${row.wins}</span> / <span class="record draw">${row.draws}</span> / <span class="record loss">${row.losses}</span></td>
      <td>${row.gameWins} : ${row.gameLosses}</td>
      <td>${row.lastGameId ? `<button class="text-button" data-replay-id="${escapeHtml(row.lastGameId)}">复盘</button>` : '—'}</td>
    </tr>`;
    }).join('')}</tbody></table>` : `<div class="list-empty">还没有算法参赛。</div>`;
  const focus = state.tournamentFocus ? tournament.participants.find(item => item.id === state.tournamentFocus) : null;
  const allMatches = tournament.matches || [];
  const shownMatches = focus ? allMatches.filter(match => match.a === focus.id || match.b === focus.id) : allMatches;
  const focusBar = focus
    ? `<div class="focus-bar">${icon('search')}<span>只看 <strong>${escapeHtml(focus.name)}</strong> 的对局 · 共 ${shownMatches.length} 场</span><button type="button" class="text-button" data-clear-focus>显示全部</button></div>`
    : '';
  const matchesHtml = shownMatches.map(match => {
    const games = match.gameResults || [];
    const aActive = focus && match.a === focus.id;
    const bActive = focus && match.b === focus.id;
    return `<div class="match-row ${match.status}${aActive || bActive ? ' focused' : ''}">
      <div class="match-name"><button type="button" class="name-btn ${aActive ? 'active' : ''}" data-focus-participant="${escapeHtml(match.a)}"><strong>${escapeHtml(match.aName)}</strong></button><span>vs</span><button type="button" class="name-btn ${bActive ? 'active' : ''}" data-focus-participant="${escapeHtml(match.b)}"><strong>${escapeHtml(match.bName)}</strong></button></div>
      <div class="match-score"><strong>${match.winsA}</strong><span>:</span><strong>${match.winsB}</strong></div>
      <div class="match-games">${games.length ? games.map((game, index) => `<button class="game-chip ${game.winner ? (game.winnerIsA ? 'side-a' : 'side-b') : 'draw'}" data-replay-id="${escapeHtml(game.id)}" title="${escapeHtml(gameChipTitle(game, index, match))}">${gameChipLabel(game, index)}</button>`).join('') : '<span class="match-empty">尚无对局</span>'}</div>
      <div class="match-side"><span class="match-status ${match.status}">${MATCH_STATUS[match.status] || match.status}</span>${match.status === 'error' ? `<button type="button" class="retry-match" data-retry-match="${escapeHtml(match.id)}" title="撤销该场已下成绩并重新开赛">${icon('refresh')}重试</button>` : ''}</div>
    </div>`;
  }).join('');
  box.innerHTML = `<div class="panel tournament-panel">
    <div class="tournament-head">
      <div>
        <p class="section-kicker">STANDINGS · 胜 3 平 1 负 0</p>
        <h2>${escapeHtml(tournament.name)}<span class="chip-status ${tournament.status}">${TOURNAMENT_STATUS[tournament.status] || tournament.status}</span></h2>
        <p class="tournament-meta">${tournament.participants.length} 个算法 · 每对 ${tournament.gamesPerPair} 局 · 已完成 ${settled}/${progress.matches} 场 · 创建于 ${formatDate(tournament.createdAt)}</p>
      </div>
      <div class="tournament-actions">
        <button class="icon-button" id="refresh-tournament" title="立即刷新">${icon('refresh')}</button>
        <button class="button button-outline button-small" id="manage-tournament">${icon('more')}管理算法</button>
        <button class="button button-outline button-small" id="toggle-tournament" ${tournament.status === 'finished' && !progress.pending ? 'disabled' : ''}>${icon(tournament.status === 'running' ? 'pause' : 'play')}${tournament.status === 'running' ? '暂停' : '继续'}</button>
        <button class="button button-ghost button-small" id="delete-tournament">${icon('trash')}删除赛事</button>
      </div>
    </div>
    ${currentBlock}
    <div class="tournament-progress"><div class="bar"><i style="width:${tournamentPercent(progress)}%"></i></div><span>${tournamentPercent(progress)}%</span></div>
    ${statsBlock}
    <div class="standings-wrap">${standingsHtml}</div>
    <div class="tournament-add">
      <select id="tournament-add-algorithm" class="select" aria-label="选择要加入排位赛的算法">
        ${available.length ? available.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}${item.builtIn ? ' · 内置' : ''}</option>`).join('') : '<option value="">算法库中没有可加入的算法</option>'}
      </select>
      <button class="button button-outline button-small" id="tournament-add-participant" ${available.length ? '' : 'disabled'}>${icon('plus')}加入并生成对阵</button>
      <button class="upload-inline" data-upload-slot="tournament-add">${icon('upload')}上传新算法加入</button>
    </div>
    ${focusBar}
    <div class="match-list-head"><strong>对阵明细</strong><span>${shownMatches.length} 场${focus ? '（已筛选）' : ''} · ${progress.done} 场完成${progress.running ? ` · ${progress.running} 场进行中` : ''} · ${progress.pending} 场待赛${progress.error ? ` · ${progress.error} 场异常` : ''}</span></div>
    <div class="match-list" id="tournament-match-list">${matchesHtml || '<div class="list-empty">暂无对阵。</div>'}</div>
  </div>`;
  if (keepValue) {
    const select = $('#tournament-add-algorithm');
    if (select && [...select.options].some(option => option.value === keepValue)) select.value = keepValue;
  }
}

function openTournamentManage() {
  const tournament = state.tournament;
  if (!tournament) return;
  const rows = tournament.participants.map(participant => {
    const row = (tournament.standings || []).find(item => item.id === participant.id) || {};
    return `<div class="manage-row">
      <div class="manage-main">
        <strong>${escapeHtml(participant.name)}</strong>
        <small>${row.played || 0} 场 · ${row.points || 0} 分 · 胜 ${row.wins || 0} 平 ${row.draws || 0} 负 ${row.losses || 0}</small>
      </div>
      <button type="button" class="button button-ghost button-small manage-remove" data-remove-participant="${escapeHtml(participant.id)}" data-participant-name="${escapeHtml(participant.name)}">${icon('trash')}移出赛事</button>
    </div>`;
  }).join('');
  $('#tournament-manage-list').innerHTML = rows || '<div class="list-empty">还没有算法参赛。</div>';
  $('#tournament-manage-note').textContent = tournament.participants.length <= 1
    ? '赛事至少要保留一个算法；如果不再需要这场赛事，请直接删除赛事。'
    : '移出后，该算法在本赛事的全部对阵（含已下完的局）会从积分榜撤销；对局本身仍保留在历史与复盘中。';
  openModal('tournament-manage-modal');
}

async function changeTournamentParallelism(delta) {
  const tournament = state.tournament;
  if (!tournament || !delta) return;
  const current = Number(tournament.parallelism) || 1;
  const next = Math.max(1, Math.min(4, current + delta));
  if (next === current) return;
  try {
    const result = await api(`/api/tournaments/${encodeURIComponent(tournament.id)}/parallelism`, {
      method: 'POST',
      body: JSON.stringify({ parallelism: next })
    });
    state.tournament = result.tournament;
    renderTournamentDetail();
    toast(`已改为 ${next} 场并行${next > current ? '，马上补开新场次' : '，多余的场次打完当前局后停止'}。`);
  } catch (error) {
    toast(error.message, 'error', 7000);
  }
}

async function removeTournamentParticipant(participantId, name) {
  if (!state.tournament) return;
  const tournamentName = state.tournament.name;
  const confirmed = window.confirm(`把“${name}”移出赛事“${tournamentName}”？

该算法在本赛事的全部对阵会从积分榜撤销，已下完的对局仍保留在历史中，不影响算法库本身。`);
  if (!confirmed) return;
  try {
    const result = await api(`/api/tournaments/${encodeURIComponent(state.tournament.id)}/participants/${encodeURIComponent(participantId)}`, { method: 'DELETE' });
    state.tournament = result.tournament;
    if (state.tournamentFocus === participantId) state.tournamentFocus = null;
    await loadTournaments(false);
    renderTournamentList();
    renderTournamentDetail();
    openTournamentManage();
    const removed = result.removed || {};
    toast(`已移出“${name}”，撤销 ${removed.matches || 0} 场对阵（${removed.games || 0} 局）。`);
  } catch (error) {
    toast(error.message, 'error', 7000);
  }
}

async function retryTournamentMatch(matchId) {
  const tournament = state.tournament;
  if (!tournament) return;
  const match = (tournament.matches || []).find(item => item.id === matchId);
  if (!match) return;
  const played = (match.gameResults || []).length;
  const confirmed = window.confirm(`重试“${match.aName} vs ${match.bName}”？\n\n该场已完成的 ${played} 局成绩会从积分榜撤销，然后整场重新开赛；对局本身仍保留在历史里。`);
  if (!confirmed) return;
  try {
    const result = await api(`/api/tournaments/${encodeURIComponent(tournament.id)}/matches/${encodeURIComponent(matchId)}/retry`, { method: 'POST', body: '{}' });
    state.tournament = result.tournament;
    await loadTournaments(false);
    renderTournamentList();
    renderTournamentDetail();
    const discarded = result.discarded || {};
    toast(`已重置“${match.aName} vs ${match.bName}”，撤销 ${discarded.games || 0} 局成绩${result.tournament.status === 'paused' ? '；赛事处于暂停，点“继续”后开赛' : '，正在重新开赛'}。`);
  } catch (error) {
    toast(error.message, 'error', 7000);
  }
}

function openTournamentModal() {
  state.tournamentDraft = { name: '', gamesPerPair: 2, parallelism: 1, selected: [] };
  $('#tournament-name').value = '';
  $('#tournament-games').value = '2';
  $('#tournament-parallel').value = '1';
  renderTournamentPicker();
  openModal('tournament-modal');
}

function renderTournamentPicker() {
  const selected = state.tournamentDraft.selected;
  const picker = $('#tournament-participant-picker');
  if (!picker) return;
  picker.innerHTML = state.algorithms.length ? state.algorithms.map(item => `<label class="picker-item ${selected.includes(item.id) ? 'checked' : ''}">
    <input type="checkbox" data-pick-algo="${escapeHtml(item.id)}" ${selected.includes(item.id) ? 'checked' : ''}>
    <span class="picker-name">${escapeHtml(item.name)}</span>
    <span class="picker-tag">${item.builtIn ? '内置' : '本地'}</span>
  </label>`).join('') : '<div class="list-empty">算法库为空，请先上传算法。</div>';
  $('#tournament-picker-count').textContent = `已选 ${selected.length} 个`;
  const count = selected.length;
  const pairs = count * (count - 1) / 2;
  const perPair = state.tournamentDraft.gamesPerPair;
  const parallel = state.tournamentDraft.parallelism;
  $('#tournament-preview').innerHTML = count >= 2
    ? `共 <strong>${pairs}</strong> 组对阵 × 每对 <strong>${perPair}</strong> 局 = <strong>${pairs * perPair}</strong> 局对弈，按 <strong>${parallel}</strong> 场并行进行；开赛后仍可随时调整。`
    : '至少选择两个算法才能开赛。';
}

async function createTournament() {
  const selected = [...state.tournamentDraft.selected];
  if (selected.length < 2) { toast('请至少选择两个算法。', 'error'); return; }
  const name = ($('#tournament-name').value || '').trim().slice(0, 120) || `排位赛 ${state.tournaments.length + 1}`;
  const gamesPerPair = Number($('#tournament-games').value) || 2;
  const parallelism = Number($('#tournament-parallel').value) || 1;
  const button = $('#confirm-tournament');
  button.disabled = true;
  button.innerHTML = '<span class="loading-spinner"></span>正在准备算法';
  try {
    const { tournament } = await api('/api/tournaments', {
      method: 'POST',
      body: JSON.stringify({ name, gamesPerPair, parallelism, algorithmIds: selected })
    });
    closeModal();
    state.tournament = tournament;
    await loadTournaments();
    renderTournamentList();
    renderTournamentDetail();
    startTournamentPolling();
    toast(`排位赛“${name}”已开始，共 ${tournament.progress.matches} 组对阵。`);
  } catch (error) {
    toast(error.message, 'error', 7000);
  } finally {
    button.disabled = false;
    button.innerHTML = `${icon('trophy')}创建并开始排位`;
  }
}

async function addTournamentParticipant(algorithmId) {
  const id = algorithmId || $('#tournament-add-algorithm')?.value || '';
  if (!id) { toast('请选择要加入排位赛的算法。', 'error'); return; }
  if (!state.tournament) return;
  const button = $('#tournament-add-participant');
  if (button) button.disabled = true;
  try {
    const { tournament } = await api(`/api/tournaments/${encodeURIComponent(state.tournament.id)}/participants`, {
      method: 'POST',
      body: JSON.stringify({ algorithmId: id })
    });
    state.tournament = tournament;
    renderTournamentList();
    renderTournamentDetail();
    startTournamentPolling();
    toast('算法已加入排位赛，新增对阵会自动排队开赛。');
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message, 'error', 7000);
  }
}

async function toggleTournament() {
  if (!state.tournament) return;
  const action = state.tournament.status === 'running' ? 'pause' : 'resume';
  try {
    const { tournament } = await api(`/api/tournaments/${encodeURIComponent(state.tournament.id)}/${action}`, { method: 'POST', body: '{}' });
    state.tournament = tournament;
    renderTournamentDetail();
    await loadTournaments();
    toast(action === 'pause' ? '赛事已暂停，当前这一局结束后停下。' : '赛事继续，剩余对阵已重新排队。');
  } catch (error) { toast(error.message, 'error', 6000); }
}

async function deleteTournament() {
  if (!state.tournament) return;
  if (!window.confirm(`确定删除排位赛“${state.tournament.name}”吗？\n积分榜与对阵记录会被移除，已经下完的对局仍保留在历史与复盘中。`)) return;
  try {
    await api(`/api/tournaments/${encodeURIComponent(state.tournament.id)}`, { method: 'DELETE' });
    state.tournament = null;
    await loadTournaments();
    renderTournamentDetail();
    toast('排位赛已删除。');
  } catch (error) { toast(error.message, 'error', 6000); }
}

function bindEvents() {
  document.addEventListener('click', event => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton) { switchView(viewButton.dataset.view); return; }
    const viewLink = event.target.closest('[data-view-link]');
    if (viewLink) { event.preventDefault(); switchView(viewLink.dataset.viewLink); return; }
    const lessonButton = event.target.closest('[data-lesson-id]');
    if (lessonButton) { openLesson(lessonButton.dataset.lessonId); return; }
    const copyButton = event.target.closest('[data-copy-code]');
    if (copyButton) { copyCode(copyButton); return; }
    const modeButton = event.target.closest('[data-mode]');
    if (modeButton) {
      const context = modeButton.dataset.context;
      if (context === 'setup') { state.setupMode = modeButton.dataset.mode; renderSetup(); }
      else { state.branchMode = modeButton.dataset.mode; renderBranch(); }
      return;
    }
    const upload = event.target.closest('[data-upload-slot]');
    if (upload) { state.uploadSlot = upload.dataset.uploadSlot; $('#cpp-file-input').value = ''; $('#cpp-file-input').click(); return; }
    if (event.target.closest('#open-new-tournament') || event.target.closest('[data-open-tournament-modal]')) { openTournamentModal(); return; }
    const tournamentChip = event.target.closest('[data-tournament-id]');
    if (tournamentChip) {
      openTournament(tournamentChip.dataset.tournamentId)
        .then(() => { renderTournamentList(); startTournamentPolling(); })
        .catch(error => toast(error.message, 'error', 6000));
      return;
    }
    if (event.target.closest('#confirm-tournament')) { createTournament(); return; }
    if (event.target.closest('#toggle-tournament')) { toggleTournament(); return; }
    if (event.target.closest('#delete-tournament')) { deleteTournament(); return; }
    if (event.target.closest('#refresh-tournament')) { openTournamentView(); return; }
    if (event.target.closest('#tournament-add-participant')) { addTournamentParticipant(); return; }
    if (event.target.closest('#manage-tournament')) { openTournamentManage(); return; }
    const parallelStep = event.target.closest('[data-parallel-delta]');
    if (parallelStep && !parallelStep.disabled) {
      changeTournamentParallelism(Number(parallelStep.dataset.parallelDelta));
      return;
    }
    const retryTarget = event.target.closest('[data-retry-match]');
    if (retryTarget) { retryTournamentMatch(retryTarget.dataset.retryMatch); return; }
    const focusTarget = event.target.closest('[data-focus-participant]');
    if (focusTarget) {
      state.tournamentFocus = focusTarget.dataset.focusParticipant;
      renderTournamentDetail();
      $('#tournament-match-list')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (event.target.closest('[data-clear-focus]')) {
      state.tournamentFocus = null;
      renderTournamentDetail();
      return;
    }
    const removeTarget = event.target.closest('[data-remove-participant]');
    if (removeTarget) {
      removeTournamentParticipant(removeTarget.dataset.removeParticipant, removeTarget.dataset.participantName || '');
      return;
    }
    if (event.target.closest('#open-import') || event.target.closest('[data-open-import]')) { openModal('import-modal'); return; }
    if (event.target.closest('[data-close-modal]')) {
      const reopen = state.reopenTournamentAfterCompile;
      state.reopenTournamentAfterCompile = false;
      closeModal();
      if (reopen) openModal('tournament-modal');
      return;
    }
    if (event.target.closest('[data-log-upload]')) { $('#log-file-input').value = ''; $('#log-file-input').click(); return; }
    const insightTab = event.target.closest('[data-insight-tab]');
    if (insightTab) { state.insightTab = insightTab.dataset.insightTab; renderInsight(); return; }
    const moveRow = event.target.closest('[data-move-index]');
    const branchButton = event.target.closest('[data-branch-index]');
    if (branchButton) { event.stopPropagation(); openBranch(Number(branchButton.dataset.branchIndex)); return; }
    if (moveRow) { setCursor(Number(moveRow.dataset.moveIndex)); return; }
    const deleteButton = event.target.closest('[data-delete-id]');
    if (deleteButton) { deleteHistoryGame(deleteButton.dataset.deleteId); return; }
    const deleteAlgorithmButton = event.target.closest('[data-delete-algo]');
    if (deleteAlgorithmButton && !deleteAlgorithmButton.disabled) { deleteAlgorithm(deleteAlgorithmButton.dataset.deleteAlgo); return; }
    const sourceButton = event.target.closest('[data-source-algo]');
    if (sourceButton && !sourceButton.disabled) {
      const link = document.createElement('a');
      link.href = `/api/algorithms/${encodeURIComponent(sourceButton.dataset.sourceAlgo)}/source`;
      link.download = '';
      document.body.append(link);
      link.click();
      link.remove();
      return;
    }
    if (event.target.closest('#export-algorithm-games')) { exportFilteredHistory(); return; }
    if (event.target.closest('#delete-filtered-games')) { deleteFilteredHistory(); return; }
    const replay = event.target.closest('[data-replay-id]');
    if (replay) { loadGame(replay.dataset.replayId, false); return; }
    const endgame = event.target.closest('[data-endgame-id]');
    if (endgame) { loadGame(endgame.dataset.endgameId, true); return; }
    const test = event.target.closest('[data-test-algo]');
    if (test) {
      state.setupMode = 'human'; state.setupHumanColor = 2; state.setupAlgo[1] = test.dataset.testAlgo;
      renderSetup(); switchView('arena'); toast(`已载入 ${algoName(test.dataset.testAlgo)}，你执白。`); return;
    }
    const match = event.target.closest('[data-match-algo]');
    if (match) {
      state.setupMode = 'ai'; state.setupAlgo[1] = match.dataset.matchAlgo;
      state.setupAlgo[2] = state.algorithms.find(a => a.id !== match.dataset.matchAlgo)?.id || match.dataset.matchAlgo;
      renderSetup(); switchView('arena'); return;
    }
  });
  document.addEventListener('change', event => {
    const pick = event.target.closest('[data-pick-algo]');
    if (pick) {
      const id = pick.dataset.pickAlgo;
      const selected = state.tournamentDraft.selected;
      const index = selected.indexOf(id);
      if (pick.checked && index < 0) selected.push(id);
      if (!pick.checked && index >= 0) selected.splice(index, 1);
      renderTournamentPicker();
      return;
    }
    if (event.target.id === 'tournament-games') {
      state.tournamentDraft.gamesPerPair = Number(event.target.value);
      renderTournamentPicker();
      return;
    }
    if (event.target.id === 'tournament-parallel') {
      state.tournamentDraft.parallelism = Number(event.target.value) || 1;
      renderTournamentPicker();
      return;
    }
    const select = event.target.closest('[data-algo-select]');
    if (select) {
      const target = select.dataset.context === 'setup' ? state.setupAlgo : state.branchAlgo;
      target[Number(select.dataset.algoSelect)] = select.value;
    }
    if (event.target.id === 'human-color') { state.setupHumanColor = Number(event.target.value); renderSetup(); }
    if (event.target.id === 'branch-human-color') { state.branchHumanColor = Number(event.target.value); renderBranch(); }
  });
  document.addEventListener('click', event => {
    if (event.target.closest('#start-game')) startNewGame();
    if (event.target.closest('#overlay-start')) { startNewGame(); }
    if (event.target.closest('#swap-algorithms')) { [state.setupAlgo[1], state.setupAlgo[2]] = [state.setupAlgo[2], state.setupAlgo[1]]; renderSetup(); }
    if (event.target.closest('#reset-setup')) { stopAuto(); state.setupMode = 'human'; state.setupHumanColor = 1; state.setupAlgo = { 1: state.algorithms[0]?.id || '', 2: state.algorithms[0]?.id || '' }; renderSetup(); }
    if (event.target.closest('#resign-game')) resignHuman();
  });
  $('#cpp-file-input').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    prepareAlgorithmUpload(file);
  });
  $('#confirm-algorithm-upload').addEventListener('click', () => {
    if (!state.pendingUpload) { toast('请选择 C++ 源文件。', 'error'); return; }
    const name = $('#algorithm-name').value.trim();
    if (!name) { toast('请为算法填写名称。', 'error'); $('#algorithm-name').focus(); return; }
    uploadCpp(state.pendingUpload.file, name);
  });
  $('#algorithm-name').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); $('#confirm-algorithm-upload').click(); }
  });
  $('#log-file-input').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    state.logFilename = file.name;
    $('#log-text').value = await file.text();
    $('#log-dropzone strong').textContent = file.name;
    $('#log-dropzone span').textContent = `${formatBytes(file.size)} · 内容已载入，可直接导入`;
  });
  $('#confirm-import').addEventListener('click', importLog);
  $('#confirm-branch').addEventListener('click', confirmBranch);
  const learnFilter = $('#learn-filter');
  if (learnFilter) learnFilter.addEventListener('input', event => { state.learnFilter = event.target.value; renderLearnView(); });
  const learnClear = () => { if (!state.learnFilter) renderLearnView(); };
  if (learnFilter) learnFilter.addEventListener('search', learnClear);
  $('#branch-cursor').addEventListener('input', event => {
    state.branchCursor = Number(event.target.value);
    const move = state.branchCursor ? state.game.moves[state.branchCursor - 1] : null;
    $('#branch-cursor-label').textContent = move ? `第 ${state.branchCursor} 手 (${move.row},${move.col})` : '初始四子';
    $('#branch-position > span').textContent = `${state.branchCursor} / ${state.game.moves.length} 手`;
  });
  $('#open-branch').addEventListener('click', () => openBranch());
  $('#branch-current').addEventListener('click', () => openBranch());
  $('#export-game').addEventListener('click', () => { if (state.game) window.location.href = `/api/games/${state.game.id}/export`; });
  $('#timeline').addEventListener('input', event => setCursor(Number(event.target.value)));
  $('#replay-first').addEventListener('click', () => setCursor(0));
  $('#replay-prev').addEventListener('click', () => setCursor(state.cursor - 1));
  $('#replay-next').addEventListener('click', () => setCursor(state.cursor + 1));
  $('#replay-last').addEventListener('click', () => setCursor(state.game?.moves.length || 0));
  $('#back-latest').addEventListener('click', () => setCursor(state.game?.moves.length || 0));
  $('#replay-play').addEventListener('click', toggleReplay);
  $('#step-ai').addEventListener('click', () => { stopAuto(); runAiTurn(); });
  $('#auto-ai').addEventListener('click', () => {
    if (state.auto) { stopAuto(); renderPlayback(); }
    else { state.auto = true; renderPlayback(); runAiTurn(); }
  });
  canvas.addEventListener('mousemove', event => { state.hover = eventToCell(event); drawBoard(); });
  canvas.addEventListener('mouseleave', () => { state.hover = null; drawBoard(); });
  canvas.addEventListener('click', event => { const cell = eventToCell(event); if (cell) humanMove(cell.row, cell.col); });
  $('#modal-backdrop').addEventListener('click', event => { if (event.target === $('#modal-backdrop')) closeModal(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeModal();
    if (state.view === 'arena' && $('#modal-backdrop').classList.contains('hidden')) {
      if (event.key === 'ArrowLeft') setCursor(state.cursor - 1);
      if (event.key === 'ArrowRight') setCursor(state.cursor + 1);
    }
  });
  ['history-search', 'history-mode', 'history-result', 'history-algorithm'].forEach(id => $( `#${id}`).addEventListener('input', renderHistory));
  new ResizeObserver(drawBoard).observe(canvas.parentElement);
}

async function resignHuman() {
  if (!state.game || state.game.status !== 'playing') return;
  const turn = currentColor(state.game);
  const turnPlayer = currentPlayer(state.game, turn);
  const color = turnPlayer?.type === 'human' ? turn : state.game.black.type === 'human' ? 1 : 2;
  if (!window.confirm(`确认以${COLOR_NAME[color]}身份认输？原对局会保留。`)) return;
  try {
    const { game } = await api(`/api/games/${state.game.id}/resign`, { method: 'POST', body: JSON.stringify({ color }) });
    setGame(game); onGameEnded(game);
  } catch (error) { toast(error.message, 'error'); }
}

async function init() {
  bindEvents(); renderOpeningDemo(); renderAll(); renderHistory();
  const [initialView, ...hashRest] = location.hash.replace('#', '').split('&');
  if (VIEWS.includes(initialView) && initialView !== 'arena') switchView(initialView);
  const hashParams = new URLSearchParams(hashRest.join('&'));
  if (initialView === 'learn' && hashParams.get('lesson')) {
    state.learnLesson = hashParams.get('lesson');
    renderLearnView();
  }
  const deepGame = hashParams.get('game');
  if (deepGame) {
    try {
      await loadGame(deepGame);
      if (hashParams.get('at') === 'last' && state.game) setGame(state.game, state.game.moves.length);
    } catch {}
  }
  try {
    const health = await api('/api/health');
    $('#compiler-status').textContent = health.compiler ? health.compiler.split('(')[0].trim() : '未检测到 g++';
    if (!health.compiler) toast('未检测到 g++，算法编译暂不可用。', 'error', 8000);
    await Promise.all([loadAlgorithms(), loadHistory(false)]);
  } catch (error) {
    $('#compiler-status').textContent = '本地服务连接失败';
    toast(`无法连接本地服务：${error.message}`, 'error', 8000);
  }
  renderAll();
}

init();

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const RUNTIME_DIR = path.join(ROOT, 'runtime');
const ALGORITHM_DIR = path.join(RUNTIME_DIR, 'algorithms');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const ALGORITHMS_FILE = path.join(DATA_DIR, 'algorithms.json');
const TOURNAMENTS_FILE = path.join(DATA_DIR, 'tournaments.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4173);
const BOARD_SIZE = 12;
const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const START_TIMEOUT_MS = 1000;
const TURN_TIMEOUT_MS = 2000;
const TOTAL_TIMEOUT_MS = 90000;
const DEFAULT_COMPILE_TIMEOUT_MS = 180000;
const COMPILE_TIMEOUT_MS = (() => {
  const configured = Number(process.env.COMPILE_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 1000 ? configured : DEFAULT_COMPILE_TIMEOUT_MS;
})();
const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';
const INITIAL = Object.freeze([
  Object.freeze({ row: 5, col: 6, color: 1 }),
  Object.freeze({ row: 6, col: 5, color: 1 }),
  Object.freeze({ row: 5, col: 5, color: 2 }),
  Object.freeze({ row: 6, col: 6, color: 2 })
]);
const RAPFI_TURN_MS = (() => {
  const configured = Number(process.env.RAPFI_TURN_MS);
  if (!Number.isFinite(configured) || configured < 100) return 1400;
  return Math.min(Math.round(configured), TURN_TIMEOUT_MS - 300);
})();
const MAX_PARALLELISM = 4;

function normalizeParallelism(value, fallback = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(MAX_PARALLELISM, Math.round(number)));
}

const BUILT_INS = [
  { id: 'builtin-dssbrain', name: 'DSsBrain', filename: 'DSsBrain.cpp' },
  {
    id: 'builtin-rapfi',
    name: 'Rapfi 250615',
    filename: 'pbrain-rapfi.exe',
    engine: {
      dir: 'builtin/rapfi',
      exe: 'pbrain-rapfi.exe',
      source: 'rapfi-250615-src.zip',
      turnMs: RAPFI_TURN_MS,
      startTimeoutMs: 12000
    }
  }
];

const games = new Map();
const algorithms = new Map();
const tournaments = new Map();
const runtimes = new Map();
const tournamentWorkers = new Map();
let nextGameNo = 1;
let historyWriteQueue = Promise.resolve();
let tournamentWriteQueue = Promise.resolve();
let algorithmWriteQueue = Promise.resolve();
let builtInPromise = null;
let compilerPromise = null;
let publicRealPathPromise = null;

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

class EngineError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

function now() {
  return new Date().toISOString();
}

function colorKey(color) {
  return color === 1 ? 'black' : 'white';
}

function otherColor(color) {
  return color === 1 ? 2 : 1;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

async function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const data = JSON.stringify(value, null, 2) + '\n';
  await fsp.writeFile(temporary, data, 'utf8');
  await fsp.rename(temporary, file);
}

function historySnapshot() {
  return {
    schema: 'gomoku-arena-history-v1',
    nextGameNo,
    games: Array.from(games.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  };
}

function persistHistory() {
  const snapshot = historySnapshot();
  historyWriteQueue = historyWriteQueue.catch(() => {}).then(() => atomicWrite(HISTORY_FILE, snapshot));
  return historyWriteQueue;
}

function persistAlgorithms() {
  const snapshot = {
    schema: 'gomoku-arena-algorithms-v1',
    algorithms: Array.from(algorithms.values())
  };
  algorithmWriteQueue = algorithmWriteQueue.catch(() => {}).then(() => atomicWrite(ALGORITHMS_FILE, snapshot));
  return algorithmWriteQueue;
}

function tournamentSnapshot() {
  return {
    schema: 'gomoku-arena-tournaments-v1',
    tournaments: Array.from(tournaments.values())
  };
}

function persistTournaments() {
  const snapshot = tournamentSnapshot();
  tournamentWriteQueue = tournamentWriteQueue.catch(() => {}).then(() => atomicWrite(TOURNAMENTS_FILE, snapshot));
  return tournamentWriteQueue;
}

async function loadState() {
  await Promise.all([
    fsp.mkdir(DATA_DIR, { recursive: true }),
    fsp.mkdir(ALGORITHM_DIR, { recursive: true }),
    fsp.mkdir(BACKUP_DIR, { recursive: true })
  ]);

  try {
    const saved = JSON.parse(await fsp.readFile(ALGORITHMS_FILE, 'utf8'));
    const list = Array.isArray(saved) ? saved : saved.algorithms;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (!isObject(item) || typeof item.id !== 'string' || typeof item.filename !== 'string') continue;
        algorithms.set(item.id, {
          id: item.id,
          name: String(item.name || item.id),
          filename: item.filename,
          size: finiteNumber(item.size),
          hash: String(item.hash || ''),
          builtIn: Boolean(item.builtIn),
          engine: isObject(item.engine) ? item.engine : undefined,
          createdAt: String(item.createdAt || now())
        });
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let changed = false;
  try {
    const saved = JSON.parse(await fsp.readFile(HISTORY_FILE, 'utf8'));
    const list = Array.isArray(saved) ? saved : saved.games;
    if (isObject(saved) && saved.nextGameNo) {
      nextGameNo = Math.max(nextGameNo, parseGameNo(saved.nextGameNo) || 0);
    }
    if (Array.isArray(list)) {
      for (const game of list) {
        if (!isObject(game) || typeof game.id !== 'string' || games.has(game.id)) continue;
        if (game.status === 'playing') {
          game.status = 'error';
          game.resultReason = 'server_restarted';
          game.error = {
            code: 'SERVER_RESTARTED',
            message: '服务重启后原算法进程已不存在，请从历史记录创建分支继续。',
            at: now()
          };
          game.updatedAt = now();
          changed = true;
        }
        games.set(game.id, game);
      }
      const unnumbered = Array.from(games.values())
        .filter(game => !parseGameNo(game.gameNo))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const game of unnumbered) {
        game.gameNo = allocateGameNo();
        changed = true;
      }
      const highest = Math.max(0, ...Array.from(games.values()).map(game => parseGameNo(game.gameNo)));
      nextGameNo = Math.max(nextGameNo, highest + 1);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (changed) await persistHistory();

  let tournamentsChanged = false;
  try {
    const saved = JSON.parse(await fsp.readFile(TOURNAMENTS_FILE, 'utf8'));
    const list = Array.isArray(saved) ? saved : saved.tournaments;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (!isObject(item) || typeof item.id !== 'string') continue;
        item.status = ['running', 'paused', 'finished'].includes(item.status) ? item.status : 'paused';
        if (item.status === 'running') {
          item.status = 'paused';
          tournamentsChanged = true;
        }
        item.participants = Array.isArray(item.participants) ? item.participants.filter(isObject) : [];
        item.matches = Array.isArray(item.matches) ? item.matches.filter(isObject) : [];
        for (const match of item.matches) {
          if (match.status === 'running') {
            match.status = 'pending';
            match.games = [];
            match.gameResults = [];
            match.winsA = 0;
            match.winsB = 0;
            match.progress = 0;
            match.startedAt = null;
            match.result = null;
            tournamentsChanged = true;
          }
        }
        item.gamesPerPair = [2, 4, 6, 8, 10].includes(item.gamesPerPair) ? item.gamesPerPair : 2;
        item.parallelism = normalizeParallelism(item.parallelism);
        tournaments.set(item.id, item);
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (tournamentsChanged) await persistTournaments();
}

function algorithmSourcePath(algorithm) {
  if (algorithm.engine) return path.join(ROOT, algorithm.engine.dir, algorithm.engine.source);
  return algorithm.builtIn
    ? path.join(ROOT, 'examples', algorithm.filename)
    : path.join(ALGORITHM_DIR, algorithm.id, algorithm.filename);
}

function algorithmExePath(algorithm) {
  if (algorithm.engine) return path.join(ROOT, algorithm.engine.dir, algorithm.engine.exe);
  return path.join(ALGORITHM_DIR, algorithm.id, `algorithm${EXE_SUFFIX}`);
}

function algorithmCwd(algorithm) {
  if (algorithm.engine) return path.join(ROOT, algorithm.engine.dir);
  return path.dirname(algorithmExePath(algorithm));
}

function publicAlgorithm(algorithm) {
  return {
    id: algorithm.id,
    name: algorithm.name,
    filename: algorithm.filename,
    sourceFilename: algorithm.engine ? algorithm.engine.source : algorithm.filename,
    engine: Boolean(algorithm.engine),
    size: algorithm.size,
    hash: algorithm.hash,
    builtIn: algorithm.builtIn,
    createdAt: algorithm.createdAt
  };
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    });
    killer.on('error', () => {
      try { child.kill('SIGKILL'); } catch {}
    });
  } else {
    try { child.kill('SIGKILL'); } catch {}
  }
}

async function runCompiler(sourcePath, exePath) {
  await fsp.mkdir(path.dirname(exePath), { recursive: true });
  const args = ['-O2', '-std=c++17', sourcePath, '-o', exePath];
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('g++', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    let output = '';
    let settled = false;
    const append = chunk => {
      if (output.length < 256 * 1024) output += chunk.toString('utf8');
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child);
      reject(new HttpError(400, 'COMPILE_TIMEOUT', `源码编译超过 ${Math.round(COMPILE_TIMEOUT_MS / 1000)} 秒${COMPILE_TIMEOUT_MS === DEFAULT_COMPILE_TIMEOUT_MS ? '（3 分钟）' : ''}。`, {
        compileLog: `${output}\nCompilation timed out after ${COMPILE_TIMEOUT_MS} ms.`.trim()
      }));
    }, COMPILE_TIMEOUT_MS);
    child.on('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new HttpError(500, 'COMPILER_UNAVAILABLE', `无法启动 g++：${error.message}`, {
        compileLog: output || error.message
      }));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const compileLog = output.trim();
      if (code === 0) {
        resolve(compileLog || 'Compilation successful.');
      } else {
        reject(new HttpError(400, 'COMPILE_FAILED', `g++ 编译失败（退出码 ${code ?? '未知'}${signal ? `，信号 ${signal}` : ''}）。`, {
          compileLog: compileLog || `g++ exited with code ${code ?? 'unknown'}.`
        }));
      }
    });
  });
}

async function ensureAlgorithmBuilt(algorithm) {
  if (algorithm.engine) {
    const exePath = algorithmExePath(algorithm);
    let stat = null;
    try {
      stat = await fsp.stat(exePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (stat && stat.isFile() && stat.size > 0) return;
    throw new HttpError(500, 'BUILTIN_ENGINE_MISSING',
      `内置引擎文件缺失：${algorithm.engine.dir}/${algorithm.engine.exe}，请重新解压完整发行包。`);
  }
  const sourcePath = algorithmSourcePath(algorithm);
  const exePath = algorithmExePath(algorithm);
  try {
    const stat = await fsp.stat(exePath);
    if (stat.isFile() && stat.size > 0) return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await runCompiler(sourcePath, exePath);
}

async function ensureBuiltIns() {
  if (builtInPromise) return builtInPromise;
  builtInPromise = (async () => {
    for (const definition of BUILT_INS) {
      if (definition.engine) {
        const exePath = path.join(ROOT, definition.engine.dir, definition.engine.exe);
        let stat = null;
        try {
          stat = await fsp.stat(exePath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        if (!stat || !stat.isFile() || stat.size === 0) {
          throw new HttpError(500, 'BUILTIN_ENGINE_MISSING',
            `内置引擎缺少可执行文件 ${definition.engine.dir}/${definition.engine.exe}，请重新解压完整发行包。`);
        }
        const binary = await fsp.readFile(exePath);
        const hash = crypto.createHash('sha256').update(binary).digest('hex');
        let algorithm = algorithms.get(definition.id);
        if (!algorithm) {
          algorithm = { ...definition, size: binary.length, hash, builtIn: true, createdAt: now() };
          algorithms.set(definition.id, algorithm);
          await persistAlgorithms();
        } else {
          algorithm.engine = definition.engine;
          if (algorithm.hash !== hash || algorithm.size !== binary.length) {
            algorithm.hash = hash;
            algorithm.size = binary.length;
            await persistAlgorithms();
          }
        }
        continue;
      }
      const sourcePath = path.join(ROOT, 'examples', definition.filename);
      const source = await fsp.readFile(sourcePath);
      if (source.length > MAX_SOURCE_BYTES) {
        throw new HttpError(500, 'BUILTIN_TOO_LARGE', `${definition.filename} 超过 1 MiB。`);
      }
      const hash = crypto.createHash('sha256').update(source).digest('hex');
      let algorithm = algorithms.get(definition.id);
      const previousHash = algorithm ? algorithm.hash : null;
      if (!algorithm) {
        algorithm = {
          ...definition,
          size: source.length,
          hash,
          builtIn: true,
          createdAt: now()
        };
        algorithms.set(definition.id, algorithm);
        await persistAlgorithms();
      } else if (algorithm.hash !== hash || algorithm.size !== source.length) {
        algorithm.hash = hash;
        algorithm.size = source.length;
        await persistAlgorithms();
      }
      const exePath = algorithmExePath(algorithm);
      let rebuild = true;
      try {
        rebuild = !(await fsp.stat(exePath)).isFile();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (rebuild || previousHash !== hash) await runCompiler(sourcePath, exePath);
    }
  })().catch(error => {
    builtInPromise = null;
    throw error;
  });
  return builtInPromise;
}

function getCompilerVersion() {
  if (!compilerPromise) {
    compilerPromise = new Promise(resolve => {
      let child;
      try {
        child = spawn('g++', ['--version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        resolve(null);
        return;
      }
      let output = '';
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        killProcessTree(child);
        finish(null);
      }, 3000);
      child.stdout.on('data', chunk => { output += chunk.toString('utf8'); });
      child.on('error', () => finish(null));
      child.on('close', code => finish(code === 0 ? output.split(/\r?\n/)[0] || 'g++' : null));
    });
  }
  return compilerPromise;
}

function safeFilename(filename) {
  let base = path.basename(String(filename || 'algorithm.cpp')).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') base = 'algorithm.cpp';
  if (!/\.(?:cpp|cc|cxx)$/i.test(base)) base += '.cpp';
  return base.slice(-120);
}

async function uploadAlgorithm(body) {
  if (!isObject(body) || typeof body.source !== 'string' || !body.source.trim()) {
    throw new HttpError(400, 'INVALID_SOURCE', 'source 必须是非空 C++ 源码字符串。');
  }
  const size = Buffer.byteLength(body.source, 'utf8');
  if (size > MAX_SOURCE_BYTES) {
    throw new HttpError(400, 'SOURCE_TOO_LARGE', 'C++ 源码不能超过 1 MiB。');
  }
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) throw new HttpError(400, 'INVALID_NAME', 'name 不能为空。');
  const id = `algo-${crypto.randomUUID()}`;
  const filename = safeFilename(body.filename);
  const directory = path.join(ALGORITHM_DIR, id);
  const sourcePath = path.join(directory, filename);
  const exePath = path.join(directory, `algorithm${EXE_SUFFIX}`);
  await fsp.mkdir(directory, { recursive: true });
  await fsp.writeFile(sourcePath, body.source, { encoding: 'utf8', flag: 'wx' });
  let compileLog;
  try {
    compileLog = await runCompiler(sourcePath, exePath);
  } catch (error) {
    await fsp.rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  const algorithm = {
    id,
    name,
    filename,
    size,
    hash: crypto.createHash('sha256').update(body.source, 'utf8').digest('hex'),
    builtIn: false,
    createdAt: now()
  };
  algorithms.set(id, algorithm);
  await persistAlgorithms();
  return { algorithm: publicAlgorithm(algorithm), compileLog };
}

async function deleteAlgorithm(id) {
  const algorithm = algorithms.get(id);
  if (!algorithm) throw new HttpError(404, 'ALGORITHM_NOT_FOUND', `未找到算法 ${id}。`);
  if (algorithm.builtIn) {
    throw new HttpError(403, 'BUILTIN_PROTECTED', '内置算法由 examples 目录提供，不能删除。');
  }
  const active = Array.from(games.values()).find(game =>
    game.status === 'playing' && [game.black, game.white].some(player => player.algorithmId === id)
  );
  if (active) {
    throw new HttpError(409, 'ALGORITHM_IN_USE', `算法正在对局“${active.title}”中使用，请先结束、认输或删除该对局。`);
  }
  algorithms.delete(id);
  await persistAlgorithms();
  await fsp.rm(path.join(ALGORITHM_DIR, id), { recursive: true, force: true }).catch(() => {});
  return id;
}

async function resolveAlgorithm(id) {
  if (typeof id !== 'string' || !id) {
    throw new HttpError(400, 'ALGORITHM_REQUIRED', '算法玩家必须提供 algorithmId。');
  }
  if (BUILT_INS.some(item => item.id === id)) await ensureBuiltIns();
  const algorithm = algorithms.get(id);
  if (!algorithm) throw new HttpError(404, 'ALGORITHM_NOT_FOUND', `未找到算法 ${id}。`);
  await ensureAlgorithmBuilt(algorithm);
  return algorithm;
}

function tournamentParticipant(tournament, id) {
  return tournament.participants.find(item => item.id === id) || null;
}

function tournamentMatchName(tournament, match, side) {
  const participant = tournamentParticipant(tournament, side === 'a' ? match.a : match.b);
  return participant ? participant.name : '未知算法';
}

function tournamentStandings(tournament) {
  const rows = tournament.participants.map(participant => {
    let wins = 0, losses = 0, draws = 0, gameWins = 0, gameLosses = 0;
    let latest = null;
    for (const match of tournament.matches) {
      if (match.status !== 'done') continue;
      const side = match.a === participant.id ? 'a' : match.b === participant.id ? 'b' : null;
      if (!side) continue;
      if (match.result === 'draw') draws += 1;
      else if (match.result === side) wins += 1;
      else losses += 1;
      gameWins += side === 'a' ? match.winsA : match.winsB;
      gameLosses += side === 'a' ? match.winsB : match.winsA;
      if (!latest || String(match.finishedAt || '') > String(latest.finishedAt || '')) latest = match;
    }
    return {
      id: participant.id,
      name: participant.name,
      algorithmId: participant.algorithmId,
      addedAt: participant.addedAt,
      wins,
      losses,
      draws,
      played: wins + losses + draws,
      points: wins * 3 + draws,
      gameWins,
      gameLosses,
      lastGameId: latest && latest.games.length ? latest.games[latest.games.length - 1] : null
    };
  });
  rows.sort((a, b) =>
    b.points - a.points
    || b.wins - a.wins
    || (b.gameWins - b.gameLosses) - (a.gameWins - a.gameLosses)
    || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  let rank = 0;
  let previousKey = null;
  rows.forEach((row, index) => {
    const key = `${row.points}|${row.wins}|${row.gameWins - row.gameLosses}`;
    if (key !== previousKey) {
      rank = index + 1;
      previousKey = key;
    }
    row.rank = rank;
  });
  return rows;
}

function tournamentTiming(tournament) {
  const parallelism = normalizeParallelism(tournament.parallelism);
  const totalGames = tournament.matches.length * tournament.gamesPerPair;
  let doneGames = 0;
  let timedGames = 0;
  let timedMs = 0;
  for (const match of tournament.matches) {
    for (const result of Array.isArray(match.gameResults) ? match.gameResults : []) {
      doneGames += 1;
      const duration = Number(result.durationMs);
      if (Number.isFinite(duration) && duration > 0) {
        timedGames += 1;
        timedMs += duration;
      }
    }
  }
  const averageGameMs = timedGames ? Math.round(timedMs / timedGames) : null;
  const remainingGames = Math.max(0, totalGames - doneGames);
  const etaMs = remainingGames === 0
    ? 0
    : (averageGameMs ? Math.round(remainingGames * averageGameMs / parallelism) : null);
  return { parallelism, totalGames, doneGames, remainingGames, averageGameMs, etaMs };
}

function tournamentMatchSummary(tournament, match) {
  return {
    id: match.id,
    a: tournamentMatchName(tournament, match, 'a'),
    b: tournamentMatchName(tournament, match, 'b'),
    games: Array.isArray(match.gameResults) ? match.gameResults.length : 0,
    progress: Number(match.progress) || 0,
    winsA: match.winsA,
    winsB: match.winsB
  };
}

function publicTournament(tournament) {
  return {
    id: tournament.id,
    name: tournament.name,
    status: tournament.status,
    gamesPerPair: tournament.gamesPerPair,
    parallelism: normalizeParallelism(tournament.parallelism),
    timing: tournamentTiming(tournament),
    createdAt: tournament.createdAt,
    updatedAt: tournament.updatedAt,
    participants: tournament.participants.map(item => ({ ...item })),
    standings: tournamentStandings(tournament),
    progress: {
      matches: tournament.matches.length,
      done: tournament.matches.filter(match => match.status === 'done').length,
      pending: tournament.matches.filter(match => match.status === 'pending').length,
      running: tournament.matches.filter(match => match.status === 'running').length,
      error: tournament.matches.filter(match => match.status === 'error').length
    },
    currentMatch: (() => {
      const running = tournament.matches.find(match => match.status === 'running');
      return running ? tournamentMatchSummary(tournament, running) : null;
    })(),
    currentMatches: tournament.matches
      .filter(match => match.status === 'running')
      .map(match => tournamentMatchSummary(tournament, match)),
    matches: tournament.matches.map(match => ({
      id: match.id,
      a: match.a,
      b: match.b,
      aName: tournamentMatchName(tournament, match, 'a'),
      bName: tournamentMatchName(tournament, match, 'b'),
      status: match.status,
      result: match.result,
      winsA: match.winsA,
      winsB: match.winsB,
      progress: Number(match.progress) || 0,
      games: [...match.games],
      gameResults: Array.isArray(match.gameResults) ? match.gameResults.map(item => ({ ...item })) : [],
      error: match.error || null,
      startedAt: match.startedAt || null,
      finishedAt: match.finishedAt || null
    }))
  };
}

function tournamentSummary(tournament) {
  const standings = tournamentStandings(tournament);
  const done = tournament.matches.filter(match => match.status === 'done').length;
  return {
    id: tournament.id,
    name: tournament.name,
    status: tournament.status,
    participantCount: tournament.participants.length,
    gamesPerPair: tournament.gamesPerPair,
    leader: done > 0 && standings[0] ? { name: standings[0].name, points: standings[0].points } : null,
    progress: {
      matches: tournament.matches.length,
      done
    },
    createdAt: tournament.createdAt,
    updatedAt: tournament.updatedAt
  };
}

function getTournament(id) {
  const tournament = tournaments.get(id);
  if (!tournament) throw new HttpError(404, 'TOURNAMENT_NOT_FOUND', `未找到排位赛 ${id}。`);
  return tournament;
}

function createTournamentPairings(tournament, participant) {
  for (const other of tournament.participants) {
    if (other.id === participant.id) continue;
    const exists = tournament.matches.some(match =>
      (match.a === participant.id && match.b === other.id)
      || (match.a === other.id && match.b === participant.id));
    if (exists) continue;
    tournament.matches.push({
      id: `match-${crypto.randomUUID()}`,
      a: participant.id,
      b: other.id,
      status: 'pending',
      games: [],
      winsA: 0,
      winsB: 0,
      result: null,
      error: null,
      createdAt: now(),
      startedAt: null,
      finishedAt: null
    });
  }
}

async function createTournament(body) {
  if (!isObject(body)) throw new HttpError(400, 'INVALID_BODY', '请求体必须是 JSON 对象。');
  const name = String(body.name || '').trim().slice(0, 120);
  if (!name) throw new HttpError(400, 'INVALID_NAME', '赛事名称不能为空。');
  const gamesPerPair = [2, 4, 6, 8, 10].includes(body.gamesPerPair) ? body.gamesPerPair : 2;
  const ids = Array.isArray(body.algorithmIds)
    ? [...new Set(body.algorithmIds.filter(id => typeof id === 'string' && id))]
    : [];
  if (ids.length < 2) throw new HttpError(400, 'NOT_ENOUGH_ALGORITHMS', '排位赛至少需要两个算法。');
  const participants = [];
  for (const id of ids) {
    const algorithm = await resolveAlgorithm(id);
    if (participants.some(item => item.name.toLowerCase() === algorithm.name.toLowerCase())) {
      throw new HttpError(409, 'DUPLICATE_PARTICIPANT_NAME', `算法名称“${algorithm.name}”重复，请先重命名或只选择其中一个。`);
    }
    participants.push({
      id: `p-${crypto.randomUUID()}`,
      name: algorithm.name,
      algorithmId: algorithm.id,
      addedAt: now()
    });
  }
  const tournament = {
    id: `tour-${crypto.randomUUID()}`,
    name,
    status: 'running',
    gamesPerPair,
    parallelism: normalizeParallelism(body.parallelism),
    createdAt: now(),
    updatedAt: now(),
    participants,
    matches: []
  };
  for (const participant of tournament.participants) createTournamentPairings(tournament, participant);
  tournaments.set(tournament.id, tournament);
  await persistTournaments();
  ensureTournamentWorker(tournament);
  return publicTournament(tournament);
}

async function addTournamentParticipant(tournament, body) {
  const algorithmId = String(isObject(body) ? body.algorithmId || '' : '').trim();
  if (!algorithmId) throw new HttpError(400, 'ALGORITHM_REQUIRED', '请选择要加入排位赛的算法。');
  if (tournament.participants.some(item => item.algorithmId === algorithmId)) {
    throw new HttpError(409, 'ALREADY_PARTICIPANT', '该算法已在本赛事中。');
  }
  const algorithm = await resolveAlgorithm(algorithmId);
  if (tournament.participants.some(item => item.name.toLowerCase() === algorithm.name.toLowerCase())) {
    throw new HttpError(409, 'DUPLICATE_PARTICIPANT_NAME', `已有同名算法“${algorithm.name}”参赛，请先在上传时为算法命名以区分。`);
  }
  const participant = {
    id: `p-${crypto.randomUUID()}`,
    name: algorithm.name,
    algorithmId: algorithm.id,
    addedAt: now()
  };
  tournament.participants.push(participant);
  createTournamentPairings(tournament, participant);
  tournament.updatedAt = now();
  if (tournament.status === 'finished') tournament.status = 'running';
  await persistTournaments();
  ensureTournamentWorker(tournament);
  return publicTournament(tournament);
}

async function removeTournamentParticipant(tournament, participantId) {
  const participant = tournamentParticipant(tournament, participantId);
  if (!participant) throw new HttpError(404, 'PARTICIPANT_NOT_FOUND', '该算法不在本赛事中。');
  if (tournament.participants.length <= 1) {
    throw new HttpError(409, 'LAST_PARTICIPANT', '赛事至少要保留一个算法；如果不再需要这场赛事，请直接删除赛事。');
  }
  const removedMatches = tournament.matches.filter(match => match.a === participantId || match.b === participantId);
  const removedGames = removedMatches.reduce((total, match) => total + (Array.isArray(match.games) ? match.games.length : 0), 0);
  tournament.participants = tournament.participants.filter(item => item.id !== participantId);
  tournament.matches = tournament.matches.filter(match => match.a !== participantId && match.b !== participantId);
  tournament.updatedAt = now();
  if (tournament.participants.length < 2 && tournament.status !== 'paused') tournament.status = 'finished';
  await persistTournaments();
  return {
    tournament: publicTournament(tournament),
    removed: {
      participant: { id: participant.id, name: participant.name, algorithmId: participant.algorithmId },
      matches: removedMatches.length,
      games: removedGames
    }
  };
}

async function retryTournamentMatch(tournament, matchId) {
  const match = tournament.matches.find(item => item.id === matchId);
  if (!match) throw new HttpError(404, 'MATCH_NOT_FOUND', '未找到该场对阵。');
  if (match.status !== 'error') {
    throw new HttpError(409, 'MATCH_NOT_RETRYABLE', '只有异常中断的对阵可以重试。');
  }
  const discarded = {
    games: Array.isArray(match.gameResults) ? match.gameResults.length : 0,
    winsA: Number(match.winsA) || 0,
    winsB: Number(match.winsB) || 0
  };
  match.status = 'pending';
  match.progress = 0;
  match.winsA = 0;
  match.winsB = 0;
  match.games = [];
  match.gameResults = [];
  match.error = null;
  match.result = null;
  match.startedAt = null;
  match.finishedAt = null;
  if (tournament.status === 'finished') tournament.status = 'running';
  tournament.updatedAt = now();
  await persistTournaments();
  ensureTournamentWorker(tournament);
  return { tournament: publicTournament(tournament), discarded };
}

// 每个赛事维护若干“泳道”，每条泳道一次只打一场；总分并发数由 tournament.parallelism 控制。
function ensureTournamentWorker(tournament) {
  if (tournament.status !== 'running') return;
  const target = normalizeParallelism(tournament.parallelism);
  let state = tournamentWorkers.get(tournament.id);
  if (!state) {
    state = { lanes: 0 };
    tournamentWorkers.set(tournament.id, state);
  }
  while (state.lanes < target) {
    state.lanes += 1;
    runTournamentLane(tournament, state).catch(error => {
      console.error('排位赛调度异常：', error);
    });
  }
}

async function runTournamentLane(tournament, state) {
  try {
    while (true) {
      const current = tournaments.get(tournament.id);
      if (!current || current.status !== 'running') break;
      if (state.lanes > normalizeParallelism(current.parallelism)) break;
      const match = current.matches.find(item => item.status === 'pending');
      if (!match) break;
      try {
        await runTournamentMatch(current, match);
      } catch (error) {
        match.status = 'error';
        match.error = { message: error.message || String(error), at: now() };
        match.finishedAt = now();
        current.updatedAt = now();
        await persistTournaments();
      }
    }
  } finally {
    state.lanes -= 1;
    if (state.lanes <= 0) {
      tournamentWorkers.delete(tournament.id);
      const current = tournaments.get(tournament.id);
      if (current && current.status === 'running') {
        if (current.matches.some(item => item.status === 'pending')) {
          ensureTournamentWorker(current);
        } else {
          current.status = 'finished';
          current.updatedAt = now();
          await persistTournaments().catch(() => {});
        }
      }
    }
  }
}

async function runTournamentMatch(tournament, match) {
  const a = tournamentParticipant(tournament, match.a);
  const b = tournamentParticipant(tournament, match.b);
  if (!a || !b) {
    match.status = 'error';
    match.error = { message: '参赛算法记录缺失。', at: now() };
    return;
  }
  if (tournament.status !== 'running') return;
  match.status = 'running';
  match.startedAt = match.startedAt || now();
  match.games = Array.isArray(match.games) ? match.games : [];
  match.gameResults = Array.isArray(match.gameResults) ? match.gameResults : [];
  match.winsA = Number(match.winsA) || 0;
  match.winsB = Number(match.winsB) || 0;
  match.progress = Number(match.progress) || 0;
  tournament.updatedAt = now();
  await persistTournaments();

  for (let index = match.progress; index < tournament.gamesPerPair; index += 1) {
    if (tournament.status !== 'running') {
      match.status = 'pending';
      match.startedAt = null;
      tournament.updatedAt = now();
      await persistTournaments();
      return;
    }
    const aIsBlack = index % 2 === 0;
    const blackId = aIsBlack ? a.algorithmId : b.algorithmId;
    const whiteId = aIsBlack ? b.algorithmId : a.algorithmId;
    const gameStartedAt = Date.now();
    const game = await createGame({
      mode: 'ai',
      title: `${tournament.name} · ${a.name} vs ${b.name} · 第 ${index + 1}/${tournament.gamesPerPair} 局`,
      black: { type: 'algorithm', algorithmId: blackId },
      white: { type: 'algorithm', algorithmId: whiteId }
    });
    game.tournament = { id: tournament.id, name: tournament.name, matchId: match.id, round: index + 1 };
    await persistHistory();
    match.games.push(game.id);
    match.progress = index + 1;
    tournament.updatedAt = now();
    await persistTournaments();

    let guard = 0;
    while (game.status === 'playing' && guard < BOARD_SIZE * BOARD_SIZE * 2) {
      await algorithmTurn(game);
      guard += 1;
    }
    if (game.winner === 1 || game.winner === 2) {
      const winnerIsA = (game.winner === 1) === aIsBlack;
      if (winnerIsA) match.winsA += 1; else match.winsB += 1;
    }
    match.gameResults.push({
      id: game.id,
      winner: game.winner,
      aIsBlack,
      winnerIsA: game.winner ? (game.winner === 1) === aIsBlack : null,
      moves: game.moves.length,
      durationMs: Math.max(0, Date.now() - gameStartedAt),
      reason: game.resultReason || null,
      status: game.status
    });
    runtimes.delete(game.id);
    await persistTournaments();
    await new Promise(resolve => setTimeout(resolve, 120));
  }

  match.result = match.winsA > match.winsB ? 'a' : match.winsB > match.winsA ? 'b' : 'draw';
  match.status = 'done';
  match.finishedAt = now();
  tournament.updatedAt = now();
  await persistTournaments();
}

async function resolvePlayer(input, color) {  if (!isObject(input) || !['human', 'algorithm'].includes(input.type)) {
    throw new HttpError(400, 'INVALID_PLAYER', `${colorKey(color)}.type 必须是 human 或 algorithm。`);
  }
  if (input.type === 'human') {
    return {
      type: 'human',
      name: String(input.name || (color === 1 ? '人类黑方' : '人类白方')).slice(0, 100)
    };
  }
  const algorithm = await resolveAlgorithm(input.algorithmId);
  return {
    type: 'algorithm',
    algorithmId: algorithm.id,
    name: String(input.name || algorithm.name).slice(0, 100)
  };
}

function importedPlayer(input, color) {
  const value = isObject(input) ? input : {};
  const type = ['human', 'algorithm'].includes(value.type) ? value.type : 'human';
  const player = {
    type,
    name: String(value.name || (color === 1 ? '导入黑方' : '导入白方')).slice(0, 100)
  };
  if (type === 'algorithm') player.algorithmId = String(value.algorithmId || '');
  return player;
}

function makeSideStats() {
  return {
    moves: 0,
    totalMs: 0,
    maxElapsedMs: 0,
    algorithmTotalMs: 0,
    maxAlgorithmElapsedMs: 0
  };
}

function makeStats() {
  return { black: makeSideStats(), white: makeSideStats(), totalMs: 0, maxElapsedMs: 0 };
}

function makeBoard() {
  const board = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  for (const stone of INITIAL) board[stone.row][stone.col] = stone.color;
  return board;
}

function boardForMoves(moves) {
  const board = makeBoard();
  for (const move of moves) board[move.row][move.col] = move.color;
  return board;
}

function parseColor(value) {
  if (value === 1 || value === '1' || /^black$/i.test(value) || value === '黑') return 1;
  if (value === 2 || value === '2' || /^white$/i.test(value) || value === '白') return 2;
  return null;
}

function validateCoordinate(row, col, board) {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) {
    throw new HttpError(400, 'INVALID_COORDINATE', `坐标必须是 0 到 11 的整数，收到 (${row}, ${col})。`);
  }
  if (board[row][col] !== 0) {
    throw new HttpError(400, 'OCCUPIED', `坐标 (${row}, ${col}) 已有棋子。`);
  }
}

function hasFive(board, row, col, color) {
  const directions = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of directions) {
    let count = 1;
    for (const sign of [-1, 1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && board[r][c] === color) {
        count++;
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

function appendMove(game, data, emitEvent = true) {
  const key = colorKey(data.color);
  const side = game.stats[key];
  const elapsedMs = Math.round(finiteNumber(data.elapsedMs));
  const move = {
    row: data.row,
    col: data.col,
    color: data.color,
    source: ['human', 'algorithm', 'import'].includes(data.source) ? data.source : 'import',
    elapsedMs,
    totalMs: side.totalMs + elapsedMs,
    at: typeof data.at === 'string' && !Number.isNaN(Date.parse(data.at)) ? data.at : now()
  };
  game.moves.push(move);
  side.moves++;
  side.totalMs = move.totalMs;
  side.maxElapsedMs = Math.max(side.maxElapsedMs, elapsedMs);
  game.stats.totalMs = game.stats.black.totalMs + game.stats.white.totalMs;
  game.stats.maxElapsedMs = Math.max(game.stats.black.maxElapsedMs, game.stats.white.maxElapsedMs);
  game.updatedAt = now();
  game.turnStartedAt = game.updatedAt;
  if (emitEvent) game.events.push({ type: 'move', ...move });
  return move;
}

function outcomeAt(board, moves) {
  if (!moves.length) return null;
  const last = moves[moves.length - 1];
  if (hasFive(board, last.row, last.col, last.color)) {
    return { winner: last.color, resultReason: 'five_in_a_row' };
  }
  if (moves.length === BOARD_SIZE * BOARD_SIZE - INITIAL.length) {
    return { winner: 0, resultReason: 'draw' };
  }
  return null;
}

function initializeMoves(game, rawMoves) {
  if (!Array.isArray(rawMoves)) throw new HttpError(400, 'INVALID_MOVES', 'moves 必须是数组。');
  if (rawMoves.length > BOARD_SIZE * BOARD_SIZE - INITIAL.length) {
    throw new HttpError(400, 'TOO_MANY_MOVES', '动态着法数量超过棋盘容量。');
  }
  const board = makeBoard();
  let outcome = null;
  for (let index = 0; index < rawMoves.length; index++) {
    const raw = rawMoves[index];
    if (!isObject(raw)) throw new HttpError(400, 'INVALID_MOVE', `第 ${index + 1} 手不是对象。`);
    if (outcome) throw new HttpError(400, 'MOVES_AFTER_END', '终局之后不能再有着法。');
    const row = raw.row;
    const col = raw.col;
    try {
      validateCoordinate(row, col, board);
    } catch (error) {
      error.message = `第 ${index + 1} 手：${error.message}`;
      throw error;
    }
    const expected = index % 2 + 1;
    const color = raw.color === undefined || raw.color === null ? expected : parseColor(raw.color);
    if (color !== expected) {
      throw new HttpError(400, 'COLOR_ORDER', `第 ${index + 1} 手应由${expected === 1 ? '黑' : '白'}方落子。`);
    }
    appendMove(game, { ...raw, row, col, color }, false);
    board[row][col] = color;
    outcome = outcomeAt(board, game.moves);
  }
  return outcome;
}

function parseGameNo(value) {
  const match = /^(?:G|#)?0*(\d+)$/i.exec(String(value ?? '').trim());
  return match ? Number(match[1]) : 0;
}

function formatGameNo(value) {
  return `G${String(value).padStart(4, '0')}`;
}

function allocateGameNo(preferred = null) {
  const wanted = parseGameNo(preferred);
  const used = new Set(Array.from(games.values()).map(game => parseGameNo(game.gameNo)).filter(Boolean));
  if (wanted && !used.has(wanted)) return formatGameNo(wanted);
  while (used.has(nextGameNo)) nextGameNo += 1;
  const assigned = nextGameNo;
  nextGameNo += 1;
  return formatGameNo(assigned);
}

function baseGame({ title, mode, black, white, moves, parentId = null, branchFrom = null, gameNo = null }) {
  if (!['human', 'ai', 'local'].includes(mode)) {
    throw new HttpError(400, 'INVALID_MODE', "mode 必须是 'human'、'ai' 或 'local'。");
  }
  const timestamp = now();
  const game = {
    id: crypto.randomUUID(),
    gameNo: allocateGameNo(gameNo),
    title: String(title || `五子棋对局 ${timestamp.slice(0, 10)}`).slice(0, 160),
    mode,
    status: 'playing',
    winner: 0,
    resultReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    parentId,
    branchFrom,
    black,
    white,
    initial: INITIAL.map(stone => ({ ...stone })),
    moves: [],
    events: [],
    stats: makeStats(),
    error: null,
    turnStartedAt: timestamp
  };
  const outcome = initializeMoves(game, moves);
  if (outcome) {
    game.status = 'finished';
    game.winner = outcome.winner;
    game.resultReason = outcome.resultReason;
  }
  return game;
}

function runtimeFor(id) {
  let runtime = runtimes.get(id);
  if (!runtime) {
    runtime = { controllers: {}, queue: Promise.resolve(), initializing: false };
    runtimes.set(id, runtime);
  }
  return runtime;
}

function enqueueGame(game, operation) {
  const runtime = runtimeFor(game.id);
  const result = runtime.queue.then(operation, operation);
  runtime.queue = result.catch(() => {});
  return result;
}

function syncSessionStats(game, color, session) {
  const stats = game.stats[colorKey(color)];
  stats.algorithmTotalMs = session.totalMs;
  stats.maxAlgorithmElapsedMs = session.maxElapsedMs;
}

function finishReason(error) {
  switch (error.code) {
    case 'TURN_TIMEOUT': return 'turn_timeout';
    case 'TOTAL_TIMEOUT': return 'total_timeout';
    case 'ILLEGAL_MOVE': return 'illegal_move';
    case 'PROTOCOL_ERROR': return 'protocol_error';
    default: return 'crash';
  }
}

function gameError(error, color) {
  return {
    code: error.code || 'ENGINE_ERROR',
    message: error.message || String(error),
    color,
    at: now()
  };
}

async function closeRuntime(game, winner = game.winner) {
  const runtime = runtimeFor(game.id);
  const sessions = Object.values(runtime.controllers);
  runtime.controllers = {};
  await Promise.all(sessions.map(session => {
    const endField = winner === 0 ? 0 : (winner === session.color ? 1 : 2);
    return session.close(endField);
  }));
}

async function deleteGame(game) {
  return enqueueGame(game, async () => {
    await closeRuntime(game, game.winner);
    games.delete(game.id);
    runtimes.delete(game.id);
    await persistHistory();
    return game.id;
  });
}

async function finishGame(game, { status = 'finished', winner = 0, reason, error = null }) {
  if (game.status !== 'playing') return;
  game.status = status;
  game.winner = winner;
  game.resultReason = reason;
  game.error = error;
  game.updatedAt = now();
  game.events.push({
    type: status === 'finished' ? 'finished' : 'error',
    winner,
    reason,
    error,
    at: game.updatedAt
  });
  await closeRuntime(game, winner);
  await persistHistory();
}

async function finishByAlgorithmFault(game, color, error) {
  syncSessionStats(game, color, error.session || runtimeFor(game.id).controllers[color] || { totalMs: 0, maxElapsedMs: 0 });
  const normalized = error instanceof EngineError ? error : new EngineError('ENGINE_ERROR', error.message || String(error));
  normalized.session = normalized.session || runtimeFor(game.id).controllers[color];
  if (normalized.session) syncSessionStats(game, color, normalized.session);
  await finishGame(game, {
    winner: otherColor(color),
    reason: finishReason(normalized),
    error: gameError(normalized, color)
  });
}

class EngineSession {
  constructor(algorithm, game, color) {
    this.algorithm = algorithm;
    this.game = game;
    this.color = color;
    this.totalMs = 0;
    this.maxElapsedMs = 0;
    this.waiters = [];
    this.stderr = '';
    this.closing = false;
    this.exited = false;
    this.exitInfo = null;
    this.onExit = null;
    this.child = spawn(algorithmExePath(algorithm), [], {
      cwd: algorithmCwd(algorithm),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.child.stdin.on('error', error => {
      this.lastError = error;
      this.rejectWaiters(new EngineError('ENGINE_CLOSED', `算法 stdin 已关闭：${error.message}`, { session: this }));
    });
    this.child.stderr.on('data', chunk => {
      if (this.stderr.length < 65536) this.stderr += chunk.toString('utf8');
    });
    this.rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.rl.on('line', line => this.receiveLine(line));
    this.closed = new Promise(resolve => {
      this.child.once('close', (code, signal) => {
        this.exited = true;
        this.exitInfo = { code, signal };
        const error = this.failure || new EngineError('ENGINE_CLOSED', `算法进程已退出（code=${code}, signal=${signal}）。${this.stderr.trim()}`, {
          session: this,
          exitCode: code,
          signal
        });
        this.rejectWaiters(error);
        if (this.onExit) this.onExit(error);
        resolve();
      });
    });
    this.child.once('error', error => {
      this.lastError = error;
      this.rejectWaiters(new EngineError('ENGINE_CLOSED', `无法运行算法进程：${error.message}`, { session: this }));
    });
  }

  receiveLine(raw) {
    const line = raw.trim();
    if (!line) return;
    if (/^DEBUG(?:\s|$)/i.test(line)) {
      this.game.events.push({ type: 'algorithmDebug', color: this.color, message: line.replace(/^DEBUG\s?/i, ''), at: now() });
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    } else {
      this.failure = new EngineError('PROTOCOL_ERROR', `算法在未等待响应时输出：${line}`, { session: this });
      killProcessTree(this.child);
    }
  }

  rejectWaiters(error) {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  nextLine(timeoutMs) {
    if (this.failure) return Promise.reject(this.failure);
    if (this.exited) {
      return Promise.reject(new EngineError('ENGINE_CLOSED', `算法进程已退出。${this.stderr.trim()}`, { session: this }));
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        killProcessTree(this.child);
        reject(new EngineError('PROTOCOL_TIMEOUT', `等待算法输出超过 ${timeoutMs} ms。`, { session: this }));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  write(line) {
    if (this.exited || this.closing) {
      return Promise.reject(new EngineError('ENGINE_CLOSED', '算法进程不可写。', { session: this }));
    }
    return new Promise((resolve, reject) => {
      this.child.stdin.write(line, 'utf8', error => {
        if (error) reject(new EngineError('ENGINE_CLOSED', `写入算法失败：${error.message}`, { session: this }));
        else resolve();
      });
    });
  }

  async request(command, timeoutMs) {
    const response = this.nextLine(timeoutMs);
    try {
      await this.write(command);
    } catch (error) {
      this.rejectWaiters(error);
      await response.catch(() => {});
      throw error;
    }
    return response;
  }

  async start() {
    let line;
    try {
      line = await this.request(`START ${this.color}\n`, START_TIMEOUT_MS);
    } catch (error) {
      if (error.code === 'PROTOCOL_TIMEOUT') {
        error.code = 'START_TIMEOUT';
        error.message = 'START 握手超过 1 秒。';
      }
      error.session = this;
      throw error;
    }
    if (line !== 'OK') {
      throw new EngineError('PROTOCOL_ERROR', `START 应返回 OK，实际返回：${line}`, { session: this });
    }
  }

  async place(row, col) {
    await this.write(`PLACE ${row} ${col}\n`);
  }

  // 默认按协议逐手重放；引擎类会话可直接注入局面，见 RapfiSession。
  async synchronize(moves) {
    return synchronizeSession(this, moves);
  }

  async turn() {
    const remaining = TOTAL_TIMEOUT_MS - this.totalMs;
    if (remaining <= 0) {
      throw new EngineError('TOTAL_TIMEOUT', '算法总耗时已超过 90 秒。', { session: this });
    }
    const timeout = Math.min(TURN_TIMEOUT_MS, remaining);
    const started = Date.now();
    let line;
    try {
      line = await this.request('TURN\n', timeout);
    } catch (error) {
      const elapsed = Date.now() - started;
      this.totalMs += elapsed;
      this.maxElapsedMs = Math.max(this.maxElapsedMs, elapsed);
      if (error.code === 'PROTOCOL_TIMEOUT') {
        error.code = timeout < TURN_TIMEOUT_MS ? 'TOTAL_TIMEOUT' : 'TURN_TIMEOUT';
        error.message = timeout < TURN_TIMEOUT_MS ? '算法总耗时超过 90 秒。' : '单手提子超过 2 秒。';
      }
      error.session = this;
      error.elapsedMs = elapsed;
      throw error;
    }
    const elapsedMs = Date.now() - started;
    this.totalMs += elapsedMs;
    this.maxElapsedMs = Math.max(this.maxElapsedMs, elapsedMs);
    if (elapsedMs > TURN_TIMEOUT_MS) {
      throw new EngineError('TURN_TIMEOUT', `单手耗时 ${elapsedMs} ms，超过 2 秒。`, { session: this, elapsedMs });
    }
    if (this.totalMs > TOTAL_TIMEOUT_MS) {
      throw new EngineError('TOTAL_TIMEOUT', `算法总耗时 ${this.totalMs} ms，超过 90 秒。`, { session: this, elapsedMs });
    }
    const match = /^(-?\d+)\s+(-?\d+)$/.exec(line);
    if (!match) {
      throw new EngineError('PROTOCOL_ERROR', `TURN 应返回 row col，实际返回：${line}`, { session: this, elapsedMs });
    }
    return { row: Number(match[1]), col: Number(match[2]), elapsedMs, totalMs: this.totalMs };
  }

  async close(endField = 0) {
    if (this.exited) return;
    this.closing = true;
    this.rejectWaiters(new EngineError('ENGINE_CLOSED', '算法会话已关闭。', { session: this }));
    try {
      if (this.child.stdin.writable) this.child.stdin.end(`END ${endField}\n`);
    } catch {}
    const timer = setTimeout(() => killProcessTree(this.child), 300);
    await this.closed;
    clearTimeout(timer);
  }
}

// Rapfi 是独立引擎，说的是 Gomocup 协议；这一层把课程协议翻译过去。
// 参考 builtin/rapfi/README.md 与随包的 rapfi_12x12.py。
const RAPFI_MATCH_BUDGET_MS = 88500;

class RapfiSession extends EngineSession {
  constructor(algorithm, game, color) {
    super(algorithm, game, color);
    this.engine = algorithm.engine || {};
    this.turnMs = Math.max(100, Math.min(Number(this.engine.turnMs) || RAPFI_TURN_MS, TURN_TIMEOUT_MS - 300));
    this.history = INITIAL.map(item => ({ row: item.row, col: item.col, color: item.color }));
  }

  receiveLine(raw) {
    const line = raw.trim();
    if (!line) return;
    if (/^MESSAGE(?:\s|$)/i.test(line)) {
      this.game.events.push({
        type: 'algorithmDebug',
        color: this.color,
        message: line.replace(/^MESSAGE\s?/i, ''),
        at: now()
      });
      return;
    }
    super.receiveLine(line);
  }

  async start() {
    const timeout = Math.max(1000, Number(this.engine.startTimeoutMs) || 12000);
    const deadline = Date.now() + timeout;
    try {
      await this.write('INFO rule 0\nSTART 12\n');
      for (;;) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new EngineError('START_TIMEOUT', `Rapfi 启动握手超过 ${Math.round(timeout / 1000)} 秒。`, { session: this });
        }
        const line = await this.nextLine(remaining);
        if (line === 'OK') return;
        if (/^INFO(?:\s|$)/i.test(line)) continue;
        throw new EngineError('PROTOCOL_ERROR', `Rapfi 启动应返回 OK，实际返回：${line}`, { session: this });
      }
    } catch (error) {
      if (error.code === 'PROTOCOL_TIMEOUT') {
        error.code = 'START_TIMEOUT';
        error.message = 'Rapfi 启动握手超时。';
      }
      error.session = this;
      throw error;
    }
  }

  async place(row, col) {
    this.history.push({ row, col, color: otherColor(this.color) });
  }

  // 引擎接受整盘 BOARD，因此直接从历史注入局面，
  // 不必逐手重放（重放时迭代加深的停止时机会漂移，容易误判为 SYNC_MISMATCH）。
  async synchronize(moves) {
    this.history = INITIAL.map(item => ({ row: item.row, col: item.col, color: item.color }));
    for (const move of moves) {
      this.history.push({ row: move.row, col: move.col, color: move.color });
    }
    return 0;
  }

  boardCommand() {
    const lines = ['BOARD'];
    for (const stone of this.history) {
      lines.push(`${stone.row},${stone.col},${stone.color === this.color ? 1 : 2}`);
    }
    lines.push('DONE');
    return `${lines.join('\n')}\n`;
  }

  async turn() {
    const remaining = TOTAL_TIMEOUT_MS - this.totalMs;
    if (remaining <= 0) {
      throw new EngineError('TOTAL_TIMEOUT', '算法总耗时已超过 90 秒。', { session: this });
    }
    const matchLeft = Math.max(50, Math.min(RAPFI_MATCH_BUDGET_MS - this.totalMs, remaining));
    const waitTimeout = Math.max(500, Math.min(TURN_TIMEOUT_MS - 80, remaining + 500));
    const started = Date.now();
    let line;
    try {
      line = await this.request(
        `INFO timeout_turn ${this.turnMs}\nINFO time_left ${Math.round(matchLeft)}\n${this.boardCommand()}`,
        waitTimeout
      );
    } catch (error) {
      const elapsed = Date.now() - started;
      this.totalMs += elapsed;
      this.maxElapsedMs = Math.max(this.maxElapsedMs, elapsed);
      if (error.code === 'PROTOCOL_TIMEOUT') {
        error.code = waitTimeout < TURN_TIMEOUT_MS ? 'TOTAL_TIMEOUT' : 'TURN_TIMEOUT';
        error.message = waitTimeout < TURN_TIMEOUT_MS
          ? '算法总耗时超过 90 秒。'
          : `Rapfi 单手提子超过 ${Math.round(waitTimeout)} ms。`;
      }
      error.session = this;
      error.elapsedMs = elapsed;
      throw error;
    }
    const elapsedMs = Date.now() - started;
    this.totalMs += elapsedMs;
    this.maxElapsedMs = Math.max(this.maxElapsedMs, elapsedMs);
    const match = /^(\d+)\s*,\s*(\d+)$/.exec(line);
    if (!match) {
      throw new EngineError('PROTOCOL_ERROR', `Rapfi 应返回 row,col，实际返回：${line}`, { session: this, elapsedMs });
    }
    const row = Number(match[1]);
    const col = Number(match[2]);
    if (!(row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE)) {
      throw new EngineError('PROTOCOL_ERROR', `Rapfi 返回越界坐标 ${row},${col}。`, { session: this, elapsedMs });
    }
    if (elapsedMs > TURN_TIMEOUT_MS) {
      throw new EngineError('TURN_TIMEOUT', `单手耗时 ${elapsedMs} ms，超过 2 秒。`, { session: this, elapsedMs });
    }
    if (this.totalMs > TOTAL_TIMEOUT_MS) {
      throw new EngineError('TOTAL_TIMEOUT', `算法总耗时 ${this.totalMs} ms，超过 90 秒。`, { session: this, elapsedMs });
    }
    this.history.push({ row, col, color: this.color });
    return { row, col, elapsedMs, totalMs: this.totalMs };
  }

  async close() {
    if (this.exited) return;
    this.closing = true;
    this.rejectWaiters(new EngineError('ENGINE_CLOSED', '算法会话已关闭。', { session: this }));
    try {
      if (this.child.stdin.writable) this.child.stdin.end('END\n');
    } catch {}
    const timer = setTimeout(() => killProcessTree(this.child), 500);
    await this.closed;
    clearTimeout(timer);
  }
}

function createEngineSession(algorithm, game, color) {
  return algorithm.engine ? new RapfiSession(algorithm, game, color) : new EngineSession(algorithm, game, color);
}

async function synchronizeSession(session, moves) {
  let syncElapsed = 0;
  for (let index = 0; index < moves.length; index++) {
    const expected = moves[index];
    if (expected.color !== session.color) {
      await session.place(expected.row, expected.col);
      continue;
    }
    let actual;
    try {
      actual = await session.turn();
    } catch (error) {
      error.message = `同步第 ${index + 1} 手失败：${error.message}`;
      throw error;
    }
    syncElapsed += actual.elapsedMs;
    if (actual.row !== expected.row || actual.col !== expected.col) {
      const error = new HttpError(409, 'SYNC_MISMATCH',
        `同步第 ${index + 1} 手不一致：历史坐标为 (${expected.row}, ${expected.col})，算法实际返回 (${actual.row}, ${actual.col})。原始协议无法强制写入己方历史着法，请尝试原算法或从可复现步分支。`,
        {
          game: session.game,
          details: { moveIndex: index, expected: { row: expected.row, col: expected.col }, actual: { row: actual.row, col: actual.col } }
        });
      error.session = session;
      throw error;
    }
  }
  return syncElapsed;
}

function attachExitHandler(game, color, session) {
  session.onExit = error => {
    if (session.closing || game.status !== 'playing') return;
    enqueueGame(game, async () => {
      if (game.status === 'playing' && !runtimeFor(game.id).initializing) {
        await finishByAlgorithmFault(game, color, error);
      }
    }).catch(error => console.error('处理算法退出失败：', error));
  };
  if (session.exited && !session.closing && game.status === 'playing') {
    session.onExit(session.failure || new EngineError('ENGINE_CLOSED', '算法进程在初始化后已经退出。', { session }));
  }
}

async function createGame(options) {
  const black = await resolvePlayer(options.black, 1);
  const white = await resolvePlayer(options.white, 2);
  const game = baseGame({
    title: options.title,
    mode: options.mode,
    black,
    white,
    moves: options.moves || [],
    parentId: options.parentId || null,
    branchFrom: options.branchFrom ?? null
  });
  game.events.push({
    type: options.parentId ? 'branched' : 'created',
    parentId: game.parentId,
    branchFrom: game.branchFrom,
    at: now()
  });
  games.set(game.id, game);
  const runtime = runtimeFor(game.id);
  runtime.initializing = true;
  await persistHistory();
  if (game.status === 'finished') {
    runtime.initializing = false;
    return game;
  }

  let initializingColor = null;
  let session = null;
  try {
    for (const color of [1, 2]) {
      const player = color === 1 ? black : white;
      if (player.type !== 'algorithm') continue;
      initializingColor = color;
      const algorithm = algorithms.get(player.algorithmId);
      session = createEngineSession(algorithm, game, color);
      runtime.controllers[color] = session;
      await session.start();
      const syncElapsed = await session.synchronize(game.moves);
      syncSessionStats(game, color, session);
      game.events.push({ type: 'algorithmReady', color, algorithmId: algorithm.id, syncElapsedMs: syncElapsed, at: now() });
    }
  } catch (error) {
    if (error.code === 'SYNC_MISMATCH') {
      syncSessionStats(game, initializingColor, error.session || session);
      game.status = 'error';
      game.resultReason = 'sync_mismatch';
      game.error = gameError(error, initializingColor);
      game.updatedAt = now();
      game.events.push({ type: 'error', reason: 'sync_mismatch', error: game.error, at: game.updatedAt });
      await closeRuntime(game);
      await persistHistory();
      error.extra.game = game;
      throw error;
    }
    runtime.initializing = false;
    await finishByAlgorithmFault(game, initializingColor || 1, error);
    return game;
  }
  runtime.initializing = false;
  for (const color of [1, 2]) {
    const active = runtime.controllers[color];
    if (active) attachExitHandler(game, color, active);
  }
  await persistHistory();
  return game;
}

function currentColor(game) {
  return game.moves.length % 2 + 1;
}

function assertPlaying(game) {
  if (game.status !== 'playing') throw new HttpError(409, 'GAME_NOT_PLAYING', '对局已结束或处于错误状态。');
  if (runtimeFor(game.id).initializing) throw new HttpError(409, 'GAME_INITIALIZING', '对局仍在初始化算法进程。');
}

async function notifyOpponent(game, color, row, col) {
  const opponent = otherColor(color);
  const player = opponent === 1 ? game.black : game.white;
  if (player.type !== 'algorithm') return;
  const session = runtimeFor(game.id).controllers[opponent];
  if (!session) {
    throw new EngineError('ENGINE_CLOSED', '对手算法没有活动进程；导入记录请先创建分支。');
  }
  await session.place(row, col);
}

async function applyLiveMove(game, color, data) {
  const board = boardForMoves(game.moves);
  validateCoordinate(data.row, data.col, board);
  const move = appendMove(game, {
    row: data.row,
    col: data.col,
    color,
    source: data.source,
    elapsedMs: data.elapsedMs,
    at: now()
  });
  board[move.row][move.col] = color;
  const outcome = outcomeAt(board, game.moves);
  if (outcome) {
    await finishGame(game, { winner: outcome.winner, reason: outcome.resultReason });
    return move;
  }
  try {
    await notifyOpponent(game, color, move.row, move.col);
  } catch (error) {
    await finishByAlgorithmFault(game, otherColor(color), error);
    return move;
  }
  await persistHistory();
  return move;
}

async function humanMove(game, body) {
  return enqueueGame(game, async () => {
    assertPlaying(game);
    const color = currentColor(game);
    const player = color === 1 ? game.black : game.white;
    if (player.type !== 'human') throw new HttpError(409, 'NOT_HUMAN_TURN', '当前回合不是人类玩家。');
    if (!isObject(body)) throw new HttpError(400, 'INVALID_BODY', '请求体必须是 JSON 对象。');
    const started = Date.parse(game.turnStartedAt || game.updatedAt);
    const elapsedMs = Number.isFinite(started) ? Math.max(0, Date.now() - started) : 0;
    await applyLiveMove(game, color, { row: body.row, col: body.col, source: 'human', elapsedMs });
    return game;
  });
}

async function algorithmTurn(game) {
  return enqueueGame(game, async () => {
    assertPlaying(game);
    const color = currentColor(game);
    const player = color === 1 ? game.black : game.white;
    if (player.type !== 'algorithm') throw new HttpError(409, 'NOT_ALGORITHM_TURN', '当前回合不是算法玩家。');
    const session = runtimeFor(game.id).controllers[color];
    if (!session) {
      throw new HttpError(409, 'NO_ACTIVE_PROCESS', '该记录没有活动算法进程，请创建分支后继续。');
    }
    let move;
    try {
      move = await session.turn();
      syncSessionStats(game, color, session);
    } catch (error) {
      await finishByAlgorithmFault(game, color, error);
      return game;
    }
    const board = boardForMoves(game.moves);
    if (!Number.isInteger(move.row) || !Number.isInteger(move.col) || move.row < 0 || move.row >= BOARD_SIZE || move.col < 0 || move.col >= BOARD_SIZE || board[move.row][move.col] !== 0) {
      const error = new EngineError('ILLEGAL_MOVE', `算法返回非法落子 (${move.row}, ${move.col})。`, { session });
      await finishByAlgorithmFault(game, color, error);
      return game;
    }
    await applyLiveMove(game, color, { row: move.row, col: move.col, source: 'algorithm', elapsedMs: move.elapsedMs });
    return game;
  });
}

async function branchGame(original, body) {
  if (!isObject(body) || !Number.isInteger(body.cursor)) {
    throw new HttpError(400, 'INVALID_CURSOR', 'cursor 必须是整数。');
  }
  const snapshot = await enqueueGame(original, async () => {
    if (body.cursor < 0 || body.cursor > original.moves.length) {
      throw new HttpError(400, 'INVALID_CURSOR', `cursor 必须在 0 到 ${original.moves.length} 之间。`);
    }
    return clone(original.moves.slice(0, body.cursor));
  });
  return createGame({
    mode: body.mode,
    black: body.black,
    white: body.white,
    title: body.title || `${original.title} - 分支 ${body.cursor}`,
    moves: snapshot,
    parentId: original.id,
    branchFrom: body.cursor
  });
}

async function resignGame(game, body) {
  return enqueueGame(game, async () => {
    assertPlaying(game);
    const color = isObject(body) ? parseColor(body.color) : null;
    if (!color) throw new HttpError(400, 'INVALID_COLOR', 'color 必须是 1/2 或 black/white。');
    await finishGame(game, {
      winner: otherColor(color),
      reason: 'resign',
      error: { code: 'RESIGNED', message: `${color === 1 ? '黑' : '白'}方认输。`, color, at: now() }
    });
    return game;
  });
}

function parseTextLog(text) {
  const moves = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
    let line = lines[lineNumber].replace(/\/\/.*$/, '').replace(/#.*$/, '').replace(/;.*$/, '').trim();
    if (!line || /^DEBUG(?:\s|$)/i.test(line) || /^(?:START|END|OK)(?:\s|$)/i.test(line)) continue;
    line = line.replace(/^\d+\s*[.、)]\s*/, '');
    line = line.replace(/[,，:：]/g, ' ').trim();
    let match = /^(BLACK|WHITE|黑|白)\s+(-?\d+)\s+(-?\d+)\s*$/i.exec(line);
    if (match) {
      moves.push({ color: parseColor(match[1]), row: Number(match[2]), col: Number(match[3]) });
      continue;
    }
    match = /^(?:PLACE|TURN)\s+(-?\d+)\s+(-?\d+)\s*$/i.exec(line);
    if (match) {
      moves.push({ row: Number(match[1]), col: Number(match[2]) });
      continue;
    }
    match = /^(-?\d+)\s+(-?\d+)\s*$/.exec(line);
    if (match) {
      moves.push({ row: Number(match[1]), col: Number(match[2]) });
      continue;
    }
    throw new HttpError(400, 'INVALID_LOG_LINE', `无法解析日志第 ${lineNumber + 1} 行：${lines[lineNumber]}`);
  }
  return { moves };
}

function parseImport(log) {
  if (isObject(log) || Array.isArray(log)) return Array.isArray(log) ? { moves: log } : log;
  if (typeof log !== 'string') throw new HttpError(400, 'INVALID_LOG', 'log 必须是 JSON 对象或文本字符串。');
  const text = log.trim();
  if (!text) throw new HttpError(400, 'EMPTY_LOG', '导入日志不能为空。');
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? { moves: parsed } : parsed;
    } catch (error) {
      throw new HttpError(400, 'INVALID_IMPORT_JSON', `导入 JSON 无法解析：${error.message}`);
    }
  }
  return parseTextLog(text);
}

function parseReadablePlayer(value, color) {
  const fallback = { type: 'human', name: color === 1 ? '导入黑方' : '导入白方' };
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return fallback;
    const algorithm = /算法|AI|C\+\+/i.test(text) && !/人类|真人|本地玩家/.test(text);
    const name = text.replace(/[（(][^）)]*[）)]/g, '').replace(/\s*(算法|人类|真人|本地玩家)\s*$/i, '').trim();
    return { type: algorithm ? 'algorithm' : 'human', name: name || fallback.name, ...(algorithm ? { algorithmId: '' } : {}) };
  }
  if (!isObject(value)) return fallback;
  const rawType = String(value.类型 ?? value.type ?? '').trim();
  const algorithm = /^(算法|algorithm|ai|c\+\+)$/i.test(rawType);
  const name = String(value.名称 ?? value.name ?? fallback.name).trim() || fallback.name;
  const algorithmId = String(value.算法ID ?? value.algorithmId ?? '').trim();
  return algorithm
    ? { type: 'algorithm', name, ...(algorithmId ? { algorithmId } : { algorithmId: '' }) }
    : { type: 'human', name };
}

function readableMode(value) {
  const text = String(value ?? '').trim();
  if (['human', 'ai', 'local'].includes(text)) return text;
  if (/双人|本地双人/.test(text)) return 'local';
  if (/人机/.test(text)) return 'human';
  if (/算法|机机/.test(text)) return 'ai';
  return 'human';
}

function normalizeReadableGame(doc) {
  if (!isObject(doc)) return null;
  const hasRecord = Array.isArray(doc.记录) || Array.isArray(doc.着法);
  const hasMoves = Array.isArray(doc.moves);
  if (!hasRecord && !hasMoves) return null;
  let moves;
  if (hasRecord) {
    const lines = (doc.记录 || doc.着法).filter(line => typeof line === 'string');
    const parsed = parseTextLog(lines.join('\n'));
    moves = parsed.moves;
  } else {
    moves = doc.moves;
  }
  const elapsed = Array.isArray(doc.每手耗时毫秒) ? doc.每手耗时毫秒 : null;
  if (elapsed) {
    moves = moves.map((move, index) => {
      const index2 = index;
      const value = Number(elapsed[index2]);
      return Number.isFinite(value) && value >= 0 ? { ...move, elapsedMs: value } : move;
    });
  }
  const resultText = String(doc.结果 ?? '').trim();
  const explicitStatus = ['playing', 'finished', 'error'].includes(doc.status) ? doc.status : null;
  const status = explicitStatus
    || (/进行中/.test(resultText) ? 'playing' : /中断/.test(resultText) ? 'error' : 'finished');
  let winner = 0;
  if ([0, 1, 2].includes(doc.winner)) winner = doc.winner;
  else if (/黑方胜|黑胜/.test(resultText)) winner = 1;
  else if (/白方胜|白胜/.test(resultText)) winner = 2;
  return {
    gameNo: doc.对局编号 ?? doc.编号 ?? null,
    title: String(doc.标题 ?? doc.title ?? '').trim(),
    mode: readableMode(doc.模式 ?? doc.mode),
    black: parseReadablePlayer(doc.黑方 ?? doc.black, 1),
    white: parseReadablePlayer(doc.白方 ?? doc.white, 2),
    moves,
    parentId: typeof (doc.父对局ID ?? doc.parentId) === 'string' ? (doc.父对局ID ?? doc.parentId) : null,
    branchFrom: Number.isInteger(doc.分支手数 ?? doc.branchFrom) ? (doc.分支手数 ?? doc.branchFrom) : null,
    status,
    winner,
    resultReason: typeof (doc.结束原因 ?? doc.resultReason) === 'string' ? (doc.结束原因 ?? doc.resultReason) : null,
    error: isObject(doc.error) ? doc.error : null
  };
}

async function insertImportedGames(docs, body) {
  const filenameTitle = typeof body.filename === 'string' ? path.basename(body.filename).replace(/\.[^.]+$/, '') : '';
  const created = [];
  for (let index = 0; index < docs.length; index++) {
    const parsed = docs[index];
    const players = isObject(parsed.players) ? parsed.players : {};
    const black = importedPlayer(parsed.black || players.black, 1);
    const white = importedPlayer(parsed.white || players.white, 2);
    const fallbackTitle = docs.length > 1 && filenameTitle ? `${filenameTitle} #${index + 1}` : filenameTitle;
    const game = baseGame({
      title: parsed.title || fallbackTitle || `导入对局 ${now().slice(0, 10)}`,
      mode: ['human', 'ai', 'local'].includes(parsed.mode) ? parsed.mode : 'human',
      black,
      white,
      moves: parsed.moves,
      parentId: typeof parsed.parentId === 'string' ? parsed.parentId : null,
      branchFrom: Number.isInteger(parsed.branchFrom) ? parsed.branchFrom : null,
      gameNo: parsed.gameNo || null
    });
    const derivedWinner = game.winner;
    const derivedReason = game.resultReason;
    const explicitStatus = ['playing', 'finished', 'error'].includes(parsed.status) ? parsed.status : null;
    game.status = explicitStatus || 'finished';
    game.winner = [0, 1, 2].includes(parsed.winner) ? parsed.winner : derivedWinner;
    game.resultReason = typeof parsed.resultReason === 'string'
      ? parsed.resultReason
      : derivedReason || (game.status === 'finished' ? 'imported' : null);
    game.error = isObject(parsed.error) ? parsed.error : null;
    if (Array.isArray(parsed.events)) {
      game.events = parsed.events.filter(isObject).map(event => clone(event));
    }
    game.events.push({ type: 'imported', filename: body.filename || null, at: now() });
    game.updatedAt = now();
    games.set(game.id, game);
    runtimeFor(game.id);
    created.push(game);
  }
  await persistHistory();
  return created;
}

async function importGame(body) {
  if (!isObject(body) || !('log' in body)) throw new HttpError(400, 'LOG_REQUIRED', '请求体必须包含 log。');
  const parsed = parseImport(body.log);
  const docs = [];
  if (Array.isArray(parsed.对局)) {
    for (const item of parsed.对局) docs.push(normalizeReadableGame(item));
  } else if (Array.isArray(parsed.games)) {
    docs.push(...parsed.games);
  } else {
    const single = isObject(parsed.game) ? parsed.game : parsed;
    docs.push(normalizeReadableGame(single) || single);
  }
  const valid = docs.filter(doc => isObject(doc) && Array.isArray(doc.moves));
  if (!valid.length) {
    throw new HttpError(400, 'MOVES_REQUIRED', '导入内容必须包含“对局/记录”、moves 数组或可识别的坐标日志。');
  }
  if (valid.length !== docs.length) {
    throw new HttpError(400, 'INVALID_IMPORT_ITEM', '部分对局缺少记录或 moves，已取消本次导入。');
  }
  return insertImportedGames(valid, body);
}

function exportGame(game) {
  return {
    schema: 'gomoku-arena-game-v1',
    id: game.id,
    title: game.title,
    mode: game.mode,
    status: game.status,
    winner: game.winner,
    resultReason: game.resultReason,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    parentId: game.parentId,
    branchFrom: game.branchFrom,
    initial: game.initial,
    moves: game.moves,
    players: { black: game.black, white: game.white },
    black: game.black,
    white: game.white,
    timings: game.stats,
    stats: game.stats,
    events: game.events,
    error: game.error
  };
}

function readablePlayer(player) {
  const value = isObject(player) ? player : {};
  const type = value.type === 'algorithm' ? '算法' : '人类';
  const result = { 类型: type, 名称: String(value.name || (type === '算法' ? '未命名算法' : '本地玩家')) };
  if (type === '算法' && value.algorithmId) result.算法ID = value.algorithmId;
  return result;
}

function readableResult(game) {
  if (game.status === 'playing') return '进行中';
  if (game.status === 'error') return '已中断';
  if (game.winner === 1) return '黑方胜';
  if (game.winner === 2) return '白方胜';
  return '和棋';
}

function readableGame(game) {
  const record = game.moves.map((move, index) => `${index + 1}. ${move.color === 1 ? 'BLACK' : 'WHITE'} ${move.row} ${move.col}`);
  const initial = game.initial.map(move => `${move.color === 1 ? 'BLACK' : 'WHITE'} ${move.row} ${move.col}`);
  const elapsed = game.moves.map(move => finiteNumber(move.elapsedMs, 0));
  const doc = {
    对局编号: game.gameNo || formatGameNo(parseGameNo(game.gameNo) || 0),
    标题: game.title,
    模式: { human: '人机对局', ai: '算法对局', local: '双人对局' }[game.mode] || game.mode,
    对局ID: game.id,
    黑方: readablePlayer(game.black),
    白方: readablePlayer(game.white),
    结果: readableResult(game),
    结束原因: game.resultReason || null,
    手数: game.moves.length,
    初始局面: initial,
    记录: record,
    创建时间: game.createdAt,
    更新时间: game.updatedAt
  };
  if (game.parentId) {
    doc.父对局ID = game.parentId;
    doc.分支手数 = game.branchFrom;
  }
  if (elapsed.some(value => value > 0)) doc.每手耗时毫秒 = elapsed;
  return doc;
}

function readableFilter(filters) {
  return {
    关键词: filters.query || null,
    模式: filters.mode ? ({ human: '人机对局', ai: '算法对局', local: '双人对局' }[filters.mode] || filters.mode) : null,
    结果: filters.result === '1' ? '黑方胜' : filters.result === '2' ? '白方胜' : filters.result === '0' ? '和棋 / 未完' : null,
    算法: filters.algorithm || null
  };
}

function readableHistoryBundle(filters, selected) {
  return {
    格式: '五子棋算法对战台 · 可读对局记录',
    版本: 1,
    导出时间: now(),
    筛选: readableFilter(filters),
    统计: {
      对局数: selected.length,
      总手数: selected.reduce((sum, game) => sum + game.moves.length, 0),
      黑方胜: selected.filter(game => game.status === 'finished' && game.winner === 1).length,
      白方胜: selected.filter(game => game.status === 'finished' && game.winner === 2).length,
      和棋: selected.filter(game => game.status === 'finished' && game.winner === 0).length,
      未完: selected.filter(game => game.status !== 'finished').length
    },
    对局: selected.map(readableGame)
  };
}

function readableFilename(base, extension = 'json') {
  const safe = String(base || 'gomoku').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'gomoku';
  return `${safe}.${extension}`;
}

function algorithmKey(player) {
  if (!player || player.type !== 'algorithm') return null;
  return player.algorithmId ? `id:${player.algorithmId}` : `name:${player.name}`;
}

function normalizeHistoryFilters({ algorithm = '', mode = '', result = '', query = '' } = {}) {
  const rawAlgorithm = String(algorithm || '').trim();
  const rawMode = String(mode || '').trim();
  const rawResult = String(result || '').trim();
  return {
    algorithm: rawAlgorithm === 'all' ? '' : rawAlgorithm,
    mode: rawMode === 'all' || !['human', 'ai', 'local'].includes(rawMode) ? '' : rawMode,
    result: rawResult === 'all' || !['0', '1', '2'].includes(rawResult) ? '' : rawResult,
    query: String(query || '').trim().toLowerCase()
  };
}

function hasHistoryFilters(filters) {
  return Boolean(filters.algorithm || filters.mode || filters.result || filters.query);
}

function selectHistoryGames(rawFilters = {}) {
  const filters = normalizeHistoryFilters(rawFilters);
  const selected = Array.from(games.values())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter(game => {
      if (filters.mode && game.mode !== filters.mode) return false;
      if (filters.result && String(game.winner) !== filters.result) return false;
      if (filters.algorithm && algorithmKey(game.black) !== filters.algorithm && algorithmKey(game.white) !== filters.algorithm) return false;
      if (filters.query) {
        const text = `${game.title} ${game.id} ${game.black?.name || ''} ${game.white?.name || ''}`.toLowerCase();
        if (!text.includes(filters.query)) return false;
      }
      return true;
    });
  return { filters, selected };
}

async function deleteHistoryGames(rawFilters = {}, { confirmAll = false } = {}) {
  const { filters, selected } = selectHistoryGames(rawFilters);
  if (!selected.length) return { filters, ids: [], deleted: 0, backup: null };
  if (!hasHistoryFilters(filters) && !confirmAll) {
    throw new HttpError(400, 'FILTER_REQUIRED', '未提供任何筛选条件。若要删除全部历史，请显式传入 confirmAll: true。');
  }
  const stamp = now().slice(0, 19).replace(/[-:T]/g, '');
  const backupName = `history-deleted-${stamp}-${selected.length}games-${crypto.randomBytes(3).toString('hex')}.json`;
  await atomicWrite(path.join(BACKUP_DIR, backupName), {
    schema: 'gomoku-arena-history-backup-v1',
    createdAt: now(),
    reason: 'filtered-delete',
    filter: {
      algorithm: filters.algorithm || null,
      mode: filters.mode || null,
      result: filters.result || null,
      query: filters.query || null
    },
    games: selected.map(exportGame)
  });
  const ids = [];
  for (const game of selected) {
    await deleteGame(game);
    ids.push(game.id);
  }
  return { filters, ids, deleted: ids.length, backup: backupName };
}

function getGame(id) {
  const game = games.get(id);
  if (!game) throw new HttpError(404, 'GAME_NOT_FOUND', `未找到对局 ${id}。`);
  return game;
}

async function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new HttpError(413, 'JSON_TOO_LARGE', 'JSON 请求体不能超过 2 MB。'));
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(new HttpError(400, 'INVALID_JSON', `JSON 请求体无法解析：${error.message}`));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(body);
}

function sendJsonPretty(res, status, value, headers = {}) {
  const body = JSON.stringify(value, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(body);
}

function sendError(res, error) {
  const status = error instanceof HttpError ? error.status : 500;
  const code = error.code || 'INTERNAL_ERROR';
  const message = status === 500 && !(error instanceof HttpError) ? '服务器内部错误。' : error.message;
  const body = { error: { code, message }, ...(error.extra || {}) };
  if (status === 500) console.error(error);
  sendJson(res, status, body);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

async function publicRealPath() {
  if (!publicRealPathPromise) publicRealPathPromise = fsp.realpath(PUBLIC_DIR);
  return publicRealPathPromise;
}

function insideDirectory(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

async function serveStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', '静态资源只支持 GET/HEAD。');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'INVALID_PATH', 'URL 路径编码无效。');
  }
  if (decoded.includes('\0')) throw new HttpError(400, 'INVALID_PATH', 'URL 路径无效。');
  if (decoded === '/') decoded = '/index.html';
  const root = await publicRealPath();
  const lexicalRoot = path.resolve(PUBLIC_DIR);
  let file = path.resolve(lexicalRoot, `.${decoded}`);
  if (!insideDirectory(lexicalRoot, file)) throw new HttpError(403, 'FORBIDDEN_PATH', '禁止访问该路径。');
  let stat;
  try {
    stat = await fsp.stat(file);
    if (stat.isDirectory()) {
      file = path.join(file, 'index.html');
      stat = await fsp.stat(file);
    }
    if (!stat.isFile()) throw new Error('not a file');
    const realFile = await fsp.realpath(file);
    if (!insideDirectory(root, realFile)) throw new HttpError(403, 'FORBIDDEN_PATH', '禁止访问该路径。');
    file = realFile;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(404, 'STATIC_NOT_FOUND', '静态资源不存在。');
  }
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'gomoku-arena', root: ROOT, compiler: await getCompilerVersion(), node: process.version });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/algorithms') {
    await ensureBuiltIns();
    sendJson(res, 200, { algorithms: Array.from(algorithms.values()).map(publicAlgorithm) });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/algorithms') {
    const result = await uploadAlgorithm(await readJson(req));
    sendJson(res, 201, result);
    return;
  }
  if (req.method === 'GET' && pathname === '/api/tournaments') {
    sendJson(res, 200, {
      tournaments: Array.from(tournaments.values())
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map(tournamentSummary)
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/tournaments') {
    sendJson(res, 201, { tournament: await createTournament(await readJson(req)) });
    return;
  }
  const tournamentMatch = /^\/api\/tournaments\/([^/]+)$/.exec(pathname);
  if (tournamentMatch && req.method === 'GET') {
    sendJson(res, 200, { tournament: publicTournament(getTournament(decodeURIComponent(tournamentMatch[1]))) });
    return;
  }
  if (tournamentMatch && req.method === 'DELETE') {
    const id = decodeURIComponent(tournamentMatch[1]);
    const tournament = getTournament(id);
    tournament.status = 'paused';
    tournaments.delete(id);
    await persistTournaments();
    sendJson(res, 200, { ok: true, id });
    return;
  }
  const participantMatch = /^\/api\/tournaments\/([^/]+)\/participants$/.exec(pathname);
  if (participantMatch && req.method === 'POST') {
    const tournament = getTournament(decodeURIComponent(participantMatch[1]));
    sendJson(res, 201, { tournament: await addTournamentParticipant(tournament, await readJson(req)) });
    return;
  }
  const participantItemMatch = /^\/api\/tournaments\/([^/]+)\/participants\/([^/]+)$/.exec(pathname);
  if (participantItemMatch && req.method === 'DELETE') {
    const tournament = getTournament(decodeURIComponent(participantItemMatch[1]));
    const result = await removeTournamentParticipant(tournament, decodeURIComponent(participantItemMatch[2]));
    sendJson(res, 200, { ok: true, ...result });
    return;
  }
  const matchRetryMatch = /^\/api\/tournaments\/([^/]+)\/matches\/([^/]+)\/retry$/.exec(pathname);
  if (matchRetryMatch && req.method === 'POST') {
    const tournament = getTournament(decodeURIComponent(matchRetryMatch[1]));
    const result = await retryTournamentMatch(tournament, decodeURIComponent(matchRetryMatch[2]));
    sendJson(res, 200, result);
    return;
  }
  const tournamentStatusMatch = /^\/api\/tournaments\/([^/]+)\/(pause|resume)$/.exec(pathname);
  if (tournamentStatusMatch && req.method === 'POST') {
    const tournament = getTournament(decodeURIComponent(tournamentStatusMatch[1]));
    const action = tournamentStatusMatch[2];
    tournament.status = action === 'pause' ? 'paused' : 'running';
    tournament.updatedAt = now();
    await persistTournaments();
    if (action === 'resume') ensureTournamentWorker(tournament);
    sendJson(res, 200, { tournament: publicTournament(tournament) });
    return;
  }
  const tournamentParallelMatch = /^\/api\/tournaments\/([^/]+)\/parallelism$/.exec(pathname);
  if (tournamentParallelMatch && req.method === 'POST') {
    const tournament = getTournament(decodeURIComponent(tournamentParallelMatch[1]));
    const body = await readJson(req);
    const requested = Number(isObject(body) ? body.parallelism : NaN);
    if (!Number.isInteger(requested) || requested < 1 || requested > MAX_PARALLELISM) {
      throw new HttpError(400, 'INVALID_PARALLELISM', `并行场数必须是 1 到 ${MAX_PARALLELISM} 的整数。`);
    }
    tournament.parallelism = requested;
    tournament.updatedAt = now();
    await persistTournaments();
    ensureTournamentWorker(tournament);
    sendJson(res, 200, { tournament: publicTournament(tournament) });
    return;
  }
  const algorithmMatch = /^\/api\/algorithms\/([^/]+)$/.exec(pathname);
  if (algorithmMatch && req.method === 'DELETE') {
    const id = decodeURIComponent(algorithmMatch[1]);
    sendJson(res, 200, { ok: true, id: await deleteAlgorithm(id) });
    return;
  }
  const sourceMatch = /^\/api\/algorithms\/([^/]+)\/source$/.exec(pathname);
  if (sourceMatch && req.method === 'GET') {
    const algorithm = algorithms.get(decodeURIComponent(sourceMatch[1]));
    if (!algorithm) throw new HttpError(404, 'ALGORITHM_NOT_FOUND', '未找到该算法。');
    const file = algorithmSourcePath(algorithm);
    const content = await fsp.readFile(file);
    const isZip = file.toLowerCase().endsWith('.zip');
    const sourceName = algorithm.engine ? algorithm.engine.source : algorithm.filename;
    const downloadName = `${algorithm.name}-${sourceName}`.replace(/[\\/:*?"<>|]/g, '_');
    res.writeHead(200, {
      'Content-Type': isZip ? 'application/zip' : 'text/plain; charset=utf-8',
      'Content-Length': content.length,
      'Content-Disposition': `attachment; filename="algorithm-${algorithm.id}${isZip ? '.zip' : '.cpp'}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      'Cache-Control': 'no-store'
    });
    res.end(content);
    return;
  }
  if (req.method === 'GET' && pathname === '/api/history') {
    sendJson(res, 200, { games: Array.from(games.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/history/export') {
    const { filters, selected } = selectHistoryGames({
      algorithm: (url.searchParams.get('algorithm') || '').trim(),
      mode: (url.searchParams.get('mode') || '').trim(),
      result: (url.searchParams.get('result') || '').trim(),
      query: (url.searchParams.get('q') || '').trim()
    });
    const bundle = readableHistoryBundle(filters, selected);
    const stamp = now().slice(0, 19).replace(/[-:T]/g, '');
    const filename = readableFilename(`gomoku-history-${selected.length}games-${stamp}`);
    sendJsonPretty(res, 200, bundle, {
      'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/history/delete') {
    const body = await readJson(req);
    if (!isObject(body)) throw new HttpError(400, 'INVALID_BODY', '请求体必须是 JSON 对象。');
    const result = await deleteHistoryGames({
      algorithm: body.algorithm || '',
      mode: body.mode || '',
      result: body.result || '',
      query: body.q ?? body.query ?? ''
    }, { confirmAll: body.confirmAll === true });
    sendJson(res, 200, {
      ok: true,
      deleted: result.deleted,
      ids: result.ids,
      backup: result.backup,
      filter: {
        algorithm: result.filters.algorithm || null,
        mode: result.filters.mode || null,
        result: result.filters.result || null,
        query: result.filters.query || null
      },
      remaining: games.size
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/games/import') {
    const games = await importGame(await readJson(req));
    sendJson(res, 201, { game: games[0], games });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/games') {
    const body = await readJson(req);
    if (!isObject(body)) throw new HttpError(400, 'INVALID_BODY', '请求体必须是 JSON 对象。');
    const game = await createGame(body);
    sendJson(res, 201, { game });
    return;
  }

  let match = /^\/api\/games\/([^/]+)\/export$/.exec(pathname);
  if (match && req.method === 'GET') {
    const game = getGame(decodeURIComponent(match[1]));
    const stamp = now().slice(0, 19).replace(/[-:T]/g, '');
    const titleSlug = String(game.title).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40);
    const filename = readableFilename(`gomoku-${game.gameNo || 'game'}-${titleSlug}-${stamp}`);
    const bundle = {
      格式: '五子棋算法对战台 · 可读对局记录',
      版本: 1,
      导出时间: now(),
      筛选: readableFilter(normalizeHistoryFilters({})),
      统计: {
        对局数: 1,
        总手数: game.moves.length,
        黑方胜: game.status === 'finished' && game.winner === 1 ? 1 : 0,
        白方胜: game.status === 'finished' && game.winner === 2 ? 1 : 0,
        和棋: game.status === 'finished' && game.winner === 0 ? 1 : 0,
        未完: game.status !== 'finished' ? 1 : 0
      },
      对局: [readableGame(game)]
    };
    sendJsonPretty(res, 200, bundle, {
      'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    });
    return;
  }
  match = /^\/api\/games\/([^/]+)\/human$/.exec(pathname);
  if (match && req.method === 'POST') {
    const game = getGame(decodeURIComponent(match[1]));
    sendJson(res, 200, { game: await humanMove(game, await readJson(req)) });
    return;
  }
  match = /^\/api\/games\/([^/]+)\/turn$/.exec(pathname);
  if (match && req.method === 'POST') {
    const game = getGame(decodeURIComponent(match[1]));
    sendJson(res, 200, { game: await algorithmTurn(game) });
    return;
  }
  match = /^\/api\/games\/([^/]+)\/branch$/.exec(pathname);
  if (match && req.method === 'POST') {
    const game = getGame(decodeURIComponent(match[1]));
    sendJson(res, 201, { game: await branchGame(game, await readJson(req)) });
    return;
  }
  match = /^\/api\/games\/([^/]+)\/resign$/.exec(pathname);
  if (match && req.method === 'POST') {
    const game = getGame(decodeURIComponent(match[1]));
    sendJson(res, 200, { game: await resignGame(game, await readJson(req)) });
    return;
  }
  match = /^\/api\/games\/([^/]+)$/.exec(pathname);
  if (match && req.method === 'GET') {
    sendJson(res, 200, { game: getGame(decodeURIComponent(match[1])) });
    return;
  }
  if (match && req.method === 'DELETE') {
    const game = getGame(decodeURIComponent(match[1]));
    const id = await deleteGame(game);
    sendJson(res, 200, { ok: true, id });
    return;
  }
  throw new HttpError(404, 'API_NOT_FOUND', 'API 路径不存在。');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url.pathname);
  } catch (error) {
    if (!res.headersSent) sendError(res, error);
    else if (!res.writableEnded) res.destroy(error);
  }
});

server.requestTimeout = 300000;
server.headersTimeout = 15000;

async function shutdown() {
  for (const runtime of runtimes.values()) {
    const sessions = Object.values(runtime.controllers);
    runtime.controllers = {};
    await Promise.all(sessions.map(session => session.close(0)));
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

loadState().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`Gomoku Arena listening on http://${HOST}:${PORT}`);
  });
}).catch(error => {
  console.error('启动失败：', error);
  process.exitCode = 1;
});

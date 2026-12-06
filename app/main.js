/* ============================================================
   ClassDash · 主进程
   常驻托盘 / 启动无主窗口 / 空闲 30 秒自动全屏 / 轻点退出 / 右键配置
   ============================================================ */
'use strict';

const {
  app, BrowserWindow, Tray, Menu, ipcMain, nativeImage,
  powerMonitor, screen, shell, dialog
} = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const EMBED = require('./embedded.js');

/* ---------------- 单实例 ---------------- */
// 绿色版：userData 也放到 exe 同目录，既避免和源码版抢锁，
// 又保证 Electron 自己的缓存不落在学校会被清空的 C 盘。
if (app.isPackaged) {
  try {
    const dir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
    app.setPath('userData', path.join(dir, '.classdash-runtime'));
  } catch (_) {}
} else if (process.argv.includes('--dev')) {
  // --dev：给截图/自测开一个独立实例，不抢正在使用的看板的单实例锁
  try { app.setPath('userData', path.join(app.getPath('temp'), 'classdash-dev')); } catch (_) {}
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showBoard(true));
}

/* ---------------- 路径：绿色版，数据永远跟着 exe 走 ---------------- */
const UI = path.join(__dirname, 'ui');

/**
 * 程序所在目录。
 * portable 单文件 exe 启动时会把自身解压到 %TEMP%（C 盘），
 * process.execPath 指向那个临时副本 —— 若用它定位数据，学校 C 盘每日清空时数据就没了。
 * electron-builder 的 PORTABLE_EXECUTABLE_DIR 才是用户双击的那个 exe 的真实目录。
 */
function appDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.dirname(process.execPath);
  return path.join(app.getAppPath());
}

function dataFile() {
  return path.join(appDir(), 'data', 'board.json');
}

/* 托盘图标：内嵌 base64，不依赖外部 png（单文件 exe 里没有散落文件） */
const TRAY_PNG = nativeImage.createFromDataURL('data:image/png;base64,' + EMBED.TRAY_PNG_BASE64);
const TRAY_PNG_2X = nativeImage.createFromDataURL('data:image/png;base64,' + EMBED.TRAY_PNG_2X_BASE64);

/* 首次运行：把默认配置写到 exe 同目录；以后只读那里，不再回退到程序内置数据 */
function ensureData() {
  const file = dataFile();
  try {
    if (fs.existsSync(file)) {
      const d = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (d && typeof d === 'object') return d;
    }
  } catch (err) {
    // 文件坏了：备份一份再重建，避免直接丢数据
    try { fs.copyFileSync(file, file + '.broken-' + Date.now()); } catch (_) {}
  }
  const d = JSON.parse(JSON.stringify(EMBED.DEFAULT_DATA));
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(d, null, 2), 'utf8');
  } catch (err) {
    console.error('[ClassDash] 无法在程序目录创建 data/board.json：', err);
  }
  return d;
}

function readData() {
  const d = ensureData();
  return d && typeof d === 'object' ? d : JSON.parse(JSON.stringify(EMBED.DEFAULT_DATA));
}

function writeData(d) {
  const file = dataFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(d, null, 2), 'utf8');
  return file;
}

/* ---------------- 状态 ---------------- */
let win = null;
let cfgWin = null;
let tray = null;
let quitting = false;
let idleTimer = null;
let hiddenAt = Date.now();
let startedAt = Date.now();

const DELAY_OVERRIDE = Number((process.argv.find(a => a.startsWith('--delay=')) || '').slice(8)) || 0;
const PRE = path.join(__dirname, 'preload.js');

const delaySec = () => {
  if (DELAY_OVERRIDE > 0) return DELAY_OVERRIDE;
  const v = Number((readData().settings || {}).autoShowDelay);
  return Number.isFinite(v) && v >= 0 ? v : 30;
};
const autoShowOn = () => (readData().settings || {}).autoShow !== false;

/* ---------------- 看板窗口 ---------------- */
function createBoard() {
  const { bounds } = screen.getPrimaryDisplay();

  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x, y: bounds.y,
    show: false,
    frame: false,
    fullscreen: false,        // 隐藏窗口用 fullscreen:true 创建会导致状态不同步
    skipTaskbar: true,
    resizable: true,          // Windows 上 resizable:false 会阻止进入全屏
    movable: false,
    minimizable: false,
    maximizable: true,
    closable: false,
    focusable: true,
    backgroundColor: '#F4EFEF',
    hasShadow: false,
    thickFrame: false,
    paintWhenInitiallyHidden: true,
    icon: TRAY_PNG,
    title: 'ClassDash',
    webPreferences: {
      preload: PRE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  const argAt = (process.argv.find(a => a.startsWith('--at=')) || '').slice(5);
  const argPage = (process.argv.find(a => a.startsWith('--page=')) || '').slice(7);
  const argLayout = (process.argv.find(a => a.startsWith('--layout=')) || '').slice(9);
  const query = {};
  if (argAt) query.at = argAt;
  if (argPage) query.page = argPage;
  if (argLayout) query.layout = argLayout;
  win.loadFile(path.join(UI, 'index.html'), Object.keys(query).length ? { query } : undefined);

  win.on('close', e => {
    if (!quitting) { e.preventDefault(); hideBoard(); }
  });

  win.webContents.on('render-process-gone', () => {
    if (!quitting) setTimeout(() => { try { createBoard(); } catch (_) {} }, 800);
  });

  return win;
}

/* ---------------- 展示 / 收起 ---------------- */
function showBoard(focus = true) {
  if (!win || win.isDestroyed()) createBoard();
  hiddenAt = Date.now();
  try {
    if (!win.isVisible()) win.show();
    win.webContents.send('board:reset');
    win.webContents.send('board:data', readData());

    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    win.setFullScreen(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    if (focus) { win.focus(); win.moveTop(); }

    setTimeout(() => {
      try {
        if (!win.isDestroyed() && win.isVisible() && !win.isFullScreen()) win.setFullScreen(true);
      } catch (_) {}
    }, 220);
  } catch (err) {
    console.error('showBoard', err);
  }
  refreshTrayMenu();
}

function hideBoard() {
  console.log("[hideBoard] called, before: visible=" + (win && !win.isDestroyed() ? win.isVisible() : "N/A") + " fs=" + (win && !win.isDestroyed() ? win.isFullScreen() : "N/A"));
  if (!win || win.isDestroyed()) return;
  try { if (win.isFullScreen()) win.setFullScreen(false); } catch (_) {}
  win.setAlwaysOnTop(false);
  win.hide();
  console.log("[hideBoard] after: visible=" + win.isVisible() + " onTop=" + win.isAlwaysOnTop());
  hiddenAt = Date.now();
  refreshTrayMenu();
}

/* ---------------- 前台窗口探针 ----------------
   一次性 PowerShell 每次要 3~5 秒，且失败时过去会退化成「按桌面处理」，
   结果你还在用别的软件，看板自己弹出来。现在改成常驻探针：
   开机就拉起来，每 700ms 报一次前台进程，查不到就「不弹」（fail-closed）。 */
/* 探针脚本内嵌，运行时落到系统临时目录 —— 单文件 exe 里没有 tools/ 目录 */
function fgScriptPath() {
  const f = path.join(app.getPath('temp'), 'classdash-fgprobe.ps1');
  try { fs.writeFileSync(f, EMBED.FG_PROBE_PS, 'utf8'); } catch (_) {}
  return f;
}

const fg = { proc: null, name: '', cls: '', ok: false, since: 0, ever: false };

function startFgProbe() {
  if (process.platform !== 'win32' || fg.proc) return;
  try {
    const ps = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden', '-File', fgScriptPath()
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });

    fg.proc = ps;
    fg.since = Date.now();
    let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const [n, c] = line.split('|');
        if ((n || '') === 'READY' ) { fg.ok = true; fg.ever = true; continue; }
        fg.name = String(n || '').toLowerCase();
        fg.cls = String(c || '');
        fg.ok = true;
        fg.ever = true;
      }
    });
    const restart = () => {
      fg.proc = null; fg.ok = false;
      if (!quitting) setTimeout(startFgProbe, 4000);
    };
    ps.on('exit', restart);
    ps.on('error', restart);
  } catch (_) { fg.proc = null; }
}

function stopFgProbe() {
  if (fg.proc) { try { fg.proc.kill(); } catch (_) {} fg.proc = null; }
}

/* 结果为 true 才代表「桌面上没有任何窗口在前台」 */
function foregroundIsDesktop() {
  if (process.platform !== 'win32') return true;
  if (!fg.ok) return false;                       // 探针还没就绪 → 不打扰
  const n = fg.name, c = fg.cls;
  if (!n && !c) return false;
  if (n === '-' || c === 'hidden') return true;   // 前台窗口已隐藏 = 没有窗口在前台
  if (n === 'classdash' || n === 'electron') return true;
  if (n === 'explorer') return true;              // 桌面本体 / 任务栏
  if (c === 'Progman' || c === 'WorkerW' || c === 'Shell_TrayWnd') return true;
  return false;
}

function foregroundLabel() {
  if (process.platform !== 'win32') return 'n/a';
  if (!fg.ok) return fg.ever ? 'unknown' : 'starting';
  return (fg.name || '(none)') + (fg.cls ? '/' + fg.cls : '');
}

/* ---------------- 空闲 → 全屏 ---------------- */
const watchTrail = [];
function watchTick(reason) {
  if (process.argv.includes('--selftest') && watchTrail.length < 40) watchTrail.push(reason);
}

function startIdleWatch() {
  stopIdleWatch();
  idleTimer = setInterval(() => {
    if (quitting) return;
    if (win && win.isVisible()) return;
    if (!autoShowOn()) { watchTick('autoShow=off'); return; }
    if (Date.now() - startedAt < 5000) { watchTick('startup-grace'); return; }

    // 从「启动 / 上次收起」里较晚的那个开始算，保证真离开过这么久
    const leaveMs = Math.max(hiddenAt, startedAt);
    if (Date.now() - leaveMs < delaySec() * 1000) { watchTick('wait-hidden-elapsed'); return; }

    const idle = powerMonitor.getSystemIdleTime();
    if (idle < Math.min(delaySec(), 30)) { watchTick('system-active:' + idle); return; }

    // 你没在桌面（在用别的软件 / 别在前台）→ 一律不弹
    if (!foregroundIsDesktop()) { watchTick('fg-not-desktop:' + foregroundLabel()); return; }

    watchTick('evaluated desktop=yes (' + foregroundLabel() + ')');
    if (win && !win.isVisible()) showBoard(false);
  }, 1000);
}

function stopIdleWatch() {
  if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
}

/* ---------------- 托盘 ---------------- */
function trayImage() {
  return process.platform === 'darwin' ? TRAY_PNG_2X : TRAY_PNG;
}

function buildMenu() {
  const visible = !!(win && win.isVisible());
  const s = readData().settings || {};
  return Menu.buildFromTemplate([
    {
      label: '立即展示看板',
      accelerator: 'CommandOrControl+Alt+Enter',
      enabled: !visible,
      click: () => showBoard(true)
    },
    { label: visible ? '收起：轻点看板任意处 / 点这里' : '当前常驻托盘 · 未展示', enabled: visible, click: () => hideBoard() },
    { type: 'separator' },
    { label: '配置看板…', accelerator: 'CommandOrControl+,', click: () => openSettings() },
    {
      label: '重新载入内容',
      click: () => {
        if (win && !win.isDestroyed()) win.webContents.send('board:data', readData());
        refreshTrayMenu();
      }
    },
    {
      label: '编辑数据文件 board.json',
      click: () => {
        const f = dataFile();
        if (!fs.existsSync(f)) writeData(readData());
        shell.openPath(f);
      }
    },
    { type: 'separator' },
    {
      label: `班级量化（${scoreStatus()}）`,
      submenu: [
        {
          label: '清空本周量化…',
          click: () => confirmClearScore()
        },
        {
          label: '查看清空前的备份',
          click: () => {
            const dir = backupDir();
            try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
            shell.openPath(dir);
          }
        }
      ]
    },
    {
      label: '配置备份 / 迁移',
      submenu: [
        { label: '导出配置…', click: () => exportData().then(r => notifyExport(r)) },
        { label: '导入配置…', click: () => importData().then(r => notifyImport(r)) }
      ]
    },
    { type: 'separator' },
    {
      label: (readData().settings || {}).layout === 'grid' ? '切换到「焦点页」布局' : '切换到「常规栅格」布局',
      click: () => {
        const d = readData();
        d.settings = d.settings || {};
        d.settings.layout = d.settings.layout === 'grid' ? 'gallery' : 'grid';
        writeData(d);
        if (win && !win.isDestroyed()) win.webContents.send('board:layout', d.settings.layout);
        refreshTrayMenu();
      }
    },
    {
      label: `离开桌面 ${delaySec()} 秒后自动全屏`,
      type: 'checkbox',
      checked: s.autoShow !== false,
      click: item => {
        const d = readData();
        d.settings = d.settings || {};
        d.settings.autoShow = item.checked;
        writeData(d);
        hiddenAt = Date.now();
        if (win && !win.isDestroyed()) win.webContents.send('board:data', d);
        refreshTrayMenu();
      }
    },
    {
      label: '（仅当桌面空闲、没有别的窗口在前台时才出现）',
      enabled: false
    },
    {
      label: '开机自动运行',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: item => {
        app.setLoginItemSettings({
          openAtLogin: item.checked,
          path: process.execPath,
          args: app.isPackaged ? [] : [appDir()]
        });
      }
    },
    { type: 'separator' },
    { label: '退出 ClassDash', click: () => quitAll() }
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildMenu());
  tray.setToolTip(win && win.isVisible()
    ? 'ClassDash · 正在展示（轻点看板收起）'
    : 'ClassDash · 单击立即展示');
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('ClassDash · 单击立即展示');
  tray.on('click', () => { if (!(win && win.isVisible())) showBoard(true); });
  tray.on('double-click', () => showBoard(true));
  refreshTrayMenu();
}

function quitAll() {
  quitting = true;
  stopIdleWatch();
  try { if (cfgWin && !cfgWin.isDestroyed()) cfgWin.destroy(); } catch (_) {}
  try { if (win && !win.isDestroyed()) win.destroy(); } catch (_) {}
  app.quit();
}

/* ---------------- 配置窗口 ---------------- */
function openSettings() {
  if (cfgWin && !cfgWin.isDestroyed()) { cfgWin.show(); cfgWin.focus(); return; }

  cfgWin = new BrowserWindow({
    width: 1040, height: 780,
    minWidth: 880, minHeight: 620,
    show: false,
    title: 'ClassDash · 配置',
    backgroundColor: '#F4EFEF',
    autoHideMenuBar: true,
    icon: TRAY_PNG,
    webPreferences: {
      preload: PRE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  cfgWin.setMenuBarVisibility(false);
  cfgWin.loadFile(path.join(UI, 'settings.html'));
  cfgWin.once('ready-to-show', () => { cfgWin.show(); cfgWin.focus(); });
  cfgWin.on('closed', () => { cfgWin = null; });
}

/* ---------------- 量化周期 / 备份 ---------------- */
function backupDir() {
  return path.join(path.dirname(dataFile()), 'backup');
}

function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/* 每次改数据前留一份快照，最多保留 40 份 */
function backup(kind, payload) {
  try {
    const dir = backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${kind}-${stamp()}.json`);
    fs.writeFileSync(f, JSON.stringify(payload, null, 2), 'utf8');
    const files = fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort();
    while (files.length > 40) {
      const old = files.shift();
      try { fs.unlinkSync(path.join(dir, old)); } catch (_) {}
    }
    return f;
  } catch (_) { return null; }
}

/* 由开学日期推算周次（与看板同一套算法） */
function weekOfTerm(termStart, now = new Date()) {
  if (!termStart) return null;
  const s = new Date(termStart + 'T00:00:00');
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.floor((base - s) / 86400000);
  if (!Number.isFinite(days) || days < 0) return 1;
  return Math.floor(days / 7) + 1;
}

function weekLabel(d, now = new Date()) {
  const w = weekOfTerm(d && d.meta && d.meta.termStart, now);
  return w ? `第 ${w} 周` : '本周';
}

/* 托盘里显示的状态：周次 + 是否该清零了 */
function scoreStatus() {
  const d = readData();
  const cur = weekLabel(d);
  const saved = String((d.classScore || {}).week || '').replace(/\s/g, '');
  const now2 = cur.replace(/\s/g, '');
  if (saved && saved !== now2) return `${cur} · 待清零`;
  return cur;
}

/**
 * 清空「本周量化」：
 *  - 明细清空；本周累计归零；周次标签与明细日期更新为当前
 *  - 班级量化分 / 等级 / 排名保留（那是年段给的总分，不是本周扣分）
 *  - 清空前自动备份到 data/backup/score-*.json
 */
function clearScore() {
  const d = readData();
  const cs = d.classScore || (d.classScore = {});
  const now = new Date();
  const bak = backup('score', {
    clearedAt: now.toISOString(),
    week: cs.week || '',
    weekDeduct: cs.weekDeduct ?? 0,
    records: cs.records || []
  });

  cs.records = [];
  cs.weekDeduct = 0;
  cs.week = weekLabel(d, now);
  const p = n => String(n).padStart(2, '0');
  cs.dayDate = `${p(now.getMonth() + 1)}/${p(now.getDate())}`;
  cs.dayLabel = '昨日扣分明细';

  writeData(d);
  broadcastData(d);
  refreshTrayMenu();
  return { ok: true, backup: bak, week: cs.week, count: 0 };
}

function broadcastData(d) {
  const data = d || readData();
  if (win && !win.isDestroyed()) win.webContents.send('board:data', data);
  if (cfgWin && !cfgWin.isDestroyed()) cfgWin.webContents.send('settings:reload', data);
}

/* 换周后自动清空（仅在设置里开启时生效，照样先备份） */
function maybeAutoClearScore() {
  try {
    const d = readData();
    if (!(d.settings || {}).autoClearScoreWeekly) return;
    const cur = weekLabel(d).replace(/\s/g, '');
    const saved = String((d.classScore || {}).week || '').replace(/\s/g, '');
    if (saved && saved !== cur) {
      const r = clearScore();
      console.log('[ClassDash] 换周自动清零', cur, r.backup || '');
    }
  } catch (err) { console.error('autoClearScore', err); }
}

/* ---------------- 导入 / 导出 ---------------- */
async function exportData() {
  const d = readData();
  const r = await dialog.showSaveDialog(cfgWin && !cfgWin.isDestroyed() ? cfgWin : win, {
    title: '导出看板配置',
    defaultPath: `ClassDash-配置-${stamp()}.json`,
    filters: [{ name: 'JSON 配置', extensions: ['json'] }]
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(r.filePath, JSON.stringify(d, null, 2), 'utf8');
  return { ok: true, file: r.filePath };
}

async function importData() {
  const r = await dialog.showOpenDialog(cfgWin && !cfgWin.isDestroyed() ? cfgWin : win, {
    title: '导入看板配置',
    properties: ['openFile'],
    filters: [{ name: 'JSON 配置', extensions: ['json'] }]
  });
  if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };

  const file = r.filePaths[0];
  let next;
  try {
    next = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, error: '不是合法的 JSON 文件' };
  }
  if (!next || typeof next !== 'object' || Array.isArray(next)) {
    return { ok: false, error: '文件内容不是看板配置对象' };
  }
  if (!next.meta && !next.schedule && !next.announcements) {
    return { ok: false, error: '缺少 meta / schedule / announcements，可能不是本看板的配置文件' };
  }

  // 覆盖前先把当前配置整份备份
  const bak = backup('import-before', readData());
  const keepLayout = (readData().settings || {}).layout;
  next.settings = next.settings || {};
  if (next.settings.layout !== 'grid' && next.settings.layout !== 'gallery') {
    next.settings.layout = keepLayout || 'gallery';
  }
  writeData(next);
  broadcastData(next);
  refreshTrayMenu();
  return { ok: true, file, backup: bak };
}

/* ---------------- 覆盖前的确认与回执 ---------------- */
const dlgParent = () => (win && !win.isDestroyed() && win.isVisible() ? win : undefined);

async function confirmClearScore() {
  const d = readData();
  const cs = d.classScore || {};
  const n = (cs.records || []).length;
  const r = await dialog.showMessageBox(dlgParent(), {
    type: 'warning',
    title: '清空本周量化',
    message: '要清空本周量化吗？',
    detail: `将清空 ${n} 条扣分记录，本周累计归零，周次更新为「${weekLabel(d)}」。\n`
      + '班级量化分 / 等级 / 排名保留（那是年段给班级的总分）。\n'
      + '清空前会自动备份到 data/backup/。',
    buttons: ['清空并备份', '取消'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  if (r.response !== 0) return { ok: false, canceled: true };
  return clearScore();
}

async function notifyExport(r) {
  if (!r || r.canceled) return;
  if (!r.ok) {
    dialog.showMessageBox(dlgParent(), { type: 'error', message: '导出失败', detail: r.error || '' });
    return;
  }
  dialog.showMessageBox(dlgParent(), {
    type: 'info', title: '已导出', message: '配置已导出',
    detail: r.file, buttons: ['好'], noLink: true
  });
}

async function notifyImport(r) {
  if (!r || r.canceled) return;
  if (!r.ok) {
    dialog.showMessageBox(dlgParent(), {
      type: 'error', title: '导入失败', message: '导入失败', detail: r.error || '', noLink: true
    });
    return;
  }
  dialog.showMessageBox(dlgParent(), {
    type: 'info', title: '已导入', message: '配置已导入，看板已刷新',
    detail: `来源：${r.file}\n原配置备份：${r.backup || '（备份失败）'}`,
    buttons: ['好'], noLink: true
  });
}

/* ---------------- IPC ---------------- */
ipcMain.handle('board:get', () => readData());
ipcMain.on('board:hide', () => hideBoard());
ipcMain.on('board:show', () => showBoard(true));

ipcMain.handle('score:clear', () => clearScore());
ipcMain.handle('data:export', () => exportData());
ipcMain.handle('data:import', () => importData());
ipcMain.on('data:open-backup', () => {
  const dir = backupDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  shell.openPath(dir);
});

ipcMain.handle('settings:get', () => readData());
ipcMain.handle('settings:save', (_e, d) => {
  const file = writeData(d);
  if (win && !win.isDestroyed()) win.webContents.send('board:data', d);
  refreshTrayMenu();
  return { ok: true, file };
});
ipcMain.on('settings:close', () => { if (cfgWin && !cfgWin.isDestroyed()) cfgWin.close(); });
ipcMain.handle('settings:path', () => dataFile());
ipcMain.on('settings:open-file', () => {
  const f = dataFile();
  if (!fs.existsSync(f)) writeData(readData());
  shell.openPath(f);
});

/* ---------------- 生命周期 ---------------- */
app.on('window-all-closed', () => { /* 托盘常驻 */ });
app.on('before-quit', () => { quitting = true; stopFgProbe(); });

function watchDisplays() {
  screen.on('display-metrics-changed', () => {
    if (win && !win.isDestroyed() && win.isVisible()) {
      const b = screen.getPrimaryDisplay().bounds;
      win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
      win.setFullScreen(true);
    }
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.classdash.board');
  if (app.dock) app.dock.hide();

  createBoard();
  createTray();
  startFgProbe();
  startIdleWatch();
  watchDisplays();
  refreshTrayMenu();
  maybeAutoClearScore();
  setInterval(maybeAutoClearScore, 30 * 60 * 1000);   // 每半小时看一次是否换周

  if (process.argv.includes('--show')) {
    win.webContents.once('did-finish-load', () => setTimeout(() => showBoard(true), 200));
  }

  /* ---------- 几何诊断（开发用） ---------- */
  if (process.argv.includes('--bench')) {
    const L = (...a) => console.log(a.join(' '));
    const wait = ms => new Promise(r => setTimeout(r, ms));
    win.webContents.once('did-finish-load', async () => {
      try {
        await wait(1200);
        showBoard(true);
        await wait(1600);
        const js = e => win.webContents.executeJavaScript(e);
        const geom = () => js(`(()=>{
          const g = s => { const e = document.querySelector(s); if(!e) return null;
            const r = e.getBoundingClientRect();
            return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]; };
          const cs = s => { const e = document.querySelector(s); const c = getComputedStyle(e);
            return { zoom:c.zoom, tf:c.transform, pd:c.paddingLeft+'/'+c.paddingRight,
                     mr:c.marginLeft+'/'+c.marginRight }; };
          return { win:[innerWidth,innerHeight], scrollY:Math.round(scrollY),
            dpr:devicePixelRatio, vv: visualViewport ? [Math.round(visualViewport.width),
              Math.round(visualViewport.height), visualViewport.scale] : null,
            htmlG: g('html'), htmlCS: cs('html'), bodyG: g('body'), bodyCS: cs('body'),
            board:g('.board'), boardCS: cs('.board'),
            mast:g('.masthead'), work:g('.work'), rail:g('.rail'),
            stage:g('.stage'), focus:g('.page.is-focus'), dock:g('.dock'), fab:g('.fab-exit'),
            cls:{ work:document.querySelector('.work').className,
                  stage:document.querySelector('.stage').className } };})()`);
        const snap = async n => {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(appDir(), n + '.png'), img.toPNG());
        };
        L('GEOM_BEFORE', JSON.stringify(await geom()));
        await snap('bench-a');
        const state = () => js(`(()=>{
          const b = document.querySelector('.board'); const c = getComputedStyle(b);
          const m = c.transform; const sc = m==='none'?1:parseFloat(m.split('(')[1]);
          return { cls:b.className, op:c.opacity, scale:+sc.toFixed(4),
                   focus:document.querySelector('.page.is-focus')?.dataset.page,
                   work:document.querySelector('.work').className,
                   peeks:document.querySelectorAll('.peek').length };})()`);
        L('STATE_0', JSON.stringify(await state()));
        const clickAt = async (x, y) => {
          win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
          win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
          await wait(1100);
        };
        const cc = (sel) => js(`(()=>{const e=document.querySelector('${sel}');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);

        // ① 点第一张缩略页
        const p1 = await cc('#rail .peek');
        if (p1) await clickAt(p1.x, p1.y);
        L('STATE_peek', JSON.stringify(await state()));
        L('GEOM_peek', JSON.stringify(await geom()));
        await snap('bench-b');

        // ② 点卡片空白（不应退出）
        const p2 = await cc('.page.is-focus .card');
        if (p2) await clickAt(p2.x, p2.y);
        L('STATE_card', JSON.stringify(await state()));
        await snap('bench-c');

        // ③ 配置窗：滚动能力 + 配色
        const beforeCS = JSON.parse(JSON.stringify(readData().classScore || {}));
        openSettings();
        await wait(2400);
        if (cfgWin && !cfgWin.isDestroyed()) {
          const m = await cfgWin.webContents.executeJavaScript(`(()=>{
            const s = document.querySelector('#scroll');
            const cs = getComputedStyle(document.querySelector('.btn.primary'));
            const before = s.scrollTop;
            s.scrollTop = 99999;
            const after = s.scrollTop;
            return { clientH: s.clientHeight, scrollH: s.scrollHeight,
                     before, after, canScroll: after > before + 10,
                     primary: cs.backgroundColor,
                     navOn: getComputedStyle(document.querySelector('.nav-i.on')).backgroundImage.slice(0,60) };})()`);
          L('SETTINGS_SCROLL', JSON.stringify(m));
          cfgWin.webContents.sendInputEvent({ type: 'mouseWheel', x: 500, y: 400, deltaX: 0, deltaY: -600 });
          await wait(500);
          const top2 = await cfgWin.webContents.executeJavaScript('document.querySelector("#scroll").scrollTop');
          L('SETTINGS_WHEEL_UP', top2);
          await cfgWin.webContents.executeJavaScript(
            `(()=>{const s=document.querySelector('#scroll');s.style.scrollBehavior='auto';s.scrollTop=0;return s.scrollTop;})()`);
          await wait(600);
          const img = await cfgWin.webContents.capturePage();
          fs.writeFileSync(path.join(appDir(), 'bench-settings.png'), img.toPNG());
          // 再截一张「班级量化」分区（清空按钮 + 两步确认样式）
          await cfgWin.webContents.executeJavaScript(`(()=>{
            const s=document.querySelector('#scroll'); s.style.scrollBehavior='auto';
            const el=document.querySelector('#sec-score'); if(el) s.scrollTop = el.offsetTop - 12;
            return s.scrollTop;})()`);
          await wait(500);
          const img2 = await cfgWin.webContents.capturePage();
          fs.writeFileSync(path.join(appDir(), 'bench-score.png'), img2.toPNG());

          // 走真实 UI 清空：第一下只进入「待确认」，第二下才执行
          const armed = await cfgWin.webContents.executeJavaScript(`(()=>{
            const b = document.querySelector('[data-act=clear-score]');
            if (!b) return 'NO-BUTTON';
            b.click();
            return b.textContent;})()`);
          await wait(400);
          const img3 = await cfgWin.webContents.capturePage();
          fs.writeFileSync(path.join(appDir(), 'bench-score-armed.png'), img3.toPNG());
          L('CLEAR_UI_ARMED_LABEL', armed);
          L('CLEAR_UI_STILL_ARMED_RECS', (readData().classScore.records || []).length);
          await cfgWin.webContents.executeJavaScript('document.querySelector("[data-act=clear-score]").click()');
          await wait(1400);
          L('CLEAR_UI_TOAST', await cfgWin.webContents.executeJavaScript(
            'document.querySelector("#st").textContent'));
          cfgWin.close();
        }

        // ④ 点空白 → 退出，再唤起不能留下「放大幽灵态」
        await clickAt(960, 40);
        L('STATE_after_empty_tap', JSON.stringify(await state()));
        L('visible_after_empty_tap', win.isVisible());
        showBoard(true);
        await wait(1200);
        L('STATE_after_reshow', JSON.stringify(await state()));

        // ④ 量化清空结果校验（UI 已在上一步触发）＋ 复原
        const afterCS = readData().classScore || {};
        L('CLEAR', JSON.stringify({
          recsBefore: (beforeCS.records || []).length,
          recsAfter: (afterCS.records || []).length,
          weekDeductAfter: afterCS.weekDeduct,
          week: afterCS.week
        }));
        const latest = fs.existsSync(backupDir())
          ? fs.readdirSync(backupDir()).filter(n => n.startsWith('score-')).sort().pop()
          : null;
        if (latest) {
          const b = JSON.parse(fs.readFileSync(path.join(backupDir(), latest), 'utf8'));
          L('CLEAR_BACKUP', latest, 'recs=' + (b.records || []).length);
        }
        const dr = readData();
        dr.classScore = beforeCS;      // 复原
        writeData(dr);
        broadcastData(dr);
        L('CLEAR_RESTORED', JSON.stringify({ recs: (readData().classScore.records || []).length }));

        // ⑤ 收起后前台是谁（用于验证「你没在桌面就不弹」）
        hideBoard();
        await wait(1600);
        L('FG_AFTER_HIDE', foregroundLabel(), 'desktop=' + foregroundIsDesktop());
        await wait(1200);
        L('FG_SETTLED', foregroundLabel(), 'desktop=' + foregroundIsDesktop());
        L('visible_when_not_desktop', win ? win.isVisible() : 'no-win');
        quitting = true; app.exit(0);
      } catch (e) { console.log('BENCH_ERR', String(e)); quitting = true; app.exit(1); }
    });
  }

  /* ---------- 自测（开发用） ---------- */
  if (process.argv.includes('--selftest')) {
    const log = [];
    const L = (...a) => log.push(a.join(' '));
    const wait = ms => new Promise(r => setTimeout(r, ms));

    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2 && !String(msg).includes('Security Warning')) L('[renderer]', level, String(msg).slice(0, 120));
    });

    win.webContents.once('did-finish-load', async () => {
      try {
        await wait(1600);
        L('tray_created:', !!tray);
        L('visible_at_start:', win.isVisible());
        L('system_idle_sec:', powerMonitor.getSystemIdleTime());
        L('autoShowDelay:', delaySec());

        showBoard(true);
        await wait(1400);
        L('visible_after_show:', win.isVisible());
        L('bounds:', JSON.stringify(win.getBounds()));
        L('display:', JSON.stringify(screen.getPrimaryDisplay().bounds));
        L('isFullScreen:', win.isFullScreen());
        L('alwaysOnTop:', win.isAlwaysOnTop());

        // 轻点卡片 → 不退出（栅格/焦点页都不应误触退出）
        const bnd = win.getBounds();
        const cx = Math.round(bnd.width / 2), cy = Math.round(bnd.height / 2);
        win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
        await wait(700);
        L('visible_after_card_tap:', win.isVisible());

        const js = expr => win.webContents.executeJavaScript(expr);
        const focusId = () => js('document.querySelector(".page.is-focus").dataset.page');
        const isGrid = () => js('document.querySelector(".stage").classList.contains("is-grid")');
        const center = sel => js(`(()=>{const e=document.querySelector('${sel}');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
        const tapAt = async p => {
          win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
          win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        };
        const swipe = async (from, to, y) => {
          win.webContents.sendInputEvent({ type: 'mouseDown', x: from, y, button: 'left', clickCount: 1 });
          const step = from > to ? -80 : 80;
          for (let x = from; step < 0 ? x >= to : x <= to; x += step) {
            win.webContents.sendInputEvent({ type: 'mouseMove', x, y, button: 'left' });
            await wait(24);
          }
          win.webContents.sendInputEvent({ type: 'mouseUp', x: to, y, button: 'left', clickCount: 1 });
        };

        // ① 缩略页 → 切换焦点页
        const pkGo = await js('document.querySelector(".peek")?.dataset.goto');
        const pk = await center('.peek');
        await tapAt(pk);
        await wait(900);
        L('peek_target:', pkGo, '-> focus:', await focusId());
        L('still_gallery:', !(await isGrid()));

        // ② 长按 → 还原常规栅格
        const cardC = await center('.page.is-focus .card');
        win.webContents.sendInputEvent({ type: 'mouseDown', x: cardC.x, y: cardC.y, button: 'left', clickCount: 1 });
        await wait(820);
        win.webContents.sendInputEvent({ type: 'mouseUp', x: cardC.x, y: cardC.y, button: 'left', clickCount: 1 });
        await wait(900);
        L('longpress_to_grid:', await isGrid());

        // ③ 栅格里轻点某张卡片 → 放大该卡片
        const sc = await center('.page[data-page="score"] .card');
        await tapAt(sc);
        await wait(900);
        L('tap_card_maximize:', await focusId(), 'grid=', await isGrid());

        // ④ 横滑换页（非公告页）
        await swipe(900, 360, 420);
        await wait(850);
        L('swipe_page_switch:', await focusId());

        // ⑤ 公告页横滑翻条
        const pk2 = await js('(()=>{const e=document.querySelector(".peek[data-goto=notice]");if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');
        if (pk2) { await tapAt(pk2); await wait(800); }
        L('focus_is_notice:', await focusId());
        const readNotice = () => js('(()=>{const el=document.querySelector(".n-item.is-live");return el?el.querySelector(".n-title").dataset.text:"?"})()');
        const n1 = await readNotice();
        await swipe(900, 360, 420);
        await wait(800);
        L('swipe_next_notice:', n1 !== (await readNotice()));
        L('still_visible_after_swipes:', win.isVisible());

        // 配置窗口 + 保存链路
        openSettings();
        await wait(2200);
        if (cfgWin && !cfgWin.isDestroyed()) {
          for (let i = 0; i < 20 && !cfgWin.isVisible(); i++) await wait(300);
          L('settings_visible:', cfgWin.isVisible());
          const img = await cfgWin.webContents.capturePage();
          fs.writeFileSync(path.join(appDir(), 'shot-settings.png'), img.toPNG());
          L('settings_shot: ok');
          await cfgWin.webContents.executeJavaScript('document.querySelector("#save").click()');
          await wait(700);
          L('save_status:', await cfgWin.webContents.executeJavaScript('document.querySelector("#st").textContent'));
          cfgWin.close();
          await wait(400);
        } else {
          L('settings_visible: false');
        }

        // 空闲 → 自动全屏
        hideBoard();
        L('visible_after_hide:', win.isVisible());
        await wait((delaySec() + 6) * 1000);
        L('visible_after_idle:', win.isVisible());
        L('watch_trail:', watchTrail.join(' | '));
      } catch (err) {
        L('ERROR:', err && err.stack);
      }
      fs.writeFileSync(path.join(appDir(), 'selftest.log'), log.join('\n'), 'utf8');
      quitting = true;
      app.exit(0);
    });
  }

  /* ---------- 几何探针（开发用） ---------- */
  if (process.argv.includes('--probe')) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const info = await win.webContents.executeJavaScript(`(() => {
          const q = s => { const e = document.querySelector(s); if (!e) return null;
            const r = e.getBoundingClientRect(); const c = getComputedStyle(e);
            return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x),
                     op: c.opacity, disp: c.display, fb: c.flexBasis, anim: c.animationName,
                     delay: c.animationDelay, fill: c.animationFillMode, dur: c.animationDuration,
                     timelines: (e.getAnimations()||[]).map(a=>({n:a.animationName, st:a.playState, t:a.currentTime})) }; };
          return {
            work: q('.work'), workCls: document.querySelector('.work').className,
            rail: q('.rail'), railCls: document.querySelector('.rail').className,
            peek: q('.peek'), peekCount: document.querySelectorAll('.peek').length,
            stage: q('.stage'), stageCls: document.querySelector('.stage').className,
            page: q('.page'), focus: document.querySelector('.page.is-focus')?.dataset.page,
            peekCount: document.querySelectorAll('.peek').length,
            peeks: [...document.querySelectorAll('.peek')].map(e=>e.dataset.goto),
            hwRows: document.querySelectorAll('#hwList .hw-row').length,
            dutyChips: document.querySelectorAll('#dutyNames .duty-chip').length,
            pages: [...document.querySelectorAll('.page')].map(p=>p.dataset.page)
          };
        })()`);
        console.log('PROBE', JSON.stringify(info, null, 2));
        quitting = true;
        app.exit(0);
      }, 1500);
    });
  }

  /* ---------- 截图（开发用） ---------- */
  if (process.argv.includes('--shot')) {
    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2 && !String(msg).includes('Security Warning')) {
        console.log('RENDERER', level, String(msg).slice(0, 200));
      }
    });
    const cropArg = (process.argv.find(a => a.startsWith('--crop=')) || '').slice(7);
    const crop = cropArg ? (() => {
      const [x, y, width, height] = cropArg.split(',').map(Number);
      return { x, y, width, height };
    })() : undefined;
    const outName = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6) || 'shot.png';

    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const sizeArg = (process.argv.find(a => a.startsWith('--size=')) || '').slice(7);
        if (sizeArg) {
          const [w, h] = sizeArg.split('x').map(Number);
          win.setFullScreen(false);
          win.setBounds({ x: 0, y: 0, width: w, height: h });
          await new Promise(r => setTimeout(r, 600));
        }
        showBoard(true);
        await new Promise(r => setTimeout(r, 900));
        // 截图时直接钉到终态：被遮挡的窗口会被合成器降频，入场动画可能几秒都走不完
        await win.webContents.executeJavaScript(`(()=>{
          document.querySelectorAll('.page .card').forEach(c => {
            c.style.transition = 'none'; c.style.opacity = '1'; c.style.transform = 'none'; c.style.animation = 'none';
          });
          document.querySelectorAll('.peek').forEach(p => { p.style.animation = 'none'; p.style.opacity = '1'; });
          document.querySelectorAll('.n-title span, .q-item, .hw-row, .rec-row, .nl-item').forEach(e => {
            e.style.animation = 'none'; e.style.opacity = '1'; e.style.transform = 'none';
          });
          const v = document.querySelector('#veil'); if (v) v.style.display = 'none';
          // 栅格视图：左栏收缩动画在降频窗口里走不完，截图时直接收掉
          if (document.querySelector('.work.is-grid')) {
            const rail = document.querySelector('.rail');
            if (rail) rail.style.display = 'none';
          }
          document.querySelectorAll('.rip').forEach(r => r.remove());
          document.body.style.opacity = '0.999';  // 强制合成层重绘
          void document.body.offsetHeight;
          return 1;})()`);
        await new Promise(r => setTimeout(r, 1300));
        const dbg = await win.webContents.executeJavaScript(`(()=>{
          const b=document.querySelector('.board');
          const st=document.querySelector('.stage');
          const pages=[...document.querySelectorAll('.page')].map(p=>({
            id:p.dataset.page, op:getComputedStyle(p).opacity,
            card:getComputedStyle(p.querySelector('.card')).opacity }));
          return { board:b.className, stage:st.className, veils:(document.querySelector('#veil')||{}).className, pages };})()`);
        console.log('STATE', JSON.stringify(dbg));
        const img = await win.webContents.capturePage(crop);
        const out = path.join(appDir(), outName);
        fs.writeFileSync(out, img.toPNG());
        console.log('SHOT ->', out, img.getSize());
        quitting = true;
        app.exit(0);
      }, 900);
    });
  }
});

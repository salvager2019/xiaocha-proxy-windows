'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, shell, nativeImage } = require('electron');
const ICONS = require('./lib/icon');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { parseLinks, parseSubscription } = require('./lib/parsers');

const MIXED_PORT = 7890;
const CTRL_PORT = 9090;
const CTRL = `http://127.0.0.1:${CTRL_PORT}`;
const isWin = process.platform === 'win32';

let win = null, tray = null;
let coreProc = null, coreReady = false, coreStarting = null;
let connected = false, connectedAt = null;
let trafficTimer = null, lastTotals = null;
let logLines = [];

const userDir = () => app.getPath('userData');
const dataFile = () => path.join(userDir(), 'data.json');
const coreDir = () => path.join(userDir(), 'core');
const coreExe = () => app.isPackaged
  ? path.join(process.resourcesPath, 'core', 'mihomo.exe')
  : path.join(__dirname, 'resources', 'core', 'mihomo.exe');

// ---------------- 数据 ----------------
let data = {
  groups: [],           // {id,name,subUrl?}
  nodes: [],            // {id,groupId,name,proxy,delay}
  settings: { mode: 'rule', tun: false, selectedNodeId: null, secret: crypto.randomBytes(12).toString('hex') },
  prevProxy: null,      // 连接前系统代理备份,断开/退出恢复
};
function loadData() {
  try {
    const d = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    data = { ...data, ...d, settings: { ...data.settings, ...(d.settings || {}) } };
  } catch { /* first run */ }
  if (!data.groups.length) {
    data.groups.push({ id: uid(), name: '默认分组' });
  }
}
function saveData() {
  fs.mkdirSync(userDir(), { recursive: true });
  fs.writeFileSync(dataFile(), JSON.stringify(data, null, 2));
}
function uid() { return crypto.randomBytes(6).toString('hex'); }
function publicState() {
  return {
    groups: data.groups,
    nodes: data.nodes.map(n => ({
      id: n.id, groupId: n.groupId, name: n.name, delay: n.delay ?? null,
      type: n.proxy.type, server: n.proxy.server, port: n.proxy.port,
    })),
    settings: { mode: data.settings.mode, tun: data.settings.tun, selectedNodeId: data.settings.selectedNodeId },
    connected, connectedAt, coreReady, version: app.getVersion(),
  };
}
function pushState() { if (win && !win.isDestroyed()) win.webContents.send('state', publicState()); }
function log(msg) {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logLines.push(line);
  if (logLines.length > 400) logLines = logLines.slice(-400);
  if (win && !win.isDestroyed()) win.webContents.send('log', line);
}

// ---------------- 内核配置 ----------------
// 节点内部名用 id,避免重名冲突;界面显示 name
function buildConfig() {
  const proxies = data.nodes.map(n => ({ ...n.proxy, name: n.id }));
  const ids = proxies.map(p => p.name);
  const cfg = {
    'mixed-port': MIXED_PORT,
    'allow-lan': false,
    mode: data.settings.mode === 'global' ? 'global' : 'rule',
    'log-level': 'info',
    'external-controller': `127.0.0.1:${CTRL_PORT}`,
    secret: data.settings.secret,
    ipv6: false,
    dns: {
      enable: true, ipv6: false, 'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      'default-nameserver': ['223.5.5.5', '119.29.29.29'],
      nameserver: ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query'],
      fallback: ['https://dns.google/dns-query', 'https://cloudflare-dns.com/dns-query'],
    },
    proxies: proxies.length ? proxies : [{ name: 'DIRECT-PLACEHOLDER', type: 'direct' }],
    'proxy-groups': [
      { name: 'PROXY', type: 'select', proxies: ids.length ? ids : ['DIRECT-PLACEHOLDER'] },
    ],
    rules: [
      'DOMAIN-SUFFIX,local,DIRECT',
      'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
      'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
      'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
      'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
      'DOMAIN-SUFFIX,cn,DIRECT',
      'MATCH,PROXY',
    ],
  };
  if (data.settings.tun) {
    cfg.tun = {
      enable: true, stack: 'mixed', 'auto-route': true,
      'auto-detect-interface': true, 'dns-hijack': ['any:53'],
      'strict-route': false,
    };
    cfg.dns['fake-ip-filter'] = ['*.lan', '*.local'];
  }
  return cfg;
}

async function api(method, p, body, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(CTRL + p, {
      method, signal: ctrl.signal,
      headers: { Authorization: 'Bearer ' + data.settings.secret, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* empty */ }
    return { ok: res.ok, status: res.status, json, text };
  } finally { clearTimeout(t); }
}

function stopCore() {
  if (coreProc) {
    try { coreProc.kill(); } catch { /* noop */ }
    coreProc = null;
  }
  coreReady = false;
}

async function startCore() {
  if (coreStarting) return coreStarting;
  coreStarting = (async () => {
    stopCore();
    fs.mkdirSync(coreDir(), { recursive: true });
    // JSON 是 YAML 子集,mihomo 可直接读
    fs.writeFileSync(path.join(coreDir(), 'config.yaml'), JSON.stringify(buildConfig(), null, 2));
    const exe = coreExe();
    if (!fs.existsSync(exe)) {
      log('找不到内核: ' + exe + '(开发模式先跑 npm run fetch-core)');
      throw new Error('找不到 Mihomo 内核文件');
    }
    log('启动内核' + (data.settings.tun ? '(TUN 模式,需管理员权限)' : '') + '…');
    coreProc = spawn(exe, ['-d', coreDir(), '-f', path.join(coreDir(), 'config.yaml')], {
      cwd: path.dirname(exe), windowsHide: true,
    });
    let exited = false;
    coreProc.stdout.on('data', d => String(d).split(/\r?\n/).filter(Boolean).forEach(l => log(l.slice(0, 300))));
    coreProc.stderr.on('data', d => String(d).split(/\r?\n/).filter(Boolean).forEach(l => log(l.slice(0, 300))));
    coreProc.on('exit', (code) => {
      exited = true;
      if (coreReady) log('内核已退出,代码 ' + code);
      coreReady = false; coreProc = null;
      if (connected) { connected = false; connectedAt = null; restoreSystemProxy().catch(() => {}); }
      pushState(); updateTray();
    });
    // 等 API 就绪
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error('内核启动失败,看日志(端口被占/TUN 无管理员权限?)');
      try {
        const r = await api('GET', '/version', null, 1000);
        if (r.ok) {
          coreReady = true;
          log('内核就绪 ' + (r.json && r.json.version ? r.json.version : ''));
          await applySelection();
          pushState();
          return;
        }
      } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 300));
    }
    throw new Error('内核启动超时');
  })();
  try { await coreStarting; } finally { coreStarting = null; }
}

async function applySelection() {
  const id = data.settings.selectedNodeId;
  if (!coreReady || !id || !data.nodes.find(n => n.id === id)) return;
  await api('PUT', '/proxies/PROXY', { name: id }).catch(() => {});
  await api('PUT', '/proxies/GLOBAL', { name: id }).catch(() => {});
}

// ---------------- 系统代理(Windows 注册表) ----------------
const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
function regQuery(name) {
  return new Promise(resolve => {
    execFile('reg', ['query', REG_KEY, '/v', name], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = String(stdout).match(new RegExp(name + '\\s+REG_\\w+\\s+(.+)'));
      resolve(m ? m[1].trim() : null);
    });
  });
}
function regAdd(name, type, value) {
  return new Promise((resolve, reject) => {
    execFile('reg', ['add', REG_KEY, '/v', name, '/t', type, '/d', String(value), '/f'],
      { windowsHide: true }, err => err ? reject(err) : resolve());
  });
}
function regDelete(name) {
  return new Promise(resolve => {
    execFile('reg', ['delete', REG_KEY, '/v', name, '/f'], { windowsHide: true }, () => resolve());
  });
}
async function setSystemProxy() {
  if (!isWin) return;
  if (!data.prevProxy) {
    data.prevProxy = {
      enable: await regQuery('ProxyEnable'),
      server: await regQuery('ProxyServer'),
      override: await regQuery('ProxyOverride'),
    };
    saveData();
  }
  await regAdd('ProxyServer', 'REG_SZ', `127.0.0.1:${MIXED_PORT}`);
  await regAdd('ProxyOverride', 'REG_SZ', 'localhost;127.*;192.168.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.2*;172.3*;<local>');
  await regAdd('ProxyEnable', 'REG_DWORD', 1);
  log('系统代理已开启 127.0.0.1:' + MIXED_PORT);
}
async function restoreSystemProxy() {
  if (!isWin || !data.prevProxy) return;
  const prev = data.prevProxy;
  const wasOurs = (await regQuery('ProxyServer')) === `127.0.0.1:${MIXED_PORT}`;
  if (wasOurs) {
    if (prev.server) await regAdd('ProxyServer', 'REG_SZ', prev.server); else await regDelete('ProxyServer');
    if (prev.override) await regAdd('ProxyOverride', 'REG_SZ', prev.override); else await regDelete('ProxyOverride');
    const en = prev.enable && /0x1|1$/.test(prev.enable) ? 1 : 0;
    await regAdd('ProxyEnable', 'REG_DWORD', en);
    log('系统代理已恢复');
  }
  data.prevProxy = null;
  saveData();
}

// ---------------- 连接 ----------------
async function connect(nodeId) {
  if (nodeId) data.settings.selectedNodeId = nodeId;
  const node = data.nodes.find(n => n.id === data.settings.selectedNodeId);
  if (!node) throw new Error('先选一个节点');
  saveData();
  if (!coreReady) await startCore();
  await applySelection();
  if (!data.settings.tun) await setSystemProxy();
  connected = true; connectedAt = Date.now();
  lastTotals = null;
  log('已连接: ' + node.name + (data.settings.tun ? '(TUN)' : '(系统代理)'));
  pushState(); updateTray();
}
async function disconnect() {
  connected = false; connectedAt = null;
  await restoreSystemProxy();
  if (data.settings.tun) {
    // TUN 断开 = 关 tun 重启内核(保留测速能力)
    data.settings.tun = false; saveData();
    await startCore().catch(e => log(e.message));
  }
  log('已断开');
  pushState(); updateTray();
}

// ---------------- 测速 ----------------
async function testDelay(node) {
  if (!coreReady) await startCore();
  const url = encodeURIComponent('https://www.gstatic.com/generate_204');
  const r = await api('GET', `/proxies/${encodeURIComponent(node.id)}/delay?timeout=5000&url=${url}`, null, 7000)
    .catch(() => null);
  node.delay = r && r.ok && r.json && typeof r.json.delay === 'number' ? r.json.delay : -1;
  return node.delay;
}
async function testMany(ids) {
  const nodes = data.nodes.filter(n => ids.includes(n.id));
  let idx = 0;
  const workers = Array.from({ length: Math.min(10, nodes.length) }, async () => {
    while (idx < nodes.length) {
      const n = nodes[idx++];
      await testDelay(n).catch(() => { n.delay = -1; });
      pushState();
    }
  });
  await Promise.all(workers);
  saveData(); pushState();
}

// ---------------- 导入 ----------------
function addProxies(proxies, groupId) {
  let added = 0;
  for (const p of proxies) {
    data.nodes.push({ id: uid(), groupId, name: String(p.name || `${p.server}:${p.port}`), proxy: p, delay: null });
    added++;
  }
  return added;
}
async function importSubscription(name, url, groupId) {
  const res = await fetch(url, { headers: { 'User-Agent': 'clash.meta/xiaocha-proxy' } });
  if (!res.ok) throw new Error('订阅下载失败 HTTP ' + res.status);
  const text = await res.text();
  const { proxies, errors } = parseSubscription(text);
  if (!proxies.length) throw new Error('订阅里没解析到节点' + (errors[0] ? ': ' + errors[0] : ''));
  let gid = groupId;
  if (!gid) {
    gid = uid();
    data.groups.push({ id: gid, name: name || '订阅分组', subUrl: url });
  } else {
    const g = data.groups.find(x => x.id === gid);
    if (g) { g.subUrl = url; if (name) g.name = name; }
    data.nodes = data.nodes.filter(n => n.groupId !== gid);
  }
  const added = addProxies(proxies, gid);
  saveData();
  await startCore();
  pushState();
  return { added, groupId: gid };
}

// ---------------- IPC ----------------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (e) { log('错误: ' + e.message); return { ok: false, error: e.message }; }
  });
}
function registerIpc() {
  handle('getState', () => publicState());
  handle('getLogs', () => logLines);
  handle('connect', nodeId => connect(nodeId));
  handle('disconnect', () => disconnect());
  handle('setMode', async mode => {
    data.settings.mode = mode; saveData();
    if (coreReady) {
      await api('PATCH', '/configs', { mode: mode === 'global' ? 'global' : 'rule' }).catch(() => {});
      await applySelection();
    }
    pushState();
  });
  handle('setTun', async on => {
    data.settings.tun = !!on; saveData();
    await startCore();
    if (connected && !on) await setSystemProxy();
    if (connected && on) await restoreSystemProxy();
    pushState();
  });
  handle('relaunchAdmin', () => {
    if (!isWin) throw new Error('仅 Windows');
    const exe = process.execPath;
    spawn('powershell', ['-NoProfile', '-Command',
      `Start-Process -FilePath '${exe.replace(/'/g, "''")}' -Verb RunAs`],
      { detached: true, windowsHide: true }).unref();
    setTimeout(() => app.quit(), 500);
  });
  handle('testNode', async id => {
    const n = data.nodes.find(x => x.id === id);
    if (!n) throw new Error('节点不存在');
    const d = await testDelay(n); saveData(); pushState();
    return d;
  });
  handle('testMany', ids => testMany(ids));
  handle('importSub', (name, url) => importSubscription(name, url, null));
  handle('updateSub', groupId => {
    const g = data.groups.find(x => x.id === groupId);
    if (!g || !g.subUrl) throw new Error('这个分组没有订阅地址');
    return importSubscription(g.name, g.subUrl, groupId);
  });
  handle('importLinks', async (text, groupName) => {
    const { proxies, errors } = parseLinks(text);
    // 粘贴的也可能是 base64 包
    let list = proxies;
    if (!list.length) list = parseSubscription(text).proxies;
    if (!list.length) throw new Error('没解析到节点' + (errors[0] ? ': ' + errors[0] : ''));
    let gid;
    if (groupName) { gid = uid(); data.groups.push({ id: gid, name: groupName }); }
    else gid = data.groups[0].id;
    const added = addProxies(list, gid);
    saveData(); await startCore(); pushState();
    return { added, groupId: gid, errors };
  });
  handle('addGroup', name => {
    const g = { id: uid(), name: name || '新分组' };
    data.groups.push(g); saveData(); pushState();
    return g;
  });
  handle('renameGroup', (id, name) => {
    const g = data.groups.find(x => x.id === id);
    if (g && name) g.name = name;
    saveData(); pushState();
  });
  handle('deleteGroup', async id => {
    data.groups = data.groups.filter(g => g.id !== id);
    data.nodes = data.nodes.filter(n => n.groupId !== id);
    if (!data.groups.length) data.groups.push({ id: uid(), name: '默认分组' });
    saveData(); await startCore().catch(() => {}); pushState();
  });
  handle('moveNodes', (ids, groupId) => {
    for (const n of data.nodes) if (ids.includes(n.id)) n.groupId = groupId;
    saveData(); pushState();
  });
  handle('deleteNodes', async ids => {
    data.nodes = data.nodes.filter(n => !ids.includes(n.id));
    if (ids.includes(data.settings.selectedNodeId)) data.settings.selectedNodeId = null;
    saveData(); await startCore().catch(() => {}); pushState();
  });
  handle('selectNode', async id => {
    data.settings.selectedNodeId = id; saveData();
    if (connected) await applySelection();
    pushState();
  });
  handle('openDataDir', () => shell.openPath(userDir()));
}

// ---------------- 流量推送 ----------------
function startTrafficLoop() {
  trafficTimer = setInterval(async () => {
    if (!coreReady || !win || win.isDestroyed()) return;
    try {
      const r = await api('GET', '/connections', null, 2000);
      if (!r.ok || !r.json) return;
      const up = r.json.uploadTotal || 0, down = r.json.downloadTotal || 0;
      let upSpeed = 0, downSpeed = 0;
      if (lastTotals) {
        upSpeed = Math.max(0, up - lastTotals.up);
        downSpeed = Math.max(0, down - lastTotals.down);
      }
      lastTotals = { up, down };
      win.webContents.send('traffic', { up, down, upSpeed, downSpeed, connections: (r.json.connections || []).length });
    } catch { /* core busy */ }
  }, 1000);
}

// ---------------- 窗口/托盘 ----------------
function createWindow() {
  win = new BrowserWindow({
    width: 1080, height: 700, minWidth: 860, minHeight: 560,
    title: '小茶代理', autoHideMenuBar: true,
    icon: nativeImage.createFromDataURL(ICONS.icon),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', e => {
    if (!app.isQuitting) { e.preventDefault(); win.hide(); }
  });
}
function updateTray() {
  if (!tray) return;
  const node = data.nodes.find(n => n.id === data.settings.selectedNodeId);
  tray.setToolTip('小茶代理' + (connected && node ? ' - ' + node.name : ' - 未连接'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: connected ? '断开连接' : '连接', click: () => (connected ? disconnect() : connect()).catch(e => log(e.message)) },
    { label: '显示窗口', click: () => { win.show(); win.focus(); } },
    { type: 'separator' },
    { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}
function createTray() {
  try {
    tray = new Tray(nativeImage.createFromDataURL(ICONS.tray));
    tray.on('double-click', () => { win.show(); win.focus(); });
    updateTray();
  } catch (e) { log('托盘创建失败: ' + e.message); }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(async () => {
    loadData();
    registerIpc();
    createWindow();
    createTray();
    startTrafficLoop();
    // 上次异常退出可能残留系统代理指向我们:没连接就恢复
    if (data.prevProxy) await restoreSystemProxy().catch(() => {});
    startCore().catch(e => log(e.message));
    pushState();
  });
  app.on('before-quit', async e => {
    if (app._cleaned) return;
    e.preventDefault();
    app._cleaned = true;
    try { await restoreSystemProxy(); } catch { /* noop */ }
    stopCore();
    app.quit();
  });
  app.on('window-all-closed', () => { /* 托盘常驻,不退出 */ });
}

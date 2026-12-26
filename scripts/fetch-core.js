'use strict';
// 构建时下载 Mihomo Windows 内核 + wintun.dll 到 resources/core/(不进仓库)
// 内核来自 MetaCubeX 官方 release(GPL-3.0),wintun 来自 wintun.net 官方包
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const CORE_VERSION = process.env.MIHOMO_VERSION || 'v1.19.36';
const CORE_URL = `https://github.com/MetaCubeX/mihomo/releases/download/${CORE_VERSION}/mihomo-windows-amd64-compatible-${CORE_VERSION}.zip`;
const WINTUN_URL = 'https://www.wintun.net/builds/wintun-0.14.1.zip';
const outDir = path.join(__dirname, '..', 'resources', 'core');

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'xiaocha-proxy-build' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects > 5) return reject(new Error('重定向过多'));
        return resolve(download(res.headers.location, dest, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(url + ' HTTP ' + res.statusCode)); }
      const ws = fs.createWriteStream(dest);
      res.pipe(ws);
      ws.on('finish', () => ws.close(resolve));
      ws.on('error', reject);
    }).on('error', reject);
  });
}

function unzip(zip, dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Expand-Archive -Force -LiteralPath '${zip}' -DestinationPath '${dir}'`], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-o', '-q', zip, '-d', dir], { stdio: 'inherit' });
  }
}
function findFile(dir, pred) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = findFile(p, pred); if (r) return r; }
    else if (pred(e.name, p)) return p;
  }
  return null;
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = path.join(__dirname, '..', '.core-tmp');
  fs.mkdirSync(tmp, { recursive: true });

  console.log('下载 Mihomo', CORE_VERSION, CORE_URL);
  const coreZip = path.join(tmp, 'mihomo.zip');
  await download(CORE_URL, coreZip);
  const coreDir = path.join(tmp, 'mihomo');
  unzip(coreZip, coreDir);
  const exe = findFile(coreDir, n => n.toLowerCase().endsWith('.exe'));
  if (!exe) throw new Error('内核包里没找到 exe');
  fs.copyFileSync(exe, path.join(outDir, 'mihomo.exe'));
  console.log('mihomo.exe ->', path.join(outDir, 'mihomo.exe'),
    (fs.statSync(path.join(outDir, 'mihomo.exe')).size / 1048576).toFixed(1) + 'MB');

  console.log('下载 wintun', WINTUN_URL);
  const wtZip = path.join(tmp, 'wintun.zip');
  await download(WINTUN_URL, wtZip);
  const wtDir = path.join(tmp, 'wintun');
  unzip(wtZip, wtDir);
  const dll = findFile(wtDir, (n, p) => n.toLowerCase() === 'wintun.dll' && p.includes('amd64'));
  if (!dll) throw new Error('wintun 包里没找到 amd64/wintun.dll');
  fs.copyFileSync(dll, path.join(outDir, 'wintun.dll'));
  console.log('wintun.dll ->', path.join(outDir, 'wintun.dll'));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('完成');
})().catch(e => { console.error(e); process.exit(1); });

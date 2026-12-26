'use strict';
// 分享链接 / 订阅内容解析 -> Mihomo proxy 对象
const yaml = require('js-yaml');

function b64decode(s) {
  s = String(s).trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64').toString('utf8');
}
function dec(s) { try { return decodeURIComponent(s || ''); } catch { return s || ''; } }
function clean(obj) {
  for (const k of Object.keys(obj)) {
    if (obj[k] === undefined || obj[k] === '' || obj[k] === null) delete obj[k];
    else if (typeof obj[k] === 'object' && !Array.isArray(obj[k])) {
      clean(obj[k]);
      if (!Object.keys(obj[k]).length) delete obj[k];
    }
  }
  return obj;
}
function hostPort(u) {
  return { server: u.hostname.replace(/^\[|\]$/g, ''), port: parseInt(u.port, 10) || 443 };
}
function truthy(v) { return v === '1' || v === 'true' || v === 'yes'; }

function parseVmess(link) {
  const j = JSON.parse(b64decode(link.slice('vmess://'.length)));
  const p = {
    name: j.ps || `${j.add}:${j.port}`, type: 'vmess', server: j.add,
    port: parseInt(j.port, 10), uuid: j.id, alterId: parseInt(j.aid || 0, 10),
    cipher: j.scy || 'auto', udp: true,
  };
  if (j.tls === 'tls') { p.tls = true; p.servername = j.sni || j.host || j.add; }
  if (j.alpn) p.alpn = String(j.alpn).split(',');
  if (j.fp) p['client-fingerprint'] = j.fp;
  const net = j.net || 'tcp';
  if (net !== 'tcp') p.network = net;
  if (net === 'ws') p['ws-opts'] = clean({ path: j.path || '/', headers: j.host ? { Host: j.host } : undefined });
  if (net === 'grpc') p['grpc-opts'] = { 'grpc-service-name': j.path || '' };
  if (net === 'h2') p['h2-opts'] = clean({ path: j.path || '/', host: j.host ? [j.host] : undefined });
  return clean(p);
}

function parseVless(u, name) {
  const q = u.searchParams;
  const { server, port } = hostPort(u);
  const security = q.get('security') || 'none';
  const p = {
    name: name || `${server}:${port}`, type: 'vless', server, port,
    uuid: dec(u.username), udp: true, flow: q.get('flow') || undefined,
  };
  if (security === 'tls' || security === 'reality') {
    p.tls = true;
    p.servername = q.get('sni') || server;
    p['client-fingerprint'] = q.get('fp') || 'chrome';
    if (q.get('alpn')) p.alpn = q.get('alpn').split(',');
    if (truthy(q.get('allowInsecure')) || truthy(q.get('insecure'))) p['skip-cert-verify'] = true;
  }
  if (security === 'reality') {
    p['reality-opts'] = clean({ 'public-key': q.get('pbk'), 'short-id': q.get('sid') || undefined });
  }
  const net = q.get('type') || 'tcp';
  if (net !== 'tcp') p.network = net;
  if (net === 'ws') p['ws-opts'] = clean({ path: q.get('path') || '/', headers: q.get('host') ? { Host: q.get('host') } : undefined });
  if (net === 'grpc') p['grpc-opts'] = { 'grpc-service-name': q.get('serviceName') || q.get('path') || '' };
  if (net === 'xhttp') p['xhttp-opts'] = clean({ path: q.get('path') || '/', host: q.get('host') || undefined, mode: q.get('mode') || undefined });
  if (net === 'h2' || net === 'http') {
    p.network = 'h2';
    p['h2-opts'] = clean({ path: q.get('path') || '/', host: q.get('host') ? [q.get('host')] : undefined });
  }
  return clean(p);
}

function parseTrojan(u, name) {
  const q = u.searchParams;
  const { server, port } = hostPort(u);
  const p = {
    name: name || `${server}:${port}`, type: 'trojan', server, port,
    password: dec(u.username), udp: true, sni: q.get('sni') || q.get('peer') || server,
  };
  if (q.get('alpn')) p.alpn = q.get('alpn').split(',');
  if (truthy(q.get('allowInsecure')) || truthy(q.get('insecure'))) p['skip-cert-verify'] = true;
  const net = q.get('type') || 'tcp';
  if (net === 'ws') { p.network = 'ws'; p['ws-opts'] = clean({ path: q.get('path') || '/', headers: q.get('host') ? { Host: q.get('host') } : undefined }); }
  if (net === 'grpc') { p.network = 'grpc'; p['grpc-opts'] = { 'grpc-service-name': q.get('serviceName') || '' }; }
  return clean(p);
}

function parseSS(link, name) {
  let rest = link.slice('ss://'.length);
  let frag = '';
  const hi = rest.indexOf('#');
  if (hi >= 0) { frag = dec(rest.slice(hi + 1)); rest = rest.slice(0, hi); }
  let plugin;
  const qi = rest.indexOf('?');
  if (qi >= 0) { plugin = new URLSearchParams(rest.slice(qi + 1)).get('plugin'); rest = rest.slice(0, qi); }
  let method, password, server, port;
  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    const userinfo = rest.slice(0, at);
    const hostport = rest.slice(at + 1);
    let mp;
    try { mp = b64decode(userinfo); } catch { mp = dec(userinfo); }
    if (!mp.includes(':')) mp = dec(userinfo);
    const ci = mp.indexOf(':');
    method = mp.slice(0, ci); password = mp.slice(ci + 1);
    const u = new URL('ss://' + hostport);
    ({ server, port } = hostPort(u));
  } else {
    const decoded = b64decode(rest);
    const m = decoded.match(/^(.+?):(.+)@(.+):(\d+)$/);
    if (!m) throw new Error('ss 链接格式无法识别');
    [, method, password, server, port] = m;
    port = parseInt(port, 10);
    server = server.replace(/^\[|\]$/g, '');
  }
  const p = { name: name || frag || `${server}:${port}`, type: 'ss', server, port, cipher: method, password, udp: true };
  if (plugin) {
    const parts = plugin.split(';');
    if (parts[0].includes('obfs')) {
      p.plugin = 'obfs';
      p['plugin-opts'] = {};
      for (const kv of parts.slice(1)) {
        const [k, v] = kv.split('=');
        if (k === 'obfs') p['plugin-opts'].mode = v;
        if (k === 'obfs-host') p['plugin-opts'].host = v;
      }
    }
  }
  return clean(p);
}

function parseHysteria2(u, name) {
  const q = u.searchParams;
  const { server, port } = hostPort(u);
  const p = {
    name: name || `${server}:${port}`, type: 'hysteria2', server, port,
    password: dec(u.username), sni: q.get('sni') || server,
  };
  if (q.get('mport') || q.get('ports')) p.ports = q.get('mport') || q.get('ports');
  if (q.get('obfs')) { p.obfs = q.get('obfs'); p['obfs-password'] = q.get('obfs-password') || ''; }
  if (q.get('alpn')) p.alpn = q.get('alpn').split(',');
  if (truthy(q.get('insecure')) || truthy(q.get('allowInsecure'))) p['skip-cert-verify'] = true;
  if (q.get('up')) p.up = q.get('up');
  if (q.get('down')) p.down = q.get('down');
  return clean(p);
}

function parseTuic(u, name) {
  const q = u.searchParams;
  const { server, port } = hostPort(u);
  const p = {
    name: name || `${server}:${port}`, type: 'tuic', server, port,
    uuid: dec(u.username), password: dec(u.password), sni: q.get('sni') || server,
    'congestion-controller': q.get('congestion_control') || q.get('congestion-controller') || 'bbr',
    'udp-relay-mode': q.get('udp_relay_mode') || q.get('udp-relay-mode') || 'native',
  };
  p.alpn = q.get('alpn') ? q.get('alpn').split(',') : ['h3'];
  if (truthy(q.get('allow_insecure')) || truthy(q.get('insecure')) || truthy(q.get('allowInsecure'))) p['skip-cert-verify'] = true;
  if (truthy(q.get('disable_sni'))) p['disable-sni'] = true;
  return clean(p);
}

function parseAnytls(u, name) {
  const q = u.searchParams;
  const { server, port } = hostPort(u);
  const p = {
    name: name || `${server}:${port}`, type: 'anytls', server, port,
    password: dec(u.username), sni: q.get('sni') || server, udp: true,
  };
  if (q.get('alpn')) p.alpn = q.get('alpn').split(',');
  if (truthy(q.get('insecure')) || truthy(q.get('allowInsecure'))) p['skip-cert-verify'] = true;
  if (q.get('fp')) p['client-fingerprint'] = q.get('fp');
  return clean(p);
}

function parseNaive(u, name) {
  const { server, port } = hostPort(u);
  return clean({
    name: name || `${server}:${port}`, type: 'naive', server, port,
    username: dec(u.username), password: dec(u.password), udp: true,
    sni: u.searchParams.get('sni') || undefined,
  });
}

function parseShareLink(line) {
  line = String(line).trim();
  if (!line) return null;
  if (line.startsWith('vmess://')) return parseVmess(line);
  if (line.startsWith('ss://')) return parseSS(line);
  const u = new URL(line);
  const name = dec(u.hash ? u.hash.slice(1) : '');
  switch (u.protocol) {
    case 'vless:': return parseVless(u, name);
    case 'trojan:': return parseTrojan(u, name);
    case 'hysteria2:':
    case 'hy2:': return parseHysteria2(u, name);
    case 'tuic:': return parseTuic(u, name);
    case 'anytls:': return parseAnytls(u, name);
    case 'naive:':
    case 'naive+https:': return parseNaive(u, name);
    default: throw new Error('不支持的协议: ' + u.protocol);
  }
}

function parseLinks(text) {
  const proxies = [], errors = [];
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const p = parseShareLink(t);
      if (p && p.server && p.port) proxies.push(p);
      else errors.push(t.slice(0, 40));
    } catch (e) { errors.push(t.slice(0, 40) + ' (' + e.message + ')'); }
  }
  return { proxies, errors };
}

// 订阅内容: Clash YAML / base64 链接包 / 纯链接列表
function parseSubscription(content) {
  const text = String(content).trim();
  if (!text) return { proxies: [], errors: ['内容为空'] };
  // YAML
  if (/^proxies\s*:/m.test(text) || text.startsWith('-')) {
    try {
      const doc = yaml.load(text);
      const list = Array.isArray(doc) ? doc : (doc && doc.proxies);
      if (Array.isArray(list) && list.length) {
        const proxies = list.filter(p => p && p.type && p.server && p.port)
          .map(p => ({ ...p, name: String(p.name || `${p.server}:${p.port}`), port: Number(p.port) }));
        return { proxies, errors: [] };
      }
    } catch (e) { /* fall through */ }
  }
  // base64
  if (!text.includes('://')) {
    try {
      const decoded = b64decode(text.replace(/\s/g, ''));
      if (decoded.includes('://')) return parseLinks(decoded);
    } catch (e) { /* fall through */ }
  }
  return parseLinks(text);
}

module.exports = { parseShareLink, parseLinks, parseSubscription, b64decode };

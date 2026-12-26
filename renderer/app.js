'use strict';
const $ = s => document.querySelector(s);
let state = null;
let currentGroup = 'all'; // 'all' 或 groupId
let checked = new Set();
let sortMode = 'default';
let searchText = '';
let busy = false;

async function call(channel, ...args) {
  const r = await window.api.invoke(channel, ...args);
  if (!r.ok) { toast(r.error || '操作失败'); throw new Error(r.error); }
  return r.data;
}
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
}

function visibleNodes() {
  if (!state) return [];
  let list = state.nodes.filter(n => currentGroup === 'all' || n.groupId === currentGroup);
  if (searchText) {
    const q = searchText.toLowerCase();
    list = list.filter(n => (n.name + ' ' + n.type + ' ' + n.server).toLowerCase().includes(q));
  }
  if (sortMode === 'delay') {
    list = [...list].sort((a, b) => (a.delay == null || a.delay < 0 ? 1e9 : a.delay) - (b.delay == null || b.delay < 0 ? 1e9 : b.delay));
  } else if (sortMode === 'name') {
    list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }
  return list;
}

function render() {
  if (!state) return;
  $('#ver').textContent = 'v' + state.version;
  // 模式
  document.querySelectorAll('#modeSeg button').forEach(b =>
    b.classList.toggle('on', b.dataset.mode === state.settings.mode));
  $('#tunToggle').checked = !!state.settings.tun;
  // 连接按钮
  const btn = $('#connectBtn');
  btn.textContent = state.connected ? '断开' : '连接';
  btn.classList.toggle('on', state.connected);
  // 分组
  const gl = $('#groupList');
  const counts = {};
  for (const n of state.nodes) counts[n.groupId] = (counts[n.groupId] || 0) + 1;
  let html = `<div class="group ${currentGroup === 'all' ? 'on' : ''}" data-gid="all">
      <span class="gname">全部节点</span><span class="count">${state.nodes.length}</span></div>`;
  for (const g of state.groups) {
    html += `<div class="group ${currentGroup === g.id ? 'on' : ''}" data-gid="${g.id}">
      <span class="gname" title="${esc(g.name)}${g.subUrl ? '(订阅)' : ''}">${esc(g.name)}${g.subUrl ? ' ⟳' : ''}</span>
      <span class="count">${counts[g.id] || 0}</span>
      <span class="gact">
        <button data-act="rename" data-gid="${g.id}" title="改名">✎</button>
        <button data-act="delgroup" data-gid="${g.id}" title="删除分组">✕</button>
      </span></div>`;
  }
  gl.innerHTML = html;
  // 移动下拉
  const mv = $('#moveSel');
  const mvVal = mv.value;
  mv.innerHTML = '<option value="">移动选中到…</option>' +
    state.groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
  mv.value = mvVal;
  // 节点表
  const list = visibleNodes();
  $('#empty').hidden = list.length > 0;
  const selId = state.settings.selectedNodeId;
  $('#nodeBody').innerHTML = list.map(n => {
    const d = n.delay;
    const dHtml = d == null ? '<span class="delay none">—</span>'
      : d < 0 ? '<span class="delay bad">超时</span>'
      : `<span class="delay ${d < 200 ? 'good' : d < 500 ? 'mid' : 'bad'}">${d} ms</span>`;
    const live = state.connected && n.id === selId;
    return `<tr data-id="${n.id}" class="${n.id === selId ? 'selected' : ''}">
      <td><input type="checkbox" class="row-check" data-id="${n.id}" ${checked.has(n.id) ? 'checked' : ''}></td>
      <td><span class="nname">${live ? '<span class="live-dot"></span>' : ''}${esc(n.name)}</span></td>
      <td><span class="proto">${esc(n.type)}</span></td>
      <td class="server">${esc(n.server)}:${n.port}</td>
      <td>${dHtml}</td>
      <td>
        <button class="row-btn" data-act="connect" data-id="${n.id}">连接</button>
        <button class="row-btn" data-act="test" data-id="${n.id}">测速</button>
      </td></tr>`;
  }).join('');
  // 状态栏
  const sel = state.nodes.find(n => n.id === selId);
  $('#statusDot').classList.toggle('on', state.connected);
  $('#statusText').textContent = state.connected
    ? '已连接 · ' + (sel ? sel.name : '') + (state.settings.tun ? '(TUN)' : '(系统代理)')
    : (sel ? '未连接 · 已选 ' + sel.name : '未连接');
  $('#coreText').textContent = state.coreReady
    ? '内核运行中 · 127.0.0.1:' + (state.mixedPort || 7890)
    : '内核未就绪';
  const banner = $('#coreBanner');
  if (!state.coreReady && state.coreError) {
    $('#coreBannerMsg').textContent = '⚠ ' + state.coreError;
    banner.hidden = false;
  } else banner.hidden = true;
  updateDuration();
}
function updateDuration() {
  if (state && state.connected && state.connectedAt) {
    const s = Math.floor((Date.now() - state.connectedAt) / 1000);
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor(s % 3600 / 60)).padStart(2, '0');
    const sec = String(s % 60).padStart(2, '0');
    $('#duration').textContent = `${h}:${m}:${sec}`;
  } else $('#duration').textContent = '';
}
setInterval(updateDuration, 1000);

// ---------------- 弹窗 ----------------
let modalResolve = null;
function showModal(title, bodyHtml) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHtml;
  $('#modalMask').hidden = false;
  const first = $('#modalBody input, #modalBody textarea');
  if (first) setTimeout(() => first.focus(), 50);
  return new Promise(resolve => { modalResolve = resolve; });
}
function closeModal(val) {
  $('#modalMask').hidden = true;
  if (modalResolve) { modalResolve(val); modalResolve = null; }
}
$('#modalCancel').onclick = () => closeModal(null);
$('#modalOk').onclick = () => closeModal(true);
$('#modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(null); });

// ---------------- 事件 ----------------
$('#connectBtn').onclick = async () => {
  if (busy) return; busy = true;
  try {
    if (state.connected) await call('disconnect');
    else {
      if (!state.settings.selectedNodeId) { toast('先在列表里选一个节点'); return; }
      await call('connect', state.settings.selectedNodeId);
      toast('已连接');
    }
  } catch { /* toast 已提示 */ } finally { busy = false; }
};
document.querySelectorAll('#modeSeg button').forEach(b => {
  b.onclick = () => call('setMode', b.dataset.mode).catch(() => {});
});
$('#tunToggle').onchange = async e => {
  const on = e.target.checked;
  if (on && !confirm('TUN 模式接管全部流量,需要以管理员身份运行。\n没提权的话内核会启动失败。继续开启?')) {
    e.target.checked = false; return;
  }
  try { await call('setTun', on); toast(on ? 'TUN 已开启' : 'TUN 已关闭'); }
  catch { e.target.checked = !on; }
};
$('#adminBtn').onclick = () => {
  if (confirm('以管理员身份重启小茶代理?(TUN 模式需要)')) call('relaunchAdmin').catch(() => {});
};

$('#groupList').addEventListener('click', async e => {
  const actBtn = e.target.closest('button[data-act]');
  if (actBtn) {
    e.stopPropagation();
    const gid = actBtn.dataset.gid;
    const g = state.groups.find(x => x.id === gid);
    if (actBtn.dataset.act === 'rename') {
      const ok = await showModal('分组改名', `<label>名称</label><input type="text" id="mName" value="${esc(g.name)}">`);
      if (ok) await call('renameGroup', gid, $('#mName').value.trim()).catch(() => {});
    } else if (actBtn.dataset.act === 'delgroup') {
      if (confirm(`删除分组「${g.name}」和组内全部节点?`)) {
        if (currentGroup === gid) currentGroup = 'all';
        await call('deleteGroup', gid).catch(() => {});
      }
    }
    return;
  }
  const row = e.target.closest('.group');
  if (row) { currentGroup = row.dataset.gid; checked.clear(); render(); }
});
$('#addGroupBtn').onclick = async () => {
  const ok = await showModal('新建分组', '<label>分组名称</label><input type="text" id="mName" placeholder="如:香港 / 家里服务器">');
  if (ok && $('#mName').value.trim()) {
    const g = await call('addGroup', $('#mName').value.trim()).catch(() => null);
    if (g) { currentGroup = g.id; render(); }
  }
};
$('#importSubBtn').onclick = async () => {
  const ok = await showModal('订阅链接导入', `
    <label>分组名称</label><input type="text" id="mName" placeholder="如:机场订阅">
    <label>订阅地址</label><input type="text" id="mUrl" placeholder="https://…">
    <div class="hint">支持 Clash YAML 订阅和 base64 通用订阅。导入后自动建组,以后点「更新当前订阅」刷新。</div>`);
  if (!ok) return;
  const url = $('#mUrl').value.trim();
  if (!url) { toast('填订阅地址'); return; }
  toast('正在下载订阅…');
  const r = await call('importSub', $('#mName').value.trim(), url).catch(() => null);
  if (r) { currentGroup = r.groupId; toast(`导入成功,${r.added} 个节点`); render(); }
};
$('#importLinksBtn').onclick = async () => {
  const ok = await showModal('粘贴分享链接', `
    <label>分组名称(留空进默认分组)</label><input type="text" id="mName" placeholder="如:自建节点">
    <label>链接(一行一个,或整段 base64)</label><textarea id="mText" placeholder="hysteria2://…&#10;vless://…&#10;tuic://…"></textarea>
    <div class="hint">支持 vmess / vless / trojan / ss / hysteria2 / tuic / anytls。</div>`);
  if (!ok) return;
  const r = await call('importLinks', $('#mText').value, $('#mName').value.trim()).catch(() => null);
  if (r) { currentGroup = r.groupId; toast(`导入成功,${r.added} 个节点`); render(); }
};
$('#updateSubBtn').onclick = async () => {
  if (currentGroup === 'all') { toast('先在左边选一个订阅分组'); return; }
  toast('正在更新订阅…');
  const r = await call('updateSub', currentGroup).catch(() => null);
  if (r) toast(`更新完成,${r.added} 个节点`);
};

$('#search').oninput = e => { searchText = e.target.value.trim(); render(); };
$('#sortSel').onchange = e => { sortMode = e.target.value; render(); };
$('#checkAll').onchange = e => {
  checked = e.target.checked ? new Set(visibleNodes().map(n => n.id)) : new Set();
  render();
};
$('#testGroupBtn').onclick = async () => {
  const ids = visibleNodes().map(n => n.id);
  if (!ids.length) { toast('没有可测的节点'); return; }
  toast(`测速中,共 ${ids.length} 个…`);
  await call('testMany', ids).catch(() => {});
  toast('测速完成');
};
$('#testAllBtn').onclick = async () => {
  const ids = state.nodes.map(n => n.id);
  if (!ids.length) { toast('没有可测的节点'); return; }
  toast(`测速中,共 ${ids.length} 个…`);
  await call('testMany', ids).catch(() => {});
  toast('测速完成');
};
$('#moveSel').onchange = async e => {
  const gid = e.target.value;
  e.target.value = '';
  if (!gid) return;
  if (!checked.size) { toast('先勾选要移动的节点'); return; }
  await call('moveNodes', [...checked], gid).catch(() => {});
  checked.clear(); toast('已移动');
};
$('#deleteBtn').onclick = async () => {
  if (!checked.size) { toast('先勾选要删除的节点'); return; }
  if (!confirm(`删除选中的 ${checked.size} 个节点?`)) return;
  await call('deleteNodes', [...checked]).catch(() => {});
  checked.clear();
};

$('#nodeBody').addEventListener('click', async e => {
  const check = e.target.closest('.row-check');
  if (check) {
    check.checked ? checked.add(check.dataset.id) : checked.delete(check.dataset.id);
    return;
  }
  const btn = e.target.closest('button[data-act]');
  if (btn) {
    e.stopPropagation();
    const id = btn.dataset.id;
    if (btn.dataset.act === 'test') {
      btn.textContent = '…';
      await call('testNode', id).catch(() => {});
    } else if (btn.dataset.act === 'connect') {
      await call('connect', id).then(() => toast('已连接')).catch(() => {});
    }
    return;
  }
  const tr = e.target.closest('tr[data-id]');
  if (tr) await call('selectNode', tr.dataset.id).catch(() => {});
});
$('#nodeBody').addEventListener('dblclick', async e => {
  const tr = e.target.closest('tr[data-id]');
  if (tr) await call('connect', tr.dataset.id).then(() => toast('已连接')).catch(() => {});
});

$('#logBtn').onclick = async () => {
  const lines = await call('getLogs').catch(() => []);
  $('#logText').textContent = (lines || []).join('\n');
  $('#logDrawer').hidden = false;
  $('#logText').scrollTop = $('#logText').scrollHeight;
};
$('#logClose').onclick = () => { $('#logDrawer').hidden = true; };
$('#logExport').onclick = async () => {
  const f = await call('exportLogs').catch(() => null);
  if (f) toast('日志已导出: ' + f);
};
$('#coreLogBtn').onclick = () => $('#logBtn').click();
$('#coreRestartBtn').onclick = async () => {
  toast('正在重启内核…');
  try { await call('restartCore'); toast('内核已就绪'); } catch { /* toast 已提示 */ }
};
$('#dataDirBtn').onclick = () => call('openDataDir').catch(() => {});

window.api.onState(s => { state = s; render(); });
window.api.onTraffic(t => {
  $('#traffic').innerHTML = `↑ ${fmtBytes(t.upSpeed)}/s&nbsp;&nbsp;↓ ${fmtBytes(t.downSpeed)}/s`;
  $('#totals').textContent = `总 ↑ ${fmtBytes(t.up)} ↓ ${fmtBytes(t.down)} · ${t.connections} 连接`;
});
window.api.onLog(line => {
  if (!$('#logDrawer').hidden) {
    const el = $('#logText');
    el.textContent += '\n' + line;
    el.scrollTop = el.scrollHeight;
  }
});

call('getState').then(s => { state = s; render(); }).catch(() => {});

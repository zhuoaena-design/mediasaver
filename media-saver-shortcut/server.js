// 媒体保存快捷指令 · 卡密验证服务器（零依赖 Node.js）
// 功能：年卡生成/激活/作废、首次激活起365天、剩余天数倒计时接口、链接解析(og:video/og:image/直链)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 10000;
const DATA_FILE = path.join(__dirname, 'data.json');

function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { adminPassHash: null, cards: [] }; }
}
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }
let data = loadData();

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const genKey = () => {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `MS-${seg()}-${seg()}-${seg()}`;
};
const daysLeftOf = c => c.expiresAt ? Math.max(0, Math.ceil((new Date(c.expiresAt) - Date.now()) / 86400000)) : null;

function findCard(key) { return data.cards.find(c => c.key === String(key || '').trim().toUpperCase()); }

function validateCard(body) {
  const card = findCard(body.card);
  if (!card) return { error: '卡密不存在，请检查后重试', code: 404 };
  if (card.status === 'revoked') return { error: '该卡密已被作废，请联系卖家', code: 403 };
  if (card.activatedAt && card.deviceId && body.deviceId && card.deviceId !== body.deviceId)
    return { error: '该卡密已绑定其他设备，一人一卡', code: 403 };
  if (card.expiresAt && Date.now() > new Date(card.expiresAt).getTime())
    return { error: '年卡已到期，请联系卖家续费', code: 403, expiresAt: card.expiresAt, daysLeft: 0 };
  return { card };
}

// ===== 付费解析通道（SaverAPI）：海外平台优先走它，失败自动回落到下面的免费解析 =====
const SAVER_KEY = process.env.SAVERAPI_KEY || '';
const SAVER_BASE = process.env.SAVERAPI_BASE || 'https://saverapi.net';
const SAVER_HOSTS = /(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|threads\.net|threads\.com)/i;

function collectMedia(node, out) {
  if (!node || out.length >= 10) return;
  if (typeof node === 'string') {
    if (/^https?:\/\//i.test(node) && /\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(node))
      out.push({ url: node, type: /\.(mp4|mov|m4v|webm)(\?|$)/i.test(node) ? 'video' : 'image' });
    return;
  }
  if (Array.isArray(node)) { node.forEach(n => collectMedia(n, out)); return; }
  if (typeof node === 'object') {
    const t = String(node.type || node.format || '').toLowerCase();
    const u = node.download_url || node.url || node.link || node.video_url || node.image_url;
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && !/scontent.*(jpg|png)|thumb|poster/i.test(u + ' ' + (node.quality || '')) || (typeof u === 'string' && node.download_url === u)) {
      if (/\.(mp4|mov|m4v|webm)(\?|$)/i.test(u) || t.includes('video')) out.push({ url: u, type: 'video' });
      else if (/\.(jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(u) || t.includes('image') || t.includes('photo')) out.push({ url: u, type: 'image' });
    }
    ['medias', 'media', 'downloads', 'links', 'results', 'data'].forEach(k => { if (node[k]) collectMedia(node[k], out); });
  }
}

async function parseViaSaver(url, farmat) {
  // YouTube 走专用下载端点 /api/youtube-api（参数名官方就拼作 farmat），文件直链在返回的 url 字段
  if (/(youtube\.com|youtu\.be)/i.test(url)) {
    const ALLOWED = ['144', '240', '360', '480', '720', '1080', '1440', '2160', 'mp3'];
    const f = ALLOWED.includes(String(farmat)) ? String(farmat) : '1080';
    const r = await fetch(`${SAVER_BASE}/api/youtube-api?url=${encodeURIComponent(url)}&farmat=${f}`, {
      headers: { 'x-api-key': SAVER_KEY, 'Accept': 'application/json' },
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.error) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
    const out = [];
    if (typeof d.url === 'string' && /^https?:\/\//i.test(d.url)) out.push({ url: d.url, type: f === 'mp3' ? 'audio' : 'video' });
    if (typeof d.download_url === 'string' && /^https?:\/\//i.test(d.download_url) && d.download_url !== d.url) out.push({ url: d.download_url, type: f === 'mp3' ? 'audio' : 'video' });
    // 视频模式附带封面图（thumb 字段不在 collectMedia 的收集范围内，单独取）
    if (f !== 'mp3') {
      const th = d.thumb || d.thumbnail || (Array.isArray(d.thumbnails) ? (d.thumbnails[0] && (d.thumbnails[0].url || d.thumbnails[0])) : null);
      if (typeof th === 'string' && /^https?:\/\//i.test(th) && !out.find(m => m.url === th)) out.push({ url: th, type: 'image' });
    }
    if (!out.length) throw new Error('付费解析通道没有返回媒体');
    console.log('[parse] youtube farmat=' + f + ' n=' + out.length, out.map(x => x.type).join(','));
    return out;
  }
  const r = await fetch(`${SAVER_BASE}/api/all-in-one-downloader-api?url=${encodeURIComponent(url)}`, {
    headers: { 'x-api-key': SAVER_KEY, 'Accept': 'application/json' },
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || d.error) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  const out = [];
  collectMedia(d, out);
  // 主下载链接优先（文档标准字段 download_url）
  if (typeof d.download_url === 'string' && /^https?:\/\//i.test(d.download_url)) {
    const t = String(d.type || '').toLowerCase().includes('image') ? 'image' : 'video';
    if (!out.find(m => m.url === d.download_url)) out.unshift({ url: d.download_url, type: t });
  }
  const seen = new Set(); const media = out.filter(m => !seen.has(m.url) && seen.add(m.url));
  if (!media.length) throw new Error('付费解析通道没有返回媒体');
  return media;
}

async function parseMedia(url, farmat) {
  if (!/^https?:\/\//i.test(url)) throw new Error('链接格式不对');
  // 直链媒体
  if (/\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(url)) {
    const isVideo = /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
    console.log('[parse] via=direct', url.slice(0, 100));
    return [{ url, type: isVideo ? 'video' : 'image' }];
  }
  // 海外平台：先走付费解析通道，失败回落
  let saverMsg = '';
  if (SAVER_KEY && SAVER_HOSTS.test(url)) {
    try { const m = await parseViaSaver(url, farmat); console.log('[parse] via=saver ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | ')); return m; }
    catch (e) { saverMsg = e.message || ''; console.log('[parse] via=saver FAIL', saverMsg); /* 回落到免费解析 */ }
  }
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  });
  const finalUrl = res.url || url;
  if (/\.(mp4|mov|jpg|jpeg|png|webp)(\?|$)/i.test(finalUrl)) {
    return [{ url: finalUrl, type: /\.(mp4|mov)/i.test(finalUrl) ? 'video' : 'image' }];
  }
  const html = await res.text();
  const pick = re => { const m = html.match(re); return m ? m[1].replace(/&amp;/g, '&') : null; };
  const out = [];
  const video = pick(/property="og:video(?::url|:secure_url)?"[^>]*content="([^"]+)"/i)
    || pick(/content="([^"]+)"[^>]*property="og:video/i)
    || pick(/name="twitter:player:stream"[^>]*content="([^"]+)"/i);
  if (video) out.push({ url: video, type: 'video' });
  if (!out.length) {
    const mp4s = [...new Set([...html.matchAll(/https?:\/\/[^"'\\\s]+\.mp4[^"'\\\s]*/gi)].map(m => m[0]))].slice(0, 5);
    mp4s.forEach(u => out.push({ url: u, type: 'video' }));
  }
  const image = pick(/property="og:image"[^>]*content="([^"]+)"/i) || pick(/content="([^"]+)"[^>]*property="og:image/i);
  if (image && !out.length) out.push({ url: image, type: 'image' });
  if (!out.length) { console.log('[parse] via=og FAIL', url.slice(0, 100)); throw new Error('这个链接没解析到可保存的媒体（平台可能拦截或需要登录），请换分享链接重试' + (saverMsg ? '｜付费通道返回：' + saverMsg : '')); }
  console.log('[parse] via=og ok n=' + out.length, out.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
  return out;
}

function readBody(req) {
  return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
const sessions = new Set();
function isAdmin(req) { const t = (req.headers.cookie || '').match(/ms_admin=([a-f0-9]+)/); return t && sessions.has(t[1]); }

const ADMIN_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>快捷指令卡密后台</title><style>body{font-family:-apple-system,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;background:#f7f7f8}input,button,textarea{font-size:15px;padding:8px;border-radius:8px;border:1px solid #ccc}button{background:#111;color:#fff;border:0;cursor:pointer}table{width:100%;border-collapse:collapse;background:#fff}td,th{border-bottom:1px solid #eee;padding:7px;text-align:left;font-size:13px}.card{background:#fff;padding:16px;border-radius:12px;margin-bottom:16px}</style></head>
<body><h2>📲 媒体保存快捷指令 · 卡密后台</h2>
<div class="card" id="loginBox"><p id="loginTip">输入管理员口令（首次使用时输入即设为口令）</p><input type="password" id="pw" placeholder="管理员口令"> <button onclick="login()">登录</button></div>
<div id="main" style="display:none">
<div class="card"><b>批量生成年卡</b>（未激活不过期，首次激活起365天）<br><br>数量 <input id="n" type="number" value="10" style="width:70px"> 备注 <input id="note" placeholder="如：小红书店铺批次1"> <button onclick="gen()">生成</button>
<p><button onclick="exp()">导出数据JSON备份</button> <label style="border:1px solid #ccc;padding:8px;border-radius:8px;cursor:pointer">导入数据JSON<input type="file" id="imp" style="display:none" onchange="impF(this)"></label></p>
<pre id="newKeys" style="white-space:pre-wrap"></pre></div>
<div class="card"><b>卡密列表</b><div id="list"></div></div></div>
<script>
async function api(u,o={}){const r=await fetch(u,{headers:{'Content-Type':'application/json'},...o});return r.json()}
async function login(){const d=await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:pw.value})});if(d.ok){loginBox.style.display='none';main.style.display='block';refresh()}else alert(d.error||'口令错误')}
async function refresh(){const d=await api('/api/admin/cards');list.innerHTML='<table><tr><th>卡密</th><th>备注</th><th>状态</th><th>激活</th><th>到期</th><th>剩余</th><th>次数</th><th>操作</th></tr>'+d.cards.map(c=>'<tr><td>'+c.key+'</td><td>'+(c.note||'')+'</td><td>'+(c.status==='revoked'?'已作废':!c.activatedAt?'未激活':(c.daysLeft===0?'已过期':'使用中'))+'</td><td>'+(c.activatedAt||'-')+'</td><td>'+(c.expiresAt||'-')+'</td><td>'+(c.daysLeft==null?'-':c.daysLeft+'天')+'</td><td>'+c.useCount+'</td><td><button onclick="rev(\\''+c.key+'\\')">'+(c.status==='revoked'?'恢复':'作废')+'</button></td></tr>').join('')+'</table>'}
async function gen(){const d=await api('/api/admin/generate',{method:'POST',body:JSON.stringify({count:+n.value,note:note.value})});newKeys.textContent=d.keys.join('\\n');refresh()}
async function rev(k){await api('/api/admin/revoke',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function exp(){const d=await api('/api/admin/export');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='media-saver-backup.json';a.click()}
function impF(i){const f=i.files[0];f.text().then(async t=>{await api('/api/admin/import',{method:'POST',body:t});alert('导入完成，请用原口令重新登录');location.reload()})}
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && u.pathname === '/admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(ADMIN_HTML); }
    if (req.method === 'GET' && u.pathname === '/') return json(res, 200, { ok: true, service: 'media-saver-card-server', saverApi: !!SAVER_KEY });

    if (req.method === 'POST' && u.pathname === '/api/activate') {
      const b = await readBody(req); const card = findCard(b.card);
      if (!card) return json(res, 404, { ok: false, error: '卡密不存在，请检查后重试' });
      if (card.status === 'revoked') return json(res, 403, { ok: false, error: '该卡密已被作废，请联系卖家' });
      if (!card.activatedAt) {
        card.activatedAt = new Date().toISOString();
        card.expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
        // 设备码由服务器生成并回传，快捷指令只需把它存进本地卡密文件，下次带回来即可
        card.deviceId = b.deviceId || ('dev-' + crypto.randomUUID());
      } else if (card.deviceId && b.deviceId && card.deviceId !== b.deviceId) {
        return json(res, 403, { ok: false, error: '该卡密已绑定其他设备，一人一卡' });
      }
      const v = validateCard(b); if (v.error) return json(res, v.code, { ok: false, error: v.error, expiresAt: v.expiresAt, daysLeft: v.daysLeft });
      saveData(data);
      return json(res, 200, { ok: true, deviceId: card.deviceId, activatedAt: card.activatedAt, expiresAt: card.expiresAt, daysLeft: daysLeftOf(card), message: `激活成功，年卡剩余 ${daysLeftOf(card)} 天` });
    }
    if (req.method === 'POST' && u.pathname === '/api/check') {
      const b = await readBody(req); const v = validateCard(b);
      if (v.error) return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null, expiresAt: v.expiresAt ?? null });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      return json(res, 200, { ok: true, expiresAt: v.card.expiresAt, daysLeft: daysLeftOf(v.card) });
    }
    if (req.method === 'POST' && u.pathname === '/api/parse') {
      const b = await readBody(req); const v = validateCard(b);
      if (v.error) return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      try {
        const media = await parseMedia(String(b.url || ''), String(b.farmat || ''));
        v.card.useCount++; v.card.lastUsedAt = new Date().toISOString(); saveData(data);
        return json(res, 200, { ok: true, media, daysLeft: daysLeftOf(v.card), expiresAt: v.card.expiresAt });
      } catch (e) { return json(res, 422, { ok: false, error: e.message }); }
    }
    // admin
    if (req.method === 'POST' && u.pathname === '/api/admin/login') {
      const b = await readBody(req);
      if (!data.adminPassHash) { data.adminPassHash = sha(b.password); saveData(data); }
      if (sha(b.password) !== data.adminPassHash) return json(res, 401, { ok: false, error: '口令错误' });
      const t = crypto.randomBytes(16).toString('hex'); sessions.add(t);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `ms_admin=${t}; Path=/; HttpOnly` });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (u.pathname.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return json(res, 401, { ok: false, error: '未登录' });
      if (req.method === 'GET' && u.pathname === '/api/admin/cards')
        return json(res, 200, { cards: data.cards.map(c => ({ ...c, daysLeft: daysLeftOf(c) })) });
      if (req.method === 'GET' && u.pathname === '/api/admin/export') return json(res, 200, data);
      const b = await readBody(req);
      if (u.pathname === '/api/admin/generate') {
        const keys = []; const n = Math.min(200, Math.max(1, +b.count || 1));
        for (let i = 0; i < n; i++) { const key = genKey(); data.cards.push({ key, note: b.note || '', createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null }); keys.push(key); }
        saveData(data); return json(res, 200, { ok: true, keys });
      }
      if (u.pathname === '/api/admin/revoke') { const c = findCard(b.key); if (c) { c.status = c.status === 'revoked' ? 'active' : 'revoked'; saveData(data); } return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/import') { data = b; saveData(data); sessions.clear(); return json(res, 200, { ok: true }); }
    }
    return json(res, 404, { ok: false, error: 'not found' });
  } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
});
server.listen(PORT, () => console.log('listening on ' + PORT));

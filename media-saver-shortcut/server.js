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
// ===== 数据存储：优先 Upstash Redis（云端，部署/休眠/重启都不丢）；没配 Redis 时才落本地文件。
// 教训（2026-11-30 实锤）：Render 免费版的本地磁盘不可靠，服务休眠醒来后 data.json 会回退，
// 激活记录被回退没了两次。卖卡数据必须外置，服务器本身保持无状态。
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const USE_REDIS = !!(REDIS_URL && REDIS_TOKEN);
let redisReady = false;
let data = { adminPassHash: null, cards: [] };
async function redisCmd(cmd) {
  const r = await fetch(REDIS_URL, { method: 'POST', headers: { 'Authorization': 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || d.error) throw new Error('redis HTTP ' + r.status + (d && d.error ? ' ' + d.error : ''));
  return d.result;
}
async function initData() {
  if (USE_REDIS) {
    try {
      const raw = await redisCmd(['GET', 'mediasaver:data']);
      if (raw) { const p = JSON.parse(raw); if (p && Array.isArray(p.cards)) data = p; }
      normalizeData();
      redisReady = true;
      console.log('[data] redis loaded, cards=' + data.cards.length);
      return;
    } catch (e) { console.log('[data] redis load FAIL, fallback to file:', e.message); }
  }
  data = loadData();
  normalizeData();
  console.log('[data] file loaded, cards=' + (data.cards || []).length);
}
function saveData(d) {
  if (USE_REDIS && redisReady) {
    redisCmd(['SET', 'mediasaver:data', JSON.stringify(d)]).catch(e => console.log('[data] redis save FAIL', e.message));
    return;
  }
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); } catch {}
}

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const genKey = () => {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `MS-${seg()}-${seg()}-${seg()}`;
};
const daysLeftOf = c => c.expiresAt ? Math.max(0, Math.ceil((new Date(c.expiresAt) - Date.now()) / 86400000)) : null;

// ===== 自建购买（v8.7）：订单号 LU+日期+6 位无歧义随机字符（去掉 0/O/1/I/L），
// 它是买家查看订单/卡密的唯一凭证，必须不可猜
const ORDER_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const genOrderNo = () => {
  const d = new Date();
  const ymd = '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  let s = '';
  for (let i = 0; i < 6; i++) s += ORDER_CHARS[crypto.randomInt(ORDER_CHARS.length)];
  return 'LU' + ymd + '-' + s;
};
const findOrder = no => (data.orders || []).find(o => o.orderNo === String(no || '').trim().toUpperCase());
// 下单防灌水：同一 IP 每小时最多 20 单（内存计数，重启清零即可）
const buyHits = new Map();
function buyRateOk(ip) {
  const now = Date.now();
  const arr = (buyHits.get(ip) || []).filter(t => now - t < 3600000);
  if (arr.length >= 20) { buyHits.set(ip, arr); return false; }
  arr.push(now); buyHits.set(ip, arr);
  return true;
}
// 订单查找防枚举：同一 IP 每小时最多 30 次（内存计数，重启清零即可）
const lookupHits = new Map();
function lookupRateOk(ip) {
  const now = Date.now();
  const arr = (lookupHits.get(ip) || []).filter(t => now - t < 3600000);
  if (arr.length >= 30) { lookupHits.set(ip, arr); return false; }
  arr.push(now); lookupHits.set(ip, arr);
  return true;
}

// ===== 订单微信推送（Server酱）：卖家在后台填 SendKey 后，新订单/买家标记付款都会推到卖家微信。
// 推送是旁路通知：fire-and-forget、5 秒超时、失败只记日志，绝不阻塞或拖垮买家的下单/付款请求；没填 Key 就静默跳过。
// PUSH_BASE_URL 仅供本地测试覆盖，生产默认就是 Server酱官方地址。
const PUSH_BASE_URL = (process.env.PUSH_BASE_URL || 'https://sctapi.ftqq.com').replace(/\/+$/, '');
const SITE_BASE = 'https://mediasaver-fafo.onrender.com';
const PAY_METHOD_LABEL = { wechat: '微信支付', alipay: '支付宝', paypal: 'PayPal' };
const fmtShanghai = iso => { try { return new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }); } catch { return String(iso || ''); } };
async function pushSend(key, title, desp) {
  if (!key) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(PUSH_BASE_URL + '/' + encodeURIComponent(key) + '.send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title, desp }).toString(),
      signal: ctl.signal,
    });
    const d = await r.json().catch(() => null);
    if (d && typeof d.code === 'number') return d.code === 0;
    return r.ok;
  } catch (e) { console.log('[push] FAIL', e.message); return false; }
  finally { clearTimeout(timer); }
}
function pushNotify(title, desp) {
  const key = (data.buyConfig && data.buyConfig.pushKey) || '';
  if (!key) return;
  pushSend(key, title, desp).then(ok => { if (!ok) console.log('[push] not delivered:', title); }).catch(() => {});
}
function pushNewOrder(o) {
  const desp = [
    '💰 金额：¥' + o.amount,
    '👤 买家联系方式：' + (o.contact || '（未填）'),
    '🕐 下单时间：' + fmtShanghai(o.createdAt),
    '',
    '订单页：' + SITE_BASE + '/buy/' + o.orderNo,
    '卖家后台：' + SITE_BASE + '/admin',
  ].join('\n');
  pushNotify('🛒 新订单 ' + o.orderNo, desp);
}
function pushPaidOrder(o) {
  const lines = [
    '💰 金额：¥' + o.amount,
    '👤 买家联系方式：' + (o.contact || '（未填）'),
    '💳 付款方式：' + (PAY_METHOD_LABEL[o.payMethod] || o.payMethod || '（买家未选）'),
    '🕐 下单时间：' + fmtShanghai(o.createdAt),
    '🕐 标记付款：' + fmtShanghai(o.paidAt),
    '',
    '⚠️ 请先到对应渠道核对收款到账，确认无误再回后台点「发卡」',
  ];
  if (o.payMethod === 'paypal') lines.push('付款渠道：PayPal，请到 PayPal 活动页核对');
  lines.push('', '订单页：' + SITE_BASE + '/buy/' + o.orderNo, '卖家后台：' + SITE_BASE + '/admin');
  pushNotify('💰 买家已付款待发卡 ' + o.orderNo, lines.join('\n'));
}

// 兼容旧备份：导入的 JSON 可能没有 platformStatus / feedback 字段，统一补齐
function normalizeData() {
  if (!data || typeof data !== 'object') data = { adminPassHash: null, cards: [] };
  if (!Array.isArray(data.cards)) data.cards = [];
  if (!data.platformStatus || typeof data.platformStatus !== 'object') data.platformStatus = {};
  if (!Array.isArray(data.feedback)) data.feedback = [];
  if (!data.appConfig || typeof data.appConfig !== 'object') data.appConfig = { latestVer: 0, updateNote: '', updateUrl: '' };
  if (!Array.isArray(data.orders)) data.orders = [];
  if (!data.buyConfig || typeof data.buyConfig !== 'object') data.buyConfig = { price: 23, qrImg: '', aliQrImg: '', paypal: '', shortcutUrl: '', pushKey: '', enabled: true };
  if (typeof data.buyConfig.price !== 'number') data.buyConfig.price = 23;
  if (typeof data.buyConfig.qrImg !== 'string') data.buyConfig.qrImg = '';
  if (typeof data.buyConfig.aliQrImg !== 'string') data.buyConfig.aliQrImg = '';
  if (typeof data.buyConfig.paypal !== 'string') data.buyConfig.paypal = '';
  if (typeof data.buyConfig.shortcutUrl !== 'string') data.buyConfig.shortcutUrl = '';
  if (typeof data.buyConfig.pushKey !== 'string') data.buyConfig.pushKey = '';
  if (typeof data.buyConfig.enabled !== 'boolean') data.buyConfig.enabled = true;
}

// 平台状态页：每个平台一行，可在后台贴链接实测；通道与 parseMedia 的分流保持一致
const PLATFORMS = [
  { id: 'youtube', name: 'YouTube', channel: '海外通道', hosts: /youtube\.com|youtu\.be/i },
  { id: 'instagram', name: 'Instagram', channel: '海外通道', hosts: /instagram\.com/i },
  { id: 'tiktok', name: 'TikTok', channel: '海外通道', hosts: /tiktok\.com/i },
  { id: 'facebook', name: 'Facebook', channel: '海外通道', hosts: /facebook\.com|fb\.watch/i },
  { id: 'x', name: 'X（推特）', channel: '海外通道', hosts: /twitter\.com|(^|\.)x\.com/i },
  { id: 'threads', name: 'Threads', channel: '海外通道', hosts: /threads\.net|threads\.com/i },
  { id: 'douyin', name: '抖音', channel: '国内通道', hosts: /douyin\.com|iesdouyin\.com/i },
  { id: 'xiaohongshu', name: '小红书', channel: '已关闭', hosts: /xiaohongshu\.com|xhslink\.com/i, off: true },
  { id: 'kuaishou', name: '快手', channel: '国内通道', hosts: /kuaishou\.com|gifshow\.com/i },
  { id: 'bilibili', name: 'Bilibili（仅标清）', channel: '国内通道', hosts: /bilibili\.com|b23\.tv/i },
  { id: 'weibo', name: '微博', channel: '国内通道', hosts: /weibo\.com|weibo\.cn/i },
  { id: 'other', name: '其他网页/直链', channel: '免费解析', hosts: /./ },
];
const platformOf = url => PLATFORMS.find(p => p.hosts.test(String(url || ''))) || PLATFORMS[PLATFORMS.length - 1];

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

const isVideoUrl = u => /\.(mp4|mov|m4v|webm|mkv)(\?|&|$)/i.test(u);
const isImageUrl = u => /\.(jpe?g|png|webp|gif|heic|avif)(\?|&|$)/i.test(u);

// 通用媒体收集器：递归扫解析服务的返回 JSON，把视频/图片直链都收齐（图文、轮播一张不漏）
// 注意：不要按域名/缩略图字样排除 scontent 等 CDN 链接——Instagram 的帖子原图本身就托管在 scontent 上，排掉等于把正文图片排没了
function collectMedia(node, out) {
  if (!node || out.length >= 20) return;
  if (typeof node === 'string') {
    if (/^https?:\/\//i.test(node) && (isVideoUrl(node) || isImageUrl(node)))
      out.push({ url: node, type: isVideoUrl(node) ? 'video' : 'image' });
    return;
  }
  if (Array.isArray(node)) { node.forEach(n => collectMedia(n, out)); return; }
  if (typeof node === 'object') {
    const t = String(node.type || node.format || node.media_type || '').toLowerCase();
    // Instagram 风格的版本列表（video_versions / image_versions2.candidates）：按分辨率取最大的一档（原图/最高清）
    const versionLists = [
      { arr: node.video_versions, kind: 'video' },
      { arr: node.image_versions2 && node.image_versions2.candidates, kind: 'image' },
      { arr: node.image_versions && node.image_versions.candidates, kind: 'image' },
      { arr: Array.isArray(node.candidates) ? node.candidates : null, kind: isVideoUrl(String((node.candidates || [{}])[0].url || '')) ? 'video' : 'image' },
    ];
    for (const vl of versionLists) {
      if (Array.isArray(vl.arr) && vl.arr.length) {
        const sorted = vl.arr.filter(c => c && typeof (c.url || c.src) === 'string')
          .sort((a, b) => (Number(b.width) || 0) * (Number(b.height) || 0) - (Number(a.width) || 0) * (Number(a.height) || 0));
        if (sorted.length) out.push({ url: sorted[0].url || sorted[0].src, type: vl.kind });
      }
    }
    const u = node.download_url || node.url || node.link || node.video_url || node.image_url || node.src;
    if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
      if (isVideoUrl(u) || t.includes('video')) out.push({ url: u, type: 'video' });
      else if (isImageUrl(u) || t.includes('image') || t.includes('photo') || t.includes('carousel') || t.includes('graphic') || t.includes('album')) out.push({ url: u, type: 'image' });
      else if (node.download_url === u) out.push({ url: u, type: 'video' }); // 主下载链接且无从判型时按视频兜底（顶层会在 parseViaSaver 按 d.type 修正图片帖）
    }
    ['medias', 'media', 'downloads', 'links', 'results', 'result', 'data', 'images', 'photos', 'carousel', 'items', 'urls', 'children', 'resources', 'list', 'post', 'detail', 'info', 'content'].forEach(k => { if (node[k]) collectMedia(node[k], out); });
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
    // 视频模式附带封面图：优先用 YouTube 官方最高清封面（maxresdefault 1280×720），
    // 没有高清封面时回退 hqdefault，再不行才用通道返回的缩略图（thumb 通常只有几百像素，太糊）
    if (f !== 'mp3') {
      let cover = null;
      const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1];
      if (vid) {
        for (const q of ['maxresdefault', 'hqdefault']) {
          try {
            const cu = `https://i.ytimg.com/vi/${vid}/${q}.jpg`;
            const cr = await fetch(cu, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            if (!cr.ok) continue;
            const buf = Buffer.from(await cr.arrayBuffer());
            // 无高清封面时官方会返回 120×90 的占位小图（约 1-2KB），用大小排除
            if (buf.length > 8000) { cover = cu; break; }
          } catch {}
        }
      }
      const th = cover || d.thumb || d.thumbnail || (Array.isArray(d.thumbnails) ? (d.thumbnails[0] && (d.thumbnails[0].url || d.thumbnails[0])) : null);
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
  console.log('[parse] saver keys', Object.keys(d).join(','), 'type=' + (d.type || ''));
  const out = [];
  collectMedia(d, out);
  // 主下载链接优先（文档标准字段 download_url），并按顶层 type 修正类型（图片帖别误标成视频）
  if (typeof d.download_url === 'string' && /^https?:\/\//i.test(d.download_url)) {
    const dt = String(d.type || '').toLowerCase();
    const t = (dt.includes('image') || dt.includes('photo') || dt.includes('carousel')) ? 'image'
      : isVideoUrl(d.download_url) ? 'video' : isImageUrl(d.download_url) ? 'image' : 'video';
    const ex = out.find(m => m.url === d.download_url);
    if (ex) { ex.type = t; out.splice(out.indexOf(ex), 1); out.unshift(ex); }
    else out.unshift({ url: d.download_url, type: t });
  }
  const seen = new Set(); const media = out.filter(m => !seen.has(m.url) && seen.add(m.url));
  if (!media.length) throw new Error('付费解析通道没有返回媒体');
  return media;
}

// ===== 国内解析通道（TikHub）：抖音/小红书/快手/B站/微博，失败自动回落到免费解析 =====
const TIKHUB_KEY = process.env.TIKHUB_KEY || '';
const TIKHUB_BASE = process.env.TIKHUB_BASE || 'https://api.tikhub.io';
const DOMESTIC_HOSTS = /(douyin\.com|iesdouyin\.com|xiaohongshu\.com|xhslink\.com|kuaishou\.com|gifshow\.com|bilibili\.com|b23\.tv|weibo\.com|weibo\.cn)/i;

async function tikhub(p) {
  const r = await fetch(TIKHUB_BASE + p, { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json' } });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || (d.code !== undefined && d.code !== 200)) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  return d.data;
}

function deepFind(node, key, depth) {
  if (!node || (depth || 0) > 6) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = deepFind(n, key, (depth || 0) + 1); if (r != null) return r; } return null; }
  if (typeof node === 'object') {
    if (node[key] !== undefined) return node[key];
    for (const v of Object.values(node)) { const r = deepFind(v, key, (depth || 0) + 1); if (r != null) return r; }
  }
  return null;
}

function extractDouyin(data) {
  const aw = data && (data.aweme_detail || (data.data && data.data.aweme_detail));
  if (!aw) return [];
  const out = [];
  if (aw.video) {
    let best = null;
    if (Array.isArray(aw.video.bit_rate)) {
      for (const br of aw.video.bit_rate) {
        const urls = br && br.play_addr && br.play_addr.url_list;
        if (urls && urls.length) {
          const score = (Number(br.play_addr.width) || 0) * (Number(br.play_addr.height) || 0) || Number(br.bit_rate) || 0;
          if (!best || score > best.score) best = { url: urls[0], score };
        }
      }
    }
    const u = best ? best.url : (aw.video.play_addr && aw.video.play_addr.url_list && aw.video.play_addr.url_list[0]);
    if (u) out.push({ url: u, type: 'video' });
  }
  if (Array.isArray(aw.images)) {
    for (const img of aw.images) {
      const list = (img && img.url_list) || [];
      // 同一张图有多个档位：优先 jpeg（url_list[0] 常是最压缩的 webp）；不要用 download_url_list，那是带官方水印的版本
      const u = list.find(x => /\.jpe?g(\?|&|$)/i.test(x)) || list[0];
      if (u) out.push({ url: u, type: 'image' });
    }
  }
  return out;
}

function xhsNote(data) {
  const arr = data && data.data;
  return (Array.isArray(arr) && arr[0] && Array.isArray(arr[0].note_list)) ? arr[0].note_list[0] : null;
}

async function parseXiaohongshu(url) {
  const q = 'share_text=' + encodeURIComponent(url);
  const d1 = await tikhub('/api/v1/xiaohongshu/app_v2/get_image_note_detail?' + q);
  const note = xhsNote(d1);
  if (!note) throw new Error('小红书没有返回笔记内容');
  const out = [];
  if (Array.isArray(note.images_list)) {
    for (const im of note.images_list) {
      const u = im && (im.url_size_large || im.url);
      if (u) out.push({ url: u, type: 'image' });
    }
  }
  if (String(note.type || '').toLowerCase() === 'video') {
    // 图文接口对视频笔记只给封面，再调视频接口取播放地址（多花一次调用费）
    const d2 = await tikhub('/api/v1/xiaohongshu/app_v2/get_video_note_detail?' + q);
    const vn = xhsNote(d2) || note;
    const streams = vn && vn.video_info_v2 && vn.video_info_v2.media && vn.video_info_v2.media.stream;
    if (streams) {
      const all = [...(streams.h264 || []), ...(streams.h265 || []), ...(streams.h266 || []), ...(streams.av1 || [])]
        .filter(s => s && s.master_url)
        .sort((a, b) => (Number(b.size) || (Number(b.width) || 0) * (Number(b.height) || 0)) - (Number(a.size) || (Number(a.width) || 0) * (Number(a.height) || 0)));
      if (all.length) out.unshift({ url: all[0].master_url, type: 'video' });
    }
  }
  if (!out.length) collectMedia(d1, out);
  return out;
}

function extractKuaishou(data) {
  const out = [];
  const mv = deepFind(data, 'mainMvUrls');
  if (Array.isArray(mv)) {
    for (const m of mv) { const u = m && (typeof m === 'string' ? m : m.url); if (typeof u === 'string') { out.push({ url: u, type: 'video' }); break; } }
  }
  return out;
}

async function parseBilibili(url) {
  let target = url;
  if (/b23\.tv/i.test(url)) { try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {} }
  const detail = await tikhub('/api/v1/bilibili/web/fetch_one_video_v3?url=' + encodeURIComponent(target));
  const dd = (detail && (detail.data || detail)) || {};
  const bvid = dd.bvid || (target.match(/BV[0-9A-Za-z]+/) || [])[0];
  const cid = (Array.isArray(dd.pages) && dd.pages.length && dd.pages[0].cid) || dd.cid;
  const out = [];
  if (bvid && cid) {
    const play = await tikhub('/api/v1/bilibili/web/fetch_video_playurl?bv_id=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid));
    const pd = (play && (play.data || play)) || {};
    // 只取 durl 直链 MP4（可直接下载）；高清是 dash 音画分离流，快捷指令无法合并，故不取
    if (Array.isArray(pd.durl) && pd.durl.length && pd.durl[0].url) out.push({ url: pd.durl[0].url, type: 'video' });
  }
  if (out.length && (dd.pic || dd.cover)) out.push({ url: dd.pic || dd.cover, type: 'image' });
  return out;
}

async function parseWeibo(url) {
  let target = url;
  if (/t\.cn/i.test(url)) { try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {} }
  const m = target.match(/status(?:es)?\/([0-9A-Za-z]+)/) || target.match(/weibo\.(?:com|cn)\/\d+\/([0-9A-Za-z]+)/);
  if (!m) throw new Error('微博链接里没找到帖子ID');
  const data = await tikhub('/api/v1/weibo/app/fetch_status_detail?status_id=' + encodeURIComponent(m[1]));
  const out = [];
  const picInfos = deepFind(data, 'pic_infos');
  const picIds = deepFind(data, 'pic_ids');
  if (picInfos) {
    const ids = (Array.isArray(picIds) && picIds.length) ? picIds : Object.keys(picInfos);
    for (const id of ids) {
      const info = picInfos[id];
      const u = info && ((info.original && info.original.url) || (info.large && info.large.url) || (info.bmiddle && info.bmiddle.url));
      if (u) out.push({ url: u, type: 'image' });
    }
  }
  const mediaInfo = deepFind(data, 'media_info');
  if (mediaInfo) {
    const v = mediaInfo.stream_url_hd || mediaInfo.mp4_720p_mp4 || mediaInfo.stream_url || mediaInfo.mp4_hd_url;
    if (v) out.unshift({ url: v, type: 'video' });
  }
  if (!out.length) collectMedia(data, out);
  return out;
}

async function parseViaTikHub(url) {
  let out = [];
  if (/(douyin\.com|iesdouyin\.com)/i.test(url)) {
    const data = await tikhub('/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
    out = extractDouyin(data);
    if (!out.length) collectMedia(data, out);
  } else if (/(xiaohongshu\.com|xhslink\.com)/i.test(url)) {
    out = await parseXiaohongshu(url);
  } else if (/(kuaishou\.com|gifshow\.com)/i.test(url)) {
    const data = await tikhub('/api/v1/kuaishou/app/fetch_one_video_by_url?url=' + encodeURIComponent(url));
    out = extractKuaishou(data);
    if (!out.length) collectMedia(data, out);
  } else if (/(bilibili\.com|b23\.tv)/i.test(url)) {
    out = await parseBilibili(url);
  } else if (/(weibo\.com|weibo\.cn)/i.test(url)) {
    out = await parseWeibo(url);
  }
  const seen = new Set();
  out = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!out.length) throw new Error('国内解析通道没有返回媒体');
  return out;
}

// ===== 链接质检：上游偶尔返回签名失效的坏链接，手机下载到的是 "Bad URL hash" 之类的错误文本。
// 服务器先逐个验：凡是返回文本（text/*）而不是媒体的，确定是坏链接，直接剔除；
// 网络超时等不确定的情况一律保留，避免误杀好链接。
async function verifyMedia(media) {
  const check = async (m) => {
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 8000);
      let r;
      try {
        r = await fetch(m.url, {
          redirect: 'follow',
          signal: ctl.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Range': 'bytes=0-0' },
        });
      } finally { clearTimeout(to); }
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      try { if (r.body) await r.body.cancel(); } catch {}
      if (/^(image|video|audio)\//.test(ct)) return true;
      if (/^text\//.test(ct) || ct.includes('json')) return false;
      return true;
    } catch { return true; }
  };
  const flags = await Promise.all(media.map(check));
  const kept = media.filter((_, i) => flags[i]);
  if (kept.length !== media.length) console.log('[parse] verify dropped ' + (media.length - kept.length) + '/' + media.length);
  return kept;
}

async function parseMedia(url, farmat) {
  if (!/^https?:\/\//i.test(url)) throw new Error('链接格式不对');
  // 不提供小红书解析（2026-11-30 用户决定）：其接口单价是其他国内平台的约 15 倍，
  // 在走任何付费通道之前直接拒绝，避免买家误贴被扣费；TikHub 的小红书解析代码保留但不会被走到
  if (/xiaohongshu\.com|xhslink\.com/i.test(url)) throw new Error('暂不支持小红书链接');
  // 直链媒体
  if (/\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(url)) {
    const isVideo = /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
    console.log('[parse] via=direct', url.slice(0, 100));
    return [{ url, type: isVideo ? 'video' : 'image' }];
  }
  // 海外平台：先走付费解析通道，失败回落
  let saverMsg = '';
  if (SAVER_KEY && SAVER_HOSTS.test(url)) {
    try {
      let m = await parseViaSaver(url, farmat);
      if (!/youtube\.com|youtu\.be/i.test(url)) { m = await verifyMedia(m); if (!m.length) throw new Error('付费通道返回的链接已失效'); }
      console.log('[parse] via=saver ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return m;
    }
    catch (e) { saverMsg = e.message || ''; console.log('[parse] via=saver FAIL', saverMsg); /* 回落到免费解析 */ }
  }
  // 国内平台：先走 TikHub 通道，失败回落
  let tikMsg = '';
  if (TIKHUB_KEY && DOMESTIC_HOSTS.test(url)) {
    try {
      const m = await verifyMedia(await parseViaTikHub(url));
      if (!m.length) throw new Error('国内通道返回的链接已失效');
      console.log('[parse] via=tikhub ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return m;
    }
    catch (e) { tikMsg = e.message || ''; console.log('[parse] via=tikhub FAIL', tikMsg); /* 回落到免费解析 */ }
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
  // 图片：收齐所有 og:image（图文页可能有多张）；有视频时第一张作封面一并返回
  const ogImages = [...new Set([
    ...[...html.matchAll(/property="og:image(?::url|:secure_url)?"[^>]*content="([^"]+)"/gi)].map(m => m[1].replace(/&amp;/g, '&')),
    ...[...html.matchAll(/content="([^"]+)"[^>]*property="og:image/gi)].map(m => m[1].replace(/&amp;/g, '&')),
  ])].slice(0, 10);
  if (out.length && ogImages.length) out.push({ url: ogImages[0], type: 'image' });
  else ogImages.forEach(u => out.push({ url: u, type: 'image' }));
  const vout = out.length ? await verifyMedia(out) : out;
  if (!vout.length) { console.log('[parse] via=og FAIL', url.slice(0, 100)); throw new Error('这个链接没解析到可保存的媒体（平台可能拦截或需要登录），请换分享链接重试' + (saverMsg ? '｜付费通道返回：' + saverMsg : '') + (tikMsg ? '｜国内通道返回：' + tikMsg : '')); }
  console.log('[parse] via=og ok n=' + vout.length, vout.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
  return vout;
}

function readBody(req) {
  return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
const sessions = new Set();
function isAdmin(req) { const t = (req.headers.cookie || '').match(/ms_admin=([a-f0-9]+)/); return t && sessions.has(t[1]); }

const ADMIN_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>快捷指令卡密后台</title><style>body{font-family:-apple-system,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;background:#f7f7f8}input,button,textarea{font-size:15px;padding:8px;border-radius:8px;border:1px solid #ccc}button{background:#111;color:#fff;border:0;cursor:pointer}table{width:100%;border-collapse:collapse;background:#fff}td,th{border-bottom:1px solid #eee;padding:7px;text-align:left;font-size:13px}.card{background:#fff;padding:16px;border-radius:12px;margin-bottom:16px}.xnav{position:sticky;top:8px;z-index:60;display:flex;gap:8px;background:#fff;border-radius:16px;padding:6px;box-shadow:0 4px 16px rgba(168,85,247,.14);margin-bottom:16px}.xnav a{flex:1;text-align:center;text-decoration:none;font-size:15px;font-weight:600;padding:10px 6px;border-radius:12px;color:#333;background:#f4f4f6}.xnav a.on{background:linear-gradient(135deg,#ff5f9e,#a855f7);color:#fff}</style></head>
<body><nav class="xnav"><a class="on" href="https://mediasaver-fafo.onrender.com/admin">🎫 卡密后台</a><a href="https://shortcut-update-center.onrender.com/admin">🔄 指令更新中心</a></nav><h2>📲 媒体保存快捷指令 · 卡密后台</h2>
<div class="card" id="loginBox"><p id="loginTip">输入管理员口令（首次使用时输入即设为口令）</p><input type="password" id="pw" placeholder="管理员口令"> <button onclick="login()">登录</button></div>
<div id="main" style="display:none">
<div class="card"><b>批量生成年卡</b>（未激活不过期，首次激活起365天）<br><br>数量 <input id="n" type="number" value="10" style="width:70px"> 备注 <input id="note" placeholder="如：小红书店铺批次1"> <button onclick="gen()">生成</button>
<p><button onclick="exp()">导出数据JSON备份</button> <label style="border:1px solid #ccc;padding:8px;border-radius:8px;cursor:pointer">导入数据JSON<input type="file" id="imp" style="display:none" onchange="impF(this)"></label></p>
<pre id="newKeys" style="white-space:pre-wrap"></pre></div>
<div class="card"><b>卡密列表</b><div id="list"></div></div>
<div class="card"><b>平台状态</b> <span style="color:#888;font-size:12px">每个平台贴一条分享链接点「测试」，服务器会真跑一次解析（会消耗少量解析额度）；结果和备注都存在云端，重启不丢。状态不对时先看详情，再去对应通道处理。</span><div id="plats" style="margin-top:10px"></div></div>
<div class="card"><b>版本更新弹窗</b> <span style="color:#888;font-size:12px">发布新版指令后：把版本号改大、填更新说明和新版 iCloud 链接保存。旧版买家每次运行时会收到更新提示，直到换上新版为止（新版指令里写死的版本号要和这里一致）。</span><br><br>最新版本号 <input id="cfgVer" type="number" style="width:80px"> 更新链接 <input id="cfgUrl" placeholder="新版指令的 iCloud 链接" style="width:320px"><br><br><textarea id="cfgNote" rows="4" style="width:100%;box-sizing:border-box" placeholder="更新说明，如：本次更新：1. 新增 XX；2. 修复 XX"></textarea><br><button onclick="saveCfg()">保存更新设置</button> <span id="cfgTip" style="color:#888;font-size:12px"></span></div>
<div class="card"><b>🛒 购买订单</b> <span style="color:#888;font-size:12px">买家在购买页 /buy 下单、用微信/支付宝扫码或 PayPal 付款并点「我已付款」后（订单上会标出付款方式，去对应渠道核对到账），这个页面开着就会响铃并闪标题提醒；点「发卡」服务器自动生成一张新卡发给买家，你不用复制、不用手打卡密。</span><br><br>售价 ¥ <input id="buyPrice" type="number" style="width:80px"> <label><input type="checkbox" id="buyEnabled"> 启用购买</label> <label><input type="checkbox" id="muteChk"> 静音</label><br><br>微信收款码 <input type="file" id="buyQrFile" accept="image/*" onchange="qrPick(this)"> <button onclick="qrClear()">清除收款码</button><br><img id="buyQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #eee;border-radius:8px;margin-top:8px"><br>支付宝收款码 <input type="file" id="buyAliQrFile" accept="image/*" onchange="aliQrPick(this)"> <button onclick="aliQrClear()">清除收款码</button><br><img id="buyAliQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #eee;border-radius:8px;margin-top:8px"><br>PayPal 收款链接 <input id="buyPaypal" placeholder="如 https://www.paypal.com/paypalme/你的名" style="width:320px"><br><br>指令下载链接（iCloud） <input id="buyShortcut" placeholder="如 https://www.icloud.com/shortcuts/…" style="width:320px"> <span style="color:#888;font-size:12px">买家付款、你发卡后，订单页会出现「添加快捷指令」按钮，买家点它就能装指令</span><br><br>订单推送 SendKey（Server酱） <input id="buyPushKey" type="password" placeholder="填 Server酱 SendKey，新订单/待发卡推送到你微信" style="width:320px"> <button onclick="pushTest()">发送测试推送</button> <span id="pushTip" style="color:#888;font-size:12px"></span><br><span style="color:#888;font-size:12px">先填好 SendKey 点「保存购买设置」，再点「发送测试推送」确认微信能收到；不填就不推送（本页响铃提醒照常）。</span><br><br><button onclick="saveBuyCfg()">保存购买设置</button> <span id="buyCfgTip" style="color:#888;font-size:12px"></span><br><br><input id="ordSearch" placeholder="🔍 搜订单号 / 买家备注 / 状态" style="width:280px" oninput="filterOrders()"><div id="ordersBox" style="margin-top:12px"></div></div>
<div class="card"><b>买家问题反馈</b> <button onclick="fbClear()" style="float:right">清空</button><div id="fbs" style="margin-top:10px"></div></div></div>
<script>
async function api(u,o={}){const r=await fetch(u,{headers:{'Content-Type':'application/json'},...o});return r.json()}
async function login(){const d=await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:pw.value})});if(d.ok){loginBox.style.display='none';main.style.display='block';refresh();loadPlats();loadCfg();loadOrders(true);startOrdPoll()}else alert(d.error||'口令错误')}
async function loadCfg(){const d=await api('/api/admin/app-config');if(d.ok&&d.config){cfgVer.value=d.config.latestVer||0;cfgUrl.value=d.config.updateUrl||'';cfgNote.value=d.config.updateNote||''}}
async function saveCfg(){const d=await api('/api/admin/app-config',{method:'POST',body:JSON.stringify({latestVer:+cfgVer.value||0,updateUrl:cfgUrl.value.trim(),updateNote:cfgNote.value})});cfgTip.textContent=d.ok?'已保存 ✅ 买家下次运行旧版就会看到更新提示':'保存失败';if(d.ok)setTimeout(()=>cfgTip.textContent='',4000)}
async function refresh(){const d=await api('/api/admin/cards');list.innerHTML='<table><tr><th>卡密</th><th>备注</th><th>状态</th><th>激活</th><th>到期</th><th>剩余</th><th>次数</th><th>操作</th></tr>'+d.cards.map(c=>'<tr><td>'+c.key+'</td><td>'+(c.note||'')+'</td><td>'+(c.status==='revoked'?'已作废':!c.activatedAt?'未激活':(c.daysLeft===0?'已过期':'使用中'))+'</td><td>'+(c.activatedAt||'-')+'</td><td>'+(c.expiresAt||'-')+'</td><td>'+(c.daysLeft==null?'-':c.daysLeft+'天')+'</td><td>'+c.useCount+'</td><td><button onclick="rev(\\''+c.key+'\\')">'+(c.status==='revoked'?'恢复':'作废')+'</button>'+(c.activatedAt&&c.deviceId?' <button onclick="unb(\\''+c.key+'\\')">解绑</button>':'')+'</td></tr>').join('')+'</table>'}
async function gen(){const d=await api('/api/admin/generate',{method:'POST',body:JSON.stringify({count:+n.value,note:note.value})});newKeys.textContent=d.keys.join('\\n');refresh()}
async function rev(k){await api('/api/admin/revoke',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function unb(k){if(!confirm('解绑这张卡的设备？解绑后买家可在任意设备上重新激活，到期日不变。'))return;await api('/api/admin/unbind',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function exp(){const d=await api('/api/admin/export');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='media-saver-backup.json';a.click()}
function impF(i){const f=i.files[0];f.text().then(async t=>{await api('/api/admin/import',{method:'POST',body:t});alert('导入完成，请用原口令重新登录');location.reload()})}
async function loadPlats(){const d=await api('/api/admin/platforms');plats.innerHTML='<table><tr><th>平台</th><th>通道</th><th>状态</th><th>上次测试</th><th>测试（粘贴链接）</th><th>问题备注</th></tr>'+d.platforms.map(p=>{const s=p.status;const st=p.off?'🚫 不提供':(!s||!s.at?'⚪ 未测试':(s.ok?'✅ 正常':'❌ 异常'));const tc=p.off?'<span style="color:#888">已关闭，不用测</span>':'<input id="tu-'+p.id+'" placeholder="粘贴该平台分享链接" style="width:160px"> <button id="tb-'+p.id+'" onclick="testP(\\''+p.id+'\\')">测试</button>';const det=s&&s.detail?'<br><span style="color:#888">'+s.detail+'</span>':'';const note=s&&s.note?s.note.replace(/"/g,'&quot;'):'';return '<tr><td>'+p.name+'</td><td>'+p.channel+'</td><td>'+st+det+'</td><td>'+(s&&s.at?s.at.replace('T',' ').slice(0,16):'-')+'</td><td>'+tc+'</td><td><input id="pn-'+p.id+'" value="'+note+'" placeholder="记录问题" style="width:140px"> <button onclick="saveNote(\\''+p.id+'\\')">存</button></td></tr>'}).join('')+'</table>';fbs.innerHTML=d.feedback.length?d.feedback.map(f=>'<div style="border-bottom:1px solid #eee;padding:6px 0;font-size:13px;color:#333">'+(f.at||'').replace('T',' ').slice(0,16)+' ｜ 卡 '+(f.card||'')+'<br><span style="color:#06c">'+(f.url||'')+'</span>'+(f.note?'<br>买家备注：'+f.note:'')+'</div>').join(''):'<span style="color:#888;font-size:13px">暂无反馈。快捷指令后续加「反馈问题」入口后，买家报的坏链接会出现在这里；你也可以自己在上面逐个平台测试。</span>'}
async function testP(id){const inp=document.getElementById('tu-'+id);const url=(inp.value||'').trim();if(!url)return alert('先粘贴一条该平台的分享链接');const btn=document.getElementById('tb-'+id);btn.textContent='测试中…';btn.disabled=true;const d=await api('/api/admin/test-parse',{method:'POST',body:JSON.stringify({url})});btn.disabled=false;if(!d.ok)alert(d.error||'测试失败');loadPlats()}
async function saveNote(id){const v=document.getElementById('pn-'+id).value;await api('/api/admin/platform-note',{method:'POST',body:JSON.stringify({platform:id,note:v})});loadPlats()}
async function fbClear(){if(!confirm('清空全部买家反馈？'))return;await api('/api/admin/feedback-clear',{method:'POST',body:'{}'});loadPlats()}
var buyQrData='',buyAliQrData='',ordPrev=null,ordTimer=null,titleFlash=null,actx=null;
function escH(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
document.addEventListener('click',function(){try{if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume()}catch(e){} stopFlash()});
function beep(){if(muteChk.checked)return;try{if(!actx||actx.state!=='running')return;var t=actx.currentTime;[880,1174].forEach(function(f,i){var o=actx.createOscillator(),g=actx.createGain();o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(0.0001,t+i*0.18);g.gain.exponentialRampToValueAtTime(0.25,t+i*0.18+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+i*0.18+0.16);o.connect(g);g.connect(actx.destination);o.start(t+i*0.18);o.stop(t+i*0.18+0.2)})}catch(e){}}
function startFlash(){if(titleFlash)return;var on=false,orig=document.title;titleFlash=setInterval(function(){on=!on;document.title=on?'(新订单) '+orig:orig},800);titleFlash._orig=orig}
function stopFlash(){if(titleFlash){clearInterval(titleFlash);document.title=titleFlash._orig;titleFlash=null}}
function startOrdPoll(){if(ordTimer)return;ordTimer=setInterval(function(){loadOrders(false)},15000)}
function qrPick(inp){var f=inp.files[0];if(!f)return;var rd=new FileReader();rd.onload=function(){var img=new Image();img.onload=function(){var sc=Math.min(1,600/Math.max(img.width,img.height));var cv=document.createElement('canvas');cv.width=Math.round(img.width*sc);cv.height=Math.round(img.height*sc);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);buyQrData=cv.toDataURL('image/jpeg',0.85);buyQrPrev.src=buyQrData;buyQrPrev.style.display='block'};img.src=rd.result};rd.readAsDataURL(f)}
function qrClear(){buyQrData='';buyQrPrev.src='';buyQrPrev.style.display='none';buyQrFile.value=''}
function aliQrPick(inp){var f=inp.files[0];if(!f)return;var rd=new FileReader();rd.onload=function(){var img=new Image();img.onload=function(){var sc=Math.min(1,600/Math.max(img.width,img.height));var cv=document.createElement('canvas');cv.width=Math.round(img.width*sc);cv.height=Math.round(img.height*sc);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);buyAliQrData=cv.toDataURL('image/jpeg',0.85);buyAliQrPrev.src=buyAliQrData;buyAliQrPrev.style.display='block'};img.src=rd.result};rd.readAsDataURL(f)}
function aliQrClear(){buyAliQrData='';buyAliQrPrev.src='';buyAliQrPrev.style.display='none';buyAliQrFile.value=''}
async function saveBuyCfg(){const d=await api('/api/admin/buy-config',{method:'POST',body:JSON.stringify({price:+buyPrice.value||0,qrImg:buyQrData,aliQrImg:buyAliQrData,paypal:buyPaypal.value.trim(),shortcutUrl:buyShortcut.value.trim(),pushKey:buyPushKey.value.trim(),enabled:buyEnabled.checked})});buyCfgTip.textContent=d.ok?'已保存 ✅':'保存失败：'+(d.error||'');if(d.ok)setTimeout(()=>buyCfgTip.textContent='',4000)}
async function pushTest(){pushTip.textContent='发送中…';const d=await api('/api/admin/push-test',{method:'POST',body:'{}'});pushTip.textContent=d.ok?'测试推送已发送，去微信看看 ✅':'发送失败：'+(d.error||'');if(d.ok)setTimeout(()=>pushTip.textContent='',6000)}
async function loadOrders(first){const d=await api('/api/admin/orders');if(!d.ok)return;if(first){buyPrice.value=d.buyConfig.price;buyEnabled.checked=!!d.buyConfig.enabled;buyQrData=d.buyConfig.qrImg||'';if(buyQrData){buyQrPrev.src=buyQrData;buyQrPrev.style.display='block'}buyAliQrData=d.buyConfig.aliQrImg||'';if(buyAliQrData){buyAliQrPrev.src=buyAliQrData;buyAliQrPrev.style.display='block'}buyPaypal.value=d.buyConfig.paypal||'';buyShortcut.value=d.buyConfig.shortcutUrl||'';buyPushKey.value=d.buyConfig.pushKey||''}
const stMap={pending:'🟡 待付款',paid:'🔵 待发卡',issued:'🟢 已发卡',cancelled:'⚫ 已作废'};
const cur={};d.orders.forEach(o=>{cur[o.orderNo]=o.status});
if(ordPrev){let hasNew=false;d.orders.forEach(o=>{if(!(o.orderNo in ordPrev))hasNew=true;else if(ordPrev[o.orderNo]!=='paid'&&o.status==='paid')hasNew=true});if(hasNew){beep();startFlash()}}
ordPrev=cur;
ordersBox.innerHTML=d.orders.length?'<table><tr><th>订单号</th><th>金额</th><th>买家备注</th><th>状态</th><th>下单时间</th><th>卡密</th><th>操作</th></tr>'+d.orders.map(o=>'<tr><td>'+o.orderNo+'</td><td>¥'+o.amount+'</td><td>'+escH(o.contact||'')+'</td><td>'+(stMap[o.status]||o.status)+(o.payMethod?'<br><span style="color:#06c;font-size:12px">'+({wechat:'微信',alipay:'支付宝',paypal:'PayPal'}[o.payMethod]||o.payMethod)+'</span>':'')+'</td><td>'+(o.createdAt||'').replace('T',' ').slice(0,16)+'</td><td>'+(o.card||'-')+'</td><td>'+((o.status==='pending'||o.status==='paid')?'<button onclick="issueOrd(\\''+o.orderNo+'\\')">发卡</button> ':'')+(o.status!=='issued'&&o.status!=='cancelled'?'<button onclick="cancelOrd(\\''+o.orderNo+'\\')">作废</button>':'')+'</td></tr>').join('')+'</table>':'<span style="color:#888;font-size:13px">暂无订单。买家购买页地址是 /buy ，之后会放进快捷指令的购买入口。</span>';filterOrders()}
function filterOrders(){var inp=document.getElementById('ordSearch');if(!inp)return;var q=(inp.value||'').trim().toLowerCase();var rows=ordersBox.querySelectorAll('table tr');rows.forEach(function(r,i){if(i===0){r.style.display='';return}r.style.display=(!q||r.textContent.toLowerCase().indexOf(q)>=0)?'':'none'})}
async function issueOrd(no){if(!confirm('确定发卡？将自动生成一张新卡'))return;const d=await api('/api/admin/orders/issue',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'发卡失败');loadOrders(false);refresh()}
async function cancelOrd(no){if(!confirm('确定作废这个订单？'))return;const d=await api('/api/admin/orders/cancel',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'作废失败');loadOrders(false)}
</script></body></html>`;

// ===== 购买页（v8.7 上线，v8.8 起三种付款）：买家在 /buy 下单 → 订单页选微信/支付宝扫码或 PayPal 付款 → 点「我已付款」（带 payMethod）
// → 卖家后台一键「发卡」（服务器自动生成新卡）→ 买家订单页轮询自动显示卡密。卖家全程不复制不手打卡密。
const BUY_STYLE = '*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;margin:0;background:#f7f2fc;color:#2c2545;min-height:100vh}.blob{position:fixed;border-radius:50%;filter:blur(55px);opacity:.5;z-index:0;pointer-events:none}.b1{width:260px;height:260px;background:#ffc2dd;top:-90px;left:-80px}.b2{width:230px;height:230px;background:#d3c2ff;top:16%;right:-90px}.b3{width:210px;height:210px;background:#ffe6a3;bottom:-70px;left:-60px}.b4{width:170px;height:170px;background:#bfe0ff;bottom:22%;right:-70px}.wrap{max-width:560px;margin:0 auto;padding:26px 16px 44px;position:relative;z-index:1}.card{background:#fff;border-radius:24px;padding:26px 22px;box-shadow:0 12px 32px rgba(122,84,210,.13);margin-bottom:18px}h1{font-size:23px;margin:0 0 6px;line-height:1.35}.grad{background:linear-gradient(92deg,#ff4f9a,#ff8a4c 48%,#9b5cff);-webkit-background-clip:text;background-clip:text;color:transparent}.tagline{color:#7a7396;font-size:14px;line-height:1.7}.price{font-size:34px;font-weight:800;margin:8px 0 2px}.price small{font-size:14px;color:#9890b5;font-weight:400}.chips{margin:14px 0 0}.chip{display:inline-block;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;background:#f1ebff;color:#6748c9;font-weight:600}.sect{font-size:16px;font-weight:800;margin:0 0 12px}.pchips{margin:2px 0 0}.pchip{display:inline-block;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;font-weight:600;color:#4a4266}.pchip:nth-child(4n+1){background:#ffe3f0}.pchip:nth-child(4n+2){background:#e7deff}.pchip:nth-child(4n+3){background:#dff0ff}.pchip:nth-child(4n+4){background:#fff3cf}.step{display:flex;gap:12px;margin-bottom:14px}.step:last-child{margin-bottom:0}.sno{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:linear-gradient(135deg,#ff4f9a,#9b5cff);color:#fff;font-size:14px;font-weight:700;text-align:center;line-height:26px}.stx{font-size:14px;line-height:1.65;color:#4c4666;padding-top:2px}.stx b{color:#2c2545}.btn{display:block;width:100%;text-align:center;background:linear-gradient(92deg,#ff4f9a,#ff8a4c 55%,#9b5cff);color:#fff;border:0;font-size:17px;font-weight:700;padding:15px;border-radius:999px;margin:18px 0 10px;cursor:pointer;box-shadow:0 8px 20px rgba(255,79,154,.28);text-decoration:none}.btn:disabled{background:#cfc9de;box-shadow:none}.tip{color:#8b84a6;font-size:13px;line-height:1.75}.tip a{color:#8a4fff;font-weight:600}.oversea{background:#fff7e0;border:1px solid #ffe1a1;border-radius:16px;padding:12px 15px;font-size:13px;line-height:1.75;color:#7a5b12;margin:14px 0}.oversea a{color:#b97e0a;font-weight:700}input{width:100%;font-size:16px;padding:13px 15px;border:1.5px solid #e4ddf5;border-radius:14px;background:#fbf9ff;outline:none}input:focus{border-color:#b18cff;background:#fff}.qr{display:block;width:240px;height:240px;object-fit:contain;margin:14px auto;border:1px solid #f0eafd;border-radius:16px;background:#fff}.ono{font-size:13px;color:#9890b5}.amt{font-size:18px;font-weight:800;margin-top:4px}.keybox{font-size:21px;font-weight:800;letter-spacing:1px;background:linear-gradient(180deg,#fdf3ff,#f1ebff);border:2px dashed #c99bf5;border-radius:16px;padding:18px;text-align:center;word-break:break-all;margin:14px 0;color:#5b2ea6}.st{font-size:16px;font-weight:800;margin:12px 0 8px}.pmrow{display:flex;gap:8px;margin:14px 0}.pm{flex:1;padding:12px 0;font-size:15px;border-radius:999px;border:1.5px solid #e4ddf5;background:#fff;color:#4c4666;cursor:pointer;font-weight:600}.pm.on{border-color:transparent;background:linear-gradient(92deg,#ff4f9a,#9b5cff);color:#fff;font-weight:700;box-shadow:0 6px 16px rgba(155,92,255,.3)}.fq{font-size:14px;font-weight:700;color:#2c2545;margin:16px 0 4px}.fq:first-of-type{margin-top:0}.fa{font-size:13.5px;line-height:1.75;color:#655e80}.foot{text-align:center;color:#9890b5;font-size:13px;line-height:2.1}.foot a{color:#8a4fff;font-weight:600;text-decoration:none}.prog{display:flex;align-items:flex-start;margin:18px 0 4px}.pdot{flex:0 0 auto;text-align:center;width:64px}.pdot .c{display:block;width:28px;height:28px;margin:0 auto;border-radius:50%;background:#e9e3f7;color:#9890b5;font-size:14px;font-weight:700;line-height:28px}.pdot .t{display:block;font-size:12px;color:#9890b5;margin-top:5px}.pdot.done .c{background:linear-gradient(135deg,#ff4f9a,#9b5cff);color:#fff}.pdot.done .t{color:#6748c9;font-weight:700}.pdot.now .c{background:#fff;border:2px solid #ff4f9a;color:#ff4f9a;line-height:24px}.pdot.now .t{color:#ff4f9a;font-weight:700}.pline{flex:1;height:2px;background:#e9e3f7;margin-top:13px}.pline.done{background:linear-gradient(90deg,#ff4f9a,#9b5cff)}.hint{background:#fdf0f7;border:1px solid #ffd3e6;border-radius:14px;padding:11px 14px;font-size:13px;line-height:1.7;color:#9c2b63;margin:12px 0}.wa{display:inline-block;background:linear-gradient(92deg,#25d366,#1eb85c);color:#fff;font-weight:700;font-size:14px;padding:9px 20px;border-radius:999px;text-decoration:none;box-shadow:0 6px 16px rgba(37,211,102,.3)}.foot a.wa{color:#fff}.wxmask{position:fixed;inset:0;background:rgba(38,28,66,.55);z-index:60;display:none;align-items:center;justify-content:center;padding:22px}.wxmask.open{display:flex}.wxbox{background:#fff;border-radius:22px;padding:26px 22px 20px;max-width:360px;width:100%;text-align:center;box-shadow:0 18px 44px rgba(60,30,120,.32)}.wxtitle{font-size:18px;font-weight:800}.wxid{font-size:21px;font-weight:800;letter-spacing:.5px;border:2px dashed #c99bf5;background:linear-gradient(180deg,#fdf3ff,#f1ebff);border-radius:14px;padding:13px 10px;margin:14px 0 12px;word-break:break-all;color:#5b2ea6;cursor:pointer}.wxsteps{text-align:left;font-size:14px;line-height:1.95;color:#4c4666;background:#fbf9ff;border-radius:12px;padding:10px 14px}';
// ===== 联系卖家：点按复制微信号 + 弹窗（购买页/订单页共用；弹窗与函数都放在订单页每 5 秒重渲染的 #box 之外，不会被冲掉）=====
const WX_MODAL = '<div class="wxmask" id="wxMask" onclick="if(event.target===this)wxClose()"><div class="wxbox"><div class="wxtitle">✅ 微信号已复制</div><div class="wxid" onclick="wxSel(this)">Yelan516_</div><div class="wxsteps">打开微信 → 点右上角 <b>＋</b> → 添加朋友 → 粘贴搜索添加</div><button class="btn" style="margin:16px 0 6px" onclick="wxClose()">关闭</button><div class="tip">加不上？试试<a href="https://vlink.cc/yelan" target="_blank" rel="noopener">备用联系页</a></div></div></div>';
const WX_JS = 'function wxCopy(){var t="Yelan516_";function open(){document.getElementById("wxMask").classList.add("open")}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}document.body.removeChild(ta);open()}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(open).catch(fb)}else fb()}'
  + 'function wxClose(){document.getElementById("wxMask").classList.remove("open")}'
  + 'function wxSel(el){try{var r=document.createRange();r.selectNodeContents(el);var s=window.getSelection();s.removeAllRanges();s.addRange(r)}catch(e){}}';
function buyPageHtml() {
  normalizeData();
  const cfg = data.buyConfig;
  const offNote = !cfg.enabled
    ? '<div class="tip" style="color:#c60">卖家正在设置收款方式：可以先下单，订单页会引导你联系卖家付款。</div>'
    : (!cfg.qrImg && !cfg.aliQrImg && !cfg.paypal ? '<div class="tip" style="color:#c60">收款方式待卖家设置：下单后请按订单页提示联系卖家付款。</div>' : '');
  const blobs = '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>';
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>购买 · LU 保存助手年卡</title><style>' + BUY_STYLE + '</style></head><body>' + blobs + '<div class="wrap">'
    + '<div class="card">'
    + '<h1 class="grad">📲 LU 保存助手 · 年卡版</h1>'
    + '<div class="tagline">一键保存海内外自媒体图片、视频到手机相册，保存自己或已获授权的内容，画质为平台公开的最高清版本。</div>'
    + '<div class="price">¥' + cfg.price + ' <small>/ 年卡</small></div>'
    + '<div class="chips"><span class="chip">📅 激活起 365 天</span><span class="chip">💤 未激活不过期</span><span class="chip">📱 一卡一设备</span><span class="chip">🔄 更新不用重新激活</span></div>'
    + '</div>'
    + '<div class="card"><div class="sect">✨ 能保存哪些平台</div>'
    + '<div class="pchips"><span class="pchip">YouTube</span><span class="pchip">Instagram</span><span class="pchip">TikTok</span><span class="pchip">Facebook</span><span class="pchip">X</span><span class="pchip">Threads</span><span class="pchip">抖音</span><span class="pchip">快手</span><span class="pchip">哔哩哔哩</span><span class="pchip">微博</span></div>'
    + '<div class="tip" style="margin-top:6px">复制帖子链接，运行指令即可保存图片和视频。</div></div>'
    + '<div class="card"><div class="sect">🛒 怎么买</div>'
    + '<div class="step"><div class="sno">1</div><div class="stx"><b>填联系方式下单</b>：留个微信号或备注，点下方「立即下单」，生成你的专属订单。</div></div>'
    + '<div class="step"><div class="sno">2</div><div class="stx"><b>选微信 / 支付宝 / PayPal 付款</b>：在订单页扫码或打开 PayPal 付款，付完点「我已付款」。</div></div>'
    + '<div class="step"><div class="sno">3</div><div class="stx"><b>本页自动显示卡密</b>：卖家确认收款后点发卡，卡密直接出现在你的订单页，复制粘贴到指令即可激活。</div></div>'
    + '<div class="oversea">🌍 海外买家注意：微信、支付宝的个人收款码可能无法接受境外银行卡付款，建议在订单页选 <b>PayPal</b>；付不了再 <a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a>。</div>'
    + offNote
    + '<input id="contact" placeholder="微信号/备注，方便联系（选填）" maxlength="100">'
    + '<button class="btn" id="go" onclick="createOrder()">立即下单</button>'
    + '<div class="tip">下单后请保存好订单号——它是你查看卡密的唯一凭证。卖家确认收款后会在后台给你发卡，一般几分钟内完成。</div>'
    + '</div>'
    + '<div class="card"><div class="sect">🔍 已经下过单？查找我的订单</div>'
    + '<input id="lkNo" placeholder="订单号，如 LU20261202-XXXXXX" maxlength="30" style="margin-bottom:10px">'
    + '<input id="lkContact" placeholder="下单时填的联系方式（微信号/备注）" maxlength="100">'
    + '<button class="btn" onclick="lookupOrder()">查询订单</button>'
    + '<div id="lkRes"></div>'
    + '<div class="tip">凭订单号 + 下单时填的联系方式，就能找回你的订单页，卡密就在订单页里。</div></div>'
    + '<div class="card"><div class="sect">❓ 常见问题</div>'
    + '<div class="fq">买完怎么激活？</div><div class="fa">把订单页显示的卡密粘贴到快捷指令顶部的输入框里，运行一次就激活了，之后正常使用不用再填。</div>'
    + '<div class="fq">指令更新了要重新激活吗？</div><div class="fa">不用。按提示替换成新版指令后直接使用，卡密和到期时间都不受影响。</div>'
    + '<div class="fq">一张卡能几台设备用？</div><div class="fa">一卡一设备，激活后绑定当前设备；换了设备请联系卖家解绑后重新激活。</div>'
    + '<div class="fq">到期了怎么办？</div><div class="fa">回到本页重新下单续费即可，或者联系卖家处理。</div>'
    + '</div>'
    + '<div class="foot"><a class="wa waGate" style="display:none" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">💬 WhatsApp 联系卖家</a><br><a href="javascript:void(0)" onclick="wxCopy()">💁 联系卖家</a> · <a href="https://xhslink.com/m/4ZWouTOYhVU" target="_blank">🏪 卖家店铺</a><br>LU 保存助手 · 年卡版</div>'
    + '</div>' + WX_MODAL + '<script>'
    + 'async function createOrder(){var btn=document.getElementById("go");btn.disabled=true;btn.textContent="下单中…";try{var r=await fetch("/api/buy/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contact:document.getElementById("contact").value})});var d=await r.json();if(d.ok&&d.orderNo){location.href="/buy/"+d.orderNo}else{alert(d.error||"下单失败，请重试");btn.disabled=false;btn.textContent="立即下单"}}catch(e){alert("网络异常，请重试");btn.disabled=false;btn.textContent="立即下单"}}'
    + 'async function lookupOrder(){var res=document.getElementById("lkRes");res.innerHTML="<div class=\\"tip\\">查询中…</div>";try{var r=await fetch("/api/buy/lookup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:document.getElementById("lkNo").value,contact:document.getElementById("lkContact").value})});var d=await r.json();if(d.ok){var st={pending:"待付款",paid:"已付款待发卡",issued:"已发卡",cancelled:"已作废"}[d.status]||d.status;var h="<div class=\\"tip\\" style=\\"color:#2c7a3f;font-weight:600\\">✅ 找到订单 · 状态："+st+"</div>";if(d.status!=="cancelled")h+="<a class=\\"btn\\" href=\\""+d.url+"\\">打开我的订单页</a>";res.innerHTML=h}else{res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+(d.error||"没找到这个订单，请检查订单号和联系方式，或联系卖家")+"</div>"}}catch(e){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">网络异常，请重试</div>"}}'
    + 'function waGate(){try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";var lg=(navigator.language||"").toLowerCase();var dom=(tz==="Asia/Shanghai"||tz==="Asia/Chongqing")&&lg.indexOf("zh")===0;var els=document.querySelectorAll(".waGate");for(var i=0;i<els.length;i++)els[i].style.display=dom?"none":""}catch(e){}}waGate();' + WX_JS
    + '</' + 'script></body></html>';
}
function orderPageHtml(o) {
  normalizeData();
  const cfg = data.buyConfig;
  const state = { orderNo: o.orderNo, amount: o.amount, status: o.status, card: o.status === 'issued' ? (o.card || '') : '', qrImg: cfg.qrImg || '', aliQrImg: cfg.aliQrImg || '', paypal: cfg.paypal || '', shortcutUrl: cfg.shortcutUrl || '', enabled: !!cfg.enabled, payMethod: o.payMethod || '', sel: o.payMethod || 'wechat' };
  const stateJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const blobs = '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>';
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>我的订单 · LU 保存助手年卡</title><style>' + BUY_STYLE + '</style></head><body>' + blobs + '<div class="wrap"><div class="card">'
    + '<h1 class="grad">📲 LU 保存助手 · 年卡版</h1><div id="box"></div>'
    + '</div></div>' + WX_MODAL + '<script>'
    + 'var S=' + stateJson + ';'
    + 'function esc(s){return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}'
    + 'function waGate(){try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";var lg=(navigator.language||"").toLowerCase();var dom=(tz==="Asia/Shanghai"||tz==="Asia/Chongqing")&&lg.indexOf("zh")===0;var els=document.querySelectorAll(".waGate");for(var i=0;i<els.length;i++)els[i].style.display=dom?"none":""}catch(e){}}' + WX_JS
    + 'function prog(){var s2="",s3="",l2="",c2="2",c3="3";if(S.status==="pending"){s2="now"}else if(S.status==="paid"){s2="done";l2="done";s3="now";c2="✓"}else if(S.status==="issued"){s2="done";l2="done";s3="done";c2="✓";c3="✓"}return \'<div class="prog"><div class="pdot done"><span class="c">✓</span><span class="t">下单</span></div><div class="pline done"></div><div class="pdot \'+s2+\'"><span class="c">\'+c2+\'</span><span class="t">付款</span></div><div class="pline \'+l2+\'"></div><div class="pdot \'+s3+\'"><span class="c">\'+c3+\'</span><span class="t">本页出卡</span></div></div>\'}'
    + 'function render(){var el=document.getElementById("box");var h="";'
    + 'h+=\'<div class="ono">订单号：\'+S.orderNo+\'</div><div class="amt">应付：¥\'+S.amount+\'</div>\';'
    + 'if(S.status==="pending"||S.status==="paid"){h+=\'<div style="margin-top:10px"><button class="pm" style="padding:8px 18px" onclick="copyOno()">📋 复制订单号</button></div><div class="tip" style="margin-top:8px">请截图或收藏本页；下次在购买页点「查找我的订单」，凭订单号+联系方式就能找回卡密。</div>\'}'
    + 'h+=prog();'
    + 'if(S.status==="pending"){h+=\'<div class="st">待付款 · 先选付款方式</div>\';'
    + 'h+=\'<div class="pmrow"><button class="pm\'+(S.sel==="wechat"?" on":"")+\'" data-m="wechat" onclick="setM(this)">微信支付</button><button class="pm\'+(S.sel==="alipay"?" on":"")+\'" data-m="alipay" onclick="setM(this)">支付宝</button><button class="pm\'+(S.sel==="paypal"?" on":"")+\'" data-m="paypal" onclick="setM(this)">PayPal</button></div>\';'
    + 'if(S.sel==="wechat"){'
    + 'if(S.enabled&&S.qrImg){h+=\'<img class="qr" src="\'+S.qrImg+\'"><div class="tip" style="text-align:center">请用微信扫码支付 ¥\'+S.amount+\'，付完点下方按钮</div><div class="tip" style="text-align:center">🌍 海外银行卡绑定的微信付不了个人收款码？可切换到 PayPal，或<a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a></div>\'}'
    + 'else{h+=\'<div class="tip">微信收款码待卖家设置，请先 <a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a> 付款，或换一种付款方式。</div>\'}}'
    + 'else if(S.sel==="alipay"){'
    + 'if(S.aliQrImg){h+=\'<img class="qr" src="\'+S.aliQrImg+\'"><div class="tip" style="text-align:center">请用支付宝扫码支付 ¥\'+S.amount+\'，付完点下方按钮</div>\'}'
    + 'else{h+=\'<div class="tip">支付宝收款码待卖家设置，请 <a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a> 付款，或换一种付款方式。</div>\'}}'
    + 'else{'
    + 'if(S.paypal){h+=\'<a class="btn" href="\'+esc(S.paypal)+\'" target="_blank" rel="noopener">打开 PayPal 付款</a><div class="tip" style="text-align:center">付款金额 ¥\'+S.amount+\'（PayPal 里按等值外币支付即可），付完回到本页点下方按钮</div>\'}'
    + 'else{h+=\'<div class="tip">PayPal 付款待卖家设置，请 <a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a> 付款，或换一种付款方式。</div>\'}}'
    + 'h+=\'<button class="btn" onclick="markPaid()">我已付款</button><div class="hint">💡 付款后请回到本页等卡密出现，<b>不要关闭本页</b>：卖家确认收款发卡后，卡密会自动显示在这里，不用刷新。</div>\'}'
    + 'else if(S.status==="paid"){h+=\'<div class="st">⏳ 已确认付款，等待卖家发卡</div>\';if(S.payMethod)h+=\'<div class="tip">付款方式：\'+({wechat:"微信",alipay:"支付宝",paypal:"PayPal"}[S.payMethod]||S.payMethod)+\'，卖家会到对应渠道核对到账。</div>\';h+=\'<div class="hint">💡 请留在此页等卡密出现，<b>不要关闭本页</b>：本页每 5 秒自动刷新，卡密出现后粘贴到快捷指令即可。请保存好订单号，凭订单号随时打开本页查看卡密。</div>\'}'
    + 'else if(S.status==="issued"){h+=\'<div class="st">✅ 你的年卡卡密</div><div class="keybox">\'+esc(S.card)+\'</div><button class="btn" onclick="copyCard()">点此复制卡密</button>\';'
    + 'if(S.shortcutUrl){h+=\'<div class="sect" style="margin-top:22px">📥 下一步：添加快捷指令</div><a class="btn" style="margin-top:4px" href="\'+esc(S.shortcutUrl)+\'" target="_blank" rel="noopener">📥 点此添加快捷指令</a><div class="step"><div class="sno">1</div><div class="stx">点上方按钮，把指令添加到「快捷指令」App。</div></div><div class="step"><div class="sno">2</div><div class="stx">回到本页，复制上面的卡密。</div></div><div class="step"><div class="sno">3</div><div class="stx">打开指令，把卡密粘贴到顶部输入框，运行一次即可激活（激活起 365 天，未激活不过期）。</div></div>\'}'
    + 'else{h+=\'<div class="tip">指令下载链接请点下方「联系卖家」向卖家索取。</div><div class="tip">使用方法：打开快捷指令，把卡密粘贴到顶部输入框，运行一次即可激活（激活起 365 天，未激活不过期）。</div>\'}}'
    + 'else{h+=\'<div class="st">订单已作废</div><div class="tip">如需购买请回购买页重新下单，或联系卖家。</div>\'}'
    + 'h+=\'<div class="foot" style="margin-top:16px">有问题？<a href="javascript:void(0)" onclick="wxCopy()">💁 联系卖家</a><br><a class="wa waGate" style="display:none" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">💬 WhatsApp 联系卖家</a></div>\';'
    + 'el.innerHTML=h;waGate()}'
    + 'function setM(el){S.sel=el.getAttribute("data-m")||"wechat";render()}'
    + 'async function markPaid(){try{await fetch("/api/buy/paid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:S.orderNo,payMethod:S.sel})})}catch(e){}S.payMethod=S.sel;S.status="paid";render()}'
    + 'function copyCard(){var t=S.card;function done(){alert("卡密已复制")}function fb(){var ta=document.createElement("textarea");ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){alert("复制失败，请长按卡密手动复制")}document.body.removeChild(ta)}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(fb)}else fb()}'
    + 'function copyOno(){var t=S.orderNo;function done(){alert("订单号已复制")}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){alert("复制失败，请长按订单号手动复制")}document.body.removeChild(ta)}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(fb)}else fb()}'
    + 'async function poll(){try{var r=await fetch("/api/buy/status?orderNo="+encodeURIComponent(S.orderNo));var d=await r.json();if(d.ok){var ch=d.status!==S.status||(d.card||"")!==S.card;S.status=d.status;if(d.card)S.card=d.card;if(d.payMethod!==undefined)S.payMethod=d.payMethod;if(ch)render()}}catch(e){}if(S.status!=="issued"&&S.status!=="cancelled")setTimeout(poll,5000)}'
    + 'render();setTimeout(poll,5000);'
    + '</' + 'script></body></html>';
}
function orderNotFoundHtml() {
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>订单不存在</title><style>' + BUY_STYLE + '</style></head><body><div class="wrap"><div class="card"><h1>找不到这个订单</h1><div class="tip">请核对订单号是否完整（下单后订单页地址里的那串编号），或回 <a href="/buy">购买页</a> 重新下单。</div></div></div></body></html>';
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && u.pathname === '/admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(ADMIN_HTML); }
    if (req.method === 'GET' && u.pathname === '/') return json(res, 200, { ok: true, service: 'media-saver-card-server', saverApi: !!SAVER_KEY, tikhub: !!TIKHUB_KEY, store: USE_REDIS && redisReady ? 'redis' : 'file' });
    if (req.method === 'GET' && u.pathname === '/update') {
      // 买家看到的更新页：内容来自后台「版本更新弹窗」设置，卖家改完即时生效
      normalizeData();
      const cfg = data.appConfig || { latestVer: 0, updateNote: '', updateUrl: '' };
      const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const noteHtml = esc(cfg.updateNote).replace(/\n/g, '<br>');
      const btn = cfg.updateUrl ? '<a class="btn" href="' + esc(cfg.updateUrl) + '">⬇️ 获取新版本</a>' : '';
      const html = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>保存助手 · 版本更新</title><style>body{font-family:-apple-system,sans-serif;margin:0;background:#f7f7f8;color:#222}.wrap{max-width:560px;margin:0 auto;padding:36px 20px}.card{background:#fff;border-radius:16px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.05)}h1{font-size:21px;margin:0 0 6px}.ver{color:#888;font-size:13px;margin-bottom:16px}.note{font-size:15px;line-height:1.7;white-space:normal}.btn{display:block;text-align:center;background:#111;color:#fff;text-decoration:none;font-size:17px;padding:14px;border-radius:12px;margin:22px 0 14px}.tip{color:#888;font-size:13px;line-height:1.7}</style></head><body><div class="wrap"><div class="card"><h1>📲 保存助手有新版本啦</h1><div class="ver">最新版本 v' + (cfg.latestVer || 0) + '</div><div class="note">' + (noteHtml || '本次更新优化了使用体验。') + '</div>' + btn + '<div class="tip">更新方法：点按钮添加新版，添加后把旧版删掉即可。<br>放心：你的卡密和激活都在云端，更新后<b>不用重新激活、不用重新填卡</b>，直接用。</div></div></div></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html);
    }

    // ===== 自建购买（v8.7）公开路由 =====
    if (req.method === 'GET' && u.pathname === '/buy') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(buyPageHtml()); }
    const buyM = u.pathname.match(/^\/buy\/([A-Za-z0-9-]+)$/);
    if (req.method === 'GET' && buyM) {
      normalizeData();
      const o = findOrder(decodeURIComponent(buyM[1]));
      if (!o) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(orderNotFoundHtml()); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(orderPageHtml(o));
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/create') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!buyRateOk(ip)) return json(res, 429, { ok: false, error: '下单太频繁，请稍后再试' });
      const b = await readBody(req);
      normalizeData();
      let orderNo = genOrderNo();
      while (findOrder(orderNo)) orderNo = genOrderNo();
      const order = { orderNo, amount: data.buyConfig.price, contact: String(b.contact || '').slice(0, 100), status: 'pending', payMethod: '', card: null, createdAt: new Date().toISOString(), paidAt: null, issuedAt: null };
      data.orders.push(order);
      saveData(data);
      pushNewOrder(order);
      return json(res, 200, { ok: true, orderNo: order.orderNo, amount: order.amount });
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/paid') {
      const b = await readBody(req);
      normalizeData();
      const o = findOrder(b.orderNo);
      if (!o) return json(res, 404, { ok: false, error: '订单不存在' });
      // 记录买家选的付款方式，卖家据此去对应渠道核对到账再发卡
      if (['wechat', 'alipay', 'paypal'].includes(b.payMethod)) o.payMethod = b.payMethod;
      // 幂等：已 paid/issued 时重复点不改状态（但付款方式可补记）
      const justPaid = o.status === 'pending';
      if (justPaid) { o.status = 'paid'; o.paidAt = new Date().toISOString(); }
      if (o.status === 'paid' || o.status === 'issued') saveData(data);
      // 只在首次标记付款时推一次，买家重复点不重复打扰卖家
      if (justPaid) pushPaidOrder(o);
      return json(res, 200, { ok: true, status: o.status, payMethod: o.payMethod || '' });
    }
    if (req.method === 'GET' && u.pathname === '/api/buy/status') {
      normalizeData();
      const o = findOrder(u.searchParams.get('orderNo'));
      if (!o) return json(res, 404, { ok: false, error: '订单不存在' });
      const out = { ok: true, status: o.status, amount: o.amount, payMethod: o.payMethod || '' };
      // 卡密只在已发卡后才下发，之前任何人都拿不到
      if (o.status === 'issued' && o.card) out.card = o.card;
      return json(res, 200, out);
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/lookup') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!lookupRateOk(ip)) return json(res, 429, { ok: false, error: '查询太频繁，请稍后再试' });
      const b = await readBody(req);
      normalizeData();
      const contact = String(b.contact || '').trim();
      const o = findOrder(b.orderNo);
      // 订单号与下单时填的联系方式必须同时对上才给订单页地址；失败统一一句话，不透露是哪一项错（防枚举）
      // 只回状态和订单页地址，绝不回卡密——卡密仍只在订单页凭订单号查看
      if (o && String(o.contact || '').trim() === contact) return json(res, 200, { ok: true, url: '/buy/' + o.orderNo, status: o.status });
      return json(res, 200, { ok: false, error: '没找到这个订单，请检查订单号和联系方式，或联系卖家' });
    }

    if (req.method === 'POST' && u.pathname === '/api/activate') {
      const b = await readBody(req); const card = findCard(b.card);
      if (!card) return json(res, 404, { ok: false, error: '卡密不存在，请检查后重试' });
      if (card.status === 'revoked') return json(res, 403, { ok: false, error: '该卡密已被作废，请联系卖家' });
      if (!card.activatedAt) {
        card.activatedAt = new Date().toISOString();
        card.expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
        // 设备码由服务器生成并回传，快捷指令只需把它存进本地卡密文件，下次带回来即可
        card.deviceId = b.deviceId || ('dev-' + crypto.randomUUID());
      } else if (!card.deviceId) {
        // 卖家在后台解绑后重新绑定新设备：只换设备码，激活时间/到期日保持不变
        card.deviceId = b.deviceId || ('dev-' + crypto.randomUUID());
      } else if (b.deviceId && card.deviceId !== b.deviceId) {
        return json(res, 403, { ok: false, error: '该卡密已绑定其他设备，一人一卡' });
      } else if (!b.deviceId) {
        // 防共享：已激活的卡只凭卡号不能再取回设备码，必须由卖家在后台解绑后才能重新激活
        return json(res, 403, { ok: false, error: '该卡密已激活并绑定其他设备，如是本人换机/重装，请联系卖家解绑后重试' });
      }
      const v = validateCard(b); if (v.error) return json(res, v.code, { ok: false, error: v.error, expiresAt: v.expiresAt, daysLeft: v.daysLeft });
      saveData(data);
      return json(res, 200, { ok: true, deviceId: card.deviceId, activatedAt: card.activatedAt, expiresAt: card.expiresAt, daysLeft: daysLeftOf(card), message: `激活成功，年卡剩余 ${daysLeftOf(card)} 天` });
    }
    if (req.method === 'POST' && u.pathname === '/api/check') {
      const b = await readBody(req); const v = validateCard(b);
      if (v.error) return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null, expiresAt: v.expiresAt ?? null });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      const out = { ok: true, expiresAt: v.card.expiresAt, daysLeft: daysLeftOf(v.card), latestVer: (data.appConfig && data.appConfig.latestVer) || 0, updateNote: (data.appConfig && data.appConfig.updateNote) || '', updateUrl: (data.appConfig && data.appConfig.updateUrl) || '' };
      // 附带「更新口令」：更新中心把 LU 的自动口令（30 分钟轮换）发布在共享 Redis 的 uc:update-code:lu-saver，
      // 每次 check 都现读一次，指令把它显示在更新弹窗里给买家。读不到就不带这个字段，绝不影响验卡本身。
      if (USE_REDIS) {
        try {
          const raw = await redisCmd(['GET', 'uc:update-code:lu-saver']);
          if (raw) { const p = JSON.parse(raw); if (p && p.code) out.updateCode = String(p.code); }
        } catch (e) { /* 口令只是附加信息，读失败就省略 */ }
      }
      return json(res, 200, out);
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
    if (req.method === 'POST' && u.pathname === '/api/feedback') {
      // 买家在快捷指令里反馈存不下来的链接；需有效卡，防灌水。卖家在后台「买家问题反馈」里看
      const b = await readBody(req); const v = validateCard(b);
      if (v.error) return json(res, v.code, { ok: false, error: v.error });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      normalizeData();
      data.feedback.push({ at: new Date().toISOString(), card: v.card.key, url: String(b.url || '').slice(0, 500), note: String(b.note || '').slice(0, 200) });
      if (data.feedback.length > 200) data.feedback = data.feedback.slice(-200);
      saveData(data);
      return json(res, 200, { ok: true, message: '已收到反馈，卖家会尽快处理' });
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
      if (req.method === 'GET' && u.pathname === '/api/admin/platforms') {
        normalizeData();
        return json(res, 200, {
          platforms: PLATFORMS.map(p => ({ id: p.id, name: p.name, channel: p.channel, off: !!p.off, status: data.platformStatus[p.id] || null })),
          feedback: data.feedback.slice(-50).reverse(),
        });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/orders') {
        normalizeData();
        return json(res, 200, { ok: true, orders: data.orders.slice(-100).reverse(), buyConfig: data.buyConfig });
      }
      const b = await readBody(req);
      if (u.pathname === '/api/admin/generate') {
        const keys = []; const n = Math.min(200, Math.max(1, +b.count || 1));
        for (let i = 0; i < n; i++) { const key = genKey(); data.cards.push({ key, note: b.note || '', createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null }); keys.push(key); }
        saveData(data); return json(res, 200, { ok: true, keys });
      }
      if (u.pathname === '/api/admin/revoke') { const c = findCard(b.key); if (c) { c.status = c.status === 'revoked' ? 'active' : 'revoked'; saveData(data); } return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/unbind') { const c = findCard(b.key); if (c) { c.deviceId = null; saveData(data); } return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/test-parse') {
        // 平台状态页的实测：不查卡，直接跑一遍真实解析，结果记进 platformStatus 存云端
        normalizeData();
        const url = String(b.url || '').trim();
        const p = platformOf(url);
        const prev = data.platformStatus[p.id] || {};
        let rec;
        try {
          const media = await parseMedia(url, '');
          const cnt = {}; media.forEach(m => { cnt[m.type] = (cnt[m.type] || 0) + 1; });
          const label = { video: '视频', image: '图片', audio: '音频' };
          rec = { at: new Date().toISOString(), ok: true, url, detail: '返回 ' + media.length + ' 个：' + Object.keys(cnt).map(k => (label[k] || k) + '×' + cnt[k]).join(' ') };
        } catch (e) { rec = { at: new Date().toISOString(), ok: false, url, detail: String(e.message || e).slice(0, 300) }; }
        data.platformStatus[p.id] = { ...prev, ...rec };
        saveData(data);
        return json(res, 200, { ok: true, platform: p.id, record: rec });
      }
      if (u.pathname === '/api/admin/platform-note') {
        normalizeData();
        const p = PLATFORMS.find(x => x.id === b.platform);
        if (p) { data.platformStatus[p.id] = { ...(data.platformStatus[p.id] || {}), note: String(b.note || '').slice(0, 300) }; saveData(data); }
        return json(res, 200, { ok: true });
      }
      if (u.pathname === '/api/admin/feedback-clear') { normalizeData(); data.feedback = []; saveData(data); return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/app-config') {
        normalizeData();
        if (req.method === 'GET') return json(res, 200, { ok: true, config: data.appConfig });
        if (req.method === 'POST') {
          data.appConfig = { latestVer: Math.max(0, parseInt(b.latestVer) || 0), updateNote: String(b.updateNote || '').slice(0, 1000), updateUrl: String(b.updateUrl || '').slice(0, 500) };
          saveData(data);
          return json(res, 200, { ok: true, config: data.appConfig });
        }
      }
      if (u.pathname === '/api/admin/buy-config') {
        normalizeData();
        const qr = String(b.qrImg || '');
        if (qr && (!qr.startsWith('data:image/') || qr.length > 700 * 1024)) return json(res, 400, { ok: false, error: '微信收款码图片不合规或过大（需小于约 700KB）' });
        const aliQr = String(b.aliQrImg || '');
        if (aliQr && (!aliQr.startsWith('data:image/') || aliQr.length > 700 * 1024)) return json(res, 400, { ok: false, error: '支付宝收款码图片不合规或过大（需小于约 700KB）' });
        const pp = String(b.paypal || '').trim();
        if (pp.length > 300) return json(res, 400, { ok: false, error: 'PayPal 链接过长（最多 300 字符）' });
        if (pp && !/^https?:\/\//i.test(pp)) return json(res, 400, { ok: false, error: 'PayPal 链接必须以 http:// 或 https:// 开头' });
        const sc = String(b.shortcutUrl || '').trim();
        if (sc.length > 500) return json(res, 400, { ok: false, error: '指令下载链接过长（最多 500 字符）' });
        if (sc && !/^https?:\/\//i.test(sc)) return json(res, 400, { ok: false, error: '指令下载链接必须以 http:// 或 https:// 开头' });
        // SendKey 是密钥：请求没带这个字段时保留已存的值，带了就 trim 后截断到 200 字符
        const pk = b.pushKey === undefined ? (data.buyConfig.pushKey || '') : String(b.pushKey || '').trim().slice(0, 200);
        data.buyConfig = { price: Math.max(0, Math.round((+b.price || 0) * 100) / 100), qrImg: qr, aliQrImg: aliQr, paypal: pp, shortcutUrl: sc, pushKey: pk, enabled: !!b.enabled };
        saveData(data);
        return json(res, 200, { ok: true, buyConfig: data.buyConfig });
      }
      if (u.pathname === '/api/admin/push-test') {
        normalizeData();
        // 用已保存的 SendKey 发测试推送；没存 Key 时明确提示先保存，避免卖家对着空气等微信
        const key = (data.buyConfig && data.buyConfig.pushKey) || '';
        if (!key) return json(res, 400, { ok: false, error: '还没保存 SendKey：先填好 SendKey 点「保存购买设置」，再发测试推送' });
        const ok = await pushSend(key, '🔔 测试推送 · LU 保存助手', '这是一条测试推送。\n\n看到它，说明订单推送已接通：之后有新订单、买家标记付款，都会第一时间推到你的微信。\n\n卖家后台：' + SITE_BASE + '/admin');
        return json(res, ok ? 200 : 502, ok ? { ok: true } : { ok: false, error: '推送没发出去，请检查 SendKey 是否正确、Server酱是否绑定微信' });
      }
      if (u.pathname === '/api/admin/orders/issue') {
        normalizeData();
        const o = findOrder(b.orderNo);
        if (!o) return json(res, 404, { ok: false, error: '订单不存在' });
        if (o.status === 'issued') return json(res, 400, { ok: false, error: '该订单已发卡，不能重复发卡' });
        if (o.status === 'cancelled') return json(res, 400, { ok: false, error: '订单已作废，不能发卡' });
        // 一键发卡：服务器当场生成一张全新年卡（未激活、不过期），卖家不接触卡密本身
        let key = genKey(); while (findCard(key)) key = genKey();
        data.cards.push({ key, note: '购买订单 ' + o.orderNo, createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null });
        o.card = key; o.status = 'issued'; o.issuedAt = new Date().toISOString();
        saveData(data);
        return json(res, 200, { ok: true, order: o });
      }
      if (u.pathname === '/api/admin/orders/cancel') {
        normalizeData();
        const o = findOrder(b.orderNo);
        if (!o) return json(res, 404, { ok: false, error: '订单不存在' });
        if (o.status === 'issued') return json(res, 400, { ok: false, error: '已发卡的订单不能作废' });
        o.status = 'cancelled';
        saveData(data);
        return json(res, 200, { ok: true, order: o });
      }
      if (u.pathname === '/api/admin/import') { data = b; normalizeData(); saveData(data); sessions.clear(); return json(res, 200, { ok: true }); }
    }
    return json(res, 404, { ok: false, error: 'not found' });
  } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
});
initData().finally(() => server.listen(PORT, () => console.log('listening on ' + PORT + ', store=' + (USE_REDIS && redisReady ? 'redis' : 'file'))));

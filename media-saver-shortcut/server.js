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

// 兼容旧备份：导入的 JSON 可能没有 platformStatus / feedback 字段，统一补齐
function normalizeData() {
  if (!data || typeof data !== 'object') data = { adminPassHash: null, cards: [] };
  if (!Array.isArray(data.cards)) data.cards = [];
  if (!data.platformStatus || typeof data.platformStatus !== 'object') data.platformStatus = {};
  if (!Array.isArray(data.feedback)) data.feedback = [];
  if (!data.appConfig || typeof data.appConfig !== 'object') data.appConfig = { latestVer: 0, updateNote: '', updateUrl: '' };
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
<title>快捷指令卡密后台</title><style>body{font-family:-apple-system,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;background:#f7f7f8}input,button,textarea{font-size:15px;padding:8px;border-radius:8px;border:1px solid #ccc}button{background:#111;color:#fff;border:0;cursor:pointer}table{width:100%;border-collapse:collapse;background:#fff}td,th{border-bottom:1px solid #eee;padding:7px;text-align:left;font-size:13px}.card{background:#fff;padding:16px;border-radius:12px;margin-bottom:16px}</style></head>
<body><h2>📲 媒体保存快捷指令 · 卡密后台</h2>
<div class="card" id="loginBox"><p id="loginTip">输入管理员口令（首次使用时输入即设为口令）</p><input type="password" id="pw" placeholder="管理员口令"> <button onclick="login()">登录</button></div>
<div id="main" style="display:none">
<div class="card"><b>批量生成年卡</b>（未激活不过期，首次激活起365天）<br><br>数量 <input id="n" type="number" value="10" style="width:70px"> 备注 <input id="note" placeholder="如：小红书店铺批次1"> <button onclick="gen()">生成</button>
<p><button onclick="exp()">导出数据JSON备份</button> <label style="border:1px solid #ccc;padding:8px;border-radius:8px;cursor:pointer">导入数据JSON<input type="file" id="imp" style="display:none" onchange="impF(this)"></label></p>
<pre id="newKeys" style="white-space:pre-wrap"></pre></div>
<div class="card"><b>卡密列表</b><div id="list"></div></div>
<div class="card"><b>平台状态</b> <span style="color:#888;font-size:12px">每个平台贴一条分享链接点「测试」，服务器会真跑一次解析（会消耗少量解析额度）；结果和备注都存在云端，重启不丢。状态不对时先看详情，再去对应通道处理。</span><div id="plats" style="margin-top:10px"></div></div>
<div class="card"><b>版本更新弹窗</b> <span style="color:#888;font-size:12px">发布新版指令后：把版本号改大、填更新说明和新版 iCloud 链接保存。旧版买家每次运行时会收到更新提示，直到换上新版为止（新版指令里写死的版本号要和这里一致）。</span><br><br>最新版本号 <input id="cfgVer" type="number" style="width:80px"> 更新链接 <input id="cfgUrl" placeholder="新版指令的 iCloud 链接" style="width:320px"><br><br><textarea id="cfgNote" rows="4" style="width:100%;box-sizing:border-box" placeholder="更新说明，如：本次更新：1. 新增 XX；2. 修复 XX"></textarea><br><button onclick="saveCfg()">保存更新设置</button> <span id="cfgTip" style="color:#888;font-size:12px"></span></div>
<div class="card"><b>买家问题反馈</b> <button onclick="fbClear()" style="float:right">清空</button><div id="fbs" style="margin-top:10px"></div></div></div>
<script>
async function api(u,o={}){const r=await fetch(u,{headers:{'Content-Type':'application/json'},...o});return r.json()}
async function login(){const d=await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:pw.value})});if(d.ok){loginBox.style.display='none';main.style.display='block';refresh();loadPlats();loadCfg()}else alert(d.error||'口令错误')}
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
</script></body></html>`;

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
      return json(res, 200, { ok: true, expiresAt: v.card.expiresAt, daysLeft: daysLeftOf(v.card), latestVer: (data.appConfig && data.appConfig.latestVer) || 0, updateNote: (data.appConfig && data.appConfig.updateNote) || '', updateUrl: (data.appConfig && data.appConfig.updateUrl) || '' });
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
      if (u.pathname === '/api/admin/import') { data = b; normalizeData(); saveData(data); sessions.clear(); return json(res, 200, { ok: true }); }
    }
    return json(res, 404, { ok: false, error: 'not found' });
  } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
});
initData().finally(() => server.listen(PORT, () => console.log('listening on ' + PORT + ', store=' + (USE_REDIS && redisReady ? 'redis' : 'file'))));

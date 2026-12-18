// 媒体保存快捷指令 · 卡密验证服务器（零依赖 Node.js）
// 功能：年卡生成/激活/作废、首次激活起365天、剩余天数倒计时接口、链接解析(og:video/og:image/直链)
// ytfix54（2026-12-12 Jn 决定：取消更新口令——check/comments 下发服务器签名更新链接（30 分钟有效，绑卡+设备），
//   买家点「立即更新」打开本站 /update?t=…，验签通过才展示后台填的新版 iCloud 链接；无令牌/过期/伪造一律通用过期页。
//   指令 v16 同步：立即更新打开 check 下发的 updateUrl，空则回落本站 /update 通用页。）
// ytfix53（2026-12-12 Jn 决定：更新弹窗只告知版本几→版本几+更新教程，updateNote 转内部备注不下发买家）
// ytfix52（2026-12-12 Jn 决定）：一卡一设备——卡密只存服务器 + LU Moment App，退役 iCloud 授权文件；
//   设备号由 App 提供并稳定不变（停用设备码轮换），激活绑定后 parse/check/comments 必须带同一 deviceId，
//   缺失或不一致一律拒绝；换设备由客服后台解绑。App 门禁验签 appGate 默认关（同小红书版 v4.10.10），
//   开启后 parse/comments 须带 appSig=<ts>.<HMAC(card|deviceId|url|ts)>，密钥 env APP_GATE_SECRET。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
// B站 DASH 合流代理用的 ffmpeg 二进制：启动时按顺序实测候选——FFMPEG_PATH 环境变量 →
// @ffmpeg-installer/ffmpeg 自带二进制 → ffmpeg-static 自带二进制（先补执行权限）→
// 系统 PATH 里的 ffmpeg——第一个真能跑起来（-version 探测通过）的才用。（2026-12-07 教训：
// 只验路径字符串存在不够，Render 上静态二进制起不来时令牌照发、代理请求全挂 502；
// 且 ffmpeg-static 的 postinstall 在 Render 上疑似没把二进制拉下来，故加 @ffmpeg-installer
// 作第二来源，两包总有一家能落地。）一个都跑不起来时 FFMPEG_BIN=''，
// DASH 路径自动关闭、回落 720p 单文件，服务其余功能不受影响。
// FFMPEG_STATIC_PATH 仅供测试时覆盖静态二进制路径（模拟损坏/缺失），生产不用。
let FFMPEG_BIN = '';
(function resolveFfmpeg() {
  let installerPath = '';
  try { installerPath = require('@ffmpeg-installer/ffmpeg').path || ''; } catch { installerPath = ''; }
  if (installerPath) { try { if (fs.existsSync(installerPath)) fs.chmodSync(installerPath, 0o755); } catch {} }
  let staticPath = '';
  try { staticPath = process.env.FFMPEG_STATIC_PATH || require('ffmpeg-static') || ''; } catch { staticPath = ''; }
  if (staticPath) { try { if (fs.existsSync(staticPath)) fs.chmodSync(staticPath, 0o755); } catch {} }
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(['FFMPEG_PATH', process.env.FFMPEG_PATH]);
  if (installerPath) candidates.push(['@ffmpeg-installer', installerPath]);
  if (staticPath) candidates.push(['ffmpeg-static', staticPath]);
  candidates.push(['system PATH', 'ffmpeg']);
  for (const [label, bin] of candidates) {
    try {
      execFileSync(bin, ['-version'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
      FFMPEG_BIN = bin;
      console.log('[ffmpeg] resolved via ' + label + ': ' + bin);
      return;
    } catch (e) {
      console.log('[ffmpeg] candidate ' + label + ' (' + bin + ') unusable: ' + (e && e.code ? e.code : 'failed to run'));
    }
  }
  FFMPEG_BIN = '';
  console.log('[ffmpeg] NO usable ffmpeg — Bilibili DASH remux disabled (durl 720p fallback only)');
})();
// ===== 统一配色主题（纯展示，不影响任何逻辑）：暖色渐变底 + 磨砂白卡 + 粉彩色块 + 黑胶囊按钮 =====
// 单一主题：所有页面共用同一套 CSS 变量（见 THEME_CSS），不再随机轮换。
const THEME_JS = '';
const THEME_CSS = ':root{--wash:linear-gradient(160deg,#FFF6EC,#FDEFF6 45%,#EEF6FF);--awash:linear-gradient(160deg,#FFF6EC,#FDEFF6 45%,#EEF6FF);--blob1:#FFB9D9;--blob2:#87D7F5;--blob3:#C7C0F9;--blob4:#FCE17E;--chip1:#FFD3E6;--chip2:#FFF0B3;--chip3:#CDEFFA;--chip4:#D8F5E3;--acc1:linear-gradient(135deg,#FF99C9,#FF6FAE);--acc2:linear-gradient(135deg,#FCE17E,#FFC93C);--acc3:linear-gradient(135deg,#87D7F5,#4FB8E8);--acc4:linear-gradient(135deg,#ABEDE2,#5ED3B3);--acc5:linear-gradient(135deg,#FFAB5F,#FF8A3C);--tile1:linear-gradient(135deg,#FFD3E6,#FF99C9);--tile2:linear-gradient(135deg,#FFF0B3,#FCE17E);--tile3:linear-gradient(135deg,#CDEFFA,#87D7F5);--tile4:linear-gradient(135deg,#E4DFFF,#C7C0F9);--tile5:linear-gradient(135deg,#FFE3C2,#FFAB5F);--tierall:linear-gradient(150deg,#FFE3C2,#FFD3E6);--recgrad:linear-gradient(92deg,#E53917,#F0562F);--keygrad:linear-gradient(135deg,#FFE3F0,#E4DFFF);--keygrad2:linear-gradient(135deg,#FFF0F7,#EEF6FF);--keyline:#FF99C9;--hintbg:#F2F8FF;--hintline:#CDEFFA;--linegrad:linear-gradient(90deg,#FF99C9,#87D7F5)}.mascot{float:right;width:96px;height:96px;object-fit:cover;border-radius:20px;box-shadow:0 10px 24px rgba(244,114,182,.25);margin:2px 0 10px 14px}.mascot.sm{width:64px;height:64px;border-radius:16px}.amascot{float:right;width:88px;height:88px;object-fit:cover;border-radius:20px;box-shadow:0 12px 26px rgba(244,114,182,.22);margin:2px 0 10px 16px}';
// ===== 吉祥物图片：启动时读入内存缓存；文件缺失时对应 /assets 路由 404，页面里图片自动隐藏 =====
const ASSET_FILES = {};
for (const f of ['lu-sleep.jpg', 'lu-happy.jpg']) {
  try { ASSET_FILES[f] = fs.readFileSync(path.join(__dirname, f)); } catch (e) { /* 文件缺失不影响服务 */ }
}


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
// ---------- 解析缓存（两档：签名结果自适应 TTL；无签名结果永久存 + 30 天刷新） ----------
// 设计（Jn 2026-12-09 批准）：
//  - 签名档：解析完成后逐条读结果里媒体地址的过期时间，TTL = 最早过期 − 现在 − 20 分钟
//    安全余量，上限 6h、无下限硬顶（ytfix35：旧版 600s 下限会让缓存比直链多活，
//    下发死链——剩余寿命扣掉余量不足 60s 时干脆不缓存）；抽不到过期时间但地址
//    带签名痕迹时，用平台保守回落值。过期扫描覆盖 media[].url/urls[]/variants[].url。
//  - 永久档：结果里一条签名/会过期地址都没有（如 X/Pinterest/Reddit/公众号图片）时，
//    与小红书版同款：Redis 不设 EX、包内带存入时间戳 t，满 30 天视为过期，下次命中时
//    重解析覆盖（永久存 + 30 天刷新）。
const PARSE_CACHE_OFF = process.env.MS_PARSE_CACHE === '0';
const PARSE_CACHE_MARGIN_SEC = 1200;                          // 安全余量 20 分钟
const PARSE_CACHE_MIN_SEC = 60;                               // 自适应 TTL 值得缓存的最小值（低于此不缓存，绝不让缓存比直链多活）
const PARSE_CACHE_MAX_SEC = 6 * 3600;                         // 签名档 TTL 上限 6 小时
const PARSE_CACHE_PROXY_TTL_SEC = 7200;                       // 本站代理令牌寿命（yt/bili/ig-proxy、ig-file 均为 2h）
const PARSE_CACHE_PERM_REFRESH_MS = 30 * 24 * 3600 * 1000;    // 永久档刷新周期 30 天
const PARSE_CACHE_FALLBACK_TTL = { _default: 3600, sinaweibo: 1800, vimeo: 1800, twitch: 1800, snapchat: 1800, likee: 1800, youtube: 1800 };
const PARSE_CACHE_TUNNEL_TTL_SEC = 1800; // ytfix47: 通道隧道直链（ytdload 等）寿命短且无过期参数，缓存上限 30 分钟
const parseCacheMem = new Map(); // Redis 未就绪时的兜底：key -> { payload, exp }

// ytfix41: key 升 v3——微博 app 通道 720p 无阶梯结果曾被缓存钉住，整批作废重解析。
function parseCacheKey(rawUrl, farmat, platId) {
  // 归一与 parseMediaCore 开头同款：提取第一个链接、去尾随标点；再去 fragment、主机小写
  let u = String(rawUrl || '');
  const m = u.match(/https?:\/\/[^\s]+/);
  if (m) u = m[0].replace(/[。，！？、；：""''（）《》.,!?;:'")\]]+$/, '');
  try { const x = new URL(u); x.hash = ''; x.hostname = x.hostname.toLowerCase(); u = x.toString(); } catch {}
  // farmat 归一：YouTube 与 parseMediaCore 的 fNorm 同名单；其他平台小写原文
  let f = String(farmat || '').toLowerCase().trim();
  if (platId === 'youtube') f = ['144', '240', '360', '480', '720', '1080', '1440', '2160', 'mp3'].includes(f) ? f : '1080';
  // ytfix125: IG 选档逻辑变更,只升 IG 缓存键版本作废旧小档结果,其它平台缓存不动
  const cacheVer = (platId === 'instagram' ? 'v13' : platId === 'douyin' ? 'v9' : 'v8') + (f === 'preview' ? 'pv3' : ''); // ytfix144 douyin cache bump
  return 'mediasaver:parsecache:' + cacheVer + ':' + crypto.createHash('sha256').update(u + '|' + f).digest('hex');
}

// 从一条媒体地址抽过期信息：{ exp: epoch 秒 | null, signed: 是否带签名/会过期 }
function parseUrlExpiry(rawUrl, nowSec) {
  let u;
  try { u = new URL(rawUrl); } catch { return { exp: null, signed: false }; }
  // 本站代理令牌地址（/api/yt-proxy、/api/bili-proxy、/api/ig-proxy、/api/ig-file）：
  // 令牌签发后 2 小时有效，解析时刻即签发时刻
  if (/\/(yt|bili|ig)-proxy(\/|$)/.test(u.pathname) || /\/ig-file$/.test(u.pathname)) {
    return { exp: nowSec + PARSE_CACHE_PROXY_TTL_SEC, signed: true };
  }
  const q = u.searchParams;
  const epochOf = (v) => { const n = Number(v); return Number.isFinite(n) && n > 1e9 && n < 4e9 ? Math.floor(n) : null; };
  let exp = epochOf(q.get('expire')) ?? epochOf(q.get('expires')) ?? epochOf(q.get('exp'))
    ?? epochOf(q.get('x-expires')) ?? epochOf(q.get('deadline')) ?? epochOf(q.get('Expires'));
  if (!exp && q.get('oe')) { // fbcdn/cdninstagram 的 oe= 是十六进制 epoch
    const h = parseInt(q.get('oe'), 16);
    if (Number.isFinite(h) && h > 1e9 && h < 4e9) exp = h;
  }
  if (!exp && q.get('auth_key')) { // 阿里云 CDN auth_key=<epoch>-<rand>-<uid>-<md5>（weibocdn 等，ytfix35）
    const m = String(q.get('auth_key')).match(/^(\d{9,11})-/);
    if (m) exp = epochOf(m[1]);
  }
  // zjcdn/weibocdn 路径式过期（ytfix35）：抖音 zjcdn 直链寿命约 3 小时、微博 weibocdn 约
  // 1 小时，旧版不认这两个域名，缓存 TTL 被夹到 6 小时上限，窗口内下发死链（2026-12-11
  // 复盘：视频存了相册看不见的最可疑根因）。过期时刻藏在路径段里：8 位十六进制 epoch
  // 或 10 位十进制 epoch；只认落在「昨天~未来 7 天」内的候选，避免把文件 ID 误当过期。
  if (!exp && /(zjcdn\.com|weibocdn\.com)$/i.test(u.hostname)) {
    for (const seg of u.pathname.split('/')) {
      let cand = null;
      if (/^[0-9a-f]{8}$/i.test(seg)) cand = parseInt(seg, 16);
      else if (/^\d{10}$/.test(seg)) cand = Number(seg);
      if (cand && cand > nowSec - 86400 && cand < nowSec + 7 * 86400 && (!exp || cand < exp)) exp = cand;
    }
  }
  // 签名痕迹（抽不到具体过期时间时，用来判定「签名但寿命未知」→ 走平台回落 TTL）
  // ytfix47: 隧道型下载主机（ytdload/tunnel/cobalt 等）链接过期回 410 且不带过期参数，
  // 旧版不认 → 误判永久档缓存 30 天，下发死链还报成功（2026-12-11 实测）
  if (!exp && (/(ytdload|yt[-_]?dl|tunnel|cobalt)/i.test(u.hostname) || /\/tunnel\//i.test(u.pathname))) {
    return { exp: nowSec + PARSE_CACHE_TUNNEL_TTL_SEC + PARSE_CACHE_MARGIN_SEC, signed: true }; // +余量后实际缓存 TTL=30 分钟
  }
  const signedHost = /(fbcdn\.net|cdninstagram\.com|googlevideo\.com|douyinvod\.com|zjcdn\.com|weibocdn\.com|bytecdn|bytedance|akamaized\.net|video\.weibo\.com|telegram|kwaicdn)/i.test(u.hostname);
  const signedParam = ['ssig', 'sig', 'signature', 'x-signature', 'policy', 'auth_key', 'hdnea', 'token', 'hmac'].some((k) => q.has(k));
  return { exp, signed: !!exp || signedHost || signedParam };
}

// 给一份解析结果定档：{ tier: 'signed'|'permanent', ttlSec: 签名档秒数 | null }
function parseCachePlanFor(media, platId) {
  const nowSec = Math.floor(Date.now() / 1000);
  const urls = [];
  for (const item of media || []) {
    if (typeof item === 'string') urls.push(item);
    else if (item && typeof item.url === 'string') urls.push(item.url);
    if (item && Array.isArray(item.urls)) for (const x of item.urls) if (typeof x === 'string') urls.push(x);
    // variants[] 同样是会下发给手机下载的直链，过期扫描必须覆盖（ytfix35，旧版漏扫）
    if (item && Array.isArray(item.variants)) for (const v of item.variants) if (v && typeof v.url === 'string') urls.push(v.url);
  }
  let earliest = Infinity, anySigned = false;
  for (const u of urls) {
    const r = parseUrlExpiry(u, nowSec);
    if (r.signed) anySigned = true;
    if (r.exp && r.exp < earliest) earliest = r.exp;
  }
  // 一条签名地址都没有 → 永久档；但 YouTube 例外（ytfix47）：视频/音频直链必过期，
  // 认不出的主机形态一律按签名档 30 分钟封顶，绝不进永久档
  if (!anySigned && earliest === Infinity) {
    if (platId === 'youtube') return { tier: 'signed', ttlSec: PARSE_CACHE_TUNNEL_TTL_SEC };
    return { tier: 'permanent', ttlSec: null };
  }
  // 有明确过期时间 → 自适应：最早过期 − 20 分钟余量，上限 6h、无下限硬顶（ytfix35）；
  // 扣掉余量后不足 PARSE_CACHE_MIN_SEC → ttlSec=0 表示不缓存（调用方跳过存入），
  // 绝不让缓存活得比直链久、下发死链。
  if (earliest !== Infinity) {
    const ttl = Math.min(PARSE_CACHE_MAX_SEC, earliest - nowSec - PARSE_CACHE_MARGIN_SEC);
    return { tier: 'signed', ttlSec: ttl >= PARSE_CACHE_MIN_SEC ? ttl : 0 };
  }
  // 签名但抽不到过期时间 → 平台保守回落
  return { tier: 'signed', ttlSec: PARSE_CACHE_FALLBACK_TTL[platId] || PARSE_CACHE_FALLBACK_TTL._default };
}

// 存的包形状：{ t: 存入时刻 ms, tier, exp: 签名档的绝对过期 ms（永久档为 null）, result: { media, text } }
// 读取时按 tier 分流：永久档看 t 是否满 30 天；签名档 Redis EX/内存 exp 已管过期，再按包内 exp 兜底核对。
async function parseCacheGet(key) {
  let raw = null;
  if (USE_REDIS && redisReady) {
    try { raw = await redisCmd(['GET', key]); } catch (e) { console.log('[parse-cache] redis get FAIL', e.message); }
  }
  if (!raw) {
    const e = parseCacheMem.get(key);
    if (e && e.exp > Date.now()) raw = e.payload;
    else if (e) parseCacheMem.delete(key);
  }
  if (!raw) return null;
  try {
    const w = JSON.parse(raw);
    if (!w || !w.result) return null;
    if (w.tier === 'permanent') {
      if (Date.now() - (w.t || 0) > PARSE_CACHE_PERM_REFRESH_MS) return null; // 满 30 天：当未命中，调用方重解析后覆盖
      return w.result;
    }
    if (w.exp && Date.now() > w.exp) return null;
    return w.result;
  } catch { return null; }
}

// ytfix100: 帖子标题/作者备忘(30天)——热门评论分支在解析之前跑,解析缓存常未命中导致备忘录头空;
// 解析成功时顺手存一份轻量meta(按链接+帖子ID双键),评论侧零成本读;不存媒体直链,不受签名过期影响。
const postMetaMem = new Map();
function postMetaKeys(rawUrl, platId) {
  const keys = [];
  try {
    let u = String(rawUrl || '');
    const m = u.match(/https?:\/\/[^\s]+/);
    if (m) u = m[0].replace(/[。，！？、；：""''（）《》.,!?;:'")\]]+$/, '');
    let identity = 'url:' + u;
    try { const x = new URL(u); x.hash = ''; x.hostname = x.hostname.toLowerCase(); identity = 'url:' + x.toString(); } catch {}
    keys.push('mediasaver:postmeta:v1:' + crypto.createHash('sha256').update(String(platId || '') + '|' + identity).digest('hex'));
    const ref = (typeof commentPostIdOf === 'function') ? commentPostIdOf(platId, u) : null;
    if (ref && ref.kind && ref.kind !== 'url' && ref.id) keys.push('mediasaver:postmeta:v1:' + crypto.createHash('sha256').update(String(platId || '') + '|' + ref.kind + ':' + ref.id).digest('hex'));
  } catch {}
  return keys;
}
function postMetaSet(rawUrl, platId, text) {
  try {
    if (!text || !(text.title || text.body || text.author)) return;
    const payload = JSON.stringify({ t: Date.now(), title: String(text.title || text.body || '').slice(0, 500), author: String(text.author || '').slice(0, 200) });
    for (const key of postMetaKeys(rawUrl, platId)) {
      if (USE_REDIS && redisReady) redisCmd(['SET', key, payload, 'EX', String(30 * 24 * 3600)]).catch(() => {});
      else { if (postMetaMem.size > 1000) postMetaMem.clear(); postMetaMem.set(key, { payload, exp: Date.now() + 30 * 24 * 3600 * 1000 }); }
    }
  } catch {}
}
async function postMetaGet(rawUrl, platId, postRef) {
  try {
    const keys = postMetaKeys(rawUrl, platId);
    if (postRef && postRef.kind && postRef.kind !== 'url' && postRef.id) keys.push('mediasaver:postmeta:v1:' + crypto.createHash('sha256').update(String(platId || '') + '|' + postRef.kind + ':' + postRef.id).digest('hex'));
    for (const key of [...new Set(keys)]) {
      let raw = null;
      if (USE_REDIS && redisReady) { try { raw = await redisCmd(['GET', key]); } catch {} }
      if (!raw) { const e = postMetaMem.get(key); if (e && e.exp > Date.now()) raw = e.payload; }
      if (!raw) continue;
      const w = JSON.parse(raw);
      if (w && (w.title || w.author)) return { title: String(w.title || ''), author: String(w.author || '') };
    }
  } catch {}
  return { title: '', author: '' };
}

function parseCacheSet(key, payload, ttlSec) {
  // ttlSec 为 null = 永久档：Redis 不带 EX；内存兜底给 30 天 exp 防无限滞留（读侧仍按包内 t 判刷新）
  if (USE_REDIS && redisReady) {
    const cmd = ttlSec ? ['SET', key, payload, 'EX', String(ttlSec)] : ['SET', key, payload];
    redisCmd(cmd).catch(e => console.log('[parse-cache] redis set FAIL', e.message));
    return;
  }
  if (parseCacheMem.size > 500) parseCacheMem.clear();
  parseCacheMem.set(key, { payload, exp: Date.now() + (ttlSec ? ttlSec * 1000 : PARSE_CACHE_PERM_REFRESH_MS) });
}

// ===== 图片防盗链代理（ytfix34）：微博图床 wx*.sinaimg.cn 无 Referer 直接 403 回 HTML，
// 快捷指令裸下载存不到图却报成功（2026-12-11 Jn 实测）。服务器侧把这类图片地址改写成
// 本站签名代理 /api/img-proxy，代理带正确 Referer 取图再吐给手机——所有指令版本/模式
// 一并修复，指令零改动。签名 = HMAC-SHA256(proxySecret, 'img-proxy:'+原地址)，不设过期：
// 解析缓存里存的仍是原始地址，改写只发生在下发时（命中/未命中/关缓存三条路一致），
// 缓存 TTL 与签名寿命互不影响；旧缓存里的裸 sinaimg 地址命中时也会被改写修复。
// 白名单只收实测「无 Referer 403、带 Referer 200」的图床（2026-12-11 逐个实测：
// 抖音 douyinpic / 快手 yximgs / B站 hdslb / 皮皮虾 byteimg / 公众号 qpic 裸下均 200，不入列）。
const IMG_PROXY_RULES = [
  { host: /(^|\.)sinaimg\.cn$/i, referer: 'https://weibo.com/' },
  { host: /(^|\.)weibo\.com$/i, referer: 'https://weibo.com/' },
  { host: /(douyinpic|douyinvod|byteimg|pstatp|snssdk|tiktokcdn|hdslb|biliimg|twimg|fbcdn|cdninstagram|ibytedtos|zjcdn|bytecdn)\./i, referer: '' }, // ytfix143
];
function imgProxyRuleFor(rawUrl) {
  try {
    const h = new URL(String(rawUrl || '')).hostname;
    return IMG_PROXY_RULES.find(r => r.host.test(h)) || null;
  } catch { return null; }
}
function imgProxySign(rawUrl) {
  return crypto.createHmac('sha256', proxySecret()).update('img-proxy:' + rawUrl).digest('hex');
}
// ytfix113: 代理地址改短 ID(仿 ytfix19 ig-file 先例:长 URL 发送被改坏)。ytfix112
// 真机复测 healthz:hit0/ok0/fail1 'bad target'——请求到了代理但令牌解出的不是
// http 地址。离线复现:完整长令牌地址与旧格式(sig/sig.d/sig.jpg/sig.d.jpg)验签
// 全过,截断/去下划线只会 bad signature,只有大小写被改这类变形才 bad target——
// base64url 令牌大小写敏感且长达数百字符,经指令文本/URL 处理任一环改坏即整图
// 失败。改法:目标地址存服务器(内存+Redis 30 天),下发只带 32 位小写 hex ID
// (HMAC 派生,不可猜、大小写不敏感、无特殊字符),地址总长 ~70 字符。
// 旧长令牌地址仍兼容验签(缓存/备忘录里已下发的地址不失效)。
const imgProxyIdMem = new Map();
function imgProxyMintId(rawUrl) {
  const target = String(rawUrl);
  const id = crypto.createHmac('sha256', proxySecret()).update('img-proxy-id:' + target).digest('hex').slice(0, 32);
  if (imgProxyIdMem.size > 5000) imgProxyIdMem.clear();
  imgProxyIdMem.set(id, { target, exp: Date.now() + 30 * 86400000 });
  if (USE_REDIS && redisReady) redisCmd(['SET', 'imgproxy:' + id, target, 'EX', String(30 * 86400)]).catch(() => {});
  return id;
}
async function imgProxyResolveId(id) {
  const m = imgProxyIdMem.get(String(id));
  if (m && m.exp > Date.now()) return m.target;
  if (USE_REDIS && redisReady) {
    try { const raw = await redisCmd(['GET', 'imgproxy:' + String(id)]); if (raw) return String(raw); } catch {}
  }
  return '';
}
// 已是本站代理地址(旧缓存里可能躺着 109-112 下发的长令牌地址)不再二次包装,
// 只补图片扩展名后缀过指令扩展名门。
function normalizeExistingImgProxy(u) {
  if (typeof u !== 'string' || !u.includes('/api/img-proxy/')) return null;
  return /\.(jpe?g|png|webp|heic|heif|gif|avif)$/i.test(u) ? u : u + '.jpg';
}
function imgProxyUrl(rawUrl, directFallback) {
  // ytfix111: directFallback=true 时加 .d 标记——代理上游取图失败时 302 跳回原图
  // 地址让手机直下(抖音等图床手机裸下 200、Render 机房 IP 取图却失败时救封面),
  // 不再回 68 字节占位图被指令判成功0失败1。跳转目标只能是服务器存过的 target,
  // 不是开放重定向;评论附图不带 .d,失败仍回占位图(备忘录里隐形,不变文稿)。
  // ytfix112: 代理地址必须以真实图片扩展名结尾。快捷指令有效性门读的是下载文件
  // 的 File Extension,iOS 按 URL 路径后缀定型、不认 Content-Disposition。
  const existing = normalizeExistingImgProxy(String(rawUrl));
  if (existing) return existing;
  const extM = String(rawUrl).match(/\.(jpe?g|png|webp|heic|heif|gif|avif)(?:[?#]|$)/i);
  // webp/heic/avif 代理端转 jpeg 下发,扩展名同步写 jpg,别让文件名与字节对不上。
  const ext = extM ? ({ jpeg: 'jpg', webp: 'png', heic: 'png', heif: 'png', avif: 'png' }[extM[1].toLowerCase()] || extM[1].toLowerCase()) : 'jpg'; // ytfix142 webp/heic/avif代理转PNG保像素,扩展名同步png;jpeg/png/gif原文件直存不转
  return SITE_BASE + '/api/img-proxy/' + imgProxyMintId(rawUrl) + (directFallback ? '.d' : '') + '.' + ext;
}
// ytfix111: 手机裸下实测 200 的图床才允许直下兜底(与上方白名单注释同批实测:抖音
// douyinpic/快手 yximgs/B站 hdslb/皮皮虾 byteimg/公众号 qpic)。微博 sinaimg 无
// Referer 必 403 回 HTML,直下会把错误页当图存,绝不入列;fbcdn/cdninstagram/twimg
// 未实测裸下,不入列,失败仍占位。
// ytfix122: cdninstagram/fbcdn 图片一并允许 .d 直下兜底——IG 图片帖真机失败时
// 代理上游若被 IG CDN 拦(Render 机房 IP),回占位图必被指令判失败;302 让手机
// 直下签名原图至少多一条路(视频直下失败不等于图片直下失败,签名图床通常裸下
// 200)。评论附图不带 .d,不受影响。
const IMG_DIRECT_OK = /(douyinpic|douyinvod|byteimg|pstatp|snssdk|tiktokcdn|hdslb|biliimg|yximgs|qpic|cdninstagram|fbcdn|ibytedtos|zjcdn)\./i; // ytfix143
function imgDirectOk(rawUrl) {
  try { return IMG_DIRECT_OK.test(new URL(String(rawUrl || '')).hostname); } catch { return false; }
}
// 下发前改写：media[].url、variants[].url、urls[] 里命中白名单图床的地址换成代理地址。
// 返回浅拷贝，不动缓存里存的原始结果对象。
function rewriteImgProxyMedia(result, postUrl, wantPreview) { // ytfix134 wantPreview仅farmat=preview时下发预览拼图,其它菜单剔除防混入保存图片
  if (!result || !Array.isArray(result.media)) return result;
  if (!wantPreview && result.media.some(m => m && m.role === 'preview')) result = { ...result, media: result.media.filter(m => !(m && m.role === 'preview')) };
  let changed = false;
  const rw = (u, force) => {
    // 微博图先升真原图规格再签代理（ytfix35）：旧缓存里存的 orh1080/mw1024 裸地址
    // 命中时一并修复，不用等缓存过期；/large/ 不存在时 img-proxy 降级链兜底。
    // ytfix109: 封面一律走本站代理(不只白名单图床),代理按实际字节把 webp/heic/avif
    // 转成静态 jpeg 再下发——抖音 lQuCqC 封面只有签名 webp 档,ytfix108 重解析仍可能
    // 拿到 webp,快捷指令存相册成功0失败1;格式保证必须落在下发层,不能靠选档猜测。
    if (typeof u === 'string' && u.includes('/api/preview-grid/')) return u; // ytfix138 本站生成拼图直下,不再套img-proxy(生成可能>10s,代理上游超时会误杀)
    const existingProxy = normalizeExistingImgProxy(u);
    if (existingProxy) { if (existingProxy !== u) changed = true; return existingProxy; }
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && (force || imgProxyRuleFor(u))) { changed = true; const w = weiboLargestUrl(u); return imgProxyUrl(w, imgDirectOk(w)); }
    return u;
  };
  const media = result.media.map(m => {
    if (!m || typeof m !== 'object') return m;
    // ytfix120: 视频直链绝不走图片代理。cdninstagram/douyinvod 等视频域名也在
    // 图床规则里,此前 IG 同档渐进视频的裸 mp4 地址被改写成 img-proxy,代理拒
    // video/mp4 回占位图,指令保存视频成功0失败1。封面(role=cover,type=image)
    // 仍走代理,地址是 mp4 时由代理抽首帧(ytfix119)。
    if (m.type === 'video') {
      // ytfix121: IG/FB CDN 视频直链改走本站 ig-proxy 转发(令牌下发时现签,2h有效)。
      // 手机直下 cdninstagram 在部分网络下直接报错(真机普通720两跑失败,解析与
      // 后台均无记录);转发后手机只连本站,与 DASH 合流同路。其它平台视频不动。
      const wrapIg = (u) => {
        if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return u;
        // ytfix123: 缓存里旧长令牌 ?t= 地址重铸短ID(长令牌经指令改坏必403);
        // 短ID/ig-file 已是短地址,不动。
        if (u.includes('/api/ig-proxy?')) { try { const pp = igProxyVerify(new URL(u).searchParams.get('t')); if (pp) { changed = true; lastParseRewrite = { at: new Date().toISOString(), kind: 'ig-old-token-remint' }; return igProxyUrl(pp.v, pp.a || '', postUrl); } } catch {} return u; }
        if (u.includes('/api/ig-proxy/') || u.includes('/api/ig-file')) return u;
        let host = '';
        try { host = new URL(u).hostname; } catch { return u; }
        if (!/(^|\.)(cdninstagram\.com|fbcdn\.net)$/i.test(host)) return u;
        // ytfix123 根因:此前 wrapIg 不置 changed,media 无图片改写时整份改写被
        // changed?...:result 丢弃,手机仍直下 cdninstagram,ig-proxy 零请求。
        changed = true; lastParseRewrite = { at: new Date().toISOString(), kind: 'ig-video-wrap' };
        return igProxyUrl(u, '', postUrl); // ytfix122: 短ID+.mp4,弃长令牌
      };
      const outV = { ...m, url: wrapIg(m.url) };
      if (Array.isArray(m.variants)) outV.variants = m.variants.map(v => (v && typeof v === 'object') ? { ...v, url: wrapIg(v.url) } : v);
      if (Array.isArray(m.urls)) outV.urls = m.urls.map(wrapIg);
      return outV;
    }
    // ytfix143: 所有图片一律走本站代理——抖音02:16真机一成一败,imgProxy仅2次
    // 且lastImgPng=null:失败图未进代理(图床不在白名单如ibytedtos/zjcdn,或地址
    // 无扩展名看不出webp),手机直下webp存不进相册。强制代理后格式嗅探+转PNG+
    // 扩展名下发统一保证,缓存命中下发时同样生效,不用重解析。
    const forceProxy = m.type === 'image';
    const out = { ...m, url: rw(m.url, forceProxy) };
    if (Array.isArray(m.variants)) out.variants = m.variants.map(v => (v && typeof v === 'object') ? { ...v, url: rw(v.url) } : v);
    if (Array.isArray(m.urls)) out.urls = m.urls.map(rw);
    return out;
  });
  return changed ? { ...result, media } : result;
}
// ytfix73: 评论附图同样走防盗链代理。此前 rewriteImgProxyMedia 只改 result.media，
// 评论 images 下发的是裸 sinaimg large 地址，快捷指令无 Referer 裸下载拿到 403 HTML，
// 附到备忘录静默失败——服务器抓到图（正文短链已去掉）但手机端就是没图。
// 下发时改写（缓存存原始地址，命中/未命中一致），浅拷贝不动缓存对象。
function rewriteCommentImgProxy(result) {
  if (!result || !Array.isArray(result.comments)) return result;
  // ytfix93: 评论附图全部走本站代理(不只白名单图床), 手机只对本站一个域名授权一次,
  // 不再每张图/每个图床弹权限; 跨评论去重改在代理改写前按原图核心 id 做(改写后是
  // base64 令牌, 同图多档/多 CDN 的令牌各不相同, 旧去重在 ytfix92 下失效), 同 id 留最高档。
  const rw = (u) => imgProxyUrl(weiboLargestUrl(u));
  const rawAll = [];
  const comments = result.comments.map(c => {
    if (!c || typeof c !== 'object') return c;
    const out = { ...c, imagesText: 'none' };
    if (Array.isArray(c.images)) { const raw = c.images.flat(Infinity).filter(u => typeof u === 'string' && /^https?:\/\//i.test(u) && !/^https?:\/\/t\.cn\//i.test(u) && !/tvax\d*\.sinaimg\.cn/i.test(u)); rawAll.push(...raw); out.images = raw.map(rw); out.imagesText = out.images.length ? out.images.join('\n') : 'none'; if (!out.images.length) delete out.images; }
    return out;
  });
  const coreId = x => (x.split('?')[0].split('/').pop() || x).split('~')[0];
  const urlScore = x => { let sc = 0; const m = x.match(/(\d{3,4})p|resize:(\d+)|crop[^/]*:(\d+)/i); if (m) sc += Math.max(+(m[1]||0), +(m[2]||0), +(m[3]||0)); if (!/resize|crop|thumb|360p|480p/i.test(x)) sc += 5000; if (/origin|large|original/i.test(x)) sc += 3000; return sc; };
  const best = new Map();
  for (const u of rawAll) { const id = coreId(u); if (!best.has(id) || urlScore(u) > urlScore(best.get(id))) best.set(id, u); }
  const all = [...best.values()].slice(0, 20).map(rw);
  return { ...result, comments, commentImagesText: all.length ? all.join('\n') : 'none' };
}
// ytfix109: 按文件头识别真实格式(扩展名/Content-Type 都可能与字节不符,CDN 还会按
// Accept 协商格式)。webp/heic/avif 快捷指令存相册失败,代理端用 ffmpeg 转静态 jpeg。
function imgMagicFormat(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 0, 6) === 'GIF87a' || buf.toString('latin1', 0, 6) === 'GIF89a') return 'gif';
  const brand = buf.toString('latin1', 4, 12);
  if (/^ftyp(heic|heix|hevc|mif1|msf1)/.test(brand)) return 'heic';
  if (/^ftyp(avif|avis)/.test(brand)) return 'avif';
  return '';
}
// ytfix142: Jn澄清"原图就行"——jpeg/png/gif原文件字节直存不转码(JPEG转PNG不会
// 变清晰、只是变大,不是原图);只有相册存不了的webp/heic/avif(及视频封面抽帧)
// 转PNG保像素不二次压缩。转换落盘+并发=1排队+成品磁盘缓存6h,内存只留上游
// 缓冲(<=30MB既有上限),PNG成品流式下发不整文件进内存。ffmpeg已在服(封面/
// IG/拼图同路),无新依赖(sharp未装,不引入)。
let lastImgPng = null;
let lastImgServe = null; // ytfix143 最近一次图片下发 fmt/bytes/host,healthz可见 // ytfix142诊断:最近一次转PNG fmt/字节/耗时/缓存命中,healthz可见
let imgPngChain = Promise.resolve();
function transcodeImageToPngFile(buf, fmt) {
  if (!FFMPEG_BIN || !buf || !buf.length) return Promise.resolve(null);
  const key = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
  const dst = '/tmp/lu-png-' + key + '.png';
  const job = imgPngChain.then(async () => {
    const t0 = Date.now();
    try { const st = fs.statSync(dst); if (st.size > 512 && Date.now() - st.mtimeMs < 6 * 3600 * 1000) { lastImgPng = { at: new Date().toISOString(), fmt: fmt || '', inBytes: buf.length, outBytes: st.size, ms: Date.now() - t0, cache: 1 }; return { file: dst, size: st.size }; } } catch {}
    const src = '/tmp/lu-png-in-' + key + '-' + process.pid;
    const tmpOut = dst + '.tmp' + process.pid;
    try {
      fs.writeFileSync(src, buf);
      await new Promise((resolve, reject) => {
        let ff;
        try { ff = spawn(FFMPEG_BIN, ['-v', 'error', '-y', '-threads', '1', '-i', src, '-frames:v', '1', '-compression_level', '4', '-f', 'image2', '-vcodec', 'png', tmpOut]); }
        catch (e) { return reject(e); }
        const to = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} reject(new Error('png timeout')); }, 60000);
        ff.stderr.on('data', () => {});
        ff.on('error', e => { clearTimeout(to); reject(e); });
        ff.on('close', code => { clearTimeout(to); code === 0 ? resolve() : reject(new Error('png exit ' + code)); });
      });
      const fd = fs.openSync(tmpOut, 'r'); const head = Buffer.alloc(12); fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
      if (imgMagicFormat(head) !== 'png') throw new Error('png magic mismatch');
      fs.renameSync(tmpOut, dst);
      const st = fs.statSync(dst);
      lastImgPng = { at: new Date().toISOString(), fmt: fmt || '', inBytes: buf.length, outBytes: st.size, ms: Date.now() - t0, cache: 0 };
      return { file: dst, size: st.size };
    } catch (e) {
      try { fs.unlinkSync(tmpOut); } catch {}
      console.log('[img-proxy] png transcode FAIL fmt=' + fmt + ' ' + String((e && e.message) || e).slice(0, 80));
      return null;
    } finally { try { fs.unlinkSync(src); } catch {} }
  });
  imgPngChain = job.catch(() => {});
  return job;
}
// ytfix110: img-proxy 失败此前只进 Render 控制台日志,后台看不到,封面成功0失败1无法定位
// (指令有效性门:下载<=512字节或扩展名不在白名单即失败,占位图68字节必触发)。
// 失败记进 parseFailures(后台平台页可见),同 host+status 10 分钟节流,不记签名地址。
const imgProxyFailMemo = new Map();
// ytfix111: 后台 parseFailures 需管理员登录,Muse 侧无凭据看不到,失败又要 Jn 截图。
// 最近一次失败摘要(host+状态+时间,不含签名地址)挂 /healthz,部署后可直接核验。
let lastImgProxyFail = null;
let lastDouyinCoverUpgrade = null; // ytfix115 分享页封面升级结果诊断(不含签名地址),healthz可见
let imgProxyFailCount = 0;
// ytfix112: 代理命中/成功计数挂 healthz——失败计数为 0 时能区分「代理成功但指令
// 扩展名门拦下」与「代理根本没被请求」;验签失败此前静默回占位图不计数,一并记录。
let imgProxyHitCount = 0;
let imgProxyOkCount = 0;
// ytfix122: ig-proxy 同款诊断挂 healthz(不含签名地址/令牌),区分验签失败/上游失败/已吐字节
let igProxyHitCount = 0;
let lastParseRewrite = null; // ytfix123 诊断:最近一次下发改写类型(不含地址)
let igProxyOkCount = 0;
let igProxyFailCount = 0;
let lastIgProxyFail = null;
let lastIgProxyBytes = null; let lastIgProxyCodec = null; // ytfix124 诊断:最近一次直通完整字节数/上游长度(不含地址)
let lastIgVariant = null; // ytfix125 诊断:最近一次 IG 选档 w/h/bitrate/bytes(不含地址)

// ===== ytfix126: 一次定位诊断 + 平台健康自检(Jn 2026-12-17:不要反复真机测) =====
// 只做加法,不动已验收线路:解析/代理每一步留 trace(不含签名地址/卡密),
// healthz 汇总各平台最近成功/失败;新失败阶段 Server酱推送(同阶段30分钟去重);
// /api/admin/selftest 只用缓存/免费探活,不花付费调用,无缓存样本标待测。
const traceRing = [];
const platformHealth = {}; // id -> {lastOkAt,lastFailAt,lastStage,okCount,failCount,source}
const failPushMemo = new Map();
// ytfix129: trace/health 落 Redis,Render 重启/休眠醒来不丢(01:40 全空无法区分没到服务器还是重启丢记录)
let lastRequestAt = null, lastRequestStage = '';
let tracePersistTimer = null;
function persistTraceState() {
  if (!(USE_REDIS && redisReady) || tracePersistTimer) return;
  tracePersistTimer = setTimeout(() => { tracePersistTimer = null;
    redisCmd(['SET', 'mediasaver:traces', JSON.stringify({ traceRing, platformHealth, lastRequestAt, lastRequestStage,
      failPushMemo: [...failPushMemo.entries()], igProxyHitCount, igProxyOkCount, igProxyFailCount, lastIgProxyFail,
      imgProxyHitCount, imgProxyOkCount, imgProxyFailCount, lastImgProxyFail }), 'EX', String(7 * 86400)]).catch(() => {});
  }, 2000);
}
async function loadTraceState() {
  if (!(USE_REDIS && redisReady)) return;
  try { const raw = await redisCmd(['GET', 'mediasaver:traces']); if (!raw) return;
    const d = JSON.parse(raw);
    if (Array.isArray(d.traceRing) && !traceRing.length) traceRing.push(...d.traceRing.slice(-50));
    if (d.platformHealth) for (const k of Object.keys(d.platformHealth)) if (!platformHealth[k]) platformHealth[k] = d.platformHealth[k];
    lastRequestAt = d.lastRequestAt || lastRequestAt; lastRequestStage = d.lastRequestStage || '';
    if (Array.isArray(d.failPushMemo)) for (const [k, v] of d.failPushMemo) if (!failPushMemo.has(k)) failPushMemo.set(k, v);
    igProxyHitCount = d.igProxyHitCount || 0; igProxyOkCount = d.igProxyOkCount || 0; igProxyFailCount = d.igProxyFailCount || 0;
    lastIgProxyFail = d.lastIgProxyFail || null;
    imgProxyHitCount = d.imgProxyHitCount || 0; imgProxyOkCount = d.imgProxyOkCount || 0; imgProxyFailCount = d.imgProxyFailCount || 0;
    lastImgProxyFail = d.lastImgProxyFail || null;
  } catch {}
}
function touchRequest(stage) { lastRequestAt = new Date().toISOString(); lastRequestStage = stage; persistTraceState(); }
function traceRecord(e) {
  try {
    const t = { at: new Date().toISOString(), platform: String(e.platform || ''), stage: String(e.stage || ''), ok: !!e.ok,
      type: e.type || '', w: e.w || 0, h: e.h || 0, bitrate: e.bitrate || 0, bytes: e.bytes || 0,
      rewrite: e.rewrite || '', detail: String(e.detail || '').replace(/https?:\/\/\S+/g, '[url]').replace(/MS-[A-Z0-9-]+/gi, '[card]').slice(0, 160) };
    traceRing.push(t); if (traceRing.length > 50) traceRing.splice(0, traceRing.length - 50);
    if (t.platform) {
      const ph = platformHealth[t.platform] || (platformHealth[t.platform] = { okCount: 0, failCount: 0 });
      if (t.ok) { ph.okCount++; ph.lastOkAt = t.at; } else { ph.failCount++; ph.lastFailAt = t.at; ph.lastStage = t.stage; }
      ph.source = e.source || 'traffic';
    }
    if (!t.ok && t.platform && t.stage) {
      const k = t.platform + '|' + t.stage;
      if (Date.now() - (failPushMemo.get(k) || 0) > 30 * 60 * 1000) {
        failPushMemo.set(k, Date.now());
        if (typeof pushNotify === 'function') pushNotify('⚠️ LU 异常 ' + t.platform + ' ' + t.stage,
          ['平台：' + t.platform, '阶段：' + t.stage, '详情：' + (t.detail || '-'), '时间：' + t.at, '后台：' + SITE_BASE + '/admin'].join('\n'));
      }
    }
    lastRequestAt = t.at; lastRequestStage = t.stage; persistTraceState();
    return t;
  } catch { return null; }
}
function mediaTraceSummary(media) {
  const m = (media || []).find(x => x && x.type === 'video') || (media || [])[0] || {};
  const u = String(m.url || '');
  const rewrite = u.includes('/api/ig-proxy/') ? 'ig-proxy-short' : u.includes('/api/img-proxy/') ? 'img-proxy-short'
    : u.includes('/api/ig-file') ? 'ig-file' : u.includes('?t=') ? 'LONG-TOKEN' : 'direct';
  return { type: m.type || '', w: m.width || 0, h: m.height || 0, bitrate: m.bitrate || m.bandwidth || 0, rewrite,
    types: (media || []).map(x => (x.type||'?') + (x.role ? ':' + x.role : '')).join(','), count: (media || []).length, cover: (media || []).some(x => x && x.role === 'cover'), preview: (media || []).filter(x => x && x.role === 'preview').length };
}
const SELFTEST_SAMPLES = {
  instagram: 'https://www.instagram.com/reel/DfEpTEyyB5z/',
  douyin: 'https://v.douyin.com/e8w3au-knbo/',
};
async function selftestOne(plat, sampleUrl) {
  const out = { platform: plat.id, name: plat.name, status: '待测', checks: [] };
  if (plat.off) { out.status = '已关闭'; return out; }
  const url = sampleUrl || SELFTEST_SAMPLES[plat.id] || ((data.platformStatus || {})[plat.id] || {}).url || '';
  if (!url) { out.checks.push('无样本链接，需后台平台页粘贴测试一次'); return out; }
  out.sample = url.slice(0, 80);
  let hit = null;
  try { hit = await parseCacheGet(parseCacheKey(url, '', plat.id)); } catch {}
  if (!hit || !Array.isArray(hit.media) || !hit.media.length) { out.checks.push('无缓存结果，免费自检无法验证（需付费解析）'); return out; }
  const rw = rewriteImgProxyMedia(JSON.parse(JSON.stringify(hit)), url);
  const sum = mediaTraceSummary(rw.media);
  out.media = sum;
  const badForm = (rw.media || []).filter(m => { const u = String((m && m.url) || '');
    return u.includes('?t=') || (u.includes('/api/ig-proxy') && !/\.mp4($|\?)/.test(u)) || (u.includes('/api/img-proxy') && !/\.(jpe?g|png|webp|gif)($|\?)/i.test(u)); });
  out.checks.push('解析形状 ok（' + sum.count + ' 项，封面' + (sum.cover ? '有' : '无') + '）');
  if (badForm.length) { out.status = '异常'; out.checks.push('下发地址形态异常×' + badForm.length + '（长令牌/无扩展名），已自动重铸短地址');
    traceRecord({ platform: plat.id, stage: 'selftest-url-form', ok: false, detail: 'bad form x' + badForm.length, source: 'selftest' }); }
  else out.checks.push('下发地址形态 ok（' + sum.rewrite + '）');
  // 免费探活:解析短ID回上游,Range 取首字节验 >512 与类型;探不活则删缓存自动修复(下次重解析)
  const first = (rw.media || []).find(m => m && m.url) || {};
  let target = String(first.url || '');
  const idm = target.match(/\/api\/(?:img|ig)-proxy\/([a-f0-9]{32})/i);
  if (idm) { try { target = (await imgProxyResolveId(idm[1].toLowerCase())) || target; } catch {} }
  if (/^https?:\/\//i.test(target) && !target.includes('/api/')) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(target, { headers: { Range: 'bytes=0-1023' }, signal: ctl.signal }).finally(() => clearTimeout(tm));
      const buf = Buffer.from(await r.arrayBuffer());
      out.probe = { status: r.status, bytes: buf.length, type: r.headers.get('content-type') || '' };
      if ((r.status === 200 || r.status === 206) && buf.length > 512) out.checks.push('媒体探活 ok（' + buf.length + 'B 首段）');
      else { out.status = '异常'; out.checks.push('媒体探活失败 status=' + r.status + ' bytes=' + buf.length + '，已清缓存待重解析');
        try { parseCacheMem.delete(parseCacheKey(url, '', plat.id)); } catch {}
        traceRecord({ platform: plat.id, stage: 'selftest-probe', ok: false, detail: 'status ' + r.status, source: 'selftest' }); }
    } catch (e) { out.checks.push('媒体探活未完成：' + String(e.message || e).slice(0, 80)); }
  }
  if (out.status !== '异常') { out.status = '正常'; traceRecord({ platform: plat.id, stage: 'selftest', ok: true, type: sum.type, w: sum.w, h: sum.h, rewrite: sum.rewrite, source: 'selftest' }); }
  return out;
}
async function runSelftest(onlyId) {
  const list = PLATFORMS.filter(p => p.id !== 'other' && (!onlyId || p.id === onlyId));
  const results = [];
  for (const p of list) results.push(await selftestOne(p));
  return { at: new Date().toISOString(), build: 'ytfix147', results,
    summary: { ok: results.filter(r => r.status === '正常').length, bad: results.filter(r => r.status === '异常').length, pending: results.filter(r => r.status === '待测').length } };
}
function recordIgProxyFail(stage, detail) {
  igProxyFailCount++;
  lastIgProxyFail = { at: new Date().toISOString(), stage: String(stage).slice(0, 40), detail: String(detail).slice(0, 200) };
  traceRecord({ platform: 'instagram', stage: 'ig-proxy-' + stage, ok: false, detail });
}
function recordImgProxyFail(target, detail) {
  try {
    let host = '?'; try { host = new URL(target).hostname; } catch {}
    imgProxyFailCount++;
    lastImgProxyFail = { at: new Date().toISOString(), host, detail: String(detail).slice(0, 160) };
    traceRecord({ platform: 'img-proxy', stage: 'img-proxy', ok: false, detail: host + ' ' + detail });
    const key = host + '|' + detail;
    if (Date.now() - (imgProxyFailMemo.get(key) || 0) < 10 * 60 * 1000) return;
    if (imgProxyFailMemo.size > 500) imgProxyFailMemo.clear();
    imgProxyFailMemo.set(key, Date.now());
    normalizeData();
    data.parseFailures.push({ at: new Date().toISOString(), platform: 'img-proxy', url: '', error: host + ' ' + String(detail).slice(0, 160), card: '', source: 'img-proxy', step: 'img-proxy' });
    if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
    saveData(data);
  } catch {}
}
async function handleImgProxy(req, res, uParam, sParam) {
  const notFound = () => { const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64'); res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(png); };
  let target = '';
  let directFallback = false;
  const uStr = String(uParam || '');
  // ytfix113: 短 ID 形态(32 位 hex)查服务器存的目标;.d/扩展名段在 sParam 里。
  // 旧长令牌形态(base64url 目标 + HMAC 签名)继续兼容验签。
  if (/^[a-f0-9]{32}$/i.test(uStr)) {
    target = await imgProxyResolveId(uStr.toLowerCase());
    const sClean = String(sParam || '').replace(/\.(jpe?g|png|webp|heic|heif|gif|avif)$/i, '');
    directFallback = /(^|\.)d$/i.test(sClean);
    if (!/^https?:\/\//i.test(target)) { recordImgProxyFail(target, 'bad id'); return notFound(); }
  } else {
    try { target = Buffer.from(uStr, 'base64url').toString('utf8'); } catch { return notFound(); }
    // ytfix113: bad target 带令牌长度/是否含 % 诊断(不记令牌本身),下次能区分
    // 截断、编码、大小写改坏,不用再猜。
    if (!/^https?:\/\//i.test(target)) { recordImgProxyFail(target, 'bad target len=' + uStr.length + ' pct=' + (uStr.includes('%') ? 1 : 0)); return notFound(); }
    const expect = imgProxySign(target);
    // ytfix111: .d 标记在签名之后,验签前剥掉;标记本身不参与签名也无妨——能跳的
    // 只有已通过 HMAC 验签的 target,伪造标记最多让自己跳到自己签过的那张图。
    // ytfix112: 先剥掉末尾图片扩展名段(.jpg 等,给快捷指令扩展名门看的),再剥 .d。
    const sClean = String(sParam || '').replace(/\.(jpe?g|png|webp|heic|heif|gif|avif)$/i, '');
    directFallback = /\.d$/.test(sClean);
    const got = Buffer.from(sClean.replace(/\.d$/, ''), 'utf8');
    const want = Buffer.from(expect, 'utf8');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) { recordImgProxyFail(target, 'bad signature'); return notFound(); }
  }
  const rule = imgProxyRuleFor(target);
  // ytfix93: 不再按图床白名单拒发——签名/短 ID 才是门, 只有服务器签过/存过的地址能过,
  // 不是开放代理; 评论附图全走本站后, 白名单外图床(快手/YouTube 等)也不会被拒成文稿占位。
  // ytfix122: IG/FB 图床 Referer 给 instagram.com(此前规则 referer 为空落到
  // google.com,IG CDN 对异站 Referer 可能 403)。
  const proxyReferer = /tiktokcdn/i.test(target) ? 'https://www.tiktok.com/' : (rule && rule.referer) ? rule.referer : (/cdninstagram|fbcdn/i.test(target) ? 'https://www.instagram.com/' : /douyin|toutiao|byteimg|pstatp/i.test(target) ? 'https://www.douyin.com/' : /hdslb|bilibili/i.test(target) ? 'https://www.bilibili.com/' : /twimg/i.test(target) ? 'https://x.com/' : /kuaishou|kwai|yximgs/i.test(target) ? 'https://www.kuaishou.com/' : 'https://www.google.com/');
  imgProxyHitCount++;
  // ytfix111: 带 .d 且图床手机可直下时,代理失败 302 回原图让手机直下(快捷指令
  // 获取 URL 内容跟随重定向);不带 .d(评论附图)或图床需 Referer(微博)仍回占位图。
  const failOut = (detail) => {
    recordImgProxyFail(target, detail + (directFallback && imgDirectOk(target) ? ' ->direct302' : ' ->placeholder'));
    if (directFallback && imgDirectOk(target) && !res.headersSent) {
      res.writeHead(302, { 'Location': target, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return notFound();
  };
  try {
    // 微博真原图降级链（ytfix35）：下发地址已升 /large/，个别图该规格不存在时
    // 依次降 mw1024 → orh1080 再取，绝不把错误页当图发给手机。
    const candidates = [target];
    if (/\/large\//i.test(target)) {
      candidates.push(target.replace(/\/large\//i, '/mw1024/'));
      candidates.push(target.replace(/\/large\//i, '/orh1080/'));
    }
    let up = null, ct = '', lastUpDetail = '';
    // ytfix110: 上游按请求头拦截时(抖音图床对机房IP/Referer敏感)换头重试再判失败——
    // 此前一次403就回68字节占位图,指令按<=512字节判失败(成功0失败1),且后台无记录。
    const headerVariants = [
      // ytfix122: IG/FB 图床先走 IG 安卓 UA + IG Referer(与 ig-proxy 视频转发同款
      // 阶梯),再落通用浏览器头。
      ...(/cdninstagram|fbcdn/i.test(target) ? [{ 'User-Agent': IG_ANDROID_UA, 'Referer': 'https://www.instagram.com/', 'Accept': 'image/*,*/*;q=0.8' }] : []),
      { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Referer': proxyReferer, 'Accept': 'image/jpeg,image/png;q=0.9,image/webp;q=0.8,*/*;q=0.5' },
      { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept': 'image/*,*/*;q=0.8' },
      { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Accept': '*/*' },
    ];
    outer:
    for (const cand of candidates) {
      for (let vi = 0; vi < headerVariants.length; vi++) {
        const ctl = new AbortController();
        const to = setTimeout(() => ctl.abort(), 10000);
        let r;
        try {
          r = await fetch(cand, { redirect: 'follow', signal: ctl.signal, headers: headerVariants[vi] });
        } catch (e) {
          lastUpDetail = 'fetch FAIL ' + String((e && e.message) || e).slice(0, 80);
          console.log('[img-proxy] upstream ' + lastUpDetail + ' variant=' + vi);
          continue;
        } finally { clearTimeout(to); }
        const rct = r.headers.get('content-type') || 'application/octet-stream';
        const placeholder = /\/images\/default_/i.test(r.url || '');
        if (r.ok && r.body && (/^image\//i.test(rct) || /^video\//i.test(rct)) && !placeholder) { up = r; ct = rct; break outer; } // ytfix119: IG封面地址可能是mp4,先收下,后面抽首帧转jpeg
        lastUpDetail = 'HTTP ' + r.status + ' ct=' + rct;
        console.log('[img-proxy] upstream ' + lastUpDetail + ' variant=' + vi + (cand !== target ? ' (fallback spec)' : ''));
        try { if (r.body) await r.body.cancel(); } catch {}
        if (r.status === 404 || r.status === 410) break; // 地址已死,换头无用,走下一候选
      }
    }
    if (!up) return failOut(lastUpDetail || 'no upstream');
    // ytfix109: 先缓冲并按文件头验格式。webp/heic/avif 转静态 jpeg 后再下发(封面/评论
    // 附图/正文新格式图统一保证可存相册);转码失败才回落原字节,不比旧版更差。
    // 缓冲上限 30MB,超限的图片不转码、原样下发(封面远达不到此量级)。
    let bodyBuf = null;
    {
      const reader = up.body.getReader();
      const chunks = []; let total = 0; let over = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) {
          total += value.length;
          if (total > 30 * 1024 * 1024) { over = true; chunks.length = 0; }
          else if (!over) chunks.push(Buffer.from(value));
          if (over) {
            // 超限:已读部分丢弃无法续流,只能整图重取直流——极罕见,走 notFound 占位不如重取
            try { await reader.cancel(); } catch {}
            break;
          }
        }
      }
      if (over) {
        if (/^video\//i.test(ct)) return failOut('video cover oversize ct=' + ct); // ytfix119: 超限视频不直流冒充图片
        const r2 = await fetch(target, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': proxyReferer } });
        if (!r2.ok || !r2.body) return failOut('oversize refetch HTTP ' + r2.status);
        res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400' });
        const rd2 = r2.body.getReader();
        for (;;) { const { done, value } = await rd2.read(); if (done) break; if (value && value.length && !res.write(Buffer.from(value))) await new Promise(r => res.once('drain', r)); }
        return res.end();
      }
      bodyBuf = Buffer.concat(chunks);
    }
    const fmt = imgMagicFormat(bodyBuf);
    lastImgServe = { at: new Date().toISOString(), fmt: fmt || 'unknown', bytes: bodyBuf.length, host: (() => { try { return new URL(target).hostname; } catch { return '?'; } })() }; // ytfix143
    // ytfix142: jpeg/png/gif原文件直存(字节不动);webp/heic/avif转PNG保像素;
    // 视频封面抽首帧转PNG。转PNG成品落盘流式下发。
    let pngOut = null;
    if (!fmt || fmt === 'webp' || fmt === 'heic' || fmt === 'avif') {
      pngOut = await transcodeImageToPngFile(bodyBuf, fmt || 'video-frame');
      if (pngOut) { console.log('[img-proxy] transcoded ' + (fmt || 'video-frame') + '->png ' + bodyBuf.length + '->' + pngOut.size); ct = 'image/png'; }
      else if (!fmt) { console.log('[img-proxy] upstream not image bytes ct=' + ct + ' len=' + bodyBuf.length); return failOut('not image bytes ct=' + ct + ' len=' + bodyBuf.length); }
      else { console.log('[img-proxy] png transcode FAIL fmt=' + fmt + ' ffmpeg=' + (FFMPEG_BIN ? 'yes' : 'none') + ', serving original'); recordImgProxyFail(target, 'png transcode FAIL fmt=' + fmt + ' ffmpeg=' + (FFMPEG_BIN ? 'yes' : 'none')); ct = 'image/' + fmt; }
    } else {
      ct = 'image/' + (fmt === 'jpeg' ? 'jpeg' : fmt);
    }
    if (pngOut) {
      let disp = 'image.png';
      try { const base = decodeURIComponent(new URL(target).pathname.split('/').filter(Boolean).pop() || 'image'); disp = (base.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[^A-Za-z0-9._-]/g, '_') || 'image') + '.png'; } catch {}
      imgProxyOkCount++;
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'Content-Length': pngOut.size, 'Content-Disposition': 'inline; filename="' + disp + '"' });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(pngOut.file).pipe(res);
    }
    const headers = { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400', 'Content-Length': bodyBuf.length };
    // ytfix37：补文件名+扩展名，快捷指令靠它给下载文件定型（代理地址本身无扩展名）。
    try {
      const base = decodeURIComponent(new URL(target).pathname.split('/').filter(Boolean).pop() || 'image');
      const extByCt = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/gif': '.gif', 'image/avif': '.avif' };
      const ext = extByCt[String(ct).split(';')[0].trim().toLowerCase()] || '.jpg';
      const stem = base.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[^A-Za-z0-9._-]/g, '_') || 'image';
      headers['Content-Disposition'] = 'inline; filename="' + stem + ext + '"';
    } catch {}
    imgProxyOkCount++;
    res.writeHead(200, headers);
    return res.end(bodyBuf);
  } catch (e) {
    console.log('[img-proxy] FAIL', String((e && e.message) || e).slice(0, 120));
    if (!res.headersSent) return failOut('exception ' + String((e && e.message) || e).slice(0, 100));
    try { res.destroy(); } catch {}
  }
}


// ytfix47: YouTube 缓存命中探活——旧永久档里可能躺着已过期隧道链（410），
// 命中时对主视频/音频链做 Range 探活，明确已死（403/404/410/451）才判未命中重解析；
// 超时/网络错误等含糊结果一律放行，避免探活故障引发重解析风暴。
async function ytCachedMediaAlive(media) {
  const m = (media || []).find(x => x && (x.type === 'video' || x.type === 'audio') && typeof x.url === 'string' && /^https?:\/\//i.test(x.url));
  if (!m) return true;
  if (m.url.includes('/api/yt-proxy?')) return true; // 本站代理令牌由 TTL 管，不探（探会触发合流）
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 3000);
    let r;
    try {
      r = await fetch(m.url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Range': 'bytes=0-0', 'Referer': 'https://www.youtube.com/' } });
    } finally { clearTimeout(to); }
    try { if (r.body) await r.body.cancel(); } catch {}
    if ([403, 404, 410, 451].includes(r.status)) { console.log('[parse-cache] youtube hit DEAD status=' + r.status + ' host=' + (() => { try { return new URL(m.url).hostname; } catch { return '?'; } })()); return false; }
    return true;
  } catch { return true; }
}

// ytfix47: YouTube 首跑失败重试一次（实测首跑 422、重试即成功）；封顶拦截与
// 总时限繁忙不重试（前者重试多花钱，后者重试只会让买家等更久）。
async function parseMediaYtRetry(rawUrl, farmat, platId) {
  try { return await parseMedia(rawUrl, farmat); }
  catch (e) {
    if (platId !== 'youtube' || (e && e.capBlocked) || (e && e.buyer)) throw e;
    console.log('[parse] youtube first-run FAIL, retry once:', String((e && e.message) || e).slice(0, 120));
    return await parseMedia(rawUrl, farmat);
  }
}

// ytfix108: 抖音缓存命中但封面是webp/heic/avif/动态档时,分享页救不了(实测页面只有webp档,
// jpeg档只在详情url_list里)——107的格式救援在命中路径永远无静态候选可换,旧webp封面被缓存钉住。
// 命中此类封面当未命中重解析一次(pickBestCover会在url_list里选jpeg档);同链接6小时内只重解析
// 一次,防纯webp帖(详情也无jpeg)每次命中都花付费调用。重解析结果覆盖旧缓存。
const douyinCoverReparseMemo = new Map();
function douyinCoverNeedsReparse(media) {
  const cov = (media || []).find(x => x && x.role === 'cover' && typeof x.url === 'string');
  return !!cov && (/\.(webp|heic|avif)(\?|&|$)/i.test(cov.url) || /dynamic|animated/i.test(cov.url));
}
// 只缓存 parseMedia 的成功返回值 {media, text}；抛错/空结果天然不进缓存
// （异常从 parseMedia 直接冒泡，走到处理器既有 catch，失败记录逻辑不变）。
async function parseMediaCached(rawUrl, farmat, platId) {
  if (PARSE_CACHE_OFF) return rewriteImgProxyMedia(await upgradeCoverInResult(await parseMediaYtRetry(rawUrl, farmat, platId)), rawUrl, String(farmat || '').trim().toLowerCase() === 'preview');
  const key = parseCacheKey(rawUrl, farmat, platId);
  const hit = await parseCacheGet(key).catch(() => null);
  if (hit && Array.isArray(hit.media) && hit.media.length) {
    // ytfix109: 不再为 webp 封面付费重解析——封面下发走本站代理并转静态 jpeg,
    // 缓存里的 webp 封面也能存相册;重解析只多花一次付费调用且不保证拿到 jpeg 档。
    const dyWebpCover = false;
    if (dyWebpCover) {
      if (douyinCoverReparseMemo.size > 1000) douyinCoverReparseMemo.clear();
      douyinCoverReparseMemo.set(key, Date.now());
      console.log('[parse-cache] douyin webp cover hit, reparse for static tier', String(rawUrl).slice(0, 80));
      parseCacheMem.delete(key);
    }
    // ytfix47: YouTube 命中先探活，死链（410 等）当未命中重解析并覆盖旧缓存
    else if (platId !== 'youtube' || await ytCachedMediaAlive(hit.media)) {
      console.log('[parse-cache] hit plat=' + platId, String(rawUrl).slice(0, 80));
      ledgerMarkCacheHit();
      postMetaSet(rawUrl, platId, hit.text);
      // ytfix106: 缓存命中也要升抖音封面——旧缓存封面594x792,upgradeDouyinCover此前只在未命中解析时跑,
      // 命中永远小图。免费抓分享页,只在封面偏小/缺失时抓(函数内门控),不花付费调用。
      const hit2 = platId === 'douyin' ? { ...hit, media: await upgradeDouyinCover([...hit.media], rawUrl) } : hit;
      const hitOut = await upgradeCoverInResult(hit2);
      if (platId === 'douyin') { const c = (hitOut.media || []).find(x => x && x.role === 'cover'); console.log('[parse] douyin cover final(cache-hit)', c ? c.url.slice(0, 140) : 'NONE'); }
      // ytfix110: 抖音缓存封面探不活且分享页刷新也救不回时,同链接6小时内重解析一次拿新签名档,
      // 否则死封面被缓存钉住,img-proxy只能回68字节占位图,指令判成功0失败1。
      const dyCov = platId === 'douyin' ? (hitOut.media || []).find(x => x && x.role === 'cover' && typeof x.url === 'string') : null;
      // ytfix115: 缓存只存已选封面,候选集已丢——ytfix114选档修复在命中时无从重选,
      // 分享页升级又可能抓不到/探不活(1996帖440x330两跑不变)。小封面(<720x720估算)
      // 命中时同链接6小时内重解析一次,用新选档从完整候选重选并覆盖缓存;仍只有小档
      // 时memo防重复付费。代价:每条小封面链接6小时最多多1次解析调用。
      const dyCovSmall = dyCov && coverEstArea(dyCov.url, dyCov.width, dyCov.height) < 720 * 720;
      if (dyCov && (dyCovSmall || !(await probeImageSize(dyCov.url))) && Date.now() - (douyinCoverReparseMemo.get(key) || 0) > 6 * 3600 * 1000) {
        if (douyinCoverReparseMemo.size > 1000) douyinCoverReparseMemo.clear();
        douyinCoverReparseMemo.set(key, Date.now());
        console.log('[parse-cache] douyin cover ' + (dyCovSmall ? 'small' : 'dead') + ' on hit, reparse once', String(rawUrl).slice(0, 80));
        parseCacheMem.delete(key);
      } else {
        const hitFinal = String(farmat || '').trim().toLowerCase() === 'preview' ? await ensurePreviewItem(hitOut, rawUrl, platId) : hitOut; // ytfix136 命中无拼图也免费补取
        return rewriteImgProxyMedia(hitFinal, rawUrl, String(farmat || '').trim().toLowerCase() === 'preview');
      }
    }
    console.log('[parse-cache] youtube hit expired, reparse', String(rawUrl).slice(0, 80));
    parseCacheMem.delete(key);
  }
  let r = await upgradeCoverInResult(await parseMediaYtRetry(rawUrl, farmat, platId));
  if (String(farmat || '').trim().toLowerCase() === 'preview') r = await ensurePreviewItem(r, rawUrl, platId); // ytfix136
  // ytfix40: 完整性校验不过的结果（r.noCache，如公众号残缺）只下发不缓存，下次重解析
  if (String(farmat || '').trim().toLowerCase() === 'preview' && !(r && Array.isArray(r.media) && r.media.some(m => m && m.role === 'preview'))) console.log('[parse-cache] skip preview-miss plat=' + platId); // ytfix136 无拼图不缓存,重试可再补取
  else if (r && r.noCache) console.log('[parse-cache] skip incomplete plat=' + platId);
  else if (r && Array.isArray(r.media) && r.media.length) {
    try {
      const plan = parseCachePlanFor(r.media, platId);
      // ttlSec=0 = 直链剩余寿命太短、不值得缓存（ytfix35）；跳过存入，
      // 否则 parseCacheSet 会把 0 当永久档（不带 EX）存下死链。
      if (plan.tier === 'signed' && !plan.ttlSec) throw new Error('skip-cache-short-lived');
      const wrapper = {
        t: Date.now(),
        tier: plan.tier,
        exp: plan.ttlSec ? Date.now() + plan.ttlSec * 1000 : null,
        result: { media: r.media, text: r.text || null },
      };
      const payload = JSON.stringify(wrapper);
      if (payload.length <= 200 * 1024) {
        parseCacheSet(key, payload, plan.ttlSec);
        console.log('[parse-cache] store plat=' + platId + ' tier=' + plan.tier + (plan.ttlSec ? ' ttl=' + plan.ttlSec + 's' : ' (permanent, 30d refresh)'));
      }
    } catch {}
  }
  console.log('[parse-cache] miss plat=' + platId, String(rawUrl).slice(0, 80));
  if (platId === 'douyin' && r) { const c = (r.media || []).find(x => x && x.role === 'cover'); console.log('[parse] douyin cover final(miss)', c ? c.url.slice(0, 140) : 'NONE'); }
  if (r) postMetaSet(rawUrl, platId, r.text);
  return rewriteImgProxyMedia(r, rawUrl, String(farmat || '').trim().toLowerCase() === 'preview');
}

// ---------- 解析成本账本（为后台经营看板备数据；只记账，绝不影响解析响应） ----------
// 每次 /api/parse 在解析阶段真实发生的付费调用都记一笔：通道（tikhub/saver）、接口、
// 单价折算人民币、成败、是否命中缓存、耗时。通道助手（tikhub/tikhubPost，以及
// parseViaSaver / youtubeAllInOneFallback 里的 Saver 请求点）通过 AsyncLocalStorage
// 拿到当前解析的上下文记账；不在 /api/parse 上下文里的调用（如诊断接口）自动不记。
// SaverAPI 是包月订阅：记次数、单价记 0。账本全程 try/catch、fire-and-forget（调用方
// 不 await），Redis 未就绪时退内存（仿 igFileMem 先例），记账故障绝不拖垮解析。
const { AsyncLocalStorage } = require('async_hooks');
const USD_CNY = 7.2; // TikHub 美元单价 → 人民币的统一折算汇率
const TIKHUB_DEFAULT_USD = 0.002; // 未知接口的默认单价（美元/次）
// 已知接口单价（美元/次，TikHub 官方价目/实测记录）：IG v2 $0.002、v3 $0.008、v1 $0.001
const TIKHUB_PRICE_USD = {
  '/api/v1/instagram/v2/fetch_post_info': 0.002,
  '/api/v1/instagram/v3/get_post_info_by_code': 0.008,
  '/api/v1/instagram/v1/fetch_post_by_url': 0.001,
  // 热门评论（ytfix31）：公开价目口径 $0.001/次；IG 评论 $0.002/次。
  // 短链实在解析不出帖子 ID 时的详情补取也按各自公开价目记账。
  '/api/v1/douyin/app/v3/fetch_video_comments': 0.001,
  '/api/v1/douyin/web/fetch_one_video_by_share_url': 0.001,
  '/api/v1/bilibili/app/fetch_video_comments': 0.001,
  '/api/v1/bilibili/web/fetch_one_video_v3': 0.001,
  '/api/v1/weibo/app/fetch_status_comments': 0.001,
  '/api/v1/weibo/web_v2/fetch_video_comments': 0.001,
  '/api/v1/weibo/web_v2/fetch_post_comments': 0.001,
  '/api/v1/instagram/v3/get_post_comments': 0.008,
  '/api/v1/kuaishou/app/fetch_video_comment': 0.001,
  '/api/v1/kuaishou/web/fetch_one_video_by_url': 0.002,
  '/api/v1/tiktok/app/v3/fetch_video_comments': 0.001,
  '/api/v1/tiktok/app/v3/fetch_one_video_by_share_url': 0.001,
  '/api/v1/instagram/v2/fetch_post_comments': 0.002,
  '/api/v1/youtube/web_v2/get_video_comments': 0.001,
  '/api/v1/twitter/web/fetch_post_comments': 0.001,
  // Threads 主通道（ytfix35）：fetch_post_detail_v2 公开价目 $0.002/次。
  '/api/v1/threads/web/fetch_post_detail_v2': 0.002,
};
const ledgerAls = new AsyncLocalStorage();
const LEDGER_DAY_EX_SEC = 40 * 24 * 3600; // 每日聚合在 Redis 里保留约 40 天
const ledgerMem = { day: '', agg: null, events: [], loaded: false };
let ledgerLoadP = null;
let ledgerSeq = 0; // 事件序号在 ledgerEmit 调用瞬间同步分配，保证事件环顺序不被并发的异步落账打乱

function ledgerDayStr(ts) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts || Date.now()));
}
function ledgerNewAgg(day) {
  return { day, parses: 0, successes: 0, failures: 0, cacheHits: 0, comments: 0, commentSuccesses: 0, commentFailures: 0, commentCacheHits: 0, commentCost: 0, capDailyHits: 0, capBudgetBlocks: 0, totalCost: 0, totalMs: 0, channels: { tikhub: { calls: 0, cost: 0 }, saver: { calls: 0, cost: 0 } }, platforms: {}, cards: {}, urls: {} };
}
const rmb4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
// 通道调用点记一笔（无解析上下文时静默跳过）；在 fetch 之前记——调用失败也花了钱
function ledgerNote(channel, route) {
  try {
    const s = ledgerAls.getStore();
    if (!s) return;
    const usd = channel === 'tikhub' ? (TIKHUB_PRICE_USD[route] ?? TIKHUB_DEFAULT_USD) : 0;
    s.calls.push({ ch: channel, route: String(route || ''), cost: channel === 'tikhub' ? rmb4(usd * USD_CNY) : 0 });
  } catch {}
}
function ledgerMarkCacheHit() {
  try { const s = ledgerAls.getStore(); if (s) s.cacheHit = true; } catch {}
}
async function ledgerLoadIfNeeded(day) {
  if (ledgerMem.loaded && ledgerMem.day === day) return;
  if (ledgerLoadP) { await ledgerLoadP; if (ledgerMem.loaded && ledgerMem.day === day) return; }
  ledgerLoadP = (async () => {
    ledgerMem.day = day;
    ledgerMem.agg = ledgerNewAgg(day);
    ledgerMem.loaded = true;
    if (USE_REDIS && redisReady) {
      try {
        const raw = await redisCmd(['GET', 'mediasaver:ledger:day:' + day]);
        if (raw) { const p = JSON.parse(raw); if (p && p.day === day && typeof p.parses === 'number') ledgerMem.agg = p; }
        const ev = await redisCmd(['GET', 'mediasaver:ledger:events']);
        if (ev) { const a = JSON.parse(ev); if (Array.isArray(a)) ledgerMem.events = a.slice(0, 300); }
      } catch {}
    }
  })();
  try { await ledgerLoadP; } finally { ledgerLoadP = null; }
}
function ledgerPersist() {
  if (!(USE_REDIS && redisReady) || !ledgerMem.agg) return;
  redisCmd(['SET', 'mediasaver:ledger:day:' + ledgerMem.day, JSON.stringify(ledgerMem.agg), 'EX', String(LEDGER_DAY_EX_SEC)]).catch(() => {});
  redisCmd(['SET', 'mediasaver:ledger:events', JSON.stringify(ledgerMem.events), 'EX', String(LEDGER_DAY_EX_SEC)]).catch(() => {});
}
// ---------- 历史补录（ytfix25）：账本（2026-12-09）开始记账之前的日子，经营看板趋势是空的，
// 而旧「使用统计」的 usageEvents 里有那些天的解析流水。启动时一次性把 usageEvents 按天聚合成
// 账本日聚合，让两个板块的历史对得上。口径与 computeStats 完全一致：只算 kind==='parse' 的事件
// （含解析前被拒的那些——旧板块就是这么算的，补录只是搬运，不改口径）。
// 补录日只有次数/成败/耗时：成本未知（不是 0），故 totalCost=0 且打 backfilled:true 标记；
// 看板凡涉及钱的计算（续航、缓存省钱估算、买家成本榜）一律跳过 backfilled 日（见 computeDashboard）。
// 只补「没有账本日聚合」的日子，已有日聚合一个字节都不动；data.ledgerBackfillV1 打过标记后永不重跑。
// 无 Redis 时账本本身也只有内存态，补录日暂存内存 Map（ledgerBackfillMem），ledgerReadDay 会一并查它。
const ledgerBackfillMem = new Map();
async function ledgerWriteDayDoc(day, agg) {
  if (USE_REDIS && redisReady) { await redisCmd(['SET', 'mediasaver:ledger:day:' + day, JSON.stringify(agg), 'EX', String(LEDGER_DAY_EX_SEC)]); return; }
  ledgerBackfillMem.set(day, agg);
}
async function backfillLedgerFromUsage() {
  try {
    normalizeData();
    if (data.ledgerBackfillV1) return;
    const byDay = new Map();
    for (const e of data.usageEvents || []) {
      if (!e || e.kind !== 'parse') continue; // 与 computeStats 同口径：只认 kind==='parse'
      const ts = Date.parse(e.at);
      if (!Number.isFinite(ts)) continue;
      const day = ledgerDayStr(ts);
      let agg = byDay.get(day);
      if (!agg) { agg = ledgerNewAgg(day); byDay.set(day, agg); }
      agg.parses++;
      if (e.ok) agg.successes++; else agg.failures++;
      if (typeof e.ms === 'number' && Number.isFinite(e.ms)) agg.totalMs += Math.max(0, Math.round(e.ms));
      const pk = String(e.platform || 'unknown');
      const pl = agg.platforms[pk] || (agg.platforms[pk] = { n: 0, ok: 0, fail: 0, cost: 0 });
      pl.n++; if (e.ok) pl.ok++; else pl.fail++;
      if (e.card) { const cd = agg.cards[e.card] || (agg.cards[e.card] = { n: 0, cost: 0 }); cd.n++; }
    }
    let made = 0;
    for (const day of [...byDay.keys()].sort()) {
      const existing = await ledgerReadDay(day);
      if (existing) continue; // 已有真实账本的日子绝不覆盖/合并
      const agg = byDay.get(day);
      agg.backfilled = true;
      await ledgerWriteDayDoc(day, agg);
      made++;
    }
    data.ledgerBackfillV1 = new Date().toISOString();
    saveData(data);
    console.log('[ledger-backfill] done, backfilled days=' + made);
  } catch (e) { console.log('[ledger-backfill] FAIL (ignored):', e && e.message); }
}
// 记一笔解析事件（fire-and-forget：调用方不 await；内部异常全吞）
function ledgerEmit(ev) {
  const seq = ++ledgerSeq;
  (async () => {
    try {
      const now = Date.now();
      const day = ledgerDayStr(now);
      await ledgerLoadIfNeeded(day);
      const agg = ledgerMem.agg;
      if (!agg) return;
      const calls = Array.isArray(ev.calls) ? ev.calls : [];
      const total = rmb4(calls.reduce((s, c) => s + (Number(c.cost) || 0), 0));
      const evt = { seq, at: new Date(now).toISOString(), day, kind: ev.kind === 'comments' ? 'comments' : 'parse', platform: String(ev.platform || ''), card: String(ev.card || ''), tier: String(ev.tier || ''), ok: !!ev.ok, cacheHit: !!ev.cacheHit, url: String(ev.url || '').slice(0, 200), ms: Math.max(0, Math.round(Number(ev.ms) || 0)), cost: total, calls: calls.map(c => ({ ch: c.ch, route: String(c.route || ''), cost: rmb4(c.cost) })) };
      if (ev.capBudgetBlocked) { evt.cap = 'budget'; agg.capBudgetBlocks = (agg.capBudgetBlocks || 0) + 1; }
      if (ev.capOnly) {
        // 封顶拦截事件（ytfix32）：只记拦截计数与事件环，不污染解析/评论次数与成功率
        evt.cap = String(ev.capOnly);
        if (ev.capOnly === 'daily') agg.capDailyHits = (agg.capDailyHits || 0) + 1;
        ledgerMem.events.push(evt);
        ledgerMem.events.sort((a, b) => (b.seq || 0) - (a.seq || 0));
        if (ledgerMem.events.length > 300) ledgerMem.events.length = 300;
        ledgerPersist();
        return;
      }
      if (evt.kind === 'comments') {
        // 评论花费进总成本/通道/平台/买家成本榜，但不污染解析次数、成功率、平均耗时与解析缓存命中率。
        agg.comments = (agg.comments || 0) + 1;
        if (evt.ok) agg.commentSuccesses = (agg.commentSuccesses || 0) + 1; else agg.commentFailures = (agg.commentFailures || 0) + 1;
        if (evt.cacheHit) agg.commentCacheHits = (agg.commentCacheHits || 0) + 1;
        agg.commentCost = rmb4((agg.commentCost || 0) + total);
      } else {
        agg.parses++;
        if (evt.ok) agg.successes++; else agg.failures++;
        if (evt.cacheHit) agg.cacheHits++;
        agg.totalMs += evt.ms;
      }
      agg.totalCost = rmb4(agg.totalCost + total);
      for (const c of evt.calls) {
        const ch = agg.channels[c.ch] || (agg.channels[c.ch] = { calls: 0, cost: 0 });
        ch.calls++; ch.cost = rmb4(ch.cost + (Number(c.cost) || 0));
      }
      const pl = agg.platforms[evt.platform || 'unknown'] || (agg.platforms[evt.platform || 'unknown'] = { n: 0, ok: 0, fail: 0, cost: 0 });
      if (evt.kind === 'comments') {
        pl.comments = (pl.comments || 0) + 1;
        pl.commentCost = rmb4((pl.commentCost || 0) + total);
      } else {
        pl.n++; if (evt.ok) pl.ok++; else pl.fail++;
      }
      pl.cost = rmb4(pl.cost + total);
      if (evt.card) {
        const cd = agg.cards[evt.card] || (agg.cards[evt.card] = { n: 0, cost: 0 });
        if (evt.kind === 'comments') {
          cd.comments = (cd.comments || 0) + 1;
          cd.commentCost = rmb4((cd.commentCost || 0) + total);
        } else cd.n++;
        cd.cost = rmb4(cd.cost + total);
      }
      // 当日热门帖子计数：不同 URL 上限 200 个/天（超限后只给已有 URL 计数，防日聚合膨胀）
      if (evt.kind !== 'comments' && evt.url) {
        if (!agg.urls || typeof agg.urls !== 'object') agg.urls = {};
        if (agg.urls[evt.url] !== undefined) agg.urls[evt.url]++;
        else if (Object.keys(agg.urls).length < 200) agg.urls[evt.url] = 1;
      }
      ledgerMem.events.push(evt);
      ledgerMem.events.sort((a, b) => (b.seq || 0) - (a.seq || 0));
      if (ledgerMem.events.length > 300) ledgerMem.events.length = 300;
      ledgerPersist();
    } catch {}
  })().catch(() => {});
}

// ===== 成本封顶（ytfix32，Jn 2026-12-10 批准，与小红书版同一套机制）：
//  - 每卡每月付费预算（默认 ¥1）：只算 TikHub 按次花费（账本同口径折算）；SaverAPI 包月
//    边际成本为 0 不计数；缓存命中不花钱。预算耗尽后付费路线自动跳过，免费/包月/缓存
//    路线照常服务；只能靠付费路线时回既有净化失败文案，绝不提预算/上限/成本。
//  - 每卡每天请求上限（默认 200，解析+评论合计，门禁后计数，缓存命中也算一次请求）：
//    超限回「平台风控/IP 限制」口径文案，绝不提我方上限。
//  - 备注含「测试」或 test 的卡豁免（卖家自测不封顶）。配置在 appConfig
//    （monthlyPaidBudgetYuan / dailyCap，后台 app-config 接口可改；设 0 = 关闭该项封顶）。
//  - 计数存 Redis（mediasaver:cap:day:/month:），无 Redis 时内存兜底；月份按 Asia/Shanghai
//    自然月，换月自动归零（新键）。计数故障一律放行，绝不拖垮解析。
const CAP_DAILY_MSG = '⚠️ 触发平台风控了：使用太频繁，平台把当前网络 IP 临时限制了，换个网络或晚点再试试';
const capMem = new Map();
function capCfg() {
  normalizeData();
  const c = data.appConfig || {};
  const budget = (typeof c.monthlyPaidBudgetYuan === 'number' && Number.isFinite(c.monthlyPaidBudgetYuan) && c.monthlyPaidBudgetYuan > 0) ? c.monthlyPaidBudgetYuan : (c.monthlyPaidBudgetYuan === 0 ? 0 : 1);
  const daily = (typeof c.dailyCap === 'number' && Number.isFinite(c.dailyCap) && c.dailyCap >= 0) ? Math.floor(c.dailyCap) : 200;
  return { budget, daily };
}
function capExempt(card) {
  // ytfix39: test-note card exempts BOTH monthly budget and daily cap (capDailyCheck + capBegin/capPaidGuard/capCommit)
  const n = String((card && card.note) || '').trim();
  return n.includes('测试') || /test/i.test(n);
}
function capMonthStr(ts) { return ledgerDayStr(ts).slice(0, 7); }
async function capGet(key) {
  try {
    if (USE_REDIS && redisReady) { const v = await redisCmd(['GET', key]); return Number(v) || 0; }
  } catch {}
  return capMem.get(key) || 0;
}
async function capAdd(key, delta, ttlSec) {
  const nv = rmb4((capMem.get(key) || 0) + delta);
  capMem.set(key, nv);
  if (USE_REDIS && redisReady) {
    try {
      const r = await redisCmd(['INCRBYFLOAT', key, String(delta)]);
      redisCmd(['EXPIRE', key, String(ttlSec)]).catch(() => {});
      const v = Number(r);
      if (Number.isFinite(v)) { capMem.set(key, rmb4(v)); return rmb4(v); }
    } catch {}
  }
  return nv;
}
// 每日请求计数（门禁后调用）：返回 {ok}；超限 ok=false，调用方回风控口径文案
async function capDailyCheck(card) {
  try {
    if (capExempt(card)) return { ok: true, exempt: true };
    const { daily } = capCfg();
    if (!(daily > 0)) return { ok: true };
    const key = 'mediasaver:cap:day:' + ledgerDayStr() + ':' + card.key;
    const n = await capAdd(key, 1, 3 * 24 * 3600);
    return { ok: n <= daily, count: n };
  } catch { return { ok: true }; }
}
// 月付费预算上下文：请求开始时读本月已花，付费调用入口逐笔校验（capPaidGuard），
// 请求结束 capCommit 落账。并发请求各自按开始时余额校验，极端并发下可小幅超支（可接受）。
async function capBegin(card) {
  const cfg = capCfg();
  const exempt = capExempt(card);
  const month = capMonthStr();
  const key = 'mediasaver:cap:month:' + month + ':' + card.key;
  let spentBefore = 0;
  if (!exempt && cfg.budget > 0) spentBefore = await capGet(key);
  return { card: card.key, exempt, budget: cfg.budget, month, key, spentBefore, spentReq: 0, blockedPaid: false };
}
// TikHub 调用入口守卫：本笔会超预算则抛内部标记错误（不调用、不记账），
// 上层尝试链自动落到免费/包月路线；无路可走时由既有净化文案兜底。
function capPaidGuard(route) {
  try {
    const s = ledgerAls.getStore();
    if (!s || !s.cap || s.cap.exempt || !(s.cap.budget > 0)) return;
    const cost = rmb4(((TIKHUB_PRICE_USD[route] ?? TIKHUB_DEFAULT_USD)) * USD_CNY);
    if (s.cap.spentBefore + s.cap.spentReq + cost > s.cap.budget + 1e-9) {
      s.cap.blockedPaid = true;
      const e = new Error('cap-paid-blocked');
      e.capBlocked = true;
      throw e;
    }
    s.cap.spentReq = rmb4(s.cap.spentReq + cost);
  } catch (e) {
    if (e && e.capBlocked) throw e;
  }
}
async function capCommit(cap) {
  try {
    if (!cap || cap.exempt || !(cap.spentReq > 0)) return;
    await capAdd(cap.key, cap.spentReq, 40 * 24 * 3600);
  } catch {}
}

async function initData() {
  if (USE_REDIS) {
    try {
      const raw = await redisCmd(['GET', 'mediasaver:data']);
      if (raw) { const p = JSON.parse(raw); if (p && Array.isArray(p.cards)) data = p; }
      normalizeData();
      redisReady = true;
      await loadTraceState();
      await backfillLedgerFromUsage();
      console.log('[data] redis loaded, cards=' + data.cards.length);
      return;
    } catch (e) { console.log('[data] redis load FAIL, fallback to file:', e.message); }
  }
  data = loadData();
  normalizeData();
  await backfillLedgerFromUsage();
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
// 设备码由服务器生成（激活时下发，指令存进本地许可文件）；轮换时也用同一个生成器
const genDeviceId = () => 'dev-' + crypto.randomUUID();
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
    '🏷️ 版本：' + tierLabel(o.tier),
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
    '🏷️ 版本：' + tierLabel(o.tier),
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
// 取卡等待时长（分钟）：取卡页文案里「一般 X 分钟内完成」的 X 只改这一处（话术口径 Jn 定 2026-12-09：只说系统核对、5 分钟内、延迟归因系统繁忙/高峰期，绝不提卖家人工核对）
const CLAIM_WAIT_MINUTES = 5;
function pushNewClaim(c) {
  const desp = [
    '🏷️ 版本：' + tierLabel(c.tier),
    '👤 买家联系方式：' + (c.contact || '（未填）'),
    '🧾 小红书订单号：' + c.orderNo,
    '🕐 申请时间：' + fmtShanghai(c.createdAt),
    '',
    '⚠️ 请先去小红书千帆核对这笔订单真实存在且已付款，确认无误再回后台点「发卡」；核对不通过就点「驳回」',
    '卖家后台：' + SITE_BASE + '/admin',
  ].join('\n');
  pushNotify('🎫 新取卡申请 ' + c.orderNo, desp);
}
// 取卡申请按订单号查（提交去重与状态查询共用）：一单一卡，同一订单号永远只对应一条申请
const findClaim = no => (data.claims || []).find(c => c.orderNo === String(no || '').trim());
// 取卡提交防灌水：同一 IP 每小时最多 20 次（与下单同口径，内存计数，重启清零即可）
const claimHits = new Map();
function claimRateOk(ip) {
  const now = Date.now();
  const arr = (claimHits.get(ip) || []).filter(t => now - t < 3600000);
  if (arr.length >= 20) { claimHits.set(ip, arr); return false; }
  arr.push(now); claimHits.set(ip, arr);
  return true;
}

// ===== 三档版本（2026-12-02 Jn 定）：指令只有一个，卡分三档，服务器在解析时按档拦截越界平台。
// 老卡/老订单没有 tier 字段的一律按通用版处理，绝不能因为加档位把已卖出的卡弄坏。
const TIER_LABELS = { cn: '国内版', global: '海外版', all: '通用版' };
const normTier = t => (t === 'cn' || t === 'global' || t === 'all') ? t : 'all';
const tierLabel = t => TIER_LABELS[normTier(t)];
// 档位拦截的平台归类：国内九家算 cn；其余（海外平台 + 任意其他网址/直链）一律算 global。
// 小红书不在此列：它在档位判断之前就被拒绝（见 /api/parse 与 parseMedia）。
// 皮皮虾的官方分享域名是 pipix.com（h5.pipix.com/s/ 短链），pipixia.com 是其新域名，两个都算
const CN_TIER_HOSTS = /(douyin\.com|iesdouyin\.com|kuaishou\.com|gifshow\.com|bilibili\.com|b23\.tv|weibo\.com|weibo\.cn|ixigua\.com|toutiao\.com|pipixia\.com|pipix\.com|zhihu\.com|mp\.weixin\.qq\.com)/i;
// 档位归类与解析分流（DOMESTIC_HOSTS）共用同一份国内主机清单：分流时只多带上已被提前拒绝的小红书，保证两处永不走偏
const CN_HOST_SRC = CN_TIER_HOSTS.source;
const channelOfUrl = url => CN_TIER_HOSTS.test(String(url || '')) ? 'cn' : 'global';

// 兼容旧备份：导入的 JSON 可能没有 platformStatus / feedback 字段，统一补齐
function normalizeData() {
  if (!data || typeof data !== 'object') data = { adminPassHash: null, cards: [] };
  if (!Array.isArray(data.cards)) data.cards = [];
  if (!data.platformStatus || typeof data.platformStatus !== 'object') data.platformStatus = {};
  if (!Array.isArray(data.feedback)) data.feedback = [];
  if (!Array.isArray(data.parseFailures)) data.parseFailures = [];
  if (!Array.isArray(data.usageEvents)) data.usageEvents = [];
  if (!data.appConfig || typeof data.appConfig !== 'object') data.appConfig = { latestVer: 0, updateNote: '', updateUrl: '', saverPlanExpiry: '', monthlyPaidBudgetYuan: 1, dailyCap: 200, appGate: false };
  if (typeof data.appConfig.appGate !== 'boolean') data.appConfig.appGate = false;
  if (typeof data.appConfig.saverPlanExpiry !== 'string') data.appConfig.saverPlanExpiry = '';
  // 成本封顶配置（ytfix32）：月付费预算（元）/ 每日请求上限；0 = 关闭该项
  if (typeof data.appConfig.monthlyPaidBudgetYuan !== 'number' || !Number.isFinite(data.appConfig.monthlyPaidBudgetYuan) || data.appConfig.monthlyPaidBudgetYuan < 0) data.appConfig.monthlyPaidBudgetYuan = 1;
  if (typeof data.appConfig.dailyCap !== 'number' || !Number.isFinite(data.appConfig.dailyCap) || data.appConfig.dailyCap < 0) data.appConfig.dailyCap = 200;
  if (!Array.isArray(data.orders)) data.orders = [];
  if (!Array.isArray(data.claims)) data.claims = [];
  for (const c of data.cards) {
    c.tier = normTier(c.tier);
    // 设备码轮换（防分享转卖）：旧数据没有这几个字段时补默认值——轮换起点按激活时间算，首次验卡即达标轮换
    if (c.prevDeviceId === undefined) c.prevDeviceId = null;
    if (typeof c.deviceRotatedAt !== 'number' || !Number.isFinite(c.deviceRotatedAt)) c.deviceRotatedAt = c.activatedAt ? (Date.parse(c.activatedAt) || 0) : 0;
    if (typeof c.shareSuspect !== 'boolean') c.shareSuspect = false;
    if (c.lastCurrentIp === undefined) c.lastCurrentIp = null;
  }
  for (const o of data.orders) o.tier = normTier(o.tier);
  if (!data.buyConfig || typeof data.buyConfig !== 'object') data.buyConfig = { price: 39, priceCn: 19, priceGlobal: 25, priceAll: 39, qrImg: '', aliQrImg: '', paypal: '', shortcutUrl: '', pushKey: '', enabled: true };
  if (typeof data.buyConfig.price !== 'number') data.buyConfig.price = 39;
  if (typeof data.buyConfig.priceCn !== 'number' || !Number.isFinite(data.buyConfig.priceCn) || data.buyConfig.priceCn < 0) data.buyConfig.priceCn = 19;
  if (typeof data.buyConfig.priceGlobal !== 'number' || !Number.isFinite(data.buyConfig.priceGlobal) || data.buyConfig.priceGlobal < 0) data.buyConfig.priceGlobal = 25;
  if (typeof data.buyConfig.priceAll !== 'number' || !Number.isFinite(data.buyConfig.priceAll) || data.buyConfig.priceAll < 0) data.buyConfig.priceAll = 39;
  if (typeof data.buyConfig.qrImg !== 'string') data.buyConfig.qrImg = '';
  if (typeof data.buyConfig.aliQrImg !== 'string') data.buyConfig.aliQrImg = '';
  if (typeof data.buyConfig.paypal !== 'string') data.buyConfig.paypal = '';
  if (typeof data.buyConfig.shortcutUrl !== 'string') data.buyConfig.shortcutUrl = '';
  if (typeof data.buyConfig.pushKey !== 'string') data.buyConfig.pushKey = '';
  if (typeof data.buyConfig.enabled !== 'boolean') data.buyConfig.enabled = true;
  // 跳转链接配置：指令里只写本站 /shop、/contact，真实店铺/联系地址存这里，换链接不用重发指令
  if (!data.linkCfg || typeof data.linkCfg !== 'object') data.linkCfg = { shop: 'https://xhslink.com/m/4ZWouTOYhVU', contact: 'https://vlink.cc/yelan' };
  if (typeof data.linkCfg.shop !== 'string' || !data.linkCfg.shop) data.linkCfg.shop = 'https://xhslink.com/m/4ZWouTOYhVU';
  if (typeof data.linkCfg.contact !== 'string' || !data.linkCfg.contact) data.linkCfg.contact = 'https://vlink.cc/yelan';
  // 教程视频链接（购买页教程区按语言取用；空 = 该语言下不显示，见规格 §4.4）
  if (typeof data.linkCfg.videoInstallBili !== 'string') data.linkCfg.videoInstallBili = '';
  if (typeof data.linkCfg.videoInstallYt !== 'string') data.linkCfg.videoInstallYt = '';
  if (typeof data.linkCfg.videoUsageBili !== 'string') data.linkCfg.videoUsageBili = '';
  if (typeof data.linkCfg.videoUsageYt !== 'string') data.linkCfg.videoUsageYt = '';
  // LU Moment App 链接（快速上手页用；空 = 按钮落到联系页，App 上架后在后台填 App Store 链接）
  if (typeof data.linkCfg.appUrl !== 'string') data.linkCfg.appUrl = '';
  // B站合流代理的令牌签名密钥：首次启动随机生成，随数据一起持久化（Upstash/本地文件）；
  // 密钥更换只会让已发出的 2 小时令牌提前失效，无其他影响
  if (typeof data.proxySecret !== 'string' || !data.proxySecret) data.proxySecret = crypto.randomBytes(32).toString('hex');
  // ytfix54 更新链接签名密钥：env UPDATE_TOKEN_SECRET 优先，否则用这把持久化的（同 proxySecret 口径）；
  // 密钥更换只会让已发出的 30 分钟更新链接提前失效，买家重开指令即可拿到新链接
  if (typeof data.updateTokenSecret !== 'string' || !data.updateTokenSecret) data.updateTokenSecret = crypto.randomBytes(32).toString('hex');
}

// 平台状态页：每个平台一行，可在后台贴链接实测；通道与 parseMedia 的分流保持一致
const PLATFORMS = [
  { id: 'youtube', name: 'YouTube', channel: '海外通道', hosts: /youtube\.com|youtu\.be/i },
  { id: 'instagram', name: 'Instagram', channel: '海外通道', hosts: /instagram\.com/i },
  { id: 'tiktok', name: 'TikTok', channel: '海外通道', hosts: /tiktok\.com/i },
  { id: 'facebook', name: 'Facebook', channel: '海外通道', hosts: /facebook\.com|fb\.watch/i },
  { id: 'x', name: 'X（推特）', channel: '海外通道', hosts: /twitter\.com|(^|[\/.])x\.com/i },
  { id: 'threads', name: 'Threads', channel: '海外通道', hosts: /threads\.net|threads\.com/i },
  { id: 'pinterest', name: 'Pinterest', channel: '海外通道', hosts: /pinterest\.|pin\.it/i },
  { id: 'vimeo', name: 'Vimeo', channel: '海外通道', hosts: /vimeo\.com/i },
  { id: 'twitch', name: 'Twitch', channel: '海外通道', hosts: /twitch\.tv/i },
  { id: 'snapchat', name: 'Snapchat', channel: '海外通道', hosts: /snapchat\.com/i },
  { id: 'likee', name: 'Likee', channel: '海外通道', hosts: /likee\.video/i },
  { id: 'douyin', name: '抖音', channel: '国内通道', hosts: /douyin\.com|iesdouyin\.com/i },
  { id: 'xiaohongshu', name: '小红书', channel: '已关闭', hosts: /xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com/i, off: true },
  { id: 'kuaishou', name: '快手', channel: '国内通道', hosts: /kuaishou\.com|gifshow\.com/i },
  { id: 'bilibili', name: 'Bilibili（仅标清）', channel: '国内通道', hosts: /bilibili\.com|b23\.tv/i },
  { id: 'weibo', name: '微博', channel: '国内通道', hosts: /weibo\.com|weibo\.cn/i },
  { id: 'xigua', name: '西瓜视频', channel: '国内通道', hosts: /ixigua\.com/i },
  { id: 'toutiao', name: '今日头条', channel: '国内通道', hosts: /toutiao\.com/i },
  { id: 'pipixia', name: '皮皮虾', channel: '国内通道', hosts: /pipixia\.com|pipix\.com/i },
  { id: 'zhihu', name: '知乎', channel: '国内通道', hosts: /zhihu\.com/i },
  { id: 'wechatmp', name: '公众号图文', channel: '国内通道', hosts: /mp\.weixin\.qq\.com/i },
  { id: 'reddit', name: 'Reddit', channel: '海外通道', hosts: /reddit\.com|redd\.it/i },
  { id: 'lemon8', name: 'Lemon8', channel: '海外通道', hosts: /lemon8/i },
  { id: 'telegram', name: 'Telegram', channel: '海外通道', hosts: /(?:^|[\/.])t\.me(?:\/|$)|telegram\.me/i },
  { id: 'other', name: '其他网页/直链', channel: '免费解析', hosts: /./ },
];
const platformOf = url => PLATFORMS.find(p => p.hosts.test(String(url || ''))) || PLATFORMS[PLATFORMS.length - 1];

function findCard(key) { const raw = String(key || '').toUpperCase(); const m = raw.match(/MS-[0-9A-Z]{3,6}-[0-9A-Z]{3,6}-[0-9A-Z]{3,6}/); const k = m ? m[0] : raw.trim(); return data.cards.find(c => c.key === k); }

// ===== 使用统计 + 失败分析（2026-12-04）：后台能实时看到谁在用、用多少次、谁在哪一步失败、什么原因。
// 买家请求 IP：反代（Render）后看 x-forwarded-for 第一跳，没有就用 socket 地址。只用于后台统计展示。
function clientIpOf(req) {
  try {
    const xff = req && req.headers ? req.headers['x-forwarded-for'] : '';
    let ip = xff ? String(xff).split(',')[0].trim() : '';
    if (!ip && req && req.socket) ip = req.socket.remoteAddress || '';
    return String(ip || '').replace(/^::ffff:/, '').slice(0, 64);
  } catch { return ''; }
}
// 把这次请求的 IP / 设备型号顺手记到卡上（lastIp/lastIpAt/lastModel/lastOs），后台明细的「最近 IP / 型号」从这里取。
// 型号是新版指令才会上报的字段（请求体里的 model/os），老版指令不带也完全无感。全程静默，绝不影响任何响应。
function touchCardMeta(card, meta) {
  try {
    if (!card || !meta) return;
    if (meta.ip) { card.lastIp = meta.ip; card.lastIpAt = new Date().toISOString(); }
    if (meta.model) card.lastModel = String(meta.model).slice(0, 60);
    if (meta.os) card.lastOs = String(meta.os).slice(0, 40);
  } catch {}
}

// usageEvents 只做流水记录（上限 2000 条 FIFO），记录动作全程 try/catch，绝不影响任何接口的响应——
// 老版快捷指令的响应格式一个字节都不变。
function recordUsage(ev) {
  try {
    normalizeData();
    const e = { at: new Date().toISOString(), kind: String(ev.kind || ''), card: String(ev.card || ''), deviceId: String(ev.deviceId || ''), ok: ev.ok !== false };
    if (ev.platform) e.platform = String(ev.platform).slice(0, 40);
    if (typeof ev.ms === 'number' && Number.isFinite(ev.ms)) e.ms = Math.max(0, Math.round(ev.ms));
    if (ev.error) e.error = String(ev.error).slice(0, 200);
    if (ev.ip) e.ip = String(ev.ip).slice(0, 64);
    if (ev.model) e.model = String(ev.model).slice(0, 60);
    if (ev.os) e.os = String(ev.os).slice(0, 40);
    if (ev.logged) e.logged = true; // 这条失败已经进了 parseFailures，统计合并时不要重复算
    data.usageEvents.push(e);
    if (data.usageEvents.length > 2000) data.usageEvents = data.usageEvents.slice(-2000);
    saveData(data);
  } catch {}
}

// 失败原因自动分析：给卖家一个「是什么原因 + 一段可直接复制发给买家的话术」。
// 话术红线：绝不用 翻墙/VPN/去水印/下载，说「保存」。
function analyzeFailure(errorString) {
  const s = String(errorString || '');
  const low = s.toLowerCase();
  if (s.includes('到期')) return { cause: '年卡已到期', reply: '亲，您的年卡已经到期啦，续费后就能继续保存了～续费可以到小红书店铺「奇思妙想的店」下单：https://xhslink.com/m/4ZWouTOYhVU ，下单后把订单截图发我，我马上给您发新卡。' };
  if (s.includes('小红书')) return { cause: '暂不支持小红书（产品范围外）', reply: '亲，小红书暂时还不支持保存哦，这个我们后面可能会单独出一个版本，到时候会通知大家。其他平台（抖音、快手、B站、微博、YouTube、Instagram 等）都可以正常保存，您可以先用着～' };
  if (s.includes('国内版不包含') || s.includes('海外版不包含')) return { cause: '卡档位不包含该平台', reply: '亲，您这张卡的版本不包含这个平台的保存哦。补差价升级到通用版就可以全部平台都用了，需要升级的话直接联系我，我给您换新卡～' };
  if (s.includes('链接格式不对') || s.includes('未提取到')) return { cause: '买家没有复制到有效链接', reply: '亲，这个一般是没复制到正确的链接。麻烦您在原帖点「分享」→「复制链接」，复制好之后先不要复制别的东西，直接回到快捷指令运行一次试试～' };
  if (/402|credit|quota|余额|额度/i.test(s)) return { cause: '卖家侧：海外通道额度不足', reply: '亲，不好意思，这个平台的保存通道刚刚有点问题，我正在处理，您过一会儿再试一次就可以啦，给您添麻烦了～' };
  if (/tikhub|scope|token|权限/i.test(s)) return { cause: '卖家侧：平台接口权限未开通', reply: '亲，不好意思，这个平台的保存通道刚刚有点问题，我正在处理，您过一会儿再试一次就可以啦，给您添麻烦了～' };
  if (/timeout|超时|abort|econn|fetch failed/i.test(low)) return { cause: '服务器冷启动或网络超时', reply: '亲，刚刚服务器有点忙（冷启动会慢一点），您等一分钟再运行一次试试，一般第二次就好了～' };
  if (s.includes('尚未激活')) return { cause: '卡密未激活', reply: '亲，您的卡还没有激活哦。第一次使用时，在快捷指令最上面的输入框里填入您的卡密再运行一次，激活成功后以后就不用再填了～' };
  if (s.includes('绑定其他设备')) return { cause: '一人一卡：已绑定其他设备', reply: '亲，这张卡已经绑定在另一台设备上了（一人一卡）。如果您是换了手机或重装了指令，联系我帮您解绑，解绑后就能在新设备上重新激活，到期时间不变～' };
  if (/无可用媒体|no media|verify/i.test(low)) return { cause: '帖子无可保存媒体或平台返回异常', reply: '亲，这条帖子暂时没取到可以保存的内容。麻烦您确认一下原帖还在不在（有没有被作者删除或设为私密），如果原帖正常，把链接发我，我帮您看一下～' };
  return { cause: '未知错误（见原始信息）', reply: '亲，不好意思，保存的时候出了点问题。麻烦您把这条帖子的链接发我，我帮您检查一下，尽快给您答复～' };
}

// 后台统计：总量 + 每位买家 + 合并失败流（服务器解析失败 parseFailures + 指令端上报 + 解析接口的早期拒绝）
function computeStats() {
  normalizeData();
  const evs = data.usageEvents;
  const now = Date.now();
  const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  const todayStart = Date.parse(dayStr + 'T00:00:00+08:00');
  const noteOf = {};
  for (const c of data.cards) noteOf[c.key] = c.note || '';
  const platName = {};
  for (const p of PLATFORMS) platName[p.id] = p.name;
  const resolveCard = f => {
    if (f.cardFull && noteOf[f.cardFull] !== undefined) return f.cardFull;
    if (f.card && noteOf[f.card] !== undefined) return f.card;
    if (f.card) { const hit = data.cards.find(c => c.key.endsWith(String(f.card))); if (hit) return hit.key; }
    return f.cardFull || f.card || '';
  };
  // 合并失败流：parseFailures（含指令端上报 source:'client'）+ usageEvents 里没进 parseFailures 的解析失败
  const fails = [];
  for (const f of data.parseFailures) {
    const card = resolveCard(f);
    const a = analyzeFailure(f.error);
    const cardFull = f.cardFull || (card && String(card).length > String(f.card || '').length ? card : '');
    fails.push({ at: f.at || '', card, cardFull, note: noteOf[card] || '', deviceId: f.deviceId || '', platform: f.platform || '', platformName: platName[f.platform] || f.platform || '', step: f.step || (f.source === 'client' ? '买家上报' : '服务器解析'), error: f.error || '', cause: a.cause, reply: a.reply, source: f.source || 'server' });
  }
  for (const e of evs) {
    if (e.kind !== 'parse' || e.ok || e.logged) continue;
    const a = analyzeFailure(e.error);
    fails.push({ at: e.at, card: e.card || '', cardFull: e.card || '', note: noteOf[e.card] || '', deviceId: e.deviceId || '', platform: e.platform || '', platformName: platName[e.platform] || e.platform || '', step: '解析', error: e.error || '', cause: a.cause, reply: a.reply, source: 'server' });
  }
  fails.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  // 事件口径的量（今日/成功率/平均耗时只按事件算——历史基线没有这些维度，见统计区注脚）
  const evUsers = new Set(), devices = new Set(), todayUsers = new Set(), active24hUsers = new Set();
  let evRuns = 0, checks = 0, todayRuns = 0, okParses = 0, msSum = 0, msCnt = 0;
  for (const e of evs) {
    const t = Date.parse(e.at) || 0;
    if (e.card) {
      evUsers.add(e.card);
      if (t >= todayStart) todayUsers.add(e.card);
      if (t >= now - 86400000) active24hUsers.add(e.card);
    }
    if (e.deviceId) devices.add(e.deviceId);
    if (e.kind === 'check') checks++;
    if (e.kind === 'parse') {
      evRuns++;
      if (t >= todayStart) todayRuns++;
      if (e.ok) { okParses++; if (typeof e.ms === 'number') { msSum += e.ms; msCnt++; } }
    }
  }
  // 每位买家
  const per = {};
  for (const e of evs) {
    if (!e.card) continue;
    const p = per[e.card] || (per[e.card] = { card: e.card, note: noteOf[e.card] || '', deviceId: '', ip: '', model: '', runs: 0, saves: 0, failures: 0, lastAt: '', _pc: {} });
    if (e.kind === 'parse') { p.runs++; if (e.ok) { p.saves++; if (e.platform) p._pc[e.platform] = (p._pc[e.platform] || 0) + 1; } }
    if (e.deviceId) p.deviceId = e.deviceId;
    if (e.ip) p.ip = e.ip;
    if (e.model) p.model = e.model;
    if (String(e.at) > String(p.lastAt)) p.lastAt = e.at;
  }
  for (const f of fails) { if (f.card && per[f.card]) per[f.card].failures++; else if (f.card) { per[f.card] = { card: f.card, note: f.note || '', deviceId: f.deviceId || '', ip: '', model: '', runs: 0, failures: 1, lastAt: f.at }; } }
  // 基线合并（数据校准）：卡密库的 useCount 是统计功能上线前就累计的历史次数（解析成功时 +1），
  // 并入每位买家，让后台「总解析人次」和卡密列表的「次数」对得上：runs = max(历史计数, 事件解析数)。
  // 保存成功/失败/保存平台没有历史数据，仍只按事件算；已激活但还没有事件的卡也要进明细表。
  const activatedKeys = new Set();
  for (const c of data.cards) {
    if (c.activatedAt) activatedKeys.add(c.key);
    const base = c.useCount || 0;
    if (!c.activatedAt && !base) continue;
    let p = per[c.key];
    if (!p) { p = per[c.key] = { card: c.key, note: c.note || '', deviceId: c.deviceId || '', ip: c.lastIp || '', model: c.lastModel || '', runs: 0, saves: 0, failures: 0, lastAt: c.lastUsedAt || c.activatedAt || '', _pc: {} }; }
    if (c.shareSuspect) p.shareSuspect = true;
    if (!p.note && c.note) p.note = c.note;
    if (!p.deviceId && c.deviceId) p.deviceId = c.deviceId;
    if (!p.ip && c.lastIp) p.ip = c.lastIp;
    if (!p.model && c.lastModel) p.model = c.lastModel;
    if (base > p.runs) p.runs = base;
    if (c.lastUsedAt && String(c.lastUsedAt) > String(p.lastAt || '')) p.lastAt = c.lastUsedAt;
    if (p.deviceId) devices.add(p.deviceId);
  }
  // 保存平台聚合：platforms = [{platform, name, count}] 按成功次数降序；saves = 该买家解析成功（保存）总次数
  for (const p of Object.values(per)) {
    const pc = p._pc || {};
    p.platforms = Object.keys(pc).map(id => ({ platform: id, name: platName[id] || id, count: pc[id] })).sort((a, b) => b.count - a.count);
    if (typeof p.saves !== 'number') p.saves = 0;
    delete p._pc;
  }
  const perBuyer = Object.values(per).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
  return {
    ok: true,
    totals: {
      // users/runs 已合并卡密库基线（已激活的卡计入用户数；总人次 = 各买家 max(历史计数, 事件数) 之和）；其余为事件口径
      users: new Set([...evUsers, ...activatedKeys]).size, devices: devices.size, runs: perBuyer.reduce((s, p) => s + (p.runs || 0), 0), checks,
      todayRuns, todayUsers: todayUsers.size, active24hUsers: active24hUsers.size,
      avgParseMs: msCnt ? Math.round(msSum / msCnt) : 0,
      parseSuccessRate: evRuns ? Math.round(okParses / evRuns * 1000) / 10 : 0,
    },
    perBuyer,
    failures: fails.slice(0, 100),
  };
}


// ---------- 经营看板（Phase 3）：账本（Redis 日聚合）+ 使用统计 + 卡/单/申请拼成一口数据 ----------
// 口径：今日使用人数/人次走既有 usageEvents 统计（computeStats）；成本/成功率/耗时/缓存走解析账本；
// 营收为估算 = 今日新激活 × 档位售价（售价取购买设置 buyConfig，缺省回落 cn 19 / global 25 / all 39）。
const TIER_PRICE_FALLBACK = { cn: 19, global: 25, all: 39 };
function tierPriceOf(t) {
  const k = normTier(t);
  const bc = (data && data.buyConfig) || {};
  const v = k === 'cn' ? bc.priceCn : k === 'global' ? bc.priceGlobal : bc.priceAll;
  return (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : TIER_PRICE_FALLBACK[k];
}
function shDayOfTs(ts) { return Number.isFinite(ts) ? ledgerDayStr(ts) : ''; }
function dayPlus(dayStr, n) { const base = Date.parse(dayStr + 'T00:00:00+08:00'); return Number.isFinite(base) ? ledgerDayStr(base + n * 86400000) : dayStr; }
// 读某天的账本日聚合：今天优先内存（最新），其余读 Redis；读不到返回 null（看板按 0 处理）
async function ledgerReadDay(day) {
  if (ledgerMem.loaded && ledgerMem.day === day && ledgerMem.agg) return ledgerMem.agg;
  if (USE_REDIS && redisReady) {
    try { const raw = await redisCmd(['GET', 'mediasaver:ledger:day:' + day]); if (raw) { const p = JSON.parse(raw); if (p && typeof p.parses === 'number') return p; } } catch {}
  }
  return ledgerBackfillMem.get(day) || null; // 无 Redis 时补录日只在内存里（与账本本身的内存兜底同级）
}
// 某天「每次未命中缓存解析的平均付费成本」——缓存省钱估算用的单价
function aggAvgPaid(a) {
  if (!a) return 0;
  const denom = (a.parses || 0) - (a.cacheHits || 0);
  const parseCost = Math.max(0, (a.totalCost || 0) - (a.commentCost || 0));
  return denom > 0 ? parseCost / denom : 0;
}
// TikHub 余额：官方 get_user_info（user_data.balance，美元）；服务器侧缓存 15 分钟，失败回 null 不阻塞看板
let tikhubBalCache = { at: 0, val: undefined };
async function tikhubBalance() {
  if (!TIKHUB_KEY) return null;
  if (tikhubBalCache.val !== undefined && Date.now() - tikhubBalCache.at < 15 * 60 * 1000) return tikhubBalCache.val;
  let val = null;
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(TIKHUB_BASE + '/api/v1/tikhub/user/get_user_info', { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY }, signal: ctl.signal });
      const d = await r.json().catch(() => null);
      const ud = (d && (d.user_data || (d.data && d.data.user_data))) || null;
      if (ud && typeof ud.balance === 'number') {
        const fq = [ud.free_credit, ud.free_quota, ud.credit].find(x => typeof x === 'number');
        val = { usd: ud.balance, rmb: rmb4(ud.balance * USD_CNY), freeQuota: typeof fq === 'number' ? fq : null };
      }
    } finally { clearTimeout(to); }
  } catch {}
  tikhubBalCache = { at: Date.now(), val };
  return val;
}
// 解析缓存条数：Redis SCAN 数 parsecache 键（轮数有界）；无 Redis 时用内存 Map 大小兜底
async function parseCacheEntryCount() {
  if (USE_REDIS && redisReady) {
    try {
      let cursor = '0', n = 0, rounds = 0;
      do {
        const r = await redisCmd(['SCAN', cursor, 'MATCH', 'mediasaver:parsecache:v8:*', 'COUNT', '500']);
        if (!Array.isArray(r)) break;
        cursor = String(r[0]); n += Array.isArray(r[1]) ? r[1].length : 0; rounds++;
      } while (cursor !== '0' && rounds < 40);
      return n;
    } catch {}
  }
  return parseCacheMem.size;
}
let cardCostTopCache = { at: 0, val: null };
async function computeDashboard() {
  normalizeData();
  const now = Date.now();
  const today = ledgerDayStr(now);
  const todayStart = Date.parse(today + 'T00:00:00+08:00');
  await ledgerLoadIfNeeded(today);
  // 一次读齐近 35 天账本（趋势 / 成本榜 / 累计都从这一批算，避免重复读 Redis）
  const dayStrs = []; for (let i = 0; i < 35; i++) dayStrs.push(dayPlus(today, -i));
  const aggs = {};
  for (const ds of dayStrs) aggs[ds] = await ledgerReadDay(ds);
  const aggOf = ds => aggs[ds] || null;
  const tAgg = aggOf(today) || ledgerNewAgg(today);
  const stats = computeStats();
  // 今日卡面动态：新激活（activatedAt 今天）/ 发卡（今日生成卡 + 今日取卡发卡 − 重叠）
  let activations = 0, revenue = 0, cardsCreated = 0, claimCardsCreated = 0;
  const expiringSoon = [];
  for (const c of data.cards) {
    if (c.activatedAt && shDayOfTs(Date.parse(c.activatedAt)) === today) { activations++; revenue += tierPriceOf(c.tier); }
    if (c.createdAt && shDayOfTs(Date.parse(c.createdAt)) === today) { cardsCreated++; if (String(c.note || '').startsWith('小红书订单 ')) claimCardsCreated++; }
    if (c.activatedAt && c.status !== 'revoked' && c.expiresAt) {
      const dl = daysLeftOf(c);
      if (dl !== null && dl <= 7) expiringSoon.push({ key: c.key, note: c.note || '', tier: normTier(c.tier), expiresAt: c.expiresAt, daysLeft: dl });
    }
  }
  expiringSoon.sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)));
  let claimsIssued = 0;
  for (const cl of data.claims) if (cl.status === 'issued' && cl.decidedAt && shDayOfTs(Date.parse(cl.decidedAt)) === today) claimsIssued++;
  // 发卡数 = 今日生成的卡 + 今日取卡发卡 − 取卡卡已含在「今日生成」里的重叠（一张卡只算一次）
  const issuedCards = cardsCreated + claimsIssued - Math.min(claimCardsCreated, claimsIssued);
  const parses = tAgg.parses || 0;
  const cost = rmb4(tAgg.totalCost || 0);
  // 缓存省钱估算：命中 × 单价；单价优先今日均价，今日无付费解析时用近 7 天均价（均为估算）
  const avgPaidOf = list => { let c = 0, n = 0; for (const a of list) { if (!a || a.backfilled) continue; c += Math.max(0, (a.totalCost || 0) - (a.commentCost || 0)); n += Math.max(0, (a.parses || 0) - (a.cacheHits || 0)); } return n > 0 ? c / n : 0; }; // 补录日成本未知，省钱估算的单价不能拿它算
  const last7Aggs = dayStrs.slice(0, 7).map(aggOf);
  const todayAvgPaid = aggAvgPaid(tAgg);
  const savedToday = rmb4((tAgg.cacheHits || 0) * (todayAvgPaid > 0 ? todayAvgPaid : avgPaidOf(last7Aggs)));
  const allAvg = avgPaidOf(dayStrs.map(aggOf));
  let cumSaved = 0;
  for (const ds of dayStrs) { const a = aggOf(ds); if (!a || a.backfilled || !a.cacheHits) continue; const p = aggAvgPaid(a); cumSaved += a.cacheHits * (p > 0 ? p : allAvg); }
  const trendOf = ds => { const a = aggOf(ds); return { day: ds, parses: a ? a.parses || 0 : 0, ok: a ? a.successes || 0 : 0, fail: a ? a.failures || 0 : 0, comments: a ? a.comments || 0 : 0, commentCost: a ? rmb4(a.commentCost || 0) : 0, cost: a ? rmb4(a.totalCost || 0) : 0, cacheHits: a ? a.cacheHits || 0 : 0, backfilled: !!(a && a.backfilled) }; };
  const trend7 = dayStrs.slice(0, 7).map(trendOf).reverse();
  const trend30 = dayStrs.slice(0, 30).map(trendOf).reverse();
  // 买家成本榜：近 35 天 per-card 累计，结果缓存 60 秒
  let cardCostTop;
  if (cardCostTopCache.val && now - cardCostTopCache.at < 60000) cardCostTop = cardCostTopCache.val;
  else {
    const acc = {};
    for (const ds of dayStrs) { const a = aggOf(ds); if (!a || a.backfilled || !a.cards) continue; for (const k of Object.keys(a.cards)) { const e = acc[k] || (acc[k] = { card: k, n: 0, cost: 0 }); e.n += a.cards[k].n || 0; e.cost = rmb4(e.cost + (a.cards[k].cost || 0)); } } // 补录日的 per-card 成本未知（记的是 0），不能进成本榜充数
    const noteOf = {}; for (const c of data.cards) noteOf[c.key] = c.note || '';
    cardCostTop = Object.values(acc).sort((x, y) => y.cost - x.cost).slice(0, 10).map(e => ({ card: e.card, note: noteOf[e.card] || '', n: e.n, cost: e.cost }));
    cardCostTopCache = { at: now, val: cardCostTop };
  }
  // 余额与续航：续航天数 = TikHub 余额（¥）÷ 近 7 天 TikHub 日均成本；<3 天亮红灯
  const bal = await tikhubBalance();
  let tikCost7 = 0, tikDays7 = 0; for (const a of last7Aggs) { if (a && a.backfilled) continue; tikDays7++; if (a && a.channels && a.channels.tikhub) tikCost7 += a.channels.tikhub.cost || 0; }
  const avgDailyTik = tikDays7 ? tikCost7 / tikDays7 : 0; // 补录日成本未知：既不计成本、也不占日均分母（无账本的日子仍按 0 成本计入）
  const runwayDays = bal && avgDailyTik > 0 ? Math.round(bal.rmb / avgDailyTik * 10) / 10 : null;
  let cumCost35 = 0; for (const ds of dayStrs) { const a = aggOf(ds); if (a) cumCost35 += a.totalCost || 0; }
  const saverExp = (data.appConfig && data.appConfig.saverPlanExpiry) || '';
  const saver = saverExp ? { expiry: saverExp, daysLeft: Math.round((Date.parse(saverExp + 'T00:00:00+08:00') - todayStart) / 86400000) } : null;
  const urls = (tAgg && tAgg.urls && typeof tAgg.urls === 'object') ? tAgg.urls : {};
  const hotToday = Object.keys(urls).map(u => ({ url: u, count: urls[u] || 0 })).sort((a, b) => b.count - a.count).slice(0, 10);
  const failuresToday = (stats.failures || []).filter(f => (Date.parse(f.at) || 0) >= todayStart).slice(0, 50);
  return {
    ok: true, day: today, generatedAt: new Date(now).toISOString(),
    today: {
      users: stats.totals.todayUsers, runs: stats.totals.todayRuns,
      activations, issuedCards, cardsCreated, claimsIssued,
      revenue: rmb4(revenue), cost, profit: rmb4(revenue - cost),
      parses, successes: tAgg.successes || 0, failures: tAgg.failures || 0,
      successRate: parses ? Math.round((tAgg.successes || 0) / parses * 1000) / 10 : null,
      avgMs: parses ? Math.round((tAgg.totalMs || 0) / parses) : 0,
      cacheHits: tAgg.cacheHits || 0,
      cacheHitRate: parses ? Math.round((tAgg.cacheHits || 0) / parses * 1000) / 10 : 0,
      cacheSavedEst: savedToday,
      comments: tAgg.comments || 0,
      commentSuccesses: tAgg.commentSuccesses || 0,
      commentFailures: tAgg.commentFailures || 0,
      commentCacheHits: tAgg.commentCacheHits || 0,
      commentCost: rmb4(tAgg.commentCost || 0),
      capDailyHits: tAgg.capDailyHits || 0,
      capBudgetBlocks: tAgg.capBudgetBlocks || 0,
    },
    balances: {
      tikhub: bal,
      tikhubCallsToday: (tAgg.channels && tAgg.channels.tikhub) ? tAgg.channels.tikhub.calls || 0 : 0,
      tikhubCostToday: (tAgg.channels && tAgg.channels.tikhub) ? rmb4(tAgg.channels.tikhub.cost || 0) : 0,
      avgDailyTikhubCost7: rmb4(avgDailyTik),
      runwayDays, lowBalance: runwayDays !== null && runwayDays < 3,
      cumCost35: rmb4(cumCost35),
      saver,
    },
    cache: { entries: await parseCacheEntryCount(), cumSavedEst: rmb4(cumSaved) },
    trend7, trend30, cardCostTop, expiringSoon: expiringSoon.slice(0, 50), hotToday, failuresToday,
    pending: {
      ordersPaid: data.orders.filter(o => o.status === 'paid').length,
      claimsPending: data.claims.filter(c => c.status === 'pending').length,
    },
  };
}

// 设备码轮换校验（防「卡密+许可文件」固定组合转卖）：
// - 出示当前设备码 → 通过（devMatch='current'），顺手记下本次 IP 作为正牌设备基准（lastCurrentIp）；
// - 出示上一代设备码 → 宽限通过（devMatch='prev'）：同 IP（或还没基准 IP）时回 healDeviceId，
//   check 接口会把它作为 newDeviceId 下发，让回写失败的正牌文件自愈；
//   若旧码来自与基准不同的 IP，判为疑似分享：本次放行，但立即作废旧码并打标 shareSuspect，副本从此进不来；
// - 其他设备码 → 沿用原拒绝文案。不带设备码时不查绑定（内部诊断口径不变）。
function validateCard(body, ip) {
  const card = findCard(body.card);
  if (!card) return { error: '卡密不存在，请检查后重试', code: 404 };
  if (card.status === 'revoked') return { error: '该卡密已被作废，请联系卖家', code: 403 };
  const out = { card };
  if (card.activatedAt && !card.deviceId) {
    // ytfix52：客服解绑后、重新激活前，任何设备都不能直接使用，必须先走激活绑定
    return { error: '卡密尚未激活，请先激活', code: 403 };
  }
  if (card.activatedAt && card.deviceId && !body.deviceId) {
    // ytfix52：一卡一设备——已绑定卡不带设备号一律拒绝（旧版不带不查的口径退役）
    return { error: '这张卡已绑定其他设备，换设备请联系客服', code: 403 };
  }
  if (card.activatedAt && card.deviceId && body.deviceId) {
    if (body.deviceId === card.deviceId) {
      out.devMatch = 'current';
      if (ip) card.lastCurrentIp = ip;
    } else if (card.prevDeviceId && body.deviceId === card.prevDeviceId) {
      out.devMatch = 'prev';
      if (ip && card.lastCurrentIp && ip !== card.lastCurrentIp) {
        card.prevDeviceId = null;
        card.shareSuspect = true;
        out.devPrevRetired = true;
      } else {
        out.healDeviceId = card.deviceId;
      }
    } else {
      return { error: '这张卡已绑定其他设备，换设备请联系客服', code: 403 };
    }
  }
  if (card.expiresAt && Date.now() > new Date(card.expiresAt).getTime())
    return { error: '年卡已到期，请联系卖家续费', code: 403, expiresAt: card.expiresAt, daysLeft: 0 };
  return out;
}

// ytfix52 App 门禁验签（同小红书版 v4.10.10）：后台 appGate 开启且 env APP_GATE_SECRET 已设时强制；
// appSig = "<unix秒>.<HMAC-SHA256 hex>"，签名原文 card|deviceId|url|ts，10 分钟有效。
// 默认关：App 上架、指令插入校验动作后再开启。密钥未设时不强制（与小红书版一致，避免误开全线拒绝）。
function appGateOk(body) {
  if (!data.appConfig || !data.appConfig.appGate || !process.env.APP_GATE_SECRET) return true;
  const parts = String(body.appSig || '').split('.');
  const ts = parseInt(parts[0], 10);
  if (!ts || !parts[1] || Math.abs(Date.now() / 1000 - ts) >= 600) return false;
  const expect = crypto.createHmac('sha256', process.env.APP_GATE_SECRET)
    .update(`${body.card}|${body.deviceId}|${String(body.url || '')}|${ts}`).digest('hex');
  return expect.length === parts[1].length && crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(parts[1]));
}


// ===== ytfix139 防改署名:菜单/排版/文件名/通知文案服务器下发 =====
// 指令只收结果:菜单项、备忘录正文、文件名、通知文字都由服务器拼好,指令里不留可改的署名/排版文本。
// 纯附加字段,旧指令不读 ui/fileName/memoText/copyText 完全无感;已验收解析/下载线路不动。
const LU_SIG = '@Yelan516_';
const LU_UI = {
  v: 1,
  menuTitle: 'LU保存助手为你：',
  menuItems: ['📥 一键全存','📁 存到文件','🖼️ 保存图片','🎬 保存视频','🌅 保存封面','🎵 提取音频','📄 复制文案','📝 备份到备忘录','🎞️ 视频预览拼图 · 分镜网格','💬 热门评论','✨ 实况照片','🛠️ 反馈'],
  menuItemsText: '📥 一键全存\n📁 存到文件\n🖼️ 保存图片\n🎬 保存视频\n🌅 保存封面\n🎵 提取音频\n📄 复制文案\n📝 备份到备忘录\n🎞️ 视频预览拼图 · 分镜网格\n💬 热门评论\n✨ 实况照片\n🛠️ 反馈',
  sig: LU_SIG,
  notify: {
    title: 'LU保存助手',
    downloading: '下载中…',
    saved: '已保存 ✅',
    savedCount: '✅ 成功 {ok} 个',
    failedCount: '⚠️ 成功 {ok} 个，失败 {fail} 个，请稍后重试',
    noContent: '这条帖子里没有这类内容，换个模式试试',
    copied: '文案已复制到剪贴板 ✅',
    memoSaved: '已备份到备忘录 ✅',
    commentsSaved: '热门评论已存到备忘录 ✅',
    noLink: '🔗 请先复制帖子链接再运行',
  },
};
function luStamp(d) {
  const t = new Date((d || new Date()).getTime() + 8 * 3600 * 1000); // Asia/Shanghai
  const p2 = n => String(n).padStart(2, '0');
  return '' + t.getUTCFullYear() + p2(t.getUTCMonth() + 1) + p2(t.getUTCDate()) + '-' + p2(t.getUTCHours()) + p2(t.getUTCMinutes()) + p2(t.getUTCSeconds());
}
function luFileName(text, platId) {
  let cn = (text && text.platformCn) || ((PLATFORMS.find(x => x.id === platId) || {}).name || '') || '帖子'; cn = cn.replace(/（[^）]*）/g, '').trim(); if (cn === 'Bilibili') cn = 'B站';
  let title = String((text && (text.title || String(text.body || '').split(/\r?\n/)[0] || text.author)) || '').replace(/[\/\\:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  title = Array.from(title).slice(0, 40).join('').trim();
  return 'LU' + cn + (title ? '-' + title : '') + LU_SIG + '-' + luStamp();
}
function luMemoText(text, url) {
  if (!text || (!text.title && !text.body && !text.author)) return ''; // ytfix145 全空不下发空备忘录
  const cn = text.platformCn || '';
  const lines = ['【' + cn + '】' + (text.title || '')];
  if (text.author) lines.push('作者：' + text.author);
  if (text.body) lines.push('', text.body);
  lines.push('', '原文链接：' + (text.url || url || ''), '', '#' + cn + ' #LU保存助手', '— LU保存助手 ' + LU_SIG);
  return lines.join('\n');
}
function luCopyText(text) {
  if (!text) return '';
  return [text.title, text.body].filter(Boolean).join('\n\n');
}
function luCommentsMemo(r) {
  const post = (r && r.post) || {};
  const list = (r && Array.isArray(r.comments)) ? r.comments : [];
  const lines = ['💬 热门评论' + (post.title ? ' · ' + post.title : ''), '作者：' + (post.author || '') + ' · 共' + list.length + '条', ''];
  list.forEach((c, i) => {
    const likes = (c && (c.likes != null ? c.likes : c.likeCount)) || 0;
    lines.push((i + 1) + '. ' + ((c && c.author) || '') + (likes ? ' ❤️' + likes : ''));
    if (c && c.text) lines.push(String(c.text));
    lines.push('');
  });
  if (post.url) lines.push('原文链接：' + post.url);
  lines.push('— LU保存助手 ' + LU_SIG);
  return lines.join('\n');
}

// ===== ytfix54 服务器签名更新链接（取消更新口令）=====
// check/comments 对有效已激活卡下发 updateUrl = 本站 /update?t=<payload>.<sig>，30 分钟有效；
// payload = base64url(JSON {c:卡号, d:设备号, v:latestVer, exp:unix秒})，
// sig = HMAC-SHA256(secret, 'update:'+payload) 的 base64url。/update 验签+查卡+对设备全过才展示
// 后台 appConfig.updateUrl（新版 iCloud 链接）；其余一律通用过期页，不露安装链接、不露失败原因。
function updateTokenSecret() {
  if (process.env.UPDATE_TOKEN_SECRET) return process.env.UPDATE_TOKEN_SECRET;
  normalizeData();
  return data.updateTokenSecret;
}
function requestOrigin(req) {
  const protoRaw = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim().toLowerCase();
  const proto = (protoRaw === 'https' || protoRaw === 'http') ? protoRaw : ((req.socket && req.socket.encrypted) ? 'https' : 'http');
  const host = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim();
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) return '';
  return proto + '://' + host;
}
function mintUpdateUrl(req, card, deviceId) {
  const payload = Buffer.from(JSON.stringify({
    c: card.key,
    d: String(deviceId || card.deviceId || ''),
    v: (data.appConfig && data.appConfig.latestVer) || 0,
    exp: Math.floor(Date.now() / 1000) + 1800,
  }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', updateTokenSecret()).update('update:' + payload).digest('base64url');
  return requestOrigin(req) + '/update?t=' + payload + '.' + sig;
}
function verifyUpdateToken(t) {
  try {
    const parts = String(t || '').split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expect = crypto.createHmac('sha256', updateTokenSecret()).update('update:' + parts[0]).digest('base64url');
    const got = Buffer.from(parts[1], 'utf8');
    const want = Buffer.from(expect, 'utf8');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p || typeof p.c !== 'string' || typeof p.d !== 'string' || !p.d) return null;
    if (typeof p.exp !== 'number' || !(p.exp > Date.now() / 1000)) return null;
    const card = findCard(p.c);
    if (!card || card.status === 'revoked' || !card.activatedAt) return null;
    if (card.expiresAt && Date.now() > new Date(card.expiresAt).getTime()) return null;
    if (p.d !== card.deviceId && p.d !== card.prevDeviceId) return null;
    return { card, ver: typeof p.v === 'number' ? p.v : 0 };
  } catch { return null; }
}

// ===== 付费解析通道（SaverAPI）：海外平台优先走它，失败自动回落到下面的免费解析 =====
const SAVER_KEY = process.env.SAVERAPI_KEY || '';
const SAVER_BASE = process.env.SAVERAPI_BASE || 'https://saverapi.net';
const SAVER_HOSTS = /(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|(^|[\/.])x\.com|threads\.net|threads\.com|pinterest\.|pin\.it|vimeo\.com|twitch\.tv|snapchat\.com|likee\.video)/i; // ytfix42: x.com 加边界，pipix.com 不再误入 Saver

const isVideoUrl = u => /\.(mp4|mov|m4v|webm|mkv)(\?|&|$)/i.test(u);
const isImageUrl = u => /\.(jpe?g|png|webp|gif|heic|avif)(\?|&|$)/i.test(u);

// ===== ytfix100 全平台封面最高档 =====
// 旧评分 noop=1e9 一票否决:594x792的noop小图能压过1080p档(抖音实测594x792)。
// 改按估算面积选:URL里tplv-Np/resize/shrink-aq/NxN是真实档位,cov宽高是原图尺寸只作noop/未知档估算。
function coverEstArea(u, w, h) {
  const x = String(u || '');
  const area = (Number(w) || 0) * (Number(h) || 0);
  const aspect = (Number(w) > 0 && Number(h) > 0) ? Math.max(Number(w), Number(h)) / Math.min(Number(w), Number(h)) : 16 / 9;
  let m = x.match(/resize[:/](\d+)[:x](\d+)/i) || x.match(/crop[^/]*?(\d+)x(\d+)/i) || x.match(/crop[a-z]*:(\d+):(\d+)/i) || x.match(/tplv-[^/]*:(\d{2,4}):(\d{2,4})/i);
  if (m) return (+m[1]) * (+m[2]);
  m = x.match(/tplv-[a-z0-9-]*?(\d{3,4})p/i) || x.match(/(?:shrink|adapt)-aq:(\d{3,4})/i) || x.match(/dy-(\d{3,4})p/i); // ytfix107 resize-walign-adapt-aq:540:q75 的540是宽,旧版不认估成360x640
  if (m) { const n = +m[1]; return n * n * aspect; }
  m = x.match(/[_/-](\d{3,4})x(\d{3,4})(?=[._/?&-]|$)/) || x.match(/[?&](?:w|width)=(\d{3,4})[^#]*[?&](?:h|height)=(\d{3,4})/i);
  if (m) return (+m[1]) * (+m[2]);
  m = x.match(/[_/-]s(\d{3,4})x(\d{3,4})/i);
  if (m) return (+m[1]) * (+m[2]);
  if (/noop|origin|original|large/i.test(x)) return area || 4e6;
  if (/shrink|resize|thumb|small|360p|480p/i.test(x)) return area ? Math.min(area, 360 * 640) : 360 * 640;
  return area || 1.2e6;
}
// ytfix103: big_thumbs/storyboard 是拖动进度条用的雪碧图(多帧拼成网格,抖音实测封面存成
// 5x5分镜网格),面积/字节都大,按面积评分必胜——封面候选一律排除,全平台共用此闸。
// tos-*-p-* 是抖音/TikTok 预览图桶(big_thumbs 的 uri 前缀),封面原图在 tos-*-i-* 桶。
const SPRITE_GRID_RE = /(sprite|storyboard|big[_-]?thumbs?|thumb[_-]?grid|grid[_-]?thumb|seek[_-]?thumb|scrub[_-]?thumb|tos-[a-z]{2}-p-\d+)/i;

function isSpriteGridUrl(u) { return typeof u === 'string' && SPRITE_GRID_RE.test(u); }
// ytfix134: 视频预览拼图(big_thumbs/storyboard雪碧图)单独role=preview下发,永不作封面。
// 递归找big_thumbs/storyboard键,按帧数*单帧面积选最大一张;无则null。
function previewSpriteFrom(root) {
  // ytfix136: ytfix134只扫aw.video且只认url_list,真机抖音1996帖拼图为空——
  // TikHub web载荷big_thumbs可能不在video下/条目形状不一。深扫整包+多形状。
  let best = null, bestScore = -1; const seen = new Set();
  const urlsOf = (e) => {
    const out = [];
    const push = (u) => { if (typeof u === 'string' && /^https?:\/\//i.test(u)) out.push(u); else if (u && typeof u === 'object') { push(u.url); push(u.uri); } };
    if (typeof e === 'string') push(e);
    else if (e && typeof e === 'object') {
      for (const k of ['url_list', 'urls', 'url', 'img_url', 'image_url', 'uri']) {
        const v = e[k]; if (Array.isArray(v)) v.forEach(push); else push(v);
      }
    }
    return out;
  };
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 10 || seen.has(o)) return;
    seen.add(o);
    if (Array.isArray(o)) { for (const e of o) walk(e, depth + 1); return; }
    for (const [k, v] of Object.entries(o)) {
      if (/^(big[_-]?thumbs?|storyboard([_-]?thumbs?)?|thumb[_-]?grid|grid[_-]?thumbs?|seek[_-]?thumbs?|scrub[_-]?thumbs?|sprite([_-]?thumbs?)?|thumb[_-]?sprite|preview[_-]?sprite)$/i.test(k)) {
        const entries = Array.isArray(v) ? v : [v];
        for (const e of entries) {
          const score = ((Number(e && (e.img_x_len || e.width)) || 0) * (Number(e && (e.img_y_len || e.height)) || 0) * (Number(e && e.img_num) || 1)) || 1;
          for (const u of urlsOf(e)) if (score >= bestScore) { bestScore = score; best = { url: u, type: 'image', role: 'preview', width: Number(e && (e.img_x_len || e.width)) || 0, height: Number(e && (e.img_y_len || e.height)) || 0 }; }
        }
      } else walk(v, depth + 1);
    }
  };
  walk(root, 0);
  return best;
}
// ytfix136: 雪碧图实证来源是分享页内嵌big_thumbs(ytfix102封面误存网格/ytfix103分享页
// 排除雪碧图),TikHub web载荷未必带。farmat=preview且载荷无拼图时免费抓分享页补取,
// 只认tos-*-p-*预览桶/big_thumbs字样地址,永不拿封面冒充。
let lastPreview = null;
function previewSpriteFromHtml(html) {
  // ytfix137: 136真机复测仍source=none(2026-12-17 21:20抖音preview=0),同轮封面
  // 分享页可达(area-gate)——136只扫明文URL,分享页内嵌JSON常为URL编码
  // (RENDER_DATA)或\u002F转义,big_thumbs在编码块内会被整段漏扫。
  // 先生成解码变体(转义还原+URL解码)再扫;仍只认预览桶/big_thumbs地址,
  // 永不拿封面冒充。diag供healthz一轮区分:页内无键/有键无URL/抓页失败。
  const raw = String(html || '');
  const variants = [raw];
  try { variants.push(raw.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/')); } catch {}
  try { variants.push(decodeURIComponent(raw)); } catch { try { variants.push(raw.replace(/%[0-9a-fA-F]{2}/g, m => { try { return decodeURIComponent(m); } catch { return m; } })); } catch {} }
  const unesc = u => { let v; try { v = JSON.parse('"' + u + '"'); } catch { v = u.replace(/\\u002F/gi, '/').replace(/\\\//g, '/'); } return v.replace(/&amp;/gi, '&').replace(/&#x26;/gi, '&'); };
  let best = null, bestScore = -1; const seenU = new Set();
  let hasKey = false, uriOnly = false;
  for (const text of variants) {
    if (/big[_-]?thumbs?|storyboard/i.test(text)) hasKey = true;
    if (/"uri"\s*:\s*"tos-[a-z]{2}-p-\d+/i.test(text)) uriOnly = true;
    for (const m of text.matchAll(/https?:\\?\/\\?\/[^"'\s<>\\]+?(?:douyinpic|byteimg|pstatp|tiktokcdn|snssdk)[^"'\s<>\\]*/gi)) {
      const u = unesc(m[0]);
      if (!/tos-[a-z]{2}-p-\d+|big[_-]?thumbs?|storyboard|sprite/i.test(u) || seenU.has(u)) continue;
      seenU.add(u);
      const score = coverEstArea(u) + u.length;
      if (score >= bestScore) { bestScore = score; best = { url: u, type: 'image', role: 'preview' }; }
    }
  }
  // ytfix138: 正规解析分享页内嵌JSON(RENDER_DATA/_ROUTER_DATA/__NEXT_DATA__),
  // big_thumbs结构化取url_list;ytfix137实证hasKey=1/cand=0/uriOnly=0,明文正则
  // 扫不到地址——要么big_thumbs为空/仅uri,要么地址不在正则图床名单。JSON解析
  // 能区分:btCount记条目数,0=页内确实没给拼图,只能走ffmpeg生成兜底。
  let btCount = 0, jsonParsed = 0;
  { // ytfix138 btCount诊断恒跑,即使明文正则已命中
    const blobs = [];
    for (const m of raw.matchAll(/<script[^>]+id=["'](?:RENDER_DATA|__NEXT_DATA__|_ROUTER_DATA)["'][^>]*>([\s\S]*?)<\/script>/gi)) blobs.push(m[1]);
    for (const m of raw.matchAll(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/g)) blobs.push(m[1]);
    for (const b of blobs) {
      let obj = null;
      for (const t of [b, (() => { try { return decodeURIComponent(b); } catch { return b; } })()]) {
        try { obj = JSON.parse(t); break; } catch {}
      }
      if (!obj) continue;
      jsonParsed++;
      const cnt = (o, d) => { if (!o || typeof o !== 'object' || d > 12) return; if (Array.isArray(o)) { o.forEach(e => cnt(e, d + 1)); return; } for (const [k, v] of Object.entries(o)) { if (/^big[_-]?thumbs?$/i.test(k) && Array.isArray(v)) btCount += v.length; else cnt(v, d + 1); } };
      cnt(obj, 0);
      const pv = previewSpriteFrom(obj);
      if (pv && !best) best = pv;
    }
  }
  previewSpriteFromHtml.diag = { htmlLen: raw.length, hasKey, uriOnly, candCount: seenU.size, btCount, jsonParsed };
  return best;
}
async function ensurePreviewItem(result, rawUrl, platId) {
  try {
    if (!result || !Array.isArray(result.media)) return result;
    const has = result.media.some(m => m && m.role === 'preview');
    if (has) { lastPreview = { at: new Date().toISOString(), platform: platId, count: result.media.filter(m => m && m.role === 'preview').length, source: 'payload' }; return result; }
    // ytfix143: 拼图推广全平台——字节系先抓分享页雪碧图,其余平台(IG等)
    // 直接走下方ffmpeg抽帧生成(旧版unsupported-platform,真机IG拼图为空)。
    const byteDance = /^(douyin|tiktok|xigua|toutiao)$/.test(String(platId || ''));
    let html = '', fetchStatus = 0;
    if (byteDance) {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
      try {
        const r = await fetch(rawUrl, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'zh-CN,zh;q=0.9' } });
        fetchStatus = r.status;
        if (r.ok) html = (await r.text()).slice(0, 1500000);
      } finally { clearTimeout(to); }
    }
    let pv = byteDance ? previewSpriteFromHtml(html) : null;
    const diag = previewSpriteFromHtml.diag || {};
    // ytfix138: 分享页/载荷都拿不到雪碧图(137实证hasKey=1/cand=0)时不再回空——
    // 选最小够用视频档,下发本站 /api/preview-grid/<id>.jpg,手机下载时服务器
    // ffmpeg抽帧拼5x5网格(懒生成+磁盘缓存,解析响应不等待)。只认直链视频,
    // 本站代理地址不入选(生成端要能直下原文件)。
    if (!pv) {
      const vids = [];
      for (const m of result.media) {
        if (!m || m.type !== 'video') continue;
        const cands = (Array.isArray(m.variants) && m.variants.length) ? m.variants : [m];
        for (const v of cands) {
          if (!v || typeof v.url !== 'string' || !/^https?:\/\//i.test(v.url)) continue;
          if (!v.url.includes('/api/')) { vids.push({ url: v.url, w: Number(v.width) || 0, h: Number(v.height) || 0 }); continue; }
          // ytfix143: IG视频下发前已被合流代理包装,解包短ID取源视频直链抽帧
          const idm = v.url.match(/\/api\/ig-proxy\/([a-f0-9]{32})/i);
          if (idm) { const pp = await igProxyResolveId(idm[1]); if (pp && pp.v) vids.push({ url: pp.v, w: Number(v.width) || 0, h: Number(v.height) || 0 }); }
        }
      }
      vids.sort((a, b) => ((a.w * a.h) || 9e12) - ((b.w * b.h) || 9e12));
      const pick = vids.find(v => Math.min(v.w, v.h) >= 360) || vids[0];
      if (pick && FFMPEG_BIN) pv = { url: SITE_BASE + '/api/preview-grid/' + imgProxyMintId('previewgrid:' + pick.url) + '.png', type: 'image', role: 'preview', generated: 1 };
    }
    if (pv && !result.media.find(m => m.url === pv.url)) result = { ...result, media: [...result.media, pv] };
    lastPreview = { at: new Date().toISOString(), platform: platId, count: result.media.filter(m => m && m.role === 'preview').length, source: pv ? (pv.generated ? 'ffmpeg-tile' : 'share-page') : 'none', fetchStatus, htmlLen: diag.htmlLen || 0, hasKey: !!diag.hasKey, uriOnly: !!diag.uriOnly, candCount: diag.candCount || 0, btCount: diag.btCount || 0, jsonParsed: diag.jsonParsed || 0 };
    traceRecord({ platform: platId, stage: 'preview', ok: !!pv, detail: 'preview=' + lastPreview.count + ' source=' + lastPreview.source + ' fetch=' + fetchStatus + ' htmlLen=' + lastPreview.htmlLen + ' hasKey=' + (lastPreview.hasKey ? 1 : 0) + ' uriOnly=' + (lastPreview.uriOnly ? 1 : 0) + ' cand=' + lastPreview.candCount + ' bt=' + lastPreview.btCount + ' json=' + lastPreview.jsonParsed });
  } catch (e) { lastPreview = { at: new Date().toISOString(), platform: platId, count: 0, source: 'error' }; }
  return result;
}
// ytfix138: 视频预览拼图生成端。平台雪碧图拿不到时,从视频本身抽25帧拼5x5网格。
// 内存封顶:生成并发=1(同id去重,异id排队),下载流式落/tmp上限150MB,ffmpeg
// threads=1、单格宽<=270,成品jpg磁盘缓存6h;源视频用完即删。失败回502并记
// trace/lastPreview,不回占位图冒充成功。
const previewGridInflight = new Map();
let previewGridChain = Promise.resolve();
function previewGridProbe(file) {
  return new Promise(resolve => {
    let err = ''; const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-i', file]);
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} resolve({ dur: 0, w: 0, h: 0 }); }, 15000);
    ff.stderr.on('data', d => { err += d.toString(); });
    ff.on('error', () => { clearTimeout(timer); resolve({ dur: 0, w: 0, h: 0 }); });
    ff.on('close', () => {
      clearTimeout(timer);
      const dm = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      const vm = err.match(/Video:[^,]*,\s*[^,]*,\s*(\d{2,5})x(\d{2,5})/);
      resolve({ dur: dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]) : 0, w: vm ? +vm[1] : 0, h: vm ? +vm[2] : 0 });
    });
  });
}
async function generatePreviewGridFile(videoUrl, id) {
  const src = '/tmp/lu-preview-' + id + '.mp4';
  const dst = '/tmp/lu-preview-' + id + '.png';
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const totalTo = setTimeout(() => ctl.abort(), 45000);
    let bytes = 0;
    try {
      const r = await fetch(videoUrl, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Referer': /cdninstagram|fbcdn/i.test(videoUrl) ? 'https://www.instagram.com/' : 'https://www.douyin.com/' } });
      if (!r.ok || !r.body) throw new Error('video HTTP ' + r.status);
      const ws = fs.createWriteStream(src);
      let stall = null;
      const arm = () => { clearTimeout(stall); stall = setTimeout(() => { try { ctl.abort(); } catch {} }, 12000); };
      try {
        arm();
        for await (const chunk of r.body) {
          arm();
          bytes += chunk.length;
          if (bytes > 150 * 1024 * 1024) throw new Error('video exceeds 150MB');
          if (!ws.write(chunk)) await new Promise(r2 => ws.once('drain', r2));
        }
        clearTimeout(stall);
        await new Promise((r2, rej) => ws.end(e => e ? rej(e) : r2()));
      } catch (e) { clearTimeout(stall); try { ws.destroy(); } catch {} throw e; }
    } finally { clearTimeout(totalTo); }
    if (bytes <= 512) throw new Error('video too small ' + bytes);
    const probe = await previewGridProbe(src);
    const dur = probe.dur > 0 ? probe.dur : 30;
    const cellW = probe.w && probe.h && probe.w > probe.h ? 320 : 270;
    const fps = (25 / Math.max(dur, 1)).toFixed(6);
    await new Promise((resolve, reject) => {
      const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-i', src,
        '-vf', 'fps=' + fps + ',scale=' + cellW + ':-2,tile=5x5:margin=4:padding=4',
        '-frames:v', '1', '-compression_level', '4', '-vcodec', 'png', dst]); // ytfix142 拼图PNG保像素
      const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} reject(new Error('tile timeout')); }, 60000);
      ff.on('error', e => { clearTimeout(timer); reject(e); });
      ff.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('tile exit ' + code)); });
    });
    const st = fs.statSync(dst);
    if (!st.size || st.size <= 512) throw new Error('tile output too small ' + st.size);
    lastPreview = { at: new Date().toISOString(), platform: 'preview-grid', count: 1, source: 'ffmpeg-tile-done', bytes: st.size, videoBytes: bytes, dur: Math.round(dur), ms: Date.now() - t0 };
    traceRecord({ platform: 'preview-grid', stage: 'preview-gen', ok: true, detail: 'bytes=' + st.size + ' videoBytes=' + bytes + ' dur=' + Math.round(dur) + ' ms=' + (Date.now() - t0) });
    return dst;
  } catch (e) {
    lastPreview = { at: new Date().toISOString(), platform: 'preview-grid', count: 0, source: 'ffmpeg-tile-fail', detail: String((e && e.message) || e).slice(0, 120), ms: Date.now() - t0 };
    traceRecord({ platform: 'preview-grid', stage: 'preview-gen', ok: false, detail: String((e && e.message) || e).slice(0, 160) });
    try { fs.unlinkSync(dst); } catch {}
    throw e;
  } finally { try { fs.unlinkSync(src); } catch {} }
}
async function handlePreviewGrid(req, res, rawId) {
  const id = String(rawId || '').toLowerCase().replace(/\.(jpg|png)$/, ''); // ytfix142 旧.jpg地址兼容,下发PNG
  if (!/^[a-f0-9]{32}$/.test(id)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('gone'); }
  const dst = '/tmp/lu-preview-' + id + '.png';
  const serve = () => {
    const st = fs.statSync(dst);
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': st.size, 'Cache-Control': 'public, max-age=3600', 'Content-Disposition': 'inline; filename="preview.png"' });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(dst).pipe(res);
  };
  try {
    const st = fs.statSync(dst);
    if (st.size > 512 && Date.now() - st.mtimeMs < 6 * 3600 * 1000) return serve();
  } catch {}
  if (!FFMPEG_BIN) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('no ffmpeg'); }
  const target = await imgProxyResolveId(id);
  if (!target || !target.startsWith('previewgrid:')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('gone'); }
  const videoUrl = target.slice('previewgrid:'.length);
  let job = previewGridInflight.get(id);
  if (!job) {
    job = previewGridChain.then(() => generatePreviewGridFile(videoUrl, id));
    previewGridChain = job.catch(() => {});
    previewGridInflight.set(id, job);
    job.then(() => previewGridInflight.delete(id), () => previewGridInflight.delete(id));
  }
  try { await job; return serve(); }
  catch { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('preview gen failed'); } try { res.destroy(); } catch {} }
}

function pickBestCover(cands) {
  // ytfix107: 有静态jpg/png候选时,webp/heic/avif/动态封面一律不入围——抖音横屏视频
  // (lQuCqC--w3U)封面只有签名webp档+同尺寸jpeg档,webp/动图存相册失败(成功0失败1),
  // 旧版仅降权,面积估算大时仍能胜出。无静态候选时行为与旧版一致。
  const valid = (cands || []).filter(c => c && typeof c.url === 'string' && /^https?:\/\//i.test(c.url));
  // ytfix114: 不再因有静态小图就排除 webp/heic/avif/动态大图——ytfix109 起封面一律走
  // 本站代理并转静态 jpeg,格式已在下发层保证;旧硬排除让 440x330 resize jpeg 压过
  // origin_cover 大档 webp(真机存下 440x330 裁切图)。格式只保留下方轻微降权作同档 tiebreak。
  let best = null, bestScore = -1;
  for (const c of valid) {
    if (!c || typeof c.url !== 'string' || !/^https?:\/\//i.test(c.url)) continue;
    if (/watermark|dmt-logo/i.test(c.url) || isSpriteGridUrl(c.url)) continue;
    let sc = coverEstArea(c.url, c.width, c.height);
    if (/noop|origin|original/i.test(c.url)) sc *= 1.15;
    if (/\.jpe?g(\?|&|$)/i.test(c.url)) sc *= 1.05;
    if (/\.(webp|heic|avif)(\?|&|$)/i.test(c.url)) sc *= 0.85; // ytfix114 代理转jpeg后只作同档tiebreak,旧0.45与dynamic/weight叠乘把720p大图压到440小图之下
    if (/dynamic|animated/i.test(c.url)) sc *= 0.85; // ytfix114 同上,调用方weight已表达动态封面降权,不再叠乘腰斩
    if (Number(c.weight) > 0) sc *= Number(c.weight);
    sc += Number(c.bonus) || 0;
    if (sc > bestScore) { bestScore = sc; best = c.url; }
  }
  return best;
}
function coverCandsFrom(node, bonus, weight) {
  const out = [];
  if (!node) return out;
  if (typeof node === 'string') { out.push({ url: node, bonus, weight }); return out; }
  if (Array.isArray(node)) { for (const e of node) out.push(...coverCandsFrom(e, bonus, weight)); return out; }
  if (typeof node === 'object') {
    if (node.img_x_len != null || node.img_y_len != null || node.img_num != null) return out; // ytfix103 雪碧图条目
    const w = Number(node.width || node.config_width || node.original_width) || 0, h = Number(node.height || node.config_height || node.original_height) || 0; // ytfix146 display_resources用config_*
    if (Array.isArray(node.url_list)) for (const e of node.url_list) {
      if (typeof e === 'string') out.push({ url: e, width: w, height: h, bonus, weight });
      else if (e && typeof e.url === 'string') out.push({ url: e.url, width: Number(e.width) || w, height: Number(e.height) || h, bonus, weight });
    }
    for (const k of ['url', 'src', 'img_url', 'image_url', 'cover_url']) if (typeof node[k] === 'string') out.push({ url: node[k], width: w, height: h, bonus, weight });
  }
  return out;
}
// 已知CDN尺寸档改写候选(全部探活验证后才替换,失败保留原封面;签名档字节系不改后缀)
function coverUpgradeCands(u) {
  const x = String(u || ''); const out = [];
  const add = v => { if (v && v !== x && !out.includes(v)) out.push(v); };
  if (/pbs\.twimg\.com\/media\//i.test(x)) add(x.replace(/([?&]name=)[^&]+/i, '$1orig') + (/[?&]name=/i.test(x) ? '' : (x.includes('?') ? '&' : '?') + 'name=orig'));
  if (/i\.pinimg\.com\/(236x|474x|564x|736x)\//i.test(x)) add(x.replace(/i\.pinimg\.com\/(236x|474x|564x|736x)\//i, 'i.pinimg.com/originals/'));
  if (/(fbcdn\.net|cdninstagram\.com)/i.test(x)) {
    add(x.replace(/stp=[^&]*/i, 'stp=dst-jpg_e35_s1440x1440'));
    add(x.replace(/stp=[^&]*/i, 'stp=dst-jpg_e35_s1080x1080'));
    add(x.replace(/_s\d+x\d+/gi, '').replace(/_p\d+x\d+/gi, '').replace(/stp=dst-jpg_[^&]*/i, 'stp=dst-jpg'));
    add(x.replace(/stp=[^&]*/i, 'stp=dst-jpg'));
    add(x.replace(/([?&])stp=[^&]*&?/i, '$1').replace(/[?&]$/, ''));
  }
  if (/i\.vimeocdn\.com/i.test(x)) { add(x.replace(/_d_\d+x\d+/i, '_d_1920x1080').replace(/_(\d{2,4})(?=\.(jpe?g|png|webp))/i, '_1920')); add(x.replace(/_d_\d+x\d+/i, '_d_1280x720').replace(/_(\d{2,4})(?=\.(jpe?g|png|webp))/i, '_1280')); }
  if (/static-cdn\.jtvnw\.net/i.test(x)) add(x.replace(/-\d+x\d+(?=\.(jpe?g|png|webp))/i, '-1920x1080'));
  if (/preview\.redd\.it/i.test(x)) add(x.replace(/preview\.redd\.it/i, 'i.redd.it').split('?')[0]);
  if (/picx\.zhimg\.com/i.test(x)) add(x.replace(/_(\d+w|b|hd|720w|1440w)(?=\.(jpe?g|png|webp))/i, '_r'));
  if (/(hdslb\.com|biliimg\.com)/i.test(x) && x.includes('@')) add(x.split('@')[0]);
  if (/i\.ytimg\.com\/vi\/[^/]+\/(hqdefault|mqdefault|sddefault|default)\.jpg/i.test(x)) { add(x.replace(/\/(hqdefault|mqdefault|sddefault|default)\.jpg/i, '/maxresdefault.jpg')); add(x.replace(/\/(hqdefault|mqdefault|sddefault|default)\.jpg/i, '/hq720.jpg')); }
  if (/(googleusercontent\.com|ggpht\.com)/i.test(x)) add(x.replace(/=[swh]\d+[^/?#]*$/i, '=s0'));
  if (/mmbiz\.qpic\.cn/i.test(x)) add(x.replace(/\/(\d+)(\?.*)?$/i, '/0$2'));
  if (/(douyinpic|byteimg|pstatp)/i.test(x) && !/x-signature=/i.test(x)) {
    // ytfix106: 抖音封面594x792多为cropcenter/resize小档;试大档与去处理后缀原图,探活不过自动保留原封面
    // ytfix107: 签名档(x-signature)改任何后缀必403(本链接实测全灭),不再生成注定失败的探活候选
    add(x.replace(/crop[a-z]*:(\d+):(\d+)/i, 'cropcenter:1080:1440'));
    add(x.replace(/resize:(\d+):(\d+)/i, 'resize:1080:1440'));
    add(x.replace(/\/(\d{2,4})x(\d{2,4})\//, '/1080x1440/'));
    add(x.replace(/~tplv-[^/?#]*/i, ''));
  }
  return out;
}
async function probeImageSize(u) {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 3000);
    let r;
    try { r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-0', Referer: /douyin|byteimg|pstatp/i.test(u) ? 'https://www.douyin.com/' : /tiktokcdn/i.test(u) ? 'https://www.tiktok.com/' : /hdslb|bilibili/i.test(u) ? 'https://www.bilibili.com/' : /sinaimg|weibo/i.test(u) ? 'https://weibo.com/' : 'https://www.google.com/' } }); }
    finally { clearTimeout(to); }
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    const cr = r.headers.get('content-range') || '';
    const total = Number((cr.match(/\/(\d+)$/) || [])[1]) || Number(r.headers.get('content-length')) || 0;
    try { if (r.body) await r.body.cancel(); } catch {}
    if ((r.ok || r.status === 206) && ct.startsWith('image/')) return total || 1;
  } catch {}
  return 0;
}
function imgDimsFromBuf(buf){
  try{
    if(buf.length>24 && buf[0]===0x89 && buf[1]===0x50) return {w:buf.readUInt32BE(16),h:buf.readUInt32BE(20)};
    if(buf.length>4 && buf[0]===0xff && buf[1]===0xd8){ let i=2; while(i+9<buf.length){ if(buf[i]!==0xff){i++;continue;} const mk=buf[i+1]; if(mk>=0xc0&&mk<=0xcf&&mk!==0xc4&&mk!==0xc8&&mk!==0xcc) return {h:buf.readUInt16BE(i+5),w:buf.readUInt16BE(i+7)}; const len=buf.readUInt16BE(i+2); if(len<2) break; i+=2+len; } }
    if(buf.length>30 && buf.toString('ascii',0,4)==='RIFF' && buf.toString('ascii',12,16)==='VP8X') return {w:1+(buf[24]|buf[25]<<8|buf[26]<<16),h:1+(buf[27]|buf[28]<<8|buf[29]<<16)};
  }catch{} return {w:0,h:0};
}
async function probeImageDims(u){
  try{
    const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),4000); let r;
    try{ r=await fetch(u,{signal:ctl.signal,redirect:'follow',headers:{'User-Agent':'Mozilla/5.0',Range:'bytes=0-262143',Referer:/cdninstagram|fbcdn/i.test(u)?'https://www.instagram.com/':'https://www.google.com/'}}); } finally{clearTimeout(to);}
    const ct=(r.headers.get('content-type')||'').toLowerCase();
    const cr=r.headers.get('content-range')||'';
    const total=Number((cr.match(/\/(\d+)$/)||[])[1])||Number(r.headers.get('content-length'))||0;
    const buf=Buffer.from(await r.arrayBuffer());
    if((r.ok||r.status===206)&&ct.startsWith('image/')){ const d=imgDimsFromBuf(buf); return {bytes:total||buf.length,w:d.w,h:d.h}; }
  }catch{} return {bytes:0,w:0,h:0};
}
const coverUpgradeMemo = new Map();
async function upgradeCoverInResult(result) {
  try {
    if (!result || !Array.isArray(result.media)) return result;
    result.media = result.media.filter(x => !(x && x.role === 'cover' && isSpriteGridUrl(x.url))); // ytfix103 旧缓存里的雪碧图封面直接剔除
    // ytfix146: IG正文图升档——选中档URL带_s/_p尺寸token且宽<1440时,试
    // coverUpgradeCands的去尺寸档候选,探活字节更大才替换(签名失效403自动保留
    // 原档)。每图至多2次Range探活,结果memo;只动cdninstagram/fbcdn图。
    for (let i = 0; i < result.media.length; i++) {
      const m = result.media[i];
      if (!m || m.type !== 'image' || typeof m.url !== 'string' || !/(cdninstagram\.com|fbcdn\.net)/i.test(m.url)) continue;
      // ytfix147: 不再要求尺寸token——实测990档URL可无token,旧门控使升档永不触发
      if (coverUpgradeMemo.has(m.url)) { const v = coverUpgradeMemo.get(m.url); if (v && v !== m.url) result.media[i] = { ...m, url: v }; continue; }
      const cands = coverUpgradeCands(m.url);
      if (!cands.length) continue;
      const cur = await probeImageDims(m.url);
      let swapped = '', swapDims = null;
      for (const cand of cands) {
        const cd = await probeImageDims(cand);
        if (cd.w && cur.w && cd.w * cd.h > cur.w * cur.h) { swapped = cand; swapDims = cd; break; }
        if (!cd.w && cd.bytes > 1 && cur.bytes > 1 && cd.bytes > cur.bytes * 1.3) { swapped = cand; swapDims = cd; break; }
      }
      try { traceRecord({ platform: 'instagram', stage: 'ig-image-upgrade', ok: !!swapped, w: (swapDims && swapDims.w) || cur.w, h: (swapDims && swapDims.h) || cur.h, bytes: (swapDims && swapDims.bytes) || cur.bytes, detail: 'cur=' + cur.w + 'x' + cur.h + '/' + cur.bytes + ' swapped=' + (swapped ? 1 : 0) }); } catch {}
      if (coverUpgradeMemo.size > 1000) coverUpgradeMemo.clear();
      coverUpgradeMemo.set(m.url, swapped || m.url);
      if (swapped) { result.media[i] = { ...m, url: swapped, width: (swapDims && swapDims.w) || m.width, height: (swapDims && swapDims.h) || m.height }; console.log('[parse] ig image upgraded', m.url.slice(0, 60), '->', swapped.slice(0, 60)); }
    }
    let coverIdxs = result.media.map((x, i) => (x && x.role === 'cover' && typeof x.url === 'string') ? i : -1).filter(i => i >= 0);
    if (!coverIdxs.length) {
      // ytfix106: 无cover项时指令保存封面必失败(成功0失败1)——用正文最佳图补一条cover(与图文帖封面=首图行为一致)
      const imgs = result.media.filter(x => x && x.type === 'image' && typeof x.url === 'string' && !isSpriteGridUrl(x.url));
      if (imgs.length) {
        const best = pickBestCover(imgs.map(x => ({ url: x.url, width: x.width, height: x.height }))) || imgs[0].url;
        result.media = [...result.media, { url: best, type: 'image', role: 'cover' }];
        coverIdxs = [result.media.length - 1];
      } else return result;
    }
    if (coverIdxs.length > 1) {
      let bestI = coverIdxs[0];
      for (const i of coverIdxs) if (coverEstArea(result.media[i].url, result.media[i].width, result.media[i].height) > coverEstArea(result.media[bestI].url, result.media[bestI].width, result.media[bestI].height)) bestI = i;
      result.media = result.media.filter((x, i) => !(x && x.role === 'cover') || i === bestI);
    }
    const idx = result.media.findIndex(x => x && x.role === 'cover' && typeof x.url === 'string');
    const cur = result.media[idx].url;
    if (coverUpgradeMemo.has(cur)) { const v = coverUpgradeMemo.get(cur); if (v && v !== cur) result.media[idx] = { ...result.media[idx], url: v }; return result; }
    const cands = coverUpgradeCands(cur);
    if (!cands.length) return result;
    const curSize = await probeImageSize(cur);
    for (const cand of cands) {
      const sz = await probeImageSize(cand);
      if (!sz) continue;
      if (/i\.ytimg\.com/i.test(cand) && sz <= 8000) continue;
      if (curSize > 1 && sz > 1 && sz <= curSize && coverEstArea(cand) <= coverEstArea(cur) * 1.5) continue; // ytfix106 大图压缩后字节可更小,面积明显更大不因字节否决
      result.media[idx] = { ...result.media[idx], url: cand };
      if (coverUpgradeMemo.size > 1000) coverUpgradeMemo.clear();
      coverUpgradeMemo.set(cur, cand);
      console.log('[parse] cover upgraded', cur.slice(0, 60), '->', cand.slice(0, 60));
      return result;
    }
    if (coverUpgradeMemo.size > 1000) coverUpgradeMemo.clear();
    coverUpgradeMemo.set(cur, cur);
  } catch {}
  return result;
}

// 通用媒体收集器：递归扫解析服务的返回 JSON，把视频/图片直链都收齐（图文、轮播一张不漏）
// 注意：不要按域名/缩略图字样排除 scontent 等 CDN 链接——Instagram 的帖子原图本身就托管在 scontent 上，排掉等于把正文图片排没了
// ytfix40: 占位图过滤——app_logo/图标/头像类不是帖子媒体，头条视频曾把 app_logo 当媒体假成功
const PLACEHOLDER_IMG_RE = /(app[_-]?logo|app[_-]?icon|favicon|placeholder|default[_-]?avatar|sprite|storyboard|big[_-]?thumbs?|tos-[a-z]{2}-p-\d+|emoji)/i; // ytfix103 雪碧图不算媒体
function isPlaceholderImg(u) { return typeof u === 'string' && isImageUrl(u) && PLACEHOLDER_IMG_RE.test(u); }
// ytfix42 完整性地基：媒体结果的顶档短边（比高度不认形状）+ 封面冒充判定。
// 短边取自主视频条目尺寸与 variants 各档尺寸/标签的最大值；无尺寸信息回 0（未知，不臆测）。
function mediaTopShort(arr) {
  let top = 0;
  for (const m of (arr || [])) {
    if (!m || m.type !== 'video') continue;
    const w = Number(m.width) || 0, h = Number(m.height) || 0;
    if (w && h) top = Math.max(top, Math.min(w, h)); else if (h || w) top = Math.max(top, h || w);
    for (const v of (Array.isArray(m.variants) ? m.variants : [])) {
      const vw = Number(v && v.width) || 0, vh = Number(v && v.height) || 0;
      if (vw && vh) top = Math.max(top, Math.min(vw, vh));
      else if (vh || vw) top = Math.max(top, vh || vw);
      else { const mm = String((v && v.label) || '').match(/(\d{3,4})P/); if (mm) top = Math.max(top, parseInt(mm[1], 10)); }
    }
  }
  return top;
}
function mediaHasLadder(arr) {
  return (arr || []).some(m => m && m.type === 'video' && Array.isArray(m.variants) && m.variants.length >= 2);
}
// 只有封面图（role=cover）不算解析成功——封面冒充是多平台假成功根源（完整性审计 P1）
function isCoverOnly(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(m => m && m.type === 'image' && m.role === 'cover');
}
function collectMedia(node, out) {
  if (!node || out.length >= 20) return;
  if (typeof node === 'string') {
    if (/^https?:\/\//i.test(node) && (isVideoUrl(node) || isImageUrl(node)) && !isPlaceholderImg(node))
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
        // ytfix125: video_versions 走 IG 选档(面积→码率→type,剔音频型),其余版本表不变
        const igBest = (vl.kind === 'video' && vl.arr === node.video_versions) ? igPickVideoVersion(vl.arr, 'collectMedia') : null;
        const dimOf = c => { const w = Number(c.width || c.config_width || c.original_width) || 0, h = Number(c.height || c.config_height || c.original_height) || 0; return (w && h) ? w * h : coverEstArea(c.url || c.src, w, h); }; // ytfix146
        const sorted = igBest ? [igBest] : vl.arr.filter(c => c && typeof (c.url || c.src) === 'string')
          .sort((a, b) => dimOf(b) - dimOf(a));
        if (sorted.length && !isPlaceholderImg(sorted[0].url || sorted[0].src)) {
          const it = { url: sorted[0].url || sorted[0].src, type: vl.kind };
          const sw = Number(sorted[0].width || sorted[0].config_width || sorted[0].original_width) || 0, sh = Number(sorted[0].height || sorted[0].config_height || sorted[0].original_height) || 0; // ytfix146
          if (sw) it.width = sw;
          if (sh) it.height = sh;
          out.push(it);
        }
      }
    }
    const u = node.download_url || node.url || node.link || node.video_url || node.image_url || node.src;
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && !isPlaceholderImg(u)) {
      // ytfix42: 保留尺寸/体积/档位标签，供 Saver 提取器内部选最高档（旧版全收不排序）
      const mk = (type) => {
        const it = { url: u, type };
        const w = Number(node.width) || Number(node.w) || 0, h = Number(node.height) || Number(node.h) || 0;
        if (w) it.width = w; if (h) it.height = h;
        const sz = Number(node.size) || Number(node.filesize) || Number(node.file_size) || Number(node.content_length) || 0;
        if (sz) it.size = sz;
        const q = node.quality || node.quality_label || node.label || node.definition || node.resolution;
        if (q != null && String(q)) it.quality = String(q);
        return it;
      };
      if (isVideoUrl(u) || t.includes('video')) out.push(mk('video'));
      else if (isImageUrl(u) || t.includes('image') || t.includes('photo') || t.includes('carousel') || t.includes('graphic') || t.includes('album')) out.push(mk('image'));
      else if (node.download_url === u) out.push(mk('video')); // 主下载链接且无从判型时按视频兜底（顶层会在 parseViaSaver 按 d.type 修正图片帖）
    }
    ['medias', 'media', 'downloads', 'links', 'results', 'result', 'data', 'images', 'photos', 'videos', 'carousel', 'items', 'urls', 'children', 'resources', 'list', 'post', 'detail', 'info', 'content'].forEach(k => { if (node[k]) collectMedia(node[k], out); });
  }
}

// YouTube 专用端点失败时的兜底（2026-12-07 实测：专用端点整段回 Cloudflare 502，
// 而 all-in-one 是好的）：all-in-one 的 medias 里绝大多数高清档是无声的 DASH 视频轨，
// 只有少数 itag 是音画合成档——只取合成档（itag 18=360p、22=720p 等），宁可低清带声，
// 也不能把无声高清存给买家。高度按 farmat 上限选档，没有合成档就返回 null 让上层报错。
const YT_MUXED_ITAGS = new Set([18, 22, 37, 38, 59, 78, 43, 44, 45, 46, 82, 83, 84, 85, 100, 101, 102]);
async function youtubeAllInOneFallback(url, f) {
  try {
    ledgerNote('saver', '/api/all-in-one-downloader-api');
    const r = await fetch(`${SAVER_BASE}/api/all-in-one-downloader-api?url=${encodeURIComponent(url)}`, {
      headers: { 'x-api-key': SAVER_KEY, 'Accept': 'application/json' },
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.error) return null;
    const itagOf = u => { const m = String(u || '').match(/[?&]itag=(\d+)/); return m ? Number(m[1]) : 0; };
    const cands = [];
    if (Array.isArray(d.medias)) {
      for (const mm of d.medias) {
        if (!mm || typeof mm.url !== 'string' || !/^https?:\/\//i.test(mm.url)) continue;
        if (String(mm.type || '').toLowerCase() !== 'video') continue;
        if (!YT_MUXED_ITAGS.has(itagOf(mm.url))) continue;
        const h = Number(mm.height) || Number(((String(mm.quality || '').match(/(\d+)p/) || [])[1]) || 0);
        cands.push({ url: mm.url, height: h });
      }
    }
    // 顶层 download_url 是通道自己的默认选择（实测即合成档），medias 里没有时用它兜底
    if (typeof d.download_url === 'string' && /^https?:\/\//i.test(d.download_url) && YT_MUXED_ITAGS.has(itagOf(d.download_url)) && !cands.find(c => c.url === d.download_url)) {
      cands.push({ url: d.download_url, height: 360 });
    }
    if (!cands.length) return null;
    const cap = Number(f) || 0;
    const under = cands.filter(c => !cap || !c.height || c.height <= cap).sort((a, b) => b.height - a.height);
    const pick = under[0] || [...cands].sort((a, b) => a.height - b.height)[0];
    const out = [{ url: pick.url, type: 'video' }];
    // 封面与专用端点同规则：官方最高清封面优先（maxresdefault，占位小图按大小排除），再退通道缩略图
    let cover = null;
    const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1];
    if (vid) {
      cover = await ytBestCover(vid);
    }
    const th = cover || (typeof d.thumb === 'string' ? d.thumb : null);
    if (th && /^https?:\/\//i.test(th) && !out.find(m => m.url === th)) out.push({ url: th, type: 'image', role: 'cover' });
    console.log('[parse] youtube via all-in-one fallback h=' + pick.height);
    return { media: out, text: makeText({ title: (typeof d.title === 'string' && d.title) || (typeof d.caption === 'string' ? d.caption : '') }, url) };
  } catch { return null; }
}

// ===== YouTube Innertube 分离流 + 合流代理（2026-12-07 新增）：既有链（Saver 专用端点 /
// all-in-one / TikHub）只能给音画合成档，实测封顶 1080p 且专用端点不稳。Innertube 播放器
// 接口用当前版 ANDROID 客户端匿名调用即可拿到 adaptiveFormats 直链（无签名加密、无需
// 账号/PO token，2026-12-07 原型实测）：1080 档取 AVC-in-MP4（itag 299/137 形态），
// 2160 档取 AV1-in-MP4（701/401 形态——1080 以上没有 AVC/HEVC，AV1 是唯一能合进 MP4
// 的轨，iPhone 15 Pro 起原生可播），音频取 AAC-in-MP4（itag 140 形态）。挑好的两条
// googlevideo 直链签进本站 /api/yt-proxy 短时令牌，代理端与 B站代理同款 Node 取流喂
// ffmpeg -c copy 合流。任一步失败 parse 层直接回落既有链，行为与旧版一致。
// 命门：客户端版本号写旧了接口会回 HTTP 400——这条路开始整段失败时，先 bump 下面两个
// 版本常量（YT_ANDROID_CLIENT_VERSION / YT_IOS_CLIENT_VERSION）。
const YT_ANDROID_CLIENT_VERSION = '20.10.38';
const YT_IOS_CLIENT_VERSION = '20.10.4';
const YT_INNERTUBE_CLIENTS = [
  {
    key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w', nameHeader: '3',
    ua: 'com.google.android.youtube/' + YT_ANDROID_CLIENT_VERSION + ' (Linux; U; Android 12; Pixel 6) gzip',
    client: { clientName: 'ANDROID', clientVersion: YT_ANDROID_CLIENT_VERSION, deviceMake: 'Google', deviceModel: 'Pixel 6', androidSdkVersion: 31, osName: 'Android', osVersion: '12', hl: 'en', gl: 'US' },
  },
  {
    key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc', nameHeader: '5',
    ua: 'com.google.ios.youtube/' + YT_IOS_CLIENT_VERSION + ' (iPhone16,2; U; CPU iOS 18_2_0 like Mac OS X;)',
    client: { clientName: 'IOS', clientVersion: YT_IOS_CLIENT_VERSION, deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.2.0.22C152', hl: 'en', gl: 'US' },
  },
];
async function ytInnertubeTryClient(c, videoId) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://www.youtube.com/youtubei/v1/player?key=' + c.key + '&prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': c.ua, 'X-YouTube-Client-Name': c.nameHeader, 'X-YouTube-Client-Version': c.client.clientVersion },
      body: JSON.stringify({
        context: { client: { ...c.client, userAgent: c.ua }, user: { lockedSafetyMode: false } },
        videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false, lactMilliseconds: '-1' } },
        racyCheckOk: true, contentCheckOk: true,
      }),
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    const d = await r.json().catch(() => null);
    if (!d || !d.playabilityStatus || d.playabilityStatus.status !== 'OK') return null;
    if (!d.streamingData || !Array.isArray(d.streamingData.adaptiveFormats)) return null;
    return d;
  } catch { return null; }
  finally { clearTimeout(to); }
}
// 先 ANDROID 后 IOS，第一个返回可播 + 分离流清单的客户端胜出；都失败返回 null
async function ytInnertubePlayer(videoId) {
  for (const c of YT_INNERTUBE_CLIENTS) {
    const d = await ytInnertubeTryClient(c, videoId);
    if (d) return d;
  }
  return null;
}
// 把 adaptiveFormats 归一成挑档要用的形状；只收带直链 url 的条目（signatureCipher 的跳过）
function ytFormatsFromPlayer(d) {
  const af = (d && d.streamingData && Array.isArray(d.streamingData.adaptiveFormats)) ? d.streamingData.adaptiveFormats : [];
  const out = [];
  for (const f of af) {
    if (!f || typeof f.url !== 'string' || !/^https:\/\//i.test(f.url)) continue;
    const mt = String(f.mimeType || '');
    const cm = mt.match(/codecs="([^"]+)"/);
    out.push({
      itag: Number(f.itag) || 0, mimeType: mt, codecs: cm ? cm[1] : '',
      width: Number(f.width) || 0, height: Number(f.height) || 0, fps: Number(f.fps) || 0,
      bitrate: Number(f.bitrate) || 0, url: f.url,
      contentLength: f.contentLength !== undefined ? (Number(f.contentLength) || 0) : 0,
    });
  }
  return out;
}
async function youtubeInnertubeStreams(videoId) {
  const d = await ytInnertubePlayer(videoId);
  if (!d) return null;
  const fmts = ytFormatsFromPlayer(d);
  return fmts.length ? fmts : null;
}
// 挑档（纯函数）：2160 只认 AV1-in-MP4 且高度 ≥2000（按高度→帧率→码率取最佳），没有就
// 落回 1080 挑法并如实报实际高度；1080 取 AVC-in-MP4 且高度 ≤1080 的最佳（299/137 形态），
// 没有 AVC 退任意 MP4 ≤1080，再退任意容器 ≤1080。音频优先 audio/mp4（140 形态）最高码率，
// 没有退任意音频最高码率。任一侧缺失返回 null。
function pickYtPair(formats, tier) {
  if (!Array.isArray(formats)) return null;
  const vids = formats.filter(f => f && f.url && /^video\//i.test(f.mimeType || '') && (f.height || 0) > 0);
  const auds = formats.filter(f => f && f.url && /^audio\//i.test(f.mimeType || ''));
  if (!vids.length || !auds.length) return null;
  const isMp4 = f => /^video\/mp4/i.test(f.mimeType);
  const byH = (a, b) => ((b.height || 0) - (a.height || 0)) || ((b.fps || 0) - (a.fps || 0)) || ((b.bitrate || 0) - (a.bitrate || 0));
  let video = null;
  if (String(tier) === '2160') {
    const av1 = vids.filter(f => isMp4(f) && /av01/i.test(f.mimeType) && f.height >= 2000).sort(byH);
    if (av1.length) video = av1[0];
  }
  if (!video) {
    const avc = vids.filter(f => isMp4(f) && /avc1/i.test(f.mimeType) && f.height <= 1080).sort(byH);
    if (avc.length) video = avc[0];
    else {
      const mp4 = vids.filter(f => isMp4(f) && f.height <= 1080).sort(byH);
      if (mp4.length) video = mp4[0];
      else {
        const any = vids.filter(f => f.height <= 1080).sort(byH);
        if (any.length) video = any[0];
      }
    }
  }
  if (!video) return null;
  const aMp4 = auds.filter(f => /^audio\/mp4/i.test(f.mimeType)).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const audio = aMp4.length ? aMp4[0] : [...auds].sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  if (!audio) return null;
  return { video, audio, height: video.height || 0 };
}
// yt-proxy 令牌：与 biliProxySign 同款 HMAC-SHA256 + 2 小时有效期，载荷多带 videoId 与
// 两条流的 itag——代理端取流中途地址失效时靠它们重新铸址续传（见 handleYtProxy）。
// src 记录流地址来源（'innertube' / 'tikhub'）：换址时按来源走对应的重新铸址路径；
// 老令牌没有 src 字段，一律按 'innertube' 验（verify 里归一）。
function ytProxySign(o) {
  const payload = Buffer.from(JSON.stringify({ videoId: o.videoId, vItag: o.vItag, aItag: o.aItag, v: o.v, a: o.a, src: o.src === 'tikhub' ? 'tikhub' : 'innertube', e: Date.now() + 2 * 3600 * 1000 }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', proxySecret()).update(payload).digest('hex');
  return payload + '.' + sig;
}
function ytProxyVerify(t) {
  try {
    const parts = String(t || '').split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expect = crypto.createHmac('sha256', proxySecret()).update(parts[0]).digest('hex');
    const got = Buffer.from(parts[1], 'utf8');
    const want = Buffer.from(expect, 'utf8');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p || typeof p.v !== 'string' || typeof p.a !== 'string' || !/^https:\/\//i.test(p.v) || !/^https:\/\//i.test(p.a)) return null;
    if (typeof p.videoId !== 'string' || !p.videoId) return null;
    if (typeof p.e !== 'number' || !(p.e > Date.now())) return null;
    p.src = p.src === 'tikhub' ? 'tikhub' : 'innertube'; // 老令牌无 src → innertube
    return p;
  } catch { return null; }
}
// 可拉取性探针（2026-12-07 晚补）：个别标题的 googlevideo 地址只肯给开头一段字节窗口
// （实测 Costa Rica 4K 的音轨 itag140 停在 1MiB、Big Buck Bunny 的 itag258 停在 2MiB，
// 普通标题如 Rick Astley 则整段可拉），且重新铸址拿到的还是同一个窗口——代理端跨不过去，
// 买家会下载到一半慢慢失败。与其那样，不如解析期先探每条选中流的尾部：探不过就把这次
// Innertube 尝试整条作废、落回既有链（Saver/TikHub），失败模式和其它 Innertube 失败一致。
// 探法：已知总长探最后 512KB；未知总长探 8MiB 处一段，此时 416 = 文件比探针起点还小、
// 整段可达，算 PASS。PASS = 206 / 200（不认 Range、整段直吐）/ 上述 416；403、404、
// 其它状态、网络错误、超时一律 FAIL。单次尝试、15 秒超时、跟随重定向、普通浏览器 UA；
// 响应头一到就取消 body，不把尾巴数据真拉下来。两条流并发探，任一 FAIL 整条路作废。
const YT_PROBE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
async function ytProbeStream(f) {
  const len = Number(f && f.contentLength) || 0;
  let start, end;
  if (len > 0) { start = Math.max(0, len - 524288); end = len - 1; }
  else { start = 8388608; end = 9437183; }
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(f.url, { headers: { 'User-Agent': YT_PROBE_UA, 'Range': 'bytes=' + start + '-' + end }, redirect: 'follow', signal: ctl.signal });
    try { if (r.body) await r.body.cancel(); } catch {}
    if (r.status === 206 || r.status === 200) return { ok: true, status: r.status };
    if (r.status === 416 && len <= 0) return { ok: true, status: r.status };
    return { ok: false, status: r.status };
  } catch (e) {
    return { ok: false, status: 0, err: (e && e.message ? e.message : String(e)).slice(0, 120) };
  } finally { clearTimeout(to); }
}
// Innertube 解析入口：成功返回 {media, text}（视频走本站合流代理 + 官方封面，与既有
// YouTube 通道的返回形状一致）；任何失败返回 null，parse 层回落既有链。
async function parseYouTubeViaInnertube(url, tier) {
  if (!FFMPEG_BIN) return null;
  const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1];
  if (!vid) return null; // 社区帖子等链接抽不出视频 ID，不在这条路上（既有链会处理）
  const d = await ytInnertubePlayer(vid);
  if (!d) return null;
  const pick = pickYtPair(ytFormatsFromPlayer(d), tier);
  if (!pick) return null;
  // 尾部可拉取性探针：任一条流探不过（字节窗口受限等）整条 Innertube 路作废、落回既有链
  const probes = await Promise.all([ytProbeStream(pick.video), ytProbeStream(pick.audio)]);
  let probeBad = false;
  [pick.video, pick.audio].forEach((f, i) => {
    if (!probes[i].ok) {
      probeBad = true;
      console.log('[yt-innertube] probe failed for itag' + f.itag + ' status ' + probes[i].status + (probes[i].err ? ' (' + probes[i].err + ')' : '') + ' — falling back');
    }
  });
  if (probeBad) return null;
  const t = ytProxySign({ videoId: vid, vItag: pick.video.itag, aItag: pick.audio.itag, v: pick.video.url, a: pick.audio.url });
  const out = [{ url: SITE_BASE + '/api/yt-proxy?t=' + t, type: 'video' }];
  // 封面与既有 YouTube 通道同规则：官方最高清封面优先（maxresdefault），占位小图按大小排除，再退 hqdefault
  { const cu = await ytBestCover(vid); if (cu) out.push({ url: cu, type: 'image', role: 'cover' }); }
  console.log('[yt] innertube tier=' + tier + ' pick v=itag' + pick.video.itag + ' ' + pick.video.width + 'x' + pick.video.height + ' a=itag' + pick.audio.itag);
  const vd = d.videoDetails || {};
  return { media: out, text: makeText({ title: typeof vd.title === 'string' ? vd.title : '', author: typeof vd.author === 'string' ? vd.author : '' }, url) };
}

// ===== YouTube TikHub 自适应流（2026-12-07 新增，排在 Innertube 之前）：Innertube 路
// 本地全通、但从 Render 出口不接管（2026-12-07 线上实测：解析全部回落既有链；疑为
// YouTube 对机房出口的机器人校验 / googlevideo 地址绑 IP 与 Render 出口不合）。改走
// 付费的 TikHub：返回里同时有 formats（合成档）与 adaptive_formats（分离档）。
// 2026-12-07 晚临时诊断口线上实测修正了先前的猜测：_v2 端点
// （web_v2/get_video_streams_v2）的分离档条目**自带直链 url**（191 条），根本不用
// 签名；老端点（get_video_streams）的分离档条目（117 条）url 全空、has_signature
// 也全是假——但仍可按 itag 调 web_v2/get_signed_stream_url 换直链（与既有
// parseYouTubeViaTikHub 给合成档签名的同一接口、同一 deepFindUrl 取址法）。故取数
// 顺序 _v2 优先、老端点兜底合并。挑档仍用 pickYtPair（与 Innertube 完全同规），
// 选中的两条先换址（缺 url 才换）、再过同一道尾部可拉取性探针（ytProbeStream）：
// 探不过整条作废、落回 Innertube / 既有链——这样就算 TikHub 的地址从本服务器
// 拉不动，买家也只是退回今天的行为，不会更糟。令牌带 src='tikhub'，代理端中途
// 换址时按来源重新签名。
// 把流清单载荷归一成 pickYtPair 用的形状：遍历法与 collectYtFormats 同款
// （整棵树深找 itag 条目），字段多读蛇形命名（mime_type / quality_label / content_length
// 等，TikHub 与 YouTube 原生字段混用），codecs 若是独立字段就并回 mimeType——pickYtPair
// 靠 mimeType 里的 av01/avc1 判编码。验收门槛按实测形状定：有 itag 且有 mime_type
// （或 type）即收——url 可空（挑中后走签名换址），has_signature **不作门槛**
// （实测它在可签条目上也是假，旧版拿它当门槛把老端点 117 条分离档全丢了）。
// itag 实测可为带后缀的字符串（"233-0"）：原值保留（日志与回签给 TikHub 都用原值），
// 另派生 itagNum 取开头数字段；去重键用 String(原值)，"233-0" 与 233 不撞、
// 数字 140 与字符串 "140" 归一为同键。故事板等条目的 mime 是 image/*——照收进
// 清单，但 pickYtPair 只认 video//audio/ 前缀，永远挑不中（已核对挑档过滤条件）。
function collectYtAdaptiveFormats(node, out, depth, ctx) {
  if (!node || (depth || 0) > 8 || out.length >= 500) return;
  if (Array.isArray(node)) { node.forEach(n => collectYtAdaptiveFormats(n, out, (depth || 0) + 1, ctx)); return; }
  if (typeof node === 'object') {
    const rawItag = node.itag;
    const itagNum = (typeof rawItag === 'number') ? Math.trunc(rawItag)
      : (typeof rawItag === 'string' ? parseInt(rawItag, 10) : NaN);
    const hasUrl = typeof node.url === 'string' && /^https?:\/\//i.test(node.url);
    const cipher = typeof node.signatureCipher === 'string' ? node.signatureCipher
      : (typeof node.cipher === 'string' ? node.cipher
      : (typeof node.signature_cipher === 'string' ? node.signature_cipher : ''));
    const hasSignature = node.has_signature !== undefined ? !!node.has_signature
      : (node.hasSignature !== undefined ? !!node.hasSignature : !!cipher);
    const rawMt = String(node.mimeType || node.mime_type || '');
    const rawType = typeof node.type === 'string' ? node.type : '';
    let mt = rawMt;
    if (!mt && rawType) {
      if (rawType.includes('/')) mt = rawType;
      else if (/^(video|audio)$/i.test(rawType)) mt = rawType.toLowerCase() + '/x-unknown';
    }
    const codecsRaw = node.codecs !== undefined ? node.codecs : node.codec;
    if (codecsRaw && !/codecs=/i.test(mt)) {
      const cs = Array.isArray(codecsRaw) ? codecsRaw.join(', ') : String(codecsRaw);
      if (cs) mt = mt ? mt + '; codecs="' + cs + '"' : cs;
    }
    if (Number.isFinite(itagNum) && itagNum > 0 && (rawMt || rawType)) {
      const ql = String(node.qualityLabel || node.quality_label || node.quality || '');
      let h = Number(node.height) || 0;
      if (!h) { const qm = ql.match(/(\d{3,4})p/); if (qm) h = Number(qm[1]); }
      let fps = Number(node.fps) || 0;
      if (!fps) { const fm = ql.match(/\d{3,4}p(\d{2,3})/); if (fm) fps = Number(fm[1]); }
      out.push({
        itag: rawItag, itagNum, mimeType: mt, codecs: (mt.match(/codecs="([^"]+)"/) || [])[1] || '',
        width: Number(node.width) || 0, height: h, fps,
        bitrate: Number(node.bitrate) || 0, url: hasUrl ? node.url : '',
        contentLength: (node.contentLength !== undefined ? Number(node.contentLength) : (node.content_length !== undefined ? Number(node.content_length) : 0)) || 0,
        hasSignature,
        _adaptive: !!(ctx && ctx.inAdaptive),
      });
    }
    for (const [k, v] of Object.entries(node)) {
      collectYtAdaptiveFormats(v, out, (depth || 0) + 1, { inAdaptive: !!((ctx && ctx.inAdaptive) || /adaptive/i.test(k)) });
    }
  }
}
// 归一清单去重（本段共用）：键 = String(itag 原值)——数字 140 与字符串 "140"
// 同键，"233-0" 与 233 不同键；同键优先留带直链的，其次码率高者。
function ytAdaptiveDedup(raw) {
  const byKey = new Map();
  for (const f of raw) {
    const key = String(f.itag);
    const prev = byKey.get(key);
    if (!prev || (!prev.url && f.url)
      || (Boolean(prev.url) === Boolean(f.url) && (f.bitrate || 0) > (prev.bitrate || 0))) byKey.set(key, f);
  }
  return [...byKey.values()];
}
// 拉一次流清单（2026-12-07 实测修正顺序）：**_v2 优先**——它的分离档自带直链；
// _v2 归一后若没有可用的分离档条目（video/audio mime 且出自分离档数组），再调老
// 端点并把两边条目合并去重（老端点的无址条目靠后续签名换址，合并时直链优先的
// 去重规则天然让 _v2 的带址条目胜出）。两边都拿不到才返回 null。
// 返回 {data, formats, v1Tried}：v1Tried 记老端点是否已在本拉取里调过——解析入口
// 的救援轮（见 parseYouTubeViaTikHubAdaptive）靠它避免重复付费调用。
async function ytTikHubAdaptiveFetch(videoId, url) {
  const q = videoId ? 'video_id=' + encodeURIComponent(videoId) : 'video_url=' + encodeURIComponent(url);
  const collect = (data) => { const raw = []; collectYtAdaptiveFormats(data, raw); return ytAdaptiveDedup(raw); };
  const hasUsableAdaptive = (fmts) => fmts.some(f => f._adaptive && /^(video|audio)\//i.test(f.mimeType || ''));
  let data = null, lastErr = null, formats = [], v1Tried = false;
  try {
    const d2 = await tikhub('/api/v1/youtube/web_v2/get_video_streams_v2?' + q);
    if (d2) { data = d2; formats = collect(d2); }
  } catch (e) { lastErr = e; }
  if (!hasUsableAdaptive(formats)) {
    v1Tried = true;
    try {
      const d1 = await tikhub('/api/v1/youtube/web_v2/get_video_streams?' + q);
      if (d1) {
        const f1 = collect(d1);
        if (f1.length) { formats = ytAdaptiveDedup([...formats, ...f1]); if (!data) data = d1; }
      }
    } catch (e) { lastErr = e; }
  }
  if (!formats.length) { console.log('[yt-tikhub] streams fetch failed: ' + (lastErr ? (lastErr.message || '') : 'empty')); return null; }
  return { data, formats, v1Tried };
}
// 对外入口（与 youtubeInnertubeStreams 同款签名）：返回归一清单或 null；
// 原始载荷挂在清单的 .data 上，供解析入口取标题/作者，省一次付费调用；
// .v1Tried 同步挂上（老端点是否已在本次拉取里合并过），救援轮据此决定要不要补拉。
async function youtubeTikHubAdaptiveStreams(videoId) {
  const r = await ytTikHubAdaptiveFetch(videoId, '');
  if (!r) return null;
  r.formats.data = r.data;
  r.formats.v1Tried = !!r.v1Tried;
  return r.formats;
}
// 救援轮专用：只拉老端点（get_video_streams）的分离档并归一去重；失败/空返回 null。
// 老端点条目 url 全空、只能靠签名换址——签名是现铸的地址，有机会绕开 _v2 直链的
// 出口绑定（2026-12-07 线上实测三星 2160：_v2 挑出的 137/140-drc 直链尾探双双 403）。
async function ytTikHubV1Formats(videoId) {
  try {
    const d1 = await tikhub('/api/v1/youtube/web_v2/get_video_streams?video_id=' + encodeURIComponent(videoId));
    if (!d1) return null;
    const raw = []; collectYtAdaptiveFormats(d1, raw);
    const fmts = ytAdaptiveDedup(raw);
    return fmts.length ? fmts : null;
  } catch { return null; }
}
// 按 itag 向 TikHub 签名接口换一条可播直链（与既有合成档签名同一取址法）；失败返回 ''
async function ytTikHubSignUrl(videoId, itag) {
  try {
    const sd = await tikhub('/api/v1/youtube/web_v2/get_signed_stream_url?video_id=' + encodeURIComponent(videoId) + '&itag=' + encodeURIComponent(itag));
    return deepFindUrl(sd) || '';
  } catch { return ''; }
}
// HLS 清单排除（2026-12-07 线上实测修正）：TikHub _v2 分离档里混有 HLS 清单条目
// （实测 Rick Astley 的 itag270 直链指向 manifest.googlevideo.com/api/manifest/
// hls_playlist/...——那是播放列表不是媒体流，mime/高度看着都像正常档、会被挑中，
// 代理拿它当视频轨喂 ffmpeg 必然在下载时 502；三星 2160 同理，挑中清单条目后尾探
// 失败、整条作废）。判定只看地址形状与 mime 关键词，不维护 itag 黑名单：地址含清单
// 主机/路径、或路径以 .m3u8 结尾、或 mime 含 mpegurl/hls 的都是清单。无址条目
// （老端点签名型）预判不了，先留在池里，签名换回真址后按同一规则复查。
function ytIsHlsManifestUrl(u) {
  const s = String(u || '');
  if (!s) return false;
  if (/manifest\.googlevideo\.com/i.test(s) || /\/api\/manifest\//i.test(s)) return true;
  if (/\.m3u8$/i.test(s.split(/[?#]/)[0])) return true;
  return false;
}
function ytEntryIsHlsManifest(f) {
  if (!f) return false;
  if (ytIsHlsManifestUrl(f.url)) return true;
  if (/mpegurl|hls/i.test(String(f.mimeType || ''))) return true;
  return false;
}
// TikHub 自适应解析入口：成功返回 {media, text}（形状与 Innertube 入口一致，视频走
// 本站合流代理 + 官方封面）；任何失败返回 null，parse 层继续往下落 Innertube / 既有链。
// 两轮尝试（2026-12-07 晚加救援轮）：第一轮是 _v2 优先的既有流程；它在换址/探针
// 阶段失败、且老端点还没被拉取合并过时，补拉老端点走第二轮——老端点条目无址、
// 只能现铸签名地址，而 _v2 的直链实测会被绑在 TikHub 自家出口上、本服务器尾探
// 403（三星 2160 实测 137/140-drc 双双 403；Rick 的直链不绑、第一轮就通——逐视频
// 而异）。第二轮的合并池 = 第一轮池 + 老端点新条目（按 itag 原值去重）；第一轮探坏
// 的**地址**列入 poisoned：同 itag 允许换签名地址重试，同一个坏地址绝不重复探。
// 付费调用按解析封顶：流清单 ≤2 次（_v2 + 老端点）、签名 ≤4 次（两轮合计）。
async function parseYouTubeViaTikHubAdaptive(url, tier) {
  if (!FFMPEG_BIN || !TIKHUB_KEY) return null;
  const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1];
  if (!vid) return null; // 社区帖子等链接抽不出视频 ID，不在这条路上（既有链会处理）
  const formats = await youtubeTikHubAdaptiveStreams(vid);
  if (!formats) { console.log('[yt-tikhub] no adaptive formats — falling back'); return null; }
  // HLS 清单条目先整体剔除（带直链/mime 可判的当场判；无址签名型条目判不了，留在
  // 池里，换址后复查）。清单条目绝不能进挑档视图——挑中它等于挑中一张播放列表。
  const usable = formats.filter(f => {
    if (ytEntryIsHlsManifest(f)) { console.log('[yt-tikhub] excluded HLS manifest itag=' + f.itag); return false; }
    return true;
  });
  usable.data = formats.data;
  // 签名按解析计次封顶（两轮合计 ≤4）：超限按签名失败处理，保证付费调用有界。
  let signCalls = 0;
  const signOnce = async (itag) => {
    if (signCalls >= 4) return '';
    signCalls++;
    return ytTikHubSignUrl(vid, itag);
  };
  // 一轮尝试：挑档→换址→清单复查→尾探。成功返回 {v, a}（src 条目 + 最终地址）；
  // 失败返回 null，失败点记进 fail.stage（nopair/sign/noclean/probe），探坏的最终
  // 地址记进 fail.failedUrls，供救援轮按地址避开（poisoned）。
  const fail = { stage: '', failedUrls: new Set() };
  const runAttempt = async (pool, poisoned) => {
    // pickYtPair 只认带 url 的条目：签名条目先垫一个占位 url 进挑档视图（_src 指回原
    // 条目），挑中后立刻换真址——占位串绝不进令牌、绝不被请求。
    // 挑档→换址→复查→尾探 全部放进重挑循环：签名失败、换回清单、尾探 403 都只拉黑
    // 肇事的那一条（按对象引用）重挑，绝不整轮放弃——三星实测：视频 itag699 现铸签名
    // 已成功，却被音频 140-drc 的签名失败连坐，整轮作废、699 的新地址从未被探测。
    // 每轮至少拉黑一条，轮数以候选总数为界，必然收敛。
    const banned = new Set();
    const maxRounds = Math.max(1, pool.length);
    for (let round = 0; round < maxRounds; round++) {
      const view = pool.filter(f => !banned.has(f)).map(f => ({ ...f, url: f.url || ('sig:itag:' + f.itag), _src: f }));
      const pick = pickYtPair(view, tier);
      if (!pick) { console.log('[yt-tikhub] no pair for tier=' + tier + ' — falling back'); fail.stage = 'nopair'; return null; }
      const attempt = {};
      let retry = false;
      for (const [kind, entry] of [['v', pick.video], ['a', pick.audio]]) {
        const src = entry._src || entry;
        let u = src.url || '';
        if (u && poisoned.has(u)) u = ''; // 探坏过的地址不重试：同 itag 改走现铸签名地址
        if (!u) {
          u = await signOnce(src.itag);
          if (!u) { console.log('[yt-tikhub] sign failed for itag' + src.itag + ' — banning it and re-picking'); banned.add(src); retry = true; break; }
        }
        if (ytIsHlsManifestUrl(u)) {
          console.log('[yt-tikhub] excluded HLS manifest itag=' + src.itag + ' (resolved after sign)');
          banned.add(src);
          retry = true;
          break;
        }
        attempt[kind] = { src, url: u };
      }
      if (retry) continue;
      // 尾部可拉取性探针（与 Innertube 路同一道）：探坏的拉黑肇事条目后重挑——同 itag
      // 的另一端点条目还在池里，其地址若同为坏址会被 poisoned 逼走签名路线。
      const probes = await Promise.all([
        ytProbeStream({ url: attempt.v.url, contentLength: attempt.v.src.contentLength }),
        ytProbeStream({ url: attempt.a.url, contentLength: attempt.a.src.contentLength }),
      ]);
      let probeBad = false;
      [attempt.v, attempt.a].forEach((r, i) => {
        if (!probes[i].ok) {
          probeBad = true;
          fail.failedUrls.add(r.url);
          poisoned.add(r.url);
          banned.add(r.src);
          console.log('[yt-tikhub] probe failed for itag' + r.src.itag + ' status ' + probes[i].status + (probes[i].err ? ' (' + probes[i].err + ')' : '') + ' — banning it and re-picking');
        }
      });
      if (!probeBad) return attempt;
      fail.stage = 'probe';
    }
    console.log('[yt-tikhub] candidates exhausted for tier=' + tier + ' — falling back');
    return null;
  };
  let resolved = await runAttempt(usable, new Set());
  if (!resolved && !formats.v1Tried) {
    // 救援轮：第一轮在换址/探针阶段失败、老端点尚未试过——补拉老端点合并后重试。
    // 老端点已在首轮拉取里合并过的（_v2 无可用分离档那种情况），不重复调用。
    console.log('[yt-tikhub] v2 pair unusable — trying v1 signed URLs');
    const v1Formats = await ytTikHubV1Formats(vid);
    if (v1Formats) {
      const v1Usable = v1Formats.filter(f => {
        if (ytEntryIsHlsManifest(f)) { console.log('[yt-tikhub] excluded HLS manifest itag=' + f.itag); return false; }
        return true;
      });
      if (v1Usable.length) {
        const poolB = ytAdaptiveDedup([...usable, ...v1Usable]);
        resolved = await runAttempt(poolB, fail.failedUrls);
      }
    }
  }
  if (!resolved) return null;
  const t = ytProxySign({ videoId: vid, vItag: resolved.v.src.itag, aItag: resolved.a.src.itag, v: resolved.v.url, a: resolved.a.url, src: 'tikhub' });
  const out = [{ url: SITE_BASE + '/api/yt-proxy?t=' + t, type: 'video' }];
  // 封面与 Innertube 入口同规则：官方最高清封面优先（maxresdefault），占位小图按大小排除，再退 hqdefault
  { const cu = await ytBestCover(vid); if (cu) out.push({ url: cu, type: 'image', role: 'cover' }); }
  console.log('[yt-tikhub] tier=' + tier + ' pick v=itag' + resolved.v.src.itag + ' ' + resolved.v.src.width + 'x' + resolved.v.src.height + ' a=itag' + resolved.a.src.itag);
  const text = makeText({ title: strFieldDeep(usable.data, ['title']), author: strFieldDeep(usable.data, ['author', 'channel_name', 'ownerChannelName']) }, url);
  return { media: out, text };
}

// ===== TEMP 诊断捕获（/api/diag-renditions 专用，普查完随路由一并删）：诊断进行中时，
// 通道助手（tikhub/tikhubPost）与 Saver all-in-one 在返回载荷前把「第一条成功载荷」记到这里；
// 平时 diagCap 恒为 null，diagCapture 直接返回，对正常解析零影响。并发诊断不在支持范围（卖家单人调试）。
let diagCap = null;
function diagCapture(channel, payload) {
  if (diagCap && !diagCap.channel && payload && typeof payload === 'object') {
    diagCap.channel = channel;
    diagCap.data = payload;
  }
}

// 原始载荷档位扫描：递归走一遍通道返回的 JSON（深度/节点数双上限），把每一处「像媒体直链」的
// 字符串连同它所在对象（及父对象，bit_rate 数组条目把 gear_name/bit_rate 放在父级）的
// 宽/高/码率/标签/fps 一起收下，按 URL 去重、按面积降序（无尺寸垫底），最多回 80 条。
function scanRenditions(root) {
  const byUrl = new Map();
  let visited = 0;
  const MAX_DEPTH = 16, MAX_NODES = 60000, MAX_OUT = 80;
  const EXT_RE = /\.(mp4|m3u8|mov|webm)([?#]|$)/i;
  const KEY_RE = /play|download|video|media|src|url/i;
  const posNum = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
  const pickFrom = (objs, keys) => {
    for (const o of objs) {
      if (!o || typeof o !== 'object') continue;
      for (const k of keys) { const n = posNum(o[k]); if (n) return n; }
    }
    return 0;
  };
  const metaOf = (o, parent) => {
    const objs = [o, parent];
    let w = pickFrom(objs, ['width', 'video_width', 'frame_width', 'pixel_width']);
    let h = pickFrom(objs, ['height', 'video_height', 'frame_height', 'pixel_height']);
    if (!w || !h) {
      for (const src of objs) {
        if (!src || typeof src !== 'object') continue;
        for (const k of ['resolution', 'size', 'dimensions', 'gear_name', 'quality', 'label']) {
          const s = src[k];
          if (typeof s !== 'string') continue;
          const mm = s.match(/(\d{3,4})\s*[x×*]\s*(\d{3,4})/);
          if (mm) { if (!w) w = +mm[1]; if (!h) h = +mm[2]; break; }
        }
        if (w && h) break;
      }
    }
    const bitrate = pickFrom(objs, ['bit_rate', 'bitrate', 'bitRate', 'bandwidth', 'br']);
    const fps = pickFrom(objs, ['fps', 'frame_rate', 'framerate']);
    let label = '';
    for (const src of objs) {
      if (!src || typeof src !== 'object') continue;
      for (const k of ['gear_name', 'quality_name', 'quality_label', 'quality', 'definition', 'label', 'desc', 'name']) {
        const s = src[k];
        if (typeof s === 'string' && s.trim() && s.length <= 60) { label = s.trim(); break; }
      }
      if (label) break;
    }
    return { w, h, bitrate, fps, label };
  };
  const consider = (val, path, keyName, container, parent) => {
    if (val.length > 4096 || !/^https?:\/\//i.test(val) || byUrl.has(val)) return;
    let ok = EXT_RE.test(val);
    if (!ok && KEY_RE.test(keyName || '')) {
      if (/video|play|media|stream|mime_type=video/i.test(val)) ok = true;
      else {
        const m = metaOf(container, parent);
        if (m.w && m.h) ok = true;
        else {
          for (const src of [container, parent]) {
            if (ok) break;
            if (!src || typeof src !== 'object') continue;
            for (const [k, v] of Object.entries(src)) {
              if (/mime|type|format|codec/i.test(k) && typeof v === 'string' && /video|mp4/i.test(v)) { ok = true; break; }
            }
          }
        }
      }
    }
    if (!ok) return;
    const m = metaOf(container, parent);
    const cand = { path, url: val };
    if (m.w) cand.w = m.w;
    if (m.h) cand.h = m.h;
    if (m.bitrate) cand.bitrate = m.bitrate;
    if (m.label) cand.label = m.label;
    if (m.fps) cand.fps = m.fps;
    byUrl.set(val, cand);
  };
  const visit = (value, path, keyName, depth, container, parent) => {
    if (++visited > MAX_NODES || depth > MAX_DEPTH) return;
    if (typeof value === 'string') { consider(value, path, keyName, container, parent); return; }
    if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) visit(value[i], path + '[' + i + ']', keyName, depth + 1, container, parent); return; }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) visit(v, path ? path + '.' + k : k, k, depth + 1, value, container);
    }
  };
  visit(root, '', '', 0, null, null);
  const list = [...byUrl.values()];
  list.forEach((c, i) => { c._i = i; });
  list.sort((a, b) => {
    const aa = (a.w || 0) * (a.h || 0), bb = (b.w || 0) * (b.h || 0);
    return aa !== bb ? bb - aa : a._i - b._i;
  });
  return list.slice(0, MAX_OUT).map(c => { const out = { ...c }; delete out._i; return out; });
}

async function parseViaSaver(url, farmat) {
  // YouTube 走专用下载端点 /api/youtube-api（参数名官方就拼作 farmat），文件直链在返回的 url 字段
  if (/(youtube\.com|youtu\.be)/i.test(url)) {
    const ALLOWED = ['144', '240', '360', '480', '720', '1080', '1440', '2160', 'mp3'];
    const f = ALLOWED.includes(String(farmat)) ? String(farmat) : '1080';
    let d = null, apiErr = null;
    try {
      ledgerNote('saver', '/api/youtube-api');
      const r = await fetch(`${SAVER_BASE}/api/youtube-api?url=${encodeURIComponent(url)}&farmat=${f}`, {
        headers: { 'x-api-key': SAVER_KEY, 'Accept': 'application/json' },
      });
      d = await r.json().catch(() => null);
      if (!r.ok || !d || d.error) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
    } catch (e) { apiErr = e; }
    if (apiErr) {
      // 专用端点挂了：视频走 all-in-one 兜底（只取带声合成档）；mp3 只认专用端点，挂了就老实失败
      if (f === 'mp3') throw apiErr;
      const fb = await youtubeAllInOneFallback(url, f);
      if (fb) return fb;
      throw apiErr;
    }
    const out = [];
    if (typeof d.url === 'string' && /^https?:\/\//i.test(d.url)) out.push({ url: d.url, type: f === 'mp3' ? 'audio' : 'video' });
    if (typeof d.download_url === 'string' && /^https?:\/\//i.test(d.download_url) && d.download_url !== d.url) out.push({ url: d.download_url, type: f === 'mp3' ? 'audio' : 'video' });
    // 视频模式附带封面图：优先用 YouTube 官方最高清封面（maxresdefault 1280×720），
    // 没有高清封面时回退 hqdefault，再不行才用通道返回的缩略图（thumb 通常只有几百像素，太糊）
    if (f !== 'mp3') {
      let cover = null;
      const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1];
      if (vid) {
        cover = await ytBestCover(vid);
      }
      const th = cover || pickBestCover([...coverCandsFrom(d.thumb), ...coverCandsFrom(d.thumbnail), ...(Array.isArray(d.thumbnails) ? d.thumbnails.flatMap(t => coverCandsFrom(t)) : [])]);
      if (typeof th === 'string' && /^https?:\/\//i.test(th) && !out.find(m => m.url === th)) out.push({ url: th, type: 'image', role: 'cover' });
    }
    if (!out.length || isCoverOnly(out)) throw new Error('付费解析通道没有返回媒体');
    console.log('[parse] youtube farmat=' + f + ' n=' + out.length, out.map(x => x.type).join(','));
    return { media: out, text: makeText({ title: typeof d.title === 'string' ? d.title : '', body: typeof d.description === 'string' ? d.description : '', author: (typeof d.author === 'string' && d.author) || (typeof d.channel === 'string' ? d.channel : '') }, url) };
  }
  ledgerNote('saver', '/api/all-in-one-downloader-api');
  const r = await fetch(`${SAVER_BASE}/api/all-in-one-downloader-api?url=${encodeURIComponent(url)}`, {
    headers: { 'x-api-key': SAVER_KEY, 'Accept': 'application/json' },
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || d.error) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  diagCapture('saver /api/all-in-one-downloader-api', d);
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
  // ytfix42: 同 URL 重复条目保留信息更全的一条（download_url 裸条目不遮蔽带尺寸的 medias 条目）
  const byUrl = new Map();
  for (const m of out) {
    const prev = byUrl.get(m.url);
    if (!prev) byUrl.set(m.url, m);
    else { for (const k of ['width', 'height', 'size', 'quality']) if (!prev[k] && m[k]) prev[k] = m[k]; }
  }
  let media = [...byUrl.values()];
  // ytfix146: Saver IG同图多档(medias含多尺寸+download_url低档)按pathname分组
  // 只留面积最大一档,避免低档排队首被保存/同图重复下发。不同图pathname不同,不误杀轮播。
  if (/instagram\.com/i.test(url)) {
    const groups = new Map();
    for (const m of media) {
      if (m.type !== 'image') continue;
      let key = m.url; try { const u = new URL(m.url); key = u.hostname + u.pathname; } catch {}
      const area = (Number(m.width) || 0) * (Number(m.height) || 0) || (() => { const mm = String(m.url).match(/[_](?:s|p)(\d{3,4})x(\d{3,4})/i); return mm ? (+mm[1]) * (+mm[2]) : 0; })();
      const prev = groups.get(key);
      if (!prev || area > prev.area) groups.set(key, { m, area });
    }
    const keep = new Set([...groups.values()].map(g => g.m));
    media = media.filter(m => m.type !== 'image' || keep.has(m));
  }
  // TikTok 图文帖（2026-12-07 扩容）：付费通道对图文帖的返回形态不稳（medias 可能漏图或只给
  // 视频式条目）。载荷里若带 aweme 同系的 image_post_info，按备用通道同一规则逐张补齐原图。
  if (/tiktok\.com/i.test(url)) {
    const ipi = deepFindWhere(d, o => o && typeof o === 'object' && o.image_post_info && Array.isArray(o.image_post_info.images));
    if (ipi) {
      for (const im of ipi.image_post_info.images) {
        const u = pickBestCover([...coverCandsFrom(im && im.origin_image, 10), ...coverCandsFrom(im && im.display_image), ...coverCandsFrom(im && im.url_list)]);
        if (u && !media.find(x => x.url === u)) media.push({ url: u, type: 'image' });
      }
    }
  }
  // HLS 播放列表（.m3u8）不是可保存的视频文件（Vimeo 实测只给这个）：剔除，免得买家把一个
  // 播不了的播放列表文本当视频存进相册；剔完没有了就走下面的正常失败
  for (let i = media.length - 1; i >= 0; i--) { if (media[i].type === 'video' && /\.m3u8(\?|&|$)/i.test(media[i].url)) media.splice(i, 1); }
  // ytfix42 Saver 内部选档（X/Facebook/Pinterest）：旧版 collectMedia 全收不排序、
  // download_url 无条件队首，4K 档可能排在 720 后当第二条媒体。按面积>体积>档位标签
  // 降序选最高档作主视频，其余档挂 variants（同帖多档口径），不再重复下发低档。
  if (/(facebook\.com|fb\.watch|twitter\.com|x\.com|pinterest\.|pin\.it)/i.test(url)) {
    const vids = media.filter(m => m.type === 'video');
    if (vids.length > 1) {
      const scoreOf = m => {
        const area = (Number(m.width) || 0) * (Number(m.height) || 0);
        if (area) return area * 1000 + (Number(m.size) || 0);
        const qm = String(m.quality || '').match(/(\d{3,4})/);
        if (qm) return parseInt(qm[1], 10) * parseInt(qm[1], 10) * 1000 + (Number(m.size) || 0);
        return Number(m.size) || 0;
      };
      const sorted = [...vids].sort((a, b) => scoreOf(b) - scoreOf(a));
      const best = sorted[0];
      const rends = sorted.map(m => ({ url: m.url, width: Number(m.width) || 0, height: Number(m.height) || 0, score: scoreOf(m), name: m.quality || '' }));
      const vs = variantsFromRends(rends);
      if (vs) best.variants = vs;
      for (let i = media.length - 1; i >= 0; i--) if (media[i].type === 'video' && media[i] !== best) media.splice(i, 1);
      media.splice(media.indexOf(best), 1); media.unshift(best);
      console.log('[parse] saver best-rung top=' + mediaTopShort(media) + ' rungs=' + sorted.length);
    }
  }
  if (!media.length || isCoverOnly(media)) throw new Error('付费解析通道没有返回媒体');
  // ytfix60/100: Saver通用通道补封面——深扫全部cover类字段按估算面积取最高档
  // (旧版首字段首来源胜出,小thumb压过大thumbnails;重复URL时给已有条目标role,不再丢封面角色)
  if (media.some(m => m.type === 'video') && !media.some(m => m.role === 'cover')) {
    const cands = [];
    const seenObj = new Set();
    const walkCov = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8 || seenObj.has(o)) return;
      seenObj.add(o);
      for (const [k, v] of Object.entries(o)) {
        if (/^(thumb|thumbnail|cover|poster|preview|display_url|thumbnail_src|cover_url|poster_url|thumbnail_url|image_url)$/i.test(k)) cands.push(...coverCandsFrom(v));
        else if (/^thumbnails$/i.test(k) && Array.isArray(v)) for (const t of v) cands.push(...coverCandsFrom(t));
        else walkCov(v, depth + 1);
      }
    };
    walkCov(d, 0);
    const th = pickBestCover(cands.filter(c => !isPlaceholderImg(c.url) && !isVideoUrl(c.url)));
    if (th && /^https?:\/\//i.test(th)) {
      const ex = media.find(m => m.url === th);
      if (ex) { if (ex.type === 'image') ex.role = 'cover'; }
      else media.push({ url: th, type: 'image', role: 'cover' });
    }
  }
  // 正文（尽力而为）：all-in-one 顶层或 data/result 里的标题/描述/文案/作者字段，带了就一并返回
  // 覆盖 Instagram/TikTok/Facebook/X/Threads 与新增的 Pinterest（title+description）/Vimeo（title+description）/Twitch（title）/Likee（desc）/Snapchat（title）
  let st = null;
  for (const src of [d, d.data, d.result]) {
    if (!src || typeof src !== 'object') continue;
    const parts = {
      title: typeof src.title === 'string' ? src.title : '',
      body: (typeof src.caption === 'string' && src.caption) || (typeof src.description === 'string' && src.description) || (typeof src.desc === 'string' && src.desc) || (typeof src.text === 'string' && src.text) || '',
      author: (typeof src.author === 'string' && src.author) || (typeof src.username === 'string' && src.username) || (typeof src.nickname === 'string' && src.nickname) || '',
    };
    if (parts.title || parts.body || parts.author) { st = parts; break; } // ytfix147 作者-only也保留
  }
  // TikTok 图文帖实测（2026-12-07）：通道载荷常缺作者，但链接本身带 @用户名——作者为空时
  // 拿它兜底（只兜底，载荷给了作者绝不覆盖）
  if (/tiktok\.com/i.test(url) && st && !st.author) {
    const hm = String(url).match(/\/@([^/?#]+)/);
    if (hm) { try { st.author = decodeURIComponent(hm[1]); } catch { st.author = hm[1]; } }
  }
  // Threads 撞登录墙时通道会把登录页素材当成果返回（假成功：买家存到登录页图还不自知，
  // 2026-12-06 验收实测）。命中登录页信号（静态资源域名的图 / 标题带"登录"）时整条按失败处理
  if (/(threads\.net|threads\.com)/i.test(url)) {
    const tTitle = st ? String(st.title || '') : '';
    if (media.some(m => /static\.cdninstagram\.com/i.test(m.url)) || /登录/.test(tTitle)) throw new Error('Threads 返回的是登录页，未拿到帖子内容');
  }
  // ytfix135: IG 时深扫载荷音轨随返回值带出(media 不动);无声预备兜底合流用
  const igAudioHit = /instagram\.com/i.test(url) ? igDeepAudioUrl(d) : null;
  if (/instagram\.com/i.test(url)) { try { const im = media.find(m => m.type === 'image' && m.role !== 'cover'); traceRecord({ platform: 'instagram', stage: 'ig-image', ok: !!im, w: (im && im.width) || 0, h: (im && im.height) || 0, detail: 'via=saver media=' + media.length }); } catch {} }
  const saverParts = st || {};
  if (/instagram\.com/i.test(url) && !saverParts.body && !saverParts.title) saverParts.body = strFieldDeep(d, ['caption_text', 'caption']);
  if (/instagram\.com/i.test(url) && !saverParts.author) saverParts.author = strFieldDeep(d, ['username']);
  return { media, text: makeText(saverParts, url), ...(igAudioHit ? { audioUrl: igAudioHit.url, audioSource: igAudioHit.source } : {}) };
}

// ===== 国内解析通道（TikHub）：抖音/小红书/快手/B站/微博/西瓜/头条/皮皮虾/知乎/公众号，失败自动回落到免费解析 =====
const TIKHUB_KEY = process.env.TIKHUB_KEY || '';
const TIKHUB_BASE = process.env.TIKHUB_BASE || 'https://api.tikhub.io';
const DOMESTIC_HOSTS = new RegExp(CN_HOST_SRC + '|xiaohongshu\\.com|xhslink\\.com|xhslink\\.cn|rednote\\.com', 'i');
// TikHub 的海外平台（Reddit/Lemon8/Telegram）：档位归属是海外（global），只是解析通道借 TikHub
// Telegram 的 t.me 不在 CN_TIER_HOSTS 里，channelOfUrl 自动归 global——国内版卡会被档位拦截（与 Reddit/Lemon8 同）
const TIKHUB_GLOBAL_HOSTS = /(reddit\.com|redd\.it|lemon8|t\.me|telegram\.me)/i;

async function tikhub(p) {
  capPaidGuard(String(p).split('?')[0]);
  ledgerNote('tikhub', String(p).split('?')[0]);
  let r;
  try { r = await fetch(TIKHUB_BASE + p, { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json' } }); }
  catch (e) { // ytfix40: 连接层错误自动重试 1 次（巡检 TikTok/Shorts 首测断连）；HTTP 错误不重试
    console.log('[tikhub] conn retry', String(p).split('?')[0], String(e && e.message || e).slice(0, 80));
    capPaidGuard(String(p).split('?')[0]); ledgerNote('tikhub', String(p).split('?')[0]);
    r = await fetch(TIKHUB_BASE + p, { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json' } });
  }
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || (d.code !== undefined && d.code !== 200)) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  diagCapture('tikhub ' + String(p).split('?')[0], d.data);
  return d.data;
}

// 公众号 wechat_mp/v2 系列是 POST + JSON 体（{url, raw}），与上面的 GET 助手同款错误处理
async function tikhubPost(p, bodyObj) {
  capPaidGuard(String(p).split('?')[0]);
  ledgerNote('tikhub', String(p).split('?')[0]);
  const doPost = () => fetch(TIKHUB_BASE + p, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj || {}),
  });
  let r;
  try { r = await doPost(); }
  catch (e) { console.log('[tikhub] conn retry', String(p).split('?')[0], String(e && e.message || e).slice(0, 80)); capPaidGuard(String(p).split('?')[0]); ledgerNote('tikhub', String(p).split('?')[0]); r = await doPost(); }
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || (d.code !== undefined && d.code !== 200)) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  diagCapture('tikhub ' + String(p).split('?')[0], d.data);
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

// ===== 正文提取（买家把帖子文案/正文备份到备忘录用）：只用各平台详情接口已经拿回的数据，不额外调接口。
// /api/parse 成功时附加 text {title, body, author, url, platform}；帖子没正文就不带这个字段，老版指令完全无感。
// 封面约定：只有封面 item 带 role:'cover'，其余 item 不带 role 字段（纯附加，不改条目/顺序/地址）。
function decodeEntities(s) {
  return String(s == null ? '' : s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = (e[1] === 'x' || e[1] === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10FFFF) { try { return String.fromCodePoint(code); } catch { return m; } }
      return m;
    }
    const named = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', laquo: '«', raquo: '»' };
    return Object.prototype.hasOwnProperty.call(named, e) ? named[e] : m;
  });
}

// 纯文本规整：统一换行、压掉多余空白、3+ 连续空行压成 2 行、首尾 trim（实体解码由调用方先做）
function normalizeText(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// 纯文本字段（标题/文案/简介等）：解码实体 + 规整
const toPlain = s => normalizeText(decodeEntities(typeof s === 'string' ? s : ''));

// HTML 正文转纯文本：先剥标签（已编码的 &lt; 不会被误剥），再解码实体、规整
function htmlToText(html) {
  if (typeof html !== 'string') return '';
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|table|section|article|blockquote|figure|figcaption)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizeText(decodeEntities(stripped));
}

// 按 Unicode 码点截断（不把 emoji 的代理对切一半）
function capStr(s, n) {
  if (!s) return '';
  const arr = Array.from(s);
  return arr.length > n ? arr.slice(0, n).join('').trimEnd() : s;
}

// 组装 text 字段：title/body 都为空（纯媒体帖）时返回 null，调用方就不带 text。
// parts.bodyIsHtml 为真时 body 按 HTML 转纯文本处理（微博/知乎/公众号/头条文章的正文）。
// ytfix61: YT封面实测(4样本) maxres/hq720同为1280x720上限,无更大档;hq720偶有更大字节(aqz 179KB vs108KB)
// 两档都探取字节大者,占位小图<=8KB排除,无720档退hqdefault
async function ytBestCover(vid){
  const probe = async (q) => {
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 4000);
      const cu = `https://i.ytimg.com/vi/${vid}/${q}.jpg`;
      let cr; try { cr = await fetch(cu, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctl.signal }); } finally { clearTimeout(to); }
      if (!cr.ok) return null;
      const buf = Buffer.from(await cr.arrayBuffer());
      return buf.length > 8000 ? { cu, len: buf.length } : null;
    } catch { return null; }
  };
  const top = (await Promise.all([probe('maxresdefault'), probe('hq720')])).filter(Boolean).sort((a, b) => b.len - a.len)[0];
  if (top) return top.cu;
  const sd = await probe('sddefault'); if (sd) return sd.cu;
  const hq = await probe('hqdefault'); return hq ? hq.cu : null;
}
function makeText(parts, url) {
  if (!parts) return null;
  let title = capStr(toPlain(parts.title), 500);
  const body = capStr(parts.bodyIsHtml ? htmlToText(parts.body) : toPlain(parts.body), 50000);
  const author = capStr(toPlain(parts.author), 200);
  // ytfix145: IG 等平台只有 caption 进 body、title 恒空——指令文件名读 text.title,
  // 恒空就落「未命名帖子」。标题回退正文首行,再回退作者;只有作者也保留 text
  // (platformCn 随之一起下发,不再整块为 null 丢平台名)。
  if (!title && body) title = capStr(body.split(/\r?\n/)[0].trim(), 500);
  if (!title && author) title = author;
  if (!title && !body && !author) return null;
  return { title, body, author, url: String(url || ''), platform: platformOf(url).id, platformCn: platformOf(url).name };
}

// 在详情数据里按候选字段名找第一个非空字符串（复用 deepFind 的递归查找）
function strField(node, keys) {
  for (const k of keys) { const v = deepFind(node, k); if (typeof v === 'string' && v.trim()) return v; }
  return '';
}

// 深版 strField：deepFind 命中第一个同名键就停——那个值可能是对象/空串（载荷里同名键不止一个时就漏了），
// 且默认深度只有 6。这里继续找，直到找到非空字符串为止，深度放宽到 10；keys 的顺序即优先级。
// 只给新修的几个提取器用，其他平台保持旧 strField 行为不变。
function strFieldDeep(node, keys, depth) {
  if (!node || (depth || 0) > 10) return '';
  if (Array.isArray(node)) { for (const n of node) { const r = strFieldDeep(n, keys, (depth || 0) + 1); if (r) return r; } return ''; }
  if (typeof node === 'object') {
    for (const k of keys) { const v = node[k]; if (typeof v === 'string' && v.trim()) return v; }
    for (const v of Object.values(node)) { const r = strFieldDeep(v, keys, (depth || 0) + 1); if (r) return r; }
  }
  return '';
}

// 字节系作者：user_info.name（西瓜/头条）
function bytedanceAuthor(data) {
  const ui = deepFind(data, 'user_info');
  if (ui && typeof ui === 'object') return ui.name || ui.nickname || ui.screen_name || '';
  return '';
}


// ===== 热门评论（ytfix31，Jn 2026-12-10 批准）：首批 8 平台，取一级评论前 20、按点赞降序 =====
// 设计口径：
// - 只在买家主动点「热门评论」时调用；每帖结果缓存 6 小时（Redis，内存兜底），错误/空结果不缓存。
// - 短链先免费跟随跳转抽帖子 ID；实在抽不到才补一次详情调用换 ID（抖音/TikTok/快手/B站），
// 补取与评论调用都走 tikhub() 统一记账，经营看板能看到评论花费。
// - 不为补标题/作者额外花钱：优先复用解析缓存里的 text，其次用评论载荷自带信息/链接里的作者名，
// 都没有就留空字符串（响应形状不变）。
// - 上游字段各平台不一，全部防御式取；文本统一去 HTML/实体/多余空白。
const COMMENT_PLATFORMS = new Set(['douyin', 'bilibili', 'weibo', 'kuaishou', 'tiktok', 'instagram', 'youtube', 'x']);
const COMMENT_CACHE_TTL_SEC = 6 * 3600;
const COMMENT_CACHE_OFF = process.env.MS_COMMENTS_CACHE === '0';
const commentCacheMem = new Map(); // key -> { payload, exp}

function commentCacheKey(platform, identity) {
// ytfix69: v1 缓存的是加附图之前的结果（6 小时），不换键部署后复测同一帖仍命中无图缓存；ytfix71 换 v4 同理（旧缓存无抖音/B站/X 附图）
return 'mediasaver:comments:v31:' // ytfix100: v30缓存了标题/作者为空的备忘录头,换键作废 + crypto.createHash('sha256').update(platform + '|' + identity).digest('hex');
}
async function commentCacheGet(key) {
if (COMMENT_CACHE_OFF) return null;
let raw = null;
if (USE_REDIS && redisReady) {
try { raw = await redisCmd(['GET', key]);} catch (e) { console.log('[comments-cache] redis get FAIL', e.message);}
}
if (!raw) {
const e = commentCacheMem.get(key);
if (e && e.exp > Date.now()) raw = e.payload;
else if (e) commentCacheMem.delete(key);
}
if (!raw) return null;
try {
const w = JSON.parse(raw);
if (!w ||!w.result ||!Array.isArray(w.result.comments) ||!w.result.comments.length) return null;
if (w.exp && Date.now() > w.exp) return null;
return w.result;
} catch { return null;}
}
function commentCacheSet(key, result) {
if (COMMENT_CACHE_OFF ||!result ||!Array.isArray(result.comments) ||!result.comments.length) return;
const payload = JSON.stringify({ t: Date.now(), exp: Date.now() + COMMENT_CACHE_TTL_SEC * 1000, result});
if (payload.length > 200 * 1024) return;
if (USE_REDIS && redisReady) {
redisCmd(['SET', key, payload, 'EX', String(COMMENT_CACHE_TTL_SEC)]).catch(e => console.log('[comments-cache] redis set FAIL', e.message));
return;
}
if (commentCacheMem.size > 500) commentCacheMem.clear();
commentCacheMem.set(key, { payload, exp: Date.now() + COMMENT_CACHE_TTL_SEC * 1000});
}

// 分享文案里抽第一条链接（与解析同款去尾随标点）
function commentUrlOf(raw) {
const m = String(raw || '').match(/https?:\/\/[^\s]+/);
return m? m[0].replace(/[。，！？、；：""''（）《》.,!?;:'")\]]+$/, ''): '';
}
function commentIdentityOf(url) {
let u = String(url || '');
try { const x = new URL(u); x.hash = ''; x.hostname = x.hostname.toLowerCase(); u = x.toString();} catch {}
return 'url:' + u;
}
// 免费跟随短链跳转（抖音/TikTok/快手/B站/微博短链）；失败原样返回，绝不抛错
async function commentResolveUrl(url) {
const ctl = new AbortController();
const to = setTimeout(() => ctl.abort(), 8000);
try {
const r = await fetch(url, {
redirect: 'follow',
headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'},
signal: ctl.signal,
});
if (r.url && r.url !== url) return r.url;
const body = await r.text().catch(() => '');
const m = body.match(/HREF="([^"]+)"/i) || body.match(/url=([^"'\s>]+)/i);
return m ? m[1] : url;
} catch { return url;}
finally { clearTimeout(to);}
}

function commentLikesOf(v) {
if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.round(v));
if (typeof v!== 'string') return 0;
const t = v.trim().replace(/,/g, '');
const m = t.match(/([\d.]+)\s*([万wWkKmM亿])?/);
if (!m) return 0;
let n = parseFloat(m[1]) || 0;
const unit = m[2] || '';
if (unit === '万' || unit === 'w' || unit === 'W') n *= 10000;
else if (unit === '亿') n *= 100000000;
else if (unit === 'k' || unit === 'K') n *= 1000;
else if (unit === 'm' || unit === 'M') n *= 1000000;
return Math.max(0, Math.round(n));
}
function commentTimeOf(v) {
if (v == null || v === '') return '';
if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
const ms = v > 1e12? v: v * 1000;
const d = new Date(ms);
return Number.isNaN(d.getTime())? '': d.toISOString();
}
const t = capStr(toPlain(String(v)), 80);
if (/^\d{10,13}$/.test(t)) return commentTimeOf(Number(t));
return t;
}
function commentAvatarOf(v) {
if (!v) return '';
if (typeof v === 'string') return /^https?:\/\//i.test(v)? v: (v.startsWith('//')? 'https:' + v: '');
if (Array.isArray(v)) { for (const x of v) { const u = commentAvatarOf(x); if (u) return u;} return '';}
if (typeof v === 'object') {
return commentAvatarOf(v.url_list || v.url || v.src || v.avatar_thumb || v.avatar_medium || v.avatar_larger || v.profile_pic_url || v.profile_image_url || v.avatar_hd || v.avatar || v.headUrl || v.authorHeadUrl || '');
}
return '';
}
function commentAuthorOf(user, fallback) {
if (typeof user === 'string') return capStr(toPlain(user), 200);
if (user && typeof user === 'object') {
const name = user.nickname || user.nick_name || user.name || user.screen_name || user.uname || user.full_name || user.username || user.unique_id || user.authorName || user.author_name || '';
if (typeof name === 'string' && name.trim()) return capStr(toPlain(name), 200);
}
return capStr(toPlain(fallback || ''), 200);
}
// ytfix71（2026-12-14 评论附图全平台审计）：ytfix67-70 的通用抓取漏了三种真实字段形状——
// 抖音/TikTok image_list[].origin_url.url_list（origin_url 不含 image 字样、url_list 是多 CDN 镜像只取首条）、
// B站 content.pictures[].img_src（常为 //i0.hdslb.com 无协议头）、X extended_entities.media[].media_url_https
// （collectXTweets 此前根本没把附图带出来）。纯图片无文字的评论此前也被 commentItem 直接丢弃，一并修。
// 快手/IG/YouTube 评论附图形状未实测：通用规则覆盖到哪算哪，不宣称已通。
function commentImagesOf(c) {
const out = []; const seen = new Map();
// ytfix91: 抖音同图多档 URL 文件名只差 ~tplv- 后缀(resize/crop/360p/download), 旧版按完整文件名去重堵不住重复,
// 且 url_list 取首条常是小档。改: 按 ~ 前核心 id 去重, 同 id 只留最高档(origin>普通>download>crop/thumb),
// url_list 内按档位打分选最佳(无 resize/crop、数字越大越好), 不改签名 URL 本身。
const coreId = x => (x.split('?')[0].split('/').pop() || x).split('~')[0];
const urlScore = x => { let sc = 0; const m = x.match(/(\d{3,4})p|resize:(\d+)|crop[^/]*:(\d+)/i); if (m) sc += Math.max(+(m[1]||0), +(m[2]||0), +(m[3]||0)); if (!/resize|crop|thumb|360p|480p/i.test(x)) sc += 5000; if (/origin|large|original/i.test(x)) sc += 3000; return sc; };
const bestOf = v => Array.isArray(v) ? v.filter(x => typeof x === 'string').sort((a,b) => urlScore(b)-urlScore(a))[0] : v;
const push = (u, tier) => {
if (typeof u !== 'string') return;
let x = u.trim();
if (x.startsWith('//')) x = 'https:' + x;
else if (/^http:\/\//i.test(x)) x = 'https://' + x.slice(7);
if (!/^https:\/\//i.test(x) || /\.(mp4|mov|m3u8)(\?|$)/i.test(x) || /watermark/i.test(x)) return;
const id = coreId(x); const rank = (tier||2)*100000 + urlScore(x);
if (seen.has(id)) { const i = seen.get(id); if (rank > out[i].rank) out[i] = {u:x, rank}; return; }
if (out.length >= 9) return;
seen.set(id, out.length); out.push({u:x, rank});
};
const IMG_KEY = /image|pic|photo|media|origin_url/i;
const walk = (node, depth, key, inImg) => {
if (!node || depth > 6 || out.length >= 9) return;
const ctx = inImg || IMG_KEY.test(key || '');
if (typeof node === 'string') { if (ctx && (/\.(jpe?g|png|webp|gif|heic)/i.test(node) || /^(image_list|images|pics|photos)$/i.test(key || ''))) push(node, /origin/i.test(key||'')?3:2); return; }
if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1, key, ctx); return; }
if (typeof node !== 'object') return;
const hasOrigin = !!(node.origin_url && typeof node.origin_url === 'object');
for (const [k, v] of Object.entries(node)) {
if (/avatar|profile_pic|head|icon|emoji|sticker|video_info/i.test(k)) continue;
// ytfix91: download/crop/thumb 不整支丢弃, 以低档入围, 同核心 id 时被 origin 顶掉; 只有低档时仍有图
if (/watermark/i.test(k)) continue; // 水印档任何情况不收
if (/^(img_src|img_url|image_url|pic_url|photo_url|media_url_https|media_url)$/i.test(k)) { push(bestOf(v), 2); continue; }
if (/^url_list$/i.test(k) && ctx) { push(bestOf(v), /origin/i.test(key||'')?3:/download/i.test(key||'')?1:/crop|thumb/i.test(key||'')?0:2); continue; }
if (/^(url|src|large|original|origin|big|full)$/i.test(k) && ctx) { push(bestOf(v), /large|original|origin|big|full/i.test(k)?3:2); continue; }
walk(v, depth + 1, k, ctx);
}
};
if (c && typeof c === 'object') {
for (const [k, v] of Object.entries(c)) {
if (/^(user|author|member|owner|avatar|reply_comment|sub_comment|child_comment)/i.test(k) || /sticker|emoji/i.test(k)) continue;
walk(v, 0, k, false);
}
}
const txt = c && typeof c === 'object' ? String(c.text_raw || c.text || (c.content && c.content.message) || '') : '';
for (const m of txt.matchAll(/https?:\/\/(?:t\.cn\/[A-Za-z0-9]+|[^\s]*sinaimg\.cn\/[^\s]+)/g)) push(m[0], 2);
return out.map(o => o.u.replace(/(sinaimg\.cn\/)\w+\//, '$1large/'));
}
function commentItem(author, text, likes, time, avatar, raw) {
const imgs = commentImagesOf(raw);
const clean = capStr(htmlToText(typeof text === 'string'? text: ''), 2000);
if (!clean && !imgs.length) return null;
const out = { author: capStr(toPlain(author || ''), 200), text: clean || '[图片]', likes: commentLikesOf(likes)};
const t = commentTimeOf(time);
if (t) out.time = t;
const a = commentAvatarOf(avatar);
if (a) out.avatar = a;
if (imgs.length) out.images = imgs;
return out;
}
function finalizeComments(list, limit) {
const seen = new Set();
const out = [];
for (const c of list || []) {
if (!c ||!c.text) continue;
const k = c.author + '\n' + c.text + '\n' + (c.time || '');
if (seen.has(k)) continue;
seen.add(k);
out.push(c);
}
// 稳定排序：点赞降序，同赞保持上游热度顺序
return out.map((c, i) => [c, i]).sort((a, b) => (b[0].likes - a[0].likes) || (a[1] - b[1])).map(x => x[0]).slice(0, limit || 20);
}
function asArray(v) { return Array.isArray(v)? v: [];}
function firstArrayOf(data, keys, depth) {
if (!data || typeof data !== 'object' || (depth || 0) > 3) return [];
for (const k of keys) if (Array.isArray(data[k])) return data[k];
// IG v2 等载荷会再嵌一层 data.data.items；只沿 data 键下钻，避免误抓无关数组
if (data.data && typeof data.data === 'object') return firstArrayOf(data.data, keys, (depth || 0) + 1);
return [];
}

// 抖音/TikTok 同系：data.comments[]，user.nickname / avatar_thumb.url_list / digg_count / create_time
function normalizeAwemeComments(data) {
const list = firstArrayOf(data, ['comments']);
// ytfix99: 抖音同系同坑 count20->50(补图逻辑共用normalizeAwemeComments); ytfix98: TikTok附图评论点赞常0/1, 按点赞截前20会截掉带图评论; count50同调用不加成本, 20名外带图补最多10条
const all = finalizeComments(list.map(c => {
if (!c || typeof c!== 'object') return null;
const user = c.user || {};
return commentItem(
commentAuthorOf(user),
c.text || c.content || '',
c.digg_count?? c.like_count?? c.likes,
c.create_time?? c.created_at,
user.avatar_thumb || user.avatar_medium || user.avatar_larger || user.avatar || c.avatar, c
);
}), 50);
return [...all.slice(0,20), ...all.slice(20).filter(c=>c.images&&c.images.length).slice(0,10)];
}
// B站：data.replies[]（+ top_replies 置顶），member.uname/avatar，content.message，like，ctime
function normalizeBilibiliComments(data) {
const root = (data && data.data && (Array.isArray(data.data.replies) || Array.isArray(data.data.top_replies)))? data.data: data;
const list = [...asArray(root && root.top_replies),...asArray(root && root.replies)];
return finalizeComments(list.map(c => {
if (!c || typeof c!== 'object') return null;
const member = c.member || {};
const content = c.content || {};
return commentItem(
commentAuthorOf(member),
typeof content === 'string'? content: (content.message || c.message || ''),
c.like?? c.like_count,
c.ctime?? c.created_at,
member.avatar || c.avatar, { pictures: content.pictures || [] }
);
}));
}
// 深挖评论形对象（ytfix33）：上游形状与预期不一时兜底——递归找带 text+user 的对象，
// 排除帖子本体（pageData/caption 类带长正文但无 like_counts 的不算评论靠 like 字段区分太脆，
// 这里要求对象同时有 user 且有 like 类字段或 floor_number/created_at 之一）。
function collectCommentLike(node, out, depth) {
if (!node || (depth || 0) > 8 || out.length >= 200) return;
if (Array.isArray(node)) { for (const n of node) collectCommentLike(n, out, (depth || 0) + 1); return; }
if (typeof node !== 'object') return;
const c = (node.node && typeof node.node === 'object') ? node.node : node;
const text = typeof c.text === 'string' ? c.text : (typeof c.text_raw === 'string' ? c.text_raw : '');
const hasUser = !!(c.user && typeof c.user === 'object');
const hasLike = c.like_counts !== undefined || c.like_count !== undefined || c.comment_like_count !== undefined || c.likes !== undefined || c.digg_count !== undefined;
if (text && hasUser && (hasLike || c.floor_number !== undefined) && !c.is_caption) { out.push(c); return; }
for (const v of Object.values(node)) collectCommentLike(v, out, (depth || 0) + 1);
}
// 微博 app：data.items[].data；web_v2：data[] / data.comments[]。user.screen_name/name，text/text_raw，like_counts，created_at
// ytfix33：app 通道线上对普通帖 422（与解析侧 app 不稳同源），fetchHotComments 已加 web_v2 兜底；
// 这里再加深挖兜底，web_v2 形状未知时也能捞到评论形对象。
function normalizeWeiboComments(data) {
let list = [];
if (Array.isArray(data)) list = data;
else if (data && Array.isArray(data.items)) list = data.items.map(x => (x && x.data && typeof x.data === 'object') ? x.data : x);
else if (data && Array.isArray(data.data)) list = data.data;
else if (data && data.data && Array.isArray(data.data.items)) list = data.data.items.map(x => (x && x.data && typeof x.data === 'object') ? x.data : x);
else if (data && Array.isArray(data.comments)) list = data.comments;
else if (data && data.data && Array.isArray(data.data.comments)) list = data.data.comments;
let out = finalizeComments(list.map(c => {
if (!c || typeof c !== 'object') return null;
const cc = (c.data && typeof c.data === 'object' && (c.data.text || c.data.text_raw)) ? c.data : c;
const user = cc.user || {};
return commentItem(
commentAuthorOf(user),
cc.text_raw || cc.text || '',
cc.like_counts ?? cc.like_count ?? cc.likes,
cc.created_at,
user.profile_image_url || user.avatar_hd || user.avatar_large || user.avatar || cc.avatar, cc
);
}));
if (!out.length) {
const deep = [];
collectCommentLike(data, deep, 0);
out = finalizeComments(deep.map(c => {
const user = c.user || {};
return commentItem(commentAuthorOf(user), c.text_raw || c.text || '', c.like_counts ?? c.like_count ?? c.likes, c.created_at, user.profile_image_url || user.avatar_hd || user.avatar_large || user.avatar || c.avatar, c);
}));
}
return out;
}
// 快手：data.rootComments[]，字段名 app/web 不一，防御式全候选
function normalizeKuaishouComments(data) {
const root = (data && data.data && Array.isArray(data.data.rootComments))? data.data: data;
const list = asArray(root && root.rootComments).length? root.rootComments: firstArrayOf(root, ['comments', 'commentList', 'list']);
return finalizeComments(list.map(c => {
if (!c || typeof c!== 'object') return null;
const user = c.author || c.user || c.userInfo || {};
return commentItem(
commentAuthorOf(user, c.authorName || c.author_name || c.userName || c.user_name || c.nickname || c.name || ''),
c.content || c.text || c.comment || '',
c.likeCount?? c.likedCount?? c.like_count?? c.likes?? c.digg_count,
c.timestamp?? c.time?? c.createTime?? c.created_at?? c.create_time,
c.authorHeadUrl || c.headUrl || c.avatar || c.authorAvatar || user.headUrl || user.avatar || user.profile_pic_url, c
);
}));
}
// Instagram v2：data.items[]（或 data.data.items[]），user.username，comment_like_count，created_at
// ytfix33：线上 Reel 样本 popular 返回 0 条——形状可能嵌 edges/node 或 comments 键，
// 先按已知形状取，空则深挖评论形对象（排除 caption 本体）；fetchHotComments 另有 recent/v3 兜底链。
function normalizeInstagramComments(data) {
let list = firstArrayOf(data, ['items', 'comments']);
if (!list.length && data && typeof data === 'object') {
const edges = (data.edges && Array.isArray(data.edges)) ? data.edges
: (data.data && Array.isArray(data.data.edges)) ? data.data.edges
: (data.comments && Array.isArray(data.comments.edges)) ? data.comments.edges : null;
if (edges) list = edges.map(e => (e && e.node && typeof e.node === 'object') ? e.node : e);
}
const mapOne = c => {
if (!c || typeof c !== 'object' || c.is_caption) return null;
const cc = (c.node && typeof c.node === 'object') ? c.node : c;
const user = cc.user || cc.owner || {};
const text = typeof cc.text === 'string' ? cc.text : (cc.text && typeof cc.text.text === 'string' ? cc.text.text : '');
return commentItem(
commentAuthorOf(user),
text,
cc.comment_like_count ?? cc.like_count ?? cc.likes,
cc.created_at_utc ?? cc.created_at,
user.profile_pic_url || user.avatar || cc.avatar, cc
);
};
let out = finalizeComments(list.map(mapOne));
if (!out.length) {
const deep = [];
collectCommentLike(data, deep, 0);
out = finalizeComments(deep.map(mapOne));
}
return out;
}
// YouTube web_v2 need_format：data.comments[]，content / like_count(字符串) / published_time / author.display_name
function normalizeYoutubeComments(data) {
const list = firstArrayOf(data, ['comments']);
return finalizeComments(list.map(c => {
if (!c || typeof c!== 'object') return null;
const author = c.author || {};
return commentItem(
typeof author === 'string'? author: (author.display_name || author.name || author.channel_name || ''),
c.content || c.text || '',
c.like_count?? c.likes,
c.published_time || c.created_at,
(author && typeof author === 'object')? (author.avatar_url || author.avatar_thumbnails): c.avatar, c
);
}));
}
// X web：timeline 指令里深挖 tweet 对象（legacy.full_text + core.user_results），排除原帖；
// ytfix71: X 评论附图在 legacy.extended_entities.media[]（type=photo，media_url_https），
// entities.media 只有首图作兜底；视频/GIF 的 media_url_https 是封面帧，不当附图带。
// pbs.twimg 原图档 name=orig（与解析侧 X 取图口径一致）。
function xCommentImagesOf(src) {
const out = []; const seen = new Set();
const lists = [];
if (src && src.extended_entities && Array.isArray(src.extended_entities.media)) lists.push(src.extended_entities.media);
if (src && src.entities && Array.isArray(src.entities.media)) lists.push(src.entities.media);
if (src && Array.isArray(src.media)) lists.push(src.media);
for (const list of lists) for (const m of list) {
if (!m || typeof m !== 'object') continue;
if (m.type && m.type !== 'photo') continue;
let u = m.media_url_https || m.media_url || '';
if (typeof u !== 'string' || !u) continue;
if (/pbs\.twimg\.com\/media\//i.test(u) && !/[?&]name=/i.test(u)) u += (u.includes('?') ? '&' : '?') + 'name=orig';
if (!seen.has(u) && out.length < 9) { seen.add(u); out.push(u); }
}
return out;
}
function collectXTweets(node, out, depth) {
if (!node || (depth || 0) > 12 || out.length >= 200) return;
if (Array.isArray(node)) { for (const n of node) collectXTweets(n, out, (depth || 0) + 1); return;}
if (typeof node!== 'object') return;
const legacy = node.legacy;
if (legacy && typeof legacy === 'object' && typeof legacy.full_text === 'string') {
const userLegacy = node.core && node.core.user_results && node.core.user_results.result && node.core.user_results.result.legacy;
out.push({
id: String(legacy.id_str || node.rest_id || ''),
text: legacy.full_text,
likes: legacy.favorite_count,
time: legacy.created_at,
author: userLegacy? (userLegacy.name || userLegacy.screen_name || ''): '',
avatar: userLegacy? userLegacy.profile_image_url_https: '',
images: xCommentImagesOf(legacy),
});
return; // 不再往推文内部挖，避免引用推文混入
}
if (typeof node.full_text === 'string' || (typeof node.text === 'string' && (node.user || node.author))) {
const user = node.user || node.author || {};
out.push({
id: String(node.id_str || node.id || ''),
text: node.full_text || node.text || '',
likes: node.favorite_count?? node.like_count?? node.likes,
time: node.created_at,
author: commentAuthorOf(user, node.author_name || ''),
avatar: (user && typeof user === 'object')? (user.profile_image_url_https || user.profile_image_url || user.avatar): node.avatar,
images: xCommentImagesOf(node),
});
return;
}
for (const v of Object.values(node)) collectXTweets(v, out, (depth || 0) + 1);
}
function normalizeXComments(data, tweetId) {
const tweets = [];
collectXTweets(data, tweets, 0);
const original = tweets.find(t => t.id && t.id === String(tweetId)) || null;
const comments = finalizeComments(tweets.filter(t =>!t.id || t.id!== String(tweetId)).map(t => commentItem(t.author, t.text, t.likes, t.time, t.avatar, { images: t.images || [] })));
return { comments, original};
}

// 解析缓存里现成的帖子文案（买家刚存过媒体时命中，零成本补标题/作者）
// ytfix100: 旧版只试 farmat='' 一把键,指令解析带档位(如1080)时键对不上必空;改试全部档位键
// + postMeta备忘(解析时存的标题/作者,30天)。仍零付费调用。
async function commentPostFromParseCache(url, platform, postRef, altUrl) {
try {
const meta = await postMetaGet(url, platform, postRef);
if (meta.title || meta.author) return meta;
if (altUrl && altUrl !== url) { const m2 = await postMetaGet(altUrl, platform, postRef); if (m2.title || m2.author) return m2; }
const farmats = ['', '1080', '720', '2160', '1440', '480', '360', '240', '144', 'mp3'];
for (const u of [...new Set([url, altUrl].filter(Boolean))]) {
for (const f of farmats) {
const hit = await parseCacheGet(parseCacheKey(u, f, platform)).catch(() => null);
if (hit && hit.text && (hit.text.title || hit.text.body || hit.text.author)) {
return { title: capStr(toPlain(hit.text.title || hit.text.body || ''), 500), author: capStr(toPlain(hit.text.author || ''), 200)};
}
}
}
} catch {}
return { title: '', author: ''};
}
// ytfix100: 免费OG兜底补备忘录头——评论分支在解析前跑,缓存/meta都没有时抓帖子页og:title/author;
// 只在标题或作者缺失时抓一次(4s超时,失败静默留空),不花付费调用、不动成本。通用站名不冒充标题。
async function commentPostFromOg(platform, url) {
try {
if (!/^https?:\/\//i.test(url)) return { title: '', author: '' };
const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 4000);
let html = '';
try {
const r = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' } });
if (!r.ok) return { title: '', author: '' };
html = (await r.text()).slice(0, 600000);
} finally { clearTimeout(to); }
const metaOf = (names) => {
for (const n of names) {
const re1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + n.replace(/[:]/g, '\\:') + '["\'][^>]*content=["\']([^"\']+)["\']', 'i');
const re2 = new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\']' + n.replace(/[:]/g, '\\:') + '["\']', 'i');
const m = html.match(re1) || html.match(re2);
if (m && m[1].trim()) return capStr(htmlToText(m[1]), 500);
}
return '';
};
let title = metaOf(['og:title', 'twitter:title']);
if (!title) { const tm = html.match(/<title[^>]*>([^<]+)<\/title>/i); if (tm) title = capStr(htmlToText(tm[1]), 500); }
title = title.replace(/\s*[-_|]\s*(抖音|哔哩哔哩|bilibili|微博|快手|TikTok|Instagram|YouTube|X|哔哩哔哩弹幕视频网).*$/i, '').trim();
if (/^(抖音|哔哩哔哩|bilibili|微博|快手|tiktok|instagram|youtube|x|登录|验证码|安全验证)$/i.test(title)) title = '';
let author = metaOf(['author', 'og:video:actor', 'twitter:creator']);
author = author.replace(/^@/, '').trim();
if (/^(抖音|哔哩哔哩|bilibili|微博|快手|tiktok|instagram|youtube)$/i.test(author)) author = '';
// B站页内嵌JSON的owner.name / 抖音desc+nickname(免费页里现成,OG缺失时补)
if (!author) { const m = html.match(/"owner"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"]{1,60})"/); if (m) author = capStr(htmlToText(m[1]), 200); }
if (!title && platform === 'douyin') { const m = html.match(/"desc"\s*:\s*"([^"]{2,200})"/); if (m) { try { title = capStr(toPlain(JSON.parse('"' + m[1] + '"')), 500); } catch {} } }
if (!author && platform === 'douyin') { const m = html.match(/"nickname"\s*:\s*"([^"]{1,60})"/); if (m) { try { author = capStr(toPlain(JSON.parse('"' + m[1] + '"')), 200); } catch {} } }
return { title, author: capStr(author, 200) };
} catch { return { title: '', author: '' }; }
}
function commentAuthorFromUrl(platform, url) {
let m = null;
if (platform === 'tiktok' || platform === 'instagram' || platform === 'youtube') m = String(url).match(/\/@([^/?#]+)/);
else if (platform === 'x') m = String(url).match(/(?:x|twitter)\.com\/([^/?#]+)\/status/i);
if (!m) return '';
try { return capStr(decodeURIComponent(m[1]), 200);} catch { return capStr(m[1], 200);}
}

// 短链抽不到 ID 时的详情补取：只换 ID + 标题/作者，失败抛错由上层净化
async function commentDetailFallback(platform, url) {
if (platform === 'douyin') {
const data = await tikhub('/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
const aw = (data && (data.aweme_detail || (data.data && data.data.aweme_detail))) || deepFindWhere(data, o => o && typeof o === 'object' && o.aweme_id && (o.desc || o.video || o.image_post_info));
if (!aw ||!aw.aweme_id) throw new Error('抖音详情未返回作品ID');
return { id: String(aw.aweme_id), title: capStr(toPlain(aw.desc || ''), 500), author: commentAuthorOf(aw.author || {})};
}
if (platform === 'tiktok') {
const data = await tikhub('/api/v1/tiktok/app/v3/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
const aw = (data && (data.aweme_detail || (data.data && data.data.aweme_detail))) || deepFindWhere(data, o => o && typeof o === 'object' && o.aweme_id && (o.desc || o.video || o.image_post_info));
if (!aw ||!aw.aweme_id) throw new Error('TikTok详情未返回作品ID');
return { id: String(aw.aweme_id), title: capStr(toPlain(aw.desc || ''), 500), author: commentAuthorOf(aw.author || {})};
}
if (platform === 'kuaishou') {
const data = await tikhub('/api/v1/kuaishou/web/fetch_one_video_by_url?url=' + encodeURIComponent(url));
const photo = (data && (data.photo || (data.data && data.data.photo))) || deepFindWhere(data, o => o && typeof o === 'object' && (o.photoId || o.photo_id) && (o.caption || o.userName || o.manifest || o.mainMvUrls));
const id = photo && (photo.photoId || photo.photo_id || photo.id);
if (!id) throw new Error('快手详情未返回作品ID');
return { id: String(id), title: capStr(toPlain(photo.caption || photo.description || ''), 500), author: commentAuthorOf(photo, photo.userName || photo.user_name || '')};
}
if (platform === 'bilibili') {
const data = await tikhub('/api/v1/bilibili/web/fetch_one_video_v3?url=' + encodeURIComponent(url));
const dd = (data && (data.data || data)) || {};
const bvid = dd.bvid || deepFind(data, 'bvid');
if (!bvid) throw new Error('B站详情未返回BV号');
const owner = (dd.owner && typeof dd.owner === 'object')? dd.owner: (deepFind(dd, 'owner') || {});
return { id: String(bvid), title: capStr(toPlain(dd.title || ''), 500), author: commentAuthorOf(owner || {})};
}
throw new Error('该平台无详情补取');
}

// 微博 mid（base62 短码，如 Qab1Cd2Ef）→ 数字 status_id：4 字符一组分段换算（官方算法）。
// 纯数字原样返回；换算失败原样返回（上游也可能认 mid，交给兜底链）。
function weiboStatusIdOf(raw) {
const t = String(raw || '').trim();
if (!t || /^\d+$/.test(t)) return t;
if (!/^[0-9A-Za-z]{5,12}$/.test(t)) return t;
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
let out = '';
let rest = t;
while (rest.length > 4) {
const chunk = rest.slice(-4);
rest = rest.slice(0, -4);
let n = 0;
for (const ch of chunk) { const v = ALPHABET.indexOf(ch); if (v < 0) return t; n = n * 62 + v; }
out = String(n).padStart(7, '0') + out;
}
let n = 0;
for (const ch of rest) { const v = ALPHABET.indexOf(ch); if (v < 0) return t; n = n * 62 + v; }
return String(n) + out;
}
// 各平台帖子 ID 抽取；返回 { id, kind}，kind 区分微博视频对象等特殊形态
function commentPostIdOf(platform, url) {
const u = String(url || '');
let m = null;
if (platform === 'douyin' || platform === 'tiktok') {
m = u.match(/\/(?:video|note|share\/video|share\/note)\/(\d{10,})/) || u.match(/[?&](?:modal_id|aweme_id|item_id|video_id)=(\d{10,})/);
return m? { id: m[1], kind: 'aweme'}: null;
}
if (platform === 'bilibili') {
m = u.match(/BV[0-9A-Za-z]{10}/);
if (m) return { id: m[0], kind: 'bv'};
m = u.match(/\/video\/av(\d+)/i) || u.match(/[?&]aid=(\d+)/);
return m? { id: m[1], kind: 'av'}: null;
}
if (platform === 'weibo') {
let uu = u;
try { uu = decodeURIComponent(u); } catch {}
m = uu.match(/\/tv\/show\/([0-9A-Za-z]+(?::[0-9A-Za-z]+)?)/);
if (m) return { id: m[1].includes(':') ? m[1] : '1034:' + m[1], kind: 'video_oid'};
m = uu.match(/\/(?:status|statuses|detail)\/([0-9A-Za-z]+)/) || uu.match(/weibo\.(?:com|cn)\/\d+\/([0-9A-Za-z]+)/) || uu.match(/[?&](?:id|status_id|mid)=([0-9A-Za-z]+)/);
if (m && !/^(detail|status|statuses|video|tv|hot|search|discover|home)$/i.test(m[1])) return { id: weiboStatusIdOf(m[1]), kind: 'status'};
return null;
}
if (platform === 'kuaishou') {
m = u.match(/\/(?:short-video|photo|video)\/([0-9A-Za-z_-]{6,})/) || u.match(/[?&](?:photoId|photo_id|shareObjectId)=([0-9A-Za-z_-]{6,})/);
return m? { id: m[1], kind: 'photo'}: null;
}
if (platform === 'instagram') {
m = u.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
return m? { id: m[1], kind: 'code'}: { id: u, kind: 'url'};
}
if (platform === 'youtube') {
m = u.match(/[?&]v=([A-Za-z0-9_-]{11})/) || u.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) || u.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
return m? { id: m[1], kind: 'video'}: null;
}
if (platform === 'x') {
m = u.match(/\/status(?:es)?\/(\d{5,})/);
return m? { id: m[1], kind: 'tweet'}: null;
}
return null;
}

// ytfix69: 微博评论附图在正文里是 t.cn 短链，跳转目标才是 sinaimg 小图档（实测 440×587）；
// 服务器先跟随跳转、换 large 大图档再回给指令，否则指令直下短链只能拿到小图。
// 跳转到非图片（文章等普通链接）就剔除，不让指令把网页当图片下；跟随失败保留原短链，手机端仍可直下。
async function resolveCommentImageLinks(comments) {
let incomplete = false;
const jobs = [];
for (const c of comments || []) {
if (!c || !Array.isArray(c.images) || !c.images.length) continue;
const imgLinks = [];
c.images.forEach((u, i) => {
if (!/^https?:\/\/t\.cn\//i.test(u)) return;
jobs.push((async () => {
const final = await commentResolveUrl(u);
if (!final || final === u) { incomplete = true; return; } // 跟随失败：保留原短链，且不缓存，下次重试
if (/photo\.weibo\.com\//i.test(final)) {
try {
let html = '';
for (let attempt = 0; attempt < 3 && !html.includes('sinaimg'); attempt++) {
const r = await fetch(final, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Referer': 'https://m.weibo.cn/' } });
html = await r.text();
}
console.log('[comment-img]', final.slice(0, 80), html.includes('sinaimg') ? 'ok' : 'no-sinaimg ' + html.slice(0, 120));
const m = html.replace(/\\\//g, '/').match(/https?:\/\/[^"'\s<>]*sinaimg\.cn\/[^"'\s<>]+/i);
if (m) { c.images[i] = m[0].replace(/&(quot|amp);.*$/, '').replace(/[),.;]+$/, '').replace(/(sinaimg\.cn\/)\w+\//, '$1large/'); imgLinks.push(u); }
else { c.images[i] = ''; incomplete = true; }
} catch { c.images[i] = ''; incomplete = true; }
}
else if (/sinaimg\.cn\//i.test(final)) { c.images[i] = final.replace(/(sinaimg\.cn\/)\w+\//, '$1large/'); imgLinks.push(u); }
else if (/\.(jpe?g|png|webp|gif|heic)(\?|$)/i.test(final)) { c.images[i] = final; imgLinks.push(u); }
else c.images[i] = ''; // 普通链接，不是附图
})());
});
c._imgLinks = imgLinks;
}
if (jobs.length) await Promise.all(jobs);
for (const c of comments || []) {
if (!c) continue;
if (Array.isArray(c.images)) {
c.images = [...new Set(c.images.filter(Boolean))];
if (!c.images.length) delete c.images;
}
if (c._imgLinks && c._imgLinks.length && typeof c.text === 'string') {
for (const u of c._imgLinks) c.text = c.text.split(u).join('');
c.text = c.text.replace(/\s+/g, ' ').trim() || '[图片]';
}
delete c._imgLinks;
}
return incomplete;
}

async function fetchHotComments(platform, rawUrl) {
const inputUrl = commentUrlOf(rawUrl);
if (!inputUrl) { const e = new Error('链接格式不对'); e.buyer = '链接格式不对，请粘贴完整的分享链接'; throw e;}
if (!COMMENT_PLATFORMS.has(platform)) { const e = new Error('unsupported comments platform: ' + platform); e.buyer = '这个平台的评论暂时存不了，换个平台试试'; throw e;}

let url = inputUrl;
let postRef = commentPostIdOf(platform, url);
// 短链/无 ID：先免费跟随跳转再抽一次
if (!postRef || postRef.kind === 'url') {
const resolved = await commentResolveUrl(url);
if (resolved && resolved!== url) {
const ref2 = commentPostIdOf(platform, resolved);
if (ref2 && ref2.kind!== 'url') { url = resolved; postRef = ref2;}
else if (platform === 'instagram') url = resolved;
}
}

const urlKey = commentCacheKey(platform, commentIdentityOf(inputUrl));
let idKey = postRef? commentCacheKey(platform, postRef.kind + ':' + postRef.id): '';
// 缓存先行：ID 键优先，其次原始链接键（短链别名）
for (const key of [idKey, urlKey]) {
if (!key) continue;
const hit = await commentCacheGet(key);
if (hit) { ledgerMarkCacheHit(); return rewriteCommentImgProxy(hit);}
}

let detailMeta = { title: '', author: ''};
if (!postRef || postRef.kind === 'url') {
if (platform === 'instagram') {
postRef = { id: url, kind: 'url'};
} else if (['douyin', 'tiktok', 'kuaishou', 'bilibili'].includes(platform)) {
const d = await commentDetailFallback(platform, url);
postRef = { id: d.id, kind: platform === 'bilibili'? 'bv': platform === 'kuaishou'? 'photo': 'aweme'};
detailMeta = { title: d.title || '', author: d.author || ''};
idKey = commentCacheKey(platform, postRef.kind + ':' + postRef.id);
const hit = await commentCacheGet(idKey);
if (hit) { ledgerMarkCacheHit(); commentCacheSet(urlKey, hit); return rewriteCommentImgProxy(hit);}
} else {
const e = new Error('链接里没找到帖子ID: ' + platform); e.buyer = '链接格式不对，请粘贴完整的分享链接'; throw e;
}
}

const cachedPost = await commentPostFromParseCache(inputUrl, platform, postRef, url);
let title = detailMeta.title || cachedPost.title || '';
let author = detailMeta.author || cachedPost.author || '';
let comments = [];

if (platform === 'douyin') {
const data = await tikhub('/api/v1/douyin/app/v3/fetch_video_comments?aweme_id=' + encodeURIComponent(postRef.id) + '&cursor=0&count=50');
comments = normalizeAwemeComments(data);
} else if (platform === 'tiktok') {
const data = await tikhub('/api/v1/tiktok/app/v3/fetch_video_comments?aweme_id=' + encodeURIComponent(postRef.id) + '&cursor=0&count=50');
comments = normalizeAwemeComments(data);
} else if (platform === 'bilibili') {
const q = postRef.kind === 'av'? 'av_id=' + encodeURIComponent(postRef.id): 'bv_id=' + encodeURIComponent(postRef.id);
const data = await tikhub('/api/v1/bilibili/app/fetch_video_comments?' + q + '&mode=3&next_offset=1');
comments = normalizeBilibiliComments(data);
if (!author) {
const upper = data && (data.upper || (data.data && data.data.upper));
if (upper && typeof upper === 'object') author = commentAuthorOf(upper);
}
} else if (platform === 'weibo') {
// ytfix33：app 通道线上对普通帖直接失败（422 净化），与解析侧 app 不稳同源——
// app 失败/空 → web_v2 fetch_post_comments 兜底；video_oid 失败/空 → app status 兜底。
// 封顶拦截（capBlocked）不兜底、不多花。两条都失败才抛（抛第一条的错，日志可查）。
let firstErr = null; let anyOk = false;
const tryWeibo = async (fn) => {
try { const r = await fn(); anyOk = true; if (r && r.length) return r; if (!firstErr) firstErr = new Error('微博评论上游返回空'); return null; }
catch (e) { if (e && e.capBlocked) throw e; if (!firstErr) firstErr = e; return null; }
};
if (postRef.kind === 'video_oid') {
comments = await tryWeibo(async () => normalizeWeiboComments(await tikhub('/api/v1/weibo/web_v2/fetch_video_comments?oid=' + encodeURIComponent(postRef.id) + '&count=20&max_id='))) || [];
if (!comments.length) {
const suffix = String(postRef.id).split(':').pop();
if (/^\d{10,}$/.test(suffix)) {
comments = await tryWeibo(async () => normalizeWeiboComments(await tikhub('/api/v1/weibo/app/fetch_status_comments?status_id=' + encodeURIComponent(suffix) + '&sort_type=0'))) || [];
}
}
} else {
let appData = null;
comments = await tryWeibo(async () => { appData = await tikhub('/api/v1/weibo/app/fetch_status_comments?status_id=' + encodeURIComponent(postRef.id) + '&sort_type=0'); return normalizeWeiboComments(appData); }) || [];
if (appData) {
const pageData = appData.pageData || (appData.data && appData.data.pageData);
if (pageData && typeof pageData === 'object') {
if (!title) title = capStr(htmlToText(pageData.text || pageData.title || ''), 500);
if (!author && pageData.user) author = commentAuthorOf(pageData.user);
}
}
if (!comments.length) {
comments = await tryWeibo(async () => normalizeWeiboComments(await tikhub('/api/v1/weibo/web_v2/fetch_post_comments?id=' + encodeURIComponent(postRef.id) + '&count=20&max_id='))) || [];
}
}
if (!comments.length && !anyOk && firstErr) throw firstErr;
} else if (platform === 'kuaishou') {
const data = await tikhub('/api/v1/kuaishou/app/fetch_video_comment?photo_id=' + encodeURIComponent(postRef.id));
comments = normalizeKuaishouComments(data);
} else if (platform === 'instagram') {
// ytfix33：Reel 样本 popular 返回 0 条——popular 空/失败 → recent → v3 popular 兜底链，
// 只在空/失败时多花（v2 $0.002、v3 $0.008）；封顶拦截不兜底。三条都空 = 真没评论（或评论关闭）。
let firstErr = null; let anyOk = false;
const igCaptionOf = (data) => {
const caption = deepFind(data, 'caption');
if (caption && typeof caption === 'object') {
if (!title && typeof caption.text === 'string') title = capStr(toPlain(caption.text), 500);
if (!author && caption.user) author = commentAuthorOf(caption.user);
}
};
const tryIg = async (path) => {
try { const data = await tikhub(path); anyOk = true; igCaptionOf(data); const r = normalizeInstagramComments(data); if (r.length) return r; return null; }
catch (e) { if (e && e.capBlocked) throw e; if (!firstErr) firstErr = e; return null; }
};
comments = await tryIg('/api/v1/instagram/v2/fetch_post_comments?code_or_url=' + encodeURIComponent(postRef.id) + '&sort_by=popular') || [];
if (!comments.length) comments = await tryIg('/api/v1/instagram/v2/fetch_post_comments?code_or_url=' + encodeURIComponent(postRef.id) + '&sort_by=recent') || [];
if (!comments.length && postRef.kind === 'code') comments = await tryIg('/api/v1/instagram/v3/get_post_comments?code=' + encodeURIComponent(postRef.id) + '&sort_order=popular') || [];
// 三条全失败才抛错；任一条成功返回空 = 评论关闭/无评论，正常回空列表
if (!comments.length && !anyOk && firstErr) throw firstErr;
} else if (platform === 'youtube') {
const data = await tikhub('/api/v1/youtube/web_v2/get_video_comments?video_id=' + encodeURIComponent(postRef.id) + '&sort_by=top&need_format=true');
comments = normalizeYoutubeComments(data);
} else if (platform === 'x') {
const data = await tikhub('/api/v1/twitter/web/fetch_post_comments?tweet_id=' + encodeURIComponent(postRef.id));
const r = normalizeXComments(data, postRef.id);
comments = r.comments;
if (r.original) {
if (!title) title = capStr(toPlain(r.original.text || ''), 500);
if (!author) author = r.original.author || '';
}
}

if (!author) author = commentAuthorFromUrl(platform, url) || '';
// ytfix100: 头仍缺时免费OG兜底(一次抓页);拿到就存meta,同帖下次零抓取
if (!title || !author) {
const og = await commentPostFromOg(platform, url);
if (!title && og.title) title = og.title;
if (!author && og.author) author = og.author;
if (title || author) postMetaSet(inputUrl, platform, { title, author });
}
const imgIncomplete = await resolveCommentImageLinks(comments);
// ytfix90: 验图与 img-proxy 同一套判定(占位图剔除)+Referer 按图床选(旧版写死微博, B站/X 附图可能被误杀); 验图剔掉任何一张不缓存
let verifyDropped = false;
await Promise.all((comments||[]).map(async c=>{ if(c&&Array.isArray(c.images)){ const checks=await Promise.all(c.images.map(async u=>{
  const rule = imgProxyRuleFor(u);
  const referer = /tiktokcdn/i.test(u) ? 'https://www.tiktok.com/' : rule ? rule.referer : (/douyin|toutiao|byteimg|pstatp/i.test(u) ? 'https://www.douyin.com/' : /hdslb|bilibili/i.test(u) ? 'https://www.bilibili.com/' : /twimg/i.test(u) ? 'https://x.com/' : /kuaishou|kwai|yximgs/i.test(u) ? 'https://www.kuaishou.com/' : 'https://www.google.com/');
  const cands = [u];
  if (rule) { const lg = weiboLargestUrl(u); if (lg !== u) cands.unshift(lg); if (/\/large\//i.test(cands[0])) { cands.push(cands[0].replace(/\/large\//i,'/mw1024/')); cands.push(cands[0].replace(/\/large\//i,'/orh1080/')); } }
  for (const cand of [...new Set(cands)]) {
    try {
      const ctl=new AbortController(); const to=setTimeout(()=>ctl.abort(),5000);
      let r; try { r=await fetch(cand,{signal:ctl.signal,redirect:'follow',headers:{Referer:referer,Range:'bytes=0-0','User-Agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'}}); } finally { clearTimeout(to); }
      const ct=(r.headers.get('content-type')||'').toLowerCase();
      const placeholder=/\/images\/default_/i.test(r.url||'');
      try { if (r.body) await r.body.cancel(); } catch {}
      if (r.ok && ct.startsWith('image/') && !placeholder) return u;
    } catch {}
  }
  verifyDropped = true; return null;
})); c.images=checks.filter(Boolean); } }));
const result = {
platform,
post: { title: capStr(toPlain(title), 500), author: capStr(toPlain(author), 200), url: inputUrl},
comments,
};
// ytfix73: 附图没解析全（图片页抓取失败）不缓存，否则无图结果被锁 6 小时、复测永远没图
if (comments.length && !imgIncomplete && !verifyDropped) {
if (idKey) commentCacheSet(idKey, result);
if (urlKey!== idKey) commentCacheSet(urlKey, result);
}
return rewriteCommentImgProxy(result);
}


// ===== 视频多档位（variants）：只用详情里已有的多档地址，单档平台不造假档位 =====
// 档位标签：有高度用高度（如 1080P），没有就从档位名里找数字兜底
function variantLabel(width, height, name) {
  // 以短边定档（竖屏视频短边才是大家熟悉的 720/1080/2160），配中文档名，买家一眼能懂
  let s = 0;
  const w = Number(width) || 0, h = Number(height) || 0;
  if (w > 0 && h > 0) s = Math.min(w, h); else s = h || w;
  if (!s && name) { const mm = String(name).match(/(\d{3,4})\s*p/i); if (mm) s = parseInt(mm[1], 10); }
  if (!s) return '默认';
  const tier = s >= 2000 ? '4K' : s >= 1300 ? '2K' : s >= 950 ? '高清' : s >= 650 ? '标清' : '流畅';
  return tier + ' ' + s + 'P';
}

// 多档列表统一处理：按 score（分辨率/码率）降序（稳定排序）、按 URL 去重；第一档与旧版选档结果一致
function sortedRenditions(rends) {
  const sorted = [...(rends || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
  const seen = new Set(); const out = [];
  for (const r of sorted) {
    if (!r || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url) || seen.has(r.url)) continue;
    seen.add(r.url); out.push(r);
  }
  return out;
}

// 至少 2 个不同档位才返回 variants（挂到视频 item 上），否则返回 null（不带这个字段）
function variantsFromRends(rends) {
  const s = sortedRenditions(rends);
  if (s.length < 2) return null;
  const all = s.map(r => ({ label: variantLabel(r.width, r.height, r.name), url: r.url, width: Number(r.width) || 0, height: Number(r.height) || 0 }));
  // 同一高度抖音会给十几档不同码率，菜单里同名重复会让买家无从选：按标签去重，只留每档分数最高的一条（列表已按分数降序）
  const seenL = new Set(); const out = [];
  for (const v of all) { if (seenL.has(v.label)) continue; seenL.add(v.label); out.push(v); }
  return out.length >= 2 ? out : null;
}

function extractDouyin(data) {
  const aw = data && (data.aweme_detail || (data.data && data.data.aweme_detail));
  if (!aw) return [];
  const out = [];
  const hasImages = Array.isArray(aw.images) && aw.images.length > 0;
  if (aw.video) {
    // 图文帖的顶层 video 是相册音乐视频（纯音频流、无画面，2026-12-06 实测确认）——有图时不取它当视频；
    // 实况动图在每张图的嵌套 video 里（见下面 images 循环）。纯视频帖照旧取顶层 video。
    if (!hasImages) {
      // 多档位：bit_rate 每一档都留给指令选画质（variants），item.url 仍取最高档（与旧版选档结果一致）
      const rends = [];
      if (Array.isArray(aw.video.bit_rate)) {
        for (const br of aw.video.bit_rate) {
          const pa = br && br.play_addr; const urls = pa && pa.url_list;
          if (!urls || !urls.length) continue;
          const w = Number(pa.width) || 0, h = Number(pa.height) || 0;
          rends.push({ url: urls[0], width: w, height: h, score: (w * h) || Number(br.bit_rate) || 0, name: br.gear_name || '' });
        }
      }
      const sorted = sortedRenditions(rends);
      const u = sorted.length ? sorted[0].url : (aw.video.play_addr && aw.video.play_addr.url_list && aw.video.play_addr.url_list[0]);
      if (u) {
        const item = { url: u, type: 'video' };
        const vs = variantsFromRends(rends);
        if (vs) item.variants = vs;
        out.push(item);
      }
    }
    // 视频封面：有视频时附带并标 role=cover（与 B站/西瓜行为一致），供指令单独存封面；图文帖同样取它作封面（即首图）
    // 封面优先 origin_cover 原图（ytfix29）：旧顺序先取 cover 是 440×330 的 resize 裁切图；
    // origin_cover 缺失时回落 cover/dynamic_cover，行为与旧版一致。url_list 里避开带 resize 的裁切档。
    // ytfix58: origin_cover.url_list 首条常是 tplv-dy-360p 签名小图（实测360×639，改后缀403签名失效）；
    // 扫 origin/cover/dynamic/animated 全部 url_list，按处理档评分取最大（noop>1080p>720p>360p，resize垫底）
    // ytfix100: 按估算面积取最高档(旧noop一票否决,594x792小图压过1080p档);
    // 图文帖首图原图/image_post_info一并入围(big_thumbs雪碧图ytfix103起排除)——封面就是首图时原图档最大
    const firstImg = Array.isArray(aw.images) && aw.images.length ? aw.images[0] : null;
    const ipiFirst = aw.image_post_info && Array.isArray(aw.image_post_info.images) && aw.image_post_info.images.length ? aw.image_post_info.images[0] : null;
    // ytfix117: cover_original_scale 此前未入围;dynamic/animated 的 /obj/..._large
    // 是无 tplv 档位的原对象地址(公开样本与 cover 同 uri、元数据720x720,西瓜同形
    // 实测648x864),旧 weight 0.4 把它压到 540x721/440x330 之下。/obj/ 大图按
    // 正常权重入围,其余动态档仍降权防动图/裁切图抢封面。
    const dyDynCands = node => coverCandsFrom(node).map(c => ({ ...c, weight: /\/obj\//i.test(c.url) && /_large|sc=(dynamic|animated)_cover/i.test(c.url) ? 1 : 0.4 }));
    const cu = pickBestCover([
      ...coverCandsFrom(aw.video.origin_cover, 10),
      ...coverCandsFrom(aw.video.cover_original_scale, 10),
      ...coverCandsFrom(aw.video.cover),
      ...dyDynCands(aw.video.dynamic_cover),
      ...dyDynCands(aw.video.animated_cover),
      ...coverCandsFrom(firstImg, 5),
      ...(ipiFirst ? [...coverCandsFrom(ipiFirst.origin_image, 10), ...coverCandsFrom(ipiFirst.display_image)] : []),
    ]);
    if (cu && !out.find(x => x.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
    const pv = previewSpriteFrom(data); // ytfix136 深扫整包,不只aw.video if (pv && !out.find(x => x.url === pv.url)) out.push(pv); // ytfix134
  }
  if (Array.isArray(aw.images)) {
    // 图文同图去重（ytfix35）：同一张图会以 noop/q75 两档处理后缀各出现一次
    // （2026-12-11 复盘实测两档 MD5 相同，买家存两遍）。按「路径去处理后缀+扩展名」
    // 归一键去重；重复时优先保留 noop（无处理）档。封面 role 项不参与（保存封面要用）。
    const seenImg = new Map(); // 归一键 -> out 中的条目引用
    const imgKey = (u) => {
      try {
        const p = new URL(u).pathname;
        return p.replace(/~[^/]*$/, '').replace(/\.(jpe?g|png|webp|heic|avif)$/i, '');
      } catch { return u; }
    };
    for (const img of aw.images) {
      const list = (img && img.url_list) || [];
      // 同一张图多档按估算面积取最高(jpeg小幅加分);不要用 download_url_list，那是带官方水印的版本
      const u = pickBestCover(coverCandsFrom(img)) || list[0];
      if (u) {
        const k = imgKey(u);
        const prev = seenImg.get(k);
        if (!prev) { const item = { url: u, type: 'image' }; seenImg.set(k, item); out.push(item); }
        else if (/noop/i.test(u) && !/noop/i.test(prev.url)) prev.url = u; // noop 档优先
      }
      // 实况图：图片条目自带嵌套 video（动图部分）——取最高档作 video 条目（不用 download_addr，那是带水印的版本）
      const iv = img && img.video;
      if (iv) {
        const rends = [];
        if (Array.isArray(iv.bit_rate)) {
          for (const br of iv.bit_rate) {
            const pa = br && br.play_addr; const urls = pa && pa.url_list;
            if (!urls || !urls.length) continue;
            const w = Number(pa.width) || 0, h = Number(pa.height) || 0;
            // 动图各档常同分辨率：score 把码率也算进去，同尺寸时取码率最高的那档
            rends.push({ url: urls[0], width: w, height: h, score: (w * h) * 100000 + (Number(br.bit_rate) || 0), name: br.gear_name || '' });
          }
        }
        const sorted = sortedRenditions(rends);
        const vu = sorted.length ? sorted[0].url : (iv.play_addr && iv.play_addr.url_list && iv.play_addr.url_list[0]);
        if (vu && !out.find(x => x.url === vu)) {
          const item = { url: vu, type: 'video' };
          const vs = variantsFromRends(rends);
          if (vs) item.variants = vs;
          out.push(item);
        }
      }
    }
  }
  // ytfix144: 图文帖图片可能只在 image_post_info.images,aw.images 为空——此前只取
  // ipiFirst 作封面,正文图永不下发,media=封面+音乐,指令保存图片过滤 role!=cover
  // 后为空,提示没有这类内容且零下载(imgProxy 计数不动实证)。补取 ipi 全部正文图。
  const ipiImgs = aw.image_post_info && Array.isArray(aw.image_post_info.images) ? aw.image_post_info.images : [];
  if (ipiImgs.length) {
    const keyOf = (u) => { try { return new URL(u).pathname.replace(/~[^/]*$/, '').replace(/\.(jpe?g|png|webp|heic|avif)$/i, ''); } catch { return u; } };
    const have = new Set(out.filter(x => x.type === 'image' && x.role !== 'cover').map(x => keyOf(x.url)));
    for (const im of ipiImgs) {
      const u = pickBestCover([...coverCandsFrom(im && im.origin_image, 10), ...coverCandsFrom(im && im.display_image), ...coverCandsFrom(im)]) || (im && im.url_list && im.url_list[0]);
      if (u && !have.has(keyOf(u))) { have.add(keyOf(u)); out.push({ url: u, type: 'image' }); }
    }
  }
  // ytfix144 兜底:无视频、无正文图、只有封面时(未知图文形态),封面复制一份作正文图,
  // 保存图片/一键全存才有内容;视频帖不触发,保存封面仍走 role=cover 那份。
  if (!out.some(x => x.type === 'video') && !out.some(x => x.type === 'image' && x.role !== 'cover')) {
    const cov = out.find(x => x.type === 'image' && x.role === 'cover');
    if (cov) out.push({ url: cov.url, type: 'image' });
  }
  // 作品原声 BGM（2026-12-07 扩容）：aweme 详情自带 music.play_url（原声/配乐的音频地址），
  // 与已收条目不同址时追加一条 audio——指令的音频模式会把它和视频提取音一并存下（已知且接受的副作用）。
  // play_url 两种形态都见过：{url_list:[...]} 对象、或直接是地址字符串。
  const mu = aw.music && typeof aw.music === 'object' ? aw.music : null;
  if (mu) {
    const pu = mu.play_url;
    const muUrl = (typeof pu === 'string' && pu)
      || (pu && Array.isArray(pu.url_list) ? pu.url_list.find(x => typeof x === 'string' && /^https?:\/\//i.test(x)) : '')
      || (typeof mu.play_url_url === 'string' ? mu.play_url_url : '');
    if (muUrl && /^https?:\/\//i.test(muUrl) && !out.find(x => x.url === muUrl)) out.push({ url: muUrl, type: 'audio' });
  }
  return out;
}

// 抖音正文：desc 是文案（进 body），作者取 author.nickname
function douyinText(data, url) {
  const aw = data && (data.aweme_detail || (data.data && data.data.aweme_detail));
  if (!aw) return null;
  return makeText({ body: typeof aw.desc === 'string' ? aw.desc : '', author: (aw.author && aw.author.nickname) || '' }, url);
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
  return { media: out, text: makeText({ title: typeof note.title === 'string' ? note.title : '', body: typeof note.desc === 'string' ? note.desc : '', author: (note.user && (note.user.nickname || note.user.nick_name)) || '' }, url) };
}

// 在载荷里递归找图集对象（带 list 数组的 atlas）：web 在 photo.ext_params.atlas，
// app 在 photos[].ext_params.atlas，两个形状都靠这个找，不用写死路径
function findAtlas(node, depth) {
  if (!node || (depth || 0) > 8) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findAtlas(n, (depth || 0) + 1); if (r) return r; } return null; }
  if (typeof node === 'object') {
    const a = node.atlas;
    if (a && typeof a === 'object' && Array.isArray(a.list) && a.list.length) return a;
    for (const v of Object.values(node)) { const r = findAtlas(v, (depth || 0) + 1); if (r) return r; }
  }
  return null;
}

// 图集图片是相对路径（/ufile/atlas/...），要拼 atlas 自己的 CDN 域名（cdnList 优先，其次 cdn）
function atlasHost(atlas) {
  for (const l of [atlas.cdnList, atlas.cdn]) {
    if (!Array.isArray(l)) continue;
    for (const e of l) {
      const h = typeof e === 'string' ? e : (e && e.cdn);
      if (typeof h === 'string' && h) return h;
    }
  }
  return '';
}

// 快手 streamManifest 单档取址：representation 的地址字段各版本不一
// （url / main_mv_url / main_mv_urls / urls / url_list…），全部防御式取，取不到返回 null
function kuaishouRepUrl(rep) {
  if (!rep || typeof rep !== 'object') return null;
  for (const k of ['url', 'main_mv_url', 'play_url']) {
    if (typeof rep[k] === 'string' && /^https?:\/\//i.test(rep[k])) return rep[k];
  }
  // backupUrl（单数，ytfix30 实测形状）：可能是字符串、字符串数组或 [{url}]，与主址同文件不同签名
  if (typeof rep.backupUrl === 'string' && /^https?:\/\//i.test(rep.backupUrl)) return rep.backupUrl;
  for (const k of ['main_mv_urls', 'urls', 'url_list', 'backupUrl', 'backup_urls', 'backupUrls']) {
    const u = firstUrlListEntry(rep[k]);
    if (u) return u;
  }
  return null;
}

// tt= 档位参数的相对排序（ytfix30 假设，写明）：快手 CDN 地址带 tt= 标记档位，
// 实测出现 hd15（高档）与 b（低档）。假设：hd<数字> 随数字增大而更高（hd15 最高一类），
// 纯 hd 次之，b 为低档，其它字母档居中偏低。此序只在 representation 缺 width/height/bitrate
// 时用作相对排序，不据此给买家标分辨率（无尺寸时标签仍走 variantLabel 的默认口径）。
function kuaishouTtRank(u) {
  const m = String(u || '').match(/[?&]tt=([^&]+)/i);
  if (!m) return 0;
  const t = decodeURIComponent(m[1]).toLowerCase();
  const hd = t.match(/^hd(\d+)$/);
  if (hd) return 1000 + parseInt(hd[1], 10) * 10;
  if (t === 'hd') return 900;
  if (/^\d+$/.test(t)) return 400 + parseInt(t, 10);
  if (t === 'b') return 200;
  return 300;
}

// 快手清晰度阶梯（ytfix30 根因修复）：真实载荷阶梯在 data.photo.manifest.adaptationSet[]
// .representation[]（单数 photo、字段 manifest，web 载荷里就有）；旧代码只走
// photos[].streamManifest，两个通道永远取空。现按序找：photo.manifest → photo.streamManifest
// → photos[].streamManifest / photos[].manifest（旧形状）→ 深找任意带 adaptationSet 的 manifest。
// manifest 可能是对象、也可能是 JSON 字符串。取第一个产出档位的 manifest，不跨帖合并。
// 同档去重：url 与 backupUrl 是同文件不同签名，按 clientCacheKey（或 URL 路径）去重。
// 返回 rends（{url,width,height,score,name}），阶梯缺失/畸形时返回空数组，调用方回落旧逻辑。
function kuaishouManifestRends(sm) {
  if (typeof sm === 'string') { try { sm = JSON.parse(sm); } catch { return []; } }
  if (!sm || typeof sm !== 'object') return [];
  const rends = [];
  const seenKey = new Set();
  const sets = Array.isArray(sm.adaptationSet) ? sm.adaptationSet : (sm.adaptationSet ? [sm.adaptationSet] : []);
  for (const set of sets) {
    if (!set || typeof set !== 'object') continue;
    if (/audio/i.test(String(set.mimeType || set.contentType || ''))) continue;
    const reps = Array.isArray(set.representation) ? set.representation : (set.representation ? [set.representation] : []);
    for (const rep of reps) {
      if (!rep || typeof rep !== 'object') continue;
      if (/audio/i.test(String(rep.mimeType || rep.contentType || ''))) continue;
      const u = kuaishouRepUrl(rep);
      if (!u) continue;
      const w = Number(rep.width) || Number(rep.videoWidth) || Number(rep.w) || 0;
      const h = Number(rep.height) || Number(rep.videoHeight) || Number(rep.h) || 0;
      const bitrate = Number(rep.bitrate) || Number(rep.bandwidth) || Number(rep.avgBitrate) || 0;
      const name = rep.quality_label || rep.label || rep.name || '';
      let score = (w * h) || bitrate || 0;
      if (!score && name) { const mm = String(name).match(/(\d{3,4})\s*p/i); if (mm) score = parseInt(mm[1], 10) * parseInt(mm[1], 10); }
      if (!score) score = kuaishouTtRank(u) * 1000;
      // 同档去重键：clientCacheKey 优先，否则 URL 路径（签名参数不同、路径相同即同文件）
      const dedupeKey = String(rep.clientCacheKey || rep.cacheKey || u.split('?')[0]);
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);
      rends.push({ url: u, width: w, height: h, score, name });
    }
  }
  return rends;
}
function kuaishouLadderRends(data) {
  if (!data || typeof data !== 'object') return [];
  const candidates = [];
  const pushCand = v => { if (v != null && !candidates.includes(v)) candidates.push(v); };
  if (data.photo && typeof data.photo === 'object') { pushCand(data.photo.manifest); pushCand(data.photo.streamManifest); }
  if (Array.isArray(data.photos)) for (const ph of data.photos) { if (ph && typeof ph === 'object') { pushCand(ph.streamManifest); pushCand(ph.manifest); } }
  pushCand(data.manifest); pushCand(data.streamManifest);
  // ytfix42: 全部 manifest 候选合并择优（旧版首个产出即返回，低档 manifest 挡高档）
  {
    const merged = [];
    const seenU = new Map();
    for (const c of candidates) {
      for (const r of kuaishouManifestRends(c)) {
        const prev = seenU.get(r.url);
        if (!prev) { seenU.set(r.url, r); merged.push(r); }
        else if ((r.score || 0) > (prev.score || 0)) Object.assign(prev, r);
      }
    }
    if (merged.length) return merged;
  }
  // 深找兜底：任意层级的 manifest（带 adaptationSet 才算，防误认同名字段）
  const deep = (node, depth) => {
    if (!node || depth > 8) return null;
    if (Array.isArray(node)) { for (const n of node) { const r = deep(n, depth + 1); if (r) return r; } return null; }
    if (typeof node === 'object') {
      const m = node.manifest;
      if (m && typeof m === 'object' && m.adaptationSet) return m;
      for (const v of Object.values(node)) { const r = deep(v, depth + 1); if (r) return r; }
    }
    return null;
  };
  const found = deep(data, 0);
  return found ? kuaishouManifestRends(found) : [];
}
function extractKuaishou(data) {
  const out = [];
  // 多档位（2026-12-09 实测升级，ytfix30 修取址路径）：photo.manifest 自带完整清晰度阶梯，最高档
  // （实测 1440×1080 / 1080×1920 HEVC）比 mainMvUrls 的默认档（960×720 / 720×1280）高。
  // 阶梯可用时以它为准（最高档作主视频、其余挂 variants，与抖音同机制）；
  // 阶梯缺失/畸形时完全走下面的 mainMvUrls 旧逻辑，结果与旧版一致。
  const ladder = kuaishouLadderRends(data);
  const ladderSorted = sortedRenditions(ladder);
  if (ladderSorted.length) {
    const item = { url: ladderSorted[0].url, type: 'video' };
    // 主档尺寸随条目带出（附加字段，指令侧无感）：阶梯补取门控靠它判短边是否已 >720
    if (ladderSorted[0].width) item.width = ladderSorted[0].width;
    if (ladderSorted[0].height) item.height = ladderSorted[0].height;
    const vs = variantsFromRends(ladder);
    if (vs) item.variants = vs;
    out.push(item);
  } else {
    const mv = deepFind(data, 'mainMvUrls');
    if (Array.isArray(mv)) {
      for (const m of mv) { const u = m && (typeof m === 'string' ? m : m.url); if (typeof u === 'string') { out.push({ url: u, type: 'video' }); break; } }
    }
  }
  // 视频封面：详情里明确带了封面字段才附带并标 role=cover；没有就不加（媒体结果与旧版一致）
  if (out.length) {
    let cov = null;
    // ytfix29 扩字段：线上视频帖封面不在旧五字段里（实测无封面项）；补 coverUrls/cover_urls/
    // poster/coverImage 等 app 载荷常见字段。封面字段专属取址不强制图片扩展名（快手 CDN
    // 地址可能无扩展名），但排除视频文件地址，避免把视频本体误标成封面。
    const covOk = u => typeof u === 'string' && /^https?:\/\//i.test(u) && !isVideoUrl(u);
    // ytfix30：coverUrls 若带尺寸且有大于 360×640 的档，取最大档（旧逻辑恒取首个小图）
    // ytfix58: 递归扫全部 cover 字段（app载荷 coverUrls/webpCoverUrl/cover_url 等多处并存，
    // deepFind 只取首处常是360×640小图）；带尺寸取面积最大，无尺寸作兜底候选
    {
      let best = null, bestArea = -1, fallback = null;
      const seen = new Set();
      const walk = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 8 || seen.has(o)) return;
        seen.add(o);
        for (const [k, v] of Object.entries(o)) {
          if (/cover|poster|thumbnail/i.test(k)) {
            for (const c of coverCandsFrom(v)) {
              if (!covOk(c.url)) continue;
              const area = coverEstArea(c.url, c.width, c.height);
              if (area > bestArea) { bestArea = area; best = c.url; }
              if (!fallback) fallback = c.url;
            }
          }
          walk(v, depth + 1);
        }
      };
      walk(data, 0);
      cov = best || fallback;
    }
    for (const k of cov ? [] : ['coverUrl', 'cover_url', 'coverURL', 'coverUrls', 'cover_urls', 'poster_url', 'poster', 'coverImage', 'cover_image', 'webpCoverUrl', 'thumbnail']) {
      const v = deepFind(data, k);
      if (covOk(v)) { cov = v; break; }
      if (Array.isArray(v) && v.length) { const e = v[0]; const u = typeof e === 'string' ? e : (e && e.url); if (covOk(u)) { cov = u; break; } }
      if (v && typeof v === 'object' && !Array.isArray(v) && covOk(v.url)) { cov = v.url; break; }
    }
    if (cov && !out.find(x => x.url === cov)) out.push({ url: cov, type: 'image', role: 'cover' });
  }
  // 图集帖（2026-12-07 实测原始载荷确认）：完整图集不在 cover_urls 里（那只有首图），
  // 在 ext_params.atlas.list（相对路径数组）+ atlas 的 CDN 域名。命中图集时整组返回；
  // 单图帖没有多图 list，走下面的 photos[] 逻辑不变。
  if (!out.length) {
    const atlas = findAtlas(data);
    if (atlas) {
      const host = atlasHost(atlas);
      if (host) {
        for (const p of atlas.list) {
          if (typeof p !== 'string' || !p.startsWith('/')) continue;
          const u = 'https://' + host + p;
          if (!out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
        }
      }
    }
  }
  // 图文/实况帖（2026-12-06 实测 app 接口结构）：返回 photos[]，帖子对象里没有 mainMvUrls，
  // 只有 cover_urls（静图）和 music。没有视频时把每张图的静图作为 image 条目返回，不再整条失败；
  // 实况的动图部分 TikHub 不给直链——ext_params 里若藏有 mp4 地址顺手取出（未验，充值后实测确认）。
  if (!out.length && data && Array.isArray(data.photos)) {
    for (const ph of data.photos) {
      const covs = (ph && Array.isArray(ph.cover_urls)) ? ph.cover_urls : [];
      const u = pickBestCover(covs.flatMap(c => coverCandsFrom(c))) || covs.map(c => c && c.url).find(x => typeof x === 'string' && /^https?:\/\//i.test(x));
      if (u && !out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
      const ep = ph && ph.ext_params;
      if (ep) {
        const s = typeof ep === 'string' ? ep : JSON.stringify(ep);
        const m = s && s.match(/https?:\/\/[^\s"'\\]+\.mp4[^\s"'\\]*/i);
        if (m && !out.find(x => x.url === m[0])) out.push({ url: m[0], type: 'video' });
      }
    }
  }
  if (!out.some(x => x.role === 'cover')) { const fi = out.find(x => x.type === 'image'); if (fi && !out.some(x => x.type === 'video')) fi.role = 'cover'; }
  return out;
}

// ===== B站 DASH 高清合流（2026-12-07 突破）：fnval=0 的 durl 单文件被 B站卡在 720p，
// 1080p/4K 只存在于 dash 音画分离流里，手机存不了分离流。登录 cookie 在场时改走 dash：
// 挑最佳视频轨 + 最佳音频轨，把两条 CDN 直链签进本站 /api/bili-proxy 的短时令牌
// （HMAC-SHA256 签名，有效期 2 小时），代理端用 ffmpeg -c copy 无损合流成单个 MP4
// 边合边吐给手机——不转码、不落盘。任一步失败（无 cookie / 接口异常 / 无 dash /
// 缺音频轨 / ffmpeg 不可用）都返回空串，上层回落下面的 durl 720p，指令侧零改动。
const BILI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
function proxySecret() {
  normalizeData();
  return data.proxySecret;
}
function biliProxySign(v, a) {
  const payload = Buffer.from(JSON.stringify({ v, a, e: Date.now() + 2 * 3600 * 1000 }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', proxySecret()).update(payload).digest('hex');
  return payload + '.' + sig;
}
function biliProxyVerify(t) {
  try {
    const parts = String(t || '').split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expect = crypto.createHmac('sha256', proxySecret()).update(parts[0]).digest('hex');
    const got = Buffer.from(parts[1], 'utf8');
    const want = Buffer.from(expect, 'utf8');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p || typeof p.v !== 'string' || typeof p.a !== 'string' || !/^https:\/\//i.test(p.v) || !/^https:\/\//i.test(p.a)) return null;
    if (typeof p.e !== 'number' || !(p.e > Date.now())) return null;
    return p;
  } catch { return null; }
}
// dash 轨挑选：视频优先 AVC（codecid 7，iOS 原生兼容）→ HEVC（12）→ AV1（13），
// 同编码内取最大码率；音频直接取最大码率。任一轨缺失返回 null（上层回落 durl）。
function biliPickDash(dash) {
  if (!dash || !Array.isArray(dash.video) || !dash.video.length || !Array.isArray(dash.audio) || !dash.audio.length) return null;
  const urlOf = s => (s && typeof s.baseUrl === 'string' && s.baseUrl) ? s.baseUrl : ((s && typeof s.base_url === 'string' && s.base_url) ? s.base_url : '');
  const best = arr => arr.reduce((m, s) => ((s && (s.bandwidth || 0) > (m ? (m.bandwidth || 0) : -1)) ? s : m), null);
  // ytfix42: 先比分辨率再比编码（旧版 AVC 任意档先 break，HEVC 4K 永不比较）。
  // 短边优先（竖屏同口径），无尺寸时用 qn id 映射档位；同分辨率才按 AVC>HEVC>AV1、码率。
  const qnShort = { 16: 360, 32: 480, 64: 720, 74: 720, 80: 1080, 112: 1080, 116: 1080, 120: 2160, 125: 2160, 126: 2160, 127: 4320 };
  const codecRank = c => c === 7 ? 3 : c === 12 ? 2 : c === 13 ? 1 : 0;
  const shortOf = s => { const w = Number(s.width) || 0, h = Number(s.height) || 0; return (w && h) ? Math.min(w, h) : (qnShort[s.id] || 0); };
  const v = dash.video.filter(s => s && urlOf(s)).sort((a, b) =>
    (shortOf(b) - shortOf(a)) ||
    (((Number(b.width) || 0) * (Number(b.height) || 0)) - ((Number(a.width) || 0) * (Number(a.height) || 0))) ||
    (codecRank(b.codecid) - codecRank(a.codecid)) ||
    ((b.bandwidth || 0) - (a.bandwidth || 0)))[0] || null;
  const a = best(dash.audio.filter(s => s && urlOf(s)));
  if (!v || !a) return null;
  return { v: urlOf(v), a: urlOf(a), vq: v.id || 0, vw: v.width || 0, vh: v.height || 0, vc: v.codecid || 0 };
}
async function biliDashProxyUrl(bvid, cid) {
  const cookie = process.env.BILI_COOKIE;
  if (!cookie || !FFMPEG_BIN) return '';
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 10000);
  try {
    const u = 'https://api.bilibili.com/x/player/playurl?bvid=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid) + '&fnval=4048&qn=127&fourk=1';
    const r = await fetch(u, { headers: { 'User-Agent': BILI_UA, 'Referer': 'https://www.bilibili.com/', 'Accept': 'application/json', 'Cookie': cookie }, signal: ctl.signal });
    if (!r.ok) return '';
    const d = await r.json().catch(() => null);
    if (!d || d.code !== 0 || !d.data || !d.data.dash) return '';
    const pick = biliPickDash(d.data.dash);
    if (!pick) return '';
    // 画质地板：dash 挑到的档位低于 720p（qn 64）时不用代理——cookie 过期会被 B站按匿名
    // 处理，dash 只给 480p，而 durl 匿名就有 720p，别让买家反而降档（老视频本身不足
    // 720p 的，走 durl 拿到的也是同一档，无损失）。
    if (!(pick.vq >= 64 || Math.min(pick.vw, pick.vh) >= 720)) { console.log('[bili] dash pick below 720p (q=' + pick.vq + ' ' + pick.vw + 'x' + pick.vh + '), fallback durl'); return ''; }
    console.log('[bili] dash pick q=' + pick.vq + ' ' + pick.vw + 'x' + pick.vh + ' codecid=' + pick.vc);
    return SITE_BASE + '/api/bili-proxy?t=' + biliProxySign(pick.v, pick.a);
  } catch { return ''; }
  finally { clearTimeout(to); }
}

// B站官方 playurl 接口（fnval=0）：返回 durl 直链 MP4（音画合一，可直接下载）。
// 2026-12-07 实测确认：该格式最高只给 720P（qn=80）——更高画质只有 dash 分离流，
// 已由上面的 DASH 合流代理承接（需登录 cookie）；本函数是无 cookie / DASH 失败时的回落档。
// TikHub 的 fetch_video_playurl 只回 dash 分离流且无参数可调，故官方接口仍是 durl 主通道，TikHub 那条只留作兜底。
// 环境变量 BILI_COOKIE 设了就带上（登录态可解锁更高画质），不设就是匿名档。
// 任何失败（接口报错/无 durl/超时/网络）都返回空串，绝不抛错——上层据此走旧兜底。
// 注意：durl 可能有多段（老视频分段），这里只取第一段 durl[0]，多段视频只能存到第一段。
// 拿到的 bilivideo.com 地址下载时必须带 Referer（手机端由指令侧的带头下载分支处理，
// 服务器侧 verifyMedia 的 probeReferer 已覆盖 bilivideo/hdslb 域名）。
async function biliOfficialVideoUrl(bvid, cid) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 10000);
  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Referer': 'https://www.bilibili.com/',
      'Accept': 'application/json',
    };
    const cookie = process.env.BILI_COOKIE;
    if (cookie) headers.Cookie = cookie;
    const u = 'https://api.bilibili.com/x/player/playurl?bvid=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid) + '&fnval=0&qn=80';
    const r = await fetch(u, { headers, signal: ctl.signal });
    if (!r.ok) return '';
    const d = await r.json().catch(() => null);
    if (!d || d.code !== 0 || !d.data) return '';
    const durl = d.data.durl;
    if (Array.isArray(durl) && durl.length && durl[0] && typeof durl[0].url === 'string' && durl[0].url) return durl[0].url;
    return '';
  } catch { return ''; }
  finally { clearTimeout(to); }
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
    // 视频主通道：先试 DASH 高清合流代理（登录 cookie 在场时，1080p/4K）；拿不到再走官方
    // playurl 接口（fnval=0 的 durl 直链 MP4，720p）。任一成功就不再调 TikHub 的 playurl
    // （省一次计费调用）；都失败返回空，落到下面的旧兜底链，结果与旧版一致。
    const dashUrl = await biliDashProxyUrl(bvid, cid);
    if (dashUrl) out.push({ url: dashUrl, type: 'video' });
    else {
      const vurl = await biliOfficialVideoUrl(bvid, cid);
      if (vurl) out.push({ url: vurl, type: 'video' });
    }
  }
  if (!out.length && bvid && cid) {
    const play = await tikhub('/api/v1/bilibili/web/fetch_video_playurl?bv_id=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid));
    const pd = (play && (play.data || play)) || {};
    // 只取 durl 直链 MP4（可直接下载）；高清是 dash 音画分离流，快捷指令无法合并，故不取
    if (Array.isArray(pd.durl) && pd.durl.length && pd.durl[0].url) out.push({ url: pd.durl[0].url, type: 'video' });
  }
  if (!out.length && bvid && cid) {
    // 2026-12-07 实测：fetch_video_playurl 只回 dash、没有 durl（接口文档也只有 bv_id/cid 两个参数，
    // 没有 fnval/qn 可调）。再试 fetch_video_play_info 找 durl——有才用，没有就维持只有封面的结果，
    // 绝不把无声的 dash 视频轨冒充视频存给买家。
    try {
      const pi = await tikhub('/api/v1/bilibili/web/fetch_video_play_info?url=' + encodeURIComponent(target));
      const dl = deepFind(pi, 'durl');
      if (Array.isArray(dl) && dl.length && dl[0] && dl[0].url) out.push({ url: dl[0].url, type: 'video' });
    } catch {}
  }
  // 封面：有视频时作封面附带；没有视频时也要单独返回——旧版"没视频就整条扔掉"会连带把
  // TikHub 的标题/简介/作者一起丢了（上层改走网页 OG 兜底，作者永远是空的，2026-12-07 实测确认）
  if (dd.pic || dd.cover) {
    // ytfix61: B站封面实测(2样本)无后缀即原图1200x675;@1920w等后缀同尺寸重压缩更小(150->99KB),@.webp更小
    // 去掉@规格后缀取原图字节,http升https;作者原图更大时原图自动更大(曾测4065x2541)
    const cov = String(dd.pic || dd.cover).replace(/^http:/i,'https:').split('@')[0];
    if (!out.find(x => x.url === cov)) out.push({ url: cov, type: 'image', role: 'cover' });
  }
  // 作者：v3 载荷的 owner 嵌套位置不稳定（实测 dd.owner.name 取不到、作者为空），多条路径防御式取
  const ownerObj = (dd.owner && typeof dd.owner === 'object') ? dd.owner : (deepFind(dd, 'owner') || deepFind(dd, 'up_info'));
  const biliAuthor = (ownerObj && typeof ownerObj === 'object' ? (ownerObj.name || ownerObj.uname || ownerObj.nickname || '') : '')
    || strFieldDeep(dd, ['up_name', 'author_name']);
  return { media: out, text: makeText({ title: typeof dd.title === 'string' ? dd.title : '', body: typeof dd.desc === 'string' ? dd.desc : '', author: biliAuthor }, url) };
}

// 微博 web_v2 的 playback_list（media_info.playback_list）：实测 [0] 是最高档（1080p），
// 列表本身按档位降序。条目结构各版本不一（地址在 play_info.url 或条目直属字段，
// 分辨率在 play_info/条目的 width/height 或 meta.quality_label 里），全部防御式取；
// 打分优先真实分辨率，其次标签里的 \d+p，都没有就同分——sortedRenditions 是稳定排序，
// 同分保持列表原序，即仍以 [0] 为最高档。取不到任何地址返回空数组，调用方回落旧逻辑。
function weiboPlaybackRends(mediaInfo) {
  const list = mediaInfo && Array.isArray(mediaInfo.playback_list) ? mediaInfo.playback_list : [];
  const rends = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const pi = (e.play_info && typeof e.play_info === 'object') ? e.play_info : null;
    let u = null;
    for (const src of [pi, e]) {
      if (!src) continue;
      for (const k of ['url', 'play_url', 'stream_url', 'mp4_url', 'video_url']) {
        if (typeof src[k] === 'string' && /^https?:\/\//i.test(src[k])) { u = src[k]; break; }
      }
      if (!u) u = firstUrlListEntry(src.url_list || src.urls);
      if (u) break;
    }
    if (!u) continue;
    const w = Number((pi && pi.width) || e.width) || 0, h = Number((pi && pi.height) || e.height) || 0;
    const meta = (e.meta && typeof e.meta === 'object') ? e.meta : {};
    const name = meta.quality_label || e.quality_label || meta.label || e.label || meta.quality_name || e.name || '';
    // 垃圾档过滤（ytfix29，线上实测）：playback_list 混有 mjpeg 分镜雪碧图（960×5400，
    // 被标成「流畅 180P」）和无分辨率的「默认」档（探不活）。只留真视频档：
    // 图片/雪碧图地址、非视频 mime、极端宽高比（>3:1）、无尺寸且标签无档位数字的条目全剔；
    // 真阶梯（1080/720/480 等带尺寸或档位标签）不受影响；全剔光时返回空数组回落旧逻辑。
    const mime = String((pi && (pi.mime_type || pi.mimeType)) || e.mime_type || e.mimeType || meta.mime_type || '').toLowerCase();
    if (/\.(jpe?g|png|webp|gif)(\?|&|$)/i.test(u)) continue;
    if (/sprite|storyboard|mjpeg/i.test(u) || /sprite|storyboard|分镜/i.test(String(name))) continue;
    if (mime && !/mp4|video/.test(mime)) continue;
    if (w > 0 && h > 0 && (h > w * 3 || w > h * 3)) continue;
    if (!w && !h && !/\d{3,4}\s*p/i.test(String(name))) continue;
    let score = w * h;
    if (!score && name) { const mm = String(name).match(/(\d{3,4})\s*p/i); if (mm) score = parseInt(mm[1], 10) * parseInt(mm[1], 10); }
    rends.push({ url: u, width: w, height: h, score, name });
  }
  return rends;
}

// 微博图床规格段升真原图（ytfix35）：pic_infos 的 original 字段名不副实——实测是 orh1080
// HEIC（短边封顶 1080），真原图在 largest 字段 / sinaimg 同 pic_id 的 /large/ 规格
//（2026-12-11 复盘实测：白鹿 18 图帖服务器给 1080×1440 HEIC 91KB，真原图 /large/ 为
// 3000×4000 JPEG 1.9MB）。已知规格段一律改写到 /large/；万一某图 /large/ 不存在，
// img-proxy 上游失败时自动降级 mw1024→orh1080 兜底（见 handleImgProxy），不会存到坏图。
const SINAIMG_SPEC_RE = /\/(or[hj]?\d+|mw\d+|osize|bmiddle|thumbnail|thumb\d*|small|square|crop\.[^/]+)\//i; // ytfix59: 补 or360/or180 等漏网规格（diag 实测载荷形态）
function weiboLargestUrl(u) {
  if (typeof u !== 'string' || !/(^|\.)sinaimg\.cn/i.test(u)) return u;
  return u.replace(SINAIMG_SPEC_RE, '/large/');
}
function picInfoUrl(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v.url === 'string') return v.url;
  return null;
}

function extractWeibo(data, out) {
  const picInfos = deepFind(data, 'pic_infos');
  const picIds = deepFind(data, 'pic_ids');
  if (picInfos) {
    const ids = (Array.isArray(picIds) && picIds.length) ? picIds : Object.keys(picInfos);
    for (const id of ids) {
      const info = picInfos[id];
      // 优先 largest 真原图，其次任一规格字段改写 /large/（ytfix35；旧版恒取 original=orh1080）
      const u = info && (picInfoUrl(info.largest) || picInfoUrl(info.original) || picInfoUrl(info.large) || picInfoUrl(info.bmiddle));
      if (u) {
        const imgItem = { url: weiboLargestUrl(u), type: 'image' };
        // ytfix40 微博实况：pic_infos 条目带 live 标记/动效地址时不再静默丢动效——
        // 扫条目内 mp4/mov 直链作 live 配对视频（role=live，stillUrl 指回静图，供 LU Moment 合成）；
        // 有 live 标记却扫不到动效地址时在静图上标 live:true 明示，不假装普通图。
        const liveHint = !!(info && (info.live_photo || info.livephoto || info.live_video || /live/i.test(String(info.type || info.pic_type || ''))));
        let liveUrl = null;
        if (info && typeof info === 'object') {
          const scanLive = (n, d, force) => {
            if (liveUrl || !n || d > 5) return;
            if (typeof n === 'string') { if (force && /^https?:\/\//i.test(n) && /\.(mp4|mov)(\?|&|$)/i.test(n)) liveUrl = n; return; }
            if (Array.isArray(n)) { n.forEach(x => scanLive(x, d + 1, force)); return; }
            if (typeof n === 'object') for (const [k, v] of Object.entries(n)) scanLive(v, d + 1, force || /live|video|mov/i.test(k));
          };
          scanLive(info, 0);
        }
        if (liveUrl) imgItem.live = true;
        else if (liveHint) { imgItem.live = true; console.log('[weibo] live photo without motion url, marked live'); }
        out.push(imgItem);
        if (liveUrl && !out.find(x => x.url === liveUrl)) out.push({ url: liveUrl, type: 'video', role: 'live', stillUrl: imgItem.url });
      }
    }
  }
  const mediaInfo = deepFind(data, 'media_info');
  if (mediaInfo) {
    // web_v2 多档位（2026-12-09 实测升级）：playback_list[0] 是 1080p 档，比 stream_url
    // 系列选到的更高。阶梯可用时以它为准（最高档作主视频、其余挂 variants，与抖音同机制）；
    // 没有/畸形时走下面 stream_url 旧逻辑，一字不变（app 形状没有 playback_list，即如此）。
    const pbRends = weiboPlaybackRends(mediaInfo);
    const pbSorted = sortedRenditions(pbRends);
    const v = pbSorted.length ? pbSorted[0].url : (mediaInfo.stream_url_hd || mediaInfo.mp4_720p_mp4 || mediaInfo.stream_url || mediaInfo.mp4_hd_url);
    if (v) {
      const item = { url: v, type: 'video' };
      const pbVs = pbSorted.length ? variantsFromRends(pbRends) : null;
      if (pbVs) item.variants = pbVs;
      else if (!pbSorted.length) {
        // 多档位：标清/720P/流畅地址都在时挂 variants；item.url 保持原来的首选档并排第一
        const cands = [
          { u: mediaInfo.stream_url_hd, label: '标清' },
          { u: mediaInfo.mp4_720p_mp4, label: '720P' },
          { u: mediaInfo.mp4_hd_url, label: '标清' },
          { u: mediaInfo.stream_url, label: '流畅' },
        ].filter(c => typeof c.u === 'string' && /^https?:\/\//i.test(c.u));
        const seenV = new Set(); const vs = [];
        for (const c of cands) { if (seenV.has(c.u)) continue; seenV.add(c.u); vs.push({ label: c.label, url: c.u, width: 0, height: 0 }); }
        if (vs.length >= 2) {
          const rank = l => (l === '标清' ? 3 : l === '720P' ? 2 : 1);
          vs.sort((a, b) => ((a.url === v ? 0 : 1) - (b.url === v ? 0 : 1)) || (rank(b.label) - rank(a.label)));
          item.variants = vs;
        }
      }
      out.unshift(item);
      // 视频封面（page_pic）：有视频时附带并标 role=cover
      // ytfix59 封面候选全扫：page_pic 首处可能是小规格；同 pic_id 的
      // pic_info.pic_big / big_pic_info.pic_big 一并收集，按规格档评分取最大，
      // 再统一升 /large/（img-proxy 降级链兜底）。非 sinaimg 形态原样保留。
      const covCands = [];
      const pp = deepFind(data, 'page_pic');
      if (typeof pp === 'string') covCands.push(pp);
      const scanCov = (n, d) => {
        if (!n || d > 6) return;
        if (Array.isArray(n)) { n.forEach(x => scanCov(x, d + 1)); return; }
        if (typeof n === 'object') for (const [k, v] of Object.entries(n)) {
          if ((k === 'pic_big' || k === 'page_pic') && v && typeof v === 'object' && typeof v.url === 'string') covCands.push(v.url);
          else scanCov(v, d + 1);
        }
      };
      scanCov(data, 0);
      const specScore = u => {
        const m = String(u).match(/\/(large|or[hj]?(\d+)|mw(\d+)|osize|bmiddle|thumbnail|small|square|crop\.[^/]+)\//i);
        if (!m) return 1;
        if (/large|osize/i.test(m[1])) return 1e9;
        const n = parseInt(m[2] || m[3] || '0', 10);
        return n ? n * n : 100;
      };
      // ytfix100: 以page_pic的pic_id为准(深扫pic_big可能是正文/转发图,规格大却串图);同id才比规格
      const ppId = typeof pp === 'string' ? (pp.split('?')[0].split('/').pop() || '') : '';
      const sameId = ppId ? covCands.filter(u => String(u).split('?')[0].split('/').pop() === ppId) : [];
      const pool = sameId.length ? sameId : covCands;
      pool.sort((a, b) => specScore(b) - specScore(a));
      const ppBig = pool.length ? weiboLargestUrl(pool[0]) : null;
      if (typeof ppBig === 'string' && (isImageUrl(ppBig) || /sinaimg\.cn/i.test(ppBig)) && !out.find(x => x.url === ppBig)) out.push({ url: ppBig, type: 'image', role: 'cover' });
    }
  }
}

// 微博视频 oid 抽取（ytfix37）：tv/show/1034:<oid>、1034%3A<oid>、
// video.weibo.com/show?fid=1034:<oid> 三种形态。oid 是视频对象 ID，不是帖子
// status_id——旧版把 oid 当 status_id 传详情接口必 422（Jn 2026-12-11 实测）。
function weiboVideoOidOf(target) {
  let t = String(target || '');
  // ytfix38：双重编码（1034%253A…）也要认——解码两轮，第二轮失败就用第一轮结果
  for (let i = 0; i < 2; i++) { try { const d = decodeURIComponent(t); if (d === t) break; t = d; } catch { break; } }
  const m = t.match(/\/tv\/show\/(\d+:[0-9A-Za-z_-]+)/)
    || t.match(/[?&](?:fid|oid)=(\d+:[0-9A-Za-z_-]+)/)
    || t.match(/\/tv\/show\/(\d{10,})/)
    || t.match(/[?&]fid=(\d{10,})/);
  if (!m) return null;
  return m[1].includes(':') ? m[1] : '1034:' + m[1];
}
const WEIBO_OID_BUYER = '这个视频链接暂时存不了，请在微博里打开原帖，复制原帖的分享链接再试';

// 微博 tv 组件免费路线（ytfix37）：weibo.com/tv/api/component 的 Playinfo 组件按
// oid 返回播放数据（playback_list 多档 + 封面），与 web_v2 详情同形状，extractWeibo
// 可直接吃。无登录态时可能被访客验证拦——失败静默回落，不影响其它路线。
async function weiboTvComponent(oid) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://weibo.com/tv/api/component?page=' + encodeURIComponent('/tv/show/' + oid), {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://weibo.com/tv/show/' + oid,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json, text/plain, */*',
      },
      body: 'data=' + encodeURIComponent(JSON.stringify({ Component_Play_Playinfo: { oid } })),
    });
    if (!r.ok) throw new Error('tv component HTTP ' + r.status);
    const d = await r.json().catch(() => null);
    const info = d && d.data && (d.data.Component_Play_Playinfo || d.data.component_play_playinfo);
    if (!info || typeof info !== 'object') throw new Error('tv component 无 Playinfo');
    return info;
  } finally { clearTimeout(to); }
}

async function parseWeibo(url) {
  let target = url;
  if (/t\.cn/i.test(url)) { try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {} }
  const out = [];
  let data = null, firstErr = null;
  // ytfix41：提取到指定数组（候选结果先不污染 out），供 app/web_v2 完整性对比后择优。
  const tryExtractTo = async (fn, target) => {
    try {
      const d = await fn();
      const before = target.length;
      extractWeibo(d, target);
      if (target.length === before) collectMedia(d, target);
      if (target.length > before) return { ok: true, data: d };
      if (!firstErr) firstErr = new Error('微博上游返回无媒体');
      return { ok: false, data: null };
    } catch (e) { if (e && e.capBlocked) throw e; if (!firstErr) firstErr = e; return { ok: false, data: null }; }
  };
  const tryExtract = async (fn) => {
    const r = await tryExtractTo(fn, out);
    if (r.ok && !data) data = r.data;
    return r.ok;
  };
  // ytfix38：t.cn 跳转可能落到登录页把 oid 丢了——原链接里有 oid 就以原链接为准
  const oid = weiboVideoOidOf(target) || weiboVideoOidOf(url);
  if (oid) {
    // ytfix37：TikHub 目录无微博视频详情专用接口（web_v2 只有 fetch_video_comments
    // 按 oid 取评论、fetch_post_detail 按帖子 id 取详情）。oid 路线依次试：
    // web_v2 详情传 oid → app 详情传 oid 后缀 → web_v2 详情传后缀 → tv 组件免费路线。
    // 任一出媒体即停；全失败给买家引导文案（复制原帖分享链接），不再裸 422。
    const suffix = oid.split(':').pop();
    // ytfix38：封顶拦截（capBlocked）不能在免费 tv 路线之前短路整条链——旧版 tryExtract
    // 见 capBlocked 直接上抛，付费路线被封顶时免费路线根本没机会跑，买家只看到通用报错
    // 且耗时极短。改法：oid 链内 capBlocked 只记账、继续下一条；全失败且确因封顶时仍抛
    // capBlocked（买家文案维持通用口径，不提封顶），非封顶失败才给引导文案。
    let capHit = false;
    // ytfix42 oid 链完整性门：旧版任一出媒体即停，app-suffix 720 短路带阶梯的后两路
    // （复刻 ytfix41 修掉的普通帖 bug）。改为逐路收集候选：顶档短边 >720 且带阶梯才停，
    // 否则继续试下一路，最后按顶档高度>阶梯>条目数择优；封面-only 不算候选。
    const oidRoutes = [
      ['web_v2-oid', () => tikhub('/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(oid))],
    ];
    if (/^\d{10,}$/.test(suffix)) {
      oidRoutes.push(['app-suffix', () => tikhub('/api/v1/weibo/app/fetch_status_detail?status_id=' + encodeURIComponent(suffix))]);
      oidRoutes.push(['web_v2-suffix', () => tikhub('/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(suffix))]);
    }
    oidRoutes.push(['tv-component', () => weiboTvComponent(oid)]);
    let oidBest = null, oidBestData = null;
    const oidScore = arr => [mediaTopShort(arr), mediaHasLadder(arr) ? 1 : 0, arr.length];
    for (const [name, fn] of oidRoutes) {
      const t0 = Date.now();
      const cand = [];
      try {
        const r = await tryExtractTo(fn, cand);
        const usable = r.ok && cand.length && !isCoverOnly(cand);
        console.log('[weibo-oid] ' + name + ' ' + (usable ? 'ok top=' + mediaTopShort(cand) : 'no-media') + ' ms=' + (Date.now() - t0));
        if (usable) {
          const sc = oidScore(cand), bs = oidBest ? oidScore(oidBest) : null;
          if (!bs || sc[0] > bs[0] || (sc[0] === bs[0] && (sc[1] > bs[1] || (sc[1] === bs[1] && sc[2] > bs[2])))) { oidBest = cand; oidBestData = r.data; }
          if (mediaTopShort(oidBest) > 720 && mediaHasLadder(oidBest)) break;
        }
      } catch (e) {
        if (e && e.capBlocked) { capHit = true; console.log('[weibo-oid] ' + name + ' cap-blocked'); continue; }
        throw e;
      }
    }
    if (oidBest) { out.push(...oidBest); data = oidBestData; }
    if (!out.length) {
      if (capHit && !firstErr) { const ce = new Error('cap-paid-blocked'); ce.capBlocked = true; throw ce; }
      const e = new Error('微博视频 oid 解析失败: ' + oid + (firstErr ? ' (' + String(firstErr.message || firstErr).slice(0, 80) + ')' : ''));
      e.buyer = WEIBO_OID_BUYER;
      throw e;
    }
  } else {
    // 2026-12-06 修：旧版第二式 weibo.com/\d+/([0-9A-Za-z]+) 会把新版详情页 /2/detail/<id> 里的
    // 字面量 "detail" 误当帖子 ID 传给 TikHub（回 HTTP 400）。detail 形态并入第一式先行匹配；
    // 第二式命中保留词时不算数。
    let m = target.match(/\/(?:status|statuses|detail)\/([0-9A-Za-z]+)/) || target.match(/weibo\.(?:com|cn)\/\d+\/([0-9A-Za-z]+)/);
    if (m && /^(detail|status|statuses|video|tv|hot|search|discover|home)$/i.test(m[1])) m = null;
    if (!m) throw new Error('微博链接里没找到帖子ID');
    const appOut = [];
    const appR = await tryExtractTo(() => tikhub('/api/v1/weibo/app/fetch_status_detail?status_id=' + encodeURIComponent(m[1])), appOut);
    // ytfix41 完整性门（2026-12-11 实测）：app 通道视频帖只回 stream_url 720p、无
    // playback_list 阶梯，旧版一出媒体就短路，2K 帖也被钉在 720p；web_v2 详情有完整
    // 阶梯（至 1440×2560）。app 结果含主视频但无带真实尺寸的 variants 阶梯时，继续
    // 调 web_v2，拿到阶梯才整体替换（文案数据源同步换 web_v2）；web_v2 失败/被拦截/
    // 也无阶梯时保留 app 结果不降级。纯图片帖不触发额外调用（省成本）。
    const mainVideo = (arr) => arr.find(x => x && x.type === 'video' && x.role !== 'live') || null;
    const hasLadder = (arr) => { const v = mainVideo(arr); return !!(v && Array.isArray(v.variants) && v.variants.some(x => Number(x && x.height) > 0)); };
    let chosen = null, chosenData = null;
    // ytfix42 门改比高度不认形状：app 无阶梯、或阶梯顶档 ≤720（截断阶梯）都问 web_v2；
    // web 单档更高（如 1440 无 variants）也替换，顶档不高于 app 才保留 app。
    if (appR.ok && mainVideo(appOut) && (!hasLadder(appOut) || mediaTopShort(appOut) <= 720)) {
      const webOut = [];
      try {
        const webR = await tryExtractTo(() => tikhub('/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(m[1])), webOut);
        if (webR.ok && mainVideo(webOut) && (mediaTopShort(webOut) > mediaTopShort(appOut) || (hasLadder(webOut) && mediaTopShort(webOut) >= mediaTopShort(appOut)))) { chosen = webOut; chosenData = webR.data; console.log('[weibo] web_v2 wins top=' + mediaTopShort(webOut) + ' appTop=' + mediaTopShort(appOut)); }
      } catch (e) {
        // app 已有可用结果，web_v2 被成本拦截时不整单失败，保留 app 档
        if (!(e && e.capBlocked)) throw e;
        console.log('[weibo] web_v2 ladder cap-blocked, keep app result');
      }
    }
    if (!chosen && appR.ok) { chosen = appOut; chosenData = appR.data; }
    if (!chosen) {
      // app 接口拿不到媒体时，用 web_v2 帖子详情兜底（参数名是 id，不是 status_id）
      const webOut = [];
      const webR = await tryExtractTo(() => tikhub('/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(m[1])), webOut);
      if (webR.ok) { chosen = webOut; chosenData = webR.data; }
    }
    if (chosen) { out.push(...chosen); data = chosenData; }
    if (!out.length && firstErr) throw firstErr;
  }
  const textSrc = data || {};
  const rawText = deepFind(textSrc, 'text') || deepFind(textSrc, 'title');
  return { media: out, text: makeText({ body: typeof rawText === 'string' ? rawText : '', bodyIsHtml: true, author: strField(textSrc, ['screen_name']) }, url) };
}

// ===== 字节系（西瓜/头条/皮皮虾）共用提取工具 =====
// 字节系接口的播放地址常是 Base64 编码（西瓜详情、头条 video_list 的 main_url），明文 http 直接放行
function decodeMaybeB64(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (t.length < 24 || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  try { const dec = Buffer.from(t, 'base64').toString('utf8'); return /^https?:\/\//i.test(dec) ? dec : null; } catch { return null; }
}

// url_list 两种形态都吃：抖音是字符串数组，皮皮虾是 [{url}] 对象数组
function firstUrlListEntry(list) {
  if (!Array.isArray(list)) return null;
  for (const e of list) {
    if (typeof e === 'string' && /^https?:\/\//i.test(e)) return e;
    if (e && typeof e.url === 'string' && /^https?:\/\//i.test(e.url)) return e.url;
  }
  return null;
}

// video_list 全部档位（供 variants）：与 pickVideoListBest 同一套取址/打分规则，保证第一档就是旧版选的那档
function videoListRenditions(vl) {
  const arr = Array.isArray(vl) ? vl : (vl && typeof vl === 'object' ? Object.values(vl) : null);
  if (!arr || !arr.length) return [];
  const rends = [];
  for (const v of arr) {
    if (!v || typeof v !== 'object') continue;
    const u = decodeMaybeB64(v.main_url || v.backup_url_1 || v.backup_url) || firstUrlListEntry(v.url_list);
    if (!u) continue;
    const w = Number(v.vwidth) || Number(v.width) || 0, h = Number(v.vheight) || Number(v.height) || 0;
    rends.push({ url: u, width: w, height: h, score: (w * h) || Number(v.bitrate) || Number(v.size) || 0, name: v.definition || v.quality || '' });
  }
  return rends;
}

// 字节系多档位视频列表（video_list）：数组或 {video_1:{...}} 对象两种形态，按分辨率/码率取最高一档
function pickVideoListBest(vl) {
  const s = sortedRenditions(videoListRenditions(vl));
  return s.length ? s[0].url : null;
}

// 字节系视频提取（西瓜/头条共用）：video_list 多档位 → play_addr 风格 → 直链字段；有视频时附带封面（与 B站行为一致）
function extractByteDance(data, out) {
  const rends = videoListRenditions(deepFind(data, 'video_list'));
  const srt = sortedRenditions(rends);
  if (srt.length && !out.find(m => m.url === srt[0].url)) {
    const item = { url: srt[0].url, type: 'video' };
    if (srt[0].width) item.width = srt[0].width;
    if (srt[0].height) item.height = srt[0].height;
    const vs = variantsFromRends(rends);
    if (vs) item.variants = vs;
    out.push(item);
  }
  if (!out.some(m => m.type === 'video')) {
    const pa = deepFind(data, 'play_addr') || deepFind(data, 'video_play_addr');
    const u = pa && firstUrlListEntry(pa.url_list);
    if (u) out.push({ url: u, type: 'video' });
  }
  if (!out.some(m => m.type === 'video')) {
    for (const k of ['direct_play_url', 'play_url', 'video_url', 'download_url']) {
      const u = decodeMaybeB64(deepFind(data, k));
      if (u) { out.push({ url: u, type: 'video' }); break; }
    }
  }
  if (out.some(m => m.type === 'video')) {
    // ytfix60/100: 西瓜/头条封面全字段全部出现处按估算面积取最高档(deepFind只取首处会漏大图)
    const cands = [];
    const seenO = new Set();
    const walkCov = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8 || seenO.has(o)) return;
      seenO.add(o);
      for (const [k, v] of Object.entries(o)) {
        if (/^(poster_url|detail_video_large_image|cover_image|origin_cover|cover|dynamic_cover|animated_cover|poster|thumbnail)$/i.test(k)) cands.push(...coverCandsFrom(v, /origin|large/i.test(k) ? 10 : 0));
        else walkCov(v, depth + 1);
      }
    };
    walkCov(data, 0);
    const cu = pickBestCover(cands.filter(c => !isVideoUrl(c.url)));
    if (cu && /^https?:\/\//i.test(cu) && !out.find(m => m.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
    const pv = previewSpriteFrom(data); if (pv && !out.find(m => m.url === pv.url)) out.push(pv); // ytfix134
  }
}

async function parseXigua(url) {
  let target = url;
  let m = target.match(/ixigua\.com\/(?:video\/)?(\d{10,})/); // ytfix40: /video/<id> 形一并认
  if (!m) {
    // v.ixigua.com 等短链先跟随跳转拿真实地址（同 B站 b23.tv 的处理）
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    m = target.match(/(\d{15,})/);
  }
  if (!m) throw new Error('西瓜链接里没找到作品ID');
  const itemId = m[1];
  const out = [];
  let firstErr = null;
  let textParts = null;
  let pdObj = null;
  // 正文取法（2026-12-06 修）：实测整段 text 缺失——旧 strField 靠 deepFind 命中第一个同名键就停，
  // 值是对象/空串或嵌套超过 6 层就漏掉。改用 strFieldDeep 继续找非空字符串，并多备几个候选键。
  // ytfix42 合并择优：详情阶梯顶档高于已保留视频时整体替换（旧版先到先得整组丢弃）
  const mergeTmp = (tmp) => {
    const tmpV = tmp.find(x => x.type === 'video');
    const keptIdx = out.findIndex(x => x.type === 'video');
    if (tmpV && keptIdx >= 0) {
      const better = mediaTopShort([tmpV]) > mediaTopShort([out[keptIdx]])
        || (mediaHasLadder([tmpV]) && !mediaHasLadder([out[keptIdx]]) && mediaTopShort([tmpV]) >= mediaTopShort([out[keptIdx]]));
      if (better) out[keptIdx] = tmpV;
      else if (!out[keptIdx].variants && tmpV.variants && tmpV.url === out[keptIdx].url) out[keptIdx].variants = tmpV.variants;
    }
    const hasVideo = out.some(x => x.type === 'video');
    for (const mm of tmp) {
      if (mm.type === 'video' && hasVideo) continue;
      if (!out.find(x => x.url === mm.url)) out.push(mm);
    }
  };
  const partsOf = d => d ? {
    title: strFieldDeep(d, ['title', 'video_title', 'name']),
    body: strFieldDeep(d, ['abstract', 'description', 'desc']),
    author: bytedanceAuthor(d) || strFieldDeep(d, ['author_name', 'user_name']),
  } : null;
  // 播放链接接口直接返回明文直链，优先用它（详情接口里的地址是 Base64 编码的）
  try {
    const pd = await tikhub('/api/v1/xigua/app/v2/fetch_one_video_play_url?item_id=' + encodeURIComponent(itemId));
    if (typeof pd === 'string') { const u = decodeMaybeB64(pd); if (u) out.push({ url: u, type: 'video' }); }
    else { pdObj = pd; extractByteDance(pd, out); if (!out.length) collectMedia(pd, out); }
  } catch (e) { firstErr = e; }
  // 详情 V2 补封面；播放接口失败时详情里的 Base64 地址也能兜底解出视频（已拿到视频就不重复加，避免存两份）
  try {
    const dd = await tikhub('/api/v1/xigua/app/v2/fetch_one_video_v2?item_id=' + encodeURIComponent(itemId));
    textParts = partsOf(dd);
    const tmp = [];
    extractByteDance(dd, tmp);
    if (!tmp.length) collectMedia(dd, tmp);
    mergeTmp(tmp);
  } catch (e) { if (!firstErr) firstErr = e; }
  // V2 详情失败/没给出正文时，再试 V1 详情（fetch_one_video）：2026-12-07 实测 V2 被 TikHub
  // 回 HTTP 400（其上游故障），而播放接口的载荷里根本没有标题/作者（里面的 account_name 是
  // App 名 "xigua"，不是作者，不能拿来凑数）——正文只能靠详情接口，两个都试过才算尽力。
  if (!textParts || (!textParts.title && !textParts.body)) {
    try {
      const d1 = await tikhub('/api/v1/xigua/app/v2/fetch_one_video?item_id=' + encodeURIComponent(itemId));
      const p1 = partsOf(d1);
      if (p1 && (p1.title || p1.body)) {
        textParts = p1;
        const tmp = [];
        extractByteDance(d1, tmp);
        if (!tmp.length) collectMedia(d1, tmp);
        mergeTmp(tmp);
      }
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  if (!out.length) {
    // ytfix40: ixigua 形三接口全空时落回抖音提取器——西瓜作品与抖音同 aweme 体系，
    // iesdouyin /xg/video/<id> 形巡检实测能存；原链接与 iesdouyin 形各试一次。
    for (const share of [url, 'https://www.iesdouyin.com/xg/video/' + itemId]) {
      try {
        const dd2 = await tikhub('/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(share));
        const o2 = extractDouyin(dd2);
        if (!o2.length) collectMedia(dd2, o2);
        if (o2.length) { out.push(...o2); if (!textParts || (!textParts.title && !textParts.body)) { const dt = douyinText(dd2, url); if (dt) textParts = { title: dt.title, body: dt.body, author: dt.author }; } break; }
      } catch (e) { if (e && e.capBlocked) throw e; if (!firstErr) firstErr = e; }
    }
  }
  if (!out.length) throw firstErr || new Error('西瓜解析没有返回媒体');
  // 详情没给出正文时，播放接口的载荷里若带了标题/作者就用它兜底（不额外花调用）
  if (textParts && !textParts.title && !textParts.body && pdObj) {
    const p2 = partsOf(pdObj);
    if (p2 && (p2.title || p2.body)) textParts = p2;
  }
  return { media: out, text: makeText(textParts || {}, url) };
}

function extractToutiaoImages(data, out) {
  // 图集/图文的图片列表（头条图文帖的主要媒体）
  for (const key of ['image_list', 'gallery']) {
    const list = deepFind(data, key);
    if (!Array.isArray(list) || !list.length) continue;
    for (const im of list) {
      if (!im) continue;
      // ytfix42: origin/large 原图字段优先于 im.url 缩略档（旧顺序先取 url 漏原图）
      let u = null;
      if (typeof im === 'string') u = im;
      else {
        const cands = [
          im.origin && im.origin.url, im.origin_image && im.origin_image.url, im.origin_url,
          im.large && im.large.url, im.large_image && im.large_image.url, im.large_url,
          firstUrlListEntry(im.origin && im.origin.url_list), firstUrlListEntry(im.large && im.large.url_list),
          firstUrlListEntry(im.url_list), im.url,
        ].filter(x => typeof x === 'string' && /^https?:\/\//i.test(x));
        u = cands[0] || null;
      }
      if (u && !out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
    }
    if (out.length) return;
  }
  // 图文正文是 HTML，图片在 <img> 里
  const content = deepFind(data, 'content');
  if (typeof content === 'string') {
    for (const mm of content.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
      const u = mm[1].replace(/&amp;/g, '&');
      if (/^https?:\/\//i.test(u) && !out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
      if (out.length >= 20) break;
    }
  }
}

// ===== 今日头条图文 SSR（ytfix28 免费路线）：文章页对爬虫 UA 直接下发完整 SSR——
// 标题/作者在 meta 区，正文在 .article-content 块里，正文图带 tplv 变体参数，
// 改写为 tplv-tt-origin-web 即原图（2026-12-10 真链核查：一张 1267×713 JPEG 实测为原图）。
// 只服务图文帖；头条视频的播放数据只存在于 app 签名载荷里（已核查的死胡同），不在此列。
const TOUTIAO_BASE = process.env.TOUTIAO_BASE || 'https://www.toutiao.com';
async function toutiaoArticleSsr(id, url) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
  let html = '';
  try {
    const r = await fetch(TOUTIAO_BASE + '/article/' + id + '/', { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)' }, signal: ctl.signal });
    if (!r.ok) return null;
    html = await r.text();
  } finally { clearTimeout(to); }
  // 正文块：定位带 article-content 的 div，按 div 嵌套深度截出它的内部 HTML
  const dm = html.match(/<div[^>]*class="[^"]*article-content[^"]*"[^>]*>/i);
  if (!dm) return null;
  const start = dm.index + dm[0].length;
  let depth = 1, inner = '';
  const tagRe = /<\/?div\b[^>]*>/gi; tagRe.lastIndex = start;
  let tm;
  while ((tm = tagRe.exec(html))) {
    if (tm[0].startsWith('</')) { depth--; if (!depth) { inner = html.slice(start, tm.index); break; } }
    else if (!/\/>$/.test(tm[0])) depth++;
  }
  if (!inner) return null;
  const imgs = [];
  for (const tag of inner.matchAll(/<img\b[^>]*>/gi)) {
    const t = tag[0];
    if (/avatar/i.test(t)) continue;
    let u = null;
    for (const a of ['data-src', 'src']) { const mm = t.match(new RegExp(a + '=["\']([^"\']+)["\']', 'i')); if (mm) { u = mm[1]; break; } }
    if (!u) continue;
    u = u.replace(/&amp;/g, '&').trim();
    if (!/^https?:\/\//i.test(u)) continue;
    if (/avatar|icon|emoji|logo|sprite/i.test(u)) continue;
    // 变体改写为原图档：~tplv-tt-cs0:… / ~tplv-tt-origin:… 等一律换成 ~tplv-tt-origin-web
    u = u.replace(/~tplv-[^:?&#]+/i, '~tplv-tt-origin-web');
    if (!imgs.find(x => x.url === u)) imgs.push({ url: u, type: 'image' });
  }
  if (!imgs.length) return null;
  // 有 tplv 原图时只留原图（混排的占位/图标图多半没有 tplv 段）
  const withOrigin = imgs.filter(x => x.url.includes('tplv-tt-origin-web'));
  const media = withOrigin.length ? withOrigin : imgs;
  const titleM = html.match(/property="og:title"[^>]*content="([^"]+)"/i) || html.match(/<title>([^<]+)<\/title>/i);
  const title = titleM ? titleM[1].replace(/\s*-\s*今日头条\s*$/, '').trim() : '';
  const authorM = html.match(/<meta[^>]*name="author"[^>]*content="([^"]+)"/i) || html.match(/"author_name"\s*:\s*"([^"]+)"/) || html.match(/"media_name"\s*:\s*"([^"]+)"/) || html.match(/"source"\s*:\s*"([^"]+)"/);
  const author = authorM ? authorM[1] : '';
  return { media, text: makeText({ title, body: inner, bodyIsHtml: true, author }, url) };
}

async function parseToutiao(url) {
  let target = url;
  let m = target.match(/toutiao\.com\/(?:video|article)\/(\d{10,})/) || target.match(/toutiao\.com\/a(\d{10,})/);
  if (!m) {
    // m.toutiao.com/is/ 等分享短链先跟随跳转（同微博 t.cn 的处理）
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    m = target.match(/toutiao\.com\/(?:video|article)\/(\d{10,})/) || target.match(/toutiao\.com\/a(\d{10,})/) || target.match(/(\d{15,})/);
  }
  if (!m) throw new Error('头条链接里没找到作品ID');
  const id = m[1];
  // 图文帖先走免费 SSR（ytfix28）：命中就不再花下面最多 4 次 TikHub 调用；
  // 拿不到（页面结构变了/纯文字文章）再落回既有付费链，一字不变。
  // 视频帖（/video/）不走 SSR，行为与旧版完全一致。
  if (/\/article\//.test(target) || /\/a\d{10,}/.test(target)) {
    try {
      const ssr = await toutiaoArticleSsr(id, url);
      if (ssr && ssr.media.length) { console.log('[parse] via=toutiao-ssr ok n=' + ssr.media.length); return ssr; }
    } catch (e) { console.log('[parse] via=toutiao-ssr FAIL', e.message || ''); }
  }
  const out = [];
  let firstErr = null;
  const textCands = [];
  const grabText = d => {
    const content = deepFind(d, 'content');
    const isHtml = typeof content === 'string' && content.includes('<');
    const parts = { title: strField(d, ['title']), body: isHtml ? content : strField(d, ['abstract', 'description', 'desc']), bodyIsHtml: isHtml, author: bytedanceAuthor(d) || strField(d, ['source']) };
    if (parts.title || parts.body) textCands.push(parts);
  };
  const tryVideo = async () => {
    const d = await tikhub('/api/v1/toutiao/app/get_video_info?group_id=' + encodeURIComponent(id));
    grabText(d);
    extractByteDance(d, out);
    if (!out.length) collectMedia(d, out);
  };
  const tryArticle = async () => {
    const d = await tikhub('/api/v1/toutiao/app/get_article_info?group_id=' + encodeURIComponent(id));
    grabText(d);
    extractToutiaoImages(d, out);
    if (!out.length) { extractByteDance(d, out); if (!out.length) collectMedia(d, out); }
  };
  // 按链接形态先试对应接口，拿不到媒体再试另一个（类型判错时兜底，第二次调用只在第一次为空时发生）
  // ytfix40 头条视频诚实化：/video/ 链接必须拿到 video 才算成功——只拿到封面/logo 不停链、不假成功
  const isVideoLink = /\/video\//.test(target) || /\/video\//.test(url);
  const toutiaoDone = () => out.length && (!isVideoLink || out.some(x => x.type === 'video'));
  const seq = isVideoLink ? [tryVideo, tryArticle] : [tryArticle, tryVideo];
  for (const fn of seq) {
    try { await fn(); } catch (e) { if (!firstErr) firstErr = e; }
    if (toutiaoDone()) break;
  }
  if (!out.length) {
    // 2026-12-06 补：app 两个接口对真实视频链接都返回空（真链验收实测），再试 web 版接口
    // （参数名是 aweme_id 不是 group_id）。只在 app 全空时才花这两次调用。
    const tryWebVideo = async () => {
      const d = await tikhub('/api/v1/toutiao/web/get_video_info?aweme_id=' + encodeURIComponent(id));
      grabText(d);
      extractByteDance(d, out);
      if (!out.length) collectMedia(d, out);
    };
    const tryWebArticle = async () => {
      const d = await tikhub('/api/v1/toutiao/web/get_article_info?aweme_id=' + encodeURIComponent(id));
      grabText(d);
      extractToutiaoImages(d, out);
      if (!out.length) { extractByteDance(d, out); if (!out.length) collectMedia(d, out); }
    };
    const wseq = isVideoLink ? [tryWebVideo, tryWebArticle] : [tryWebArticle, tryWebVideo];
    for (const fn of wseq) {
      try { await fn(); } catch (e) { if (!firstErr) firstErr = e; }
      if (toutiaoDone()) break;
    }
  }
  // 过滤占位图后重新判定：视频链接无视频 → 抛错落 OG（OG 也无视频时 core 守卫回 422），绝不拿封面冒充
  for (let i = out.length - 1; i >= 0; i--) if (isPlaceholderImg(out[i].url)) out.splice(i, 1);
  if (isVideoLink && !out.some(x => x.type === 'video')) throw firstErr || new Error('头条视频未拿到视频媒体');
  if (!out.length) throw firstErr || new Error('头条解析没有返回媒体');
  let bestParts = null;
  for (const p of textCands) { if (!bestParts || (p.body || '').length > (bestParts.body || '').length) bestParts = p; }
  return { media: out, text: makeText(bestParts || {}, url) };
}

async function parsePipixia(url) {
  let target = url;
  let m = target.match(/\/(?:item|post)\/(\d{10,})/) || target.match(/[?&](?:item_id|cell_id)=(\d{10,})/);
  if (!m) {
    // h5.pipix.com/s/xxxx 分享短链先跟随跳转，真实地址是 /item/<id>
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    m = target.match(/\/(?:item|post)\/(\d{10,})/) || target.match(/[?&](?:item_id|cell_id)=(\d{10,})/) || target.match(/(\d{15,})/);
  }
  if (!m) throw new Error('皮皮虾链接里没找到作品ID');
  const data = await tikhub('/api/v1/pipixia/app/fetch_post_detail?cell_id=' + encodeURIComponent(m[1]));
  const out = [];
  const item = deepFind(data, 'item') || data;
  const video = (item && typeof item === 'object') ? item.video : null;
  if (video && typeof video === 'object') {
    // 2026-12-07 真链抓包定位：video_download / video_fallback 的 url_list 是空数组、也没有 video_play 键，
    // 旧版只看这两处所以永远只剩封面。真播放地址在 video_high / video_mid / video_low 的 url_list
    // （元素是 {url} 对象，与抖音的字符串数组不同）和 item.origin_video_download 里。
    // 候选全收后按分辨率（宽×高）取最高档，同分按候选顺序（video_high 优先），与抖音选档口径一致；
    // 例外：origin_video_download（原画）在场时优先于同分辨率的 video_high，见下方选档处。
    const cands = [];
    const addCand = (o, isOrigin) => {
      if (!o || typeof o !== 'object') return;
      const u = firstUrlListEntry(o.url_list) || (typeof o.url === 'string' && /^https?:\/\//i.test(o.url) ? o.url : null);
      if (!u) return;
      const ex = cands.find(c => c.url === u);
      if (ex) { if (isOrigin) ex.origin = true; return; }
      const w = Number(o.width) || 0, h = Number(o.height) || 0;
      cands.push({ url: u, width: w, height: h, score: w * h, origin: !!isOrigin });
    };
    addCand(video.video_high);
    addCand(video.video_mid);
    addCand(video.video_low);
    addCand(item.origin_video_download, true);
    addCand(video.video_download);
    addCand(video.video_fallback);
    addCand(video.video_play);
    addCand(video);
    {
      // ytfix42: video_model 阶梯始终并入候选比较（旧版仅候选全空才看，高档被挡）
      for (const holder of [video.video_high, video]) {
        const vm = holder && typeof holder.video_model === 'string' ? holder.video_model : '';
        if (!vm) continue;
        try {
          for (const r of videoListRenditions((JSON.parse(vm) || {}).video_list)) {
            if (!cands.find(c => c.url === r.url)) cands.push({ url: r.url, width: r.width, height: r.height, score: (r.width * r.height) || r.score || 0, origin: false });
          }
        } catch {}
      }
    }
    if (cands.length) {
      cands.sort((a, b) => b.score - a.score);
      // ytfix42 origin 门：原画分辨率低于最高转码档时不覆盖（旧版无条件覆盖降档）；
      // 同分/更高/尺寸未知才走原画优先（实测同分辨率原画码率更高）。
      const bestNonOrigin = cands.find(c => !c.origin);
      const originCand = cands.find(c => c.origin && (!bestNonOrigin || !c.score || c.score >= bestNonOrigin.score));
      if (originCand) {
        // 原画优先（2026-12-09 实测升级）：origin_video_download 是转码前的原文件（实测同为
        // 1280×720 时码率 1.64Mbps 对 video_high 转码版 0.92Mbps）——两者同分辨率同分时，
        // 旧版按候选顺序永远选 video_high，选不到原画。有原画时以它作主视频，其余档
        // （含 video_high）挂 variants 保底可达；没有原画时走旧逻辑，一字不变。
        const item = { url: originCand.url, type: 'video' };
        const vs = [];
        const seenL = new Set();
        const pushV = (c, label) => { if (seenL.has(label)) return; seenL.add(label); vs.push({ label, url: c.url, width: c.width || 0, height: c.height || 0 }); };
        const ow = originCand.width || 0, oh = originCand.height || 0;
        const oShort = ow > 0 && oh > 0 ? Math.min(ow, oh) : (oh || ow);
        pushV(originCand, oShort ? '原画 ' + oShort + 'P' : '原画');
        for (const c of cands) { if (c !== originCand) pushV(c, variantLabel(c.width, c.height, '')); }
        if (vs.length >= 2) item.variants = vs;
        out.push(item);
      } else {
        const item = { url: cands[0].url, type: 'video' };
        if (cands[0].width) item.width = cands[0].width;
        if (cands[0].height) item.height = cands[0].height;
        const vs = variantsFromRends(cands.map(c => ({ url: c.url, width: c.width || 0, height: c.height || 0, score: c.score || 0, name: c.origin ? '原画' : '' })));
        if (vs) item.variants = vs;
        out.push(item);
      }
    }
    const cu = pickBestCover([
      ...coverCandsFrom(video.origin_cover, 10), ...coverCandsFrom(video.cover_image),
      ...coverCandsFrom(video.cover), ...coverCandsFrom(video.dynamic_cover, 0, 0.4),
      ...coverCandsFrom(video.animated_cover, 0, 0.4),
      ...coverCandsFrom(item.cover), ...coverCandsFrom(item.poster),
    ].filter(c => !isVideoUrl(c.url)));
    if (cu && /^https?:\/\//i.test(cu) && !out.find(x => x.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
  }
  // 图文帖：图片列表
  if (item && typeof item === 'object') {
    for (const list of [item.images, item.image_list, item.pictures]) {
      if (!Array.isArray(list) || !list.length) continue;
      for (const im of list) {
        if (!im) continue;
        const u = typeof im === 'string' ? im : (im.url || firstUrlListEntry(im.url_list));
        if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
      }
      if (out.length) break;
    }
  }
  if (!out.some(x => x.role === 'cover') && !out.some(x => x.type === 'video')) { const fi = out.find(x => x.type === 'image'); if (fi) fi.role = 'cover'; }
  if (!out.length) collectMedia(data, out);
  const it = item && typeof item === 'object' ? item : {};
  const authorObj = it.author || it.user;
  return { media: out, text: makeText({ title: typeof it.title === 'string' ? it.title : (video && typeof video.title === 'string' ? video.title : ''), body: typeof it.content === 'string' ? it.content : (video && typeof video.text === 'string' ? video.text : ''), author: (authorObj && typeof authorObj === 'object' ? (authorObj.name || authorObj.nickname || '') : '') || strField(it, ['author_name']) }, url) };
}

// ===== 知乎 / 公众号共用：正文 HTML 提取 =====
// 收集所有名为 content / content_html 的字符串字段（知乎回答/文章/想法、公众号文章的正文都放这里）
// ytfix40: 公众号原始载荷的正文 HTML 带 JS 转义（\x26=&、\x3c=< 等），不反转义时
// img/video 正则在转义处截断——46 图只回 1 图、视频链截断 403 的根因。收集时统一反转义。
function unescapeJsEscapes(s) {
  return String(s == null ? '' : s)
    .replace(/\\x([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\//g, '/');
}
function collectHtmlStrings(node, out, depth) {
  if (!node || (depth || 0) > 6 || out.length >= 5) return;
  if (Array.isArray(node)) { node.forEach(n => collectHtmlStrings(n, out, (depth || 0) + 1)); return; }
  if (typeof node === 'object') {
    for (const k of Object.keys(node)) {
      const v = node[k];
      if ((k === 'content' || k === 'content_html' || k === 'content_noencode') && typeof v === 'string' && (v.includes('<') || v.includes('\\x3c'))) { out.push(unescapeJsEscapes(v)); continue; }
      collectHtmlStrings(v, out, (depth || 0) + 1);
    }
  }
}

// 从 HTML 里按属性优先级取 <img> 地址（知乎原图在 data-original；微信懒加载图在 data-src）
function imgUrlsFromHtml(html, attrs) {
  const urls = [];
  for (const tag of String(html).matchAll(/<img\b[^>]*>/gi)) {
    for (const a of attrs) {
      const m = tag[0].match(new RegExp(a + '=["\']([^"\']+)["\']', 'i'));
      if (m) { const u = m[1].replace(/&amp;/g, '&'); if (/^https?:\/\//i.test(u)) { urls.push(u); break; } }
    }
  }
  return urls;
}

function videoUrlsFromHtml(html) {
  const urls = [];
  for (const tag of String(html).matchAll(/<video\b[^>]*>/gi)) {
    const m = tag[0].match(/src=["']([^"']+)["']/i);
    if (m && /^https?:\/\//i.test(m[1])) urls.push(m[1].replace(/&amp;/g, '&'));
  }
  return urls;
}

// ===== 知乎：回答走 fetch_answer_detail、专栏文章走 fetch_column_article_detail、想法走 fetch_pin_detail =====
// 知乎视频 playlist 全部档位（供 variants）：数组或按清晰度分键的对象都吃，取址/打分与旧版 pickZhihuVideo 一致
function zhihuRenditions(data) {
  const pl = deepFind(data, 'playlist');
  const rends = [];
  const add = (p, keyName) => {
    if (!p || typeof p !== 'object') return;
    const u = p.play_url || p.url;
    if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return;
    const w = Number(p.width) || 0, h = Number(p.height) || 0;
    rends.push({ url: u, width: w, height: h, score: (w * h) || Number(p.size) || 0, name: p.definition || p.quality || p.name || keyName || '' });
  };
  if (Array.isArray(pl)) pl.forEach(p => add(p, ''));
  else if (pl && typeof pl === 'object') Object.entries(pl).forEach(([k, p]) => add(p, k));
  // 回答里内嵌的视频有时单独挂在一个 video 对象里（自带 play_url 或内嵌 playlist），一并收
  const vobj = deepFind(data, 'video');
  if (vobj && typeof vobj === 'object') {
    add(vobj, '');
    if (Array.isArray(vobj.playlist)) vobj.playlist.forEach(p => add(p, ''));
    else if (vobj.playlist && typeof vobj.playlist === 'object') Object.entries(vobj.playlist).forEach(([k, p]) => add(p, k));
  }
  return rends;
}

function extractZhihu(data, out) {
  const push = (url, type) => { if (url && /^https?:\/\//i.test(url) && !out.find(x => x.url === url) && out.length < 20) out.push({ url, type }); };
  const rends = zhihuRenditions(data);
  const srt = sortedRenditions(rends);
  let video = srt.length ? srt[0].url : null;
  if (!video) {
    for (const k of ['play_url', 'video_url']) {
      const u = deepFind(data, k);
      if (typeof u === 'string' && isVideoUrl(u)) { video = u; break; }
    }
  }
  if (video) {
    const item = { url: video, type: 'video' };
    const vs = variantsFromRends(rends);
    if (vs) item.variants = vs;
    if (!out.find(x => x.url === video) && out.length < 20) out.push(item);
  }
  // 想法图片 / 结构化 images 数组（元素是 {url} 或字符串）
  const images = deepFind(data, 'images');
  if (Array.isArray(images)) for (const im of images) {
    if (!im) continue;
    push(typeof im === 'string' ? im : (im.url || firstUrlListEntry(im.url_list)), 'image');
  }
  // 想法 content 块数组里的直链（图片块/视频块自带 url）
  const blocks = deepFind(data, 'content');
  if (Array.isArray(blocks)) for (const b of blocks) {
    if (b && typeof b.url === 'string') push(b.url, isVideoUrl(b.url) ? 'video' : 'image');
  }
  // 正文 HTML：图片取原图（data-original 优先），顺带收 <video src>
  const htmls = [];
  collectHtmlStrings(data, htmls);
  for (const h of htmls) {
    for (const u of videoUrlsFromHtml(h)) push(u, 'video');
    for (const u of imgUrlsFromHtml(h, ['data-original', 'data-actualsrc', 'src'])) {
      if (/zhihu\.com\/equation/i.test(u)) continue; // 公式渲染图不是正文图片
      push(u, 'image');
    }
  }
  // 专栏文章封面（title_image / image_url）：没被正文收录时补到图片队首，并标 role=cover
  const zhCands = [];
  for (const [k, bonus] of [['title_image', 20], ['cover', 10], ['image_url', 0], ['thumbnail', -10]]) {
    const v = deepFind(data, k);
    if (v) zhCands.push(...coverCandsFrom(v, bonus));
  }
  const cover = pickBestCover(zhCands.filter(c => !/avatar|head|face/i.test(c.url)));
  if (cover) {
    const ex = out.find(x => x.url === cover);
    if (ex) { if (ex.type === 'image' && !ex.role) ex.role = 'cover'; }
    else {
      const idx = out.findIndex(x => x.type === 'image');
      if (idx === -1) out.push({ url: cover, type: 'image', role: 'cover' }); else out.splice(idx, 0, { url: cover, type: 'image', role: 'cover' });
    }
  }
  // 有视频但没封面时，用视频缩略图当封面并标 role=cover（同 B站附带封面的行为）
  if (video && !cover) {
    const th = deepFind(data, 'thumbnail');
    if (typeof th === 'string' && /^https?:\/\//i.test(th) && !out.find(x => x.url === th)) out.splice(1, 0, { url: th, type: 'image', role: 'cover' });
  }
}

async function parseZhihu(url) {
  let target = url;
  let kind = null, id = null;
  const tryMatch = () => {
    let m = target.match(/zhihu\.com\/zvideo\/(\d+)/);
    if (m) { kind = 'zvideo'; id = m[1]; return; }
    m = target.match(/\/answer\/(\d+)/) || target.match(/zhihu\.com\/answer\/(\d+)/);
    if (m) { kind = 'answer'; id = m[1]; return; }
    m = target.match(/zhuanlan\.zhihu\.com\/p\/(\d+)/) || target.match(/zhihu\.com\/p\/(\d+)/);
    if (m) { kind = 'article'; id = m[1]; return; }
    m = target.match(/\/pin\/(\d+)/);
    if (m) { kind = 'pin'; id = m[1]; return; }
  };
  tryMatch();
  if (!id) {
    // App 分享链可能不带标准路径，先跟随跳转拿真实地址（同 B站 b23.tv 的处理）
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    tryMatch();
  }
  if (!id) throw new Error('知乎链接里没找到回答/文章/想法ID');
  if (kind === 'zvideo') return parseZhihuZvideo(url, id);
  let data;
  if (kind === 'answer') data = await tikhub('/api/v1/zhihu/web/fetch_answer_detail?answer_id=' + encodeURIComponent(id));
  else if (kind === 'article') data = await tikhub('/api/v1/zhihu/web/fetch_column_article_detail?article_id=' + encodeURIComponent(id));
  else data = await tikhub('/api/v1/zhihu/web/fetch_pin_detail?pin_id=' + encodeURIComponent(id));
  const out = [];
  extractZhihu(data, out);
  if (!out.length) collectMedia(data, out);
  // 正文：回答/专栏走正文 HTML；想法拼 content 块里的文字（或纯文本 content）
  const htmls = []; collectHtmlStrings(data, htmls);
  let body = '', bodyIsHtml = false;
  if (htmls.length) { body = htmls.sort((a, b) => b.length - a.length)[0]; bodyIsHtml = true; }
  else {
    const c = deepFind(data, 'content');
    if (typeof c === 'string') body = c;
    else if (Array.isArray(c)) body = c.map(b => (b && typeof b === 'object' ? (typeof b.text === 'string' ? b.text : (typeof b.content === 'string' ? b.content : '')) : '')).filter(Boolean).join('\n');
  }
  const authorObj = deepFind(data, 'author');
  const author = authorObj && typeof authorObj === 'object' ? (authorObj.name || '') : (typeof authorObj === 'string' ? authorObj : '');
  // 标题：回答的标题是它所属问题的 title（question 对象里）。旧版 strField 全局搜 'title'，
  // 会先命中作者资料里的同名键——实测把作者头衔（如"中国农业大学 工商管理硕士"）当成了标题。
  const qObj = deepFind(data, 'question');
  let zhTitle = (qObj && typeof qObj === 'object' && typeof qObj.title === 'string') ? qObj.title : '';
  if (!zhTitle) zhTitle = strField(data, ['title']);
  const headline = authorObj && typeof authorObj === 'object' ? (authorObj.headline || '') : '';
  if (zhTitle && headline && zhTitle === headline) zhTitle = '';
  // ytfix40: 纯文字回答独立买家文案，与真解析失败区分（不落 OG 冲成通用报错）
  if (!out.length && (body || zhTitle)) { const e = new Error('知乎纯文字内容无媒体'); e.buyer = '这条知乎内容是纯文字，没有图片或视频可保存'; throw e; }
  return { media: out, text: makeText({ title: zhTitle, body, bodyIsHtml, author }, url) };
}

// 知乎视频（zvideo）：TikHub 的知乎接口没有 zvideo 详情端点（2026-12-06 对照 OpenAPI 全表确认，
// zvideo 只作为搜索的 vertical 出现）。只能抓 zvideo 页面本身：页面初始数据/HTML 里带 mp4 直链，
// 扫出来即用；抓不到就明确报错，不再误报"没找到ID"。
async function parseZhihuZvideo(url, id) {
  let html = '';
  try {
    const r = await fetch('https://www.zhihu.com/zvideo/' + encodeURIComponent(id), {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Accept-Language': 'zh-CN,zh;q=0.9' },
    });
    html = await r.text();
  } catch {}
  const out = [];
  if (html) {
    const seen = new Set();
    for (const mm of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>]+?\.mp4(?:\?[^"'\s<>]*)?/gi)) {
      const u = mm[0].replace(/\\\//g, '/').replace(/&amp;/g, '&');
      if (!seen.has(u)) { seen.add(u); out.push({ url: u, type: 'video' }); }
      if (out.length >= 5) break;
    }
    if (out.length) {
      const ogImg = (html.match(/property="og:image"[^>]*content="([^"]+)"/i) || [])[1];
      if (ogImg && !out.find(x => x.url === ogImg)) out.push({ url: ogImg.replace(/&amp;/g, '&'), type: 'image', role: 'cover' });
    }
  }
  if (!out.length) { const e = new Error('知乎视频（zvideo）暂时没解析到媒体'); e.buyer = '知乎视频链接暂时不支持保存，请换一条分享链接重试'; throw e; }
  const titleM = html.match(/property="og:title"[^>]*content="([^"]+)"/i) || html.match(/<title>([^<]+)<\/title>/i);
  const title = titleM ? titleM[1].replace(/\s*-\s*知乎\s*$/, '').trim() : '';
  return { media: out, text: makeText({ title }, url) };
}

// ===== 微信公众号：fetch_article_detail_h5（POST，文章链接直接传）=====
// 微信图文图片 CDN（mmbiz.qpic.cn）路径末段是尺寸档位（如 /640 表示宽 640），换成 /0 取原图尺寸；已是 /0 的不变
function upgradeWxImg(u) {
  const m = String(u).match(/^(https?:\/\/mmbiz\.qpic\.cn\/.+)\/(\d+)(\?.*)?$/i);
  return m ? m[1] + '/0' + (m[3] || '') : u;
}

function extractWechatMp(data, out) {
  // ytfix40: 公众号长文可达 46+ 图，20 上限会截断；放宽到 60
  const push = (url, type) => { if (url && /^https?:\/\//i.test(url) && !out.find(x => x.url === url) && out.length < 60) out.push({ url, type }); };
  // 封面：不同结构里字段名不一（原始结构是 msg_cdn_url），逐个试
  const wxCands = [];
  for (const [k, bonus] of [['msg_cdn_url', 30], ['cdn_url', 20], ['cover_image', 10], ['cover_url', 10], ['cover', 0], ['pic_url', 0], ['thumb_url', -20]]) {
    const v = deepFind(data, k);
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) wxCands.push({ url: upgradeWxImg(v), bonus });
    else if (v && typeof v === 'object') for (const c of coverCandsFrom(v, bonus)) wxCands.push({ ...c, url: upgradeWxImg(c.url) });
  }
  const cover = pickBestCover(wxCands);
  // 文章图片清单（原始结构 data.itemPictureUrls）
  const pics = deepFind(data, 'itemPictureUrls') || deepFind(data, 'pictureUrls');
  if (Array.isArray(pics)) for (const p of pics) {
    const u = typeof p === 'string' ? p : (p && (p.url || p.src));
    if (typeof u === 'string') push(upgradeWxImg(u), 'image');
  }
  // 结构化 images 数组
  const images = deepFind(data, 'images');
  if (Array.isArray(images)) for (const im of images) {
    if (!im) continue;
    const u = typeof im === 'string' ? im : (im.url || im.src);
    if (typeof u === 'string') push(upgradeWxImg(u), 'image');
  }
  // 正文 HTML：微信图片懒加载，真实地址在 data-src（src 常是占位图）
  const htmls = [];
  collectHtmlStrings(data, htmls);
  for (const h of htmls) {
    for (const u of imgUrlsFromHtml(h, ['data-src', 'src'])) {
      if (/res\.wx\.qq\.com/i.test(u)) continue; // 微信 UI 资源/占位图不是正文图片
      if (/mp\.weixin\.qq\.com/i.test(u)) continue; // 视频播放器模板页之类的微信自身页面，不是正文图片
      push(upgradeWxImg(u), 'image');
    }
  }
  // 正文里的自上传视频（2026-12-06 补：旧版只收图片，含视频的文章只回封面）：
  // HTML 的 <video src>、正文里直写的 mp4 地址、载荷里的 video_url 类字段都收
  for (const h of htmls) {
    for (const u of videoUrlsFromHtml(h)) push(u, 'video');
    for (const mm of h.matchAll(/https?:\/\/[^"'\\\s<>]+\.mp4[^"'\\\s<>]*/gi)) push(mm[0].replace(/&amp;/g, '&'), 'video');
  }
  for (const k of ['video_url', 'mp4_url', 'videoUrl', 'play_url']) {
    const v = deepFind(data, k);
    if (typeof v === 'string' && isVideoUrl(v)) { push(v, 'video'); break; }
  }
  // 公众号自上传视频（2026-12-07 实测原始载荷确认）：正文 HTML 里只有播放器 iframe、没有 mp4，
  // 直链在原始结构（raw=true）的 video_page_infos[].mp_video_trans_info[] 里（多档，
  // 取分辨率最高的一档；地址里的 &amp; 要还原）。单条视频的 video_page_info 也一并看，
  // 但它那份 trans_info 可能是空数组——两处都收齐再选最高档，别被空数组挡住。
  {
    const trans = [];
    const infos = deepFind(data, 'video_page_infos');
    if (Array.isArray(infos)) for (const vi of infos) { if (vi && Array.isArray(vi.mp_video_trans_info)) trans.push(...vi.mp_video_trans_info); }
    const single = deepFind(data, 'video_page_info');
    if (single && Array.isArray(single.mp_video_trans_info)) trans.push(...single.mp_video_trans_info);
    // ytfix40: 按视频分组去重取最佳档（多视频文章每条各取最高档；无分组键时整组取一档，与旧版一致）
    const groups = new Map();
    for (const x of trans) {
      if (!x || typeof x.url !== 'string') continue;
      const gk = String(x.vid || x.video_id || x.media_id || x.id || '_single');
      const rend = { url: unescapeJsEscapes(x.url).replace(/&amp;/g, '&'), score: (Number(x.width) || 0) * (Number(x.height) || 0) || (Number(x.filesize) || 0) };
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(rend);
    }
    for (const rends of groups.values()) { const best = sortedRenditions(rends)[0]; if (best) push(best.url, 'video'); }
  }
  // 公众号语音（2026-12-07 定案，真实载荷实测）：正文 HTML 里的语音播放器是
  // <mp-common-mpaudio voice_encode_fileid="<ID>">，可播放地址是固定拼法
  // https://res.wx.qq.com/voice/getvoice?mediaid=<ID>（实测 HTTP 200、audio/mpeg）。
  // 结构化字段 voice_in_appmsg[].voice_id 是同一个 ID（条目里没有直链字段），一并收、按 ID 去重。
  // 旧版在 voice_in_appmsg/finder_audio_card 里找直链字段的防御式扫描从未在真实载荷里命中，已退役。
  {
    const ids = [];
    const seenId = new Set();
    const addId = id => { if (id && !seenId.has(id)) { seenId.add(id); ids.push(id); } };
    for (const h of htmls) for (const mm of h.matchAll(/voice_encode_fileid="?([A-Za-z0-9_\-=]+)/g)) addId(mm[1]);
    const voices = deepFind(data, 'voice_in_appmsg');
    if (Array.isArray(voices)) for (const v of voices) { if (v && typeof v.voice_id === 'string') addId(v.voice_id); }
    for (const id of ids) push('https://res.wx.qq.com/voice/getvoice?mediaid=' + id, 'audio');
  }
  // 封面排第一并标 role=cover（已被正文收录的就地标记，不重复加）
  if (cover) {
    const ex = out.find(x => x.url === cover);
    if (ex) ex.role = 'cover';
    else out.unshift({ url: cover, type: 'image', role: 'cover' });
  }
}

async function parseWechatMp(url) {
  const out = [];
  let firstErr = null, data = null, rawData = null;
  // 先用精简结构（raw=false）；拿不到媒体再用原始结构（raw=true）兜底——第二次调用只在第一次为空时发生（同头条的省钱逻辑）
  try { data = await tikhubPost('/api/v1/wechat_mp/v2/fetch_article_detail_h5', { url, raw: false }); extractWechatMp(data, out); }
  catch (e) { firstErr = e; }
  // 2026-12-06 补：第一次只拿到一张封面时也要走原始结构——正文图片清单（itemPictureUrls）和
  // 自上传视频都在原始载荷里，旧版"有封面就不重试"会把它们全漏掉（真链验收实测）。
  const onlyCover = out.length > 0 && out.every(x => x.role === 'cover');
  // ytfix40 raw 重试触发放宽：≤1 张正文图 / 无作者 / 正文过短都疑似残缺，走原始结构补全
  const bodyImgs0 = out.filter(x => x.type === 'image' && x.role !== 'cover').length;
  const author0 = data ? strField(data, ['nick_name', 'nickname', 'author', 'msg_author']) : '';
  const hs0 = []; if (data) collectHtmlStrings(data, hs0);
  const bodyLen0 = hs0.length ? Math.max(...hs0.map(h => h.length)) : 0;
  const suspectIncomplete = !!data && (bodyImgs0 <= 1 || !author0 || bodyLen0 < 200);
  // 2026-12-07 补：正文图片改从 content_noencode 取到后，"只有封面"不再是唯一信号——
  // 自上传视频只在原始结构里，精简结构只能从正文 HTML 的播放器标记（mpvideo/video_player_tmpl）
  // 或 video_ids 字段看出这篇文章有视频；有这个信号且第一遍没拿到视频时，照样走原始结构。
  let videoHint = false;
  if (!out.some(x => x.type === 'video') && data) {
    if (deepFind(data, 'video_ids')) videoHint = true;
    else { const hs = []; collectHtmlStrings(data, hs); videoHint = hs.some(h => /mpvideo|video_player_tmpl/i.test(h)); }
  }
  if (!out.length || onlyCover || videoHint || suspectIncomplete) {
    try {
      const d2 = await tikhubPost('/api/v1/wechat_mp/v2/fetch_article_detail_h5', { url, raw: true });
      rawData = d2;
      extractWechatMp(d2, out);
      if (!out.length) collectMedia(d2, out);
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  if (!out.length && data) collectMedia(data, out);
  if (!out.length) throw firstErr || new Error('公众号解析没有返回媒体');
  // 正文：精简/原始两次响应哪个带正文用哪个（正文长的优先）
  const textFrom = d => {
    if (!d) return null;
    const hs = []; collectHtmlStrings(d, hs);
    const b = hs.length ? hs.sort((a, b2) => b2.length - a.length)[0] : '';
    return { title: strField(d, ['title', 'msg_title', 'appmsg_title']), body: b, bodyIsHtml: !!b, author: strField(d, ['nick_name', 'nickname', 'author', 'msg_author']) };
  };
  const t1 = textFrom(data), t2 = textFrom(rawData);
  const tp = (t2 && (t2.body || '').length > (t1 ? (t1.body || '').length : 0)) ? t2 : t1;
  // ytfix40 完整性校验：正文 HTML 里图片数明显多于已收图片、或有视频信号却没拿到视频
  // → 残缺结果只下发不缓存（noCache），下次重解析而不是把残缺钉进永久档
  const completeness = () => {
    let htmlImgCount = 0;
    for (const d of [data, rawData]) { if (!d) continue; const hs = []; collectHtmlStrings(d, hs); for (const h of hs) htmlImgCount = Math.max(htmlImgCount, imgUrlsFromHtml(h, ['data-src', 'src']).filter(u => !/res\.wx\.qq\.com|mp\.weixin\.qq\.com/i.test(u)).length); }
    const gotImgs = out.filter(x => x.type === 'image' && x.role !== 'cover').length;
    return { htmlImgCount, gotImgs, incomplete: (htmlImgCount > gotImgs + 2) || (videoHint && !out.some(x => x.type === 'video')) };
  };
  let comp = completeness();
  // ytfix42: 精简结构回子集（≥2图+作者+正文够长）时旧触发不查 raw，校验残缺后补查一次
  if (comp.incomplete && !rawData) {
    try {
      const d2 = await tikhubPost('/api/v1/wechat_mp/v2/fetch_article_detail_h5', { url, raw: true });
      rawData = d2;
      extractWechatMp(d2, out);
      comp = completeness();
      console.log('[wechatmp] raw recheck gotImgs=' + comp.gotImgs + ' htmlImgs=' + comp.htmlImgCount);
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  const { htmlImgCount, gotImgs, incomplete } = comp;
  if (incomplete) console.log('[wechatmp] incomplete htmlImgs=' + htmlImgCount + ' gotImgs=' + gotImgs + ' videoHint=' + videoHint + ' noCache');
  return { media: out, text: makeText(tp || {}, url), ...(incomplete ? { noCache: true } : {}) };
}

// ===== Reddit（TikHub reddit_app）：帖子详情 → 图集原图 / 视频。注意：reddit_video 的 fallback_url 是 DASH 视频轨（通常无声），
// 响应里若带合成版 MP4 字段优先用它；只有 DASH 时也先返回（静音限制见交付报告，需真链验证）。
function redditPost(data) {
  if (!data || typeof data !== 'object') return null;
  // TikHub app 接口现返回 GraphQL 结构：帖子本体在 data.postsInfoByIds[0]（2026-12-07 实测确认，
  // 旧版按老结构找 post/title 永远找不到，整条返回空）
  if (Array.isArray(data.postsInfoByIds) && data.postsInfoByIds.length && data.postsInfoByIds[0] && typeof data.postsInfoByIds[0] === 'object') return data.postsInfoByIds[0];
  if (typeof data.selftext === 'string' || typeof data.title === 'string') return data;
  for (const k of ['post', 'detail', 'info']) {
    const v = data[k];
    if (v && typeof v === 'object' && (typeof v.selftext === 'string' || typeof v.title === 'string')) return v;
  }
  return data;
}

function extractReddit(post, out) {
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  // GraphQL 结构（当前 TikHub app 接口的实际形状）：media.download.url 是 Reddit 官方打包的
  // 带声合成 MP4（优先于 DASH/HLS 播放列表）；media.still 是预览图组，有视频时取最大一张作封面
  const gm = (post && post.media && typeof post.media === 'object') ? post.media : null;
  if (gm) {
    const dl = (gm.download && typeof gm.download.url === 'string') ? gm.download.url : null;
    if (dl) push(dl, 'video');
    const still = (gm.still && typeof gm.still === 'object') ? gm.still : null;
    if (still) {
      let bestS = null;
      const tierRank = { source: 7, xxxlarge: 6, xxlarge: 5, xlarge: 4, large: 3, medium: 2, small: 1 };
      for (const k of Object.keys(tierRank)) {
        const s = still[k];
        if (s && typeof s.url === 'string') {
          const w = Number((s.dimensions && s.dimensions.width) || s.width || 0);
          const h = Number((s.dimensions && s.dimensions.height) || s.height || 0);
          const score = (w * h) || tierRank[k];
          if (!bestS || score > bestS.score) bestS = { url: s.url.replace(/&amp;/g, '&'), score };
        }
      }
      if (bestS) {
        if (out.some(x => x.type === 'video')) { if (!out.find(x => x.url === bestS.url) && out.length < 20) out.push({ url: bestS.url, type: 'image', role: 'cover' }); }
        else push(bestS.url, 'image');
      }
    }
  }
  // 视频：优先带声的合成 MP4 字段，其次 reddit_video.fallback_url（DASH 视频轨）
  const rv = deepFind(post, 'reddit_video');
  if (rv && typeof rv === 'object') {
    const muxed = [rv.download_url, rv.muxed_url, rv.mp4_url].find(u => typeof u === 'string' && u);
    const u = muxed || (typeof rv.fallback_url === 'string' ? rv.fallback_url : null) || (typeof rv.dash_url === 'string' ? rv.dash_url : null);
    if (u) push(u, 'video');
  }
  // TikHub app 载荷的视频表示不止 reddit_video 一种：再扫独立的 video 容器与裸的流地址字段
  if (!out.some(x => x.type === 'video')) {
    const vc = deepFind(post, 'video');
    if (vc && typeof vc === 'object') {
      const u = [vc.download_url, vc.muxed_url, vc.mp4_url, vc.fallback_url, vc.url, vc.dash_url, vc.hls_url].find(x => typeof x === 'string' && x);
      if (u) push(u, 'video');
    }
  }
  if (!out.some(x => x.type === 'video')) {
    for (const k of ['fallback_url', 'dash_url', 'hls_url']) {
      const u = deepFind(post, k);
      if (typeof u === 'string' && u) { push(u, 'video'); break; }
    }
  }
  // 图集：gallery_data 定顺序，media_metadata[id].s.u 是原图（地址里的 &amp; 要还原）
  const galImgs = [];
  const gpush = u => { const c = String(u || '').replace(/&amp;/g, '&'); if (c && !galImgs.includes(c)) { galImgs.push(c); push(c, 'image'); } };
  const gallery = deepFind(post, 'gallery_data');
  const mm = deepFind(post, 'media_metadata');
  if (gallery && Array.isArray(gallery.items) && mm && typeof mm === 'object') {
    for (const it of gallery.items) {
      const meta = it && mm[it.media_id];
      const s = meta && meta.s;
      if (s && typeof s.u === 'string') gpush(s.u);
    }
  }
  // GraphQL 形态（2026-12-07 扩容）：字段变驼峰 gallery / mediaMetadata，条目键 mediaId，
  // 原图在 s.u 或 s.url；也有的条目自带 s/source 档位对象。两种都按 gallery 的顺序收齐最大档。
  if (!galImgs.length) {
    const g2 = deepFind(post, 'gallery');
    const mm2 = deepFind(post, 'mediaMetadata') || mm;
    const items2 = g2 && Array.isArray(g2.items) ? g2.items : (Array.isArray(g2) ? g2 : []);
    for (const it of items2) {
      if (!it || typeof it !== 'object') continue;
      const mid = it.mediaId || it.media_id || it.id;
      const meta = (mid && mm2 && typeof mm2 === 'object') ? mm2[mid] : null;
      const s = (meta && meta.s) || it.s || it.source || null;
      const su = s && (typeof s.u === 'string' ? s.u : (typeof s.url === 'string' ? s.url : ''));
      if (su) { gpush(su); continue; }
      // GraphQL 图集的真实形状（2026-12-07 raw 抓包确认，/gallery/1v93535）：gallery.items[].media
      // 是 ImageAsset——原图直链在 media.url（i.redd.it 全尺寸），另有 small→xxxlarge 预览档；
      // 载荷里根本没有 mediaMetadata/media_metadata，旧代码按那两个键找图永远落空（"没有返回媒体"）。
      // 原图优先；没有原图时取最宽的一档预览。
      const im = (it.media && typeof it.media === 'object') ? it.media : null;
      if (im) {
        if (typeof im.url === 'string' && isImageUrl(im.url)) { gpush(im.url); continue; }
        let bestIm = null;
        for (const k of ['xxxlarge', 'xxlarge', 'xlarge', 'large', 'medium', 'small']) {
          const rs = im[k];
          if (rs && typeof rs.url === 'string') {
            const w = Number((rs.dimensions && rs.dimensions.width) || 0);
            if (!bestIm || w > bestIm.w) bestIm = { url: rs.url, w };
          }
        }
        if (bestIm) { gpush(bestIm.url); continue; }
      }
      const du = (it.media && typeof it.media === 'object' && it.media.download && typeof it.media.download.url === 'string') ? it.media.download.url
        : (typeof it.url === 'string' && isImageUrl(it.url) ? it.url : '');
      if (du) gpush(du);
    }
  }
  // 图集帖（无视频）时第一张标封面——指令的封面模式才有得存（与抖音图文的封面语义一致）
  if (galImgs.length && !out.some(x => x.type === 'video') && !out.some(x => x.role === 'cover')) {
    const first = out.find(x => x.url === galImgs[0]);
    if (first) first.role = 'cover';
  }
  // 单图帖：帖子地址本身就是图片直链时收下（视频帖的地址是 v.redd.it 页面，不会命中图片判断）
  const directUrl = (typeof post.url_overridden_by_dest === 'string' && post.url_overridden_by_dest) || (typeof post.url === 'string' ? post.url : '');
  if (directUrl && isImageUrl(directUrl)) push(directUrl, 'image');
  // 预览图兜底：上面都没拿到时用 preview 的原图;有视频没封面时取preview最大档作封面(ytfix100)
  {
    const preview = deepFind(post, 'preview');
    const imgs = preview && Array.isArray(preview.images) ? preview.images : [];
    if (!out.length) {
      for (const im of imgs) { const s = im && im.source; if (s && typeof s.url === 'string') push(s.url.replace(/&amp;/g, '&'), 'image'); }
    } else if (out.some(x => x.type === 'video') && !out.some(x => x.role === 'cover') && imgs.length) {
      const cands = [];
      for (const im of imgs) {
        if (im && im.source) cands.push(...coverCandsFrom({ url: String(im.source.url || '').replace(/&amp;/g, '&'), width: im.source.width, height: im.source.height }, 10));
        if (im && Array.isArray(im.resolutions)) for (const r of im.resolutions) if (r && typeof r.url === 'string') cands.push({ url: r.url.replace(/&amp;/g, '&'), width: Number(r.width) || 0, height: Number(r.height) || 0 });
      }
      const th = pickBestCover(cands);
      if (th && !out.find(x => x.url === th) && out.length < 20) out.push({ url: th, type: 'image', role: 'cover' });
      else if (th) { const ex = out.find(x => x.url === th); if (ex && ex.type === 'image') ex.role = 'cover'; }
    }
  }
}

async function parseReddit(url) {
  let target = url;
  // /gallery/<id> 是图集帖的直达链接形态，gallery 的 id 就是帖子 id 本身（2026-12-07 实测：
  // 只认 /comments/ 时图集链接会被误报"没找到帖子ID"，新上的 Reddit 图集功能直接被挡死）
  const idRe = /(?:comments|gallery)\/([a-z0-9]+)/i;
  let m = target.match(/redd\.it\/([a-z0-9]+)/i) || target.match(idRe);
  if (!m) {
    // 分享短链先跟随跳转拿真实地址（同 B站 b23.tv 的处理）
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    m = target.match(idRe);
  }
  if (!m) throw new Error('Reddit 链接里没找到帖子ID');
  const data = await tikhub('/api/v1/reddit/app/fetch_post_details?post_id=' + encodeURIComponent('t3_' + m[1].toLowerCase()));
  const post = redditPost(data) || {};
  const out = [];
  extractReddit(post, out);
  // 载荷结构与预期不同时（app 接口的格式化结构），对整包再扫一遍（提取全走 deepFind，不会重复添加）
  if (!out.length) extractReddit(data, out);
  if (!out.length) collectMedia(data, out);
  return { media: out, text: makeText({ title: (typeof post.postTitle === 'string' && post.postTitle) || (typeof post.title === 'string' ? post.title : strField(post, ['postTitle', 'title'])), body: typeof post.selftext === 'string' ? post.selftext : '', author: (typeof post.author === 'string' ? post.author : '') || (post.authorInfo && typeof post.authorInfo === 'object' ? (post.authorInfo.name || '') : '') || strField(data, ['author_name', 'username', 'user_name']) }, url) };
}

// ===== Lemon8（TikHub lemon8_app）：作品详情 → 图片 + 视频（字节系结构，防御式提取）
// ytfix40 Lemon8 视频全载荷扫描：视频帖只回分享卡图、漏视频——旧提取只认 play_addr/video.url
// 两个位置。改为递归扫所有节点：mime_type/media_type/type 含 video 的对象、bit_rate 档位、
// play_addr url_list、裸 mp4/mov 直链都收，按分辨率/码率取最佳档；音乐/音频上下文排除。
function scanLemon8Video(data, out) {
  const cands = [];
  const add = (u, w, h, br) => { if (typeof u === 'string' && /^https?:\/\//i.test(u) && !cands.find(c => c.url === u)) cands.push({ url: u, width: Number(w) || 0, height: Number(h) || 0, score: ((Number(w) || 0) * (Number(h) || 0)) || Number(br) || 0 }); };
  const walk = (n, d, keyCtx) => {
    if (!n || d > 8) return;
    if (typeof n === 'string') { if (/\.(mp4|mov)(\?|&|$)/i.test(n) && !/music|audio/i.test(keyCtx || '')) add(n); return; }
    if (Array.isArray(n)) { n.forEach(x => walk(x, d + 1, keyCtx)); return; }
    if (typeof n !== 'object') return;
    const mime = String(n.mime_type || n.media_type || n.type || '').toLowerCase();
    const pa = n.play_addr || n.video_play_addr;
    if (pa && Array.isArray(pa.url_list)) pa.url_list.forEach(u => add(typeof u === 'string' ? u : (u && u.url), pa.width, pa.height));
    if (Array.isArray(n.bit_rate)) for (const br of n.bit_rate) { const bpa = br && br.play_addr; if (bpa && Array.isArray(bpa.url_list)) bpa.url_list.forEach(u => add(typeof u === 'string' ? u : (u && u.url), bpa.width, bpa.height, br.bit_rate)); }
    if (mime.includes('video')) {
      for (const k of ['play_url', 'download_url', 'video_url', 'url', 'src']) if (typeof n[k] === 'string') add(n[k], n.width, n.height);
      if (Array.isArray(n.url_list)) n.url_list.forEach(u => add(typeof u === 'string' ? u : (u && u.url), n.width, n.height));
    }
    for (const [k, v] of Object.entries(n)) { if (/music|audio|avatar|cover|poster|thumb/i.test(k) && typeof v === 'string') continue; walk(v, d + 1, k); }
  };
  walk(data, 0, '');
  const srt = sortedRenditions(cands);
  if (srt.length && !out.find(x => x.url === srt[0].url)) {
    const item = { url: srt[0].url, type: 'video' };
    const vs = variantsFromRends(cands);
    if (vs) item.variants = vs;
    out.unshift(item);
  }
  return srt.length;
}
// ytfix45 Lemon8 视频结构化提取（2026-12-11 diag 实测载荷）：
// data.video / data.share_download_video 各带 url_list[] 档位 {bit_rate, urls[双CDN镜像],
// size, codec_type, logo_type, origin_duration}，直链无扩展名（query 带 mime_type=video_mp4），
// 旧扫描按 .mp4 后缀找链必然漏掉。video 档实测 540x960 HEVC、logo_type 为空（干净）；
// share_download_video 码率约 2 倍但 logo_type 非空（水印标）——干净档优先，
// 高码率档只有 logo_type 为空时才可胜出，水印档仅在无干净档时兜底。
function lemon8VideoContainer(data, key) {
  const roots = [data, data && data.data, data && data.data && data.data.data];
  for (const r of roots) {
    const c = r && typeof r === 'object' ? r[key] : null;
    if (c && typeof c === 'object' && (Array.isArray(c.url_list) || typeof c.cdn_url === 'string')) return c;
  }
  const found = deepFind(data, key);
  return (found && typeof found === 'object' && (Array.isArray(found.url_list) || typeof found.cdn_url === 'string')) ? found : null;
}
function lemon8Renditions(container) {
  const rends = [];
  if (!container) return rends;
  const w = Number(container.width) || 0, h = Number(container.height) || 0;
  const accept = u => typeof u === 'string' && /^https?:\/\//i.test(u)
    && !/\.(jpe?g|png|webp|heic|gif)(\?|&|$)/i.test(u)
    && (isVideoUrl(u) || /[?&]mime_type=video/i.test(u) || /\/video\/tos\//i.test(u) || !/\.[a-z0-9]{2,5}(\?|&|$)/i.test(u));
  if (Array.isArray(container.url_list)) {
    for (const e of container.url_list) {
      if (!e || typeof e !== 'object') continue;
      const urls = Array.isArray(e.urls) ? e.urls : (typeof e.url === 'string' ? [e.url] : []);
      const u = urls.find(accept);
      if (!u) continue;
      const br = Number(e.bit_rate) || 0;
      rends.push({ url: u, width: w, height: h, bitRate: br,
        logo: typeof e.logo_type === 'string' ? e.logo_type.trim() : '',
        score: (w * h) * 1000000 + br });
    }
  }
  if (!rends.length && accept(container.cdn_url)) {
    rends.push({ url: container.cdn_url, width: w, height: h, bitRate: 0, logo: '', score: (w * h) * 1000000 });
  }
  return rends;
}
function extractLemon8(data, out) {
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  // 结构化视频档位：video + share_download_video 合并，干净档（logo_type 空）优先
  const videoBox = lemon8VideoContainer(data, 'video');
  const shareBox = lemon8VideoContainer(data, 'share_download_video');
  const allRends = [...lemon8Renditions(videoBox), ...lemon8Renditions(shareBox)];
  const cleanRends = allRends.filter(r => !r.logo);
  const pool = cleanRends.length ? cleanRends : allRends;
  if (pool.length) {
    const srt = sortedRenditions(pool);
    if (srt.length && !out.find(x => x.url === srt[0].url)) {
      const item = { url: srt[0].url, type: 'video' };
      if (srt[0].width) item.width = srt[0].width;
      if (srt[0].height) item.height = srt[0].height;
      const vs = variantsFromRends(pool);
      if (vs) item.variants = vs;
      out.unshift(item);
    }
  }
  if (!out.some(x => x.type === 'video')) scanLemon8Video(data, out);
  // 视频：play_addr 风格优先，其次 video 对象里的直链
  const pa = deepFind(data, 'play_addr') || deepFind(data, 'video_play_addr');
  const vu = pa && firstUrlListEntry(pa.url_list);
  if (vu) push(vu, 'video');
  if (!out.some(x => x.type === 'video')) {
    const vd = deepFind(data, 'video');
    const u2 = vd && typeof vd === 'object' ? (typeof vd.play_url === 'string' ? vd.play_url : (typeof vd.url === 'string' && isVideoUrl(vd.url) ? vd.url : null)) : null;
    if (u2) push(u2, 'video');
  }
  // 图片：图集字段名不止 images 一种（实测只回一张分享卡图，多图字段疑似没扫到），逐个候选都扫
  for (const key of ['images', 'image_list', 'photo_list', 'photos']) {
    const list = deepFind(data, key);
    if (!Array.isArray(list)) continue;
    for (const im of list) {
      if (!im) continue;
      push(typeof im === 'string' ? im : (pickBestCover([...coverCandsFrom(im.origin_image, 10), ...coverCandsFrom(im.display_image), ...coverCandsFrom(im.url_list), ...coverCandsFrom(im.url), ...coverCandsFrom(im.download_url)]) || im.url || im.download_url), 'image');
    }
  }
  // 视频封面(ytfix100评分取最高档):first_frame/origin/cover/dynamic/poster全候选
  if (out.some(x => x.type === 'video')) {
    const cands = [];
    const ffi = (videoBox && videoBox.first_frame_image) || deepFind(data, 'first_frame_image');
    cands.push(...coverCandsFrom(ffi, 10));
    for (const k of ['origin_cover', 'cover', 'dynamic_cover', 'animated_cover', 'poster', 'thumbnail', 'cover_url']) {
      const v = deepFind(data, k);
      if (v) cands.push(...coverCandsFrom(v));
    }
    const cu = pickBestCover(cands.filter(c => !isVideoUrl(c.url)));
    if (cu && /^https?:\/\//i.test(cu)) {
      const ex = out.find(x => x.url === cu);
      if (ex) { if (ex.type === 'image') ex.role = 'cover'; }
      else out.push({ url: cu, type: 'image', role: 'cover' });
    }
  } else if (!out.some(x => x.role === 'cover')) {
    const firstImg = out.find(x => x.type === 'image');
    if (firstImg) firstImg.role = 'cover';
  }
}

async function parseLemon8(url) {
  let target = url;
  const idOf = s => { const m = String(s).match(/(\d{15,})/); return m ? m[1] : null; };
  let itemId = idOf(target);
  if (!itemId) {
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    itemId = idOf(target);
  }
  if (!itemId) {
    // 链接里提不到 ID 时，用官方的「分享链接换 ID」接口（这是该平台解析的必要一步，不是额外绕路）
    const idData = await tikhub('/api/v1/lemon8/app/get_item_id?share_text=' + encodeURIComponent(url));
    const idv = typeof idData === 'string' ? idData : (idData && (idData.item_id || idData.id || deepFind(idData, 'item_id')));
    if (typeof idv === 'string' && idv) itemId = idv;
    else if (typeof idv === 'number' && idv) itemId = String(idv);
  }
  if (!itemId) throw new Error('Lemon8 链接里没找到作品ID');
  const data = await tikhub('/api/v1/lemon8/app/fetch_post_detail?item_id=' + encodeURIComponent(itemId));
  const out = [];
  extractLemon8(data, out);
  // ytfix40: 分享卡图使 out 非空时旧版永不触发 collectMedia 兜底——改为始终合并扫描（去重）
  { const extra = []; collectMedia(data, extra); for (const m of extra) if (!out.find(x => x.url === m.url) && out.length < 20) out.push(m); }
  if (!out.some(x => x.type === 'video')) {
    // 原始载荷形状日志（只记键名树，不记值）：视频仍漏时靠它定位字段位置
    const keyTree = (n, d) => { if (!n || d > 2 || typeof n !== 'object') return ''; const ks = Array.isArray(n) ? ['[' + n.length + ']'] : Object.keys(n).slice(0, 24); return ks.map(k => k + (d < 2 && !Array.isArray(n) && n[k] && typeof n[k] === 'object' ? '{' + keyTree(n[k], d + 1) + '}' : '')).join(','); };
    console.log('[lemon8] no video, payload keys: ' + keyTree(data, 0).slice(0, 600));
  }
  // 作者：author 对象之外再试 author_info / user 容器与扁平 author_name（实测作者为空）
  const authorObj = deepFind(data, 'author') || deepFind(data, 'author_info') || deepFind(data, 'user');
  const author = (authorObj && typeof authorObj === 'object' ? (authorObj.nickname || authorObj.nick_name || authorObj.name || authorObj.unique_id || '') : (typeof authorObj === 'string' ? authorObj : ''))
    || strFieldDeep(data, ['author_name']);
  // 标题与正文分开取（旧版把 title 塞进 body，标题位反而是空的）
  return { media: out, text: makeText({ title: strFieldDeep(data, ['title', 'note_title']), body: strFieldDeep(data, ['desc', 'caption', 'content', 'text']), author }, url) };
}

// ===== 海外三巨头备用通道（TikHub）：YouTube/Instagram/TikTok 平时走 SaverAPI（包月划算），
// 它失败时先试这里、再回落 OG（见 parseMediaCore 的分流）。TikHub 按次计费，只在付费通道失败后才调用。
// 三家的提取器都按 TikHub 已知载荷形态防御式写：字段路径对不上时退到 collectMedia 通用收集，
// 还是空才报失败——绝不编造媒体。真实载荷要等上线后实测（2026-12-07 建，待部署验收）。
const BIG3_HOSTS = /(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|threads\.net|threads\.com)/i;

// url_list 里挑第一个 https 地址（元素可能是字符串，也可能是 {url} 对象）
function firstUrl(list) {
  if (!Array.isArray(list)) return '';
  for (const u of list) {
    if (typeof u === 'string' && /^https?:\/\//i.test(u)) return u;
    if (u && typeof u.url === 'string' && /^https?:\/\//i.test(u.url)) return u.url;
  }
  return '';
}

// 深找第一个满足 pred 的对象节点（深度上限 8）
function deepFindWhere(node, pred, depth) {
  if (!node || (depth || 0) > 8) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = deepFindWhere(n, pred, (depth || 0) + 1); if (r) return r; } return null; }
  if (typeof node === 'object') {
    if (pred(node)) return node;
    for (const v of Object.values(node)) { const r = deepFindWhere(v, pred, (depth || 0) + 1); if (r) return r; }
  }
  return null;
}

// 深找第一个 https 地址字符串（优先 googlevideo 直链，用于 YouTube 签名接口的返回）
function deepFindUrl(node, depth) {
  if (!node || (depth || 0) > 8) return '';
  if (typeof node === 'string') return /^https?:\/\//i.test(node) ? node : '';
  let fb = '';
  const vals = Array.isArray(node) ? node : (typeof node === 'object' ? Object.values(node) : []);
  for (const v of vals) {
    const r = deepFindUrl(v, (depth || 0) + 1);
    if (r && /googlevideo\.com/i.test(r)) return r;
    if (r && !fb) fb = r;
  }
  return fb;
}


// ytfix62: TikTok封面大图——TikHub/Saver载荷封面常是shrink-aq:360签名小图(实测360x640 HEIC,改档403签名绑定);
// 网页HTML内嵌JSON的video.cover/originCover是origin.image大图(3样本实测1080x1920/1186x1701/608x1080)。免费抓页,失败保留原封面。
async function tiktokPageCover(url) {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' } });
    clearTimeout(to);
    if (!r.ok) return '';
    const html = await r.text();
    // ytfix100: 全页收集cover/dynamicCover/originCover全部出现处按档评分(旧版首处+规则优先,
    // originCover实测可小于cover却无条件胜出;相关视频封面混入靠档位+探活字节数与现封面比较兜底)
    const cands = [];
    for (const k of ['originCover', 'cover', 'dynamicCover']) {
      for (const m of html.matchAll(new RegExp('"' + k + '":"([^"]+)"', 'g'))) {
        let u = m[1]; try { u = JSON.parse('"' + m[1] + '"'); } catch { u = m[1].replace(/\\u002F/g, '/'); }
        if (/^https?:\/\//i.test(u)) cands.push({ url: u, bonus: k === 'originCover' ? 10 : 0 });
      }
    }
    return pickBestCover(cands) || '';
  } catch { return ''; }
}
async function upgradeTikTokCover(result, url) {
  try {
    if (!result || !Array.isArray(result.media) || !result.media.some(x => x.type === 'video')) return result;
    const idx = result.media.findIndex(x => x.role === 'cover');
    const cur = idx >= 0 ? result.media[idx].url : '';
    const big = await tiktokPageCover(url);
    if (!big || big === cur) return result;
    const bigSize = await probeImageSize(big);
    if (!bigSize) return result;
    if (cur) {
      const curSize = await probeImageSize(cur);
      // 只在确实更大时替换(字节数同口径比较);探不到现封面大小时按档位估算决定
      if (curSize > 1 && bigSize > 1 && bigSize <= curSize) return result;
      if ((!curSize || curSize <= 1) && coverEstArea(big) <= coverEstArea(cur)) return result;
    }
    if (idx >= 0) result.media[idx] = { ...result.media[idx], url: big };
    else result.media.push({ url: big, type: 'image', role: 'cover' });
    console.log('[parse] tiktok cover upgraded via page');
  } catch {}
  return result;
}

// ytfix100 抖音封面大图:载荷封面档常只有594x792一类小图,分享页HTML内嵌JSON的
// origin_cover/cover url_list常带noop/1080p大档。免费抓页,只在现封面估算面积偏小时抓,
// 探活字节数确实更大才替换,失败保留原封面,不花付费调用。
async function upgradeDouyinCover(media, url) {
  try {
    if (!Array.isArray(media) || !media.length) return media;
    const idx = media.findIndex(x => x && x.role === 'cover');
    const cur = idx >= 0 ? media[idx].url : '';
    if (cur && coverEstArea(cur) >= 1080 * 1440 && !/\.(webp|heic|avif)(\?|&|$)/i.test(cur) && !/dynamic|animated/i.test(cur)) return media; // ytfix107 大webp/动态封面也要走格式救援
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    let html = '';
    try {
      const r = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (!r.ok) { lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'share-fetch-' + r.status }; return media; }
      html = (await r.text()).slice(0, 1500000);
    } finally { clearTimeout(to); }
    const cands = [];
    const unesc = u => { let v; try { v = JSON.parse('"' + u + '"'); } catch { v = u.replace(/\\u002F/g, '/').replace(/\\\//g, '/'); } return v.replace(/&amp;/gi, '&').replace(/&#x26;/gi, '&').replace(/&#38;/g, '&').replace(/&quot;/gi, '"'); }; // ytfix108 分享页候选带&amp;实体,不解码签名参数名变amp;x-signature探活恒403
    for (const m of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>]+?(?:douyinpic|byteimg|pstatp)[^"'\s<>]*/gi)) {
      const u = unesc(m[0]);
      if (/cover|noop|tplv-dy/i.test(u) && !/avatar|music|emoji/i.test(u) && !isSpriteGridUrl(u)) cands.push({ url: u }); // ytfix103 分享页内嵌 big_thumbs 雪碧图不入围
    }
    const og = html.match(/property="og:image"[^>]*content="([^"]+)"/i);
    if (og) cands.push({ url: og[1].replace(/&amp;/g, '&') });
    const big = pickBestCover(cands);
    if (!big || big === cur) { lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: big ? 'same-as-cur' : 'no-cands', candCount: cands.length, curArea: Math.round(coverEstArea(cur)) }; return media; }
    const bigSize = await probeImageSize(big);
    if (!bigSize) {
      // ytfix116: Render探活失败不等于手机下不了——1996帖分享页大候选估算720x720
      // (bigArea518400)是现封面230400的2.25倍,探活失败被旧门挡住,真机仍440x330。
      // 候选面积明显更大(>1.5倍)且图床/格式/非雪碧图安全检查全过时直接换入:
      // 下发走本站代理转jpeg,代理上游也失败时.d标记302让手机直下原图(ytfix111)。
      const bigArea0 = coverEstArea(big), curArea0 = coverEstArea(cur);
      const safeHost = /douyinpic|byteimg|pstatp/i.test(big);
      const safeFmt = /\.(jpe?g|png|webp|heic|avif)(\?|&|$)/i.test(big) || /tplv-dy|noop/i.test(big);
      if (safeHost && safeFmt && !isSpriteGridUrl(big) && !/avatar|music|emoji/i.test(big) && bigArea0 > curArea0 * 1.5) {
        if (idx >= 0) media[idx] = { ...media[idx], url: big };
        else media.push({ url: big, type: 'image', role: 'cover' });
        lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'upgraded-probe-fail', candCount: cands.length, bigArea: Math.round(bigArea0), curArea: Math.round(curArea0) };
        console.log('[parse] douyin cover upgraded via page (probe fail, area clearly larger)');
        return media;
      }
      lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'probe-fail', candCount: cands.length, bigArea: Math.round(bigArea0), curArea: Math.round(curArea0) }; return media;
    }
    if (cur) {
      const curSize = await probeImageSize(cur);
      // ytfix110: 现封面已探不活(签名失效/上游拦截)而分享页候选活着时无条件换新——
      // 旧版格式/面积门会把同尺寸 webp 新候选挡住,死封面被缓存钉住,代理只能回占位图。
      if (!curSize && bigSize) {
        if (idx >= 0) media[idx] = { ...media[idx], url: big };
        else media.push({ url: big, type: 'image', role: 'cover' });
        console.log('[parse] douyin cover refreshed (cached cover dead)');
        return media;
      }
      // ytfix107 格式救援:现封面是webp/heic/avif/动态(存相册失败)而分享页有静态jpg/png时,
      // 不看面积直接换——旧版面积门把同尺寸jpeg挡在外面,webp封面永远换不掉。
      const curBadFmt = /\.(webp|heic|avif)(\?|&|$)/i.test(cur) || /dynamic|animated/i.test(cur);
      const bigStatic = /\.(jpe?g|png)(\?|&|$)/i.test(big) && !/dynamic|animated/i.test(big);
      // ytfix114: 代理转 jpeg 后 webp 大图不再是格式降级——小静态图可被面积更大的
      // webp 分享页候选换掉(旧门把 440x330 jpeg 钉死,大档 webp 永远换不进来)。
      const formatRescue = curBadFmt && bigStatic;
      if (!formatRescue && coverEstArea(big) <= coverEstArea(cur)) { lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'area-gate', bigArea: Math.round(coverEstArea(big)), curArea: Math.round(coverEstArea(cur)) }; return media; }
      if (!formatRescue && curSize > 1 && bigSize > 1 && bigSize <= curSize && coverEstArea(big) <= coverEstArea(cur) * 1.5) { lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'byte-gate', bigSize, curSize, bigArea: Math.round(coverEstArea(big)), curArea: Math.round(coverEstArea(cur)) }; return media; }
    }
    if (idx >= 0) media[idx] = { ...media[idx], url: big };
    else media.push({ url: big, type: 'image', role: 'cover' });
    lastDouyinCoverUpgrade = { at: new Date().toISOString(), result: 'upgraded', bigArea: Math.round(coverEstArea(big)), curArea: Math.round(coverEstArea(cur)) };
    console.log('[parse] douyin cover upgraded via page');
  } catch {}
  return media;
}

// ---- TikTok（备用）：app v3 按分享链接取作品详情（aweme 结构，与抖音同系）----
async function parseTikTokViaTikHub(url) {
  const data = await tikhub('/api/v1/tiktok/app/v3/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
  const aw = (data && (data.aweme_detail || (data.data && data.data.aweme_detail)))
    || deepFindWhere(data, o => o && typeof o === 'object' && (o.image_post_info || (o.video && typeof o.video === 'object' && (o.video.play_addr || o.video.bit_rate || o.video.download_addr))));
  const out = [];
  if (aw) {
    // 图文帖：image_post_info.images 逐张取原图（display_image 优先）
    const imgs = aw.image_post_info && Array.isArray(aw.image_post_info.images) ? aw.image_post_info.images : [];
    for (const im of imgs) {
      const u = pickBestCover([...coverCandsFrom(im && im.origin_image, 10), ...coverCandsFrom(im && im.display_image), ...coverCandsFrom(im && im.url_list)]);
      if (u) out.push({ url: u, type: 'image' });
    }
    if (!out.length) {
      const v = aw.video && typeof aw.video === 'object' ? aw.video : null;
      if (v) {
        // 多档：bit_rate 按 分辨率×码率 选最高（play_addr 是播放流）；不用 download_addr（带水印的下载地址）
        const rends = [];
        if (Array.isArray(v.bit_rate)) for (const br of v.bit_rate) {
          const pa = br && br.play_addr; const u = firstUrl(pa && pa.url_list);
          if (u) rends.push({ url: u, width: Number(pa.width) || 0, height: Number(pa.height) || 0, score: (Number(pa.width) || 0) * (Number(pa.height) || 0) * 1e9 + (Number(br.bit_rate) || 0) });
        }
        const s = sortedRenditions(rends);
        const playUrl = (s.length && s[0].url) || firstUrl(v.play_addr && v.play_addr.url_list);
        if (playUrl) {
          const item = { url: playUrl, type: 'video' };
          const vars = variantsFromRends(s);
          if (vars) item.variants = vars;
          out.push(item);
          // ytfix60: TikTok封面同抖音按档评分取最大（实测首条360x640 HEIC小图）
          const cover = pickBestCover([
            ...coverCandsFrom(v.origin_cover, 10), ...coverCandsFrom(v.cover),
            ...coverCandsFrom(v.dynamic_cover, 0, 0.4), ...coverCandsFrom(v.animated_cover, 0, 0.4),
            ...coverCandsFrom(v.cover_large),
          ]);
          if (cover && cover !== playUrl) out.push({ url: cover, type: 'image', role: 'cover' });
        }
      }
    }
  }
  if (!out.length) collectMedia(data, out);
  const seen = new Set(); const media = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!media.length) throw new Error('备用通道没有返回媒体');
  // 作者：载荷（aweme 作者昵称/唯一ID → 全包 nickname）优先；都没有时用链接里的 @用户名兜底
  // （图文帖实测载荷缺作者；只兜底，绝不覆盖载荷作者）
  let tAuthor = (aw && aw.author && typeof aw.author === 'object') ? (aw.author.nickname || aw.author.unique_id || '') : '';
  if (!tAuthor) tAuthor = strFieldDeep(data, ['nickname']);
  if (!tAuthor) { const hm = String(url).match(/\/@([^/?#]+)/); if (hm) { try { tAuthor = decodeURIComponent(hm[1]); } catch { tAuthor = hm[1]; } } }
  let text = null;
  if (aw) text = makeText({ body: typeof aw.desc === 'string' ? aw.desc : '', author: tAuthor }, url);
  if (!text) text = makeText({ body: strFieldDeep(data, ['desc', 'caption', 'title']), author: tAuthor }, url);
  return { media, text };
}

// ---- Instagram（备用）：v2 fetch_post_info 取 media info（video_versions 按面积选最大档，冲 1080p）----
// ytfix146: IG图片选最高档。旧igBestImageUrl只认width*height:display_resources
// 用config_width、部分口味候选无尺寸字段,全档同分保留原序,display_url中档
// (真机990x700)压过image_versions2大档;pickBestCover对未知尺寸给1.2e6默认
// 估算,同样压过已知1080档。新口径:尺寸字段(width/config_*/original_*)→
// URL档位(stp的_s1080x1080/_p1080x1350/c0.x.y.z裁切框)→面积→宽→体积;
// 裁切档(_p/c0.)降权,同面积优先完整图;全无尺寸才保留原序首条。
function igImgDims(c) {
  if (!c || typeof c !== 'object') return { w: 0, h: 0 };
  return { w: Number(c.width || c.config_width || c.original_width || c.w) || 0, h: Number(c.height || c.config_height || c.original_height || c.h) || 0 };
}
function igImgUrlDims(u) {
  const x = String(u || '');
  let m = x.match(/[_](?:s|p)(\d{3,4})x(\d{3,4})(?=[_&]|$)/i) || x.match(/stp=[^&]*?(\d{3,4})x(\d{3,4})/i);
  if (m) return { w: +m[1], h: +m[2] };
  m = x.match(/c[\d.]+\.(\d{3,4})\.(\d{3,4})a?[_/]/i);
  if (m) return { w: +m[1], h: +m[2] };
  return { w: 0, h: 0 };
}
function igPickImageCand(cands) {
  const list = (Array.isArray(cands) ? cands : []).filter(c => c && typeof (c.url || c.src) === 'string' && /^https?:\/\//i.test(c.url || c.src) && !isPlaceholderImg(c.url || c.src));
  if (!list.length) return null;
  const score = c => {
    const d = igImgDims(c); const ud = (d.w && d.h) ? d : igImgUrlDims(c.url || c.src);
    let area = ud.w * ud.h;
    if (/[_]p\d{3,4}x\d{3,4}|\/c[\d.]+\./i.test(String(c.url || c.src))) area *= 0.8; // 裁切/补边档
    return [area, ud.w, Number(c.size || c.filesize || c.file_size || c.content_length) || 0];
  };
  const sorted = list.map((c, i) => ({ c, i, sc: score(c) })).sort((a, b) => {
    for (let k = 0; k < 3; k++) if (b.sc[k] !== a.sc[k]) return b.sc[k] - a.sc[k];
    return a.i - b.i;
  });
  const best = sorted[0].c; const d = igImgDims(best); const ud = (d.w && d.h) ? d : igImgUrlDims(best.url || best.src);
  return { url: best.url || best.src, width: ud.w, height: ud.h, candCount: list.length };
}
function igBestImageUrl(cands) {
  const b = igPickImageCand(cands);
  return b ? b.url : '';
}

// ytfix125: IG video_versions 选档。旧版只按 width*height 排序:载荷缺尺寸(或尺寸
// 为字符串/0)时全档同分,sort 稳定保留原序,首条若是小档/预览档就被当主视频下发
// (真机普通720 直通仅 316,536 字节,远低于公开页 ~1.7MB)。新口径:先剔音频型条目
// (mime/扩展名/路径带 audio),再按 面积 → 码率(bandwidth/bitrate/bit_rate) →
// type 码 → 体积字段 降序;全无尺寸时靠码率/type 仍能选到大档。选档结果记
// lastIgVariant 诊断(w/h/bitrate/count,不含地址),直通下发后补 bytes。
function igVariantBitrate(c) {
  return Number(c && (c.bandwidth || c.bitrate || c.bit_rate || c.br)) || 0;
}
// ytfix132: 变体编码识别。字段(codecs/codec/mime_type)优先;IG CDN 地址 efg
// 参数是 base64 JSON,内含 vencode_tag(常带 av1/avc 等标记),解开兜底识别。
// 识别不到记 unknown——渐进档多为 H264,unknown 排在已知 AV1/VP9 前面。
function igVariantCodec(c) {
  const raw = [c && c.codecs, c && c.codec, c && c.mime_type, c && c.mimeType].filter(Boolean).join(' ').toLowerCase();
  const fromText = t => /av01|\bav1\b/.test(t) ? 'av1' : /vp09|\bvp9\b/.test(t) ? 'vp9'
    : /hev1|hvc1|\bhevc\b|h265/.test(t) ? 'hevc' : /avc1|\bavc\b|h264/.test(t) ? 'h264' : '';
  let codec = fromText(raw);
  if (!codec) {
    try {
      const u = new URL(String((c && (c.url || c.src)) || ''));
      const efg = u.searchParams.get('efg') || '';
      if (efg) codec = fromText(Buffer.from(efg, 'base64').toString('utf8').toLowerCase());
      if (!codec) codec = fromText((u.pathname + ' ' + (u.searchParams.get('vencode_tag') || '')).toLowerCase());
    } catch {}
  }
  return codec || 'unknown';
}
const IG_CODEC_RANK = { h264: 0, hevc: 1, unknown: 2, vp9: 3, av1: 4 };
function igPickVideoVersion(vv, source) {
  const list = (Array.isArray(vv) ? vv : []).filter(c => c && typeof (c.url || c.src) === 'string' && /^https?:\/\//i.test(c.url || c.src));
  if (!list.length) return null;
  const isAudio = c => {
    const u = String(c.url || c.src || '');
    const mt = String(c.mime_type || c.mimeType || c.content_type || '');
    return /^audio\//i.test(mt) || /\.(m4a|mp3|aac|ogg)(\?|&|$)/i.test(u) || /\/audio\//i.test(u);
  };
  const vids = list.filter(c => !isAudio(c));
  let pool = vids.length ? vids : list;
  // ytfix132: 避 AV1/VP9——Render Free 转 AV1 40 秒备不好(真机实证)。
  // 有 H264/HEVC/unknown 档且面积(或无尺寸时码率)不低于最高档一半时,
  // 只在兼容档里选;全是 AV1/VP9 才照旧选最高档走转码。
  const areaOf = c => (Number(c.width) || 0) * (Number(c.height) || 0);
  const maxArea = Math.max(0, ...pool.map(areaOf));
  const maxBr = Math.max(0, ...pool.map(igVariantBitrate));
  const compat = pool.filter(c => IG_CODEC_RANK[igVariantCodec(c)] <= 2 &&
    (maxArea > 0 ? areaOf(c) >= maxArea * 0.5 : (maxBr > 0 ? igVariantBitrate(c) >= maxBr * 0.5 : true)));
  if (compat.length && compat.length < pool.length) pool = compat;
  const score = c => [
    (Number(c.width) || 0) * (Number(c.height) || 0),
    igVariantBitrate(c),
    -IG_CODEC_RANK[igVariantCodec(c)],
    Number(c.type) || 0,
    Number(c.size || c.filesize || c.file_size || c.content_length) || 0,
  ];
  const sorted = [...pool].sort((a, b) => {
    const sa = score(a), sb = score(b);
    for (let i = 0; i < sa.length; i++) if (sb[i] !== sa[i]) return sb[i] - sa[i];
    return 0;
  });
  const best = sorted[0];
  const codecsList = (vids.length ? vids : list).map(c => igVariantCodec(c) + ':' + (Number(c.width) || 0) + 'x' + (Number(c.height) || 0));
  lastIgVariant = {
    at: new Date().toISOString(), source: source || 'video_versions', count: list.length,
    w: Number(best.width) || 0, h: Number(best.height) || 0,
    bitrate: igVariantBitrate(best) || null, type: Number(best.type) || null, bytes: null,
    codec: igVariantCodec(best), codecs: codecsList,
  };
  try { traceRecord({ platform: 'instagram', stage: 'ig-variant', ok: true, w: lastIgVariant.w, h: lastIgVariant.h, bitrate: lastIgVariant.bitrate || 0, detail: 'picked=' + lastIgVariant.codec + ' codecs=' + codecsList.join(',').slice(0, 160) }); } catch {}
  return best;
}
function extractIgNode(node, out, st) {
  if (!node || typeof node !== 'object') return;
  st = st || { coverUsed: false };
  // ytfix143: 轮播优先——父节点常同时带display_url/image_versions2(首图),
  // 旧版先走display_url分支return,carousel_media永不展开,轮播只剩1-2项
  // (真机media=2 vs此前6)。子条目可能包一层{node}/{media}。
  const carKids = Array.isArray(node.carousel_media) ? node.carousel_media : [];
  const sideEdges = node.edge_sidecar_to_children && Array.isArray(node.edge_sidecar_to_children.edges) ? node.edge_sidecar_to_children.edges : [];
  if (carKids.length || sideEdges.length) {
    const kids = carKids.length ? carKids : sideEdges;
    for (const k of kids) extractIgNode((k && (k.node || k.media)) || k, out, st);
    return;
  }
  // GraphQL 形态（shortcode_media）：display_url / video_url / 轮播子节点
  if (typeof node.display_url === 'string' || typeof node.video_url === 'string') {
    // ytfix100: display_url常是中档,display_resources/image_versions2里可能有更大档,一并评分取最大
    // ytfix146: IG专用选档(见igPickImageCand),不再用pickBestCover的未知尺寸默认估算
    const dispPick = igPickImageCand([
      ...(typeof node.display_url === 'string' ? [{ url: node.display_url, ...igImgDims(node.dimensions || {}) }] : []),
      ...(Array.isArray(node.display_resources) ? node.display_resources : []),
      ...((node.image_versions2 && Array.isArray(node.image_versions2.candidates)) ? node.image_versions2.candidates : []),
      ...((node.image_versions && Array.isArray(node.image_versions.candidates)) ? node.image_versions.candidates : []),
      ...(typeof node.thumbnail_src === 'string' ? [{ url: node.thumbnail_src }] : []),
    ]);
    const dispBest = dispPick ? dispPick.url : '';
    if (dispPick) { try { traceRecord({ platform: 'instagram', stage: 'ig-image', ok: true, w: dispPick.width, h: dispPick.height, detail: 'cands=' + dispPick.candCount + ' pick=' + dispPick.width + 'x' + dispPick.height }); } catch {} }
    if (node.is_video && typeof node.video_url === 'string' && /^https?:\/\//i.test(node.video_url)) {
      out.push({ url: node.video_url, type: 'video' });
      if (dispBest) {
        if (!st.coverUsed) { out.push({ url: dispBest, type: 'image', role: 'cover', width: dispPick.width, height: dispPick.height }); st.coverUsed = true; }
        else out.push({ url: dispBest, type: 'image', width: dispPick.width, height: dispPick.height });
      }
    } else if (dispBest) out.push({ url: dispBest, type: 'image', width: dispPick.width, height: dispPick.height });
    const edges = node.edge_sidecar_to_children && Array.isArray(node.edge_sidecar_to_children.edges) ? node.edge_sidecar_to_children.edges : [];
    for (const e of edges) extractIgNode(e && e.node, out, st);
    return;
  }
  // 轮播帖：逐个子帖提取
  if (Array.isArray(node.carousel_media) && node.carousel_media.length) { node.carousel_media.forEach(ch => extractIgNode(ch, out, st)); return; }
  const vv = Array.isArray(node.video_versions) ? node.video_versions : [];
  const vbest = igPickVideoVersion(vv, 'video_versions'); // ytfix125 面积→码率→type 选档
  const ipick = igPickImageCand([...((node.image_versions2 && node.image_versions2.candidates) || []), ...((node.image_versions && node.image_versions.candidates) || [])]); const ibest = ipick ? ipick.url : ''; // ytfix146
  if (vbest) {
    const vit = { url: vbest.url || vbest.src, type: 'video' };
    if (Number(vbest.width)) vit.width = Number(vbest.width);
    if (Number(vbest.height)) vit.height = Number(vbest.height);
    out.push(vit);
    if (ibest) {
      if (!st.coverUsed) { out.push({ url: ibest, type: 'image', role: 'cover', width: ipick.width, height: ipick.height }); st.coverUsed = true; }
      else out.push({ url: ibest, type: 'image', width: ipick.width, height: ipick.height });
    }
  } else if (ibest) { out.push({ url: ibest, type: 'image', width: ipick.width, height: ipick.height }); try { traceRecord({ platform: 'instagram', stage: 'ig-image', ok: true, w: ipick.width, h: ipick.height, detail: 'cands=' + ipick.candCount + ' pick=' + ipick.width + 'x' + ipick.height }); } catch {} }
}
// 快拍/精选载荷里的 story 条目收集：自带 video_versions 或 image_versions2 的对象即一条
function igStoryItems(data) {
  const items = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || (depth || 0) > 10 || items.length >= 40) return;
    if (Array.isArray(node)) { node.forEach(n => walk(n, (depth || 0) + 1)); return; }
    if (typeof node === 'object') {
      if (Array.isArray(node.video_versions) || (node.image_versions2 && Array.isArray(node.image_versions2.candidates))) {
        const key = String(node.pk != null ? node.pk : (node.id != null ? node.id : ((node.video_versions && node.video_versions[0] && node.video_versions[0].url) || igBestImageUrl(node.image_versions2 && node.image_versions2.candidates))));
        if (key && !seen.has(key)) { seen.add(key); items.push(node); }
        return;
      }
      for (const v of Object.values(node)) walk(v, (depth || 0) + 1);
    }
  };
  walk(data, 0);
  return items;
}

// ---- Instagram（主通道，2026-12-08 Jn 定）：服务器挂自己的 IG 小号会话 ----
// TikHub 三个家族的目录已查尽：没有任何接口给 DASH 清单或文档化的 >720p 档位，
// v2/fetch_post_info 实测封顶 720x1280。IG 私有接口（带登录会话）返回帖子完整
// media 对象，video_versions 含原图档位（Reel 最高可达 1080x1920），与 extractIgNode
// 吃的形状完全一致。会话只走 Render 环境变量 IG_COOKIE（整串 cookie），不设则整条
// 通道跳过、行为与旧版一致；会话失效/被风控时抛错回落 TikHub 主通道，产品不断供。
// 短码 → media ID 是 IG 的固定字母表解码，不花接口调用。
function igShortcodeToMediaId(code) {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;
  for (const ch of String(code)) { const v = alpha.indexOf(ch); if (v < 0) return ''; id = id * 64n + BigInt(v); }
  return id.toString();
}
// ---- IG 会话 phase 2（2026-12-08）：App 口味 + DASH 清单冲 1080p ----
// 网页口味（x-ig-app-id 936619743392459 + 桌面 UA）实测 video_versions 封顶
// 720p，与 TikHub 同顶。假设：同一 /media/{id}/info/ 接口换「手机 App」口味
// （安卓 App ID 567067343352427 + IG 安卓 UA）会多返回 video_dash_manifest
// （MPD XML 字符串），清单里才有 1080x1920 的分离轨——第三方工具拿 IG 1080p
// 走的就是这条。两口味都查清单：清单最高视频轨面积超过渐进档（video_versions）
// 最高面积时，改走本站 /api/ig-proxy 合流代理（与 bili/yt 代理同款：签名令牌 +
// Node 分块取流喂 ffmpeg -c copy，不落盘、不转码）；清单缺席或不更高时行为与
// phase 1 逐字节一致。phase 2 的任何失败只记日志回落，绝不抛进解析主流程。
const IG_WEB_APP_ID = '936619743392459';
const IG_APP_APP_ID = '567067343352427';
const IG_WEB_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IG_ANDROID_UA = 'Instagram 269.0.0.18.75 Android (33/13; 480dpi; 1080x2400; samsung; SM-G991B; o1s; exynos2100; en_US; 463215745)';
// App 口味设备标识：从 IG_COOKIE 的 ds_user_id 确定性派生（同账号永远呈现同一
// 台「设备」）。ds_user_id 解析不到时退回整串 cookie 做种子、ig-u-ds-user-id 省
// 略。全部按调用现算，不落盘、不另存任何状态。
function igDeviceIds(cookie) {
  const raw = String(cookie || '');
  const dsUserId = ((raw.match(/ds_user_id=([^;]+)/) || [])[1] || '').trim();
  const seed = dsUserId || raw;
  const hDev = crypto.createHash('sha256').update('ig-device:' + seed, 'utf8').digest('hex');
  const deviceId = [hDev.slice(0, 8), hDev.slice(8, 12), hDev.slice(12, 16), hDev.slice(16, 20), hDev.slice(20, 32)].join('-');
  const hAnd = crypto.createHash('sha256').update('ig-android:' + seed, 'utf8').digest('hex');
  return { dsUserId, deviceId, androidId: 'android-' + hAnd.slice(0, 16) };
}
// www-claim 握手（phase 4）：IG 会在页面/API 响应头 x-ig-set-www-claim 里下发
// 一枚令牌，登录态网页前端把它存下、在后续 API 请求上以 x-ig-www-claim 回放；
// 带 claim 的请求可能拿到更全的 video_versions / video_dash_manifest（网页
// /info/ 与帖子页实测都只给 720 且无清单，疑似就是差这一步握手）。服务器侧
// 同款：只在内存里留最新一枚，不落盘，进程重启即回默认值 '0'（前端在拿到
// 第一枚 claim 之前也是发 '0'）。parseInstagramViaSession 里任何一口味的响应
// 带了新令牌就经此更新；读头失败绝不影响主流程。
let igWwwClaim = '0';
function igNoteWwwClaim(res) {
  try {
    const v = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('x-ig-set-www-claim') : null;
    if (typeof v === 'string' && v) igWwwClaim = v;
  } catch { /* 读响应头失败不影响主流程 */ }
  return igWwwClaim;
}
// MPD 解析：零依赖正则。结构按 Period → AdaptationSet → Representation 三层走，
// mimeType 可在 Representation 或 AdaptationSet 上，BaseURL 可在轨内、组内或
// Period 内（就近继承）；URL 里的 &amp; 等 XML 实体必须还原。解析不出来返回
// null，上层一律按「无 DASH」处理。
function igXmlUnescape(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
}
function igMpdAttr(tag, name) {
  const m = String(tag).match(new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"')) || String(tag).match(new RegExp("\\b" + name + "\\s*=\\s*'([^']*)'"));
  return m ? m[1] : '';
}
function igMpdBaseUrl(xml) {
  const m = String(xml).match(/<BaseURL>([\s\S]*?)<\/BaseURL>/);
  return m ? igXmlUnescape(m[1].trim()) : '';
}
function parseIgDashManifest(mpd) {
  if (typeof mpd !== 'string' || mpd.indexOf('<MPD') < 0) return null;
  const videos = [], audios = [];
  const grabBlocks = (xml, tag) => {
    const out = [];
    const re = new RegExp('<' + tag + '(\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'g');
    let m; while ((m = re.exec(xml))) out.push({ attrs: m[1] || '', body: m[2] });
    return out;
  };
  const periods = grabBlocks(mpd, 'Period');
  const periodList = periods.length ? periods : [{ attrs: '', body: mpd }];
  for (const period of periodList) {
    const periodBase = igMpdBaseUrl(period.body.split('<AdaptationSet')[0]);
    const sets = grabBlocks(period.body, 'AdaptationSet');
    const setList = sets.length ? sets : [{ attrs: '', body: period.body }];
    for (const set of setList) {
      const setBase = igMpdBaseUrl(set.body.split('<Representation')[0]) || periodBase;
      const setMime = igMpdAttr(set.attrs, 'mimeType');
      const repRe = /<Representation(\s[^]*?)\/>|<Representation(\s[^]*?)>([\s\S]*?)<\/Representation>/g;
      let rm;
      while ((rm = repRe.exec(set.body))) {
        const attrs = rm[1] || rm[2] || '';
        const body = rm[3] || '';
        const mime = igMpdAttr(attrs, 'mimeType') || setMime || (igMpdAttr(set.attrs, 'contentType') ? igMpdAttr(set.attrs, 'contentType') + '/x' : '') || (/^mp4a/i.test(igMpdAttr(attrs, 'codecs')) ? 'audio/x' : ''); // ytfix135 contentType/codecs兜底判音轨
        const url = igMpdBaseUrl(body) || setBase;
        if (!url || !/^https?:\/\//i.test(url)) continue;
        const bw = Number(igMpdAttr(attrs, 'bandwidth')) || 0;
        if (/^video\//i.test(mime)) videos.push({ url, width: Number(igMpdAttr(attrs, 'width')) || 0, height: Number(igMpdAttr(attrs, 'height')) || 0, bandwidth: bw, codecs: igMpdAttr(attrs, 'codecs') });
        else if (/^audio\//i.test(mime)) audios.push({ url, bandwidth: bw, codecs: igMpdAttr(attrs, 'codecs') });
      }
    }
  }
  if (!videos.length && !audios.length) return null;
  return { videos, audios };
}
// 清单挑选：视频按面积优先、同面积 AVC（iOS 原生兼容）→ HEVC → AV1 → 其它，
// 再比码率；音频直接取最大码率（可缺省——无音频轨时代理只合视频一条）。
function igDashPick(parsed) {
  if (!parsed || !Array.isArray(parsed.videos) || !parsed.videos.length) return null;
  const rank = c => /^avc1/i.test(c || '') ? 0 : /^(hev1|hvc1)/i.test(c || '') ? 1 : /^vp09/i.test(c || '') ? 3 : /^av01/i.test(c || '') ? 4 : 2;
  // ytfix132: 同 igPickVideoVersion 口径,兼容编码档面积≥最高档一半时避 AV1/VP9
  const maxA = Math.max(0, ...parsed.videos.map(x => x.width * x.height));
  const compatV = parsed.videos.filter(x => rank(x.codecs) <= 2 && x.width * x.height >= maxA * 0.5);
  const vids = [...(compatV.length ? compatV : parsed.videos)].sort((a, b) => ((b.width * b.height) - (a.width * a.height)) || (rank(a.codecs) - rank(b.codecs)) || ((b.bandwidth || 0) - (a.bandwidth || 0)));
  const v = vids[0];
  if (!v || !(v.width > 0 && v.height > 0)) return null;
  const auds = [...(parsed.audios || [])].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
  // ytfix125 诊断:DASH 选轨 w/h/bitrate(不含地址);音频轨无 w/h,面积排序天然沉底
  lastIgVariant = { at: new Date().toISOString(), source: 'dash', count: parsed.videos.length, w: v.width, h: v.height, bitrate: v.bandwidth || null, type: null, bytes: null, codec: String(v.codecs || 'unknown'), codecs: parsed.videos.map(x => String(x.codecs || 'unknown') + ':' + x.width + 'x' + x.height) };
  return { v: v.url, a: auds.length ? auds[0].url : '', vw: v.width, vh: v.height, area: v.width * v.height };
}
// 单个 media 对象上的清单挑选。轮播帖直接跳过：清单挂在子条目上、形状未实测，
// 保持既有轮播提取行为不动。
function igNodeDashPick(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node.carousel_media) && node.carousel_media.length) return null;
  return igDashPick(parseIgDashManifest(node.video_dash_manifest));
}
// ytfix135: 音轨深扫。ytfix133 只认 node.video_dash_manifest 且 igDashPick 要求
// 视频轨带尺寸、igDashWins 要求清单面积>=渐进档——清单面积更小/只有音轨/
// 字段名不同(dash_manifest)/audio_versions/Saver audio条目 时音轨全被丢,
// 真机 lastIgAudio=none 四连。深扫整包载荷:MPD字符串(任意键)>audio_versions>
// type=audio条目>original_sound_info.progressive_download_url(原声;授权音乐
// music_info 只有歌、会盖掉对白,绝不取)。返回 {url,source} 或 null。
function igManifestAudioUrl(mpd) {
  const parsed = parseIgDashManifest(mpd);
  if (!parsed || !parsed.audios.length) return '';
  return [...parsed.audios].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0].url;
}
function igDeepAudioUrl(root) {
  const found = [];
  const seen = new Set();
  const walk = (node, depth, key) => {
    if (!node || depth > 9 || seen.has(node) || found.length > 40) return;
    if (typeof node === 'string') {
      if (node.indexOf('<MPD') >= 0) { const u = igManifestAudioUrl(node); if (u) found.push({ url: u, pri: 1, source: 'mpd:' + (key || '?') }); }
      return;
    }
    if (typeof node !== 'object') return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach(n => walk(n, depth + 1, key)); return; }
    if (Array.isArray(node.audio_versions)) {
      const cands = node.audio_versions.filter(c => c && typeof (c.url || c.src) === 'string' && /^https?:\/\//i.test(c.url || c.src))
        .sort((a, b) => (Number(b.bandwidth || b.bitrate || b.bit_rate) || 0) - (Number(a.bandwidth || a.bitrate || a.bit_rate) || 0));
      if (cands.length) found.push({ url: cands[0].url || cands[0].src, pri: 2, source: 'audio_versions' });
    }
    const t = String(node.type || node.media_type || '').toLowerCase();
    const u = node.download_url || node.url || node.src;
    if ((t === 'audio' || t.includes('audio')) && typeof u === 'string' && /^https?:\/\//i.test(u) && !/\.m3u8(\?|&|$)/i.test(u))
      found.push({ url: u, pri: 3, source: 'audio-item' });
    for (const [k, v] of Object.entries(node)) {
      if (k === 'music_info' || k === 'music_asset_info') continue;
      if (k === 'original_sound_info' && v && typeof v === 'object') {
        const pu = v.progressive_download_url || (v.audio_asset_info && v.audio_asset_info.progressive_download_url);
        if (typeof pu === 'string' && /^https?:\/\//i.test(pu)) found.push({ url: pu, pri: 4, source: 'original_sound' });
      }
      walk(v, depth + 1, k);
    }
  };
  walk(root, 0, '');
  if (!found.length) return null;
  found.sort((a, b) => a.pri - b.pri);
  return found[0];
}
// DASH 胜出条件：清单最高轨面积大于渐进档最高面积；同档时若清单带音频轨也走合流
// （ytfix118：渐进档可能是只有画面的文件，同档合流不降画质且能把声音合回来；
// 同档且清单无音频轨时不折腾代理，保持渐进档直链）。
function igDashWins(dashPick, progTopArea) {
  if (!dashPick) return false;
  const prog = Number(progTopArea) || 0;
  return dashPick.area > prog || (dashPick.area === prog && !!dashPick.a);
}
// ---- IG 会话 phase 3（2026-12-08）：网页载荷口味 ----
// 桌面网页播放器自己走 DASH 放 Reel：登录态打开帖子页，HTML 里嵌着帖子完整
// media 对象的 JSON，含 video_dash_manifest（转义过的 MPD 字符串）和
// video_versions。页面 GET 是最不像 API 的一条请求，/info/ 接口扣着不给的
// 1080 轨可能就躺在这里。提取全部用字符串扫描（零依赖）：找键名 → 按转义规则
// 扫到未转义的引号为止 → JSON 反转义；video_versions 用括号配平截数组再解析。
// 任何一步失败都返回空/null，上层按「无此口味」处理，绝不影响其它口味。
function igPageExtractDash(html) {
  const key = 'video_dash_manifest';
  let from = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    const ki = html.indexOf(key, from);
    if (ki < 0) return '';
    const rest = html.slice(ki + key.length);
    const m = rest.match(/^"\s*:\s*"/);
    if (!m) { from = ki + key.length; continue; }
    let i = m[0].length, out = '', closed = false;
    while (i < rest.length) {
      const ch = rest[i];
      if (ch === '\\') { out += ch + (rest[i + 1] || ''); i += 2; continue; }
      if (ch === '"') { closed = true; break; }
      out += ch; i++;
    }
    if (!closed) return '';
    try {
      const s = JSON.parse('"' + out + '"');
      if (typeof s === 'string' && s) return s;
    } catch { /* 本处不是合法 JSON 字符串，试下一处同名键 */ }
    from = ki + key.length;
  }
  return '';
}
function igPageExtractVideoVersions(html) {
  const key = '"video_versions":';
  let from = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    const ki = html.indexOf(key, from);
    if (ki < 0) return null;
    let i = ki + key.length;
    while (i < html.length && /\s/.test(html[i])) i++;
    if (html[i] !== '[') { from = ki + key.length; continue; }
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let j = i; j < html.length; j++) {
      const ch = html[j];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '[') depth++;
      else if (ch === ']') { depth--; if (depth === 0) { end = j; break; } }
    }
    if (end < 0) return null;
    try {
      const arr = JSON.parse(html.slice(i, end + 1));
      if (Array.isArray(arr)) {
        const mapped = arr.filter(e => e && typeof e.url === 'string' && /^https?:\/\//i.test(e.url))
          .map(e => ({ url: e.url, width: Number(e.width) || 0, height: Number(e.height) || 0, type: e.type }));
        if (mapped.length) return mapped;
      }
    } catch { /* 本处数组解析失败，试下一处同名键 */ }
    from = ki + key.length;
  }
  return null;
}
// ig-proxy 令牌：与 biliProxySign 同款 HMAC-SHA256 + base64url 载荷 + 2 小时有效
// 期；差别仅在音频轨可为空串（清单无音频轨时只合视频），verify 相应放宽 a。
function igProxySign(v, a) {
  const payload = Buffer.from(JSON.stringify({ v, a: a || '', e: Date.now() + 2 * 3600 * 1000 }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', proxySecret()).update(payload).digest('hex');
  return payload + '.' + sig;
}
function igProxyVerify(t) {
  try {
    const parts = String(t || '').split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expect = crypto.createHmac('sha256', proxySecret()).update(parts[0]).digest('hex');
    const got = Buffer.from(parts[1], 'utf8');
    const want = Buffer.from(expect, 'utf8');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p || typeof p.v !== 'string' || !/^https:\/\//i.test(p.v)) return null;
    if (typeof p.a !== 'string' || (p.a && !/^https:\/\//i.test(p.a))) return null;
    if (typeof p.e !== 'number' || !(p.e > Date.now())) return null;
    return p;
  } catch { return null; }
}

// ytfix122: ig-proxy 下发改短 ID(与 ytfix113 img-proxy 同因):旧地址
// /api/ig-proxy?t=<base64url长令牌>.<sig> 数百字符且大小写敏感,经指令文本/URL
// 处理改坏即验签 403,指令在「获取媒体链接内容」步通用报错;且地址无 .mp4 后缀,
// 过不了指令扩展名门。新地址 /api/ig-proxy/<32位小写hex>.mp4,载荷存内存+Redis
// 6h,ID 大小写不敏感(入站先小写化)。旧 ?t= 地址仍兼容验签。
const igProxyIdMem = new Map();
let lastIgUpstream = null; // ytfix130 上游竞速结果(来源/耗时/字节,不含地址)healthz可见
function igProxyUrl(v, a, postUrl) {
  const src = (typeof postUrl === 'string' && /^https:\/\/(www\.)?(instagram\.com|facebook\.com)\//i.test(postUrl)) ? postUrl : '';
  const payload = JSON.stringify({ v: String(v), a: String(a || ''), s: src });
  const id = crypto.createHmac('sha256', proxySecret()).update('ig-proxy-id:' + payload).digest('hex').slice(0, 32);
  if (igProxyIdMem.size > 5000) igProxyIdMem.clear();
  igProxyIdMem.set(id, { payload, exp: Date.now() + 6 * 3600 * 1000 });
  if (USE_REDIS && redisReady) redisCmd(['SET', 'igproxy:' + id, payload, 'EX', String(6 * 3600)]).catch(() => {});
  try { igPrepare(id, String(v), src, String(a || '')); } catch {} // ytfix129 解析时后台预备;ytfix133 带音轨预备合流
  return SITE_BASE + '/api/ig-proxy/' + id + '.mp4';
}
async function igProxyResolveId(rawId) {
  const id = String(rawId || '').toLowerCase().replace(/\.mp4$/, '');
  if (!/^[a-f0-9]{32}$/.test(id)) return null;
  const parse = raw => { try { const p = JSON.parse(raw); if (p && typeof p.v === 'string' && /^https:\/\//i.test(p.v)) return { v: p.v, a: typeof p.a === 'string' ? p.a : '', s: typeof p.s === 'string' ? p.s : '' }; } catch {} return null; };
  const m = igProxyIdMem.get(id);
  if (m && m.exp > Date.now()) { const p = parse(m.payload); if (p) return p; }
  if (USE_REDIS && redisReady) {
    try { const raw = await redisCmd(['GET', 'igproxy:' + id]); if (raw) return parse(raw); } catch {}
  }
  return null;
}


// ytfix129: ig-proxy 首字节提速。旧直通路完整下载+探编码+可能转码后才发第一字节,
// 上游慢/阶梯首试挂住时手机「获取媒体链接内容」~55s 请求超时。改:①解析下发时
// 后台预备(下载+验完整+探编码+需转码先转好)按短ID缓存;②取流阶梯并行竞速+
// 表头10s超时,不再串行等挂死的首试;③未预备好时流式直通(首块验ftyp即发头)
// 边下边发边落缓存,完整性在收尾验(字节≠上游长度即断流,不让手机存残缺文件,
// 缓存只收完整文件)。已验收线路不动。
const igPrepCache = new Map(); // id -> {file,bytes,codec,exp,promise}
let igPrepActive = 0;
function igLadderHeaders() {
  const cookie = igCookieMerged();
  const ladder = [];
  if (cookie) ladder.push({ 'User-Agent': IG_ANDROID_UA, 'Cookie': cookie });
  ladder.push({ 'User-Agent': IG_ANDROID_UA });
  ladder.push({ 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Referer': 'https://www.instagram.com/' });
  return ladder;
}
// 并行竞速:任一阶梯先回 200 即胜出,其余中止;表头 10s 不回即弃该试。
async function igFetchFast(url, opts) {
  const extSignal = opts && opts.signal;
  const tries = ((opts && opts.headersList) || igLadderHeaders()).map(h => {
    const ctl = new AbortController();
    if (extSignal) { if (extSignal.aborted) { try { ctl.abort(); } catch {} } else extSignal.addEventListener('abort', () => { try { ctl.abort(); } catch {} }, { once: true }); }
    const timer = setTimeout(() => { try { ctl.abort(); } catch {} }, 10000);
    return { ctl, timer, promise: fetch(url, { headers: h, signal: ctl.signal }).then(r => {
      clearTimeout(timer);
      if (r.status !== 200 || !r.body) { try { const cp=r.body&&r.body.cancel(); if(cp&&cp.catch)cp.catch(()=>{}); } catch {} throw new Error('HTTP ' + r.status); }
      return { r, ctl };
    }) };
  });
  try {
    const winner = await Promise.any(tries.map(t => t.promise));
    for (const t of tries) { clearTimeout(t.timer); if (t.ctl !== winner.ctl) { try { t.ctl.abort(); } catch {} } }
    return winner.r;
  } catch (e) {
    const msgs = (e && e.errors ? e.errors : [e]).map(x => String((x && x.message) || x)).join('; ');
    throw new Error('upstream all failed: ' + msgs.slice(0, 160));
  }
}
// ytfix133: 探流(视频编码+有无音轨)。渐进档可能只有画面(真机实证:存下无声),
// 预备必须确认音轨,无声时合 DASH 音轨,不能把无声文件当成功下发。
function igProbeStreams(file) {
  return new Promise(resolve => {
    if (!FFMPEG_BIN) return resolve({ codec: '', hasAudio: null });
    let err = ''; const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-i', file]);
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} resolve({ codec: '', hasAudio: null }); }, 15000);
    ff.stderr.on('data', d => { err += d.toString(); });
    ff.on('error', () => { clearTimeout(timer); resolve({ codec: '', hasAudio: null }); });
    ff.on('close', () => { clearTimeout(timer); const m = err.match(/Video:\s*([a-z0-9]+)/i); resolve({ codec: m ? m[1].toLowerCase() : '', hasAudio: /Audio:/i.test(err) }); });
  });
}
let lastIgAudio = null; // ytfix133 最近 IG 音轨结论(present/absent/merged/none)healthz可见
let lastIgAudioDetail = ''; // ytfix135 无音轨时具体卡在哪(session/saver原因),healthz/trace可见
const igAudioMemo = new Map(); // ytfix135 同帖去重:4个variant预备曾各重解析会话5口味=20请求
async function igFindDashAudio(postUrl) {
  const hit = igAudioMemo.get(postUrl);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = (async () => {
    const reasons = [];
    // ① 会话通道(免费):音轨不再被 igDashWins 面积门槛丢弃,session 直接回 dashAudio
    try {
      const r = await parseInstagramViaSession(postUrl);
      if (r.dashAudio) { lastIgAudioDetail = 'session:' + (r.dashAudioSource || 'dash'); return r.dashAudio; }
      for (const m of (r.media || [])) {
        const mm = String(m.url || '').match(/\/api\/ig-proxy\/([a-f0-9]{32})\.mp4/i);
        if (mm) { const p = await igProxyResolveId(mm[1]); if (p && p.a) { lastIgAudioDetail = 'session:proxy-a'; return p.a; } }
      }
      reasons.push('session:no-audio-in-payload');
    } catch (e) { reasons.push('session:' + String((e && e.message) || e).slice(0, 60)); }
    // ② SaverAPI(包月零边际):all-in-one 载荷深扫 audio 条目/manifest
    try {
      const r2 = await parseViaSaver(postUrl, '');
      if (r2.audioUrl) { lastIgAudioDetail = 'saver:' + (r2.audioSource || 'audio'); return r2.audioUrl; }
      reasons.push('saver:no-audio-in-payload');
    } catch (e) { reasons.push('saver:' + String((e && e.message) || e).slice(0, 60)); }
    // TikHub 付费重解析不在此自动触发(每帖一次付费,需 Jn 批准);主解析已走
    // TikHub 时其载荷音轨在 parseInstagramViaTikHub 内已深扫挂载。
    lastIgAudioDetail = reasons.join(' | ');
    return '';
  })();
  if (igAudioMemo.size > 500) igAudioMemo.clear();
  igAudioMemo.set(postUrl, { exp: Date.now() + 6 * 3600 * 1000, promise });
  promise.then(u => { if (!u) igAudioMemo.delete(postUrl); }, () => igAudioMemo.delete(postUrl));
  return promise;
}
function igProbeCodec(file) {
  return new Promise(resolve => {
    if (!FFMPEG_BIN) return resolve('');
    let err = ''; const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-i', file]);
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} resolve(''); }, 15000);
    ff.stderr.on('data', d => { err += d.toString(); });
    ff.on('error', () => { clearTimeout(timer); resolve(''); });
    ff.on('close', () => { clearTimeout(timer); const m = err.match(/Video:\s*([a-z0-9]+)/i); resolve(m ? m[1].toLowerCase() : ''); });
  });
}
// ytfix132: 转码提速(Render Free AV1 40秒备不好实证):缩到宽≤720、crf28、
// threads2、ultrafast、音频 copy(失败回落 aac 重试一次)。内存封顶不变:
// 转码并发仍=1、磁盘流式、无整文件 Buffer;threads2 只多一条编码线程。
async function igTranscodeH264(src, dst, audioFile) {
  const run = audioArgs => new Promise((resolve, reject) => {
    const inArgs = audioFile ? ['-i', src, '-i', audioFile] : ['-i', src];
    const mapArgs = audioFile ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a?'];
    const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', ...inArgs, ...mapArgs, '-vf', "scale='min(720,iw)':-2", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', ...audioArgs, '-movflags', '+faststart', dst]);
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} reject(new Error('transcode timeout')); }, 240000);
    ff.on('error', e => { clearTimeout(timer); reject(e); });
    ff.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('transcode exit ' + code)); });
  });
  try { await run(['-c:a', 'copy']); }
  catch (e) { if (String((e && e.message) || e).includes('timeout')) throw e; await run(['-c:a', 'aac', '-b:a', '128k']); }
}
// ytfix133: H264/HEVC 无声视频+音轨文件合流(copy 视频,aac 音频),内存封顶同转码闸。
async function igMergeAudio(src, audioFile, dst) {
  await new Promise((resolve, reject) => {
    const ff = spawn(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', src, '-i', audioFile, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-shortest', dst]);
    const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch {} reject(new Error('merge timeout')); }, 120000);
    ff.on('error', e => { clearTimeout(timer); reject(e); });
    ff.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('merge exit ' + code)); });
  });
}
// ytfix130: IG 上游竞速+内存封顶。Render Free 512MB 已因后台预备+转码 OOM 重启。
// 措施:①预备并发=1(排队上限3,超出放弃预备走流式);②下载全程流式落 /tmp,
// 内存只留16字节文件头,无整文件 Buffer;③转码并发=1、ffmpeg -threads 1 +
// ultrafast,文件>60MB 跳过转码原样下发(防 OOM,编码风险记 trace);④预备缓存
// 只存磁盘文件+元数据。竞速:主路 IG CDN 先跑,6秒未完成或失败即启动 SaverAPI
// 通道(包月零边际)拿同帖视频地址并行下载,先完整落盘者胜,败者中止删文件。
let igTranscodeActive = 0;
const igPrepQueue = [];
async function igDownloadToFile(url, tmp, opts) {
  const ctl = new AbortController();
  const ext = opts && opts.signal;
  if (ext) { if (ext.aborted) ctl.abort(); else ext.addEventListener('abort', () => { try { ctl.abort(); } catch {} }, { once: true }); }
  const t0 = Date.now();
  const r = await igFetchFast(url, { headersList: opts && opts.headersList, signal: ctl.signal });
  const upLen = Number(r.headers.get('content-length')) || 0;
  let bytes = 0; let head = Buffer.alloc(0);
  const ws = fs.createWriteStream(tmp);
  let stall = null;
  const arm = () => { clearTimeout(stall); stall = setTimeout(() => { try { ctl.abort(); } catch {} try { const cp=r.body.cancel(); if(cp&&cp.catch)cp.catch(()=>{}); } catch {} }, 12000); };
  try {
    arm();
    for await (const chunk of r.body) {
      arm();
      bytes += chunk.length;
      if (head.length < 16) head = Buffer.concat([head, Buffer.from(chunk)]).subarray(0, 16);
      if (bytes > 400 * 1024 * 1024) throw new Error('exceeds 400MB');
      if (opts && opts.onProgress) opts.onProgress(bytes);
      if (!ws.write(chunk)) await new Promise(res2 => ws.once('drain', res2));
    }
    clearTimeout(stall);
    await new Promise((res2, rej) => ws.end(e => e ? rej(e) : res2()));
  } catch (e) { clearTimeout(stall); try { ws.destroy(); } catch {} throw e; }
  if (bytes <= 512) throw new Error('too small: ' + bytes);
  if (upLen && bytes !== upLen) throw new Error('truncated: ' + bytes + '/' + upLen);
  if (head.subarray(4, 8).toString('latin1') !== 'ftyp') throw new Error('not mp4');
  return { bytes, ms: Date.now() - t0 };
}
async function igSaverVideoUrl(postUrl) {
  if (!SAVER_KEY || !postUrl) return '';
  const r = await parseViaSaver(postUrl, '');
  const vids = (r.media || []).filter(m => m && m.type === 'video' && m.role !== 'cover' && /^https?:\/\//i.test(m.url || '') && !/\.m3u8(\?|&|$)/i.test(m.url) && !String(m.url).includes('/api/ig-proxy'));
  vids.sort((a, b) => ((Number(b.width) || 0) * (Number(b.height) || 0) + (Number(b.size) || 0)) - ((Number(a.width) || 0) * (Number(a.height) || 0) + (Number(a.size) || 0)));
  return vids.length ? vids[0].url : '';
}
function igPrepare(id, v, postUrl, audioUrl) {
  const hit = igPrepCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.promise;
  if (igPrepActive >= 1) { // ytfix130 并发=1,排队上限3
    if (igPrepQueue.length >= 3) return Promise.resolve(null);
    return new Promise(resolve => igPrepQueue.push(() => resolve(igPrepare(id, v, postUrl, audioUrl))));
  }
  const os = require('os');
  const entry = { file: '', bytes: 0, codec: '', source: '', exp: Date.now() + 6 * 3600 * 1000, promise: null };
  entry.promise = (async () => {
    igPrepActive++;
    const t0 = Date.now();
    const mkTmp = tag => path.join(os.tmpdir(), 'igprep-' + id + '-' + tag + '-' + crypto.randomBytes(4).toString('hex') + '.mp4');
    const racers = [];
    const startRacer = (source, urlPromise, headersList) => {
      const ctl = new AbortController();
      const tmp = mkTmp(source);
      const p = (async () => {
        const url = await urlPromise;
        if (!url) throw new Error(source + ' no url');
        const dl = await igDownloadToFile(url, tmp, { signal: ctl.signal, headersList });
        return { source, file: tmp, bytes: dl.bytes, ms: Date.now() - t0 };
      })();
      const r = { source, ctl, tmp, p };
      racers.push(r);
      return r;
    };
    try {
      const primary = startRacer('ig-cdn', Promise.resolve(v), null);
      let saver = null;
      let saverStartedResolve = null;
      const saverStarted = new Promise(r => { saverStartedResolve = r; });
      const startSaver = () => {
        if (saver || !postUrl || !SAVER_KEY) return;
        saverStartedResolve();
        saver = startRacer('saver', igSaverVideoUrl(postUrl),
          [{ 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' }]);
        saver.p.catch(() => {});
      };
      const grace = setTimeout(startSaver, 6000); // 主路6秒未完成→竞速兜底
      primary.p.catch(() => { clearTimeout(grace); startSaver(); });
      let winner = null; let lastErr = null;
      // 先完整者胜;主路先失败且 saver 未启动时等 saver
      while (!winner) {
        const pending = racers.filter(r => !r.settled);
        if (!pending.length) { if (!saver && postUrl && SAVER_KEY) { startSaver(); continue; } break; }
        try {
          // saver 后启动时也要加入竞速,不能等主路先结算(主路挂死会拖满12秒停滞)
          const raceSet = pending.map(r => r.p.then(w => { r.settled = true; return w; }, e => { r.settled = true; r.err = e; throw e; }));
          winner = (!saver && postUrl && SAVER_KEY)
            ? await Promise.race([Promise.any(raceSet), saverStarted.then(() => { throw new Error('__saver_started'); })])
            : await Promise.any(raceSet);
        } catch (e) { if (e && e.message === '__saver_started') continue; lastErr = e; if (!saver && postUrl && SAVER_KEY) startSaver(); }
      }
      clearTimeout(grace);
      for (const r of racers) if (!winner || r.source !== winner.source) { try { r.ctl.abort(); } catch {} fs.unlink(r.tmp, () => {}); }
      if (!winner) throw lastErr || new Error('all upstreams failed');
      entry.source = winner.source; entry.bytes = winner.bytes;
      lastIgUpstream = { at: new Date().toISOString(), source: winner.source, ms: winner.ms, bytes: winner.bytes,
        racers: racers.map(r => r.source + (r.err ? ':fail' : r.source === winner.source ? ':win' : ':aborted')).join(',') };
      traceRecord({ platform: 'instagram', stage: 'ig-upstream', ok: true, bytes: winner.bytes,
        detail: 'source=' + winner.source + ' ms=' + winner.ms + ' racers=' + lastIgUpstream.racers });
      let serveFile = winner.file;
      // ytfix133: 探音轨。无声→找 DASH 音轨(载荷带 a 优先,其次会话重解析)下载合流;
      // 找不到如实记 none,不假报有声。合流在转码前:AV1 带音轨一次转好。
      const probe0 = await igProbeStreams(serveFile);
      let audioFile = '';
      if (probe0.hasAudio === false) {
        let aUrl = audioUrl || '';
        if (!aUrl && postUrl) aUrl = await igFindDashAudio(postUrl);
        if (aUrl) {
          try {
            audioFile = mkTmp('audio');
            await igDownloadToFile(aUrl, audioFile, {});
            traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: true, detail: 'absent->dash-audio downloaded' });
          } catch (e) { audioFile = ''; traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: false, detail: 'dash-audio download fail ' + String((e && e.message) || e).slice(0, 60) }); }
        }
        if (!audioFile) { lastIgAudio = { at: new Date().toISOString(), state: 'none', detail: lastIgAudioDetail }; traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: false, detail: 'absent, no dash audio anywhere [' + lastIgAudioDetail + ']' }); }
      } else if (probe0.hasAudio === true) {
        lastIgAudio = { at: new Date().toISOString(), state: 'present' };
        traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: true, detail: 'present' });
      }
      const codec = probe0.codec;
      entry.codec = codec || 'unknown';
      lastIgProxyCodec = { at: new Date().toISOString(), codec: entry.codec };
      if (codec && codec !== 'h264' && codec !== 'hevc') {
        // ytfix131: AV1/VP9 原文件相册拒收(真机通用报错实锤),绝不下发原文件。
        // 转码完成才入预备缓存;转码失败/无ffmpeg 直接判失败,不拿原文件凑数。
        // 内存封顶不变:转码并发1(排队等槽,不跳过)+threads1+ultrafast+磁盘流式。
        if (!FFMPEG_BIN) { fs.unlink(serveFile, () => {}); throw new Error('codec ' + codec + ' needs transcode, no ffmpeg'); }
        while (igTranscodeActive >= 1) await new Promise(r => setTimeout(r, 500));
        igTranscodeActive++;
        const tc0 = Date.now();
        try {
          const tmp2 = serveFile.replace(/\.mp4$/, '-h264.mp4');
          await igTranscodeH264(serveFile, tmp2, audioFile || '');
          const st = fs.statSync(tmp2);
          if (st.size <= 512) throw new Error('transcode output too small: ' + st.size);
          fs.unlink(serveFile, () => {}); serveFile = tmp2; entry.bytes = st.size; entry.codec = 'h264';
          lastIgProxyCodec = { at: new Date().toISOString(), codec: 'h264', from: codec, transcodeMs: Date.now() - tc0 };
          traceRecord({ platform: 'instagram', stage: 'ig-transcode', ok: true, bytes: st.size, detail: 'codec=' + codec + '->h264 ms=' + (Date.now() - tc0) + (audioFile ? ' audio=merged' : '') });
          if (audioFile) { lastIgAudio = { at: new Date().toISOString(), state: 'merged' }; fs.unlink(audioFile, () => {}); audioFile = ''; }
        } catch (e) {
          fs.unlink(serveFile, () => {});
          traceRecord({ platform: 'instagram', stage: 'ig-transcode', ok: false, detail: 'codec=' + codec + ' ms=' + (Date.now() - tc0) + ' err=' + String((e && e.message) || e).slice(0, 80) });
          throw e;
        } finally { igTranscodeActive--; }
      }
      if (audioFile && FFMPEG_BIN) {
        while (igTranscodeActive >= 1) await new Promise(r => setTimeout(r, 500));
        igTranscodeActive++;
        const mg0 = Date.now();
        try {
          const tmp3 = serveFile.replace(/\.mp4$/, '-aud.mp4');
          await igMergeAudio(serveFile, audioFile, tmp3);
          const st3 = fs.statSync(tmp3);
          if (st3.size <= 512) throw new Error('merge output too small: ' + st3.size);
          fs.unlink(serveFile, () => {}); serveFile = tmp3; entry.bytes = st3.size;
          lastIgAudio = { at: new Date().toISOString(), state: 'merged' };
          traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: true, bytes: st3.size, detail: 'merged ms=' + (Date.now() - mg0) });
        } catch (e) {
          traceRecord({ platform: 'instagram', stage: 'ig-audio', ok: false, detail: 'merge fail ' + String((e && e.message) || e).slice(0, 60) });
        } finally { igTranscodeActive--; fs.unlink(audioFile, () => {}); audioFile = ''; }
      }
      entry.file = serveFile;
      for (const [k, e2] of igPrepCache) if (e2.exp <= Date.now() && k !== id) { if (e2.file) fs.unlink(e2.file, () => {}); igPrepCache.delete(k); }
      return entry;
    } catch (e) {
      lastIgUpstream = { at: new Date().toISOString(), source: 'none', ms: Date.now() - t0, bytes: 0,
        racers: racers.map(r => r.source + ':fail').join(',') };
      traceRecord({ platform: 'instagram', stage: 'ig-upstream', ok: false, detail: 'all failed ms=' + (Date.now() - t0) });
      if (igPrepCache.get(id) === entry) igPrepCache.delete(id);
      return null;
    } finally {
      igPrepActive--;
      const next = igPrepQueue.shift(); if (next) setTimeout(next, 0);
    }
  })();
  igPrepCache.set(id, entry);
  return entry.promise;
}

// ig-file 短链存储（ytfix19）：内存 Map 兜底 + Redis 主存（服务重启不丢）
const igFileMem = new Map();
async function igFileResolve(id) {
  if (!/^[a-f0-9]{16}$/.test(String(id || ''))) return null;
  const m = igFileMem.get(String(id));
  if (m && m.exp > Date.now()) { try { const p = JSON.parse(m.payload); if (p && typeof p.v === 'string' && /^https:\/\//i.test(p.v)) return { v: p.v, a: typeof p.a === 'string' ? p.a : '' }; } catch {} }
  if (USE_REDIS && redisReady) {
    try { const raw = await redisCmd(['GET', 'igfile:' + String(id)]); if (raw) { const p = JSON.parse(raw); if (p && typeof p.v === 'string' && /^https:\/\//i.test(p.v)) return { v: p.v, a: typeof p.a === 'string' ? p.a : '' }; } } catch {}
  }
  return null;
}

// ---- IG 会话 phase 5（2026-12-08）：家庭中转传输 + legacy 口味 ----
// 中转：IG 对机房出口 IP 的信任度天然低（四口味同问同顶 720、无清单，共同点
// 只剩出口）。配了 IG_RELAY_URL + IG_RELAY_TOKEN 时，会话口味的请求先 POST 到
// 中转端点（Jn 家里 Mac 上的小中转，从家庭宽带出口去问 IG），中转回
// {ok,status,headers,body}（body 为响应原文）。只有四个会话口味（网页 /info/、
// 帖子页、claimed、legacy）走 igFetch；App 口味、媒体/CDN、ig-proxy、
// TikHub/Saver 一律直连，不浪费中转流量。中转失败/超时/回 ok:false → 该次调用
// 直连兜底，日志每解析最多记一行。中转模式每解析记一行 relay=on。
// 每解析日志去重状态：parseInstagramViaSession 入口重置（与 igWwwClaim 同款
// 模块级状态，并发解析下偶有串扰，可接受）。
let igRelayState = { onLogged: false, failLogged: false };
// 中转响应适配器：把 {status,headers,body} 包成调用点在用的 fetch Response
// 子集（status / ok / headers.get（大小写不敏感）/ text() / json()），
// igNoteWwwClaim 读 x-ig-set-www-claim 也走这层，握手在中转模式下照常工作。
function igRelayResponse(status, headersObj, bodyText) {
  const lower = {};
  if (headersObj && typeof headersObj === 'object') {
    for (const k of Object.keys(headersObj)) {
      const v = headersObj[k];
      lower[String(k).toLowerCase()] = Array.isArray(v) ? v.map(String).join(', ') : String(v);
    }
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => { const v = lower[String(name || '').toLowerCase()]; return v === undefined ? null : v; } },
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText),
  };
}
async function igFetch(url, headers) {
  const relayUrl = process.env.IG_RELAY_URL || '';
  const relayToken = process.env.IG_RELAY_TOKEN || '';
  if (relayUrl && relayToken) {
    if (!igRelayState.onLogged) { igRelayState.onLogged = true; console.log('[ig-session] relay=on'); }
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20000);
      let rr, payload;
      try {
        rr = await fetch(relayUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: relayToken, url, headers }),
          signal: ctl.signal,
        });
        payload = await rr.json().catch(() => null);
      } finally { clearTimeout(timer); }
      if (!rr.ok || !payload || payload.ok !== true) throw new Error('relay not ok http=' + rr.status + (payload && payload.error ? ' err=' + String(payload.error).slice(0, 60) : ''));
      const bodyText = typeof payload.body === 'string' ? payload.body : (payload.body == null ? '' : JSON.stringify(payload.body));
      return igRelayResponse(Number(payload.status) || 0, payload.headers || {}, bodyText);
    } catch (e) {
      if (!igRelayState.failLogged) { igRelayState.failLogged = true; console.log('[ig-session] relay failed (' + (e && e.message ? String(e.message).slice(0, 120) : 'unknown') + '), direct fallback'); }
    }
  }
  return fetch(url, { headers });
}
// legacy 端点（?__a=1&__d=dis）载荷 → media 节点：{items:[…]} 直接取
// items[0]（与网页口味同形）；GraphQL 形在一层浅查里找媒体节点（已知键
// xdt_shortcode_media / shortcode_media，或任一同时带 video_url 与 owner 的
// 直接子对象），命中后合成 {video_versions, image_versions2,
// video_dash_manifest, carousel_media}；GraphQL 节点只有 video_url 没有
// video_versions 时，用 video_url + dimensions 合成单档 video_versions，让
// 提取/竞争逻辑有档可用。找不到返回 null。
function igLegacyNode(data) {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.items) && data.items.length && data.items[0] && typeof data.items[0] === 'object') return data.items[0];
  const scopes = [data];
  if (data.data && typeof data.data === 'object') scopes.push(data.data);
  if (data.graphql && typeof data.graphql === 'object') scopes.push(data.graphql);
  const cands = [];
  for (const s of scopes) {
    if (s.xdt_shortcode_media && typeof s.xdt_shortcode_media === 'object') cands.push(s.xdt_shortcode_media);
    if (s.shortcode_media && typeof s.shortcode_media === 'object') cands.push(s.shortcode_media);
  }
  for (const s of scopes) for (const v of Object.values(s)) if (v && typeof v === 'object' && !Array.isArray(v)) cands.push(v);
  for (const c of cands) {
    if (!c || typeof c !== 'object') continue;
    const hasDash = typeof c.video_dash_manifest === 'string' && !!c.video_dash_manifest;
    const hasVV = Array.isArray(c.video_versions) && c.video_versions.length > 0;
    const hasVU = typeof c.video_url === 'string' && !!c.video_url && c.owner && typeof c.owner === 'object';
    if (!hasDash && !hasVV && !hasVU) continue;
    let vv = hasVV ? c.video_versions : undefined;
    if (!vv && hasVU) {
      const dim = c.dimensions && typeof c.dimensions === 'object' ? c.dimensions : {};
      vv = [{ url: c.video_url, width: Number(dim.width) || 0, height: Number(dim.height) || 0, type: 101 }];
    }
    return {
      video_versions: vv,
      image_versions2: c.image_versions2,
      video_dash_manifest: hasDash ? c.video_dash_manifest : undefined,
      carousel_media: Array.isArray(c.carousel_media) ? c.carousel_media : undefined,
    };
  }
  return null;
}

// IG cookie 合并：IG_COOKIE（基底，含 HttpOnly 的 sessionid）+ IG_COOKIE_EXTRA
// （浏览器 document.cookie 的非 HttpOnly 集：mid / ig_did / datr 等设备标识）。
// 同名以 EXTRA 为准（浏览器里的更新），只在基底出现的名字（如 sessionid）保留。
// 2026-12-08 浏览器控制台实测：全套 cookie 时 media/info 才带
// video_dash_manifest（含 1916x1080 档）；只带 3 个 cookie 的裸请求不给清单。
function igCookieMerged() {
  const base = process.env.IG_COOKIE || '';
  const extra = process.env.IG_COOKIE_EXTRA || '';
  if (!extra) return base;
  const map = new Map();
  // 分隔符同时认半角 ; 和全角 ；（环境变量手填时输入法可能打出全角分号，
  // 全角字符进 HTTP 头会让 Node/Python 的 latin-1 编码直接抛错、整条会话
  // 通道静默回落——2026-12-08 实测踩中）。合并后统一清掉所有非 latin-1
  // 字符兜底：IG 的 cookie 值都是 ASCII token，清掉的一定是误入的杂质。
  const eat = s => { for (const part of String(s).split(/[;；]/)) { const i = part.indexOf('='); if (i <= 0) continue; const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim(); if (k) map.set(k, v); } };
  eat(base); eat(extra);
  const joined = [...map.entries()].map(([k, v]) => k + '=' + v).join('; ');
  const clean = joined.replace(/[^\x00-\xFF]/g, '');
  if (clean !== joined) console.log('[ig-session] cookie sanitized (non-latin1 chars stripped)');
  return clean;
}

async function parseInstagramViaSession(url) {
  const cookie = igCookieMerged();
  if (!cookie) throw new Error('IG 会话未配置');
  console.log('[ig-session] cookie names=' + cookie.split(';').map(s => s.split('=')[0].trim()).filter(Boolean).join(','));
  const cm = String(url).match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (!cm) throw new Error('IG 会话通道只处理帖子/ Reel 链接');
  const mediaId = igShortcodeToMediaId(cm[1]);
  if (!mediaId) throw new Error('IG 短码解码失败');
  igRelayState = { onLogged: false, failLogged: false };
  const csrf = (cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
  const infoUrl = 'https://www.instagram.com/api/v1/media/' + mediaId + '/info/';
  const r = await igFetch(infoUrl, {
    'Cookie': cookie,
    'x-ig-app-id': IG_WEB_APP_ID,
    'User-Agent': IG_WEB_UA,
    'Referer': 'https://www.instagram.com/',
    ...(csrf ? { 'x-csrftoken': csrf } : {}),
  });
  igNoteWwwClaim(r);
  if (!r.ok) { console.log('[ig-session] info status=' + r.status); throw new Error('IG 会话通道返回 ' + r.status); }
  const data = await r.json().catch(() => null);
  const node = data && Array.isArray(data.items) ? data.items[0] : null;
  if (!node) { console.log('[ig-session] no items in payload'); throw new Error('IG 会话通道没有返回帖子'); }
  // phase 2：同一接口再走一遍 App 口味（移动主机 i.instagram.com + 安卓 App ID/UA
  // + 派生设备头、同 Cookie/csrf）。只带 App ID + UA 打 www 主机实测回 400——移动
  // API 要的是规范主机和整套设备头，形状不对是请求被拒、不是会话失效。
  // 目的只有两个：它那份 video_versions 可能更高、它可能带 video_dash_manifest。
  // 任何失败（状态码/无条目/网络错）只记日志，appNode 留 null，下方按网页口味走完。
  let appNode = null;
  try {
    const dev = igDeviceIds(cookie);
    const appInfoUrl = 'https://i.instagram.com/api/v1/media/' + mediaId + '/info/';
    const ra = await fetch(appInfoUrl, {
      headers: {
        'Cookie': cookie,
        'x-ig-app-id': IG_APP_APP_ID,
        'User-Agent': IG_ANDROID_UA,
        'x-ig-device-id': dev.deviceId,
        'x-ig-android-id': dev.androidId,
        'x-ig-connection-type': 'WIFI',
        'x-ig-capabilities': '3brTvx0=',
        'accept-language': 'en-US',
        ...(dev.dsUserId ? { 'ig-u-ds-user-id': dev.dsUserId } : {}),
        ...(csrf ? { 'x-csrftoken': csrf } : {}),
      },
    });
    igNoteWwwClaim(ra);
    if (!ra.ok) console.log('[ig-session] app info status=' + ra.status);
    else {
      const da = await ra.json().catch(() => null);
      appNode = da && Array.isArray(da.items) ? da.items[0] : null;
      if (!appNode) console.log('[ig-session] app no items in payload');
      else {
        const avv = Array.isArray(appNode.video_versions) ? appNode.video_versions : [];
        const aTop = avv.reduce((mx, c) => Math.max(mx, (Number(c && c.width) || 0) * (Number(c && c.height) || 0)), 0);
        console.log('[ig-session] app ok versions=' + avv.length + ' topArea=' + aTop);
      }
    }
  } catch (e) { console.log('[ig-session] app flavour failed: ' + (e && e.message ? e.message : String(e)).slice(0, 120)); }
  // phase 3：网页载荷口味——同会话 GET 帖子页 HTML（路径段按原链接种类取
  // reel/p/tv），从内嵌 JSON 掏 DASH 清单与 video_versions。轮播帖整口味跳过：
  // 清单/档位挂在子条目上、形状未实测，与 igNodeDashPick 的轮播回避同口径。
  // 任何失败（状态码/网络错/提取为空）只记日志，两变量留 null。
  let pageNode = null, pageDashPick = null;
  const isCarousel = Array.isArray(node.carousel_media) && node.carousel_media.length > 0;
  if (!isCarousel) {
    try {
      const pm = String(url).match(/instagram\.com\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
      if (pm) {
        const seg = /^reels?$/i.test(pm[1]) ? 'reel' : pm[1].toLowerCase();
        const rp = await igFetch('https://www.instagram.com/' + seg + '/' + pm[2] + '/', {
          'Cookie': cookie,
          'User-Agent': IG_WEB_UA,
          'Accept': 'text/html',
          'Accept-Language': 'en-US',
          'Referer': 'https://www.instagram.com/',
        });
        igNoteWwwClaim(rp);
        if (!rp.ok) console.log('[ig-session] page status=' + rp.status);
        else {
          const html = await rp.text();
          pageDashPick = igDashPick(parseIgDashManifest(igPageExtractDash(html)));
          const pvv = igPageExtractVideoVersions(html);
          if (pvv) pageNode = { video_versions: pvv };
        }
      }
    } catch (e) { console.log('[ig-session] page flavour failed: ' + (e && e.message ? e.message : String(e)).slice(0, 120)); }
  }
  // phase 4：claimed 口味——把网页 /info/ 再问一遍，但带上 www-claim 握手头
  // （x-ig-www-claim 回放内存里最新一枚、没有就发 '0'，外加网页前端同款的
  // x-asbd-id）。放在网页载荷口味之后：帖子页响应若刚下发了新 claim，这一问
  // 立刻就能用上。假设是 IG 对带 claim 的请求才下发更全的档位/清单。任何失败
  // （状态码/无条目/网络错）只记日志，两变量留 null，下方选择逻辑完全不变。
  let claimedNode = null, claimedDashPick = null;
  try {
    const rc = await igFetch(infoUrl, {
      'Cookie': cookie,
      'x-ig-app-id': IG_WEB_APP_ID,
      'User-Agent': IG_WEB_UA,
      'Referer': 'https://www.instagram.com/',
      'x-ig-www-claim': igWwwClaim || '0',
      'x-asbd-id': '129477',
      ...(csrf ? { 'x-csrftoken': csrf } : {}),
    });
    igNoteWwwClaim(rc);
    if (!rc.ok) console.log('[ig-session] claimed status=' + rc.status);
    else {
      const dc = await rc.json().catch(() => null);
      claimedNode = dc && Array.isArray(dc.items) ? dc.items[0] : null;
      if (!claimedNode) console.log('[ig-session] claimed no items in payload');
      else {
        claimedDashPick = igNodeDashPick(claimedNode);
        const cvv = Array.isArray(claimedNode.video_versions) ? claimedNode.video_versions : [];
        const cTop = cvv.reduce((mx, c) => Math.max(mx, (Number(c && c.width) || 0) * (Number(c && c.height) || 0)), 0);
        console.log('[ig-session] claimed ok versions=' + cvv.length + ' topArea=' + cTop + ' dash=' + (claimedDashPick ? 'yes' : 'no') + ' dashTop=' + (claimedDashPick ? claimedDashPick.vw + 'x' + claimedDashPick.vh : '0x0'));
      }
    }
  } catch (e) { console.log('[ig-session] claimed flavour failed: ' + (e && e.message ? e.message : String(e)).slice(0, 120)); }
  const topAreaOf = n => {
    const vv2 = n && Array.isArray(n.video_versions) ? n.video_versions : [];
    return vv2.reduce((mx, c) => Math.max(mx, (Number(c && c.width) || 0) * (Number(c && c.height) || 0)), 0);
  };
  // phase 5：legacy 口味——老式 ?__a=1&__d=dis 端点，同会话问帖子页路径
  // （段/短码与网页载荷口味同法推导）。它配合时返回整包帖子数据：media-API 形
  // {items:[…]} 或 GraphQL 形短码媒体节点，节点定位/合成在 igLegacyNode 里。
  // 轮播帖整口味跳过（同网页载荷口径）。走 igFetch（中转模式时经家庭出口）。
  // 任何失败（状态码/无节点/网络错）只记日志，两变量留 null。
  let legacyNode = null, legacyDashPick = null;
  if (!isCarousel) {
    try {
      const lm = String(url).match(/instagram\.com\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
      if (lm) {
        const lseg = /^reels?$/i.test(lm[1]) ? 'reel' : lm[1].toLowerCase();
        const rl = await igFetch('https://www.instagram.com/' + lseg + '/' + lm[2] + '/?__a=1&__d=dis', {
          'Cookie': cookie,
          'User-Agent': IG_WEB_UA,
          'Accept': 'application/json',
          'Referer': 'https://www.instagram.com/',
        });
        igNoteWwwClaim(rl);
        if (!rl.ok) console.log('[ig-session] legacy status=' + rl.status);
        else {
          const dl = await rl.json().catch(() => null);
          legacyNode = igLegacyNode(dl);
          legacyDashPick = igNodeDashPick(legacyNode);
          const lTop = topAreaOf(legacyNode);
          console.log('[ig-session] legacy ok topArea=' + lTop + ' dash=' + (legacyDashPick ? 'yes' : 'no') + ' dashTop=' + (legacyDashPick ? legacyDashPick.vw + 'x' + legacyDashPick.vh : '0x0'));
        }
      }
    } catch (e) { console.log('[ig-session] legacy flavour failed: ' + (e && e.message ? e.message : String(e)).slice(0, 120)); }
  }
  // 渐进档来源：两口味谁的 video_versions 最高面积大就用谁提取；同分或 App 缺席
  // 用网页口味（= phase 1 行为）。App 提取万一为空（档位有尺寸没直链等怪形状），
  // 退回网页口味再提一次，绝不让 phase 2 把本来能成的解析弄失败。
  let srcNode = node, progTop = topAreaOf(node);
  if (appNode && topAreaOf(appNode) > progTop) { srcNode = appNode; progTop = topAreaOf(appNode); }
  // 网页载荷的 video_versions 若更高也参与竞争；合成节点借当前最优节点的封面
  // 候选（image_versions2），保住封面行为与 phase 1/2 一致。
  if (pageNode && topAreaOf(pageNode) > progTop) {
    srcNode = { video_versions: pageNode.video_versions, image_versions2: srcNode.image_versions2 };
    progTop = topAreaOf(pageNode);
  }
  // claimed 口味若档位更高也参与竞争；它是完整的 media 节点，可直接作
  // srcNode，提取万一为空时下方既有回退会退回网页口味节点，不弄坏解析。
  if (claimedNode && topAreaOf(claimedNode) > progTop) { srcNode = claimedNode; progTop = topAreaOf(claimedNode); }
  // legacy 口味同理参与竞争；合成节点（GraphQL 形态）可能缺 image_versions2，
  // 缺时借当前最优节点的封面候选（同网页载荷口径），保住封面行为。
  if (legacyNode && topAreaOf(legacyNode) > progTop) {
    srcNode = legacyNode.image_versions2 ? legacyNode : { ...legacyNode, image_versions2: srcNode.image_versions2 };
    progTop = topAreaOf(legacyNode);
  }
  const extractDedup = n => {
    const o = [];
    extractIgNode(n, o);
    const sn = new Set();
    return o.filter(x => x && x.url && !sn.has(x.url) && sn.add(x.url));
  };
  let media = extractDedup(srcNode);
  if (!media.length && srcNode !== node) media = extractDedup(node);
  // ytfix143: 轮播完整性——口味竞争按视频面积选srcNode,胜出口味若非轮播
  // 节点只剩video+cover=2项。各口味提取取媒体最多者(仅轮播帖,不动Reel线)。
  if (isCarousel) {
    for (const cand of [node, appNode, claimedNode]) {
      if (!cand) continue;
      const cm = extractDedup(cand);
      if (cm.length > media.length) media = cm;
    }
    try { traceRecord({ platform: 'instagram', stage: 'ig-carousel', ok: media.length > 2, detail: 'children=' + node.carousel_media.length + ' media=' + media.length }); } catch {}
  }
  // ytfix146: 图片帖口味竞争——旧版只比video_versions面积,图片帖全口味0分恒用
  // 网页口味,其image_versions2可能只有中档(真机990x700)。无视频时各已抓口味
  // (网页/App/claimed/legacy,均已付费/免费抓回,不新增调用)提取后按图片总面积
  // 选,张数多者优先(轮播完整性),面积同取先到。
  if (!media.some(m => m.type === 'video')) {
    const imgScore = arr => arr.filter(m => m.type === 'image' && m.role !== 'cover')
      .reduce((s, m) => s + ((Number(m.width) || 0) * (Number(m.height) || 0) || (() => { const d = igImgUrlDims(m.url); return d.w * d.h; })()), 0);
    let bestScore = imgScore(media), bestCount = media.filter(m => m.type === 'image' && m.role !== 'cover').length;
    for (const cand of [appNode, claimedNode, legacyNode]) {
      if (!cand || cand === srcNode) continue;
      const cm = extractDedup(cand);
      if (!cm.length || cm.some(m => m.type === 'video')) continue;
      const cc = cm.filter(m => m.type === 'image' && m.role !== 'cover').length;
      const cs = imgScore(cm);
      if (cc > bestCount || (cc === bestCount && cs > bestScore)) { media = cm; bestCount = cc; bestScore = cs; }
    }
    try { traceRecord({ platform: 'instagram', stage: 'ig-image-flavour', ok: bestScore > 0, detail: 'imgs=' + bestCount + ' area=' + bestScore }); } catch {}
  }
  if (!media.length) throw new Error('IG 会话通道没有返回媒体');
  const vv = Array.isArray(node.video_versions) ? node.video_versions : [];
  const topV = vv.reduce((mx, c) => Math.max(mx, (Number(c && c.width) || 0) * (Number(c && c.height) || 0)), 0);
  console.log('[ig-session] ok n=' + media.length + ' topVideoArea=' + topV + ' versions=' + vv.length);
  // DASH 清单：五口味（网页 API / App API / 网页载荷 / claimed / legacy）各查一次并记日志，取面积最大者；胜出且 ffmpeg 可用时把视频项换成本站
  // ig-proxy 合流链接（封面/文案仍用渐进档那份）。清单挑选/签名/代理全在 try 里，
  // 任何异常都只记日志、保留渐进档结果。
  const dashWeb = igNodeDashPick(node);
  console.log('[ig-session] web dash=' + (dashWeb ? 'yes' : 'no') + ' dashTop=' + (dashWeb ? dashWeb.vw + 'x' + dashWeb.vh : '0x0'));
  const dashApp = igNodeDashPick(appNode);
  console.log('[ig-session] app dash=' + (dashApp ? 'yes' : 'no') + ' dashTop=' + (dashApp ? dashApp.vw + 'x' + dashApp.vh : '0x0'));
  const dashPage = pageDashPick;
  console.log('[ig-session] page dash=' + (dashPage ? 'yes' : 'no') + ' dashTop=' + (dashPage ? dashPage.vw + 'x' + dashPage.vh : '0x0'));
  // claimed / legacy 口味的清单挑选已在各自 ok 日志行里报过（dash=/dashTop=），这里只入围竞争。
  const dashClaimed = claimedDashPick;
  const dashLegacy = legacyDashPick;
  const dashPick = [dashWeb, dashApp, dashPage, dashClaimed, dashLegacy].filter(Boolean).sort((a, b) => b.area - a.area)[0] || null;
  // ytfix135: 任一口味清单/节点带音轨即留用,不再被 igDashWins 面积门槛丢弃
  const dashAudioHit = [dashWeb, dashApp, dashPage, dashClaimed, dashLegacy].find(d => d && d.a);
  const deepAudio = dashAudioHit ? { url: dashAudioHit.a, source: 'dash-manifest' }
    : (igDeepAudioUrl(node) || igDeepAudioUrl(appNode) || igDeepAudioUrl(claimedNode) || igDeepAudioUrl(legacyNode));
  const dashAudio = deepAudio ? deepAudio.url : '';
  if (igDashWins(dashPick, progTop) && FFMPEG_BIN) {
    try {
      const vi = media.findIndex(m => m.type === 'video');
      if (vi >= 0) {
        media[vi] = { ...media[vi], url: igProxyUrl(dashPick.v, dashPick.a || '', url) };
        console.log('[ig-session] dash wins ' + dashPick.vw + 'x' + dashPick.vh + ' over progressive top area=' + progTop + ' — serving via ig-proxy (audio=' + (dashPick.a ? 'yes' : 'no') + ')');
      }
    } catch (e) { console.log('[ig-session] dash proxy setup failed: ' + (e && e.message ? e.message : String(e)).slice(0, 120)); }
  }
  if (!igDashWins(dashPick, progTop) && dashAudio && FFMPEG_BIN) {
    try {
      const vi2 = media.findIndex(m => m.type === 'video' && /^https?:\/\//i.test(m.url || '') && !String(m.url).includes('/api/ig-proxy'));
      if (vi2 >= 0) media[vi2] = { ...media[vi2], url: igProxyUrl(media[vi2].url, dashAudio, url) };
    } catch {}
  }
  const cap = node.caption && typeof node.caption === 'object' ? node.caption.text
    : (typeof node.caption === 'string' ? node.caption : (typeof node.caption_text === 'string' ? node.caption_text : '')); // ytfix145
  const usr = (node.user && typeof node.user === 'object' ? node.user : null)
    || (node.owner && typeof node.owner === 'object' ? node.owner : null); // ytfix145
  const text = makeText({ body: typeof cap === 'string' ? cap : '', author: usr ? (usr.username || usr.full_name || '') : '' }, url);
  return { media, text, dashAudio, dashAudioSource: deepAudio ? deepAudio.source : '' };
}

async function parseInstagramViaTikHub(url) {
  // 快拍 / 精选（2026-12-07 扩容）：/stories/<用户名>/<快拍ID>、/stories/highlights/<精选ID>。
  // 仅公开账号：快拍按用户名拉当前快拍列表再按 ID 挑中那一条（挑不到 = 已过期/非公开，老实失败）；
  // 精选按 highlight_id 拉整组。条目结构与帖子 media 同系，复用 extractIgNode（视频取最高档、
  // 首个视频的图作封面，口径与帖子一致）。
  const hlM = String(url).match(/instagram\.com\/stories\/highlights\/(\d+)/i);
  const stM = !hlM && String(url).match(/instagram\.com\/stories\/([^/?#]+)\/(\d+)/i);
  if (hlM || stM) {
    let data;
    if (hlM) data = await tikhub('/api/v1/instagram/v2/fetch_highlight_stories?highlight_id=' + encodeURIComponent(hlM[1]));
    else data = await tikhub('/api/v1/instagram/v2/fetch_user_stories?username=' + encodeURIComponent(stM[1]));
    const items = igStoryItems(data);
    let pick = items;
    if (stM) {
      const want = stM[2];
      const hit = items.find(it => { const idv = it ? (it.pk != null ? it.pk : it.id) : null; return idv != null && (String(idv) === want || String(idv).split('_')[0] === want); });
      if (!hit) throw new Error('这条快拍已过期或账号非公开');
      pick = [hit];
    }
    const out = [];
    const state = { coverUsed: false };
    for (const it of pick.slice(0, 20)) extractIgNode(it, out, state);
    if (!out.length) collectMedia(data, out);
    const seenS = new Set(); const mediaS = out.filter(x => x && x.url && !seenS.has(x.url) && seenS.add(x.url));
    if (!mediaS.length) throw new Error('备用通道没有返回媒体');
    const authorS = stM ? stM[1] : strFieldDeep(data, ['username']);
    return { media: mediaS, text: makeText({ author: authorS }, url) };
  }
  const data = await tikhub('/api/v1/instagram/v2/fetch_post_info?code_or_url=' + encodeURIComponent(url));
  // ytfix143: 先找轮播父节点,深搜首命中可能是轮播子条目,只剩一张图
  const node = deepFindWhere(data, o => o && typeof o === 'object' && ((Array.isArray(o.carousel_media) && o.carousel_media.length) || (o.edge_sidecar_to_children && Array.isArray(o.edge_sidecar_to_children.edges) && o.edge_sidecar_to_children.edges.length)))
    || deepFindWhere(data, o => o && typeof o === 'object' && (o.video_versions || (o.image_versions2 && o.image_versions2.candidates) || o.carousel_media || typeof o.display_url === 'string'));
  const out = [];
  if (node) extractIgNode(node, out);
  if (!out.length) collectMedia(data, out);
  const seen = new Set(); const media = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!media.length) throw new Error('备用通道没有返回媒体');
  // ytfix133: TikHub 节点带 DASH 清单且有音轨时走合流预备(渐进档可能无声,真机实证)
  try {
    const dp = igNodeDashPick(node);
    const deepA = (dp && dp.a) ? { url: dp.a, source: 'dash-manifest' } : igDeepAudioUrl(data);
    if (deepA && FFMPEG_BIN) {
      const vi = media.findIndex(m => m.type === 'video');
      if (vi >= 0) media[vi] = { ...media[vi], url: igProxyUrl((dp && dp.a) ? dp.v : media[vi].url, deepA.url, url) };
    }
  } catch {}
  const cap = node && node.caption && typeof node.caption === 'object' ? node.caption.text
    : (node && typeof node.caption_text === 'string' ? node.caption_text : '');
  const usr = node && ((node.user && typeof node.user === 'object' && node.user) || (node.owner && typeof node.owner === 'object' && node.owner));
  const text = makeText({ body: typeof cap === 'string' && cap ? cap : strFieldDeep(data, ['caption_text', 'caption']), author: (usr && (usr.username || usr.full_name)) || strFieldDeep(data, ['username']) }, url);
  return { media, text };
}

// ---- YouTube（备用）：web_v2 get_video_streams 取流信息；只认音画合成档（与付费通道兜底同一条红线）。
// 流地址可能是明文 url，也可能只有 signatureCipher——后者用 get_signed_stream_url 按 itag 换直链。
// 两样都拿不到就老实失败（不拿无声的 adaptive 高清轨冒充）。
function collectYtFormats(node, out, depth) {
  if (!node || (depth || 0) > 8 || out.length >= 80) return;
  if (Array.isArray(node)) { node.forEach(n => collectYtFormats(n, out, (depth || 0) + 1)); return; }
  if (typeof node === 'object') {
    const itag = Number(node.itag);
    const hasUrl = typeof node.url === 'string' && /^https?:\/\//i.test(node.url);
    const cipher = typeof node.signatureCipher === 'string' ? node.signatureCipher : (typeof node.cipher === 'string' ? node.cipher : '');
    const mt = String(node.mimeType || node.mime_type || '');
    if (Number.isFinite(itag) && itag > 0 && (hasUrl || cipher) && (/video/i.test(mt) || node.qualityLabel !== undefined || node.height !== undefined || node.quality !== undefined)) {
      let h = Number(node.height) || 0;
      if (!h) { const qm = String(node.qualityLabel || node.quality || '').match(/(\d{3,4})p/); if (qm) h = Number(qm[1]); }
      out.push({ itag, url: hasUrl ? node.url : '', cipher, height: h });
    }
    for (const v of Object.values(node)) collectYtFormats(v, out, (depth || 0) + 1);
  }
}
async function parseYouTubeViaTikHub(url, farmat) {
  // 社区帖子（/post/<id>）先分流：没有视频流可取，走帖子详情（图片 + 文案），不受 farmat 影响
  const pm = String(url).match(/youtube\.com\/post\/([\w-]+)/i);
  if (pm) return parseYouTubePost(url, pm[1]);
  if (String(farmat) === 'mp3') throw new Error('备用通道不支持音频提取');
  const vid = (String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{6,})/) || [])[1] || '';
  const q = vid ? 'video_id=' + encodeURIComponent(vid) : 'video_url=' + encodeURIComponent(url);
  let data = null, lastErr = null;
  try { data = await tikhub('/api/v1/youtube/web_v2/get_video_streams?' + q); } catch (e) { lastErr = e; }
  if (!data) { try { data = await tikhub('/api/v1/youtube/web_v2/get_video_streams_v2?' + q); } catch (e) { lastErr = e; } }
  if (!data) throw lastErr || new Error('备用通道没有返回媒体');
  const fmts = []; collectYtFormats(data, fmts);
  const muxed = fmts.filter(f => YT_MUXED_ITAGS.has(f.itag));
  if (!muxed.length) throw new Error('备用通道没有返回可下载的视频流');
  const capRaw = Number(farmat);
  const cap = [144, 240, 360, 480, 720, 1080, 1440, 2160].includes(capRaw) ? capRaw : 1080;
  const byHeight = [...muxed].sort((a, b) => b.height - a.height);
  const under = byHeight.filter(f => !f.height || f.height <= cap);
  const cands = under.length ? under : [...muxed].sort((a, b) => a.height - b.height);
  let streamUrl = '';
  for (const c of cands) { if (c.url) { streamUrl = c.url; break; } }
  if (!streamUrl && vid) {
    // 只有签名串：按高度从高到低逐个 itag 向签名接口换直链（最多试 3 个）
    for (const c of cands.slice(0, 3)) {
      try {
        const sd = await tikhub('/api/v1/youtube/web_v2/get_signed_stream_url?video_id=' + encodeURIComponent(vid) + '&itag=' + c.itag);
        const u = deepFindUrl(sd);
        if (u) { streamUrl = u; break; }
      } catch {}
    }
  }
  if (!streamUrl) throw new Error('备用通道没有返回可下载的视频流');
  const out = [{ url: streamUrl, type: 'video' }];
  // 封面与付费通道同规则：官方最高清封面优先（maxresdefault，占位小图按大小排除），再退 hqdefault
  if (vid) {
    { const cu = await ytBestCover(vid); if (cu) out.push({ url: cu, type: 'image', role: 'cover' }); }
  }
  const text = makeText({ title: strFieldDeep(data, ['title']), author: strFieldDeep(data, ['author', 'channel_name', 'ownerChannelName']) }, url);
  return { media: out, text };
}

// ---- Threads（主通道，ytfix35）：TikHub fetch_post_detail_v2（$0.002/次）返回 IG 同构
// 字段（video_versions / image_versions2 / carousel_media），复用 extractIgNode 选最高档。
// 旧路线只有 SaverAPI：时而 fbcdn 直链、时而第三方中转域名压画质（2026-12-11 实测
// 292×640 中转压缩），SaverAPI 退为兜底（包月零边际成本）。顶档规格未实测前购买页不标徽标。
async function parseThreadsViaTikHub(url) {
  const codeM = String(url).match(/threads\.(?:net|com)\/(?:@[^/]+\/)?(?:post|t)\/([A-Za-z0-9_-]+)/i);
  const q = codeM ? 'post_id=' + encodeURIComponent(codeM[1]) : 'url=' + encodeURIComponent(url);
  const data = await tikhub('/api/v1/threads/web/fetch_post_detail_v2?' + q);
  // ytfix143: 先找轮播父节点,深搜首命中可能是轮播子条目,只剩一张图
  const node = deepFindWhere(data, o => o && typeof o === 'object' && ((Array.isArray(o.carousel_media) && o.carousel_media.length) || (o.edge_sidecar_to_children && Array.isArray(o.edge_sidecar_to_children.edges) && o.edge_sidecar_to_children.edges.length)))
    || deepFindWhere(data, o => o && typeof o === 'object' && (o.video_versions || (o.image_versions2 && o.image_versions2.candidates) || o.carousel_media || typeof o.display_url === 'string'));
  const out = [];
  if (node) extractIgNode(node, out);
  if (!out.length) collectMedia(data, out);
  const seen = new Set(); const media = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!media.length) throw new Error('备用通道没有返回媒体');
  const cap = node && node.caption && typeof node.caption === 'object' ? node.caption.text
    : (node && typeof node.caption_text === 'string' ? node.caption_text : '');
  const usr = node && ((node.user && typeof node.user === 'object' && node.user) || (node.owner && typeof node.owner === 'object' && node.owner));
  const text = makeText({ body: typeof cap === 'string' && cap ? cap : strFieldDeep(data, ['caption_text', 'caption']), author: (usr && (usr.username || usr.full_name)) || strFieldDeep(data, ['username']) }, url);
  return { media, text };
}

async function parseViaTikHubBig3(url, farmat) {
  if (/(tiktok\.com)/i.test(url)) return parseTikTokViaTikHub(url);
  if (/instagram\.com/i.test(url)) return parseInstagramViaTikHub(url);
  if (/threads\.(net|com)/i.test(url)) return parseThreadsViaTikHub(url);
  if (/(youtube\.com|youtu\.be)/i.test(url)) return parseYouTubeViaTikHub(url, farmat);
  throw new Error('备用通道没有返回媒体');
}

// ---- Telegram（新增平台，2026-12-07 扩容）：公开频道帖子 t.me/<频道>/<帖ID>。
// TikHub telegram/web/fetch_post_detail（channel、post_id 均必填）；详情拿不到时用
// fetch_channel_posts 列表兜底找同一条。载荷形状无文档：先定位帖子节点，再按常见字段
// 收媒体，最后 collectMedia 兜底。档位上 t.me 不在国内清单里，自动归海外版/通用版。
function telegramPostNode(data, postId) {
  if (!data || typeof data !== 'object') return null;
  const hit = deepFindWhere(data, o => {
    if (!o || typeof o !== 'object') return false;
    const oid = o.message_id != null ? o.message_id : (o.post_id != null ? o.post_id : o.id);
    if (oid == null || String(oid) !== String(postId)) return false;
    return (typeof o.text === 'string' || typeof o.html === 'string' || typeof o.caption === 'string' || !!o.media || !!o.photo || !!o.video);
  });
  if (hit) return hit;
  for (const k of ['post', 'detail', 'message', 'result']) {
    const v = data[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  }
  return data;
}

function extractTelegram(data, postId, out) {
  const node = telegramPostNode(data, postId) || data;
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  if (node && typeof node === 'object') {
    // 明确字段优先：photo / video 可能是地址字符串、{url} 对象或数组
    const take = (v, type) => {
      if (!v) return;
      if (typeof v === 'string') { push(v, type); return; }
      if (Array.isArray(v)) { v.forEach(x => take(x, type)); return; }
      if (typeof v === 'object') {
        const u = v.url || v.src || v.file_url || v.download_url || (typeof v.file === 'string' ? v.file : (v.file && typeof v.file === 'object' ? (v.file.url || v.file.src || '') : ''));
        if (typeof u === 'string') push(u, type);
        const th = v.thumbnail || v.thumb || v.poster;
        const tu = typeof th === 'string' ? th : (th && typeof th === 'object' ? (th.url || th.src) : '');
        if (typeof tu === 'string' && tu && type === 'video') push(tu, 'image');
      }
    };
    take(node.photo, 'image');
    take(node.video, 'video');
    take(node.photos, 'image');
    take(node.videos, 'video');
    if (node.media && typeof node.media === 'object' && !Array.isArray(node.media)) { take(node.media.photo, 'image'); take(node.media.video, 'video'); take(node.media.photos, 'image'); take(node.media.videos, 'video'); }
    if (Array.isArray(node.media)) node.media.forEach(mo => {
      if (!mo || typeof mo !== 'object') return;
      take(mo.photo, 'image'); take(mo.video, 'video');
      if (typeof mo.url === 'string') push(mo.url, isVideoUrl(mo.url) ? 'video' : 'image');
    });
  }
  if (!out.length && node) collectMedia(node, out);
  if (!out.length) collectMedia(data, out);
  // 有视频时把海报/缩略图标记为封面(ytfix100:全部缩略图候选按尺寸评分取最大,不再首处/首图)
  if (out.some(x => x.type === 'video') && !out.some(x => x.role === 'cover')) {
    const cands = [];
    const seenO = new Set();
    const walkT = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8 || seenO.has(o)) return;
      seenO.add(o);
      for (const [k, v] of Object.entries(o)) {
        if (/^(thumbnail|thumb|poster|preview|cover)$/i.test(k)) cands.push(...coverCandsFrom(v));
        else if (/^(thumbnails|thumbs|sizes)$/i.test(k) && Array.isArray(v)) for (const t of v) cands.push(...coverCandsFrom(t));
        else walkT(v, depth + 1);
      }
    };
    if (node) walkT(node, 0);
    const pu = pickBestCover(cands.filter(c => !isVideoUrl(c.url)));
    if (pu) {
      const ex = out.find(x => x.url === pu);
      if (ex) { if (ex.type === 'image') ex.role = 'cover'; }
      else if (out.length < 20) out.push({ url: pu, type: 'image', role: 'cover' });
    }
  }
  return node;
}

// ---- Telegram 官方嵌入页兜底（2026-12-07 修复「视频帖只回缩略图」）：
// TikHub 的 telegram 详情/列表对视频帖不回视频文件地址（实测 t.me/telegram/453、456、459
// 三条视频帖经现通道都只剩一张 320×320 海报图，而 453 的视频本体是 1920×1920 的 mp4）。
// t.me 官方嵌入页 https://t.me/<频道>/<帖ID>?embed=1&mode=tme 的 HTML 里有现成直链：
// 视频在 <video class="tgme_widget_message_video" src="https://cdn*.telesco.pe/file/….mp4?token=…">，
// 海报在 tgme_widget_message_video_thumb 的 background-image，照片在
// tgme_widget_message_photo_wrap 的 background-image，正文在 tgme_widget_message_text。
// 本函数只解析嵌入页：照片（组图全收）→ 视频 → 海报（有视频时标 cover，与 B站/西瓜附带封面一致）。
function extractTelegramEmbed(html, out) {
  const meta = { body: '', author: '' };
  if (typeof html !== 'string' || !html) return meta;
  const unesc = s => String(s || '').replace(/&amp;/g, '&');
  const push = (u, type, role) => {
    u = unesc(u);
    if (!/^https?:\/\//i.test(u) || out.find(x => x.url === u) || out.length >= 20) return;
    const it = { url: u, type };
    if (role) it.role = role;
    out.push(it);
  };
  for (const m of html.matchAll(/tgme_widget_message_photo_wrap[^>]*?background-image:url\('([^']+)'\)/gi)) push(m[1], 'image');
  let hasVideo = false;
  for (const m of html.matchAll(/<video[^>]+src="([^"]+)"/gi)) { push(m[1], 'video'); hasVideo = true; }
  if (hasVideo) {
    const th = html.match(/tgme_widget_message_video_thumb[^>]*?background-image:url\('([^']+)'\)/i);
    if (th) push(th[1], 'image', 'cover');
  }
  const tm = html.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/i);
  if (tm) meta.body = tm[1];
  const am = html.match(/tgme_widget_message_owner_name[^>]*>(?:<[^>]+>)*([^<]+)</i);
  if (am) meta.author = am[1].trim();
  return meta;
}

async function parseTelegram(url) {
  const m = String(url).match(/(?:t\.me|telegram\.me)\/(?:s\/)?([^/?#\s]+)\/(\d+)/i);
  if (!m) throw new Error('Telegram 链接里没找到帖子（需要 t.me/频道名/帖子ID 形式的公开帖链接）');
  const channel = m[1], postId = m[2];
  if (/^\+/.test(channel) || /^joinchat$/i.test(channel)) throw new Error('Telegram 邀请链接不是公开帖子，暂不支持');
  let data = null, firstErr = null, node = null;
  const out = [];
  try {
    data = await tikhub('/api/v1/telegram/web/fetch_post_detail?channel=' + encodeURIComponent(channel) + '&post_id=' + encodeURIComponent(postId));
    node = extractTelegram(data, postId, out);
  } catch (e) { firstErr = e; }
  if (!out.length) {
    // 详情接口拿不到媒体时，翻频道最新帖子列表找同一条（同接口系列的现成兜底）
    try {
      const list = await tikhub('/api/v1/telegram/web/fetch_channel_posts?channel=' + encodeURIComponent(channel) + '&limit=30');
      const hit = deepFindWhere(list, o => {
        if (!o || typeof o !== 'object') return false;
        const oid = o.message_id != null ? o.message_id : (o.post_id != null ? o.post_id : o.id);
        return oid != null && String(oid) === String(postId) && (o.text !== undefined || o.media !== undefined || o.photo !== undefined || o.video !== undefined);
      });
      if (hit) { node = extractTelegram({ post: hit }, postId, out); if (!data) data = list; }
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  // 嵌入页兜底：通道结果里没有视频时（视频帖经 TikHub 只回海报图，详情/列表都拿不到
  // 视频地址），抓官方嵌入页补视频。嵌入页解析出视频就以它的媒体为准（通道回的那张
  // 图只是视频海报，避免与嵌入页封面重复收）；照片帖嵌入页没有 <video>，通道结果
  // 原样保留不受影响；通道全空时嵌入页的照片/正文也能独立成帖。
  // 嵌入页有两种形态：?embed=1&mode=tme 与 ?embed=1。本地实测第一种即有视频直链；
  // 但线上（Render 出口）第一种疑似被 t.me 区别对待（状态非 200 或回的 HTML 里没有
  // <video>），故第一种没拿到视频时再试第二种。语义与单形态版一致：解析出视频就以
  // 嵌入页媒体为准；通道全空时嵌入页照片/正文可独立成帖；照片帖不被越权覆盖。
  let embedBody = '', embedAuthor = '';
  if (!out.some(x => x.type === 'video')) {
    for (const form of ['?embed=1&mode=tme', '?embed=1']) {
      try {
        const er = await fetch('https://t.me/' + encodeURIComponent(channel) + '/' + encodeURIComponent(postId) + form, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15' },
          redirect: 'follow',
        });
        if (!er.ok) continue;
        const em = [];
        const meta = extractTelegramEmbed(await er.text(), em);
        if (meta.body && !embedBody) embedBody = meta.body;
        if (meta.author && !embedAuthor) embedAuthor = meta.author;
        if (em.some(x => x.type === 'video')) {
          const oldCover = out.find(x => x.role === 'cover');
          out.length = 0; for (const it of em) out.push(it);
          const newCover = out.find(x => x.role === 'cover');
          if (oldCover && (!newCover || coverEstArea(oldCover.url) > coverEstArea(newCover.url))) {
            if (newCover) delete newCover.role;
            if (!out.find(x => x.url === oldCover.url)) out.push(oldCover);
            else { const ex = out.find(x => x.url === oldCover.url); if (ex) ex.role = 'cover'; }
          }
          break;
        }
        if (!out.length && em.length) { for (const it of em) out.push(it); }
      } catch (e) { if (!firstErr) firstErr = e; }
    }
  }
  if (!out.length) throw firstErr || new Error('Telegram 解析没有返回媒体');
  const n = node || {};
  const rawBody = (typeof n.text === 'string' && n.text) || (typeof n.caption === 'string' && n.caption) || (typeof n.message === 'string' && n.message) || (typeof n.html === 'string' ? n.html : '') || embedBody;
  const chanObj = deepFind(data, 'channel');
  const author = (chanObj && typeof chanObj === 'object' ? (chanObj.title || chanObj.name || chanObj.username || '') : '')
    || (typeof n.author === 'string' ? n.author : '') || embedAuthor || channel;
  return { media: out, text: makeText({ body: rawBody, bodyIsHtml: /<[a-z][^>]*>/i.test(rawBody), author }, url) };
}

// ---- B站动态（2026-12-07 扩容）：bilibili.com/opus/<id>、t.bilibili.com/<id>。
// TikHub bilibili/web/fetch_dynamic_detail（dynamic_id 必填），v2 兜底。载荷是 B站官方
// 动态结构：图片在 major.opus.pics / major.draw.items，正文在 module_dynamic.desc /
// opus.summary，作者在 module_author。视频动态（major.archive）只取封面+文案，不顺 bvid
// 再抓视频（买家贴视频链接走视频解析即可）。
function extractBilibiliDynamic(data, out) {
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  const opus = deepFindWhere(data, o => o && typeof o === 'object' && Array.isArray(o.pics));
  if (opus) for (const p of opus.pics) { const u = p && (p.url || p.src); if (typeof u === 'string') push(String(u).replace(/^http:/i, 'https:').split('@')[0], 'image'); }
  const draw = deepFindWhere(data, o => o && typeof o === 'object' && Array.isArray(o.items) && o.items.length > 0 && o.items[0] && typeof o.items[0] === 'object' && typeof o.items[0].src === 'string');
  if (draw) for (const it of draw.items) { if (it && typeof it.src === 'string') push(String(it.src).replace(/^http:/i, 'https:').split('@')[0], 'image'); }
  const arch = deepFindWhere(data, o => o && typeof o === 'object' && typeof o.cover === 'string' && (typeof o.bvid === 'string' || typeof o.aid === 'number'));
  if (arch) {
    arch.cover = String(arch.cover).replace(/^http:/i, 'https:').split('@')[0];
    const ex = out.find(x => x.url === arch.cover);
    if (ex) { if (!ex.role) ex.role = 'cover'; }
    else if (out.length < 20) out.push({ url: arch.cover, type: 'image', role: 'cover' });
  }
  if (!out.length) {
    // 结构与预期不同：整包扫，但排除头像/挂件类图片（动态载荷里的作者头像不是正文图）
    const tmp = []; collectMedia(data, tmp);
    for (const it of tmp) { if (it.type === 'image' && /(face|avatar|noface|pendant)/i.test(it.url)) continue; push(it.url, it.type); }
  }
}

async function parseBilibiliDynamic(url) {
  let target = url;
  const idOf = s => { const mm = String(s).match(/opus\/(\d{10,})/) || String(s).match(/t\.bilibili\.com\/(\d{10,})/); return mm ? mm[1] : ''; };
  let id = idOf(target);
  if (!id) {
    try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); target = r.url || url; } catch {}
    id = idOf(target);
  }
  if (!id) throw new Error('B站动态链接里没找到动态ID');
  let data = null, firstErr = null;
  try { data = await tikhub('/api/v1/bilibili/web/fetch_dynamic_detail?dynamic_id=' + encodeURIComponent(id)); } catch (e) { firstErr = e; }
  if (!data) { try { data = await tikhub('/api/v1/bilibili/web/fetch_dynamic_detail_v2?dynamic_id=' + encodeURIComponent(id)); } catch (e) { if (!firstErr) firstErr = e; } }
  if (!data) throw firstErr || new Error('B站动态解析没有返回数据');
  const out = [];
  extractBilibiliDynamic(data, out);
  if (!out.length) throw new Error('B站动态解析没有返回媒体');
  const authorObj = deepFind(data, 'module_author');
  const author = authorObj && typeof authorObj === 'object' ? (authorObj.name || '') : '';
  const descObj = deepFind(data, 'desc');
  let body = '';
  if (typeof descObj === 'string') body = descObj;
  else if (descObj && typeof descObj === 'object' && typeof descObj.text === 'string') body = descObj.text;
  const opusNode = deepFindWhere(data, o => o && typeof o === 'object' && (typeof o.title === 'string' || (o.summary && typeof o.summary === 'object' && typeof o.summary.text === 'string')));
  let title = '';
  if (opusNode) {
    if (typeof opusNode.title === 'string') title = opusNode.title;
    if (!body && opusNode.summary && typeof opusNode.summary.text === 'string') body = opusNode.summary.text;
  }
  if (!body) body = strFieldDeep(data, ['text']);
  return { media: out, text: makeText({ title, body, author }, url) };
}

// ---- YouTube 社区帖子（2026-12-07 扩容）：youtube.com/post/<id>。
// TikHub youtube/web_v2/get_post_detail（post_id 必填）。帖子图是 Innertube 风格的
// thumbnails 档位组（同一张图多尺寸）：每组取最大一张，去尺寸后缀去重；作者头像组跳过。
function extractYouTubePost(data, out) {
  const seenKey = new Set();
  // 2026-12-07 实测结构（web_v2）：帖子图在 post.attachment.images —— 同一张图的多档尺寸组
  // （地址尾部带 =s<尺寸> 后缀），不是 thumbnails 数组，旧版的 thumbnails 遍历和 collectMedia
  // 都够不着它（attachment 不在 collectMedia 的递归白名单里），整条帖子会误报"没有返回媒体"。
  // 按去后缀 key 分组、每组取最大一张；作者头像在 post.author_thumbnails，不在 attachment 里，不会误收。
  const att = deepFind(data, 'attachment');
  if (att && Array.isArray(att.images)) {
    const groups = new Map();
    for (const im of att.images) {
      if (!im || typeof im.url !== 'string' || !/^https?:\/\//i.test(im.url)) continue;
      const key = im.url.replace(/=s\d+.*$/, '').replace(/\?.*$/, '');
      const score = (Number(im.width) || 0) * (Number(im.height) || 0);
      if (!groups.has(key) || score > groups.get(key).score) groups.set(key, { url: im.url, score });
    }
    for (const [key, g] of groups) {
      if (out.length < 20 && !seenKey.has(key)) { seenKey.add(key); out.push({ url: g.url, type: 'image' }); }
    }
  }
  const walk = (node, depth, keyName) => {
    if (!node || (depth || 0) > 10 || out.length >= 20) return;
    if (Array.isArray(node)) { node.forEach(n => walk(n, (depth || 0) + 1, keyName)); return; }
    if (typeof node === 'object') {
      if (keyName && /(author|channel).*thumbnail|avatar/i.test(keyName)) return;
      if (Array.isArray(node.thumbnails)) {
        const cands = node.thumbnails.filter(t => t && typeof t.url === 'string' && /^https?:\/\//i.test(t.url));
        if (cands.length) {
          cands.sort((a, b) => ((Number(b.width) || 0) * (Number(b.height) || 0)) - ((Number(a.width) || 0) * (Number(a.height) || 0)));
          const best = cands[0].url;
          const key = best.replace(/=s\d+.*$/, '').replace(/\?.*$/, '');
          if (!seenKey.has(key) && out.length < 20) { seenKey.add(key); out.push({ url: best, type: 'image' }); }
        }
      }
      for (const [k, v] of Object.entries(node)) walk(v, (depth || 0) + 1, k);
    }
  };
  walk(data, 0, '');
  if (!out.length) collectMedia(data, out);
}

async function parseYouTubePost(url, postId) {
  const data = await tikhub('/api/v1/youtube/web_v2/get_post_detail?post_id=' + encodeURIComponent(postId));
  const out = [];
  extractYouTubePost(data, out);
  if (!out.length) throw new Error('备用通道没有返回媒体');
  // 正文：contentText 可能是字符串，也可能是 {runs:[{text}]} 结构
  let body = '';
  const runsText = o => (o && typeof o === 'object' && Array.isArray(o.runs)) ? o.runs.map(r => (r && typeof r.text === 'string') ? r.text : '').join('') : '';
  const ct = deepFind(data, 'contentText');
  if (typeof ct === 'string') body = ct; else body = runsText(ct);
  if (!body) { const c2 = deepFind(data, 'content'); if (typeof c2 === 'string') body = c2; else body = runsText(c2); }
  // 实测结构里正文叫 content_text（蛇形），旧版只找 contentText/content 永远落空
  if (!body) { const c3 = deepFind(data, 'content_text'); if (typeof c3 === 'string') body = c3; else body = runsText(c3); }
  if (!body) body = strFieldDeep(data, ['contentText', 'post_text']);
  // 作者：实测结构在 post.author_name（旧版找的 author/channel_name 在这条接口里不存在，作者恒空）；
  // 先直取 post.author_name，再深查同名字段，最后回落旧候选。
  const postObj = (data && data.post && typeof data.post === 'object') ? data.post : null;
  const author = (postObj && typeof postObj.author_name === 'string' && postObj.author_name.trim()) ? postObj.author_name
    : strFieldDeep(data, ['author_name']) || strFieldDeep(data, ['author', 'channel_name', 'channelName']);
  return { media: out, text: makeText({ body, author }, url) };
}

async function parseViaTikHub(url) {
  let out = [];
  let text = null;
  let noCache = false; // ytfix42: 子解析器完整性标记透传（旧版在此丢弃，残缺照常缓存）
  const takeSub = (r) => { out = r.media; text = r.text; if (r && r.noCache) noCache = true; };
  if (/(douyin\.com|iesdouyin\.com)/i.test(url)) {
    const data = await tikhub('/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
    out = extractDouyin(data);
    if (!out.length) collectMedia(data, out);
    out = await upgradeDouyinCover(out, url);
    text = douyinText(data, url);
  } else if (/(xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com)/i.test(url)) {
    takeSub(await parseXiaohongshu(url));
  } else if (/(kuaishou\.com|gifshow\.com)/i.test(url)) {
    // 2026-12-06 修：app 版 fetch_one_video_by_url 的必填参数是 share_text 不是 url——旧代码传 url，
    // TikHub 直接回 HTTP 422，快手从来没通过（此前未拿真链接验过）。改走 web 版（参数就叫 url），
    // 取不到媒体再回落 app 版（share_text 传链接本身）。
    let ksData = null; // 载荷局部变量改名，避免遮蔽全局 data 存储（阶梯补取失败要写 parseFailures）
    let ksAppFetched = false;
    try { ksData = await tikhub('/api/v1/kuaishou/web/fetch_one_video_by_url?url=' + encodeURIComponent(url)); } catch {}
    out = ksData ? extractKuaishou(ksData) : [];
    if (!out.length && ksData) collectMedia(ksData, out);
    if (!out.length) {
      let data2 = null;
      ksAppFetched = true;
      try { data2 = await tikhub('/api/v1/kuaishou/app/fetch_one_video_by_url?share_text=' + encodeURIComponent(url)); } catch {}
      if (data2) {
        const out2 = extractKuaishou(data2);
        if (!out2.length) collectMedia(data2, out2);
        if (out2.length) { out = out2; ksData = data2; }
      }
    }
    // 阶梯补取（ytfix29 Jn 批准 +1 次付费调用；ytfix30 改门控）：阶梯其实在 web 载荷
    // photo.manifest 里，web 已出 >720 档时不再花钱问 app；只有 web 阶梯缺失、或最高档
    // 短边 ≤720（web manifest 被截断的帖子）才补取 app。app 主档短边更高才替换（不再要求
    // 必须带 variants，单文件更高档也换）；app 没更高档则结果不变。已问过 app 不重复花钱；
    // 解析缓存命中不进这里。账本由 tikhub() 统一记录（ledgerNote，调用前记账，失败也记）。
    // 补取失败不静默吞：记 console + 后台失败流（source ks-ladder，买家无感、文案不变）。
    const ksShortSide = it => {
      if (!it) return 0;
      const w = Number(it.width) || 0, h = Number(it.height) || 0;
      if (w && h) return Math.min(w, h);
      const v0 = Array.isArray(it.variants) && it.variants[0];
      if (v0) {
        const vw = Number(v0.width) || 0, vh = Number(v0.height) || 0;
        if (vw && vh) return Math.min(vw, vh);
        const mm = String(v0.label || '').match(/(\d{3,4})P/);
        if (mm) return parseInt(mm[1], 10);
      }
      return 0;
    };
    const ksVid = out.find(x => x.type === 'video');
    const ksWebShort = ksShortSide(ksVid);
    if (ksVid && !ksAppFetched && !(ksWebShort > 720)) {
      ksAppFetched = true;
      try {
        const data2 = await tikhub('/api/v1/kuaishou/app/fetch_one_video_by_url?share_text=' + encodeURIComponent(url));
        const out2 = data2 ? extractKuaishou(data2) : [];
        const appVid = out2.find(x => x.type === 'video');
        const appShort = ksShortSide(appVid);
        const replace = !!appVid && (appShort > 0
          ? (ksWebShort > 0 ? appShort > ksWebShort : (appShort > 720 || !!appVid.variants))
          : (!!appVid.variants && !ksVid.variants));
        if (replace) {
          out[out.indexOf(ksVid)] = appVid;
          const appCov = out2.find(x => x.type === 'image' && x.role === 'cover');
          if (appCov && !out.find(x => x.url === appCov.url)) {
            const oldCov = out.findIndex(x => x.type === 'image' && x.role === 'cover');
            if (oldCov >= 0) out[oldCov] = appCov; else out.push(appCov);
          }
        }
      } catch (e) {
        console.log('[kuaishou] ladder app fetch failed, keep web result: ' + String((e && e.message) || e).slice(0, 160));
        try {
          normalizeData();
          data.parseFailures.push({ at: new Date().toISOString(), platform: 'kuaishou', url: String(url).slice(0, 500), error: '快手阶梯补取失败（已回落 web 结果）：' + String((e && e.message) || e).slice(0, 140), card: '', source: 'ks-ladder', step: '阶梯补取' });
          if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
          saveData(data);
        } catch {}
      }
    }
    // 图集补全（2026-12-06 晚）：web 通道对图文帖常只给一张图，完整图集在 app 通道的
    // photos[] 里；旧逻辑"拿到一张就不问 app"，导致图集只存一张。结果里没有视频时
    // 再问一次 app：它的图片更多就以它为准（同图不同 CDN 域名，按文件名去重保序）。
    if (!out.find(x => x.type === 'video')) {
      try {
        const data2 = await tikhub('/api/v1/kuaishou/app/fetch_one_video_by_url?share_text=' + encodeURIComponent(url));
        if (data2) {
          let out2 = extractKuaishou(data2);
          if (!out2.length) collectMedia(data2, out2);
          // 去重键去掉扩展名：同一张图在 web 通道是 .webp、app 通道是 .kvif，只按文件名比会把首图存两遍
          const fname = u => { const s = String(u || '').split('?')[0]; return s.slice(s.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, ''); };
          const appImgs = out2.filter(x => x.type === 'image');
          if (appImgs.length > out.filter(x => x.type === 'image').length) {
            const seen = new Set();
            const merged = [];
            for (const it of appImgs) { const k = fname(it.url); if (!seen.has(k)) { seen.add(k); merged.push(it); } }
            const covers = out.filter(x => x.type === 'image' && x.role === 'cover' && !seen.has(fname(x.url)));
            out = [...covers, ...merged, ...out.filter(x => x.type !== 'image')];
          } else {
            for (const it of out2) {
              if (!out.find(x => fname(x.url) === fname(it.url))) out.push(it);
            }
          }
        }
      } catch {}
    }
    text = makeText({ body: strField(ksData, ['caption', 'description', 'desc']), author: strField(ksData, ['userName', 'user_name', 'nickname', 'author_name']) }, url);
  } else if (/(bilibili\.com|b23\.tv)/i.test(url)) {
    // 动态（opus / t.bilibili.com 数字帖）走动态提取，其余仍是视频解析（b23 短链在各自函数里跟随跳转后判定）
    if (/opus\/\d{10,}|t\.bilibili\.com\/\d{10,}/i.test(url)) {
      takeSub(await parseBilibiliDynamic(url));
    } else if (/b23\.tv/i.test(url)) {
      let tgt = url;
      try { const rr = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); tgt = rr.url || url; } catch {}
      if (/opus\/\d{10,}|t\.bilibili\.com\/\d{10,}/i.test(tgt)) {
        takeSub(await parseBilibiliDynamic(url));
      } else {
        takeSub(await parseBilibili(url));
      }
    } else {
      takeSub(await parseBilibili(url));
    }
  } else if (/(weibo\.com|weibo\.cn)/i.test(url)) {
    takeSub(await parseWeibo(url));
  } else if (/(ixigua\.com)/i.test(url)) {
    takeSub(await parseXigua(url));
  } else if (/(toutiao\.com)/i.test(url)) {
    takeSub(await parseToutiao(url));
  } else if (/(pipixia\.com|pipix\.com)/i.test(url)) {
    takeSub(await parsePipixia(url));
  } else if (/(zhihu\.com)/i.test(url)) {
    takeSub(await parseZhihu(url));
  } else if (/(mp\.weixin\.qq\.com)/i.test(url)) {
    takeSub(await parseWechatMp(url));
  } else if (/(reddit\.com|redd\.it)/i.test(url)) {
    takeSub(await parseReddit(url));
  } else if (/(?:^|[\/.])t\.me(?:\/|$)|telegram\.me/i.test(url)) {
    takeSub(await parseTelegram(url));
  } else if (/(lemon8)/i.test(url)) {
    takeSub(await parseLemon8(url));
  }
  const seen = new Set();
  out = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!out.length || isCoverOnly(out)) throw new Error('解析通道没有返回媒体');
  return { media: out, text, ...(noCache ? { noCache: true } : {}) };
}

// ===== 链接质检：上游偶尔返回签名失效的坏链接，手机下载到的是 "Bad URL hash" 之类的错误文本。
// 服务器先逐个验：探测拿到 2xx 且内容确实是文本/JSON 的，确定是坏链接（通道把错误页当媒体返回），剔除；
// 其余情况一律保留，避免误杀好链接。
// 2026-12-06 修：旧版不看状态码只看 content-type——B站 bilivideo、YouTube googlevideo 这类 CDN
// 拒绝裸探测时回的是 403 错误页（text/html），真视频被当成坏链误杀（实测 B站/YouTube 只剩封面）。
// 新政策：只有 2xx + 文本/JSON 才剔除；非 2xx、超时、网络错误一律保留。
// 另外给认来源的 CDN 补上 Referer，让探测尽量拿到真实结果（B站系、YouTube 系）。
function probeReferer(u) {
  if (/(bilivideo\.com|hdslb\.com)/i.test(u)) return 'https://www.bilibili.com/';
  if (/googlevideo\.com/i.test(u)) return 'https://www.youtube.com/';
  if (/(^|\.)sinaimg\.cn/i.test(u)) return 'https://weibo.com/';
  return '';
}

async function verifyMedia(media) {
  const check = async (m) => {
    // 本站合流代理链接不能探测：一探就会白白启动一次 ffmpeg 合流，直接放行
    if (m && typeof m.url === 'string' && (m.url.includes('/api/bili-proxy?') || m.url.includes('/api/ig-proxy?') || m.url.includes('/api/ig-proxy/') || m.url.includes('/api/ig-file?') || m.url.includes('/api/img-proxy?'))) return true;
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 4000); // ytfix40: 探测超时 8s→4s，配合总时限
      let r;
      const headers = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Range': 'bytes=0-0' };
      const ref = probeReferer(m.url);
      if (ref) headers.Referer = ref;
      try {
        r = await fetch(m.url, {
          redirect: 'follow',
          signal: ctl.signal,
          headers,
        });
      } finally { clearTimeout(to); }
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      try { if (r.body) await r.body.cancel(); } catch {}
      if (/^(image|video|audio)\//.test(ct)) return true;
      if (r.status >= 200 && r.status < 300 && (/^text\//.test(ct) || ct.includes('json'))) return false;
      return true;
    } catch { return true; }
  };
  // ytfix40: 长文 46+ 图逐个探测会拖爆解析总时限——最多探 12 条（视频优先、其余按序），
  // 未探条目直接放行（质检本就是防坏链的抽查，不是逐条验收）
  const probeIdx = new Set();
  media.forEach((m, i) => { if (m && m.type === 'video' && probeIdx.size < 12) probeIdx.add(i); });
  for (let i = 0; i < media.length && probeIdx.size < 12; i++) probeIdx.add(i);
  const flags = await Promise.all(media.map((m, i) => probeIdx.has(i) ? check(m) : true));
  const kept = media.filter((_, i) => flags[i]);
  if (kept.length !== media.length) console.log('[parse] verify dropped ' + (media.length - kept.length) + '/' + media.length);
  return kept;
}

// ===== Vimeo 免费直链（ytfix28）：播放器页内嵌的 window.playerConfig 自带 progressive
// 直链数组（2026-12-10 真链核查：1080p h264+AAC 真文件）。注意裸 /video/<id>/config
// 端点从数据中心 IP 返回错误页，只能用播放器页里内嵌的这一份。没有 progressive 的
// 视频（纯 DASH/HLS）返回 null，调用方落回既有链（付费通道 → OG），行为与旧版一致。
const VIMEO_PLAYER_BASE = process.env.VIMEO_PLAYER_BASE || 'https://player.vimeo.com';
function extractPlayerConfig(html) {
  const i = html.indexOf('window.playerConfig');
  if (i < 0) return null;
  const s = html.indexOf('{', i);
  if (s < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = s; j < html.length; j++) {
    const c = html[j];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) { try { return JSON.parse(html.slice(s, j + 1)); } catch { return null; } } }
  }
  return null;
}
async function parseVimeoPlayer(url) {
  const m = String(url).match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  if (!m) return null;
  const id = m[1];
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
  let html = '';
  try {
    const r = await fetch(VIMEO_PLAYER_BASE + '/video/' + id, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Referer': 'https://vimeo.com/' + id }, signal: ctl.signal });
    if (!r.ok) return null;
    html = await r.text();
  } finally { clearTimeout(to); }
  const cfg = extractPlayerConfig(html);
  const files = cfg && cfg.request && cfg.request.files;
  const prog = files && Array.isArray(files.progressive) ? files.progressive.filter(p => p && typeof p.url === 'string' && /^https?:\/\//i.test(p.url)) : [];
  if (!prog.length) return null;
  prog.sort((a, b) => ((Number(b.width) || 0) * (Number(b.height) || 0)) - ((Number(a.width) || 0) * (Number(a.height) || 0)));
  const out = [{ url: prog[0].url, type: 'video' }];
  const vid = (cfg && cfg.video) || {};
  const vimeoCands = [...coverCandsFrom(vid.thumbnail_url)];
  if (vid.thumbs && typeof vid.thumbs === 'object') for (const [k, v] of Object.entries(vid.thumbs)) if (typeof v === 'string') vimeoCands.push({ url: v, width: Number(k) || 0, height: Math.round((Number(k) || 0) * 9 / 16) });
  if (vid.pictures && Array.isArray(vid.pictures.sizes)) for (const sz of vid.pictures.sizes) if (sz && typeof sz.link === 'string') vimeoCands.push({ url: sz.link, width: Number(sz.width) || 0, height: Number(sz.height) || 0 });
  const cover = pickBestCover(vimeoCands) || '';
  if (cover && /^https?:\/\//i.test(cover) && cover !== prog[0].url) out.push({ url: cover, type: 'image', role: 'cover' });
  return { media: out, text: makeText({ title: typeof vid.title === 'string' ? vid.title : '', author: (vid.owner && typeof vid.owner === 'object' && typeof vid.owner.name === 'string') ? vid.owner.name : '' }, url) };
}

// ===== Twitch 剪辑免费直链（ytfix28）：公开 GQL（网页端公开 Client-Id）拿剪辑的
// videoQualities + playbackAccessToken，最高档 sourceURL 拼上 ?sig=&token= 才是可下
// 地址（不带签名实测被拒；2026-12-10 真链核查：1080p h264+AAC 真文件）。
// 只处理剪辑链接（clips.twitch.tv/<slug>、twitch.tv/<频道>/clip/<slug>）；
// VOD 链接只有 HLS，不在此列，返回 null 落回既有链。
const TWITCH_GQL_URL = process.env.TWITCH_GQL_URL || 'https://gql.twitch.tv/gql';
async function parseTwitchClip(url) {
  const m = String(url).match(/clips\.twitch\.tv\/([A-Za-z0-9_-]+)/i) || String(url).match(/twitch\.tv\/[^/?#]+\/clip\/([A-Za-z0-9_-]+)/i);
  if (!m) return null;
  const slug = m[1];
  const query = 'query { clip(slug: "' + slug + '") { title durationSeconds thumbnailURL(width: 1920, height: 1080) videoQualities { quality sourceURL frameRate } playbackAccessToken(params: {platform: "web", playerBackend: "mediaplayer", playerType: "site"}) { signature value } } }';
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
  let d = null;
  try {
    const r = await fetch(TWITCH_GQL_URL, { method: 'POST', headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' }, body: JSON.stringify({ query }), signal: ctl.signal });
    if (!r.ok) return null;
    d = await r.json().catch(() => null);
  } finally { clearTimeout(to); }
  const clip = d && d.data && d.data.clip;
  if (!clip || !Array.isArray(clip.videoQualities) || !clip.videoQualities.length) return null;
  const qs = [...clip.videoQualities].sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0));
  const top = qs[0];
  if (!top || typeof top.sourceURL !== 'string' || !/^https?:\/\//i.test(top.sourceURL)) return null;
  const tok = clip.playbackAccessToken;
  // ytfix42 token 门：无签名 sourceURL 是必死链，旧版照样判成功；缺 token 返回 null 落回既有链
  if (!tok || !tok.signature || !tok.value) return null;
  let vu = top.sourceURL + (top.sourceURL.includes('?') ? '&' : '?') + 'sig=' + encodeURIComponent(tok.signature) + '&token=' + encodeURIComponent(tok.value);
  const out = [{ url: vu, type: 'video' }];
  if (typeof clip.thumbnailURL === 'string' && /^https?:\/\//i.test(clip.thumbnailURL)) out.push({ url: clip.thumbnailURL, type: 'image', role: 'cover' });
  return { media: out, text: makeText({ title: typeof clip.title === 'string' ? clip.title : '' }, url) };
}

async function parseMediaCore(url, farmat) {
  // 买家常常整段粘贴分享文案（链接不在开头）：先提取第一个 http(s) 链接，并去掉尾随的中英文标点
  const m = String(url || '').match(/https?:\/\/[^\s]+/);
  if (m) url = m[0].replace(/[。，！？、；：""''（）【】《》.,!?;:'")\]]+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new Error('链接格式不对');
  // 不提供小红书解析（2026-11-30 用户决定）：其接口单价是其他国内平台的约 15 倍，
  // 在走任何付费通道之前直接拒绝，避免买家误贴被扣费；TikHub 的小红书解析代码保留但不会被走到
  if (/xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com/i.test(url)) throw new Error('暂不支持小红书链接');
  // 直链媒体
  if (/\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(url)) {
    const isVideo = /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
    console.log('[parse] via=direct', url.slice(0, 100));
    return { media: [{ url, type: isVideo ? 'video' : 'image' }], text: null };
  }
  // 海外平台：付费解析通道（SaverAPI）与三巨头通道（TikHub）的尝试顺序按平台定，都失败再回落 OG。
  // IG 例外（Jn 定，2026-12-07）：TikHub 优先拿最高画质——实测 SaverAPI 给 IG 的是 720×1280，
  // TikHub 的 video_versions 能到 1080×1920；SaverAPI 退为 IG 的兜底。YouTube/TikTok 维持
  // Saver 优先（包月划算）、TikHub 兜底，顺序不变。
  const igPrimary = /instagram\.com/i.test(url);
  // Threads 同理（ytfix35）：TikHub 主通道选最高档，SaverAPI 中转压画质退为兜底。
  const threadsPrimary = /threads\.(net|com)/i.test(url);
  let saverMsg = '';
  let big3Msg = '';
  const trySaver = async () => {
    const r = await parseViaSaver(url, farmat);
    let m = r.media;
    if (!/youtube\.com|youtu\.be/i.test(url)) { m = await verifyMedia(m); if (!m.length) throw new Error('付费通道返回的链接已失效'); }
    if (isCoverOnly(m)) throw new Error('付费通道只返回封面');
    console.log('[parse] via=saver ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
    return { media: m, text: r.text, ...(r.noCache ? { noCache: true } : {}) };
  };
  const tryBig3 = async () => {
    const r = await parseViaTikHubBig3(url, farmat);
    let m = r.media;
    if (!/(youtube\.com|youtu\.be)/i.test(url)) { m = await verifyMedia(m); if (!m.length) throw new Error('备用通道返回的链接已失效'); }
    if (isCoverOnly(m)) throw new Error('备用通道只返回封面');
    console.log('[parse] via=tikhub-big3 ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
    return { media: m, text: r.text, ...(r.noCache ? { noCache: true } : {}) };
  };
  // YouTube 高画质（2026-12-07 新增）：买家选 1080/2160 时先试分离流 + 本站合流代理
  // （1080 AVC / 2160 AV1，都是带声单文件），顺序 TikHub 自适应流 → Innertube——
  // Innertube 本地通但从 Render 出口不接管，故 TikHub 排前；任何失败直接落回下面的
  // 既有链（Saver 专用端点 → all-in-one → TikHub 合成档），行为与旧版一致。
  // mp3 与 720 以下不走这条路。
  if (/(youtube\.com|youtu\.be)/i.test(url)) {
    const fNorm = ['144', '240', '360', '480', '720', '1080', '1440', '2160', 'mp3'].includes(String(farmat)) ? String(farmat) : '1080';
    if (fNorm === '1080' || fNorm === '2160') {
      try {
        const r = await parseYouTubeViaTikHubAdaptive(url, fNorm);
        if (r) { console.log('[parse] via=yt-tikhub ok n=' + r.media.length, r.media.map(x => x.type).join(',')); return r; }
      } catch (e) { console.log('[parse] via=yt-tikhub FAIL', e.message || ''); }
      try {
        const r = await parseYouTubeViaInnertube(url, fNorm);
        if (r) { console.log('[parse] via=innertube ok n=' + r.media.length, r.media.map(x => x.type).join(',')); return r; }
      } catch (e) { console.log('[parse] via=innertube FAIL', e.message || ''); }
    }
  }
  // Vimeo / Twitch 剪辑免费直链（ytfix28）：优先于付费通道尝试；拿不到（Vimeo 纯
  // DASH/HLS 视频、Twitch 非剪辑链接）或任何失败都落回下面的既有链，行为与旧版一致。
  if (/vimeo\.com/i.test(url)) {
    try {
      const r = await parseVimeoPlayer(url);
      if (r) { const mm = await verifyMedia(r.media); if (mm.length && !isCoverOnly(mm)) { console.log('[parse] via=vimeo-player ok n=' + mm.length, mm.map(x => x.type).join(',')); return { media: mm, text: r.text, ...(r.noCache ? { noCache: true } : {}) }; } }
    } catch (e) { console.log('[parse] via=vimeo-player FAIL', e.message || ''); }
  }
  if (/twitch\.tv/i.test(url)) {
    try {
      const r = await parseTwitchClip(url);
      if (r) { const mm = await verifyMedia(r.media); if (mm.length && !isCoverOnly(mm)) { console.log('[parse] via=twitch-clip ok n=' + mm.length, mm.map(x => x.type).join(',')); return { media: mm, text: r.text, ...(r.noCache ? { noCache: true } : {}) }; } }
    } catch (e) { console.log('[parse] via=twitch-clip FAIL', e.message || ''); }
  }
  const attempts = [];
  if (igPrimary) {
    if (process.env.IG_COOKIE) attempts.push(['ig-session', async () => {
      const r = await parseInstagramViaSession(url);
      const m = await verifyMedia(r.media);
      if (!m.length || isCoverOnly(m)) throw new Error('IG 会话通道返回的链接已失效');
      console.log('[parse] via=ig-session ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return { media: m, text: r.text, ...(r.noCache ? { noCache: true } : {}) };
    }, e => { console.log('[parse] via=ig-session FAIL', e.message || ''); }]);
    if (TIKHUB_KEY && BIG3_HOSTS.test(url)) attempts.push(['tikhub-big3', tryBig3, e => { big3Msg = e.message || ''; }]);
    if (SAVER_KEY && SAVER_HOSTS.test(url)) attempts.push(['saver', trySaver, e => { saverMsg = e.message || ''; }]);
  } else if (threadsPrimary) {
    if (TIKHUB_KEY && BIG3_HOSTS.test(url)) attempts.push(['tikhub-big3', tryBig3, e => { big3Msg = e.message || ''; }]);
    if (SAVER_KEY && SAVER_HOSTS.test(url)) attempts.push(['saver', trySaver, e => { saverMsg = e.message || ''; }]);
  } else {
    if (SAVER_KEY && SAVER_HOSTS.test(url)) attempts.push(['saver', trySaver, e => { saverMsg = e.message || ''; }]);
    if (TIKHUB_KEY && BIG3_HOSTS.test(url)) attempts.push(['tikhub-big3', tryBig3, e => { big3Msg = e.message || ''; }]);
  }
  for (const [via, attemptFn, recordFail] of attempts) {
    try {
      const r = await attemptFn();
      // ytfix42 TikTok 门：Saver 无阶梯结果不终局，补问 TikHub 全阶梯择优
      // （强通道在弱通道之后被短路，与微博 app/web_v2 同构；TikHub 失败保留 Saver）
      if (via === 'saver' && /tiktok\.com/i.test(url) && TIKHUB_KEY && BIG3_HOSTS.test(url)
        && r.media.some(x => x.type === 'video') && !mediaHasLadder(r.media)) {
        try {
          const r2 = await tryBig3();
          if (mediaHasLadder(r2.media) || mediaTopShort(r2.media) > mediaTopShort(r.media)) {
            console.log('[parse] tiktok tikhub ladder wins top=' + mediaTopShort(r2.media));
            return await upgradeTikTokCover(r2, url);
          }
        } catch (e) { big3Msg = e.message || ''; console.log('[parse] tiktok tikhub gate FAIL, keep saver', big3Msg); }
      }
      return /tiktok\.com/i.test(url) ? await upgradeTikTokCover(r, url) : r;
    }
    catch (e) { recordFail(e); console.log('[parse] via=' + via + ' FAIL', e.message || ''); }
  }
  // 组合错误文案按实际尝试顺序拼（IG：先备用通道后付费通道；其余：先付费后备用）
  const channelFailMsg = (igPrimary || threadsPrimary)
    ? (big3Msg ? '｜备用通道返回：' + big3Msg : '') + (saverMsg ? '｜付费通道返回：' + saverMsg : '')
    : (saverMsg ? '｜付费通道返回：' + saverMsg : '') + (big3Msg ? '｜备用通道返回：' + big3Msg : '');
  // 国内平台 + TikHub 海外平台（Reddit/Lemon8）：先走 TikHub 通道，失败回落
  let tikMsg = '';
  if (TIKHUB_KEY && (DOMESTIC_HOSTS.test(url) || TIKHUB_GLOBAL_HOSTS.test(url))) {
    try {
      const r = await parseViaTikHub(url);
      const m = await verifyMedia(r.media);
      if (!m.length || isCoverOnly(m)) {
        // ytfix38：oid 路线拿到了媒体却被质检全灭时，引导文案不能被通用报错吞掉
        if (weiboVideoOidOf(url)) { const e = new Error('微博视频 oid 媒体质检全灭'); e.buyer = WEIBO_OID_BUYER; throw e; }
        throw new Error('返回的链接已失效');
      }
      console.log('[parse] via=tikhub ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return { media: m, text: r.text, ...(r.noCache ? { noCache: true } : {}) };
    }
    catch (e) {
      // ytfix37：带买家引导文案的失败（如微博视频 oid 全路线失败）直接上抛，
      // 不再落 OG 兜底把引导文案冲成通用报错。
      // ytfix38：封顶拦截不再上抛——落到下面免费 OG 路线（封顶设计本意就是付费被拦时
      // 走免费/包月/缓存，ytfix37 把 capBlocked 一并上抛反而堵死了免费兜底）。
      if (e && e.buyer) throw e;
      tikMsg = e.message || ''; console.log('[parse] via=tikhub FAIL', tikMsg); /* 回落到免费解析 */
    }
  }
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  });
  const finalUrl = res.url || url;
  if (/\.(mp4|mov|jpg|jpeg|png|webp)(\?|$)/i.test(finalUrl)) {
    return { media: [{ url: finalUrl, type: /\.(mp4|mov)/i.test(finalUrl) ? 'video' : 'image' }], text: null };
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
  if (out.length && ogImages.length) out.push({ url: pickBestCover(ogImages.map(u => ({ url: u }))) || ogImages[0], type: 'image', role: 'cover' });
  else ogImages.forEach(u => out.push({ url: u, type: 'image' }));
  let vout = out.length ? await verifyMedia(out) : out;
  vout = vout.filter(x => !isPlaceholderImg(x.url));
  // ytfix40: 头条 /video/ 链接 OG 只捡到封面/logo 时同样不假成功
  if (/toutiao\.com\/video\//i.test(url) && !vout.some(x => x.type === 'video')) vout = [];
  // ytfix42 OG 层封面冒充拒绝：只剩封面、或视频型平台无视频时不假成功（不入永久缓存）
  if (isCoverOnly(vout)) vout = [];
  if (/(vimeo\.com|twitch\.tv|snapchat\.com|likee\.video|pipixia\.com|pipix\.com|ixigua\.com)/i.test(url) && !vout.some(x => x.type === 'video')) vout = [];
  if (!vout.length) { console.log('[parse] via=og FAIL', url.slice(0, 100)); throw new Error('这个链接没解析到可保存的媒体（平台可能拦截或需要登录），请换分享链接重试' + channelFailMsg + (tikMsg ? '｜' + (TIKHUB_GLOBAL_HOSTS.test(url) ? '解析通道' : '国内通道') + '返回：' + tikMsg : '')); }
  console.log('[parse] via=og ok n=' + vout.length, vout.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
  // 通用网页的正文：og:title / og:description 就是页面标题与摘要，一并带回给备忘录备份
  const ogText = makeText({
    title: pick(/property="og:title"[^>]*content="([^"]+)"/i) || pick(/content="([^"]+)"[^>]*property="og:title/i) || '',
    body: pick(/property="og:description"[^>]*content="([^"]+)"/i) || pick(/content="([^"]+)"[^>]*property="og:description/i) || '',
  }, url);
  return { media: vout, text: ogText };
}

// Threads 登录页守卫（全通道版，2026-12-07）：付费通道里已有一道拦截，但登录墙帖子走 OG 兜底时
// 会把登录页的 og:title/og:image 当成果捡回来（实测 title「Threads • 登录」+ 一张静态图假成功，
// 买家存到登录页图还不自知）。在所有通道汇合的最后一点统一拦：标题带"登录"、正文命中登录页/
// 营销文案、或唯一媒体是静态资源域名的图——命中任一即按解析失败处理（/api/parse 会记入失败记录）。
const THREADS_LOGIN_BODY_RE = /(登录|登入|Log\s?in|Sign\s?up)[^。！？\n]{0,40}(Threads|Instagram)|(Threads|Instagram)[^。！？\n]{0,40}(登录|登入|Log\s?in|Sign\s?up)|使用\s*Instagram\s*(账号|帐号|账户)?\s*(登录|继续)|通过\s*Instagram\s*(账号|帐号|账户)?\s*(登录|继续)|分享想法[^。！？\n]{0,20}对话|对话[^。！？\n]{0,20}分享想法/;

// ytfix40 解析总时限：串行通道链无总预算时首测可拖到 75s+ 断连；55s 到期回买家繁忙文案
const PARSE_DEADLINE_MS = Number(process.env.MS_PARSE_DEADLINE_MS) || 55000;
async function parseMedia(url, farmat) {
  let timer = null;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => { const e = new Error('parse deadline ' + PARSE_DEADLINE_MS + 'ms'); e.buyer = '系统繁忙，请稍后重试'; reject(e); }, PARSE_DEADLINE_MS); });
  let r;
  try { r = await Promise.race([parseMediaCore(url, farmat), deadline]); }
  finally { if (timer) clearTimeout(timer); }
  if (/(threads\.net|threads\.com)/i.test(String(url || ''))) {
    const t = (r && r.text) || {};
    const media = (r && Array.isArray(r.media)) ? r.media : [];
    const titleHit = /登录/.test(String(t.title || ''));
    const bodyHit = THREADS_LOGIN_BODY_RE.test(String(t.body || ''));
    const staticOnly = media.length === 1 && media[0].type === 'image' && /static\.cdninstagram\.com/i.test(String(media[0].url || ''));
    if (titleHit || bodyHit || staticOnly) {
      console.log('[parse] threads login-page rejected', String(url).slice(0, 100));
      throw new Error('Threads 返回的是登录页，未拿到帖子内容');
    }
  }
  return r;
}

function readBody(req) {
  return new Promise(r => { let b = ''; let done = false; const fin = () => { if (done) return; done = true; try { r(JSON.parse(b || '{}')); } catch { r({}); } };
    const timer = setTimeout(fin, 15000); // ytfix129 请求体挂住也不拖死接口
    req.on('data', c => { b += c; if (b.length > 2 * 1024 * 1024) { clearTimeout(timer); fin(); } });
    req.on('end', () => { clearTimeout(timer); fin(); });
    req.on('error', () => { clearTimeout(timer); fin(); }); });
}
function json(res, code, obj) { try { if (!res.headersSent) res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); } catch { try { res.destroy(); } catch {} } }
const sessions = new Set();
function isAdmin(req) { const t = (req.headers.cookie || '').match(/ms_admin=([a-f0-9]+)/); return t && sessions.has(t[1]); }

const ADMIN_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${THEME_JS}<title>快捷指令卡密后台</title><style>:root{--ink:#20222a;--body:#33373f;--mut:#5f666e;--line:#e4eaf2;--line2:#eef1f6;--red:#E53917;--redbg:#fef3f2;--sky:#0772E5}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;max-width:1150px;margin:0 auto;padding:26px 20px 60px;background:#FFF6EC;color:var(--body);font-size:15px;line-height:1.55;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
body::before{content:'';position:fixed;inset:0;background:var(--awash,linear-gradient(160deg,#FFF6EC,#FDEFF6 45%,#EEF6FF));z-index:-1}
input,select,textarea{font-size:14.5px;padding:9px 13px;border-radius:12px;border:1px solid #dde4ee;background:#fff;color:var(--body);outline:none;transition:border-color .15s,box-shadow .15s;font-family:inherit}
input:focus,select:focus,textarea:focus{border-color:#87D7F5;box-shadow:0 0 0 3px rgba(7,114,229,.15)}
input[type=checkbox]{padding:0;box-shadow:none;accent-color:#17181c;width:15px;height:15px;vertical-align:-2px}
input[type=file]{border:0;background:transparent;padding:4px 0;box-shadow:none}
button{background:#17181c;color:#fff;border:0;cursor:pointer;font-size:14px;font-weight:600;padding:9px 19px;border-radius:999px;font-family:inherit;transition:background .15s,transform .05s,box-shadow .15s;box-shadow:0 3px 10px rgba(23,24,28,.16)}
button:hover{background:#2b2d31}
button:active{transform:scale(.98)}
button:disabled{opacity:.55;cursor:default}
td button{padding:5px 13px;font-size:12.5px;box-shadow:none}
table{width:100%;border-collapse:collapse;background:transparent}.tscroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
th{font-size:11.5px;font-weight:600;letter-spacing:.06em;color:var(--mut);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:11px 12px;border-bottom:1px solid var(--line2);font-size:13.5px;color:var(--body);vertical-align:top}
tr:last-child td{border-bottom:0}
table tr:hover td{background:#f7f9fd}
.card{background:rgba(255,255,255,.85);padding:24px 26px;border-radius:20px;border:1px solid rgba(244,114,182,.14);box-shadow:0 10px 30px rgba(244,114,182,.10);margin-bottom:22px;overflow-x:auto;scroll-margin-top:142px}
.card>b:first-child{font-size:15.5px;font-weight:700;letter-spacing:-.01em;color:var(--ink)}
.card>b:first-child::before{content:'';display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:var(--acc1,linear-gradient(135deg,#FF99C9,#FF6FAE))}
#main>.card:nth-of-type(5n+2)>b:first-child::before{background:var(--acc2,linear-gradient(135deg,#8fc9ff,#5ea9f5))}
#main>.card:nth-of-type(5n+3)>b:first-child::before{background:var(--acc3,linear-gradient(135deg,#b8a9ff,#957ff0))}
#main>.card:nth-of-type(5n+4)>b:first-child::before{background:var(--acc4,linear-gradient(135deg,#c9e889,#9ccf4e))}
#main>.card:nth-of-type(5n+5)>b:first-child::before{background:var(--acc5,linear-gradient(135deg,#ffaebd,#ff8fa8))}
.sec-note{color:var(--mut);font-size:12.5px;line-height:1.6}
.xnav{position:sticky;top:12px;z-index:60;display:flex;gap:4px;background:rgba(255,255,255,.88);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid var(--line);border-radius:999px;padding:5px;box-shadow:0 10px 26px rgba(90,110,160,.10);margin-bottom:20px}
.xnav a{flex:1;text-align:center;text-decoration:none;font-size:14.5px;font-weight:600;padding:9px 6px;border-radius:999px;color:#5b6472;transition:background .15s,color .15s}
.xnav a:hover{background:#eef2f9;color:var(--ink)}
.xnav a.on{background:#17181c;color:#fff;box-shadow:0 3px 10px rgba(20,22,28,.25)}
.hero{padding:8px 6px 22px}
.hero-t{font-size:27px;font-weight:800;letter-spacing:-.02em;color:var(--ink);line-height:1.25}
.hero-s{color:var(--mut);font-size:13.5px;margin-top:6px}
.tabbar{position:sticky;top:70px;z-index:55;display:flex;gap:6px;background:rgba(255,255,255,.88);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid var(--line);border-radius:999px;padding:5px;box-shadow:0 10px 26px rgba(90,110,160,.10);margin-bottom:22px;overflow-x:auto;scrollbar-width:none}
.tabbar::-webkit-scrollbar{display:none}
.tabbar a{flex:0 0 auto;text-decoration:none;font-size:14px;font-weight:600;color:#5b6472;padding:8px 17px;border-radius:999px;transition:background .15s,color .15s}
.tabbar a:hover{background:#eef2f9;color:var(--ink)}
.tabbar a.on{background:#17181c;color:#fff;box-shadow:0 3px 10px rgba(20,22,28,.25)}
.login-card{max-width:440px;margin:52px auto;padding:30px 28px}
.login-card p{color:var(--mut);font-size:13.5px;margin:0 0 14px}
#newKeys{background:#f5f8fc;border:1px solid var(--line2);border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.7}
#newKeys:empty{display:none}
.err-chip{display:inline-block;background:var(--redbg);color:var(--red);border-radius:8px;padding:2px 9px;font-size:12.5px;line-height:1.5}
.cause-chip{display:inline-block;background:#17181c;color:#fff;border-radius:999px;padding:2px 11px;font-size:12px;font-weight:600}
.reply-box{background:#f4f7fb;border:1px solid var(--line2);border-radius:12px;padding:9px 12px;color:#4b5563;margin-top:7px;line-height:1.65}
.stat-tile{flex:1 1 122px;border-radius:20px;padding:18px 10px 16px;text-align:center;position:relative;overflow:hidden;border:1px solid rgba(255,255,255,.65);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 12px 24px rgba(90,110,160,.10);color:#22242a}
.stat-tile:nth-child(5n+1){background:var(--tile1,linear-gradient(135deg,#ffc987,#ffab63))}
.stat-tile:nth-child(5n+2){background:var(--tile2,linear-gradient(135deg,#a5d6ff,#7cc0ff))}
.stat-tile:nth-child(5n+3){background:var(--tile3,linear-gradient(135deg,#c9bdff,#a78fff))}
.stat-tile:nth-child(5n+4){background:var(--tile4,linear-gradient(135deg,#d7f095,#b5dd63))}
.stat-tile:nth-child(5n+5){background:var(--tile5,linear-gradient(135deg,#ffc2cf,#ff9db4))}
.stat-tile::after{content:'';position:absolute;right:12px;bottom:9px;width:46px;height:15px;background-image:radial-gradient(rgba(255,255,255,.85) 1.6px,transparent 1.9px);background-size:10px 8px;opacity:.55;pointer-events:none}
.stat-num{font-size:30px;font-weight:700;color:#1d1f24;letter-spacing:-.02em;line-height:1.1}
.stat-lab{color:rgba(0,0,0,.62);font-size:12px;margin-top:5px;letter-spacing:.06em;font-weight:600}
@media (max-width:640px){body{padding:18px 12px 44px}.hero-t{font-size:22px}.card{padding:18px 16px;border-radius:18px}.xnav a{font-size:13px;padding:8px 4px}.tabbar{top:64px}.tabbar a{padding:8px 13px;font-size:13px}th,td{padding:8px 9px;font-size:12.5px}.stat-tile{flex-basis:calc(50% - 10px)}.login-card{margin:30px auto}}.sec-head{cursor:pointer;display:flex;align-items:baseline;gap:10px;user-select:none}
.sec-head>b{font-size:15.5px;font-weight:700;letter-spacing:-.01em;color:var(--ink)}
.sec-head>b::before{content:'';display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:var(--acc1,linear-gradient(135deg,#FF99C9,#FF6FAE))}
.sec-head .sec-note{flex:1}
.sec-arrow{margin-left:auto;color:var(--mut);font-size:13px;transition:transform .18s;flex:0 0 auto}
.sec.closed .sec-arrow{transform:rotate(-90deg)}
.sec.closed .sec-body{display:none}
.sec-body{margin-top:14px}
#dashTop{margin-bottom:22px}
.dash-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.dash-title{font-size:19px;font-weight:800;color:var(--ink);letter-spacing:-.01em}
.dash-meta{margin-left:auto;color:var(--mut);font-size:12.5px;display:flex;align-items:center;gap:10px}
.pend-badge{display:inline-block;background:#17181c;color:#fff;border-radius:999px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 3px 10px rgba(23,24,28,.18)}
.pend-badge.warn{background:var(--red)}
.kpi-row{display:flex;flex-wrap:wrap;gap:10px}
.sub-h{font-size:14px;font-weight:700;color:var(--ink);margin:18px 0 8px}
#balBox .sub-h{margin-top:2px}
.bar-row{display:flex;align-items:center;gap:10px;font-size:12.5px;margin:5px 0}
.bar-lab{flex:0 0 44px;color:var(--mut)}
.bar-track{flex:1;background:#f1f4f9;border-radius:999px;height:13px;overflow:hidden}
.bar-fill{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#FF99C9,#87D7F5)}
.bar-val{flex:0 0 218px;color:var(--body)}
@media (max-width:640px){.bar-val{flex-basis:150px}}
${THEME_CSS}</style></head>
<body><nav class="xnav"><a class="on" href="https://mediasaver-fafo.onrender.com/admin">🎫 卡密后台</a><a href="https://shortcut-update-center.onrender.com/admin">🔄 指令更新中心</a></nav><header class="hero"><img class="amascot" src="/assets/lu-happy.jpg" alt="" onerror="this.remove()"><div class="hero-t">你好，这里是 LU 卖家工作台</div><div class="hero-s" id="heroSub">媒体保存快捷指令 · 卡密后台</div></header>
<div class="card login-card" id="loginBox"><p id="loginTip">输入管理员口令（首次使用时输入即设为口令）</p><input type="password" id="pw" placeholder="管理员口令"> <button onclick="login()">登录</button></div>
<div id="main" style="display:none"><nav class="tabbar" id="tabbar"><a href="#sec-dash" class="on">经营看板</a><a href="#sec-stats">使用统计</a><a href="#sec-cards">卡密管理</a><a href="#sec-orders">购买订单</a><a href="#sec-claims">小红书取卡</a><a href="#sec-platforms">平台状态</a><a href="#sec-failures">失败记录</a><a href="#sec-settings">其他设置</a></nav>
<div id="dashTop"><div class="dash-row"><div class="dash-title">今日经营</div><span id="pendBadges"></span><div class="dash-meta"><span id="dashUpd"></span><button onclick="loadDash()">立即刷新</button></div></div><div id="kpiBox" class="kpi-row"></div></div>
<div class="card" id="sec-dash"><b>📈 经营看板</b> <span class="sec-note">余额、缓存战绩、近 7 天趋势和到期提醒都在这里，每 30 秒自动刷新。</span><div id="balBox"></div><div id="cacheBox"></div><div id="trendBox"></div><div id="expBox"></div></div>
<div class="card" id="sec-cost"><b>👥 买家成本榜</b> <span class="sec-note">近 35 天累计解析成本最高的卡，重度使用或疑似分享的先看这里。</span><div id="costBox" style="margin-top:10px"></div></div>
<div class="card" id="sec-hot"><b>🔥 今日热门帖子</b> <span class="sec-note">今天被保存次数最多的帖子。</span><div id="hotBox" style="margin-top:10px"></div></div>
<div class="card" id="sec-failtoday"><b>⚠️ 今日失败记录</b> <span class="sec-note">今天的解析失败，带自动原因分析和建议回复；完整历史在下方「使用统计」和「解析失败记录」里。</span><div id="failTodayBox" style="margin-top:10px"></div></div>
<div class="card" id="sec-stats"><b>📊 使用统计</b> <span class="sec-note">每 30 秒自动刷新。谁在用、用多少次、谁在哪一步失败、什么原因，都在这里；失败条目带自动分析原因和一段可直接发给买家的话术，点「复制回复」就能用。</span><div id="statsBox" style="margin-top:10px"></div><div id="buyerBox" style="margin-top:12px"></div><div id="failBox" style="margin-top:12px"></div><div class="sec-note" style="margin-top:14px">历史数据已合并卡密累计次数；分平台/成功率自统计上线后累计</div></div>
<div class="card" id="sec-cards"><b>批量生成年卡</b>（未激活不过期，首次激活起365天）<br><br>数量 <input id="n" type="number" value="10" style="width:70px"> 备注 <input id="note" placeholder="如：小红书店铺批次1"> 档位 <select id="genTier"><option value="all">通用版</option><option value="cn">国内版</option><option value="global">海外版</option></select> <button onclick="gen()">生成</button>
<p><button onclick="exp()">导出数据JSON备份</button> <label style="display:inline-block;border:1px solid #e0e0d9;background:#fff;color:#2e3138;padding:8px 16px;border-radius:999px;cursor:pointer;font-size:14px">导入数据JSON<input type="file" id="imp" style="display:none" onchange="impF(this)"></label></p>
<pre id="newKeys" style="white-space:pre-wrap"></pre></div>
<div class="card"><b>卡密列表</b><div id="list"></div></div>
<div class="card" id="sec-platforms"><b>平台状态</b> <span class="sec-note">每个平台贴一条分享链接点「测试」，服务器会真跑一次解析（会消耗少量解析额度）；结果和备注都存在云端，重启不丢。状态不对时先看详情，再去对应通道处理。</span><div id="plats" style="margin-top:10px"></div></div>
<div class="card" id="sec-settings"><b>⚙️ 设置</b> <span class="sec-note">发布新版指令后：把版本号改大、填新版 iCloud 链接保存。这个链接只会出现在有效买家从指令打开的更新页里，不会直接下发。买家弹窗只显示「版本几→版本几」和更新教程。旧版买家每次运行时会收到更新提示，直到换上新版为止（新版指令里写死的版本号要和这里一致）。</span><br><br><b style="font-size:14.5px;color:var(--ink)">版本更新弹窗</b><br><br>最新版本号 <input id="cfgVer" type="number" style="width:80px"> 新版 iCloud 链接（仅通过买家指令里的更新页展示） <input id="cfgUrl" placeholder="新版指令的 iCloud 链接" style="width:320px"><br><br><textarea id="cfgNote" rows="4" style="width:100%;box-sizing:border-box" placeholder="内部备注（不显示给买家；买家弹窗只显示版本号和更新教程）"></textarea><br>SaverAPI 包月到期日 <input id="cfgSaverExp" type="date"> <span class="sec-note">经营看板用它算包月剩余天数；留空显示未设置。和更新设置一起保存。</span><br><br><label><input type="checkbox" id="cfgAppGate"> App 门禁验签</label> <span class="sec-note">开启后解析必须带 LU Moment 签名（需先在服务器环境变量设 APP_GATE_SECRET，且指令已插入校验动作；默认关，App 上架前不要开）</span><br><br><button onclick="saveCfg()">保存更新设置</button> <span id="cfgTip" class="sec-note"></span><br><br><b style="font-size:14.5px;color:var(--ink)">购买设置</b> <span class="sec-note">购买页 /buy 的售价、收款方式、教程链接等都在这里，改完点「保存购买设置」。</span><br><br>售价：国内版 ¥ <input id="buyPriceCn" type="number" style="width:70px"> 海外版 ¥ <input id="buyPriceGlobal" type="number" style="width:70px"> 通用版 ¥ <input id="buyPriceAll" type="number" style="width:70px"> <label><input type="checkbox" id="buyEnabled"> 启用购买</label> <label><input type="checkbox" id="muteChk"> 静音</label><br><br>微信收款码 <input type="file" id="buyQrFile" accept="image/*" onchange="qrPick(this)"> <button onclick="qrClear()">清除收款码</button><br><img id="buyQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #e7e7e2;border-radius:12px;margin-top:8px"><br>支付宝收款码 <input type="file" id="buyAliQrFile" accept="image/*" onchange="aliQrPick(this)"> <button onclick="aliQrClear()">清除收款码</button><br><img id="buyAliQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #e7e7e2;border-radius:12px;margin-top:8px"><br>PayPal 收款链接 <input id="buyPaypal" placeholder="如 https://www.paypal.com/paypalme/你的名" style="width:320px"><br><br>指令下载链接（iCloud） <input id="buyShortcut" placeholder="如 https://www.icloud.com/shortcuts/…" style="width:320px"> <span class="sec-note">买家付款、你发卡后，订单页会出现「添加快捷指令」按钮，买家点它就能装指令</span><br><br>订单推送 SendKey（Server酱） <input id="buyPushKey" type="password" placeholder="填 Server酱 SendKey，新订单/待发卡推送到你微信" style="width:320px"> <button onclick="pushTest()">发送测试推送</button> <span id="pushTip" class="sec-note"></span><br><span class="sec-note">先填好 SendKey 点「保存购买设置」，再点「发送测试推送」确认微信能收到；不填就不推送（本页响铃提醒照常）。</span><br><br>店铺跳转链接 <input id="buyShopUrl" placeholder="如 https://xhslink.com/m/…" style="width:320px"> <span class="sec-note">指令里「去购买」打开的是本站 /shop，会自动跳转到这个地址；换店铺链接只改这里，不用重发指令</span><br><br>联系卖家跳转链接 <input id="buyContactUrl" placeholder="如 https://vlink.cc/…" style="width:320px"> <span class="sec-note">本站 /contact 已是自有联系页（微信号复制 + 店铺入口），不再跳转第三方；此项保留不生效，无需填写</span><br><br>B站安装教程链接 <input id="buyVideoInstallBili" placeholder="如 https://www.bilibili.com/video/BV…" style="width:320px"> <span class="sec-note">购买页教程区·中文页用；留空则中文页不显示这条</span><br><br>YouTube 安装教程链接 <input id="buyVideoInstallYt" placeholder="如 https://www.youtube.com/watch?v=…" style="width:320px"> <span class="sec-note">购买页教程区·英文页用；留空则英文页不显示这条</span><br><br>B站使用教程链接 <input id="buyVideoUsageBili" placeholder="如 https://www.bilibili.com/video/BV…" style="width:320px"> <span class="sec-note">购买页教程区·中文页用；留空则中文页不显示这条</span><br><br>YouTube 使用教程链接 <input id="buyVideoUsageYt" placeholder="如 https://www.youtube.com/watch?v=…" style="width:320px"> <span class="sec-note">购买页教程区·英文页用；留空则英文页不显示这条</span><br><br>LU Moment App 链接 <input id="buyAppUrl" placeholder="如 https://apps.apple.com/app/id…" style="width:320px"> <span class="sec-note">快速上手页 /guide 里 LU Moment 那一行的跳转；留空则跳到联系页，App 上架后填 App Store 链接</span><br><br><button onclick="saveBuyCfg()">保存购买设置</button> <span id="buyCfgTip" class="sec-note"></span><br><br></div>
<div class="card" id="sec-orders"><b>🛒 购买订单</b> <span class="sec-note">买家在购买页 /buy 下单、用微信/支付宝扫码或 PayPal 付款并点「我已付款」后（订单上会标出付款方式，去对应渠道核对到账），这个页面开着就会响铃并闪标题提醒；点「发卡」服务器自动生成一张新卡发给买家，你不用复制、不用手打卡密。</span><br><br><input id="ordSearch" placeholder="🔍 搜订单号 / 买家备注 / 状态" style="width:280px" oninput="filterOrders()"><div id="ordersBox" style="margin-top:12px"></div></div>
<div class="card" id="sec-claims"><b>🎫 小红书取卡申请</b> <span class="sec-note">买家在小红书下单后到本站 /claim 填订单号申请取卡。你先去小红书千帆核对这笔订单真实存在且已付款，再回来点「发卡」——卡密在你点发卡的那一刻才当场生成，服务器里没有预生成卡池；核对不通过的点「驳回」。买家凭订单号 + 申请时的联系方式回 /claim 查看卡密。</span><div id="claimsBox" style="margin-top:12px"></div></div>
<div class="card"><b>买家问题反馈</b> <button onclick="fbClear()" style="float:right">清空</button><div id="fbs" style="margin-top:10px"></div></div>
<div class="card" id="sec-failures"><b>🧯 解析失败记录</b> <span class="sec-note">买家解析失败会自动记在这里（只记真正解析坏了的；档位拦截、小红书、卡的问题不记）</span> <button onclick="pfClear()" style="float:right">清空失败记录</button><div id="pfs" style="margin-top:10px"></div></div></div>
<script>
async function api(u,o={}){const r=await fetch(u,{headers:{'Content-Type':'application/json'},...o});return r.json()}
async function login(){const d=await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:pw.value})});if(d.ok){loginBox.style.display='none';main.style.display='block';refresh();loadPlats();loadCfg();loadOrders(true);loadClaims();startOrdPoll();loadStats();startStatsPoll();loadDash();startDashPoll()}else alert(d.error||'口令错误')}
async function loadCfg(){const d=await api('/api/admin/app-config');if(d.ok&&d.config){cfgVer.value=d.config.latestVer||0;cfgUrl.value=d.config.updateUrl||'';cfgNote.value=d.config.updateNote||'';cfgSaverExp.value=d.config.saverPlanExpiry||'';cfgAppGate.checked=!!d.config.appGate}}
async function saveCfg(){const d=await api('/api/admin/app-config',{method:'POST',body:JSON.stringify({latestVer:+cfgVer.value||0,updateUrl:cfgUrl.value.trim(),updateNote:cfgNote.value,saverPlanExpiry:cfgSaverExp.value,appGate:cfgAppGate.checked})});cfgTip.textContent=d.ok?'已保存 ✅ 买家下次运行旧版就会看到更新提示':'保存失败';if(d.ok)setTimeout(()=>cfgTip.textContent='',4000)}
async function refresh(){const d=await api('/api/admin/cards');list.innerHTML='<div class="tscroll"><table style="min-width:900px"><tr><th>卡密</th><th>档位</th><th>备注</th><th>状态</th><th>激活</th><th>绑定设备</th><th>到期</th><th>剩余</th><th>次数</th><th>操作</th></tr>'+d.cards.map(c=>'<tr><td>'+c.key+'</td><td>'+({cn:'国内版',global:'海外版'}[c.tier]||'通用版')+'</td><td>'+(c.note||'')+' <button onclick="editNote(\\''+c.key+'\\',\\''+encodeURIComponent(c.note||'')+'\\')">改</button></td><td>'+(c.status==='revoked'?'已作废':!c.activatedAt?'未激活':(c.daysLeft===0?'已过期':'使用中'))+(c.shareSuspect?' <span style=\"color:#E53917;font-weight:700\">⚠️疑似分享</span>':'')+'</td><td>'+(c.activatedAt?String(c.activatedAt).slice(0,10):'-')+'</td><td>'+(c.deviceId?String(c.deviceId).slice(0,8)+'…'+String(c.deviceId).slice(-4):'-')+'</td><td>'+(c.expiresAt?String(c.expiresAt).slice(0,10):'-')+'</td><td>'+(c.daysLeft==null?'-':c.daysLeft+'天')+'</td><td>'+c.useCount+'</td><td><button onclick="rev(\\''+c.key+'\\')">'+(c.status==='revoked'?'恢复':'作废')+'</button>'+(c.activatedAt&&c.deviceId?' <button onclick="unb(\\''+c.key+'\\')">解绑</button>':'')+'</td></tr>').join('')+'</table></div>'}
async function gen(){const d=await api('/api/admin/generate',{method:'POST',body:JSON.stringify({count:+n.value,note:note.value,tier:genTier.value})});newKeys.textContent=d.keys.join('\\n');refresh()}
async function rev(k){await api('/api/admin/revoke',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function editNote(k,enc){const v=prompt('修改备注（备注含测试或 test 豁免封顶）',decodeURIComponent(enc||''));if(v===null)return;await api('/api/admin/card-note',{method:'POST',body:JSON.stringify({key:k,note:v})});refresh()}
async function unb(k){if(!confirm('解绑这张卡的设备？解绑后买家可在任意设备上重新激活，到期日不变。'))return;await api('/api/admin/unbind',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function exp(){const d=await api('/api/admin/export');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='media-saver-backup.json';a.click()}
function impF(i){const f=i.files[0];f.text().then(async t=>{await api('/api/admin/import',{method:'POST',body:t});alert('导入完成，请用原口令重新登录');location.reload()})}
async function loadPlats(){const d=await api('/api/admin/platforms');plats.innerHTML='<div class="tscroll"><table style="min-width:940px"><tr><th>平台</th><th>通道</th><th>状态</th><th>上次测试</th><th>测试（粘贴链接）</th><th>问题备注</th></tr>'+d.platforms.map(p=>{const s=p.status;const st=p.off?'🚫 不提供':(!s||!s.at?'⚪ 未测试':(s.ok?'✅ 正常':'❌ 异常'));const tc=p.off?'<span style="color:#5f666e">已关闭，不用测</span>':'<input id="tu-'+p.id+'" placeholder="粘贴该平台分享链接" style="width:160px"> <button id="tb-'+p.id+'" onclick="testP(\\''+p.id+'\\')">测试</button>';const det=s&&s.detail?'<br><span style="color:#5f666e">'+s.detail+'</span>':'';const note=s&&s.note?s.note.replace(/"/g,'&quot;'):'';return '<tr><td>'+p.name+'</td><td>'+p.channel+'</td><td>'+st+det+'</td><td>'+(s&&s.at?s.at.replace('T',' ').slice(0,16):'-')+'</td><td>'+tc+'</td><td><input id="pn-'+p.id+'" value="'+note+'" placeholder="记录问题" style="width:140px"> <button onclick="saveNote(\\''+p.id+'\\')">存</button></td></tr>'}).join('')+'</table></div>';fbs.innerHTML=d.feedback.length?d.feedback.map(f=>'<div style="border-bottom:1px solid #f0f0ec;padding:10px 0;font-size:13px;color:#3a3d42;line-height:1.65">'+(f.at||'').replace('T',' ').slice(0,16)+' ｜ 卡 '+(f.card||'')+'<br><span style="color:#0772E5">'+(f.url||'')+'</span>'+(f.note?'<br>买家备注：'+f.note:'')+'</div>').join(''):'<span style="color:#5f666e;font-size:13px">暂无反馈。快捷指令后续加「反馈问题」入口后，买家报的坏链接会出现在这里；你也可以自己在上面逐个平台测试。</span>';pfData=d.parseFailures||[];var pmap={};d.platforms.forEach(function(p){pmap[p.id]=p.name});pfs.innerHTML=pfData.length?pfData.map(function(f,i){var t='';try{t=new Date(f.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){t=f.at||''}return '<div style="border-bottom:1px solid #f0f0ec;padding:10px 0;font-size:13px;color:#3a3d42;line-height:1.65">'+t+' ｜ '+(pmap[f.platform]||f.platform||'')+' ｜ 卡尾 '+(f.card||'')+'<br><span class="err-chip">'+escH(f.error||'')+'</span><br><span style="color:#0772E5">'+escH(f.url||'')+'</span> <button onclick="cpPf('+i+')">复制链接</button></div>'}).join(''):'<span style="color:#5f666e;font-size:13px">暂无解析失败记录。买家解析失败（通道报错、链接失效等）会自动记到这里，方便你发现哪个平台坏了。</span>'}
async function testP(id){const inp=document.getElementById('tu-'+id);const url=(inp.value||'').trim();if(!url)return alert('先粘贴一条该平台的分享链接');const btn=document.getElementById('tb-'+id);btn.textContent='测试中…';btn.disabled=true;const d=await api('/api/admin/test-parse',{method:'POST',body:JSON.stringify({url})});btn.disabled=false;if(!d.ok)alert(d.error||'测试失败');loadPlats()}
async function saveNote(id){const v=document.getElementById('pn-'+id).value;await api('/api/admin/platform-note',{method:'POST',body:JSON.stringify({platform:id,note:v})});loadPlats()}
async function fbClear(){if(!confirm('清空全部买家反馈？'))return;await api('/api/admin/feedback-clear',{method:'POST',body:'{}'});loadPlats()}
var pfData=[];
function cpPf(i){var u=(pfData[i]||{}).url||'';if(!u)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u)}else{var ta=document.createElement('textarea');ta.value=u;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
async function pfClear(){if(!confirm('清空全部解析失败记录？'))return;await api('/api/admin/clear-parse-failures',{method:'POST',body:'{}'});loadPlats()}
var statFailData=[];var statsTimer=null;var statBuyerData=[];var buyerQuery='';
function startStatsPoll(){if(statsTimer)return;statsTimer=setInterval(loadStats,30000)}
function cpReply(i){var t=(statFailData[i]||{}).reply||'';if(!t)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t)}else{var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
function cpTxt(t){if(!t)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t)}else{var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
function cpCard(btn){cpTxt(btn.getAttribute('data-card')||'');var old=btn.textContent;btn.textContent='已复制';setTimeout(function(){btn.textContent=old},1500)}
function renderBuyerRows(){var wrap=document.getElementById('buyerRows');if(!wrap)return;var q=(buyerQuery||'').trim().toLowerCase();var list=statBuyerData.filter(function(p){if(!q)return true;return [p.note||'',p.card||'',p.deviceId||'',p.model||'',p.ip||''].join(' ').toLowerCase().indexOf(q)>=0});
wrap.innerHTML=list.length?'<div class=\"tscroll\"><table style=\"min-width:1020px\"><tr><th>买家</th><th>卡</th><th>设备</th><th>最近 IP</th><th>解析次数</th><th>保存成功</th><th>失败</th><th>保存平台</th><th>最近使用</th></tr>'+list.map(function(p){var lt='';try{lt=new Date(p.lastAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){lt=p.lastAt||''}var dev=String(p.deviceId||'');return '<tr><td>'+escH(p.note||'—')+(p.shareSuspect?' <span style="color:#E53917;font-weight:700">⚠️疑似分享</span>':'')+'</td><td><span style=\"font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px\">'+escH(p.card||'')+'</span> <button onclick=\"cpCard(this)\" data-card=\"'+escH(p.card||'')+'\">复制</button></td><td>'+escH(p.model||'型号待上报')+'<br><span style=\"color:#5f666e;font-size:12px\">'+escH(dev.slice(0,13))+(dev.length>13?'…':'')+'</span></td><td><span style=\"font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px\">'+escH(p.ip||'—')+'</span></td><td>'+p.runs+'</td><td>'+p.saves+'</td><td>'+p.failures+'</td><td>'+(p.platforms&&p.platforms.length?p.platforms.map(function(x){return escH(x.name)+'×'+x.count}).join(' · '):'—')+'</td><td>'+lt+'</td></tr>'}).join('')+'</table></div>':'<span style=\"color:#5f666e;font-size:13px\">没有匹配的买家，换个关键词试试。</span>'}
async function loadStats(){try{const d=await api('/api/admin/stats');if(!d.ok)return;const t=d.totals;const tl=d.todayLedger;const cell=function(v,l){return '<div class="stat-tile"><div class="stat-num">'+v+'</div><div class="stat-lab">'+l+'</div></div>'};
statsBox.innerHTML='<div style="display:flex;flex-wrap:wrap;gap:10px">'+cell(t.users,'累计用户')+cell(t.devices,'设备数')+cell(t.runs,'总解析人次')+cell(t.todayUsers,'今日使用人数')+cell(t.todayRuns,'今日人次')+cell(t.active24hUsers,'24h 活跃')+cell((t.avgParseMs/1000).toFixed(2)+' 秒','平均解析耗时')+cell(t.parseSuccessRate+'%','解析成功率')+cell(tl&&tl.successRate!==null&&tl.successRate!==undefined?tl.successRate+'%':'—','今日解析成功率')+cell(tl?(tl.avgMs/1000).toFixed(2)+' 秒':'—','今日平均解析耗时')+'</div><div class="sec-note" style="margin-top:8px">「今日解析成功率 / 今日平均解析耗时」与经营看板同口径：只算真正进入解析的次数（不含卡无效、未激活、档位外平台等解析前拒绝）。</div>';
statBuyerData=d.perBuyer||[];
if(!statBuyerData.length)buyerBox.innerHTML='<span style=\"color:#5f666e;font-size:13px\">暂无使用记录。买家运行指令后，这里会实时出现。</span>';
else if(!document.getElementById('buyerSearch')){buyerBox.innerHTML='<b style=\"font-size:15px;color:#111\">买家使用明细</b> <input id=\"buyerSearch\" placeholder=\"🔍 查询：备注 / 卡号 / 设备 / 型号 / IP\" style=\"width:300px;margin-left:8px\" oninput=\"buyerQuery=this.value;renderBuyerRows()\"><div id=\"buyerRows\" style=\"margin-top:10px\"></div>';var bs0=document.getElementById('buyerSearch');if(bs0)bs0.value=buyerQuery;renderBuyerRows()}
else renderBuyerRows();
statFailData=d.failures||[];
failBox.innerHTML=statFailData.length?'<b style="font-size:15px;color:#111">🧯 失败记录（含原因分析）</b>'+statFailData.map(function(f,i){var lt='';try{lt=new Date(f.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){lt=f.at||''}return '<div style="border-bottom:1px solid #f0f0ec;padding:13px 0;font-size:13px;color:#3a3d42;line-height:1.65"><span style="color:#5f666e">'+lt+'</span> ｜ '+escH(f.note||'买家')+'（'+(f.cardFull?'卡 '+escH(f.cardFull):'卡尾 '+escH(String(f.card||'').slice(-4)))+'）｜ 设备 '+escH(String(f.deviceId||'').slice(0,18))+'<br>平台：'+escH(f.platformName||f.platform||'-')+' ｜ 步骤：'+escH(f.step||'-')+(f.source==='client'?' ｜ 来源：指令端上报':'')+'<br><span class="err-chip">'+escH(f.error||'')+'</span><br>原因分析：<span class="cause-chip">'+escH(f.cause||'')+'</span><div class="reply-box">建议回复：'+escH(f.reply||'')+'</div><button style="margin-top:8px" onclick="cpReply('+i+')">复制回复</button></div>'}).join(''):'<span style="color:#5f666e;font-size:13px">暂无失败记录。</span>'}catch(e){}}
var buyQrData='',buyAliQrData='',ordPrev=null,ordTimer=null,titleFlash=null,actx=null;
function escH(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
document.addEventListener('click',function(){try{if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume()}catch(e){} stopFlash()});
function beep(){if(muteChk.checked)return;try{if(!actx||actx.state!=='running')return;var t=actx.currentTime;[880,1174].forEach(function(f,i){var o=actx.createOscillator(),g=actx.createGain();o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(0.0001,t+i*0.18);g.gain.exponentialRampToValueAtTime(0.25,t+i*0.18+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+i*0.18+0.16);o.connect(g);g.connect(actx.destination);o.start(t+i*0.18);o.stop(t+i*0.18+0.2)})}catch(e){}}
function startFlash(){if(titleFlash)return;var on=false,orig=document.title;titleFlash=setInterval(function(){on=!on;document.title=on?'(新订单) '+orig:orig},800);titleFlash._orig=orig}
function stopFlash(){if(titleFlash){clearInterval(titleFlash);document.title=titleFlash._orig;titleFlash=null}}
function startOrdPoll(){if(ordTimer)return;ordTimer=setInterval(function(){loadOrders(false);loadClaims()},15000)}
function qrPick(inp){var f=inp.files[0];if(!f)return;var rd=new FileReader();rd.onload=function(){var img=new Image();img.onload=function(){var sc=Math.min(1,600/Math.max(img.width,img.height));var cv=document.createElement('canvas');cv.width=Math.round(img.width*sc);cv.height=Math.round(img.height*sc);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);buyQrData=cv.toDataURL('image/jpeg',0.85);buyQrPrev.src=buyQrData;buyQrPrev.style.display='block'};img.src=rd.result};rd.readAsDataURL(f)}
function qrClear(){buyQrData='';buyQrPrev.src='';buyQrPrev.style.display='none';buyQrFile.value=''}
function aliQrPick(inp){var f=inp.files[0];if(!f)return;var rd=new FileReader();rd.onload=function(){var img=new Image();img.onload=function(){var sc=Math.min(1,600/Math.max(img.width,img.height));var cv=document.createElement('canvas');cv.width=Math.round(img.width*sc);cv.height=Math.round(img.height*sc);cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);buyAliQrData=cv.toDataURL('image/jpeg',0.85);buyAliQrPrev.src=buyAliQrData;buyAliQrPrev.style.display='block'};img.src=rd.result};rd.readAsDataURL(f)}
function aliQrClear(){buyAliQrData='';buyAliQrPrev.src='';buyAliQrPrev.style.display='none';buyAliQrFile.value=''}
async function saveBuyCfg(){const d=await api('/api/admin/buy-config',{method:'POST',body:JSON.stringify({priceCn:+buyPriceCn.value,priceGlobal:+buyPriceGlobal.value,priceAll:+buyPriceAll.value,qrImg:buyQrData,aliQrImg:buyAliQrData,paypal:buyPaypal.value.trim(),shortcutUrl:buyShortcut.value.trim(),pushKey:buyPushKey.value.trim(),shopUrl:buyShopUrl.value.trim(),contactUrl:buyContactUrl.value.trim(),videoInstallBili:buyVideoInstallBili.value.trim(),videoInstallYt:buyVideoInstallYt.value.trim(),videoUsageBili:buyVideoUsageBili.value.trim(),videoUsageYt:buyVideoUsageYt.value.trim(),appUrl:buyAppUrl.value.trim(),enabled:buyEnabled.checked})});buyCfgTip.textContent=d.ok?'已保存 ✅':'保存失败：'+(d.error||'');if(d.ok)setTimeout(()=>buyCfgTip.textContent='',4000)}
async function pushTest(){pushTip.textContent='发送中…';const d=await api('/api/admin/push-test',{method:'POST',body:'{}'});pushTip.textContent=d.ok?'测试推送已发送，去微信看看 ✅':'发送失败：'+(d.error||'');if(d.ok)setTimeout(()=>pushTip.textContent='',6000)}
async function loadOrders(first){const d=await api('/api/admin/orders');if(!d.ok)return;if(first){buyPriceCn.value=d.buyConfig.priceCn;buyPriceGlobal.value=d.buyConfig.priceGlobal;buyPriceAll.value=d.buyConfig.priceAll;buyEnabled.checked=!!d.buyConfig.enabled;buyQrData=d.buyConfig.qrImg||'';if(buyQrData){buyQrPrev.src=buyQrData;buyQrPrev.style.display='block'}buyAliQrData=d.buyConfig.aliQrImg||'';if(buyAliQrData){buyAliQrPrev.src=buyAliQrData;buyAliQrPrev.style.display='block'}buyPaypal.value=d.buyConfig.paypal||'';buyShortcut.value=d.buyConfig.shortcutUrl||'';buyPushKey.value=d.buyConfig.pushKey||'';if(d.linkCfg){buyShopUrl.value=d.linkCfg.shop||'';buyContactUrl.value=d.linkCfg.contact||'';buyVideoInstallBili.value=d.linkCfg.videoInstallBili||'';buyVideoInstallYt.value=d.linkCfg.videoInstallYt||'';buyVideoUsageBili.value=d.linkCfg.videoUsageBili||'';buyVideoUsageYt.value=d.linkCfg.videoUsageYt||'';buyAppUrl.value=d.linkCfg.appUrl||''}}
const stMap={pending:'🟡 待付款',paid:'🔵 待发卡',issued:'🟢 已发卡',cancelled:'⚫ 已作废'};
const cur={};d.orders.forEach(o=>{cur[o.orderNo]=o.status});
if(ordPrev){let hasNew=false;d.orders.forEach(o=>{if(!(o.orderNo in ordPrev))hasNew=true;else if(ordPrev[o.orderNo]!=='paid'&&o.status==='paid')hasNew=true});if(hasNew){beep();startFlash()}}
ordPrev=cur;
ordersBox.innerHTML=d.orders.length?'<div class="tscroll"><table style="min-width:880px"><tr><th>订单号</th><th>金额</th><th>买家备注</th><th>状态</th><th>下单时间</th><th>卡密</th><th>操作</th></tr>'+d.orders.map(o=>'<tr><td>'+o.orderNo+'</td><td>¥'+o.amount+'<br><span class="sec-note">'+({cn:'国内版',global:'海外版'}[o.tier]||'通用版')+'</span></td><td>'+escH(o.contact||'')+'</td><td>'+(stMap[o.status]||o.status)+(o.payMethod?'<br><span style="color:#0772E5;font-size:12px">'+({wechat:'微信',alipay:'支付宝',paypal:'PayPal'}[o.payMethod]||o.payMethod)+'</span>':'')+'</td><td>'+(o.createdAt||'').replace('T',' ').slice(0,16)+'</td><td>'+(o.card||'-')+'</td><td>'+((o.status==='pending'||o.status==='paid')?'<button onclick="issueOrd(\\''+o.orderNo+'\\')">发卡</button> ':'')+(o.status!=='issued'&&o.status!=='cancelled'?'<button onclick="cancelOrd(\\''+o.orderNo+'\\')">作废</button>':'')+'</td></tr>').join('')+'</table></div>':'<span style="color:#5f666e;font-size:13px">暂无订单。买家购买页地址是 /buy ，之后会放进快捷指令的购买入口。</span>';filterOrders()}
function filterOrders(){var inp=document.getElementById('ordSearch');if(!inp)return;var q=(inp.value||'').trim().toLowerCase();var rows=ordersBox.querySelectorAll('table tr');rows.forEach(function(r,i){if(i===0){r.style.display='';return}r.style.display=(!q||r.textContent.toLowerCase().indexOf(q)>=0)?'':'none'})}
async function issueOrd(no){if(!confirm('确定发卡？将自动生成一张新卡'))return;const d=await api('/api/admin/orders/issue',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'发卡失败');loadOrders(false);refresh()}
async function cancelOrd(no){if(!confirm('确定作废这个订单？'))return;const d=await api('/api/admin/orders/cancel',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'作废失败');loadOrders(false)}
async function loadClaims(){const d=await api('/api/admin/claims');if(!d.ok)return;const stMap={pending:'⏳ 待核对',issued:'✅ 已发卡',rejected:'🚫 已驳回'};claimsBox.innerHTML=d.claims.length?'<div class="tscroll"><table style="min-width:880px"><tr><th>小红书订单号</th><th>规格</th><th>联系方式</th><th>状态</th><th>申请时间</th><th>卡密</th><th>操作</th></tr>'+d.claims.map(c=>'<tr><td>'+escH(c.orderNo||'')+'</td><td>'+({cn:'国内版',global:'海外版'}[c.tier]||'通用版')+'</td><td>'+escH(c.contact||'')+'</td><td>'+(stMap[c.status]||c.status)+'</td><td>'+(c.createdAt||'').replace('T',' ').slice(0,16)+'</td><td>'+(c.card||'-')+'</td><td>'+(c.status==='pending'?'<button onclick="issueClaim(this)" data-id="'+c.id+'">发卡</button> <button onclick="rejectClaim(this)" data-id="'+c.id+'">驳回</button>':'')+'</td></tr>').join('')+'</table></div>':'<span style="color:#5f666e;font-size:13px">暂无取卡申请。买家在小红书下单后到 /claim 提交申请，会出现在这里。</span>'}
async function issueClaim(el){const id=el.getAttribute('data-id');if(!confirm('确定发卡？请先确认已在小红书千帆核对过这笔订单真实存在且已付款。发卡后将当场生成一张新卡'))return;const d=await api('/api/admin/claims/issue',{method:'POST',body:JSON.stringify({id:id})});if(!d.ok)alert(d.error||'发卡失败');loadClaims();refresh()}
async function rejectClaim(el){const id=el.getAttribute('data-id');if(!confirm('确定驳回这条取卡申请？'))return;const d=await api('/api/admin/claims/reject',{method:'POST',body:JSON.stringify({id:id})});if(!d.ok)alert(d.error||'驳回失败');loadClaims()}

var secState={};
function secBodyOpen(id,open){var s=document.getElementById(id);if(!s)return;s.classList.toggle('closed',!open);secState[id]=open}
function jumpSec(id){secBodyOpen(id,true);var s=document.getElementById(id);if(s)s.scrollIntoView({behavior:'smooth',block:'start'})}
function initSecs(){
  document.querySelectorAll('#main>.card').forEach(function(card){
    if(card.dataset.secInit)return;card.dataset.secInit='1';card.classList.add('sec');
    var head=document.createElement('div');head.className='sec-head';
    var body=document.createElement('div');body.className='sec-body';
    var b=card.querySelector(':scope>b');if(b)head.appendChild(b);
    var note=card.querySelector(':scope>.sec-note');if(note)head.appendChild(note);
    var arrow=document.createElement('span');arrow.className='sec-arrow';arrow.textContent='▾';head.appendChild(arrow);
    while(card.firstChild)body.appendChild(card.firstChild);
    card.appendChild(head);card.appendChild(body);
    head.addEventListener('click',function(ev){if(ev.target.closest('button,input,select,textarea,a,label'))return;secState[card.id]=card.classList.toggle('closed')?false:true});
    if(card.id!=='sec-dash')card.classList.add('closed');
  });
  document.querySelectorAll('#tabbar a').forEach(function(a){a.addEventListener('click',function(){var id=(a.getAttribute('href')||'').slice(1);if(id)secBodyOpen(id,true)})});
}
var dashTimer=null,failTodayData=[];
function cpReplyT(i){var t=(failTodayData[i]||{}).reply||'';if(!t)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t)}else{var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
function money(v){return '¥'+(Math.round((+v||0)*100)/100).toFixed(2)}
async function loadDash(){try{const d=await api('/api/admin/dashboard');if(!d.ok)return;renderDash(d)}catch(e){}}
function startDashPoll(){if(dashTimer)return;dashTimer=setInterval(loadDash,30000)}
function renderDash(d){
  var t=d.today;
  var cell=function(v,l){return '<div class="stat-tile"><div class="stat-num">'+v+'</div><div class="stat-lab">'+l+'</div></div>'};
  kpiBox.innerHTML=cell(t.users,'今日使用人数')+cell(t.runs,'今日使用人次')+cell(t.activations,'今日新激活')+cell(t.issuedCards,'今日发卡数')+cell(money(t.revenue),'今日营收（估算）')+cell(money(t.cost),'今日成本')+cell(money(t.profit),'今日净盈利（估算）')+cell((t.successRate===null?'—':t.successRate+'%')+' / '+(t.avgMs?(t.avgMs/1000).toFixed(2)+'s':'—'),'今日成功率 / 平均耗时');
  dashUpd.textContent='更新于 '+new Date(d.generatedAt).toLocaleTimeString('zh-CN',{hour12:false});
  var pb='';
  if(d.pending.ordersPaid>0)pb+='<span class="pend-badge warn" onclick="jumpSec(&quot;sec-orders&quot;)">🛒 待发卡订单 '+d.pending.ordersPaid+'</span> ';
  if(d.pending.claimsPending>0)pb+='<span class="pend-badge warn" onclick="jumpSec(&quot;sec-claims&quot;)">🎫 待核对取卡 '+d.pending.claimsPending+'</span>';
  pendBadges.innerHTML=pb;
  if(d.pending.ordersPaid>0&&secState['sec-orders']===undefined)secBodyOpen('sec-orders',true);
  if(d.pending.claimsPending>0&&secState['sec-claims']===undefined)secBodyOpen('sec-claims',true);
  var b=d.balances,balHtml='<div class="sub-h">💰 余额与成本</div>';
  if(b.tikhub){balHtml+='<div>TikHub 余额 <b style="color:var(--red)">'+money(b.tikhub.rmb)+'</b>（$'+(+b.tikhub.usd).toFixed(3)+(b.tikhub.freeQuota!==null&&b.tikhub.freeQuota!==undefined?'，免费额度 $'+b.tikhub.freeQuota:'')+'）'+(b.runwayDays!==null?' · 按近 7 天日均成本 '+money(b.avgDailyTikhubCost7)+' 推算还能撑约 <b>'+b.runwayDays+'</b> 天':' · 近 7 天暂无 TikHub 成本，续航 —')+(b.lowBalance?' <span class="err-chip">⚠️ 余额不足 3 天，快充值</span>':'')+'</div>'}
  else balHtml+='<div>TikHub 余额 <b>—</b>（未配置或拉取失败）</div>';
  balHtml+='<div style="margin-top:6px">SaverAPI 包月到期：'+(b.saver?escH(b.saver.expiry)+'（剩 '+b.saver.daysLeft+' 天）':'未设置（到「设置」里填包月到期日）')+'</div>';
  balHtml+='<div class="sec-note" style="margin-top:6px">今日已调 TikHub '+b.tikhubCallsToday+' 次 · 今日 TikHub 成本 '+money(b.tikhubCostToday)+' · 近 35 天累计总成本 '+money(b.cumCost35)+'</div>';
  balBox.innerHTML=balHtml;
  var c=d.cache;
  cacheBox.innerHTML='<div class="sub-h">⚡ 缓存战绩（省钱系统）</div><div>今日命中 <b>'+t.cacheHits+'</b> 次 · 命中率 <b>'+t.cacheHitRate+'%</b> · 今日省下 <b style="color:#0A6635">'+money(t.cacheSavedEst)+'</b>（估算）</div><div class="sec-note" style="margin-top:6px">累计命中省下约 '+money(c.cumSavedEst)+'（估算）· 当前缓存帖子约 '+c.entries+' 篇</div>';
  var maxP=0;d.trend7.forEach(function(x){if(x.parses>maxP)maxP=x.parses});
  var tr='<div class="sub-h">📈 近 7 天趋势</div>';
  d.trend7.forEach(function(x){var w=maxP?Math.max(2,Math.round(x.parses/maxP*100)):0;tr+='<div class="bar-row"><span class="bar-lab">'+x.day.slice(5)+'</span><span class="bar-track"><span class="bar-fill" style="width:'+w+'%"></span></span><span class="bar-val">'+x.parses+' 次 · 成功 '+x.ok+' · 失败 '+x.fail+' · '+(x.backfilled?'—':money(x.cost))+'</span></div>'});
  tr+='<div class="sub-h">近 30 天明细</div><div class="tscroll"><table style="min-width:640px"><tr><th>日期</th><th>解析</th><th>成功</th><th>失败</th><th>成功率</th><th>成本</th><th>缓存命中</th></tr>'+d.trend30.slice().reverse().map(function(x){return '<tr><td>'+x.day+'</td><td>'+x.parses+'</td><td>'+x.ok+'</td><td>'+x.fail+'</td><td>'+(x.parses?Math.round(x.ok/x.parses*1000)/10+'%':'—')+'</td><td>'+(x.backfilled?'—':money(x.cost))+'</td><td>'+x.cacheHits+'</td></tr>'}).join('')+'</table></div>';
  if(d.trend30.some(function(x){return x.backfilled}))tr+='<div class="sec-note" style="margin-top:8px">账本开始之前的日期为历史数据补录（只有次数，没有成本）</div>';
  trendBox.innerHTML=tr;
  var es=d.expiringSoon||[];
  expBox.innerHTML='<div class="sub-h">⏰ 未来 7 天到期的卡</div>'+(es.length?'<div class="tscroll"><table style="min-width:640px"><tr><th>卡密</th><th>备注</th><th>档位</th><th>到期</th><th>剩余</th></tr>'+es.map(function(e){return '<tr><td>'+escH(e.key)+'</td><td>'+escH(e.note||'')+'</td><td>'+({cn:'国内版',global:'海外版'}[e.tier]||'通用版')+'</td><td>'+String(e.expiresAt||'').slice(0,10)+'</td><td>'+e.daysLeft+' 天</td></tr>'}).join('')+'</table></div>':'<span class="sec-note">未来 7 天没有要到期的卡。</span>');
  costBox.innerHTML=d.cardCostTop.length?'<div class="tscroll"><table style="min-width:640px"><tr><th>卡密</th><th>备注</th><th>解析次数</th><th>累计成本</th></tr>'+d.cardCostTop.map(function(e){return '<tr><td>'+escH(e.card)+'</td><td>'+escH(e.note||'')+'</td><td>'+e.n+'</td><td>'+money(e.cost)+'</td></tr>'}).join('')+'</table></div>':'<span class="sec-note">近 35 天暂无付费解析记录。</span>';
  hotBox.innerHTML=d.hotToday.length?d.hotToday.map(function(h,i){return '<div style="padding:7px 0;border-bottom:1px solid #f0f0ec;font-size:13.5px"><b>'+(i+1)+'.</b> <a href="'+escH(h.url)+'" target="_blank" rel="noopener" style="color:#0772E5;word-break:break-all">'+escH(h.url)+'</a> <span class="cause-chip">'+h.count+' 次</span></div>'}).join(''):'<span class="sec-note">今天还没有解析记录。</span>';
  failTodayData=d.failuresToday||[];
  failTodayBox.innerHTML=failTodayData.length?failTodayData.map(function(f,i){var lt='';try{lt=new Date(f.at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){lt=f.at||''}return '<div style="border-bottom:1px solid #f0f0ec;padding:11px 0;font-size:13px;color:#3a3d42;line-height:1.65"><span style="color:#5f666e">'+lt+'</span> ｜ '+escH(f.note||'买家')+'（'+(f.cardFull?'卡 '+escH(f.cardFull):'卡尾 '+escH(String(f.card||'').slice(-4)))+'）<br>平台：'+escH(f.platformName||f.platform||'-')+'<br><span class="err-chip">'+escH(f.error||'')+'</span><br>原因分析：<span class="cause-chip">'+escH(f.cause||'')+'</span><div class="reply-box">建议回复：'+escH(f.reply||'')+'</div><button style="margin-top:8px" onclick="cpReplyT('+i+')">复制回复</button></div>'}).join(''):'<span class="sec-note">今天暂无失败记录 🎉</span>';
}
initSecs();

</script><script>(function(){try{var d=new Date();var el=document.getElementById('heroSub');if(el){var wk='日一二三四五六'.charAt(d.getDay());el.textContent=d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日 · 星期'+wk+' · 媒体保存快捷指令 · 卡密后台'}var bar=document.getElementById('tabbar');if(bar){var as=bar.querySelectorAll('a');as.forEach(function(a){a.addEventListener('click',function(){as.forEach(function(x){x.classList.remove('on')});a.classList.add('on')})})}}catch(e){}})();</script></body></html>`;

// ===== 购买页（v8.7 上线，v8.8 起三种付款）：买家在 /buy 下单 → 订单页选微信/支付宝扫码或 PayPal 付款 → 点「我已付款」（带 payMethod）
// → 卖家后台一键「发卡」（服务器自动生成新卡）→ 买家订单页轮询自动显示卡密。卖家全程不复制不手打卡密。
const BUY_STYLE = THEME_CSS + '*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;margin:0;background:var(--wash,linear-gradient(160deg,#FFF6EC,#FDEFF6 45%,#EEF6FF));color:#20222a;min-height:100vh}.blob{position:fixed;border-radius:50%;filter:blur(55px);opacity:.62;z-index:0;pointer-events:none}.b1{width:260px;height:260px;background:var(--blob1,#FFB9D9);top:-90px;left:-80px}.b2{width:230px;height:230px;background:var(--blob2,#87D7F5);top:16%;right:-90px}.b3{width:210px;height:210px;background:var(--blob3,#C7C0F9);bottom:-70px;left:-60px}.b4{width:170px;height:170px;background:var(--blob4,#FCE17E);bottom:22%;right:-70px}.wrap{max-width:560px;margin:0 auto;padding:26px 16px 44px;position:relative;z-index:1}.card{background:rgba(255,255,255,.85);border-radius:20px;padding:24px 22px;border:1px solid rgba(244,114,182,.14);box-shadow:0 10px 30px rgba(244,114,182,.10);margin-bottom:18px}h1{font-size:23px;margin:0 0 6px;line-height:1.35;color:#20222a;letter-spacing:-.01em}.grad{color:#20222a}.tagline{color:#5b6472;font-size:14px;line-height:1.7}.price{font-size:34px;font-weight:800;margin:8px 0 2px;color:#E53917}.price small{font-size:14px;color:#5f666e;font-weight:400}.chips{margin:14px 0 0}.chip{display:inline-block;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;font-weight:600;color:#3c4350}.chip:nth-child(4n+1){background:var(--chip1,#FFD3E6)}.chip:nth-child(4n+2){background:var(--chip2,#FFF0B3)}.chip:nth-child(4n+3){background:var(--chip3,#CDEFFA)}.chip:nth-child(4n+4){background:var(--chip4,#D8F5E3)}.sect{font-size:16px;font-weight:800;margin:0 0 12px;color:#20222a}.sect::before{content:"";display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:var(--acc1,linear-gradient(135deg,#FF99C9,#FF6FAE))}.pchips{margin:2px 0 0}.pchip svg{width:17px;height:17px;flex:0 0 auto;display:block}.ptile{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:5px;color:#fff;font-size:11px;font-weight:700;line-height:1;flex:0 0 auto}.pchip{display:inline-flex;align-items:center;gap:7px;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;font-weight:600;color:#3c4350}.pchip:nth-child(4n+1){background:var(--chip1,#FFD3E6)}.pchip:nth-child(4n+2){background:var(--chip2,#FFF0B3)}.pchip:nth-child(4n+3){background:var(--chip3,#CDEFFA)}.pchip:nth-child(4n+4){background:var(--chip4,#D8F5E3)}.steps4{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:2px 0 14px}.stp{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#3c4350;background:#f4f7fb;border-radius:999px;padding:5px 12px 5px 6px}.stp i{font-style:normal;background:#17181c;color:#fff;width:19px;height:19px;border-radius:50%;text-align:center;line-height:19px;font-size:11.5px}.sarr{color:#5f666e;font-weight:700;font-size:13px}.step{display:flex;gap:12px;margin-bottom:14px}.step:last-child{margin-bottom:0}.sno{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:#17181c;color:#fff;font-size:14px;font-weight:700;text-align:center;line-height:26px}.stx{font-size:14px;line-height:1.65;color:#4b5563;padding-top:2px}.stx b{color:#20222a}.btn{display:block;width:100%;text-align:center;background:#17181c;color:#fff;border:0;font-size:17px;font-weight:700;padding:15px;border-radius:999px;margin:18px 0 10px;cursor:pointer;box-shadow:0 8px 20px rgba(23,24,28,.18);text-decoration:none;font-family:inherit}.btn:disabled{background:#cfd4dc;box-shadow:none}.tip{color:#5f666e;font-size:13px;line-height:1.75}.tip a{color:#0772E5;font-weight:600}.oversea{background:#fff6e8;border:1px solid #ffe1ae;border-radius:16px;padding:12px 15px;font-size:13px;line-height:1.75;color:#7a5b12;margin:14px 0}.oversea a{color:#b97e0a;font-weight:700}input{width:100%;font-size:16px;padding:13px 15px;border:1.5px solid #dde4ee;border-radius:14px;background:#fbfcfe;outline:none;font-family:inherit}input:focus{border-color:#87D7F5;background:#fff;box-shadow:0 0 0 3px rgba(7,114,229,.15)}.qr{display:block;width:240px;height:240px;object-fit:contain;margin:14px auto;border:1px solid #e4eaf2;border-radius:16px;background:#fff}.ono{font-size:13px;color:#5f666e}.amt{font-size:20px;font-weight:800;margin-top:4px;color:#E53917}.keybox{font-size:21px;font-weight:800;letter-spacing:1px;background:var(--keygrad,linear-gradient(135deg,#FFE3F0,#E4DFFF));border:2px dashed var(--keyline,#FF99C9);border-radius:16px;padding:18px;text-align:center;word-break:break-all;margin:14px 0;color:#20222a}.st{font-size:16px;font-weight:800;margin:12px 0 8px;color:#20222a}.pmrow{display:flex;gap:8px;margin:14px 0}.pm{flex:1;padding:12px 0;font-size:15px;border-radius:999px;border:1.5px solid #dde4ee;background:#fff;color:#4b5563;cursor:pointer;font-weight:600;font-family:inherit}.pm.on{border-color:#17181c;background:#17181c;color:#fff;font-weight:700;box-shadow:0 6px 16px rgba(23,24,28,.2)}.faq{border-top:1px solid #eef1f6;padding:13px 2px}.faq:last-child{border-bottom:1px solid #eef1f6}.faq summary{cursor:pointer;font-size:14.5px;font-weight:700;color:#20222a;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px}.faq summary::-webkit-details-marker{display:none}.faq summary::after{content:"+";font-size:18px;font-weight:600;color:#5f666e;flex:0 0 auto}.faq[open] summary::after{content:"\2013"}.fa{font-size:13.5px;line-height:1.75;color:#5b6472;padding-top:8px}.fq{font-size:14px;font-weight:700;color:#20222a;margin:16px 0 4px}.fq:first-of-type{margin-top:0}.foot{text-align:center;color:#5f666e;font-size:13px;line-height:2.1}.foot a{color:#0772E5;font-weight:600;text-decoration:none}.prog{display:flex;align-items:flex-start;margin:18px 0 4px}.pdot{flex:0 0 auto;text-align:center;width:64px}.pdot .c{display:block;width:28px;height:28px;margin:0 auto;border-radius:50%;background:#e8edf4;color:#5f666e;font-size:14px;font-weight:700;line-height:28px}.pdot .t{display:block;font-size:12px;color:#5f666e;margin-top:5px}.pdot.done .c{background:#17181c;color:#fff}.pdot.done .t{color:#20222a;font-weight:700}.pdot.now .c{background:#fff;border:2px solid #17181c;color:#17181c;line-height:24px}.pdot.now .t{color:#20222a;font-weight:700}.pline{flex:1;height:2px;background:#e8edf4;margin-top:13px}.pline.done{background:var(--linegrad,linear-gradient(90deg,#FF99C9,#87D7F5))}.hint{background:var(--hintbg,#F2F8FF);border:1px solid var(--hintline,#CDEFFA);border-radius:14px;padding:11px 14px;font-size:13px;line-height:1.7;color:#33506e;margin:12px 0}.wa{display:inline-block;background:linear-gradient(92deg,#25d366,#1eb85c);color:#fff;font-weight:700;font-size:14px;padding:9px 20px;border-radius:999px;text-decoration:none;box-shadow:0 6px 16px rgba(37,211,102,.3)}.foot a.wa{color:#fff}.wxmask{position:fixed;inset:0;background:rgba(27,30,36,.5);z-index:60;display:none;align-items:center;justify-content:center;padding:22px}.wxmask.open{display:flex}.wxbox{background:#fff;border-radius:22px;padding:26px 22px 20px;max-width:360px;width:100%;text-align:center;box-shadow:0 18px 44px rgba(60,80,140,.28)}.wxtitle{font-size:18px;font-weight:800;color:#20222a}.wxid{font-size:21px;font-weight:800;letter-spacing:.5px;border:2px dashed var(--keyline,#FF99C9);background:var(--keygrad2,linear-gradient(135deg,#FFF0F7,#EEF6FF));border-radius:14px;padding:13px 10px;margin:14px 0 12px;word-break:break-all;color:#20222a;cursor:pointer}.wxsteps{text-align:left;font-size:14px;line-height:1.95;color:#4b5563;background:#f5f8fc;border-radius:12px;padding:10px 14px}.tiers{display:flex;gap:12px;margin:16px 0 14px}.tier{flex:1;border:2px solid #e4eaf2;border-radius:18px;padding:15px 14px;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;gap:9px;background:#fff;transition:border-color .15s,box-shadow .15s}.tier[data-t="all"]{background:var(--tierall,linear-gradient(150deg,#FFE3C2,#FFD3E6))}.tier.on{border-color:#17181c;box-shadow:0 10px 24px rgba(244,114,182,.16)}.tier .tn{font-weight:800;font-size:15.5px;color:#20222a;line-height:1.35}.tier .td{font-size:12.5px;color:#5b6472;line-height:1.65}.tier .tp{font-size:23px;font-weight:800;color:#E53917;white-space:nowrap}.tier .rec{display:inline-block;background:var(--recgrad,linear-gradient(92deg,#E53917,#F0562F));color:#fff;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;vertical-align:2px}@media (max-width:560px){.tiers{flex-direction:column}.tier{flex-direction:row;justify-content:space-between;align-items:center}.tier .tp{margin-left:10px}}.badge{display:inline-flex;align-items:center;gap:7px;background:#EEF6FF;color:#33506e;font-size:12.5px;font-weight:700;border-radius:999px;padding:6px 13px;margin-bottom:12px}.badge i{width:7px;height:7px;border-radius:50%;background:#0A6635;flex:0 0 auto}.heroT{font-size:29px;font-weight:800;margin:0 0 3px;color:#20222a;letter-spacing:-.01em;line-height:1.25}.brandsub{font-size:13px;color:#5f666e;font-weight:600}.flow{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:13px 0 6px}.flow span{background:#f4f7fb;border-radius:999px;padding:6px 13px;font-size:13px;font-weight:700;color:#3c4350}.flow b{color:#5f666e;font-weight:700;font-size:13px}.grouplab{font-size:13px;font-weight:800;color:#5f666e;margin:16px 0 10px;display:flex;align-items:center;gap:9px}.grouplab::after{content:"";flex:1;height:1px;background:#e7ecf3}.pgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.pcell{background:#fff;border:1.5px solid #eef1f6;border-radius:16px;padding:12px 13px}.phead{display:flex;align-items:center;gap:8px;margin-bottom:9px}.phead svg{width:20px;height:20px;flex:0 0 auto;display:block}.phead .ptile{width:20px;height:20px;border-radius:6px;font-size:12px}.pname{font-size:14.5px;font-weight:800;color:#20222a}.caps{display:flex;flex-wrap:wrap;gap:5px}.cap{font-size:11.5px;font-weight:600;color:#3c4350;border-radius:999px;padding:3.5px 9px;background:#FFF0B3}.cap:nth-child(4n+1){background:#FFD3E6}.cap:nth-child(4n+2){background:#FFF0B3}.cap:nth-child(4n+3){background:#CDEFFA}.cap:nth-child(4n+4){background:#D8F5E3}.cap.no{background:#eef1f6;color:#8a919c}.cap.cap4k{background:linear-gradient(92deg,#F6C445,#E9A319);color:#4a3200;font-weight:800;box-shadow:0 2px 8px rgba(233,163,23,.35)}.adv{display:grid;grid-template-columns:1fr 1fr;gap:10px}.adv .advcard:last-child:nth-child(odd){grid-column:1/-1}.advcard{background:#fff;border:1.5px solid #eef1f6;border-radius:16px;padding:14px 15px}.advcard .at{font-size:15px;font-weight:800;color:#20222a;margin-bottom:5px}.advcard .at::before{content:"";display:inline-block;width:8px;height:8px;border-radius:3px;margin-right:8px;vertical-align:1px;background:linear-gradient(135deg,#FF99C9,#FF6FAE)}.advcard .ad{font-size:13px;line-height:1.7;color:#5b6472}.strip{border-radius:16px;padding:13px 15px;font-size:13.5px;line-height:1.75;margin-bottom:10px}.strip:last-child{margin-bottom:0}.slab{display:inline-block;font-size:11.5px;font-weight:800;border-radius:6px;padding:2px 8px;margin-right:8px;vertical-align:1px;color:#fff}.st-ok{background:#EAF7EF;color:#175c2e}.st-ok .slab{background:#0A6635}.st-warn{background:#FFF6E8;color:#7a5b12}.st-warn .slab{background:#D97706}.st-no{background:#FEF3F2;color:#8c2b1d}.st-no .slab{background:#E53917}@media (max-width:480px){.pgrid,.adv{grid-template-columns:1fr}.adv .advcard:last-child:nth-child(odd){grid-column:auto}.heroT{font-size:26px}}' + '.phint{font-size:11px;color:#8a919c;line-height:1.55;margin-top:7px}.langrow{display:flex;justify-content:flex-end;margin-bottom:10px}.langsw{display:inline-flex;background:rgba(255,255,255,.88);border:1.5px solid #e4eaf2;border-radius:999px;padding:3px;box-shadow:0 4px 14px rgba(244,114,182,.10)}.langsw button{border:0;background:transparent;padding:5px 15px;border-radius:999px;font-size:13px;font-weight:700;color:#5f666e;cursor:pointer;font-family:inherit}.langsw button.on{background:#17181c;color:#fff}html[lang="en"] .cap{font-size:11px}@media (max-width:640px){html[lang="en"] .tiers{flex-direction:column}html[lang="en"] .tier{flex-direction:row;justify-content:space-between;align-items:center}html[lang="en"] .tier .tp{margin-left:10px}}.vtitle{font-size:14.5px;font-weight:800;color:#20222a;margin:16px 0 8px;display:flex;align-items:center;gap:8px}.vtitle:first-of-type{margin-top:2px}.vtag{font-size:11px;font-weight:800;color:#fff;background:linear-gradient(92deg,#E53917,#F0562F);border-radius:6px;padding:2px 8px;flex:0 0 auto}.vwrap{position:relative;aspect-ratio:16/9;width:100%;border-radius:14px;overflow:hidden;background:#000}.vwrap iframe{position:absolute;inset:0;width:100%;height:100%;border:0}';
// ===== 联系卖家：点按复制微信号 + 弹窗（购买页/订单页共用；弹窗与函数都放在订单页每 5 秒重渲染的 #box 之外，不会被冲掉）=====
// ===== 平台品牌图标（Simple Icons 的 SVG 路径，构建时从 CDN 取回内联，页面零外部请求）；
// Simple Icons 没有的平台（抖音/Likee/Lemon8/西瓜/头条/皮皮虾）用品牌色字砖兜底，视觉与真图标统一。
const PLAT_ICONS = {"youtube":{"c":"#FF0000","d":"M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"},"instagram":{"c":"#FF0069","d":"M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"},"tiktok":{"c":"#000000","d":"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"},"facebook":{"c":"#0866FF","d":"M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"},"x":{"c":"#000000","d":"M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z"},"threads":{"c":"#000000","d":"M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z"},"pinterest":{"c":"#BD081C","d":"M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z"},"vimeo":{"c":"#1AB7EA","d":"M23.9765 6.4168c-.105 2.338-1.739 5.5429-4.894 9.6088-3.2679 4.247-6.0258 6.3699-8.2898 6.3699-1.409 0-2.578-1.294-3.553-3.881l-1.9179-7.1138c-.719-2.584-1.488-3.878-2.312-3.878-.179 0-.806.378-1.8809 1.132l-1.129-1.457a315.06 315.06 0 003.501-3.1279c1.579-1.368 2.765-2.085 3.5539-2.159 1.867-.18 3.016 1.1 3.447 3.838.465 2.953.789 4.789.971 5.5069.5389 2.45 1.1309 3.674 1.7759 3.674.502 0 1.256-.796 2.265-2.385 1.004-1.589 1.54-2.797 1.612-3.628.144-1.371-.395-2.061-1.614-2.061-.574 0-1.167.121-1.777.391 1.186-3.8679 3.434-5.7568 6.7619-5.6368 2.4729.06 3.6279 1.664 3.4929 4.7969z"},"twitch":{"c":"#9146FF","d":"M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z"},"snapchat":{"c":"#000000","d":"M12.206.793c.99 0 4.347.276 5.93 3.821.529 1.193.403 3.219.299 4.847l-.003.06c-.012.18-.022.345-.03.51.075.045.203.09.401.09.3-.016.659-.12 1.033-.301.165-.088.344-.104.464-.104.182 0 .359.029.509.09.45.149.734.479.734.838.015.449-.39.839-1.213 1.168-.089.029-.209.075-.344.119-.45.135-1.139.36-1.333.81-.09.224-.061.524.12.868l.015.015c.06.136 1.526 3.475 4.791 4.014.255.044.435.27.42.509 0 .075-.015.149-.045.225-.24.569-1.273.988-3.146 1.271-.059.091-.12.375-.164.57-.029.179-.074.36-.134.553-.076.271-.27.405-.555.405h-.03c-.135 0-.313-.031-.538-.074-.36-.075-.765-.135-1.273-.135-.3 0-.599.015-.913.074-.6.104-1.123.464-1.723.884-.853.599-1.826 1.288-3.294 1.288-.06 0-.119-.015-.18-.015h-.149c-1.468 0-2.427-.675-3.279-1.288-.599-.42-1.107-.779-1.707-.884-.314-.045-.629-.074-.928-.074-.54 0-.958.089-1.272.149-.211.043-.391.074-.54.074-.374 0-.523-.224-.583-.42-.061-.192-.09-.389-.135-.567-.046-.181-.105-.494-.166-.57-1.918-.222-2.95-.642-3.189-1.226-.031-.063-.052-.15-.055-.225-.015-.243.165-.465.42-.509 3.264-.54 4.73-3.879 4.791-4.02l.016-.029c.18-.345.224-.645.119-.869-.195-.434-.884-.658-1.332-.809-.121-.029-.24-.074-.346-.119-1.107-.435-1.257-.93-1.197-1.273.09-.479.674-.793 1.168-.793.146 0 .27.029.383.074.42.194.789.3 1.104.3.234 0 .384-.06.465-.105l-.046-.569c-.098-1.626-.225-3.651.307-4.837C7.392 1.077 10.739.807 11.727.807l.419-.015h.06z"},"reddit":{"c":"#FF4500","d":"M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z"},"bilibili":{"c":"#00A1D6","d":"M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"},"kuaishou":{"c":"#FF4906","d":"M18.315 12.264c2.33 0 4.218 1.88 4.218 4.2V19.8c0 2.32-1.888 4.2-4.218 4.2h-6.202a4.218 4.218 0 0 1-4.023-2.938l-3.676 1.833a2.04 2.04 0 0 1-2.731-.903 2.015 2.015 0 0 1-.216-.907v-5.94a2.03 2.03 0 0 1 2.035-2.024 2.044 2.044 0 0 1 .919.218l3.673 1.85a4.218 4.218 0 0 1 4.02-2.925zm-.062 2.162h-6.078c-1.153 0-2.09.921-2.108 2.065v3.247c0 1.148.925 2.081 2.073 2.1h6.113c1.153 0 2.09-.922 2.109-2.065v-3.247a2.104 2.104 0 0 0-2.074-2.1zM4.18 15.72a.554.554 0 0 0-.555.542v3.734a.556.556 0 0 0 .798.496l.01-.004 3.463-1.756V17.51l-3.467-1.73a.557.557 0 0 0-.249-.06zM9.28 0a5.667 5.667 0 0 1 4.98 2.965 4.921 4.921 0 0 1 3.36-1.317c2.714 0 4.913 2.177 4.913 4.863 0 2.686-2.2 4.863-4.912 4.863a4.921 4.921 0 0 1-3.996-2.034 5.651 5.651 0 0 1-4.345 2.034c-3.131 0-5.67-2.546-5.67-5.687C3.61 2.546 6.149 0 9.28 0Zm8.34 3.926c-1.441 0-2.61 1.157-2.61 2.585s1.169 2.585 2.61 2.585c1.443 0 2.612-1.157 2.612-2.585s-1.169-2.585-2.611-2.585zM9.28 2.287a3.395 3.395 0 0 0-3.39 3.4c0 1.877 1.518 3.4 3.39 3.4a3.395 3.395 0 0 0 3.39-3.4c0-1.878-1.518-3.4-3.39-3.4z"},"sinaweibo":{"c":"#E6162D","d":"M10.098 20.323c-3.977.391-7.414-1.406-7.672-4.02-.259-2.609 2.759-5.047 6.74-5.441 3.979-.394 7.413 1.404 7.671 4.018.259 2.6-2.759 5.049-6.737 5.439l-.002.004zM9.05 17.219c-.384.616-1.208.884-1.829.602-.612-.279-.793-.991-.406-1.593.379-.595 1.176-.861 1.793-.601.622.263.82.972.442 1.592zm1.27-1.627c-.141.237-.449.353-.689.253-.236-.09-.313-.361-.177-.586.138-.227.436-.346.672-.24.239.09.315.36.18.601l.014-.028zm.176-2.719c-1.893-.493-4.033.45-4.857 2.118-.836 1.704-.026 3.591 1.886 4.21 1.983.64 4.318-.341 5.132-2.179.8-1.793-.201-3.642-2.161-4.149zm7.563-1.224c-.346-.105-.57-.18-.405-.615.375-.977.42-1.804 0-2.404-.781-1.112-2.915-1.053-5.364-.03 0 0-.766.331-.571-.271.376-1.217.315-2.224-.27-2.809-1.338-1.337-4.869.045-7.888 3.08C1.309 10.87 0 13.273 0 15.348c0 3.981 5.099 6.395 10.086 6.395 6.536 0 10.888-3.801 10.888-6.82 0-1.822-1.547-2.854-2.915-3.284v.01zm1.908-5.092c-.766-.856-1.908-1.187-2.96-.962-.436.09-.706.511-.616.932.09.42.511.691.932.602.511-.105 1.067.044 1.442.465.376.421.466.977.316 1.473-.136.406.089.856.51.992.405.119.857-.105.992-.512.33-1.021.12-2.178-.646-3.035l.03.045zm2.418-2.195c-1.576-1.757-3.905-2.419-6.054-1.968-.496.104-.812.587-.706 1.081.104.496.586.813 1.082.707 1.532-.331 3.185.15 4.296 1.383 1.112 1.246 1.429 2.943.947 4.416-.165.48.106 1.007.586 1.157.479.165.991-.104 1.157-.586.675-2.088.241-4.478-1.338-6.235l.03.045z"},"wechat":{"c":"#07C160","d":"M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z"},"zhihu":{"c":"#0084FF","d":"M5.721 0C2.251 0 0 2.25 0 5.719V18.28C0 21.751 2.252 24 5.721 24h12.56C21.751 24 24 21.75 24 18.281V5.72C24 2.249 21.75 0 18.281 0zm1.964 4.078c-.271.73-.5 1.434-.68 2.11h4.587c.545-.006.445 1.168.445 1.171H9.384a58.104 58.104 0 01-.112 3.797h2.712c.388.023.393 1.251.393 1.266H9.183a9.223 9.223 0 01-.408 2.102l.757-.604c.452.456 1.512 1.712 1.906 2.177.473.681.063 2.081.063 2.081l-2.794-3.382c-.653 2.518-1.845 3.607-1.845 3.607-.523.468-1.58.82-2.64.516 2.218-1.73 3.44-3.917 3.667-6.497H4.491c0-.015.197-1.243.806-1.266h2.71c.024-.32.086-3.254.086-3.797H6.598c-.136.406-.158.447-.268.753-.594 1.095-1.603 1.122-1.907 1.155.906-1.821 1.416-3.6 1.591-4.064.425-1.124 1.671-1.125 1.671-1.125zM13.078 6h6.377v11.33h-2.573l-2.184 1.373-.401-1.373h-1.219zm1.313 1.219v8.86h.623l.263.937 1.455-.938h1.456v-8.86z"}};
const PLAT_TILES = { douyin: { c: '#161823', t: '抖' }, likee: { c: '#f92a5e', t: 'L' }, lemon8: { c: '#eab308', t: 'L' }, xigua: { c: '#ff4040', t: '西' }, toutiao: { c: '#f83939', t: '今' }, pipixia: { c: '#ff6a00', t: '皮' }, telegram: { c: '#229ED9', t: 'T' } };
const PLAT_CHIPS = [['youtube','YouTube'],['instagram','Instagram'],['tiktok','TikTok'],['facebook','Facebook'],['x','X'],['threads','Threads'],['pinterest','Pinterest'],['vimeo','Vimeo'],['twitch','Twitch'],['snapchat','Snapchat'],['likee','Likee'],['reddit','Reddit'],['lemon8','Lemon8'],['douyin','抖音'],['kuaishou','快手'],['bilibili','哔哩哔哩'],['sinaweibo','微博'],['xigua','西瓜视频'],['toutiao','今日头条'],['pipixia','皮皮虾'],['zhihu','知乎'],['wechat','公众号图文']];
function platChipsHtml() {
  return PLAT_CHIPS.map(function (pc) {
    var ic = PLAT_ICONS[pc[0]];
    if (ic) return '<span class="pchip"><svg viewBox="0 0 24 24" fill="' + ic.c + '" aria-hidden="true"><path d="' + ic.d + '"/></svg>' + pc[1] + '</span>';
    var t = PLAT_TILES[pc[0]];
    return '<span class="pchip"><span class="ptile" style="background:' + t.c + '">' + t.t + '</span>' + pc[1] + '</span>';
  }).join('');
}
// ===== 购买页中英双语（2026-12-07 规格 buypage-i18n-spec.md）：买家页 /buy、订单页、订单不存在页 =====
// 语言来源：cookie lu_lang 优先，其次 Accept-Language（zh 开头→中文，其余→英文）。
// 后台 /admin 不在此列，保持中文。订单页每 5 秒轮询重渲染，文案一律走注入的 L 字典。
function buyLangOf(req) {
  try {
    const ck = String((req && req.headers && req.headers.cookie) || '').match(/(?:^|;\s*)lu_lang=(zh|en)(?:;|$)/);
    if (ck) return ck[1];
    const al = String((req && req.headers && req.headers['accept-language']) || '').trim().toLowerCase();
    return al.indexOf('zh') === 0 ? 'zh' : 'en';
  } catch (e) { return 'en'; }
}
const TIER_LABELS_I18N = { zh: { cn: '国内版', global: '海外版', all: '通用版' }, en: { cn: 'Domestic', global: 'Overseas', all: 'Universal' } };
const tierLabelL = (t, lang) => TIER_LABELS_I18N[lang === 'en' ? 'en' : 'zh'][normTier(t)];
const BUY_STR = {
zh: {
  T1: '购买 · LU 保存助手年卡', T2: '我的订单 · LU 保存助手年卡', T3: '订单不存在',
  H1: 'iOS 专用 · 一键存相册', H2: '全平台媒体保存', H3: 'LU 保存助手 · 年卡版',
  H4: '复制链接', H5: '呼出快捷指令', H6: '自动存进相册',
  H7: '看到喜欢的帖子，复制链接运行指令，图片、视频、文案自动存好。仅保存自己或已获授权的内容。',
  H8: '📅 激活起 365 天', H9: '💤 未激活不过期', H10: '📱 一卡一设备', H11: '🔄 更新不用重新激活',
  P1: '支持平台 · 每个平台能存什么', P4: '没列出的平台就是暂不支持，购买前先对照一下。',
  WHY: '为什么选 LU 保存助手',
  ADV: [
    ['平台最高清直存', '服务器零转码、不二次压缩，存下来的就是平台公开的最高清版本：X 与抖音实测可达 4K，抖音多档画质任选。'],
    ['七种保存模式', '图片、视频、封面、音频、文案、备忘录、实况 —— 一条链接想存什么就存什么，运行指令时在菜单里选。'],
    ['备忘录一键备份', '整帖图文、视频打包存进备忘录，自动带上标题、作者和原链接，收藏整理不怕原帖消失。'],
    ['持续免费更新', '平台规则一变就跟进修复；新版本会在指令里弹窗提醒，免费更换，年卡期内不另收费。'],
    ['专属授权 · 安心一年', '一卡一设备专属授权，激活起 365 天有效；卡未激活不过期，什么时候开始用都行。']
  ],
  S1: '支持', S2: '以上平台的图文与视频均可保存，支持平台持续增加中。',
  S3: '注意', S4: '知乎图片带平台的作者署名（原图如此）；Threads 视频偶尔不稳定；快手实况帖保存的是静态图；超大视频（约 35MB 以上）受 iOS 快捷指令本身的限制，可能保存失败。',
  S5: '暂不支持', S6: '小红书 · 微信视频号 · 今日头条 · Vimeo · Twitch —— 暂不支持，购买前请确认你常用的平台在上方列表中。',
  WMG: '保存的是平台原始文件，LU 不额外添加任何水印',
  WMA: '知乎图片带平台作者署名；个别创作者自行压入视频的台标为原文件自带',
  O1: '🛒 下单', O2: '选版本', O3: '填联系方式下单', O4: '付款后点「我已付款」', O5: '本页拿卡',
  O6: '🌍 海外买家：个人收款码可能收不了境外银行卡，订单页建议选 <b>PayPal</b>；付不了再 {contact}。',
  O7: '🌐 海外平台保存时手机需直连海外网络，国内网络通常连不上或很慢；国内平台不受影响。',
  O8: '微信号/备注，方便联系（选填）', O9: '立即下单', O10: '下单中…',
  O11: '保存好订单号——它是查看卡密的唯一凭证；系统核对到账后，几分钟内自动发卡。',
  O12: '收款通道开通中：可以先下单，订单页会引导你完成付款。',
  O13: '收款通道开通中：下单后请按订单页提示完成付款。',
  CONTACT_LINK: '联系卖家',
  V1: '🇨🇳 国内版', V2A: '上方国内平台全包含', V2B: '抖音 · 快手 · 微博 · 西瓜 · 知乎等',
  V3: '🌍 海外版', V4A: '上方海外平台全包含', V4B: 'YouTube · TikTok · Instagram · X 等',
  V5: '👑 通用版', V6A: '国内 + 海外全部平台', V6B: '一次到位，不用补差价', V7: '推荐',
  L1: '🔍 查找我的订单', L2: '订单号，如 LU20261202-XXXXXX', L3: '下单时填的联系方式（微信号/备注）',
  L4: '查询订单', L5: '订单号 + 下单联系方式，即可找回订单页和卡密。',
  L6: '查询中…', L8: '✅ 找到订单 · 状态：{status}', L9: '打开我的订单页',
  L10: '没找到这个订单，请检查订单号和联系方式，或联系卖家', L11: '网络异常，请重试',
  STAT: { pending: '待付款', paid: '已付款待发卡', issued: '已发卡', cancelled: '已作废' },
  F0: '📖 下单前必看 · 常见问题',
  FAQ: [
    ['📌 下单前必看', '选对版本：国内版只存国内平台、海外版只存海外平台、通用版全都可以。海外平台保存时手机需能直连海外网络。一卡一设备；卡密激活起 365 天，未激活不过期。'],
    ['买完怎么激活？', '把订单页的卡密粘贴到快捷指令顶部输入框，运行一次即激活，之后不用再填。'],
    ['国内网络能存 YouTube / Instagram 吗？', '保存时手机要直连海外平台，国内网络通常连不上或很慢，请在能正常访问这些平台的网络下使用；国内平台不受影响。'],
    ['能存多长的视频？', '没有写死的时长上限。iOS 快捷指令对超大文件有限制，约 35MB 以上的视频可能保存失败（与时长无关，主要看文件大小）。'],
    ['指令更新了要重新激活吗？', '不用。按提示换上新版即可，卡密和到期时间不受影响。'],
    ['一张卡能几台设备用？到期怎么办？', '一卡一设备，换设备联系卖家解绑后重新激活。到期后回本页重新下单续费，或联系卖家。']
  ],
  C1: '💬 WhatsApp 联系卖家', C2: '💁 联系卖家', C3: '🏪 卖家店铺', C4: 'LU 保存助手 · 年卡版',
  C5: '✅ 微信号已复制', C6: '打开微信 → 点右上角 <b>＋</b> → 添加朋友 → 粘贴搜索添加', C7: '关闭',
  C8: '加不上？试试{contact}', C8LINK: '备用联系页',
  VD1: '🎬 视频教程', VD2: '安装教程：添加快捷指令并激活卡密', VD3: '使用教程：保存图片、视频和文案',
  VD4: '▶ 观看教程', VD5A: '安装', VD5B: '使用',
  E1: '下单太频繁，请稍后再试', E2: '版本选择不正确，请重新选择', E3: '下单失败，请重试',
  E4: '查询太频繁，请稍后再试', E6: '订单不存在',
  D1: '📲 LU 保存助手 · 年卡版',
  D2: '订单号：{orderNo} · 版本：{tierLabel}', D3: '应付：¥{amount}',
  D4: '📋 复制订单号', D5: '请截图保存本页；凭订单号 + 联系方式可在购买页找回卡密。',
  D6: ['下单', '付款', '本页出卡'],
  D7A: '订单号已复制', D7B: '复制失败，请长按订单号手动复制',
  D8: '待付款 · 先选付款方式',
  PM: { wechat: '微信支付', alipay: '支付宝', paypal: 'PayPal' },
  PMS: { wechat: '微信', alipay: '支付宝', paypal: 'PayPal' },
  D10: '请用微信扫码支付 ¥{amount}，付完点下方按钮',
  D11: '🌍 海外银行卡绑定的微信付不了个人收款码？可切换到 PayPal，或{contact}',
  D12: '微信支付通道维护中，请 {contact} 付款，或换一种付款方式。',
  D13: '请用支付宝扫码支付 ¥{amount}，付完点下方按钮',
  D14: '支付宝支付通道维护中，请 {contact} 付款，或换一种付款方式。',
  D15BTN: '打开 PayPal 付款',
  D15: '付款金额 ¥{amount}（PayPal 里按等值外币支付即可），付完回到本页点下方按钮',
  D16: 'PayPal 支付通道维护中，请 {contact} 付款，或换一种付款方式。',
  D17: '我已付款',
  D18: '💡 付完款回到本页等卡密：系统确认到账后自动显示，不要关闭本页，不用刷新。',
  D19: '⏳ 已确认付款，系统正在发卡',
  D20: '付款方式：{method}，系统正在核对到账。',
  D21: '💡 本页每 5 秒自动刷新，不要关闭；卡密出现后粘贴到快捷指令即可激活，订单号请保存好。',
  D22: '✅ 你的年卡卡密', D23: '点此复制卡密',
  D24A: '卡密已复制', D24B: '复制失败，请长按卡密手动复制',
  D25: '📥 下一步：添加快捷指令', D26: '📥 点此添加快捷指令',
  D27: '点上方按钮，把指令添加到「快捷指令」App。',
  D28: '回到本页，复制上面的卡密。',
  D29: '打开指令，把卡密粘贴到顶部输入框，运行一次即可激活（激活起 365 天，未激活不过期）。',
  D30: '指令下载链接请点下方「联系卖家」向卖家索取。',
  D31: '使用方法：打开快捷指令，把卡密粘贴到顶部输入框，运行一次即可激活（激活起 365 天，未激活不过期）。',
  D32: '订单已作废', D33: '如需购买请回购买页重新下单，或联系卖家。',
  D34A: '有问题？',
  N1: '找不到这个订单',
  N2: '请核对订单号是否完整（下单后订单页地址里的那串编号），或回 {buypage} 重新下单。',
  BUY_PAGE_LINK: '购买页'
},
en: {
  T1: 'Buy · LU Saver Annual Card', T2: 'My Order · LU Saver Annual Card', T3: 'Order Not Found',
  H1: 'iOS only · Save straight to Photos', H2: 'Save Media from Every Platform', H3: 'LU Saver · Annual Card',
  H4: 'Copy a link', H5: 'Run the Shortcut', H6: 'Saved to your Photos',
  H7: 'See a post you like? Copy its link, run the Shortcut, and its photos, videos and text are saved for you. Please only save content you own or have permission to use.',
  H8: '📅 365 days from activation', H9: '💤 Never expires before activation', H10: '📱 One card, one device', H11: '🔄 Updates need no re-activation',
  P1: 'Supported Platforms · What You Can Save from Each', P4: 'If a platform isn\'t listed, it isn\'t supported yet — please check before you buy.',
  WHY: 'Why Choose LU Saver',
  ADV: [
    ['Top Quality, Saved As-Is', 'No re-encoding or second compression on our server — you get the highest quality each platform publishes. X and Douyin measured up to 4K, and Douyin offers multiple quality levels to pick from.'],
    ['Seven Save Modes', 'Photos, videos, covers, audio, text, Notes backups and Live Photos — pick what you want from one link in the Shortcut\'s menu.'],
    ['One-Tap Notes Backup', 'Back up a whole post — text, photos and video — into Apple Notes, with the title, author and original link attached, so your collection survives even if the post is deleted.'],
    ['Free Updates All Year', 'When a platform changes its rules, we fix it. New versions pop up inside the Shortcut and are free throughout your card year.'],
    ['Your Own Licence, a Full Year', 'One card is licensed to one device for 365 days from activation. Unactivated cards never expire — start whenever you\'re ready.']
  ],
  S1: 'Supported', S2: 'Photos, images and videos from all platforms above can be saved, and more platforms are being added.',
  S3: 'Please note', S4: 'Zhihu images carry the platform\'s own author credit (that\'s how the originals are); Threads video can be occasionally unstable; Kuaishou Live Photo posts save as still images; very large videos (over ~35 MB) may fail because of a limit in iOS Shortcuts itself.',
  S5: 'Not supported', S6: 'Xiaohongshu · WeChat Channels · Toutiao · Vimeo · Twitch — not supported yet. Please make sure the platforms you use are in the list above before buying.',
  WMG: 'Files are saved exactly as the platform serves them — LU never adds any watermark.',
  WMA: 'Zhihu images carry the platform\'s author credit; logos baked in by creators are part of the original file.',
  O1: '🛒 Place an Order', O2: 'Choose a plan', O3: 'Enter contact & order', O4: 'Pay, then tap "I\'ve Paid"', O5: 'Get your card on the order page',
  O6: '🌍 International buyers: personal QR codes may not accept non-Chinese bank cards — please choose PayPal on the order page. If that doesn\'t work, {contact}.',
  O7: '🌐 Saving from international platforms needs a direct overseas network connection — a mainland-China connection is usually blocked or very slow. Chinese platforms are unaffected.',
  O8: 'WeChat ID or a note so we can reach you (optional)', O9: 'Place Order', O10: 'Placing order…',
  O11: 'Keep your order number safe — it\'s the only key to viewing your card. Your card is issued automatically within minutes once the system confirms your payment.',
  O12: 'Payment channels are being activated: you can place an order now, and the order page will guide you to complete payment.',
  O13: 'Payment channels are being activated: after ordering, please follow the order page to complete payment.',
  CONTACT_LINK: 'contact the seller',
  V1: '🇨🇳 Domestic', V2A: 'All Chinese platforms above included', V2B: 'Douyin · Kuaishou · Weibo · Xigua · Zhihu & more',
  V3: '🌍 Overseas', V4A: 'All international platforms above included', V4B: 'YouTube · TikTok · Instagram · X & more',
  V5: '👑 Universal', V6A: 'Every platform, Chinese + international', V6B: 'Everything in one — no upgrade difference to pay later', V7: 'Best value',
  L1: '🔍 Find My Order', L2: 'Order number, e.g. LU20261202-XXXXXX', L3: 'The contact you entered when ordering (WeChat ID / note)',
  L4: 'Look Up Order', L5: 'Your order number + the contact from your order is all it takes to recover your order page and card.',
  L6: 'Searching…', L8: '✅ Order found · Status: {status}', L9: 'Open My Order Page',
  L10: 'We couldn\'t find that order. Please check the order number and contact, or contact the seller.', L11: 'Network error — please try again.',
  STAT: { pending: 'Awaiting payment', paid: 'Paid — awaiting card', issued: 'Card issued', cancelled: 'Cancelled' },
  F0: '📖 Please Read · FAQ',
  FAQ: [
    ['📌 Read this first', 'Pick the right plan: Domestic covers Chinese platforms only, Overseas covers international platforms only, Universal covers everything. Saving from international platforms needs a direct overseas connection. One card works on one device; a card runs 365 days from activation and never expires before it.'],
    ['How do I activate after buying?', 'Paste the card code from your order page into the box at the top of the Shortcut and run it once — that\'s the activation. You won\'t need to enter it again.'],
    ['Can I save from YouTube / Instagram on a mainland-China network?', 'Your phone downloads directly from the platform — mainland networks are usually blocked or very slow. Please use it on a network that can reach those platforms normally. Chinese platforms are unaffected.'],
    ['How long a video can I save?', 'There\'s no fixed time limit. iOS Shortcuts struggles with very large files, though — videos over about 35 MB may fail. It\'s about file size, not duration.'],
    ['Do I need to re-activate when the Shortcut updates?', 'No. Just install the new version when prompted — your card and its expiry date carry over.'],
    ['How many devices can one card cover? What happens at expiry?', 'One card, one device. To switch devices, contact the seller to unbind it, then activate on the new one. When it expires, order again on this page to renew, or contact the seller.']
  ],
  C1: '💬 Contact the seller on WhatsApp', C2: '💁 Contact the Seller', C3: '🏪 Seller\'s Shop', C4: 'LU Saver · Annual Card',
  C5: '✅ WeChat ID copied', C6: 'Open WeChat → tap ＋ (top right) → Add Contacts → paste and search', C7: 'Close',
  C8: 'Can\'t add it? Try the {contact}', C8LINK: 'backup contact page',
  VD1: '🎬 Video Tutorials', VD2: 'Installation: Add the Shortcut & Activate Your Card', VD3: 'How to Use: Save Photos, Videos & Text',
  VD4: '▶ Watch the Tutorial', VD5A: 'Install', VD5B: 'Use',
  E1: 'Too many orders in a short time — please try again shortly.', E2: 'Invalid plan selected — please choose again.', E3: 'Couldn\'t place the order — please try again.',
  E4: 'Too many lookups in a short time — please try again shortly.', E6: 'Order not found.',
  D1: '📲 LU Saver · Annual Card',
  D2: 'Order: {orderNo} · Plan: {tierLabel}', D3: 'Total: ¥{amount}',
  D4: '📋 Copy Order Number', D5: 'Please screenshot this page. With your order number + contact, you can recover your card anytime on the buy page.',
  D6: ['Ordered', 'Paid', 'Card appears here'],
  D7A: 'Order number copied', D7B: 'Copy failed — please long-press the order number to copy it manually',
  D8: 'Awaiting payment · Choose how to pay',
  PM: { wechat: 'WeChat Pay', alipay: 'Alipay', paypal: 'PayPal' },
  PMS: { wechat: 'WeChat Pay', alipay: 'Alipay', paypal: 'PayPal' },
  D10: 'Scan with WeChat to pay ¥{amount}, then tap the button below',
  D11: '🌍 WeChat linked to a non-Chinese bank card can\'t pay personal QR codes — switch to PayPal, or {contact}',
  D12: 'WeChat Pay is temporarily unavailable — please {contact} to pay, or choose another method.',
  D13: 'Scan with Alipay to pay ¥{amount}, then tap the button below',
  D14: 'Alipay is temporarily unavailable — please {contact} to pay, or choose another method.',
  D15BTN: 'Pay with PayPal',
  D15: 'Amount due ¥{amount} (just pay the equivalent in your currency in PayPal), then come back to this page and tap the button below',
  D16: 'PayPal is temporarily unavailable — please {contact} to pay, or choose another method.',
  D17: 'I\'ve Paid',
  D18: '💡 After paying, stay on this page — your card appears automatically once your payment is confirmed. Don\'t close this page; no need to refresh.',
  D19: '⏳ Payment noted — your card is being issued',
  D20: 'Paid via: {method}. The system is verifying your payment.',
  D21: '💡 This page refreshes itself every 5 seconds — please don\'t close it. When your card appears, paste it into the Shortcut to activate, and keep your order number safe.',
  D22: '✅ Your Annual Card Code', D23: 'Tap to Copy the Card Code',
  D24A: 'Card code copied', D24B: 'Copy failed — please long-press the card code to copy it manually',
  D25: '📥 Next: Add the Shortcut', D26: '📥 Tap to Add the Shortcut',
  D27: 'Tap the button above to add the Shortcut to the Shortcuts app.',
  D28: 'Come back to this page and copy your card code above.',
  D29: 'Open the Shortcut, paste the card code into the box at the top, and run it once to activate (365 days from activation; never expires before it).',
  D30: 'For the Shortcut download link, tap "Contact the Seller" below and ask the seller.',
  D31: 'How to use: open the Shortcut, paste the card code into the box at the top, and run it once to activate (365 days from activation; never expires before it).',
  D32: 'This order has been cancelled', D33: 'To buy, please place a new order on the buy page, or contact the seller.',
  D34A: 'Questions?',
  N1: 'We can\'t find this order',
  N2: 'Please check the order number is complete (it\'s the code in your order page\'s address), or go back to the {buypage} and order again.',
  BUY_PAGE_LINK: 'buy page'
}
};
// 语言切换控件（中 | EN）：点击写 lu_lang cookie（1 年）并整页刷新，服务端按新语言重渲染
function langToggleHtml(lang) {
  return '<div class="langrow"><span class="langsw"><button data-l="zh"' + (lang === 'zh' ? ' class="on"' : '') + ' onclick="setLang(\'zh\')">中</button><button data-l="en"' + (lang === 'en' ? ' class="on"' : '') + ' onclick="setLang(\'en\')">EN</button></span></div>';
}
const LANG_JS = 'function setLang(l){try{document.cookie="lu_lang="+l+"; Path=/; Max-Age=31536000; SameSite=Lax"}catch(e){}location.reload()}';
// WhatsApp 只给海外买家看（2026-12-16 Jn）：中国时区（上海/重庆）⇒ 国内 ⇒ 一律隐藏，不看页面语言；
// 非中国时区 ⇒ 海外 ⇒ 显示（海外华人中文页也显示）；时区拿不到才退回语言判定（英文页 ⇒ 海外）。
function waGateJs(lang) {
  return 'var LU_LANG="' + lang + '";function waGate(){try{var tz="";try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch(e){}var overseas;if(tz==="Asia/Shanghai"||tz==="Asia/Chongqing")overseas=false;else if(tz)overseas=true;else overseas=(LU_LANG==="en");var els=document.querySelectorAll(".waGate");for(var i=0;i<els.length;i++)els[i].style.display=overseas?"":"none"}catch(e){}}';
}
// 服务端 geo 判定（/contact 用）：反代/CDN 国家头能确认时直接决定下不下发 WhatsApp 卡；
// 确认不了返回 null，页面带 waGate 客户端判定（时区）兜底，默认隐藏、判定为海外才显示。
function overseasOf(req) {
  try {
    const h = (req && req.headers) || {};
    const keys = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code', 'x-country', 'x-geo-country', 'x-appengine-country'];
    for (const k of keys) {
      const v = String(h[k] || '').trim().toUpperCase();
      if (!v || v === 'XX' || v === 'T1') continue;
      if (v === 'CN' || v === 'CHN') return false;
      if (/^[A-Z]{2,3}$/.test(v)) return true;
    }
  } catch (e) {}
  return null;
}
function wxModalHtml(lang) {
  const S = BUY_STR[lang];
  return '<div class="wxmask" id="wxMask" onclick="if(event.target===this)wxClose()"><div class="wxbox"><div class="wxtitle">' + S.C5 + '</div><div class="wxid" onclick="wxSel(this)">Yelan516_</div><div class="wxsteps">' + S.C6 + '</div><button class="btn" style="margin:16px 0 6px" onclick="wxClose()">' + S.C7 + '</button><div class="tip">' + S.C8.replace('{contact}', '<a href="/contact">' + S.C8LINK + '</a>') + '</div></div></div>';
}
const WX_JS = 'function wxCopy(){var t="Yelan516_";function open(){document.getElementById("wxMask").classList.add("open")}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}document.body.removeChild(ta);open()}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(open).catch(fb)}else fb()}'
  + 'function wxClose(){document.getElementById("wxMask").classList.remove("open")}'
  + 'function wxSel(el){try{var r=document.createRange();r.selectNodeContents(el);var s=window.getSelection();s.removeAllRanges();s.addRange(r)}catch(e){}}';
// ===== 购买页「为什么选 LU」优势卡（只写已验证的卖点；不承诺原画质/无水印，不宣传实况伴侣 App）=====
function advHtml(lang) {
  return '<div class="adv">' + BUY_STR[lang].ADV.map(function (a) { return '<div class="advcard"><div class="at">' + a[0] + '</div><div class="ad">' + a[1] + '</div></div>'; }).join('') + '</div>';
}
// ===== 视频教程区（规格 §4）：按当前语言选源（中文→B站、英文→YouTube），不跨语言兜底；
// 对应 URL 为空 ⇒ 该条不渲染；两条都空 ⇒ 整区不渲染。URL 解析不出视频 ID ⇒ 降级为链接按钮 =====
function ytEmbedUrl(u) {
  const s = String(u || '');
  if (/youtube-nocookie\.com\/embed\//.test(s)) return s;
  const m = s.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{6,})/);
  return m ? 'https://www.youtube-nocookie.com/embed/' + m[1] : '';
}
function biliEmbedUrl(u) {
  const s = String(u || '');
  if (/player\.bilibili\.com\//.test(s)) return s;
  const m = s.match(/BV[0-9A-Za-z]{8,}/);
  return m ? 'https://player.bilibili.com/player.html?bvid=' + m[0] + '&page=1&autoplay=0&danmaku=0' : '';
}
function videoSectionHtml(lang) {
  const S = BUY_STR[lang];
  const lc = data.linkCfg || {};
  const defs = lang === 'en'
    ? [{ u: lc.videoInstallYt, t: S.VD2, tag: S.VD5A, emb: ytEmbedUrl }, { u: lc.videoUsageYt, t: S.VD3, tag: S.VD5B, emb: ytEmbedUrl }]
    : [{ u: lc.videoInstallBili, t: S.VD2, tag: S.VD5A, emb: biliEmbedUrl }, { u: lc.videoUsageBili, t: S.VD3, tag: S.VD5B, emb: biliEmbedUrl }];
  const items = [];
  for (const d of defs) {
    const u = String(d.u || '').trim();
    if (!u) continue;
    const e = d.emb(u);
    const body = e
      ? '<div class="vwrap"><iframe src="' + e + '" allowfullscreen="allowfullscreen" scrolling="no" frameborder="0"></iframe></div>'
      : '<a class="btn" href="' + u + '" target="_blank" rel="noopener">' + S.VD4 + '</a>';
    items.push('<div class="vtitle"><span class="vtag">' + d.tag + '</span>' + d.t + '</div>' + body);
  }
  if (!items.length) return '';
  return '<div class="card"><div class="sect">' + S.VD1 + '</div>' + items.join('') + '</div>';
}
// ===== 展示页统一组件样式（ytfix28）：/buy、/claim、/update 共用同一套语言——暖色渐变底、
// 毛玻璃白卡、粉彩平台砖、黑色胶囊按钮、 eyebrow+大标题的分区体系（与购买页定稿一致）。
// BUY_STYLE 保持原样不动：订单页 / 未找到页 / 后台仍用它，行为零变化。
const PAGE_STYLE = '*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;color:#20222a;background:linear-gradient(160deg,#FFF6EC,#FDEFF6 45%,#EEF6FF);min-height:100vh}.wrap{max-width:1060px;margin:0 auto;padding:0 20px 70px}.wrap.nw{max-width:580px;padding-top:30px}nav{display:flex;align-items:center;padding:20px 4px 0}.logo{width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,#FFAB5F,#FF6FAE);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:15px;flex:0 0 auto}.brand{font-weight:800;font-size:18px;margin-left:11px}nav [data-mk]{margin-left:auto;display:flex;gap:24px}nav a.nl{color:#5b6472;text-decoration:none;font-weight:600;font-size:14.5px}.langrow{display:flex;align-items:center;margin-left:16px}.langsw{display:inline-flex;background:rgba(255,255,255,.88);border:1.5px solid #e4eaf2;border-radius:999px;padding:3px}.langsw button{border:0;background:transparent;padding:5px 15px;border-radius:999px;font-size:13px;font-weight:700;color:#5f666e;cursor:pointer;font-family:inherit}.langsw button.on{background:#17181c;color:#fff}.hero{text-align:center;padding:54px 10px 8px}.eyebrow{display:inline-block;background:#fff;border:1px solid #F3D9E8;color:#B03A78;font-weight:700;font-size:13px;padding:6px 14px;border-radius:999px}.hero h1{font-size:46px;line-height:1.22;margin:20px 0 14px;letter-spacing:-.01em;font-weight:800}.grad{background:linear-gradient(92deg,#E53917,#F0562F 55%,#E88BB8);-webkit-background-clip:text;background-clip:text;color:transparent}.hero .sub{font-size:17px;line-height:1.75;color:#5b6472;max-width:640px;margin:0 auto}.cta{display:flex;gap:14px;justify-content:center;margin-top:26px;flex-wrap:wrap}.btn{display:inline-block;background:#20222a;color:#fff;border:0;font-size:16px;font-weight:700;padding:13px 30px;border-radius:999px;cursor:pointer;text-decoration:none;font-family:inherit;text-align:center}.btn-main{box-shadow:0 10px 24px rgba(32,34,42,.22)}.btn-ghost{background:rgba(255,255,255,.85);color:#20222a;border:1.5px solid #EAD9E4}.btn.blk{display:block;width:100%;margin:18px 0 10px;padding:15px;font-size:17px}.btn:disabled{background:#cfd4dc;box-shadow:none}.hero-note{margin-top:16px;font-size:13.5px;color:#8a919c}.stage{margin:44px auto 0;max-width:340px;text-align:left}.phone{background:#17181c;border-radius:44px;padding:12px;box-shadow:0 30px 60px rgba(90,50,80,.28)}.screen{background:linear-gradient(170deg,#FFF6EC,#FDEFF6 55%,#EEF6FF);border-radius:34px;overflow:hidden}.notch{width:110px;height:22px;background:#17181c;border-radius:0 0 14px 14px;margin:0 auto}.vid{margin:16px 16px 0;height:170px;border-radius:18px;background:linear-gradient(140deg,#FFD3E6,#CDEFFA 60%,#D8F5E3);display:flex;align-items:center;justify-content:center}.play{width:52px;height:52px;border-radius:50%;background:rgba(23,24,28,.85);color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;padding-left:3px}.cap{margin:12px 18px 0;font-size:13px;color:#5b6472;line-height:1.6}.sheet{margin:16px 12px 12px;background:#fff;border-radius:20px;padding:10px 6px;box-shadow:0 10px 26px rgba(120,80,110,.14)}.srow{display:flex;align-items:center;gap:12px;padding:11px 14px;font-size:15px;font-weight:600}.srow.lu{background:#FFF3E4;border-radius:14px}.srow.dim{color:#9aa1ab;font-weight:500}.ic{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,#FFAB5F,#FF6FAE);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex:0 0 auto}.toast{margin:0 12px 14px;background:#17181c;color:#fff;border-radius:14px;padding:12px;font-size:14px;font-weight:700;text-align:center}section{margin-top:64px}.sec-eyebrow{text-align:center;color:#B03A78;font-weight:800;font-size:13px;letter-spacing:.14em}section h2{font-size:29px;text-align:center;margin:10px 0 8px;letter-spacing:-.01em;font-weight:800}.sec-sub{text-align:center;color:#5b6472;font-size:15px;margin:0 auto 30px;max-width:560px;line-height:1.7}.modes{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}.mode{background:rgba(255,255,255,.85);border:1px solid rgba(255,255,255,.7);border-radius:20px;padding:20px 18px;box-shadow:0 8px 22px rgba(190,120,160,.10)}.mode .e{font-size:26px}.mode .mn{font-weight:800;font-size:16.5px;margin:10px 0 5px}.mode .md{font-size:13.5px;color:#5b6472;line-height:1.65}.group-h{display:flex;align-items:baseline;gap:12px;margin:34px 0 16px}.group-h .gt{font-size:20px;font-weight:800}.group-h .gn{font-size:13px;color:#8a919c;font-weight:600}.plat-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.plat{border-radius:20px;padding:16px 18px 14px;border:1px solid rgba(255,255,255,.75)}.t-pink{background:#FFE9F3}.t-yellow{background:#FFF6D8}.t-sky{background:#E4F4FD}.t-mint{background:#E4F8EC}.t-lav{background:#EFEAFB}.t-peach{background:#FFEEDD}.plat .n{display:flex;align-items:center;gap:9px;font-weight:800;font-size:16.5px}.dot{width:11px;height:11px;border-radius:50%;flex:0 0 auto}.q{margin-left:auto;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;background:rgba(255,255,255,.75);color:#5b6472}.q.b4k{background:linear-gradient(92deg,#F6C445,#E9A319);color:#4a3200}.q.bhd{background:#DFF3E4;color:#0A6635}.b2k{background:#DCEFFF;color:#0756a8}.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}.chip{background:rgba(255,255,255,.82);border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600;color:#3c4350}.chip.live{background:#20222a;color:#fff}.pd{font-size:12.5px;color:#7c8494;margin-top:9px;line-height:1.6}.strip{border-radius:18px;padding:15px 20px;font-size:14.5px;line-height:1.7;margin-top:16px}.strip.green{background:#EAF7EF;color:#175c2e}.strip.amber{background:#FFF6E8;color:#7a5b12}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.stepc{background:rgba(255,255,255,.85);border-radius:20px;padding:22px;box-shadow:0 8px 22px rgba(190,120,160,.10)}.num{width:34px;height:34px;border-radius:50%;background:#20222a;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:16px}.stepc h3{margin:14px 0 6px;font-size:17px}.stepc p{margin:0;color:#5b6472;font-size:14px;line-height:1.7}.card{background:rgba(255,255,255,.88);border-radius:24px;padding:28px;box-shadow:0 14px 34px rgba(190,120,160,.12);margin-top:26px}.sect{font-size:17px;font-weight:800;margin:0 0 14px}.sect::before{content:"";display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:linear-gradient(135deg,#FF99C9,#FF6FAE)}.tiers{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:8px}.tier{background:#fff;border:2px solid #F0E4EC;border-radius:22px;padding:24px;position:relative;cursor:pointer}.tier.hot{border-color:#F0562F;background:linear-gradient(170deg,#FFF,#FFF7EF)}.tier.on{border-color:#17181c;box-shadow:0 12px 28px rgba(32,34,42,.14)}.tier .tag{position:absolute;top:-13px;right:18px;background:linear-gradient(92deg,#E53917,#F0562F);color:#fff;font-size:12px;font-weight:800;padding:4px 12px;border-radius:999px}.tier .tn{font-weight:800;font-size:17px}.tier .tp{font-size:32px;font-weight:800;color:#E53917;margin:8px 0 2px}.tier .tp small{font-size:13px;color:#8a919c;font-weight:600}.tier ul{list-style:none;padding:0;margin:14px 0 20px}.tier li{font-size:14px;color:#4b5563;padding:5px 0 5px 24px;position:relative;line-height:1.55}.tier li::before{content:"✓";position:absolute;left:2px;color:#0A6635;font-weight:800}.tbtn{display:block;text-align:center;background:#F4EEF2;color:#20222a;font-weight:700;padding:11px;border-radius:999px;font-size:15px}.tier.hot .tbtn{background:#20222a;color:#fff}.steps4{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:2px 0 14px}.stp{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#3c4350;background:#f4f7fb;border-radius:999px;padding:5px 12px 5px 6px}.stp i{font-style:normal;background:#17181c;color:#fff;width:19px;height:19px;border-radius:50%;text-align:center;line-height:19px;font-size:11.5px}.sarr{color:#5f666e;font-weight:700;font-size:13px}.oversea{background:#fff6e8;border:1px solid #ffe1ae;border-radius:16px;padding:12px 15px;font-size:13px;line-height:1.75;color:#7a5b12;margin:14px 0}.oversea a{color:#b97e0a;font-weight:700}input,select{width:100%;font-size:16px;padding:13px 15px;border:1.5px solid #dde4ee;border-radius:14px;background:#fbfcfe;outline:none;font-family:inherit}input:focus,select:focus{border-color:#87D7F5;background:#fff;box-shadow:0 0 0 3px rgba(7,114,229,.15)}select{margin-bottom:10px}.tip{color:#5f666e;font-size:13px;line-height:1.75}.tip a{color:#0772E5;font-weight:600}.hint{background:#F2F8FF;border:1px solid #CDEFFA;border-radius:14px;padding:11px 14px;font-size:13px;line-height:1.7;color:#33506e;margin:12px 0}.hint a{color:#0772E5;font-weight:600}.keybox{font-size:21px;font-weight:800;letter-spacing:1px;background:linear-gradient(135deg,#FFE3F0,#E4DFFF);border:2px dashed #FF99C9;border-radius:16px;padding:18px;text-align:center;word-break:break-all;margin:14px 0;color:#20222a}.mascot{float:right;width:96px;height:96px;object-fit:cover;border-radius:20px;box-shadow:0 10px 24px rgba(244,114,182,.25);margin:2px 0 10px 14px}.badge{display:inline-flex;align-items:center;gap:7px;background:#EEF6FF;color:#33506e;font-size:12.5px;font-weight:700;border-radius:999px;padding:6px 13px;margin-bottom:12px}.badge i{width:7px;height:7px;border-radius:50%;background:#0A6635;flex:0 0 auto}.heroT{font-size:27px;font-weight:800;margin:0 0 6px;line-height:1.3}.brandsub{font-size:13.5px;color:#5b6472;line-height:1.7}.flow{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:13px 0 2px}.flow span{background:#f4f7fb;border-radius:999px;padding:6px 13px;font-size:13px;font-weight:700;color:#3c4350}.flow b{color:#5f666e;font-weight:700;font-size:13px}.note{font-size:15px;line-height:1.75;margin-top:12px}.vtitle{font-size:14.5px;font-weight:800;margin:16px 0 8px;display:flex;align-items:center;gap:8px}.vtitle:first-of-type{margin-top:2px}.vtag{font-size:11px;font-weight:800;color:#fff;background:linear-gradient(92deg,#E53917,#F0562F);border-radius:6px;padding:2px 8px;flex:0 0 auto}.vwrap{position:relative;aspect-ratio:16/9;width:100%;border-radius:14px;overflow:hidden;background:#000}.vwrap iframe{position:absolute;inset:0;width:100%;height:100%;border:0}.news{background:rgba(255,255,255,.85);border-radius:20px;padding:8px 24px;box-shadow:0 8px 22px rgba(190,120,160,.10)}.news .item{display:flex;gap:16px;padding:16px 0;border-bottom:1px solid #F3E6EF;align-items:baseline}.news .item:last-child{border-bottom:0}.news .v{flex:0 0 auto;background:#20222a;color:#fff;font-size:12px;font-weight:800;padding:4px 10px;border-radius:8px}.news .nt{font-weight:700;font-size:15px}.news .nd{color:#5b6472;font-size:13.5px;margin-top:2px;line-height:1.6}.faq{max-width:760px;margin:0 auto}.faq .q{background:rgba(255,255,255,.85);border-radius:16px;padding:18px 22px;margin-bottom:12px;box-shadow:0 6px 18px rgba(190,120,160,.08)}.faq .q h3{margin:0 0 6px;font-size:16px}.faq .q p{margin:0;color:#5b6472;font-size:14px;line-height:1.75}.foot{text-align:center;color:#8a919c;font-size:13px;line-height:2.1;margin-top:56px}.foot a{color:#0772E5;font-weight:600;text-decoration:none}.wa{display:inline-block;background:linear-gradient(92deg,#25d366,#1eb85c);color:#fff;font-weight:700;font-size:14px;padding:9px 20px;border-radius:999px;text-decoration:none;box-shadow:0 6px 16px rgba(37,211,102,.3)}.foot a.wa{color:#fff}.wxmask{position:fixed;inset:0;background:rgba(27,30,36,.5);z-index:60;display:none;align-items:center;justify-content:center;padding:22px}.wxmask.open{display:flex}.wxbox{background:#fff;border-radius:22px;padding:26px 22px 20px;max-width:360px;width:100%;text-align:center;box-shadow:0 18px 44px rgba(60,80,140,.28)}.wxtitle{font-size:18px;font-weight:800}.wxid{font-size:21px;font-weight:800;letter-spacing:.5px;border:2px dashed #FF99C9;background:linear-gradient(135deg,#FFF0F7,#EEF6FF);border-radius:14px;padding:13px 10px;margin:14px 0 12px;word-break:break-all;cursor:pointer}.wxsteps{text-align:left;font-size:14px;line-height:1.95;color:#4b5563;background:#f5f8fc;border-radius:12px;padding:10px 14px}.wxbox .btn{display:block;width:100%}@media(max-width:900px){.modes{grid-template-columns:repeat(2,1fr)}.plat-grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:640px){.hero h1{font-size:33px}.modes,.plat-grid,.steps,.tiers{grid-template-columns:1fr}nav a.nl{display:none}section{margin-top:48px}.card{padding:22px 18px}.news .item{flex-direction:column;gap:6px}}body.buy{background:linear-gradient(180deg,#FFF6EC 0%,#FDEFF6 48%,#EEF6FF 100%);background-attachment:fixed}section{scroll-margin-top:92px}nav.buy-nav{position:sticky;top:12px;z-index:50;padding:10px 14px;border-radius:99px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.9);backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);box-shadow:0 10px 30px rgba(140,90,140,.14);margin-top:14px}nav.buy-nav [data-mk]{gap:20px}nav.buy-nav a.nl{font-weight:600;white-space:nowrap;padding:4px 2px}nav.buy-nav a.nl:hover{color:#20222a}.lu-mark{position:relative;display:inline-flex;align-items:center;justify-content:center;width:31px;height:21px;margin-left:9px;vertical-align:middle;transform:translateY(-2px);border-radius:7px 7px 7px 2px;color:#fff;font-size:10.5px;font-weight:900;letter-spacing:.04em;background:linear-gradient(135deg,#ff7ab6 0%,#b18cff 52%,#4f9dff 100%);box-shadow:0 5px 13px rgba(240,81,143,.30),inset 0 1px 0 rgba(255,255,255,.55)}.lu-mark.sm{width:26px;height:18px;font-size:9px;margin-left:7px;border-radius:6px 6px 6px 2px}.hero h1 .lu-mark{width:40px;height:27px;font-size:13px;margin-left:12px;border-radius:9px 9px 9px 3px}.lu-sign{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:12px;color:rgba(32,34,42,.55);font-weight:700;letter-spacing:.06em}.lu-sign .lu-mark{margin:0;transform:none}.plat-panel{margin-top:18px;padding:24px 24px 22px;background:rgba(255,255,255,.85);border:1px solid rgba(32,34,42,.08);border-radius:22px;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 12px 34px rgba(140,90,140,.08)}.plat-panel .group-h{margin:0 2px 18px}.group-h h3{font-size:20px;font-weight:800;letter-spacing:-.01em;margin:0}.icon-grid{display:flex;flex-wrap:wrap;justify-content:center;gap:22px 18px;max-width:760px;margin:0 auto}.icon-grid .app-tile{flex:0 1 calc((100% - 36px)/3)}.app-tile{border:none;background:none;cursor:pointer;font:inherit;color:#20222a;display:flex;flex-direction:column;align-items:center;gap:9px;padding:12px 4px 9px;border-radius:24px;-webkit-tap-highlight-color:transparent;transition:background .2s ease,transform .2s ease,box-shadow .2s ease}.app-icon{position:relative;width:84px;height:84px;border-radius:22px;flex:none;display:flex;align-items:center;justify-content:center;background:#fff;box-shadow:0 13px 28px rgba(32,34,42,.20),0 3px 8px rgba(32,34,42,.10);transition:transform .18s ease,box-shadow .18s ease}.app-icon::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.55),inset 0 1px 0 rgba(255,255,255,.75)}.app-icon img{width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit}.app-icon.glyph-tile svg{width:40px;height:40px}.app-name{font-size:13px;font-weight:600;color:#5b6472;text-align:center;line-height:1.3}.tile-badge{position:absolute;z-index:2;top:-8px;right:-11px;font-size:10.5px;font-weight:800;padding:2px 7px;border-radius:99px;box-shadow:0 4px 10px rgba(32,34,42,.18);white-space:nowrap;border:1.5px solid rgba(255,255,255,.92)}.tile-badge.b4k,.detail-badge.b4k{color:#231a00;background:linear-gradient(92deg,#ffe9a8,#f5b93f)}.tile-badge.bhd,.detail-badge.bhd{color:#fff;background:linear-gradient(92deg,#35b06a,#0A6635)}.b2k{color:#fff;background:linear-gradient(92deg,#38b6c9,#0772E5)}.tile-badge.bsd,.detail-badge.bsd{color:#fff;background:#9aa0ad}@media(hover:hover){.app-tile:hover{background:rgba(255,255,255,.58);transform:translateY(-2px);box-shadow:0 14px 30px rgba(140,90,140,.12)}.app-tile:hover .app-icon{transform:translateY(-3px) scale(1.045)}}.app-tile.selected{background:rgba(255,255,255,.76);box-shadow:0 16px 34px rgba(140,90,140,.15),inset 0 0 0 1px rgba(255,255,255,.9)}.app-tile.selected .app-icon{transform:scale(1.06);box-shadow:0 0 0 3px #fff,0 0 0 6px #ff7ab6,0 18px 36px var(--glow,rgba(240,81,143,.32))}.app-tile.selected .app-name{color:#20222a;font-weight:800}.plat-detail{margin-top:20px;padding:20px 22px 18px;background:rgba(255,255,255,.85);border:1px solid rgba(32,34,42,.08);border-radius:22px;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 12px 34px rgba(140,90,140,.08)}.detail-head{display:flex;align-items:center;gap:12px}.detail-name{font-size:19px;font-weight:800;letter-spacing:-.01em}.detail-badge{font-size:11px;font-weight:800;padding:2.5px 9px;border-radius:99px}.detail-icon{position:relative;width:48px;height:48px;border-radius:13px;flex:none;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#fff;box-shadow:0 9px 20px rgba(32,34,42,.18),inset 0 0 0 1px rgba(255,255,255,.6)}.detail-icon img{width:100%;height:100%;display:block;object-fit:cover}.detail-icon svg{width:28px;height:28px}.detail-head .lu-mark{margin-left:auto}.plat-detail .chips{margin-top:12px}.plat-detail .chip{font-size:12.5px;padding:4px 11px}.detail-q{margin-top:10px;font-size:13.5px;color:#5b6472}@media(max-width:640px){nav.buy-nav{gap:8px;padding:8px 12px}nav.buy-nav .brand{display:none}nav.buy-nav [data-mk]{display:flex;gap:14px;overflow-x:auto;scrollbar-width:none}nav.buy-nav [data-mk]::-webkit-scrollbar{display:none}nav.buy-nav a.nl{display:block;font-size:13.5px}.langrow{margin-left:8px}.plat-panel{padding:20px 14px 18px}.icon-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 4px;max-width:none}.icon-grid .app-tile{flex:none}.app-tile{padding:9px 1px 7px;border-radius:20px}.app-icon{width:64px;height:64px;border-radius:17px}.app-name{font-size:12px}.tile-badge{right:-8px}.plat-detail{padding:17px 16px 15px}}.eyebrow{position:relative}.eyebrow .lu-mark{position:absolute;top:-11px;right:-18px;margin:0;transform:none}.hero h1{position:relative;width:fit-content;max-width:calc(100% - 52px);margin-left:auto;margin-right:auto}.hero h1 .lu-mark{position:absolute;top:-14px;right:-48px;margin:0;transform:none}section h2{position:relative;width:fit-content;max-width:calc(100% - 46px);margin-left:auto;margin-right:auto}section h2 .lu-mark{position:absolute;top:-11px;right:-40px;margin:0;transform:none}.group-h h3,.tier .tn,.promo-name{position:relative;width:fit-content}.group-h h3{margin-right:26px}.group-h h3 .lu-mark,.tier .tn .lu-mark,.promo-name .lu-mark{position:absolute;top:-9px;right:-33px;margin:0;transform:none}.detail-head{position:relative}.detail-head .lu-mark{position:absolute;top:-13px;right:-9px;margin:0;transform:none}.heroT{position:relative;width:fit-content;max-width:calc(100% - 46px)}.heroT .lu-mark{position:absolute;top:-11px;right:-40px;margin:0;transform:none}.sect{position:relative;width:fit-content}.sect .lu-mark{position:absolute;top:-9px;right:-33px;margin:0;transform:none}.promo{display:flex;gap:22px;align-items:center;padding:26px 28px;text-align:left;margin-top:0}.promo-main{flex:1;min-width:0}.promo-name{font-size:21px;font-weight:800;letter-spacing:-.01em}.promo-desc{margin-top:7px;color:#5b6472;font-size:14.5px;line-height:1.55}.promo .chips{margin-top:13px}.promo .chip{font-size:12.5px;padding:4px 11px}.promo-side{flex:none;text-align:center}.promo-price{font-size:30px;font-weight:800;line-height:1.1}.promo-price small{font-size:14px;font-weight:600;color:#5b6472}.promo-price-note{font-size:12px;color:#8a919c;margin:3px 0 13px}.promo .btn{display:inline-block;text-decoration:none;white-space:nowrap}.promo .btn.btn-soon,.promo .btn.btn-soon:disabled{background:rgba(32,34,42,.09);color:rgba(32,34,42,.45);cursor:default;border:1px solid rgba(32,34,42,.08);box-shadow:none}.promo-note{margin-top:14px;font-size:12.5px;color:#8a919c;text-align:center}.shop-tiles{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}.shop-tile{display:flex;align-items:center;gap:8px;padding:8px 14px 8px 8px;border-radius:14px;background:rgba(255,255,255,.72);border:1px solid rgba(32,34,42,.08);font-size:14px;font-weight:700;box-shadow:0 6px 16px rgba(140,90,140,.10)}.shop-tile .dot-ic{width:30px;height:30px;border-radius:9px;flex:none;color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900;box-shadow:inset 0 1px 0 rgba(255,255,255,.4)}.shop-tile .dot-ic.wide{width:auto;padding:0 7px;font-size:11px}.sister-ic{width:76px;height:76px;border-radius:21px;flex:none;background:#FF2442;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.15;font-weight:900;font-size:19px;letter-spacing:.02em;box-shadow:0 16px 34px rgba(255,36,66,.32),inset 0 1px 0 rgba(255,255,255,.45)}.sister-ic{overflow:hidden}.sister-ic img{width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit}.sister-ic small{font-size:10px;font-weight:800;letter-spacing:.34em;margin-left:.34em;opacity:.92}@media(max-width:640px){.promo{flex-direction:column;align-items:stretch;padding:22px 20px;gap:16px}.promo-side{text-align:left;display:flex;align-items:center;gap:16px}.promo-price-note{margin:3px 0 0}.promo .btn{margin-left:auto}.sister-ic{width:64px;height:64px;border-radius:18px;font-size:16px}}span.lu-mark{width:23px!important;height:15px!important;margin-left:7px;font-size:7.5px!important;line-height:1!important;font-weight:800;letter-spacing:.05em;border-radius:5px 5px 5px 2px;color:rgba(255,255,255,.95)!important;background:linear-gradient(135deg,rgba(255,183,213,.80) 0%,rgba(196,181,253,.72) 52%,rgba(147,197,253,.80) 100%)!important;opacity:.78!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.45)}span.lu-mark.sm{width:19px!important;height:13px!important;margin-left:6px;font-size:6.5px!important;border-radius:4px 4px 4px 2px}.hero h1{max-width:calc(100% - 40px)}.hero h1 span.lu-mark{width:29px!important;height:19px!important;margin-left:9px;font-size:9px!important;border-radius:6px 6px 6px 2px;top:-10px;right:-37px}section h2,.heroT{max-width:calc(100% - 34px)}section h2 .lu-mark,.heroT .lu-mark{top:-8px;right:-31px}.eyebrow .lu-mark{top:-8px;right:-31px}.group-h h3{margin-right:20px}.group-h h3 .lu-mark,.tier .tn .lu-mark,.promo-name .lu-mark,.sect .lu-mark{top:-7px;right:-27px}.detail-head .lu-mark{top:-10px;right:-7px}body.buy{font-family:-apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Hiragino Sans GB\",\"Microsoft YaHei\",\"Noto Sans SC\",\"Helvetica Neue\",Arial,sans-serif;font-size:16px;line-height:1.6;letter-spacing:0;-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility}body.buy ::selection{background:rgba(255,122,182,.32)}body.buy p{text-wrap:pretty}body.buy .wrap{padding:0 20px 96px}body.buy .brand{font-size:16.5px;letter-spacing:.01em;line-height:1.25}body.buy nav.buy-nav a.nl{font-size:14px;line-height:1.4}body.buy .hero{padding:56px 10px 8px}body.buy .eyebrow{font-size:12.5px;font-weight:600;letter-spacing:.05em;line-height:1.45;padding:6px 15px}body.buy .hero h1{font-size:clamp(33px,5.6vw,52px);line-height:1.24;letter-spacing:0;margin-top:22px;margin-bottom:16px;word-break:keep-all}body.buy .hero .sub{font-size:clamp(15px,2.2vw,17.5px);line-height:1.75;max-width:580px;text-wrap:balance}body.buy .cta{margin-top:30px}body.buy .btn{font-size:15.5px;letter-spacing:.02em;line-height:1.25;padding:13px 30px;white-space:nowrap}body.buy .btn.blk{font-size:16px;padding:15px}body.buy .hero-note{font-size:12.5px;letter-spacing:.03em;line-height:1.7;margin-top:12px}body.buy .stage{margin-top:42px}body.buy .srow{font-size:14px;line-height:1.4}body.buy .cap{font-size:12px;line-height:1.45;letter-spacing:.01em}body.buy .toast{font-size:13.5px;line-height:1.4;letter-spacing:.02em}body.buy section{margin-top:78px}body.buy .sec-eyebrow{font-size:12px;font-weight:700;letter-spacing:.2em;text-indent:.2em;line-height:1.5}body.buy section h2{font-size:clamp(25px,3.8vw,33px);line-height:1.32;letter-spacing:0;margin-top:10px;margin-bottom:10px;word-break:keep-all;text-wrap:balance}body.buy .sec-sub{font-size:15.5px;line-height:1.72;max-width:560px;margin-bottom:30px;text-wrap:balance}body.buy .card{padding:26px}body.buy .modes{grid-template-columns:repeat(4,1fr);gap:12px}body.buy .mode{padding:20px 14px 16px}body.buy .mode .e{font-size:26px;line-height:1.25}body.buy .mode .mn{font-size:15px;font-weight:700;letter-spacing:.02em;line-height:1.4;margin:8px 0 0}body.buy .mode .md{font-size:12.5px;line-height:1.62;margin-top:5px;min-height:3.24em;text-wrap:balance}body.buy .plat-panel .group-h{margin:0 2px 20px;align-items:baseline}body.buy .group-h h3{font-size:20px;line-height:1.35;letter-spacing:.01em}body.buy .group-h span{font-size:13px;line-height:1.5;letter-spacing:.02em}body.buy .app-name{font-size:13px;line-height:1.38;letter-spacing:.01em}body.buy .tile-badge{font-size:10.5px;line-height:1.35;letter-spacing:.03em;padding:2.5px 8px}body.buy .detail-name{font-size:19px;line-height:1.35;letter-spacing:.01em}body.buy .detail-badge{font-size:11px;line-height:1.35;letter-spacing:.04em;padding:3px 10px}body.buy .detail-q{font-size:14px;line-height:1.68;margin-top:12px}body.buy .plat-detail .chips{margin-top:14px}body.buy .chips{gap:6px}body.buy .chip{font-size:12px;line-height:1.4;letter-spacing:.02em;padding:4px 11px}body.buy .plat-detail .chip,body.buy .promo .chip{font-size:12.5px;padding:4.5px 12px}body.buy .strip{font-size:13.5px;line-height:1.68;padding:12px 18px;margin-top:18px;text-wrap:balance}body.buy .strip.amber{margin-top:10px}body.buy .stepc h3{font-size:16.5px;font-weight:700;line-height:1.45;letter-spacing:.01em;margin:14px 0 7px}body.buy .stepc p{font-size:14.5px;line-height:1.72}body.buy .stepc .num{font-size:14.5px}body.buy .tier .tn{font-size:15px;font-weight:700;letter-spacing:.06em;line-height:1.45}body.buy .tier .tp{font-size:40px;line-height:1.12;letter-spacing:-.015em;margin:10px 0 4px;font-variant-numeric:tabular-nums}body.buy .tier .tp .cur,body.buy .promo-price .cur{font-size:.56em;font-weight:700;letter-spacing:0;margin-right:2px}body.buy .tier .tp small{font-size:13.5px;letter-spacing:.03em;margin-left:3px}body.buy .tier .tag{font-size:11.5px;letter-spacing:.05em;line-height:1.45;padding:3.5px 12px}body.buy .tier ul{margin:16px 0 22px;font-size:14px;line-height:1.65}body.buy .tier li{padding:4.5px 0 4.5px 21px;line-height:1.65}body.buy .tier li::before{left:1px;top:4.5px;font-size:13px}body.buy .tbtn{font-size:15px;line-height:1.4;letter-spacing:.02em}body.buy .promo{padding:28px 30px;gap:24px}body.buy .promo-name{font-size:20px;line-height:1.38;letter-spacing:.01em}body.buy .promo-desc{font-size:14.5px;line-height:1.72;margin-top:8px}body.buy .promo .chips{margin-top:14px}body.buy .shop-tiles{margin-top:16px}body.buy .shop-tile{font-size:14px;line-height:1.4;letter-spacing:.01em}body.buy .promo-price{font-size:32px;line-height:1.15;letter-spacing:-.015em;font-variant-numeric:tabular-nums}body.buy .promo-price .plus{font-size:.72em;font-weight:700;margin-right:1px}body.buy .promo-price small{font-size:13.5px;letter-spacing:.03em;margin-left:3px}body.buy .promo-price-note{font-size:12px;line-height:1.6;letter-spacing:.03em;margin:5px 0 14px}body.buy .promo-note{font-size:12.5px;line-height:1.7;letter-spacing:.03em;margin-top:16px}body.buy .sister-ic{line-height:1.2}body.buy .news{padding:8px 28px}body.buy .news .item{gap:16px;padding:16px 0;align-items:flex-start}body.buy .news .v{font-size:12px;letter-spacing:.06em;line-height:1.45;padding:3px 11px;margin-top:2px;white-space:nowrap}body.buy .news .nt{font-size:15px;line-height:1.55}body.buy .news .nd{font-size:14.5px;line-height:1.72;margin-top:2px}body.buy .faq{max-width:780px}body.buy .faq .q{padding:17px 22px}body.buy .faq .q h3{font-size:15.5px;font-weight:700;line-height:1.55;letter-spacing:.01em;margin-bottom:6px}body.buy .faq .q p{font-size:14.5px;line-height:1.78;max-width:780px}body.buy .foot{margin-top:80px;font-size:13px;line-height:1.85;letter-spacing:.02em}body.buy .lu-sign{font-size:12.5px;letter-spacing:.1em;margin-top:14px}body.buy .icon-grid .plat-detail{flex:0 0 100%;width:100%;margin:2px 0}@media(prefers-reduced-motion:reduce){body.buy .app-tile,body.buy .app-icon{transition:none}}@media(max-width:640px){body.buy .wrap{padding:0 16px 76px}body.buy .hero{padding:40px 6px 6px}body.buy .hero h1{font-size:clamp(30px,9vw,38px);line-height:1.28;margin-top:18px;margin-bottom:14px}body.buy .hero .sub{font-size:15px;line-height:1.72;max-width:340px}body.buy .btn{font-size:15px;padding:12px 26px}body.buy .btn.blk{padding:15px}body.buy section{margin-top:58px}body.buy section h2{font-size:24.5px;line-height:1.38;margin-top:8px;margin-bottom:8px}body.buy .sec-sub{font-size:14.5px;line-height:1.7;max-width:330px;margin-bottom:24px}body.buy .card{padding:21px 20px}body.buy .modes{grid-template-columns:repeat(2,1fr);gap:10px}body.buy .mode{padding:17px 12px 14px}body.buy .mode .md{min-height:0}body.buy .group-h h3{font-size:18.5px}body.buy .group-h span{font-size:12.5px}body.buy .app-name{font-size:12px}body.buy .detail-q{font-size:13.5px}body.buy .strip{font-size:13px;padding:11px 14px}body.buy .tier .tp{font-size:36px}body.buy .promo{padding:22px 20px;gap:16px}body.buy .promo-name{font-size:18.5px}body.buy .promo-price{font-size:28px}body.buy .news{padding:6px 20px}body.buy .news .item{gap:12px;padding:14px 0}body.buy .faq .q{padding:15px 18px}body.buy .foot{margin-top:62px}body.buy .icon-grid .plat-detail{grid-column:1/-1;margin:2px 0}}body.buy .tap-hint{display:flex;align-items:center;justify-content:center;gap:7px;height:20px;line-height:20px;margin:-16px auto 0;overflow:hidden;font-size:13px;font-weight:600;color:rgba(32,34,42,.66);transition:opacity .45s ease,height .45s ease,margin-top .45s ease}body.buy .tap-hint svg{width:17px;height:17px;flex:none;color:#ff7ab6;animation:tap-bob 1.6s ease-in-out infinite}@keyframes tap-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(3px)}}body.buy .tap-hint.gone{opacity:0;height:0;margin-top:-18px;pointer-events:none}body.buy .app-tile.hint-pulse .app-icon::before{content:\"\";position:absolute;inset:-6px;border-radius:28px;border:2px solid rgba(255,122,182,.75);pointer-events:none;animation:hint-ring 1.8s ease-out infinite}@keyframes hint-ring{0%{transform:scale(.94);opacity:.9}70%{transform:scale(1.1);opacity:0}100%{transform:scale(1.1);opacity:0}}@media(max-width:640px){body.buy .tap-hint{margin-top:-12px}body.buy .tap-hint.gone{margin-top:-14px}body.buy .app-tile.hint-pulse .app-icon::before{border-radius:23px}}@media(prefers-reduced-motion:reduce){body.buy .tap-hint{transition:none}body.buy .tap-hint svg{animation:none}body.buy .app-tile.hint-pulse .app-icon::before{animation:none;opacity:.55;transform:none}}body.buy .logo,body.buy .ic.lu{width:34px;height:34px;border-radius:9px;overflow:hidden;background:none;flex:0 0 auto}body.buy .logo img,body.buy .ic.lu img{width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit}body.buy .promo-detail{flex-direction:column;align-items:stretch;gap:0}body.buy .promo-head{display:flex;align-items:center;gap:18px;min-width:0}body.buy .promo-head-copy{min-width:0}body.buy .shop-rows{margin-top:20px;border-top:1px solid rgba(32,34,42,.08)}body.buy .shop-row{display:grid;grid-template-columns:minmax(190px,.72fr) minmax(0,1.28fr);align-items:center;gap:18px 28px;padding:18px 2px;border-bottom:1px solid rgba(32,34,42,.08)}body.buy .shop-platform{display:flex;align-items:center;gap:13px;min-width:0}body.buy .shop-platform .dot-ic{width:44px;height:44px;border-radius:13px;flex:none;color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;box-shadow:0 9px 20px rgba(100,70,110,.16),inset 0 1px 0 rgba(255,255,255,.42)}body.buy .shop-platform-copy{min-width:0}body.buy .shop-platform-name{font-size:16.5px;font-weight:800;line-height:1.4;letter-spacing:.01em}body.buy .shop-platform-desc{margin:2px 0 0;color:#5b6472;font-size:13.5px;line-height:1.6}body.buy .shop-row .chips{margin-top:0}body.buy .promo-foot{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-top:22px}body.buy .promo-terms{margin:0;color:#5b6472;font-size:13.5px;font-weight:600;line-height:1.65;letter-spacing:.02em}body.buy .promo-buy{display:flex;align-items:center;gap:18px;flex:none}body.buy .sister-features{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 34px;margin:20px 0 0;padding:18px 2px 2px;border-top:1px solid rgba(32,34,42,.08);list-style:none;font-size:14.5px;line-height:1.65}body.buy .sister-features li{position:relative;padding:5px 0 5px 22px}body.buy .sister-features li::before{content:"✓";position:absolute;left:1px;top:5px;color:#0A6635;font-size:13.5px;font-weight:800}body.buy .sister-note{margin:18px 0 0;padding:11px 15px;border-radius:14px;background:rgba(255,36,66,.055);border:1px solid rgba(255,36,66,.12);color:rgba(32,34,42,.72);font-size:13.5px;font-weight:600;line-height:1.65;letter-spacing:.02em}@media(max-width:640px){body.buy .promo-head{align-items:flex-start;gap:14px}body.buy .shop-rows{margin-top:16px}body.buy .shop-row{grid-template-columns:1fr;gap:12px;padding:16px 0}body.buy .shop-platform .dot-ic{width:40px;height:40px;border-radius:12px}body.buy .shop-ic{overflow:hidden;background:#fff}.shop-ic{width:40px;height:40px;flex:0 0 40px;overflow:hidden;border-radius:12px}.shop-ic img{width:40px;height:40px;object-fit:cover;display:block;border-radius:12px}body.buy .shop-row .chips{padding-left:53px}body.buy .promo-foot{align-items:stretch;flex-direction:column;gap:16px;margin-top:20px}body.buy .promo-buy{justify-content:space-between;gap:14px}body.buy .promo-buy .btn{margin-left:0}body.buy .sister-features{grid-template-columns:1fr;gap:0;margin-top:17px;padding-top:15px}body.buy .sister-note{margin-top:15px}}';
// 购买页防护（仅 /buy）：正文不可选中（输入框除外）+ 禁右键菜单；营销文案本身走编码载荷渲染（见 mkFragments）
const BUY_PROTECT_CSS = 'body{user-select:none;-webkit-user-select:none}input,textarea,select{user-select:text;-webkit-user-select:text}';
// 价位卡清单与按钮文案（价格数字仍来自 buyConfig，实时生效）
const BUY2_STR = {
  zh: { TAG: '主推 · 最划算', PER: '/ 年', TB_CN: '购买国内版', TB_GL: '购买海外版', TB_AL: '购买通用版', TCN: ['国内 9 个平台', '图片 / 视频 / 封面 / 音频', '文案复制 · 备忘录备份'], TGL: ['海外 14 个平台', '图片 / 视频 / 封面 / 音频', '文案复制 · 备忘录备份'], TAL: ['国内 + 海外全部 23 个平台', '图片 / 视频 / 封面 / 音频', '文案复制 · 备忘录备份', '实况照片（配 LU Moment）'] },
  en: { TAG: 'Best value', PER: '/ year', TB_CN: 'Buy Domestic', TB_GL: 'Buy Overseas', TB_AL: 'Buy Universal', TCN: ['All 9 Chinese platforms', 'Photos / Videos / Covers / Audio', 'Copy text · Notes backup'], TGL: ['All 14 overseas platforms', 'Photos / Videos / Covers / Audio', 'Copy text · Notes backup'], TAL: ['All 23 platforms — China + overseas', 'Photos / Videos / Covers / Audio', 'Copy text · Notes backup', 'Live Photos (with LU Moment)'] }
};
// ===== 购买页营销文案（定稿文案，中英双语）：整段经 base64 编码后下发、由页面脚本解码渲染，
// 源码里不出现可读营销句。功能区（价位卡、订单、教程、查询、页脚、语言切换）仍是真实 DOM。
const PLAT_ICON_IMG = {"douyin": "data:image/webp;base64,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", "bilibili": "data:image/webp;base64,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", "weibo": "data:image/webp;base64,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", "wechat": "data:image/webp;base64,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", "xigua": "data:image/webp;base64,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", "kuaishou": "data:image/webp;base64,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", "zhihu": "data:image/webp;base64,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", "pipixia": "data:image/webp;base64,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", "toutiao": "data:image/webp;base64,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", "youtube": "data:image/webp;base64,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", "tiktok": "data:image/webp;base64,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", "x": "data:image/webp;base64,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", "instagram": "data:image/webp;base64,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", "telegram": "data:image/webp;base64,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", "facebook": "data:image/webp;base64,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", "snapchat": "data:image/webp;base64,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", "threads": "data:image/webp;base64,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", "lemon8": "data:image/webp;base64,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", "likee": "data:image/webp;base64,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", "vimeo": "data:image/webp;base64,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", "twitch": "data:image/webp;base64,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"};
const MKT = {
  zh: {
    nav: [['#modes', '功能'], ['#plats', '平台'], ['#price', '价格'], ['#upgrade', '升级包'], ['#faq', '常见问题']],
    eyebrow: 'iPhone 快捷指令 · 年卡版',
    h1: '全网视频图片<br><span class="grad">一键存回你的相册</span>',
    sub: '刷到喜欢的帖子，点分享、点 LU，图片视频就存好了。<br>23 个平台，一个指令全搞定。',
    cta1: '立即购买年卡', cta2: '看看怎么用',
    note: '年卡自首次激活起 365 天 · 系统自动发卡 · 一人一卡',
    cap: '超可爱的猫猫视频🐱<br>#萌宠 #治愈', dim1: '复制链接', dim2: '举报', lurow: 'LU 保存助手 · 保存视频', toast: '✅ 视频已保存到相册',
    modesE: '功能', modesT: '一个指令，11 个功能', modesS: '保存时从菜单里选，每个平台支持哪些功能，在下面的平台墙上。',
    modes: [['🌸', '一键全存 · 全部保存', '图片、视频、封面，一次全部存进相册'], ['💾', '存到文件 · 文件归档', '整帖素材存进文件夹，编号命名好整理'], ['📸', '保存图片 · 原图直存', '图文、图集、原图，一篇帖子里的图一次存全'], ['🎬', '保存视频 · 最高画质', '点开就能选画质，多档视频任选一档保存'], ['🖼', '保存封面 · 高清大图', '视频封面图单独保存，做素材、做壁纸都方便'], ['🎧', '提取音频 · 原声提取', '把视频里的声音单独存成音频文件'], ['📋', '复制文案 · 标题正文', '标题、正文、话题标签，一键复制走'], ['📥', '备份到备忘录 · 整帖保存', '文案连同图片视频，一起存进备忘录长期留底'], ['💬', '热门评论 · 点赞最高', '点赞最高的热门评论，存进备忘录慢慢看'], ['◎', '实况照片 · 动态Live图', '动态 Live 图保存，配 LU Moment App 还原实况效果'], ['💬', '反馈给卖家', '用着有问题，在指令里直接反馈，卖家看得到']],
    platsE: '支持平台', platsT: '23 个平台，一个指令全搞定', platsS: '国内、海外全覆盖 —— 你常刷的平台，都在这里。', platsHint: '点一点图标，看每个平台能存什么',
    groups: [
      { t: '国内平台', n: '9 个 · 国内版 / 通用版可用', tiles: [["douyin", "抖音", "rgba(32,34,42,.35)", ["4K", "b4k"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"], ["实况", 1]], "图文原图最高 2160×3840 · 视频最高 4K"], ["bilibili", "B站", "rgba(251,114,153,.42)", ["高清", "bhd"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "视频最高 1080p 直存"], ["weibo", "微博", "rgba(230,22,45,.34)", ["2K", "b2k"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "图片原图 · 视频最高 2K · 动图"], ["wechat", "微信公众号", "rgba(7,193,96,.36)", ["标清", "bsd"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "正文原图（含动图）· 语音音频也能存"], ["xigua", "西瓜视频", "rgba(255,23,68,.36)", ["4K", "b4k"], [["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "App 分享最高 4K 直存"], ["kuaishou", "快手", "rgba(255,73,6,.38)", ["高清", "bhd"], [["图片"], ["视频"], ["文案"], ["备忘录"]], "图集原图全集保存 · 视频最高 1080p"], ["zhihu", "知乎", "rgba(0,102,255,.36)", null, [["图片"], ["文案"], ["备忘录"]], "回答 / 文章原图与全文"], ["pipixia", "皮皮虾", "rgba(255,84,112,.40)", ["标清", "bsd"], [["视频"], ["封面"], ["音频"], ["备忘录"]], "视频 + 封面原图"], ["toutiao", "今日头条", "rgba(255,46,46,.34)", null, [["图片"], ["文案"]], "文章原图与全文"]] },
      { t: '海外平台', n: '14 个 · 海外版 / 通用版可用', tiles: [["youtube", "YouTube", "rgba(255,0,51,.34)", ["高清", "bhd"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "可选画质 · 社区帖图片也能存"], ["tiktok", "TikTok", "rgba(32,34,42,.38)", ["高清", "bhd"], [["图片"], ["视频"], ["音频"], ["文案"], ["备忘录"]], "视频最高 1080P · 图文帖可存"], ["x", "X（推特）", "rgba(32,34,42,.38)", ["4K", "b4k"], [["视频"], ["音频"], ["文案"], ["备忘录"]], "视频最高 3840×2160"], ["reddit", "Reddit", "rgba(255,69,0,.38)", ["高清", "bhd"], [["图片"], ["视频"], ["封面"], ["音频"], ["文案"], ["备忘录"]], "图集原图 · 视频带原声"], ["instagram", "Instagram", "rgba(238,42,123,.40)", ["标清", "bsd"], [["图片"], ["视频"], ["音频"], ["文案"], ["备忘录"]], "帖子 · Reels · Stories · 图文"], ["telegram", "Telegram", "rgba(34,158,217,.40)", null, [["图片"], ["视频"], ["封面"], ["文案"], ["备忘录"]], "公开频道帖子整帖保存"], ["facebook", "Facebook", "rgba(8,102,255,.36)", ["标清", "bsd"], [["视频"], ["音频"]], "视频 · Reels"], ["pinterest", "Pinterest", "rgba(189,8,28,.38)", ["标清", "bsd"], [["图片"], ["视频"], ["音频"]], "图片原图 · 视频"], ["snapchat", "Snapchat", "rgba(230,200,0,.42)", ["流畅", "bsd"], [["视频"], ["音频"], ["文案"], ["备忘录"]], "Spotlight 视频"], ["threads", "Threads", "rgba(32,34,42,.38)", null, [["图片"], ["视频"], ["文案"], ["备忘录"]], "视频 · 图片帖整帖保存"], ["lemon8", "Lemon8", "rgba(230,210,0,.40)", null, [["图片"], ["文案"], ["备忘录"]], "图文帖保存"], ["likee", "Likee", "rgba(255,46,99,.36)", null, [["视频"], ["音频"]], "短视频"], ["vimeo", "Vimeo", "rgba(26,183,234,.40)", ["高清", "bhd"], [["视频"], ["封面"]], "视频最高 1920×1080"], ["twitch", "Twitch", "rgba(145,70,255,.42)", ["高清", "bhd"], [["视频"], ["封面"]], "剪辑最高 1920×1080"]] }
    ],
    stripG: '✅ <b>保存的是平台原始文件</b>，LU 不额外添加任何水印。原文件直存、不二次压缩，格式随源文件。',
    stripA: '知乎图片带平台作者署名；个别创作者自行压入视频的台标为原文件自带。',
    howE: '使用方法', howT: '三步保存，不用复制链接', howS: '不用注册账号，买完 5 分钟内就能用上。',
    how: [['在 App 里点分享', '刷到想存的帖子，点它自己的分享按钮，不用复制链接、不用跳来跳去。'], ['选 LU 保存助手', '在分享菜单里点 LU 保存助手，再选要保存图片、视频还是文案。'], ['存好了', '内容直接进相册；文案自动复制，想长期留底还能备份到备忘录。']],
    priceE: '价格', priceT: '一张年卡，用满一年', priceS: '按你常刷的平台选版本，付款后系统自动发卡。',
    per: '/ 年',
    upE: 'Upgrade Pack', upT: '购物平台提取 · 升级包', upS: '通用版专属升级 —— 商品主图、详情图、主图视频，一键存回相册。',
    upName: '购物提取包',
    shopRows: [['1688', '', '1688', '商品页整套素材一次存齐', ['主图原图', 'SKU 图', '详情图', '主图视频']], ['jd', '', '京东', '主图与主图视频整套保存', ['主图', '主图视频', '详情图（部分商品）']], ['tiktok', '', 'TikTok Shop', '海外店铺商品素材保存', ['商品图', '商品视频']]],
    upTerms: '通用版专属加购 · +¥15/年 · 与通用版年卡同周期', upBtn: '即将推出', upNote: '更多购物平台持续扩充中',
    sisE: 'Sister Product', sisT: '存小红书？用姐妹款', sisS: '小红书链接不在本指令范围内，姐妹款专门为它而生。',
    sisName: 'LU 小红书保存助手', sisDesc: '专为小红书而生：原画图片、最高 4K 原画视频、实况照片带原声，整帖一次存好。',
    sisChips: ['最高支持 4K 原画视频<small style="font-size:.82em;white-space:nowrap">（取决于作者上传）</small>', '原画图片', '实况照片带原声', '10 个菜单功能'],
    sisFeatures: ['🌸 一键全存 · 整帖一次存齐', '💾 存到文件 · 按帖子归档', '📸 保存图片 · 原图直存', '🎬 保存视频 · 最高 4K 原画<small style="font-size:.82em;white-space:nowrap">（取决于作者上传）</small>', '🖼 保存封面 · 高清大图', '🎧 提取音频 · 原声提取', '📋 复制文案 · 标题正文', '📥 备份到备忘录 · 整帖保存', '💬 热门评论 · 点赞最高', '◎ 实况照片 · 动态 Live 图带原声'],
    sisNote: '', sisPriceNote: '年卡 · 系统自动发卡', sisBtn: '去购买小红书版',
    newsE: '更新动态', newsT: '最近更新',
    news: [['画质升级', '快手、微博、皮皮虾画质提升', '能取到的最高画质再上一档，保存时可选的档位更多了。'], ['新增', 'Telegram 支持视频', '公开频道的图片、视频、文案都能存了。'], ['提速', '重复解析秒出', '同一条帖子再次保存时，几乎不用等。']],
    faqE: '常见问题', faqT: '购买前你可能想问',
    faq: [['买完多久能用上？', '付款后系统自动发卡，在订单页就能看到卡密；把快捷指令添加到 iPhone，打开粘贴卡密激活，马上就能用。'], ['年卡从什么时候开始算？', '从你第一次激活那天起算 365 天，没激活之前不计时；一张卡绑定一台设备使用，换设备联系客服迁移。'], ['保存的画质怎么样？', '每个平台砖块上标的就是能存到的最高画质：标 4K 的平台最高 4K，标高清的最高 1080p；帖子本身画质低时，按原帖最高的存。'], ['需要装 App 吗？', '需要。先装免费的 LU Moment App，再添加快捷指令，激活一次就能用。'], ['平台改版了不能用了怎么办？', '平台调整后我们会跟进更新，更新都是免费的；新版本出来后按提示换上新版继续用，年卡有效期不受影响。']]
  },
  en: {
    nav: [['#modes', 'Features'], ['#plats', 'Platforms'], ['#price', 'Pricing'], ['#upgrade', 'Upgrade'], ['#faq', 'FAQ']],
    eyebrow: 'iPhone Shortcut · Annual Pass',
    h1: 'Every video &amp; photo you love,<br><span class="grad">saved in one tap</span>',
    sub: 'See a post you like? Tap Share, tap LU — saved.<br>23 platforms, one Shortcut.',
    cta1: 'Get the Annual Pass', cta2: 'See how it works',
    note: '365 days from first activation · Instant automatic delivery · One pass per person',
    cap: 'The cutest cat video 🐱<br>#pets #feelgood', dim1: 'Copy Link', dim2: 'Report', lurow: 'LU Saver · Save Video', toast: '✅ Video saved to Photos',
    modesE: 'FEATURES', modesT: 'One Shortcut, 11 Features', modesS: 'Pick a mode from the menu when you save — the platform wall below shows what each platform supports.',
    modes: [['🌸', 'Save All · Everything', 'Photos, videos and cover — the whole post into Photos at once'], ['💾', 'Save to Files · Organized', 'The whole post filed into a folder, numbered and tidy'], ['📸', 'Save Photos · Originals', 'Galleries and original images — every picture in a post, saved at once'], ['🎬', 'Save Videos · Best Quality', 'Pick the quality you want when a post offers several'], ['🖼', 'Save Covers · Large & Clear', 'Grab the video cover on its own — handy for materials and wallpapers'], ['🎧', 'Extract Audio · Original Sound', 'Save just the sound from a video as an audio file'], ['📋', 'Copy Text · Title & Caption', 'Titles, captions and hashtags, copied in one tap'], ['📥', 'Back Up to Notes · Whole Post', 'Text together with photos and videos, filed into Notes for keeps'], ['💬', 'Top Comments · Most Liked', 'The most-liked comments, saved into Notes to read later'], ['◎', 'Live Photos · Motion', 'Save motion Live images; with the LU Moment app they play as Live Photos'], ['💬', 'Feedback', 'Something off? Send feedback right inside the Shortcut — it reaches the seller']],
    platsE: 'PLATFORMS', platsT: '23 platforms, one Shortcut', platsS: 'China and overseas, covered — the apps you scroll every day are all here.', platsHint: 'Tap an icon to see what each platform can save',
    groups: [
      { t: 'Chinese Platforms', n: '9 platforms · Domestic / Universal plans', tiles: [["douyin", "Douyin", "rgba(32,34,42,.35)", ["4K", "b4k"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"], ["Live", 1]], "Photos up to 2160×3840 · Video up to 4K"], ["bilibili", "Bilibili", "rgba(251,114,153,.42)", ["HD", "bhd"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Video up to 1080p"], ["weibo", "Weibo", "rgba(230,22,45,.34)", ["2K", "b2k"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Original photos · Video up to 2K · GIFs"], ["wechat", "WeChat Articles", "rgba(7,193,96,.36)", ["SD", "bsd"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Original article images (incl. GIFs) · Voice audio too"], ["xigua", "Xigua", "rgba(255,23,68,.36)", ["4K", "b4k"], [["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Up to 4K via app share"], ["kuaishou", "Kuaishou", "rgba(255,73,6,.38)", ["HD", "bhd"], [["Photos"], ["Videos"], ["Text"], ["Notes"]], "Full photo sets, originals · Video up to 1080p"], ["zhihu", "Zhihu", "rgba(0,102,255,.36)", null, [["Photos"], ["Text"], ["Notes"]], "Original images & full text from answers & articles"], ["pipixia", "Pipixia", "rgba(255,84,112,.40)", ["SD", "bsd"], [["Videos"], ["Cover"], ["Audio"], ["Notes"]], "Video + cover original"], ["toutiao", "Toutiao", "rgba(255,46,46,.34)", null, [["Photos"], ["Text"]], "Article images & full text"]] },
      { t: 'Overseas Platforms', n: '14 platforms · Overseas / Universal plans', tiles: [["youtube", "YouTube", "rgba(255,0,51,.34)", ["HD", "bhd"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Pick your quality · Community post photos too"], ["tiktok", "TikTok", "rgba(32,34,42,.38)", ["HD", "bhd"], [["Photos"], ["Videos"], ["Audio"], ["Text"], ["Notes"]], "Video up to 1080p · Photo posts too"], ["x", "X", "rgba(32,34,42,.38)", ["4K", "b4k"], [["Videos"], ["Audio"], ["Text"], ["Notes"]], "Video up to 3840×2160"], ["reddit", "Reddit", "rgba(255,69,0,.38)", ["HD", "bhd"], [["Photos"], ["Videos"], ["Cover"], ["Audio"], ["Text"], ["Notes"]], "Original gallery images · Video with sound"], ["instagram", "Instagram", "rgba(238,42,123,.40)", ["SD", "bsd"], [["Photos"], ["Videos"], ["Audio"], ["Text"], ["Notes"]], "Posts · Reels · Stories · Photos"], ["telegram", "Telegram", "rgba(34,158,217,.40)", null, [["Photos"], ["Videos"], ["Cover"], ["Text"], ["Notes"]], "Whole public-channel posts"], ["facebook", "Facebook", "rgba(8,102,255,.36)", ["SD", "bsd"], [["Videos"], ["Audio"]], "Video · Reels"], ["pinterest", "Pinterest", "rgba(189,8,28,.38)", ["SD", "bsd"], [["Photos"], ["Videos"], ["Audio"]], "Original images · Video"], ["snapchat", "Snapchat", "rgba(230,200,0,.42)", ["540p", "bsd"], [["Videos"], ["Audio"], ["Text"], ["Notes"]], "Spotlight videos"], ["threads", "Threads", "rgba(32,34,42,.38)", null, [["Photos"], ["Videos"], ["Text"], ["Notes"]], "Videos · Photo posts, whole"], ["lemon8", "Lemon8", "rgba(230,210,0,.40)", null, [["Photos"], ["Text"], ["Notes"]], "Photo posts"], ["likee", "Likee", "rgba(255,46,99,.36)", null, [["Videos"], ["Audio"]], "Short videos"], ["vimeo", "Vimeo", "rgba(26,183,234,.40)", ["HD", "bhd"], [["Videos"], ["Cover"]], "Video up to 1920×1080"], ["twitch", "Twitch", "rgba(145,70,255,.42)", ["HD", "bhd"], [["Videos"], ["Cover"]], "Clips up to 1920×1080"]] }
    ],
    stripG: '✅ <b>You get the platform\'s original file</b> — LU never adds a watermark of its own. Original files, saved as-is — no recompression, and the format follows the source file.',
    stripA: 'Zhihu images carry the platform\'s author credit; a logo baked into a video by its creator is part of the original file.',
    howE: 'HOW IT WORKS', howT: 'Three steps — no link copying', howS: 'No account needed — ready to use within 5 minutes of buying.',
    how: [['Tap Share in the app', 'On the post you want, tap its own Share button. No copying links, no jumping between apps.'], ['Choose LU Saver', 'Pick LU Saver in the share sheet, then choose photos, video or text.'], ['Saved', 'Everything lands in your Photos; text is copied for you, and you can file it into Notes for keeps.']],
    priceE: 'PRICING', priceT: 'One pass, a full year', priceS: 'Pick the plan for the platforms you use. Your card is issued automatically after payment.',
    per: '/ year',
    upE: 'Upgrade Pack', upT: 'Shopping Extraction · Upgrade Pack', upS: 'A Universal-plan upgrade — product main images, detail images and main videos, saved to Photos in one tap.',
    upName: 'Shopping Extraction Pack',
    shopRows: [['1688', '', '1688', 'The full product-page asset set, saved in one go', ['Main image (original)', 'SKU images', 'Detail images', 'Main video']], ['jd', '', 'JD.com', 'Main images and main videos, saved as a set', ['Main images', 'Main video', 'Detail images (selected items)']], ['tiktok', '', 'TikTok Shop', 'Product assets from overseas shops', ['Product images', 'Product videos']]],
    upTerms: 'Universal-plan add-on · +¥15/year · Runs with your Universal annual pass', upBtn: 'Coming soon', upNote: 'More shopping platforms are on the way',
    sisE: 'Sister Product', sisT: 'Saving Xiaohongshu? Meet the sister app', sisS: 'Xiaohongshu links are outside this Shortcut — the sister app is made just for them.',
    sisName: 'LU Xiaohongshu Saver', sisDesc: 'Made just for Xiaohongshu: original photos, video up to 4K original, and Live Photos with sound — the whole post in one go.',
    sisChips: ['Video up to 4K original (depends on the creator\'s upload)', 'Original photos', 'Live Photos with sound', '10 menu features'],
    sisFeatures: ['🌸 Save All · the whole post at once', '💾 Save to Files · filed by post', '📸 Save Photos · originals, untouched', '🎬 Save Video · up to 4K original (depends on upload)', '🖼 Save Cover · large and sharp', '🎧 Extract Audio · original sound', '📋 Copy Caption · title & text', '📥 Backup to Notes · whole post kept', '💬 Top Comments · most liked first', '◎ Live Photos · motion with sound'],
    sisNote: '', sisPriceNote: 'Annual pass · Instant automatic delivery', sisBtn: 'Get the Xiaohongshu version',
    newsE: 'WHAT\'S NEW', newsT: 'Latest updates',
    news: [['Quality', 'Kuaishou, Weibo & Pipixia quality boost', 'The highest available quality goes a tier higher, with more tiers to pick when you save.'], ['New', 'Telegram video support', 'Photos, videos and text from public channels can now be saved.'], ['Faster', 'Repeat saves are instant', 'Saving the same post again takes almost no waiting.']],
    faqE: 'FAQ', faqT: 'Before you buy',
    faq: [['How soon can I use it after paying?', 'Your card is issued automatically after payment and shows right on your order page. Add the Shortcut to your iPhone, paste the card to activate, and you\'re ready to go.'], ['When does the year start?', '365 days from the day you first activate — the clock doesn\'t run before that. One pass binds to one device; contact support to move it to a new device.'], ['What quality do saves come in?', 'The badge on each platform tile is the best quality it saves at: 4K where it says 4K, up to 1080p where it says HD. If a post itself is lower quality, you get the best the post offers.'], ['Do I need an app?', 'Yes — install the free LU Moment app first, then add the Shortcut and activate once.'], ['What if a platform changes and saving stops working?', 'We keep LU updated when platforms change, and updates are free. When a new version is out, swap it in as prompted and keep going — your pass validity isn\'t affected.']]
  }
};
const SHOP_ICON_IMG = { '1688': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAuHUlEQVR42q2deZwcVbn+v+ecqt5n37OThOzsmyCyryrqVQTDIogiKni9LKIiqIiKFxD9XfUqKoIKXnC/InAREUTCHkIMWUlC9mVmMmuvVXXO+f1R1dtkEhK0P/3pdHpqurueepfnfd73nBHs9SZBCLSN/tvlynkx9/Ckc1BSTXdlV1ykJJPiICzCIE30RNixdyyACB/Blt9RhB8jEYKiJg8dDZxwLu//BHOOAhCCt3azBiG2vLQof+1ZOwdz63GWDQWv5FiRY6cXHaIEFozd29vs7eNVGZqprjqvKXlOJj4v6bQ5EmkRIAxYhAGDMMgQmgo6BgHSQhkgQRmmGoCURAjyGg+mTeWsD3PWxUw6kH/JzRqEZMWzfOlDbN5MkyCwu3xWZHlogF/1srFYd5r7AZAUwgDWzoo517Q3XNSUTLsSa7EWjBYWYYWwQhjCR1kBpRag8AnjAyQkSpDX+DD3ID5wFacvJNUQnRgg5FvFxWJt+CYWUI7NDtqbL+a5R1UMMCgQ5Dzu28Gdm1mTj3zF7CNASghtrYDrOhq/3N6QdiTGBNYIYaVA1HpNiIKswGFqntceVsYlBEgKhKCg8WHeISy8htM+hBMD0AFS7j80FmsxFuw4v54bYaiP1xfzrSsZ2WUlxloLjgSHnM/N67ljE3YPpiTGRWdqOv3Tw+ac0ruJWDywVmEFJjpDYZEgAYOwoJEW6qEJPSt8pGxHITqOwgvIwcxZXHw9Z30Yxy1Do/Yj4lTMRAikGovI1rWs+wdrX2X9P9jyOv1bKEByDKhoiyPA5a/9XLaCjaVxMBK7ozO/tfnRU4+b3Nbir17pbNskrMF1kaLmVA26hAA0MbcKUAhK1b/KzhX6lxRYy6ihs42F13HuVSQzAFqj5N6jYfWkzHigGMO29axdysoXWP0ym1bRv50CWFDgggtSYsx470hgcV025zl7CcsLYzESdXHH2rmtzYvec2qL6wSe5yQSbFiLlOzcil9CCgQEHjGH7glon5jLjo1RkBYVdEKkiJ5biwAlyflIePdlfPTLdE3ZD2hCS7EW5VRf9EpsWsXy51n2DGsWs3Utoz4GFMTAAaVAlA2tnEb3cAssjsNggbcvYWUBKaqpTVTQsdZOakgvOv3Yye2tulRSUmItuRGUYv0qCnkciQlIJJg0hYlTCUoM97P2NWzZywRRpsei/ei9Yw7WMGI46FA+fTtHnravDlXxoEpMsZaNK1m2iCVPsfIFtq0jBwJciIFSCFFFcz9v2qIcNhd4+2K2lBBljKJrIgRGOfcde/Dk7vYgm3McFZ3w8sUYTTyGIxAGG5CM09yMXyQosex5ksko+lQc0GgcRWsPUuA4bNmEUnziRi79IrEEWiNlnS3snpvDHCcEQgH0b2PVy7z8F5Y+xcaVjAQIiIMLzU7kYtZi9D9DCZQgCJic4r55nPiqkGUuIgAlhTb2s4fMvu24g/xcwXUktpx0lr6INdhyTJHgFUkmmb2AUp4Nq8pUqCY8KUnXJGbMZ6CX7AjK4brvc/DxAEaPDai1ccTaiDGGt4EdLH6CF/7MiudZtwYP4qH7SKSMcLTs3Xf29+Yb3ATXv8bt26JgJELnmtbUsOLdb3MTcWmMCL9iCOHSF7C6HG6pohCUEAIlwOLIKtMJfDonMOcINq3htVV86CNc818kM3v0KWsw9bhsXcuzD/Pq39A+gzuRinQjG16jWIyMulSgWBobuOS/iFoKaQrWP+Lt854Y3LB6hRDCEUIYaz9/+OxEYyooFIWUYBACLEoiTZm2UTUTYYnHwJBMISyFLEZHnBhwHbav5403+NZ9nHFhZDhjfKqKiyQ0qQ3LWfIU615l6zpywzguTox0Axb8ElPnIcBY3Bj9W9i4npiMvlgYIApZzL8AJiGFzZvE+Z/+/PHyioUflFIKYGIytu79x8aSSYwRIRbhqZYKrF4aWRBjCLEh3cDcw5GCVS8TlAi86BvHEhz3Ti64jjlHRRFnL8F440qWPM26JWxcRX4ExyGWQDlRlK3E2koashbp4DjlIADW4risepFiEV0iCO39rcEjCLCNzfzPOi/RMGPa1K3btjnAwgUz443JoOg7UkQfGQRonxUv47jICgm21SeZRuYcRqmAgJkHEYuz4TUG+xj2OPNUvnB35FbjBmNr2bqWJU+xdglvvEYui6OIJ8k0RilZB+UMW4ZBlEONENgAX2OJzBwISkw/mHiCN5bT34s0BP5bwUgphgNxxWeDhpY4LLzggjvuuEMAz5xz9HETm4wXKCFQksE+1i4nFsNxIMwOZXTCKNPUwuzDKOWRChFVPaQyLP07Z1zE9XftLR6HBeR/foRlz5NOR/YSVglVtiLq6ni7uwCw29nrICJK8RS9G1m/mpjYv2QvJQXD9Fnc/ap2YlKpZxctOv7442WXYn5GCKMlGiXo38oby0nGiLvMP5wFR+KqqJ4IiZ8CASaIorU1UW01sIOrvsX1d0VWsKdsFX7pOceQTJNsiOhiGJLCrGTLDhXlqTJ2UkYw2UqdEfq6QTmsX8arzzOwHWsIgrfgXSCxcM0PiCclVsD8+fO7urqcBQmanMDaQMQctm9g+0ZcRTzGrEMJPJRTrRvCC9XWyZTZ+KXIwgVojV/i/Ks56xKMjijMnsMgwCnn8fTvyI+gHDCRC4U5W5TdvOpiFmB0GMeNPLccfqqVKgYXtq9n+3osuOyf+TiKXQGXXsXhp6C1UI61tqmpacGCBc4hGSGk0Y6jNq1h1w5cBRYvz4oXynFRR2EoCOicwIQDCLzI3QRoS1Bi4bWcdsEeg86YQGg0Da3MO4ZnHiLTUC6RKme7WxVkLMlGjjmbLWt55vcM52hr4YAFBB7AyhfBYgySt0CgI+fKBhw0nytuw2ikBIwxSqlDDj7IWdDosO41ZhyCEqAJKwzA+OXULrEaC9ZESIUVQPjVveJ+oFPhhFLR1F71lAo61GpGYEEK1v+DYoCxfP4ndE/jgduYMpfsEOuW4whMUM1oby1zaUE8zk33E09iTE3sswuOfJszO2GQiA3LwVCpMKrER+D5TJtFUxsbVmAClMILKYcgP8r5V3PGRWgf5e5bzRPguDz9Ox6/j2QCE1BHhit5XSDKUaaYw1H8+c8Mv5ufLmXaPB68E2MI/H2QRd/UfBQjAV/5b2YegtYoVZMJxOz+1bIzAVIIXcIENfpWTWE1fTbpRhxFIklfH5tW4bogGBngPR/nXR9FB/uKTsgYn/4t93w5+hqVoEvFmqjzNWuZfRR5zdQOFn4W4OTzOPBQinmUeOuKdRR6HAYDzruMd38cHVTQwWihFGsXd973DZkI4VAioshiNxU53YjrYA1enkyKth6sYbifU8/n3H/HVFF/c3Sk4qlfc/dNxBPI0HNDllAOtGFaDF+JKHIOE3Dy+/npi5x+ES/9mWKO0y9Exf7ZIkwpRgKOOIqr/7uOlIQRJvD5z8sTQcmZlABr67hF1aUtUrBpFcbSPZnOqWBIJBnu54iTueSmiNTso4lLxd9+w903kWrAgtU1/K8+KAiBMXg5jGbqfM6+lGPfhbXc8Ske/QlPeMw5iqFt/DOxR0qKms5Obvk1brwu9BiNcsSPv8ArSya1h1Sw6sd2rEsLKIwSgF+iqRGryY/SOZmP34pyqtH6TRUvHfDEL7n3Fppa6yhy7YdZgw4IfAKfZJrph3L8ezj5gwCLn+C71/KPpbTHeehHGEN+9J8KzEYgHL72K7qm1pmP1iiHFx7hnttpcvADp2ose1KrlUMQYC0mwBgCzZV30ti2N+1ijGcBfVt45o90TCA7SKkYJccq5QkjQoxME+0TmX0kx53D1LkAvVt45KfcewulgDYHv8QtVwCk6+n1/gGkGAm4+ccccmJd8rUGpejfytc+ghvqXwh70ptdCM/S3klLB7EEQ4Nc/lVOv3Bf0Qm8qF0R3kYH2b6ezWvo3cTwAH4pwqWhha4pTJnNpANJN0UHr13KXx/gT/dQGsEGeD4WJNHnvmV5zHHZ5fPxz/KJ2+rRsZGjfeZkXniaRoXWQLlurvWU2stiob2Tti6US3aEt79zX9EJj3n4Jyx9lrMuYvpBtHTT0ELDEcw6Ys+A+mxezQuP8tdfExQZHWRoJwo86OygVCCXBf1Ppa0Bn3POjdCpPQutcRy+fzXPPk2rU6lXnHFAqfVVa+mcgAWvQEMjH/tapIfuS9wJBZOXH+f1l0ikaZvAxJlMOpCuKTS2EU8iFdqnkGWwl61r2byW7evJDrBjI73DzJxGuhkBGlra6JhM7yZGsyjxFj1LKYYDjjyGL/4Ca+oEPB3gODz2M+79Di1ObTXn1GUSsVtTRAp6t9LSge/zqVtIN+2rc1Uqr1QDqQa8ElvXsnFFlPiUimKQBaPRGixK4bi4cTongWTrBuYdRUs7Brom4cYx+q0HZqXIa6ZO49Y/EEtgDLIubbHqRW69grQa47zOmzBRIejvQyhOX8gxZ+8fOpX8pTWAGyeWqImslewpqtHamiiPdPYgYWAH3QcgJbu2YcErvcXALCUlQ0Mztz1Ea3fdWYR1z8AObjgXv0RCjhlmcN6sTjGk03RO4OIvllnP/jeFI+GiTHwEY/Uw6kuNIEAq2iawdnmU73o344PzlkTVsNpCcuuvOWDB2MCMJfD50gfZsrkSmPcZIGPJNJBpY+HnaGwr9/n2c4ggdDQZKj46cqva0nTsKyGsAhPgCHZswYLDfgtglaghFPmAr/2Mw08bW1GHznX75Tz3TG1g3rdugBCkG2jsZO7RnHzefpQUUcrUCIETwxgKWbKjmCCSCmqBE7JGTizLQFJhDYVs1DJxxR7TyJuHHofBgH//Gmd8eCw64X8fuI1f3UOLuyeZzdmTZ6Ak3dMYGeK9n9g/n9IGpXDjFPNsXUssRu8mch4d7TS1VTVmY/DyAIlUZOomlM1LaINfYMd2YqLaunjLSf2Cy7noi+Oj88wf+M7naHIiUWEPAInxz1M4DA9x2IkcdnIUyfZJ6JEoxVAfD9/NC4+yaytKYi0Jwa5+BLR0E3gISeCzdQMSuqcST5aTpmJ4mN4+YhDbvUO+X+gohgJOOp1rfzg2t4SetX4ZX7mYuAS9F/N09uhfodZx4gfGL0TGEXo0SqEDHrqLx37Ojg3EU0jFtrWRzK4ExqL9SOUI271KsH0jXZNJpCJh0HFIOBEbjMUip9P+/rmYkmQ1s+bwlQdBVBtZla7ByAA3vJ98lpRC781InfGrTSHwPCYfyBGnvfmwVxhTlGL1y9xzM6teJJmisQ3ts3ltNDcTKipDu9AerT11wrsj2LGZ7kmR3pxpQSq2byHu0HVAFEe2vY7n7asdCYEHDY3c+jsaWsZKGWHD8pYLWLuWFkXwJrw8zJx2nHKuqDn0RJKZN+E+1kYCxUM/5pe34ns0tmI02i+TsZrmnyPIjqI1nZOxpqogKBlpT6FOGPiRwLx5NZNmYsT+SD8CoSgFfP1epswdP2398LM88Rhtzr70PxysRpQHR2oZsIXph1Tzy17qCaP5yY08dBcNrSTSBF5k1eE8gqg/XgqKeXZupK0nOm1j6ZkSzZmN7mJ4CAnJJG0T2PZGZdpwP0LPQMDHruUd/7ZbYNYohycf5O47xtQTewUo1U5pFO0jVZW8aU1zmlmHgQhV/r3RnO9fy6P30NaNDqIQI8H36N0STZWNDf/gFdmxocoxwr5YOB9hIZmmfSI6oGca29aXhz73uT9x2GFcfutugdmgFJvX8I3LScl9B10y4XAmHk7LVFQMBMJBKoKAtom0T9hbCgmbeQ/cziN309ZN4EcNnOhs3yy0V4iPFOzcgleot+JyhOqehpBoaO2m5wAmTKexLarn7W7OZcB1uf7HkT0KUUfQjeablzIyirsf7MFBF1CKph6SDQxuo5RHOZg8rT248SjE7EnNWLaIX32blk4Cr2a4QOIV6d8xnvnsgToJ6N9Bq6a5E2Pwi+X2rCjbdUjHHawh1UgijRDogL6t1Q69kgxpLv00s47YzbkMSvH77/Pcc/sYeirir4MOMF6U/Jq7GenHLyEcEpkxAvU4t0d/GhUvFZMRkkKOoV2hHLfXVu+YFywDfRhDSyeBHwG0c1PUaFSCwV6kQFvSmQjH2jcRAs/Q3cpFN2JNXVgIr1khyy9vJSX2nNRDNlDROQ3a4FmHdBqnmaFeinkEpJrIjyLy5TcSe3AuRXaI15cQj2N05A4h3dCaQBOT9W2cfep7MDpAbqTqFDooUxiBDgh7zvlRivnoiorymINyGPFZeBnN7btlLoNSLH2aLdtocAjC3qmoG4II4Qgg0ARgwIXGBFOmOYwOkm4k1UiqgdwouWHiKdwiQ4PRJ+3Rywy6vtS0oDWJJM2tjA5WG+17Z8MVEKXAGHSpZp5ARdN2nqahgUwz2UFGsqQcMm0M7Ixoepih0oozLh7n20bLQRzyFvyI1Zjy3ZbHQJOK1g46pzB5FgcsYPrBTJ1L12QHKxgdJZUh8CiVsAprSTTQ10vfNrqnjONlQmANja1MX8BzD9PUhu9VKyzHwY2BpbWLwd43LxNEdfgnGhSJ+toGP6CgaY7TM4HmDnKjpJuIp3FcrMWAKs/DFTUz53LA/OroZ227yVqOPI2bvsMTvyW3C6XINNHYTmsnbRPpmkznFDon09YTrYWoZ9IxlGJoGK+IlOBgNG6KoX6WPk/3FIxFjcsPLeddzbLnGBkk3YgAq1GKUpH8CK3dOLGqGLa7CYkatayCiPbxLT4YiEF3D4eexIxDMT6vPMngANIlHouyRGs7w/1IByHxNVPmItX4tDb8iHM/w7mf2aND1Er3ke0LrHUQDtJBg1Zl9UOCIJbhz7/lzPPGf7tQkZh1OF//LT+6kVUvEPgkUhhNbgTlkGzEK0YYMXaUpSweBgQm8nkgDk1tdE1h2nwWHMchx9PazRvLeehHLHuWwIuyakUqSWSwgtxQVAmlm6o/3VO1KGticO3BouZSVUZolQotyAWFSuCosrVbrCXTyj8W89TDnPSu8Sc3hMQaZh7CbQ/x6t946reseYWNqxgsEAflogNGiuPFGnAgkaS5jZYuuqcyaSZT5jBlNhNnlMkXPPNHvncdqxcjJakMsVTdwHz4b7KB0UGkQMFAb93U+biydCUvC7mblmkjBqecyEl9j2WLhP3Iu5AO2RE8r2ws5QUWgUcyyZ33M2HKngcOTQR/2LTZuo5Nq+jdQnaY7ADDAxiNUMRixFNkmmlspaWT1i5au2nuoKFlLFPfvIaH7+XJ30SWmGqIxgArrmHL1Cl84pfIDeOVaOng/pUkMlG23ndF2NQv/tABK1/i6T/wzP+yYbWwC89ESnwfrWu+gYmCXyHLhInc/D16JkcHjFt5hJ2A/dLzx9xGBlj8JH/5FYufZKifdCNN7cTi0SBDeMGNrZ8kAmvxCuRGkZLhQa68lYs/T+BHA8bjjGVXxkjs2BUxxRwrX2bRQ7z4f6xfTglikJDCfuC0cQqucNbCGpQgP0pzM1fdwDEnRqG0tnE85oKYyiymqGko2arSKkA51W+WG2X5Cyx6hJeeYMu6yGscNxp0beuMKGgxj9bEw4lPXRd9d22L4AunEz/3A868sM5rqjxwt3EZY9jyOsufZ/ET/OPvbN1ACeIQl1GQtUbY8941ztxoBaDQjrw8fpETz+T9FzFjTp3h2NqUxDhjdLtDaTRb1rNiMUv+zmsvsm0j2ieRIp4AEXlTWHnGU1HBkc8S+CSSJDMoiSlLJcU8xVwVeqMp5jntg7zvY8w4iHTj2CvolxjsY/sbrF/GqsWseYUtaxjJA8Qg5karpqKJHMAK+6H3MM7odWXNTHmhhtWMDpGIceiRHHcKBx9J18R9dR/fY6CX7Zt4YxWvv8a6FWx9g+wwQhJPEktE8y7Ut7xDeahSwYTFlxsjmUYprKZUjJwLE4WFsC7xSzS30dxOKkNbF24MayjmGe5ncCeDvYwO4nkAMYkbR6nos8J5JWztwKSwH/q3cs4v1yPUTC3bylCTRgq0R24Y7dHUxITJTJ3OxGl0dNPcSiqDcgg88llGhxkZYtdOdvXSt52+7Qz0kRvF9xCKWDwaj67yDsaPF7VJI2QJoeKVTOL7FLIohakwYqJRznQGx2V0iNEBjC4HeBvp5eE9dEmr64e4TN25Y8EKu/Dccbhc9QiDCe1I11lTUKKUxy9GY+ZKohRSoA06wOhIbxcSx4kWXjhuxLMqM3d1LNGO5XXUNIjqirqaixyOo4XmE+bTZArXpTBKMY9SEXa2fKUjM6kdZTPRaVaOoWY+G+vUj4iJajMvAlIgLVZE5UWEFKgE6Xj1fStfNFY5vfI9rB60wQ+qMo0gSjS+H6nCsTKllIKSR+AjBLE4rlOOdBYpMZpSKZoljcWiKW3Ky/mSKaSkkMMDJ40t/6hSfQmL0FGbV5gqUtXaTGNltMALA9bZLQCJKuGNFKwy70YiDFbWIB2+uyzr2rXDaiIaVi36eCVSadq6GB2NXleKYgkd0NpBWzvA1i2RjxRLTJpOVzeex6YNDA2STkdUpVjATTBnHo0NDA6wYR3GEEtEnpJI4igKeQKJm67xGjP2eeQNoSnp6BVhMDpaHm4NwoDAGifiVLZeFqFsQRFWIRMPTUmW1zvXLH4Ulcwlqsw9FP+nTuKQwzjueIaH+frNJFMgyOWYMYf3/hvzF9DWxprVfPELOC4xxSf/g+OOJ5EA6Ovlwf/hib+QbiCfY/bBXH4FB86OoFz5Gj/4Llu3EE9gNJ6h5CPcaOQUU5eLrS1jYcq46JonGquRGgwmAB0FZVFpHIrx1KxK5REea8uuJ2SV9Qs7TvEZksZCkU9dyWmnRwcsW4ZM4qYZGeWk0/nUJ4nHox8tXYZRaMnll3PKKQD5HIkEHZ1c9RkGRlmyhI4ebvgSzc0Ao6M0NDD/YL7wFa6/Dh2gqI7K7v5YhUnXA1S5B9VHKbCyPEagnd1wsfX6hqhOYgiwteMZu42mRYP4IlKwrGb9RjyPUol0GgNOkqJhwaF85t+RkmKRP/+V11awYSPxBpoaOfpojGHRC/z8fnq6ueoKOto5+RQWvcQRR9PcjOdxzy9Y9BynncwF5zNxIgcdxosvkU6VCZSthl5bCcAVvHTVy6q4hE8CrMIGWIkNsAIrajurYjxVtAaCKgkYE2dEjeHUAGQl6Waef4WlK/nkx1gwFwQihnL48IVISd8uvnYny1fRkKapERUnlkIppGTZSjbuZOcQvf10tBNPIBMk01iL5/PSUnYM8OKrLDwPIJlBxJEJCKrJt2722tYF4yidaahBx4QA+ViFUdWTAqc8cVFvR9XQw3giTsVYyo8CkHXJK3xuYOdgFOakomQ4Yi4zp2MML7/KnFm8/RhWrWPl6yQSDGTZ3suMqVxwLtJl+hTmzUEIXt9ALMm6zQhBJs3VV/LYk7z3LFyXIGDjdhJphItQ1X0MInuhDqAwzUe7sdT7l/CxPkZhfZBYgQkH4IRDqYRyIilgL2JKJZGFd1ELh6wxpdrnICWJclQSEi2YPydaI3TWqVX8H3ua+38Pip88wI3/TnMjn7i4HJ5W8vBTdHax8g1+9SfOezfzZzN/dvRt7/01W3ppSKPLWz9ElLrmeQUya1CmLnNZDQFGYRVWgY+VIKJc5Gt8XzJnDskEpRK+X6VtdvcxIhcRi+4yhqj9r4Nwy3en+kQ6CAdU1RJVjMkTov4nlrUbGckCnHkCxx9DrshBc3HrRZWONqZNIe/R3MzMA8ZetnmzSDdgZM13qPky0ql+SeEiY+V7fPy7SqASyDha4PmkmjjoOIfDjmbufLZsYuMG+gfQGsfFUWU2KUEhFKho3ikyk3pXqltEWfsoqwBZcFwyGYCSx/d+wcvL6WrjmsuY3M3h89mwlQveA7B5Ow8+wuQe3ncaEzr5xAVc+00uOpPD5wM8s5innuesEzjyII47gs07+P1jkRFVdpqp8G9R5sSi7Hei7HGRlymkAoVRBAW8ElLSNYlp05l8AIm0Q2MWFWfmPKYdyEAfmzayfRu5PNbixFExhMJKkEhZE4ZlPeURVQ5lx7SZZA3DKjchNm5l8QpamtjWx4tLmdJDMsGxh2MtoznuvJedu3h+KX7AhecwuYe5M5l3INayeDnfuw/XZdW9fOGTzJvBEQt4+ClM5YKFSdiOLUoiZiyjnRBMyG8VVqMFfoAxJBuYMZPJU2htx1HIApnAYX6BQp4hh6EY6Q66esjm2bmdrVvoH8TT5RrPKaNDve0wVpkX7CbBlKEMDEOjWEsmTSzOcJbA0NqCtXhB5FxBQDaPklgYzUVsPpOOFOFsHi8gmWC0SKEY1ShRBSOrPUhEtaIUZYpUbZ9YVKiIa4wm5tLVyYQeOrvIJIh5JAu0lGh1SMYdjENDnCbDJJ98kREYjdM1lZnTGSjQ28+OnQwNUfKRCuWgnGoZEZUj1PGmuiXcokrKw5JlxTqOPZSeDq44jydf5MCpHHcoQrBqPUMjCEFLE5+6gMefpaWR95+OtfgBb2xlOMvELo47jKERlq/lsLkcMgch6N1F0SOdjLQxO94sfFhRRhOCQVROx13a2+jupKuD5iSpgFSexhGaIBVDuRiBV3T42x00T6V1Oi2TybQxIYEUlHLkLFmX7ASGp7CrxI4hdu5iaIhSEWtxFMLZ4+DHmGVVjhNptckkzy/lpKOYMYVjD+XYQ6Mjt+zgby+jNRu3MXUCh83lsLnV9/nTU/QN8PBTzDmAmMv7TuN9p5V1Uo///StKjaW3tXNyocZgNIFGCOIJOprpaqO7mbY4TQGZEplh0oK4g1UUiwzsZGgzA+sZ2ijMHZloIjWWJt1O80TROpW2STR3kGpAumhF0SHrMCjp89mWZccQ/UNk89EeOKHWEXqTLduPLbuY73HlhRw4jZXr+OGDOIpUkg+cwYKZpJLkCry2ht//hWweBOkE7z2VBQfSmCEI6BvgqZd4+mUSMfIl5k3nnScypYdEnHyBDVv545Os30wyXtUYo5ox3KBAow0WlEsmRXsz3c1MyNDp0mzIBCQClMZ45LMM9dldmxnYxNBWcn14eaxBOsLc2lH2AoP2ozWyjkuikYZ2WiaI9om0dtHYQrIJN41OkncZtGwvsDXLtiH6RsgW8HysRQmURMlqjzRc7x/uWeQHCEmg8TwaMyQTFIqMZInHcFTUuip6ZFKkk2jDSBbPJ5WMhNdCCaApQzxGscRIFiVJxMrb41i0QZcb4jGXTJKORiY0MzFDT4IWScpHFfBzFEYYGWDXTrtrK4PbGO2jOErgIQTSQbnlLGSF+VJ7PYcO1UWD0ZjyKgLlEk+RaaG5ndYO0dJBSweN7cSbIUXeZdCwo8j2LDuz7MozUqDko8u9GglSIEW0OUD4RJtoKrZKKcpaUvijkC6JyjyGjeD2Nbrca9KhLCtRkrhLY5K2FF0ZejJ0lxEhT2mIkX4G++xgHwN9DPWTHaKUQ/uR9iIdpELImom6cjK213fsgT+L2gXSUSPU6PIXcognSWdoaKS5hZYOmttEpoVYIzZFySULw4YhnyGP0YBcQDGgpPEN2kaWXxnlHHdhpq0XGGXoy4KYIqaIKzIODQ7NMZpdmiQZSPiQxxux2UGGdzHQx9AgoyPkspQK6CCajAmzTW03YQ97eAmB2Hhp25RGR2v7ZmsryzqRqJyYQesIsmisV+G6JBOkU6TTIp0h1UA8hZNExJFxiIlAYRyMQyAJwEiMINodRNQucIm221MWaXDAMcgAGVilER6mhC0SFCnlyGdtLksuRy5PoRj1+MLzi+AoLy6qtBvfbGcma5FKbB4JnGJOEBME+zisbevqj7BFK8rcx1iKlnyJvgKmz5qyp4RupQRKWSVxZFT9KRmdQDSwU74GkcxsMSa6ANqgdTR5FAWacPFHeTSxeg/Tq6guNzHg2/Fm9sSbjL05opgTTu+InpV0bfDPLEG39Z+qomVoAlTNmwaWoLI7Sag21NQElj0qBxXghEA41aEpSV0nLhizHIY6yjou/9j7BKUjeke0s7rPHt8kjF8Ffb/wqOdj+3LsbvWaqDtwbBOzkjTG7s5g65aVhB3HMeJ6dcvTcod377Mv9QudcMXqPuusGAwoCPyIGO+N84XdcVn+xpSl1XD613GQatzNHKO+oKi0RkRdR6CSEKyJxO3aNymVwEYr8SpTJbXjq0KQz6I16Yb6rFLeFyzaLSbc9C8WrWp40zECC4FYMRiopBAXt6WED8Ge71pSMhQCcCgEFDXWwRcEgsFhnBTpVrIFhnOoBL6t+V2BDwUfqygZ8h64+BAIskW0IhD4As9QCLAOPgQSlYQYIo6PuOgaeexZdslLiDg2BjE8E71DAFqRK4lzLpWnvN++8hIljZb4YFx8K6/7tjz1A/aJR5EJioGYOl996zcMDLHsH8gYez1lGYAvbt+QFV2uXH5IV5ujgj3Naocb4zQ1yy9/WzS32mLe3vkVu3oF8QReSZz/EXnOebS0sXO7+eWP7P/9b9SlqdiO78nrvioOORKtzX0/so/+noZGsiPi/I/I9y6kVARIZ8y937eP/A4Qx50ob/0B+TwCtKFnElKxfVPUNWhoNN/4nP3Tr2lsRhukJDcqf/gbceiR+t1HMzKMGyefld/4vnjbCRiLUuSzkU0ph1QGr0R+VH/mEja/QSwx7sC0BUeIXYGev3Sns9M3KwaC45tco43ck5boQ0NCzJhDpkE0tti5R9uXluIgr7xGfvpzjA6yYzuz58uv/7cuYf/0Bxobq4nWE0yczgGziCfE288wv/ktymJT6r0XMmsu+RxG09hMU5fNamJx+kftK4vJ54nFiMVY/BLW0tSM1pSKNDbbHQO25FIQhF2sgmR0hOFBWyB6sSTtxi20rhaz5xBz7T/WRrO3Tc3i8CNZu8a+vsaOBhQlWowbWQxYJVcMF3f6xgH+MFh8RzxlArHnOB1j667gjFPlDTfJ8y8i7zNQEkcdLD99Df3b9ac+aV9+Sfzb+9U3vik//HH9yF/ImnJoFBDXH71MnL9QfeUbZPMUFSKgvZ3mZrZtDj56GaOjpFPs2IHIYJR9aZl++TIKBXnJJeLDl+hrrqa3T/3iPrt+vfnC5xGCxkbcNDkTtW0LAuGiHEqKAgQWkubr37B9A+rGG0ml9Ze/iONSLIkZ09XNXze/uNc+8zTtHRAnGD+fGYtQ4g+Dpair8eBI/pZ0S0yEPeY9za+5bNnJ4AjKwQfPsTuGzTfvsK+8ah//O8mk/cOj/MfVorubZCt9fbhuFH8dh75+tvSiHIykKPC1mNlNa6tduoxdOQLDypUk4qRS5H0yjc5P72LqFJJJHNd59DGsJZ4UBx8iTz3D/PDH5t77SNVs7WsSNDSSTIh4k80OkFSUSkyZqS4/k8FhBkfUtV+IMqwf2OeeJ9NCsp3CHqmQBQeRt/bBkXxU7WzV+mdDuU8mGwvW7HEfIAVBIgTUlsBz7bYhfdNtxOOiucPu2CkXnklXj122jO3DWIegLBgp8F1suJ82FCQm4IBZJBrE3NnOC0/jefapRfqGr7NhM44ilWDWgQwN24EhcfA8+/hi8kVxxgkMZMlk5GevNr9/nP5duC6A5zOhW/T0EIsx9UBeWYPTwOCIOH6m/PJXIQBJUEAphBudO1p/5np7189pbtx9jTMQQFLIHxdGtmqtEE5oNbflhi+xDW7UkR4XIIEXkjHwsT4ELul2pLJbB8TRx6hv3EjMNT960PaN0tRcXaimBCVEyQJWYwsWN8FLK+2i5+jtt2teF4ceLN51jmprC866hGyBuMFxzGNPmz8+Li85T3/0OkoD6s7b7Oq14oAp8j8+ikzZbD9JgZSMjMr3Hs2ELqQUp5xoHniYrEWm7dOv2pPei+eLtmb1szvN48+Yb/8QJy56utQ9t8sT3xH8188pgBbjmQ957G354VDicMItmDfY4Kb84LdkewHtjAuREiDKAAkQ5AGBNyJmznbu+w6Tp5of3Wd+/ABOE9kanKNfLIuQFkTSvrwqeMeFWB/yqIzzyD3ijBPl299mHnkEvx1jaGszjz8iYinnrw8Sd82dP9W//Ilz+3ewlrwlEBTDDWST8vKF7Bq02/vk+842X/+J3bwJlaA3Z3tfBM82dCnXYccu+8Kz0GIR6rYvYABJUewOkMYmUZ83/RtsoIjSABoU3GmHn9T5pFaBht3vZncSq/Dy9PSo33yXA+fa3z2iP3MzTrJ8vKg+1v2ioBTuW+Yhk6Qno/P21ZVYlwldoDECKRkalUedov50j5g6QbQ2q/t/IE/5ACO5SKsGpIs3IC85Vxz/DvP9/9FX3kJHj/zKVZgSFoRCZVAZUmkA10U1giCeJh6LhNDdzjHQJLV6UufvtMOqvIeKrK1OPkzfBvwkch+WCwmCEi1Nzq++Jw6Zax/4bfCBj1EcxB+NBoisBwbrjV2TgycmdjlP3a/+8wZMjtxmVIM4+hDw2LgDVESO/UC+73R8zz/iXH/OOxneJc8/u6aaUZR6xdHHq+/caFev0j/4pX1ukfnZA/LSC+RVVxDsimSdUFcSIITVWfW5K5xF9zFhin11FegxNUcASeQG/A/TV7udiVPJ/BK2EJzN9mfoacMpYMb3tcq0sCOcu24VRy9gR5/NFdQ3P08yQ/+AvvPn5AbVHTeK047XH7vBLl4a9dGiSSdFPismdYsTT6C92b66RJ54ojjp7XbR8+bvz0MaXR7w2jWMG5fHH2FHszSk6R+KMpcUkJdnn6V+fjtK6cs+z65eVIO++qti7gz13ZtFwtXfuRvrVpN2OPsy6wAxbaq562f6/92DyNSuiwqwSeQu/LPZvoVgT39CIlqSMQ9nA1MsM3JMK3GAF96dmR5t+vbvW2uDS/7Do9Gf+DY70md11nrD1hob3Xx/5gkeXWbJYmttcMGVHp0eXcH7LrPW6rt/4dHpMdE/8myz8rXyrxjzysv+nBM8JnpM9ZoOsoM79d33eR3z7OurwgPs9s3+5CP0Ld+2Nu81LvDPucRaa/u2BWd8yKPDUzM9OcNjgj/5CPP3Z6y1+rs/9uj2mOJ1HmG9YX3XvR6tXny2l5gdvc708LxKHJBjmmXGBqbMw6mAMP66+TAYrSA4gW1303Ea6QDtYxVCaANJ87377eIV5rFnoNlu36nfdxU9HQQBJlzyrhgYsW9sBVdfeoOYNc08/HT41xrMX17gQ1faV5ZDDJWwLy8JjvuQfOdJTO5m03bzxyfIDiPTmBLGkC8goG9zcOLF4oNn4Tr2d4/bzatwJPkCJU/0dNunn9WXX2/XrEE1Rdlapuzm7cFZl6g7bhI9HVEXz/PtqjfY1gsKz8dqZDq00HCgykWkcP5C7qP0bSJQu23fJMa1o1A4uJbmL9HSgNQYr9zQh4IgDeHucLnysVXpAVJhCQAeZMphzkAWEhAHg1QYH/Ll6JdGOhXuJyZ32VyBwRFsADkAUgiXxoxoabAbtpOMU8iDj0rXcRkpMT54ZFqjNgkW1ykHIxkqHuHARwyhkKOYrzL4LYZs+cTZF1VNllu2B+JeTdOFZBpDRAS+ElprrBUIoSRCCFsPUXQ9JVKgdbWJGA6Am5oFNpW9ZPSYv2PgRSteKsdEvxjmm1gUM8f9UxnRLoM+0dBZXYNVghutyhYjBPeT/TbDr0e0ZZ//dM0YUwKm4HyQ9Dmk5hDvjP68RjXb+//SbfejMGzHm8URZU1KvNl+GWUBz41E9MpMnO3FrKL0EPlfk9tEwB4MZ9902XI3vvL7XThzcQ8jtoDYDFQnbgIm4/yrEfrX3ARsJihCL/469Gt4S/BW4u+M+G7IKdj7AvH/D5/CRfoGqwziAAAAAElFTkSuQmCC', jd: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAlVUlEQVR42sV9d7wkVZX/95x7q8PrFyc9ZhhmhgxDUJa8MCAKCohIRhQFXRcUWXUXQVcUs/sBxMhP3WURXBR1JSqoKKtkDCBpZAgyiWFyfKFfd1fdc/aPW1Vd1eHNENxff/rzPh2qq+p+74nfc+59hEkfDCLAQf3bYZTm08B+GNqbBnbCwDAVSzA7oEeTAwAABFDyApkX1HZA61eqFF8296C236ZPBoiSF2i+AMAEuwIjE5C1Or4Ym5/Cmsd01dNYuwZj/lwGrFDJ3Xzrgyb5zoA8NHPQcwbtcAJttycNzUAZsIhPqgAiSKcTUv7v1sFS3erx1Jy4DEYJQJwcw+nnBkE8FFiAgHAdqot008+x8Ke6cBk2e5hcbgjbABADCiiwK3r/mXc9m+b2oQdQQEJAoH7eCNTpFNQdoOywtR2IRIIof1bqfjZOAKI2gJpIKaAggBhswYAF7ChGf6hPfE0feA4bCCBQR1EyHQVHAAIupl1/aA46jGYEQB2RgyiIQAzmGKBu6LQPjLpIWTdlnETiWv56gJDHKH5Scp/pPQs0QhShUYY9kHZ6L+0XQR7CcgUMSLcqQV6t5qB8Le93NM1yiEKoAVMyG13G3A2gjvPfdeSdJMjLGnc6JyVznDVDSNSNks9NRjGa1k0BBwlgGOW79Zl/0JuXY3NqVToD5L+ej8ovzCFz0T+B0MJQ/pKZWeqood0AokkPaLHT1E0HM3hlcTfUyXjnLRTyE9yEKYIroXcZ1h0vNzyN1S0mibIOS6B7UOVBPmQKempwFiY5NeftInUHqOVD3kbZSaFUxbZpWVab2n1ZDpQMRtzmIuH9TBHBRshhcvUzWMsZe8QpOgqdjeKvzEFTqFxDZDvPectbnTRIoMwB2nawdjrD5G87fqWZU7U820+iHc9pwQ2EU8C/4nNmY0ABTobJ2aH8l9l3LnpqCDPoaJcL61ajhPwZaGsgUncI2hHpcAntgJomXylirfEvpJNr4jrCuZh+A52qUMp6MW96LqK55/O8GkLbquHUSaonsdN4pb4Jk56Zuti+5k+os+WKP6TJrGGsRg3Ud6Htx1B9EMt9GEleueahvNAeVgApiMBQbrN2qTugNqS62aB2l791551xZGgf5MuxRGhzu6kvRpsxTQVPAQ4he8k3lmITgdhf+WKe14MgglBOPrE1i6Bbsw54OSZGt9k2URdL1G4HcsZIIZ0MVva85BCV0XMJHa4AgdhBt0fxHJ4ZITKtEqGT3q5imx7pLGl3ELfx/C0j74C+AomVaT9SE4xkEowMjEPtHNpve/Q7CAM4k4d7UMiIzyS2dhsdTUcsKDYUTGDO/KVMZL6teWKb4KQGOIkTch9Km83O/SQDKAiI4MroewftHevwSTRVobnwgDq655fjwghghmFYA8vwquwEUYgwRFhvfUYhIgdVEMEwLMNyHABuk57mFCeBIB121nMJIJr7RFtwJJAiejv2BcgOo7An9QKOmoqgGaWg/N+W28rfvpcOIoggFKAOuCTwNaACeoooF9FToFKgxoCZiNQJNSKdiFBtoNpAowEXAT4dtICFCWAYCog25SN3S5Lk15S8ppzkxm9d5itRMOCoNW5UgBgghPNpcFgrdi+qTEHgIJQaCyYQA5wXvSx2ebC8sABoRAkoAQYHaN5c7DaLdtsOOw7TnKmY0U8DPegtoRSgYMEccwGqiBzqEap1Ha1h3aiu3Iyl6/S5Nbpolf51DVZvgWsADBQQBCCC80hR21ym9ykKpqb4cFvM5cdGCslEALEYEhBBh1Dai6bb11GFQSHEgGAYomjUABf7dS4jKMDlbYomd+bNRz0CqgAwNIX235uO2JMO3Q3zZ9OsoW214saiaNFfou0GsOtwTlA3V/XZVfr7xXrvs/j9C1i1AVCghIKFKkRVu0WeXkZSjNIoCYlQp/NNmgnuCKRQB7EIXodhusbs/n7avk5q2KI+DljssSPtOQ+lIlZs0D//FeNbEPQDfj68ZHmzatCoAyH6h+iYfejkg+movWjWlJy0Oomn2pvnplJ2iZubIbECBEPgjDlcP6b3P6e3/Rm/XIh164EAhRIU6rQtQGuPdIiaaX3HjDL31kGLKF2rf6L7zD4LzIyGRBzV6Pg38EVn0mF7oxjE97R4tX7rNvn67TAWJoAoyIAsGjUgoj12pve9kc74e5o7Pb60U4g0jdGrfChUBKJeoLVgPAK6YrPe+giufQBPLAYMCmWNlY6bcu3DSCWIZhxUljxCl8SbvMgVULhfl9KiwsF7REFYMObrF/H5b0vSW4mNERMAvelBd87lmHAoVVALoTWavwt97CR+xwKUC7njXz0oLQBlnLI68cqugUUBGAv1tkdx1V14/K9ASYMAnrSNGkCUCbXLCCyaUpZG29olbSJ/5QDBM1hHS/j1c/um6a1X8FH7JePk5sGicA4Fq/cudKd+HhvWYcp2/Ikz+MK3xtCEkuL4t3io98jp6xSpUGAIfYGONOTae+nLd2D9FsACggN2pqP2oB2GMNrQR5frbxZhdAy2N/b+rTwkOoqSAhZmGTaTKx+OO77Bb/w7NCIEtvNtRg6B0T88L1ffzJ89l3beLobGMP5WyORB0TxA3t87RSTKcANFfW4df/SH/Nc1uPx0euvrUDTN+3phnXzxF3r9gzAlwCSBAmWkqVv5BAwmd+sDfNJhCB2smexORWC4qYD8N4cmY4YSXDSRJlWVJCwSlTBylYLWIjMRmu37MBJBlTxEBlS2APSaB9wHfggOoJyPNFusUitJQOqnYlt0xN8QbatCiYiKgsDM9IptUwagrECpagIQFCqRE0CITCRBuaBMlPCIpIAKSlaue1je9z0EPXAdyAZqpb1TDsTJtloQJhjednTYsAmMsYZejYXqQpNQ6ihTUVYxqmooDKO4zJPetjWYiPi9h/JFxyEchemc6CdPp2gqNqnoa64WHp2Fjy383V2/nTFz+JR3nBIUAlV9hXLU4suyiqaAKBNThQHoSBS5CCBi4qL1yPrp0UiJQZDogH/ThS/ClCA6KbmeBGyvOUAenf/85jVf/9LXojCq1WqnnHXKV/7jq0T0ahUNrRipKjGNj45d/93rKpWes855V7lciuqRly8qcIxOKCAiKJWN3P2MO+YqWA9QtzJnNm1vA8ib+Vc2FnHCln952y8+fM4/DU0dMtYQaOP6Dd+//QcHLzhYImHDr0lM5N9KJLZiv3jx5//9m98tlcuHHH7ot7//7Z5yjzolIjJElmXCQYQCA0PEoAJHb/mm/voJBD35FKojKdySy/pSvqqIirz8IaiSoerY+De+/I1Kb4WIojASFQWeeOSxeOZfhTEiopbIzhbtxMjEA/c+MGN4eHjm8EP3PXjFZ68wPTatSLuxKBp3mlp6pwD40mPjJLlD/UMyDJHAE2bpV+ofgleAjlcuInrgdw8ufWFJqack6VkU1erEa6C9hFhPU5gsxsbGJqoTgDbqjWnTp91+061P/uEJ2xMoFERUYFVIBIioiDJpQ/iI3eiYvRGNJ9YanZCKn9wUV1UR+GdKYExSber2ePThP7VLyrTp07Y9MhQnLvMQyeTslC9iKsrlcrFUFFEARFSvN27971tSReEC24qR0MdNgECdKMCXHg9qEaLOxTVW9YITRxVefCgTiFIXh9thgokArFm1xhjORi7FUnHfv9sXwCT+XlWdcwDIEFs21qRPNkxMIuIP8JJBRMSkTnsHe2fOmhmGIRGJSKlcevQPjzaqDVOMM1vTY8iQhIDPe5nREDpyNzpyb0RVGMrAIe2SYKFxwgwfdjkQJ+BSV869M+GqABAUCul8G2PGxsb22W/fvV6/t4oy82RBExsALy1/6aXlK9avXV+v1Ym5f6BveObwDvPm9A/2p8LuZ4KYXOQMmQMPO+jh+x/u5V6JJAiCtavXrlm9ZoeddlCnXtxMD7sxp0IkAjEKYTB/8jh3z5OJEOUYxSxfaj06IjFAThEYapqwlKqjVuaunXP1ijB/3/m3/ugWG1gics5FYXThJRcaa1zkjDHd0NmwdsNNP/zpvb++Z8kLS0ZHRqMwUlUCmE2hVJg6fdper9vr+JOOf8vbjyVDKglGRABOOPVt13/7OnHi34ZhWB0fT/WRQKZk3LhoBDUgVTBrQ+joPenw+frA0wjKcNKplARA2aXxo8T0FicJHeXLJVnCVZEjKWOFN6yqJ55+4k677bRqxarNmzaPjYz+65cuPeyow8XJJOjc+5t7Tn3TyVd97itPPf5U2Agrlcrg0ODQlKHBKUN9g/2FQmHj+g133/mbj7zvw+9529lLX1hKHEcnbFgimbfLvNPfc8aGdRsKhQIz28D2DfR5EYtbvALiEks6VIU6AYE/cWxcK+xaZFeq1SS2zUoiyoxyD0Fb89xs0kLdKxs+clu2eNn3v3N9GIYnnvH2A//+QHHSUbk8OkueX3zGm0+v1+q9fb3OOe9I260bMxPThnUb9tx7zx/ccWNvf683Rv74eq1+wbs/eP/d94Vh+IY3H3XdLdfH3i4hh11dwo2hKRIHRJbBRAwYuEP/Tf/0fCJEncZbnRAnECFVdU6LRSoWCdrUqc55LnXgyrMY5ULHLqbHOWesueXGWz5xwcUzthuu1WpbCbUVhVJhw9r1//GTa4845ohUZ/0VJ6oT37v62mWLl37o4gvn7jyveV2NK4qN9Q0imALI15REqMfKTY/I6d+A7YW4jnbVOqU4SxP1eat2qetQSwUzQzFnawVEJC52zH7mJ/N6iv0P3n9o6pSRLSNegqRLDEZEJjDjo+P9gwM77jLPiw/ioJ9UtNxT/tAlF6a1r5brEoMtSUNUCark3Vko9Pb9sM9OWLgMtgjXXuZSdp7zVXE+v+HW0iS0cxCkmlB0+e6COItUMPMk6ABgZhGZu/Pcq6756pRpQ+vXrq9N1Lzvy7p5YwwRNRqNjes3FEvFL3ztizvsOEecMDVDNQKpUxe6qB5JJLn6RTIEKpAKNFOX1lAQGP6Xt0Cj/Fw3/9LGMXXicwuF6lC/RQvRRpk6K3UIhXLVim69BVtLbjesXf+j63/021/+z7LFy6rjVXHN2WTiUrk0c/bMBW864ux/fPecHedIJB2VkXxnSiTIJMbqJ5MgdQ03hlwgE4Asx3SoJYSR2/cyvLA6rkrkq5K0blRFVZxGzjHrtL6CZADKwYSYL2v/Ki5WE6BKRLfcePOipxZdcPGHBqcMxrqwDRgBcJFb/NwLi/+6eM1Lqzdv3qKqlUplxswZO+6y0y6771KulAG4hosz3sxYFMrMURStW7N25g6ztCULTSpJ4boGGeICyBIMExNE0GP1m3fLR76HoK/dVNOaURVV5zSMwsBgen9RNCcXWd3JtkVT+jaZaxUxlp97+rlTjjpp4/oN5//zBz7zlc+5SMw2ZPCqKiJmEtpXETUiJs6F4+mlSUXk4g987K6f/+qTX/rU2eed7RquRcEVCNc1AOIi2PqiGxMBAWFkwu39KazaBGMTniixA55Bi6BOvVWJpSxtadO2gAj5PoEMYARgYHBg6vSp28+Z/avbf7XyxZVsSLYh9yUiY4w6lUii0EUNF4UuakRRPYrqkWs4CcUbo5yJIEAhImRp4WMLf33HXSp67933tDTYaFqpZvJckvqCpqoStO50qIfPOxJaS1LQTC4mgAMcNCSSxOw1myS0rUCffJ4zZb6XnSmM3PCs4beceNz42PjoyMh3rvo2EYlsneZIxkDEHBtp/8IYYwxThtVua7NSVQLd+pNbmJkMHfmmI5ukWjMJVSiIPWkRv42zBWZ1ivcficEpCMMWJowd4FS9HDkQJUkZMmdGvpdEO4oSAAUTq+q5F7x3cGiw3NNzy403/+6u39nAuCiaBJosg5ybGd1axxrgnLMl+/zC5+685Y5CsTBt+tS3vO1YSGz41JNsSXGN4iSzeZW4MF4X3X6Qzj4UWoXh7JVYFQJyIEcsvuqqudxC8yIjLdPekucRRU5mzZ55/r9csGXzlkpv5dMfuXTpX5fawEaRQ5eW3GYA4dHq0qulyZg0ZmdUnBDIhe6Ll34hCqPxsfFT3nHa9FnTo1pIIM2OAbnZTqYgxksJJKAPvgnFCqIoKR16FSMIwRE74sjXSNJGnEwfUhaOrHkSzcGkALOJIvfu8979puOOHhsdq1arF5z9gZUvrrSBiaIoF1hqp1a0Ls15mtV2TcpKqqZkrrjs8j8+9Ec2PG/nee/94PukIUTcuV9apalZmd5hYtK6w/yZdMJ+kCoZ9iUxpCthFCTgUKlVoZK7lKywUIfOv9xgiUH40rf+bZfdd4nCaOWKle879dxFTy2ygXVORITapG8rPXy5iQIULnTWWlu2X/3cVf91zfcHBgcajcZnL//cwLQBCfNRUmI0tKkdTbuZ3DnFweSFxxAZiHh0iGKAIIASOSXRVO7iElHT1mguem7REcnYDSJyTqdMHbr6hu/M3H6mOFm3et25J59z249vNZbZcBQ5lXy1QLMimhlYQgQ3p8qJiAS9wcjoyCXnfeyab/3H4NDgxvUbL/3Cpw456tBwLGTmOJaPG4iS7FcBH2THsbVq1qAaRl2wYDcctDuiWlJGTuqw/tDQUBgQJwNu1lPzRqfd9LQEAQowcyOUOTvucO0t1++6527V8XGofvKf/vWf/+Gji59bbAPDllXEOSeizd46bXFPibsRFREXOQC2Ym3Z/s8dd5/11nfcefudfQN9mzZu+tfPf/Ksf3xnOBYa5ma3r+S0jHwjBlJHlvFl/mKRqCG861AgbIZ7L2zREKhH2gjAq7fsXt2IfXYKa6ocF2+bEWPmbbMupK2pBmVYEeekEPDoltHPXfzZO276WW9/X71Wr/RW3n7mSaedffque+4aIxupOJdCRKk6xJVRNkG8dDCqhg/d/9CN1/3wgd89UCwVwzAsFouf/vJlJ5719nC0YTwZmkkhY1EhkGWKnFtbdbZIlsiSGpCJa8Xx70TRY+ix5XrgZc3C4QsjGgnqYVSdZued/PFpe86Z+PKHojEnxjC1gdLWA0TIFdGoDSMRsZYJuOmGn159+bfWrl5TrvTUJmq9fb37H3LAG4970wGHHDBn3hy2PIk9Glm/5flnn3/4gYfvvfueZ//yLABr7US1euDfH3TpFz61++v3CLfUDZsWblibiRhxwWi17jbWpFAmBiyRgVoiJmVOf4oi04Yx3esTWDcCa6CgxVskjNz4FDvlyh/PvuTj7pTT3c1faVTFEWdbhbKixNSac7RnrdkPvTkILK9eueZ737rm5zf9bMvmkaAQOOdUtH+wf868OfN22XHuvLnTh2f09vYaw865WrW2YeOGVS+tenHp8mWLl61ds7Zeq9vAQhFF0byddzz3vHNPe+dpbEw4VjfWZIL6pntJWsuIS8ZtHJexSIslYoIlGCCVIPJ+BQiYxqq61yewchOshYKWjkqtl3q/9qPtLvqcFEqYMk2euKU+pT+se2vbFKImRpTr/GsXpZbclJOIrlgwAJa+sOz2H9/ymzt/s3zJ8iiKmDmJbZSY2N9pHPCIakwq+QMqvZX5+8w/8ZQTjz3h2Mq0PhkJRcR/m+vg1Cz5TmSJAo5Wj6hjtQWYWMVgiAzBX5MAKJUNLV2ve30CtYbvPaZlE1HvZd8YuvKbrtCvJqCJMbnpO41Tj2qMiaOclqXocIIBowMNkgpX+4ocb2tLRQNgfGziz79/5OF7H3ziz0+uWPriyMhI2AizJTBf2rGBLfeUp06butMuO+9/0P6HHnbo7vP3QAkYdWEYtqajWVRSOWJQwUA0WrUFQUE5gCGyUCYYIsPKRL4rVYR6LW58WN/1VRR6PZNP1YNPL/7h91IciHtXayM487Twx1fUqxKBVWMt88NmSjmaDrxHlgDImoMWpEQEokHgyzyAw5pVa196ccXql1ZvXL9hbHzcRZFhUy6XB4cGp82YNnPWrOHhGZUpvWCgAVdtOCds4utrJ4ea/ZAMcdnKyITbVEWxrGTARBZqCBkjzVAy4KKRgy/DI8+lLDVFmKulhAchAyeo9MhTd9RnT29MqAPDLwmlZsu4avyCCC30fkcz1PKaffyhKiIQGGNsQJiEEQmhDYnCUEWJQBRLcLMw1RGjRHy4wBxwtK6qIdTaeImrlyAmMuzR4bIlC73oB/rV2xD0pRS1+XRpVlIVIkARBBhfj6Hp+oYDpCFKnJaAYqZBmw6+aYPaMGrv66aU2ktIUiJmYgVcpC50UcO5hri6k7pzdefqUVRzUhcJnS+EpQ00BKjkCjbajCqTzFFAABlwQLBGQyVDXnbIAIbYEDGxgemxXGIeq+mHr9Or70RQyfQmEIXB7rnFaWwQRRie4Z76eaOvt9FApKRJRzBTa1Uj2xHNbRi1LFajpB0dCs6WMHNRolJaQfW21kfCycYMfvCaKVdoezqaKleRuWQwUcdACZ2W4pBnnX/6B7nq53h+OQopqRgzgTaZ1IQZFIdCESuX8LdutJ85XxrOkfHVV2Wob2akjPhoc/WIpHKknYtCmnT9p6pBbaQJUa5y54OEdB2iSkazJBMEtwPERFDqMfjLCnnbl2mfHenAnWiP7TF7ClWKUNBIVV9Yo/cvkt8sxMrVQAGFvjjUbpZHQaHdNdYvSlYa+OU6vRV57GfhDsP1mobKPqxljjtvUgliyi1nyVru1rJaIgJeLhhJjog4XdaMKJHGhiqXv6QJSSZXIIW20ncAgQrMFjxU0NO+rjf/D1AEwmQTD+8dIsCzVEUUCnGXYhvTya3L73xlxFpsXksfu8IYKrDaJIKP1wVkUta029FJsqAvtQiZJ/n9AjIDabJOmqSOMSixTqWkhIKaJCniG/TpIonGnVECiKpTFVVVGCIIDxXwyyf15vtRGEChjGI/ChXYAgzDMIIiin0o9sFaOInbE9qKW+YynpIpTWQENeihp57Azrth/93RcMIsmtfeNiPdWlDLM+uUcS7cFGJSpVTpKJEdLz6kmXy12eWVBdgzL+oNFnn7xcwBmYqlWkNOvRIbx8A2nlvNkOw+I99ai2ZqWCUzRN8m5GBL/OHPmOdeDCqmALEMzjAbkjm/aqtExCSnpupDqVVJB5XyI6KkSplfxV/FFIpSF3Tixi+Isiip860xXGC2oB6rF/0Azy5GUGrrmOu2DUBngDLKle3XUIEJsHkDnflRM1YrFKjAajjJG7RpH0SaS5hy64rj175DUH2TjYqS8z8hVcqqocu9JUlxST2XZqY9aWymuBDjFFBiKjIb4aGiXnevXnMHCv2J3d0qO9e5lY7RYYVr4mmcQ6mPHn+Ezr6YLRWsFlmtieNp0ebSz6zJyBRVQAnh4hvXUtvULMV4vVDVjEWOR61KkjbVJ1WaRN1UvAhK0lJJyoZKxljlqSXc+4x+8LuwZbyqJmf1NmgoL035jnxRFHto4eO0ZD2dejT5hZpx10CmcTmNoNO2EG16bUrsEGnOyuUiICjHupQjcTVRzgwDryogjWlbgoAYxlLJxug8vlxO+CLG6jAB9NV2gWcB8gGfZDBSEEGAQg89+nssWU8nH82WOHJkGNnxKgBizadj+XgsE0+nDVqaVv0piQHiILC5RN07qZQe1WTpd8KfsyFrucTWeHSWyXGfx7oRFAqJ6XlVq24otDu2tVEnaxt9bcALgbGobcIJb5UbrtTBXpmIIraRIBI4AamCQCCbTzs4s0ALmeWhyaIszRX2MrITG20lTRFpRj1QiN9DA8xkmQtgVhos4r5FctrlWDeGQqnN9NCrBwitOwRR/hNjUduie+2j112uB85HqM6pA3uMoE0Xanw0SHFjCJNy7IPjeJB8jqctXTZKqqpEvn+nmUZkC3Xxz5gZhrjAzMpFgx6jP7hPz/t/mHAIit26oV4BTFkVa083KfdWFIUKrVpFP7idimU9bD8OyETOUMwbUU7jQJlqYJqUpBG1ZkoLlHH5aSiUkvY+VtY4kCMiZstUYC6yMUqDBSjw8e/rxddADayFvCzZoZclQakxSpUju8mK7zu2cA7RKBYcKVdcrIfsQ4DWnIAdSGJv1Uwv/Zo0atL75MM5jSubcTqmgHfsmtGyOHxKUgwi9lwXW2IGFQ1KrE8swwXfxkOPIxjIVMS7bS6n2yxECWnv7I7ScY2Wd1XxcJDbiIYYxqA2BlvS95+Jj/+jztsOgNYiBYuHSdPkIC3N+bzYh7xI62+U1mT8On+f0Es6RI3JAyZfjSBSNoSKxUSoX7sVX/oJqlUUe+MFt513CNqWHdc6RolES8zsuVSIMnsuZYDw3EOKV37lq7FwgmgUQ9vp+WfqB95Bc7dTAA1Rp0okIN/vJkm2lRrahNYgxMFikwNoOrtkZwYwMXtSXcky9RgA+rM/4DM34PFnwJU4mWr1Mx27T2lSdChDOqgFL0OVFpnZe1AhbAUIOanJalxquf0+A9aiHkLHMTQL73yrnnuyHrBnHPiEKokPSuPjRKDivIZSTlazNYjkLxH7ZnAmChh+yfE9T+qVP8Uvfg8wipU4S+66pGmru+911j4FAvAzGKH7zHYLqNJorvuZ3B61SFYshjAepipsH95wEE59M059M6b3d+5LkCZhmlBi+XbarBdNff+mUdz1J73uLvz2MSBC0IdmcZG6jHmrO4KhbcNGZDYWMPfrOvssogWTN1u2briS7t3h13QIlBFFsAwzCAXu/iWhSFPm6tJV6Cmirwf9ZaqU0FNETxHFAEVLBRtzDobjLoqm9vlddJw6Jb8suL+M+5/Uj1yFVesAhq2As2FOOzc3+TY2HQnh1rYShQLmWWy2T2s4qanKrENSSV1QnDhowir6oD8KYSwK/Tj6cFm8Wr53k3KsMGQtCkUElsplBAEKARWLsAbGwDCxUb96xwuPxmUt7SnRzCGaPw+lHrdlArYMaxC5ePcLRX5lhHbahUO7rVJp20KngzF6WkfsE9oQqNlKzkYZEhitdYNM4zMANDZg/SYMlDRsqDRUQkgElYRwJLCBscQWxoADMpZsIf7EMmyAIIANqFDE1D6a2qsiRBbFAPUwu8NEJo5Fp62O2jcgTLf/07atclp34TWAIHoCm+1fNNwINxUcTeb0sldKdzNCZk0awRrUqgDojLP4nUdrjaj0Lqxar+s268bNOjqOalVrdTTqiKKkuGFBlsgATGwRBCgUqBCgVESpSJUSzRjEjEGaOqCbN2PzCNQh6EHk2pYd5Xb/aYuDMpIVp4I06SZqsQvbgIm/6BYCcJ+ZeTj1hF3tdCe/Fjv+xBIZg9om7PU6vupSfsthuV/UnI7VMDqB0Rq2jGN0QsdrqNYx0UDkPJlDhhBYb6GoUkRvGZUi+svoLZHfkIlU7/6z+8jX8fwSlAYSjJCPYzHptsNttjkWow4BgUADBA/oqiPkIQvgNq0uoIpAt2G7ibSCJlCK0SGgtonef6752qfQW0bkkNTXwYSSoVIF0yqvKmtU0HEHmYP/Xd5/ud56N0qDGTlCQqu3dnR30YC4vpuJJtC2N44ScJusjd9vD/Oc3aHQ6m0nD8OTkJqAxjhf8Vm++P0AEDm0rAvLGS/NexLahnA/8faRQ2AAuA9epd/9CUpTMnKETjHOywqjKW9xqQHZLfrtS6gZA9oCmQ1zMJVDyMvYs8S3MTRG+eor+aPnIoxAhPbVK9l9r9My48t4ZjyAKFT5bYfpik3406MIehKaeHIWtb2S0HH/q/hgBykg+E9Z9mNdaXyhW4F5sAvtDoWXkcx5q7yJPv8Z8+kL0Yhg7f/FfjAS+wR39Ef0nj+i2Jepm29V5DGpTKXEJxrQvaP7lqJKIPY+aQmiy9xGC3bbuL+mMahtpJNPM5++EGEEa7rOymv78IVKQ/xfn8LUKXCNZFwy6fWaGwXkX2f3oBRAHJyFvcw9uwRVv6t0vLTeAA+ifiSVdqViY6uKxgRXx4xZ5s7vU08J6KRZbUsPX5uHN/yRo6E+DPTrz36NoJQUEtt9Nm1DMaOpXxGkhOB3uvYD8pd073bOhpnvceuWISzBRFtRLwNX5c9/nGZMiTdbwv+J+KRnNgZO+B+Op9fti8Z4svZd2pa/y9a2Q9A8OmYZxt7jnsyGSZz13isQHetWbURYAkXdTsqMxhj2OoDfeypcZluqNvH5G5okX3Wyhj52FrTeCRTppFZdt4+IoCXYjZg41j2yAnVq37LdY2SAZzRc4FYu06gEE3YsmhBD6/xP5yKw8f+R2Gqr/N/iYRiqfPIRmLMjGtWMJZIu2yh0NEOqkBBSQrBMqwvcI89o1eT/wUZu/h1ggKc1OsKtvFurZVgGolzLDaFRw7S5fNrxUHQTn7+VfuUST0IkqJTopAVQv8OEtAHRTenisnkE53cRvFvXHuH++LRW2/9tROsIPUbLEb3ZrbpE1leBEowBIqgD1DC0SscswNQBOPf/TXyaHcbgtx4GeKK+w87I8WK4DF4KcZAIYoASbBXuEln0Zvfn5ai3o4OO/0PBJZ9eKZv3j1Z8R7eMQ0uwRXAAUqges8A559d+d9wSSKGvPUbayZkSaP89MG0awjpI24RI07q3gzg4hQZAEaaEYBzuO7p8/+hPV8pyD0THEGfyf34U7xc3B/YMrpzAlT01mBEU8MJDmDVtkltXv8Tc5EpBrzFAyQJ0MLkjz9P7HkbR94fl2MW2f2AgaxEt0vE7dPN/y9rlqCPzP55eSVXInz7NeYZh5pd6/+789+6z3+t32mmn4eHhnnLP7NmzOwPEIH6NAOr2P3cih8DIeV+Wa25AaQiRa+lKflHrNegaNBZrYyGqj+n40zqxBo1EAkhjpqrr438BIIVZM5xOmi8AAAAASUVORK5CYII=', tiktok: 'data:image/png;base64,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' };
const APP_ICON_IMG = 'data:image/webp;base64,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';
const LU_MARK = '<span class="lu-mark" aria-hidden="true">LU</span>';
const LU_MARK_SM = '<span class="lu-mark sm" aria-hidden="true">LU</span>';
const XHS_ICON_IMG = 'data:image/png;base64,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';
function mkFragments(lang) {
  const M = MKT[lang];
  const nav = M.nav.map(a => '<a class="nl" href="' + a[0] + '">' + a[1] + '</a>').join('');
  const hero = '<div class="eyebrow">' + M.eyebrow + LU_MARK + '</div><h1>' + M.h1 + LU_MARK + '</h1><p class="sub">' + M.sub + '</p><div class="cta"><button class="btn btn-main" data-go="#price">' + M.cta1 + '</button><button class="btn btn-ghost" data-go="#how">' + M.cta2 + '</button></div><div class="hero-note">' + M.note + '</div>'
    + '<div class="stage"><div class="phone"><div class="screen"><div class="notch"></div><div class="vid"><div class="play">▶</div></div><div class="cap">' + M.cap + '</div><div class="sheet"><div class="srow dim">' + M.dim1 + '</div><div class="srow dim">' + M.dim2 + '</div><div class="srow lu"><span class="ic lu"><img src="' + APP_ICON_IMG + '" alt="" draggable="false"></span>' + M.lurow + '</div></div><div class="toast">' + M.toast + '</div></div></div></div>';
  const modes = '<div class="sec-eyebrow">' + M.modesE + '</div><h2>' + M.modesT + LU_MARK + '</h2><p class="sec-sub">' + M.modesS + '</p><div class="modes">' + M.modes.map(m => '<div class="mode"><div class="e">' + m[0] + '</div><div class="mn">' + m[1] + '</div><div class="md">' + m[2] + '</div></div>').join('') + '</div>';
  // 平台图标墙（v6 定稿）：官方 App 图标瓷砖 + 角上画质徽标，点选展开详情卡；
  // Reddit/Pinterest 无官方图，用品牌色 + 字形瓷砖同套样式。图标随营销载荷编码下发。
  const tileIcon = t => {
    const badge = t[3] ? '<span class="tile-badge ' + t[3][1] + '">' + t[3][0] + '</span>' : '';
    const img = PLAT_ICON_IMG[t[0]];
    if (img) return '<span class="app-icon"><img src="' + img + '" alt="" draggable="false">' + badge + '</span>';
    const g = PLAT_ICONS[t[0]] || { c: '#888', d: '' };
    return '<span class="app-icon glyph-tile" style="background:' + g.c + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="' + g.d + '"/></svg>' + badge + '</span>';
  };
  const detailHtml = (t, gi) => '<div class="detail-head"><span class="detail-icon">' + (PLAT_ICON_IMG[t[0]]
      ? '<img src="' + PLAT_ICON_IMG[t[0]] + '" alt="" draggable="false">'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="' + ((PLAT_ICONS[t[0]] || {}).c || '#888') + '" d="' + ((PLAT_ICONS[t[0]] || {}).d || '') + '"/></svg>')
    + '</span><span class="detail-name">' + t[1] + '</span>'
    + (t[3] ? '<span class="detail-badge ' + t[3][1] + '">' + t[3][0] + '</span>' : '')
    + LU_MARK_SM + '</div>'
    + '<div class="chips">' + t[4].map(c => '<span class="chip' + (c[1] ? ' live' : '') + '">' + c[0] + '</span>').join('') + '</div>'
    + '<div class="detail-q">' + t[5] + '</div>';
  const plats = '<div class="sec-eyebrow">' + M.platsE + '</div><h2>' + M.platsT + LU_MARK + '</h2><p class="sec-sub">' + M.platsS + '</p><div class="tap-hint" id="tap-hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 9 5 12 1.8-5.2L21 14Z"/><path d="M7.2 2.2 8 5.1"/><path d="M5.1 8 2.2 7.2"/><path d="M14 4.1 12 6"/><path d="m6 12-1.9 2"/></svg><span>' + M.platsHint + '</span></div>'
    + M.groups.map((g, gi) => '<div class="plat-panel"><div class="group-h"><h3>' + g.t + LU_MARK_SM + '</h3><span>' + g.n + '</span></div>'
      + '<div class="icon-grid">' + g.tiles.map((t, idx) => '<button type="button" class="app-tile' + (idx === 0 ? ' selected' : '') + '" data-group="' + gi + '" data-idx="' + idx + '" aria-pressed="' + (idx === 0) + '" style="--glow:' + t[2] + '">' + tileIcon(t) + '<span class="app-name">' + t[1] + '</span></button>').join('') + '</div>'
      + '<div class="plat-detail" id="detail-' + gi + '" aria-live="polite">' + detailHtml(g.tiles[0], gi) + '</div></div>').join('')
    + '<div class="strip green">' + M.stripG + '</div><div class="strip amber">' + M.stripA + '</div>';
  const platdata = JSON.stringify(M.groups.map(g => g.tiles.map(t => ({ name: t[1], badge: t[3] ? t[3][0] : null, bcls: t[3] ? t[3][1] : '', chips: t[4].map(c => ({ t: c[0], live: !!c[1] })), q: t[5] }))));
  const how = '<div class="sec-eyebrow">' + M.howE + '</div><h2>' + M.howT + LU_MARK + '</h2><p class="sec-sub">' + M.howS + '</p><div class="steps">' + M.how.map((s, i) => '<div class="stepc"><div class="num">' + (i + 1) + '</div><h3>' + s[0] + '</h3><p>' + s[1] + '</p></div>').join('') + '</div>';
  const phead = '<div class="sec-eyebrow">' + M.priceE + '</div><h2>' + M.priceT + LU_MARK + '</h2><p class="sec-sub">' + M.priceS + '</p>';
  const news = '<div class="sec-eyebrow">' + M.newsE + '</div><h2>' + M.newsT + LU_MARK + '</h2><div class="news">' + M.news.map(n => '<div class="item"><span class="v">' + n[0] + '</span><div><div class="nt">' + n[1] + '</div><div class="nd">' + n[2] + '</div></div></div>').join('') + '</div>';
  const faq = '<div class="sec-eyebrow">' + M.faqE + '</div><h2>' + M.faqT + LU_MARK + '</h2><div class="faq">' + M.faq.map(f => '<div class="q"><h3>' + f[0] + '</h3><p>' + f[1] + '</p></div>').join('') + '</div>';
  // v7 新增两区（样稿 v7 定稿）：购物提取升级包（预告、不可购）+ 姐妹产品（外链小红书版购买页），同走编码载荷
  const upgrade = '<div class="sec-eyebrow">' + M.upE + '</div><h2>' + M.upT + LU_MARK + '</h2><p class="sec-sub">' + M.upS + '</p>'
    + '<div class="card promo promo-detail"><div class="promo-head"><div class="promo-head-copy"><div class="promo-name">' + M.upName + LU_MARK_SM + '</div></div></div>'
    + '<div class="shop-rows">' + M.shopRows.map(t => '<div class="shop-row"><div class="shop-platform"><span class="dot-ic shop-ic" style="width:40px;height:40px;flex:0 0 40px;overflow:hidden;border-radius:12px;display:inline-flex"><img src="' + SHOP_ICON_IMG[t[0]] + '" alt="" draggable="false" width="40" height="40" style="width:40px;height:40px;object-fit:cover;display:block;border-radius:12px"></span><div class="shop-platform-copy"><div class="shop-platform-name">' + t[2] + '</div><p class="shop-platform-desc">' + t[3] + '</p></div></div><div class="chips">' + t[4].map(c => '<span class="chip">' + c + '</span>').join('') + '</div></div>').join('') + '</div>'
    + '<div class="promo-foot"><p class="promo-terms">' + M.upTerms + '</p><div class="promo-buy"><div class="promo-price"><span class="plus">+</span><span class="cur">¥</span>15<small> ' + M.per + '</small></div>'
    + '<button type="button" class="btn btn-soon" disabled>' + M.upBtn + '</button></div></div></div>'
    + '<p class="promo-note">' + M.upNote + '</p>';
  const sister = '<div class="sec-eyebrow">' + M.sisE + '</div><h2>' + M.sisT + LU_MARK + '</h2><p class="sec-sub">' + M.sisS + '</p>'
    + '<div class="card promo promo-detail"><div class="promo-head"><div class="sister-ic"><img src="' + XHS_ICON_IMG + '" alt="" draggable="false"></div>'
    + '<div class="promo-head-copy"><div class="promo-name">' + M.sisName + LU_MARK_SM + '</div>'
    + '<p class="promo-desc">' + M.sisDesc + '</p><div class="chips">' + M.sisChips.map(c => '<span class="chip">' + c + '</span>').join('') + '</div></div></div>'
    + '<ul class="sister-features">' + M.sisFeatures.map(f => '<li>' + f + '</li>').join('') + '</ul>'
    + (M.sisNote ? '<p class="sister-note">' + M.sisNote + '</p>' : '')
    + '<div class="promo-foot"><p class="promo-terms">' + M.sisPriceNote + '</p><div class="promo-buy"><div class="promo-price"><span class="cur">¥</span>25.9<small> ' + M.per + '</small></div>'
    + '<a class="btn" href="https://lu-xhs-saver.onrender.com/buy">' + M.sisBtn + '</a></div></div></div>';
  return { nav, hero, modes, plats, platdata, how, phead, upgrade, news, sister, faq };
}
// 页面脚本第一段：解码营销载荷并注入占位区，随后绑定 hero 按钮的平滑滚动，并开启 /buy 的右键菜单拦截
const BUY_DECODE_JS = `(function(){var p=document.getElementById("mkp");if(p){try{var b=atob(p.textContent.replace(/\\s+/g,""));var u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);var j=JSON.parse(new TextDecoder("utf-8").decode(u));for(var k in j){if(k==="platdata")continue;var e=document.querySelector("[data-mk=\\""+k+"\\"]");if(e)e.innerHTML=j[k]}var gs=document.querySelectorAll("[data-go]");for(var g=0;g<gs.length;g++)gs[g].addEventListener("click",function(){var t=document.querySelector(this.getAttribute("data-go"));if(t)t.scrollIntoView({behavior:"smooth"})});document.addEventListener("contextmenu",function(e){e.preventDefault()});
if(j.platdata){var PD=JSON.parse(j.platdata);
var setDetailContent=function(gi,idx){var t=PD[gi][idx];var badge=t.badge?'<span class="detail-badge '+t.bcls+'">'+t.badge+'</span>':'';var chips=t.chips.map(function(c){return '<span class="chip'+(c.live?' live':'')+'">'+c.t+'</span>'}).join('');var tile=document.querySelector('.app-tile[data-group="'+gi+'"][data-idx="'+idx+'"] .app-icon');var icon=tile?tile.cloneNode(true):null;if(icon){var bb=icon.querySelector('.tile-badge');if(bb)bb.remove();icon.className='detail-icon'}var d=document.getElementById('detail-'+gi);if(d)d.innerHTML='<div class="detail-head">'+(icon?icon.outerHTML:'')+'<span class="detail-name">'+t.name+'</span>'+badge+'<span class="lu-mark sm" aria-hidden="true">LU</span></div><div class="chips">'+chips+'</div><div class="detail-q">'+t.q+'</div>'};
var detailState=[{idx:0},{idx:0}],detailToken=[0,0],detailAnim=[null,null];
var colCount=function(){return window.matchMedia('(max-width:640px)').matches?4:3};
var reducedMotion=function(){return window.matchMedia('(prefers-reduced-motion: reduce)').matches};
var tilesOf=function(gi){return Array.prototype.slice.call(document.querySelectorAll('.app-tile[data-group="'+gi+'"]'))};
var rowEndTile=function(gi,idx){var tiles=tilesOf(gi),cols=colCount();var end=Math.min(Math.floor(idx/cols)*cols+cols-1,tiles.length-1);return tiles[end]};
var insertAfter=function(node,ref){ref.parentNode.insertBefore(node,ref.nextSibling)};
var clearDetailAnim=function(gi,detail){if(detailAnim[gi]){detailAnim[gi].cancel();detailAnim[gi]=null}detail.style.height='';detail.style.overflow=''};
var runDetailAnim=function(gi,detail,frames,duration,token,done){detail.style.overflow='hidden';var anim=detail.animate(frames,{duration:duration,easing:'cubic-bezier(.22,.61,.36,1)',fill:'both'});detailAnim[gi]=anim;anim.onfinish=function(){if(token!==detailToken[gi])return;detailAnim[gi]=null;detail.style.height='';detail.style.overflow='';anim.cancel();if(done)done()}};
var expandDetail=function(gi,detail,token){var cs=window.getComputedStyle(detail);var natural=detail.offsetHeight,pt=cs.paddingTop,pb=cs.paddingBottom;runDetailAnim(gi,detail,[{height:'0px',paddingTop:'0px',paddingBottom:'0px',opacity:0,transform:'translateY(-6px)'},{height:natural+'px',paddingTop:pt,paddingBottom:pb,opacity:1,transform:'translateY(0)'}],320,token,null)};
var selectPlatform=function(gi,idx,animate){var detail=document.getElementById('detail-'+gi);var target=rowEndTile(gi,idx);var token=++detailToken[gi];detailState[gi].idx=idx;var inGrid=detail.parentNode&&detail.parentNode.classList.contains('icon-grid');var anchored=inGrid&&detail.previousElementSibling===target;
if(!animate||reducedMotion()||!detail.animate){clearDetailAnim(gi,detail);setDetailContent(gi,idx);insertAfter(detail,target);return}
if(anchored){clearDetailAnim(gi,detail);var oldH=detail.getBoundingClientRect().height;setDetailContent(gi,idx);var newH=detail.offsetHeight;if(Math.abs(newH-oldH)>1){runDetailAnim(gi,detail,[{height:oldH+'px',opacity:.35},{height:newH+'px',opacity:1}],240,token,null)}else{runDetailAnim(gi,detail,[{opacity:.35},{opacity:1}],180,token,null)}return}
if(inGrid){if(detailAnim[gi]){detailAnim[gi].cancel();detailAnim[gi]=null}var cs=window.getComputedStyle(detail);var curH=detail.getBoundingClientRect().height,pt=cs.paddingTop,pb=cs.paddingBottom;runDetailAnim(gi,detail,[{height:curH+'px',paddingTop:pt,paddingBottom:pb,opacity:1},{height:'0px',paddingTop:'0px',paddingBottom:'0px',opacity:0}],200,token,function(){setDetailContent(gi,idx);insertAfter(detail,rowEndTile(gi,idx));expandDetail(gi,detail,token)});return}
setDetailContent(gi,idx);insertAfter(detail,target);expandDetail(gi,detail,token)};
var tapHintDone=false;var selTiles=document.querySelectorAll('.app-tile.selected');for(var sti=0;sti<selTiles.length;sti++)selTiles[sti].classList.add('hint-pulse');var dismissTapHint=function(){if(tapHintDone)return;tapHintDone=true;var hp=document.querySelectorAll('.app-tile.hint-pulse');for(var hi=0;hi<hp.length;hi++)hp[hi].classList.remove('hint-pulse');var hint=document.getElementById('tap-hint');if(hint)hint.classList.add('gone')};var tiles=document.querySelectorAll('.app-tile');for(var ti=0;ti<tiles.length;ti++){(function(tile){tile.setAttribute('aria-controls','detail-'+tile.dataset.group);tile.addEventListener('click',function(){dismissTapHint();var gi=+tile.dataset.group,idx=+tile.dataset.idx;var sib=document.querySelectorAll('.app-tile[data-group="'+gi+'"]');for(var si=0;si<sib.length;si++){sib[si].classList.toggle('selected',sib[si]===tile);sib[si].setAttribute('aria-pressed',sib[si]===tile?'true':'false')}selectPlatform(gi,idx,true)})})(tiles[ti])}
var lastCols=colCount(),resizeTimer=null;window.addEventListener('resize',function(){window.clearTimeout(resizeTimer);resizeTimer=window.setTimeout(function(){var cols=colCount();if(cols===lastCols)return;lastCols=cols;[0,1].forEach(function(gi){var detail=document.getElementById('detail-'+gi);detailToken[gi]++;clearDetailAnim(gi,detail);insertAfter(detail,rowEndTile(gi,detailState[gi].idx))})},120)});
selectPlatform(0,0,false);selectPlatform(1,0,false);}
}catch(e){}}})();`;
// ===== 多页站点导航（ytfix50）：只留购买/快速上手/支持平台/联系（点击复制微信号）；取卡下单后才给，不进公开导航 =====
const SITE_NAV_STYLE = '.site-nav{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}'
  + '.site-nav .logo{width:34px;height:34px;border-radius:9px;overflow:hidden;background:none;flex:0 0 auto;display:block}'
  + '.site-nav .logo img{width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit}'
  + '.lu-toast{position:fixed;left:50%;bottom:34px;transform:translate(-50%,16px);background:#20222a;color:#fff;font-size:14.5px;font-weight:700;padding:12px 22px;border-radius:999px;box-shadow:0 14px 34px rgba(32,34,42,.3);opacity:0;pointer-events:none;transition:opacity .25s,transform .25s;z-index:999;white-space:nowrap}'
  + '.lu-toast.show{opacity:1;transform:translate(-50%,0)}'
  + '.site-nav .brand{color:#20222a;text-decoration:none;margin-right:4px}'
  + '.site-nav .nl{display:inline-block!important;padding:6px 13px;border-radius:999px;white-space:nowrap}'
  + '.site-nav .nl:hover{background:rgba(255,211,230,.55)}'
  + '.site-nav .nl.on{background:#20222a;color:#fff}'
  + '.site-nav .langrow{margin-left:auto}';
const SITE_NAV_STR = {
  zh: [['buy', '/buy', '购买'], ['guide', '/guide', '快速上手'], ['platforms', '/platforms', '支持平台'], ['contact', '/contact', '联系']],
  en: [['buy', '/buy', 'Buy'], ['guide', '/guide', 'Quick Start'], ['platforms', '/platforms', 'Platforms'], ['contact', '/contact', 'Contact']]
};
function siteNavHtml(lang, active) {
  const L = lang === 'en' ? 'en' : 'zh';
  const links = SITE_NAV_STR[L].map(n => '<a class="nl' + (n[0] === active ? ' on' : '') + '"' + (n[0] === active ? ' aria-current="page"' : '') + ' href="' + n[1] + '">' + n[2] + '</a>').join('');
  return '<nav class="buy-nav site-nav"><a class="logo" href="/buy" aria-label="LU"><img src="' + APP_ICON_IMG + '" alt="" draggable="false"></a>'
    + '<a class="brand" href="/buy">' + (L === 'en' ? 'LU Saver' : 'LU 保存助手') + '</a>' + links + langToggleHtml(L) + '</nav>'
    + '<div class="lu-toast" id="luToast" role="status"></div>'
    + '<script>function luContactCopy(){var t="Yelan516_";var msg=' + JSON.stringify(L === 'en' ? 'WeChat ID copied: Yelan516_' : '已复制微信号 Yelan516_') + ';function show(){var el=document.getElementById("luToast");if(!el)return;el.textContent=msg;el.classList.add("show");clearTimeout(el._t);el._t=setTimeout(function(){el.classList.remove("show")},2600)}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}document.body.removeChild(ta);show()}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(show).catch(fb)}else fb()}</' + 'script>';
}
const SITE_PAGE_STR = {
  zh: { homeTitle: 'LU 保存助手 · 年卡版', platTitle: '支持平台 · LU 保存助手',
    ctaT: '一张年卡，用满一年', ctaS: '国内版 ¥19 · 海外版 ¥25 · 通用版 ¥39，付款后系统自动发卡。',
    ctaBuy: '立即购买年卡', ctaGuide: '快速上手', ctaPlat: '看看支持的平台',
    platCtaT: '你常刷的平台，都在这里', platCtaS: '选好版本，付款后系统自动发卡，5 分钟内就能用上。' },
  en: { homeTitle: 'LU Saver · Annual Pass', platTitle: 'Supported Platforms · LU Saver',
    ctaT: 'One pass, a full year', ctaS: 'Domestic ¥19 · Overseas ¥25 · Universal ¥39 — your card is issued automatically after payment.',
    ctaBuy: 'Get the Annual Pass', ctaGuide: 'Quick Start', ctaPlat: 'See supported platforms',
    platCtaT: 'The apps you scroll every day are all here', platCtaS: 'Pick your plan — your card is issued automatically after payment, ready within 5 minutes.' }
};
function siteCtaHtml(lang, title, sub) {
  const P = SITE_PAGE_STR[lang === 'en' ? 'en' : 'zh'];
  return '<div class="card" style="text-align:center"><div class="sect" style="justify-content:center">' + title + LU_MARK_SM + '</div>'
    + '<div class="tip">' + sub + '</div><div class="cta">'
    + '<a class="btn" href="/buy">' + P.ctaBuy + '</a>'
    + '<a class="btn btn-ghost" href="/guide">' + P.ctaGuide + '</a>'
    + '</div></div>';
}
function homePageHtml(lang) {
  normalizeData();
  const L = lang === 'en' ? 'en' : 'zh';
  const P = SITE_PAGE_STR[L];
  const all = mkFragments(L);
  const payload = Buffer.from(JSON.stringify({ hero: all.hero, modes: all.modes, how: all.how }), 'utf8').toString('base64');
  return '<!doctype html><html lang="' + L + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + P.homeTitle + '</title><style>' + PAGE_STYLE + SITE_NAV_STYLE + BUY_PROTECT_CSS + '</style></head><body class="buy"><div class="wrap">'
    + siteNavHtml(L, 'home')
    + '<div class="hero" data-mk="hero"></div>'
    + '<section id="modes" data-mk="modes"></section>'
    + '<section id="how" data-mk="how"></section>'
    + '<section id="price">' + siteCtaHtml(L, P.ctaT, P.ctaS) + '</section>'
    + '<div class="foot"><a href="/platforms">' + P.ctaPlat + '</a> · <a href="/guide">' + P.ctaGuide + '</a> · <a href="/contact">' + SITE_NAV_STR[L][3][2] + '</a></div>'
    + '</div><div id="mkp" style="display:none">' + payload + '</div>'
    + '<script>' + BUY_DECODE_JS + LANG_JS + '</' + 'script></body></html>';
}
function platformsPageHtml(lang) {
  normalizeData();
  const L = lang === 'en' ? 'en' : 'zh';
  const P = SITE_PAGE_STR[L];
  const frag = mkFragments(L);
  const payload = Buffer.from(JSON.stringify({ plats: frag.plats, platdata: frag.platdata }), 'utf8').toString('base64');
  return '<!doctype html><html lang="' + L + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + P.platTitle + '</title><style>' + PAGE_STYLE + SITE_NAV_STYLE + BUY_PROTECT_CSS + '</style></head><body class="buy"><div class="wrap">'
    + siteNavHtml(L, 'platforms')
    + '<section id="plats" data-mk="plats"></section>'
    + siteCtaHtml(L, P.platCtaT, P.platCtaS)
    + '<div class="foot"><a href="/buy">' + P.ctaBuy + '</a> · <a href="/guide">' + P.ctaGuide + '</a> · <a href="/contact">' + SITE_NAV_STR[L][3][2] + '</a></div>'
    + '</div><div id="mkp" style="display:none">' + payload + '</div>'
    + '<script>' + BUY_DECODE_JS + LANG_JS + '</' + 'script></body></html>';
}
function buyPageHtml(lang) {
  normalizeData();
  const S = BUY_STR[lang];
  const B2 = BUY2_STR[lang];
  const cfg = data.buyConfig;
  const wxLink = '<a href="javascript:void(0)" onclick="wxCopy()">' + S.CONTACT_LINK + '</a>';
  const li = a => a.map(x => '<li>' + x + '</li>').join('');
  const tierCard = (t, name, price, items, btn, hot) => '<div class="tier' + (hot ? ' hot' : '') + (t === 'all' ? ' on' : '') + '" data-t="' + t + '" onclick="selTier(this)">' + (hot ? '<span class="tag">' + B2.TAG + '</span>' : '') + '<div class="tn">' + name + LU_MARK_SM + '</div><div class="tp"><span class="cur">¥</span>' + price + '<small> ' + B2.PER + '</small></div><ul>' + li(items) + '</ul><span class="tbtn" onclick="event.stopPropagation();buyTier(this)">' + btn + '</span></div>';
  const tiersHtml = '<div class="tiers">' + tierCard('cn', S.V1, cfg.priceCn, B2.TCN, B2.TB_CN, false) + tierCard('global', S.V3, cfg.priceGlobal, B2.TGL, B2.TB_GL, false) + tierCard('all', S.V5, cfg.priceAll, B2.TAL, B2.TB_AL, true) + '</div>';
  const offNote = !cfg.enabled
    ? '<div class="tip" style="color:#c60">' + S.O12 + '</div>'
    : (!cfg.qrImg && !cfg.aliQrImg && !cfg.paypal ? '<div class="tip" style="color:#c60">' + S.O13 + '</div>' : '');
  const payload = Buffer.from(JSON.stringify(mkFragments(lang)), 'utf8').toString('base64');
  const Lsub = {}; for (const k of ['O9', 'O10', 'E3', 'L6', 'L8', 'L9', 'L10', 'L11', 'STAT']) Lsub[k] = S[k];
  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + S.T1 + '</title><style>' + PAGE_STYLE + SITE_NAV_STYLE + BUY_PROTECT_CSS + '</style></head><body class="buy"><div class="wrap">'
    + siteNavHtml(lang, 'buy')
    + '<div class="hero" data-mk="hero"></div>'
    + '<section id="modes" data-mk="modes"></section>'
    + '<section id="plats" data-mk="plats"></section>'
    + '<section id="how" data-mk="how"></section>'
    + '<section id="price"><div data-mk="phead"></div>'
    + tiersHtml
    + '<div class="card" id="ordCard"><div class="sect">' + S.O1 + '</div>'
    + '<div class="steps4"><span class="stp"><i>1</i>' + S.O2 + '</span><span class="sarr">›</span><span class="stp"><i>2</i>' + S.O3 + '</span><span class="sarr">›</span><span class="stp"><i>3</i>' + S.O4 + '</span><span class="sarr">›</span><span class="stp"><i>4</i>' + S.O5 + '</span></div>'
    + '<div class="oversea">' + S.O6.replace('{contact}', wxLink) + '</div>'
    + offNote
    + '<div class="tip" style="margin:4px 0 12px">' + S.O7 + '</div>'
    + '<input id="contact" placeholder="' + S.O8 + '" maxlength="100">'
    + '<button class="btn blk" id="go" onclick="createOrder()">' + S.O9 + '</button>'
    + '<div class="tip">' + S.O11 + '</div>'
    + '</div></section>'
    + '<section id="upgrade" data-mk="upgrade"></section>'
    + videoSectionHtml(lang)
    + '<div class="card"><div class="sect">' + S.L1 + '</div>'
    + '<input id="lkNo" placeholder="' + S.L2 + '" maxlength="30" style="margin-bottom:10px">'
    + '<input id="lkContact" placeholder="' + S.L3 + '" maxlength="100">'
    + '<button class="btn blk" onclick="lookupOrder()">' + S.L4 + '</button>'
    + '<div id="lkRes"></div>'
    + '<div class="tip">' + S.L5 + '</div></div>'
    + '<section data-mk="news"></section>'
    + '<section id="sister" data-mk="sister"></section>'
    + '<section id="faq" data-mk="faq"></section>'
    + '<div class="foot"><a class="wa waGate" style="display:none" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">' + S.C1 + '</a><br><a href="javascript:void(0)" onclick="wxCopy()">' + S.C2 + '</a> · <a href="https://xhslink.com/m/4ZWouTOYhVU" target="_blank">' + S.C3 + '</a><br>' + S.C4 + '<div class=\"lu-sign\">' + LU_MARK + '<span>' + (lang === 'en' ? 'Saver · Original design' : '保存助手 · 原创设计') + '</span></div></div>'
    + '</div>' + wxModalHtml(lang)
    + '<div id="mkp" style="display:none">' + payload + '</div>'
    + '<script>' + BUY_DECODE_JS
    + 'var L=' + JSON.stringify(Lsub).replace(/</g, '\\u003c') + ';'
    + 'function F(t,m){return String(t).replace(/\\{(\\w+)\\}/g,function(_,k){return m&&m[k]!=null?m[k]:""})}'
    + 'var selT="all";function selTier(el){selT=el.getAttribute("data-t")||"all";var ts=document.querySelectorAll(".tier");for(var i=0;i<ts.length;i++)ts[i].classList.toggle("on",ts[i]===el)}'
    + 'function buyTier(el){var c=el.closest(".tier");if(c)selTier(c);var o=document.getElementById("ordCard");if(o)o.scrollIntoView({behavior:"smooth"})}'
    + 'async function createOrder(){var btn=document.getElementById("go");btn.disabled=true;btn.textContent=L.O10;try{var r=await fetch("/api/buy/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contact:document.getElementById("contact").value,tier:selT})});var d=await r.json();if(d.ok&&d.orderNo){location.href="/buy/"+d.orderNo}else{alert(d.error||L.E3);btn.disabled=false;btn.textContent=L.O9}}catch(e){alert(L.L11);btn.disabled=false;btn.textContent=L.O9}}'
    + 'async function lookupOrder(){var res=document.getElementById("lkRes");res.innerHTML="<div class=\\"tip\\">"+L.L6+"</div>";try{var r=await fetch("/api/buy/lookup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:document.getElementById("lkNo").value,contact:document.getElementById("lkContact").value})});var d=await r.json();if(d.ok){var st=L.STAT[d.status]||d.status;var h="<div class=\\"tip\\" style=\\"color:#2c7a3f;font-weight:600\\">"+F(L.L8,{status:st})+"</div>";if(d.status!=="cancelled")h+="<a class=\\"btn blk\\" href=\\""+d.url+"\\">"+L.L9+"</a>";res.innerHTML=h}else{res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+(d.error||L.L10)+"</div>"}}catch(e){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+L.L11+"</div>"}}'
    + waGateJs(lang) + 'waGate();' + LANG_JS + WX_JS
    + '</' + 'script></body></html>';
}
// ===== 快速上手页 /guide（ytfix48）：结构参考同类产品的上手页，文案原创；中英双语与购买页同判定 =====
const GUIDE_ICONS = { shortcuts: 'data:image/png;base64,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', photos: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAABGv0lEQVR42u29abAk2XXf9zv35lLLW7tfr7PPAIMZbASIhQQBCoIELghLJG2S4CJaYjjskBySwrINRcghh2mGQptJRUjWB5tShCzRomXMADIlUgIhQAZAEjtAkJrBzGC2nqVnenp/a22ZeY8/3JtVmVlZ9V4vQykceh0V/epVVVZmnnPP8j//c65wiz+qagERkbz69yeffHL1zjvvvM8Y84CIvMFaeydwVlVPWmPXFO2rak9EUiAGYhFjRTCqGFVnRAQREV6nHwUEUC2f3f5jqvrfRMQBTlWdqhZApkqm6sYiMlDVg8K5XYFLwKtZlp0Hnh2P9blnn33i3Ac+8IG9xn2PABWRgn8fP4888ohVVVM+f+6559b39vY+PBwO/9pkMvl0nucvFkUx1v/4c0s/WZaPJ5PJi4PR6NM7Ozt/7cqVKx/+xje+sV5RBPPII4/YPzTBq6pUv/Dq7u77R6PRP8yy7NUF11Coal55FOHhqg/n3P9vhdi8snCt02svisKpalG036u5n8lk8ure3t4/fOWVV95ftcSqesPWUm7U3JcmZ3d394Npmv6VJEl+uPIWFx7inDPGmBv/jsoHpuZ0wckueq8seE/b85s18bfjM83r0nbhqHMOY4wLbzHhgXOO0Wj0Wzs7O3/r7NmzX2jK6LYqQHngK1eu3LmysvLX0zT905XzLgCr4XiyzDce8UurN+d2Cu1Gvn/ZZ270nG71/dXnzjk1xhSADYuNwWDwqxcuXPirDz744PkbUQI5iskPQZ7b29v7qU6n83ejKDodVrqGk3jdhfJ6rtzbKZzbdX569BVahLeZ8Xj82u7u7l86efLkx0N8piKiN60AqirGGFVVDg4OfqnX630svJQD0c1cJC1m76jm8TATf5ggbsdK5jYqyu1yV+F9U5lcv379l48dO/aXRQTnnCxTArNE+EZE9LHHHksGg+EngvCLsPIjFvgtPYLJuZkbLgs0Vhq/6yHH0AWKuOwa9CaVvE3p9WZX45LPhs9FQTbF5ubmx7a3tz/x8Y9/PBEj+gu/8AvmhiN9VTWPP/54MhgMPlUGn69rZHwD762G0DfymaN87rDPtj13t+Ee3K4cKGQYE1XV6zvXP/XII48kqmoWZQiywOcbESmGw+EnOp3OjwNZAGv+489NuI7X080scR0ZEO/u7H5yfWP9JwJg55ruYM40fP7zn7ciUhwcDH9pmfBv1UzqTR6j+TldYirnvkc1PBzqCnA5uMz/rzloAerCw79Xl6RoepPCuhH3oUuuUZe7sRjI1tbXfvzatWu/JCLF5z//ebvUApTpw+7uwY+vrvY+AWQKsdyklt+K5ush6eSyQHH+817ouALEgInag+ki84I31r+vGrGIoMiRM4nbkW4eljofGvSqIiIZEF+6dOknTp069clmiijVoA/g8uXLpzY2Nv5dHMfHDgsU/zAjZz1C9jD/NwUXsClTMWKDS3BwASa7Ya2sQf8U9E6CWG8JipH/XSxIqQhmCdJxxBrBDSyUo2Q4R3iPAxiNxtfOnXv+7Q8//PDFSm2ipgBWRIrRaPRP0zT9U81U77CVt8isHDX/1kM+v9AEhzfI3IHVr2ib+L9dexqe/X/g4udg8DQU28AkmPoEzDr03ghn/ig88KOw9VZwY8jHYFNvEcQrgQaFkCOu1KMoxWHp8aL7f8Rj5EC0u7v3a+vraz9XtQJSFf7Ozs73ra6ufjG8aHVJUi4SKl6VsxAFlVk1rLZyw/vL2p5WjimV42j1OwjHq/69+lrlLkyPH7yjuhyxCeycg6//Tbj0L6CzC2ni9boA8hATEPx+MYHhBIpNuOs/hfd8DDbfBONdr0jiXYOKQYJh1KmLqEujen9EK+faEkNUlVlkpr814UpD6SsHksb9nNNI7wqKoijsa6+99v4777zzS6XMpZLzu9Fo9Jk0TT8MFAp2/gxvQxR0k58//O06tXiiBWoS5Nv/BL71V2BtH/prsDOG6/twMPHCr6LrFkgj6Cc+6hkcgNuC7/3r8Nafh8m+dyMm9kpA1TXILV3/VFluz61aEA9QGIPd29v77Nra2g+UMpdSE7a3t9+7urr6FWOMKhj0RsM7XaR+tzm0aTOCVZ+fg02QL/1VeP5vwV13wPYIzl+FoQsecUHoXX51Aqx3IFa4PoZ3/Pfwfb8I+QBMCiZGTYgPaCrBUfA9DnGMLKmE6BGcBa1/ExGX57lcuXLle8+cOfM1VbVTH9/pdP6sMUaAAi0DPz0kedElCdiyz+vhgjzSGlgg/C//T/DC34R77odzF+DKYLbamzlU2/0eA1dG0DOw0YXf+zv+9e/7nyE7CB/REB7b0pEuAa71BqKAtmvWIy4IliqCc7goiqJuv/9nga9RAj6XL19etdb8yfAmuzj7vNnMn1s81hFeD8LnO/8Mnv8bcPcb4JnzcGkwu5yyWF1UfneVspareRI4cHBtBGupV4Infw2iLpIPfUrpihlm0GpOjrJ49Bbuid7QvVUtLEAax3/yySefXBWRwgDEnfh7oig+4ZEifT1Bq9cncXTO5+5755Hf+xjcdRe88Bpsj/0qbRPyot/L95Y/Y4W9CXQMfOmvws5zflEV46AARYhe/8O/U0aMAK7T6ZzY3Nz8nmmOn0bpB6s5442v3dkN0DkF1cb7tTVCmR5jitYFJK7xvHyfTt+LF4JY5Ft/G9b2YDeHK3uzK2oT/mEQYtUajBUKA4Or8K3/FWzscQLNZughLpxX5Qtq51y5nkXPb5eB1cVexTnnALrd7genCmCt/Z5g/oXaOfsTnMlldtJaEY6XQ/2ipv8axxKVmlDL4+M0mFUHRTF7OFdRgGBxK1eo6lCbwM6LcPGfw8oJuHBpCR58k9jsuIBE4Ll/Dte+A8aAm3gFcMXsplXulfpcMyhKhpKF5zMfJFTv8ezeQf0+19/D7B5X703FFU1fq0LgISMEiKLIW4CLFy+uiPAwgDHI9MurV1/RTl1SvFx8j3Xu9/JiSkGrCESRf8Tx9CHG+vfkORQFog6cIqUCusznUS/8S0j2YD+HweTQlbC0BtuW2RUKamG4Cy/9G8TEHjdwhY+b1aHqgoAnXsASoyZBTYra1GcQkgThjFGdoOSNwEQXe5RmrKHVy9Qp/KsNOFgr91sComKMefjxxx9fieI4vl/EnPIWwJmbq3TfeFLq/bbxggbY24PLV2F7G8Zjj7z1e3BsE44fh07qFWWSIUZQY2YAiIJc/LfQW4FL+0cLntuyKDmkVuoCXvDK78Bb/otQQMq8YpB5g2p63q7mY5h8B8legOKqF7Dpgz2LJvdCfNof3x14syZxgJqlJbW8nT9iggKcWl9fvz+KougN1tr4D6FqOc1FUPWCn0yQ3/t95A8eg9cuwmjkX3ezqh02gvU1eMP96LveidxzD+Q5kmVgDSIGHVyB4TOw0oHB9cMBmLYsSRZYgKosCgeJhe2n0eFlSDd99iEjsOt+hR/8PrL/KJJ/HuyLYAdgsgDIKuQpUmyh8k7o/Qi6+hGwG+B2AvIevb6KIFAUhSZJEidJ8oYoiqL7G/r9+kTqKt5cGgNRhHztm8jnvgC7e9DtgLWQpjAp/SR+VRiB3V340leQL30VffND8JEfhNOnYLCPJj1k77zH9os+ZFk9BT/q/WtTBMN8kcGkML6ODF5D0w1wIzQ+i4yfgeu/hJh/A6sZpF0fOE66kCdeqQVIAXMNKX4TBr+O7DyMrv236MZPgY59/cHEoCX59+gFqKOuYBEv6ySJ7o8w5u7WA2kFp1z4JbNn8/heIy1whffvoxHyf38CefoZb9pXV+DKFdje8aa/KCrAuAFroNOBlT50UuSxx+GJp+BPfAR9/3sQp7B/IZRzg4U5zJ9zhLigzQogHv1zE3R4CTYfAtNHLv8KMv6bcLKAZAN29707G45CvaGhkLH119RfheR5ZOfn4eBfo6f+DthVcCOQNBRJCMowOx9FZvWT2mn7P4YycCXqqpexZyFddHdkRc7U3bpOv0wbAeBMtAFaDJWIMtqcFW6k7n+dQ6yF3V3MP/g/YDj0K/jFl73ws3xBgFNAkcNk4mOEJIHNDa8UH38Ueekc+tM/B+Md//5cwkmEE6lWVBZWYBZYgJoCiLdcIt5IqkMmA1Qscv6/g96jHnLeHcLL52BUtJfvSkUYFTA6gL0D6KawtoWMP46cfxZ39tcgOukti0krKKMFrVYgdb4ahgQlqGYEC5NvjDFnIlU9EQJAqUXrenggqM1wVVuUxjl/cqMx5h/+Y2+iu114/Ak4OJgpXTNnbit3jUZw8ZK3Bhsb8MUvIwcOvtd5kkderpbypriwinR5lUUWKIJInRgi4WEiyHaR838e1j4Fx8/Cyxc88FQ9hlsC8Zev749hfBnWNsH8HvLqz6J3/HMwXZ9NaDI7F0yoPrYgjqpHDs1n/EB3Qkaj0e+nafpdOFyhhbmdbt8HTgUkCfYf/1N4+bwX/ref9MKUoCC1XF8XB68iM1PcSeDYmsftO8/DH3nKf+eLL4KV+WNW8nR0CYtBKko3/c5SEYBeB/II7lb43gFEXXjpGgwbEZQuQXvbrIwFVtfA7aLpT+BO/+8+JjBdIAaJwjmYWw4KVdVFUWT29vb+wIhI3yuju/0ZQJ5DkiDf+D145lkfzX/naRiPQm5d+MjaVR9a/73C4/NAkc6sweWrHpy5lMGXIsiNh4SdDalZqPOKmbF7sMGc28YjfLb5t+nnymMb2BY4nXmhPXMN9qmjjm11BmW+JlF9vQD2dkFWkINPILufBOmAG87Ao6Yi33wWLqE62DdAd1Fqr3MmvwHkLHIQJcnCGBiNMJ//bdjagpdehoNQnClRv6nQw0NdXejl79MVXSFtjsdw5RoYB7sxfNlAHgSnLUqACf+XwjUzIZvK85qCmJnw1cAesLXqgaHnhjAIC/IwobchktqiBMMBiMFc/3tQXAvXGiBnChQ3hY+1zeDoYnS7Ss4Jf+waH25WAcQZJF9DkirYe1UFZrBkBfIFtHAeyXv8Cdg/8L7/8pXKam6s7qmwqxg/lfdVIM2psgCTMWwfQCSwk8CXY8jMTAmopFOmKui2lW5mhNDqw/gAjF2F4yte4V4eebMfYtXWWsOih2tRhPIxceAimDyB7H/Gp4Ru7IVfLoISYp/CxcxBwFoJBGeQcEWOgBhJjUiD8t0outSKNbX3NFRu7j3B1jz2be/3y2h/Cga5xoqfiyQrRZVGoNi0EHkB+85jKLspfKWiBM7UlYAWAU+tQtVi2Lrw9wrYWvPL/eIeTIr2lb1opbeZS9dAGcv35c6HIfuf8kATGarZvHmp3TNdUI1uykcrlkBioxoUQG8j3OScT9V295BLVzzIs72zeKW3XYQuK6+3WIWCmRLspfCVyKeFEmICKtagtvJN43czS/mmws/g+Jo39Zf2vMK1VRrdIYJXljc2lK8VvvFXJo9B/ho+aC8qpuaWORYSCkyxMUZsa0rXkMsNE1EiC1euehOdZTAa1y3MXNl0wYFr/oglmi8hkCq8rPcS+IoNSiDeEmjDGpSKYIxHHKsuoBT+zjgIX+C1HW/FZAGX4LAVf1iHhzYKT8UVyF4KddystXFlYVKztEQ8BYusmSUvMm/xG6BJtRxZlU3d2gT/LAbZ3fXWIMtC1az6gaMwZZYslVYrEm7efu6vaieBrxgPyYo04NWQTklVGcwM7VOBnaE3+yLw2jbkWZ2Ce1TTf1NEIQEdI/mlMp+umZlqvCYtxrEmH22upen9s6YKMILWIkxtLroKD7w2WElrQ5FmfmYcyrJ50bLKj4rJsnj1z1kKZkWXvdy7g50YvibgAkroqjivmQE8VauAwO4Ajq96pbh4vSF8rcdBeoju3jQDTn21sKStN+v8tcC70somFaLJXHhf+QpBTHXQ02K7segqW9RcpEKaPGrnvhyhIN8MEufN2gy/DpZgL/fZwZUIvuUJD1MlmCKGZlZ9Kx+7+7DR95XIi9dCgWpBPf5W0vJDy9Ym8HOD8Of4hwt8jbIE8KqRVoxZPIVNb+2inKK93qzXzkgd2q1WXI5atdMFq2TR6ZbuIDFw3sKT6oNTFxQBUz8PE3l8fiXxlcmL13wdQloWw8Ko+waN3MLnxiOAZg3VYh7Nv2UOos4XPLWV+XME9dAGP7BE+TbW/SqyvgQ8h+83apT1/4/A3KFqhisBS1UYuYODDFILzwi8FujcRfCzUyW0vnpnFVZWvPBrgWvDJ5rFQd0y7Gep4OeqkatodMoTT1q5/+0SObJuiMjUAmgT7dNqwNBSAGoIvfa/COQ5bnMDXVv1b+x0KgWW6sqvPpf5ErQsYexUy8aq3sQ3LYLie5xHhdf3JxSycFDHLCZwDiZDOLYO1/ZgMGr0XDVd3YIo/qhjQJZZO2O9H4/uriiAqQeILZDNjJtZ9/40QboSCAKMzt2wOhBTHnRGAqVGWpwGHtpgBjsHnQ56793eh66thvy6quHSUn2j4SKOUri33tzLgs84PKkT9Tj+y85nCdP0zcBgAP2OB3h29lvuSYUfIeHzeqPZ95LVXv09Svx97bzbU8z85D1mnY80WJbajNYrjOpKkNhS5jVy+5xKs9iM5jnubW/x39LvBSsgFdBF6hageheqtfjWIEFmvtlEkBWzfF4XSGYSStMvKUyqebfzvINuB7b3vDIt83viZn3TMh97HSr3ZRxEI552Lhu4/h/1q188TUynaeptqtZ6C/A6kcBEYJKhd96BvvENPiU8fszHBFXTP1WIstYuC1xFy4OyJTiBzPnPGru4BSwPtKxd4Hrpx8WfWxqFeGFcnyZVjTHKuZe2mI1kqlvlw7VADikNJ33QHNf5EJo+GOjkccgGApilt84TLM/XvK48UCNonlN88AOeBNrrzVyBkXqNX1pWe80dLFFlm3i/rgpJXPfTzdjJqff713TmHvLMf24w9q8vNOHBD6fON5ByiElfJvxFpj+KQU5SbPxsiP7jRp3idpFEQxYgjdVy5Nk9eoTUxxgfDJ7YovhjH/Sl4K3j3h1IUwmagWGDpNHmCspg0UTgUg8797r12ILGsVyI1PaqOH5gFI2z5VKNIv/eFVebm6I3AnEsEr6NIF2DoiDf+C/R+M7Q8RTjzY2d4hU64+sdOi+JRSXimQvQaiHRn0+jQ2UW3NUDwVog0uz0Kb/E+PSqeOc70He+Aw6GsHXC+9s2aswc7iSHRNUh8rfrcDDyx42CG2gGmQQ00IiPAQqZTbJAvAuYE5zMQC1jQTLYqCQbUleEOVqANp5Li3cxFk3X0HxA3v9RspU/jnMHqMQoFhUPCOmM8VfJSOsBH7UOria3Y54bGLXQhVpApbaDtf29zJwUdRqYq+LNqyvIf+SHiLIh8vSznhR66ZLPvWv8gFrhuqIIbp4rUBVQsgaDi9DPod+HnZ0ZJiCNsSPN8muZYqk2VmxFMePYf2Ytg9WAzkZBoCWOFB61qUpyyP82hs6aX+G9H4Hjf4EYxZkeTiJcYIqYispIWYFSU49NaU4101oWW8NpQvgf3Vafr+oh68hAatE8R/ZGyPYI2RnCYII7+07st87D7iXQFPb2PUVsyvppKUGWN9Uav7oj67/DBZpYWdSJTsDOeU81Hw59+mkqlawasVPmI+opDmHq6LWx3jcXIzijUwiBQBbGhG7yHAZOGCnkKqF8I43ERYKCKGINNu2ieUER9cnX7sbufZbErtOJ7qAX30knOoaRPoXkFDpBiBGRKdFbKkqqNx4C3CYFKP1oZNDUYi7tY566gnlxD7meIyPnkbcs9ynW2vvhwudgctUPZxoXkI0XIBsV6+BKqhk+al9JoBf7688zz8kfbMNoCBtrcG071Nalnvga8WNgrFQqgkHQzfhCxLelZbnnAa6FkCF0cl0cw8sFXBNhZA0uCscVCcVFCYcKtO0K8BinFiMZw2jIaGsb5X+ZocyTDtH4FH19mFPxH+Wu7g+zkT5IrmMKN8JIguCm84rkSAhTiwfNskyjKCKbZDh1NxFIesFoJ8ZcG2B/9yXs80Og4/F01JeDs4lfkZOJrw4Oh/D8b/uczCnsXPXvqdW6tV6SlkqckOdeKJHA8Q70Y8gnPm8ePge9EO3v7fk8v/xJg4DuUXg4CHxyACsxDMeevjallZvQk6iwMkAf9KtfIrgwgW9nsN+DdAXiRHBqyHMhd4JzgqpUOyim5y9WiTsGEcfQjhlvaYjvjKcnWMVYneJbkzHI+DR3mB/jrSt/gdXkPiZuDysJQoS3Bx5bkSMqgDGGLMtmCjCZTEJ3qxzJ1M9QNoVujP3mq0RfuADphm922N31K3Bv3+fZeaXlO8sCMDOBC1+H6MAfZ/uab6qs0b4axs2IdwFJ7DtsnHrMfiWCkz0P8hcjGJ3z6ZpYj/Jlhe8R6FqPfrxV4EzIRLIxJIUX0PUwO9BGvhElK6A/gAcVIm/qv3EAr3Zgfcuf0vY+bA8sw4khdybQFWcrUqQqfEec4oVvJkw2KzFDhY7g+2aFTsfQ60YkqTDKRpjBGd7Z+0XesPLTZLqPIUEkwgQqm1QtzRJZtiqAc873lkjZGibTGMqPeGvAXU7RNCL+zLPYPxjAmVNw/Tq8/CrsD2ZtXtUVXYQ5AHlwB9kEXvsmxFUlaFgCZd41EGKCbuxHv40mfqjT2UDadBMYnQez7ylpeWjBToDEwbsMdMRbEAo/AKqf+mqgBreQTeDYEO71MdrEwW/vQ34C1lfg1WtwcQfGucWJqdUzpOJC/O8ahC+IFIxMxnizXo+qleYq8acx/hLXVzskCRwcjHhz8jHeuf4/UOgQIwmGGBEb3IGp1VPmZyqKVwDfZFtXgOUJbWU6QKFoNyb+9DPYx8dw5gQ8ew4uXgl+lwbzV+sU78J5JXDO3+iL3zpcCeYIIeWgdOOFlxe+mnfX6oxDl12F/DKYHPqh8/ZOgYcir4CxQGxgtOcJ8uNQC0iHcCaHrTBCEPjcHkRn/Nc9cwF2R3jBT9O0EIvLLESbVpptQZQKIo6RZEyqwjdtKCe1vtASJe53DeurXQ6GB7wl+Ut898b/SO4OsKZbUQJbCw6bIvSdbpYsCwpgbdUFHOGnCGb/G+eJv3ANzp6CJ57xHP2yEFRSt2kx59PXCy80Fxzd5d+HaODf2+YO2gD3Ui+tzJSgZ70lcIHFwxjMgVcwduFdEfRD72AUrIBTz8HbisFe9a/HAYo38KVdGJ/w3ufJ8zDIQI3gAmnD1aLxigkWRYwj6fgawkhyxht1oWslDp3DuoIimMrzbipsrHYZjga8b+Xv8Yb+z5DrkEi6GIm9AsgCJSizT2vJ85oCjBsNhQt+nCdVyPaA5J89g5y4E559fjaWpez0abJ/aTHjZWNIngclmMDlP/AxAcDOdZiMqMyGmS/0VH1dZKCb+Izg1AqsJ16CSQQbq1BM0He9CX3LSWT/ApgMjQTSFF29Dyn+Dabzf4HtweUDdOIDvnMH8FTHV4offwn2R174hRqvAJVgr7ZkUYx1fuVTMLQFk/W6z1dpX/3SCOqlApIagV5q6HctJlvnh47/OivRPYBgTeotAdYHlQuUwFpvAaIjVwKrTJ8U4i+eR7rH4OpVb/bLVLDG+deG8FtIICLeR2vuwZYT3wVXHgPZhfVND+hMhnUgp3XsS1jFk3Cc6yNYDxXItT6QwwNvxL3vwxDFuNMRGkUQGzQCpAB9kPjyy4j5JmyuIbu7ZJnnkWwd9yMHDyY+9nBaInMyDfi0hAPFA1cmUqIUoGBgCyZrFVDGLLiURnW+rQ3cAcOxIzIWzBW+vfe/8b3H/ja5G2GcRw594FbGJO1zzkUak8Db2L465QQEoCcymAt72PMT6MQ+4CuKCpDj6k0bc7zyam2dWeu1jUKEH8HW24HjPgJfXYfuisfqpYW/13wU4WQzAxMLx7Y8nn72Hoo//oOoTVARVBSMQ5lZKrU9spN/DdV3oFEMx07wEpbomBf81QMPB5c3WKffW0b94bhSYBNH3FGcFgyigvFaBfqVOhjZyijTBiDa0hw1HGcIES+O/xXXxk8iYimY4DT3M4vKNrJGHF1nHTbUT+ci7soZFQqxwT59DeIVP8/nYDDz+9Wz4xAW75wVCJbAGm/Kt94Myd2+zNvp+lm/cTeUk808k6hk9or1Au+t+skcatB77qP4oY/guquoTXGdPpquoMlq5bEGNkGTU4xP/jLOfD9owtV+l7Utw+UDIRcJfl/CfC+ZIexSgMmxUUHcUaJEyYuCg9TNVn7goir1im6Tjj/HJF/QJJU7KHJhzDbnR59FsBQ6CdPJXKMjWqnSyedqAXrYtMtyYvekwLw69Nj7a68tbsPWJaXCVrKweOFPn+dw7H44WIPdcz5463Q9fJzns+bSMqwV4xUoiiAOk8YGoG96O8X3fbeP3sSgSQxxhMYBUrYGNeXI8hiYoOY42am/wc6Vf8D+5O+zZhNG5MQ9Jc8VLTzkLU5mLt/otKHIqTLCMV4Fl1SmnS8qCy8knszDL1K1IApZUZBa4eLkqzzk/kywQjlOI4zYUB9ouICKSKIpj4z6OPf50q+CFWR/jBwoRM7n+kpLJ8lRuh9aSrZa2f9KAtrXP+7LpPuvweA1z5OPWxiZUikauBQ6Z2HtDtzZB9FgNTRJ0DgOSmJRW3YFldW8AjRCdYCVLpf7b2O4UpCNhIOiQK1gjS8EWOcFrZWGmQIlF2XSAddpJ0AvZEAvmr9dzXRaeKFF4YCY/eIlhsUVuvYEheb4if8OVYNIUwW0agF0rr+iTXbTCzmY4KfMZz7aPqz43BrpNGa2SLXsauoEkSJQotbv9Lt6jHb9/P78IAxqdLOpHaYD8aqvrm0e99nK9SEan/AKEMVgYx/8WYva0Ac4PSWLkuMkBekycOeQVcOuMeyt555cOg7d2jJrUHb45iMX+wphjTFcrQ4uYzovGlmz6NbKjN+CGibsMiqu0LUnA5HExwAz8E6no3uqizya5zQv2HVHPTZuyq7YMnWTFnWVarFcF2910fQHUkFApqlS7P1rUYBEqD0GnU0/d8gV03PW0g0YCeQZ9VAx1gseH2hqePiVX/LstHHeESopmUzAJOS54gwUHcjjEPO6Sqd6JWKX8v8G0bn8XY8iXBZPraFBcyhfceRkbt9jOTILMXVaQm7nVUTz8P4SjkkzmpcF/l0bK3uuzr6EKTnl45lZahcFdE01TAp1lWZZDdh3CCSNb+zUOIE4QaMYZ6NQho2C2bfe75daJhXKNQad0q9iCjpkTBADKYIVZSJ+Mk1ZEi49lhNvJEr41lSpj9Qr0keu1jUssLR5UPXwrwZ7pOqzEUUbaeR8cBHN5Ho0LEBj41mx2FA+LSo0rgVs3Gqzx7KYoLaFhgTKuSJGkMjAJOfKQcGVobKfGzIXTY2QRelZZTMVtlYsnU4KUUzeSXEmoGLT4RC0cAEqZFYNUb6sYzRhNYanigHPjZSXcth2hpEKThWr0HPKcVHuiOFMAh07IyBbmSlCcy91qZjyOSPIghaJBkroj20wkmKli6MIhaF6XLaoOS+aQx9kSfWvcGgvQSNFnPEmdtzg+beFrTem59NNc1QFiQSXO56/PuGVcUyRbBCvd4msrwSK8z1zE6cMi4LXJhNke8wJhQdOCt0TfSZqQkGmHKUmS8OUIoxbuyN+kC8fwKcHlm8VffLVLiY22DC+Tl2BFo5dp7w8Ub41dqzt5zwUOd7S9RPmJwFttiWBJBhI08I7UjncDTRDCWMsIkLCBqnZQAOPcBqcloU90SlgJbUsgCbVa7ZrkUxHD1ZQwH6MrhhkV33Z92BYsXMV3y9tAeDROSuqgsTCxe0JT+wZZO1OVrf65JMJ+3t7bG8PmEyyaQHLGkuaJKSdDtHqGldtwquXhmy9LDx0t0JicSrTqXFS6a2uQuAZjpgI1Ql/b2+bf5RtkNxxnCS5imxfY7i7x2QwochcGL4M1gpJYkg6EcNehy8NlMf3xnxf1/FAJyhBudpkFiMujAmlZWks4M1GJkYQVuxdpGYNR0G0aKe/yjzHmQVQnd9dc5r6awOWVDSyFGd6mKsDWFuB7V0P1kjFuRldQJSXI7mZkqTz7UsjXmGDE3edZjIacv6VV9nb2yfP8iC0+u2TwRhjD0j7fTbWN7FnT/HMK2tc/rcD3vPHVkkToXD+9KaKUDlEro7UxFzJ9/kz136Tr6yPOR19NzvDx7j8ygWKK3vtew+gDCnAFKQdod9PGaU9/tX+hHdkE963OhsYOsXiG2HPUkKxNFomg/CtEeKoCyjH4+/CSIojD1bO1G/pgrUXTYV+lBBAfJST379B/O1tT8HudqAYUmvPrj6k0TrTlu7obOaAGHBO+fqFCcOVOzi7sc4rF17j8uWrZHnokZPGnlaVO1SIYeKEy9d3yE8fo9+N2b5u+N1/O+T7fjgi7s+GfIDfv8CftpIay+V8wI9c/ZecOymsxxu8+Izihi/X+xcWuUoH44EyHo3o9Cwr/Q7fGhm2d0b8wPpsfSUyiwmW9ou0sNOm8K1AZBIiGxPrCqeT9+I0C1QxU1ECWapiRvUGzLMAeUFxvE9+V88ze46te2DGVMap1rp8GmUsqdBnzexOqAhiDYUqX7mQkR+7h831VZ55/gVeu3iZvHCAwan6gqOGjq6Sdq1KgaDWN1KMeyn7vS5XLl4Dq+zsdPjyF4YI0DfKqlHWDaxZZdU6VqwHUP/01U/z3ImYWCJee/5x3OQkjNa9I0+j9l1HWqaAjA4KdrYHrCTCC1GX39yGUWCpZdR2B6ih2bXb1nww47JasXSSVVQLzsQfYDW+B6c5QjkPqTEvoVWeGoCgG6GRGkEKR/bOU9iXnkP63eAKyk4LUyndUgd5FvRR+ZUvZHnBVy4UpKfuJzaGZ545x/5gGATvpkVGtGVAmRHEWCRKyVzB6NQZnLVkWYHb3mfr+CrXXjV8+stD9OE+5wbCbsjVViPHW3oJn5r8Nr9z4oC1zipXn3nS8xZtB8zbYf//9VNCx/uzvsJDbl0xUba3h6ytpVxMevzG7oA/se43I5sEeqJplkUWZAAlG05L4cerxFFC7DZ4oPdjqOaBGRQtJ4XU6JxSpoHLU4U51C5X3GaXyXtPkf72q3B83aMj+wNfodDQrq3S6KBolnOND6SMkOWOr7xW0Dl9PxblmefPMRyOETEUhZsjF9HUL7HYpIMrCkYnNhhvbqC5o5dYdiaOL54f8WRnjQvfjBj0uuQbJqR6ilNILu8Rja7TH51me/9xSIaeLZSNIHkA9l4AnoZe6okqBfM7uzUxNPHNPbt7Y9ZWO1xNevzGzpA/uaH0gxI0m6JlLk2UerlEItKoRy9doygyHur95/TtHRSakxjPD5yxhOdJok0kINJGDVjnJmrPonsJZU+xnjqVPbSF2R4Rf+uqVwLBZwV5hQ+AzLfRyAxdFGPJ8oKvXsjpnXkAUcezz73IcDRBxeCmwpfQdST11hQRxEaYtIs6ZbLeY3jXacQ5Ymv43V34HekxPn6M9NgKSQHFyw6Xit8MyjhMHLE+/g6rJ85Q7A3ZON/nmptwcHwPjuHh6M77YH8Xolf97qIHE68ER8jZvBKMWF3tcD3p8Zs7A68E4lsaTRUjUAkKIXUASEwQfp9uukpWjHlj+lHu7H6QXMfEpu97BogxgRHURHKlmfEJyHA4VGMt2WRyNEZQOQCyCE7YCMnXXyX+/cs+ghuNvRJMcqbOGuaUwUP43ux/9ZWc7un7MOp45rkXGI3GqAqFU5xzAXatt51pAHZMFGOiGHWOycYKw3vvxESWDPjkfsLzm6c4duI4o2HOtesDBhPnd/B4V8fbYDGgA3ruXyNbq6zsvEwvUWxk2d3f5lrnGvldQw9+FSMYfAHkZV92Huf1/QCWdQMFtu/qapdMLMcnB1NLYPH7SMQCFo9ZmIBX+N8tke3QSfpE1uIK5YH0J3hD/z/DqSMyXax0sdLBSurp4iU1rCUlFBHiOKZwDhkMh2oDRfiGFED9OFjJHWoN8TNXSb72KrKbB+5AHm5QRRFKV+M0CN/xtZczuqfvQ5zy7PMvMByOw6xExbnqrlnMpo+IQYzFWN8DWBgYn9hkfOYkxhhGDv7JQYfBXXez2ulz/vw1Dnb2/PenoUz31hhOx0BCPHmStPP7YAzxpWfBOJJuTHe1x2Qy5oq5yuTeA0841RyG34L8Sa9IGuYTOm3vLG5VghVysRzP9vmx9YK+ESyGVAyRWCIxWCzWRMQ2IbYp1lqc5nT0JA/2fpoz6ftxmmNNBysdIulgpIMt4wCihX0CdQUYDNRayyTLlu9g3EYbcp4k4pVAMDsjkscvY89tIwfZrDuyQhgpi3d55vjGCxO6J+4LZv8FBqOJF2jh0T0XSq60tAeoKs4astUek5PHKFb7aMCF/8leyv7d9xNLwovnLlCMRrP26iS0W99t4MEENCEd/w7x+iXsYJdo91VAceSYyNBd75I7x9X4Gtm9Ax/oioHiAoyfAHcBZFJvPm0GKFUMVwSxltW1VTIMJ7N9fmbDsGoirER0xBKLxYqZJUlqSDjGqeh7uKf7Q/TsSQrNpsK3kgYoOMHiu4lFTCvqWVUAN1MAExTg6D2A0/9L7c9DldAIZntIdH4X++o+ZnuMjHIfF+T+c7lzfOOZjN7WvTPhDz2mXBQOdYpTDUYjWAAJu+xFhiKJKfod8rUVXK/rF6FTupHhX+xYnjp9LytJn+eePY+OJ75UXAY3UeQrjFvA2zugEb3Jp5HNEfH2BezwWpCZ3woOC+l6l0mec21zG3c2bBVnJFQpr0D2KrjLoPv40M5VimFa7zksf48i1lZXycRwRzbkz2ykdIw3911JSejSlQ1WzB0cj9/MVvI2+vY0TouAfHYwkmBJMcb3BRiJw+ovu4RKjkedCWCqCnBwcKAlQ7QsJUrgkYi25CPaSN+mQxdCUh4GHSMguUOGOQwyZJhjsoIic3z9ywckK3disDzz7DmGw4kvrRbe5ztX2SQxBHpqDGoNLoogsqgx05SgQIgjw7ND+ER0kq0zZ3n26fPkB4Mw45/Zvjs2NHquK7zDj6zpZb+FrGfE11/BjnfLiwp3wUEkxCsdDooRe/fuw2rYLNIUlegtAx36/X50HAY7haZwaTCGp8l8zMraGhMMb8qFXzz2DnqmS0f6rNgNemaDrlnFSoySozi/2kmwEnuhmyQEflG9MSSsfS2bVCot/kYMceIVIGrF6VXre19rPQuY82+mgWYEZVAE7URoGsGm7yz6+u8OsPfdjZqUp555gcFKH+33g/Dn/f5sq9iW7WWFsI274ET4Yp6wdvYkly5ukx8chEHRZd3WhSpMg7soZSu71ult0zo6aObIh2PSOGZ0OSHrj2fmvtwFVMo9A3sVCK9Rt61CeiGW2Z/ErKxu8GQCvzLs8jc23wuiJBjvKgPEaCUlCivciPfxsxXv6V919I9Zo8psh4i51grThmItGv6hrXsBh/tgPGESK57UGYdHZFARokR47BsjmBwjjVOee/YlhgdjT+bIvRDULdgnuDSnASZTW/L5IpwxxJHlxQlcXtlA1HD96vasxu8aswRrY+4DmUQFLZxXWK0QY8P7RUEnDnGQ7idwUI5siYDEzyiiOslD2plxzRnDqpBn7O/v0DXCp3mFv7P7BySSMMGCdDDSx8oKVvpYQrRPZ2oJjMRB+KYm/ObC1gW8z0hb5sjeWH9xtfqns/EloTroUNK+8NyTQ/Z2Vjl+fI2nnnqV/fEYosiDPNb4dE9AXX0WsbZw5amkghrasL+Tx0TH1tndOUAnE2ZDHxpElrLRMZnZONUU9AA10bQHUgORRWQW8GpeEEcxZi/CreRhQwo3q15JG0bcMqWkOgLHGCiE/YMRaysbfDx7hTcP7uAn+w8y1oLEpMG0+1VuxGIwlcaParB347ODbt8mUVV3EJANNYJNDdt7jhefM2yd2uSFl6+xF8zzdP614MegBEqXGhMsSuDslczdst5gy4f/2xi4YFLiKGV/72D5lO5yYERvJhUnG2hW4KLOtCG2BOmn7d1O0EKxCNFB5MfLIEEJqo/IW4OSni7R7EHjIdH085oXHAyHpFGHvz/4NufyEZHpkhOhhLw++H2hmuObmxa+L9wuaRq4cd7SrGCtoXFCIuHZJyZsrG9y9fqYK9d2UOysqiriGyuDiVcT+H1B4OVxppPFKjwrFcEYYa+A/Tj12wiNxpWt3tp6EIyvB6+VNDBHYU9CVuDiFDfNGOqKI4EPIYCdhH0Iyt6uuX0ITEMpljxktpNJkWW4rOCyZPyjgyeJSMmwFFi08hnBhDTPVKG1GyrpVCxAS+dOrVGksZdg7Xkbo3iG1tlYuHYl52AnIUoSLrx2bRrhOyogYWCsqtSb4FQa7IdGeUxFMCLsOSGPUoqswOULZhxIaCdHYAVYMQHKzXDRCVzRRxFc3JtCzMqMhVENG0xhfedRjZ/T2IegOoWc5rY1bcrj6eajyZiUiM9OzvNEdp2YOFQPQx9i2YrWMppstkdQFfBt+P0GMcA0hz9pNfduTgejvs999bXa2NggXLHw2os5vU6f69dHDAcjb3KrfPoGWqZNnlyr8KlYAj+XR21EkQfCqCzoHYxjj0GfsmE8THkXEnLzAExGFJ11bwUafQslq1YVjErFBTQ6PlTmBd0cAKAtXaHl88Lh8oIdJnxm9BIGS6bqy94tG6s0+3DCFvGVYJYakqpaZ0AZqr1/RzQbRyL1CExGjr3rQhQnXLu+7wU/t7MV9YCv2iiyaBfvEEBNJ76poMbiyl1J2sbOxkGoq+pbwIuKEumEovMAmq+ixuDStZoASyyidtyiyX+U9hpua0NAO4+gTN7yIiMS4euTC+y6iQdccRQaADJucj+KFqTXaGsD5y3+hC0DB/sFLosochgORiH11ildAG1kIApNVWjjyEljdRZhCkfrkE8hdAKF/oJ7kzAVpMHZlphJ+t0wnlB01ijibohNGtvHNnLtpcD/FCs4REpad7GFK7AKrxR7vFLseZhJHf5fZRHdiox05gJeh3HBPn0aHjggYjLJyfN8qhy1juO5EEYXxpnSWNTl86K0ZU4bgg39hmnikbu7LGyEyUtW6vsDa46L7ySzb4ZsRNE9HrKCxt7BNVO/pNdLlq/2pUvWOUThgAkX832v5OpT6lph7Bblr6pqmhVArfn8ai5e3aWqPXWomXaBbOJhxywvpsLRpRvrKIta6aq/SIUpKdLSWMKUNOenfDkHJwXuTLy2WOYKNF4JJuSd7yLnHnCZVwKb1jeRbo6hbe453ASBliqFzINEFXNd4NhxYxT/+8z86+Id1BbkBNoIFMs4yyCzmddTyFAbUX5t/GsoBYeeU9X6rqLQ6GlXQuR/hD1I2sjvtRU/G7c2IyHLjDVTBVrKla/qSR33p+UVzxiZpvqZMoJ3TLrvI3en/Y3vHceZdBoDTN0CzVH30kg3W1qA9HAOsGh1IUgQPHXhV5RApbF7aCWw0gaFqkoK8fovzpSfnttmdIGr0lZzPS9eVV93cRrappdtpbFgUdWfSn0rAfFFDmlLE63xu4uDL/q8Ma2zKk2Dh1XDxfwxxr3vpyiO+zbI3hZqOrN5/dUhFdAyp4DFmryQNdJg64YJgB2JcGGNNnf8mCvhsGTTUm2BhMOOYcUNNasduWKspB1BtcBai7EyT3Fu6RBvvV21hgiZCp8qZ66891PhC6wpPNiZTVgqhW9kgY8xs2lNYhn1/ghFfszPke4dQ21aKek2YgNZEAS2zgWQhUGjigT6l9AlYtN0KBZsgHFrcYAAFMbNcqfbJPgQxxTQ6RvEZhhjSJJoju1aNed1ZmTjHlZMfqkE0vy7gEZV4RfwYDrdFnO6c2wNR2hblML0QyZh2P8geX4MFUPePY7a1G/eUN3sohYkSnsjl8gCvza/+CLxOP9x6XLC9Mm1qO7sVTnXm1cBEUFVC6OqWWiMqHcILEkLDw1mxZd1Ox1DZ6XAOUe3l4bFIxWhzsapzVa31NdEdfBi8zMlh96EFt1O7D+/5vzKt1MSfa1G0Z7FVVdjuYGkgsQM+3+EvNhExVD0jkOUto+pWQhctKx6aSiHzMCi1MYo8Ea7ybpJcegM8ReZi6G1YXl1YT2wQs/1358ZVLMpygU1RG+GCM72D9DaZlJt01y1tlH91hlhko1YXe0RRSbwIaSl8UGqwUlt+5iZtZc5329EiGKLdENlbjX4/NLsW44gfFpYnTJtnMLEDHvfT1FsemXrbUGZIi4bWNU2+ZEl7xXf49iNElI1fE9yB7NR0DIjGDHPz9FqDqU1SdWbv6bcDs90ME51LOVun4eBQXP7yc7CfW2ASX64h7J1OiLuDLE2YmW1G5qHqmZfakpQ+728eBHfIh5We/m6MRAlhqSXeMRuDXhjMsvxrcwL/tC9CJvCKjefSBj2PkCeH/PfvXIc4k4lbjD1gpPIYhi7bXoEIFh6UYoYwxvsJu9ITzPRIpBEZxX/eUvd3JC7yX+oj+pTBSMG54qxAYYictuQQG3w/qPEcMcDwmg8YH1jhU4nChmXhIKfzNyBqbuG6eCv6nsq9ziOLb2VlMgIul5QPBjNBk3ZiuCNtGxRdxRHWRZ0giUISqDFJs4IsrrlJ5dNBd42vaypDKZ19YtYUhuzGnexTvjRzpvoS+wn52HCv4oluKUQ0DfjgBka59xBuOF6M4ddtJtrWcHNM+XUnTGbp0fkecHm8TWS1GKM1II5qkJufVR654yQpJbeaoIFOscU+6D1tO1a8U0OH860MLiZ29THv8UkxP0PcKzY8m1aq1sQ92a7j89OsrErmpnfKW062duQmJjNdIUc5UPxPXxPegcTV5BiPQdBwEqV7XdoaWFJnSagDeoOjKpui5H6NvA38Gj94go/QMLGHm94W0pn5QABNo+tkHYsNgqmvSz1l6a++ij9fvBbNjKk3ZiVFQ/snDirvPG7E1zgBszM/hLTvzSa1RZzNrMEBsgk5k+vvZ/3F2co1LGyepw4DcMs59LDlu3xKsplxdK1CVudFVTg7WaLn+u/nUKVRAxxeFitrH+lZgeW7Vq/bAtbUd02wGXjT1bnYcUWLtthvQLUOXcSIpcoEt787oTOmh/7urHZp9dPiBPBWplrLK6veDBWiFNDbyWh14tRHGfvgze9M6VrPUbn91dsCl6OsOp1OdGlBlxYX1S0ho+tvY8flQdwecF6b43N7gZp1MWaaErYaDNBEgSfmpj1pMdWZw0nwtvkBH9+5b10JSISIZWIGOv5P2IOafc8uvkuLYAzXI6Korgw5clVC/ILlaBt5Jc0lEDqrxrBFUrSMbz1vSnPPj7h0nno9hLixDCZFGSTwvcBOq3s0uqtQ2QtcWKJYh+QRanj/jdajt/pZwStxkJk1INNViohb2W/oNaNHY/YEk919r8lMcKKFQTHf73yTt42WeeR7Nts25yt7hp5MWGUT5gUGYW6aSTugUhDJIaOjenEqb9GJ3w4vpef7r+VnsQYoCMRqXgCWOS7/ermXxcM3tCWi63FeFKt2l6InHMv+TErckQVWryroFIdmF7vBTXGNxDbCN70joRjJ3NefjZnf1swJiZNI9Qphavv01sGiQpEseP4KeGO+2O6K4ZJ7l3zVgc6O45BhC8Alb0JOuNsztvAlu3OFjpNahfSNY7jsSEGcgo+0r2fd3W2+Jej7/DV4jx7FpIoBtXQ1u6mhzHGTK8nVsP9ss5H+m/k3ckZHIoVoUNEB0uCN/9RufpVarvmSGumX11+bYUmnabczrmXoqIonptkE3TaOdGuCnLENbPoHvu0TXHOW4OTZyM2tyxXLxVcfa1gf0eZjKAoBA0DdcUo1kLac6wfE46fjlhZs35OQAFR7EkhJzqwaQq2I5DUouWGFbXZqtpC4NAl6WCLGzB+DR6L4XhsiFRIrFCQc4dd4b9ZfRfn8vv56uQVHssvcYF9DsjIrZvWoVIsG3S4z67zzvg0b01O0pOYjIIESyqWFEsqhkQs8Vz0v1xHm8/nh41KhQxcPBeNx+PnhoNhFidJXOQ503TgBtzLQttR2aFCQwZUesXCeb9+8o6IrTOWycgxGiiTkVKEPX6jyJB0hLQj2EimA8mNgSjk+jnCsUS5Lyk4J5B0I8bDSePEKqaw6RIOrUxV5G8NYoR7OgXrkSegpBgSE2HEUWjBA/EGD8Yb7OmDXC4OuOwG7LsJOUqKZd2kHDNd1kwa+om8i+hLTOx7fqbBnzf9VfN/hAxsgTyqdjqKIhmNRtn+/vC56MKFC89vbGxc7MXxnUWel6jj8np2Y5nrVMLLTGowPUZD9Ks4Cdv+KSSpIUkrQGIwW64ykdOIX/VGZimeE4gj4T0rjs/t5vT6EeMdmW0nL8uqJ4cM5asqhPGIYyKOt606YvGzBBNREoEoAFcOR05BRyx3RWvcqWseGldwKEWo85c3uicRETOBe5MvM+FLY+1XffwCU93m7suFIMa4NE3NaDC4uLOz83z0oQ99aP/VC68+mSbJncPBUOc2hqIRTC3NAlomglCNQ3RWSFM/29L/XUJn0Oxj07m2ttF5hpSWGA3b/2UI799QTlyfcLHbQ9IYHUwapy+zsd2i8/ZxLuhrZA/Wp6Cn44x3rDmK0FsSi+/Mi0UxIVNwGAocuSqFOAqVwCQAW9nnz8is7GtFpr5+2vohi0y/LsAtdMmg12lNRUUEB0++9a1v3Y8Askn2VWvtDyyw/tzIHKFqILg4DQmna6TWAFo286Ba6UGseK4KmFZlB02Au3vwAysZ/+fAsbaRsjPOZlagnJOmjRFfQstzaS3mJWmEoHz/ZsbptNw6wVuyWIRYmMLWLoxrLURxGN/4Uim3TSuaJbwrZZtH+b+ZvnYzkFy7MdZaCphl2VenwcBoNPrCYDhEg4FuA3gWNdocttt4DYRo3NgaJOxH/E5z/jDSF1v5ffoInykBJCt+NOvPnCq4Ix/S6xqilXQ2vZkmaaTFxDdZvxVlMKkliS33JBkfOVFQKKRB6D5NI6B1QqTic3exJGVAFx4dCQ8zC/aS4PdD22eYEEKwJvU4VfVwmVRnAmpLCdhaaxRlPB5/YaoAly9f/ur2zs7lNE2NOp2rC9V2rGhy0dtqES3Pl28YMkP+ym4waft/uh3rjAhSzuPNFc6k8OdPT5DxmOMbKaYbdmuojatjwTw2ZoyhatoXG/q9mFRyfu6OCScTfx2xKNEUeJRK0VGmZtz7dB/UJUEhEiyx2uA2wkSQGtY/3Vq4uV9HjTnXeq8brLAWL62dTscMBoPL169f/2pJC7cf+MAH9vLJ5Dd63S4iFC01xltwC0cwXVKfFN8kgczqBNpaRTVeTgwK5QePO/6r4wNcNuHYZg/bTxqoYIPB06QoTUN+wXQsqysJRh0/c3rM+zaVTP0M4NhAJFqrOVVJ4+U+nqVZL8EcKx7Vi4KS2Mr7p55N5XCE+ijFgIqC+L25bGGtJc/y33j44Yf3VNVOc/+9vdGv7O7uqogx9ZGey5INFjiFG3EOUoGNtSInrZSI/WvIfGhb+jeDEhsYFvDzZx1/duuAqBixvtqhs5r6iM0s4qA15rDGhrQf0+/FdCj4uTMjfux04bcvEkiMDz69BVCs6BTilUrMMiMeSU0hTENRZEmBZ/na0yNowMz8x3FssizT4XD4KzUpqqoREffiiy9+5syZsx/e2dkuxM8Zex1+5DZaj1maXxB2olUYOS/vT10RfuVCwgvjhKJQsqwgnxS4vLENV3AHxoZULzYYEe6IM37m7IT3b/pIvmP86u/YeUUwh03E//d4v4LvL9bX1+3Ozs5nNzY2fqCUeQTw6KOPCsBgMPiFwXDwYWtt6zayeosXqG0w5a0IvsHnVcJEV4Ghgx86rjzUH/PoxYzPbcdclIgstr7e4Oo7kxvxwVcsjhNxzvvWcz5yIud0x8/C7hpIy0dl93lzC/fkaPdTb/k+eU5mSpZl7O/v/0JLlQNU1YpI8fzzz//Te+65509du3YtF5EIrafQMJt8Ukuj60yw+U0QGil46eqEeYxDtAXUqNZkGrWeauBTbiSSOW8Jypt8bghf2RH+YM9yfmzZyYWJ81+QGFi1jrOJ480rBe9cc5zthMkywecnRkiNtyxJiAFshXdSSx4aQ1KlsmlKdX62Nu+dNLieUh3TQwNTqYObU3k0vtMYIY7jfHV1Ndre3v61zc3Nnytl3VQAA/DNb37z1F133fXvev3+sdFwiIiYOWRJb7M1kyNgmUd4bTqvKriDXP2s/tF0bpUydHA9g+3MdxU7hdQoqxGsRn5l5+EYiQSwx0j4n4D61XmmckgNRQ998eatfZPMVRv0KkIUGbeysspkMrl26YVLb7/n4XsuhtdcpSjg//Doo4/Ku9/97gvXrl37c9YYE0Vx0To8cllzixztpG/ayuni7/FZXIm4eUElAn3jfy/Ugy7HY3igB29ZUd6yqtzfg2NxqCTjzfyqhb4Velam5r8m/GZM2UgqDo3X2q5Fl99iaZKKmd/qr2qFrTV00k5hrTV723t/7t4333vBi1pc1XVOfz760Y8Wn/vc56KHH374k6++ev6X19bWYhHJRBpJwSIh6OKNCWoI5mHO7yglR11sZqazqmRmsrsG+lZZMdAxEoI3P2wlEaFnhFULq9bX+kvBl4FfEh7l9i+txRldwIy6ATc/t4/QYShwG/bvUz6SJMnSTie+fPnyL586e+qTn/vc56LS9C9VtBAhFufOnfvEPXff8+PXrl/LgFhbTlYPMUk3HM8ueJO0QNuiy3sUppuUB9dQVFxE+b9qvY5eQrS2tCYlyLOso+z1dIdHvHHV+MJaSxzHWb/fj69fv/7JY8eO/YSqn2hVQsGtFqDmSlXN17/+9Z996eWXfmtz81gMkk2nZi1aqLJ8dR8l6pVFRJeWgymLt2CrAnslUSgOj0S8Se/IbIV3gmVIw2uJgUSkku9XlKDFFB+JTyD1DVRuSovaek+YDYQsV36/34+3t7c/9dnPfvZnQ3w3J3yYNU7Vfn7xF38RQP7iX/yL+fr6+qMPPHDfm0+eOvXWyXhc+IreLTYTyrIL0howI0f5PPPd2dWnTfS32TZgK4+IEtyR1lbCRfQBOYLVP4oFlCO4kLY/G2OIIuvSNHW9Xi+6fv36Jz/72c/+5E999KMTBfnQhz6kRz1WxaepGGNUVTl37twvnTx58mNF4RiPR3lJlj8skD30oluIOYs+v3AX2gqgKAuqpIvwykWrcaFAD7nARZui3tDC0Bsw/eKFb63N+/1+ZK3l6tXrv7y1dewviwjOOWlb+UcOU1TD7C4R99RTT/3U1tbW393Y2Dy9vbPtXOFUTEAM9RZxq0UC/A8ET2umc7eaES87udqxZXERzYjBWFPEcSy9Xs+MRqPXtre3/9KZM2c+Hsy+LhP+ohigCSOqiDhVtQ899NDHH3vssfdcvnzpVyNjzcbGug19peU+bkeKguUoe+e2pFit/ZXLvu9G37/I31YmwswJZ8mykkXn1Jwn1WIBdUGG4CumonEc50ma6Pr6uk2SxOzv7//q008//Z4gfCsi7jDh3zB0XUWQnnji6Q9ubq7+lTRNf3htbY3BYMhkPA68nmkmMe/Jb2ApLjT/t9NMHNUxvx5m6TBrKDPc0xjjjDFqrTXdTtfYyJJlGePx+Lf29vb+1tmzZ7/QlNGNhmNHVQIfXIcveeqpp96/srLy83Ec/yf9/sqZbrdLUeSMxxOyLMO5wmdbWgWAw0DypmqI3HgKJDd6EYsjK5kOpl6wtWxl9O+NBfGNQKXF5pWrVcRopfNZbBSZNEmwdhavj8ejC+Px5F/t7+//4zvuuOOLpeAXRfrLfqKbqCwpUDzyyCP2J3/yJ1VEvgh88TOf+cz6/fff/54oij4Yx/F7jbEPGWNOdzppEscxYozn/VW48n5kXGUIZW3SZct29EhF4LNlIi1QmbT6nQq9bM4dydx764KWOtYB81vrLnR31axm2u8oUk4DMQZjjbQsNkbj8WQ8Hr/mnHvKOfe1LMu+8MILL3z93e9+904J4T/66KNyI6v+lixA8+eRRx6xJ06ckA996EN59e+//uu/u/q2t525T40+YCR6gxW5S8SeUS1OGhOtiWEF1a4xJgWJEWJBrPjNLI13IUHlpCn8+i4YpfGoiX9uqhhzJqf6ualKidQUTMJASml5P7XjLlQF9amzcSI4VXXTepUjAzcWkSHKvnPFLsZcUucuOOdeVtVn8zx/7tlnnz33gQ98YK9x0OjRRx/Vj370o7c04eX/A9M1Vv3nxCcdAAAAAElFTkSuQmCC', files: 'data:image/png;base64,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', lu: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAkBElEQVR42u2dWbBlV3nff9/a+4x36rlb6palRgNCAkkghJDBiKGMLcZUOU7iMim/GDuVh+QpFd5SSVUqeUhSKZuqFEnFOHEYAsQ2BRgwk5gRCISkltRolhq11Or59p3OsNeXh2/ts9fe59yh+w59u/vuqlN9+wx7WN/8/4Yl3ntl67hiD7e1BBtzqOqVxABbSqV6iMiVxACyik8vSfm+ZK/jLufl2ri7XWOWVrXXBojOlg+wLsTV5Qm8tL2w1xXhBF4U50gvLtOIXKTnXk8GuNAHuijOkVx8Rlv0ufUSZQC5/Fy7i8NosrkYYLPGr1vHBjGAbEn2lc0AW8flrRHdpR6lb7hVv8w0orvYTsgW4bZMwJbq3mKArWOd2H6LAa5sn0Y2JwNsrDresv2bjgE2xiHbsvlrxgBrQa+Nd8IuM8lfp/VzG3XtrTBs1Qu4FQVsHVcsA2zZ8yuYAXy4TQl/bx1XEAMISAJ0gH74+3y0w5bmWO5IL446lxV8B6ALc/8PeodAUqjfC833gProHLLqSEBVr1gndX01QCl80Moll5FccbDwZZj7Eviz0H8V5j4VmMGtqTm4kiOU9WWAwcIGgiKg54Jqd0vEl874o3cY3ISpftew3/Qf29Lbl5YJCMTvPw1zn4XsFKRXQesPID0Ami3BhwmIRtrCh+9vHZtHA+hyxBfw0zDz36D/lDl0vcdh9uOm2kkWP8l6aGav9lK184sU11GNPr+EqLgKpG71DCArcPj6T4OeATdl33eT4E/A3P8G8UtwkqwdU/hA8MTZyzlzI3oZ9AOjOhd9LnZLMcNsVuxjFT7MOpuAcGNuR5D0fngvAxmD7kMw/9fQ+odBtcuIRQgLIblU6sqDifh7iYO+h2dOos+cgldmYbYLvb59pVWDHS1k3wQcmIQ94zBRr1wk0g6Sh6nrvHaXvA+gHpLroP6b0P0uyIQxQM4EC18FdwAabx3pDwgyoLsAqv78VKNz4BX98RH0Jy8ir85B5k3CnZRp+PxpE/TEwXgd9ozBVRPIgSm4agJ2tKDmhjVLrh2ES64/YtUMoLrUM0shxe2PgD8G/V8Z4fFh5Zsw91fg9kLtYIUJHDrQAi6ss65MQHLiT3fQ//so+sRxpJFC3YFLQkRSnEsBJDGG84os9E1TPHXSrtWswbYmsm8cPTCF7J80BhkfoSWy+B5lUycmV80AyzN8zgQptP8Yzv1H0LMg9QFh0Q7M/neY/BjIZKS3fbiAixbSrVzyzy6g//MXcGwGmWqYrQ/BBFJw7iBVraCote4lAklqGIEGtX9yDj02gz50FE0SZLwBe8ZMQ+yfgH3jZkZSV7bga60lNNz/KM5aWiI3ygRUby7Y/WQnjP0xzPzn6DuZxfj+GMx9DsY/Cj4zAtZuh/6jhgJqZtKZ3rECj1ig79HPHoJXzsFYHbw33skvG3n+Et91dNsWgfrApwK1BOqJuSPew0IXnuugz5y0HzRrsL2F7huH/ZOFlhirDRMr82UpOh+ekCVU4Hkyl6ztjKAY7cuGAw3NwKXQuR/m/jKYglwLePv/5L8DaQUxVUMD+780J7LxHqjfU4GCR3j7iUO/+Sz6tSeRiYapZBdrIynfr1YkM5cizWHiRRZWAmPk2sMr4tUiCzAmnmjC7jZy1bg5l1dPwPZW8bvBffto+TbOZqwhAwRCSiB0nrhRDf+PMnqSwOxfQOc7SLLTVLA/B+n1MPExSqIqEvyCJPcCF1d5+d8n59E/+4mdIw/nquo34oOB5FeJnA9qyN2QEBKKBmdUxe493JMEpxInkCbFtbtZcDydaYOpJuwdR66ZMqbY1YJWbTjaWKk0n6faXwcTENC+7CjMfx78GUh/A2r3QHqTSb1SaAXvof1PgTm096AR141D64PGHLEjmBPfRGzYB6g+uAh6//PQ6ZvqVx0AUqq5WtcC9FGQmNAixfdzpqg5e9VTaKT4Zoo0zByQBGKnzphhoQ/zPTi9gJyeh26GNFI0N0N9D8dm4KVp9KGjZlLG6uiuNnJgEm7YCddtC9GLX56wqyD+GmmAXJTm4dy/h94RcGOgXSNmHgLW7wC3rWAESYygvZ+DzkL6BvMRgmSdt+ccVD8vnkH//AEkMW/eHMLg7OUgTy0Z2HNaqUlf214yXkdaNWSsZp81o1c9/G4lC55lcHyO7Inj8POjyMl5u4YGp9JFvkAWmDHzdn/7J5F3HoRbdhcA1uY1AUGldx+B2f8KMh7seS7BC+B7kGyH+pug/luQXgvqUaTIxOnAPb8wrMwr6gS+8Sw8fwp2jlnYNxYI2w5EbQaC5yFhmow8bwb0wqub2auTQTdTOhksZEo3U/pqQp3feSMRxlPY2RT2toQmwHyP7IcvIN9/0ZgnDaAUkUMqBTpNL4NMkXsPwu/csDJNcNEZoPc0zPwHkDblVG0I47RnzICD8T+B+t2VxI4MEV8XUTaylCOsw2ZhFEE7GXT6RsxOpszn73l79UM43w3/+qBkinNKuLyWbiP/jgiMJ3CwDW/Y5mg6yJ46iXzhEMxnZlJy6dbYTQkhrBOY6SK/eyPce926McEaOYGBMrP/A7r3mxaQWrDXwZtXsXDOn4PkAEz+myF7rlV2kMXNXl+h56Gn0PUF4RY8LPR18N5CFr7noeuVDMFTELWIDAgkteIQF6BHQSxKUx0wnwbkSCUQX4szxKTMVOmqMJXC27crV7cd2ZGzyP/6JdL3hjV4jdYnOoUL2tErfPROQyLXgQnWlgHIoPsj6P4EsmeCH9AAaoV61y64XTD5bwfv5zIURz+ZwlwGs304F16zmTKfCQveiN5X6KviVfCqxmoq0RopLiKgSCS1wdkb4CkaIOeBw6jDzqbGcqoVoIuKHpfBz3peUYR3b1eum3Bkh08gn37YTIHXElpYBCfBVMz1kLuuhn/wugLC3ny5gPymEmi8A+rvMAbo/gh6vwR/MnjyCegM1O8zDaEZihuE6LN9eGkBji3AqR7MZkZorxqF6hqMigzwk0Ts7GWToGXETALRNBAwOqcRP1fqA1wYYjLr4sapiizI4PrGVKkYQ99/Rnh/6tl98y76d+5HfvgCMl4vna5k2ryHukOfO410MmgkI5xCZTVeoqz9sOgQquVi6M9C7yHoPRi8/dug+UEgQVVxTjjbg0PT8OK8MpuZ2k0EEglEKaXsdQDP6gh0rCy5FfVewhFyope/W5LAgU4YNhOU5X4AFcggMpMIZzIwqethVx0+sFeQmQ768QeQTr8CP0opFM0dC/lnd8He8TU3A+sABbsiC4iCTEHjnVB/ZzkeR3EiHJqGR6aDXyTQdOUF1oEkaeQDaIkQVOxw6QwDtR/BxNE3c8mXYAaKz8pyrUEreDEzY05hwTCpDPKWA/cwT2HnTNFw8GoHnjzned1Uk+zOq9FvPwet1DRMDiRVEEpBDVtYvcBvZDpYCuRPIwA+5P0V4Qcn4fCM0nDQTAQ/sMNLmRktpKpCptg3z+VWFsHLfXRPpSIgFfyA4Ca5OYaZiFKXgAclQssJNTHmPd3NtVfu4OuwJlEzV4dnhddOgbt1L/57LxZqX6rPqYVGqCXLZEEvjDPS1RFYz4MRYrcMvnMcnp1T2klw4Eq2TUYo2PLzS0U558udO4P5p6p5tk8KtSwmsS6k/msCdac0nFB3JqlNB63ENFIjAIENF6CD4J/FRycTjnbg4bNwqqvUXc5kOtDoGvyVs3043VN27htDd7aRU3N24qoz4cx50EaCTDWXqUqSC2KCVTCAXtAvnMDPT8Mzc7bAnhGcH9Xp5wT1GvtmhUnIk8VOlESg5iQQSANRC2I2EiNiKxCyHghbE0hEIgdbln1sX4E6Gs5i/gNNuP+E8OK8vVe+b3v+hQyOzSs7JxPLFh6fCbUP8VKEe+grcmAMHa+Ht6P0tCymJTeFCRhN/KPz8PC00kryeFoLpyfi405Y4GYCrUDYZkBxm8FkNMU+b0TSWQ/SWSbo8nysMdCjRFFBpbhDR89y1sAUNYF37YIvH4PTPdM0FoxEXozA6W74c3tr6RYHETRN4KFXLIu4s2WlasKaOIQbxgASYvsHz1T4NPLMRaCvZtmvH1MOtoUd9aCCz2eAtkYE1Sg8l8WRxZL85I5XNZ2Njwoxhm8maGxSB3dug2+8WjiCKhHQhGEcADJRL5hftXwnKvb7sTrMdNHT88gLCUw2rABlT7sMI25WBsil//lZON5RGsHui2i04BYm7ajDPTuEvY1FCLqMDySL1E2MZJ6RUHKAtvN0tp8FOog0UMYil8QX4d4IvGh/E3bUci1AUc4WGKGTl41N1Ad0LqmWOHSYCouRhhK5M/Nweh7ZOwav3WmOzAVyQbpR0g/w5Ez0fJG4CUpPYWdD+J3dptYzXw6HteThr5CYF8KqLgHtQ+fH0P0ZZMeAPkoCyR6rUmr8FkgTYbiSWaLE5J6GcLyrpCXGFJwoHbX8hBurWRJrlFH3HsZalsCK1X1qBNdXZpBuBrftuWCEMF2R+Moq0aZg805046LaQh16zMa/c2cgvkbPI5Rj6/XUU+IgewXmPwndw7Y8ElrSNIP+Geg9Bt3vQ/uPrIBlVCVzuNWJtIQ7hXBFcViSqQc027UgwbmZiAthgG1N+zzLyg0sCtQT9NQ88vxZuH77BaWO3crEV1al/gGOLlgyxg3Al8LJ6np43QRM1QLcvUFmqWKkwB+Hmf9imU233YpUJA0ESUGa1tySvQwzfwb954Kp0KFkFVjkISUzJrFzTx8sNV1PBoBR6ZYSgW2tKGuow75TzcHLM5bKvAAtsGHzAU50q+h6EavXE7ixfQGafBXdOjIKwp77lOUtZDwkkLVC3JBYljboPMx9MqS4R2MVzaRUMhh8HsMjMm/FQ1ZokpYxExechnpqNY15zLlIXaJ2M5juXFB0vu4MkDPqdL+4WIzW9VTZWRcmahdQ3bQmmHgoXuk9Yi8ZCwnjUUBWDjllpg2yI9D9cSmMjTmgbZVipUozDQhhhqWtaSZoPS16CQZJGoWJBhq0w0jiWiGj/dPprwa4Xz8gSMRy9LN9DdJgJmDQ76uwLR1d77mhR++hQf5CF9VFUgKjIbFs5yLfr4tFAJEjY8wfwK2FDEgSpJUOod3qFXY0o6LWSnwTRQtaEgZdciRf9TPHGirRKmPkf82FtK6U8uwy0OLjyYVii2vBtGFOgT+KuHpZ7ccGvJroAURq5jf4+eGlDObZEN6yGcm1wVzeqNKulYmsCqkgU60oOKhiBEW1sjixc+R3uIRmrH7m1kfpl9d7ph8acAewW3nXrMnaGmr082aIPGHVGyJUCboj99RlADjoILnVLz1wbhByqHngnFdK0RfyirixejABWqjFdj287wt8QBaB/9s1mKxHxSgrFye3EfI23Y/Qzsik+oCaTaRLOXW6/EW8ll+LqsBRK+hNlbsp6z4SWeTaOuIeQ4OrtIbOn9v9pov5SMqmccAAtTLK5dXAn1pSYsJSKByYQjKFHW0LFYdqIS4yA+TPe7anw3Ys2K6Gg7ZjCQ9wicLAvOQ7ceWXc+cx5CE0qSbXBnRPKt6/Djl4kvcoag/S60KoOHpyScvFtC1UgIvyHYzXTbNEWl62txdBnMtSronAntZ6QsEXAAJpuRBjupf7MuV6Gx9i5WZSrrJd9np58yfA8Tlrsji7gNQcTDTgN6as+wZWUEdnIqq1tyGd71qjqqRDIasQGkVKTmANam8bsWLFMzQTGeE/WCp6IXCGjNcH57bYPkEnm1GXsZQLTwNsQabIZNM6lC+wQWQFDCAXLPqCVePOZkWxSyyUXmE8taxdAWItn4rFOXjhDPq9F+DZ0zDXA9GioGeyidy8G9590JC0JZnA7Like6Hx27DwGWBnSOL4yPOPO4ecdT813ge164c6liRKJbUTrbxXJL66PsDB7bRQkJkaItZOC0i0VMikAyYQBfa2wxgev3oGWGmJx4rdK4G5vtk6R1y+IeQuYWH/l+G1qIFT//4Z+O5zxjX10PwRaR46PfSBI3D4OPLhm+HWPUszgYgRsfk+a13vfAulZhI+gGXzpEQfmIbGPdD6vUD8xY+x1LD/MgcbO/RzOLhVC/h+uM72FuIcmmWDcvEiGx2poUYKu9qU6gfPU5G784/sz+/IIwAnI64gEQPIcibFVIZ++hH45tPmIDVSEwOvRXdtTqixOiz00E89DD/+tfkGfgXOYfsPDeeXSWABmAM/Y9XMftYAoNY/gdafEGqRl7z5psuZv5wUcCJ0veUEaNcM9cOySLK9bd+X0cwqIgYU7WgajLySul65YBOwumO6p0G9j66mXVYD5KrEK/qpR+DQqzDeqPTXayV0k6LPzjn0i4/b4t5zzRKaIA9NPDTuhdpdkD0J/eeN+DIObh/UbgE3iaoPzSJLS17DlbV4/pdg0t/JCD2INZhZQNo182N8URE9pKLzDuS9YxduppdmgLUrPT3bpxIED2p9SQXGk5U5fPrXj8Ojx8zhCcTXoXWphEl5i3Wrhn75sH26JBNQtKNLG2p32CteFSUMq3CsJDvdCA3EPsaDw916rE2NRgLNFD0bnLpGYr2DEhW95iCaBMd2smGhoq6uedQteftrgM2e65fJHkPADWd4+aImLB/28J3n4YFfWylUplVMbLAGJSBHK3a3lqJfPAw/Xc4c5MsShlLmL99HfB98FhDjFYSZapVMNUfh5VdaSLp9hSQULGYe3dkKYFOh/JRiUMVAlvaOrck29On5JltWMlh5EKV4mMkkCgGLYMijtBIr9xr5CDnxHz8OX3vKJL+vhcaXiuM6YCIdvve8/aqZol98wj5+y4EhTTCc04sQK3GD75aePvOLNjLmaGDDCXOZBmdQBpCsemtKze8NJxa1eB2+oeAAimIp5N0rdP6W0ebpcrH8cljyUse8xx58aNk0hICRpq5eO3Hw6ix8/rEKniol6auOEiha87SM40gozHMJ/O0T5kS+8aoSE+hi65CEit3js+ixGatabtZg30SYJTgab8hL4epRC2AB5Gi5NGwstTb2RmqJoDz2Hxq15GH3hN3/inoF5QI1wGqB+dDr1w2d0FqCSMz+5Q5giddyJ66T4T93CJnvhZKoMhSrjMDX475MpTwQKi/bdWLm4POPIYmD2/aavU1ktOA4B786AT94Ef31tCXxw0gjtjWRm3bC2681iVwkFm8lGnlAZbU9nwOIzRrSbKCNJDgGUmj4HFRTbJ7BVWMrlP6LhQRG9j9TqA25abYAE4kM81oucV88DEfOWjjX92UPWPNi27I5WjQPEuXhB/YidejnDyGpwC17ykzgCwBGv3TYwkgXjHk7Lc4/30N/9hI8+iry3uvhrQfK6juPLKOazdwUOmtZHjCAJIJO1ew+uh4aSfEYOeTd83DVuJmANeoRdCsS5fNMsOYMPt2P7bIM+QiT6SJ2/0dHbKxKux4VSkilzLeMuC1669GMoKI8pyju1888Ck+eKLf6JGGO8Gcfhe89D83EZgJBeZi0EwvhvDff4ku/iiBPjdDAss+S83IiQidfkdv3wAduguu3IzubSObLDp5ixaNXja849FuJf7jqZJDo4tYjjwCq7KJq3Tvj6TDxeeY0fPWpsLBxf9wIrFKiafJVsC2fu0BUNVOCf3N0StBPP4I+eNQkTBVenkH/6pfoI8cs3PJqcwEZEX7k2mKsjv7kCHzm0ACuztemkdggi54KmQo+9CP2vOUKVEGumoR9beSqCfNNbtphz50Fu9b3yI7W4H5WopRXoiBWDwTJ4oJ3rh9UXcXL9ijNVGglUTo3cXBmAf3coaKZNGdhF6luXeL68UiAajAwgPKjzl1PEaR/4TH0e8+bmj9p071o1wovf5RFjPvBPdCuo48dg894+PDNAyaeSODapjWcdryw4IU+wpu2wRvGFRWHnDsFX/tz2H0N3PE+uHofMlZDHzthZsGJNYOs8bHmSGCuGTuZOTiuUiEkofN2LAnVMrkpyxT9/GNwdiHYOK3U2unyvkmpIzfWgwFPr8bNOcTvBJo19OScTa9vJEizFqR+RM2+VmGo8NDdzBjq6Azy6iwc3I4C+1pwX8jY9rESuV4/Y3tdrBvZextLO7Ubnv4p+uIh5O1/iL7mTrh1Fzxy3NrCtjdXMTVstC+3blDwbAbzmY5UQx6JIgBFEof+3VM2mHk8qoIpEVMi8aaIj4YyWNXO4oiAIwomcoZEFakVwy01y4ZNj8a+CMXnItagMdFA33UdvHm/nWb+HHL2GP7scbTXQRpNkrEdjG/fC60p0+6qiHPQnkTf+8/hmZ8hP/kcfO+T5jK/5k1W899I115VrycDnAtJoLpUhz9ZXn0sCQudODh0DH74QlC5lfBGh5CeYb0eh4/VKh6pMBGVIdF5oaZElURxjDlqymh8Deeg00evnkT+8euRHS309MvoI99Ajh5G56ch64drCJrW8Y02sv9m5M0fQlpT8OIjcOjbcPvvItffBVN74Osfhx9/GnZcjV69D1E/EvZd5ZzIta8I0qgO0OviHDiZhKKRTh/96lMR8KYV4mtBCC1y4TmUUh6vEr0nwlBJTYWIUnJiZdjS6CLZKY00QC+DXW3kI7fZfgKP3Y986T/BEz+A7jykDWiMIc0xaI5BWkf6XTj8feThrxki2JmHI4eQb30CXngY3XUt/OYfwPw0/OIryBKp2tVGgmvOADKUBKpIP4YMToSpTnr4hE3RTJPF2VlH2d6YxjICpq22E4+oBxRZph5dRwMMMSPVE+T3b0EnGvCLr6Lf/z+oZsj4NrTbQXodRByIQ7I+LMyAemR8F/rkT/CPfBO98W748Meg3kS/8xfI6Zfh4Jvgmjegzz0Ip14yTaMrSD5cbCeQoRBQwsCHqJpeoJWDLodPmXPmBM1G9UdVM3VaGadS3ZyhOkxaSn15JbGJN46K/46rf2TURPEQtcz14F3XIVdPoU89iP7sb5CxbWi/D/055Lrb4ca70e1XIS41iX7lKeRXP7K/cfDTv8Htux7ZdwP+rt9D/v7j8Ni30Ld/BF77DnjuIXvt2L8CUG4TtIblSaC5fp4D0CGTnkrUJHquE41LrXraFfREFmGQUZMyhtr74xCyXGtXaJ5qzYKOMAtRvcFEHe6+Bu3OIw99BZJ6QBwVfes/gt/+U7juDmRqL0zshD0HkdveC/f9C7Q5Cf0ekiRw6Jt4n6EH3wTX3o4++3NkYQa56kZoT8GJ51ed998QBhjA+N6aQZIR6twFEKSfOwgTaWgT0AqxR/DCiE7b4ZuQwm8oRWsS9abJCKYrpd0qM4wrTykW58oN25DJBv7JB+DMy0izDfPn4M0fQm59B+q9/Xz2jL0PkPVgfAfc8/sWftZb8OKj8MqzOOfgwOvtu2dehkYbmpMwc8o20RC35u1TK2gPX9rNHJUe7ivl/X1iaQuQdl4TL1dPwi9egUYl3o4gZCkVZMYAjJTi/MqIj6FQfTEJEimPoSuHf1UoQMyGOUEP7rB80UuHUeegu4DsvR695V5EPdLvwANfgBcOWc7/xnvgzg+gPkOuuRX2Xo+++hx0u8ixp+HqG2F8O9Kfh3On0H1Ac9zMRdav9AlslAZYxs0clYzJN+TKwRfT3jq4oFflRD+EYrfusQTLIAETYbuxlIoMewZDUIERR5KIIQKxcGLZv9QV/w9DmTUHiYj2EejnA4YzywAu9GC+D3NdZKZrf+8ct46iU0eRtGne/f6bkSQFcehDX4dHvm3T0rvz6M/+1uJ8lxhPjW1H+11jjvlpe7apvfCat8Cu37DHWjgXnqu2+phvQ5xALQY19TMp22010KUmwnNzcOtYwLfff6Pl/etpMQ+viuvICJ70OiSt4nVQsSNY2a36sBFUPCgydwkcYXMIYx6tBQZJXdgfIDUwvx6KUBspWkugneD2jaMLs+C7qAtMNLm78BdPH4H2hPG0S5BmC069CLzFrp2kOGeTErQzZ7/ZcQ3c9y8LnOL2+6DRWvkGEqtjgNXXAno1iHc8sWKQJCR/CgdaSUU53oGn5oWbxpXszQcQD/r1p5GZjklmPvfGh07ZqhefEzR0Bknq0NTZRK3USqy0loQBf6nN2muk1oUSiCrNFGlGBK6H0qw0NPWlzqRzqWMhgaSG9hYKVDBfx8YYdGeRsR32LAtzML47gktPWXio3nwBCLY+P4/Aa+9ZG8RnZQxwPltxLh2N7KjByx2oVypbc/Vdd8JPTystJ1zT9vCWA/jX7kYPvYK+cBZme8VOXTmBBgRLkaYRVOqBgDERcwK6pS2cD9h8Fr163rCdXga9jtL3tjFEL+z2ku8lMNtX7tju2N9okTVauIVpI9Crz8JNtrGVvvH9yKlfw9lX7clf82b0+rvMHHZmkdMvo5JAr4vsuiZygqP79tkITOOimgBZ0ccHWsLh2VAKqsNfEpRM4TsnlNumhJvaSnuqAW+7Ft62MjbMiZYTsRftDdBfULpejWgRAXvRPgN9LTaGyMLQJh8Se/FeUaMcp3kv7Jn37G8lsO9GOP0SWmvCcw8hb3wfOrbdwr8P/is4/pwhgrsPmsMpAr/8GjJ3Bqm10MYY7Ltp9PqKWzvbvKJk0CqtQA6s7Wtah9N0L6q2ioYteor6jIfOwuFzyt66sjPs5iJI2AxCC38sJ24gWN9DD7UcezhnFo+Uk+FgRhaJAmM/Mg2AkhDXHMqAmfPfHe2E57jxbvTw94yxe/Pww08j7/4opHVT7ftvKcvHE99HD30brbeR7ixy09tgancR6q0LsReJgMrj4temHyBPCT8+DT86ZdW/GqWDK1UVg5EpmZq/UAxpl6FBkhJFH6IFyORGNLaNnAspZc+y1POnWhoNX+iqckiar1JHhffsUq5tO7L7/xL31I9hfDs6N21e/B33we6Dxgi+D2deRh//LvLcQ9Bood0ONNrIh/81jG1fNzu/pMCu/X4BZRv7lVfgZM/q4+Oi0GGvINqapZrxG5oUXulbGLRWa2W2/zIjdUvNGnG2WRbbDyQ0oOpAQ02lyof2Bcn/1ieQV55Ga23ozdt42PY2qDXMzi9Mo/2eEb3fgbQG7/lT2H/zum4MdX4MsEZcmHdwn+jC3x0rbKcOTdNabCBDZQ9XlSKfUMkyimgF+KvuCRCxjVSzfdEG0jqqN0CHryP51jRKxwu3jit373CwcA7/zU8gR580FM8locHTBlFJklhjycIssm0f3PtHsO+GNVT9m0wDDEbEzpmz57BaQD9E5nhkbDFHqNpSPUolmwIoikTKLdgyjEiySG/DoHcgasUibkLRwX4CGm18oZhDeeu4cuc2R+J7yJM/gsfvR8+dQLxBnhqaS2RyN9zwFrj1XgsTLyLx150BclwgcXBkHn5w0nIEdVeVNK0MXypr+FIRZlzJk0vlANyppHdDP90oRhrsJRBtUJ8TVxlGpV0FXEzCiHkb8mma4Oa25/bthvLhe3Dq13DmGCzMQ72FbNuD7jyAJmH0+0VS++vLAKNK9cICnu3BA6eNGcD8grx3Pt6ybWQCTrW0KUSs7vOUgOpwxWbOIE7yfQUgQcOeAqaRErENHvI+vlSKnr6aqG0SET5PHdRSMYwoBxJVqaFkXhDvkcy2u9V6YvmbmI/Pda3ucc9YSImu8R4wa8cAa3tjGoV9R+bh8Dk41lG6WdhQTob9tFjySgSMCRWIONjeNyZevruHFBtD5P9Potd5CeF836qGpztW+apFp6/4ADCgaN+bZm8kxQCnmZ6hlK/fHcq7V6oBlMVLkze5CRj1GPkzz/TNSTzbU7peBoTNN36oOSWVgsADohFa/1mFBq1ki0cV+pb3stCikbGTIdMd9PQCcrZjGzrl08mScKN5JVvmbZiDCOxs23j3PPl1cbX/xjNA1dc/79nG5VzOyNhBdWWJzFWtffXEc7ZbOKcXYLaLdjMjOqCps70B907A3la5G3ZD4v6ltcVFYYCRhIPRxY+yxsRb05sfsX9M39vc3jDgwfIUKSPi101xXFQGuKyOUglaxV57XV4lXaRj3UfEXLoEPU/1LBXNMLKfYPMdblUW8nLWHSsav6JLM8QlIEOrg6AudyUhctkvgGPruKKP82MA3fIXN7fbouvMACJbq7ypLdY6dAYpW1K/ueLMDTYBwpbUbxL53nICt45NxQBbpuFyWJN12DVsS01vNr5bKjhwW9Jy+fPdUsGBu+Kk5dIN8recwCs8yF8XDbrFAJveXK10D8QLUxpbDHAZO5YrAQYvDQa46DmIy9dfuTQYYA22Rtk6LlEGUD0PfXZF+SRXiBN4OdP9wpVaXG6km5cBdEttbwBzy8VnAF10ju0VpLYvUWZ3m4eTt8R5ZfH/+X5nCwe4jON/2WKAtVnqK1eF/X/HNafQHfPt1AAAAABJRU5ErkJggg==' };
const GUIDE_STYLE = '.grow{display:flex;align-items:center;gap:15px;padding:15px 2px;border-bottom:1px solid #F1E4EE;text-decoration:none;color:#20222a}'
  + '.grow:last-child{border-bottom:0}.gtile{width:52px;height:52px;border-radius:15px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;font-size:22px;overflow:hidden;background:#fff;box-shadow:0 10px 24px rgba(32,34,42,.16),0 2px 6px rgba(32,34,42,.08),inset 0 0 0 1px rgba(255,255,255,.65)}'
  + '.gtile img{width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit}.gtile svg{width:27px;height:27px}'
  + '.gname{font-weight:800;font-size:16px}.gsub{color:#5b6472;font-size:13.5px;margin-top:2px;line-height:1.55}.gchev{margin-left:auto;color:#B9A6B8;font-size:20px;font-weight:700;flex:0 0 auto}'
  + '.gstep{display:flex;gap:13px;padding:13px 2px}.gno{width:30px;height:30px;border-radius:50%;background:#20222a;color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center;flex:0 0 auto;margin-top:1px}'
  + '.gtx{font-size:15px;line-height:1.7}.gtx b{font-size:16px}.gdis{display:block;width:100%;margin:16px 0 8px;padding:15px;font-size:17px;background:#E9E2EA;color:#8a7f8c;border:0;border-radius:999px;font-weight:700;font-family:inherit;cursor:default}';
const GUIDE_STR = {
  zh: {
    title: '快速上手 · LU 保存助手', badge: '快速上手', h1: 'LU 保存助手 · 快速上手',
    sub: '装好所需应用，之后看到喜欢的帖子，一键存进相册。',
    s1: '1. 安装所需应用',
    apps: [
      ['shortcuts', '', '快捷指令', 'iPhone 自带 · 运行 LU 保存助手', ''],
      ['photos', '', '照片', 'iPhone 自带 · 保存图片和视频', ''],
      ['files', '', '文件', 'iPhone 自带 · 存到文件归档时需要', ''],
      ['lu', '', 'LU Moment', '', 'app']
    ],
    s1note: '前三个是 iPhone 自带的应用；如果删掉了，可以在 App Store 免费重新安装。',
    s3: '2. 使用方法', s3sub: '两种方式，选顺手的：',
    ways: [
      ['复制链接打开指令', '复制帖子链接，打开 LU 保存助手，链接会被自动读取，选想存的内容即可。'],
      ['通过分享菜单', '在帖子所在 App 里点分享 → 更多 → LU 保存助手，直接选想存的内容。']
    ],
    s3hint: '首次激活小窍门：把卡密和帖子链接一起复制，再运行指令，会自动识别卡密完成激活，不用手动输入。',
    s3note: '第一次运行时如果弹出粘贴许可，点「始终允许」；之后就不会再问了。',
    s4: '帮助与指南',
    helps: [
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#0A7A55" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2.2"/></svg>', 'linear-gradient(135deg,#E4F8EC,#C9F2DC)', '支持的平台', '23 个平台，每个平台能存什么', '/platforms'],
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#9A6B00" stroke-width="2.1" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.6 15.6 20.5 20.5"/></svg>', 'linear-gradient(135deg,#FFF6D8,#FCE9A8)', '分享菜单里找不到？', '分享 → 更多 → 编辑操作，把 LU 保存助手打开', ''],
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#0772E5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>', 'linear-gradient(135deg,#E4F4FD,#CDEFFA)', '联系', '遇到问题直接留言', '/contact']
    ],
    foot1: '购买年卡', foot2: '联系'
  },
  en: {
    title: 'Quick Start · LU Saver', badge: 'QUICK START', h1: 'LU Saver · Quick Start',
    sub: 'Get the apps ready, then save any post you love in one tap.',
    s1: '1. Apps you need',
    apps: [
      ['shortcuts', '', 'Shortcuts', 'Built into iPhone · runs LU Saver', ''],
      ['photos', '', 'Photos', 'Built into iPhone · where saves land', ''],
      ['files', '', 'Files', 'Built into iPhone · for file archiving', ''],
      ['lu', '', 'LU Moment', '', 'app']
    ],
    s1note: 'The first three come with every iPhone. If you deleted one, reinstall it free from the App Store.',
    s3: '2. How to save', s3sub: 'Two ways — pick whichever feels natural:',
    ways: [
      ['Copy the link, open LU Saver', 'Copy a post link, open LU Saver, and the link is read automatically. Pick what to save.'],
      ['Use the share sheet', 'In the post\'s app, tap Share → More → LU Saver, then pick what to save.']
    ],
    s3hint: 'First-time tip: copy your card code together with a post link, then run the Shortcut — it detects the code and activates automatically, no typing needed.',
    s3note: 'If iOS asks about paste permission on first run, tap "Always Allow" and it will not ask again.',
    s4: 'Help & guides',
    helps: [
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#0A7A55" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2.2"/></svg>', 'linear-gradient(135deg,#E4F8EC,#C9F2DC)', 'Supported platforms', '23 platforms and what each can save', '/platforms'],
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#9A6B00" stroke-width="2.1" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.6 15.6 20.5 20.5"/></svg>', 'linear-gradient(135deg,#FFF6D8,#FCE9A8)', 'Not in the share sheet?', 'Share → More → Edit Actions, and switch LU Saver on', ''],
      ['<svg viewBox="0 0 24 24" fill="none" stroke="#0772E5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>', 'linear-gradient(135deg,#E4F4FD,#CDEFFA)', 'Contact', 'Message us if anything goes wrong', '/contact']
    ],
    foot1: 'Buy a yearly card', foot2: 'Contact'
  }
};
function guidePageHtml(lang) {
  normalizeData();
  const G = GUIDE_STR[lang === 'en' ? 'en' : 'zh'];
  const escA = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const appUrl = (data.linkCfg && data.linkCfg.appUrl) || '/contact';
  const row = (ic, bg, name, sub, href) => {
    const inner = '<span class="gtile"' + (bg ? ' style="background:' + bg + '"' : '') + '>' + (GUIDE_ICONS[ic] ? '<img src="' + GUIDE_ICONS[ic] + '" alt="" draggable="false">' : ic) + '</span><span><span class="gname">' + name + '</span><div class="gsub">' + sub + '</div></span>' + (href ? '<span class="gchev">›</span>' : '');
    if (href === '/contact') return '<a class="grow" href="/contact">' + inner + '</a>';
    return href ? '<a class="grow" href="' + escA(href) + '" target="_blank" rel="noopener">' + inner + '</a>' : '<div class="grow">' + inner + '</div>';
  };
  const appsHtml = G.apps.map(a => row(a[0], a[1], a[2], a[3], a[4] === 'app' ? appUrl : '')).join('');
  const waysHtml = G.ways.map((w, i) => '<div class="gstep"><div class="gno">' + (i + 1) + '</div><div class="gtx"><b>' + w[0] + '</b><br>' + w[1] + '</div></div>').join('');
  const helpsHtml = G.helps.map(h => row(h[0], h[1], h[2], h[3], h[4])).join('');
  return '<!doctype html><html lang="' + (lang === 'en' ? 'en' : 'zh') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + G.title + '</title><style>' + PAGE_STYLE + GUIDE_STYLE + SITE_NAV_STYLE + '</style></head><body><div class="wrap nw">'
    + siteNavHtml(lang, 'guide')
    + '<div class="card" style="margin-top:14px">'
    + '<img class="mascot" src="/assets/lu-happy.jpg" alt="" onerror="this.remove()">'
    + '<div class="badge"><i></i>' + G.badge + '</div>'
    + '<h1 class="heroT">' + G.h1 + LU_MARK + '</h1>'
    + '<div class="brandsub">' + G.sub + '</div>'
    + '</div>'
    + '<div class="card"><div class="sect">' + G.s1 + LU_MARK_SM + '</div>' + appsHtml
    + '<div class="tip" style="margin-top:12px">' + G.s1note + '</div></div>'
    + '<div class="card"><div class="sect">' + G.s3 + LU_MARK_SM + '</div>'
    + '<div class="tip">' + G.s3sub + '</div>' + waysHtml
    + '<div class="hint">' + G.s3hint + '</div>'
    + '<div class="tip">' + G.s3note + '</div></div>'
    + '<div class="card"><div class="sect">' + G.s4 + LU_MARK_SM + '</div>' + helpsHtml + '</div>'
    + '<div class="foot"><a href="/buy">' + G.foot1 + '</a> · <a href="javascript:void(0)" onclick="luContactCopy()">' + G.foot2 + '</a></div>'
    + '</div><script>' + LANG_JS + '</' + 'script></body></html>';
}

function contactPageHtml(lang, overseas) {
  const L = lang === 'en' ? 'en' : 'zh';
  const T = L === 'en' ? {
    title: 'Contact · LU Saver', h1: 'Contact us',
    sub: overseas === true ? 'Add us on WeChat, or message us on WhatsApp.' : 'Add us on WeChat.',
    wxT: 'WeChat', copy: 'Copy WeChat ID',
    waT: 'WhatsApp', waSub: 'For buyers outside China.', waBtn: 'Message on WhatsApp',
    foot: 'LU Saver · Original design'
  } : {
    title: '联系卖家 · LU 保存助手', h1: '联系卖家',
    sub: overseas === true ? '加微信联系，海外买家可用 WhatsApp。' : '加微信联系。',
    wxT: '微信', copy: '复制微信号',
    waT: 'WhatsApp', waSub: '海外买家联系方式。', waBtn: '用 WhatsApp 联系',
    foot: 'LU 保存助手 · 原创设计'
  };
  return '<!doctype html><html lang="' + L + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + T.title + '</title><style>' + PAGE_STYLE + SITE_NAV_STYLE + '</style></head><body><div class="wrap nw">'
    + '<div class="card" style="margin-top:14px">'
    + '<img class="mascot" src="/assets/lu-happy.jpg" alt="" onerror="this.remove()">'
    + '<h1 class="heroT">' + T.h1 + LU_MARK + '</h1>'
    + '<div class="brandsub">' + T.sub + '</div></div>'
    + '<div class="card"><div class="sect">' + T.wxT + LU_MARK_SM + '</div>'
    + '<div class="keybox" style="cursor:pointer" onclick="luContactCopy()" title="' + T.copy + '">Yelan516_</div>'
    + '<button class="btn blk" onclick="luContactCopy()">' + T.copy + '</button></div>'
    + (overseas === false ? '' : '<div class="card' + (overseas === true ? '' : ' waGate') + '"' + (overseas === true ? '' : ' style="display:none"') + '><div class="sect">' + T.waT + LU_MARK_SM + '</div>'
    + '<div class="tip">' + T.waSub + '</div>'
    + '<a class="btn blk" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">' + T.waBtn + '</a></div>')
    + '<div class="foot">' + T.foot + '</div>'
    + '</div><div id="luToast"></div><script>function luContactCopy(){var t="Yelan516_";function show(){var el=document.getElementById("luToast");el.textContent="已复制微信号 Yelan516_";el.className="show";setTimeout(function(){el.className=""},2600)}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}document.body.removeChild(ta);show()}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(show).catch(fb)}else fb()}</' + 'script><script>' + (overseas === null || overseas === undefined ? waGateJs(L) + 'waGate();' : '') + LANG_JS + '</' + 'script></body></html>';
}

function claimPageHtml(lang) {
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小红书订单取卡 · LU 保存助手</title><style>' + PAGE_STYLE + SITE_NAV_STYLE + '</style></head><body><div class="wrap nw">'
    + siteNavHtml(lang, 'claim')
    + '<div class="card" style="margin-top:14px">'
    + '<img class="mascot" src="/assets/lu-sleep.jpg" alt="" onerror="this.remove()">'
    + '<div class="badge"><i></i>小红书店铺专属取卡</div>'
    + '<h1 class="heroT">凭订单号取卡' + LU_MARK + '</h1>'
    + '<div class="brandsub">在小红书店铺下单付款后，在这里填订单号申请取卡。系统核对订单后自动发卡，一般 ' + CLAIM_WAIT_MINUTES + ' 分钟内完成；卡密会显示在本页，凭订单号 + 申请时填的联系方式随时回来查看。</div>'
    + '<div class="flow"><span>小红书下单付款</span><b>→</b><span>填订单号申请</span><b>→</b><span>系统核对发卡</span><b>→</b><span>回本页取卡</span></div>'
    + '</div>'
    + '<div class="card"><div class="sect">提交取卡申请' + LU_MARK_SM + '</div>'
    + '<input id="sNo" placeholder="小红书订单号（在小红书的订单详情里复制）" maxlength="32" style="margin-bottom:10px">'
    + '<select id="sTier"><option value="all">通用版（国内+海外都能用）</option><option value="cn">国内版</option><option value="global">海外版</option></select>'
    + '<input id="sContact" placeholder="联系方式（微信/手机号，回来取卡时要填一样的）" maxlength="100">'
    + '<button class="btn blk" id="sGo" onclick="submitClaim()">提交申请</button>'
    + '<div id="sRes"></div>'
    + '<div class="tip">请填你在小红书下单的那笔订单号，一笔订单只能领一张卡，重复提交也不会多发；联系方式请记牢，回来取卡时需要填一样的。提交后系统自动核对，一般 ' + CLAIM_WAIT_MINUTES + ' 分钟内发卡，之后到下方「查看卡密」处查看。</div>'
    + '</div>'
    + '<div class="card"><div class="sect">查看卡密' + LU_MARK_SM + '</div>'
    + '<input id="qNo" placeholder="小红书订单号" maxlength="32" style="margin-bottom:10px">'
    + '<input id="qContact" placeholder="申请时填的联系方式" maxlength="100">'
    + '<button class="btn blk" onclick="queryClaim()">查看我的卡密</button>'
    + '<div id="qRes"></div>'
    + '<div class="tip">系统一般 ' + CLAIM_WAIT_MINUTES + ' 分钟内完成核对发卡；之后在上方填订单号和申请时的联系方式，卡密就会显示在这里。如果等待较久，可能是系统繁忙或高峰期处理较慢，请稍后再查看；长时间还没看到卡密，请<a href="/contact">联系卖家</a>核实，不要重复提交。卡密只会显示给订单号和联系方式都对得上的人，请不要把订单号发给他人。</div></div>'
    + '<div class="foot"><a href="/contact">联系卖家</a> · <a href="/shop">小红书店铺</a></div>'
    + '</div><script>'
    + 'async function submitClaim(){var btn=document.getElementById("sGo");var res=document.getElementById("sRes");btn.disabled=true;btn.textContent="提交中…";try{var r=await fetch("/api/claim/submit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:document.getElementById("sNo").value,tier:document.getElementById("sTier").value,contact:document.getElementById("sContact").value})});var d=await r.json();if(d.ok){res.innerHTML="<div class=\\"hint\\">✅ 已提交，系统正在核对订单，一般 ' + CLAIM_WAIT_MINUTES + ' 分钟内发卡；之后凭订单号回到本页查看卡密。如遇系统繁忙或高峰期可能稍有延迟，长时间还没看到卡密，请<a href=\\"/contact\\">联系卖家</a>核实，不要重复提交。</div>"}else{res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+(d.error||"提交失败，请稍后再试")+"</div>";btn.disabled=false;btn.textContent="提交申请"}}catch(e){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">网络不太顺，请稍后再试</div>";btn.disabled=false;btn.textContent="提交申请"}}'
    + 'async function queryClaim(){var res=document.getElementById("qRes");res.innerHTML="<div class=\\"tip\\">查询中…</div>";try{var r=await fetch("/api/claim/status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:document.getElementById("qNo").value,contact:document.getElementById("qContact").value})});var d=await r.json();if(!d.ok){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+(d.error||"订单号或联系方式不对，或申请不存在")+"</div>"}else if(d.status==="issued"){res.innerHTML="<div class=\\"tip\\">✅ 你的卡密（点一下即可复制）：</div><div class=\\"keybox\\" id=\\"ckey\\" title=\\"点击复制\\">"+d.card+"</div><div class=\\"tip\\">打开 LU 保存助手，按提示粘贴卡密即可激活；年卡自首次激活之日起 365 天有效。</div>"+(d.shortcutUrl?"<a class=\\"btn blk\\" href=\\""+d.shortcutUrl+"\\" target=\\"_blank\\" rel=\\"noopener\\">📥 安装 LU 保存助手</a><div class=\\"tip\\">还没装快捷指令？先点这里安装，再打开粘贴卡密激活。</div>":"");var kb=document.getElementById("ckey");kb.style.cursor="pointer";kb.onclick=function(){if(navigator.clipboard)navigator.clipboard.writeText(d.card)}}else if(d.status==="rejected"){res.innerHTML="<div class=\\"hint\\">这笔订单系统暂时没能核对通过。如果订单号填错了，确认后可以重新提交；有疑问请<a href=\\"/contact\\">联系卖家</a>核实。</div>"}else{res.innerHTML="<div class=\\"hint\\">⏳ 订单核对中，系统核对通过后自动发卡，一般 ' + CLAIM_WAIT_MINUTES + ' 分钟内完成；如遇系统繁忙或高峰期可能稍有延迟，请稍后再查看。长时间还没看到卡密，请<a href=\\"/contact\\">联系卖家</a>核实，不要重复提交。</div>"}}catch(e){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">网络不太顺，请稍后再试</div>"}}'
    + LANG_JS + '</' + 'script></body></html>';
}
function orderPageHtml(o, lang) {
  normalizeData();
  const S = BUY_STR[lang];
  const cfg = data.buyConfig;
  const state = { orderNo: o.orderNo, amount: o.amount, tier: normTier(o.tier), tierLabel: tierLabelL(o.tier, lang), status: o.status, card: o.status === 'issued' ? (o.card || '') : '', qrImg: cfg.qrImg || '', aliQrImg: cfg.aliQrImg || '', paypal: cfg.paypal || '', shortcutUrl: cfg.shortcutUrl || '', enabled: !!cfg.enabled, payMethod: o.payMethod || '', sel: o.payMethod || 'wechat' };
  const stateJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const blobs = '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>';
  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + S.T2 + '</title>' + THEME_JS + '<style>' + BUY_STYLE + '</style></head><body>' + blobs + '<div class="wrap">'
    + langToggleHtml(lang)
    + '<div class="card">'
    + '<img class="mascot sm" src="/assets/lu-sleep.jpg" alt="" onerror="this.remove()"><h1 class="grad">' + S.D1 + '</h1><div id="box"></div>'
    + '</div></div>' + wxModalHtml(lang) + '<script>'
    + 'var S=' + stateJson + ';'
    + 'var L=' + JSON.stringify(S).replace(/</g, '\\u003c') + ';'
    + 'function F(t,m){return String(t).replace(/\\{(\\w+)\\}/g,function(_,k){return m&&m[k]!=null?m[k]:""})}'
    + 'var WXLINK=\'<a href="javascript:void(0)" onclick="wxCopy()">\'+L.CONTACT_LINK+\'</a>\';'
    + 'function esc(s){return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}'
    + waGateJs(lang) + LANG_JS + WX_JS
    + 'function prog(){var s2="",s3="",l2="",c2="2",c3="3";if(S.status==="pending"){s2="now"}else if(S.status==="paid"){s2="done";l2="done";s3="now";c2="✓"}else if(S.status==="issued"){s2="done";l2="done";s3="done";c2="✓";c3="✓"}return \'<div class="prog"><div class="pdot done"><span class="c">✓</span><span class="t">\'+L.D6[0]+\'</span></div><div class="pline done"></div><div class="pdot \'+s2+\'"><span class="c">\'+c2+\'</span><span class="t">\'+L.D6[1]+\'</span></div><div class="pline \'+l2+\'"></div><div class="pdot \'+s3+\'"><span class="c">\'+c3+\'</span><span class="t">\'+L.D6[2]+\'</span></div></div>\'}'
    + 'function render(){var el=document.getElementById("box");var h="";'
    + 'h+=\'<div class="ono">\'+F(L.D2,{orderNo:S.orderNo,tierLabel:S.tierLabel})+\'</div><div class="amt">\'+F(L.D3,{amount:S.amount})+\'</div>\';'
    + 'if(S.status==="pending"||S.status==="paid"){h+=\'<div style="margin-top:10px"><button class="pm" style="padding:8px 18px" onclick="copyOno()">\'+L.D4+\'</button></div><div class="tip" style="margin-top:8px">\'+L.D5+\'</div>\'}'
    + 'h+=prog();'
    + 'if(S.status==="pending"){h+=\'<div class="st">\'+L.D8+\'</div>\';'
    + 'h+=\'<div class="pmrow"><button class="pm\'+(S.sel==="wechat"?" on":"")+\'" data-m="wechat" onclick="setM(this)">\'+L.PM.wechat+\'</button><button class="pm\'+(S.sel==="alipay"?" on":"")+\'" data-m="alipay" onclick="setM(this)">\'+L.PM.alipay+\'</button><button class="pm\'+(S.sel==="paypal"?" on":"")+\'" data-m="paypal" onclick="setM(this)">\'+L.PM.paypal+\'</button></div>\';'
    + 'if(S.sel==="wechat"){'
    + 'if(S.enabled&&S.qrImg){h+=\'<img class="qr" src="\'+S.qrImg+\'"><div class="tip" style="text-align:center">\'+F(L.D10,{amount:S.amount})+\'</div><div class="tip" style="text-align:center">\'+L.D11.replace("{contact}",WXLINK)+\'</div>\'}'
    + 'else{h+=\'<div class="tip">\'+L.D12.replace("{contact}",WXLINK)+\'</div>\'}}'
    + 'else if(S.sel==="alipay"){'
    + 'if(S.aliQrImg){h+=\'<img class="qr" src="\'+S.aliQrImg+\'"><div class="tip" style="text-align:center">\'+F(L.D13,{amount:S.amount})+\'</div>\'}'
    + 'else{h+=\'<div class="tip">\'+L.D14.replace("{contact}",WXLINK)+\'</div>\'}}'
    + 'else{'
    + 'if(S.paypal){h+=\'<a class="btn" href="\'+esc(S.paypal)+\'" target="_blank" rel="noopener">\'+L.D15BTN+\'</a><div class="tip" style="text-align:center">\'+F(L.D15,{amount:S.amount})+\'</div>\'}'
    + 'else{h+=\'<div class="tip">\'+L.D16.replace("{contact}",WXLINK)+\'</div>\'}}'
    + 'h+=\'<button class="btn" onclick="markPaid()">\'+L.D17+\'</button><div class="hint">\'+L.D18+\'</div>\'}'
    + 'else if(S.status==="paid"){h+=\'<div class="st">\'+L.D19+\'</div>\';if(S.payMethod)h+=\'<div class="tip">\'+F(L.D20,{method:(L.PMS[S.payMethod]||S.payMethod)})+\'</div>\';h+=\'<div class="hint">\'+L.D21+\'</div>\'}'
    + 'else if(S.status==="issued"){h+=\'<div class="st">\'+L.D22+\'</div><div class="keybox">\'+esc(S.card)+\'</div><button class="btn" onclick="copyCard()">\'+L.D23+\'</button>\';'
    + 'if(S.shortcutUrl){h+=\'<div class="sect" style="margin-top:22px">\'+L.D25+\'</div><a class="btn" style="margin-top:4px" href="\'+esc(S.shortcutUrl)+\'" target="_blank" rel="noopener">\'+L.D26+\'</a><div class="step"><div class="sno">1</div><div class="stx">\'+L.D27+\'</div></div><div class="step"><div class="sno">2</div><div class="stx">\'+L.D28+\'</div></div><div class="step"><div class="sno">3</div><div class="stx">\'+L.D29+\'</div></div>\'}'
    + 'else{h+=\'<div class="tip">\'+L.D30+\'</div><div class="tip">\'+L.D31+\'</div>\'}}'
    + 'else{h+=\'<div class="st">\'+L.D32+\'</div><div class="tip">\'+L.D33+\'</div>\'}'
    + 'h+=\'<div class="foot" style="margin-top:16px">\'+L.D34A+\'<a href="javascript:void(0)" onclick="wxCopy()">\'+L.C2+\'</a><br><a class="wa waGate" style="display:none" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">\'+L.C1+\'</a></div>\';'
    + 'el.innerHTML=h;waGate()}'
    + 'function setM(el){S.sel=el.getAttribute("data-m")||"wechat";render()}'
    + 'async function markPaid(){try{await fetch("/api/buy/paid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:S.orderNo,payMethod:S.sel})})}catch(e){}S.payMethod=S.sel;S.status="paid";render()}'
    + 'function copyCard(){var t=S.card;function done(){alert(L.D24A)}function fb(){var ta=document.createElement("textarea");ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){alert(L.D24B)}document.body.removeChild(ta)}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(fb)}else fb()}'
    + 'function copyOno(){var t=S.orderNo;function done(){alert(L.D7A)}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){alert(L.D7B)}document.body.removeChild(ta)}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(fb)}else fb()}'
    + 'async function poll(){try{var r=await fetch("/api/buy/status?orderNo="+encodeURIComponent(S.orderNo));var d=await r.json();if(d.ok){var ch=d.status!==S.status||(d.card||"")!==S.card;S.status=d.status;if(d.card)S.card=d.card;if(d.payMethod!==undefined)S.payMethod=d.payMethod;if(ch)render()}}catch(e){}if(S.status!=="issued"&&S.status!=="cancelled")setTimeout(poll,5000)}'
    + 'render();setTimeout(poll,5000);'
    + '</' + 'script></body></html>';
}
function orderNotFoundHtml(lang) {
  const S = BUY_STR[lang];
  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + S.T3 + '</title>' + THEME_JS + '<style>' + BUY_STYLE + '</style></head><body><div class="wrap">' + langToggleHtml(lang) + '<div class="card"><h1>' + S.N1 + '</h1><div class="tip">' + S.N2.replace('{buypage}', '<a href="/buy">' + S.BUY_PAGE_LINK + '</a>') + '</div></div></div><script>' + LANG_JS + '</' + 'script></body></html>';
}
// ===== B站 DASH 合流代理：令牌里带视频/音频两条 CDN 直链，ffmpeg -c copy 无损合并成
// 单个 MP4 流式返回（frag MP4 才能边写边播/边下）。并发上限 3（Render 免费版资源有限，
// 超了直接 503，好过把服务拖死）。ffmpeg 在吐出第一个字节前失败 → 502；中途失败只能断流。
// 客户端断开立刻杀 ffmpeg，不留僵尸进程；另设 10 分钟看门狗防异常长挂。
let biliRemuxActive = 0;
function handleBiliProxy(req, res, t) {
  const p = biliProxyVerify(t);
  if (!p) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('forbidden'); }
  // 诊断版 502（2026-12-07 晚加）：本路由每个 502 正文都固定为 remux failed [<diag>]
  // 且 <600 字，diag 含命中的 ffmpeg 路径（无则 none）、spawn 错误原文（如 ENOENT）、
  // 退出码/信号、stderr 尾巴 ~200 字；同一行同步 console.log 进服务器日志。
  // 起因：线上 502 正文只有光秃秃的 'remux failed'、stderr 为空，无法区分是二进制
  // 缺失、spawn 失败还是流地址挂了——这次把四条失败出口（无 ffmpeg / spawn 出错 /
  // 首字节前非零退出 / 看门狗超时）全部带上诊断。
  let errBuf = '', spawnErr = '', exitInfo = '', timedOut = false, responded = false;
  const send502 = why => {
    if (responded) return; responded = true;
    const parts = ['bin=' + (FFMPEG_BIN || 'none')];
    if (why) parts.push(why);
    if (spawnErr) parts.push('spawn: ' + spawnErr);
    if (exitInfo) parts.push(exitInfo);
    const tail = errBuf.replace(/\s+/g, ' ').trim().slice(-200);
    if (tail) parts.push('stderr: ' + tail);
    let body = 'remux failed [' + parts.join(' | ') + ']';
    if (body.length > 580) body = body.slice(0, 580);
    console.log('[bili-proxy] ' + body);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    try { res.end(body); } catch {}
  };
  if (!FFMPEG_BIN) return send502('no usable ffmpeg on this host');
  if (biliRemuxActive >= 3) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('busy, retry later'); }
  biliRemuxActive++;
  const cookie = process.env.BILI_COOKIE || '';
  // ===== proxy v2（2026-12-07 深夜重构）：静态版 ffmpeg 一打开网络输入就 SIGSEGV
  // （Render 线上与本地 VM 双双实测复现；同一二进制跑 -version、读本地文件、读管道
  // 都正常，系统 ffmpeg 读网络也正常——是静态二进制自己的网络栈在作怪）。改成
  // ffmpeg 永不碰网络：Node 用 fetch 取流（请求头与 v1 传给 ffmpeg 的 -headers 一致）
  // ——音频先完整下到临时文件（上限 ~80MB，超限中止报错），视频先取到第一块确认
  // 上游活着再 spawn，之后逐块灌进 ffmpeg 的 stdin；ffmpeg 只见 pipe:0 + 本地文件。
  // 取流必须用分块 Range（每块 8MiB）：B站 CDN 对不带 Range 的整段 GET 回风控页
  // （本地实测 567），Akamai 镜像对 bytes=0- 和超大区间回 403，只有有界分块区间在
  // 两家 CDN 上都稳定 206（本地逐项实测）。令牌、并发上限、首字节门、10 分钟看门
  // 狗、客户端断开杀进程、诊断版 502 全部沿用 v1；临时文件请求收尾时必删。
  const os = require('os');
  const { Readable, Transform } = require('stream');
  const { pipeline } = require('stream/promises');
  const { once } = require('events');
  const fetchHeaders = { 'Referer': 'https://www.bilibili.com/', 'User-Agent': BILI_UA };
  if (cookie) fetchHeaders['Cookie'] = cookie;
  const emsg = e => {
    let m = e && e.message ? e.message : String(e);
    if (e && e.cause && e.cause.message) m += ' (' + e.cause.message + ')';
    return m.slice(0, 180);
  };
  let ff = null;
  let sent = false, done = false;
  let tmpAudio = '', failWhy = '';
  const ctl = new AbortController();
  const cleanupTmp = () => { if (tmpAudio) { const f = tmpAudio; tmpAudio = ''; fs.unlink(f, () => {}); } };
  const finish = () => { if (!done) { done = true; biliRemuxActive--; cleanupTmp(); } };
  const watchdog = setTimeout(() => { timedOut = true; try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} }, 600000);
  const fail = why => { clearTimeout(watchdog); finish(); send502(timedOut ? 'watchdog timeout (10min)' : why); };
  res.on('close', () => { if (!done) { try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} } });
  // 分块 Range 取流：逐块 206 校验 Content-Range 连续性；上游不认 Range 回 200 时
  // 只接受第一块（整段直吐）。任何一块失败都抛错，由调用方收敛成诊断 502。
  const CHUNK = 8 * 1024 * 1024;
  async function* fetchChunks(url) {
    let start = 0, total = -1;
    for (;;) {
      const hCtl = new AbortController(); const hTimer = setTimeout(() => { try { hCtl.abort(); } catch {} }, 15000);
      const onAbort = () => { try { hCtl.abort(); } catch {} };
      if (ctl.signal.aborted) onAbort(); else ctl.signal.addEventListener('abort', onAbort, { once: true });
      let r;
      try { r = await fetch(url, { headers: { ...fetchHeaders, 'Range': 'bytes=' + start + '-' + (start + CHUNK - 1) }, signal: hCtl.signal }); }
      finally { clearTimeout(hTimer); }
      if (r.status === 200 && start === 0 && r.body) { yield* Readable.fromWeb(r.body); return; }
      if (r.status === 416 && start > 0) return; // 已越过文件尾 = 正常结束（无总量信息时）
      if (r.status !== 206 || !r.body) throw new Error('fetch HTTP ' + r.status + ' @' + start);
      const m = (r.headers.get('content-range') || '').match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (m) { if (Number(m[1]) !== start) throw new Error('range mismatch @' + start); total = Number(m[3]); }
      let got = 0;
      for await (const c of Readable.fromWeb(r.body)) { got += c.length; yield c; }
      if (got === 0) throw new Error('empty chunk @' + start);
      start += got;
      if (total >= 0 && start >= total) return;
      if (total < 0 && got < CHUNK) return; // 无总量信息：短块即最后一块
    }
  }
  (async () => {
    // 第一步：音频完整下载到临时文件（静态 ffmpeg 读本地文件是稳的，读网络必崩）
    tmpAudio = path.join(os.tmpdir(), 'bili-audio-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.m4a');
    try {
      let n = 0;
      const counter = new Transform({ transform(chunk, enc, cb) { n += chunk.length; if (n > 80 * 1024 * 1024) cb(new Error('audio exceeds 80MB')); else cb(null, chunk); } });
      await pipeline(Readable.from(fetchChunks(p.a)), counter, fs.createWriteStream(tmpAudio));
    } catch (e) {
      return fail('audio download failed: ' + emsg(e));
    }
    if (done) return; // 保险：下载期间已收尾就不再往下走
    // 第二步：视频先取到第一块（上游活着、区间正常）再 spawn，之后逐块灌 stdin，
    // 每块都等 drain，背压不积压。
    const vgen = fetchChunks(p.v);
    let first;
    try {
      first = await vgen.next();
      if (first.done) throw new Error('empty video stream');
    } catch (e) {
      return fail('video fetch failed: ' + emsg(e));
    }
    try {
      ff = spawn(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error',
        '-i', 'pipe:0', '-i', tmpAudio,
        '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy',
        '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1']);
    } catch (e) {
      clearTimeout(watchdog); finish();
      spawnErr = e && e.message ? e.message : String(e);
      try { ctl.abort(); } catch {}
      return send502('spawn threw synchronously');
    }
    ff.stdout.on('data', chunk => {
      if (!sent) { sent = true; igProxyOkCount++; res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }); }
      if (!res.write(chunk)) { ff.stdout.pause(); res.once('drain', () => { try { ff.stdout.resume(); } catch {} }); }
    });
    ff.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-2048); });
    ff.stdin.on('error', () => {}); // ffmpeg 先死时 stdin 会 EPIPE：忽略，统一由 close 事件出诊断
    ff.on('error', err => {
      clearTimeout(watchdog); finish();
      spawnErr = err && err.message ? err.message : String(err);
      try { ctl.abort(); } catch {}
      if (!sent && !res.headersSent) send502('spawn error event');
      else { console.log('[bili-proxy] ffmpeg error after bytes sent: ' + spawnErr); try { res.destroy(); } catch {} }
    });
    ff.on('close', (code, signal) => {
      clearTimeout(watchdog); finish();
      exitInfo = 'exit=' + code + (signal ? ' signal=' + signal : '');
      if (!sent) send502(failWhy || (timedOut ? 'watchdog timeout (10min)' : 'ffmpeg exited before first byte'));
      else { try { res.end(); } catch {} }
    });
    (async () => {
      try {
        let cur = first;
        while (!cur.done) {
          if (cur.value && cur.value.length) { if (!ff.stdin.write(cur.value)) await once(ff.stdin, 'drain'); }
          cur = await vgen.next();
        }
        try { ff.stdin.end(); } catch {}
      } catch (e) {
        // 视频流中途出错：还没吐字节就杀掉 ffmpeg，让 close 事件带着 failWhy 出诊断
        // 502；已经在吐字节了只能断流收尾。ffmpeg 自己先死引发的 EPIPE / premature
        // close 不算取流失败，不写 failWhy——让 close 事件按退出码/信号报真实死因。
        const m = e && e.message ? e.message : String(e);
        if (!/EPIPE|ERR_STREAM_PREMATURE_CLOSE/.test(m)) failWhy = 'video stream error: ' + emsg(e);
        try { if (ff) ff.kill('SIGKILL'); } catch {}
      }
    })();
  })().catch(e => { try { fail('internal error: ' + emsg(e)); } catch {} });
}

// ===== Instagram DASH 分离流合流代理：与 /api/bili-proxy 同款骨架（签名令牌、
// 并发上限 3、首字节门、10 分钟看门狗、客户端断开杀进程、诊断版 502、音频先落
// 临时文件、视频分块 Range 取流灌 stdin、ffmpeg 只见管道+本地文件永不碰网络），
// 差别只有两处：① 取流走 IG CDN：带 IG_COOKIE + IG 安卓 UA，不需要 Referer；
// ② 音频轨可缺省（清单无音频轨时令牌 a 为空串）——此时单输入只合视频一条。
let igRemuxActive = 0;
function handleIgProxy(req, res, p) {
  igProxyHitCount++;
  // ytfix124: HEAD 探活只回头,不取流不合流(此前 HEAD 落空回 404)。
  if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Disposition': 'inline; filename="video.mp4"', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }); return res.end(); }
  // 诊断版 502 与 bili-proxy 同格式：remux failed [<diag>] 且 <600 字
  let errBuf = '', spawnErr = '', exitInfo = '', timedOut = false, responded = false;
  const send502 = why => {
    if (responded) return; responded = true;
    const parts = ['bin=' + (FFMPEG_BIN || 'none')];
    if (why) parts.push(why);
    if (spawnErr) parts.push('spawn: ' + spawnErr);
    if (exitInfo) parts.push(exitInfo);
    const tail = errBuf.replace(/\s+/g, ' ').trim().slice(-200);
    if (tail) parts.push('stderr: ' + tail);
    let body = 'remux failed [' + parts.join(' | ') + ']';
    if (body.length > 580) body = body.slice(0, 580);
    console.log('[ig-proxy] ' + body);
    recordIgProxyFail('remux', body.slice(0, 200));
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    try { res.end(body); } catch {}
  };
  if (!FFMPEG_BIN) return send502('no usable ffmpeg on this host');
  if (igRemuxActive >= 3) { recordIgProxyFail('busy', 'concurrency>=3'); res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('busy, retry later'); }
  igRemuxActive++;
  const cookie = igCookieMerged();
  const os = require('os');
  const { Readable, Transform } = require('stream');
  const { pipeline } = require('stream/promises');
  const { once } = require('events');
  const fetchHeaders = { 'User-Agent': IG_ANDROID_UA };
  if (cookie) fetchHeaders['Cookie'] = cookie;
  const emsg = e => {
    let m = e && e.message ? e.message : String(e);
    if (e && e.cause && e.cause.message) m += ' (' + e.cause.message + ')';
    return m.slice(0, 180);
  };
  let ff = null;
  let sent = false, done = false;
  let tmpAudio = '', failWhy = '';
  const ctl = new AbortController();
  const cleanupTmp = () => { if (tmpAudio) { const f = tmpAudio; tmpAudio = ''; fs.unlink(f, () => {}); } };
  const finish = () => { if (!done) { done = true; igRemuxActive--; cleanupTmp(); } };
  const watchdog = setTimeout(() => { timedOut = true; try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} }, 600000);
  const fail = why => { clearTimeout(watchdog); finish(); send502(timedOut ? 'watchdog timeout (10min)' : why); };
  res.on('close', () => { if (!done) { try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} } });
  // 分块 Range 取流：与 bili-proxy 同款（逐块 206 校验 Content-Range 连续性；
  // 上游不认 Range 回 200 时只接受第一块整段直吐；416 越尾 = 正常结束）。
  const CHUNK = 8 * 1024 * 1024;
  async function* fetchChunks(url) {
    let start = 0, total = -1;
    for (;;) {
      const r = await fetch(url, { headers: { ...fetchHeaders, 'Range': 'bytes=' + start + '-' + (start + CHUNK - 1) }, signal: ctl.signal });
      if (r.status === 200 && start === 0 && r.body) { yield* Readable.fromWeb(r.body); return; }
      if (r.status === 416 && start > 0) return; // 已越过文件尾 = 正常结束（无总量信息时）
      if (r.status !== 206 || !r.body) throw new Error('fetch HTTP ' + r.status + ' @' + start);
      const m = (r.headers.get('content-range') || '').match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (m) { if (Number(m[1]) !== start) throw new Error('range mismatch @' + start); total = Number(m[3]); }
      let got = 0;
      for await (const c of Readable.fromWeb(r.body)) { got += c.length; yield c; }
      if (got === 0) throw new Error('empty chunk @' + start);
      start += got;
      if (total >= 0 && start >= total) return;
      if (total < 0 && got < CHUNK) return; // 无总量信息：短块即最后一块
    }
  }
  // ytfix133: 预备缓存已备好(含音轨合流)直接发,不走流式合流 copy(AV1 风险+慢)
  if (p.a && p._id) {
    const e0 = igPrepCache.get(p._id);
    if (e0 && e0.file && e0.exp > Date.now() && fs.existsSync(e0.file) && e0.codec !== 'av1' && e0.codec !== 'vp9') {
      (async () => {
        const bytes = e0.bytes || fs.statSync(e0.file).size;
        lastIgProxyBytes = { at: new Date().toISOString(), bytes, upstreamLen: bytes, mode: 'prepared-cache:' + (e0.source || 'ig-cdn') + '+audio' };
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Disposition': 'inline; filename="video.mp4"', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Length': String(bytes) });
        await pipeline(fs.createReadStream(e0.file), res);
        igProxyOkCount++; clearTimeout(watchdog); finish();
      })().catch(e => { try { fail('ig prepared serve failed: ' + emsg(e)); } catch {} });
      return;
    }
    try { igPrepare(p._id, p.v, p.s || '', p.a); } catch {}
  }
  // ytfix122: 无音频轨=单文件渐进档,不再过 ffmpeg 合流(少一个失败面,原文件
  // 字节直通,含音轨的渐进档声音原样保留)。上游取流走表头阶梯:带cookie安卓UA
  // →无cookie安卓UA→浏览器UA,任一 200 即直通;全挂记诊断回 502。
  if (!p.a) {
    // ytfix129: 预备缓存命中直接发文件;未备好流式直通(首字节<5s),不再
    // 完整下载+转码后才发头(手机~55s超时)。完整性:收尾验字节数,残缺断流。
    (async () => {
      const id = p._id || crypto.createHmac('sha256', proxySecret()).update('ig-proxy-id:' + JSON.stringify({ v: String(p.v), a: '' })).digest('hex').slice(0, 32);
      const serveFile = async (file, bytes, mode) => {
        const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
        let start = 0, end = bytes - 1, status = 200;
        if (range) { start = Math.min(Number(range[1]), bytes - 1); end = range[2] ? Math.min(Number(range[2]), bytes - 1) : bytes - 1; if (end >= start) status = 206; else { start = 0; end = bytes - 1; } }
        const headers = { 'Content-Type': 'video/mp4', 'Content-Disposition': 'inline; filename="video.mp4"', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Length': String(end - start + 1) };
        if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + bytes;
        lastIgProxyBytes = { at: new Date().toISOString(), bytes, upstreamLen: bytes, mode };
        res.writeHead(status, headers);
        await pipeline(fs.createReadStream(file, { start, end }), res);
        igProxyOkCount++;
      };
      // ytfix131: 只发预备缓存里的完整文件(H264/HEVC);AV1/VP9 必须等转码
      // 完成,绝不流式直通原文件(ytfix130 passthrough-stream 发 AV1 原文件,
      // 相册拒收通用报错)。等预备最多40秒(手机超时~55秒);未备好回503,
      // 后台继续预备,重试即命中转码好的缓存。
      let entry = igPrepCache.get(id);
      if (!entry || entry.exp <= Date.now() || !entry.file) { try { igPrepare(id, p.v, p.s || ''); } catch {} entry = igPrepCache.get(id); }
      if (entry && entry.promise) {
        const ready = await Promise.race([entry.promise, new Promise(r => setTimeout(() => r(null), 40000))]);
        if (ready && ready.file && fs.existsSync(ready.file) && ready.codec !== 'av1' && ready.codec !== 'vp9') {
          await serveFile(ready.file, ready.bytes, 'prepared-cache:' + (ready.source || 'ig-cdn'));
          clearTimeout(watchdog); finish(); return;
        }
        if (ready && (ready.codec === 'av1' || ready.codec === 'vp9')) {
          // 旧缓存残留原文件:清掉重预备,不下发
          fs.unlink(ready.file, () => {}); igPrepCache.delete(id);
          traceRecord({ platform: 'instagram', stage: 'ig-transcode', ok: false, detail: 'stale ' + ready.codec + ' cache dropped, re-prepare' });
          try { igPrepare(id, p.v, p.s || ''); } catch {}
        }
      }
      recordIgProxyFail('prepare-timeout', 'not ready in 40s');
      traceRecord({ platform: 'instagram', stage: 'ig-prepare-wait', ok: false, detail: 'not ready in 40s, retry hits cache' });
      if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '10' });
      res.end('preparing, retry');
      clearTimeout(watchdog); finish(); return;
    })().catch(e => { try { fail('ig prepare failed: ' + emsg(e)); } catch {} });
    return;
  }
  (async () => {
    // 第一步（仅有音频轨时）：音频完整下载到临时文件（与 bili-proxy 同款上限 80MB）
    if (p.a) {
      tmpAudio = path.join(os.tmpdir(), 'ig-audio-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.m4a');
      try {
        let n = 0;
        const counter = new Transform({ transform(chunk, enc, cb) { n += chunk.length; if (n > 80 * 1024 * 1024) cb(new Error('audio exceeds 80MB')); else cb(null, chunk); } });
        await pipeline(Readable.from(fetchChunks(p.a)), counter, fs.createWriteStream(tmpAudio));
      } catch (e) {
        return fail('audio download failed: ' + emsg(e));
      }
      if (done) return; // 保险：下载期间已收尾就不再往下走
    }
    // 第二步：视频先取到第一块（上游活着、区间正常）再 spawn，之后逐块灌 stdin
    const vgen = fetchChunks(p.v);
    let first;
    try {
      first = await vgen.next();
      if (first.done) throw new Error('empty video stream');
    } catch (e) {
      return fail('video fetch failed: ' + emsg(e));
    }
    const ffArgs = ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0'];
    if (p.a) ffArgs.push('-i', tmpAudio);
    ffArgs.push('-map', '0:v:0');
    if (p.a) ffArgs.push('-map', '1:a:0');
    ffArgs.push('-c', 'copy', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1');
    try {
      ff = spawn(FFMPEG_BIN, ffArgs);
    } catch (e) {
      clearTimeout(watchdog); finish();
      spawnErr = e && e.message ? e.message : String(e);
      try { ctl.abort(); } catch {}
      return send502('spawn threw synchronously');
    }
    ff.stdout.on('data', chunk => {
      if (!sent) { sent = true; res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }); }
      if (!res.write(chunk)) { ff.stdout.pause(); res.once('drain', () => { try { ff.stdout.resume(); } catch {} }); }
    });
    ff.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-2048); });
    ff.stdin.on('error', () => {}); // ffmpeg 先死时 stdin 会 EPIPE：忽略，统一由 close 事件出诊断
    ff.on('error', err => {
      clearTimeout(watchdog); finish();
      spawnErr = err && err.message ? err.message : String(err);
      try { ctl.abort(); } catch {}
      if (!sent && !res.headersSent) send502('spawn error event');
      else { console.log('[ig-proxy] ffmpeg error after bytes sent: ' + spawnErr); try { res.destroy(); } catch {} }
    });
    ff.on('close', (code, signal) => {
      clearTimeout(watchdog); finish();
      exitInfo = 'exit=' + code + (signal ? ' signal=' + signal : '');
      if (!sent) send502(failWhy || (timedOut ? 'watchdog timeout (10min)' : 'ffmpeg exited before first byte'));
      else { try { res.end(); } catch {} }
    });
    (async () => {
      try {
        let cur = first;
        while (!cur.done) {
          if (cur.value && cur.value.length) { if (!ff.stdin.write(cur.value)) await once(ff.stdin, 'drain'); }
          cur = await vgen.next();
        }
        try { ff.stdin.end(); } catch {}
      } catch (e) {
        // 视频流中途出错：还没吐字节就杀掉 ffmpeg，让 close 事件带着 failWhy 出诊断
        // 502；已经在吐字节了只能断流收尾。ffmpeg 自己先死引发的 EPIPE / premature
        // close 不算取流失败，不写 failWhy——让 close 事件按退出码/信号报真实死因。
        const m = e && e.message ? e.message : String(e);
        if (!/EPIPE|ERR_STREAM_PREMATURE_CLOSE/.test(m)) failWhy = 'video stream error: ' + emsg(e);
        try { if (ff) ff.kill('SIGKILL'); } catch {}
      }
    })();
  })().catch(e => { try { fail('internal error: ' + emsg(e)); } catch {} });
}

// ===== YouTube 分离流合流代理：与 /api/bili-proxy 同款骨架（签名令牌、并发上限 3、
// 首字节门、10 分钟看门狗、客户端断开杀进程、诊断版 502），差别只有三处：
// ① 取流走 googlevideo：普通浏览器 UA，不需要 Cookie/Referer，fetch 自动跟随重定向；
// ② 每块（1MiB）整体缓冲后才下灌，单块带 30 秒超时（覆盖读完 body）+ 最多 2 次重试
//    ——实测 googlevideo 偶发中途停滞，整块缓冲让重试不会灌进半块坏数据；块大小取
//    1MiB 是实测出来的安全值：部分音轨的节点对大区间 Range 直接回 403（8MiB 必挂、
//    1MiB 稳定 206），视频轨大小区间都行、跟着用 1MiB 不吃亏（B站 CDN 不挑，仍用 8MiB）；
// ③ 某条流一块在重试后仍失败时，允许重新向 Innertube 铸一次新地址续传（每条流最多
//    1 次、两条合计最多 2 次）：googlevideo 地址与请求方 IP 绑定且约 6 小时过期，
//    长视频/慢网络中途换址是常态。换址后仍失败才按诊断 502 / 断流收尾。
let ytRemuxActive = 0;
function handleYtProxy(req, res, t) {
  const p = ytProxyVerify(t);
  if (!p) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('forbidden'); }
  // 诊断版 502 与 bili-proxy 同格式：remux failed [<diag>] 且 <600 字
  let errBuf = '', spawnErr = '', exitInfo = '', timedOut = false, responded = false;
  const send502 = why => {
    if (responded) return; responded = true;
    const parts = ['bin=' + (FFMPEG_BIN || 'none')];
    if (why) parts.push(why);
    if (spawnErr) parts.push('spawn: ' + spawnErr);
    if (exitInfo) parts.push(exitInfo);
    const tail = errBuf.replace(/\s+/g, ' ').trim().slice(-200);
    if (tail) parts.push('stderr: ' + tail);
    let body = 'remux failed [' + parts.join(' | ') + ']';
    if (body.length > 580) body = body.slice(0, 580);
    console.log('[yt-proxy] ' + body);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    try { res.end(body); } catch {}
  };
  if (!FFMPEG_BIN) return send502('no usable ffmpeg on this host');
  if (ytRemuxActive >= 3) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('busy, retry later'); }
  ytRemuxActive++;
  const os = require('os');
  const { Readable, Transform } = require('stream');
  const { pipeline } = require('stream/promises');
  const { once } = require('events');
  const fetchHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' };
  const emsg = e => {
    let m = e && e.message ? e.message : String(e);
    if (e && e.cause && e.cause.message) m += ' (' + e.cause.message + ')';
    return m.slice(0, 180);
  };
  let ff = null;
  let sent = false, done = false;
  let tmpAudio = '', failWhy = '';
  const ctl = new AbortController();
  const cleanupTmp = () => { if (tmpAudio) { const f = tmpAudio; tmpAudio = ''; fs.unlink(f, () => {}); } };
  const finish = () => { if (!done) { done = true; ytRemuxActive--; cleanupTmp(); } };
  const watchdog = setTimeout(() => { timedOut = true; try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} }, 600000);
  const fail = why => { clearTimeout(watchdog); finish(); send502(timedOut ? 'watchdog timeout (10min)' : why); };
  res.on('close', () => { if (!done) { try { ctl.abort(); } catch {} try { if (ff) ff.kill('SIGKILL'); } catch {} } });
  // 重新铸址：按令牌来源（src）走对应路径拿同一 itag 的新地址——innertube 令牌重拉
  // 播放器清单找同 itag，tikhub 令牌按 itag 重新向 TikHub 签名接口换址；计数在函数内统一管
  let remintV = 0, remintA = 0;
  async function remintUrl(kind) {
    if (kind === 'v' ? (remintV >= 1 || remintV + remintA >= 2) : (remintA >= 1 || remintV + remintA >= 2)) return '';
    const want = kind === 'v' ? p.vItag : p.aItag;
    let nu = '';
    if (p.src === 'tikhub') {
      nu = await ytTikHubSignUrl(p.videoId, want);
    } else {
      let fmts = null;
      try { fmts = await youtubeInnertubeStreams(p.videoId); } catch {}
      if (!fmts) return '';
      const f = fmts.find(x => x.itag === want && x.url);
      if (!f) return '';
      nu = f.url;
    }
    if (!nu) return '';
    if (kind === 'v') remintV++; else remintA++;
    console.log('[yt-proxy] remint ' + kind + ' src=' + (p.src || 'innertube') + ' itag=' + want + ' used v=' + remintV + ' a=' + remintA);
    return nu;
  }
  const CHUNK = 1 * 1024 * 1024;
  // 单块取流：整块缓冲，30 秒超时（含读完 body），失败最多重试 2 次（主控已中止时不重试）。
  // 返回 {buf,total} / {eof}（416 越尾）/ {whole,release}（起点回 200 不认 Range，整段直吐：
  // 此形态没有单块时限、看门狗兜底，但主控联动保留到读完为止）。
  async function fetchOneChunk(url, start) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const c2 = new AbortController();
      const timer = setTimeout(() => c2.abort(), 30000);
      const onMaster = () => c2.abort();
      if (ctl.signal.aborted) c2.abort(); else ctl.signal.addEventListener('abort', onMaster, { once: true });
      const detach = () => { clearTimeout(timer); ctl.signal.removeEventListener('abort', onMaster); };
      try {
        const r = await fetch(url, { headers: { ...fetchHeaders, 'Range': 'bytes=' + start + '-' + (start + CHUNK - 1) }, signal: c2.signal, redirect: 'follow' });
        if (r.status === 200 && start === 0 && r.body) {
          clearTimeout(timer);
          return { whole: r, release: () => ctl.signal.removeEventListener('abort', onMaster) };
        }
        if (r.status === 416 && start > 0) { try { if (r.body) await r.body.cancel(); } catch {} detach(); return { eof: true }; }
        if (r.status !== 206 || !r.body) throw new Error('fetch HTTP ' + r.status + ' @' + start);
        const m = (r.headers.get('content-range') || '').match(/bytes (\d+)-(\d+)\/(\d+)/);
        if (m && Number(m[1]) !== start) throw new Error('range mismatch @' + start);
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length) throw new Error('empty chunk @' + start);
        detach();
        return { buf, total: m ? Number(m[3]) : -1 };
      } catch (e) {
        detach();
        lastErr = e;
        if (ctl.signal.aborted) throw e;
      }
    }
    throw lastErr || new Error('chunk fetch failed @' + start);
  }
  // 分块取流生成器：逐块 206 校验 Content-Range 连续性；一块在重试后仍失败时先换址
  // 从同一偏移续传，换址后再失败才抛错，由调用方收敛成诊断 502。
  async function* ytChunks(kind, startUrl) {
    let url = startUrl, start = 0, total = -1;
    for (;;) {
      let got;
      try { got = await fetchOneChunk(url, start); }
      catch (e) {
        const nu = await remintUrl(kind);
        if (!nu) throw e;
        url = nu;
        got = await fetchOneChunk(url, start);
      }
      if (got.eof) return;
      if (got.whole) {
        try { yield* Readable.fromWeb(got.whole.body); } finally { got.release(); }
        return;
      }
      if (got.total >= 0) total = got.total;
      yield got.buf;
      start += got.buf.length;
      if (total >= 0 && start >= total) return;
      if (total < 0 && got.buf.length < CHUNK) return; // 无总量信息：短块即最后一块
    }
  }
  (async () => {
    // 第一步：音频完整下载到临时文件（与 bili-proxy 同款，上限 ~80MB）
    tmpAudio = path.join(os.tmpdir(), 'yt-audio-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.m4a');
    try {
      let n = 0;
      const counter = new Transform({ transform(chunk, enc, cb) { n += chunk.length; if (n > 80 * 1024 * 1024) cb(new Error('audio exceeds 80MB')); else cb(null, chunk); } });
      await pipeline(Readable.from(ytChunks('a', p.a)), counter, fs.createWriteStream(tmpAudio));
    } catch (e) {
      return fail('audio download failed: ' + emsg(e));
    }
    if (done) return; // 保险：下载期间已收尾就不再往下走
    // 第二步：视频先取到第一块确认上游活着再 spawn，之后逐块灌 stdin，每块等 drain
    const vgen = ytChunks('v', p.v);
    let first;
    try {
      first = await vgen.next();
      if (first.done) throw new Error('empty video stream');
    } catch (e) {
      return fail('video fetch failed: ' + emsg(e));
    }
    try {
      ff = spawn(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error',
        '-i', 'pipe:0', '-i', tmpAudio,
        '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy',
        '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1']);
    } catch (e) {
      clearTimeout(watchdog); finish();
      spawnErr = e && e.message ? e.message : String(e);
      try { ctl.abort(); } catch {}
      return send502('spawn threw synchronously');
    }
    ff.stdout.on('data', chunk => {
      if (!sent) { sent = true; res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }); }
      if (!res.write(chunk)) { ff.stdout.pause(); res.once('drain', () => { try { ff.stdout.resume(); } catch {} }); }
    });
    ff.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-2048); });
    ff.stdin.on('error', () => {}); // ffmpeg 先死时 stdin 会 EPIPE：忽略，统一由 close 事件出诊断
    ff.on('error', err => {
      clearTimeout(watchdog); finish();
      spawnErr = err && err.message ? err.message : String(err);
      try { ctl.abort(); } catch {}
      if (!sent && !res.headersSent) send502('spawn error event');
      else { console.log('[yt-proxy] ffmpeg error after bytes sent: ' + spawnErr); try { res.destroy(); } catch {} }
    });
    ff.on('close', (code, signal) => {
      clearTimeout(watchdog); finish();
      exitInfo = 'exit=' + code + (signal ? ' signal=' + signal : '');
      if (!sent) send502(failWhy || (timedOut ? 'watchdog timeout (10min)' : 'ffmpeg exited before first byte'));
      else { try { res.end(); } catch {} }
    });
    (async () => {
      try {
        let cur = first;
        while (!cur.done) {
          if (cur.value && cur.value.length) { if (!ff.stdin.write(cur.value)) await once(ff.stdin, 'drain'); }
          cur = await vgen.next();
        }
        try { ff.stdin.end(); } catch {}
      } catch (e) {
        // 视频流中途出错（含换址续传也救不回来）：还没吐字节就杀掉 ffmpeg，让 close
        // 事件带着 failWhy 出诊断 502；已经在吐字节了只能断流收尾。ffmpeg 自己先死
        // 引发的 EPIPE / premature close 不算取流失败，不写 failWhy。
        const m = e && e.message ? e.message : String(e);
        if (!/EPIPE|ERR_STREAM_PREMATURE_CLOSE/.test(m)) failWhy = 'video stream error: ' + emsg(e);
        try { if (ff) ff.kill('SIGKILL'); } catch {}
      }
    })();
  })().catch(e => { try { fail('internal error: ' + emsg(e)); } catch {} });
}


// ===== 灵动岛 push-to-start（Jn 2026-12-14）=====
const http2 = require('http2');
function apnsJWT() {
  const key = (process.env.APNS_KEY || '').replace(/\\n/g, '\n');
  const kid = process.env.APNS_KEY_ID || '', iss = process.env.APNS_TEAM_ID || '';
  if (!key || !kid || !iss) return null;
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'ES256', kid }), body = b64({ iss, iat: Math.floor(Date.now() / 1000) });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body),
    { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return head + '.' + body + '.' + sig;
}
function apnsStartActivity(token) {
  return new Promise(resolve => {
    const jwt = apnsJWT(); if (!jwt) return resolve({ ok: false, error: 'apns-not-configured' });
    const payload = JSON.stringify({ aps: {
      timestamp: Math.floor(Date.now() / 1000), event: 'start',
      'content-state': { percent: 0, detail: '准备中' },
      'attributes-type': 'DownloadActivityAttributes',
      attributes: { title: '🎬 YouTube 高清下载中' },
      alert: { title: '🎬 YouTube 高清下载中', body: '正在下载，完成后会通知你' } } });
    const client = http2.connect('https://api.push.apple.com');
    client.on('error', e => resolve({ ok: false, error: String(e.message || e) }));
    const req = client.request({ ':method': 'POST', ':path': '/3/device/' + token,
      authorization: 'bearer ' + jwt, 'apns-push-type': 'liveactivity',
      'apns-topic': 'com.yelan.lulive.push-type.liveactivity', 'apns-priority': '10' });
    let status = 0, resp = '';
    req.on('response', h => { status = h[':status']; });
    req.on('data', c => resp += c);
    req.on('end', () => { client.close(); resolve({ ok: status === 200, status, resp }); });
    req.on('error', e => { client.close(); resolve({ ok: false, error: String(e.message || e) }); });
    req.end(payload);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  // ytfix129: 指令接口从第一字节起就是 JSON,冷启动/异常也不回 HTML 让指令字典转换报错
  if (u.pathname === '/api/activate' || u.pathname === '/api/check' || u.pathname === '/api/parse' || u.pathname === '/api/comments') {
    try { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); } catch {}
  }
  try {
    if (req.method === 'GET' && (u.pathname === '/assets/lu-sleep.jpg' || u.pathname === '/assets/lu-happy.jpg')) {
      const abuf = ASSET_FILES[u.pathname.slice('/assets/'.length)];
      if (!abuf) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'Content-Length': abuf.length });
      return res.end(abuf);
    }
    if (req.method === 'GET' && u.pathname === '/admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(ADMIN_HTML); }
    if (req.method === 'GET' && (u.pathname === '/healthz' || (u.pathname === '/' && (u.searchParams.get('format') === 'json' || (String(req.headers.accept || '').indexOf('application/json') >= 0 && String(req.headers.accept || '').indexOf('text/html') < 0))))) return json(res, 200, { ok: true, build: 'ytfix147', lastRequestAt, lastRequestStage, platformHealth, lastTraces: traceRing.slice(-10), lastIgVariant, lastParseRewrite, lastDouyinCoverUpgrade, lastPreview, igProxyHitCount, igProxyOkCount, igProxyFailCount, lastIgProxyFail, lastIgProxyBytes, lastIgProxyCodec, lastIgUpstream, lastIgAudio, imgProxyFailCount, lastImgProxyFail, imgProxyHitCount, imgProxyOkCount, lastImgPng, lastImgServe, service: 'media-saver-card-server', saverApi: !!SAVER_KEY, tikhub: !!TIKHUB_KEY, store: USE_REDIS && redisReady ? 'redis' : 'file' });
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(homePageHtml(buyLangOf(req))); }
    if (req.method === 'GET' && u.pathname === '/platforms') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(platformsPageHtml(buyLangOf(req))); }
    if (req.method === 'GET' && u.pathname === '/update') {
      // ytfix54：只认 check/comments 下发的签名链接（30 分钟、绑卡+设备）；验不过一律通用过期页，
      // 不展示安装链接、不说明失败原因。验过才展示后台「版本更新弹窗」里填的新版 iCloud 链接。
      normalizeData();
      const cfg = data.appConfig || { latestVer: 0, updateNote: '', updateUrl: '' };
      const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const vt = verifyUpdateToken(u.searchParams.get('t'));
      let inner;
      if (!vt) {
        inner = '<div class="badge"><i></i>版本更新</div><div class="note">链接已过期，请重新打开指令获取更新。</div>';
      } else {
        const btn = cfg.updateUrl ? '<a class="btn blk" href="' + esc(cfg.updateUrl) + '">⬇️ 获取新版本</a>' : '<div class="note">系统繁忙，请稍后再试</div>';
        inner = '<div class="badge"><i></i>版本更新</div><h1 class="heroT">发现新版本：v' + (cfg.latestVer || vt.ver || 0) + '</h1><div class="note">更新教程：先删除旧版指令，再安装新版；名称保持「📥LU保存助手」不要改名。</div>' + btn;
      }
      const html = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>保存助手 · 版本更新</title><style>' + PAGE_STYLE + '</style></head><body><div class="wrap nw"><div class="card" style="margin-top:0"><img class="mascot" src="/assets/lu-sleep.jpg" alt="" onerror="this.remove()">' + inner + '</div></div></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(html);
    }

    // ===== 自建购买（v8.7）公开路由 =====
    if (req.method === 'GET' && u.pathname === '/buy') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(buyPageHtml(buyLangOf(req))); }
    if (req.method === 'GET' && u.pathname === '/claim') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(claimPageHtml(buyLangOf(req))); }
    if (req.method === 'GET' && u.pathname === '/guide') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(guidePageHtml(buyLangOf(req))); }
    // 跳转路由：指令里「去购买/联系卖家」只打开本站 /shop、/contact，真实地址在后台 linkCfg 里改
    if (req.method === 'GET' && u.pathname === '/shop') { normalizeData(); res.writeHead(302, { 'Location': data.linkCfg.shop, 'Cache-Control': 'no-store' }); return res.end(); }
    if (req.method === 'GET' && u.pathname === '/contact') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(contactPageHtml(buyLangOf(req), overseasOf(req))); }
    // B站 DASH 合流代理（签名令牌校验在 handleBiliProxy 内，无需卡密——令牌本身就是凭证）
    if (req.method === 'GET' && u.pathname === '/api/bili-proxy') return handleBiliProxy(req, res, u.searchParams.get('t'));
    // YouTube 分离流合流代理（同款：签名令牌即凭证，无需卡密）
    if (req.method === 'GET' && u.pathname === '/api/yt-proxy') return handleYtProxy(req, res, u.searchParams.get('t'));
    // Instagram DASH 分离流合流代理（同款：签名令牌即凭证，无需卡密）
    if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/api/ig-proxy/')) { const p = await igProxyResolveId(u.pathname.slice('/api/ig-proxy/'.length)); if (!p) { recordIgProxyFail('bad-id', 'len=' + u.pathname.length); res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('gone'); } return handleIgProxy(req, res, { ...p, _id: u.pathname.slice('/api/ig-proxy/'.length).toLowerCase().replace(/\.mp4$/, '') }); }
    if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname === '/api/ig-proxy') { const t = u.searchParams.get('t'); const p = igProxyVerify(t); if (!p) { console.log('[ig-proxy] verify failed len=' + String(t || '').length); recordIgProxyFail('verify', 'len=' + String(t || '').length); res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('forbidden'); } return handleIgProxy(req, res, p); }
    // IG 短链合流（ytfix19）：mint 时载荷已存，手机只带 16 位 id 来取，避开长 URL 发送被改坏
    if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname === '/api/ig-file') { const p = await igFileResolve(u.searchParams.get('id')); if (!p) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('gone'); } return handleIgProxy(req, res, p); }
    // 图片防盗链代理（ytfix34）：签名即凭证，无需卡密；签名/白名单不过一律 404
    if (req.method === 'GET' && u.pathname === '/api/img-proxy') return handleImgProxy(req, res, u.searchParams.get('u'), u.searchParams.get('s'));
    if (req.method === 'GET' && u.pathname.startsWith('/api/img-proxy/')) { const parts = u.pathname.slice('/api/img-proxy/'.length).split('.'); return handleImgProxy(req, res, parts[0], parts.slice(1).join('.')); }
    // ytfix138: 视频预览拼图生成端(短ID即凭证,目标视频地址存服务器)
    if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/api/preview-grid/')) return handlePreviewGrid(req, res, u.pathname.slice('/api/preview-grid/'.length));
    const buyM = u.pathname.match(/^\/buy\/([A-Za-z0-9-]+)$/);
    if (req.method === 'GET' && buyM) {
      normalizeData();
      const o = findOrder(decodeURIComponent(buyM[1]));
      if (!o) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(orderNotFoundHtml(buyLangOf(req))); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(orderPageHtml(o, buyLangOf(req)));
    }

    if (req.method === 'POST' && u.pathname === '/api/activity/token') {
      const b = await readBody(req);
      if (b.deviceId && b.token) { normalizeData(); data.pushTokens = data.pushTokens || {};
        data.pushTokens[String(b.deviceId)] = String(b.token); saveData(data); }
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && u.pathname === '/api/activity/start') {
      const b = await readBody(req); normalizeData();
      const token = data.pushTokens && data.pushTokens[String(b.deviceId || '')];
      if (!token) return json(res, 200, { ok: false, error: 'no-token' });
      const r = await apnsStartActivity(token);
      console.log('[activity-start]', JSON.stringify(r));
      return json(res, 200, r);
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/create') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!buyRateOk(ip)) return json(res, 429, { ok: false, error: BUY_STR[buyLangOf(req)].E1 });
      const b = await readBody(req);
      normalizeData();
      let orderNo = genOrderNo();
      while (findOrder(orderNo)) orderNo = genOrderNo();
      const rawTier = (b.tier === undefined || b.tier === null || b.tier === '') ? 'all' : String(b.tier);
      if (rawTier !== 'cn' && rawTier !== 'global' && rawTier !== 'all') return json(res, 400, { ok: false, error: BUY_STR[buyLangOf(req)].E2 });
      const amount = rawTier === 'cn' ? data.buyConfig.priceCn : rawTier === 'global' ? data.buyConfig.priceGlobal : data.buyConfig.priceAll;
      const order = { orderNo, amount, tier: rawTier, contact: String(b.contact || '').slice(0, 100), status: 'pending', payMethod: '', card: null, createdAt: new Date().toISOString(), paidAt: null, issuedAt: null };
      data.orders.push(order);
      saveData(data);
      pushNewOrder(order);
      return json(res, 200, { ok: true, orderNo: order.orderNo, amount: order.amount });
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/paid') {
      const b = await readBody(req);
      normalizeData();
      const o = findOrder(b.orderNo);
      if (!o) return json(res, 404, { ok: false, error: BUY_STR[buyLangOf(req)].E6 });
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
      if (!o) return json(res, 404, { ok: false, error: BUY_STR[buyLangOf(req)].E6 });
      const out = { ok: true, status: o.status, amount: o.amount, payMethod: o.payMethod || '' };
      // 卡密只在已发卡后才下发，之前任何人都拿不到
      if (o.status === 'issued' && o.card) out.card = o.card;
      return json(res, 200, out);
    }
    if (req.method === 'POST' && u.pathname === '/api/buy/lookup') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!lookupRateOk(ip)) return json(res, 429, { ok: false, error: BUY_STR[buyLangOf(req)].E4 });
      const b = await readBody(req);
      normalizeData();
      const contact = String(b.contact || '').trim();
      const o = findOrder(b.orderNo);
      // 订单号与下单时填的联系方式必须同时对上才给订单页地址；失败统一一句话，不透露是哪一项错（防枚举）
      // 只回状态和订单页地址，绝不回卡密——卡密仍只在订单页凭订单号查看
      if (o && String(o.contact || '').trim() === contact) return json(res, 200, { ok: true, url: '/buy/' + o.orderNo, status: o.status });
      return json(res, 200, { ok: false, error: BUY_STR[buyLangOf(req)].L10 });
    }

    // ===== 小红书订单取卡（核对后发卡）：小红书订单号无法自动核验，绝不即时发卡——
    // 买家提交只生成一条待核对申请；卡密在卖家后台点「发卡」的那一刻才当场生成，系统里没有预生成卡池。
    if (req.method === 'POST' && u.pathname === '/api/claim/submit') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!claimRateOk(ip)) return json(res, 429, { ok: false, error: '提交太频繁了，请稍后再试' });
      const b = await readBody(req);
      normalizeData();
      const orderNo = String(b.orderNo || '').trim();
      const contact = String(b.contact || '').trim().slice(0, 100);
      if (!/^[A-Za-z0-9-]{8,32}$/.test(orderNo)) return json(res, 400, { ok: false, error: '订单号格式不对，请到小红书的订单详情里复制完整订单号' });
      const rawTier = (b.tier === undefined || b.tier === null || b.tier === '') ? 'all' : String(b.tier);
      if (rawTier !== 'cn' && rawTier !== 'global' && rawTier !== 'all') return json(res, 400, { ok: false, error: '版本选择不对' });
      if (!contact) return json(res, 400, { ok: false, error: '请填写联系方式，系统核对后靠它确认是你本人取卡' });
      // 去重：一单一卡，同一订单号重复提交（哪怕填错重填）只返回原申请，绝不生成第二条、更不会发第二张卡
      const existing = findClaim(orderNo);
      if (existing) return json(res, 200, { ok: true, status: existing.status, dup: true });
      const claim = { id: crypto.randomBytes(8).toString('hex'), orderNo, tier: rawTier, contact, status: 'pending', card: null, ip, createdAt: new Date().toISOString(), decidedAt: null };
      data.claims.push(claim);
      if (data.claims.length > 500) data.claims = data.claims.slice(-500);
      saveData(data);
      pushNewClaim(claim);
      return json(res, 200, { ok: true, status: 'pending' });
    }
    if (req.method === 'POST' && u.pathname === '/api/claim/status') {
      const ip = (req.socket && req.socket.remoteAddress) || '';
      if (!lookupRateOk(ip)) return json(res, 429, { ok: false, error: '查询太频繁了，请稍后再试' });
      const b = await readBody(req);
      normalizeData();
      const contact = String(b.contact || '').trim();
      const c = findClaim(b.orderNo);
      // 订单号与申请时填的联系方式必须同时对上才给结果；对不上统一一句话，不透露是哪一项错（防枚举）
      if (!c || !contact || String(c.contact || '').trim() !== contact) return json(res, 200, { ok: false, error: '订单号或联系方式不对，或申请不存在' });
      // 卡密只在卖家已发卡后才下发；未核对通过的订单号在任何接口都拿不到卡
      if (c.status === 'issued' && c.card) return json(res, 200, { ok: true, status: 'issued', card: c.card, tier: normTier(c.tier), shortcutUrl: data.buyConfig.shortcutUrl || '' });
      if (c.status === 'rejected') return json(res, 200, { ok: true, status: 'rejected' });
      return json(res, 200, { ok: true, status: 'pending' });
    }

    if (req.method === 'POST' && u.pathname === '/api/activate') {
      touchRequest('activate');
      const b = await readBody(req); const card = findCard(b.card);
      const cIp = clientIpOf(req), cModel = typeof b.model === 'string' ? b.model : '', cOs = typeof b.os === 'string' ? b.os : '';
      if (!card) { traceRecord({ platform: 'shortcut', stage: 'activate', ok: false, detail: 'card-not-found' }); return json(res, 404, { ok: false, error: '卡密不存在，请检查后重试' }); }
      if (card.status === 'revoked') { traceRecord({ platform: 'shortcut', stage: 'activate', ok: false, detail: 'revoked' }); return json(res, 403, { ok: false, error: '该卡密已被作废，请联系卖家' }); }
      // ytfix52：一卡一设备——设备号由 App 提供（稳定不变），服务器不再生成/轮换设备码
      const reqDeviceId = String(b.deviceId || '').trim().slice(0, 128);
      if (!reqDeviceId) { traceRecord({ platform: 'shortcut', stage: 'activate', ok: false, detail: 'no-device' }); return json(res, 400, { ok: false, error: '设备信息不完整，请重新打开指令再试' }); }
      const firstActivation = !card.activatedAt;
      if (!card.activatedAt) {
        card.activatedAt = new Date().toISOString();
        card.expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
        card.deviceId = reqDeviceId;
        card.prevDeviceId = null; card.deviceRotatedAt = Date.now(); card.shareSuspect = false; card.lastCurrentIp = null;
      } else if (!card.deviceId) {
        // 客服在后台解绑后重新绑定新设备：只换绑定设备，激活时间/到期日保持不变
        card.deviceId = reqDeviceId;
        card.prevDeviceId = null; card.deviceRotatedAt = Date.now(); card.shareSuspect = false; card.lastCurrentIp = null;
      } else if (card.deviceId !== reqDeviceId && card.prevDeviceId !== reqDeviceId) {
        traceRecord({ platform: 'shortcut', stage: 'activate', ok: false, detail: 'bound-other' });
        return json(res, 403, { ok: false, error: '这张卡已绑定其他设备，换设备请联系客服' });
      }
      touchCardMeta(card, { ip: cIp, model: cModel, os: cOs });
      const v = validateCard(b, cIp); if (v.error) { traceRecord({ platform: 'shortcut', stage: 'activate', ok: false, detail: 'validate-fail' }); return json(res, v.code, { ok: false, error: v.error, expiresAt: v.expiresAt, daysLeft: v.daysLeft }); }
      saveData(data);
      recordUsage({ kind: 'activate', card: card.key, deviceId: card.deviceId, ok: true, ip: cIp, model: cModel, os: cOs });
      traceRecord({ platform: 'shortcut', stage: 'activate', ok: true, detail: 'first=' + (firstActivation ? 1 : 0) });
      return json(res, 200, { ok: true, deviceId: card.deviceId, activatedAt: card.activatedAt, expiresAt: card.expiresAt, daysLeft: daysLeftOf(card), firstActivation: firstActivation ? 1 : 0, message: `激活成功，年卡剩余 ${daysLeftOf(card)} 天` });
    }
    if (req.method === 'POST' && u.pathname === '/api/check') {
      touchRequest('check');
      const b = await readBody(req);
      const cIp = clientIpOf(req), cModel = typeof b.model === 'string' ? b.model : '', cOs = typeof b.os === 'string' ? b.os : '';
      const v = validateCard(b, cIp);
      if (v.error) { traceRecord({ platform: 'shortcut', stage: 'check', ok: false, detail: 'validate-fail' }); return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null, expiresAt: v.expiresAt ?? null }); }
      if (!v.card.activatedAt) { traceRecord({ platform: 'shortcut', stage: 'check', ok: false, detail: 'not-activated' }); return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' }); }
      const out = { ok: true, ui: LU_UI, expiresAt: v.card.expiresAt, daysLeft: daysLeftOf(v.card), latestVer: (data.appConfig && data.appConfig.latestVer) || 0, updateNote: '', updateUrl: mintUpdateUrl(req, v.card, b.deviceId), tier: normTier(v.card.tier), tierLabel: tierLabel(v.card.tier) };
      // ytfix52：设备码轮换退役——设备号由 App 稳定持有，服务器不再换码。
      // 仅保留旧授权文件时代的宽限码自愈：出示上一代设备码时回 newDeviceId=当前绑定码，存量买家平滑迁移。
      if (v.healDeviceId) out.newDeviceId = v.healDeviceId;
      // ytfix54：updateUrl 已是签名更新链接（见 mintUpdateUrl），更新口令退役，不再下发 updateCode。
      touchCardMeta(v.card, { ip: cIp, model: cModel, os: cOs });
      recordUsage({ kind: 'check', card: v.card.key, deviceId: b.deviceId || v.card.deviceId, ok: true, ip: cIp, model: cModel, os: cOs });
      traceRecord({ platform: 'shortcut', stage: 'check', ok: true });
      return json(res, 200, out);
    }
    if (req.method === 'POST' && u.pathname === '/api/parse') {
      touchRequest('parse');
      const parseT0 = Date.now();
      const b = await readBody(req);
      const cIp = clientIpOf(req), cModel = typeof b.model === 'string' ? b.model : '', cOs = typeof b.os === 'string' ? b.os : '';
      const v = validateCard(b, cIp);
      const purl0 = String(b.url || '');
      const pPlat = purl0 ? platformOf(purl0).id : '';
      const pCard = v.card ? v.card.key : String(b.card || '');
      const pDev = b.deviceId || (v.card && v.card.deviceId) || '';
      if (v.card) touchCardMeta(v.card, { ip: cIp, model: cModel, os: cOs });
      if (v.error) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: v.error }); traceRecord({ platform: pPlat || 'shortcut', stage: 'parse-gate', ok: false, detail: 'validate-fail' }); return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null });  }
      if (!v.card.activatedAt) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '卡密尚未激活，请先激活' }); traceRecord({ platform: pPlat || 'shortcut', stage: 'parse-gate', ok: false, detail: 'not-activated' }); return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });  }
      if (!appGateOk(b)) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: 'appGate 验签未过' }); traceRecord({ platform: pPlat || 'shortcut', stage: 'parse-gate', ok: false, detail: 'app-gate' }); return json(res, 403, { ok: false, error: '请先安装 LU Moment 后再使用' });  }
      // 档位拦截：小红书拒绝优先（与 parseMedia 内一致）；再按卡档位判平台归属，越界直接拒绝，不调用任何解析通道（不花钱）
      const purl = purl0;
      if (/xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com/i.test(purl)) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: 'xiaohongshu', ok: false, ms: Date.now() - parseT0, error: '暂不支持小红书链接' }); traceRecord({ platform: pPlat || 'shortcut', stage: 'parse-gate', ok: false, detail: 'xhs-reject' }); return json(res, 422, { ok: false, error: '暂不支持小红书链接' });  }
      const ctier = normTier(v.card.tier), cchan = channelOfUrl(purl);
      if (ctier === 'cn' && cchan === 'global') { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); traceRecord({ platform: pPlat, stage: 'parse-gate', ok: false, detail: 'tier-cn' }); return json(res, 403, { ok: false, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      if (ctier === 'global' && cchan === 'cn') { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); traceRecord({ platform: pPlat, stage: 'parse-gate', ok: false, detail: 'tier-global' }); return json(res, 403, { ok: false, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      // 成本封顶（ytfix32）：每日请求上限（门禁后计数）；超限回风控口径，绝不提我方上限
      const capDaily = await capDailyCheck(v.card);
      if (!capDaily.ok) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: CAP_DAILY_MSG }); ledgerEmit({ kind: 'parse', capOnly: 'daily', url: purl, card: pCard, platform: pPlat, tier: ctier, ok: false, ms: Date.now() - parseT0, calls: [] }); traceRecord({ platform: pPlat, stage: 'parse-gate', ok: false, detail: 'cap-daily' }); return json(res, 429, { ok: false, error: CAP_DAILY_MSG }); }
      const cap = await capBegin(v.card);
      const ledCtx = { calls: [], cacheHit: false, cap };
      try {
        const r = await ledgerAls.run(ledCtx, () => parseMediaCached(String(b.url || ''), String(b.farmat || ''), pPlat));
        await capCommit(cap);
        v.card.useCount++; v.card.lastUsedAt = new Date().toISOString(); saveData(data);
        recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: true, ms: Date.now() - parseT0 });
        ledgerEmit({ url: String(b.url || ''), card: pCard, platform: pPlat, tier: ctier, ok: true, ms: Date.now() - parseT0, calls: ledCtx.calls, cacheHit: ledCtx.cacheHit, capBudgetBlocked: cap.blockedPaid });
        traceRecord({ platform: pPlat, stage: 'parse', ok: true, ...mediaTraceSummary(r.media), detail: 'cacheHit=' + (ledCtx.cacheHit ? 1 : 0) + ' farmat=' + String(b.farmat || '') + ' media=' + (r.media || []).length + ' preview=' + (r.media || []).filter(m => m && m.role === 'preview').length + ' text=' + ((r.text && r.text.platformCn) || '') + '/' + (((r.text && r.text.title) || '').length) }); // ytfix147
        // ytfix145: 下发层补齐 text——旧缓存/某口味 caption 没抓到时 text 为 null 或
        // title/platformCn 为空,指令文件名就成 LU-未命名帖子。平台名按链接补,
        // 标题回退正文首行/作者;克隆后改,不污染缓存对象。
        const rText = r.text ? { ...r.text } : { title: '', body: '', author: '', url: purl, platform: pPlat, platformCn: '' };
        if (!rText.platformCn) rText.platformCn = (PLATFORMS.find(x => x.id === pPlat) || {}).name || '';
        if (!rText.platform) rText.platform = pPlat;
        if (!rText.title) rText.title = String(rText.body || '').split(/\r?\n/)[0].trim() || rText.author || (rText.platformCn ? rText.platformCn + '帖子' : '帖子'); // ytfix147 标题永不空
        const resp = { ok: true, ui: LU_UI, fileName: luFileName(rText, pPlat), memoText: luMemoText(rText, purl), copyText: luCopyText(rText), media: r.media, platform: pPlat, daysLeft: daysLeftOf(v.card), expiresAt: v.card.expiresAt, text: rText };
        return json(res, 200, resp);
      } catch (e) {
        // 解析失败自动记录（断链侦测）：能走到这里的都是真正尝试过解析的失败（通道报错/业务错误/没返回可用媒体/质检全灭）。
        // 档位拦截、小红书拒绝、未激活/绑定/到期、无链接的坏请求都在前面 return 了，不会记进来。记录本身绝不影响响应。
        let loggedPf = false;
        try {
          const fu = String(b.url || '').trim();
          if (/^https?:\/\//i.test(fu)) {
            normalizeData();
            data.parseFailures.push({ at: new Date().toISOString(), platform: platformOf(fu).id, url: fu.slice(0, 500), error: (e && e.capBlocked) ? '月付费预算已用完（封顶拦截）' : String(e.message || e).slice(0, 200), card: String(v.card.key || '').slice(-4) });
            if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
            saveData(data);
            loggedPf = true;
          }
        } catch {}
        await capCommit(cap);
        recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: String(e.message || e), logged: loggedPf });
        ledgerEmit({ url: String(b.url || ''), card: pCard, platform: pPlat, tier: ctier, ok: false, ms: Date.now() - parseT0, calls: ledCtx.calls, cacheHit: false, capBudgetBlocked: cap.blockedPaid });
        // 买家只看净化后的文案（Jn 定 2026-12-09：对内细节——通道名、上游原始报错——绝不外露）；完整原文已在上面记进 parseFailures/usage 供后台诊断。
        const rawErr = String(e.message || e);
        const buyerErr = (e && e.buyer) ? String(e.buyer)
          : /暂不支持小红书/.test(rawErr) ? '暂不支持小红书链接'
          : /微博视频 oid/.test(rawErr) ? WEIBO_OID_BUYER
          : /链接格式不对/.test(rawErr) ? '链接格式不对，请粘贴完整的分享链接'
          : '这个链接暂时没解析成功，可能是平台拦截或系统繁忙，请稍后重试，或换一条分享链接';
        traceRecord({ platform: pPlat, stage: 'parse', ok: false, detail: rawErr });
        return json(res, 422, { ok: false, error: buyerErr });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/comments') {
      // 热门评论（ytfix31）：门禁与 /api/parse 完全同序——验卡/激活 → 小红书拒绝 → 档位拦截 → 才调通道。
      // 响应带 latestVer/updateNote/updateUrl/tier 等更新门字段，与 /api/check 口径一致；
      // 买家只看净化文案，上游原始报错只进后台失败记录与账本。
      const commentsT0 = Date.now();
      const b = await readBody(req);
      const cIp = clientIpOf(req), cModel = typeof b.model === 'string' ? b.model : '', cOs = typeof b.os === 'string' ? b.os : '';
      const v = validateCard(b, cIp);
      const rawUrl = String(b.url || '');
      const inputUrl = commentUrlOf(rawUrl);
      const pPlat = inputUrl ? platformOf(inputUrl).id : '';
      const pCard = v.card ? v.card.key : String(b.card || '');
      const pDev = b.deviceId || (v.card && v.card.deviceId) || '';
      if (v.card) touchCardMeta(v.card, { ip: cIp, model: cModel, os: cOs });
      if (v.error) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: v.error }); return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null }); }
      if (!v.card.activatedAt) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: '卡密尚未激活，请先激活' }); return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' }); }
      if (!appGateOk(b)) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: 'appGate 验签未过' }); return json(res, 403, { ok: false, error: '请先安装 LU Moment 后再使用' }); }
      if (/xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com/i.test(rawUrl)) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: 'xiaohongshu', ok: false, ms: Date.now() - commentsT0, error: '暂不支持小红书链接' }); return json(res, 422, { ok: false, error: '暂不支持小红书链接' }); }
      if (!inputUrl) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: '链接格式不对' }); return json(res, 422, { ok: false, error: '链接格式不对，请粘贴完整的分享链接' }); }
      const ctier = normTier(v.card.tier);
      const CN_COMMENT_PLATFORMS = new Set(['douyin', 'kuaishou', 'bilibili', 'weibo', 'xigua', 'toutiao', 'pipixia', 'zhihu', 'wechatmp']);
      const cchan = CN_COMMENT_PLATFORMS.has(pPlat) ? 'cn' : (pPlat && pPlat !== 'other' ? 'global' : channelOfUrl(inputUrl));
      if (ctier === 'cn' && cchan === 'global') { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); return json(res, 403, { ok: false, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      if (ctier === 'global' && cchan === 'cn') { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); return json(res, 403, { ok: false, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      const capDaily = await capDailyCheck(v.card);
      if (!capDaily.ok) { recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: CAP_DAILY_MSG }); ledgerEmit({ kind: 'comments', capOnly: 'daily', url: inputUrl, card: pCard, platform: pPlat, tier: ctier, ok: false, ms: Date.now() - commentsT0, calls: [] }); return json(res, 429, { ok: false, error: CAP_DAILY_MSG }); }
      const cap = await capBegin(v.card);
      const ledCtx = { calls: [], cacheHit: false, cap };
      try {
        const r = await ledgerAls.run(ledCtx, () => fetchHotComments(pPlat, inputUrl));
        await capCommit(cap);
        v.card.lastUsedAt = new Date().toISOString(); saveData(data);
        recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: true, ms: Date.now() - commentsT0 });
        ledgerEmit({ kind: 'comments', url: inputUrl, card: pCard, platform: pPlat, tier: ctier, ok: true, ms: Date.now() - commentsT0, calls: ledCtx.calls, cacheHit: ledCtx.cacheHit, capBudgetBlocked: cap.blockedPaid });
        const resp = {
          ok: true,
          ui: LU_UI,
          memoText: luCommentsMemo(r),
          platform: r.platform,
          post: r.post,
          comments: r.comments,
          commentImagesText: r.commentImagesText || 'none',
          daysLeft: daysLeftOf(v.card),
          expiresAt: v.card.expiresAt,
          latestVer: (data.appConfig && data.appConfig.latestVer) || 0,
          updateNote: '',
          updateUrl: mintUpdateUrl(req, v.card, b.deviceId),
          tier: ctier,
          tierLabel: tierLabel(v.card.tier),
        };
        if (!r.comments.length) resp.message = '这条帖子暂时没有可保存的热门评论';
        return json(res, 200, resp);
      } catch (e) {
        const rawErr = String((e && e.message) || e);
        const buyerErr = (e && e.buyer) ? String(e.buyer)
          : /暂不支持小红书/.test(rawErr) ? '暂不支持小红书链接'
          : /链接格式不对/.test(rawErr) ? '链接格式不对，请粘贴完整的分享链接'
          : '这个平台的评论暂时没存成功，可能是平台拦截或系统繁忙，请稍后重试，或换一条分享链接';
        let loggedPf = false;
        // 不支持平台/链接格式类是产品范围问题，不进失败流；真正的通道失败才记，供后台诊断
        if (!/unsupported comments platform|链接格式不对|没找到帖子ID/.test(rawErr)) {
          try {
            normalizeData();
            data.parseFailures.push({ at: new Date().toISOString(), platform: pPlat, url: inputUrl.slice(0, 500), error: ((e && e.capBlocked) ? '热门评论: 月付费预算已用完（封顶拦截）' : ('热门评论: ' + rawErr)).slice(0, 200), card: String(v.card.key || '').slice(-4), source: 'comments' });
            if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
            saveData(data);
            loggedPf = true;
          } catch {}
        }
        await capCommit(cap);
        recordUsage({ kind: 'comments', card: pCard, deviceId: pDev, ip: cIp, model: cModel, os: cOs, platform: pPlat, ok: false, ms: Date.now() - commentsT0, error: rawErr, logged: loggedPf });
        ledgerEmit({ kind: 'comments', url: inputUrl, card: pCard, platform: pPlat, tier: ctier, ok: false, ms: Date.now() - commentsT0, calls: ledCtx.calls, cacheHit: false, capBudgetBlocked: cap.blockedPaid });
        return json(res, 422, { ok: false, error: buyerErr });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/feedback') {
      // 买家在快捷指令里反馈存不下来的链接；需有效卡，防灌水。卖家在后台「买家问题反馈」里看
      const b = await readBody(req); const v = validateCard(b, clientIpOf(req));
      if (v.error) return json(res, v.code, { ok: false, error: v.error });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      normalizeData();
      data.feedback.push({ at: new Date().toISOString(), card: v.card.key, url: String(b.url || '').slice(0, 500), note: String(b.note || '').slice(0, 200) });
      if (data.feedback.length > 200) data.feedback = data.feedback.slice(-200);
      // 指令端失败上报（新版指令在保存失败时带 step/error 上报）：同步进失败流，后台「使用统计」的失败列表
      // 会带上是哪位买家、哪台设备、哪一步、什么原因，并自动给出可复制的回复话术。老版只有 {url,note} 的反馈不重复进失败流。
      if (b.error || b.step) {
        const fu = String(b.url || '').slice(0, 500);
        data.parseFailures.push({ at: new Date().toISOString(), platform: String(b.platform || '').slice(0, 40) || (fu ? platformOf(fu).id : ''), url: fu, error: String(b.error || b.note || '买家上报失败').slice(0, 200), card: String(v.card.key || '').slice(-4), cardFull: v.card.key, source: 'client', step: String(b.step || '').slice(0, 50), deviceId: String(b.deviceId || v.card.deviceId || '').slice(0, 100) });
        if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
      }
      saveData(data);
      return json(res, 200, { ok: true, message: '已收到反馈，卖家会尽快处理' });
    }
    if (req.method === 'POST' && u.pathname === '/api/diag-renditions') {
      // TEMP 诊断路由（720p 平台档位普查）：买页标 720p 的 8 个平台，查通道原始载荷里有没有
      // 被提取器漏掉的更高档。门禁与既往临时诊断一致：有效已激活卡 + 口令 dbg-1216，
      // 任一不过一律 404 无细节；不记卡号。普查完即删。
      // 实现：按 parseMediaCore 的同序调用各平台的真实解析函数（结果丢弃），通道助手在返回前
      // 把第一条成功载荷记进 diagCap（见 diagCapture），本路由只做 fetch + 扫描，不跑提取器。
      const b = await readBody(req); const v = validateCard(b, clientIpOf(req));
      if (v.error || !v.card.activatedAt || b.k !== 'dbg-1216') return json(res, 404, { ok: false });
      let url = String(b.url || '');
      const um = url.match(/https?:\/\/[^\s]+/);
      if (um) url = um[0].replace(/[。，！？、；：""''（）【】《》.,!?;:'")\]]+$/, '');
      if (!/^https?:\/\//i.test(url)) return json(res, 200, { ok: false, error: '链接格式不对' });
      const plat = platformOf(url).id;
      const SAVER_GROUP = ['tiktok', 'facebook', 'pinterest', 'snapchat'];
      const TIKHUB_GROUP = ['kuaishou', 'weibo', 'pipixia', 'wechatmp'];
      if (!SAVER_GROUP.includes(plat) && !TIKHUB_GROUP.includes(plat)) return json(res, 200, { ok: false, error: '该平台不在本次诊断范围内' });
      diagCap = { channel: '', data: null };
      let cap = null;
      try {
        if (SAVER_GROUP.includes(plat)) {
          // 海外四平台正常顺序：Saver 优先；TikTok 还有 TikHub 三巨头兜底（其余三家无此通道）
          try { await parseViaSaver(url, '1080'); } catch {}
          if (!diagCap.channel && plat === 'tiktok') { try { await parseViaTikHubBig3(url, '1080'); } catch {} }
        } else {
          try { await parseViaTikHub(url); } catch {}
        }
      } finally { cap = diagCap; diagCap = null; }
      if (!cap || !cap.channel) return json(res, 200, { ok: false, error: '上游通道没有返回载荷（链接失效或通道故障）' });
      const candidates = scanRenditions({ data: cap.data });
      return json(res, 200, { ok: true, platform: plat, channel: cap.channel, count: candidates.length, candidates });
    }
    if (req.method === 'POST' && u.pathname === '/api/diag-weibo-oid') {
      // TEMP 诊断路由（ytfix38）：微博 tv/show oid 四条路线逐条原始结果摘要——线上链路
      // 0.5-0.7s 快速失败且引导文案没透出，桩测形状与真实上游对不上，只能拿真载荷定性。
      // 门禁同 diag-renditions：有效已激活卡 + 口令 dbg-1216，任一不过一律 404 无细节。
      // 只回状态码/错误摘要/顶层键名/媒体计数，绝不回密钥、请求头或完整载荷。定性完即删。
      const b = await readBody(req); const v = validateCard(b, clientIpOf(req));
      if (v.error || !v.card.activatedAt || b.k !== 'dbg-1216') return json(res, 404, { ok: false });
      let oid = String(b.oid || '').trim();
      if (/^\d{10,}$/.test(oid)) oid = '1034:' + oid;
      if (!/^\d+:[0-9A-Za-z_-]+$/.test(oid)) return json(res, 200, { ok: false, error: 'oid 形态不对，应为 1034:<数字>' });
      const suffix = oid.split(':').pop();
      const keysOf = o => (o && typeof o === 'object' && !Array.isArray(o)) ? Object.keys(o).slice(0, 30) : (Array.isArray(o) ? ['<array:' + o.length + '>'] : []);
      const mediaCount = d => { try { const o = []; extractWeibo(d, o); if (!o.length) collectMedia(d, o); return o.length; } catch { return -1; } };
      const diagTikhub = async (name, path) => {
        const t0 = Date.now();
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(TIKHUB_BASE + path, { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json' }, signal: ctl.signal });
          const d = await r.json().catch(() => null);
          return { route: name, ms: Date.now() - t0, http: r.status, code: d && d.code !== undefined ? d.code : null,
            message: d && d.message ? String(d.message).slice(0, 200) : '',
            topKeys: keysOf(d), dataKeys: keysOf(d && d.data), dataType: d && d.data === null ? 'null' : typeof (d && d.data),
            media: d && d.data ? mediaCount(d.data) : 0 };
        } catch (e) { return { route: name, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 200) }; }
        finally { clearTimeout(to); }
      };
      const diagTv = async () => {
        const t0 = Date.now();
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch('https://weibo.com/tv/api/component?page=' + encodeURIComponent('/tv/show/' + oid), {
            method: 'POST', signal: ctl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Referer': 'https://weibo.com/tv/show/' + oid, 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json, text/plain, */*' },
            body: 'data=' + encodeURIComponent(JSON.stringify({ Component_Play_Playinfo: { oid } })),
          });
          const ct = String(r.headers.get('content-type') || '').slice(0, 80);
          const d = await r.json().catch(() => null);
          const info = d && d.data && (d.data.Component_Play_Playinfo || d.data.component_play_playinfo);
          return { route: 'tv-component', ms: Date.now() - t0, http: r.status, contentType: ct,
            topKeys: keysOf(d), dataKeys: keysOf(d && d.data), hasPlayinfo: !!info, playinfoKeys: keysOf(info),
            media: info ? mediaCount(info) : 0 };
        } catch (e) { return { route: 'tv-component', ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 200) }; }
        finally { clearTimeout(to); }
      };
      const routes = [];
      routes.push(await diagTikhub('web_v2-oid', '/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(oid)));
      if (/^\d{10,}$/.test(suffix)) routes.push(await diagTikhub('app-suffix', '/api/v1/weibo/app/fetch_status_detail?status_id=' + encodeURIComponent(suffix)));
      if (/^\d{10,}$/.test(suffix)) routes.push(await diagTikhub('web_v2-suffix', '/api/v1/weibo/web_v2/fetch_post_detail?id=' + encodeURIComponent(suffix)));
      routes.push(await diagTv());
      return json(res, 200, { ok: true, oid, oidOfUrl: b.url ? weiboVideoOidOf(String(b.url)) : null, tikhubKeySet: !!TIKHUB_KEY, routes });
    }
    if (req.method === 'POST' && u.pathname === '/api/diag-lemon8') {
      // TEMP 诊断路由（ytfix43）：Lemon8 视频帖只回分享卡图——ytfix40 的全载荷扫描仍漏，
      // 且 key 树只打进 Render 日志、无日志访问权。本路由把 fetch_post_detail 原始载荷的
      // 键树 + 候选视频字段直接回给诊断方，定位视频到底在哪个字段（或载荷里根本没有）。
      // 门禁同 diag-renditions：有效已激活卡 + 口令 dbg-1216，任一不过一律 404 无细节。
      // 只回键名/路径/截断的候选值，绝不回密钥或请求头。定性完即删。
      const b = await readBody(req); const v = validateCard(b, clientIpOf(req));
      if (v.error || !v.card.activatedAt || b.k !== 'dbg-1216') return json(res, 404, { ok: false });
      let url = String(b.url || '');
      const um = url.match(/https?:\/\/[^\s]+/);
      if (um) url = um[0].replace(/[。，！？、；：""''（）【】《》.,!?;:'")\]]+$/, '');
      const idOf = s => { const m = String(s || '').match(/(\d{15,})/); return m ? m[1] : null; };
      let itemId = idOf(b.item_id) || idOf(url);
      let idSource = itemId ? 'url' : '';
      const cap = await capBegin(v.card);
      const ledCtx = { calls: [], cacheHit: false, cap };
      try {
        const out = await ledgerAls.run(ledCtx, async () => {
          if (!itemId && /^https?:\/\//i.test(url)) {
            try { const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } }); itemId = idOf(r.url); if (itemId) idSource = 'redirect'; } catch {}
          }
          let idPayloadKeys = null;
          if (!itemId && /^https?:\/\//i.test(url)) {
            const idData = await tikhub('/api/v1/lemon8/app/get_item_id?share_text=' + encodeURIComponent(url));
            idPayloadKeys = (idData && typeof idData === 'object') ? Object.keys(idData).slice(0, 30) : typeof idData;
            const idv = typeof idData === 'string' ? idData : (idData && (idData.item_id || idData.id || deepFind(idData, 'item_id')));
            if (idv) { itemId = String(idv); idSource = 'get_item_id'; }
          }
          if (!itemId) return { ok: false, error: '没找到作品ID（url/item_id 都没给或提不出）', idPayloadKeys };
          const data = await tikhub('/api/v1/lemon8/app/fetch_post_detail?item_id=' + encodeURIComponent(itemId));
          // 键树：深度 7，数组记长度并展开首元素，字符串只记类型/长度（值在候选区单独回）
          let nodes = 0;
          const tree = (n, d) => {
            if (++nodes > 4000) return '<truncated>';
            if (n === null) return 'null';
            if (Array.isArray(n)) return (n.length && d < 7) ? { ['[' + n.length + ']']: tree(n[0], d + 1) } : '[' + n.length + ']';
            if (typeof n === 'object') {
              if (d >= 7) return '{…}';
              const o = {};
              for (const k of Object.keys(n).slice(0, 60)) o[k] = tree(n[k], d + 1);
              return o;
            }
            return typeof n === 'string' ? 'str(' + n.length + ')' : typeof n;
          };
          // 候选字段：键名像视频/媒体的、值是 mp4/mov/m3u8 的、以及类型标量（post_type 等）
          const cands = [], urlHosts = {};
          const walk = (n, path, d) => {
            if (!n || d > 9 || cands.length > 200) return;
            if (typeof n === 'string') {
              if (/^https?:\/\//i.test(n)) {
                let host = '', ext = '';
                try { const x = new URL(n); host = x.hostname; ext = (x.pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || ''; } catch {}
                const g = host + ' .' + ext;
                if (!urlHosts[g]) urlHosts[g] = { count: 0, sample: n.slice(0, 220), samplePath: path };
                urlHosts[g].count++;
                if (/\.(mp4|mov|m3u8)(\?|&|$)/i.test(n)) cands.push({ path, kind: 'video-url', value: n.slice(0, 300) });
              }
              return;
            }
            if (Array.isArray(n)) { n.slice(0, 30).forEach((x, i) => walk(x, path + '[' + i + ']', d + 1)); return; }
            if (typeof n !== 'object') return;
            for (const [k, val] of Object.entries(n)) {
              const p = path ? path + '.' + k : k;
              if (/video|play_addr|download|mime|bit_rate|media_type|post_type|note_type|content_type|duration/i.test(k)
                  && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) {
                cands.push({ path: p, kind: 'field', value: String(val).slice(0, 300) });
              }
              walk(val, p, d + 1);
            }
          };
          walk(data, '', 0);
          // ytfix45: video/share 两档完整直链单独回（候选区截断链无法下载实测水印/尺寸）
          const fullVideoUrls = [];
          for (const key of ['video', 'share_download_video']) {
            const box = lemon8VideoContainer(data, key);
            if (!box) continue;
            fullVideoUrls.push({ box: key, width: Number(box.width) || 0, height: Number(box.height) || 0,
              cdn_url: typeof box.cdn_url === 'string' ? box.cdn_url : null,
              renditions: (Array.isArray(box.url_list) ? box.url_list : []).map(e => ({
                bit_rate: Number(e && e.bit_rate) || 0, size: Number(e && e.size) || 0,
                codec_type: String((e && e.codec_type) || ''), logo_type: String((e && e.logo_type) || ''),
                origin_duration: Number(e && e.origin_duration) || 0,
                urls: (e && Array.isArray(e.urls)) ? e.urls.filter(x => typeof x === 'string') : [],
              })) });
          }
          const media = [];
          try { extractLemon8(data, media); } catch (e) { media.push({ error: String(e.message || e).slice(0, 120) }); }
          return { ok: true, itemId, idSource, idPayloadKeys,
            payloadBytes: JSON.stringify(data || null).length,
            keyTree: tree(data, 0), candidates: cands, urlHosts, fullVideoUrls,
            extracted: media.map(m => ({ type: m.type, role: m.role || null, url: String(m.url || '').slice(0, 220) })) };
        });
        await capCommit(cap);
        return json(res, 200, out);
      } catch (e) {
        await capCommit(cap);
        return json(res, 200, { ok: false, itemId, idSource, error: String((e && e.message) || e).slice(0, 300), capBlocked: !!(e && e.capBlocked) });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/ig-mint') {
      // IG 超清模式发牌（买家自愿选走）：买家在 Safari 的 IG 登录页里用「在网页上
      // 运行 JavaScript」拿到 DASH 清单、挑出最高清视频轨 + 音频轨直链回传本站；
      // 这里只做验卡 + CDN 域名白名单校验，再签一张现成的 ig-proxy 令牌给手机合流。
      // 白名单是硬线（只许 cdninstagram.com / fbcdn.net），防本站被当 SSRF 跳板。
      const b = await readBody(req); const v = validateCard(b, clientIpOf(req));
      if (v.error) return json(res, 200, { ok: false, error: v.error });
      if (!v.card.activatedAt) return json(res, 200, { ok: false, error: '卡密尚未激活，请先激活' });
      const igCdnOk = s => { try { const x = new URL(String(s || '')); return x.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(x.hostname); } catch { return false; } };
      if (!igCdnOk(b.v)) return json(res, 200, { ok: false, error: '视频地址不在 IG CDN 白名单' });
      if (b.a && !igCdnOk(b.a)) return json(res, 200, { ok: false, error: '音频地址不在 IG CDN 白名单' });
      const url = igProxyUrl(String(b.v), String(b.a || ''));
      // 短链（ytfix19）：约 1400 字的令牌 URL 经手机「获取 URL 的内容」发送会被
      // 改坏——2026-12-08 实测同一令牌 VM 直请求 200 合流成功、手机请求 403。
      // 改为载荷存 Redis+内存双写，url 字段回短链 /api/ig-file?id=…（约 60 字）；
      // tokenUrl 保留长链供调试。有效期 2 小时，与令牌对齐。
      const fid = crypto.randomBytes(8).toString('hex');
      const payload = JSON.stringify({ v: String(b.v), a: String(b.a || '') });
      igFileMem.set(fid, { payload, exp: Date.now() + 2 * 3600 * 1000 });
      if (USE_REDIS && redisReady) redisCmd(['SET', 'igfile:' + fid, payload, 'EX', '7200']).catch(e => console.log('[ig-mint] redis store FAIL', e.message));
      try{traceRecord({platform:'instagram',stage:'ig-mint',ok:true,detail:'ig-file issued'});}catch{} return json(res, 200, { ok: true, url: SITE_BASE + '/api/ig-file?id=' + fid, tokenUrl: url });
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
      if (u.pathname === '/api/admin/selftest') return json(res, 200, { ok: true, ...(await runSelftest(u.searchParams.get('platform') || '')) });
      if (req.method === 'GET' && u.pathname === '/api/admin/traces') return json(res, 200, { ok: true, platformHealth, traces: traceRing.slice(-50).reverse() });
      if (req.method === 'GET' && u.pathname === '/api/admin/cards')
        return json(res, 200, { cards: data.cards.map(c => ({ ...c, daysLeft: daysLeftOf(c) })) });
      if (req.method === 'GET' && u.pathname === '/api/admin/export') return json(res, 200, data);
      if (req.method === 'GET' && u.pathname === '/api/admin/platforms') {
        normalizeData();
        return json(res, 200, {
          platforms: PLATFORMS.map(p => ({ id: p.id, name: p.name, channel: p.channel, off: !!p.off, status: data.platformStatus[p.id] || null })),
          feedback: data.feedback.slice(-50).reverse(),
          parseFailures: data.parseFailures.slice(-50).reverse(),
        });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/claims') {
        normalizeData();
        return json(res, 200, { ok: true, claims: data.claims.slice(-200).reverse() });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/orders') {
        normalizeData();
        return json(res, 200, { ok: true, orders: data.orders.slice(-100).reverse(), buyConfig: data.buyConfig, linkCfg: data.linkCfg });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/stats') {
        const s = computeStats();
        // 今日成功率/平均耗时与经营看板同口径：都读今天的账本日聚合（只记真正进入解析阶段的尝试），
        // 保证两个板块显示同一个数。computeStats 的累计口径不变（它数的是全部 kind=parse 事件，
        // 含卡校验未过/未激活/小红书拒绝/档位拦截这些解析前拒绝，且平均耗时只按成功事件算）。
        try {
          const a = await ledgerReadDay(ledgerDayStr(Date.now()));
          s.todayLedger = a ? { parses: a.parses || 0, successes: a.successes || 0, failures: a.failures || 0, successRate: a.parses ? Math.round((a.successes || 0) / a.parses * 1000) / 10 : null, avgMs: a.parses ? Math.round((a.totalMs || 0) / a.parses) : 0 } : { parses: 0, successes: 0, failures: 0, successRate: null, avgMs: 0 };
        } catch { s.todayLedger = null; }
        return json(res, 200, s);
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/dashboard') {
        return json(res, 200, await computeDashboard());
      }
      const b = await readBody(req);
      if (u.pathname === '/api/admin/generate') {
        const keys = []; const n = Math.min(200, Math.max(1, +b.count || 1));
        for (let i = 0; i < n; i++) { const key = genKey(); data.cards.push({ key, tier: normTier(b.tier), note: b.note || '', createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null }); keys.push(key); }
        saveData(data); return json(res, 200, { ok: true, keys });
      }
      if (u.pathname === '/api/admin/revoke') { const c = findCard(b.key); if (c) { c.status = c.status === 'revoked' ? 'active' : 'revoked'; saveData(data); } return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/unbind') { const c = findCard(b.key); if (c) { c.deviceId = null; c.prevDeviceId = null; c.shareSuspect = false; c.deviceRotatedAt = 0; c.lastCurrentIp = null; saveData(data); } return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/card-note') { const c = findCard(b.key); if (!c) return json(res, 404, { ok: false, error: 'card not found' }); c.note = String(b.note || '').slice(0, 200); saveData(data); return json(res, 200, { ok: true, note: c.note, capExempt: capExempt(c) }); }
      if (u.pathname === '/api/admin/test-parse') {
        // 平台状态页的实测：不查卡，直接跑一遍真实解析，结果记进 platformStatus 存云端
        normalizeData();
        const url = String(b.url || '').trim();
        const p = platformOf(url);
        const prev = data.platformStatus[p.id] || {};
        let rec;
        try {
          const { media } = await parseMedia(url, '');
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
      if (u.pathname === '/api/admin/clear-parse-failures') { normalizeData(); data.parseFailures = []; saveData(data); return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/app-config') {
        normalizeData();
        if (req.method === 'GET') return json(res, 200, { ok: true, config: data.appConfig });
        if (req.method === 'POST') {
          data.appConfig = { latestVer: Math.max(0, parseInt(b.latestVer) || 0), updateNote: String(b.updateNote || '').slice(0, 1000), updateUrl: String(b.updateUrl || '').slice(0, 500), saverPlanExpiry: b.saverPlanExpiry === undefined ? (data.appConfig.saverPlanExpiry || '') : (/^\d{4}-\d{2}-\d{2}$/.test(String(b.saverPlanExpiry || '')) ? String(b.saverPlanExpiry) : ''), monthlyPaidBudgetYuan: (typeof b.monthlyPaidBudgetYuan === 'number' && Number.isFinite(b.monthlyPaidBudgetYuan) && b.monthlyPaidBudgetYuan >= 0) ? b.monthlyPaidBudgetYuan : (typeof data.appConfig.monthlyPaidBudgetYuan === 'number' ? data.appConfig.monthlyPaidBudgetYuan : 1), dailyCap: (typeof b.dailyCap === 'number' && Number.isFinite(b.dailyCap) && b.dailyCap >= 0) ? Math.floor(b.dailyCap) : (typeof data.appConfig.dailyCap === 'number' ? data.appConfig.dailyCap : 200), appGate: b.appGate !== undefined ? !!b.appGate : !!data.appConfig.appGate };
          saveData(data);
          return json(res, 200, { ok: true, config: data.appConfig });
        }
      }
      if (u.pathname === '/api/admin/buy-config') {
        normalizeData();
        // 部分保存语义：请求没带的字段一律保留已存值（后台页面是全量提交，但只改一项的保存不能把其他设置冲掉）
        const curCfg = data.buyConfig;
        const qr = b.qrImg === undefined ? (curCfg.qrImg || '') : String(b.qrImg || '');
        if (qr && (!qr.startsWith('data:image/') || qr.length > 700 * 1024)) return json(res, 400, { ok: false, error: '微信收款码图片不合规或过大（需小于约 700KB）' });
        const aliQr = b.aliQrImg === undefined ? (curCfg.aliQrImg || '') : String(b.aliQrImg || '');
        if (aliQr && (!aliQr.startsWith('data:image/') || aliQr.length > 700 * 1024)) return json(res, 400, { ok: false, error: '支付宝收款码图片不合规或过大（需小于约 700KB）' });
        const pp = b.paypal === undefined ? (curCfg.paypal || '') : String(b.paypal || '').trim();
        if (pp.length > 300) return json(res, 400, { ok: false, error: 'PayPal 链接过长（最多 300 字符）' });
        if (pp && !/^https?:\/\//i.test(pp)) return json(res, 400, { ok: false, error: 'PayPal 链接必须以 http:// 或 https:// 开头' });
        const sc = b.shortcutUrl === undefined ? (curCfg.shortcutUrl || '') : String(b.shortcutUrl || '').trim();
        if (sc.length > 500) return json(res, 400, { ok: false, error: '指令下载链接过长（最多 500 字符）' });
        if (sc && !/^https?:\/\//i.test(sc)) return json(res, 400, { ok: false, error: '指令下载链接必须以 http:// 或 https:// 开头' });
        // SendKey 是密钥：请求没带这个字段时保留已存的值，带了就 trim 后截断到 200 字符
        const pk = b.pushKey === undefined ? (data.buyConfig.pushKey || '') : String(b.pushKey || '').trim().slice(0, 200);
        // 三档价格：没传的字段保留已存值；传了但不合法（负数/NaN）回落到默认价
        const cfgPrice = (v, cur, def) => { if (v === undefined || v === null) return cur; const n = Math.round((+v) * 100) / 100; return (Number.isFinite(n) && n >= 0) ? n : def; };
        const priceCn = cfgPrice(b.priceCn, data.buyConfig.priceCn, 19);
        const priceGlobal = cfgPrice(b.priceGlobal, data.buyConfig.priceGlobal, 25);
        const priceAll = cfgPrice(b.priceAll, data.buyConfig.priceAll, 39);
        // 跳转链接：请求没带字段就不动；带了就 trim 后截断 500，是 http(s) 地址才存，否则该项回落默认
        if (b.shopUrl !== undefined) { const v = String(b.shopUrl || '').trim().slice(0, 500); data.linkCfg.shop = /^https?:\/\//i.test(v) ? v : 'https://xhslink.com/m/4ZWouTOYhVU'; }
        if (b.contactUrl !== undefined) { const v = String(b.contactUrl || '').trim().slice(0, 500); data.linkCfg.contact = /^https?:\/\//i.test(v) ? v : 'https://vlink.cc/yelan'; }
        // 教程视频链接：没带字段不动；带了的是 http(s) 才存，否则存空（= 购买页该条不显示）
        for (const vk of ['videoInstallBili', 'videoInstallYt', 'videoUsageBili', 'videoUsageYt', 'appUrl']) {
          if (b[vk] !== undefined) { const v = String(b[vk] || '').trim().slice(0, 500); data.linkCfg[vk] = /^https?:\/\//i.test(v) ? v : ''; }
        }
        data.buyConfig = { price: priceAll, priceCn, priceGlobal, priceAll, qrImg: qr, aliQrImg: aliQr, paypal: pp, shortcutUrl: sc, pushKey: pk, enabled: b.enabled === undefined ? !!curCfg.enabled : !!b.enabled };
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
        data.cards.push({ key, tier: normTier(o.tier), note: '购买订单 ' + o.orderNo, createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null });
        o.card = key; o.status = 'issued'; o.issuedAt = new Date().toISOString();
        saveData(data);
        return json(res, 200, { ok: true, order: o });
      }
      if (u.pathname === '/api/admin/claims/issue') {
        normalizeData();
        const c = (data.claims || []).find(x => x.id === String(b.id || ''));
        if (!c) return json(res, 404, { ok: false, error: '申请不存在' });
        if (c.status !== 'pending') return json(res, 400, { ok: false, error: '该申请已处理，不能重复操作' });
        // 核对后发卡：卡密在卖家点发卡的这一刻才当场生成（无预生成卡池），卡备注绑定小红书订单号可追溯
        let key = genKey(); while (findCard(key)) key = genKey();
        data.cards.push({ key, tier: normTier(c.tier), note: '小红书订单 ' + c.orderNo, createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null });
        c.card = key; c.status = 'issued'; c.decidedAt = new Date().toISOString();
        saveData(data);
        return json(res, 200, { ok: true, claim: c });
      }
      if (u.pathname === '/api/admin/claims/reject') {
        normalizeData();
        const c = (data.claims || []).find(x => x.id === String(b.id || ''));
        if (!c) return json(res, 404, { ok: false, error: '申请不存在' });
        if (c.status !== 'pending') return json(res, 400, { ok: false, error: '该申请已处理，不能重复操作' });
        c.status = 'rejected'; c.decidedAt = new Date().toISOString();
        saveData(data);
        return json(res, 200, { ok: true, claim: c });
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
  } catch (e) {
    if (u.pathname === '/api/activate' || u.pathname === '/api/check' || u.pathname === '/api/parse' || u.pathname === '/api/comments') {
      try { traceRecord({ platform: 'shortcut', stage: u.pathname.slice(5), ok: false, detail: 'internal:' + String(e.message || e).slice(0, 120) }); } catch {}
      return json(res, 500, { ok: false, error: '系统繁忙，请稍后重试' });
    }
    return json(res, 500, { ok: false, error: String(e.message || e) });
  }
});
initData().finally(() => server.listen(PORT, () => console.log('listening on ' + PORT + ', store=' + (USE_REDIS && redisReady ? 'redis' : 'file'))));

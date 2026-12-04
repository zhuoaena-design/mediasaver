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
  if (!data.appConfig || typeof data.appConfig !== 'object') data.appConfig = { latestVer: 0, updateNote: '', updateUrl: '' };
  if (!Array.isArray(data.orders)) data.orders = [];
  for (const c of data.cards) c.tier = normTier(c.tier);
  for (const o of data.orders) o.tier = normTier(o.tier);
  if (!data.buyConfig || typeof data.buyConfig !== 'object') data.buyConfig = { price: 23, priceCn: 15, priceGlobal: 19, priceAll: 29, qrImg: '', aliQrImg: '', paypal: '', shortcutUrl: '', pushKey: '', enabled: true };
  if (typeof data.buyConfig.price !== 'number') data.buyConfig.price = 23;
  if (typeof data.buyConfig.priceCn !== 'number' || !Number.isFinite(data.buyConfig.priceCn) || data.buyConfig.priceCn < 0) data.buyConfig.priceCn = 15;
  if (typeof data.buyConfig.priceGlobal !== 'number' || !Number.isFinite(data.buyConfig.priceGlobal) || data.buyConfig.priceGlobal < 0) data.buyConfig.priceGlobal = 19;
  if (typeof data.buyConfig.priceAll !== 'number' || !Number.isFinite(data.buyConfig.priceAll) || data.buyConfig.priceAll < 0) data.buyConfig.priceAll = 29;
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
  { id: 'pinterest', name: 'Pinterest', channel: '海外通道', hosts: /pinterest\.|pin\.it/i },
  { id: 'vimeo', name: 'Vimeo', channel: '海外通道', hosts: /vimeo\.com/i },
  { id: 'twitch', name: 'Twitch', channel: '海外通道', hosts: /twitch\.tv/i },
  { id: 'snapchat', name: 'Snapchat', channel: '海外通道', hosts: /snapchat\.com/i },
  { id: 'likee', name: 'Likee', channel: '海外通道', hosts: /likee\.video/i },
  { id: 'douyin', name: '抖音', channel: '国内通道', hosts: /douyin\.com|iesdouyin\.com/i },
  { id: 'xiaohongshu', name: '小红书', channel: '已关闭', hosts: /xiaohongshu\.com|xhslink\.com/i, off: true },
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
  { id: 'other', name: '其他网页/直链', channel: '免费解析', hosts: /./ },
];
const platformOf = url => PLATFORMS.find(p => p.hosts.test(String(url || ''))) || PLATFORMS[PLATFORMS.length - 1];

function findCard(key) { return data.cards.find(c => c.key === String(key || '').trim().toUpperCase()); }

// ===== 使用统计 + 失败分析（2026-12-04）：后台能实时看到谁在用、用多少次、谁在哪一步失败、什么原因。
// usageEvents 只做流水记录（上限 2000 条 FIFO），记录动作全程 try/catch，绝不影响任何接口的响应——
// 老版快捷指令的响应格式一个字节都不变。
function recordUsage(ev) {
  try {
    normalizeData();
    const e = { at: new Date().toISOString(), kind: String(ev.kind || ''), card: String(ev.card || ''), deviceId: String(ev.deviceId || ''), ok: ev.ok !== false };
    if (ev.platform) e.platform = String(ev.platform).slice(0, 40);
    if (typeof ev.ms === 'number' && Number.isFinite(ev.ms)) e.ms = Math.max(0, Math.round(ev.ms));
    if (ev.error) e.error = String(ev.error).slice(0, 200);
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
    fails.push({ at: f.at || '', card, note: noteOf[card] || '', deviceId: f.deviceId || '', platform: f.platform || '', platformName: platName[f.platform] || f.platform || '', step: f.step || (f.source === 'client' ? '买家上报' : '服务器解析'), error: f.error || '', cause: a.cause, reply: a.reply, source: f.source || 'server' });
  }
  for (const e of evs) {
    if (e.kind !== 'parse' || e.ok || e.logged) continue;
    const a = analyzeFailure(e.error);
    fails.push({ at: e.at, card: e.card || '', note: noteOf[e.card] || '', deviceId: e.deviceId || '', platform: e.platform || '', platformName: platName[e.platform] || e.platform || '', step: '解析', error: e.error || '', cause: a.cause, reply: a.reply, source: 'server' });
  }
  fails.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  // 总量
  const users = new Set(), devices = new Set(), todayUsers = new Set(), active24hUsers = new Set();
  let runs = 0, checks = 0, todayRuns = 0, okParses = 0, msSum = 0, msCnt = 0;
  for (const e of evs) {
    const t = Date.parse(e.at) || 0;
    if (e.card) {
      users.add(e.card);
      if (t >= todayStart) todayUsers.add(e.card);
      if (t >= now - 86400000) active24hUsers.add(e.card);
    }
    if (e.deviceId) devices.add(e.deviceId);
    if (e.kind === 'check') checks++;
    if (e.kind === 'parse') {
      runs++;
      if (t >= todayStart) todayRuns++;
      if (e.ok) { okParses++; if (typeof e.ms === 'number') { msSum += e.ms; msCnt++; } }
    }
  }
  // 每位买家
  const per = {};
  for (const e of evs) {
    if (!e.card) continue;
    const p = per[e.card] || (per[e.card] = { card: e.card, note: noteOf[e.card] || '', deviceId: '', runs: 0, saves: 0, failures: 0, lastAt: '', _pc: {} });
    if (e.kind === 'parse') { p.runs++; if (e.ok) { p.saves++; if (e.platform) p._pc[e.platform] = (p._pc[e.platform] || 0) + 1; } }
    if (e.deviceId) p.deviceId = e.deviceId;
    if (String(e.at) > String(p.lastAt)) p.lastAt = e.at;
  }
  for (const f of fails) { if (f.card && per[f.card]) per[f.card].failures++; else if (f.card) { per[f.card] = { card: f.card, note: f.note || '', deviceId: f.deviceId || '', runs: 0, failures: 1, lastAt: f.at }; } }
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
      users: users.size, devices: devices.size, runs, checks,
      todayRuns, todayUsers: todayUsers.size, active24hUsers: active24hUsers.size,
      avgParseMs: msCnt ? Math.round(msSum / msCnt) : 0,
      parseSuccessRate: runs ? Math.round(okParses / runs * 1000) / 10 : 0,
    },
    perBuyer,
    failures: fails.slice(0, 100),
  };
}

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
const SAVER_HOSTS = /(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|threads\.net|threads\.com|pinterest\.|pin\.it|vimeo\.com|twitch\.tv|snapchat\.com|likee\.video)/i;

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
      if (typeof th === 'string' && /^https?:\/\//i.test(th) && !out.find(m => m.url === th)) out.push({ url: th, type: 'image', role: 'cover' });
    }
    if (!out.length) throw new Error('付费解析通道没有返回媒体');
    console.log('[parse] youtube farmat=' + f + ' n=' + out.length, out.map(x => x.type).join(','));
    return { media: out, text: makeText({ title: typeof d.title === 'string' ? d.title : '', body: typeof d.description === 'string' ? d.description : '', author: (typeof d.author === 'string' && d.author) || (typeof d.channel === 'string' ? d.channel : '') }, url) };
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
    if (parts.title || parts.body) { st = parts; break; }
  }
  return { media, text: makeText(st || {}, url) };
}

// ===== 国内解析通道（TikHub）：抖音/小红书/快手/B站/微博/西瓜/头条/皮皮虾/知乎/公众号，失败自动回落到免费解析 =====
const TIKHUB_KEY = process.env.TIKHUB_KEY || '';
const TIKHUB_BASE = process.env.TIKHUB_BASE || 'https://api.tikhub.io';
const DOMESTIC_HOSTS = new RegExp(CN_HOST_SRC + '|xiaohongshu\\.com|xhslink\\.com', 'i');
// TikHub 的海外平台（Reddit/Lemon8）：档位归属是海外（global），只是解析通道借 TikHub
const TIKHUB_GLOBAL_HOSTS = /(reddit\.com|redd\.it|lemon8)/i;

async function tikhub(p) {
  const r = await fetch(TIKHUB_BASE + p, { headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json' } });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || (d.code !== undefined && d.code !== 200)) throw new Error('HTTP ' + r.status + (d && d.message ? '：' + d.message : ''));
  return d.data;
}

// 公众号 wechat_mp/v2 系列是 POST + JSON 体（{url, raw}），与上面的 GET 助手同款错误处理
async function tikhubPost(p, bodyObj) {
  const r = await fetch(TIKHUB_BASE + p, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + TIKHUB_KEY, 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj || {}),
  });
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
function makeText(parts, url) {
  if (!parts) return null;
  const title = capStr(toPlain(parts.title), 500);
  const body = capStr(parts.bodyIsHtml ? htmlToText(parts.body) : toPlain(parts.body), 50000);
  if (!title && !body) return null;
  return { title, body, author: capStr(toPlain(parts.author), 200), url: String(url || ''), platform: platformOf(url).id };
}

// 在详情数据里按候选字段名找第一个非空字符串（复用 deepFind 的递归查找）
function strField(node, keys) {
  for (const k of keys) { const v = deepFind(node, k); if (typeof v === 'string' && v.trim()) return v; }
  return '';
}

// 字节系作者：user_info.name（西瓜/头条）
function bytedanceAuthor(data) {
  const ui = deepFind(data, 'user_info');
  if (ui && typeof ui === 'object') return ui.name || ui.nickname || ui.screen_name || '';
  return '';
}

// ===== 视频多档位（variants）：只用详情里已有的多档地址，单档平台不造假档位 =====
// 档位标签：有高度用高度（如 1080P），没有就从档位名里找数字兜底
function variantLabel(height, name) {
  const h = Number(height) || 0;
  if (h) return h + 'P';
  const n = String(name || '');
  const m = n.match(/(2160|1440|1080|720|540|480|360)/);
  if (m) return m[1] + 'P';
  if (/4k|uhd/i.test(n)) return '2160P';
  if (/高清/.test(n)) return '高清';
  if (/标清/.test(n)) return '标清';
  return n ? n.slice(0, 12) : '视频';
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
  return s.map(r => ({ label: variantLabel(r.height, r.name), url: r.url, width: Number(r.width) || 0, height: Number(r.height) || 0 }));
}

function extractDouyin(data) {
  const aw = data && (data.aweme_detail || (data.data && data.data.aweme_detail));
  if (!aw) return [];
  const out = [];
  if (aw.video) {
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
    // 视频封面：有视频时附带并标 role=cover（与 B站/西瓜行为一致），供指令单独存封面
    const cov = aw.video.cover || aw.video.origin_cover || aw.video.dynamic_cover;
    const cu = cov && Array.isArray(cov.url_list) ? cov.url_list.find(x => typeof x === 'string' && /^https?:\/\//i.test(x)) : null;
    if (cu && !out.find(x => x.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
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

function extractKuaishou(data) {
  const out = [];
  const mv = deepFind(data, 'mainMvUrls');
  if (Array.isArray(mv)) {
    for (const m of mv) { const u = m && (typeof m === 'string' ? m : m.url); if (typeof u === 'string') { out.push({ url: u, type: 'video' }); break; } }
  }
  // 视频封面：详情里明确带了封面字段才附带并标 role=cover；没有就不加（媒体结果与旧版一致）。快手是单档平台，不造 variants
  if (out.length) {
    let cov = null;
    for (const k of ['coverUrl', 'cover_url', 'coverURL', 'poster_url', 'thumbnail']) {
      const v = deepFind(data, k);
      if (typeof v === 'string' && isImageUrl(v)) { cov = v; break; }
      if (Array.isArray(v) && v.length) { const e = v[0]; const u = typeof e === 'string' ? e : (e && e.url); if (typeof u === 'string' && isImageUrl(u)) { cov = u; break; } }
      if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.url === 'string' && isImageUrl(v.url)) { cov = v.url; break; }
    }
    if (cov && !out.find(x => x.url === cov)) out.push({ url: cov, type: 'image', role: 'cover' });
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
  if (out.length && (dd.pic || dd.cover)) out.push({ url: dd.pic || dd.cover, type: 'image', role: 'cover' });
  return { media: out, text: makeText({ title: typeof dd.title === 'string' ? dd.title : '', body: typeof dd.desc === 'string' ? dd.desc : '', author: (dd.owner && dd.owner.name) || '' }, url) };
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
    if (v) {
      const item = { url: v, type: 'video' };
      // 多档位：高清/720P/标清地址都在时挂 variants；item.url 保持原来的首选档并排第一
      const cands = [
        { u: mediaInfo.stream_url_hd, label: '高清' },
        { u: mediaInfo.mp4_720p_mp4, label: '720P' },
        { u: mediaInfo.mp4_hd_url, label: '高清' },
        { u: mediaInfo.stream_url, label: '标清' },
      ].filter(c => typeof c.u === 'string' && /^https?:\/\//i.test(c.u));
      const seenV = new Set(); const vs = [];
      for (const c of cands) { if (seenV.has(c.u)) continue; seenV.add(c.u); vs.push({ label: c.label, url: c.u, width: 0, height: 0 }); }
      if (vs.length >= 2) {
        const rank = l => (l === '高清' ? 3 : l === '720P' ? 2 : 1);
        vs.sort((a, b) => ((a.url === v ? 0 : 1) - (b.url === v ? 0 : 1)) || (rank(b.label) - rank(a.label)));
        item.variants = vs;
      }
      out.unshift(item);
      // 视频封面（page_pic）：有视频时附带并标 role=cover
      const pp = deepFind(data, 'page_pic');
      if (typeof pp === 'string' && isImageUrl(pp) && !out.find(x => x.url === pp)) out.push({ url: pp, type: 'image', role: 'cover' });
    }
  }
  if (!out.length) collectMedia(data, out);
  const rawText = deepFind(data, 'text');
  return { media: out, text: makeText({ body: typeof rawText === 'string' ? rawText : '', bodyIsHtml: true, author: strField(data, ['screen_name']) }, url) };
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
    let cu = null;
    const poster = deepFind(data, 'poster_url');
    if (typeof poster === 'string') cu = poster;
    if (!cu) { const li = deepFind(data, 'detail_video_large_image'); if (li) cu = typeof li === 'string' ? li : (li.url || firstUrlListEntry(li.url_list)); }
    if (!cu) { const ci = deepFind(data, 'cover_image'); if (ci) cu = typeof ci === 'string' ? ci : (ci.url || firstUrlListEntry(ci.url_list)); }
    if (!cu) { const cv = deepFind(data, 'cover'); if (typeof cv === 'string') cu = cv; else if (cv && typeof cv === 'object') cu = cv.url || firstUrlListEntry(cv.url_list); }
    if (cu && /^https?:\/\//i.test(cu) && !out.find(m => m.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
  }
}

async function parseXigua(url) {
  let target = url;
  let m = target.match(/ixigua\.com\/(\d{10,})/);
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
  // 播放链接接口直接返回明文直链，优先用它（详情接口里的地址是 Base64 编码的）
  try {
    const pd = await tikhub('/api/v1/xigua/app/v2/fetch_one_video_play_url?item_id=' + encodeURIComponent(itemId));
    if (typeof pd === 'string') { const u = decodeMaybeB64(pd); if (u) out.push({ url: u, type: 'video' }); }
    else { extractByteDance(pd, out); if (!out.length) collectMedia(pd, out); }
  } catch (e) { firstErr = e; }
  // 详情 V2 补封面；播放接口失败时详情里的 Base64 地址也能兜底解出视频（已拿到视频就不重复加，避免存两份）
  try {
    const dd = await tikhub('/api/v1/xigua/app/v2/fetch_one_video_v2?item_id=' + encodeURIComponent(itemId));
    textParts = { title: strField(dd, ['title']), body: strField(dd, ['abstract', 'description', 'desc']), author: bytedanceAuthor(dd) };
    const tmp = [];
    extractByteDance(dd, tmp);
    if (!tmp.length) collectMedia(dd, tmp);
    // 播放接口先拿到的视频若没档位、详情里有同地址的多档，把 variants 补到保留的那条上
    const keptV = out.find(x => x.type === 'video' && !x.variants);
    const tmpV = tmp.find(x => x.type === 'video' && x.variants);
    if (keptV && tmpV && tmpV.url === keptV.url) keptV.variants = tmpV.variants;
    const hasVideo = out.some(x => x.type === 'video');
    for (const mm of tmp) {
      if (mm.type === 'video' && hasVideo) continue;
      if (!out.find(x => x.url === mm.url)) out.push(mm);
    }
  } catch (e) { if (!firstErr) firstErr = e; }
  if (!out.length) throw firstErr || new Error('西瓜解析没有返回媒体');
  return { media: out, text: makeText(textParts || {}, url) };
}

function extractToutiaoImages(data, out) {
  // 图集/图文的图片列表（头条图文帖的主要媒体）
  for (const key of ['image_list', 'gallery']) {
    const list = deepFind(data, key);
    if (!Array.isArray(list) || !list.length) continue;
    for (const im of list) {
      if (!im) continue;
      const u = typeof im === 'string' ? im : (im.url || firstUrlListEntry(im.url_list) || (im.origin && im.origin.url) || (im.large && im.large.url));
      if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u)) out.push({ url: u, type: 'image' });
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
  const seq = /\/video\//.test(target) ? [tryVideo, tryArticle] : [tryArticle, tryVideo];
  for (const fn of seq) {
    try { await fn(); } catch (e) { if (!firstErr) firstErr = e; }
    if (out.length) break;
  }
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
    // 播放流优先（video_play），其次下载流（video_download）；url_list 元素是 {url} 对象（与抖音的字符串数组不同）
    for (const s of [video.video_play, video.video_download, video]) {
      if (!s || typeof s !== 'object') continue;
      const u = firstUrlListEntry(s.url_list) || (typeof s.url === 'string' && /^https?:\/\//i.test(s.url) ? s.url : null);
      if (u) { out.push({ url: u, type: 'video' }); break; }
    }
    const cov = video.cover_image || video.cover;
    const cu = cov ? (typeof cov === 'string' ? cov : (cov.url || firstUrlListEntry(cov.url_list))) : null;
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
  if (!out.length) collectMedia(data, out);
  const it = item && typeof item === 'object' ? item : {};
  const authorObj = it.author || it.user;
  return { media: out, text: makeText({ title: typeof it.title === 'string' ? it.title : '', body: typeof it.content === 'string' ? it.content : '', author: (authorObj && typeof authorObj === 'object' ? (authorObj.name || authorObj.nickname || '') : '') || strField(it, ['author_name']) }, url) };
}

// ===== 知乎 / 公众号共用：正文 HTML 提取 =====
// 收集所有名为 content / content_html 的字符串字段（知乎回答/文章/想法、公众号文章的正文都放这里）
function collectHtmlStrings(node, out, depth) {
  if (!node || (depth || 0) > 6 || out.length >= 5) return;
  if (Array.isArray(node)) { node.forEach(n => collectHtmlStrings(n, out, (depth || 0) + 1)); return; }
  if (typeof node === 'object') {
    for (const k of Object.keys(node)) {
      const v = node[k];
      if ((k === 'content' || k === 'content_html') && typeof v === 'string' && v.includes('<')) { out.push(v); continue; }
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
  const coverRaw = deepFind(data, 'title_image') || deepFind(data, 'image_url');
  const cover = typeof coverRaw === 'string' ? coverRaw : null;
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
    let m = target.match(/\/answer\/(\d+)/) || target.match(/zhihu\.com\/answer\/(\d+)/);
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
  return { media: out, text: makeText({ title: strField(data, ['title']), body, bodyIsHtml, author }, url) };
}

// ===== 微信公众号：fetch_article_detail_h5（POST，文章链接直接传）=====
// 微信图文图片 CDN（mmbiz.qpic.cn）路径末段是尺寸档位（如 /640 表示宽 640），换成 /0 取原图尺寸；已是 /0 的不变
function upgradeWxImg(u) {
  const m = String(u).match(/^(https?:\/\/mmbiz\.qpic\.cn\/.+)\/(\d+)(\?.*)?$/i);
  return m ? m[1] + '/0' + (m[3] || '') : u;
}

function extractWechatMp(data, out) {
  const push = (url, type) => { if (url && /^https?:\/\//i.test(url) && !out.find(x => x.url === url) && out.length < 20) out.push({ url, type }); };
  // 封面：不同结构里字段名不一（原始结构是 msg_cdn_url），逐个试
  let cover = null;
  for (const k of ['msg_cdn_url', 'cdn_url', 'cover_image', 'cover_url', 'cover', 'thumb_url', 'pic_url']) {
    const v = deepFind(data, k);
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) { cover = upgradeWxImg(v); break; }
  }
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
      push(upgradeWxImg(u), 'image');
    }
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
  if (!out.length) {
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
    return { title: strField(d, ['title', 'msg_title', 'appmsg_title']), body: b, bodyIsHtml: !!b, author: strField(d, ['nickname', 'author', 'msg_author']) };
  };
  const t1 = textFrom(data), t2 = textFrom(rawData);
  const tp = (t2 && (t2.body || '').length > (t1 ? (t1.body || '').length : 0)) ? t2 : t1;
  return { media: out, text: makeText(tp || {}, url) };
}

// ===== Reddit（TikHub reddit_app）：帖子详情 → 图集原图 / 视频。注意：reddit_video 的 fallback_url 是 DASH 视频轨（通常无声），
// 响应里若带合成版 MP4 字段优先用它；只有 DASH 时也先返回（静音限制见交付报告，需真链验证）。
function redditPost(data) {
  if (!data || typeof data !== 'object') return null;
  if (typeof data.selftext === 'string' || typeof data.title === 'string') return data;
  for (const k of ['post', 'detail', 'info']) {
    const v = data[k];
    if (v && typeof v === 'object' && (typeof v.selftext === 'string' || typeof v.title === 'string')) return v;
  }
  return data;
}

function extractReddit(post, out) {
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  // 视频：优先带声的合成 MP4 字段，其次 reddit_video.fallback_url（DASH 视频轨）
  const rv = deepFind(post, 'reddit_video');
  if (rv && typeof rv === 'object') {
    const muxed = [rv.download_url, rv.muxed_url, rv.mp4_url].find(u => typeof u === 'string' && u);
    const u = muxed || (typeof rv.fallback_url === 'string' ? rv.fallback_url : null) || (typeof rv.dash_url === 'string' ? rv.dash_url : null);
    if (u) push(u, 'video');
  }
  // 图集：gallery_data 定顺序，media_metadata[id].s.u 是原图（地址里的 &amp; 要还原）
  const gallery = deepFind(post, 'gallery_data');
  const mm = deepFind(post, 'media_metadata');
  if (gallery && Array.isArray(gallery.items) && mm && typeof mm === 'object') {
    for (const it of gallery.items) {
      const meta = it && mm[it.media_id];
      const s = meta && meta.s;
      if (s && typeof s.u === 'string') push(s.u.replace(/&amp;/g, '&'), 'image');
    }
  }
  // 单图帖：帖子地址本身就是图片直链时收下（视频帖的地址是 v.redd.it 页面，不会命中图片判断）
  const directUrl = (typeof post.url_overridden_by_dest === 'string' && post.url_overridden_by_dest) || (typeof post.url === 'string' ? post.url : '');
  if (directUrl && isImageUrl(directUrl)) push(directUrl, 'image');
  // 预览图兜底：上面都没拿到时用 preview 的原图
  if (!out.length) {
    const preview = deepFind(post, 'preview');
    const imgs = preview && Array.isArray(preview.images) ? preview.images : [];
    for (const im of imgs) { const s = im && im.source; if (s && typeof s.url === 'string') push(s.url.replace(/&amp;/g, '&'), 'image'); }
  }
}

async function parseReddit(url) {
  let target = url;
  const idRe = /comments\/([a-z0-9]+)/i;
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
  if (!out.length) collectMedia(data, out);
  return { media: out, text: makeText({ title: typeof post.title === 'string' ? post.title : strField(post, ['title']), body: typeof post.selftext === 'string' ? post.selftext : '', author: typeof post.author === 'string' ? post.author : '' }, url) };
}

// ===== Lemon8（TikHub lemon8_app）：作品详情 → 图片 + 视频（字节系结构，防御式提取）
function extractLemon8(data, out) {
  const push = (u, type) => { if (u && /^https?:\/\//i.test(u) && !out.find(x => x.url === u) && out.length < 20) out.push({ url: u, type }); };
  // 视频：play_addr 风格优先，其次 video 对象里的直链
  const pa = deepFind(data, 'play_addr') || deepFind(data, 'video_play_addr');
  const vu = pa && firstUrlListEntry(pa.url_list);
  if (vu) push(vu, 'video');
  if (!out.some(x => x.type === 'video')) {
    const vd = deepFind(data, 'video');
    const u2 = vd && typeof vd === 'object' ? (typeof vd.play_url === 'string' ? vd.play_url : (typeof vd.url === 'string' && isVideoUrl(vd.url) ? vd.url : null)) : null;
    if (u2) push(u2, 'video');
  }
  // 图片：images 数组（字符串 / {url_list} / {url} 都吃）
  const images = deepFind(data, 'images');
  if (Array.isArray(images)) for (const im of images) {
    if (!im) continue;
    push(typeof im === 'string' ? im : (firstUrlListEntry(im.url_list) || im.url), 'image');
  }
  // 视频封面：有视频且详情带封面时附带并标 role=cover
  if (out.some(x => x.type === 'video')) {
    const cov = deepFind(data, 'cover') || deepFind(data, 'poster');
    const cu = typeof cov === 'string' ? cov : (cov && typeof cov === 'object' ? (cov.url || firstUrlListEntry(cov.url_list)) : null);
    if (cu && /^https?:\/\//i.test(cu) && !out.find(x => x.url === cu)) out.push({ url: cu, type: 'image', role: 'cover' });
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
  if (!out.length) collectMedia(data, out);
  const authorObj = deepFind(data, 'author');
  const author = authorObj && typeof authorObj === 'object' ? (authorObj.nickname || authorObj.name || '') : (typeof authorObj === 'string' ? authorObj : '');
  return { media: out, text: makeText({ body: strField(data, ['desc', 'caption', 'title']), author }, url) };
}

async function parseViaTikHub(url) {
  let out = [];
  let text = null;
  if (/(douyin\.com|iesdouyin\.com)/i.test(url)) {
    const data = await tikhub('/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=' + encodeURIComponent(url));
    out = extractDouyin(data);
    if (!out.length) collectMedia(data, out);
    text = douyinText(data, url);
  } else if (/(xiaohongshu\.com|xhslink\.com)/i.test(url)) {
    const r = await parseXiaohongshu(url);
    out = r.media; text = r.text;
  } else if (/(kuaishou\.com|gifshow\.com)/i.test(url)) {
    const data = await tikhub('/api/v1/kuaishou/app/fetch_one_video_by_url?url=' + encodeURIComponent(url));
    out = extractKuaishou(data);
    if (!out.length) collectMedia(data, out);
    text = makeText({ body: strField(data, ['caption', 'description', 'desc']), author: strField(data, ['userName', 'nickname', 'author_name']) }, url);
  } else if (/(bilibili\.com|b23\.tv)/i.test(url)) {
    const r = await parseBilibili(url);
    out = r.media; text = r.text;
  } else if (/(weibo\.com|weibo\.cn)/i.test(url)) {
    const r = await parseWeibo(url);
    out = r.media; text = r.text;
  } else if (/(ixigua\.com)/i.test(url)) {
    const r = await parseXigua(url);
    out = r.media; text = r.text;
  } else if (/(toutiao\.com)/i.test(url)) {
    const r = await parseToutiao(url);
    out = r.media; text = r.text;
  } else if (/(pipixia\.com|pipix\.com)/i.test(url)) {
    const r = await parsePipixia(url);
    out = r.media; text = r.text;
  } else if (/(zhihu\.com)/i.test(url)) {
    const r = await parseZhihu(url);
    out = r.media; text = r.text;
  } else if (/(mp\.weixin\.qq\.com)/i.test(url)) {
    const r = await parseWechatMp(url);
    out = r.media; text = r.text;
  } else if (/(reddit\.com|redd\.it)/i.test(url)) {
    const r = await parseReddit(url);
    out = r.media; text = r.text;
  } else if (/(lemon8)/i.test(url)) {
    const r = await parseLemon8(url);
    out = r.media; text = r.text;
  }
  const seen = new Set();
  out = out.filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url));
  if (!out.length) throw new Error('国内解析通道没有返回媒体');
  return { media: out, text };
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
  // 买家常常整段粘贴分享文案（链接不在开头）：先提取第一个 http(s) 链接，并去掉尾随的中英文标点
  const m = String(url || '').match(/https?:\/\/[^\s]+/);
  if (m) url = m[0].replace(/[。，！？、；：""''（）【】《》.,!?;:'")\]]+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new Error('链接格式不对');
  // 不提供小红书解析（2026-11-30 用户决定）：其接口单价是其他国内平台的约 15 倍，
  // 在走任何付费通道之前直接拒绝，避免买家误贴被扣费；TikHub 的小红书解析代码保留但不会被走到
  if (/xiaohongshu\.com|xhslink\.com/i.test(url)) throw new Error('暂不支持小红书链接');
  // 直链媒体
  if (/\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|heic)(\?|$)/i.test(url)) {
    const isVideo = /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url);
    console.log('[parse] via=direct', url.slice(0, 100));
    return { media: [{ url, type: isVideo ? 'video' : 'image' }], text: null };
  }
  // 海外平台：先走付费解析通道，失败回落
  let saverMsg = '';
  if (SAVER_KEY && SAVER_HOSTS.test(url)) {
    try {
      const r = await parseViaSaver(url, farmat);
      let m = r.media;
      if (!/youtube\.com|youtu\.be/i.test(url)) { m = await verifyMedia(m); if (!m.length) throw new Error('付费通道返回的链接已失效'); }
      console.log('[parse] via=saver ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return { media: m, text: r.text };
    }
    catch (e) { saverMsg = e.message || ''; console.log('[parse] via=saver FAIL', saverMsg); /* 回落到免费解析 */ }
  }
  // 国内平台 + TikHub 海外平台（Reddit/Lemon8）：先走 TikHub 通道，失败回落
  let tikMsg = '';
  if (TIKHUB_KEY && (DOMESTIC_HOSTS.test(url) || TIKHUB_GLOBAL_HOSTS.test(url))) {
    try {
      const r = await parseViaTikHub(url);
      const m = await verifyMedia(r.media);
      if (!m.length) throw new Error('国内通道返回的链接已失效');
      console.log('[parse] via=tikhub ok n=' + m.length, m.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
      return { media: m, text: r.text };
    }
    catch (e) { tikMsg = e.message || ''; console.log('[parse] via=tikhub FAIL', tikMsg); /* 回落到免费解析 */ }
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
  if (out.length && ogImages.length) out.push({ url: ogImages[0], type: 'image', role: 'cover' });
  else ogImages.forEach(u => out.push({ url: u, type: 'image' }));
  const vout = out.length ? await verifyMedia(out) : out;
  if (!vout.length) { console.log('[parse] via=og FAIL', url.slice(0, 100)); throw new Error('这个链接没解析到可保存的媒体（平台可能拦截或需要登录），请换分享链接重试' + (saverMsg ? '｜付费通道返回：' + saverMsg : '') + (tikMsg ? '｜国内通道返回：' + tikMsg : '')); }
  console.log('[parse] via=og ok n=' + vout.length, vout.map(x => x.type + ':' + x.url.slice(0, 60)).join(' | '));
  // 通用网页的正文：og:title / og:description 就是页面标题与摘要，一并带回给备忘录备份
  const ogText = makeText({
    title: pick(/property="og:title"[^>]*content="([^"]+)"/i) || pick(/content="([^"]+)"[^>]*property="og:title/i) || '',
    body: pick(/property="og:description"[^>]*content="([^"]+)"/i) || pick(/content="([^"]+)"[^>]*property="og:description/i) || '',
  }, url);
  return { media: vout, text: ogText };
}

function readBody(req) {
  return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
const sessions = new Set();
function isAdmin(req) { const t = (req.headers.cookie || '').match(/ms_admin=([a-f0-9]+)/); return t && sessions.has(t[1]); }

const ADMIN_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>快捷指令卡密后台</title><style>:root{--ink:#1b1e24;--body:#33373f;--mut:#8b93a3;--line:#e4eaf2;--line2:#eef1f6;--red:#b42318;--redbg:#fef3f2;--sky:#3b82c4}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;max-width:1150px;margin:0 auto;padding:26px 20px 60px;background:#f2f5fa;color:var(--body);font-size:15px;line-height:1.55;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
body::before{content:'';position:fixed;inset:0;background:linear-gradient(180deg,#e9f1fd 0%,#f2f4fb 42%,#f7f3ec 100%);z-index:-1}
input,select,textarea{font-size:14.5px;padding:9px 13px;border-radius:12px;border:1px solid #dde4ee;background:#fff;color:var(--body);outline:none;transition:border-color .15s,box-shadow .15s;font-family:inherit}
input:focus,select:focus,textarea:focus{border-color:#a9c3f2;box-shadow:0 0 0 3px rgba(120,160,240,.18)}
input[type=checkbox]{padding:0;box-shadow:none;accent-color:#17181c;width:15px;height:15px;vertical-align:-2px}
input[type=file]{border:0;background:transparent;padding:4px 0;box-shadow:none}
button{background:#17181c;color:#fff;border:0;cursor:pointer;font-size:14px;font-weight:600;padding:9px 19px;border-radius:999px;font-family:inherit;transition:background .15s,transform .05s,box-shadow .15s;box-shadow:0 3px 10px rgba(23,24,28,.16)}
button:hover{background:#2b2d31}
button:active{transform:scale(.98)}
button:disabled{opacity:.55;cursor:default}
td button{padding:5px 13px;font-size:12.5px;box-shadow:none}
table{width:100%;border-collapse:collapse;background:transparent}
th{font-size:11.5px;font-weight:600;letter-spacing:.06em;color:var(--mut);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:11px 12px;border-bottom:1px solid var(--line2);font-size:13.5px;color:var(--body);vertical-align:top}
tr:last-child td{border-bottom:0}
table tr:hover td{background:#f7f9fd}
.card{background:#fff;padding:24px 26px;border-radius:20px;border:1px solid rgba(228,234,242,.9);box-shadow:0 2px 6px rgba(90,110,160,.05),0 18px 40px rgba(90,110,160,.07);margin-bottom:22px;overflow-x:auto;scroll-margin-top:142px}
.card>b:first-child{font-size:15.5px;font-weight:700;letter-spacing:-.01em;color:var(--ink)}
.card>b:first-child::before{content:'';display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:linear-gradient(135deg,#ffb37b,#ff8f6b)}
#main>.card:nth-of-type(5n+2)>b:first-child::before{background:linear-gradient(135deg,#8fc9ff,#5ea9f5)}
#main>.card:nth-of-type(5n+3)>b:first-child::before{background:linear-gradient(135deg,#b8a9ff,#957ff0)}
#main>.card:nth-of-type(5n+4)>b:first-child::before{background:linear-gradient(135deg,#c9e889,#9ccf4e)}
#main>.card:nth-of-type(5n+5)>b:first-child::before{background:linear-gradient(135deg,#ffaebd,#ff8fa8)}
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
.stat-tile:nth-child(5n+1){background:linear-gradient(135deg,#ffd9a0,#ffb37b)}
.stat-tile:nth-child(5n+2){background:linear-gradient(135deg,#bfe3ff,#8fc9ff)}
.stat-tile:nth-child(5n+3){background:linear-gradient(135deg,#ddd6ff,#b8a9ff)}
.stat-tile:nth-child(5n+4){background:linear-gradient(135deg,#e9f6ba,#c9e889)}
.stat-tile:nth-child(5n+5){background:linear-gradient(135deg,#ffd3dc,#ffaebd)}
.stat-tile::after{content:'';position:absolute;right:12px;bottom:9px;width:46px;height:15px;background-image:radial-gradient(rgba(255,255,255,.85) 1.6px,transparent 1.9px);background-size:10px 8px;opacity:.55;pointer-events:none}
.stat-num{font-size:30px;font-weight:700;color:#1d1f24;letter-spacing:-.02em;line-height:1.1}
.stat-lab{color:rgba(29,31,36,.55);font-size:12px;margin-top:5px;letter-spacing:.06em;font-weight:600}
@media (max-width:640px){body{padding:18px 12px 44px}.hero-t{font-size:22px}.card{padding:18px 16px;border-radius:18px}.xnav a{font-size:13px;padding:8px 4px}.tabbar{top:64px}.tabbar a{padding:8px 13px;font-size:13px}th,td{padding:8px 9px;font-size:12.5px}.stat-tile{flex-basis:calc(50% - 10px)}.login-card{margin:30px auto}}</style></head>
<body><nav class="xnav"><a class="on" href="https://mediasaver-fafo.onrender.com/admin">🎫 卡密后台</a><a href="https://shortcut-update-center.onrender.com/admin">🔄 指令更新中心</a></nav><header class="hero"><div class="hero-t">你好，这里是 LU 卖家工作台</div><div class="hero-s" id="heroSub">媒体保存快捷指令 · 卡密后台</div></header>
<div class="card login-card" id="loginBox"><p id="loginTip">输入管理员口令（首次使用时输入即设为口令）</p><input type="password" id="pw" placeholder="管理员口令"> <button onclick="login()">登录</button></div>
<div id="main" style="display:none"><nav class="tabbar" id="tabbar"><a href="#sec-stats" class="on">使用统计</a><a href="#sec-cards">卡密管理</a><a href="#sec-orders">购买订单</a><a href="#sec-platforms">平台状态</a><a href="#sec-failures">失败记录</a><a href="#sec-settings">其他设置</a></nav>
<div class="card" id="sec-stats"><b>📊 使用统计</b> <span class="sec-note">每 30 秒自动刷新。谁在用、用多少次、谁在哪一步失败、什么原因，都在这里；失败条目带自动分析原因和一段可直接发给买家的话术，点「复制回复」就能用。</span><div id="statsBox" style="margin-top:10px"></div><div id="buyerBox" style="margin-top:12px"></div><div id="failBox" style="margin-top:12px"></div></div>
<div class="card" id="sec-cards"><b>批量生成年卡</b>（未激活不过期，首次激活起365天）<br><br>数量 <input id="n" type="number" value="10" style="width:70px"> 备注 <input id="note" placeholder="如：小红书店铺批次1"> 档位 <select id="genTier"><option value="all">通用版</option><option value="cn">国内版</option><option value="global">海外版</option></select> <button onclick="gen()">生成</button>
<p><button onclick="exp()">导出数据JSON备份</button> <label style="display:inline-block;border:1px solid #e0e0d9;background:#fff;color:#2e3138;padding:8px 16px;border-radius:999px;cursor:pointer;font-size:14px">导入数据JSON<input type="file" id="imp" style="display:none" onchange="impF(this)"></label></p>
<pre id="newKeys" style="white-space:pre-wrap"></pre></div>
<div class="card"><b>卡密列表</b><div id="list"></div></div>
<div class="card" id="sec-platforms"><b>平台状态</b> <span class="sec-note">每个平台贴一条分享链接点「测试」，服务器会真跑一次解析（会消耗少量解析额度）；结果和备注都存在云端，重启不丢。状态不对时先看详情，再去对应通道处理。</span><div id="plats" style="margin-top:10px"></div></div>
<div class="card" id="sec-settings"><b>版本更新弹窗</b> <span class="sec-note">发布新版指令后：把版本号改大、填更新说明和新版 iCloud 链接保存。旧版买家每次运行时会收到更新提示，直到换上新版为止（新版指令里写死的版本号要和这里一致）。</span><br><br>最新版本号 <input id="cfgVer" type="number" style="width:80px"> 更新链接 <input id="cfgUrl" placeholder="新版指令的 iCloud 链接" style="width:320px"><br><br><textarea id="cfgNote" rows="4" style="width:100%;box-sizing:border-box" placeholder="更新说明，如：本次更新：1. 新增 XX；2. 修复 XX"></textarea><br><button onclick="saveCfg()">保存更新设置</button> <span id="cfgTip" class="sec-note"></span></div>
<div class="card" id="sec-orders"><b>🛒 购买订单</b> <span class="sec-note">买家在购买页 /buy 下单、用微信/支付宝扫码或 PayPal 付款并点「我已付款」后（订单上会标出付款方式，去对应渠道核对到账），这个页面开着就会响铃并闪标题提醒；点「发卡」服务器自动生成一张新卡发给买家，你不用复制、不用手打卡密。</span><br><br>售价：国内版 ¥ <input id="buyPriceCn" type="number" style="width:70px"> 海外版 ¥ <input id="buyPriceGlobal" type="number" style="width:70px"> 通用版 ¥ <input id="buyPriceAll" type="number" style="width:70px"> <label><input type="checkbox" id="buyEnabled"> 启用购买</label> <label><input type="checkbox" id="muteChk"> 静音</label><br><br>微信收款码 <input type="file" id="buyQrFile" accept="image/*" onchange="qrPick(this)"> <button onclick="qrClear()">清除收款码</button><br><img id="buyQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #e7e7e2;border-radius:12px;margin-top:8px"><br>支付宝收款码 <input type="file" id="buyAliQrFile" accept="image/*" onchange="aliQrPick(this)"> <button onclick="aliQrClear()">清除收款码</button><br><img id="buyAliQrPrev" style="display:none;width:140px;height:140px;object-fit:contain;border:1px solid #e7e7e2;border-radius:12px;margin-top:8px"><br>PayPal 收款链接 <input id="buyPaypal" placeholder="如 https://www.paypal.com/paypalme/你的名" style="width:320px"><br><br>指令下载链接（iCloud） <input id="buyShortcut" placeholder="如 https://www.icloud.com/shortcuts/…" style="width:320px"> <span class="sec-note">买家付款、你发卡后，订单页会出现「添加快捷指令」按钮，买家点它就能装指令</span><br><br>订单推送 SendKey（Server酱） <input id="buyPushKey" type="password" placeholder="填 Server酱 SendKey，新订单/待发卡推送到你微信" style="width:320px"> <button onclick="pushTest()">发送测试推送</button> <span id="pushTip" class="sec-note"></span><br><span class="sec-note">先填好 SendKey 点「保存购买设置」，再点「发送测试推送」确认微信能收到；不填就不推送（本页响铃提醒照常）。</span><br><br><button onclick="saveBuyCfg()">保存购买设置</button> <span id="buyCfgTip" class="sec-note"></span><br><br><input id="ordSearch" placeholder="🔍 搜订单号 / 买家备注 / 状态" style="width:280px" oninput="filterOrders()"><div id="ordersBox" style="margin-top:12px"></div></div>
<div class="card"><b>买家问题反馈</b> <button onclick="fbClear()" style="float:right">清空</button><div id="fbs" style="margin-top:10px"></div></div>
<div class="card" id="sec-failures"><b>🧯 解析失败记录</b> <span class="sec-note">买家解析失败会自动记在这里（只记真正解析坏了的；档位拦截、小红书、卡的问题不记）</span> <button onclick="pfClear()" style="float:right">清空失败记录</button><div id="pfs" style="margin-top:10px"></div></div></div>
<script>
async function api(u,o={}){const r=await fetch(u,{headers:{'Content-Type':'application/json'},...o});return r.json()}
async function login(){const d=await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:pw.value})});if(d.ok){loginBox.style.display='none';main.style.display='block';refresh();loadPlats();loadCfg();loadOrders(true);startOrdPoll();loadStats();startStatsPoll()}else alert(d.error||'口令错误')}
async function loadCfg(){const d=await api('/api/admin/app-config');if(d.ok&&d.config){cfgVer.value=d.config.latestVer||0;cfgUrl.value=d.config.updateUrl||'';cfgNote.value=d.config.updateNote||''}}
async function saveCfg(){const d=await api('/api/admin/app-config',{method:'POST',body:JSON.stringify({latestVer:+cfgVer.value||0,updateUrl:cfgUrl.value.trim(),updateNote:cfgNote.value})});cfgTip.textContent=d.ok?'已保存 ✅ 买家下次运行旧版就会看到更新提示':'保存失败';if(d.ok)setTimeout(()=>cfgTip.textContent='',4000)}
async function refresh(){const d=await api('/api/admin/cards');list.innerHTML='<table><tr><th>卡密</th><th>档位</th><th>备注</th><th>状态</th><th>激活</th><th>到期</th><th>剩余</th><th>次数</th><th>操作</th></tr>'+d.cards.map(c=>'<tr><td>'+c.key+'</td><td>'+({cn:'国内版',global:'海外版'}[c.tier]||'通用版')+'</td><td>'+(c.note||'')+'</td><td>'+(c.status==='revoked'?'已作废':!c.activatedAt?'未激活':(c.daysLeft===0?'已过期':'使用中'))+'</td><td>'+(c.activatedAt||'-')+'</td><td>'+(c.expiresAt||'-')+'</td><td>'+(c.daysLeft==null?'-':c.daysLeft+'天')+'</td><td>'+c.useCount+'</td><td><button onclick="rev(\\''+c.key+'\\')">'+(c.status==='revoked'?'恢复':'作废')+'</button>'+(c.activatedAt&&c.deviceId?' <button onclick="unb(\\''+c.key+'\\')">解绑</button>':'')+'</td></tr>').join('')+'</table>'}
async function gen(){const d=await api('/api/admin/generate',{method:'POST',body:JSON.stringify({count:+n.value,note:note.value,tier:genTier.value})});newKeys.textContent=d.keys.join('\\n');refresh()}
async function rev(k){await api('/api/admin/revoke',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function unb(k){if(!confirm('解绑这张卡的设备？解绑后买家可在任意设备上重新激活，到期日不变。'))return;await api('/api/admin/unbind',{method:'POST',body:JSON.stringify({key:k})});refresh()}
async function exp(){const d=await api('/api/admin/export');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='media-saver-backup.json';a.click()}
function impF(i){const f=i.files[0];f.text().then(async t=>{await api('/api/admin/import',{method:'POST',body:t});alert('导入完成，请用原口令重新登录');location.reload()})}
async function loadPlats(){const d=await api('/api/admin/platforms');plats.innerHTML='<table><tr><th>平台</th><th>通道</th><th>状态</th><th>上次测试</th><th>测试（粘贴链接）</th><th>问题备注</th></tr>'+d.platforms.map(p=>{const s=p.status;const st=p.off?'🚫 不提供':(!s||!s.at?'⚪ 未测试':(s.ok?'✅ 正常':'❌ 异常'));const tc=p.off?'<span style="color:#8a8f98">已关闭，不用测</span>':'<input id="tu-'+p.id+'" placeholder="粘贴该平台分享链接" style="width:160px"> <button id="tb-'+p.id+'" onclick="testP(\\''+p.id+'\\')">测试</button>';const det=s&&s.detail?'<br><span style="color:#8a8f98">'+s.detail+'</span>':'';const note=s&&s.note?s.note.replace(/"/g,'&quot;'):'';return '<tr><td>'+p.name+'</td><td>'+p.channel+'</td><td>'+st+det+'</td><td>'+(s&&s.at?s.at.replace('T',' ').slice(0,16):'-')+'</td><td>'+tc+'</td><td><input id="pn-'+p.id+'" value="'+note+'" placeholder="记录问题" style="width:140px"> <button onclick="saveNote(\\''+p.id+'\\')">存</button></td></tr>'}).join('')+'</table>';fbs.innerHTML=d.feedback.length?d.feedback.map(f=>'<div style="border-bottom:1px solid #f0f0ec;padding:10px 0;font-size:13px;color:#3a3d42;line-height:1.65">'+(f.at||'').replace('T',' ').slice(0,16)+' ｜ 卡 '+(f.card||'')+'<br><span style="color:#3b82c4">'+(f.url||'')+'</span>'+(f.note?'<br>买家备注：'+f.note:'')+'</div>').join(''):'<span style="color:#8a8f98;font-size:13px">暂无反馈。快捷指令后续加「反馈问题」入口后，买家报的坏链接会出现在这里；你也可以自己在上面逐个平台测试。</span>';pfData=d.parseFailures||[];var pmap={};d.platforms.forEach(function(p){pmap[p.id]=p.name});pfs.innerHTML=pfData.length?pfData.map(function(f,i){var t='';try{t=new Date(f.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){t=f.at||''}return '<div style="border-bottom:1px solid #f0f0ec;padding:10px 0;font-size:13px;color:#3a3d42;line-height:1.65">'+t+' ｜ '+(pmap[f.platform]||f.platform||'')+' ｜ 卡尾 '+(f.card||'')+'<br><span class="err-chip">'+escH(f.error||'')+'</span><br><span style="color:#3b82c4">'+escH(f.url||'')+'</span> <button onclick="cpPf('+i+')">复制链接</button></div>'}).join(''):'<span style="color:#8a8f98;font-size:13px">暂无解析失败记录。买家解析失败（通道报错、链接失效等）会自动记到这里，方便你发现哪个平台坏了。</span>'}
async function testP(id){const inp=document.getElementById('tu-'+id);const url=(inp.value||'').trim();if(!url)return alert('先粘贴一条该平台的分享链接');const btn=document.getElementById('tb-'+id);btn.textContent='测试中…';btn.disabled=true;const d=await api('/api/admin/test-parse',{method:'POST',body:JSON.stringify({url})});btn.disabled=false;if(!d.ok)alert(d.error||'测试失败');loadPlats()}
async function saveNote(id){const v=document.getElementById('pn-'+id).value;await api('/api/admin/platform-note',{method:'POST',body:JSON.stringify({platform:id,note:v})});loadPlats()}
async function fbClear(){if(!confirm('清空全部买家反馈？'))return;await api('/api/admin/feedback-clear',{method:'POST',body:'{}'});loadPlats()}
var pfData=[];
function cpPf(i){var u=(pfData[i]||{}).url||'';if(!u)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u)}else{var ta=document.createElement('textarea');ta.value=u;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
async function pfClear(){if(!confirm('清空全部解析失败记录？'))return;await api('/api/admin/clear-parse-failures',{method:'POST',body:'{}'});loadPlats()}
var statFailData=[];var statsTimer=null;
function startStatsPoll(){if(statsTimer)return;statsTimer=setInterval(loadStats,30000)}
function cpReply(i){var t=(statFailData[i]||{}).reply||'';if(!t)return;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t)}else{var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(ta)}}
async function loadStats(){try{const d=await api('/api/admin/stats');if(!d.ok)return;const t=d.totals;const cell=function(v,l){return '<div class="stat-tile"><div class="stat-num">'+v+'</div><div class="stat-lab">'+l+'</div></div>'};
statsBox.innerHTML='<div style="display:flex;flex-wrap:wrap;gap:10px">'+cell(t.users,'累计用户')+cell(t.devices,'设备数')+cell(t.runs,'总解析人次')+cell(t.todayUsers,'今日使用人数')+cell(t.todayRuns,'今日人次')+cell(t.active24hUsers,'24h 活跃')+cell((t.avgParseMs/1000).toFixed(2)+' 秒','平均解析耗时')+cell(t.parseSuccessRate+'%','解析成功率')+'</div>';
buyerBox.innerHTML=d.perBuyer.length?'<b style="font-size:15px;color:#111">买家使用明细</b><table><tr><th>买家</th><th>卡</th><th>设备</th><th>解析次数</th><th>保存成功</th><th>失败</th><th>保存平台</th><th>最近使用</th></tr>'+d.perBuyer.map(function(p){var lt='';try{lt=new Date(p.lastAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){lt=p.lastAt||''}return '<tr><td>'+escH(p.note||'')+'</td><td>…'+escH(String(p.card||'').slice(-4))+'</td><td>'+escH(String(p.deviceId||'').slice(0,18))+'</td><td>'+p.runs+'</td><td>'+p.saves+'</td><td>'+p.failures+'</td><td>'+(p.platforms&&p.platforms.length?p.platforms.map(function(x){return escH(x.name)+'×'+x.count}).join(' · '):'—')+'</td><td>'+lt+'</td></tr>'}).join('')+'</table>':'<span style="color:#8a8f98;font-size:13px">暂无使用记录。买家运行指令后，这里会实时出现。</span>';
statFailData=d.failures||[];
failBox.innerHTML=statFailData.length?'<b style="font-size:15px;color:#111">🧯 失败记录（含原因分析）</b>'+statFailData.map(function(f,i){var lt='';try{lt=new Date(f.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}catch(e){lt=f.at||''}return '<div style="border-bottom:1px solid #f0f0ec;padding:13px 0;font-size:13px;color:#3a3d42;line-height:1.65"><span style="color:#8a8f98">'+lt+'</span> ｜ '+escH(f.note||'买家')+'（卡尾 '+escH(String(f.card||'').slice(-4))+'）｜ 设备 '+escH(String(f.deviceId||'').slice(0,18))+'<br>平台：'+escH(f.platformName||f.platform||'-')+' ｜ 步骤：'+escH(f.step||'-')+(f.source==='client'?' ｜ 来源：指令端上报':'')+'<br><span class="err-chip">'+escH(f.error||'')+'</span><br>原因分析：<span class="cause-chip">'+escH(f.cause||'')+'</span><div class="reply-box">建议回复：'+escH(f.reply||'')+'</div><button style="margin-top:8px" onclick="cpReply('+i+')">复制回复</button></div>'}).join(''):'<span style="color:#8a8f98;font-size:13px">暂无失败记录。</span>'}catch(e){}}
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
async function saveBuyCfg(){const d=await api('/api/admin/buy-config',{method:'POST',body:JSON.stringify({priceCn:+buyPriceCn.value,priceGlobal:+buyPriceGlobal.value,priceAll:+buyPriceAll.value,qrImg:buyQrData,aliQrImg:buyAliQrData,paypal:buyPaypal.value.trim(),shortcutUrl:buyShortcut.value.trim(),pushKey:buyPushKey.value.trim(),enabled:buyEnabled.checked})});buyCfgTip.textContent=d.ok?'已保存 ✅':'保存失败：'+(d.error||'');if(d.ok)setTimeout(()=>buyCfgTip.textContent='',4000)}
async function pushTest(){pushTip.textContent='发送中…';const d=await api('/api/admin/push-test',{method:'POST',body:'{}'});pushTip.textContent=d.ok?'测试推送已发送，去微信看看 ✅':'发送失败：'+(d.error||'');if(d.ok)setTimeout(()=>pushTip.textContent='',6000)}
async function loadOrders(first){const d=await api('/api/admin/orders');if(!d.ok)return;if(first){buyPriceCn.value=d.buyConfig.priceCn;buyPriceGlobal.value=d.buyConfig.priceGlobal;buyPriceAll.value=d.buyConfig.priceAll;buyEnabled.checked=!!d.buyConfig.enabled;buyQrData=d.buyConfig.qrImg||'';if(buyQrData){buyQrPrev.src=buyQrData;buyQrPrev.style.display='block'}buyAliQrData=d.buyConfig.aliQrImg||'';if(buyAliQrData){buyAliQrPrev.src=buyAliQrData;buyAliQrPrev.style.display='block'}buyPaypal.value=d.buyConfig.paypal||'';buyShortcut.value=d.buyConfig.shortcutUrl||'';buyPushKey.value=d.buyConfig.pushKey||''}
const stMap={pending:'🟡 待付款',paid:'🔵 待发卡',issued:'🟢 已发卡',cancelled:'⚫ 已作废'};
const cur={};d.orders.forEach(o=>{cur[o.orderNo]=o.status});
if(ordPrev){let hasNew=false;d.orders.forEach(o=>{if(!(o.orderNo in ordPrev))hasNew=true;else if(ordPrev[o.orderNo]!=='paid'&&o.status==='paid')hasNew=true});if(hasNew){beep();startFlash()}}
ordPrev=cur;
ordersBox.innerHTML=d.orders.length?'<table><tr><th>订单号</th><th>金额</th><th>买家备注</th><th>状态</th><th>下单时间</th><th>卡密</th><th>操作</th></tr>'+d.orders.map(o=>'<tr><td>'+o.orderNo+'</td><td>¥'+o.amount+'<br><span class="sec-note">'+({cn:'国内版',global:'海外版'}[o.tier]||'通用版')+'</span></td><td>'+escH(o.contact||'')+'</td><td>'+(stMap[o.status]||o.status)+(o.payMethod?'<br><span style="color:#3b82c4;font-size:12px">'+({wechat:'微信',alipay:'支付宝',paypal:'PayPal'}[o.payMethod]||o.payMethod)+'</span>':'')+'</td><td>'+(o.createdAt||'').replace('T',' ').slice(0,16)+'</td><td>'+(o.card||'-')+'</td><td>'+((o.status==='pending'||o.status==='paid')?'<button onclick="issueOrd(\\''+o.orderNo+'\\')">发卡</button> ':'')+(o.status!=='issued'&&o.status!=='cancelled'?'<button onclick="cancelOrd(\\''+o.orderNo+'\\')">作废</button>':'')+'</td></tr>').join('')+'</table>':'<span style="color:#8a8f98;font-size:13px">暂无订单。买家购买页地址是 /buy ，之后会放进快捷指令的购买入口。</span>';filterOrders()}
function filterOrders(){var inp=document.getElementById('ordSearch');if(!inp)return;var q=(inp.value||'').trim().toLowerCase();var rows=ordersBox.querySelectorAll('table tr');rows.forEach(function(r,i){if(i===0){r.style.display='';return}r.style.display=(!q||r.textContent.toLowerCase().indexOf(q)>=0)?'':'none'})}
async function issueOrd(no){if(!confirm('确定发卡？将自动生成一张新卡'))return;const d=await api('/api/admin/orders/issue',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'发卡失败');loadOrders(false);refresh()}
async function cancelOrd(no){if(!confirm('确定作废这个订单？'))return;const d=await api('/api/admin/orders/cancel',{method:'POST',body:JSON.stringify({orderNo:no})});if(!d.ok)alert(d.error||'作废失败');loadOrders(false)}
</script><script>(function(){try{var d=new Date();var el=document.getElementById('heroSub');if(el){var wk='日一二三四五六'.charAt(d.getDay());el.textContent=d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日 · 星期'+wk+' · 媒体保存快捷指令 · 卡密后台'}var bar=document.getElementById('tabbar');if(bar){var as=bar.querySelectorAll('a');as.forEach(function(a){a.addEventListener('click',function(){as.forEach(function(x){x.classList.remove('on')});a.classList.add('on')})})}}catch(e){}})();</script></body></html>`;

// ===== 购买页（v8.7 上线，v8.8 起三种付款）：买家在 /buy 下单 → 订单页选微信/支付宝扫码或 PayPal 付款 → 点「我已付款」（带 payMethod）
// → 卖家后台一键「发卡」（服务器自动生成新卡）→ 买家订单页轮询自动显示卡密。卖家全程不复制不手打卡密。
const BUY_STYLE = '*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;margin:0;background:#eef3fb;color:#2b2f36;min-height:100vh}.blob{position:fixed;border-radius:50%;filter:blur(55px);opacity:.55;z-index:0;pointer-events:none}.b1{width:260px;height:260px;background:#ffd9a0;top:-90px;left:-80px}.b2{width:230px;height:230px;background:#bfe3ff;top:16%;right:-90px}.b3{width:210px;height:210px;background:#ddd6ff;bottom:-70px;left:-60px}.b4{width:170px;height:170px;background:#e9f6ba;bottom:22%;right:-70px}.wrap{max-width:560px;margin:0 auto;padding:26px 16px 44px;position:relative;z-index:1}.card{background:#fff;border-radius:20px;padding:24px 22px;border:1px solid rgba(228,234,242,.9);box-shadow:0 2px 6px rgba(90,110,160,.05),0 18px 40px rgba(90,110,160,.07);margin-bottom:18px}h1{font-size:23px;margin:0 0 6px;line-height:1.35;color:#1b1e24;letter-spacing:-.01em}.grad{color:#1b1e24}.tagline{color:#5b6472;font-size:14px;line-height:1.7}.price{font-size:34px;font-weight:800;margin:8px 0 2px;color:#1b1e24}.price small{font-size:14px;color:#8b93a3;font-weight:400}.chips{margin:14px 0 0}.chip{display:inline-block;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;font-weight:600;color:#3c4350}.chip:nth-child(4n+1){background:#ffe7c4}.chip:nth-child(4n+2){background:#d8ecff}.chip:nth-child(4n+3){background:#e6e1ff}.chip:nth-child(4n+4){background:#eef7cf}.sect{font-size:16px;font-weight:800;margin:0 0 12px;color:#1b1e24}.sect::before{content:"";display:inline-block;width:9px;height:9px;border-radius:3.5px;margin-right:9px;vertical-align:1px;background:linear-gradient(135deg,#ffb37b,#ff8f6b)}.pchips{margin:2px 0 0}.pchip{display:inline-block;border-radius:999px;padding:6px 13px;font-size:13px;margin:0 7px 9px 0;font-weight:600;color:#3c4350}.pchip:nth-child(4n+1){background:#ffe7c4}.pchip:nth-child(4n+2){background:#d8ecff}.pchip:nth-child(4n+3){background:#e6e1ff}.pchip:nth-child(4n+4){background:#eef7cf}.steps4{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:2px 0 14px}.stp{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#3c4350;background:#f4f7fb;border-radius:999px;padding:5px 12px 5px 6px}.stp i{font-style:normal;background:#17181c;color:#fff;width:19px;height:19px;border-radius:50%;text-align:center;line-height:19px;font-size:11.5px}.sarr{color:#b6bfcc;font-weight:700;font-size:13px}.step{display:flex;gap:12px;margin-bottom:14px}.step:last-child{margin-bottom:0}.sno{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:#17181c;color:#fff;font-size:14px;font-weight:700;text-align:center;line-height:26px}.stx{font-size:14px;line-height:1.65;color:#4b5563;padding-top:2px}.stx b{color:#1b1e24}.btn{display:block;width:100%;text-align:center;background:#17181c;color:#fff;border:0;font-size:17px;font-weight:700;padding:15px;border-radius:999px;margin:18px 0 10px;cursor:pointer;box-shadow:0 8px 20px rgba(23,24,28,.18);text-decoration:none;font-family:inherit}.btn:disabled{background:#cfd4dc;box-shadow:none}.tip{color:#8b93a3;font-size:13px;line-height:1.75}.tip a{color:#3b82c4;font-weight:600}.oversea{background:#fff6e8;border:1px solid #ffe1ae;border-radius:16px;padding:12px 15px;font-size:13px;line-height:1.75;color:#7a5b12;margin:14px 0}.oversea a{color:#b97e0a;font-weight:700}input{width:100%;font-size:16px;padding:13px 15px;border:1.5px solid #dde4ee;border-radius:14px;background:#fbfcfe;outline:none;font-family:inherit}input:focus{border-color:#a9c3f2;background:#fff;box-shadow:0 0 0 3px rgba(120,160,240,.18)}.qr{display:block;width:240px;height:240px;object-fit:contain;margin:14px auto;border:1px solid #e4eaf2;border-radius:16px;background:#fff}.ono{font-size:13px;color:#8b93a3}.amt{font-size:20px;font-weight:800;margin-top:4px;color:#1b1e24}.keybox{font-size:21px;font-weight:800;letter-spacing:1px;background:linear-gradient(135deg,#e9e4ff,#d9ecff);border:2px dashed #b8a9ff;border-radius:16px;padding:18px;text-align:center;word-break:break-all;margin:14px 0;color:#1b1e24}.st{font-size:16px;font-weight:800;margin:12px 0 8px;color:#1b1e24}.pmrow{display:flex;gap:8px;margin:14px 0}.pm{flex:1;padding:12px 0;font-size:15px;border-radius:999px;border:1.5px solid #dde4ee;background:#fff;color:#4b5563;cursor:pointer;font-weight:600;font-family:inherit}.pm.on{border-color:#17181c;background:#17181c;color:#fff;font-weight:700;box-shadow:0 6px 16px rgba(23,24,28,.2)}.faq{border-top:1px solid #eef1f6;padding:13px 2px}.faq:last-child{border-bottom:1px solid #eef1f6}.faq summary{cursor:pointer;font-size:14.5px;font-weight:700;color:#1b1e24;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px}.faq summary::-webkit-details-marker{display:none}.faq summary::after{content:"+";font-size:18px;font-weight:600;color:#8b93a3;flex:0 0 auto}.faq[open] summary::after{content:"\2013"}.fa{font-size:13.5px;line-height:1.75;color:#5b6472;padding-top:8px}.fq{font-size:14px;font-weight:700;color:#1b1e24;margin:16px 0 4px}.fq:first-of-type{margin-top:0}.foot{text-align:center;color:#8b93a3;font-size:13px;line-height:2.1}.foot a{color:#3b82c4;font-weight:600;text-decoration:none}.prog{display:flex;align-items:flex-start;margin:18px 0 4px}.pdot{flex:0 0 auto;text-align:center;width:64px}.pdot .c{display:block;width:28px;height:28px;margin:0 auto;border-radius:50%;background:#e8edf4;color:#8b93a3;font-size:14px;font-weight:700;line-height:28px}.pdot .t{display:block;font-size:12px;color:#8b93a3;margin-top:5px}.pdot.done .c{background:#17181c;color:#fff}.pdot.done .t{color:#1b1e24;font-weight:700}.pdot.now .c{background:#fff;border:2px solid #17181c;color:#17181c;line-height:24px}.pdot.now .t{color:#1b1e24;font-weight:700}.pline{flex:1;height:2px;background:#e8edf4;margin-top:13px}.pline.done{background:linear-gradient(90deg,#ffb37b,#8fc9ff)}.hint{background:#eef5ff;border:1px solid #cfe4ff;border-radius:14px;padding:11px 14px;font-size:13px;line-height:1.7;color:#33506e;margin:12px 0}.wa{display:inline-block;background:linear-gradient(92deg,#25d366,#1eb85c);color:#fff;font-weight:700;font-size:14px;padding:9px 20px;border-radius:999px;text-decoration:none;box-shadow:0 6px 16px rgba(37,211,102,.3)}.foot a.wa{color:#fff}.wxmask{position:fixed;inset:0;background:rgba(27,30,36,.5);z-index:60;display:none;align-items:center;justify-content:center;padding:22px}.wxmask.open{display:flex}.wxbox{background:#fff;border-radius:22px;padding:26px 22px 20px;max-width:360px;width:100%;text-align:center;box-shadow:0 18px 44px rgba(60,80,140,.28)}.wxtitle{font-size:18px;font-weight:800;color:#1b1e24}.wxid{font-size:21px;font-weight:800;letter-spacing:.5px;border:2px dashed #b8a9ff;background:linear-gradient(135deg,#f2efff,#e8f2ff);border-radius:14px;padding:13px 10px;margin:14px 0 12px;word-break:break-all;color:#1b1e24;cursor:pointer}.wxsteps{text-align:left;font-size:14px;line-height:1.95;color:#4b5563;background:#f5f8fc;border-radius:12px;padding:10px 14px}.tiers{display:flex;gap:12px;margin:16px 0 14px}.tier{flex:1;border:2px solid #e4eaf2;border-radius:18px;padding:15px 14px;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;gap:9px;background:#fff;transition:border-color .15s,box-shadow .15s}.tier[data-t="all"]{background:linear-gradient(150deg,#fff3da,#ffe9ef)}.tier.on{border-color:#17181c;box-shadow:0 10px 24px rgba(90,110,160,.13)}.tier .tn{font-weight:800;font-size:15.5px;color:#1b1e24;line-height:1.35}.tier .td{font-size:12.5px;color:#5b6472;line-height:1.65}.tier .tp{font-size:23px;font-weight:800;color:#1b1e24;white-space:nowrap}.tier .rec{display:inline-block;background:#17181c;color:#fff;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;vertical-align:2px}@media (max-width:560px){.tiers{flex-direction:column}.tier{flex-direction:row;justify-content:space-between;align-items:center}.tier .tp{margin-left:10px}}';
// ===== 联系卖家：点按复制微信号 + 弹窗（购买页/订单页共用；弹窗与函数都放在订单页每 5 秒重渲染的 #box 之外，不会被冲掉）=====
const WX_MODAL = '<div class="wxmask" id="wxMask" onclick="if(event.target===this)wxClose()"><div class="wxbox"><div class="wxtitle">✅ 微信号已复制</div><div class="wxid" onclick="wxSel(this)">Yelan516_</div><div class="wxsteps">打开微信 → 点右上角 <b>＋</b> → 添加朋友 → 粘贴搜索添加</div><button class="btn" style="margin:16px 0 6px" onclick="wxClose()">关闭</button><div class="tip">加不上？试试<a href="https://vlink.cc/yelan" target="_blank" rel="noopener">备用联系页</a></div></div></div>';
const WX_JS = 'function wxCopy(){var t="Yelan516_";function open(){document.getElementById("wxMask").classList.add("open")}function fb(){var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}document.body.removeChild(ta);open()}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(open).catch(fb)}else fb()}'
  + 'function wxClose(){document.getElementById("wxMask").classList.remove("open")}'
  + 'function wxSel(el){try{var r=document.createRange();r.selectNodeContents(el);var s=window.getSelection();s.removeAllRanges();s.addRange(r)}catch(e){}}';
function buyPageHtml() {
  normalizeData();
  const cfg = data.buyConfig;
  const tierCard = (t, name, desc, price) => '<div class="tier' + (t === 'all' ? ' on' : '') + '" data-t="' + t + '" onclick="selTier(this)"><div><div class="tn">' + name + (t === 'all' ? ' <span class="rec">主推</span>' : '') + '</div><div class="td">' + desc + '</div></div><div class="tp">¥' + price + '</div></div>';
  const tiersHtml = '<div class="tiers">' + tierCard('cn', '🇨🇳 国内版', '国内 9 个平台<br>抖音 · 快手 · B站 · 微博 · 西瓜等', cfg.priceCn) + tierCard('global', '🌍 海外版', '海外 13 个平台<br>YouTube · TikTok · Instagram 等', cfg.priceGlobal) + tierCard('all', '👑 通用版', '国内 + 海外全部 22 个平台<br>一次到位，不用补差价', cfg.priceAll) + '</div>';
  const offNote = !cfg.enabled
    ? '<div class="tip" style="color:#c60">卖家正在设置收款方式：可以先下单，订单页会引导你联系卖家付款。</div>'
    : (!cfg.qrImg && !cfg.aliQrImg && !cfg.paypal ? '<div class="tip" style="color:#c60">收款方式待卖家设置：下单后请按订单页提示联系卖家付款。</div>' : '');
  const blobs = '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>';
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>购买 · LU 保存助手年卡</title><style>' + BUY_STYLE + '</style></head><body>' + blobs + '<div class="wrap">'
    + '<div class="card">'
    + '<h1 class="grad">📲 LU 保存助手 · 年卡版</h1>'
    + '<div class="tagline">一键保存海内外平台的图片、视频到相册，平台公开最高清画质。仅保存自己或已获授权的内容。</div>'
    + '<div class="chips"><span class="chip">📅 激活起 365 天</span><span class="chip">💤 未激活不过期</span><span class="chip">📱 一卡一设备</span><span class="chip">🔄 更新不用重新激活</span></div>'
    + '</div>'
    + '<div class="card"><div class="sect">✨ 能保存哪些平台</div>'
    + '<div class="pchips"><span class="pchip">YouTube</span><span class="pchip">Instagram</span><span class="pchip">TikTok</span><span class="pchip">Facebook</span><span class="pchip">X</span><span class="pchip">Threads</span><span class="pchip">Pinterest</span><span class="pchip">Vimeo</span><span class="pchip">Twitch</span><span class="pchip">Snapchat</span><span class="pchip">Likee</span><span class="pchip">Reddit</span><span class="pchip">Lemon8</span><span class="pchip">抖音</span><span class="pchip">快手</span><span class="pchip">哔哩哔哩</span><span class="pchip">微博</span><span class="pchip">西瓜视频</span><span class="pchip">今日头条</span><span class="pchip">皮皮虾</span><span class="pchip">知乎</span><span class="pchip">公众号图文</span></div>'
    + '<div class="tip" style="margin-top:6px">复制帖子链接，运行指令即可保存。</div></div>'
    + '<div class="card"><div class="sect">🛒 下单</div>'
    + '<div class="steps4"><span class="stp"><i>1</i>选版本</span><span class="sarr">›</span><span class="stp"><i>2</i>填联系方式下单</span><span class="sarr">›</span><span class="stp"><i>3</i>付款后点「我已付款」</span><span class="sarr">›</span><span class="stp"><i>4</i>本页拿卡</span></div>'
    + ''
    + ''
    + '<div class="oversea">🌍 海外买家：个人收款码可能收不了境外银行卡，订单页建议选 <b>PayPal</b>；付不了再 <a href="javascript:void(0)" onclick="wxCopy()">联系卖家</a>。</div>'
    + offNote
    + tiersHtml
    + '<div class="tip" style="margin:4px 0 12px">🌐 海外平台保存时手机需直连海外网络，国内网络通常连不上或很慢；国内平台不受影响。</div>'
    + '<input id="contact" placeholder="微信号/备注，方便联系（选填）" maxlength="100">'
    + '<button class="btn" id="go" onclick="createOrder()">立即下单</button>'
    + '<div class="tip">保存好订单号——它是查看卡密的唯一凭证；卖家确认收款后几分钟内发卡。</div>'
    + '</div>'
    + '<div class="card"><div class="sect">🔍 查找我的订单</div>'
    + '<input id="lkNo" placeholder="订单号，如 LU20261202-XXXXXX" maxlength="30" style="margin-bottom:10px">'
    + '<input id="lkContact" placeholder="下单时填的联系方式（微信号/备注）" maxlength="100">'
    + '<button class="btn" onclick="lookupOrder()">查询订单</button>'
    + '<div id="lkRes"></div>'
    + '<div class="tip">订单号 + 下单联系方式，即可找回订单页和卡密。</div></div>'
    + '<div class="card"><div class="sect">📖 下单前必看 · 常见问题</div>'
    + '<details class="faq"><summary>📌 下单前必看</summary><div class="fa">选对版本：国内版只存国内平台、海外版只存海外平台、通用版全都可以。海外平台保存时手机需能直连海外网络。一卡一设备；卡密激活起 365 天，未激活不过期。</div></details>'
    + '<details class="faq"><summary>买完怎么激活？</summary><div class="fa">把订单页的卡密粘贴到快捷指令顶部输入框，运行一次即激活，之后不用再填。</div></details>'
    + '<details class="faq"><summary>国内网络能存 YouTube / Instagram 吗？</summary><div class="fa">解析在海外服务器完成，但保存时手机要直连海外平台，国内网络通常连不上或很慢，请在能正常访问这些平台的网络下使用；国内平台不受影响。</div></details>'
    + '<details class="faq"><summary>能存多长的视频？</summary><div class="fa">没有写死的时长上限；1 小时以上或几个 GB 的超大文件受手机性能和网络限制，可能保存失败。</div></details>'
    + '<details class="faq"><summary>指令更新了要重新激活吗？</summary><div class="fa">不用。按提示换上新版即可，卡密和到期时间不受影响。</div></details>'
    + '<details class="faq"><summary>一张卡能几台设备用？到期怎么办？</summary><div class="fa">一卡一设备，换设备联系卖家解绑后重新激活。到期后回本页重新下单续费，或联系卖家。</div></details>'
    + '</div>'
    + '<div class="foot"><a class="wa waGate" style="display:none" href="https://wa.me/qr/EFJ3YOGDCS3YI1" target="_blank" rel="noopener">💬 WhatsApp 联系卖家</a><br><a href="javascript:void(0)" onclick="wxCopy()">💁 联系卖家</a> · <a href="https://xhslink.com/m/4ZWouTOYhVU" target="_blank">🏪 卖家店铺</a><br>LU 保存助手 · 年卡版</div>'
    + '</div>' + WX_MODAL + '<script>'
    + 'var selT="all";function selTier(el){selT=el.getAttribute("data-t")||"all";var ts=document.querySelectorAll(".tier");for(var i=0;i<ts.length;i++)ts[i].classList.toggle("on",ts[i]===el)}'
    + 'async function createOrder(){var btn=document.getElementById("go");btn.disabled=true;btn.textContent="下单中…";try{var r=await fetch("/api/buy/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contact:document.getElementById("contact").value,tier:selT})});var d=await r.json();if(d.ok&&d.orderNo){location.href="/buy/"+d.orderNo}else{alert(d.error||"下单失败，请重试");btn.disabled=false;btn.textContent="立即下单"}}catch(e){alert("网络异常，请重试");btn.disabled=false;btn.textContent="立即下单"}}'
    + 'async function lookupOrder(){var res=document.getElementById("lkRes");res.innerHTML="<div class=\\"tip\\">查询中…</div>";try{var r=await fetch("/api/buy/lookup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderNo:document.getElementById("lkNo").value,contact:document.getElementById("lkContact").value})});var d=await r.json();if(d.ok){var st={pending:"待付款",paid:"已付款待发卡",issued:"已发卡",cancelled:"已作废"}[d.status]||d.status;var h="<div class=\\"tip\\" style=\\"color:#2c7a3f;font-weight:600\\">✅ 找到订单 · 状态："+st+"</div>";if(d.status!=="cancelled")h+="<a class=\\"btn\\" href=\\""+d.url+"\\">打开我的订单页</a>";res.innerHTML=h}else{res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">"+(d.error||"没找到这个订单，请检查订单号和联系方式，或联系卖家")+"</div>"}}catch(e){res.innerHTML="<div class=\\"tip\\" style=\\"color:#c60\\">网络异常，请重试</div>"}}'
    + 'function waGate(){try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";var lg=(navigator.language||"").toLowerCase();var dom=(tz==="Asia/Shanghai"||tz==="Asia/Chongqing")&&lg.indexOf("zh")===0;var els=document.querySelectorAll(".waGate");for(var i=0;i<els.length;i++)els[i].style.display=dom?"none":""}catch(e){}}waGate();' + WX_JS
    + '</' + 'script></body></html>';
}
function orderPageHtml(o) {
  normalizeData();
  const cfg = data.buyConfig;
  const state = { orderNo: o.orderNo, amount: o.amount, tier: normTier(o.tier), tierLabel: tierLabel(o.tier), status: o.status, card: o.status === 'issued' ? (o.card || '') : '', qrImg: cfg.qrImg || '', aliQrImg: cfg.aliQrImg || '', paypal: cfg.paypal || '', shortcutUrl: cfg.shortcutUrl || '', enabled: !!cfg.enabled, payMethod: o.payMethod || '', sel: o.payMethod || 'wechat' };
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
    + 'h+=\'<div class="ono">订单号：\'+S.orderNo+\' · 版本：\'+S.tierLabel+\'</div><div class="amt">应付：¥\'+S.amount+\'</div>\';'
    + 'if(S.status==="pending"||S.status==="paid"){h+=\'<div style="margin-top:10px"><button class="pm" style="padding:8px 18px" onclick="copyOno()">📋 复制订单号</button></div><div class="tip" style="margin-top:8px">请截图保存本页；凭订单号 + 联系方式可在购买页找回卡密。</div>\'}'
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
    + 'h+=\'<button class="btn" onclick="markPaid()">我已付款</button><div class="hint">💡 付完款回到本页等卡密：卖家发卡后自动显示，<b>不要关闭本页</b>，不用刷新。</div>\'}'
    + 'else if(S.status==="paid"){h+=\'<div class="st">⏳ 已确认付款，等待卖家发卡</div>\';if(S.payMethod)h+=\'<div class="tip">付款方式：\'+({wechat:"微信",alipay:"支付宝",paypal:"PayPal"}[S.payMethod]||S.payMethod)+\'，卖家会到对应渠道核对到账。</div>\';h+=\'<div class="hint">💡 本页每 5 秒自动刷新，<b>不要关闭</b>；卡密出现后粘贴到快捷指令即可激活，订单号请保存好。</div>\'}'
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
      const rawTier = (b.tier === undefined || b.tier === null || b.tier === '') ? 'all' : String(b.tier);
      if (rawTier !== 'cn' && rawTier !== 'global' && rawTier !== 'all') return json(res, 400, { ok: false, error: '版本选择不正确，请重新选择' });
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
      recordUsage({ kind: 'activate', card: card.key, deviceId: card.deviceId, ok: true });
      return json(res, 200, { ok: true, deviceId: card.deviceId, activatedAt: card.activatedAt, expiresAt: card.expiresAt, daysLeft: daysLeftOf(card), message: `激活成功，年卡剩余 ${daysLeftOf(card)} 天` });
    }
    if (req.method === 'POST' && u.pathname === '/api/check') {
      const b = await readBody(req); const v = validateCard(b);
      if (v.error) return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null, expiresAt: v.expiresAt ?? null });
      if (!v.card.activatedAt) return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' });
      const out = { ok: true, expiresAt: v.card.expiresAt, daysLeft: daysLeftOf(v.card), latestVer: (data.appConfig && data.appConfig.latestVer) || 0, updateNote: (data.appConfig && data.appConfig.updateNote) || '', updateUrl: (data.appConfig && data.appConfig.updateUrl) || '', tier: normTier(v.card.tier), tierLabel: tierLabel(v.card.tier) };
      // 附带「更新口令」：更新中心把 LU 的自动口令（30 分钟轮换）发布在共享 Redis 的 uc:update-code:lu-saver，
      // 每次 check 都现读一次，指令把它显示在更新弹窗里给买家。读不到就不带这个字段，绝不影响验卡本身。
      if (USE_REDIS) {
        try {
          const raw = await redisCmd(['GET', 'uc:update-code:lu-saver']);
          if (raw) { const p = JSON.parse(raw); if (p && p.code) out.updateCode = String(p.code); }
        } catch (e) { /* 口令只是附加信息，读失败就省略 */ }
      }
      recordUsage({ kind: 'check', card: v.card.key, deviceId: b.deviceId || v.card.deviceId, ok: true });
      return json(res, 200, out);
    }
    if (req.method === 'POST' && u.pathname === '/api/parse') {
      const parseT0 = Date.now();
      const b = await readBody(req); const v = validateCard(b);
      const purl0 = String(b.url || '');
      const pPlat = purl0 ? platformOf(purl0).id : '';
      const pCard = v.card ? v.card.key : String(b.card || '');
      const pDev = b.deviceId || (v.card && v.card.deviceId) || '';
      if (v.error) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: v.error }); return json(res, v.code, { ok: false, error: v.error, daysLeft: v.daysLeft ?? null }); }
      if (!v.card.activatedAt) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '卡密尚未激活，请先激活' }); return json(res, 403, { ok: false, error: '卡密尚未激活，请先激活' }); }
      // 档位拦截：小红书拒绝优先（与 parseMedia 内一致）；再按卡档位判平台归属，越界直接拒绝，不调用任何解析通道（不花钱）
      const purl = purl0;
      if (/xiaohongshu\.com|xhslink\.com/i.test(purl)) { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: 'xiaohongshu', ok: false, ms: Date.now() - parseT0, error: '暂不支持小红书链接' }); return json(res, 422, { ok: false, error: '暂不支持小红书链接' }); }
      const ctier = normTier(v.card.tier), cchan = channelOfUrl(purl);
      if (ctier === 'cn' && cchan === 'global') { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); return json(res, 403, { ok: false, error: '该链接是海外平台，国内版不包含海外保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      if (ctier === 'global' && cchan === 'cn') { recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); return json(res, 403, { ok: false, error: '该链接是国内平台，海外版不包含国内保存；升级通用版即可使用，可联系卖家补差价换卡' }); }
      try {
        const r = await parseMedia(String(b.url || ''), String(b.farmat || ''));
        v.card.useCount++; v.card.lastUsedAt = new Date().toISOString(); saveData(data);
        recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: true, ms: Date.now() - parseT0 });
        const resp = { ok: true, media: r.media, daysLeft: daysLeftOf(v.card), expiresAt: v.card.expiresAt };
        if (r.text) resp.text = r.text; // 帖子正文（备忘录备份用）：没正文就不带这个字段，老版指令无感
        return json(res, 200, resp);
      } catch (e) {
        // 解析失败自动记录（断链侦测）：能走到这里的都是真正尝试过解析的失败（通道报错/业务错误/没返回可用媒体/质检全灭）。
        // 档位拦截、小红书拒绝、未激活/绑定/到期、无链接的坏请求都在前面 return 了，不会记进来。记录本身绝不影响响应。
        let loggedPf = false;
        try {
          const fu = String(b.url || '').trim();
          if (/^https?:\/\//i.test(fu)) {
            normalizeData();
            data.parseFailures.push({ at: new Date().toISOString(), platform: platformOf(fu).id, url: fu.slice(0, 500), error: String(e.message || e).slice(0, 200), card: String(v.card.key || '').slice(-4) });
            if (data.parseFailures.length > 200) data.parseFailures = data.parseFailures.slice(-200);
            saveData(data);
            loggedPf = true;
          }
        } catch {}
        recordUsage({ kind: 'parse', card: pCard, deviceId: pDev, platform: pPlat, ok: false, ms: Date.now() - parseT0, error: String(e.message || e), logged: loggedPf });
        return json(res, 422, { ok: false, error: e.message });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/feedback') {
      // 买家在快捷指令里反馈存不下来的链接；需有效卡，防灌水。卖家在后台「买家问题反馈」里看
      const b = await readBody(req); const v = validateCard(b);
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
          parseFailures: data.parseFailures.slice(-50).reverse(),
        });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/orders') {
        normalizeData();
        return json(res, 200, { ok: true, orders: data.orders.slice(-100).reverse(), buyConfig: data.buyConfig });
      }
      if (req.method === 'GET' && u.pathname === '/api/admin/stats') {
        return json(res, 200, computeStats());
      }
      const b = await readBody(req);
      if (u.pathname === '/api/admin/generate') {
        const keys = []; const n = Math.min(200, Math.max(1, +b.count || 1));
        for (let i = 0; i < n; i++) { const key = genKey(); data.cards.push({ key, tier: normTier(b.tier), note: b.note || '', createdAt: new Date().toISOString(), activatedAt: null, expiresAt: null, deviceId: null, status: 'active', useCount: 0, lastUsedAt: null }); keys.push(key); }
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
          data.appConfig = { latestVer: Math.max(0, parseInt(b.latestVer) || 0), updateNote: String(b.updateNote || '').slice(0, 1000), updateUrl: String(b.updateUrl || '').slice(0, 500) };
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
        const priceCn = cfgPrice(b.priceCn, data.buyConfig.priceCn, 15);
        const priceGlobal = cfgPrice(b.priceGlobal, data.buyConfig.priceGlobal, 19);
        const priceAll = cfgPrice(b.priceAll, data.buyConfig.priceAll, 29);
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

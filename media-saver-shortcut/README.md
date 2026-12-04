# 媒体保存快捷指令 · 卡密服务器

和知识库网站同一套部署方式（Node 零依赖）：

1. 先在后台思路上分清：这是**独立的一套卡**，和知识库的年卡不通用，不要混发。
2. GitHub 新建仓库 → 上传本文件夹的 `server.js` + `package.json` + **`lu-sleep.jpg` + `pikachu-sleep.jpg`**（⚠️ 两张吉祥物图片必须和 server.js 一起上传、放在同一目录，否则页面上的图片位会自动隐藏；图片经 `/assets/lu-sleep.jpg`、`/assets/pikachu-sleep.jpg` 由服务自身分发）
3. Render → New Web Service → 连仓库，Build Command 留空/默认，Start Command：`node server.js`，Free 版
4. 部署 Live 后打开 `https://你的地址/admin`，首次输入的口令即管理员口令
5. 在后台批量生成年卡（格式 `MS-XXXX-XXXX-XXXX`），发货时把卡密复制给买家并加买家备注
6. 把部署地址填进快捷指令蓝图里所有写「服务器」的地方
7. ⚠️ 免费版重启会丢 data.json，**定期在后台点「导出数据JSON」备份**，恢复时用「导入数据JSON」

接口（快捷指令调用）：
- `POST /api/activate` {card, deviceId} — 首次激活，起算 365 天并绑设备，返回 expiresAt / daysLeft
- `POST /api/check` {card, deviceId} — 验卡 + 倒计时，返回 daysLeft / expiresAt
- `POST /api/parse` {card, deviceId, url} — 验卡后解析链接，返回 media[{url,type}]
- `POST /api/feedback` {card, deviceId, url, note} — 买家反馈坏链接；新版可带 {step, error, platform} 上报失败步骤，进后台失败流并自动分析原因
- `GET /api/admin/stats`（需后台登录）— 使用统计：累计用户/设备/解析人次/今日与 24h 活跃/平均解析耗时/成功率、每位买家明细、合并失败记录（带原因分析 + 可复制的买家回复话术）。后台「📊 使用统计」区每 30 秒自动刷新。使用流水存 usageEvents（上限 2000 条），只做记录，不改变上面任何接口的响应格式。
- `GET /assets/lu-sleep.jpg` / `GET /assets/pikachu-sleep.jpg` — 吉祥物图片（LU 睡觉图只出现在买家页/更新页；皮卡丘只出现在后台，二者都别放错地方）。

页面配色：购买页 / 订单页 / 后台 / 更新页共 6 套配色主题（橙黄梦乡 / 粉紫青 / 薄荷绿 / 粉彩虹 / 618 糖果 / 天空蓝），每次打开页面随机一套，纯 CSS 变量切换，不存任何数据、不影响功能。

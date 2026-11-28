# 媒体保存快捷指令 · 卡密服务器

和知识库网站同一套部署方式（Node 零依赖）：

1. 先在后台思路上分清：这是**独立的一套卡**，和知识库的年卡不通用，不要混发。
2. GitHub 新建仓库 → 上传本文件夹的 `server.js` + `package.json`
3. Render → New Web Service → 连仓库，Build Command 留空/默认，Start Command：`node server.js`，Free 版
4. 部署 Live 后打开 `https://你的地址/admin`，首次输入的口令即管理员口令
5. 在后台批量生成年卡（格式 `MS-XXXX-XXXX-XXXX`），发货时把卡密复制给买家并加买家备注
6. 把部署地址填进快捷指令蓝图里所有写「服务器」的地方
7. ⚠️ 免费版重启会丢 data.json，**定期在后台点「导出数据JSON」备份**，恢复时用「导入数据JSON」

接口（快捷指令调用）：
- `POST /api/activate` {card, deviceId} — 首次激活，起算 365 天并绑设备，返回 expiresAt / daysLeft
- `POST /api/check` {card, deviceId} — 验卡 + 倒计时，返回 daysLeft / expiresAt
- `POST /api/parse` {card, deviceId, url} — 验卡后解析链接，返回 media[{url,type}]

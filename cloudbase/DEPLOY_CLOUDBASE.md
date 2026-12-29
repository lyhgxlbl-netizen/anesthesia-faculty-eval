# 腾讯云开发 CloudBase 免备案实时同步部署指南

本方案采用 **「GitHub Pages 前端页面 + 腾讯云开发 CloudBase HTTP 云函数（`aeval-api`）+ 文档数据库（DocDB）」** 混合架构：
- **无需购买域名、无需 ICP 备案、无需自建服务器、免信用卡**：腾讯云开发按量免费额度足以支撑科室 16 位带教老师与 17 位规培学员全年日常评估。
- **手机扫码直连**：所有手机与电脑通过 `fetch()` 访问 CloudBase HTTP 网关接口（不直接用浏览器打开网关网页），**完全不受 CloudBase 默认域名网页拦截提示限制**，国内微信扫码打开即可多人实时同步打分、自动汇总排名。

---

## 一、腾讯云控制台 4 步部署（约 5 分钟）

### 第 1 步：开通云开发 CloudBase（个人账号即可）
1. 登录 [腾讯云开发控制台](https://console.cloud.tencent.com/tcb)（用微信扫码注册/登录，个人实名即可，无需企业资质、无需钉钉阿里云）。
2. 新建一个云开发环境（建议选 **上海** 或 **广州** 地域，计费方式选按量计费/免费体验额度），记下你的 **环境 ID（如 `cloud1-xxxxxxxx`）**。
3. 在左侧菜单 **「数据库 → 文档型数据库」** 新建一个集合（Collection）：
   - 集合名称：`aeval_kv`
   - （可选安全建议）数据权限保持默认仅服务端可读写，前端所有请求都经过云函数 `aeval-api` 做工号/密码/利益回避校验后再落库。

### 第 2 步：部署云函数 `aeval-api`
1. 在左侧菜单 **「云函数」** 点击 **「新建云函数」**：
   - 函数类型：选择 **HTTP 云函数**（或普通云函数开启 HTTP 访问服务，本代码已同时兼容两种模式）
   - 函数名称：`aeval-api`
   - 运行环境：`Node.js 18.15`（或 `Node.js 20.x`）
   - 监听端口（若选 HTTP 云函数）：`9000`
2. 上传本仓库目录 [cloudbase/functions/aeval-api](functions/aeval-api) 内的代码（或打包 zip 上传 `index.js`、`core.js`、`storage.js`、`evidence.js`、`package.json`），勾选 **自动安装依赖**（安装 `@cloudbase/node-sdk`）。
3. 进入函数 **「函数配置 → 环境变量」**，添加以下环境变量：
   - `TCB_ENV_ID` = 你的环境 ID（如 `cloud1-xxxxxxxx`）
   - `CLOUDBASE_APIKEY` = 在控制台「环境 → 安全配置 → API Key」新建的凭证（CloudBase 官方要求 Node HTTP 云函数必须显式配置该凭证方可访问同环境数据库）
   - 若不用 API Key、而用腾讯云密钥：设置 `AEVAL_SECRET_ID` 与 `AEVAL_SECRET_KEY`。不要用 `TCB_SECRET_ID` / `TCB_SECRET_KEY`，这两个是平台保留名，控制台无法保存；下次按仓库部署会读不到密钥并 500。代码只从环境变量读取，不要把密钥写进仓库。已配置 `CLOUDBASE_APIKEY` 或平台注入的 `TENCENTCLOUD_SECRETID` 时，`AEVAL_SECRET_*` 不会覆盖它们。
   - `AEVAL_COLLECTION` = `aeval_kv`
   - （可选）`AEVAL_TOKEN_SECRET` = 任意 32 位以上随机字符串（不填也会自动在库内持久化生成）

### 第 3 步：开通 HTTP 访问服务与跨域安全域名
1. 在云开发环境 **「环境 → HTTP 访问服务」** 中添加路由规则：
   - 路径：`/aeval-api`
   - 关联资源：选择云函数 `aeval-api`
2. 进入 **「环境 → 安全配置 → 安全域名」**，将前端所在源站加入白名单：
   - 添加：`https://lyhgxlbl-netizen.github.io`
   - 若同时使用腾讯云静态网站托管，再添加：`https://<环境ID>.tcloudbaseapp.com` 以及自定义域名
3. 验证云函数是否就绪：复制你的 HTTP 访问地址，例如：
   `https://<你的默认域名>/aeval-api?action=health`
   用浏览器或 `curl` 访问返回 `{"ok":true,"service":"aeval-api",...,"rosterCount":16}` 即部署成功。

### 第 4 步：绑定前端系统（2 种方式任选其一）
- **方式 A（推荐，一次配置全科长期使用）**：
  1. 在云开发控制台复制最终得到的 HTTP 接口地址（如 `https://cloud1-xxx.service.tcloudbase.com/aeval-api`）。
  2. 把该地址发给我或填入 [docs/index.html](../../docs/index.html) 的 `DEFAULT_CLOUD_API_URL` 常量并推送部署，原二维码（`师资评价`）自动实时连云。
- **方式 B（免改代码，立即可测）**：
  1. 打开系统页面 [https://lyhgxlbl-netizen.github.io/anesthesia-faculty-eval/](https://lyhgxlbl-netizen.github.io/anesthesia-faculty-eval/)，点击右上角状态胶囊 **「本机离线模式」**。
  2. 粘贴 CloudBase HTTP 接口地址并点击 **「测试连通 → 保存并启用云端同步」**；或在网址后附加参数 `?api=https://你的接口地址` 生成专属链接。

---

## 一附、静态网站托管（国内手机加速打开页面）

可将本仓库 `docs/` 目录发布到腾讯云开发 **静态网站托管**，手机走国内 CDN，通常比 `github.io` 更快。页面使用相对路径，GitHub Pages 与 `*.tcloudbaseapp.com` / 自定义域名均可打开。

需要上传的静态文件：
- `docs/index.html`
- `docs/evidence_media.js`
- `docs/supervision_sheet.js`
- `docs/hospital-emblem.png`

`docs/wechat_qrcode.png`、`docs/wechat_scan_card.png`、`docs/ui_optimization_preview.html` 仅用于扫码物料或预览，系统运行不依赖它们。

部署后请在 CloudBase **安全域名** 中同时保留 GitHub Pages 源站与静态托管域名。前端登录态保存在浏览器 `localStorage`，云函数 `aeval-api` 需重新部署后才会启用 30 天登录凭证、登录页预热所用的轻量接口，以及佐证附件按需拉取。

## 二、安全与治理说明（与本地审查完全一致）

1. **匿名防报复与隐私隔离**：
   - 规培学员免登录扫码填报仅能向服务器提交表 A 评分，无法读取其他评价记录。
   - 普通带教老师登录后，服务端仅下发本人评价统计与本人表 B 提交记录；当本人有效学员评价 `<3` 份时，服务端在响应体直接屏蔽文字评语原话（防 DevTools 抓包窥探）。
   - 密码均以随机盐 `SHA-256` 存储在服务端，**永远不会随同步状态包下发到任何终端**。
2. **表B最终复核服务端强制校验**：
   - 表 C 的分工模块权限在云函数服务端二次硬校验。各模块仍只由该模块教管老师录入，基地主任和科教科的整模块修改权限不变。最终复核只由基地主任 `2000725` 李宇签字，签字后生效。科教科、徐时好和其他教管不能终审，不再双签。李宇本人不作为被评对象。已由科教科或双签生效的其他人记录保持原分数。写入带乐观锁版本，无法通过篡改前端绕过。
   - **上线时才删除李宇作为被评人的历史评分，部署本函数不会自动删除。** 部署完成后，用李宇或维护账号 `2004820` 登录，对云函数 POST 一次 `action=admin_purge_liyu_evaluatee`。本地 SQLite 则在确认备份后执行 `python -m app.purge_liyu --apply`。这次变更没有执行该删除。删除范围和保留范围见 `app/purge_liyu.py`。
3. **本机离线兜底**：
   - 未配置云端地址时，前端零外部请求并完整保留原 `localStorage` 离线填报与 JSON 同步包能力。

# 温州市中心医院麻醉专业基地 — 规培师资年度评价系统（2026 三方加权 + 权限分级版）

本仓库包含两套同源计分引擎与统一登录门禁（年度加权为学员评价 50% + 教管评价 50%，并保留 10 项维度《结果分析》）：
1. **微信/手机扫码即用版（GitHub Pages · 零外网 CDN）**：扫码先进入登录门禁——**17 位在培规培学员**点击「免登录进入评价」直接选择当月带教老师完成表 A 匿名评价；**16 位师资与教管**使用 `工号` + 密码（初始密码 `88888888`）按权限分级进入。
2. **科室办公电脑全栈部署版（FastAPI + SQLite）**：适合在教学秘书/基地主任办公电脑或科室局域网长期持久化运行，PBKDF2 密码鉴权、利益回避 HTTP 403 硬拦截、Excel(`.xlsx`)/CSV 批量导入及年度账期冻结归档。

---

## 1. 微信扫码直接打开（登录门禁 + 规培学员免登录通道）

- **在线访问地址**：https://lyhgxlbl-netizen.github.io/anesthesia-faculty-eval/
- **规培学员直达链接（免登录）**：https://lyhgxlbl-netizen.github.io/anesthesia-faculty-eval/?mode=resident

<p align="center">
  <img src="docs/wechat_scan_card.png" alt="温州市中心医院麻醉专业基地师资年度评价系统微信扫码卡片" width="340" />
</p>

---

## 2. 账号、密码与严格分级权限（16 位师资 · 姓名冠工号）

- **登录规则**：账号为本人**工号**，初始密码 **`88888888`**（登录后右上角可自主修改，全权限管理员可在名册中重置为 `88888888` 或维护工号）。
- **全权限教管成员（仅以下 7 位拥有全部权限）**：
  - `2000725 李宇`（主任医师）、`2006022 徐时好`（主任医师）、`2003819 韩晓东`（主任医师）、`2004868 王静`（副主任医师）、`2010384 林立`（副主任医师）、`2006063 陈颖`（主治医师）、`2004820 李力`（副主任医师）
- **普通带教师资（以下 9 位仅可查看本人评价诊断）**：
  - `2007112 黄晓敏`（副主任医师）、`1991427 林峥`（副主任医师）、`1998665 刘中砥`（副主任医师）、`2004867 吴柳青`（副主任医师）、`2004873 宋舒舒`（主治医师）、`2005963 朱承武`（主治医师）、`2011437 任晓听`（副主任医师）、`2012541 吴昭君`（主治医师）、`2019222 李俊杰`（主治医师）
- **17 位规培学员（出科当天扫码免登录）**：无需登录，仅可选择当月带教老师提交表 A 匿名评价（有效份数 `< 3` 绝不向老师展示原话，无权查看任何汇总或他人评分）。

---

## 3. 科室办公电脑部署（FastAPI + SQLite 全栈版）

**Windows（PowerShell / 命令提示符）：**
```powershell
git clone https://github.com/lyhgxlbl-netizen/anesthesia-faculty-eval.git
cd anesthesia-faculty-eval
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

**macOS / Linux：**
```bash
git clone https://github.com/lyhgxlbl-netizen/anesthesia-faculty-eval.git
cd anesthesia-faculty-eval
pip install -r requirements.txt
chmod +x start.sh
./start.sh
```

> 已有旧版本仓库升级时：执行 `git pull`，删除旧 `data/faculty_eval.db` 后重启，即可自动加载全部真实工号、副主任医师职称及 `88888888` 初始密码库。

---

## 4. 三方加权计分与自动化测试

- **权重结构**：规培学员评价 **50%**（表 A）+ 教管评价 **50%**（表 C）。表 B 自评与同行记录仍可保存，第一版不进入年度总分，也不再提供填报入口。
- **测试命令**：
```bash
node cloudbase/functions/aeval-api/test_core.js
node cloudbase/functions/aeval-api/test_evidence.js
python3 -m unittest discover -s tests -p "test_*.py" -v
python3 tests/test_e2e_playwright.py
```

---

## 5. 腾讯云开发 CloudBase 实时同步后端（免备案全科手机直连）

- 若需多台手机扫码、各端实时共享提交数据与排名，请按 [cloudbase/DEPLOY_CLOUDBASE.md](cloudbase/DEPLOY_CLOUDBASE.md) 部署免备案云函数 [cloudbase/functions/aeval-api](cloudbase/functions/aeval-api)：
  - **免域名 / 免备案**：GitHub Pages 静态页面通过 `fetch()` 调用 CloudBase HTTP 访问服务（非浏览器直接打开默认域名，不触发拦截页），国内直连。
  - **服务端硬隔离**：`passwordHashes` 仅保留在服务端数据库，普通师资有效表 A `< 3` 份时服务端脱敏剥离原话。表 B 最终复核只由基地主任李宇签字；科教科不再终审。李宇本人不作为被评对象，登录后仍可查看全科信息。


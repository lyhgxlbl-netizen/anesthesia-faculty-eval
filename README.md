# 温州市中心医院麻醉专业基地 — 规培师资客观评价系统

本仓库包含两套同源引擎的评估工具：
1. **微信/手机扫码即用版（GitHub Pages · 零外网 CDN）**：适合手机微信扫码直接填写《附件 8》/《4.1.2》督导表、科内同行 BARS 盲评、查看个人 PDCA 四维雷达图并导出 JSON/CSV/Markdown。
2. **科室办公电脑全栈部署版（FastAPI + SQLite）**：适合在教学秘书/基地主任办公电脑或科室局域网长期持久化运行，支持多人在线盲评、Excel(`.xlsx`)/CSV 批量导入、利益回避 HTTP 403 硬拦截及年度账期冻结归档。

---

## 1. 微信扫码直接打开（手机填写与查看）

- **在线访问地址**：https://lyhgxlbl-netizen.github.io/anesthesia-faculty-eval/

<p align="center">
  <img src="docs/wechat_scan_card.png" alt="温州市中心医院麻醉专业基地师资客观评价系统微信扫码卡片" width="340" />
</p>

> **说明**：手机扫码版完全内联样式、零外网 CDN 依赖，微信内置浏览器秒开；填报记录自动保存在手机本地浏览器中，可在「💾 数据同步与导出」页一键导出 JSON/CSV 或清空演示流水后正式使用。

---

## 2. 科室办公电脑部署（FastAPI + SQLite 全栈版）

### 环境要求
- Python 3.10+（推荐 Python 3.12）

### 一键安装与启动

**macOS / Linux：**
```bash
git clone https://github.com/lyhgxlbl-netizen/anesthesia-faculty-eval.git
cd anesthesia-faculty-eval
pip install -r requirements.txt
chmod +x start.sh
./start.sh
```

**Windows（PowerShell / 命令提示符）：**
```powershell
git clone https://github.com/lyhgxlbl-netizen/anesthesia-faculty-eval.git
cd anesthesia-faculty-eval
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

启动后：
- **本机访问**：`http://127.0.0.1:8765`
- **科室局域网访问**：用同 Wi-Fi / 内网手机浏览器打开 `http://<办公电脑局域网IP>:8765`
- 正式启用前，使用基地主任（`MZ001`）进入「台账导入与脱敏导出」页点击 **「清空演示考评流水」**，即可保留 16 位在岗师资名册并切入真实年度台账。

---

## 3. 核心四维客观评价体系（16 位动态师资）

- **在岗师资名册**：预置全部 **16 位**在岗带教师资（李宇、林峥、韩晓东、李力、徐时好、刘中砥、王静、吴柳青、黄晓敏、宋舒舒、朱承武、陈颖、林立、任晓听 + **吴昭君、李俊杰**），支持动态新增/停用及在岗月数折算（6–11 月按月折算，`< 6` 月无红线保底 `合格 / 1.0`）。
- **维度一 · 量化履职（50%，基准达标封顶）**：年主持 `≥ 3` 次含 `≥ 1` 次教学查房即拿满基础分，超额授课转入月度津贴不内卷；严格执行 **4 重防刷教分电子门禁**；出科与系统审核 `T+7` 线性及时率（`< 80%` 清零，`N=0` 豁免）；会议支持急诊/在台手术免责。
- **维度二 · 同行与督导质量（35%，纯基地双轨 + 强制 Z-score）**：国家评估《附件 8》100 分 /《4.1.2》5 分督导（60%）+ 科内同行 5 级 BARS（40%）；改善性跟踪督导与绩效脱钩；评委评满 `n ≥ 3` 且 `σ > 0` 自动激活 Z-score 宽严度校准；教师自评 0% 仅作 PDCA 盲区雷达对照。
- **维度三 · 教管贡献（15%，全员开放任务池 + 利益回避硬锁）**：全员 4 次公共教学任务满 100 分；教管常规 SLA 折抵上限 50 分；教管小组成员严禁本人自审或教学秘书审批（HTTP 403 硬拦截），强制转交基地主任（非本人）或科教科复核员（`EDU001`）交叉复核。
- **维度四 · 封顶加分（≤ 15 分）+ 红线一票否决**：须 **维度一 ≥ 75 且 维度二 ≥ 75** 方可解锁加分，带证明编号防跨年去重；重大教学事故/严重师德违纪/刷教分造假须双线签批（≥ 2 签）触发一票否决。

## 4. 自动化测试

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
python3 tests/test_e2e_playwright.py
```

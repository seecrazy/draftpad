# DraftPad 交付说明（Handoff）

> 更新日期：2026-12-29 · 状态：功能完成，已通过本地自动化验证，已生成初始本地 git 提交（尚未推送到任何远端，也未实际发布到 GitHub Pages）。

## 1. 交付清单

| 路径 | 说明 |
| --- | --- |
| `index.html` | 页面结构：品牌、页签栏、工具栏（6 工具 / 5 色 / 粗细滑杆 / 撤销 / 重做 / 清空 / 导出 / 重置视图）、画布舞台、空提示、状态栏、Toast |
| `css/style.css` | 完整主题与响应式样式（含移动端工具栏横向滚动、`data-cursor` 光标、文字输入框、页签重命名、reduced-motion） |
| `js/tools.js` | 常量、工具 / 颜色元数据、视口与归一化工具、统一 `drawStroke` |
| `js/canvas.js` | DPR 尺寸适配、坐标换算、`redrawAll`、滚轮缩放与双指捏合视口计算 |
| `js/storage.js` | `draftpad:v2` 读写、`draftpad:v1` 迁移、归一化、配额识别、adapter |
| `js/export.js` | `exportPNG`：离屏 Canvas、`toBlob` → `toDataURL` 降级、命名、下载、URL 回收 |
| `js/app.js` | 应用编排：state、工具栏、页签、历史、文字输入、指针手势、缩放平移、快捷键、保存调度、Toast |
| `assets/favicon.svg` | 内联 SVG 站点图标 |
| `.nojekyll` | GitHub Pages 跳过 Jekyll |
| `README.md` | 特性、快速开始、GitHub Pages 部署、使用与快捷键、结构、数据模型、兼容性、已知限制 |
| `docs/DESIGN.md` | 架构、状态模型、手势状态机、历史锚点、持久化 / 导出设计、取舍 |
| `docs/HANDOFF.md` | 本文件：交付清单、验证记录、修复记录、已知限制与后续路线 |
| `docs/assets/preview-desktop.png` | README 使用的 1440×900 桌面端预览截图（由 Playwright 实际绘制生成） |

除此之外没有构建配置、依赖清单或编译产物；整个目录即发布物。

## 2. 运行方式

```bash
cd /Users/xiaoyyu/GithubProjects/draftpad
python -m http.server 8000
# 浏览器打开 http://localhost:8000
```

本次验收时临时服务器运行在 `http://127.0.0.1:8000`；仓库本身不包含启动脚本或服务进程。

## 3. 验证环境与方法

- 系统：macOS；Node.js（仅用于 `node --check` 语法校验与 storage 纯逻辑测试）；Python 3.9.2 + 已安装的 Playwright（Chromium headless）。
- 界面测试全部由**放在系统临时目录的 Playwright 脚本**驱动真实 Chromium 执行，不属于交付物，也不需要用户安装。核心断言来自 DOM 状态、`localStorage` 内容、Canvas / 导出 PNG 像素、下载文件。
- 除界面测试外，还直接 `import` `js/storage.js` 在 Node 中用内存 adapter 验证了纯逻辑边界。

### 3.1 已执行的自动化检查

| 编号 | 测试 | 结果 |
| --- | --- | --- |
| S1 | `node --input-type=module --check` 校验 5 个 JS 模块 | 全部通过 |
| S2 | 初始加载冒烟：无控制台错误 / 页面错误；1440×900 @2x 下画布 backing store 为 2880×1514；状态“已就绪”；1 个页签 | 通过 |
| C1 | 画笔拖拽 31 点 → 笔迹为 `{tool:'pen', color:'#1e293b', lineWidth:6, points:[31]}`；单击留下 1 点圆点笔迹 | 通过 |
| C2 | 按钮撤销 / 重做；连续撤销到 0 时撤销禁用、重做可用；撤销后新笔迹截断重做分支并正确保存 | 通过 |
| C3 | 清空 → `historyIndex=0`、撤销可用 / 重做禁用；清空后撤销恢复、重做再次清空（含刷新前后） | 通过 |
| C4 | 快捷键 `L/R/C` 绘制直线 / 矩形 / 圆形，`E` 橡皮擦除，笔迹字段与坐标正确 | 通过 |
| C5 | 颜色切换、粗细滑杆改为 10 后状态栏 / 标签 / `--fill` 同步，新笔迹记录 `#2563eb`、宽度 10 | 通过 |
| C6 | 文字工具：内联输入框定位与字号（`lineWidth 10 → 40px`）；提交含 `<img src=x onerror=...> 草稿` 的文本后 `window.__xss === undefined`、页面无 `<img>`、笔迹保存为纯文本；`Esc` 取消不产生笔迹 | 通过 |
| C7 | 导出 PNG 下载事件、PNG 解析：2880×1514 RGBA、Alpha 全为 255、纸张色 `#fffef7`、包含两种墨色 | 通过 |
| V1 | 滚轮缩放以光标为锚点：缩放后锚点世界坐标偏差 0；在同一屏幕点再次落笔，世界坐标与缩放前完全一致（700, 300） | 通过 |
| V2 | 空格 + 左键拖拽平移：缩放保持 117%，偏移增量与拖拽位移一致（+100, +50）；光标状态 `pan → panning → pan → draw`；鼠标中键平移（−50, −20）同样只改视口 | 通过 |
| V3 | 平移后落笔的逆变换世界坐标与公式一致（误差 < 0.1px）；外部 CSS `scale(0.8)` 下坐标仍按世界坐标正确映射 | 通过 |
| V4 | 缩放范围夹紧：最小 20%、最大 500%；“重置视图”回到 100% / (0,0) | 通过 |
| V5 | 鼠标点击工具按钮后焦点回到 `body`，随后空格平移可用；键盘激活按钮保留焦点，不会失效 | 通过 |
| P1 | 第 1 页 2 笔 + 缩放平移；双击重命名（Enter 保存为“灵感手稿”）；新增页默认名“第 2 页”、独立为 100% / 空白 / 空提示显示 | 通过 |
| P2 | 第 2 页绘制 + 缩放后切换回第 1 页：笔迹数、缩放百分比、已保存视口完全恢复；两页撤销 / 重做互不影响 | 通过 |
| P3 | 页名重命名：Esc 取消保留原名并把焦点还给页签；Enter 提交；非法时回退默认名 | 通过 |
| P4 | 新增“第 3 页”后删除当前页落到左侧“第二页想法”；再删除非当前页后只剩 1 页，`×` 禁用、`aria-label` 更新；删除后保存的文档与当前页正确 | 通过 |
| P5 | 刷新后：页签、笔迹、`historyIndex`、缩放百分比、已保存文档一致；“清空”状态在刷新后仍可撤销恢复，且继续撤销会丢弃重做清空分支 | 通过 |
| D1 | 配额异常注入（`Storage.prototype.setItem` 对 `draftpad:v2` 抛 `QuotaExceededError`）：防抖后状态栏“存储已满”+ `is-error`，内存笔迹保留；恢复后下一次保存成功显示“已保存” | 通过 |
| D2 | v1 数组数据迁移：生成单页 v2（`page-1`、“第 1 页”、`historyIndex=2`、`clearUndoIndex=null`）、移除 v1、二次刷新仍为 2 笔 | 通过 |
| D3 | Node 纯逻辑：`saveState(strokes)` 旧签名；v1 `{strokes, viewport}` 对象迁移；同步 throw 与异步 reject 的 Quota 分类；非法输入返回 `invalid` / `null`；重复页 ID 去重、非法 `currentPageId` 回退、`historyIndex` 夹紧、视口 scale 夹紧、无效清空锚点丢弃；`clearState()` 清除两个 key | 通过 |
| E1 | 画布像素：橡皮轨迹中心 `[0,0,0,0]`（已擦除）、未擦区域 `[30,41,59,255]`、空白纸张 `[255,254,247,255]` | 通过 |
| E2 | 缩放 142% + 平移后导出：导出尺寸 / 像素与当前画布 backing store 完全一致，导出内容不随视口变换；被擦处为不透明纸张色 `(255,254,247,255)`，未擦处为墨色，Alpha 极值 `(255,255)` | 通过 |
| E3 | `toBlob` 延迟 600ms：100ms / 300ms 时按钮文案“导出中…”，`disabled=true`，`aria-busy="true"`；下载开始后恢复“导出 PNG” / 可点击 | 通过 |
| E4 | `toBlob` 返回 `null` 降级 `toDataURL`：仍下载 PNG、Toast 显示“PNG 已导出（兼容模式）”，图像内容与不透明底色正确 | 通过 |
| E5 | 指针按住绘制过程中触发导出：先完成并保存当前笔迹（2 → 3 笔），再正确下载 | 通过 |
| M1 | 390×844 @3x 触屏模拟：页面无横向 / 纵向溢出（scroll 390×844）；工具栏 `flex-wrap: nowrap`、宽 1266px、外层 `overflow-x: auto` 可滚动；画布 1170×2133、状态栏固定底部 | 通过 |
| M2 | 触屏单指绘制：产生 4 个触摸采样点，笔迹世界坐标正确；双指捏合：光标 `panning`、缩放 100% → 260%、视口变为 `{scale:2.6, offsetX:-300, offsetY:-480}`、过程中不产生多余笔迹 | 通过 |
| M3 | 捏合后抬起一指，残留手指移动不会绘制（笔迹数 1 → 1），全部抬起后可正常再次绘制 | 通过 |
| K1 | 19 个按钮全部具备非空 `aria-label`；Tab 顺序依次经过页签、新建、6 个工具、5 个颜色、粗细滑杆等 | 通过 |
| K2 | 键盘 Enter / Space 激活工具按钮后 `aria-pressed` 与状态栏正确；`B/E/L/R/C/T` 全部切换正确；`Ctrl+Z`、`Cmd+Z`、`Ctrl+Shift+Z`、`Cmd+Shift+Z`、`Ctrl+Y` 正确撤销 / 重做 | 通过 |
| K3 | 文字编辑框中输入 `b e c z` 不触发工具切换或撤销；`Ctrl+Z` 由输入框原生处理不撤销画布；Esc 取消后恢复；鼠标点击工具栏后空格平移（偏移 +50, +20）成功且不产生笔迹 | 通过 |
| K4 | 键盘 Enter 新建页面后焦点移到新页签；焦点在关闭按钮按 Enter 删除后焦点回到活动页签 | 通过 |
| Q1 | 静态扫描：`index.html`、`css/`、`js/` 中无 `innerHTML / outerHTML / insertAdjacentHTML / document.write`，无 `eval / new Function` | 通过 |

**测试过程中所有页面错误（`pageerror`）为 0**；仅出现一条由测试脚本自身调用 `getImageData` 引起的 Chromium `willReadFrequently` 性能提示，不属于应用日志。

### 3.2 验证过程中发现并修复的问题

1. **清空后无法撤销**：首版按“`historyIndex > 0` 才能撤销”处理，清空到 0 后撤销按钮被禁用、历史无法恢复。改为每页 `clearUndoIndex` 锚点，同时支持“撤销清空 / 重做清空”与刷新后保持，并补充归一化校验与自动化用例。
2. **v1 迁移崩溃**：legacy 数据没有 `viewport` 时 `normalizePage` 传入 `undefined`，`createViewport` 默认参数未覆盖显式 `undefined` 访问 `source.scale` 抛错，导致迁移被跳过且 v1 key 残留。`createViewport` 现对 `null / undefined / 非对象` 统一回退默认视口 `{ scale: 1, offsetX: 0, offsetY: 0 }`，复测通过。
3. **重命名后新增页默认名不规范**：原规则只取“已有 `第 N 页` 的最大 N + 1”，重命名第 1 页后新页会叫“第 1 页”。改为 `max(已有最大 N + 1, 页数 + 1)`，复测新页为“第 2 页 / 第 3 页”。
4. **点击工具按钮后空格平移失效**：鼠标点击按钮后焦点停留在按钮上，全局空格快捷键因焦点在按钮上而被跳过（为了保留键盘用户用空格激活按钮的能力）。解决：鼠标指针激活（`event.detail > 0`）后主动 `blur`，键盘激活（`detail === 0`）保留焦点；同时在画布 `pointerdown` 时让当前工具控件失焦。复测 K3 通过。
5. **触屏测试发现**：`<canvas tabindex="0">` 会在点击时显示焦点环，已移除 `tabindex` 与对应样式；指针落在画布时改为主动 `blur` 当前活动元素以提交输入框 / 并纠正焦点归属。

### 3.3 测试未覆盖 / 需人工确认的项

- **真实移动设备 / iOS Safari / Firefox**：触屏手势在桌面 Chromium 的触摸模拟（`Input.dispatchTouchEvent`）中验证通过，但未在真实手机、iOS Safari 或 Firefox 上实测；移动端视觉仅通过 390×844 截图检查。
- **真实 GitHub Pages 发布**：未配置远端、未推送、未启用 Pages；“部署三步”为文档说明，访问地址需替换为实际 `<your-username>`。
- **`crypto.randomUUID` 不可用时的随机 ID 回退分支**、**localStorage 完全不可用时的内存 adapter 降级分支**：已实现但未在浏览器中强制走查（Node 测试使用内存 adapter 验证了存储核心逻辑）。
- **触屏重命名页签**：触屏上的 `dblclick` 行为未在真实设备验证；桌面端已验证。若目标用户主要在手机上改页名，建议后续加入“长按 / 重命名按钮”入口。
- **辅助技术实际朗读**：验证了 ARIA 属性、原生按钮与 Tab 顺序，未用 VoiceOver / NVDA 实际听读。
- **极端数据量**：未测试单页数千笔迹时的帧率与 localStorage 极限容量（仅验证了 QuotaExceededError 处理路径）。

## 4. 环境与使用注意事项

- 必须通过 HTTP 静态服务器访问（ES Module 不支持 `file://` 直接打开）。
- 草稿保存在当前域名 / 端口的 `localStorage`（`draftpad:v2`）；`http://localhost:8000`、`http://127.0.0.1:8000` 与 GitHub Pages 域名之间数据不互通。首次从 v1 升级时会自动迁移并删除 `draftpad:v1`。
- 画布适配窗口大小；导出 PNG 的像素尺寸为导出时的 `画布逻辑尺寸 × devicePixelRatio`（上限 DPR 4），因此在 2x 屏上导出像素为 CSS 尺寸的两倍。窗口尺寸变化后旧笔迹世界坐标不变，不会丢失，但可视区域会变化。
- 单页“清空”是可撤销操作（不是删除数据）；如确实需要释放 `localStorage` 空间，请删除页面或通过浏览器清除站点数据。

## 5. 后续路线建议

| 优先级 | 事项 | 说明 |
| --- | --- | --- |
| P1 | IndexedDB adapter | 实现 `{ read, write, remove }` 异步接口并在 `init()` 前 `setStorageAdapter`；可突破 5MB 限制并存储大草稿。`storage.js` 已支持 Promise adapter 与“仅本次会话”状态文案。 |
| P1 | 真实设备回归 | 至少在 iOS Safari、Android Chrome、桌面 Firefox 各跑一遍“绘制 / 双指缩放 / 文字输入（含中文输入法）/ 导出下载”冒烟。 |
| P2 | 触屏页签管理入口 | 为页签增加显式重命名入口（或长按弹层），降低对 `dblclick` 的依赖。 |
| P2 | 可编辑文字 / 橡皮按对象擦除 | 当前文字提交后不可修改；如需“改字”或“整笔擦除”，需在笔迹层引入选中态与命中测试。 |
| P2 | PNG 导入 / 工程文件导出 | 例如导出 `draftpad-*.json` 以便跨设备带回可编辑草稿；注意先做 schema 版本字段与迁移函数。 |
| P3 | 撤销 / 重做分支策略可配置 | 当前刷新后保留重做分支（支持清空后刷新再撤销）；如产品希望刷新即清空重做分支，可在加载时截断 `strokes` 到 `historyIndex` 并清空 `clearUndoIndex`。 |
| P3 | 把临时 Playwright 用例沉淀为可复现的测试目录 | 当前测试脚本在系统临时目录且依赖本机已安装的 Python Playwright，仓库内保持零依赖；若要长期维护，可新增独立的 `tests/` 并配 CI。 |

## 6. 提交与发布

- 本地仓库：`/Users/xiaoyyu/GithubProjects/draftpad`，默认分支 `main`，初始提交包含上述全部文件（具体哈希见交付回复 / `git log -1`）。
- 尚未执行 `git remote add`、`git push` 或任何 GitHub API 操作；部署步骤请按 README 的“部署到 GitHub Pages”操作，或先向用户确认远端后再推送。

## 7. 快速复验清单（人工）

1. `python -m http.server 8000` 后打开 `http://localhost:8000`。
2. 画笔拖一笔、单击一点 → 状态栏“笔迹”数 +2；“撤销 / 重做”可用并正确恢复。
3. 依次切换橡皮、直线、矩形、圆形、文字（输入包含 `<b>测试</b>` 的文字并 Enter）→ 各种图元显示正确，文字原样显示标签；Esc 取消不产生新笔迹。
4. 清空 → 画布变空且“撤销”仍可点 → 撤销恢复 → 刷新页面 → 再撤销仍能恢复。
5. “+ 新页” → 画不同内容 → 在两页间切换并分别缩放 / 平移 → 各自的笔迹、缩放、撤销状态互不影响；双击页签改名，`×` 删除。
6. “导出 PNG” → 按钮短暂显示“导出中…”，下载 `draftpad-*.png`；用图片查看器确认米白不透明底、橡皮处为纸色、内容不因缩放平移而偏移。
7. 缩窄窗口到手机宽度 → 工具栏可横向滑动且不换行，页签栏可横向滚动，画布占满剩余高度。

# DraftPad · 在线草稿纸

> 打开即用的浏览器草稿纸：零依赖、零构建、自动保存、多页整理、一键导出 PNG。

DraftPad 是一个纯前端在线画板，使用 **原生 HTML + CSS + ES Module JavaScript** 编写，不依赖任何框架、打包工具、npm 包或 CDN。整个应用可以直接放到任意静态托管（GitHub Pages、对象存储、内网静态服务器，或者直接双击本地文件通过任意静态服务器打开），也可以完全离线使用。

![DraftPad 桌面端预览](docs/assets/preview-desktop.png)

## 功能特性

- **自由绘制**：画笔（二次贝塞尔中点平滑、单击成点）、橡皮（`destination-out`，实际宽度为滑杆值的 1.8 倍）、直线、矩形、圆形（起点为圆心、拖拽距离为半径）、文字（画布内联输入，`fontSize = 笔画粗细 × 4`，最长 200 字符）。
- **五色与粗细**：墨黑 `#1e293b`、朱红 `#e11d48`、靛蓝 `#2563eb`、松绿 `#16a34a`、琥珀 `#d97706`；粗细滑杆 2–30，实时显示数值。
- **每页独立撤销 / 重做 / 清空**：撤销、重做有边界禁用；新笔迹会截断重做分支；清空将 `historyIndex` 置 0 并保留完整历史，可撤销恢复、也可重做，刷新后依然可恢复。
- **多页草稿**：顶部页签支持点击切换、双击重命名（Enter 保存 / Esc 取消 / 失焦保存）、`+ 新页`、`×` 删除，至少保留一页；每页拥有独立的笔迹、历史游标和视口（缩放 / 平移）。
- **自动保存**：编辑后 500ms 防抖写入 `localStorage`（key: `draftpad:v2`），保存全部页面与当前页；存储空间不足时状态栏显示“存储已满”；关闭 / 刷新页面前立即落盘。
- **v1 数据迁移**：自动识别旧版 `draftpad:v1`（笔迹数组或 `{ strokes, viewport }` 对象），迁移为单页 v2 数据，成功后移除旧 key。
- **导出 PNG**：离屏 Canvas 重绘当前页可见笔迹，带纸张底色、保留橡皮擦除效果、忽略当前缩放平移，按 `draftpad-YYYYMMDD-HHmmss.png` 下载；优先 `toBlob`，失败降级 `toDataURL`；导出期间按钮显示“导出中…”。
- **视口操作**：滚轮以光标为中心缩放（20%–500%）；按住空格拖拽或鼠标中键拖拽平移；触屏双指捏合缩放并平移；一键“重置视图”。
- **高分屏与适配**：Canvas 按 `devicePixelRatio` 设置物理像素，窗口尺寸变化自动重绘；桌面与移动端布局自适应，工具栏在窄屏横向滚动不换行。
- **无障碍与键盘**：所有按钮带 `aria-label`、激活态 `aria-pressed`，原生 `<button>` 可用 Enter / 空格触发；工具记忆快捷键；文字只通过 `textContent` / `value` 写入 DOM，不使用 `innerHTML`。

## 30 秒验收

1. 打开页面 → 用画笔在纸上画一笔（单击应留下一个圆点）。
2. 点“撤销” → 笔迹消失；点“重做” → 笔迹回来。
3. 点“导出 PNG” → 下载 `draftpad-YYYYMMDD-HHmmss.png`，打开后纸面为米白 `#fffef7`、笔迹与画布一致。
4. 刷新页面 → 笔迹仍在，当前工具 / 颜色 / 粗细重置为默认值，状态栏显示“已恢复”。
5. 点“+ 新页” → 画几笔 → 切回第 1 页 → 两页内容互不影响；双击页签可重命名。
6. 滚轮缩放（以光标为中心）、按住空格拖拽平移、点“重置视图”回到 100%。

## 本地运行

本项目没有构建步骤，但因为使用 ES Module 与相对路径，**请通过 HTTP 静态服务器访问**（不要直接 `file://` 双击 `index.html`，部分浏览器会因模块 CORS 策略拒绝加载）：

```bash
cd draftpad
python -m http.server 8000
# 打开 http://localhost:8000
```

也可以用任意静态服务器，例如 `npx serve .`、`php -S localhost:8000` 或 VS Code Live Server。

## 部署到 GitHub Pages

1. 在 GitHub 新建仓库（例如 `draftpad`），把本项目推送到 `main` 分支：

   ```bash
   git remote add origin https://github.com/<your-username>/draftpad.git
   git push -u origin main
   ```

2. 打开仓库 **Settings → Pages**，在 **Build and deployment** 中选择 **Deploy from a branch**，分支选 `main`、目录选 `/ (root)`，点击 **Save**。
3. 等待 1–2 分钟，访问 `https://<your-username>.github.io/draftpad/`。仓库根目录已包含 `.nojekyll`，无需额外配置；所有资源都使用相对路径，因此项目站点子路径也能正常工作。

> 更新内容只需再次 `git push` 到 `main`，Pages 会自动重新发布。

## 使用说明

| 操作 | 桌面端 | 触屏端 |
| --- | --- | --- |
| 绘制 / 放置文字 | 鼠标左键拖拽 / 单击 | 单指拖拽 / 点按 |
| 平移画布 | 按住空格 + 拖拽，或鼠标中键拖拽 | 双指捏合并移动 |
| 缩放画布 | 滚轮（以光标为中心） | 双指捏合（以两指中点为中心） |
| 切换页面 | 点击顶部页签 | 点击顶部页签 |
| 重命名页面 | 双击页签，Enter 保存，Esc 取消 | 双击页签（触屏设备可外接键盘），或使用桌面端 |
| 删除页面 | 点击页签右侧 `×`（仅剩一页时禁用） | 点击页签右侧 `×` |
| 确认 / 取消文字 | Enter / Esc，失焦也会确认 | 软键盘“完成”或点击画布其它位置确认 |

### 快捷键

| 按键 | 作用 |
| --- | --- |
| `B` / `E` / `L` / `R` / `C` / `T` | 切换 画笔 / 橡皮 / 直线 / 矩形 / 圆形 / 文字 |
| `Ctrl/Cmd + Z` | 撤销当前页 |
| `Ctrl/Cmd + Shift + Z`（亦兼容 `Ctrl + Y`） | 重做当前页 |
| `Space + 拖拽` | 临时平移画布（焦点位于输入框 / 按钮时不会劫持空格） |
| `Enter` / `Esc` | 文字输入、页签重命名中确认 / 取消 |

> 单键工具快捷键与撤销 / 重做在输入框、文字编辑器、页签重命名框中自动失效，不会干扰输入（包括中文输入法组合输入）。

### 文字工具说明

- 选择文字工具后在画布单击，出现与当前颜色、字号一致的内联输入框；`Enter` 或失焦提交，`Esc` 取消，空文本不产生笔迹。
- 文字以纯文本保存和绘制，`<script>`、`<img onerror=...>` 等内容只会被当作普通字符显示和导出，不会执行。
- 字号由当前笔画粗细决定：`fontSize = lineWidth × 4`（即 8–120 px）。

### 橡皮与导出

- 画布上的橡皮使用 `destination-out` 真正“擦除”像素，露出 `#fffef7` 纸张底色。
- 导出时先在离屏 Canvas 按当前可见笔迹重放（包含橡皮），再用 `destination-over` 在底层补回纸张底色，因此 PNG 中不会出现透明孔洞；即使画布已缩放或平移，导出的也是逻辑坐标 1:1 的完整内容。

## 文件结构

```text
draftpad/
├── index.html              # 页面骨架：工具栏、页签、画布舞台、状态栏、Toast
├── css/
│   └── style.css           # 主题、布局、响应式、光标 / 文字编辑器 / 状态样式
├── js/
│   ├── app.js              # 应用编排：状态、事件、手势、多页、快捷键、保存调度
│   ├── tools.js            # 工具 / 颜色元数据、视口工具、笔迹归一化与统一 drawStroke
│   ├── canvas.js           # DPR 适配、坐标换算、全量重绘、缩放 / 捏合视口计算
│   ├── storage.js          # v2 持久化、v1 迁移、配额识别、可替换存储 adapter
│   └── export.js           # 离屏渲染、toBlob/toDataURL 降级、文件命名与下载
├── assets/
│   └── favicon.svg         # 站点图标
├── docs/
│   ├── DESIGN.md           # 架构与关键决策设计文档
│   ├── HANDOFF.md          # 交付说明、验证记录与后续建议
│   └── assets/
│       └── preview-desktop.png
├── .nojekyll               # 告知 GitHub Pages 跳过 Jekyll 处理
└── README.md
```

## 架构与数据模型

### 分层

```text
index.html / css
        │
        ▼
     app.js  ──────────────►  state（唯一运行时状态）
    ╱  │  │  ╲                   │
   ▼   ▼  ▼   ▼                  ▼
tools  canvas  storage  export   DOM 同步（工具栏 / 页签 / 状态栏）
```

- `tools.js` 不依赖 DOM，只描述“什么是工具、笔迹长什么样、如何画一笔”。
- `canvas.js` 是纯渲染 / 坐标数学层，不持有状态、不绑定事件；`redrawAll` 每次根据 `strokes + viewport + preview` 完整重绘。
- `storage.js` 负责序列化、校验、迁移与错误分类，通过 adapter 屏蔽具体存储实现。
- `export.js` 复用 `tools.js` 的 `drawStroke` 与 `canvas.js` 的 `getCanvasDpr`，保证导出与画布渲染一致。
- `app.js` 是唯一持有可变状态与事件监听器的模块；所有监听器只在启动时绑定一次。

### 运行时状态

```js
const state = {
  tool: 'pen',                 // 'pen' | 'eraser' | 'line' | 'rect' | 'circle' | 'text'
  color: '#1e293b',
  lineWidth: 6,                // 2–30
  strokes: [],                 // 当前活动页的全部笔迹（含重做分支）
  historyIndex: 0,             // 当前可见笔迹数量（strokes[0..historyIndex)）
  viewport: { scale: 1, offsetX: 0, offsetY: 0 },
  pages: [],                   // 每页 { id, name, strokes, historyIndex, clearUndoIndex, viewport }
  currentPageId: null,
};
```

顶层 `strokes / historyIndex / viewport` 始终是活动页的镜像：任何修改后调用 `syncActivePageFromState()` 回写，切换页面时调用 `syncStateFromActivePage()` 读回并重绘。

### 笔迹结构

```js
// 画笔 / 橡皮（世界坐标，随视口缩放平移不变）
{ tool: 'pen' | 'eraser', color, lineWidth, points: [{ x, y }, ...] }

// 直线 / 矩形 / 圆形（圆形以 (x1, y1) 为圆心，|(x2-x1, y2-y1)| 为半径）
{ tool: 'line' | 'rect' | 'circle', color, lineWidth, x1, y1, x2, y2 }

// 文字
{ tool: 'text', color, fontSize, x, y, text }
```

视口变换固定为：

```js
ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
```

指针坐标经逆变换 `toCanvasCoords` 转为世界坐标，因此笔迹与缩放 / 平移无关。

### 持久化格式（`draftpad:v2`）

```json
{
  "version": 2,
  "currentPageId": "page-...",
  "pages": [
    {
      "id": "page-...",
      "name": "第 1 页",
      "strokes": [],
      "historyIndex": 0,
      "clearUndoIndex": null,
      "viewport": { "scale": 1, "offsetX": 0, "offsetY": 0 }
    }
  ]
}
```

- `historyIndex` 与 `clearUndoIndex` 一并保存，因此撤销 / 重做 / “清空后撤销”在刷新后仍可继续。
- 读取时经 `normalizeDocument` 严格归一化：过滤非法笔迹、夹紧历史游标、修复重复页 ID、丢弃无效清空锚点；损坏的数据不会阻断启动。
- 遇到 `QuotaExceededError`（或等价错误码 / 提示）时 `saveState` 返回 `{ ok: false, reason: 'quota' }`，界面提示“存储已满”。

### 存储 adapter（为 IndexedDB 预留）

```js
setStorageAdapter({
  read(key),          // 同步返回值或 Promise<string | null>
  write(key, value),  // 同步或 Promise
  remove(key),        // 同步或 Promise
  persistent?: true,  // 为 false 时（如内存降级）状态栏提示“仅本次会话”
});
```

默认实现优先使用 `localStorage`；在隐私模式或沙箱 iframe 中不可用时自动降级为内存 adapter（数据仅保留到本次会话）。`saveState` 对同步 adapter 会在调用栈内同步写完，保证 `pagehide` / `visibilitychange` 立即落盘；异步 adapter 只需返回 Promise，应用层已统一 `await`。未来接入 IndexedDB 只需实现上述三个方法并在 `app.js` 启动前注入，无需改动其他模块。

### 关键设计决策

- **倒序重绘，只存原始笔迹**：不缓存位图，任何操作（撤销、重做、清空、切页、缩放、尺寸变化、导出）都从笔迹数组重画，逻辑单一且状态可序列化。
- **清空即 `historyIndex = 0` 的加强版**：`clearUndoIndex` 记住清空前的可见数量，使清空可以像普通历史步骤一样被撤销与重做；新笔迹或继续回退历史会结束该分支，避免出现游离的重做状态。
- **导出的纸张底色**：使用 `destination-over` 补底色，而不是先铺底色再画——后者会被 `destination-out` 橡皮擦出透明洞。
- **双指手势与单指绘制互斥**：第二根手指落下时放弃当前绘制并进入捏合；捏合结束后若仍有手指未抬起，在全部抬起前不再开始绘制，避免误画。
- **空格平移不劫持控件**：空格快捷键会跳过输入框、按钮、滑块等交互元素；鼠标点击工具栏按钮后主动 `blur`，键盘激活（Enter / Space）则保留焦点，兼顾连续空格平移与键盘操作。
- **导出前收敛进行中的状态**：导出会先提交文字输入框、结束进行中的绘制手势，再输出当前可见笔迹。

更详细的设计与取舍见 [docs/DESIGN.md](docs/DESIGN.md)，交付验证记录与后续建议见 [docs/HANDOFF.md](docs/HANDOFF.md)。

## 浏览器兼容性

| 浏览器 | 版本 | 说明 |
| --- | --- | --- |
| Chrome / Edge（Chromium） | 最近两个大版本 | 完整支持（主要验证环境） |
| Firefox | 最近两个大版本 | 完整支持（Pointer Events、Canvas、ES Module、`crypto.randomUUID`） |
| Safari（macOS / iOS） | 15+ | 完整支持；iOS 双指捏合已阻止页面缩放与滚动 |
| 旧版浏览器 | 不支持 ES Module / Pointer Events | 不保证可用，无构建降级包 |

实现仅使用稳定的 Web 标准：ES Modules、Canvas 2D、Pointer Events、`ResizeObserver`、`localStorage`、`crypto.randomUUID`（不可用时回退随机 ID）。未使用 `OffscreenCanvas`、`File System Access API` 等实验性能力。

## 已知限制

- **存储容量受限于 `localStorage`**：通常约 5MB，超出后状态栏提示“存储已满”，需要删除部分页面或导出后清理；不支持跨设备同步，也不支持多标签页实时合并（同一浏览器多标签页以最后一次写入为准）。
- **草稿与浏览器配置/站点绑定**：清理站点数据、更换浏览器或更换域名（包括从本地 `localhost` 换到 GitHub Pages）后不会自动带入草稿，请先导出 PNG 备份。
- **导出为位图 PNG**：导出的是当前画布像素尺寸的位图（受 DPR 影响，高清屏像素更多），不包含矢量信息，也不能重新导入编辑。
- **窗口缩放改变导出尺寸**：画布随窗口自适应，导出分辨率取决于导出时的画布物理尺寸；需要固定尺寸时请先调整窗口大小。
- **文字与背景不参与撤销以外的编辑**：文字提交后不能二次编辑或拖动，只能撤销后重写；不支持多行文字、字体选择与文字旋转；文字最长 200 字符。
- **重命名交互依赖双击**：触屏浏览器上双击页签通常可用，但不同浏览器对双击缩放的判定不同；若无法触发，可在桌面端重命名，页名长度上限 24 字符。
- **手势限制**：一次只接受一个主绘制指针（鼠标 / 单指 / 笔）；双指仅用于捏合缩放平移，不支持三指手势；双击画布不会缩放。
- **不使用 `file://`**：ES Module 在 `file://` 下会被浏览器安全策略阻止，请通过静态 HTTP 服务器或 GitHub Pages 访问。
- **导出下载兼容性**：极少数内置浏览器可能忽略 `<a download>`，此时会在新标签页打开 PNG 而不是下载。

## 文档

- [docs/DESIGN.md](docs/DESIGN.md) — 模块职责、状态流转、手势状态机、持久化与导出设计
- [docs/HANDOFF.md](docs/HANDOFF.md) — 交付清单、自动化验证记录、已知问题与后续路线

## License

MIT（如需正式开源，请按需补充 `LICENSE` 文件与版权人信息）。

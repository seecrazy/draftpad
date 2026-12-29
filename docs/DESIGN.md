# DraftPad 设计文档

本文档说明 DraftPad 的模块边界、核心数据流与关键取舍，供后续维护和扩展参考。

## 1. 目标与约束

| 目标 | 约束 / 实现方式 |
| --- | --- |
| 零依赖、零构建 | 纯 HTML + CSS + 原生 ES Module，无 npm、无打包、无 CDN |
| 可离线、可静态托管 | 所有 URL 相对路径；`localStorage` 保存；`.nojekyll` 适配 GitHub Pages |
| 可预测的渲染 | 不缓存位图，所有场景共用 `drawStroke` 从笔迹数组重放 |
| 多页且每页独立 | 每页各自持有 `strokes / historyIndex / viewport`，顶层 `state` 是活动页镜像 |
| 可扩展存储 | `storage.js` 通过 adapter 接口屏蔽同步 / 异步后端 |
| 可访问性 | 原生按钮 + `aria-label` / `aria-pressed` / 状态区 + 键盘快捷键 + 输入焦点隔离 |

不引入框架的原因是应用状态与交互路径有限，原生实现可以保持极小的体积和零供应链风险；代价是事件绑定、DOM 同步需要手写，因此把“纯函数”尽量下沉到 `tools / canvas / storage / export`，让 `app.js` 只做编排。

## 2. 模块职责

```text
index.html        DOM 骨架（工具栏、页签、stage + canvas + 空提示、状态栏、toast）
css/style.css     视觉主题、布局、响应式、data-cursor 光标切换、输入框 / 页签样式
js/tools.js       常量与元数据；clamp / viewport / normalizeStroke；drawStroke
js/canvas.js      DPR 适配；坐标正逆变换；redrawAll；zoomViewportAt；pinchViewportAt
js/storage.js     v2 读写；v1 迁移；归一化；配额 / 错误分类；adapter
js/export.js      离屏渲染；toBlob → toDataURL 降级；命名；触发下载；回收 URL
js/app.js         state、DOM 缓存、事件绑定、手势状态机、多页、保存调度
```

依赖方向严格单向：

```text
app.js ──► tools.js / canvas.js / storage.js / export.js
storage.js ──► tools.js
export.js ──► tools.js / canvas.js
canvas.js ──► tools.js
```

`tools / canvas / storage / export` 均不反向依赖 `app.js`，也不在内部绑定事件。`canvas.js` 的 `redrawAll` 是纯渲染函数：不修改笔迹、不改状态、不触发保存。

## 3. 状态模型

### 3.1 单一状态对象

```js
state = {
  tool, color, lineWidth,          // 工具设置（全局，不随页面保存）
  strokes, historyIndex, viewport, // 当前活动页镜像
  pages: [{ id, name, strokes, historyIndex, clearUndoIndex, viewport }],
  currentPageId,
}
```

不变式：

1. `state.pages` 至少有一项，且 `state.currentPageId` 指向其中一页。
2. 顶层 `strokes / historyIndex / viewport` 与活动页对应字段引用一致；所有修改完成后必须 `syncActivePageFromState()`。
3. `0 ≤ historyIndex ≤ strokes.length`；可见笔迹始终为 `strokes.slice(0, historyIndex)`。
4. `clearUndoIndex` 只允许为 `null`，或满足 `historyIndex === 0 || historyIndex === clearUndoIndex` 的正整数。

### 3.2 状态变更路径

```text
用户操作（按钮 / 快捷键 / 指针）
        │
        ▼
 修改 state（工具设置或活动页历史）
        │
        ├─► DOM 同步：按钮 aria、页签、状态栏、光标、空提示
        ├─► 重绘：redrawAll(canvas, 可见笔迹, viewport, { preview })
        └─► 持久化调度：scheduleSave()（500ms 防抖）
```

所有需要保存的操作最终都经过 `scheduleSave()`：递增 `stateRevision`、状态栏立即显示“保存中…”，500ms 后调用 `persist()`。`persist` 完成时只有 `targetRevision === stateRevision` 才更新状态栏，避免旧请求覆盖新状态。`pagehide` / `visibilitychange(hidden)` 会 `flushSave()`：清理定时器并在需要时立即调用 `persist`；由于默认 localStorage adapter 的 `write` 在调用栈内同步完成，页面销毁前数据已落盘。

## 4. 渲染与视口

### 4.1 DPR 与尺寸

`resizeCanvas(canvas)` 读取 `stage.clientWidth / clientHeight` 与 `window.devicePixelRatio`（上限 4），设置 `canvas.width = round(w × dpr)`、`canvas.height = round(h × dpr)`，并写入 CSS 像素尺寸。`ResizeObserver(stage)` 与 `window resize / orientationchange` 通过 `requestAnimationFrame` 合并后调用 `applyResize()`：调整 backing store、重绘、重新定位正在编辑的文字输入框。

### 4.2 坐标变换

```js
ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
```

- 笔迹坐标均为世界坐标（逻辑坐标）。
- `toCanvasCoords(clientX, clientY, canvas, viewport)` 先通过 `canvas.getBoundingClientRect()` 还原到容器局部 CSS 像素（可兼容外部 CSS transform 缩放），再逆变换 `(local - offset) / scale`。
- `toCssCoords(x, y, viewport)` 用于把文字输入框定位到对应世界坐标；`toLocalCssPoint` 供缩放 / 捏合锚点使用。

### 4.3 缩放与平移

- **滚轮**：`factor = exp(-deltaY × 0.0016)`，deltaY 先按 `deltaMode` 归一化并限制在 ±240；`zoomViewportAt` 以光标所在局部点为不动点，scale 夹紧到 `[0.2, 5]`。绘制 / 平移 / 捏合进行中忽略滚轮。
- **平移**：空格 + 左键拖拽（仅非触屏）或鼠标中键拖拽；按下时记录 `startViewport` 与起始 client 坐标，移动时偏移量为增量，不累积误差。
- **双指捏合**：以两指中点为锚点，`scale = clamp(startScale × distance / startDistance)`，同时按中点位移平移；`pinchViewportAt` 保证两指中点下的世界坐标保持不动。
- 每页的 `viewport` 独立保存；重置视图回到 `{ scale: 1, offsetX: 0, offsetY: 0 }`。

### 4.4 平滑笔迹

`drawStroke` 对自由笔迹使用中点二次贝塞尔：从首点出发，对相邻采样点取中点作为曲线终点、前一个采样点作为控制点；单点（或所有点重合）用 `arc` 画圆点并填充。橡皮复用同一路径绘制函数，将 `lineWidth × 1.8` 作为线宽并使用 `destination-out`。

直线 / 矩形 / 圆形均为拖拽预览：按下时记录 `x1, y1`，移动中更新 `x2, y2`，松手提交。形状工具以 `Math.min` 规范化矩形方向，避免负宽高；圆形半径为两点距离。

## 5. 手势状态机

```text
                 ┌──────────── 第二指落下 ───────────┐
                 ▼                                   │
 idle ──按下──► draw / pan ──第二指落下──► pinch ──抬起一指──► 单指残留（touchLocked）──全部抬起──► idle
  │                │                         ▲   │
  │                │ 抬起 / pointercancel    │   └─ 仍 ≥2 指：用剩余两指重新锚定 pinch
  │                ▼                         │
  └─ 文字工具 ─► 内联输入框               第三指：仅记录，不参与计算
```

- `pointers: Map<pointerId, { clientX, clientY, pointerType }>` 记录所有按下的指针；`gesture` 记录当前主手势（`draw / pan / pinch / null`）。
- **绘制**：只接受主指针的 `pointermove`，优先消费 `getCoalescedEvents()` 提高采样率；`pointercancel` 丢弃当前笔迹。
- **触屏互斥**：第二根手指落下时，如果正在绘制或平移，直接丢弃未提交的笔迹并进入捏合。捏合中抬起一根手指后，若仍有手指残留则置 `touchLocked = true`，这些手指的移动和抬起不会触发绘制，直到所有触屏指针离场。
- **指针捕获**：每个按下指针尝试 `setPointerCapture`，结束 / 取消 / 失焦 / 切页时统一 `releasePointer`，防止指针移出画布丢失 `pointerup`。
- **窗口失焦**：`cancelPointerInteractions({ saveViewport: true })` 清理指针与手势；如正在平移 / 捏合则保存视口。
- **绘制中的收起**：撤销、重做、清空、导出一律先 `commitTextEditor()` 并结束或丢弃当前绘制手势；导出时若正在绘制，会先提交该笔迹再渲染。

## 6. 历史模型

- 每个页面保存完整 `strokes` 数组与 `historyIndex`（可见数量）。新笔迹先截断 `strokes.splice(historyIndex)` 再追加，`historyIndex = strokes.length`。
- 撤销：`historyIndex - 1`；重做：`historyIndex + 1`；两者在边界处 no-op，按钮 `disabled` 同步。
- **清空**：`clearUndoIndex = historyIndex; historyIndex = 0`，`strokes` 不变。
  - `historyIndex === 0 && clearUndoIndex > 0`（刚清空）：撤销可恢复到 `clearUndoIndex`；重做禁用。
  - `historyIndex === clearUndoIndex`（已撤销清空）：重做可再次清空；执行普通撤销会丢弃 `clearUndoIndex` 并回退到 `clearUndoIndex - 1`。
  - 新笔迹会丢弃 `clearUndoIndex` 并截断重做分支。
  - 该锚点随页面保存到 `draftpad:v2`，刷新后“清空 → 撤销恢复”依然成立；归一化时丢弃不一致的锚点。

> 设计取舍：没有把清空实现成推入一个“清空标记笔迹”，也没有真的清空 `strokes`。前者会污染导出与渲染逻辑，后者会丢失历史。用每页一个整数锚点即可覆盖需求且容易校验。

## 7. 多页

- 页签使用“外层 `div.page-tab-wrap` + `button.page-tab` + `button.page-close`”结构，重命名开始时原地替换为 `input.page-rename-input`，避免重建 DOM 丢失正在进行的交互。
- 页签正文由 `textContent` 写入；`updateTabsState()` 原地更新序号、名称、`aria-current`、关闭按钮禁用状态。
- 切换页面：提交文字编辑 → 取消指针手势 → 回写当前页 → 切换 `currentPageId` → 读入目标页 → 更新页签 / 历史按钮 / 状态栏 / 光标 / 重绘 → 调度保存。
- 删除页面：至少保留一页；删除当前页时优先落到原位置右侧页，否则落到新的最后一页；删除非当前页只更新页签。
- 新增页面默认名为 `第 max(已有默认页最大 N + 1, 页数 + 1) 页`，避免重命名后新增页重名或序号突兀。
- 每页的视图状态不共享；切换后状态栏缩放百分比即时反映该页视口。

## 8. 文字输入

1. 文字工具在画布按下时，计算世界坐标，创建 `<input class="text-editor">` 追加到 `#stage`（非 Canvas 内），`maxLength = 200`，`autocomplete = off`。
2. 输入框位置由 `toCssCoords(world, viewport)` 映射并夹紧在舞台内；缩放或窗口尺寸变化时同步更新字号与位置。
3. `Enter` 提交、`Esc` 取消、失焦提交；`compositionstart/end` 与 `isComposing / keyCode === 229` 用于跳过输入法组合中的 Enter。
4. 提交时折叠换行、去除首尾空白，空文本不生成笔迹；生成 `{ tool:'text', color, fontSize: lineWidth × 4, x, y, text }`。
5. 渲染文字使用 `ctx.fillText(text, ...)`，DOM 中只用 `input.value` / `textContent`，全程未出现 `innerHTML`。

## 9. 持久化与迁移

### 9.1 读写流程

```text
saveState(input, options?)
  ├─ 数组 → 单页 v2 文档（兼容旧签名）
  ├─ { pages, currentPageId } → normalizeDocument
  ├─ JSON.stringify
  └─ adapter.write('draftpad:v2', raw)
       ├─ 同步 throw → classifyFailure（区分 quota / error）
       └─ Promise → 同样分类，返回 { ok, persistent? }

loadState()
  ├─ adapter.read('draftpad:v2') → 解析 + normalizeDocument → 有效则返回
  ├─ 否则读 'draftpad:v1' → 数组 或 { strokes, viewport } → 迁移为单页 v2
  │    ├─ saveState(迁移结果) 成功 → 删除 v1
  │    └─ 保存失败（如配额已满）→ 保留 v1 并仍返回内存中的迁移结果
  └─ 都没有 → null
```

- 归一化：过滤非法笔迹（复用 `normalizeStroke`）、夹紧 `historyIndex`、限制页名 24 字符、去重页 ID、回退无效 `currentPageId`、裁剪视口 scale 到 `[0.2, 5]`。
- 配额识别：`QuotaExceededError`、`NS_ERROR_DOM_QUOTA_REACHED`、`code 22 / 1014` 或消息包含 `quota`。
- `clearState()` 同时移除 v1 / v2 两个 key，仅供测试与重置使用；界面“清空”按钮不调用它。

### 9.2 Adapter 接口

```ts
interface StorageAdapter {
  read(key: string): string | null | Promise<string | null>;
  write(key: string, value: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
  persistent?: boolean; // 默认 true；false 时界面显示“仅本次会话”
}
```

- 默认：探测 `window.localStorage` 可用则使用 `createLocalStorageAdapter`，否则降级 `createMemoryAdapter`（隐私模式 / 沙箱环境）。
- `setStorageAdapter` 校验三个方法齐全，否则抛 `TypeError`。
- 未来接入 IndexedDB：实现 `read / write / remove` 返回 Promise，在 `init()` 读取数据之前调用 `setStorageAdapter` 即可；异步写入期间界面会保持“保存中…”直到 Promise 落定。若需要离线队列或冲突合并，可在 adapter 内部实现，不影响上层协议。

## 10. 导出设计

`exportPNG(canvas, strokes, { dpr?, date? })`：

1. 创建离屏 `<canvas>`，尺寸与主画布 backing store 完全一致（`canvas.width × canvas.height`）。
2. 以 `source-over` 铺 `#fffef7`，再以 `setTransform(dpr, 0, 0, dpr, 0, 0)` 重放全部笔迹——不使用 `viewport`，所以输出为逻辑坐标 1:1 的完整内容。
3. 橡皮 `destination-out` 擦出的透明区域，通过 `destination-over` 在底层再次填充纸张色，保证最终 PNG 全不透明。
4. 优先 `canvas.toBlob(cb, 'image/png')`；返回 `null`、抛错或环境不支持时降级 `toDataURL('image/png')`。
5. 创建临时 `<a download>` 触发下载，`blob:` URL 延迟 1 秒 `revokeObjectURL`；文件名 `draftpad-YYYYMMDD-HHmmss.png`（本地时间）。
6. `app.js` 在导出前提交文字、完成进行中的笔迹；导出期间按钮 `disabled`、`aria-busy="true"`、文案“导出中…”；成功 / 失败通过不阻塞操作的 `#toast`（`role="status"`）提示。

> 分辨率取舍：导出尺寸等于当前画布物理像素（`逻辑尺寸 × dpr`）。这样用户看到的画布内容与导出图像构图完全一致，同时在高分屏上保留细节；代价是导出尺寸取决于导出时的窗口与 DPR。

## 11. 可访问性与快捷键

- 所有按钮为原生 `<button>`，含 `aria-label`；工具与颜色按钮切换 `aria-pressed`；`#stage` 通过 `data-cursor` 驱动 CSS 光标，不依赖颜色单独传达状态。
- 页签容器为 `<nav aria-label="草稿页面">`，当前页 `aria-current="page"`；仅剩一页时关闭按钮 `disabled` 并更新 `aria-label`。
- 工具栏、状态栏、空提示、保存状态均有语义；`#toast` 使用 `role="status"`。
- 快捷键在 `window` 上只绑定一次 `keydown / keyup`；焦点位于输入类控件时跳过字母快捷键与撤销 / 重做（避免抢夺输入框的原生撤销）。空格仅在焦点不在按钮 / 链接 / 输入类控件时进入平移模式；鼠标激活按钮后主动 `blur`，键盘激活（Enter / Space，`event.detail === 0`）则保留焦点以便连续键盘操作。
- `prefers-reduced-motion` 下禁用过渡与动画。

## 12. 已知取舍

- 多标签页同时编辑不做锁或合并，后写入者覆盖。
- 窗口缩放不重排已有笔迹（世界坐标不变），仅改变可视区域与导出尺寸。
- `historyIndex` 的“重做分支在刷新后保留”带来一个可感知行为：撤销后刷新，重做仍可用；新笔迹或继续撤销才会截断该分支。这与多数绘图应用一致，也保证“清空 → 刷新 → 撤销恢复”可用。
- 文字输入框是覆盖在 Canvas 上的 DOM 元素，极端缩放下按可视字号夹紧到 14–96px 以便输入，最终绘制仍使用保存的 `fontSize`。

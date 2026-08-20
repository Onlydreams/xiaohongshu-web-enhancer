# 小红书首页标题关键词过滤与紧凑瀑布流技术方案

> 状态：Implemented through Stage 3；阶段 4 的 Edge 深度验收与 Chrome 核心验收已通过；对抗式代码审查后的动态不稳定布局、无 URL 信号根替换和旧根 rAF 竞态均已通过 Chrome 真实故障注入，阶段 4 只剩兼容性矩阵
> 日期：2026-08-08
> 适用仓库：`xiaohongshu-web-enhancer`
> 目标产物：现有单文件 Userscript `xiaohongshu-enhance.user.js`

本修订版吸收了两轮对抗式评审和阶段 0 实测，重点收紧：动态列数验证、根本地 gate transaction、路由 fallback、Mutation/Resize 调度、提交回滚、全过滤加载保护和测试基础设施。第二轮提出的 6 个 P1 均成立并纳入设计；P2 中 journal 职责、性能协议、runtime seam 和标题属性变化成立。全命中实验没有产生追加批次，因此 MVP 明确不实现缺少数据依据的运行时熔断。

## 1. 决策摘要

在现有小红书 Userscript 中增加“首页标题关键词过滤”，并保持以下核心决策：

1. 仅处理 `https://www.xiaohongshu.com/explore`，包括所有 `?channel_id=...` 分类。
2. 仅读取笔记标题 DOM，不匹配作者、点赞数，不读取额外账号数据。
3. 命中后只在本地隐藏卡片，不点击“不感兴趣”，不调用小红书接口，不发送网络请求。
4. 首屏、分类切换、SPA 返回、信息流刷新和无限滚动均在下一次绘制前完成关键词判定；命中卡片和尚未定位的新卡片在就绪前不可见。由已提交的 `/explore` 进入 `/explore/<note-id>` 详情遮罩且信息流根未变化时，保留 active class 和完整 ready 提交，返回时不得重新过滤或闪动；直接打开详情或根已失效时仍 fail-open。
5. 不接受同列卡片之间因过滤产生的中间空洞。脚本动态识别网站当前原生列，但保留每张卡片的原生列归属，仅在列内扣除命中卡片高度；不再假设当前 DOM 包含从 y=0 开始的完整信息流，也不重新执行跨列最短列分配。
6. 不删除、移动或重建 Vue 管理的卡片 DOM；不覆盖网站原始内联 `transform` 和 `height`。
7. 脚本只通过自有 `data-*` 和 CSS 自定义属性临时覆盖视觉布局，关闭功能后完整恢复网站原布局。
8. 每次接管新根或新的响应式布局模型前，必须先用未过滤卡片执行“影子布局验证”；任一选择器、定位模型、宽度、间距或坐标不吻合时立即 fail-open。
9. 新功能与现有“自动只看图文”保持独立状态和生命周期，不复用完成标记、Observer 或 timeout。
10. 关键词判定保持同步；几何排版与 DOM 写入按帧合并，每帧最多一次。新卡通过 card-ready gate 保持不可见，因此几何计算不需要阻塞 MutationObserver 回调。
11. 可见性 gate 属于具体根和 transaction epoch，不使用可被旧任务误解除的全局 gate。初次 gate 受文档启动后绝对 6 秒期限约束；每次新根处理还有独立、不可重置的短 watchdog。
12. 全部卡片命中时保留接管前的网站原生根高度作为 scroll runway，不将根高度压到 `0px`，避免无界触发网站原生加载哨兵。
13. 首版只有首页信息流一种实现，不提前建立正式 Adapter 接口；出现第二个页面实现后再抽取共享控制器与 Adapter seam。

## 2. 背景与实测依据

### 2.1 当前页面结构

2026-08-08 在真实 `/explore` 页面确认：

```text
列表根：#exploreFeeds.feeds-container
卡片：  :scope > section.note-item[data-note-id]
标题：  a.title[href^="/explore/"]
范围：  location.pathname === "/explore"
```

实现不得依赖：

- `data-v-*`；
- 具体 `data-index` 值；
- 具体频道 ID；
- 混淆后的 CSS 自定义属性名；
- Vue 实例、组件私有状态或内部网络数据。

### 2.2 当前瀑布流实现

当前信息流不是 CSS Grid、CSS Columns 或浏览器原生 masonry，而是 JavaScript 计算坐标的绝对定位布局：

```css
.feeds-container {
  position: relative;
}

.note-item {
  position: absolute;
  left: 0;
  top: 0;
}
```

容器高度和卡片位置由网站写入内联样式：

```html
<div id="exploreFeeds" style="height: 3483.04px">
  <section class="note-item" style="transform: translate(568px, 278.604px)">
```

当前一次四列视口实测参数：

| 参数 | 数值 |
| --- | ---: |
| 容器宽度 | 1112px |
| 卡片宽度 | 260px |
| 列数 | 4 |
| 水平间距 | 24px |
| 垂直间距 | 12px |

关系为：

```text
4 × 260 + 3 × 24 = 1112
```

### 2.3 网站排版算法

网站按卡片 DOM 顺序，将下一张卡片放入当前累计高度最小的列；高度相同时选择最左列：

```js
columnIndex = indexOfShortestColumn(columnHeights);
x = columnIndex * (cardWidth + horizontalGap);
y = columnHeights[columnIndex];
columnHeights[columnIndex] = y + cardHeight + verticalGap;
```

容器高度为最终最大的列累计高度，包含末尾垂直间距：

```js
rootHeight = Math.max(...columnHeights);
```

使用当前页面 32 张卡片的实际高度复算，所有卡片位置与网站内联 `transform` 一致，最大误差不超过 `0.005px`；复算容器高度与网站内联高度一致。

该证据只证明初始完整窗口使用最短列算法，不能证明当前 DOM 永远保留全部历史卡片。阶段 0 后续验证确认网站会虚拟化深滚动内容，因此该算法只用于验证网站的原生列模型，不再直接作为过滤后的全根重排算法。

### 2.4 阶段 0 新增实测

同日使用真实登录页面完成第一批只读验证：

| 场景 | 结果 |
| --- | --- |
| 默认视口 `innerWidth=2008` | 根宽 1500px、卡宽约 274.396px、5 列、间距 32/16px；卡片坐标最大误差约 0.0167px |
| 1120px 视口 | 根宽约 908px、卡宽约 286.667px、3 列；坐标最大误差约 0.00494px |
| 1360px 稳定后 | 4 列坐标最大误差约 0.0051px，但根高度长期保留旧值 |
| 1600px 稳定后 | 5 列坐标最大误差约 0.0334px，但根高度长期保留旧值 |
| 900px 视口 | 根进入 `.layout-frozen`，仍保留旧三列坐标；按宽度推导两列会产生 2000px 以上误差，必须 fail-open |

用户随后在实际浏览器补充确认：稳定信息流会随可用宽度在 **2～5 列**之间变化。这里的稳定两列样本与上表 `.layout-frozen` 中“按宽度推导两列”的中间态不是同一证据；实现和验收必须同时覆盖稳定 2、3、4、5 列，并在 `.layout-frozen` 时继续 fail-open。

随后自动扫描稳定两列响应区间，并选择三点匿名 fixture：695px 视口对应根宽 671.333px、卡宽 329.5px；500px 对应 476px/232px；300px 对应 296px/142px。三点列 x 分别为 `[0, 341.5]`、`[0, 244]`、`[0, 154]`，水平/垂直间距均为 12/6px，连续两帧最大变化为 0。三点均非 `.layout-frozen`，逐卡数据见 `test/fixtures/native-layout-two-column.json`。

其他关键证据：

- 根 padding/border 均为 0，`box-sizing: border-box`。
- 根下存在 `DIV.floating-btn-sets`，但它是 `position: fixed`，不参与瀑布流；不能把所有异构直接子节点一概拒绝，只拒绝参与根布局或改变卡片顺序的节点。
- 响应式变化时卡片坐标会更新，根内联高度可能长期不更新；坐标模型验证与根高度可信度必须分开。
- 深滚动 7 次时，连接卡片数在 22～72 间上下波动，根高度从约 2755px 增至 18017px；说明网站会移除视口外卡片，而不是无限保留全部 DOM。
- 深滚动样本第一张连接卡片 y 已约 12703px。当前 58 张连接卡片按原生 x 分为 5 列，各列内部相邻 y 连续性最大误差约 0.0959px。
- 模拟每 7 张过滤 1 张并仅做列内位移，没有重叠；列内间距误差仍不超过约 0.0959px。
- 两次多频道全命中 30 秒实验分别覆盖 42 张/6057.271px 和美食频道 22 张/3556.042px；卡片数、根高度和 Mutation 批次全程不变，Resource Timing 条目分别只增加 5 条和 1 条并收敛，没有出现无界信息流追加。

因此阶段 0 否决“把当前直接子卡片从 y=0 重新执行最短列算法”的实现，改用第 9 节的虚拟窗口列内压缩。

### 2.5 已排除的方案

已经真实验证：隐藏一张已完成布局的卡片后发送合成 `resize` 事件，网站不会重新计算瀑布流：

- 容器高度不变；
- 其他卡片 `transform` 不变；
- 恢复被隐藏卡片后原布局可正常恢复。

因此不采用以下方案：

- `display: none` 后仅发送 `resize`；
- 删除 Vue 卡片节点；
- 修改网站列表数据或 Vue 私有状态；
- 调用或拦截小红书接口；
- 强行使用网站的 `.static-layout` 类。该类当前只是无换行 flex 布局，不是可复用瀑布流。
- 对虚拟化后的当前 DOM 从 y=0 执行全根最短列重排。
- 在 `.layout-frozen` 或响应式中间态接管布局。

## 3. 目标与非目标

### 3.1 目标

- 支持中文、英文、Emoji 和大小写不敏感的标题子串匹配。
- 配置变化时只编译一次关键词，不在每张卡片上读取存储。
- 所有信息流进入方式均不显示命中卡片的中间状态。
- 过滤后保留网站原生列归属，在每列内部紧凑上移，不留同列中间空洞或重叠。
- 响应式宽度变化、卡片高度变化和无限滚动后维持正确布局。
- 禁用、清空关键词、离开 `/explore` 或发生异常时完整恢复网站原布局。
- 保持单文件、无第三方运行时依赖和现有 Node 内置测试体系。

### 3.2 非目标

首版不覆盖：

- 搜索结果；
- 个人主页；
- 笔记详情；
- RED；
- 直播；
- 作者、正文、标签或互动数据匹配；
- 正则表达式、通配符、词组逻辑或导入导出；
- 命中原因提示、统计面板或占位卡片；
- 选中文字加入屏蔽词；
- 拦截网络响应或修改网站内部数据。

## 4. 行为契约

### 4.1 过滤契约

1. 仅在 `location.pathname === '/explore'` 且功能开启、规范化关键词非空时过滤。
2. 仅使用卡片内已验证的标题链接文本作为匹配输入。
3. 标题不存在或为空时不得匹配作者等其他文本；该卡片暂时按未命中处理，并继续观察后续标题变化。
4. 匹配为不区分大小写的子串匹配。
5. 空关键词必须忽略；重复关键词按规范化结果去重。
6. 脚本不得把原始关键词或命中关键词写入页面 DOM。
7. 只有带脚本专属所有权属性的卡片才允许由脚本恢复。

### 4.2 无感契约

1. 配置有效期间，CSS 自动预门控任何尚未 `ready` 且未显式 `bypass` 的新信息流根，因此不依赖 250ms～500ms polling 才开始隐藏。
2. 已就绪根中新插入的卡片在完成匹配和定位前不可见。
3. MutationObserver 回调必须同步完成受影响卡片的关键词判定，但匹配结果先写入 transaction 的内存计划；不得在坐标提交前单独翻转既有卡片的 `data-xhs-enhancer-title-filtered`。
4. 几何测量和排版写入不在 MutationObserver 回调内全量同步执行；统一合并到下一帧，每帧最多一次。未就绪新卡继续由 card-ready gate 隐藏；同一根仍有可信提交时在等待期间继续显示上一完整提交。强制样式读取前必须先加 bypass 再撤 ready；提交时必须先写 ready 再撤 bypass，禁止以“同一 JS 任务不会绘制”为由允许两个可见 gate 同时缺失。
5. 文档内首次接管允许预 gate；一旦已经成功提交过，关闭后重启、SPA 返回或网站替换信息流根都必须先以脚本自有 bypass 展示新根的原生布局，稳定提交的同一帧再撤销 bypass。不得因当前 `committedState` 已恢复清空而退回首次空白门控。
6. 配置变化、既有标题命中结果翻转或 native epoch 重建时，先开启绑定 `root + generation + epoch` 的 transaction；再同步计算待提交匹配状态，最后一次性提交过滤属性、列内坐标、根高度和 ready，或原子回滚。
7. 初次 root gate 不得越过文档启动后的绝对 6 秒显示期限；该期限不由 `pageshow`、`popstate`、频道切换或根替换重置。
8. 每个后续新根拥有独立且不可重置的短 watchdog，目标上限为 250ms；实现前通过真实页面性能实验确认。watchdog 只能结束与自身 epoch 相同的 transaction。
9. watchdog 或异常发生时只能进入两个原子终态：恢复上一代完整已提交状态；若不存在可信旧提交，则完整恢复网站布局并给该根写入 `bypass`。禁止只撤 gate 后留下混合状态。

### 4.3 恢复契约

以下场景必须恢复脚本修改：

- 用户关闭功能；
- 用户清空关键词；
- 页面离开 `/explore`；
- 当前信息流根断开；
- 必要尺寸或间距无效；
- 布局计算抛出异常；
- 控制器停止。

恢复只移除脚本自有属性和 CSS 自定义属性，不猜测或重写网站原始值。

### 4.4 与“自动只看图文”的契约

- 现有每文档一次自动点击、6 秒显示期限和 15 秒自动化期限保持原样。
- 关键词模块不得读取或修改 `automaticClickAttempted`、`automaticFilterCompleted`、`feedVisibilityRevealed` 等现有状态。
- 现有 `revealFeed()` 只移除“自动只看图文”的 pending class；关键词模块使用独立 root-ready gate。
- 关键词初次命中判定必须同步完成；几何布局可以按帧合并，但关键词 gate 不得延长现有文档启动后的 6 秒绝对显示期限。
- 用户手动取消“只看图文”不会关闭标题关键词过滤；两个功能分别尊重各自配置和用户意图。

## 5. 模块与 seam

### 5.1 外部接口

首版在 Userscript IIFE 内提供一个深模块：

```js
createFeedTitleKeywordFilterController({ runtime, logger })
```

返回最小接口：

```js
{
  start(initialSettings),
  updateSettings(nextSettings),
  stop(),
}
```

bootstrap 同步读取设置后调用 `start(initialSettings)`；菜单回调通过 `updateSettings()` 更新运行态；测试通过同一 interface 验证可观察行为。`start()` 不得自己读取 GM 存储或注册菜单。

Userscript bootstrap 负责 GM 存储、菜单注册和初始设置读取，再通过 `updateSettings()` 驱动控制器。控制器隐藏以下实现细节：

- 路由判断；
- 根发现与替换；
- MutationObserver 和 ResizeObserver；
- 标题规范化和匹配；
- 卡片所有权；
- 紧凑瀑布流计算；
- 可见性门控；
- fail-open 恢复。

`runtime` 是仅供实现与测试使用的内部 seam，生产环境由 `createBrowserRuntime()` 提供默认实现。它把浏览器细节收敛为三组能力，避免控制器构造 interface 暴露十多个平铺依赖：

```js
{
  document,
  location,
  findRootReplacementObserverTarget(root),
  observers: {
    createMutationObserver(callback),
    createResizeObserver(callback),
  },
  scheduler: {
    now(),
    requestFrame(callback),
    cancelFrame(id),
    setTimer(callback, delay),
    clearTimer(id),
  },
  routeSignals: {
    subscribe(callback),
  },
}
```

bootstrap 的 GM/menu 测试通过独立小函数完成，不塞入布局控制器。这样外部 interface 仍只有 `start/updateSettings/stop`，浏览器替身集中在一个内部 runtime seam。

### 5.2 首版不建立正式 Adapter

只有 `/explore` 一种页面实现时，正式 Adapter 只会把少量 DOM 函数包装成浅接口。首版保留以下内部函数即可：

```js
isExploreRoute()
findExploreFeedRoot()
collectAffectedCards(root, mutationRecords)
getCardTitle(card)
```

出现搜索页等第二种实现后，再提取真实 seam：

```js
createKeywordFilterController(adapter)
```

Adapter 到时负责页面范围、根发现、卡片收集和标题提取；匹配、配置、所有权和生命周期保持共享。

### 5.3 纯布局模块

紧凑排版计算独立为纯函数模块：

```js
computeColumnCompaction({
  items,
  verticalGap,
  priorContributions,
  previousLogicalRootHeight,
  coversFeedStart,
  coversRootTail,
})
```

输入项目：

```js
{
  id,
  element,
  height,
  filtered,
  nativeX,
  nativeY,
}
```

输出：

```js
{
  columnCount,
  containerHeight,
  contributions,
  cards: [
    { element, filtered, x?, y? },
  ],
}
```

该函数不读写 DOM、不读取配置、不产生副作用，算法测试直接通过此接口完成。

列由当前卡片原生 `nativeX` 在容差内聚类得到，不写死四列或五列。函数保留每张卡片的原生 x，只在同列内按 native y 顺序累计扣除已过滤卡片的 `height + verticalGap`。`priorContributions` 保存同一 native layout epoch 中已虚拟化移除的过滤卡贡献，按卡片 id 去重，避免重复扣除。

根高度策略：

- 当前窗口覆盖信息流起点或原生根尾部时，可由调整后的各列末端计算新高度。
- 当前窗口既不覆盖起点也不覆盖尾部时，不因虚拟化删除连接卡片而缩短根；至少保留 `previousLogicalRootHeight`。
- 当前窗口全部命中时继续使用第 9.6 节 scroll runway。

### 5.4 影子布局验证模块

接管判断独立为纯比较模块：

```js
validateNativeMasonryModel({
  snapshot,
  positionTolerance,
})
```

DOM 测量集中在内部函数：

```js
measureNativeLayout(root) -> NativeLayoutSnapshot
```

`NativeLayoutSnapshot` 至少包含：

```js
{
  root: {
    borderBoxWidth,
    borderBoxHeight,
    position,
    boxSizing,
    padding,
    border,
    inlineHeight,
  },
  gaps: { horizontal, vertical },
  cards: [
    { element, borderBoxWidth, borderBoxHeight, position, x, y },
  ],
  otherDirectChildren,
  scrollY,
}
```

所有尺寸均为未取整的 CSS pixel 浮点值。它负责读取 DOM 和 computed style；纯布局与纯 validation 只消费 DTO，不接触 Element 或 computed style。只有以下条件同时满足才允许启用 compacted：

- 所有参与卡片宽度在容差内一致；
- 根是 `position: relative` 且内容盒起点与卡片坐标原点吻合；
- 卡片是 `position: absolute`；
- 网站 transform 是受支持的纯二维平移；
- 根未处于 `.static-layout`、`.layout-frozen` 或其他未知布局模式；
- 非卡片直接子节点只有已验证不参与根布局的 `position: fixed` 浮层；其他异构节点 fail-open；
- 原生 x 聚类后的相邻列间距与 `cardWidth + horizontalGap` 在容差内一致；
- 每列至少有两张连接卡片，并且按 y 排序后满足 `nextY ≈ previousY + previousHeight + verticalGap`；
- transform 中不包含列内压缩无法保留的额外分量。

首版不泛化未知 box model：根任一 padding 或 border 超过容差即拒绝接管。此时 `containerWidth = snapshot.root.borderBoxWidth`，写入 CSS `height` 与计算高度使用同一零 padding/border 几何。未来确有真实页面需要时，再单独增加非零 padding/border 换算与 fixture。

位置容差由多视口实测确定；当前稳定 2/3/4/5 列及深滚动样本支持不超过 `0.1px`。根原生高度不再作为响应式 shadow validation 的硬条件，因为阶段 0 已确认它会长期滞后；改为记录：

```js
coversFeedStart = everyColumnHasFirstCardNearY0
coversRootTail = abs(maxNativeCardEnd + verticalGap - nativeRootHeight) <= tolerance
```

两者都为 false 时仍可压缩当前连接窗口，但不得据此缩短已有 logical root height。样本不足时保持 pending，直到足够卡片出现；到达 transaction deadline 仍不足则写 bypass。

## 6. 配置与菜单

### 6.1 Userscript 元数据

当前 `@grant none` 改为：

```js
// @grant GM_getValue
// @grant GM_setValue
// @grant GM_registerMenuCommand
// @grant window.onurlchange
```

不增加：

```text
GM_xmlhttpRequest
@connect
unsafeWindow
```

`window.onurlchange` 是 Tampermonkey 的显式 SPA 能力，必须做 capability detection；不能假设 Violentmonkey 提供完全相同的事件语义。Violentmonkey 或能力缺失环境使用第 10.2 节定义的可停止 fallback。

继续保持：

```js
// @match  https://www.xiaohongshu.com/*
// @run-at document-start
// @noframes
```

### 6.2 存储键

```js
const FEED_TITLE_FILTER_STORAGE = Object.freeze({
  enabled: 'xhsEnhancer.feedTitleKeywordFilter.enabled',
  keywords: 'xhsEnhancer.feedTitleKeywordFilter.keywords',
});
```

默认值：

```js
enabled = true;
keywords = '';
```

因此脚本升级后默认无过滤行为；用户保存非空关键词后立即生效。

### 6.3 菜单

注册两个动态菜单项：

- 状态菜单：`标题关键词屏蔽：未配置`、`标题关键词屏蔽：已开启（N 个词）` 或 `标题关键词屏蔽：已关闭（已保存 N 个词）`。未配置时点击直接打开编辑框，其余状态点击后切换启用状态。
- 编辑菜单：`编辑标题屏蔽词` 或 `编辑标题屏蔽词（N 个）`。

`N` 取规范化、忽略空项并去重后的有效关键词数量。菜单不得展示原始关键词；状态变化时使用 `GM_registerMenuCommand` 返回的 ID 更新原菜单项，不重复注册命令。

编辑格式：

```text
关键词A|关键词B|关键词C
```

保存流程：

1. 保留用户输入的原始顺序和文本，便于下次编辑。
2. 写入 GM 存储。
3. 在内存中重新编译规范化词表并增加配置版本号。
4. 调用 `updateSettings()` 同步重扫当前根。
5. 空字符串视为清空，立即恢复全部脚本过滤。

## 7. 关键词规范化与匹配

### 7.1 文本规范化

```js
function normalizeBlockKeywordText(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}
```

不进行 NFKC 等激进 Unicode 转换，避免全角、兼容字符等产生非预期扩大匹配。

### 7.2 配置编译

```js
function compileBlockKeywords(rawKeywords) {
  return [...new Set(
    String(rawKeywords ?? '')
      .split('|')
      .map(normalizeBlockKeywordText)
      .filter(Boolean)
      .map((keyword) => keyword.toLowerCase()),
  )];
}
```

配置只在启动或菜单保存后编译一次。

### 7.3 标题匹配

```js
function matchesAnyBlockKeyword(title, compiledKeywords) {
  const normalizedTitle = normalizeBlockKeywordText(title).toLowerCase();
  return compiledKeywords.some((keyword) =>
    normalizedTitle.includes(keyword),
  );
}
```

首版只需布尔结果，不返回命中关键词，减少敏感配置进入其他状态的机会。

## 8. DOM 所有权与 CSS

### 8.1 所有权名称

HTML 根状态：

```text
xhs-enhancer-title-filter-active
```

`active` 表示当前设置有效，并且控制器正在展示可信的标题过滤状态。它通常只存在于精确的 `/explore`，但从已提交首页进入 `/explore/<note-id>` 详情遮罩时可与同一根的 `ready` 提交一起保留；不得只保留 active 却撤销 `ready/bypass`，否则预隐藏 CSS 会错误隐藏背景。真正离开 Explore 页面、直接打开详情或详情期间根失效时，必须先移除 active，再恢复根和卡片；返回同一未变化根时保持原提交，不执行交接。

信息流根属性：

```text
data-xhs-enhancer-title-filter-ready
data-xhs-enhancer-title-filter-bypass
data-xhs-enhancer-compacted
data-xhs-enhancer-owned
```

`ready` 表示存在完整已提交脚本布局；`bypass` 表示该根本代 fail-open 并显示网站布局。两者互斥。重试同一根时先开启新 transaction，再移除 `bypass`；旧 epoch 无权修改新 transaction 的状态。

卡片属性：

```text
data-xhs-enhancer-owned
data-xhs-enhancer-card-ready
data-xhs-enhancer-title-filtered
```

脚本 CSS 自定义属性：

```text
--xhs-enhancer-x
--xhs-enhancer-y
--xhs-enhancer-feed-height
```

### 8.2 CSS 规则

```css
html.xhs-enhancer-title-filter-active
  #exploreFeeds:not([data-xhs-enhancer-title-filter-ready]):not(
    [data-xhs-enhancer-title-filter-bypass]
  ) {
  visibility: hidden !important;
  pointer-events: none !important;
}

html.xhs-enhancer-title-filter-active
  #exploreFeeds[data-xhs-enhancer-compacted]
  > section.note-item[data-note-id]:not([data-xhs-enhancer-card-ready]) {
  visibility: hidden !important;
  pointer-events: none !important;
}

html.xhs-enhancer-title-filter-active
  #exploreFeeds
  > section.note-item[data-xhs-enhancer-title-filtered] {
  display: none !important;
}

html.xhs-enhancer-title-filter-active
  #exploreFeeds[data-xhs-enhancer-compacted] {
  height: var(--xhs-enhancer-feed-height) !important;
}

html.xhs-enhancer-title-filter-active
  #exploreFeeds[data-xhs-enhancer-compacted]
  > section.note-item[data-xhs-enhancer-card-ready]:not(
    [data-xhs-enhancer-title-filtered]
  ) {
  transform: translate(
    var(--xhs-enhancer-x),
    var(--xhs-enhancer-y)
  ) !important;
  transition: none !important;
}

@media (prefers-reduced-motion: reduce) {
  html.xhs-enhancer-title-filter-active
    #exploreFeeds[data-xhs-enhancer-compacted]
    > section.note-item {
    transition: none !important;
  }
}
```

关键词模块的根本地 gate 禁止修改 `opacity`，避免触发现有“自动只看图文”使用的 120ms 淡入。compacted 卡片始终禁用自身 transform transition；卡片内部图片等子元素的站点动效不受影响。

脚本不修改网站原始 `style.transform` 或 `style.height`；CSS 自定义属性和 `!important` 只在专属根属性存在时生效。

## 9. 紧凑瀑布流算法

### 9.1 Native layout epoch 与测量

网站的虚拟化、频道刷新和响应式变化会改变原生坐标语义。控制器为每套稳定原生列模型维护 `nativeLayoutEpoch`。以下任一情况开始新 epoch：

- 根实例替换；
- 频道/原生刷新导致卡片集合大规模替换且 y 回到起点；
- 卡片宽度、原生 x 列集合或间距变化；
- `.layout-frozen` 结束后取得新的稳定坐标快照。

新 epoch 丢弃旧列贡献 ledger，不能把旧列上的过滤高度套到新列。测量流程：

1. 开启 root transaction，保存上一完整已提交脚本状态，并移除该根 `ready`/`bypass` 使其进入 CSS 预门控。
2. transaction journal 在工作帧内暂时撤销脚本过滤和 compacted 覆盖，使全部卡片恢复网站原始可测量状态；首次未提交根保持不可见，已有提交根则必须在该帧返回前提交新状态或恢复旧 `ready`。任何超时或异常必须恢复这些临时写入。
3. 调用 `measureNativeLayout(root)`，以 `getBoundingClientRect()` 统一读取根和卡片未取整 border-box；读取 computed padding、border、box-sizing、position 和网站内联 transform，形成 `NativeLayoutSnapshot`。
4. 按 DOM 顺序收集根的直接子卡片，并记录所有非卡片直接子节点。
5. 同步读取每张卡片标题并把匹配结果写入内存计划，不提前写过滤 DOM 属性。
6. 解析每张卡片原生 translate，记录 native x/y；验证所有参与卡片宽度在容差内一致。
7. 从根的计算样式读取当前语义化公开值：

```js
--horizontalGapPx
--verticalGapPx
```

8. 按 native x 聚类列，并验证相邻列步长与 `cardWidth + horizontalGap` 一致。
9. 每列按 native y 排序，验证当前连接窗口内相邻卡片满足 `nextY ≈ previousY + previousHeight + verticalGap`。
10. 在第一次 DOM 提交前再次检查 `scheduler.now() <= transaction.deadlineAt`；长任务导致 timer 尚未执行也不得迟到提交。

不使用卡片 `data-width` / `data-height` 计算总高度，因为它们只描述封面媒体比例，不包含标题和作者区域。

### 9.2 输入校验

以下条件任一失败即 fail-open：

- 根已断开；
- 根宽度不是有限正数；
- 根 padding 或 border 不是容差内的零值；
- 任一卡片宽度不是有限正数或卡片宽度不一致；
- 任一未过滤卡片高度不是有限非负数；
- 横向或纵向间距不是有限非负数；
- native x 无法聚类成至少一列；
- 输出包含非有限坐标或高度。
- 根不是受支持的相对定位模型；
- 任一卡片不是受支持的绝对定位模型；
- 网站 transform 含 scale、rotate、skew、3D 或无法解析的值；
- 根进入 `.static-layout`、`.layout-frozen` 或其他未验证布局模式；
- 根存在影响卡片顺序或布局的异构直接子节点；
- 相邻 native x 步长与卡宽+横向间距不吻合；
- 任一列少于两张卡，或列内 native y 连续性误差超过容差。

`position: fixed` 且已验证不参与根尺寸的 `.floating-btn-sets` 可以忽略；其他非卡片直接子节点默认拒绝。

### 9.3 虚拟化窗口状态

为同一 native epoch 维护：

```js
{
  contributionsByCardId,
  logicalRootHeight,
  nativeColumnXs,
  seenCardIds,
  prunedCardIds,
}
```

过滤贡献：

```js
{
  cardId,
  nativeColumnX,
  nativeY,
  amount: cardHeight + verticalGap,
}
```

卡片被网站虚拟化移除时，不删除其已提交过滤贡献；重新插入同 id 时不得重复累计。开始新 native epoch、关键词配置 revision 改变、关闭功能或 stop 时清空 ledger。配置变化必须清空离屏 contribution，因为已虚拟化卡片的标题不可重新判定，旧关键词贡献不能沿用。

### 9.4 原生列归属内压缩

```js
function computeColumnCompaction(input) {
  const columns = groupByNativeX(input.items);
  const placements = [];
  const contributions = dedupe(input.priorContributions);

  for (const column of columns) {
    let removedBefore = contributionBeforeWindow(column, contributions);

    for (const item of sortByNativeY(column.items)) {
      if (item.filtered) {
        addContributionOnce(contributions, item);
        removedBefore += item.height + input.verticalGap;
        continue;
      }

      placements.push({
        element: item.element,
        x: item.nativeX,
        y: item.nativeY - removedBefore,
      });
    }
  }

  return {
    columnCount: columns.length,
    cards: buildCompleteCardPlans(input.items, placements),
    contributions,
    containerHeight: deriveLogicalRootHeight(input, placements),
  };
}
```

此算法不会把卡片调到另一列，因此不需要知道已被虚拟化删除的所有历史卡片，也不会破坏网站基于原生列高作出的后续分配。它保证的是连接窗口内每列连续，不追求跨列重新平衡。

根高度推导：

1. `coversFeedStart` 或 `coversRootTail` 为真：用各列调整后末端的最大值。
2. 两者都为假：`max(previousLogicalRootHeight, adjustedConnectedEnd)`，禁止因 DOM prune 缩短滚动范围。
3. 网站原生根高度响应式滞后时，只记录诊断，不据此否决已经通过列坐标验证的模型。
4. native epoch 变化且当前窗口既不覆盖起点也不覆盖尾部时，先以网站原生高度为 runway，只压缩当前连接窗口。

### 9.5 提交阶段

只有完整测量、充分的 shadow validation 和过滤后计算全部成功才提交。每次提交属于一个不可复用的 `RootTransaction`：

```js
{
  root,
  rootGeneration,
  epoch,
  deadlineAt,
  previousCommittedState,
  journal,
  status,
}
```

提交顺序：

1. 验证 transaction 仍是当前 `root + generation + epoch`，根仍连接，且 `scheduler.now()` 未超过 deadline。
2. 命中卡片先从 card ResizeObserver 中 `unobserve`，再写入 `data-xhs-enhancer-title-filtered`。
3. 未命中卡片写入 `--xhs-enhancer-x/y`，移除旧 filtered，并确保观察同一种 border-box 高度。
4. 所有已处理卡片写入 `data-xhs-enhancer-owned` 和 `data-xhs-enhancer-card-ready`。
5. 根写入 owned、`--xhs-enhancer-feed-height` 和 compacted，并移除 bypass。
6. 在最后可见性写入前再次验证 epoch 和 deadline。
7. 最后写入 root ready；只有这一步使整代新布局可见。
8. 成功后取消本 transaction watchdog，把本代元素转入 `ownedElementsByGeneration`，提交 contributions/native epoch ledger，再关闭 journal。

任一步骤失败、超时或 transaction 失效时调用同一个 `finishRootTransaction(transaction, 'rollback')`：

- 仅当 epoch 仍匹配时结束当前 transaction；旧 transaction 不得修改新根或新 epoch。
- 按可逆 journal 恢复 transaction 开始前的完整脚本状态，包括临时测量写入和 Observer 订阅。
- 上一已提交状态仍可信时恢复其 ready；否则调用 `restoreWebsiteLayout()` 并给当前根写入 bypass。

提交顺序确保不存在“新过滤属性已经可见，但坐标仍属于旧代”的混合状态。

### 9.6 空结果

全部卡片被过滤时不使用纯算法输出的 `0px` 作为视觉根高度。首版固定采用：

```js
effectiveContainerHeight = Math.max(
  snapshot.root.borderBoxHeight,
  previousLogicalRootHeight,
);
```

即保留 transaction 测量阶段撤销脚本覆盖后得到的原生浮点根高度或已提交 logical root height 中较大者作为 scroll runway：

- 所有命中卡片仍保持隐藏；
- 不产生中间卡片空洞，因为没有可见卡片；
- 底部哨兵不会因为脚本主动把根压到 0 而持续停留在视口；
- 用户继续滚动到底部时，网站仍可按自身逻辑加载下一批。

阶段 0 的两次真实全命中实验已完成：首个样本在 30 秒内保持 42 张连接卡片、6057.271px 根高度和 0 个 Mutation 批次，Resource Timing 条目增加 5 条后收敛；美食频道保持 22 张连接卡片、3556.042px 根高度和 0 个 Mutation 批次，Resource Timing 条目只增加 1 条。两个样本均支持 native scroll runway，不存在持续追加证据。若后续出现原生高度不足以抑制加载风暴的证据，则 fail-open 到网站原布局，不猜测新的最小高度，也不拦截网站请求。

“脚本不主动发送网络请求”和“脚本布局不会诱发无界网站原生加载”作为两个独立验收项。

运行时熔断属于合理的纵深保护，但阈值不能凭空指定。阶段 0 同时记录“无用户滚动时的追加批次频率、连续全命中批次和根高度变化”：

- 当前实验没有出现追加批次，无法据此定义有意义的异常阈值；MVP 不实现伪精确 append circuit breaker。
- 保证收窄为“native/logical root height 保留 + 发布前多频道实验 + 网站改版后的 shadow validation、异常恢复和版本更新”。
- 如果未来多次实测得到可区分正常无限滚动与静止加载风暴的低误报判据，再单独设计按根 generation 的熔断；不得监听或拦截网络。

## 10. 生命周期

### 10.1 启动

```text
document-start
  → 记录 documentStartedAt 与初次 6 秒绝对可见性截止时间
  → 同步读取并编译 GM 设置
  → 安装局部 CSS
  → 若设置有效：先安装独立 emergency watchdog，再添加 active
  → 创建 runtime 和控制器
  → 注册菜单并启动路由协调
  → 若当前为 /explore，进入根发现
```

只有 emergency watchdog 成功安装后才允许添加 active。启动阶段本身也可能失败，因此不能只保护布局函数。即使菜单注册、runtime/Observer 构造或首次根扫描抛错，watchdog 也会在文档启动后 6 秒内移除 active 或把当前 pending 根标记为 bypass，恢复网站可见性。

初次 gate 和后续新根 gate 使用不同期限：

- 初次信息流：transaction 绝对截止时间不晚于 `documentStartedAt + 6000ms`，任何页面事件不得重置。
- 根替换：每代根拥有独立、不可续期的短 transaction watchdog，初始目标为 250ms；该目标必须先通过真实浏览器性能实验。
- watchdog 捕获具体 `root + generation + epoch`。到期只可回滚同 epoch transaction；必须在回调开始和第一次 DOM 写入前比较 epoch 与 `scheduler.now()`，避免 timer 被长任务推迟时发生迟到提交。

### 10.2 路由协调

路由协调内部组合：

- `pageshow`；
- `popstate`；
- 可用时的 Navigation API `currententrychange`；
- Tampermonkey 中显式授权且可用时的 `window.onurlchange`；
- 当前根的连接状态、稳定祖先观察和可停止的低频 route/root identity fallback。

不修改 `history.pushState` / `replaceState`，不注入页面上下文脚本。

不能假定所有环境都提供完全相同的 `urlchange` 事件。缺少可靠 URL 事件能力时，250ms 轻量 route fallback 在 controller started 且设置有效期间跨路由持续存在；不能在离开 `/explore` 时清理，否则无法发现再次进入。仅在设置失效或 `stop()` 时停止。

当前真实 DOM 中 `#exploreFeeds` 位于稳定应用挂载点 `#app` 之下；连接根后观察 `#app` 的 `childList/subtree`，当前根一旦断开便立即重新协调根身份。找不到该祖先或浏览器没有产生可用信号时，250ms fallback 继续兜底。文档已经显示过信息流后，新根在发现时立即写脚本自有 bypass，先展示网站原生布局，再等待稳定提交，不依赖下一次 fallback 才恢复可见。

fallback 的路由/根身份检查持续低成本运行，但对 bypass 根执行完整测量和 shadow validation 的自动恢复采用指数退避，单次旁路周期最多 5 次、最长间隔 4 秒。根 class、直接子结构、根宽或配置发生真实变化时重置预算并立即重试；因此永久不支持的布局不会每 250ms 无限执行完整验证，同时同宽度、缺少后续 Resize 信号的瞬态旁路仍可自行恢复。

每次信号只调用幂等的 `reconcileRoute()`：

```js
if (!isExploreRoute() || !settingsAreEffective()) {
  deactivateRouteProcessing();
  return;
}

activateAndFindRoot();
```

`deactivateRouteProcessing()` 停止根发现、root identity fallback 和根 Observer，并恢复/清理当前根；只有设置失效或 `stop()` 才移除 HTML active。分类只改变 query string 时仍处于 `/explore`；根或卡片变化由 DOM 生命周期处理。

### 10.3 根发现

仅在目标路由、配置有效且未连接根时，使用临时发现 Observer：

```js
observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
});
```

Observer 必须在找到根、真正离开 Explore 页面、配置失效、达到固定发现期限或 `stop()` 时停止，不能在整个文档生命周期持续无效观察。同根详情遮罩期间保留根 Observer 但暂停增量布局：mutation、配置变化及真实 resize 只标记返回后刷新；返回时若根和几何均未变化则 no-op。根断开/替换或不存在可信提交时先同步移除 active，再断开 Observer 和恢复 DOM，使详情遮罩下的网站原生背景 fail-open。关键词模块的初次发现期限就是 `documentStartedAt + 6000ms`；现有自动只看图文的 15 秒期限属于另一状态机，不能复用或延长。初次期限到达仍没有可处理根时，停止发现并移除 active，使以后迟到出现的根直接使用网站布局；只有新的路由 generation 或配置 revision 才允许以新的短 transaction 重试。

active CSS 会让任何新根在 Observer 发现前就保持 pending。找到根后立即断开发现 Observer，创建该根 transaction，先完成 shadow validation，再连接：

- 信息流 MutationObserver；
- 已验证稳定祖先的替换 Observer；
- 根宽度 ResizeObserver；
- 可见卡片高度 ResizeObserver。

### 10.4 根替换

只观察根的直接父节点不充分：如果父节点本身一起被 Vue 替换，旧 Observer 不会继续报告新树。实现采用双重信号：优先观察真实页面已确认存在的应用挂载祖先 `#app`；若它不存在则不猜测其他构建节点，并由 route/root identity fallback 检查旧根是否断开及当前查询是否返回新实例。

检测到当前根断开或 `findExploreFeedRoot()` 返回不同实例时：

1. 断开旧根相关 Observer。
2. 取消旧根 watchdog；旧 transaction 按自身 journal 回滚旧根，不能操作任何全局 gate。
3. 清除旧根和旧卡片的脚本所有权与 subscription registry。
4. 丢弃旧根引用与测量缓存。
5. 取消尚未提交的布局帧并增加 `rootGeneration`，使旧异步任务失效。
6. 新根因缺少 ready/bypass 已被 CSS 预门控；立即创建新 epoch transaction。尚未出现时启动有固定期限的临时发现 Observer。

### 10.5 卡片新增和标题变化

信息流 Observer 配置：

```js
{
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: ['href', 'class'],
  subtree: true,
}
```

MutationObserver 回调：

1. 仅处理信息流根的直接卡片新增、移除、重排，标题链接自身/文本变化，以及可能使 anchor 进入或离开标题选择器的 `href`/`class` 变化。
2. 属性回调先限定 target 为直接卡片内 anchor，再查询该卡当前标题；作者、点赞数、图片、角标等无关变化不得触发标题重匹配或全量布局。
3. 从相关新增元素、标题文本/属性节点及其最近卡片收集受影响卡片到 `Set`。
4. 新卡片默认因缺少 `data-xhs-enhancer-card-ready` 而不可见。
5. 在当前 Mutation 回调内同步提取标题并把匹配结果写入 `pendingMatchByCard`，不得延迟关键词判定。
6. 新卡无需开启整根 transaction；它继续由 card-ready gate 隐藏到 append commit。既有卡片的匹配结果发生翻转时，先创建 root transaction 并保持上一完整提交可见；进入工作帧后才临时移除 root ready、测量并原子提交，不得提前翻转 filtered DOM 属性或跨帧留下不可见根。
7. 几何测量和 DOM 提交合并到下一次 `requestAnimationFrame`；同一帧无论收到多少 Mutation/Resize 通知，最多执行一次布局任务。
8. 根 class 进入 `.layout-frozen`/`.static-layout`，或直接子结构出现未验证节点时，立即恢复网站布局并写 bypass；不等待下一帧 validation 或 250ms watchdog。已验证的 fixed `.floating-btn-sets` 不触发该路径。

调度器区分三种 DOM 变化：

- `append`：新卡原生 y 位于已观察尾部，读取 native x/y 后按当前列贡献增量定位。
- `virtualizationPrune`：已见卡片从连接 DOM 移除，但根高度/原生 y 没有重置；取消 Observer 和元素所有权，但保留其已提交过滤 contribution 与 logical root height。
- `nativeEpochReset`：频道刷新、根替换、列 x/宽度/间距变化、原生 y 回到起点或卡片集合大规模替换；撤销旧布局并建立新 native epoch。

无法可靠分类的删除、重排或坐标跳变直接 fail-open。禁止把 virtualization prune 当作“对剩余 DOM 从 y=0 全量重排”。

### 10.6 尺寸变化

ResizeObserver 行为：

- 根：只比较与布局模型一致的 border-box 宽度；宽度变化使列数、间距和 shadow validation 缓存全部失效，但忽略脚本自身高度变化。
- 可见卡片：使用与首次测量相同的 border-box 指标，只在高度与缓存值存在有效差异后安排布局。
- 过滤卡片在 `display:none` 前先取消观察；配置恢复时在同一工作帧的根 gate 内恢复显示、重新测量后再观察，等待 rAF 时上一完整提交保持可见。
- ResizeObserver 回调只更新脏标记并安排 rAF，不在回调中同步写 `transform` 或根高度。

ResizeObserver 回调必须比较旧值并测试连续通知次数，避免自激循环。根宽变化后先恢复网站布局；`.layout-frozen` 期间保持 bypass。该 class 退出后至少取得两次一致的 native x/y 快照才开始新 native epoch。原生根高度可能滞后，不作为快照稳定条件。

### 10.7 配置更新

```text
updateSettings
  → 持久化由菜单层完成
  → 编译新关键词
  → 增加配置版本
  → 清空上一配置 revision 的 contribution ledger
  → 无效配置：停用并恢复
  → 有效配置：保持/添加 active，并创建 root transaction
  → 同步重新判定当前标题到内存计划
  → 设置 fullLayout 脏标记并安排单个布局帧
```

配置更新期间不得提前修改 filtered DOM 属性。关键词判定同步完成；尺寸读取、shadow validation 和 DOM 写入仍遵守按帧调度。任何异常或超时都通过同一 RootTransaction 回滚。

## 11. 状态模型

控制器内部状态：

```js
{
  started,
  documentStartedAt,
  initialVisibilityDeadlineAt,
  routeActive,
  routeGeneration,
  suspendedUntilRouteOrSettingsChange,
  settings: {
    enabled,
    rawKeywords,
    compiledKeywords,
    revision,
  },
  root,
  rootGeneration,
  nextTransactionEpoch,
  activeTransaction,
  committedState,
  lastRootWidth,
  nativeSnapshot,
  validatedLayoutModel,
  nativeLayoutEpoch,
  nativeColumnXs,
  contributionsByCardId: Map,
  logicalRootHeight,
  seenCardIds: Set,
  prunedCardIds: Set,
  cardMeasurements: WeakMap,
  pendingMatchByCard: WeakMap,
  pendingCards: Set,
  pendingLayoutKind,
  layoutFrameId,
  ownedElementsByGeneration: Map,
  observerSubscriptions: Set,
  discoveryObserver,
  feedObserver,
  stableAncestorObserver,
  rootResizeObserver,
  cardResizeObserver,
  routeFallbackTimer,
  routeCleanup,
}
```

重要不变量：

1. 同一时间最多连接一个信息流根。
2. 没有有效配置时不得保留任何紧凑布局覆盖。
3. Mutation 回调返回前，所有受影响卡片都已完成关键词判定并写入内存计划；DOM 过滤状态只在原子提交中改变。
4. 同一时间最多有一个待执行布局帧和一个 active RootTransaction；旧 generation/epoch 的任务、watchdog 和 finally 均不得影响当前 transaction。
5. root-ready 存在时，当前根内所有直接卡片必须已经 card-ready 或被过滤。
6. compacted 存在时，所有未过滤卡片必须有有效的 x/y 自定义属性，且本代根 shadow validation 已通过。
7. 稳定状态下 ready 与 bypass 互斥；已展示过的文档在测量和提交交接中可以短暂同时存在，但不得同时缺失。两者都不存在的 active CSS 预门控只允许用于文档首次接管。
8. 初次 transaction 不得超过文档启动后 6 秒；后续 transaction 不得超过本代固定 watchdog，任何信号不得续期。过期 transaction 不得迟到提交。
9. 全部命中时根高度至少保留 native root height 与 previous logical root height 的较大者，而不是 `0px`。
10. virtualization prune 不删除 contribution，也不降低 logical root height；native epoch reset 才清空列 ledger。
11. transaction journal、已提交所有权 registry 和 Observer subscription registry 相互独立，各自有明确生命周期。
12. stop 后所有 Observer、帧、定时器、事件和脚本 DOM 所有权必须清理。

## 12. fail-open 与错误处理

### 12.1 原子提交

布局计算先在内存中完成，禁止边计算边改卡片。只有完整输出通过校验后才提交 DOM。

提交仍可能在第 N 个 DOM 写入时抛错，因此 transaction journal 记录“如何撤销本次动作”，而不是只有元素集合：

```js
journal.push({ undo });
```

三类 registry 不得复用：

- `transaction.journal`：仅属于一次未完成 transaction；成功后丢弃，失败时逆序执行。
- `ownedElementsByGeneration`：记录每代已提交根/卡片，供根断开、路由离开和 stop 恢复，包括已移出当前根的卡片。
- `observerSubscriptions`：记录 observer、target 和 box/options，供部分订阅失败和 stop 精确清理。

### 12.2 恢复函数

```js
function restoreWebsiteLayout(root) {
  root?.removeAttribute('data-xhs-enhancer-title-filter-ready');
  root?.removeAttribute('data-xhs-enhancer-title-filter-bypass');
  root?.removeAttribute('data-xhs-enhancer-compacted');
  root?.removeAttribute('data-xhs-enhancer-owned');
  root?.style.removeProperty('--xhs-enhancer-feed-height');

  for (const card of ownedElementsForRootGeneration(root)) {
    card.removeAttribute('data-xhs-enhancer-card-ready');
    card.removeAttribute('data-xhs-enhancer-title-filtered');
    card.removeAttribute('data-xhs-enhancer-owned');
    card.style.removeProperty('--xhs-enhancer-x');
    card.style.removeProperty('--xhs-enhancer-y');
    cardResizeObserver?.unobserve(card);
  }
}
```

恢复函数必须能处理根已断开、卡片已移出根和 Observer 已部分连接；未完成 transaction 的部分写入由其 journal 先回滚。普通恢复会移除 bypass；fail-open 随后显式给仍在 `/explore` 的失败根重新写 bypass。active 在配置失效、`stop()` 或初次 deadline/bootstrap 故障导致控制器暂停时移除。

### 12.3 异常路径

```js
function runGuardedTransaction(transaction, operation) {
  try {
    operation();
  } catch (error) {
    console.error('[XHS Enhancer] 标题过滤失败', error);
    finishRootTransaction(transaction, 'rollback');
  } finally {
    // 旧 epoch 的 finally 不得修改当前 transaction 或根状态。
    finalizeOnlyIfCurrent(transaction);
  }
}
```

每个异步入口都必须进入同一 transaction 错误边界，watchdog 独立兜底。rollback 成功恢复上一提交；没有可信提交时执行 `restoreWebsiteLayout(root)` 后添加 bypass。不得在通用 `finally` 中无条件改变全局 class 或其他根。不允许静默吞错，也不向用户展示阻塞式循环弹窗。

## 13. 性能设计

- GM 存储只在启动和菜单修改时读取。
- 关键词规范化词表按配置版本缓存。
- MutationObserver 只在当前信息流根及经验证的稳定祖先运行。
- 根发现 Observer 找到根后立即断开。
- Mutation 回调只同步处理受影响标题；作者、点赞和图片等无关变化不触发布局。
- 几何任务跨 MutationObserver、ResizeObserver 和配置变化统一合并，每个动画帧最多一次。
- DOM 读取集中在测量阶段，计算阶段不触碰 DOM，写入集中在提交阶段，禁止读写交错。
- append 使用增量列贡献；virtualization prune 只清理连接元素；native epoch reset 才重建当前连接窗口。
- 列内压缩为按列排序后的 O(n log n)，典型列数很小；同一批卡片已按 native y 有序时可线性扫描。
- ResizeObserver 比较上次宽度/高度，忽略无变化通知。
- 不使用持续滚动监听，不接管网站滚动、刷新或返回顶部逻辑。

发布前性能证据分为两层。小红书会虚拟化信息流，真实页面当前只保留约 22～80 张连接卡片，不能把人为复制的 200/500 张 DOM 描述为网站真实负载。因此 32、200、500 使用确定性合成 fixture 检查规模退化；真实页面则对当时最大连接窗口记录浏览器 trace 和绘制行为。两层均记录：

- 当前卡片数量；
- 标题匹配耗时；
- 尺寸读取耗时；
- 纯算法耗时；
- DOM 提交耗时。

初始性能门槛：

- 一批 50 张新增卡片的同步标题判定 p95 小于 2ms。
- 200 张卡片的完整测量、计算和提交 p95 不超过一个 16.7ms 帧预算。
- 500 张卡片合成事务最大耗时不得超过 50ms；真实页面 trace 不得出现脚本连续产生的超过 50ms long task，同一帧不得重复布局。
- 若真实设备无法满足，不发布紧凑接管；先优化增量状态或降级为 fail-open，不能通过延长不可见时间掩盖性能问题。

性能测量协议：

- 合成层记录 CPU、内存、系统和 Node 版本；真实层另记录电源模式、浏览器版本、Userscript 管理器版本和缩放比例。
- 每个 32/200/500 合成场景先预热 5 次，再采集 30 次；使用相同确定性高度 fixture、5 列和 20% 命中比例。
- 合成层复用正式 Userscript 通过测试 hook 暴露的关键词、测量、验证、压实、transaction 提交与恢复实现，分别计时同步分类、DOM API 读取、纯算法、提交和事务总耗时，报告 median、p95 和最大值；fixture 构造与恢复不计入事务。
- 真实层使用页面自然虚拟化后的最大连接窗口，通过 Performance trace 检查 long task、同帧重复布局和 paint；通过逐帧录屏或截图检查插入到下一次绘制前的可见状态，并检查过滤前后滚动锚点。
- Node 合成层只证明 JS 算法和模拟 DOM API 调用的规模特征；模拟元素不会触发布局、样式计算或绘制，不得据此声称真实 CSS 绘制无闪现或真实页面没有 long task。

性能日志不得保留在正式版本。

## 14. 隐私与安全

- 不添加网络权限。
- 不使用 `fetch`、`XMLHttpRequest`、`GM_xmlhttpRequest` 或 WebSocket。
- 不读取 Local Storage、Cookie、IndexedDB、Vue 私有状态或账号资料。
- 仅读取当前页面已经展示的笔记标题和卡片尺寸。
- 关键词只保存在当前 Userscript 的 GM 存储。
- 页面 DOM 只保存布尔所有权标记，不保存关键词原文或命中原因。
- 公开发布前检查文档、日志和测试夹具，禁止包含真实账号、Token、私有页面参数或本机路径。

## 15. 自动测试方案

### 15.1 纯关键词测试

- 连续空白合并和首尾去空白；
- 空关键词忽略；
- 大小写不敏感；
- 中文、英文和 Emoji；
- 重复关键词去重；
- 只匹配标题，不误匹配作者和点赞数。

### 15.2 纯布局算法测试

- 稳定 2、3、4、5 列 fixture，以及深滚动五列样本均能识别原生列；两列 fixture 使用用户实际浏览器采样，不从 `.layout-frozen` 状态推导；
- 过滤首张卡片后只上移同列后续卡片，其他列 x/y 不变；
- 多张连续过滤后同列间距连续且无重叠；
- 58 张虚拟化卡片从约 y=12703 开始时不得重排回 y=0；
- virtualization prune 保留 contribution 和 logical root height，重复插入同 id 不重复扣除；
- native epoch reset 清空旧列 ledger，并按新原生 x 重建；
- 全部过滤时保留 native root height，不压为 `0px`；
- 实际支持范围内的 2～5 列窗口；
- `.layout-frozen` 明确拒绝接管；
- 小数高度和浮点误差；
- 无效宽度、高度、间距拒绝提交；
- 容器高度包含当前网站的末尾垂直间距；
- validation 接受误差范围内的动态原生 x 列和列内 y 连续性；
- 卡片宽度不一致、非 absolute、非纯二维 translate、未知直接子节点和坐标超差均拒绝接管；
- 已验证的 `position:fixed .floating-btn-sets` 不作为布局异构项拒绝；
- 根和卡片统一使用浮点 border-box，不使用 `clientWidth`；
- 根非零 padding/border 拒绝接管；
- 任一原生列少于两张卡时拒绝通过 validation；
- 根高度响应式滞后不否决列坐标模型；窗口不覆盖起点/尾部时不得降低 logical root height；
- 临界缩放、滚动条和 box-sizing fixture 不得因整数取整误通过。

### 15.3 控制器行为测试

- 非 `/explore` 不启动过滤；
- 初始根扫描完成前保持不可见，但文档启动 6 秒后无条件恢复；
- GM 读取、菜单注册、Observer 构造、shadow validation 和第 N 次 DOM 写入分别注入异常时均 fail-open；
- 新根短 watchdog 不被 route、pageshow、popstate 或 Mutation 重置；
- 根 A transaction 后创建根 B transaction，A 的 watchdog、rAF、catch 和 finally 均不能改变 B 的 ready/bypass 或可见性；
- timer 因长任务延迟时，提交前 deadline 检查拒绝迟到写入；
- watchdog 回滚到上一完整 committedState；没有可信旧提交时恢复网站布局并写 bypass；
- 提交顺序保证 root-ready 最后写入；
- 新增卡片在 card-ready 前不可见；
- 标题文本异步出现后重新匹配；
- 标题 href/class 纯属性变化可以进入或离开标题选择器，无关 anchor 属性变化不触发布局；
- 既有卡片未命中→命中和命中→未命中时，Mutation 后/rAF 前 DOM 仍是上一完整提交，不出现混合属性与坐标；
- 同一帧多个 Mutation/Resize 批次只执行一次几何任务；
- 作者、点赞数、图片和角标变化不触发标题判定或布局；
- append-only 延续当前 native epoch 的列贡献；virtualization prune 只移除元素引用并保留已过滤贡献，卡片集合大规模替换或坐标模型变化才开启新 epoch；
- 深滚动窗口从非零 y 开始时不得把当前连接卡片重排回顶部；同一 `data-note-id` 被虚拟化后重新插入不得重复扣除贡献；
- 原生根高度在响应式变化后持续滞后时，只要 x 列与列内连续性稳定仍可通过坐标验证；不覆盖起点/尾部的窗口不得降低 `logicalRootHeight`；
- `.layout-frozen` 期间始终 bypass，连续两份稳定快照恢复后才允许开启新 epoch；
- 稳定祖先及父节点一起替换时，仍能断开旧 Observer 并连接新根；
- `window.onurlchange` 不可用时 route fallback 跨非目标路由继续运行，可覆盖 explore→详情→pushState 返回 explore；同根详情保留 active+ready 提交，返回未变化根时不安排布局，根失效时撤销 active 并 fail-open；设置失效或 stop 后清理；
- 仅靠 root identity polling 时，新根在 polling 发现前已由 active CSS 预门控；
- 禁用、清空、离开路由和 stop 均恢复；
- transaction journal、每代 owned registry 和 subscription registry 分别按生命周期清理；已移出根的卡片也能恢复；
- 尺寸异常时 fail-open；
- ResizeObserver 首次测量与更新使用一致 box，过滤前取消订阅，脚本自身高度变化不形成循环；
- 配置变化后当前卡片立即重新检查；
- 不延长现有 6 秒或 15 秒期限；
- 用户取消“只看图文”后标题过滤继续按自身配置工作。

### 15.4 静态安全断言

源码必须满足：

- 不含 `GM_xmlhttpRequest` grant；
- 不含 `@connect`；
- 不新增网络调用；
- 包含 `@grant window.onurlchange`，同时保留能力检测和 fallback；
- 保持 `@noframes`；
- 保持 `@run-at document-start`；
- 元数据三种 description 功能范围一致。

### 15.5 测试文件规划

- 保留 `test/auto-image-note-filter.test.mjs` 的现有契约测试。
- 新增 `test/feed-title-keyword-filter.test.mjs`。
- 将现有测试 harness 中“只允许查询筛选按钮”的选择器断言扩展为可配置 DOM 映射，但仍保留对意外选择器的失败检查。
- MutationObserver、ResizeObserver 使用实例注册表，测试可以独立驱动每个 observer 并验证 disconnect/unobserve。
- 事件监听器用按事件名的 `Set` 建模，不能用单一回调槽覆盖多个监听器。
- `setTimeout`、interval 和 `requestAnimationFrame` 使用可推进的 fake clock/task queue，禁止把 0ms 同步执行当作真实浏览器时序。
- harness 必须记录布局帧次数、Resize 循环次数、定时器和事件清理状态。
- fake runtime 按 `observers/scheduler/routeSignals` interface 提供替身；测试不直接拼装十多个浏览器全局依赖。
- 不引入 jsdom 或其他第三方依赖，继续使用 Node 内置测试运行器和最小 DOM 模拟。

## 16. 真实浏览器验收

自动测试通过后，将最新源码保存到 Tampermonkey，再分别验证。

### 16.1 过滤与无感

1. `/explore` 硬刷新，命中卡片不闪现。
2. “推荐”切换到至少三个分类，命中卡片不闪现。
3. 分类切换时分别覆盖“根复用”和“根替换”情况。
4. 连续向下滚动触发至少三批新增卡片。
5. 打开笔记详情时确认遮罩后的已过滤信息流保持 active+ready、过滤标记和坐标不变，再关闭详情并确认同一未变化根没有新增布局帧或闪动。
6. 点击小红书右下角刷新信息流。
7. 修改关键词使当前可见卡片从未命中变为命中。
8. 清空、关闭和重新开启功能。
9. 人为让 shadow validation 失败，确认在 gate 期限内恢复原始布局且页面可交互。
10. 确认关键词 gate 不修改 opacity，不触发根节点反复淡入。
11. 在根 A transaction 未完成时替换为根 B，延迟触发 A 的 watchdog/rAF，确认 B 始终保持预门控直到自身提交或 bypass。
12. 分别修改既有标题为命中和取消命中，逐帧确认没有“旧坐标+新过滤属性”的中间状态。
13. 禁用可靠 URL 信号，验证 explore→详情→pushState 返回 explore；route fallback 跨路由存活，新根在轮询发现前不闪现。

### 16.2 布局

1. 所有未过滤卡片无中间空洞。
2. 卡片不重叠、不越出容器。
3. 容器高度覆盖最后一张卡片。
4. 所有未过滤卡片保留网站原生列归属。
5. 在实际浏览器中逐一验证稳定 2、3、4、5 列；四列只是其中一个样本，不能写死。
6. 覆盖窄窗口、宽窗口、侧边栏展开/收起，以及 80%、100%、125% 浏览器缩放；每次接管前 shadow layout 都与原生坐标匹配。
7. 每组 native snapshot 的每列至少包含两张连续卡片；不足时保持 pending，期限到达后显示网站布局。
8. 图片加载和标题两行/一行变化后布局更新。
9. 全部命中后观察至少 30 秒：根保留 native scroll runway，原生加载批次数和网络请求不出现无界增长；据数据决定是否能实现低误报 append circuit breaker。
10. 关闭功能后网站原始 transform 和高度立即恢复。
11. 记录过滤前后 `scrollTop` 和首个可见未过滤卡片；硬刷新、无限滚动、频道切换和 SPA 返回不得出现明显跳跃。若无法接受则停止发布，不通过接管滚动来补偿。
12. 32、200、500 张卡片按第 13 节固定协议达到性能门槛。
13. 深滚动直到首批连接卡片的原生 y 明显大于 0 且连接卡数量至少下降一次；过滤后必须保持当前窗口的原生 y 基线，不得跳回页面顶部。
14. 覆盖响应式变化后“卡片坐标已稳定但根内联高度仍是旧值”的状态；验证不因陈旧根高度误判坐标，也不缩短既有 scroll runway。
15. 覆盖站点进入 `.layout-frozen` 的窄窗口中间态；脚本必须恢复网站布局并等待稳定模型，不能按推导出的列数强行接管。

### 16.3 与现有功能联合验收

1. 硬刷新后“只看图文”仍只自动点击一次。
2. 自动筛选 loading 期间关键词过滤不显示中间内容。
3. 6 秒和 15 秒期限不被频道切换延长。
4. 用户取消“只看图文”后不被再次自动开启。
5. 返回顶部按钮让位规则保持不变。
6. 关键词初次 gate 不延长现有 6 秒可见性期限，后续根 gate 不延长自动只看图文 15 秒期限。

兼容性矩阵至少覆盖：

- Chrome + Tampermonkey；
- Firefox + Tampermonkey；
- Chrome + Violentmonkey；
- Firefox + Violentmonkey。

每组验证硬刷新、频道切换、进入详情后 SPA 返回、根替换和用户脚本停用恢复。某组合没有 `urlchange` 时必须确认 route fallback 在 started+有效设置期间跨路由存活，并在设置失效或 stop 后清理。

交付报告必须区分：

- 源码和 Node 测试；
- 当前浏览器真实 DOM 和布局验证；
- 仍需用户更新 Tampermonkey 后完成的手动验证。

## 17. 文件变更范围

### 17.1 `xiaohongshu-enhance.user.js`

- 增加 GM grants，包括 Tampermonkey SPA 路由所需的 `window.onurlchange`；
- 增加存储、菜单和关键词模块；
- 增加标题过滤控制器；
- 增加紧凑瀑布流纯算法；
- 增加局部 CSS；
- 保持现有“自动只看图文”状态机逻辑和变量独立；
- 同步三种 `@description`；
- 未进入正式发布流程时不提升 `@version`。

### 17.2 `test/feed-title-keyword-filter.test.mjs`

- 新增关键词、布局、生命周期、恢复和安全测试。

### 17.3 `test/auto-image-note-filter.test.mjs`

- 只扩展测试环境以容纳新模块；
- 不削弱或删除现有行为断言。

### 17.4 `README.md`

- 增加功能说明、菜单格式、支持页面、隐私边界和浏览器验收说明；
- 不再描述“过滤后可能留下空洞”，因为正式方案提供紧凑布局；
- 说明网站改版导致布局数据不可用时会安全回退到网站原布局。

### 17.5 `benchmark/feed-title-filter.bench.mjs`

- 通过正式脚本 test hook 加载权威实现，不复制一套性能算法；
- 固定执行 32/200/500 卡片、5 次预热和 30 次采样；
- 输出环境、分阶段 median/p95/max 和可失败的性能门禁；
- 不声称模拟 DOM API 计时等于真实浏览器 layout/paint。

### 17.6 `package.json`

- 增加无依赖的 `npm run benchmark` 命令；
- 不改变项目构建方式，不增加第三方依赖。

### 17.7 不修改

- `AGENTS.md`；
- `package.json` 依赖；
- 脚本 `@name`、`@namespace`、作者、主页、支持地址和许可证；
- 项目构建方式。

## 18. 实施顺序

### 阶段 0：发布阻断型真实页面实验

1. 在稳定 2、3、4、5 列及 80%、100%、125% 缩放下采集 `NativeLayoutSnapshot`，每组至少覆盖全部列和一次换列；`.layout-frozen` 样本单独记录，不充当稳定两列证据。
2. 验证卡片是否始终同宽、根是否始终 relative、padding/border 是否为零、卡片是否始终 absolute 且仅使用可解析的二维 translate；任一不成立则首版明确 fail-open。
3. 全部命中后保留 native root height，观察 30 秒原生加载批次与 Resource Timing 条目是否有界；首个 `/explore` 样本和美食频道复测均已通过，MVP 不实现无数据依据的 append circuit breaker。
4. 验证 Chrome/Firefox × Tampermonkey/Violentmonkey 的路由信号、跨路由 route fallback、root identity fallback 和 CSS 预门控。
5. 按第 13 节协议测量根 transaction 250ms 目标、32/200/500 卡性能、transform transition 和滚动锚点变化。

截至 2026-08-08，本轮只读真实页面实验已完成稳定 2～5 列核心几何采样，并补充确认了深滚动虚拟化、SPA 详情覆盖层和频道切换；用户执行的两个频道页面变更实验已完成第 3 项。结果记录在 `docs/2026-08-08-feed-title-keyword-filter-stage-0-report.md`。第 4 项需要四种脚本管理器/浏览器环境，第 5 项仍缺 200/500 卡写入与 paint 数据，均不得以本轮只读采样替代。

退出条件：所有阻断型实验通过并记录；失败项必须先调整设计或选择 fail-open，不进入功能实现。

### 阶段 1：测试 harness 与纯逻辑基线

1. 先按 15.5 节重构最小 DOM 测试环境，并保持现有测试全部通过。
2. 实现关键词规范化和编译。
3. 实现纯 `computeColumnCompaction()` 和 virtualization contribution ledger。
4. 实现 `validateNativeMasonryModel()`。
5. 用稳定 2～5 列真实页面数据建立确定性回归测试；四列只是一组 fixture，`.layout-frozen` 另设 fail-open fixture。

退出条件：纯算法与现有测试全部通过。

完成记录（2026-08-08）：

- 已在权威单文件中实现关键词规范化/编译、`validateNativeMasonryModel()` 和 `computeColumnCompaction()`；这些函数尚未被页面控制器调用，不改变现有用户可见行为。
- 测试通过仅测试环境 hook 穿过同一纯逻辑 seam，不复制生产实现。
- 已保存稳定两列三点以及真实 3、4、5 列匿名 fixture；深滚动 58 卡窗口覆盖非零 y 基线、virtualization prune、重复插入去重和 logical root height。
- 配置 revision 改变必须清空旧 contribution ledger，避免已虚拟化卡片的旧关键词贡献污染新配置。
- 阶段 1 完成时 `npm test` 共 30 项通过，其中现有“自动只看图文”16 项保持通过。

阶段 1 退出条件已满足；下一阶段是 DOM 所有权、测量 DTO 与可逆布局，但在阶段 2 完成前不得启用关键词过滤。

### 阶段 2：DOM 所有权与可逆布局

1. 安装局部 CSS。
2. 实现 `NativeLayoutSnapshot`、零 padding/border 校验、充分样本 shadow validation、内存计划和 RootTransaction 原子提交。
3. 验证不修改网站原始 transform、高度或节点结构。
4. 覆盖每个提交步骤、旧 epoch watchdog/rAF、迟到 deadline 和双终态 rollback 的故障注入测试。

退出条件：模拟环境中可以紧凑排列并完整恢复。

完成记录（2026-08-08）：

- 局部 CSS 只有在 `active + owned + compacted + ready` 完整状态下才覆盖根高度、卡片 transform 和过滤显示；当前代码不添加 active class，因此仍无用户可见行为。
- `measureNativeLayout()` 仅读取根、直接卡片、公开间距变量与已验证浮动节点，形成统一浮点 border-box DTO；测量测试确认不改 DOM。
- `computeColumnCompaction()` 现在直接返回 transaction 可提交的完整 `cards` 计划，调用方不再自行合并过滤卡与可见 placement。
- `RootLayoutTransaction` 只写脚本专属属性和 CSS 自定义属性，root ready 始终是最后一次写入；不修改网站原始 `transform`、内联 `height` 或子节点顺序。
- 每项写入都先记录原值和 style priority；成功提交可精确恢复上一提交，任一写入故障则逆序回滚。
- deadline、root connection 和 `isCurrent(root/generation/epoch)` 在每次写入前及最终 ready 前检查；测试覆盖提交中失效、旧根 callback、过期 transaction 和不完整计划。
- 4 卡 transaction 的全部 25 个可能中断点逐一完成故障注入并恢复。当前 `npm test` 共 39 项通过，原有 16 项行为契约保持通过。

阶段 2 退出条件已满足；阶段 3 已在下节记录完成。阶段 4 真实浏览器联合验证完成前，不得把本地模拟测试描述为真实页面验收通过，也不得进入正式发布。

### 阶段 3：生命周期

1. 根发现与根替换。
2. 同步标题判定、按帧几何调度和增量追加。
3. ResizeObserver 宽度和高度变化。
4. 路由进入、离开、SPA 返回、跨路由 route fallback 及 root identity fallback。
5. CSS 新根预门控与 root-local transaction watchdog。
6. 菜单和 GM 持久配置。

退出条件：控制器行为测试全部通过，无 Observer 或事件泄漏。

完成记录（2026-08-08）：

- `createFeedTitleKeywordFilterController()` 对外保持 `start/updateSettings/stop` 三个方法；浏览器能力收敛在可替换 runtime，GM 存储与菜单由独立 bootstrap 负责。
- 配置有效时只在精确的 `/explore` 处理新标题；`urlchange`/`pageshow`/`popstate` 信号与 250ms 可停止 fallback 共同覆盖路由进入、离开、SPA 返回和无事件的根替换。由已提交首页进入 `/explore/<note-id>` 时暂停增量处理并保留同根 active+ready 提交；直接打开详情或根失效时撤 active 并恢复 DOM。
- 临时发现 Observer 找到根后立即断开；当前真实 DOM 使用 `#app` 稳定祖先 Observer 捕获无 URL 信号的根替换，信息流 MutationObserver 只处理直接卡片结构和标题 anchor/text，作者等无关变化不安排布局。
- 新卡在 Mutation 回调内同步完成标题判定，并通过 `card-ready` gate 保持不可见；append transaction 只测量和写入新增卡，旧根在整个等待期保持上一完整提交可见。同一帧若既有卡匹配变化，会把 append work 升级为根 transaction。
- 虚拟化 prune 会恢复并移除断开卡片的 DOM journal/Resize 引用，同时保留同一 native epoch 的过滤 contribution；相同 note id 重插不重复扣除。新增坐标不再连续时升级为 native epoch 重建，而不是沿用错误列尾。
- 根替换、配置变化、既有标题翻转和响应式变化均使用固定 deadline 的可逆根 transaction；旧 generation 的 rAF/watchdog 不能写新根。文档首次接管预 gate；已有提交的同一根在 rAF 和两份稳定快照之间保持上一提交可见，重新连接且没有当前提交的新根则以 bypass 保持网站原生布局可见。初次绝对显示期限仍是文档启动后 6 秒，后续新根 watchdog 为 250ms。
- `.layout-frozen`、`.static-layout` 或未知直接子节点在 Mutation 信号到达时立即 fail-open；退出不稳定模式后必须取得两份完全相同的原生快照才重新接管。无外部变化的 bypass 恢复最多执行 5 次指数退避完整验证，真实 class/结构/宽度/配置变化会重置预算。Observer 构造、测量、计算和提交异常不会阻断独立的“自动只看图文”功能。
- 禁用、清空关键词、真正离开 Explore 页面和 `stop()` 均恢复脚本属性与 CSS 自定义属性，并清理 Observer、事件、rAF 和 timer。真正离开页面固定先撤 document active class、后恢复根所有权；同根详情遮罩保留提交，返回无变化根时 no-op。GM 默认 `enabled=true`、词表为空，升级后无过滤；两个脚本菜单已接入持久化。
- 当前 `npm run check` 共 73 项通过，其中 56 项覆盖标题过滤纯逻辑、DOM transaction、控制器、配置和元数据，原有 17 项“自动只看图文”行为契约保持通过。新增控制器级回归确认：同根详情往返保持原提交且不新增布局帧，详情期间真实标题或关键词变化只在返回后原子更新；真正离开 Explore 仍恢复布局，详情期间根替换则立即 fail-open；稳定祖先 Mutation 会立即发现替换根并先写 bypass；已提交根进入 `.layout-frozen` 会立即恢复网站布局；未知直接子节点会立即 fail-open，永久不支持状态下的 fallback 完整验证不超过 5 次，结构恢复信号仍可立即重新接管。

阶段 3 退出条件已满足。这里证明的是源码和 Node 模拟环境中的状态机、原子性与资源清理；CSS 实际绘制、250ms watchdog、真实无限滚动、缩放和跨脚本管理器兼容性仍属于阶段 4。

### 阶段 4：联合验证

1. 运行 `npm test`。
2. 运行 `npm run check`。
3. 保存最新源码到 Tampermonkey。
4. 完成真实浏览器验收矩阵。
5. 复核阶段 0 的全部阻断型实验仍成立。

退出条件：源码测试、真实 DOM、联合功能和恢复路径全部通过。

2026-08-09 已完成 Edge + Tampermonkey 深度矩阵：最终源码通过无限滚动、真实标题命中、2～5 列及极窄两列反向恢复、80%/100%/125% 真实浏览器缩放往返、关闭/重启/清空、推荐/美食/旅行频道切换、SPA 详情返回、右下角刷新、硬刷新及全命中 30 秒稳定性观察，并据真实页面补上同宽度 bypass 恢复、标题单行高度漂移两个修复。32/200/500 合成门禁及无限滚动/原生刷新主负载 Trace 也已通过。第二份配置/响应式 Trace 暴露同一已提交根跨帧空白，第三份复测暴露重新连接且无当前提交的新根空白，第四份复测进一步证明同一工作帧内先撤 ready 再强制样式读取也能产生可见空白。当前源码已将所有已展示根的交接固定为“先加 bypass、后撤 ready；先写 ready、后撤 bypass”，并新增强制样式读取期间的可见性回归测试。第五份 `Trace-20260809T111413.json` 已验证第三轮修复：147 张截图在桌面多列、窄屏两列和恢复多列过程中均无整根空白、空洞或重叠；20 个工作帧每动画帧最多一次，脚本回调最大 4.101ms，受控 `Layout` 最大 0.586ms，下一次 `PrePaint` 最大 6.837ms。Chrome `151.0.7922.76` + Tampermonkey 核心扩大验收随后通过：登录后硬刷新自动开启“只看图文”，临时标题词唯一命中、无限滚动、频道切换、SPA 坐标返回、2～5 列响应式、关闭/重启/清空、原生刷新与硬刷新恢复均正常；Chrome 视口测试不充当 Edge 真实缩放或 Trace 证据。Chrome 中的动态不稳定布局、无 URL 信号根替换和旧根 rAF 竞态故障注入也已通过。详细证据见 `docs/2026-08-09-feed-title-keyword-filter-stage-4-report.md` 和性能报告。Edge/Chrome + Tampermonkey 验收已完成，阶段 4 仅剩 Firefox 和 Violentmonkey 兼容性矩阵。

### 阶段 5：发布准备

1. [x] 更新 README 和三种 description。
2. [x] 完成公开内容脱敏检查。
3. [x] 将最新回归修复发布版本提升为 `0.2.3`，并与 `package.json` 对齐。
4. [x] 不添加 Greasy Fork 管理的 URL 元数据。

## 19. 验收标准

只有同时满足以下条件才算完成：

- [x] 仅 `/explore` 标题参与匹配。
- [x] 首屏、分类切换、SPA 返回、信息流刷新和无限滚动无命中卡片闪现。
- [x] 最新源码打开详情遮罩时保持已过滤信息流原提交，关闭详情返回同一根时零重新过滤、零布局帧；Node 回归测试与 Edge + Tampermonkey 代理真实 DOM/视觉验收均已通过。
- [x] 旧根 watchdog/rAF/finally 不得改变新根 transaction；超时只产生上一完整提交或网站布局+bypass 两种终态。
- [x] 过滤后无中间空洞和卡片重叠。
- [x] 稳定 2、3、4、5 列及多种缩放下动态 shadow validation 和过滤后布局正确，未写死列数。
- [x] snapshot 使用统一浮点 border-box，样本覆盖全部列与换列；非零 padding/border 和样本不足均 fail-open。
- [x] 网站原始 DOM、transform 和容器高度未被破坏。
- [x] 禁用、清空、离开路由和异常均完整恢复。
- [x] 不读取额外账号数据，不产生脚本网络请求。
- [x] 全部命中时保留 native scroll runway，30 秒观察无无界原生加载。
- [x] 初次 6 秒和自动化 15 秒绝对期限不被任何页面事件重置。
- [ ] Firefox + Tampermonkey，以及 Edge/Chrome/Firefox + Violentmonkey 的兼容性矩阵通过；当前仅完成 Edge/Chrome + Tampermonkey。
- [x] 32/200/500 合成性能门槛通过；真实最大连接窗口的 Performance trace 无脚本 long task/重复布局，滚动锚点没有不可接受跳跃。
- [x] 现有“自动只看图文”全部契约和测试保持通过。
- [x] 新增关键词、布局和生命周期回归测试通过。
- [x] `npm run check` 通过。
- [x] `0.2.3` Tampermonkey 最新副本完成 Edge 用户手工验收。
- [x] `0.2.3` Edge 最新页面完成代理真实 DOM 验证：5 列无重叠、标题命中过滤、详情同根往返及浮动按钮让位均符合契约；初次 6 秒无根期限分支由 Node 控制器回归测试覆盖。
- [ ] Chrome、Firefox 和 Violentmonkey 尚未针对 `0.2.3` 重复兼容性矩阵；旧版本浏览器证据仅保留其原有层级。

## 20. 主要风险与回退

| 风险 | 发现方式 | 回退 |
| --- | --- | --- |
| 网站修改根、卡片或标题结构 | 根/标题缺失、测试失败 | 停用模块并显示网站原布局 |
| 当前宽度、缩放或频道的原生布局不符合动态模型 | shadow validation 超差、卡片异宽或节点类型未知 | 不接管该代根，显示网站原布局；修复前不猜值 |
| box model 或 native 样本不足 | padding/border 非零，或任一候选列没有两张连续卡片 | 保持 pending 到 deadline，随后显示网站布局并写 bypass |
| 网站修改间距变量 | 输入校验或 shadow validation 失败 | 移除 compacted，保留网站布局 |
| 卡片高度异步变化 | ResizeObserver | 重新测量并同步重排 |
| 容器宽度或列数变化 | 根 ResizeObserver | 等 native snapshot 稳定后动态重算并重新 shadow validation；超时则 fail-open |
| 深滚动后网站虚拟化移除旧卡片 | 连接卡数量下降且首个原生 y 大于 0 | 保留按 note id 去重的列贡献和 logical root height；禁止从 y=0 重排当前窗口 |
| 同一卡片被回收后重新插入 | `data-note-id` 在同一 native epoch 重现 | 复用 ledger 记录，不重复累计过滤高度 |
| 响应式变化后根高度滞后 | 列坐标稳定但根高度持续不匹配 | 高度不作为坐标模型硬条件；窗口不覆盖尾部时不得降低 logical root height |
| 站点处于 `.layout-frozen` 中间态 | 根 class 与列坐标不符合当前宽度推导 | 立即显示网站布局并等待连续稳定快照，不在中间态接管 |
| 网站重写内联 transform | 自有 `!important` 仍生效 | 保留网站值；停用时自然恢复 |
| 全部过滤导致加载哨兵连续触发 | 30 秒真实浏览器 Resource Timing、根高度和批次观察 | 保留 native/logical root height；MVP 不猜熔断阈值，复测发现持续追加时对该根 fail-open |
| 旧 transaction 解除新根或迟到提交 | epoch/deadline 竞态测试 | root-local transaction、双重 deadline 检查；旧 epoch 操作无效 |
| 处理异常或部分提交造成空白 | transaction journal 故障注入和 fail-open 测试 | 恢复上一完整提交；无可信提交时恢复网站布局并写 bypass |
| Mutation/Resize 自激或主线程抖动 | 回调/帧/long task 计数 | 标题范围过滤、按帧合并、忽略无变化通知；性能不达标不发布 |
| SPA 信号在脚本管理器间不一致 | 四组合兼容性矩阵 | route fallback 跨路由存活；新根由 active CSS 预门控，root identity fallback 仅目标路由运行 |
| 过滤后滚动位置明显跳跃 | 比较 scrollTop 和首个可见卡片 | 不接管滚动；超出验收阈值则停止发布并重做布局策略 |
| 与现有初次遮罩冲突 | 联合计时测试 | 保持独立 class、状态和清理路径 |

最终回退策略始终是：撤销脚本视觉覆盖并让网站原始内联布局重新生效，而不是继续强制一个不可信的布局结果。

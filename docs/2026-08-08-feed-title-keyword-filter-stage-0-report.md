# 小红书标题关键词过滤：阶段 0 小型验证记录

- 日期：2026-08-08
- 页面：`https://www.xiaohongshu.com/explore`
- 状态：阶段 0 核心架构实验、阶段 1 纯逻辑和阶段 2 可逆 DOM transaction 已完成；生命周期、四组合兼容性和完整 DOM 性能实验待完成
- 隐私边界：只记录聚合几何与数量，不记录标题、账号、笔记 id、请求 URL 或页面 Token

## 1. 本轮结论

1. 当前信息流不是固定四列。自动化只读采样观察到稳定 3、4、5 列，用户实际浏览器进一步确认完整稳定范围为 2～5 列；列数必须由当前原生 x 坐标动态识别。
2. 初始完整窗口的原生坐标符合“按当前最短列放置”的瀑布流模型，但网站会在深滚动时虚拟化回收旧卡片。当前连接 DOM 不能视作从 y=0 开始的完整列表。
3. 过滤后布局不能把当前连接卡片重新从顶部执行最短列分配。正确方向是保留每张卡片的原生列，只在各列内部扣除已过滤卡片的高度。
4. 响应式变化后，卡片 transform 会收敛到新列坐标，但根内联高度可能长期保留旧值。因此根高度不应作为坐标模型的硬等式。
5. 根出现 `.layout-frozen` 时，网站会暂时保留旧列坐标；脚本应 fail-open，等待稳定快照，不能按当前宽度强行推导并接管。
6. `/explore/<note>` 详情以 SPA 覆盖层打开时，信息流根仍可保留；频道切换会批量替换卡片集合。生命周期不能只依赖根是否存在。

上述结果已经修订进主设计文档。阶段 0 尚未通过发布退出条件。

## 2. 已完成实验

### 2.1 初始原生瀑布流

一次宽视口样本：

- 视口约 `2008 × 1236`；
- 根宽约 `1500px`；
- 30 张连接卡片；
- 卡宽约 `274.396px`；
- 原生 5 列；
- 水平间距 `32px`，垂直间距 `16px`；
- 根为 `position: relative`，卡片为 `position: absolute`；
- 根 padding 和 border 均为 0。

用原生卡片高度复算初始最短列坐标，最大坐标误差约 `0.017px`，复算根高度误差小于 `0.001px`。这证明初始完整窗口的原生模型，但不证明深滚动后当前 DOM 仍是完整历史列表。

根还有一个直接子节点 `.floating-btn-sets`，其计算样式为 `position: fixed`。它不参与瀑布流；验证器应显式允许这个已确认的浮动节点，不能把所有非卡片直接子节点一概视为失败。

### 2.2 多列与响应式状态

观察到的稳定样本：

| 视口宽度 | 根宽约值 | 卡宽约值 | 原生列数 | 列坐标验证 |
| ---: | ---: | ---: | ---: | --- |
| 1600 | 1372 | 248.792 | 5 | 最大误差约 `0.033px` |
| 1360 | 1148 | 269 | 4 | 最大误差约 `0.006px` |
| 1120 | 908 | 286.667 | 3 | 最大误差约 `0.005px` |

在 900px 窄视口，根出现 `.layout-frozen`，网站仍保留此前的 3 列坐标；按当前宽度推导 2 列会产生约 2000px 量级的坐标差。该状态必须 bypass。

用户手工实测另外确认了正常稳定的两列信息流。它与上述 `.layout-frozen` 中间态严格区分：两列支持需要采集稳定两列的真实坐标 fixture，不能把根据窄宽度推导的理论两列当作验证通过。

在 1600px 和 1360px 响应式变化后，卡片坐标已经稳定，但根高度仍可能持续保持旧值，等待数秒也不一定更新。设计据此拆开两个判断：

- 用 x 列聚类和同列 y 连续性验证坐标模型；
- 用 `logicalRootHeight` 保守维护滚动范围，不用根高度等式否决已稳定的列坐标。

本轮没有可靠完成 80%、100%、125% 三档浏览器缩放矩阵；视口尺寸采样不能替代缩放验收。

稳定两列不是单一卡宽，而是一段流式响应区间。自动扫描发现当前测试环境在 `696px` 仍为三列、`695px` 已为稳定两列；该临界值只用于 fixture 选点，不能写入运行时代码。继续缩窄时两列保持不变，卡片宽度随根宽连续变化。选择上边界、中段和最窄有效布局三个代表点：

| 视口宽度 | 根宽 | 卡宽 | 列 x | 水平/垂直间距 | 两帧最大变化 | 状态 |
| ---: | ---: | ---: | --- | ---: | ---: | --- |
| 695px | 671.333px | 329.5px | 0 / 341.5 | 12 / 6px | 0px | 稳定两列 |
| 500px | 476px | 232px | 0 / 244 | 12 / 6px | 0px | 稳定两列 |
| 300px | 296px | 142px | 0 / 154 | 12 / 6px | 0px | 稳定两列 |

三组均满足：30 张卡片、每列 15 张、根 `position: relative`、卡片 `position: absolute`、根 padding/border 为零、`.layout-frozen = false`。匿名逐卡几何保存在 `test/fixtures/native-layout-two-column.json`，不包含笔记 id、标题或账号信息。

阶段 1 又以相同隐私边界采集了真实 3、4、5 列逐卡 fixture，保存在 `test/fixtures/native-layout-three-to-five-columns.json`。纯验证测试现已直接覆盖稳定 2～5 列，而不是用生成数据代替真实坐标。

在 695px 样本中根尾部与原生卡片末端只差 6px；缩至 500px 和 300px 后，卡片坐标与尺寸已经稳定，根高度却仍保持旧的 `7370.063px`，尾差分别增至约 1761px 和 3309px。这进一步确认响应式根高度会滞后，不能作为列坐标 shadow validation 的硬条件。

### 2.3 无限滚动与虚拟化

连续深滚动时，直接连接卡片数曾依次出现：

```text
30 → 22 → 52 → 72 → 47 → 66 → 38 → 58
```

数量会下降，证明网站会移除滚出视口的卡片，而不是只追加。一个深滚动窗口中：

- 根高度约 `18017px`；
- 58 张连接卡片；
- 第一批卡片原生 y 约从 `12703px` 开始；
- 5 个原生 x 列；
- 各列相邻卡片仍满足 `nextY ≈ previousY + previousHeight + 16px`，最大误差约 `0.096px`。

若把这 58 张卡片从 y=0 重新执行最短列布局，所有卡片坐标都会失配，最大误差约 `13151px`。模拟“每 7 张过滤 1 张”时，保留原生 x 并只在同列累计扣除过滤高度，可以保持同列连续且不重叠。

因此实现需要：

- `nativeLayoutEpoch` 区分响应式、频道和原生刷新产生的新坐标语义；
- 按 `data-note-id` 去重的过滤贡献 ledger；
- virtualization prune 只移除元素引用，不丢失已过滤贡献；
- 当前窗口既不覆盖起点也不覆盖尾部时，不降低上一份 `logicalRootHeight`。

### 2.4 SPA 与频道切换

- 点击笔记后路径进入 `/explore/<note>`，信息流根仍保留，连接卡片数可能变化；返回后路径恢复 `/explore`。
- 页面上下文中未观察到 Navigation API 和原生 `window.onurlchange` 能力，不能把它们作为唯一信号。Userscript 管理器沙箱仍需单独验证。
- 切换频道后 URL 查询参数和卡片集合批量变化，根是否复用不能作为唯一刷新判据。

路由监听仍采用能力检测加持久 fallback；进入详情时停止过滤控制，返回 `/explore` 时重新核验当前根和 native epoch。

### 2.5 粗略只读性能

在 30 张连接卡片上做 200 次重复读匹配与纯算法计算，`Date.now()` 粗略均值为：

- 读取和标题匹配约 `0.155ms/批`；
- 纯计算约 `0.005ms/批`；
- 合计约 `0.160ms/批`。

这不是正式性能结论：计时分辨率低，不含 DOM 写入、样式计算、paint、p95，也没有覆盖 200/500 张卡片。

### 2.6 全命中 30 秒静止实验

用户在真实 `/explore` 页面执行第 4 节自动恢复脚本，得到：

- 初始及最终连接卡片均为 42 张；
- 30 份逐秒样本的根高度始终为 `6057.271px`；
- `mutationBatches = 0`，没有新增或移除信息流节点；
- `markedCards = 42`，全部来自初始批次；
- Resource Timing 条目从 90 增至 95：约第 11 秒增加 1 条、第 15 秒再增加 4 条，之后到第 30 秒保持 95。

判定：该样本通过“静止全命中不会诱发无界信息流加载”的阶段 0 小实验。资源条目共增加 5 条，但没有伴随卡片、根高度或 Mutation 变化，而且后半程收敛；在不记录请求 URL 的隐私边界下，不能把它归因为信息流请求，也不存在持续线性增长证据。

用户随后在美食频道完成第二次独立复测：

- 初始及最终连接卡片均为 22 张；
- 30 份逐秒样本的根高度始终为 `3556.042px`；
- `mutationBatches = 0`，没有新增或移除信息流节点；
- `markedCards = 22`，全部来自初始批次；
- Resource Timing 条目从 171 增至 172，只在约第 22 秒增加 1 条，之后保持稳定。

| 样本 | 连接卡片 | 根高度 | Mutation 批次 | 资源条目增量 | 结论 |
| --- | ---: | ---: | ---: | ---: | --- |
| 首个 `/explore` 样本 | 42 | 6057.271px | 0 | 5，后半程稳定 | 通过 |
| 美食频道 | 22 | 3556.042px | 0 | 1，随后稳定 | 通过 |

设计决定：两个独立频道样本均支持 MVP 保留 native/logical root height，不添加凭猜测阈值工作的 append circuit breaker。多频道静止全命中实验不再阻断纯算法阶段；正式发布前仍按验收清单随最终实现复测。

## 3. 尚未完成的发布阻断项

1. Chrome/Firefox × Tampermonkey/Violentmonkey 的路由、根替换、预门控和 fallback 矩阵。
2. 稳定 2、3、4、5 列与 80%、100%、125% 真实浏览器缩放矩阵；稳定两列三点 fixture 已完成，但不能替代真实缩放验收。
3. 32/200/500 卡 transaction 的 p50/p95、DOM 写入、样式计算与 paint。
4. 过滤前后滚动锚点与 transform transition 的视觉验收。

全命中实验由用户在真实页面执行；只读浏览器自动化结果与页面变更实验的证据来源保持分开。

## 4. 全命中 30 秒实验与复测脚本

在测试账号、`/explore` 页面打开开发者工具 Console 后粘贴。脚本不会发送请求，不改网站数据，不删除 DOM；它只给当前和新增卡片加临时 `display: none` 属性，保留根原生高度，并在 30 秒后自动恢复。

```js
void (async () => {
  const ROOT_SELECTOR = '#exploreFeeds.feeds-container';
  const CARD_SELECTOR = ':scope > section.note-item[data-note-id]';
  const OWNED_ATTR = 'data-xhs-stage0-all-match';
  const STYLE_ATTR = 'data-xhs-stage0-style';
  const root = document.querySelector(ROOT_SELECTOR);

  if (location.pathname !== '/explore' || !root) {
    console.warn('[xhs-stage0] 请在 /explore 且信息流已出现后运行');
    return;
  }

  document.querySelector(`style[${STYLE_ATTR}]`)?.remove();
  const style = document.createElement('style');
  style.setAttribute(STYLE_ATTR, '');
  style.textContent = `${ROOT_SELECTOR} > section.note-item[${OWNED_ATTR}] { display: none !important; }`;
  document.documentElement.append(style);

  const startedAt = performance.now();
  const initialResourceCount = performance.getEntriesByType('resource').length;
  const samples = [];
  let mutationBatches = 0;
  let addedCards = 0;

  const hideCards = (scope) => {
    const cards = scope === root
      ? root.querySelectorAll(CARD_SELECTOR)
      : scope.matches?.('section.note-item[data-note-id]')
        ? [scope]
        : scope.querySelectorAll?.('section.note-item[data-note-id]') ?? [];
    for (const card of cards) {
      if (card.parentElement === root && !card.hasAttribute(OWNED_ATTR)) {
        card.setAttribute(OWNED_ATTR, '');
        addedCards += 1;
      }
    }
  };

  hideCards(root);
  const observer = new MutationObserver((records) => {
    mutationBatches += 1;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) hideCards(node);
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });

  const sampler = setInterval(() => {
    samples.push({
      elapsedMs: Math.round(performance.now() - startedAt),
      connectedCards: root.querySelectorAll(CARD_SELECTOR).length,
      rootHeight: Math.round(root.getBoundingClientRect().height * 1000) / 1000,
      resourceCount: performance.getEntriesByType('resource').length,
      mutationBatches,
      markedCards: addedCards,
    });
  }, 1000);

  try {
    await new Promise((resolve) => setTimeout(resolve, 30000));
  } finally {
    clearInterval(sampler);
    observer.disconnect();
    root.querySelectorAll(`[${OWNED_ATTR}]`).forEach((card) => card.removeAttribute(OWNED_ATTR));
    style.remove();
  }

  const finalResourceCount = performance.getEntriesByType('resource').length;
  console.log('[xhs-stage0] 30 秒实验完成并已恢复', {
    mutationBatches,
    markedCards: addedCards,
    resourceEntryDelta: finalResourceCount - initialResourceCount,
    samples,
  });
})();
```

判读时看趋势，不凭单个阈值猜测：若静止不滚动时卡片、根高度、资源条目和 mutation 批次持续近似线性增长且没有收敛，说明仅保留 native root height 仍可能诱发加载风暴，首版应 fail-open；若像首个样本一样很快稳定，则继续采用 native/logical root height，MVP 不增加运行时熔断。

## 5. 下一步

1. 阶段 3 已完成根发现、增量按帧调度、Observer、配置、路由生命周期及模拟环境回归测试。
2. 进入阶段 4 前，先把当前源码保存到 Tampermonkey；不得用旧脚本副本执行真实浏览器验收。
3. 阶段 4 补齐真实 2～5 列缩放、无限滚动、频道/SPA、四组合兼容性、250ms watchdog、滚动锚点和完整性能矩阵。

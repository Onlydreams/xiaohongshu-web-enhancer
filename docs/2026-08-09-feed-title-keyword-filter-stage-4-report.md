# 标题关键词过滤阶段 4：Edge/Chrome + Tampermonkey 联合验收记录

> 日期：2026-08-09
> 结论：Edge + Tampermonkey 深度矩阵、Chrome + Tampermonkey 核心矩阵、合成门禁、主负载 Trace、第五份配置/响应式复测，以及 Chrome 动态不稳定布局、无 URL 信号根替换和旧根 rAF 竞态故障注入均通过；仅 Firefox 与 Violentmonkey 兼容性矩阵尚未执行。

## 1. 证据边界

本报告区分三类证据：

1. 源码检查：仓库当前源码执行 `npm run check`，语法检查和 69 项 Node 测试全部通过。
2. 真实浏览器：用户把每次修订后的最新源码保存到 Edge 和 Chrome 的 Tampermonkey，自动化直接读取当前页面 DOM、布局和用户可见状态。
3. 用户操作：Tampermonkey 菜单必须由用户手动点击；自动化在操作前后读取页面状态，不代替脚本管理器 UI 操作。

Edge 的真实缩放由用户手动设置，自动化读取 DPR、CSS 视口和页面布局；视口宽度变化没有充当缩放证据。Chrome 的 2～5 列复测使用浏览器提供的临时响应式视口，结束后已恢复默认视口；它是跨浏览器响应式证据，不冒充 Chrome 80%/125% 真实缩放或 Performance Trace。Violentmonkey 和 Firefox 尚未验证。

## 2. 最终源码的真实页面结果

### 2.1 关键词与无限滚动

- 页面：`/explore?channel_id=homefeed_recommend`
- 关键词：`真的`
- 连续向下滚动四批后，当前连接卡片数达到 60。
- 两条真实命中标题：
  - `吃的干净真的会瘦！！`
  - `真的很热血，啪啪打那群唱衰人的脸乒乓球`
- 两条命中卡片均为 `display: none`。
- 误杀 0，漏杀 0。
- 根和 60 张连接卡片全部为 ready，无 bypass。
- 五列压实后列内最大正间隙误差小于 `0.001px`，最大重叠误差小于 `0.001px`。

### 2.2 响应式 2～5 列

每次宽度切换后等待网站完成原生布局，再检查脚本 ready/bypass、列数、命中状态和列内连续性。

| 视口宽度 | 根宽度 | 实际列数 | 最大连续性误差 | 结果 |
| ---: | ---: | ---: | ---: | --- |
| 1600px | 1372px | 5 | `< 0.001px` | ready；无 bypass；漏杀 0 |
| 1360px | 1148px | 4 | `< 0.001px` | ready；无 bypass；漏杀 0 |
| 1120px | 908px | 3 | `< 0.001px` | ready；无 bypass；漏杀 0 |
| 900px | 852px | 3 | `< 0.001px` | ready；无 bypass；漏杀 0 |
| 695px | 671.333px | 2 | `< 0.002px` | ready；无 bypass；漏杀 0 |
| 500px | 476px | 2 | 本项检查列数与恢复 | 卡宽缩至 232px；ready；无 bypass |

随后按 `500 → 695 → 1600` 反向切换，列数由 `2 → 2 → 5`，三次均 ready、无 bypass、漏杀 0。这同时确认两列不是固定卡片宽度：视口从 695px 缩至 500px 时，卡片宽度由 329.5px 缩至 232px。

### 2.3 配置热切换与恢复

用户通过 Tampermonkey 菜单执行关闭、重新开启和清空关键词，期间不刷新页面。

关闭后：

- 两条命中卡片立即恢复为 `display: block`。
- 根上的 owned、compacted、ready、bypass 和自定义高度全部清零。
- 60 张卡片上的 owned、card-ready、filtered 和自定义 x/y 全部清零。
- 小红书原生内联 transform 与容器高度重新生效。

重新开启后：

- 无需刷新即重新接管 60 张卡片。
- 两条命中卡片重新隐藏。
- 误杀 0、漏杀 0，根 ready 且无 bypass。

清空关键词后：

- 效果与关闭一致，所有脚本布局所有权清零，两条标题恢复显示。
- 再次硬刷新后标题过滤仍保持停用。
- 独立的“自动只看图文”仍重新开启，状态文字为“取消只看图文”。

### 2.4 真实浏览器缩放

用户依次手动设置 Edge 80%、125%，最后恢复 100%；自动化没有用视口覆盖冒充缩放。DPR 和 CSS 视口随缩放变化，证明采样来自真实浏览器缩放。

| 缩放 | DPR | CSS 视口宽度 | 根宽度 | 卡片宽度 | 列数 | 最大连续性误差 | 结果 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 100% 基线 | 1.5 | 1908px | 1500px | 274.396px | 5 | `< 0.001px` | ready；无 bypass；误杀/漏杀 0 |
| 80% | 1.2 | 2385px | 1500.013px | 274.388px | 5 | `≈ 0.047px` | ready；无 bypass；误杀/漏杀 0 |
| 125% | 1.875 | 1526px | 1298.4px | 234px | 5 | `< 0.001px` | ready；无 bypass；误杀/漏杀 0 |
| 恢复 100% | 1.5 | 1908px | 1500px | 274.396px | 5 | `≈ 0.023px` | ready；无 bypass；误杀/漏杀 0 |

四个状态均覆盖 30 张连接卡片和三条真实命中；命中始终为 `display: none`。80% 的约 0.047px 误差来自缩放后的浮点像素，仍低于 0.1px shadow validation 阈值。125% 时卡片宽度动态缩至 234px，进一步确认实现没有写死列宽。

当前页面没有独立的侧边栏展开/收起控件；可见的“更多”是信息入口，不改变侧边栏宽度。侧栏随宽度变化的自适应状态已经包含在 500～1600px 视口矩阵中，因此本轮不虚构不存在的手动状态。

### 2.5 全命中 30 秒加载风暴观察

基于当前旅行频道 30 张标题，生成 9 个单字符临时关键词 `的|！|｜|海|班|了|女|@|吃`，逐条验证能够覆盖当前全部标题。应用后先确认 30/30 卡片均为 filtered、hidden 和 card-ready，再在不滚动、不切换频道的条件下观察 30 秒。

- 实际观察时长 31.175 秒，共 31 份逐秒 DOM 快照。
- 连接卡片、filtered、hidden 和 card-ready 的范围均为 `[30, 30]`。
- 根始终 ready，从未出现 bypass；`scrollY` 始终为 0。
- 原生内联高度和计算高度始终为 `2819.65px`；脚本 logical height 始终为 `2819.64599609375px`。
- note id 序列变化次数为 0，没有观察到结构性追加、移除或回收。
- 浏览器 page-assets 清单前后均为 9 项，其中 image 3、other 5、script 1；新增 URL 为 0。

浏览器安全只读上下文不暴露页面 `MutationObserver` 和 Resource Timing，因此本项只证明“逐秒 DOM 结构变化 0”和“浏览器可观察资产清单增量 0”，不把它们写成原始 Mutation 批次或 Resource Timing。阶段 0 的用户控制台实验已单独取得这两类数据；正式发布前若要求最终源码的同口径数字，仍需用用户控制台协议补测。

## 3. 联合功能与路由结果

最终源码重新执行了频道、SPA 返回、右下角刷新和硬刷新矩阵：

- 推荐频道首屏 32 张卡片全部 ready，命中 `哇竟然真的改了，还以为会冷处理`，正确隐藏且无 bypass。
- 推荐切换美食时 URL 先变化，约 1 秒后卡片批次替换；全过程没有未 ready 卡片或可见命中。美食最终 30 张卡片，命中 `这队真的没有白排！杭州nb好吃的川菜馆！`，误杀/漏杀为 0。
- 美食切换旅行时同样保持 ready；旅行最终 30 张卡片，命中 `丹佛，可能真的被我想得太好了`，误杀/漏杀为 0。
- 在旅行频道深滚动后进入详情，`/explore/<note-id>` 上恢复根和卡片的标题过滤所有权；返回信息流的首个采样点即 ready，80 张连接卡片无 bypass、无可见命中。
- 使用屏幕坐标点击详情的对照实验中，进入详情和返回后的 `scrollY`、目标卡片 viewport top 和页面坐标完全一致。先前用元素定位点击产生的约 226px 差异由自动点击器主动滚动造成，不是脚本跳动。
- 在 `scrollY ≈ 2173px` 点击右下角刷新后，网站按原生行为回到顶部并替换整批 note id；新批次从首个采样点即 ready，“只看图文”继续保持开启。随后滚动七批，命中 `禾木村咋变成这样了？我真的待不下去了！` 时仍正确隐藏，误杀/漏杀为 0。
- 带关键词硬刷新后，初始信息流在“自动只看图文”切换期间保持隐藏；约 650ms 时标题布局 ready 且信息流显示。三个真实命中在全部采样点均未可见，“自动只看图文”最终恢复为已开启。
- 本轮未记录到 `[小红书 Web 增强]` 控制台错误。

同一轮较早的联合验收还确认：自动只看图文开启后，向下滚动时让位于原生返回顶部按钮；用户手动取消后，右下角刷新信息流不会重新开启，浏览器硬刷新后会重新开启。

## 4. 真实浏览器发现并修复的问题

### 4.1 同宽度 bypass 无法恢复

现象：响应式切换期间一次 shadow validation 失败后，如果根宽度不再变化，旧实现可能一直保留 bypass。

修复：已经成功提交过的根进入 bypass 后，由持久 route fallback 在网站布局可见的前提下后台取得两份稳定快照；成功后同帧原子接管。首次即不兼容或观察器创建失败的根不会持续探测。

新增回归测试：同宽度、无后续 Mutation/Resize 信号时，已提交根仍能从 bypass 自动恢复；恢复和 stop 后不遗留脚本 bypass 标记。

### 4.2 标题异步换行造成卡片高度漂移

现象：真实页面中某张标题变成两行后，卡片实际高度增加约 `19.604px`，但小红书仍按此前槽位坐标放置下一张卡。旧校验把它判为不连续列并 fail-open。

修复：测量值拆分为“当前 border-box 高度”和“小红书原生槽位高度”。最多一行的已验证高度漂移允许通过 shadow validation；过滤贡献使用相邻原生 y 坐标推导的槽位高度，不把异步文字高度误差累积到后续卡片。超过 24px 的漂移仍 fail-open。

新增回归测试：19.604px 单行高度漂移可以通过验证，过滤后移除原生分配槽位；30px 不连续仍拒绝接管。

### 4.3 配置和响应式 transaction 出现完整空白帧

现象：第二份 Performance Trace 在关闭/开启过滤和 3→2→3 列往返中捕获到一张只有页头、侧栏而没有信息流的截图。旧实现对已经提交过的根也在调度时提前撤掉 `ready`；需要两份稳定快照时，还会跨帧保持不可见。

修复：首次接管仍使用预 gate；已有可信提交的根在等待 rAF 和第二份稳定快照期间继续显示上一完整提交。每个工作帧只在同步测量、计算和原子提交期间临时撤 gate；若需要等待下一帧，返回前恢复旧 `ready`。

新增回归测试：配置变化和既有标题翻转在 rAF 前保持旧提交可见；有效响应式原生布局进入两帧稳定快照路径时，调度后和第一快照后都保持旧提交可见。

第三份更新后 Trace `Trace-20260809T103310.json` 的 CPU 数据仍通过门槛：72 次 Userscript 回调合计 `69.046ms`，p95 `3.463ms`、最大 `14.624ms`，没有脚本自身 long task。但 64 张截图中的索引 3 和 20 仍出现完整信息流空白，因此第一轮修复不能判定通过。

第二层根因是“重新连接但没有当前提交”的根：关闭功能、路由离开或根替换会清空 `committedState`，而文档已经成功展示过布局。重新开启、SPA 返回或响应式根替换时 active CSS 先恢复，新根在首个工作帧前既无 `ready` 也无 `bypass`，因而整根被预门控。

第二轮修复：只有文档首次接管继续预 gate；已有成功提交后，任何重新连接的根先以脚本自有 bypass 展示网站原生布局，稳定快照提交的同一帧再撤销 bypass。新增关闭后重启和根替换两个直接可见性回归测试。当前完整检查为 63/63，通过后的合成门禁为：50 标题匹配最大 p95 `0.078ms`、200 卡 transaction p95 `3.091ms`、500 卡 transaction max `4.029ms`。

### 4.4 强制样式读取仍能捕获帧内空白

第四份 `Trace-20260809T104625.json` 的性能仍正常：103 次脚本回调合计 `31.680ms`，p95 `0.693ms`、最大 `3.183ms`；21 个布局工作帧每个动画帧最多一次，工作帧内没有 `Layout`，`UpdateLayoutTree` 最大 `0.309ms`。脚本没有形成 long task。

但 142 张截图仍捕获到两类空白：索引 41～56 连续约 0.4 秒没有信息流；索引 80、82、83、86、92、93、95、96、105 在响应式变化中交替空白。时间线显示空白与根工作帧直接对齐。

根因是第二轮修复仍假定“同一 JS 任务内撤 `ready`、强制样式读取、再恢复 `ready` 不会被绘制”。真实 Edge Trace 证明该假设不成立：`getComputedStyle()` 刷新样式时可以观察到 active 根既无 `ready` 也无 `bypass`。

第三轮修复将可见性交接固定为 `ready → ready+bypass → bypass → ready+bypass → ready`：读取原生几何前先加 bypass，提交时先恢复 ready，最后撤 bypass；旧提交恢复时忽略会删除临时 bypass 的历史 journal 记录。新测试在控制器的 `getComputedStyle()` 和属性写入 seam 检查整个恢复/提交序列至少存在一个可见 gate；transaction 测试固定 ready 与 bypass 的最终写入顺序。完整检查为 64/64，合成门禁为：50 标题匹配最大 p95 `0.082ms`、200 卡 transaction p95 `1.489ms`、500 卡 transaction max `3.019ms`。

### 4.5 第五份 Trace 关闭空白问题

包含第三轮修复的 `Trace-20260809T111413.json` 录制 29.484 秒，共 542,825 个事件和 147 张截图，覆盖配置切换及桌面多列、窄屏两列、恢复桌面多列的响应式往返。

- 90 次 Userscript 回调合计 `46.720ms`，p95 `2.299ms`、最大 `4.101ms`，没有脚本自身 long task。
- 20 个布局工作帧分布在 20 个不同动画帧中，每帧最多一次；到下一次 `PrePaint` 的 p95 为 `6.763ms`、最大 `6.837ms`。
- 可见性交接后的强制原生几何读取产生 14 次受控 `Layout`，每工作帧最多一次、最大 `0.586ms`；18 次 `UpdateLayoutTree` 同样每帧最多一次、最大 `1.880ms`，没有 layout thrashing。
- 147 张截图逐帧扫描并人工复核响应式边界，全部始终存在信息流；未再出现整根空白、过滤槽位空洞、列重叠或固定列数行为。

因此第二至第四份 Trace 暴露的可见性问题已由第五份真实浏览器证据关闭。允许一次受控布局刷新是 `ready/bypass` 无闪白交接的实际成本；它仍明显低于 16.7ms 帧预算，不能与同帧反复读写造成的布局抖动等同。

### 4.6 真实故障注入前的确定性回归

扩大验收前补齐了两个控制器级故障注入缺口：

- 根 A 已调度工作后替换为根 B，再强制执行调度器已经取消的 A 代 rAF 和 watchdog 回调。迟到回调不得删除 B 的 bypass、写入 B 的过滤属性或抢占 B 的正常提交；B 最终独立进入 ready。
- 不触发 `urlchange`、`popstate` 或测试路由回调，只修改 `location.pathname` 并替换根，模拟 explore→详情→explore。250ms 持久 fallback 能恢复旧根、发现新根，并让新根经历“文档预 gate→原生布局+bypass→ready”的可见状态。

两项新增测试与既有 Observer 构造失败、250ms 新根 watchdog、固定初次期限、全部 transaction 写入中断点、旧 generation 拒绝提交等用例共同通过。该轮控制器专项测试为 26/26，完整检查为 66/66；后续对抗式代码审查增补见 4.8 节。

这证明状态机的代际隔离和无可靠 URL 信号 fallback 在确定性模拟中成立，不替代浏览器事件循环、真实 CSS 绘制和扩展隔离环境中的故障注入。补测后只读复核当前 Edge 页面：旅行频道 30 张连接卡片中 6 张过滤、24 张显示，根 ready、无 bypass，30 张卡片全部 ready 和 owned。

### 4.7 Chrome + Tampermonkey 扩大验收

环境为 Chrome `151.0.7922.76`、Windows、DPR 1.5。小红书限制同一账号只保留一个浏览器端会话，因此本轮在 Edge 证据已封存后由用户主动登录 Chrome；没有尝试同时维持两个浏览器登录。浏览器安全策略不允许自动化读取 Tampermonkey 扩展编辑器内部页面，脚本版本由用户安装步骤保证，页面侧行为和专属 DOM 状态由自动化直接验证。

未登录页面已渲染 30 张卡片，但“只看图文”没有成功开启。用户在同一文档登录后仍保持 `imgNote / 只看图文`：未登录阶段已经消耗“每文档只尝试一次”，登录状态变化不会覆盖用户状态或发起第二次点击。登录后硬刷新创建新脚本实例，控件约 1.1 秒内由 `loading` 进入 `imgNoteSelect / 取消只看图文`，符合每文档一次和硬刷新重启契约。

标题过滤使用临时测试词 A：

- 当前 30 张卡片中仅唯一命中测试标题为 `display:none`，误杀和漏杀为 0；根 ready、无 bypass，30/30 卡片 ready 和 owned。
- 五列压实后的连续性误差小于 `0.001px`，无重叠；网站原生纵向间距为 16px，不作为空洞。
- 连续滚动四批时虚拟化连接窗口在 40～74 张之间变化；每批根均 ready、无 bypass、未 ready 为 0，连续性误差小于 `0.001px`。首屏命中卡被网站回收后 filtered 降为 0，属于正常虚拟化。
- 推荐→美食→旅行频道切换均完成整批替换，最终 30 张卡片全部 ready、无 bypass。美食和旅行当前没有测试词 A 命中。
- 进入详情时根和卡片所有权恢复为 0；返回旅行信息流后 41 张卡片全部重新 owned 和 ready。元素定位点击曾产生 `scrollY +96px / target top -96px` 的等量偏移；用屏幕坐标点击复测后，返回前后 `scrollY=0`、目标 top=`275.990px` 完全一致，因此前者不归因为脚本跳动。

Chrome 响应式视口结果：

| 视口宽度 | 根宽度 | 卡宽 | 实际列数 | 结果 |
| ---: | ---: | ---: | ---: | --- |
| 1600px | 1372px | 248.792px | 5 | ready；无 bypass；未 ready 0 |
| 1360px | 1148px | 269px | 4 | ready；无 bypass；未 ready 0 |
| 1120px | 908px | 286.667px | 3 | ready；无 bypass；未 ready 0 |
| 695px | 671.333px | 329.5px | 2 | ready；无 bypass；未 ready 0 |
| 500px | 476px | 232px | 2 | ready；无 bypass；未 ready 0 |

随后按 `500 → 695 → 1600` 反向恢复为 `2 → 2 → 5` 列，全程 41 张卡片 ready、无 bypass。500px 时两列卡宽缩至 232px，再次确认没有固定四列或固定卡宽。临时视口结束后恢复 Chrome 默认 `1493×1029`、DPR 1.5，根仍 ready、无 bypass。

配置和独立功能恢复结果：

- 关闭标题过滤后，41 张卡片的 owned/card-ready/filtered、自定义 x/y 和根自定义高度全部清零；网站原生 transform 41/41 保留，“只看图文”继续开启。
- 同一文档重新开启后，41/41 卡片重新 owned、ready 和写入脚本坐标，根 ready、无 bypass。硬刷新后标题过滤从首个采样点 active/ready，“只看图文”约 1.1 秒后 selected。
- 清空测试词 A 后，30 张卡片和根的标题过滤所有权再次全部清零，网站原生 transform 30/30 保留，独立“只看图文”不受影响。
- 手动取消“只看图文”并等待超过旧轮询周期后仍保持取消；点击右下角原生刷新后 note id 批次变化，状态仍为 `imgNote / 只看图文`；浏览器硬刷新后约 1.1 秒重新自动开启。
- 本轮没有记录到 `[小红书 Web 增强]` error 或 warning。

结论：**Chrome + Tampermonkey 核心功能与恢复矩阵通过。该结果补充浏览器兼容性，不替代 Edge 的真实缩放、长负载 Performance Trace 和逐帧截图证据。**

### 4.8 对抗式代码审查与修复

两名独立审查者分别从项目行为契约和技术方案符合性检查当前实现。四条意见中有三类独立根因，均合理并已修复：

- 已连接根断开但没有 URL 信号时，发现 Observer 已停止，过去只能等待 250ms fallback。真实 DOM 复核确认 `#exploreFeeds` 位于 `#app` 下；控制器现在连接一个只负责根身份的稳定祖先 Observer，旧根断开后立即发现替换根。文档已有成功提交时，新根在发现当刻先写 bypass，不经历等待 fallback 的空白窗口。
- 已提交根后来进入 `.layout-frozen`/`.static-layout`，以及根直接子结构出现未验证节点时，过去的 Mutation 分类不会立即撤销旧压实布局。现在对应 Mutation 会同步 fail-open：恢复脚本提交、清除 ready/filtered/坐标所有权，并以 bypass 展示网站布局。已验证的 fixed `.floating-btn-sets` 仍被允许。
- bypass 根需要保留“同宽度且没有后续 Resize 信号也能恢复”的兜底，但永久不支持的布局不能每 250ms 无限执行完整测量。现在轻量 route/root identity 检查继续运行，完整恢复验证改为最多 5 次指数退避、最长 4 秒；class、直接结构、根宽和配置等真实变化会重置预算并立即重试。

修复先由三个失败用例复现，再修改生产实现。当前控制器专项测试 29/29、完整 `npm run check` 69/69。最新合成基准继续通过：50 标题匹配最大 p95 `0.0583ms`、200 卡 transaction p95 `1.249ms`、500 卡 transaction max `3.138ms`。

随后把最新脚本保存到 Chrome + Tampermonkey，在旅行频道 51 张连接卡片上执行可自动恢复的本地 DOM 故障注入：

- 基线为 `ready=true / bypass=false / visible=true / ownedCards=51`。添加 `.layout-frozen` 后的首个 `setTimeout(0)` 采样已经变为 `ready=false / bypass=true / visible=true / ownedCards=0`，350ms 后保持相同状态；移除 class 800ms 后恢复为 ready、无 bypass、51 张卡片重新 owned。
- 插入未知直接子节点后的首个 `setTimeout(0)` 采样同样已经 fail-open；1200ms 后仍稳定显示网站布局，没有恢复混合状态。移除节点 800ms 后恢复为 ready、无 bypass、51 张卡片重新 owned。
- 最终清理确认根可见、无 `.layout-frozen`、无注入节点，51/51 卡片 ready/owned；整个报告的 8 个阶段 `visible` 始终为 true。

因此动态不稳定 class 和未知直接子节点的真实浏览器即时 fail-open/恢复通过。随后在 URL 完全不变的同一旅行频道，将当前 Vue 根临时替换为清除脚本状态的深克隆，再换回原根，直接验证稳定祖先 Observer：

- 基线为 51/51 卡片 ready/owned、无 bypass。克隆根在首个 `setTimeout(0)` 采样前已经完成 51/51 ready/owned 接管，随后 800ms 状态不变；该时点早于 250ms fallback，即使没有截到短暂 bypass，也已经存在完整 ready 可见 gate。
- 换回原 Vue 根后的首个 `setTimeout(0)` 采样为 `ready=false / bypass=true / visible=true / ownedCards=0`，800ms 后恢复为 51/51 ready/owned、无 bypass。
- 最终清理确认仍是原 Vue 根，六个阶段全部 `connected=true / visible=true`，没有空白、混合所有权或残留克隆。

该结果关闭了无 URL 信号根实例替换的真实浏览器缺口。自然频道切换复用原根；SPA 详情返回始终可见并恢复 51/51 所有权，作为正常用户路径的补充证据。

最后执行旧根 rAF 竞态：先注册测试 rAF，再修改既有标题触发旧根 transaction，使测试 rAF 在控制器旧根工作帧前替换根实例。替换根首个 `setTimeout(0)` 采样为 `ready=false / bypass=true / visible=true / ownedCards=0`，没有旧根所有权泄漏；500ms 后恢复 51/51 ready/owned。换回原 Vue 根时首个采样已经完成 51/51 ready/owned 接管。六个阶段均 `visible=true / mixedOwnership=false`，等待时间越过旧根 250ms watchdog 后也没有迟到状态写入。

这覆盖了浏览器真实调度器中的“旧根已安排工作、根在执行前被替换”竞态。测试没有人为重放浏览器已取消的回调；该不可能由正常页面调度产生的防御分支仍由 4.6 节 Node harness 强制执行取消后的 rAF/watchdog 来验证。两层证据共同关闭旧任务迟到缺口，无需在正式脚本中保留测试调度钩子。

### 4.9 Tampermonkey 动态菜单状态

发布整理阶段把标题关键词屏蔽菜单改为动态状态标签，并复用 Tampermonkey 返回的菜单 ID 更新原命令。菜单只展示规范化后的有效词数，不暴露原始关键词；未配置时点击状态菜单直接进入编辑。控制器回归测试验证了未配置、开启、关闭、编辑后刷新以及无重复命令，共计 69/69 完整检查通过。用户将最新功能脚本保存到 Chrome + Tampermonkey 后，确认菜单状态显示和切换校验正常。

### 4.10 详情遮罩背景回归与修复

`0.2.0` 推送后，用户发现打开笔记详情时首页信息流背景消失，关闭详情后才恢复。Edge + Tampermonkey 真实复现确认：点击前 `/explore` 根为 `ready=true / visibility=visible`；进入 `/explore/<note-id>` 后 `.note-detail-mask` 正常以 fixed 遮罩存在，`#exploreFeeds` 也仍连接且 `display:block / opacity:1`，但脚本已撤销根的 `ready/bypass` 和卡片所有权，同时错误保留 document active class，最终被预隐藏 CSS 设为 `visibility:hidden`。关闭详情返回 `/explore` 后重新提交 ready，背景才恢复。全过程没有脚本错误日志。

根因不是网站交互变化，而是控制器把 active 错误建模为“设置在文档内有效”而非“设置有效且当前路由为精确 `/explore`”。原测试还把非目标路由保留 active 写成了预期，导致该缺陷未被拦截。修复版 `0.2.1` 在直接详情路由启动和正常/250ms fallback 离开 `/explore` 时均撤销 active；离开顺序固定为先撤 active、后恢复根，返回 `/explore` 后再通过原有 bypass/ready 交接接管。三个覆盖真实模式的断言先稳定失败，再随共享路由修复转绿；控制器专项测试恢复为 29/29。

用户把 `0.2.1` 保存到 Tampermonkey 并完成人工复测后，代理在同一 Edge 页面执行只读 DOM 验证。首页基线为 32 张卡片全部 ready/owned、active 且可见；打开详情后的即时、100ms 和 400ms 三个采样均为 `active=false / ready=false / ownedCards=0 / visibility=visible / display=block / opacity=1`，信息流根始终连接，详情遮罩为 fixed。点击关闭后的前 100ms 仍处于网站关闭动画，背景持续可见；500ms 时已返回 `/explore`，32 张卡片全部重新 ready/owned。全程没有 `[小红书 Web 增强]` warning 或 error。该证据正式关闭详情背景回归，设计验收清单对应项目可以保持完成状态。

### 4.11 同根详情往返重复过滤修复

2026-08-11 用户进一步确认：`0.2.1` 虽保持详情背景可见，但进入详情时主动恢复网站布局、返回后重新接管，会使已经过滤的瀑布流再次过滤并产生可见闪动，不符合“无感过滤”。控制器级最小复现固定同一个 `#exploreFeeds`，只执行 `/explore → /explore/<note-id> → /explore`；“详情期间保持 active+ready 提交、返回不新增布局帧”的两个路由事件/fallback 断言在旧实现上稳定失败。

最新源码把同根详情建模为暂停态：保留可信 committed state、active、ready、过滤标记、坐标和根高度；详情期间的 mutation/resize/配置变化只标记返回后刷新，临时 resize 若返回时几何已恢复则不触发布局。直接详情启动、根断开/替换、配置失效和没有可信提交的场景仍 fail-open。控制器专项测试当前为 33/33，其中同根无变化往返断言返回时 `frameCount=0`，真实标题或关键词变化则在返回后安排一次原子更新；另有真正离开 Explore 和详情期间根替换的恢复边界。完整 `npm run check` 为 73/73，性能门禁通过。

用户把最新脚本保存到 Edge + Tampermonkey 后，代理在同一登录页面执行两轮真实详情往返。稳定基线与详情期间均为 51 张卡片全部 ready/owned、11 张过滤、`active=true / ready=true / bypass=false / visibility=visible`。第二轮从点击后的即时、100ms、400ms 采样开始，过滤 ID、全部卡片过滤标记与 x/y 坐标签名、根高度和 `scrollY` 均与点击前完全一致；第一轮关闭后的即时、100ms、500ms 及第二轮 500ms 返回采样也保持同一签名，最终 URL 为 `/explore`、详情遮罩已移除。截图未见背景空白、重排或过滤闪动，控制台没有 `[小红书 Web 增强]` warning/error。该证据完成 Edge + Tampermonkey 最新源码的代理真实 DOM 与视觉验收；Chrome 最新源码尚未重复该专项往返。

### 4.12 初次发现期限清理与 `0.2.3` 用户验收

2026-08-20 的对抗式审查发现：标题过滤在文档启动 6 秒后仍未取得可处理根时，初次发现 Observer 没有停止；迟到根还可能被 Observer 或持续的 250ms fallback 重新接管。这与设计中“到期后停止发现，只有新的路由 generation 或配置 revision 才允许重试”的决定不一致。

`0.2.3` 将“当前初次 generation 已过期”建模为独立状态。6 秒期限到达且尚无成功提交时，无论根尚未出现、已经连接但未提交，还是处于 `.layout-frozen` 等不稳定状态，控制器都会移除 active、停止全文档发现、取消当前 rAF/watchdog、断开根相关 Observer，并恢复脚本拥有的 DOM 状态。相同 URL 的 `pageshow`、`popstate` 和持续 fallback 不会解锁；真实 pathname/search（包括频道参数）变化或关键词配置 revision 才允许使用新的 250ms transaction 重试。回归测试覆盖无根迟到、已连接未提交、不稳定根、后续 mutation/fallback，以及配置、路由和频道解锁边界。

用户已将 `0.2.3` 候选脚本更新到 Edge + Tampermonkey，并报告人工验收通过。随后代理通过 Edge 浏览器扩展连接读取最新页面真实 DOM：`#exploreFeeds` 为 5 列，47 张可见卡片无任何矩形重叠，1 张标题命中卡片保持 `data-xhs-enhancer-title-filtered` 且仅自身为 `display:none`，根保持 `active=true / ready=true / bypass=false`。详情遮罩关闭前后，48 张卡片的 ID、ready/filtered 标记、x/y 坐标与根高度逐项完全一致；页面滚动状态下原生 `.back-top.active` 让图文按钮隐藏，回到顶部后返回顶部按钮退出，图文按钮恢复并显示“取消只看图文”。这构成 `0.2.3` 的 Edge 代理真实 DOM 验证；初次 6 秒无根/未提交根期限分支无法在已有稳定根的登录页面自然制造，其证据仍来自控制器回归测试，不冒充真实页面故障注入。Chrome、Firefox 和 Violentmonkey 未针对 `0.2.3` 重复兼容性矩阵。

## 5. 未覆盖的兼容性矩阵

以下项目不能由本轮结果替代：

- Chrome + Tampermonkey 的 `0.2.3` 最新候选专项复测；既有 Chrome 结果属于此前源码。
- Firefox + Tampermonkey，以及 Edge/Chrome/Firefox + Violentmonkey 兼容性矩阵。

Firefox 当前未安装，Violentmonkey 未配置；没有自动安装浏览器或脚本管理器。

因此当前结论是：**`0.2.3` 已完成 Edge + Tampermonkey 用户手工验收和代理真实 DOM 验证；初次期限异常分支由 Node 控制器回归测试覆盖。此前源码的 Edge 视觉深度验收、Chrome + Tampermonkey 核心验收，以及 Chrome 的动态不稳定布局、无 URL 信号根替换和旧根 rAF 竞态故障注入仍保留为历史证据。Chrome 最新候选专项复测和 Firefox/Violentmonkey 兼容性矩阵尚未执行。**

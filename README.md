# 小红书 Web 增强

一个轻量、无第三方依赖的小红书 Web 端油猴脚本。

## 功能

### 自动只看图文

进入小红书 Web 页面后，脚本会等待右下角“只看图文”控件出现并自动开启。

- 支持首次加载阶段的动态渲染，自动筛选最多等待 15 秒。
- 在信息流出现前临时隐藏内容，筛选成功后以轻微淡入显示。
- 6 秒内未完成筛选时先恢复信息流，并继续等待迟渲染控件至 15 秒。
- 页面滚动后让图文按钮继续让位于原生“回到顶部”按钮。
- 每个文档最多自动尝试开启一次；用户手动取消后，本页不再强制恢复。
- 用户取消后点击右下角刷新信息流仍保持取消；浏览器硬刷新后重新自动开启。
- 已开启时不会重复点击。
- 加载过程中不会点击。

小红书在浏览器硬刷新后不会保留筛选状态，因此脚本会在新文档中重新尝试一次。右下角刷新信息流不视为页面重载。

## 安装

1. 在浏览器中安装 Tampermonkey、Violentmonkey 等用户脚本管理器。
2. 新建用户脚本。
3. 将 [`xiaohongshu-enhance.user.js`](./xiaohongshu-enhance.user.js) 的完整内容粘贴进去并保存。
4. 打开或刷新 `https://www.xiaohongshu.com/explore`。

## 开发

项目不需要安装 npm 依赖。Node.js 18 或更高版本即可运行检查：

```powershell
npm test
npm run check
```

目录结构：

```text
.
├── AGENTS.md
├── LICENSE
├── xiaohongshu-enhance.user.js
├── test/
│   └── auto-image-note-filter.test.mjs
├── package.json
└── README.md
```

当前保持单文件发布形式，确保脚本可以直接安装。功能明显增多后，再引入模块化构建流程。

## 许可

本项目采用 [MIT License](./LICENSE) 开源。

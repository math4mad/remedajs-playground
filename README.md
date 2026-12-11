# Remeda Playground

一个可实时运行的函数式编程 Playground，支持 [Remeda](https://remedajs.com/)、[Ramda](https://ramdajs.com/) 和 [Fp-TS](https://gcanti.github.io/fp-ts/)，同时提供浏览器静态版本与 tinyjs 打包的 macOS 桌面应用。

- 在线版：<https://math4mad.github.io/remedajs-playground/>
- 桌面版：`npm run app` 生成 `dist/Remeda Playground.app`

## 功能

- **三个库独立工作区**：Remeda / Ramda / Fp-TS 三个 Tab，各自保存代码、示例与历史记录
- **实时运行**：停止输入约 350ms 后自动执行，也可点击 Run 或按 `⌘↵` / `Ctrl+Enter` 立即运行
- **TypeScript 支持**：可直接写类型注解、`interface`、`type` 与泛型，运行前由 Sucrase 擦除类型
- **代码高亮**：Prism 语法高亮、行号、Tab 缩进、滚动同步
- **一键复制**：代码编辑器和结果区各有一个 Copy 按钮，复制结果后短暂显示 Copied 状态
- **结果展示**：对象/数组/Map/Set/Date 等格式化输出，保留 `console.*` 日志，展示错误与堆栈
- **运行历史**：每个库最多保留 30 条，自动去重；点击历史条目即可切回对应库并重新运行
- **明暗主题**：跟随系统，可手动切换，选择会持久化
- **示例集合**：三个库共十余个示例，覆盖 pipe、排序筛选、lenses、Either、Option、Task 等
- **本地持久化**：代码、当前 Tab、主题和历史均保存在 localStorage，刷新或重启应用后保留

## 快速开始

需要 Node.js 20.19+ 或 22.12+（Vite 8 要求）。

```bash
npm install
npm run dev
```

打开 <http://127.0.0.1:5190>。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动浏览器开发服务器 |
| `npm run build` | 构建静态站点到 `dist/`（相对资源路径，可部署到任意子路径） |
| `npm run preview` | 预览构建产物 |
| `npm run app` | 通过 tinyjs 构建 macOS 应用 `dist/Remeda Playground.app` |
| `tinyjs dev` | 以 tinyjs 原生窗口运行，支持热更新 |

## 使用说明

1. 在顶部 Tab 选择要使用的库，每个 Tab 有独立的代码空间。
2. 在左侧编辑器输入代码；代码中的 `R`、`Ramda`、`fp` 已预先注入。
3. 右侧查看运行结果、`console` 输出以及错误堆栈。
4. 通过 **Examples…** 加载当前库的示例。
5. 通过 **History** 查看最近运行过的代码，按库分组展示。
6. 右上角切换明暗主题。
7. 编辑器 Tab 栏右侧的 **Copy** 复制当前代码，结果区右上角的 **Copy** 复制格式化后的结果。

### 可用全局变量

| 全局变量 | 内容 |
| --- | --- |
| `R` / `remeda` | Remeda 全部导出 |
| `Ramda` / `ramda` | Ramda 全部导出 |
| `fp` | `fp.A`（Array）、`fp.E`（Either）、`fp.O`（Option）、`fp.T`（Task），以及 `fp.pipe`、`fp.flow` |

### TypeScript 说明

Playground 使用 Sucrase 擦除 TypeScript 类型后再执行，因此支持：

```ts
type User = {
  name: string;
  age: number;
};

const users: User[] = [{ name: 'Ada', age: 36 }];
R.map(users, R.prop('name'));
```

注意：这里只做类型擦除，不做类型检查；类型不匹配不会报错，但类型声明本身的语法错误会给出带行列号的提示（例如缺少 `=`）。

## 部署

仓库内置 GitHub Actions 工作流 `.github/workflows/deploy-pages.yml`：推送到 `main` 后自动执行构建并发布到 GitHub Pages。静态产物使用相对路径，也可直接部署到 Netlify、Vercel、Cloudflare Pages 或任意静态文件服务器。

## 项目结构

```text
.
├── index.html                  # 页面结构
├── src/
│   ├── main.ts                 # UI 状态、Tab、示例、主题、运行历史
│   ├── evaluate.ts             # TS 转译、代码求值、console 捕获
│   ├── inspect.ts              # 结果格式化
│   ├── examples.ts             # 三个库的示例与默认代码
│   └── style.css               # 布局、主题与组件样式
├── backend/main.ts             # tinyjs 桌面端后端入口（当前无业务逻辑）
├── scripts/build-app.sh        # 构建 macOS 应用并处理 codesign 重试
├── tinyjs.json                 # tinyjs 应用配置
└── .github/workflows/          # GitHub Pages 自动部署
```

## 技术栈

- Vite + TypeScript
- Remeda、Ramda、Fp-TS
- Prism.js 代码高亮
- Sucrase 类型擦除
- tinyjs（txiki.js + 原生 WebView）打包桌面应用
- GitHub Pages + GitHub Actions

## 本地存储

应用使用以下 localStorage 键：

- `remeda-playground:code:<library>`：各库的代码
- `remeda-playground:library`：当前 Tab
- `remeda-playground:theme`：主题
- `remeda-playground:history`：按库分组的运行历史

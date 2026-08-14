# river-dev-runner

> DeepSeek Harness（DSH）悬浮式开发项目运行器插件 —— 一键启动 / 停止 / 热重载多个开发项目，按工作区自动分组，AI 识别项目类型并生成启动命令。

![运行效果](./screenshot.png)

## 功能特性

| 能力 | 说明 |
| --- | --- |
| 🚀 悬浮球 + 面板 | 可拖动的悬浮球（位置记忆），点击展开项目面板；面板与悬浮球独立布局，内容区可滚动 |
| 📁 按工作区分组 | 面板默认只显示**当前焦点工作区**的项目（按项目目录前缀自动派生归属），可切换「全部项目」集中管理 |
| ▶ 一键启动 / 停止 | 每个项目独立状态（灰=停止 / 蓝=启动中 / 绿=运行中 / 红=失败），独立日志 |
| 🔥 Flutter 热重载 | Flutter 项目自动以 `--machine`（flutter daemon 协议，IDE 同款）运行：热重载 = `app.restart fullRestart:false`，热重启 = `app.restart fullRestart:true`，**无需终端按键** |
| 🔄 通用项目 | `hotReload: "restart"`（重载=重启进程，适合 Django runserver 等自带热重载的服务）或 `"none"` |
| 🤖 AI 识别项目 | 「＋ 增加项目」：输入一个文件夹 → 自动扫描**文件夹内的所有子项目**（适配"后台 + 管理端 + 前端"多项目组合）→ 逐个生成启动命令 → 多选清单确认保存。规则引擎优先（免费秒回），LLM 兜底（使用 harness 已配置的模型） |
| 📜 实时日志 | 内存环形缓冲（800 行），面板内展开查看，自动滚底 |
| ⚙ 可编辑配置 | 面板内 JSON 编辑器修改项目名/目录/命令/重载策略，保存即时生效；配置也可直接编辑存储文件 |

## 环境要求

- Node.js ≥ 20（推荐 22+）
- pnpm（DSH 插件由 profile 的 pnpm 管理）
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh web` 可运行）
- 可选：Flutter SDK（仅运行 Flutter 项目时需要）；「AI 识别」功能使用 harness 中已配置的模型

## 下载

```bash
git clone https://github.com/heduian/dsh-project-runner.git
# 得到 dsh-project-runner 目录，即插件本体
```

## 安装（接入你的 DSH web profile）

1. 在 profile 中安装依赖（link 到插件源码目录，改代码即时生效）：

   ```powershell
   cd C:\Users\<你>\.dsh\profiles\web
   pnpm add "E:\github\dsh-project-runner"   # 换成你的实际目录
   # 或使用官方命令: dsh plugin --profile web add <插件目录>
   ```

2. 编辑该 profile 的 `cordis.patch.yml`，在顶层加入 Loader 条目：

   ```yaml
   - insert:
       - id: river-dev-runner
         name: 'river-dev-runner'
         config: {}
   ```

3. 重启 `dsh web`：

   ```powershell
   # 结束占用 3080 端口的旧进程
   (Get-NetTCPConnection -LocalPort 3080 -State Listen).OwningProcess | Select-Object -Unique | ForEach-Object { Stop-Process -Id $_ -Force }
   # 重新启动
   dsh web
   ```

4. 刷新浏览器页面，右下角出现 🚀 悬浮球即安装成功。

## 使用方法

### 悬浮球与面板

- **拖动**悬浮球到任意位置（位置记忆在浏览器 localStorage）
- **点击**悬浮球展开/收起面板；面板内容区可滚动

### 启动 / 热重载

1. 面板中每个项目一行：`▶ 启动` / `■ 停止`、`⟳ 热重载`、`⭮ 重启`、`▸ 日志`
2. Flutter 项目：点「启动」后等待编译，状态变绿即可点「热重载」（修改代码后秒级生效，无需终端按键）
3. Django 等项目：`runserver` 自带代码热重载；面板「热重载」= 重启进程

### 增加项目（AI 识别）

1. 点面板顶部「＋ 增加项目」→ 输入文件夹路径（**自动预填当前焦点工作区路径**）
2. 点「🔍 识别全部项目」→ 插件扫描该文件夹内的所有子项目（根目录 → 一级/二级子目录）
3. 多选清单确认：每个项目可改名称/启动命令/热重载策略，「全选 / 全不选」，已存在的项目自动标出
4. 「✓ 保存所选」→ 项目立即出现在面板中

识别规则内置：Flutter / Django / Node.js / Python / Go / Rust / .NET / Java(Maven) / Docker Compose；未命中时自动使用 harness 已配置的模型识别（每次消耗少量 token）。

### 配置

配置持久化于 `%DSH_HOME%\storages\river-dev-runner.json`，也可以在面板「⚙」里用 JSON 编辑器修改：

```json
{
  "projects": [
    {
      "id": "my-flutter-app",
      "name": "我的 Flutter 应用",
      "cwd": "D:\\code\\my-app",
      "command": "\"D:\\flutter\\bin\\flutter.bat\" run -d windows",
      "hotReload": "flutter"
    },
    {
      "id": "my-server",
      "name": "我的后台服务",
      "cwd": "D:\\code\\my-server",
      "command": "venv\\Scripts\\python.exe manage.py runserver",
      "hotReload": "restart"
    }
  ],
  "ui": { "corner": "bottom-right" }
}
```

- `command`：cmd 风格命令行（支持 `&&`、环境变量；路径含空格需加引号），以 `cwd` 为工作目录执行
- `hotReload`：`flutter`（VM 热重载）/ `restart`（重载=重启进程）/ `none`（隐藏热重载按钮）

## HTTP API（仅同源可调用）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/river-dev-runner/status` | 全部项目状态 + 日志尾部 |
| GET | `/api/river-dev-runner/config` | 读取配置 |
| POST | `/api/river-dev-runner/config/save` | 保存配置 `{ "config": {...} }` |
| POST | `/api/river-dev-runner/start` / `stop` / `reload` / `restart` | `{ "projectId": "..." }` |
| POST | `/api/river-dev-runner/detect` | `{ "cwd": "..." }` 识别文件夹内所有项目 |

## 目录结构

```
dsh-project-runner/
├── package.json          # 双半结构声明（main=host 端，exports["./client"]=浏览器端，dsh.client 元数据）
├── lib/
│   ├── index.js          # host 端：多项目进程管理、flutter daemon 热重载、项目识别（规则+LLM）、HTTP API
│   └── client.js         # 浏览器端：悬浮球 + 面板（shell.overlay 插槽，手写 bundle，无构建步骤）
├── test/
│   ├── flutter-daemon-test.mjs   # 实测 flutter run --machine + daemon 热重载/热重启全流程
│   ├── detect-rules-test.mjs     # 项目类型识别规则测试（含多项目工作区）
│   ├── client-bundle-smoke.mjs   # 模拟浏览器模块加载器验证 bundle 结构与插槽注册
│   ├── flutter-spawn-test.mjs    # flutter run 子进程 + VM Service 探针
│   └── cmd-quote-test.mjs        # Windows cmd 引号语义对照实验
└── screenshot.png        # 运行效果截图
```

## 开发与维护

- **改 UI（悬浮球/面板）**：编辑 `lib/client.js`，保存后 HMR 自动热更新页面，无需刷新
- **改逻辑（进程/识别/API）**：编辑 `lib/index.js`，需重启 `dsh web`
- 本插件不修改 DSH 官方任何文件，DSH 升级不受影响（官方大版本若调整 `webServer`/slots 接口，按报错适配即可）

## License

[MIT](./LICENSE)

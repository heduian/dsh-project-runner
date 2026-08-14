/**
 * river-dev-runner — host half.
 *
 * Floating dev-project runner: runs user-defined project commands as long-lived
 * child processes, tracks per-project state, streams logs, and exposes a small
 * same-origin HTTP API on the web server for the browser half:
 *
 *   GET  /api/river-dev-runner/status      full per-project status + log tails
 *   GET  /api/river-dev-runner/config      persisted project definitions
 *   POST /api/river-dev-runner/config/save { config }
 *   POST /api/river-dev-runner/start       { projectId }
 *   POST /api/river-dev-runner/stop        { projectId }
 *   POST /api/river-dev-runner/reload      { projectId }
 *   POST /api/river-dev-runner/restart     { projectId }
 *
 * Hot reload strategy per project:
 *   hotReload: "flutter"  — flutter run is spawned with --machine (the daemon
 *                           protocol every IDE uses); hot reload =
 *                           app.restart {fullRestart:false}, hot restart =
 *                           app.restart {fullRestart:true}.
 *   hotReload: "restart"  — reload = stop + start again.
 *   hotReload: "none"     — reload button hidden by the UI.
 */
import { spawn, execFile } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import os from 'node:os'

const name = 'river-dev-runner'
const inject = ['webServer']

const MAX_LOG_LINES = 800
const LOG_TAIL = 200
const BODY_LIMIT = 512 * 1024
const DAEMON_RPC_TIMEOUT_MS = 90000

const DEFAULT_PROJECTS = [
  {
    id: 'flutter-550c',
    name: '550C 客户端 (Flutter)',
    cwd: 'D:\\550C Project\\project_550c',
    command: '"D:\\flutter\\bin\\flutter.bat" run -d windows',
    hotReload: 'flutter',
  },
  {
    id: 'server-550c',
    name: '550C 后台 (Django)',
    cwd: 'D:\\550C Project\\server_550C',
    command: 'venv\\Scripts\\python.exe manage.py runserver',
    hotReload: 'restart',
  },
]

const DEFAULT_CONFIG = { projects: DEFAULT_PROJECTS, ui: { corner: 'bottom-right' } }

// "started / listening / serving"-style lines promote a generic (non-flutter)
// project from starting to running before the grace timer fires.
const RUNNING_HINT = /starting|listening|serving|running on|ready|accepting connections|quit the server/i

function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id ?? '').trim()
  const cwd = String(raw.cwd ?? '').trim()
  const command = String(raw.command ?? '').trim()
  const hotReload = ['flutter', 'restart', 'none'].includes(raw.hotReload) ? raw.hotReload : 'restart'
  if (!id || !cwd || !command) return null
  return { id, name: String(raw.name ?? id), cwd, command, hotReload }
}

// ---------- project detection (rules first, LLM fallback) ----------

const DETECT_SKIP = new Set(['node_modules', '.git', '.idea', '.vscode', 'build', '.dart_tool', 'dist', '.next', 'android', 'ios', 'linux', 'macos', '.vs', 'bin', 'obj'])

function scanDir(cwd) {
  let dirents
  try {
    dirents = readdirSync(cwd, { withFileTypes: true })
  } catch (err) {
    throw new Error('无法读取目录: ' + (err?.message || err))
  }
  return dirents
    .map((e) => e.name + (e.isDirectory() ? '/' : ''))
    .filter((n) => !DETECT_SKIP.has(n.replace(/\/$/, '')))
    .slice(0, 120)
}

function readHead(file, lines = 25) {
  try {
    return readFileSync(file, 'utf8').split(/\r?\n/).slice(0, lines).join('\n')
  } catch {
    return ''
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').slice(0, 65536))
  } catch {
    return null
  }
}

const has = (entries, name) => entries.includes(name)

function ruleDetect(cwd, entries) {
  const name = basename(cwd)
  // Flutter / Dart
  if (has(entries, 'pubspec.yaml')) {
    const spec = readHead(join(cwd, 'pubspec.yaml'), 60)
    if (/flutter/i.test(spec) || has(entries, 'lib/')) {
      const device = has(entries, 'windows/') ? 'windows' : has(entries, 'web/') ? 'chrome' : 'windows'
      return {
        name,
        kind: 'Flutter (Dart)',
        command: '"D:\\flutter\\bin\\flutter.bat" run -d ' + device,
        hotReload: 'flutter',
        notes: '识别为 Flutter 项目；设备已自动选择 ' + device + '（可改为 windows / chrome / web-server）。',
      }
    }
  }
  // Django
  if (has(entries, 'manage.py')) {
    // Only trust venv\Scripts\python.exe when it actually exists (a venv
    // created on macOS/Linux has bin/ instead and cannot run on Windows).
    const winVenv = existsSync(join(cwd, 'venv', 'Scripts', 'python.exe'))
    const python = winVenv ? 'venv\\Scripts\\python.exe' : 'python'
    return {
      name,
      kind: 'Django (Python)',
      command: python + ' manage.py runserver',
      hotReload: 'restart',
      notes: '识别为 Django 项目；runserver 自带代码热重载，面板「热重载」按钮执行进程重启。',
    }
  }
  // Node.js
  if (has(entries, 'package.json')) {
    const pkg = readJson(join(cwd, 'package.json'))
    if (pkg && pkg.scripts && typeof pkg.scripts === 'object') {
      const scripts = pkg.scripts
      const pm = has(entries, 'pnpm-lock.yaml') ? 'pnpm' : has(entries, 'yarn.lock') ? 'yarn' : 'npm'
      const script = scripts.dev ? 'dev' : scripts.start ? 'start' : scripts.serve ? 'serve' : null
      const command = script ? pm + ' run ' + script : has(entries, 'index.js') ? 'node index.js' : ''
      return {
        name,
        kind: 'Node.js',
        command,
        hotReload: 'restart',
        notes: script
          ? '识别为 Node.js 项目，使用 ' + pm + ' run ' + script + '。'
          : '识别为 Node.js 项目，但未找到 dev/start 脚本，请确认命令。',
      }
    }
  }
  // Generic Python
  if (has(entries, 'requirements.txt') || has(entries, 'pyproject.toml') || has(entries, 'main.py') || has(entries, 'app.py')) {
    const python = has(entries, 'venv/') ? 'venv\\Scripts\\python.exe' : 'python'
    const entry = has(entries, 'main.py') ? 'main.py' : has(entries, 'app.py') ? 'app.py' : ''
    return {
      name,
      kind: 'Python',
      command: entry ? python + ' ' + entry : python,
      hotReload: 'restart',
      notes: '识别为 Python 项目；FastAPI/Flask 等请按需修改启动命令。',
    }
  }
  if (has(entries, 'go.mod')) return { name, kind: 'Go', command: 'go run .', hotReload: 'restart', notes: '识别为 Go 项目。' }
  if (has(entries, 'Cargo.toml')) return { name, kind: 'Rust', command: 'cargo run', hotReload: 'restart', notes: '识别为 Rust 项目。' }
  if (entries.some((n) => n.endsWith('.sln') || n.endsWith('.csproj'))) {
    return { name, kind: '.NET', command: 'dotnet run', hotReload: 'restart', notes: '识别为 .NET 项目。' }
  }
  if (has(entries, 'pom.xml')) {
    return { name, kind: 'Java (Maven)', command: has(entries, 'mvnw') ? 'mvnw spring-boot:run' : 'mvn spring-boot:run', hotReload: 'restart', notes: '识别为 Java/Maven 项目。' }
  }
  if (has(entries, 'docker-compose.yml') || has(entries, 'docker-compose.yaml') || has(entries, 'compose.yaml')) {
    return { name, kind: 'Docker Compose', command: 'docker compose up', hotReload: 'none', notes: '识别为 Docker Compose 编排。' }
  }
  return null
}

// Rule scan: the folder itself first, then its immediate subdirectories,
// then (bounded) one level deeper for monorepo layouts.
export function detectByRules(cwd) {
  const rootEntries = scanDir(cwd)
  const self = ruleDetect(cwd, rootEntries)
  if (self) return { proposals: [{ cwd, ...self, confidence: 'rule' }] }
  const found = []
  const subNames = rootEntries.filter((n) => n.endsWith('/')).map((n) => n.slice(0, -1))
  for (const sub of subNames.slice(0, 40)) {
    const subDir = join(cwd, sub)
    let subEntries
    try { subEntries = scanDir(subDir) } catch { continue }
    const p = ruleDetect(subDir, subEntries)
    if (p) found.push({ cwd: subDir, ...p, confidence: 'rule' })
  }
  if (found.length) return { proposals: found }
  // one level deeper (e.g. root/frontend/packages/app), bounded
  if (subNames.length <= 12) {
    for (const sub of subNames.slice(0, 12)) {
      let deep
      try { deep = scanDir(join(cwd, sub)) } catch { continue }
      for (const sub2 of deep.filter((n) => n.endsWith('/')).map((n) => n.slice(0, -1)).slice(0, 8)) {
        const dir2 = join(cwd, sub, sub2)
        let e2
        try { e2 = scanDir(dir2) } catch { continue }
        const p2 = ruleDetect(dir2, e2)
        if (p2) found.push({ cwd: dir2, ...p2, confidence: 'rule' })
        if (found.length >= 20) break
      }
      if (found.length >= 20) break
    }
  }
  return { proposals: found }
}

export function apply(ctx) {
  const dshHome = process.env.DSH_HOME || join(os.homedir(), '.dsh')
  const configPath = join(dshHome, 'storages', 'river-dev-runner.json')

  let config = loadConfig()
  const runtime = new Map() // projectId -> live record
  const routeDisposers = []
  let rpcSeq = 0

  function loadConfig() {
    try {
      if (existsSync(configPath)) {
        const parsed = JSON.parse(readFileSync(configPath, 'utf8'))
        const projects = (Array.isArray(parsed.projects) ? parsed.projects : [])
          .map(normalizeProject)
          .filter(Boolean)
        return { projects, ui: parsed.ui && typeof parsed.ui === 'object' ? parsed.ui : { corner: 'bottom-right' } }
      }
      // First activation: seed the default config on disk so it is editable.
      const seed = JSON.parse(JSON.stringify(DEFAULT_CONFIG))
      saveConfigFile(seed)
      return seed
    } catch (err) {
      ctx.logger?.warn?.('[river-dev-runner] config load failed:', err)
    }
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG))
  }

  function saveConfigFile(next) {
    try {
      mkdirSync(join(dshHome, 'storages'), { recursive: true })
      const tmp = configPath + '.tmp'
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
      renameSync(tmp, configPath)
    } catch (err) {
      throw new Error('配置写入失败: ' + (err?.message || err))
    }
  }

  function pushLog(projectId, line) {
    const rt = runtime.get(projectId)
    if (!rt) return
    rt.log.push(line)
    if (rt.log.length > MAX_LOG_LINES) rt.log.splice(0, rt.log.length - MAX_LOG_LINES)
    // Prompts for generic dev servers usually print an HTTP endpoint.
    if (rt.state === 'starting' && rt.hotReload !== 'flutter' && RUNNING_HINT.test(line)) {
      rt.state = 'running'
      rt.startedAt = Date.now()
    }
  }

  function stopProject(projectId) {
    return new Promise((resolve) => {
      const rt = runtime.get(projectId)
      if (!rt) return resolve()
      rt.state = 'stopping'
      if (!rt.proc || rt.proc.exitCode !== null) {
        runtime.delete(projectId)
        return resolve()
      }
      const settle = () => {
        if (runtime.get(projectId) === rt) runtime.delete(projectId)
        resolve()
      }
      const timer = setTimeout(() => {
        try { rt.proc.kill() } catch {}
        settle()
      }, 8000)
      rt.proc.once('exit', () => {
        clearTimeout(timer)
        settle()
      })
      // Windows tree kill; on POSIX kill the group.
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(rt.pid), '/T', '/F'], () => {})
      } else {
        try { process.kill(-rt.pid, 'SIGTERM') } catch {}
      }
    })
  }

  // ---------- flutter daemon (--machine) plumbing ----------

  function daemonRequest(rt, method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!rt.proc || rt.proc.exitCode !== null) return reject(new Error('flutter 工具进程已退出'))
      const id = ++rpcSeq
      const timer = setTimeout(() => {
        if (rt.pending.delete(id)) reject(new Error('flutter daemon RPC 超时: ' + method))
      }, DAEMON_RPC_TIMEOUT_MS)
      rt.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
      try {
        // The daemon's input parser only accepts lines wrapped as one-element
        // JSON arrays (same framing as its output).
        rt.proc.stdin.write(JSON.stringify([{ jsonrpc: '2.0', id, method, params }]) + '\n')
      } catch (err) {
        clearTimeout(timer)
        rt.pending.delete(id)
        reject(new Error('无法写入 flutter daemon 输入: ' + (err?.message || err)))
      }
    })
  }

  function handleDaemonLine(rt, line) {
    let msg
    try {
      const parsed = JSON.parse(line)
      // The daemon serializes every outgoing message as a one-element JSON
      // array: [{"event": ...}].
      msg = Array.isArray(parsed) ? parsed[0] : parsed
    } catch {
      pushLog(rt.projectId, line) // stray non-JSON line from the tool
      return
    }
    if (typeof msg.id === 'number' && rt.pending.has(msg.id)) {
      const entry = rt.pending.get(msg.id)
      rt.pending.delete(msg.id)
      if (msg.error) entry.reject(new Error('flutter daemon 错误: ' + JSON.stringify(msg.error)))
      else entry.resolve(msg)
      return
    }
    const event = msg.event
    const params = msg.params || {}
    if (event === 'app.log' && typeof params.log === 'string') {
      pushLog(rt.projectId, params.log.replace(/\r?\n$/, ''))
    } else if (event === 'daemon.logMessage' && typeof params.message === 'string') {
      pushLog(rt.projectId, params.message)
    } else if (event === 'app.started' && typeof params.appId === 'string') {
      rt.appId = params.appId
      if (rt.state === 'starting') {
        rt.state = 'running'
        rt.startedAt = Date.now()
      }
      pushLog(rt.projectId, '[river-dev-runner] 应用已启动 (appId: ' + params.appId + ')')
    } else if (event === 'app.stop') {
      pushLog(rt.projectId, '[river-dev-runner] 应用已退出')
    } else if (event === 'app.progress' && typeof params.message === 'string') {
      pushLog(rt.projectId, params.message)
    }
  }

  // ---------- project lifecycle ----------

  function startProject(projectId) {
    return new Promise((resolve, reject) => {
      const project = config.projects.find((p) => p.id === projectId)
      if (!project) return reject(new Error('项目不存在: ' + projectId))
      const existing = runtime.get(projectId)
      if (existing?.proc) return reject(new Error('项目已在运行中'))
      if (!existsSync(project.cwd)) return reject(new Error('项目目录不存在: ' + project.cwd))

      const machine = project.hotReload === 'flutter'
      const rt = {
        projectId,
        pid: null,
        proc: null,
        state: 'starting',
        log: [`$ ${project.command}${machine ? ' --machine' : ''}`],
        appId: null,
        pending: new Map(),
        startedAt: Date.now(),
        error: null,
        hotReload: project.hotReload,
      }
      // Keep the tail of a previous (failed/exited) run for context.
      if (existing && !existing.proc) {
        rt.log = [...existing.log.slice(-50), ...rt.log]
        runtime.delete(projectId)
      }
      runtime.set(projectId, rt)

      const decoder = new StringDecoder('utf8')
      const onData = (chunk) => {
        const text = decoder.write(chunk)
        const lines = text.split(/\r?\n/).filter((l) => l.length > 0)
        for (const line of lines) {
          if (machine) handleDaemonLine(rt, line)
          else pushLog(projectId, line)
        }
      }

      // Run the user command through Node's own Windows shell path
      // (shell:true => cmd.exe /d /s /c "command" with verbatim arguments).
      // Hand-rolled quoting + plain spawn mangles embedded quotes (cmd.exe
      // does not understand backslash-escaping), which breaks commands like
      // "D:\flutter\bin\flutter.bat" run ... .
      const command = project.command + (machine ? ' --machine' : '')
      const proc = spawn(command, {
        cwd: project.cwd,
        shell: true,
        stdio: machine ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      rt.proc = proc
      rt.pid = proc.pid
      proc.stdout.on('data', onData)
      proc.stderr.on('data', onData)
      proc.once('error', (err) => {
        if (runtime.get(projectId) !== rt) return
        rt.state = 'failed'
        rt.error = '启动失败: ' + (err?.message || err)
        pushLog(projectId, rt.error)
        runtime.delete(projectId)
      })
      proc.once('exit', (code) => {
        if (runtime.get(projectId) !== rt) return
        const wasStopping = rt.state === 'stopping'
        runtime.delete(projectId)
        if (wasStopping) return
        // Keep the exit visible for the UI: re-add a tombstone entry.
        const tomb = {
          ...rt,
          proc: null,
          pending: new Map(),
          state: code === 0 ? 'stopped' : 'failed',
          error: code === 0 ? null : `进程退出，代码 ${code}`,
        }
        if (code !== 0) tomb.log.push(tomb.error)
        runtime.set(projectId, tomb)
        resolve()
      })

      // Generic commands: if still starting after a grace period and the
      // process is alive, promote to running.
      const grace = setTimeout(() => {
        const cur = runtime.get(projectId)
        if (cur === rt && rt.state === 'starting') rt.state = 'running'
      }, 4000)
      proc.once('exit', () => clearTimeout(grace))
      resolve()
    })
  }

  async function reloadProject(projectId) {
    const rt = runtime.get(projectId)
    if (!rt || !rt.proc) throw new Error('项目未运行')
    const project = config.projects.find((p) => p.id === projectId)
    const strategy = project?.hotReload ?? rt.hotReload ?? 'restart'
    if (strategy === 'restart') {
      await stopProject(projectId)
      await startProject(projectId)
      return { detail: '已重启进程' }
    }
    if (strategy === 'none') throw new Error('该项目未启用热重载')
    if (!rt.appId) throw new Error('应用尚未启动完成（等待 app.started）')
    pushLog(projectId, '[river-dev-runner] 热重载中 (app.restart fullRestart=false)…')
    const res = await daemonRequest(rt, 'app.restart', { appId: rt.appId, fullRestart: false })
    const code = res?.result?.code
    if (code !== 0) throw new Error('热重载失败: ' + (res?.result?.message || JSON.stringify(res)))
    pushLog(projectId, '[river-dev-runner] 热重载成功')
    return { detail: '热重载成功' }
  }

  async function restartProject(projectId) {
    const rt = runtime.get(projectId)
    if (rt?.proc && rt.hotReload === 'flutter' && rt.appId) {
      pushLog(projectId, '[river-dev-runner] 热重启中 (app.restart fullRestart=true)…')
      const res = await daemonRequest(rt, 'app.restart', { appId: rt.appId, fullRestart: true })
      const code = res?.result?.code
      if (code !== 0) throw new Error('热重启失败: ' + (res?.result?.message || JSON.stringify(res)))
      pushLog(projectId, '[river-dev-runner] 热重启成功')
      return { detail: '热重启成功' }
    }
    await stopProject(projectId)
    await startProject(projectId)
    return { detail: '已重启进程' }
  }

  function statusPayload() {
    const projects = config.projects.map((p) => {
      const rt = runtime.get(p.id)
      if (!rt) return { id: p.id, name: p.name, cwd: p.cwd, hotReload: p.hotReload, state: 'stopped', log: [] }
      return {
        id: p.id,
        name: p.name,
        cwd: p.cwd,
        hotReload: p.hotReload,
        state: rt.state,
        pid: rt.pid,
        appId: rt.appId,
        startedAt: rt.startedAt,
        error: rt.error,
        log: rt.log.slice(-LOG_TAIL),
        logCount: rt.log.length,
      }
    })
    return { projects, config: { projects: config.projects, ui: config.ui } }
  }

  // ---------- multi-project detection ----------

  async function llmDetectTree(rootCwd) {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
    if (!llm) return null
    let providers = []
    try {
      providers = llm.listProviders() || []
    } catch {
      return null
    }
    if (!providers.length) return null
    const provider = providers[0].id
    let models = []
    try {
      models = (await llm.listModels(provider)) || []
    } catch {
      models = []
    }
    const model = (models.find((m) => /pro/i.test(m.id)) || models[0])?.id
    if (!model) return null

    const rootEntries = scanDir(rootCwd)
    const subNames = rootEntries.filter((n) => n.endsWith('/')).map((n) => n.slice(0, -1)).slice(0, 12)
    const tree = '根目录: ' + rootCwd +
      '\n根目录条目: ' + rootEntries.join(' ') + '\n' +
      subNames.map((sub) => {
        let e
        try { e = scanDir(join(rootCwd, sub)) } catch { e = [] }
        return '--- 子目录 ' + sub + ' 顶层条目: ' + e.join(' ')
      }).join('\n')
    const prompt = '下面是一个工作区文件夹，可能包含多个开发项目（后台、管理端、前端等）。' +
      '识别其中每个可独立启动的项目，并给出在 Windows 上启动它的命令（cmd 风格，路径含空格需加引号，命令在该项目子目录内执行）。\n' +
      tree +
      '\n\n只输出一个 JSON 数组（不要任何其他文字），数组元素为：\n' +
      '{"subdir":"项目子目录名（相对根目录）","name":"项目名","kind":"项目类型","command":"启动命令","hotReload":"flutter|restart|none"}\n' +
      '规则：Flutter 项目 command 形如 "D:\\flutter\\bin\\flutter.bat" run -d windows 且 hotReload=flutter；' +
      'Django 项目用 venv\\Scripts\\python.exe manage.py runserver（若无 venv 则用 python manage.py runserver）且 hotReload=restart；' +
      'Node 项目优先用 package.json 的 dev/start 脚本；无法判断的项目不要编造，省略即可。'

    const messages = [{
      id: 'river-detect-' + Date.now(),
      role: 'user',
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'human' },
    }]
    let text = ''
    try {
      for await (const chunk of llm.stream({ provider, model, messages, maxTokens: 1200 })) {
        if (chunk.type === 'text-delta') text += chunk.text
      }
    } catch (err) {
      ctx.logger?.warn?.('[river-dev-runner] LLM detect failed:', err)
      return null
    }
    text = text.trim()
    const m = text.match(/\[[\s\S]*\]/)
    if (!m) return null
    let parsed
    try {
      parsed = JSON.parse(m[0])
    } catch {
      return null
    }
    if (!Array.isArray(parsed)) return null
    const proposals = []
    for (const p of parsed) {
      if (!p || typeof p !== 'object') continue
      const command = String(p.command ?? '').trim()
      const subdir = String(p.subdir ?? '').trim().replace(/^[\\/]+|[\\/]+$/g, '')
      if (!command) continue
      const cwd = subdir ? join(rootCwd, subdir) : rootCwd
      if (!existsSync(cwd)) continue
      proposals.push({
        cwd,
        name: String(p.name ?? basename(cwd)),
        kind: String(p.kind ?? '未知'),
        command,
        hotReload: ['flutter', 'restart', 'none'].includes(p.hotReload) ? p.hotReload : 'restart',
        confidence: 'llm',
        notes: '由 AI 识别生成，请核对启动命令。',
      })
    }
    return proposals.length ? proposals : null
  }

  async function detectProjects(cwd) {
    const { proposals } = detectByRules(cwd)
    if (proposals.length) return { mode: proposals.length === 1 ? 'single' : 'multi', proposals }
    const llm = await llmDetectTree(cwd)
    if (llm && llm.length) return { mode: llm.length === 1 ? 'single' : 'multi', proposals: llm }
    return {
      mode: 'single',
      proposals: [{
        cwd,
        name: basename(cwd),
        kind: '未知项目',
        command: '',
        hotReload: 'restart',
        confidence: 'none',
        notes: '未能识别项目类型，请手动填写启动命令。',
      }],
    }
  }

  // ---------- HTTP helpers ----------

  function isSameOrigin(req) {
    const origin = req.headers.origin
    if (!origin) return true // same-origin GET / non-CORS clients send no Origin
    const host = req.headers.host
    if (!host) return false
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }

  function json(res, code, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(code, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (c) => {
        size += c.length
        if (size > BODY_LIMIT) {
          reject(new Error('请求体过大'))
          req.destroy()
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
        } catch (err) {
          reject(new Error('请求体不是合法 JSON'))
        }
      })
      req.on('error', reject)
    })
  }

  function route(method, path, handler) {
    routeDisposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path,
        handler: async (req, res) => {
          if (!isSameOrigin(req)) return json(res, 403, { error: 'origin not allowed' })
          if (req.method === 'OPTIONS') {
            res.writeHead(204)
            return res.end()
          }
          if (req.method !== method) return json(res, 405, { error: 'method not allowed' })
          try {
            await handler(req, res)
          } catch (err) {
            json(res, 400, { error: String(err?.message || err) })
          }
        },
      }),
    )
  }

  route('GET', '/api/river-dev-runner/status', async (req, res) => {
    json(res, 200, statusPayload())
  })

  route('GET', '/api/river-dev-runner/config', async (req, res) => {
    json(res, 200, { projects: config.projects, ui: config.ui })
  })

  route('POST', '/api/river-dev-runner/config/save', async (req, res) => {
    const body = await readBody(req)
    const raw = body?.config
    if (!raw || !Array.isArray(raw.projects)) throw new Error('config.projects 必须是数组')
    const projects = raw.projects.map(normalizeProject).filter(Boolean)
    if (projects.length === 0) throw new Error('至少需要一个有效项目（id/cwd/command 缺一不可）')
    const next = { projects, ui: raw.ui && typeof raw.ui === 'object' ? raw.ui : { corner: 'bottom-right' } }
    saveConfigFile(next)
    // Stop running projects whose launch identity changed.
    for (const id of runtime.keys()) {
      const before = config.projects.find((p) => p.id === id)
      const after = next.projects.find((p) => p.id === id)
      if (before && after && before.cwd === after.cwd && before.command === after.command) continue
      void stopProject(id)
    }
    config = next
    json(res, 200, { ok: true, config: next })
  })

  route('POST', '/api/river-dev-runner/start', async (req, res) => {
    const body = await readBody(req)
    await startProject(String(body?.projectId ?? ''))
    json(res, 200, statusPayload())
  })

  route('POST', '/api/river-dev-runner/stop', async (req, res) => {
    const body = await readBody(req)
    await stopProject(String(body?.projectId ?? ''))
    json(res, 200, statusPayload())
  })

  route('POST', '/api/river-dev-runner/reload', async (req, res) => {
    const body = await readBody(req)
    const detail = await reloadProject(String(body?.projectId ?? ''))
    json(res, 200, { ok: true, detail, ...statusPayload() })
  })

  route('POST', '/api/river-dev-runner/restart', async (req, res) => {
    const body = await readBody(req)
    const detail = await restartProject(String(body?.projectId ?? ''))
    json(res, 200, { ok: true, detail, ...statusPayload() })
  })

  route('POST', '/api/river-dev-runner/detect', async (req, res) => {
    const body = await readBody(req)
    const cwd = String(body?.cwd ?? '').trim()
    if (!cwd) throw new Error('请提供项目文件夹路径')
    if (!existsSync(cwd)) throw new Error('目录不存在: ' + cwd)
    const result = await detectProjects(cwd)
    json(res, 200, { ok: true, ...result })
  })

  // Route cleanup + stop every live process when the plugin fiber is disposed.
  ctx.effect(() => () => {
    for (const dispose of routeDisposers) {
      try { dispose() } catch {}
    }
    for (const id of [...runtime.keys()]) void stopProject(id)
  })

  ctx.logger?.info?.('[river-dev-runner] ready,', config.projects.length, 'projects configured')
}

export { name, inject, ruleDetect, scanDir }

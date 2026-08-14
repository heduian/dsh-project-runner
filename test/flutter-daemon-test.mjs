// Standalone validation for the dev-runner plugin's flutter hot reload path:
// 1. spawn flutter run --machine -d windows (stdio -> log FILE for capture,
//    JSON-RPC over stdin/stdout)
// 2. wait for the app.started event (appId)
// 3. hot reload  via app.restart {fullRestart:false}
// 4. hot restart via app.restart {fullRestart:true}
// 5. kill the process tree via taskkill
import { spawn, execFile } from 'node:child_process'
import { openSync, closeSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const CWD = 'D:\\550C Project\\project_550c'
const LOG = join(process.env.TEMP, 'flutter-daemon-test.log')
const DART = 'D:\\flutter\\bin\\cache\\dart-sdk\\bin\\dart.exe'
const SNAPSHOT = 'D:\\flutter\\bin\\cache\\flutter_tools.snapshot'
const PACKAGES = 'D:\\flutter\\packages\\flutter_tools\\.dart_tool\\package_config.json'

const log = (...a) => console.log('[test]', ...a)

function killTree(pid) {
  return new Promise((resolve) => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }, () => resolve())
  })
}

function tail(path, n = 3000) {
  if (!existsSync(path)) return ''
  return readFileSync(path, 'utf8').slice(-n)
}

async function main() {
  let child = null
  let fd = null
  let plainLines = 0
  const pending = new Map()
  let rpcSeq = 0
  const waiters = []

  const onLine = (line) => {
    let msg
    try {
      const parsed = JSON.parse(line)
      msg = Array.isArray(parsed) ? parsed[0] : parsed
    } catch { plainLines++; if (plainLines % 500 === 0) log('(plain app-log lines so far:', plainLines + ')'); return }
    if (typeof msg.id === 'number' && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id)
      pending.delete(msg.id)
      clearTimeout(timer)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg)
      return
    }
    if (msg.event === 'app.started') {
      log('EVENT app.started appId =', msg.params?.appId)
      for (const w of waiters.splice(0)) w(msg.params?.appId)
    } else if (msg.event === 'app.log') {
      log('APP LOG:', String(msg.params?.log || '').trimEnd().slice(0, 200))
    } else if (msg.event === 'daemon.logMessage') {
      log('DAEMON:', String(msg.params?.message || '').slice(0, 160))
    } else if (msg.event === 'app.stop') {
      log('EVENT app.stop')
    } else {
      log('event:', msg.event ?? 'response')
    }
  }

  const daemonRequest = (appId, method, params, timeoutMs = 90000) => new Promise((resolve, reject) => {
    const id = ++rpcSeq
    const timer = setTimeout(() => {
      if (pending.delete(id)) reject(new Error('timeout: ' + method))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    child.stdin.write(JSON.stringify([{ jsonrpc: '2.0', id, method, params }]) + '\n')
  })

  try {
    try { rmSync(LOG, { force: true }) } catch {}
    log('spawning flutter run --machine -d windows (log:', LOG, ')')
    fd = openSync(LOG, 'a')
    const env = { ...process.env, PATH: process.env.PATH + ';D:\\flutter\\bin\\mingit\\cmd' }
    child = spawn(DART, [
      '--disable-dart-dev',
      '--packages=' + PACKAGES,
      SNAPSHOT,
      'run', '--machine', '-d', 'windows',
    ], {
      cwd: CWD,
      stdio: ['pipe', fd, fd],
      env,
      windowsHide: false,
    })
    log('spawned pid', child.pid)

    // Read the daemon JSON-RPC from the same file we mirror to.
    let consumed = 0
    const scanTimer = setInterval(() => {
      const full = existsSync(LOG) ? readFileSync(LOG, 'utf8') : ''
      const fresh = full.slice(consumed)
      consumed = full.length
      for (const line of fresh.split(/\r?\n/)) {
        if (line.trim()) onLine(line.trim())
      }
    }, 300)
    child.on('exit', () => clearInterval(scanTimer))

    const appId = await Promise.race([
      new Promise((resolve) => waiters.push(resolve)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('no app.started within 6min')), 6 * 60 * 1000)),
    ])
    log('appId:', appId)

    log('>> probe: daemon.version')
    const ver = await daemonRequest(appId, 'daemon.version', {}, 15000)
    log('version response:', JSON.stringify(ver).slice(0, 300))

    log('>> hot reload (app.restart fullRestart:false)')
    const reload = await daemonRequest(appId, 'app.restart', { appId, fullRestart: false }, 240000)
    log('reload response:', JSON.stringify(reload).slice(0, 300))
    if (reload?.result?.code !== 0) throw new Error('reload failed: ' + JSON.stringify(reload))

    await new Promise((r) => setTimeout(r, 2500))

    log('>> hot restart (app.restart fullRestart:true)')
    const restart = await daemonRequest(appId, 'app.restart', { appId, fullRestart: true }, 240000)
    log('restart response:', JSON.stringify(restart).slice(0, 300))
    if (restart?.result?.code !== 0) throw new Error('restart failed: ' + JSON.stringify(restart))

    await new Promise((r) => setTimeout(r, 1500))
    log('TEST PASSED — daemon hot reload + hot restart both work')
    process.exit(0)
  } finally {
    if (child) await killTree(child.pid)
    if (fd !== null) { try { closeSync(fd) } catch {} }
    log('log tail:\n' + tail(LOG))
  }
}

main().catch((e) => {
  console.error('[test] FATAL', e)
  process.exit(1)
})

// Standalone validation for the dev-runner plugin's core mechanic:
// 1. spawn the flutter tool NON-interactively via dart.exe directly
//    (sandbox blocks .bat execution; the host plugin itself uses cmd and
//    runs unsandboxed) — stdio -> log FILE, no pipes
// 2. parse the Dart VM Service URI from the log
// 3. trigger hot reload over the VM Service WebSocket (reloadSources)
// 4. kill the process tree via taskkill (stdio ignored)
import { spawn, execFile } from 'node:child_process'
import { openSync, closeSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const CWD = 'D:\\550C Project\\project_550c'
const LOG = join(process.env.TEMP, 'flutter-dev-runner-test.log')
const DART = 'D:\\flutter\\bin\\cache\\dart-sdk\\bin\\dart.exe'
const SNAPSHOT = 'D:\\flutter\\bin\\cache\\flutter_tools.snapshot'
const PACKAGES = 'D:\\flutter\\packages\\flutter_tools\\.dart_tool\\package_config.json'

const log = (...a) => console.log('[test]', ...a)

function killTree(pid) {
  return new Promise((resolve) => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }, () => resolve())
  })
}

function tail(path, n = 4000) {
  if (!existsSync(path)) return ''
  const s = readFileSync(path, 'utf8')
  return s.slice(-n)
}

async function waitForVmUri(timeoutMs) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    // Scan the WHOLE log, not just the tail: the VM Service line appears
    // early in startup and later app output pushes it out of a tail window.
    const full = existsSync(LOG) ? readFileSync(LOG, 'utf8') : ''
    const m = full.match(/A Dart VM Service .*? is available at:\s*(https?:\/\/\S+?)\s*$/m)
    if (m) return m[1].replace(/\/$/, '')
    await new Promise((r) => setTimeout(r, 1500))
  }
  return null
}

async function rpc(ws, method, params, id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('RPC timeout: ' + method)), 30000)
    const onMsg = (ev) => {
      let data
      try { data = JSON.parse(ev.data) } catch { return }
      if (data.id !== id) return
      clearTimeout(timer)
      ws.removeEventListener('message', onMsg)
      resolve(data)
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} }))
  })
}

async function main() {
  let child = null
  let fd = null
  try {
    try { rmSync(LOG, { force: true }) } catch {}
    log('spawning dart flutter_tools run -d windows (log:', LOG, ')')
    fd = openSync(LOG, 'a')
    const env = { ...process.env, PATH: process.env.PATH + ';D:\\flutter\\bin\\mingit\\cmd' }
    child = spawn(DART, [
      '--disable-dart-dev',
      '--packages=' + PACKAGES,
      SNAPSHOT,
      'run', '-d', 'windows',
    ], {
      cwd: CWD,
      stdio: ['ignore', fd, fd],
      env,
      windowsHide: false,
    })
    log('spawned pid', child.pid)

    let exitedEarly = false
    child.on('exit', (code) => {
      if (!exitedEarly && code !== null && code !== 0) {
        exitedEarly = true
        log('FAIL: process exited early with code', code, '. log tail:\n' + tail(LOG))
        process.exit(1)
      }
    })

    const vmUri = await waitForVmUri(7 * 60 * 1000)
    if (!vmUri) {
      log('FAIL: no VM Service URI within 7min. log tail:\n' + tail(LOG))
      throw new Error('no VM Service URI within 7min')
    }
    log('VM Service URI found:', vmUri)

    const wsUrl = vmUri.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'
    log('connecting ws', wsUrl)
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve)
      ws.addEventListener('error', (e) => reject(new Error('ws error: ' + (e.message || 'unknown'))))
    })
    log('ws open')

    const vm = await rpc(ws, 'getVM', {}, 1)
    const isolateId = vm?.result?.isolates?.[0]?.id
    log('getVM ok, isolateId =', isolateId ?? 'n/a')
    if (!isolateId) throw new Error('no isolate id in getVM result')

    const reload = await rpc(ws, 'reloadSources', { isolateId }, 2)
    log('reloadSources result:', JSON.stringify(reload).slice(0, 400))
    if (reload?.result?.type !== 'Success') {
      log('FAIL: reload did not return Success')
      throw new Error('reload did not return Success: ' + JSON.stringify(reload).slice(0, 300))
    }
    log('HOT RELOAD OK')

    ws.close()
    await new Promise((r) => setTimeout(r, 1500))
    log('log tail after reload:\n' + tail(LOG, 2500))
    log('TEST PASSED')
    process.exit(0)
  } finally {
    if (child) await killTree(child.pid)
    if (fd !== null) { try { closeSync(fd) } catch {} }
  }
}

main().catch((e) => {
  console.error('[test] FATAL', e)
  process.exit(1)
})

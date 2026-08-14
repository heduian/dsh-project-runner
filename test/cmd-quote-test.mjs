// Empirical test of cmd.exe quoting variants for spawning .bat files with
// spaces in the path (stdin -> file fd to stay sandbox-safe).
import { spawn } from 'node:child_process'
import { openSync, closeSync, readFileSync, rmSync } from 'node:fs'

const BAT = 'D:\\550C Project\\.dsh\\dev-runner\\test\\echo test.bat'
const LOG = process.env.TEMP + '\\cmd-quote-test.log'

const variants = {
  A: ['/d', '/s', '/c', `"${BAT}" hello`],
  B: ['/d', '/s', '/c', `""${BAT}" hello"`],
  C: ['/d', '/c', `""${BAT}" hello"`],
  D: ['/d', '/s', '/c', `${BAT} hello`],
  E: ['/d', '/c', `"${BAT}" hello`],
}

async function run(label, args) {
  return new Promise((resolve) => {
    try { rmSync(LOG, { force: true }) } catch {}
    const fd = openSync(LOG, 'a')
    const child = spawn('cmd.exe', args, { stdio: ['ignore', fd, fd], windowsHide: true })
    let out = ''
    child.on('exit', () => {
      try {
        out = readFileSync(LOG, 'utf8').trim().replace(/\s+/g, ' ')
      } catch {}
      try { closeSync(fd) } catch {}
      console.log(`${label}: [${args.map(a => JSON.stringify(a)).join(', ')}] => ${out}`)
      resolve()
    })
    setTimeout(() => {
      try { child.kill() } catch {}
      resolve()
    }, 8000)
  })
}

for (const [label, args] of Object.entries(variants)) {
  await run(label, args)
}

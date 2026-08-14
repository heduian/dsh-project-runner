// Rule-engine detection test against real project directories.
import { ruleDetect, scanDir, detectByRules } from '../lib/index.js'

const cases = [
  ['D:\\550C Project\\project_550c', 'Flutter (Dart)', /run -d windows/],
  ['D:\\550C Project\\server_550C', 'Django (Python)', /manage\.py runserver/],
]

let failed = 0
for (const [cwd, wantKind, wantCmd] of cases) {
  const entries = scanDir(cwd)
  const p = ruleDetect(cwd, entries)
  const ok = p && p.kind === wantKind && wantCmd.test(p.command)
  console.log(ok ? 'PASS' : 'FAIL', cwd, '=>', JSON.stringify(p))
  if (!ok) failed++
}

// multi-project: the 550C root contains both projects
{
  const { proposals } = detectByRules('D:\\550C Project')
  const kinds = proposals.map((p) => p.kind)
  const ok = proposals.length >= 2 && kinds.includes('Flutter (Dart)') && kinds.includes('Django (Python)')
  console.log(ok ? 'PASS' : 'FAIL', '550C root multi =>', proposals.length, 'projects:', kinds.join(', '))
  if (!ok) failed++
}
// synthetic cases
const tmp = process.env.TEMP + '\\river-detect-synth'
const { mkdirSync, writeFileSync, rmSync } = await import('node:fs')
for (const [files, wantKind] of [
  [{ 'package.json': '{"scripts":{"dev":"vite"}}', 'pnpm-lock.yaml': '' }, 'Node.js'],
  [{ 'main.py': 'print(1)', 'requirements.txt': '' }, 'Python'],
  [{ 'go.mod': 'module x' }, 'Go'],
  [{ 'docker-compose.yml': 'services: {}' }, 'Docker Compose'],
]) {
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  for (const [f, content] of Object.entries(files)) writeFileSync(tmp + '\\' + f, content)
  const entries = scanDir(tmp)
  const p = ruleDetect(tmp, entries)
  const ok = p && p.kind === wantKind
  console.log(ok ? 'PASS' : 'FAIL', 'synth', wantKind, '=>', p ? p.kind + ' | ' + p.command : 'null')
  if (!ok) failed++
}
rmSync(tmp, { recursive: true, force: true })
console.log(failed === 0 ? 'DETECT RULES TEST PASSED' : 'FAILURES: ' + failed)
process.exit(failed === 0 ? 0 : 1)

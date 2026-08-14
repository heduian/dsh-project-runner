// Simulate the browser module loader contract to smoke-test the client
// bundle: window.__ModuleLoader__.load(id, factory) + require() resolution.
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const src = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

const modules = new Map()

// Minimal stubs for the shell-registry modules the bundle requires.
modules.set('react', {
  useSyncExternalStore: (sub, get) => get(),
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useState: (v) => [v, () => {}],
})
modules.set('react/jsx-runtime', {
  jsx: (type, props, ...children) => ({ type, props, children }),
  jsxs: (type, props) => ({ type, props }),
  Fragment: 'FRAGMENT',
})

const registered = []
const windowMock = {
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      modules.set(id, factory(requireFn))
    },
  },
}

function requireFn(id) {
  if (!modules.has(id)) throw new Error('module not found: ' + id)
  return modules.get(id)
}

const sandbox = {
  window: windowMock,
  console,
  Symbol,
  Object,
  fetch: () => Promise.reject(new Error('no fetch in test')),
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  WebSocket: class {},
  JSON,
  URL,
  Date,
}
vm.createContext(sandbox)
vm.runInContext(src, sandbox, { filename: 'client.js' })

const mod = modules.get('river-dev-runner')
console.log('module loaded:', !!mod)
console.log('exports keys:', Object.keys(mod))
console.log('apply is function:', typeof mod.apply === 'function')
console.log('inject:', JSON.stringify(mod.inject))

// Fake cordis ctx: effect runs the callback immediately, slots.inject runs
// its callback when the declaration exists (simulate: always).
const fakeCtx = {
  effect: (cb) => { cb() },
  slots: {
    inject: (name, cb) => {
      console.log('slots.inject called for slot:', name)
      const disposer = cb()
      registered.push({ name, disposer })
      return disposer
    },
    register: (opts, Component) => {
      console.log('slots.register:', JSON.stringify(opts), 'component:', typeof Component)
      return () => {}
    },
  },
}
mod.apply(fakeCtx)
console.log('APPLY OK, registered entries:', registered.length)
if (registered.length === 1 && mod.inject.includes('slots')) {
  console.log('CLIENT BUNDLE SMOKE TEST PASSED')
  process.exit(0)
} else {
  console.log('CLIENT BUNDLE SMOKE TEST FAILED')
  process.exit(1)
}

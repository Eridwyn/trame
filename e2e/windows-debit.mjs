// MISE AU POINT : débit page → exe sans l'écoute du réseau de Playwright
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const dir = join(process.env.RUNNER_TEMP, 'debit'); mkdirSync(dir, { recursive: true }); copyFileSync(join(resolve(process.argv[2]), 'Trame.exe'), join(dir, 'Trame.exe'))
execFileSync('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'Trame.exe', '/t', 'REG_SZ', '/d', '--remote-debugging-port=9400', '/f'])
const proc = spawn(join(dir, 'Trame.exe'), [], { cwd: dir, stdio: 'ignore' }); proc.on('exit', (c) => console.log('TRAME.EXE FERMÉE', c))
let list = null
for (let i = 0; i < 40 && !list?.length; i++) { await new Promise((r) => setTimeout(r, 1000)); list = await fetch('http://127.0.0.1:9400/json/list').then((r) => r.json()).catch(() => null) }
await new Promise((r) => setTimeout(r, 4000))
const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r })
let id = 0
const run = (expression) => new Promise((r) => { const n = ++id; const h = (m) => { const d = JSON.parse(m.data); if (d.id === n) { ws.removeEventListener('message', h); r(d.result?.result?.value ?? JSON.stringify(d)) } }; ws.addEventListener('message', h); ws.addEventListener('close', () => r('CONNEXION COUPÉE')); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })) })
for (const k of [256, 1024, 4096, 8192, 32768, 131072]) console.log(k, 'Ko :', await run(`(async () => { const t = []; for (let i = 0; i < 6; i++) { const x = new Uint8Array(${k} * 1024).fill(7 + i), t0 = performance.now(); let e = ''; await window.__TAURI_INTERNALS__.invoke('sauvegarde_ecrire', x, { headers: { 'x-id': '0' } }).catch((z) => { e = String(z) }); t.push(Math.round(performance.now() - t0)); if (!/plus en cours/.test(e)) t.push(e) } return t.join(', ') + ' ms' })()`))
proc.kill(); process.exit(0)

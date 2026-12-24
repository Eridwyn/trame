/** Le passage d'une scène à l'autre : les fils du logo se tissent sur la fenêtre, la scène change dessous, puis ils filent. */
const COLS = ['#4343bf', '#5656d6', '#3a3aa8', '#7474ec', '#4343bf', '#5656d6']
const ROWS = ['#2a2d63', '#ff7a3d', '#333777', '#2a2d63']
const HALF = 380
let run = 0

const ease = (t: number) => 1 - (1 - t) ** 3

export function weave(canvas: HTMLCanvasElement, swap: () => void) {
  const mine = ++run, ctx = canvas.getContext('2d')
  if (!ctx) { swap(); return }
  const W = (canvas.width = canvas.offsetWidth), H = (canvas.height = canvas.offsetHeight)
  const cw = W / COLS.length, ch = H / ROWS.length
  let start = 0, swapped = false
  // un fil avance de from à to (0 à 1) ; chacun part un peu après son voisin, un sur deux dans l'autre sens
  const span = (t: number, i: number, n: number, leaving: boolean): [number, number] => {
    const p = ease(Math.max(0, Math.min(1, t * 1.5 - (i / n) * 0.5)))
    const [a, b] = leaving ? [p, 1] : [0, p]
    return i % 2 ? [1 - b, 1 - a] : [a, b]
  }
  const warp = (i: number, t: number, out: boolean) => { const [a, b] = span(t, i, COLS.length, out); ctx.fillStyle = COLS[i]; ctx.fillRect(i * cw, a * H, cw + 0.5, (b - a) * H) }
  const weft = (j: number, t: number, out: boolean) => { const [a, b] = span(t, j, ROWS.length, out); ctx.fillStyle = ROWS[j]; ctx.fillRect(a * W, j * ch + ch * 0.12, (b - a) * W, ch * 0.76) }
  const frame = (now: number) => {
    if (mine !== run) { if (!swapped) swap(); return }
    start ||= now
    const el = now - start, out = el >= HALF
    if (out && !swapped) { swapped = true; swap() }
    const t = Math.min(1, (out ? el - HALF : el) / HALF)
    ctx.clearRect(0, 0, W, H)
    COLS.forEach((_, i) => warp(i, t, out))
    ROWS.forEach((_, j) => weft(j, t, out))
    // dessus, dessous : une case sur deux, le fil vertical repasse devant
    for (let j = 0; j < ROWS.length; j++) for (let i = j % 2; i < COLS.length; i += 2) {
      ctx.save(); ctx.beginPath(); ctx.rect(i * cw, j * ch, cw, ch); ctx.clip(); warp(i, t, out); ctx.restore()
    }
    if (el < HALF * 2) requestAnimationFrame(frame); else ctx.clearRect(0, 0, W, H)
  }
  requestAnimationFrame(frame)
}

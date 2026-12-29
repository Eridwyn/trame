/** Suit un doigt ou une souris jusqu'au lâcher, et fait défiler quand on approche du bord. Échap abandonne. */
export function followPointer(e: PointerEvent, box: Element, wrap: Element | null, move: (x: number, y: number) => void, end: (done: boolean) => void) {
  let x = e.clientX, y = e.clientY, raf = 0
  const step = () => {
    const q = box.getBoundingClientRect(), dy = y < q.top + 36 ? -9 : y > q.bottom - 36 ? 9 : 0
    if (dy) box.scrollTop += dy
    let dx = 0
    if (wrap) { const w = wrap.getBoundingClientRect(), was = wrap.scrollLeft; wrap.scrollLeft += x < w.left + 20 ? -7 : x > w.right - 20 ? 7 : 0; dx = wrap.scrollLeft - was }
    if (dy || dx) move(x, y)
    raf = requestAnimationFrame(step)
  }
  const onMove = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; x = m.clientX; y = m.clientY; move(x, y) }
  const stop = (done: boolean) => {
    cancelAnimationFrame(raf)
    removeEventListener('pointermove', onMove, true); removeEventListener('pointerup', onUp, true); removeEventListener('pointercancel', onCancel, true); removeEventListener('keydown', onKey, true)
    end(done)
  }
  const onUp = (m: PointerEvent) => { if (m.pointerId === e.pointerId) stop(true) }, onCancel = (m: PointerEvent) => { if (m.pointerId === e.pointerId) stop(false) }
  const onKey = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); stop(false) } }
  addEventListener('pointermove', onMove, true); addEventListener('pointerup', onUp, true); addEventListener('pointercancel', onCancel, true); addEventListener('keydown', onKey, true)
  raf = requestAnimationFrame(step)
}

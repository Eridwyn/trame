/** « Flouter une zone » : on dessine un rectangle sur l'image, à la souris ou au doigt. */
import type { Editor } from '@tiptap/core'
import { h, dialog, toast } from '../ui/dom'
import * as media from '../store/media'
import { allow } from './gate'
import { MAX_ZONES, withZones, zonesOf, type Zone } from './zones'

const clamp = (n: number) => Math.max(0, Math.min(1000, Math.round(n)))
export async function blurImage(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos)
  if (node?.type.name !== 'image') return
  // l'image s'ouvre ici en clair
  if (zonesOf(node.attrs.cls).length && !(await allow())) return
  let zones = zonesOf(node.attrs.cls), url: string
  try { url = await media.displayUrl(String(node.attrs.src)) } catch { toast('Cette image ne s’ouvre pas.'); return }
  const img = h('img', { src: url, alt: '', draggable: false }), stage = h('div', { class: 'zone-stage' }, img), say = h('p', { class: 'muted small' })
  const paint = () => {
    stage.replaceChildren(img, ...zones.map((z, i) => {
      const x = h('button', { type: 'button', class: 'zone-x', textContent: '×', title: 'Retirer cette zone' })
      x.setAttribute('aria-label', `Retirer la zone ${i + 1}`)
      x.addEventListener('pointerdown', (e) => e.stopPropagation())
      x.onclick = () => { zones = zones.filter((q) => q !== z); paint() }
      const b = h('div', { class: 'zone' }, x)
      b.style.cssText = `left:${z.x / 10}%;top:${z.y / 10}%;width:${z.w / 10}%;height:${z.h / 10}%`
      return b
    }))
    say.textContent = zones.length ? `${zones.length} zone${zones.length > 1 ? 's' : ''} floutée${zones.length > 1 ? 's' : ''}.` : 'Aucune zone : l’image se voit en entier.'
  }
  stage.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return
    e.preventDefault()
    if (zones.length >= MAX_ZONES) { toast('Pas plus de 40 zones sur une image.'); return }
    const r = stage.getBoundingClientRect(), at = (q: PointerEvent) => [clamp((q.clientX - r.left) / r.width * 1000), clamp((q.clientY - r.top) / r.height * 1000)], [x0, y0] = at(e)
    const ghost = h('div', { class: 'zone' })
    let z: Zone | null = null
    stage.append(ghost); stage.setPointerCapture(e.pointerId)
    const move = (q: PointerEvent) => {
      const [x, y] = at(q)
      z = { x: Math.min(x, x0), y: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) }
      ghost.style.cssText = `left:${z.x / 10}%;top:${z.y / 10}%;width:${z.w / 10}%;height:${z.h / 10}%`
    }
    const end = (q: PointerEvent) => {
      stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerup', end); stage.removeEventListener('pointercancel', end)
      if (q.type === 'pointerup' && z && z.w * r.width > 4000 && z.h * r.height > 4000) zones = [...zones, z]
      paint()
    }
    stage.addEventListener('pointermove', move); stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end)
  })
  paint()
  const body = h('div', { class: 'zone-body' }, h('p', { textContent: 'Trace un rectangle sur ce qu’il faut cacher. L’original reste dans ton coffre ; ce qui part (PDF, lien, page, IA) n’a plus rien à cet endroit.' }), stage, say)
  if (!(await dialog({ title: 'Flouter une zone de l’image', body, ok: 'Enregistrer', wide: true }))) return
  // la note a pu bouger pendant ce temps : on n'écrit que sur la même image
  const now = editor.isDestroyed ? null : editor.state.doc.nodeAt(pos)
  if (now?.type.name !== 'image' || now.attrs.src !== node.attrs.src || !editor.isEditable) { toast('La note a changé entre-temps : recommence.'); return }
  const cls = withZones(now.attrs.cls, zones)
  if (cls !== (now.attrs.cls || null)) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'cls', cls))
  editor.view.focus()
}

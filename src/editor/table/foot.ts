/** Ligne sous un tableau : ce qui est fait, le total, les lignes que le filtre cache. La même à l'écran, au PDF et dans la page partagée. */
import { filterNote, type Dress } from './dress'

export function footDom(d: Document, f: Dress['foot']): HTMLElement {
  const box = d.createElement('div')
  box.className = 'tr-foot'
  const add = (cls: string, text: string) => { const s = d.createElement('span'); s.className = cls; s.textContent = text; box.append(s); return s }
  if (f.filtered) add('tr-seen', filterNote(f))
  if (f.progress) {
    const s = add('tr-done', f.progress.label), bar = d.createElement('i')
    bar.style.width = `${Math.round(f.progress.part * 100)}%`
    const rail = d.createElement('b')
    rail.append(bar)
    s.prepend(rail)
  }
  if (f.total) add('tr-sum', f.total)
  return box
}
export const hasFoot = (f: Dress['foot']) => !!(f.total || f.progress || f.filtered)

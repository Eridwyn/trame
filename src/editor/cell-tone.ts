/**
 * Case de tableau colorée : son fond ne change pas avec le thème, son texte doit donc suivre le fond et non le thème
 * (en sombre, le texte clair disparaissait sur une case pastel). Vide = couleur illisible : on garde celle du thème.
 */
export function cellTone(color: string): 'clair' | 'fonce' | null {
  const rgb = parseColor(color.trim())
  if (!rgb) return null
  const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 })
  // seuil où le texte foncé (#1d2033) et le texte blanc se lisent aussi bien l'un que l'autre
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? 'clair' : 'fonce'
}

function parseColor(c: string): number[] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c)?.[1]
  if (hex) return (hex.length === 3 ? [...hex].map((x) => x + x) : hex.match(/../g)!).map((x) => Number.parseInt(x, 16))
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/i.exec(c)
  if (!m) return null
  // presque transparente : c'est le fond de la page qu'on voit
  if (m[4] !== undefined && Number(m[4]) / (m[5] ? 100 : 1) < 0.5) return null
  return [m[1], m[2], m[3]].map(Number)
}

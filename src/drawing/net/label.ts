/** Texte affiché sous une icône, et étiquette d'un bout de liaison. */
import type { EquipProps, Iface } from './types'

/** champs de la fiche, dans l'ordre d'affichage (mêmes clés que l'ancien carnet) */
export const FIELD_ORDER = ['name', 'ip', 'mask', 'gw', 'vlan', 'mac', 'os', 'role', 'note'] as const
const IF_KEYS = ['ip', 'mask', 'vlan', 'mac']

const vlanTxt = (v: string) => (/^vlan/i.test(v) ? v : 'VLAN ' + v)
const isCidr = (m?: string) => !!m && /^\/\d{1,2}$/.test(m.trim())

/**
 * Une seule interface : même rendu que l'ancien carnet (un champ par ligne), pour qu'un dessin migré
 * puis réenregistré garde la même étiquette. Plusieurs interfaces : une ligne par interface.
 */
export function stampLabel(p: EquipProps, ifs: Iface[], pv: string[]): string {
  const o: string[] = []
  const one = ifs.length <= 1, f0 = ifs[0] || ({} as Iface)
  for (const k of FIELD_ORDER) {
    if (!pv.includes(k)) continue
    if (IF_KEYS.includes(k)) {
      if (!one) { if (k === 'ip') o.push(...ifaceLines(ifs, pv)); continue }
      const v = String(f0[k as keyof Iface] || (k === 'ip' && f0.dhcp ? 'DHCP' : '')).trim()
      if (!v) continue
      if (k === 'ip') o.push(v + (isCidr(f0.mask) && pv.includes('mask') ? f0.mask!.trim() : ''))
      else if (k === 'mask') { if (!(isCidr(v) && pv.includes('ip') && f0.ip)) o.push(isCidr(v) ? v : 'Masque ' + v) }
      else o.push(k === 'vlan' ? vlanTxt(v) : 'MAC ' + v)
      continue
    }
    const v = String(p[k as keyof EquipProps] || '').trim()
    if (v) o.push(k === 'gw' ? 'GW ' + v : v)
  }
  // plusieurs interfaces sans « ip » coché mais avec masque / VLAN / MAC cochés
  if (!one && !pv.includes('ip') && IF_KEYS.some((k) => pv.includes(k))) {
    const at = o.length && pv.includes('name') && p.name ? 1 : 0
    o.splice(at, 0, ...ifaceLines(ifs, pv))
  }
  return o.join('\n')
}

function ifaceLines(ifs: Iface[], pv: string[]): string[] {
  const out: string[] = []
  for (const f of ifs) {
    const parts: string[] = []
    if (pv.includes('ip') && !f.ip && f.dhcp) parts.push('DHCP')
    if (pv.includes('ip') && f.ip) parts.push(f.ip + (isCidr(f.mask) && pv.includes('mask') ? f.mask!.trim() : ''))
    if (pv.includes('mask') && f.mask && !(isCidr(f.mask) && pv.includes('ip') && f.ip)) parts.push(isCidr(f.mask) ? f.mask.trim() : 'Masque ' + f.mask.trim())
    if (pv.includes('vlan') && f.vlan) parts.push(vlanTxt(f.vlan.trim()))
    if (pv.includes('vlan') && f.trunk) parts.push('trunk ' + f.trunk.trim())
    if (pv.includes('mac') && f.mac) parts.push('MAC ' + f.mac.trim())
    if (!parts.length) continue
    out.push((f.name ? f.name + ' ' : '') + parts.join(' · '))
  }
  return out
}

/** Étiquette d'un bout de liaison rattaché à une interface : son nom, sinon son IP. */
export const endLabel = (f: Iface) => (f.name || f.ip || '').trim()

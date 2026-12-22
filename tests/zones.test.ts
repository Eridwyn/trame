// @vitest-environment happy-dom
// 0.3.10 : personnalisation par zone, migration de l'ancien « fond des notes », « Mes thèmes ».
import { beforeEach, describe, expect, it } from 'vitest'
import { applyLook, cleanLook, effective, myThemes, resetLook, saveMyTheme, saveZone, savedLook, useMyTheme, worstContrast, zoneImage, setZoneImage } from '../src/ui/backdrop'

const root = () => document.documentElement
beforeEach(() => { localStorage.clear(); root().removeAttribute('style'); for (const k of Object.keys(root().dataset)) delete root().dataset[k] })

describe('zones', () => {
  it('sans réglage : rien n’est posé (apparence d’origine)', () => {
    applyLook()
    expect(root().getAttribute('style') ?? '').toBe('')
    expect(Object.keys(root().dataset)).toEqual([])
  })
  it('ancien fond des notes : repris pour les notes ET le tableau de bord (même apparence qu’avant)', () => {
    localStorage.setItem('trame-fond', JSON.stringify({ kind: 'color', color: '#1d6b3a', text: 'auto' }))
    const l = savedLook()
    expect(l.zones.notes.kind).toBe('color')
    expect(l.zones.home.color).toBe('#1d6b3a')
    expect(l.zones.side.kind).toBe('none')
    saveZone('side', { kind: 'color', color: '#e6f0fb' })
    expect(localStorage.getItem('trame-fond')).toBeNull()
    expect(savedLook().zones.home.color).toBe('#1d6b3a')
  })
  it('valeurs inconnues ou piégées : remises par défaut', () => {
    const l = cleanLook({ zones: { notes: { kind: 'image', color: 'red;}', alpha: 3 }, dlg: { kind: 'gradient' }, top: { kind: 'same' } } })
    expect(l.zones.notes.color).toBe('#fdf6e3')
    expect(l.zones.dlg.kind).toBe('none') // fenêtres : couleur seulement
    expect(l.zones.top.kind).toBe('same')
    expect(l.zones.notes.alpha).toBe(30)
  })
  it('barre du haut « comme à gauche », image absente = thème', () => {
    saveZone('side', { kind: 'gradient', color: '#1e1b3a', color2: '#0f2a3d' })
    saveZone('top', { kind: 'same' })
    expect(effective(savedLook(), 'top').kind).toBe('gradient')
    expect(root().style.getPropertyValue('--z-top-bg')).toContain('linear-gradient')
    saveZone('home', { kind: 'image' })
    expect(effective(savedLook(), 'home').kind).toBe('none')
  })
  it('texte automatique lisible et alerte de contraste', () => {
    saveZone('side', { kind: 'color', color: '#1d6b3a' })
    expect(root().style.getPropertyValue('--z-side-text')).toBe('#eef0f7')
    expect(root().dataset.zSide).toBe('light')
    expect(worstContrast({ ...savedLook().zones.side, text: '#3f4354' })!).toBeLessThan(4.5)
  })
  it('Mes thèmes : enregistrer, revenir à l’origine, remettre (images comprises)', () => {
    saveZone('side', { kind: 'image' })
    setZoneImage('side', 'data:image/jpeg;base64,AAAA')
    saveZone('cards', { kind: 'color', color: '#fdf6e3', alpha: 70 })
    expect(saveMyTheme('Forêt', 'dark', 'vert')).toBe(true)
    resetLook()
    expect(savedLook().zones.side.kind).toBe('none')
    expect(zoneImage('side')).toBeNull()
    const [t] = myThemes()
    expect(t.name).toBe('Forêt')
    useMyTheme(t)
    expect(savedLook().zones.cards.alpha).toBe(70)
    expect(zoneImage('side')).toBe('data:image/jpeg;base64,AAAA')
    expect(root().dataset.lookAlpha).toBe('1')
  })
})

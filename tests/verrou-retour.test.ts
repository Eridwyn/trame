import { afterEach, describe, expect, it, vi } from 'vitest'
import { onReturn } from '../src/ui/lock'
import { BioError } from '../src/crypto/bio'

describe('Windows Hello après un verrouillage : on attend le retour de la personne', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

  it('ne part pas tout seul, ni sur le focus du rechargement, puis part une seule fois au retour', () => {
    vi.useFakeTimers()
    const go = vi.fn()
    onReturn(go)
    window.dispatchEvent(new Event('focus')) // focus annoncé au rechargement : ignoré
    expect(go).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000) // personne devant l'écran : rien ne se passe
    expect(go).not.toHaveBeenCalled()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })) // simple navigation au clavier
    expect(go).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('un clic sur « Utiliser le mot de passe » ne lance pas Windows Hello', () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div class="lock-links"><button id="pw">Utiliser le mot de passe</button></div><p id="ailleurs"></p>'
    const go = vi.fn()
    onReturn(go)
    vi.advanceTimersByTime(5000)
    document.getElementById('pw')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(go).not.toHaveBeenCalled()
    document.getElementById('ailleurs')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('annulation ou délai dépassé : marqué comme simple annulation (pas d’erreur rouge)', () => {
    expect(new BioError('x', true).cancelled).toBe(true)
    expect(new BioError('x').cancelled).toBe(false)
  })
})

describe('Windows Hello : retour réel seulement', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
  it('fenêtre pas au premier plan : on attend qu’elle ait la main', () => {
    vi.useFakeTimers()
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const go = vi.fn()
    onReturn(go)
    vi.advanceTimersByTime(5000)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(go).not.toHaveBeenCalled()
    focus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    expect(go).toHaveBeenCalledTimes(1)
  })
  it('un tremblement de souris ne suffit pas, un vrai mouvement oui', () => {
    vi.useFakeTimers()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const go = vi.fn()
    onReturn(go)
    vi.advanceTimersByTime(5000)
    const move = (x: number) => document.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 10, bubbles: true }))
    move(10); move(12); move(11)
    expect(go).not.toHaveBeenCalled()
    move(100); move(250)
    expect(go).toHaveBeenCalledTimes(1)
  })
})

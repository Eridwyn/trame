/** Filet global d'erreurs : journal circulaire, bandeau une fois par message, erreurs bénignes ignorées. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installErrorNet, reportUnexpected, errorJournal, errorJournalText, clearErrorJournal, isBenign } from '../src/ui/errors'

const banners = () => [...document.querySelectorAll('#banners .banner.unexpected')].map((b) => b.textContent ?? '')

describe('filet global d’erreurs', () => {
  let uninstall: () => void
  beforeEach(() => {
    clearErrorJournal()
    document.body.innerHTML = '<div id="banners"></div>'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    uninstall = installErrorNet(window)
  })
  afterEach(() => {
    uninstall()
    vi.restoreAllMocks()
  })

  it('promesse rejetée sans catch : journalisée et signalée par un bandeau', () => {
    const ev = new Event('unhandledrejection')
    Object.assign(ev, { reason: new Error('disque plein') })
    window.dispatchEvent(ev)
    expect(errorJournal()).toHaveLength(1)
    expect(errorJournal()[0]).toMatchObject({ kind: 'rejection', message: 'disque plein' })
    expect(banners()).toHaveLength(1)
    expect(banners()[0]).toContain('Une erreur inattendue est survenue : disque plein')
    expect(console.error).toHaveBeenCalled()
  })

  it('exception non rattrapée (événement error) : journalisée', () => {
    const ev = new Event('error')
    Object.assign(ev, { error: new TypeError('x is undefined'), message: 'x is undefined' })
    window.dispatchEvent(ev)
    expect(errorJournal()[0]).toMatchObject({ kind: 'error', message: 'x is undefined' })
  })

  it('même message : un seul bandeau, mais chaque occurrence au journal', () => {
    reportUnexpected(new Error('réseau coupé'))
    reportUnexpected(new Error('réseau coupé'))
    reportUnexpected('autre souci')
    expect(errorJournal()).toHaveLength(3)
    expect(banners()).toHaveLength(2)
    expect(errorJournalText()).toContain('autre souci')
  })

  it('bandeau refermable, et pas plus de 3 à la fois', () => {
    for (let i = 0; i < 6; i++) reportUnexpected(new Error('erreur ' + i))
    expect(banners()).toHaveLength(3)
    ;(document.querySelector('#banners .banner.unexpected button') as HTMLButtonElement).click()
    expect(banners()).toHaveLength(2)
  })

  it('journal circulaire : 50 dernières erreurs seulement', () => {
    for (let i = 0; i < 60; i++) reportUnexpected(new Error('e' + i))
    const j = errorJournal()
    expect(j).toHaveLength(50)
    expect(j[0].message).toBe('e10')
    expect(j[49].message).toBe('e59')
  })

  it('erreurs bénignes ignorées (ResizeObserver, AbortError)', () => {
    expect(reportUnexpected(new Error('ResizeObserver loop completed with undelivered notifications.'))).toBe(false)
    const abort = new Error('The operation was aborted.')
    abort.name = 'AbortError'
    expect(reportUnexpected(abort)).toBe(false)
    expect(reportUnexpected({ name: 'AbortError', message: 'signal is aborted without reason' })).toBe(false)
    expect(isBenign('ResizeObserver loop limit exceeded')).toBe(true)
    expect(errorJournal()).toHaveLength(0)
    expect(banners()).toHaveLength(0)
  })

  it('appli pas encore construite (pas de #banners) : console seulement, sans planter', () => {
    document.body.innerHTML = ''
    expect(reportUnexpected(new Error('trop tôt'))).toBe(true)
    expect(errorJournal()).toHaveLength(1)
    expect(console.error).toHaveBeenCalled()
  })

  it('installation idempotente : un seul gestionnaire', () => {
    expect(installErrorNet(window)).toBe(uninstall)
    const ev = new Event('unhandledrejection')
    Object.assign(ev, { reason: 'une fois' })
    window.dispatchEvent(ev)
    expect(errorJournal()).toHaveLength(1)
  })
})

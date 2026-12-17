// À utiliser dans les essais e2e : passe l'écran du coffre (création au premier lancement, sinon ouverture).
export const MDP = 'phrase de test e2e'
export async function ouvrirCoffre(page, { pin = null, reprendre = true } = {}) {
  await page.waitForSelector('#lockScreen, #homeBtn')
  if (await page.$('#homeBtn')) return reprendre && reprendreNote(page)
  let h2 = await page.textContent('#lockScreen h2')
  let neuf = false
  if (h2.includes('Bienvenue')) { // accueil du premier lancement : coffre neuf
    await page.click('#lockScreen button:has-text("Créer mon coffre")')
    await page.waitForSelector('#lockScreen h2:has-text("Protège")')
    h2 = await page.textContent('#lockScreen h2')
  }
  if (h2.includes('Protège')) {
    neuf = true
    const [a, b] = await page.$$('#lockScreen input[type=password]')
    await a.fill(MDP); await b.fill(MDP)
    await page.click('#lockScreen .btn.primary')
    await page.waitForSelector('#lockScreen code.recovery', { timeout: 60000 })
    await page.check('#lockScreen input[type=checkbox]')
    await page.click('#lockScreen .btn.primary')
    await page.waitForSelector('#lockScreen input.pin')
    if (pin) { await page.fill('#lockScreen input.pin', pin); await page.click('#lockScreen .btn.primary') }
    else await page.click('#lockScreen .btn:not(.primary)')
  } else if (await page.$('#lockScreen input.pin')) {
    await page.fill('#lockScreen input.pin', pin)
  } else {
    await page.fill('#lockScreen input[type=password]', MDP)
    await page.click('#lockScreen .btn.primary')
  }
  await page.waitForSelector('#homeBtn', { timeout: 60000 })
  // la barre apparaît avant la fin du démarrage : on attend l'éditeur (créé juste avant l'écran d'arrivée)
  await page.waitForSelector('.ProseMirror', { state: 'attached', timeout: 60000 })
  if (reprendre) await reprendreNote(page)
  // coffre neuf : Trame propose où le ranger ; les essais répondent « Plus tard »
  const offre = neuf && await page.waitForSelector('.dlg:has-text("Où ranger ton coffre")', { timeout: 2500 }).catch(() => null)
  if (offre) { await page.click('.dlg:has-text("Où ranger ton coffre") .dlg-btns .btn'); await page.waitForTimeout(150) }
}

/** Bouton du bloc « Réglages et outils » : sur le tableau de bord, sinon par ⚙ (fenêtre, la note reste ouverte). */
export async function reglage(page, sel) {
  if (!(await page.isVisible(sel))) { await page.click('#settingsBtn'); await page.waitForSelector(sel, { state: 'visible' }) }
  return page.click(sel)
}

/**
 * À l'ouverture, Trame montre le tableau de bord. Les essais écrits avant lui reprennent la dernière note ouverte,
 * comme le fait le widget « Reprendre » (ou le réglage « À l'ouverture : ma dernière note »).
 */
export async function reprendreNote(page) {
  await page.evaluate(() => { const id = localStorage.getItem('trame-last'); if (id && window.trame?.store.get(id) && !window.trame.store.get(id).trashed) window.trame.open(id) })
}

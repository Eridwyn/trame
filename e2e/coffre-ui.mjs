// À utiliser dans les essais e2e : passe l'écran du coffre (création au premier lancement, sinon ouverture).
export const MDP = 'phrase de test e2e'
export async function ouvrirCoffre(page, { pin = null } = {}) {
  await page.waitForSelector('#lockScreen, #importBtn')
  if (await page.$('#importBtn')) return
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
  await page.waitForSelector('#importBtn', { timeout: 60000 })
  // coffre neuf : Trame propose où le ranger ; les essais répondent « Plus tard »
  const offre = neuf && await page.waitForSelector('.dlg:has-text("Où ranger ton coffre")', { timeout: 2500 }).catch(() => null)
  if (offre) { await page.click('.dlg:has-text("Où ranger ton coffre") .dlg-btns .btn'); await page.waitForTimeout(150) }
}

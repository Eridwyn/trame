// À utiliser dans les essais e2e : passe l'écran du coffre (création au premier lancement, sinon ouverture).
export const MDP = 'phrase de test e2e'
export async function ouvrirCoffre(page, { pin = null } = {}) {
  await page.waitForSelector('#lockScreen, #importBtn')
  if (await page.$('#importBtn')) return
  const h2 = await page.textContent('#lockScreen h2')
  if (h2.includes('Protège')) {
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
}

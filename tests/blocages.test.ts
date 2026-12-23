/** 0.3.13 : ce qui figeait, coupait ou perdait dans des cas rares (fichier .md piégé, Drive, fermeture de l'exe). */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mdToHtml, planImport, Resolver, shownIn } from '../src/clip/folder'
import { DriveStorage } from '../src/sync/gdrive'
import { FakeDrive } from './fake-drive'

afterEach(() => { vi.restoreAllMocks(); vi.doUnmock('@tauri-apps/api/window'); vi.doUnmock('@tauri-apps/api/event'); vi.doUnmock('@tauri-apps/api/core') })

describe('import d’un .md fait pour figer', () => {
  const N = 300_000
  for (const [name, bit] of [['![[ jamais fermés', '![['], ['![ jamais fermés', '!['], ['![]( jamais fermés', '![]('], ['[[ jamais fermés', '[['], ['liens .md jamais fermés', '[a]('], ['espaces dans une image', '![](a' + ' '.repeat(900)], ['accents graves', '`` ` ']] as const) {
    it(name, async () => {
      const f = new File([bit.repeat(N / bit.length)], 'x.md'), plan = planImport([{ file: f, rel: 'D/x.md' }])
      const md = await f.text(), e = plan.singles[0], r = new Resolver(plan), t = performance.now()
      shownIn(md, e, r)
      await mdToHtml(md, e, r)
      expect(performance.now() - t).toBeLessThan(5000)
    }, 60_000)
  }
  it('les images et liens normaux sont toujours reconnus', async () => {
    const md = new File(['![[a.png]] ![vue du *rack*](sub/a.png "titre") [[Autre|la note]] [ici](Autre.md#x)'], 'x.md')
    const plan = planImport([{ file: md, rel: 'D/x.md' }, { file: new File(['i'], 'a.png'), rel: 'D/a.png' }, { file: new File(['i'], 'a.png'), rel: 'D/sub/a.png' }, { file: new File(['t'], 'Autre.md'), rel: 'D/Autre.md' }])
    const r = await mdToHtml(await md.text(), plan.singles.find((e) => e.name === 'x.md')!, new Resolver(plan))
    expect(r.images.size).toBe(2)
    expect(r.html.match(/trame-note:/g)).toHaveLength(2)
  })
})

describe('Google Drive : fichier mis à la corbeille ailleurs pendant la synchro', () => {
  const start = async () => {
    const d = new FakeDrive(), st = new DriveStorage({ token: async () => d.token, invalidate() {} }, d.fetch, async () => {})
    await st.write('n/aa', new Uint8Array([1])); await st.list()
    return { d, st, f: [...d.files.values()].find((x) => x.name === 'n_aa')! }
  }
  it('la modification d’ici est écrite dans un nouveau fichier, visible par tous', async () => {
    const { d, st, f } = await start()
    f.trashed = true
    await st.write('n/aa', new Uint8Array([2, 2]))
    const alive = [...d.files.values()].filter((x) => x.name === 'n_aa' && !x.trashed)
    expect(alive.map((x) => [...x.data])).toEqual([[2, 2]])
    expect((await st.list()).map((x) => x.name)).toEqual(['n/aa'])
    await st.write('n/aa', new Uint8Array([3])) // et la suite va dans ce fichier-là
    expect([...d.files.values()].filter((x) => x.name === 'n_aa')).toHaveLength(2)
  })
  it('effacé pour de bon : recréé aussi', async () => {
    const { d, st, f } = await start()
    d.files.delete(f.id)
    await st.write('n/aa', new Uint8Array([2]))
    expect([...(await st.read('n/aa'))!]).toEqual([2])
  })
})

it('Trame.exe : un deuxième clic sur la croix ne coupe pas l’enregistrement en cours', async () => {
  let closeReq!: (e: { preventDefault(): void }) => Promise<void>
  vi.doMock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested: async (f: typeof closeReq) => { closeReq = f }, show: async () => {}, hide: async () => {} }) }))
  vi.doMock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
  vi.doMock('@tauri-apps/api/core', () => ({ invoke: async () => [] }))
  const { onClose } = await import('../src/platform/desktop')
  let saves = 0, finish!: () => void
  await onClose(() => { saves++; return new Promise<void>((r) => { finish = r }) })
  const press = () => { const e = { preventDefault: vi.fn() }; return { e, p: closeReq(e) } }
  const one = press()
  await vi.waitFor(() => expect(saves).toBe(1))
  const two = press(); await two.p
  expect(two.e.preventDefault).toHaveBeenCalled()
  finish(); await one.p
  expect([saves, one.e.preventDefault.mock.calls.length]).toEqual([1, 0]) // la première va jusqu'au bout et ferme
})

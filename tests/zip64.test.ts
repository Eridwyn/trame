/**
 * Audit 0.3.8 v4 (données M1) : sauvegarde .zip au-delà de 65 535 fichiers ou de 4 Go → ZIP64.
 */
import { describe, it, expect } from 'vitest'
import { writeZip, readZip, type ZipEntry } from '../src/store/zip'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const bytes = async (b: Blob) => (await b.arrayBuffer())
const files = (n: number): ZipEntry[] => Array.from({ length: n }, (_, i) => ({ name: `n/${i}`, data: new Uint8Array([i & 255, (i >> 8) & 255, 7]) }))

describe('ZIP64', () => {
  it('plus de 65 535 fichiers : tous relus (avant : coupé sans message)', async () => {
    const f = files(65_540)
    const back = readZip(await bytes(writeZip(f)))
    expect(back.length).toBe(65_540)
    expect(back[65_539].name).toBe('n/65539')
    expect([...back[65_539].data]).toEqual([...f[65_539].data])
  })
  it('petit zip : toujours au format classique', async () => {
    const buf = new Uint8Array(await bytes(writeZip(files(3))))
    const v = new DataView(buf.buffer)
    expect(v.getUint16(buf.length - 22 + 10, true)).toBe(3)
    expect(readZip(buf.buffer).length).toBe(3)
  })
  it('ZIP64 forcé (positions dans le champ ZIP64) : relu par Trame et par un outil standard', async () => {
    const f = files(5)
    const buf = await bytes(writeZip(f, new Date(), true))
    const back = readZip(buf)
    expect(back.map((e) => e.name)).toEqual(f.map((e) => e.name))
    let py = ''
    try { py = execFileSync('python3', ['--version']).toString() } catch { /* pas de python : on s'arrête là */ }
    if (!py) return
    const dir = mkdtempSync(join(tmpdir(), 'zip64-'))
    const p = join(dir, 't.zip')
    writeFileSync(p, new Uint8Array(buf))
    const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))', p]).toString().trim()
    expect(out).toBe('5')
  })
  it('zip abîmé : erreur claire, pas de plantage', async () => {
    const buf = new Uint8Array(await bytes(writeZip(files(5), new Date(), true)))
    const cut = buf.slice(0, buf.length - 40) // fin ZIP64 abîmée
    expect(() => readZip(cut.buffer)).toThrow()
  })
})

/** Ce que le moteur du dessin (legacy/dessin.html) prête à l'écran de l'outil, et les icônes de l'interface. */
import type { InkDoc, InkEl, Iface, Layer, LegacyProps } from '../net/types'
import type { Box, Layout, Mark } from '../net/look'

export interface BBox { x: number; y: number; X: number; Y: number }
export type Mode = 's' | 'c' | 'v'
export type Tool = 'select' | 'link' | 'zone' | 'text' | 'pen' | 'hl' | 'eraser' | 'line' | 'arrow' | 'rect' | 'ell' | 'rrect' | 'dia' | 'hand' | 'chk' | 'way' | 'cut' | 'mask'
export interface Settings {
  tool: string; mode?: Mode; color: string; hlColor: string; size: Record<string, number>; fill: boolean; fc?: string; dash: boolean; smooth: number
  pressure: boolean; palm: boolean; snap: boolean; penErase?: boolean; eraseMode: string; crop: boolean; bg: string; hd: number; rt: string; cb: string; grid: boolean; gsz?: number; chk?: boolean
  [k: string]: unknown
}
export interface MyIcon { id: string; name: string; src: string }
export interface MyGroup { id: string; name: string }

export interface Engine {
  readonly doc: InkDoc & { W: number; H: number; bg: string; img?: string | null; vc?: number; jmp?: number; la?: string; lh?: string[] }
  sel: InkEl[]; readonly S: Settings; readonly view: { z: number; ox: number; oy: number }; act: { k: string; id?: number } | null
  readonly NL: Layout | null; layer: Layer; mark: Mark; mode: Mode; readonly ver: number
  readonly isOpen: boolean; readonly canUndo: boolean; readonly canRedo: boolean; readonly icons: MyIcon[]; readonly library: MyGroup[]; readonly wantPlan: boolean; readonly styleClip: unknown
  readonly title: string; readonly size: [number, number]
  ov: HTMLElement; bar: HTMLElement; stage: HTMLElement
  STAMPS: Record<string, [string, string]>; STAMP_CATS: [string, string[]][]; CABLES: Record<string, { n: string; c: string }>; LAYERS: [string, string][]
  INK_COLORS: string[]; HL_COLORS2: string[]; COLOR_NAMES: Record<string, string>; PDEF: string[]; FONT: string
  kname(k?: string): string; meas(s: string, fs: number, fw: number): number; relay(): void
  isNet(e: InkEl): boolean; isConn(e: InkEl): boolean; isNode(e: InkEl): boolean; isZone(e: InkEl): boolean; vis(e: InkEl): boolean
  bbox(e: InkEl): BBox; moveEl(e: InkEl, dx: number, dy: number): void; inval(e: InkEl): void; nid(e: InkEl): string
  nodeAt(x: number, y: number, not?: InkEl): InkEl | null; hiNode(c: CanvasRenderingContext2D, n: InkEl): void; hitSel(x: number, y: number, locked?: boolean): InkEl | null
  connSamples(e: InkEl): [number, number][]
  toDoc(cx: number, cy: number): [number, number]; toScr(x: number, y: number): [number, number]; U1(): number
  customStamp(e: InkEl): boolean; placeLib(id: string, x: number, y: number): void
  saveS(): void; snap(): string; restore(s: string): void; pushU(before: string): void; commit(before: string): void; undo(): void; redo(): void
  render(viewOnly?: boolean): void; live(): void; fit(): void; zoomAt(x: number, y: number, f: number): void; centerOn(e: InkEl): void; growToFit(): void
  updBar(): void; setTool(t: string, to?: Mode): void; setColor(c: string): void; setOpt(k: string, v: unknown): void; setBg(v: string): void; touch(): void
  selAct(a: string): void; alignSel(m: string): void; selSimilar(): void; styleCopy(): void; stylePaste(): void; libAdd(): void; editEl(e: InkEl): void
  applyProps(e: InkEl, p: LegacyProps, pv: string[], ifs?: Iface[]): void; freeFor(e: InkEl, f: Iface): { ip: string; mask: string } | null
  noteOpts(id: string): string; openLinked(e: InkEl): void; showConfig(e: InkEl): void; findText(e: InkEl): string
  changeMine(k: 'inkIcons' | 'inkLib', f: (l: { id: string }[]) => { id: string }[]): Promise<boolean>; mineReady(k: string): boolean
  /** le dessin sans ce qui est flouté : tel qu'on le voit, ou une copie à part le temps de faire sortir quelque chose */
  face(): InkDoc; leaving<T>(f: () => T): T
  /** remplace par une barre ce que cette phrase dirait d'une donnée floutée ; `out` : même si elles sont montrées */
  covered(s: string, out?: boolean): string
  /** les données floutées sont montrées ; « Redemander avant de montrer » est allumé */
  shown: boolean; readonly ask: boolean
  exportSVG(): { svg: string; W: number; H: number }; iconSVG(e: InkEl): string
  actBar(a: string): void; toast(s: string): void
  uiConfirm(t: string, s: string, ok?: string): Promise<boolean>
  esc(s: unknown): string; fold(s: string): string; safeImg(u: string): string
}
export type { Box }

const TI: Record<string, string> = {
  select: 'M5 3l14 8-6 2-3 6z', link: 'M5 5h5v5H5zM14 14h5v5h-5zM7.500 10v6.500H14', zone: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M10 4h4M10 20h4M4 10v4M20 10v4', text: 'M5 6V4h14v2M12 4v16M9 20h6',
  tidy: 'M10 3h4v4h-4zM3 17h4v4H3zM10 17h4v4h-4zM17 17h4v4h-4zM12 7v10M5 17v-5h14v5', pen: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', hl: 'M4 20h16M7 15l8-11 5 4-8 10H8z', eraser: 'M9 20h11M5 14l8-9 6 6-8 9H9z',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h4', chk: 'M5 12l5 5L20 7', bad: 'M12 4v10M12 19v.1', rect: 'M4 6h16v12H4z', ell: 'M12 5c5 0 8.500 3 8.500 7s-3.500 7-8.500 7-8.500-3-8.500-7 3.500-7 8.500-7z',
  dia: 'M12 3l9 9-9 9-9-9z', line: 'M5 19L19 5', arrow: 'M5 19L19 5M10 5h9v9', way: 'M4 12h4l3-7 4 14 2-7h3', cut: 'M4 12h5M15 12h5M10 8l4 8M14 8l-4 8', close: 'M6 6l12 12M18 6L6 18', mask: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8v6H8zM8 15l6-6M11 15l5-5', eye: 'M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', eyeoff: 'M4 4l16 16M9.500 6a9 9 0 0 1 2.500-.5c6 0 9.500 6.500 9.500 6.500a16 16 0 0 1-3 3.700M6.500 7.700A16 16 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-1M10 10a3 3 0 0 0 4 4', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5', more: 'M5 12h.1M12 12h.1M19 12h.1',
}
export const svgi = (k: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${TI[k] || ''}"/></svg>`
export const press = (k: string, v: string | number, cur: unknown, t: string) => `<button type="button" data-${k}="${v}" aria-pressed="${String(v) === String(cur)}">${t}</button>`

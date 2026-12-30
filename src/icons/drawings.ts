/**
 * Les icônes brodées de Trame, sur une grille de 64.
 * Chaque icône est une suite de pièces cousues dans l'ordre :
 * - `f` : une surface (chemin fermé), `a` : le sens du point, en degrés (il change la teinte, comme sur une vraie broderie) ;
 * - `c` : un cordon (chemin), `w` : sa largeur ;
 * - `k` : sa couleur, si ce n'est pas celle de l'icône. `ink` et `gris` suivent le thème, `last` la dernière couleur choisie.
 */
export interface Piece { f?: string; a?: number; c?: string; w?: number; k?: string }
export interface Drawing { c: string; /** penchée, en degrés */ r?: number; p: Piece[] }

const disc = (r: number, x = 32, y = 32) => `M${x} ${y - r}a${r} ${r} 0 1 1-.01 0`
const box = (x: number, y: number, X: number, Y: number, r = 5) => `M${x + r} ${y}H${X - r}a${r} ${r} 0 0 1 ${r} ${r}V${Y - r}a${r} ${r} 0 0 1-${r} ${r}H${x + r}a${r} ${r} 0 0 1-${r}-${r}V${y + r}a${r} ${r} 0 0 1 ${r}-${r}z`
const line = (y: number, from: number, to: number, k = 'gris'): Piece => ({ c: `M${from} ${y}H${to}`, w: 5.4, k })
const check = 'M18 33L28 43L47 21', cream = '#fff6e6'
const BLUE = '#3fa2ff', VIOLET = '#a878ff', GREEN = '#2fc277', TEAL = '#22c9ab', YELLOW = '#ffc42e', AMBER = '#ffb52e', ORANGE = '#ff9340', RED = '#ff5674', PINK = '#ff80bf', SKY = '#6cc6ff', LILAC = '#a3a3fa'
/** Quatre lignes de texte ; la deuxième, colorée, montre le côté. */
const lines = (rows: [number, number][]): Drawing => ({ c: LILAC, p: rows.map(([a, b], i) => line(11 + i * 14, a, b, i === 1 ? '#8f7bff' : 'gris')) })

export const DRAWINGS = {
  // barre du haut
  folder: { c: YELLOW, p: [{ f: 'M7 33V14a5 5 0 0 1 5-5h13l7 8h20a5 5 0 0 1 5 5v11z', a: 3, k: '#e8932a' }, { f: 'M6 27H58V50a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z', a: 90 }] },
  pin: { c: RED, r: 33, p: [{ c: 'M32 41V62', w: 2.6, k: 'gris' }, { f: 'M24.5 9h15l2.5 21H22z', a: 4, k: '#e23d62' }, { f: 'M21 29h22c6 2 9 6 9.5 11.5H11.5C12 35 15 31 21 29z', a: 86 }, { f: 'M21 3.5h22a3 3 0 0 1 0 6H21a3 3 0 0 1 0-6z', a: 86 }] },
  find: { c: BLUE, p: [{ f: disc(17, 25.5, 25), a: 45, k: '#1d4377' }, { c: 'M40 39.5L58 58.5', w: 5.6, k: '#ff8a45' }, { c: disc(19, 25.5, 25), w: 4.6 }] },
  toc: { c: VIOLET, p: [{ f: 'M32 17C26 10 15 8 5 10V51c10-2 21 0 27 6z', a: -38 }, { f: 'M32 17C38 10 49 8 59 10V51c-10-2-21 0-27 6z', a: 38 }, { c: 'M32 16.5V57', w: 2, k: '#e5d8ff' }] },
  versions: { c: TEAL, p: [{ f: disc(23), a: 30, k: '#144f52' }, { c: disc(25), w: 4.6 }, { c: 'M32 17V33.5L42.5 40', w: 3, k: cream }] },
  share: { c: PINK, p: [{ f: 'M60 4L3 25L24 38z', a: 70 }, { f: 'M60 4L24 38L26 56L34 45z', a: 20, k: '#a63a78' }, { f: 'M60 4L32 42L45 58z', a: -12 }] },
  cloud: { c: SKY, p: [{ f: 'M18 53a13.5 13.5 0 0 1-2.5-26.8A17.5 17.5 0 0 1 49.5 25a14 14 0 0 1-2.5 28z', a: 88 }] },
  sync: { c: SKY, p: [{ c: 'M12 30a20.5 20.5 0 0 1 35-12', w: 5.4 }, { f: 'M55 9V28H37z', a: 40 }, { c: 'M52 34a20.5 20.5 0 0 1-35 12', w: 5.4, k: BLUE }, { f: 'M9 55V36H27z', a: 40, k: BLUE }] },
  lock: { c: ORANGE, p: [{ c: 'M19 30V18.5a13 13 0 0 1 26 0V30', w: 5.4, k: 'gris' }, { f: box(9, 28, 55, 59), a: 0 }, { c: 'M32 38V49', w: 5, k: '#5a2a12' }] },
  back: { c: BLUE, p: [{ c: 'M26 32H56', w: 6 }, { f: 'M29 13V51L7 32z', a: 90 }] },
  next: { c: BLUE, p: [{ c: 'M38 32H8', w: 6 }, { f: 'M35 13V51L57 32z', a: 90 }] },
  menu: { c: LILAC, p: [line(15, 9, 55, 'ink'), line(32, 9, 55, 'ink'), line(49, 9, 55, 'ink')] },
  more: { c: LILAC, p: [12, 32, 52].map((x) => ({ f: disc(5.4, x, 32), a: 45, k: 'ink' })) },
  edit: { c: YELLOW, p: [{ f: 'M12 40L24 52L6 58z', a: 0, k: '#f3c9a0' }, { f: 'M13 39L42 10L54 22L25 51z', a: 45 }, { f: 'M43 9l3-3a5 5 0 0 1 7 0l5 5a5 5 0 0 1 0 7l-3 3z', a: 45, k: RED }] },
  window: { c: SKY, p: [{ f: box(20, 6, 58, 40), a: 90 }, { f: box(6, 20, 46, 58), a: 0, k: BLUE }, { c: 'M13 30H39', w: 4.4, k: cream }] },
  done: { c: GREEN, p: [{ c: 'M9 34L25 50L56 15', w: 8 }] },
  inbox: { c: BLUE, p: [{ f: 'M6 36H20l4 8H40l4-8H58V52a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z', a: 90 }, { c: 'M32 5V24', w: 6, k: ORANGE }, { f: 'M19 21H45L32 37z', a: 0, k: ORANGE }] },
  files: { c: YELLOW, p: [{ f: 'M12 6H50V22H12z', a: 90, k: SKY }, { f: 'M8 15H54V30H8z', a: 0, k: '#e8932a' }, { f: 'M5 25H59V51a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z', a: 90 }, { c: 'M24 38H40', w: 5, k: '#8a5a10' }] },
  // barre d'écriture
  title: { c: VIOLET, p: [{ c: 'M16 8V56', w: 7, k: 'ink' }, { c: 'M48 8V56', w: 7, k: 'ink' }, { c: 'M16 32H48', w: 6 }] },
  paint: { c: PINK, p: [{ f: 'M32 7C47 7 59 17 59 30c0 9-7 13-14 13h-6c-4 0-6 3-5 6 1 4 0 8-5 8C16 57 5 46 5 32 5 17 17 7 32 7z', a: 20, k: '#e0b184' }, { f: disc(4.6, 18, 27), a: 0, k: RED }, { f: disc(4.6, 31, 18), a: 0, k: YELLOW }, { f: disc(4.6, 45, 25), a: 0, k: BLUE }, { f: disc(4.6, 18, 42), a: 0, k: GREEN }] },
  undo: { c: BLUE, p: [{ c: 'M20 23H40a15 15 0 0 1 0 31H22', w: 5.6 }, { f: 'M25 8V38L5 23z', a: 90 }] },
  redo: { c: BLUE, p: [{ c: 'M44 23H24a15 15 0 0 0 0 31H42', w: 5.6 }, { f: 'M39 8V38L59 23z', a: 90 }] },
  bold: { c: LILAC, p: [{ c: 'M20 12H35a10 10 0 0 1 0 20H20', w: 7, k: 'ink' }, { c: 'M20 32H37a10 10 0 0 1 0 20H20', w: 7, k: 'ink' }, { c: 'M18.5 8.5V55.5', w: 8, k: 'ink' }] },
  italic: { c: LILAC, p: [{ c: 'M39 11L26 53', w: 5.6, k: 'ink' }, { c: 'M28 11H50', w: 5, k: 'ink' }, { c: 'M15 53H37', w: 5, k: 'ink' }] },
  under: { c: LILAC, p: [{ c: 'M17 6V26a15 15 0 0 0 30 0V6', w: 6, k: 'ink' }, { c: 'M12 56H52', w: 5, k: '#8f7bff' }] },
  strike: { c: LILAC, p: [{ c: 'M47 17c-3-6-8-8-15-8-8 0-14 4-14 10.5 0 8 7 10.5 14 13s14 5.5 14 13c0 7-6 10.5-14 10.5-7 0-13-3-16-9', w: 5.8, k: 'ink' }, { c: 'M7 32.5H57', w: 4.6, k: RED }] },
  code: { c: GREEN, p: [{ c: 'M20 17L6 32L20 47', w: 5.4, k: 'ink' }, { c: 'M44 17L58 32L44 47', w: 5.4, k: 'ink' }, { c: 'M38 10L26 54', w: 5 }] },
  sup: { c: BLUE, p: [{ c: 'M7 25L36 56', w: 5.8, k: 'ink' }, { c: 'M36 25L7 56', w: 5.8, k: 'ink' }, { c: 'M43 14a6.8 6.8 0 0 1 13.500 1c0 6-13.500 8-13.500 15.500H58', w: 4.6 }] },
  sub: { c: BLUE, p: [{ c: 'M7 8L36 39', w: 5.8, k: 'ink' }, { c: 'M36 8L7 39', w: 5.8, k: 'ink' }, { c: 'M43 39a6.8 6.8 0 0 1 13.500 1c0 6-13.500 8-13.500 15.500H58', w: 4.6 }] },
  fonts: { c: VIOLET, p: [{ c: 'M22 9L6 53', w: 5.4, k: 'ink' }, { c: 'M20 9L36 53', w: 5.4, k: 'ink' }, { c: 'M12 38H30', w: 4.6, k: 'ink' }, { c: 'M56 38a7.8 7.8 0 1 0 0 9', w: 4.8 }, { c: 'M57.5 31V55', w: 4.8 }] },
  fg: { c: RED, p: [{ c: 'M33 7L14 45', w: 5.6, k: 'ink' }, { c: 'M31 7L50 45', w: 5.6, k: 'ink' }, { c: 'M21 32H43', w: 4.6, k: 'ink' }, { c: 'M8 57H56', w: 7, k: 'last' }] },
  comment: { c: PINK, p: [{ f: 'M13 8H51a7 7 0 0 1 7 7V36a7 7 0 0 1-7 7H33L18 57V43H13a7 7 0 0 1-7-7V15a7 7 0 0 1 7-7z', a: 90 }, { c: 'M17 20H47', w: 4, k: cream }, { c: 'M17 31H37', w: 4, k: cream }] },
  // un œil barré : ce qui ne se montre pas
  blur: { c: TEAL, p: [{ f: 'M4 32C12 18 21 12 32 12s20 6 28 20C52 46 43 52 32 52S12 46 4 32z', a: 88 }, { f: disc(11), a: 30, k: '#144f52' }, { c: 'M11 55L53 9', w: 5.4, k: cream }] },
  hl: { c: YELLOW, p: [{ c: 'M7 58.5H57', w: 5.4, k: 'last' }, { f: 'M24 33L36 43L29 50H14z', a: -45, k: '#e8932a' }, { f: 'M25 32L44 7a4 4 0 0 1 5.5-.5L57 12.5a4 4 0 0 1 .5 5.5L37 42z', a: 38 }] },
  clear: { c: PINK, p: [{ c: 'M12 57H56', w: 4.6, k: 'gris' }, { f: 'M23 25L38 10a5 5 0 0 1 7 0L55 20a5 5 0 0 1 0 7L40 42z', a: 45 }, { f: 'M22 26L39 43L31 51H18L8 41a4 4 0 0 1 0-1z', a: -45, k: 'gris' }] },
  left: lines([[7, 57], [7, 41], [7, 57], [7, 34]]),
  center: lines([[7, 57], [16, 48], [7, 57], [20, 44]]),
  right: lines([[7, 57], [23, 57], [7, 57], [30, 57]]),
  justify: lines([[7, 57], [7, 57], [7, 57], [7, 57]]),
  ul: { c: AMBER, p: [...[14, 32, 50].map((y) => ({ f: disc(5.6, 11, y), a: 0 })), line(14, 26, 59), line(32, 26, 59), line(50, 26, 59)] },
  ol: { c: AMBER, p: [{ c: 'M8 11L14 6V25', w: 4.6 }, { c: 'M7 42a6 6 0 0 1 12 1c0 5-12 7-12 14.5H21', w: 4.4 }, line(14, 28, 59), line(51, 28, 59)] },
  task: { c: BLUE, p: [{ f: box(7, 7, 57, 57, 8), a: 45 }, { c: check, w: 6, k: cream }] },
  outdent: { c: BLUE, p: [line(11, 7, 57), line(25, 32, 57), line(39, 32, 57), line(53, 7, 57), { f: 'M23 19V45L6 32z', a: 90 }] },
  indent: { c: BLUE, p: [line(11, 7, 57), line(25, 32, 57), line(39, 32, 57), line(53, 7, 57), { f: 'M7 19V45L24 32z', a: 90 }] },
  quote: { c: VIOLET, p: [0, 31].map((x, i) => ({ f: `M${27 + x} 11C${13 + x} 15 ${5 + x} 26 ${5 + x} 40a11 11 0 1 0 11-11c1-5 5-9 12-11z`, a: i ? 35 : -30 })) },
  info: { c: YELLOW, p: [{ c: 'M25 60H39', w: 4.4, k: 'gris' }, { c: 'M23.5 53.5H40.5', w: 4.4, k: 'gris' }, { f: 'M24 50V46C16 42 11 35 11 26a21 21 0 0 1 42 0c0 9-5 16-13 20V50z', a: 82 }, { c: 'M25 27L32 34L39 27', w: 3.4, k: '#d9771c' }] },
  warn: { c: ORANGE, p: [{ f: 'M28 8.5a4.6 4.6 0 0 1 8 0L60 51a4.6 4.6 0 0 1-4 7H8a4.6 4.6 0 0 1-4-7z', a: 90 }, { c: 'M32 22V39.5', w: 5.4, k: '#4a2010' }, { f: disc(3.6, 32, 48.5), a: 0, k: '#4a2010' }] },
  ok: { c: GREEN, p: [{ f: disc(26), a: 45 }, { c: check, w: 6, k: cream }] },
  fold: { c: VIOLET, p: [{ f: 'M8 7L27 18.5L8 30z', a: 90 }, line(18.5, 35, 58, 'ink'), line(38, 24, 58), line(53, 24, 48)] },
  hr: { c: RED, p: [line(12, 13, 51), { c: 'M5 32H59', w: 5 }, line(52, 13, 51)] },
  table: { c: BLUE, p: [{ f: 'M6 23H58V51a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z', a: 0, k: '#2a62a8' }, { f: 'M11 8H53a5 5 0 0 1 5 5V24H6V13a5 5 0 0 1 5-5z', a: 90 }, { c: 'M7 40H57', w: 3, k: '#cfe5ff' }, { c: 'M24 25V55', w: 3, k: '#cfe5ff' }, { c: 'M41 25V55', w: 3, k: '#cfe5ff' }] },
  image: { c: TEAL, p: [{ f: box(6, 9, 58, 55), a: 0, k: '#1d6c86' }, { f: disc(5.6, 45, 21), a: 0, k: YELLOW }, { f: 'M6 47L22 28L36 42L44 34L58 47V50a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z', a: 62 }] },
  schema: { c: ORANGE, p: [{ c: 'M32 21V33', w: 3.4, k: 'gris' }, { c: 'M13 44V33H51V44', w: 3.4, k: 'gris' }, { f: box(20, 5, 44, 22, 3), a: 90 }, { f: box(3, 42, 23, 59, 3), a: 90, k: BLUE }, { f: box(41, 42, 61, 59, 3), a: 90, k: TEAL }] },
  video: { c: RED, p: [{ f: box(5, 11, 59, 53, 9), a: 90 }, { f: 'M25 21L45 32L25 43z', a: 0, k: cream }] },
  pdf: { c: RED, p: [{ f: 'M15 4H38L53 19V55a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5z', a: 0, k: '#8fa6d6' }, { f: 'M38 4L53 19H38z', a: 45, k: '#d5e0f8' }, { f: 'M4 30H60V49H4z', a: 90 }, { c: 'M13 39.500H51', w: 4, k: cream }] },
  attach: { c: SKY, p: [{ c: 'M45 20L25 41a6.500 6.500 0 0 0 9.500 9.500L55 29a13 13 0 0 0-18.500-18.500L14 34a18.500 18.500 0 0 0 19 25', w: 5 }] },
  link: { c: SKY, p: [{ c: 'M37 27a13 13 0 0 0-19-1l-9 9a13 13 0 0 0 18 18l5-5', w: 5.8, k: '#3f8fe0' }, { c: 'M27 37a13 13 0 0 0 19 1l9-9a13 13 0 0 0-18-18l-5 5', w: 5.8 }] },
  note: { c: YELLOW, p: [{ f: box(6, 5, 47, 59), a: 90 }, { c: 'M15 18H38', w: 4, k: '#b06a12' }, { c: 'M15 30H31', w: 4, k: '#b06a12' }, { c: 'M27 46H46', w: 5.4, k: BLUE }, { f: 'M43 35V57L61 46z', a: 90, k: BLUE }] },
  tools: { c: RED, p: [{ c: 'M23 20V13a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v7', w: 4.6, k: 'gris' }, { f: 'M5 34H59V51a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z', a: 90 }, { f: 'M10 18H54a5 5 0 0 1 5 5V35H5V23a5 5 0 0 1 5-5z', a: 0, k: '#c22c50' }, { f: box(27, 30, 37, 41, 2), a: 0, k: YELLOW }] },
  cmd: { c: GREEN, p: [{ f: box(5, 9, 59, 55, 6), a: 0, k: '#185c41' }, { c: 'M15 22L26 32L15 42', w: 4.8, k: '#4be39a' }, { c: 'M32 43H48', w: 4.6, k: cream }] },
  ai: { c: VIOLET, p: [{ f: 'M26 11C29 28 34 34 51 37C34 40 29 46 26 63C23 46 18 40 1 37C18 34 23 28 26 11z', a: 58 }, { f: 'M52 1C54 9 56 11 63.5 13C56 15 54 17 52 25C50 17 48 15 40.5 13C48 11 50 9 52 1z', a: 90, k: YELLOW }] },
  plus: { c: '#ff7a3d', p: [{ c: 'M9 32H55', w: 7 }, { c: 'M32 9V55', w: 7 }] },
} satisfies Record<string, Drawing>
export type IconName = keyof typeof DRAWINGS
export const drawing = (n: string): Drawing | undefined => (DRAWINGS as Record<string, Drawing>)[n]

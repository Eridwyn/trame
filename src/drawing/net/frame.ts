/**
 * Chargé dans la page du dessin (legacy/dessin.html) : met le modèle réseau à disposition
 * du code du dessin (window.TrameNet), puis prévient Trame que le dessin est prêt.
 */
import { migrateDoc, ifaceForLabel, newIfaceId, lossCheck } from './migrate'
import { checkDoc, endIface, zonesOf } from './check'
import { stampLabel, endLabel } from './label'
import { genConfig, defaultTarget, TARGETS } from './config'
import { planRows, PLAN_COLS, PLAN_EQ } from './plan'
import { ipNum, ipStr, maskBits } from './ip'

const api = { migrateDoc, ifaceForLabel, newIfaceId, lossCheck, checkDoc, endIface, zonesOf, stampLabel, endLabel, genConfig, defaultTarget, TARGETS, planRows, PLAN_COLS, PLAN_EQ, ipNum, ipStr, maskBits }
declare global { interface Window { TrameNet: typeof api } }
window.TrameNet = api
parent.postMessage({ trame: 'inkReady' }, location.origin)

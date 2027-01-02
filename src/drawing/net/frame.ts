/**
 * Chargé dans la page du dessin (legacy/dessin.html) : met le modèle réseau à disposition
 * du code du dessin (window.TrameNet), installe l'écran de l'outil (window.Atelier),
 * puis prévient Trame que le dessin est prêt.
 */
import { migrateDoc, ifaceForLabel, newIfaceId, lossCheck } from './migrate'
import { checkDoc, endIface, zonesOf } from './check'
import { stampLabel, endLabel } from './label'
import { genConfig, defaultTarget, TARGETS } from './config'
import { planRows, planSecrets, PLAN_COLS, PLAN_EQ } from './plan'
import { ipNum, ipStr, maskBits } from './ip'
import { isBlankNet, isNewLook, layout, pieces, settleZones, svgOf, ICON } from './look'
import { adopt, restyle } from './style'
import { applyPlaces, tidy } from './tidy'
import { fichesOf } from './fiche'
import { muteHidden, reduce } from './figure'
import { glass, glassSVG, glassDraw, barLine } from './frost'
import { hasBlur, isMask, isBlurred, masked, coverer, secretsOf, blurEl, soak, MASK_FILL } from './blur'
import { rewrite } from './rewrite'
import { Atelier } from '../atelier/atelier'

const api = { rewrite, glass, glassSVG, glassDraw, barLine, planSecrets, hasBlur, isMask, isBlurred, masked, coverer, secretsOf, blurEl, soak, MASK_FILL, migrateDoc, ifaceForLabel, newIfaceId, lossCheck, checkDoc, endIface, zonesOf, stampLabel, endLabel, genConfig, defaultTarget, TARGETS, planRows, PLAN_COLS, PLAN_EQ, ipNum, ipStr, maskBits, isBlankNet, isNewLook, layout, pieces, settleZones, svgOf, ICON, adopt, restyle, tidy, applyPlaces, fichesOf, reduce, muteHidden }
declare global { interface Window { TrameNet: typeof api } }
window.TrameNet = api
if (window.InkEngine) window.Atelier = new Atelier(window.InkEngine)
parent.postMessage({ trame: 'inkReady' }, location.origin)

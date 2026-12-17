/**
 * Couleurs des blocs de code : lowlight (highlight.js) et ses langages. Chargé À LA DEMANDE (première note qui
 * contient un bloc de code, page partagée) : il n'alourdit pas le démarrage de Trame. Voir code.ts.
 */
import { createLowlight } from 'lowlight'
import type { LanguageFn, HLJSApi, Mode } from 'highlight.js'
import bash from 'highlight.js/lib/languages/bash'
import powershell from 'highlight.js/lib/languages/powershell'
import dos from 'highlight.js/lib/languages/dos'
import python from 'highlight.js/lib/languages/python'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import json from 'highlight.js/lib/languages/json'
import yaml from 'highlight.js/lib/languages/yaml'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import sql from 'highlight.js/lib/languages/sql'
import ini from 'highlight.js/lib/languages/ini'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import nginx from 'highlight.js/lib/languages/nginx'
import apache from 'highlight.js/lib/languages/apache'
import php from 'highlight.js/lib/languages/php'
import plaintext from 'highlight.js/lib/languages/plaintext'

/** Cisco IOS / IOS-XE (et assez proche pour les commutateurs HP/Aruba) : invites, interfaces, adresses, « ! » de commentaire. */
export const ciscoIos: LanguageFn = (hljs: HLJSApi) => ({
  name: 'Cisco IOS',
  case_insensitive: true,
  keywords: {
    $pattern: '[a-z][a-z0-9-]*',
    keyword: 'interface router vlan hostname enable configure terminal no shutdown ip ipv6 address switchport mode access trunk allowed native encapsulation dot1q ' +
      'service password-encryption line vty console aux login local transport input output ssh telnet exit end write memory copy running-config startup-config ' +
      'show run banner motd username privilege secret password crypto key generate rsa domain-name domain-lookup access-list access-group permit deny ' +
      'standard extended nat inside outside overload pool ospf eigrp rip bgp network area default-gateway route description spanning-tree portfast bpduguard ' +
      'channel-group speed duplex dhcp excluded-address dns-server default-router lease version auto-summary passive-interface helper-address ' +
      'port-security maximum violation sticky mac-address vtp domain standby priority preempt track name do debug undebug reload erase clock ntp server logging snmp-server community',
    literal: 'any host eq gt lt established',
  },
  contains: [
    hljs.COMMENT(/!/, /$/),
    { className: 'meta', begin: /^[A-Za-z][\w.-]*(\([\w-]+\))?[#>]/ },
    { className: 'title', begin: /\b(?:fa|gi|te|twe|hu|fastethernet|gigabitethernet|tengigabitethernet|ethernet|eth|serial|se|vlan|loopback|lo|port-channel|po|tunnel)\s?\d+(?:\/\d+)*(?:\.\d+)?\b/i, relevance: 3 },
    { className: 'number', begin: /\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/, relevance: 0 },
    { className: 'number', begin: /\b(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}\b/i },
    { className: 'number', begin: /\b\d+\b/, relevance: 0 },
    hljs.QUOTE_STRING_MODE,
  ] as Mode[],
})


/** Grammaire de chaque langage du menu (même ordre et mêmes ids que LANGS dans code.ts). */
const GRAMMARS: Record<string, LanguageFn> = {
  powershell, cisco: ciscoIos, bash, dos, python, sql, yaml, json, xml, css, javascript, typescript, php, ini, nginx, apache, dockerfile, plaintext,
}

export const lowlight = createLowlight(GRAMMARS)

/** Langages essayés en auto (les autres se trompent trop souvent sur une sortie de commande). */
const AUTO_SUBSET = ['powershell', 'cisco', 'bash', 'dos', 'python', 'sql', 'json', 'yaml', 'xml', 'javascript']

type Span = [from: number, to: number, cls: string]
interface Tree { type: string; value?: string; properties?: { className?: string[] }; children?: Tree[] }

function spansOf(nodes: Tree[], out: Span[] = [], pos = { at: 0 }, cls: string[] = []): Span[] {
  for (const n of nodes) {
    const c = n.properties?.className ? [...cls, ...n.properties.className] : cls
    if (n.type === 'text') {
      const len = n.value?.length ?? 0
      if (c.length && len) out.push([pos.at, pos.at + len, c.join(' ')])
      pos.at += len
    } else if (n.children) spansOf(n.children, out, pos, c)
  }
  return out
}

/** Couleurs d'un texte (`id` : langage du menu, null = deviné). Les bornes de taille sont vérifiées par code.ts. */
export function highlight(text: string, id: string | null, auto: boolean): { spans: Span[]; lang: string | null } {
  if (id) return { spans: spansOf(lowlight.highlight(id, text).children as Tree[]), lang: id }
  if (!auto) return { spans: [], lang: null }
  const r = lowlight.highlightAuto(text, { subset: AUTO_SUBSET })
  const lang = (r.data?.language as string | undefined) ?? null
  // devinette peu sûre (quelques mots) : pas de couleurs au hasard sur une sortie de commande
  if (!lang || (r.data?.relevance ?? 0) < 5) return { spans: [], lang: null }
  return { spans: spansOf(r.children as Tree[]), lang }
}

import { describe, it, expect } from 'vitest'
import { hasVariables } from '../src/editor/code'
import { blockVars, fillBlock } from '../src/modules/ui'

describe('« ▶ Générer » sur un bloc de commande (0.3.10)', () => {
  it('repère les {variables}, pas le ${HOME} du shell ni les {{ }}', () => {
    expect(hasVariables('interface {interface=Gi0/1}\n switchport access vlan {vlan}')).toBe(true)
    expect(hasVariables('echo ${HOME}')).toBe(false)
    expect(hasVariables('printf "{{literal}}"')).toBe(false)
    expect(hasVariables('if (a) { b }')).toBe(false)
    expect(hasVariables('{ip}')).toBe(true)
  })
  it('remplit, garde ${HOME}, une variable vide reste visible', () => {
    const code = 'ping {ip} -c {n=4} && echo ${HOME} {proto=tcp|udp}'
    expect(blockVars(code).map((v) => v.name)).toEqual(['ip', 'n', 'proto'])
    expect(fillBlock(code, { ip: '10.0.0.1', n: '4', proto: 'udp' })).toBe('ping 10.0.0.1 -c 4 && echo ${HOME} udp')
    expect(fillBlock(code, { n: '4', proto: 'tcp' })).toBe('ping <ip> -c 4 && echo ${HOME} tcp')
  })
})

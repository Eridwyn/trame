import { describe, it, expect } from 'vitest'
import { hasVariables } from '../src/editor/code'
import { blockVars, fillBlock } from '../src/modules/ui'

describe('« ▶ Générer » sur un bloc de commande (0.3.10)', () => {
  it('repère les {variables}, pas le ${HOME} du shell ni les {{ }}', () => {
    expect(hasVariables('interface {interface=Gi0/1}\n switchport access vlan {vlan}')).toBe(true)
    expect(hasVariables('echo ${HOME}')).toBe(false)
    expect(hasVariables('printf "{{literal}}"')).toBe(false)
    expect(hasVariables('RewriteCond %{REQUEST_FILENAME} !-f')).toBe(false)
    expect(hasVariables('Write-Host @{a=1}')).toBe(false)
    expect(hasVariables('puts "#{name}"')).toBe(false)
    expect(hasVariables('hosts: "{{ inventory_hostname }}"')).toBe(false)
    expect(hasVariables('ServerName {adresse ip serveur}')).toBe(true)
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

describe('« ▶ Générer » : syntaxes à accolades des autres outils gardées telles quelles', () => {
  it('conf Apache de GLPI : seule {adresse ip serveur} est une variable', () => {
    const code = '<VirtualHost *:80>\n ServerName {adresse ip serveur}\n RewriteCond %{HTTP:Authorization} ^(.+)$\n RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]\n RewriteCond %{REQUEST_FILENAME} !-f\n</VirtualHost>'
    expect(blockVars(code).map((v) => v.name)).toEqual(['adresse ip serveur'])
    expect(fillBlock(code, { 'adresse ip serveur': '192.168.1.10' })).toBe(code.replace('{adresse ip serveur}', '192.168.1.10'))
  })
  it('Ansible / Jinja : {{ }} intact, {var} Trame remplie à côté', () => {
    const code = '- hosts: {groupe}\n  vars:\n    ip: "{{ ansible_host }}"\n    {% if x %}ok{% endif %}'
    expect(blockVars(code).map((v) => v.name)).toEqual(['groupe'])
    expect(fillBlock(code, { groupe: 'web' })).toBe(code.replace('{groupe}', 'web'))
  })
  it('PowerShell, Ruby, shell : intacts', () => {
    const code = '$h = @{nom="{nom}"}; echo "#{x} ${HOME}"'
    expect(blockVars(code).map((v) => v.name)).toEqual(['nom'])
    expect(fillBlock(code, { nom: 'SRV1' })).toBe('$h = @{nom="SRV1"}; echo "#{x} ${HOME}"')
  })
})

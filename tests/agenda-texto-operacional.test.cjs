const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const central = join(__dirname, '../production/central-operacional-v2-ux-r1-2-homologada-20261005');
const script = 'agenda-copy-stable-20261008.js';
const source = readFileSync(join(central, script), 'utf8');
const full = 'Visita / Orçamento\nFluxo 123-26\nEndereço e contato de teste';
const link = 'a'.repeat(64);

test('Central carrega o script de texto operacional', () => {
  const html = readFileSync(join(central, 'index.html'), 'utf8');
  assert.ok(html.includes('src="./' + script + '?'));
});

for (const scenario of ['reunião', 'visita', 'contingência']) {
  test(scenario + ' pelo acesso da agenda', async () => {
    const item = {id: 'evento', title: 'Reunião de equipe', type: 'Reunião',
      description: 'Revisar visitas', team: ['Equipe A'], location: 'Sala de teste',
      starts_at: '2026-11-30T22:00:00Z', ends_at: '2026-11-30T23:00:00Z'};
    if (scenario !== 'reunião') Object.assign(item, {case: '123-26', type: 'Visita'});
    const detail = {}, status = {}, expand = {};
    const row = {dataset: {crAgendaId: item.id}, classList: {toggle() {}},
      querySelector: selector => ({
        '.cr-agenda-detail': detail, '[data-cr-agenda-expand]': expand,
        '[data-cr-agenda-copy-status]': status
      })[selector]};
    let click, copied, calls = 0;
    const window = {isSecureContext: true,
      CR_NATIVE_CLEAN: {state: {agenda: {authenticated: true, items: [item]}}}};
    const document = {
      querySelector: () => null,
      querySelectorAll: selector => selector === '.cr-agenda-row' ? [row] : [],
      getElementById: () => true,
      addEventListener: (name, listener) => { if (name === 'click') click = listener; }
    };
    vm.runInNewContext(source, {document, window, AbortController, setTimeout: () => 0,
      clearTimeout() {}, setInterval() {}, sessionStorage: {getItem: () => null},
      localStorage: {getItem: key => key === 'crAgendaLinkAccess' ? link : null},
      navigator: {clipboard: {writeText: async text => { copied = text; }}},
      fetch: async (_, options) => {
        calls++;
        assert.equal(options.headers['x-cr-agenda-link'], link);
        assert.equal(options.headers['x-cr-session'], undefined);
        assert.equal(JSON.parse(options.body).event.id, item.id);
        if (scenario === 'contingência' && calls === 1) throw Error('offline');
        return {ok: true, status: 200, json: async () => ({ok: true, text: full})};
      }
    });
    async function press(action) {
      const attr = 'data-cr-agenda-' + action;
      click({target: {closest: s => s === '[' + attr + ']' ? {getAttribute: () => item.id} : null},
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}});
      await new Promise(resolve => setImmediate(resolve));
    }
    await press('expand');
    assert.equal(calls, scenario === 'reunião' ? 0 : 1);
    assert.match(detail.innerHTML, /data-cr-agenda-copy=/);
    await press('copy');
    assert.equal(status.textContent, '✓ Copiado');
    assert.ok(detail.innerHTML.includes('<pre class="cr-agenda-textbox">' + copied + '</pre>'));
    if (scenario === 'visita') assert.equal(copied, full);
    else for (const field of [item.title, item.description, item.location, 'Equipe A', '19:00', '20:00'])
      assert.ok(copied.includes(field), field);
    if (scenario === 'contingência') {
      assert.match(copied, /123-26/);
      assert.match(copied, /Complemento GestãoClick indisponível/);
      await press('refresh');
      await press('copy');
      assert.equal(calls, 2);
      assert.equal(copied, full);
    }
  });
}

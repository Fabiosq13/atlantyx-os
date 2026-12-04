// v3.706 — análise da empresa parte do site lido; a pesquisa na web só entra como reserva (rede simulada, dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';

const HTML = '<html><head><title>Loja Exemplo</title><meta name="description" content="Bebidas em casa"></head><body><h1>Assine e economize</h1><p>Entrega em 24 horas e clube de fidelidade para clientes.</p></body></html>';
const resp = (obj, ok = true) => ({ ok, status: ok ? 200 : 400, headers: { get: () => 'text/html' }, json: async () => obj, text: async () => HTML });
const analise = { empresa: 'Loja Exemplo', setor: 'varejo', dores: ['x'], oportunidades: [{ dor: 'a', solucao: 'Painel da loja online', como_ajuda: 'b' }] };

test('com o site lido, a 1ª rodada vai sem pesquisa na web e leva o texto do site', async () => {
  const chamadas = []; const orig = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { const u = String(url); if (u.includes('api.anthropic.com')) { const b = JSON.parse(opt.body); chamadas.push(b); return resp({ content: [{ type: 'text', text: JSON.stringify(analise) }] }); } return resp({}); };
  try { const { analisar } = await import('../lib/analise-empresa.js'); const analisarEmpresa = c => analisar(c, { key: 'chave-de-teste', system: 'sistema', alvo: c.empresa, dominio: c.site }); const c = { empresa: 'Loja Exemplo', site: 'loja.exemplo.com.br', prazo_ms: 20000 };
    const a = await analisarEmpresa(c);
    assert.equal(a.oportunidades.length, 1); assert.equal(chamadas.length, 1); assert.equal(chamadas[0].tools, undefined);
    assert.match(chamadas[0].messages[0].content, /CONTEÚDO LIDO DO SITE/); assert.match(chamadas[0].messages[0].content, /Assine e economize/); assert.equal(c.fonte, 'site'); assert.equal(c.site_lido, true);
  } finally { globalThis.fetch = orig; }
});
test('se a rodada só com o site falhar, tenta com pesquisa na web; se as duas falharem, registra o motivo', async () => {
  const orig = globalThis.fetch; let n = 0;
  globalThis.fetch = async (url, opt) => { const u = String(url); if (u.includes('api.anthropic.com')) { n++; const b = JSON.parse(opt.body); return b.tools ? resp({ content: [{ type: 'text', text: JSON.stringify(analise) }] }) : resp({ content: [{ type: 'text', text: 'sem json' }] }); } return resp({}); };
  try { const { analisar } = await import('../lib/analise-empresa.js'); const analisarEmpresa = c => analisar(c, { key: 'chave-de-teste', system: 'sistema', alvo: c.empresa, dominio: c.site }); const c = { empresa: 'Loja Exemplo', site: 'loja.exemplo.com.br', prazo_ms: 20000 };
    const a = await analisarEmpresa(c); assert.equal(n, 2); assert.equal(a.empresa, 'Loja Exemplo'); assert.equal(c.fonte, 'site + web');
    globalThis.fetch = async (url) => String(url).includes('api.anthropic.com') ? resp({ error: { message: 'recusado' } }, false) : resp({});
    const c2 = { empresa: 'Loja Exemplo', site: 'loja.exemplo.com.br', prazo_ms: 20000 }; assert.equal(await analisarEmpresa(c2), null); assert.match(c2.falha, /só com o site.*recusado.*com pesquisa na web/);
  } finally { globalThis.fetch = orig; }
});

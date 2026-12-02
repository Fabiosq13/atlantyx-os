// v3.692 — servidor MCP do Atlantyx OS: só consulta, chave própria, áreas
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { FERRAMENTAS, AREAS, acharChave, chaveDaRequisicao, compactar, paraTexto, _rpc } from '../api/mcp.js';

const h = t => crypto.createHash('sha256').update(t).digest('hex');
const TXT = 'atx_' + 'a'.repeat(43), CH = { id: 'c1', nome: 'Teste', areas: ['vendas'], hash: h(TXT) };

test('toda ferramenta é de leitura: ação fixa, de uma lista fechada, sem verbo de escrita', () => {
  const LEITURA = ['funil_vendas', 'dashboard_financeiro', 'fluxo_futuro', 'receitas_agenda', 'kpis_saude', 'busca_global', 'projeto_list', 'marcos_kanban', 'painel_mestre'];
  for (const f of FERRAMENTAS) { assert.ok(LEITURA.includes(f.acao), f.nome + ' → ' + f.acao); assert.ok(AREAS[f.area], f.nome); assert.ok(!/salvar|save|criar|excluir|delete|enviar|mover|importar|aplicar|ajustar|lancar|upload/i.test(f.acao), f.acao); }
});
test('chave: só o texto certo, não revogada; aceita x-api-key e Bearer', () => {
  assert.equal(acharChave([CH], TXT).id, 'c1');
  assert.equal(acharChave([CH], TXT + 'x'), null); assert.equal(acharChave([CH], ''), null); assert.equal(acharChave([CH], 'curta'), null);
  assert.equal(acharChave([{ ...CH, revogada: true }], TXT), null);
  assert.equal(chaveDaRequisicao({ headers: { 'x-api-key': TXT } }), TXT);
  assert.equal(chaveDaRequisicao({ headers: { authorization: 'Bearer ' + TXT } }), TXT);
  assert.equal(chaveDaRequisicao({ headers: {} }), '');
});
test('initialize e lista de ferramentas respeitam as áreas da chave', async () => {
  const ini = await _rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, CH);
  assert.equal(ini.result.protocolVersion, '2025-06-18'); assert.ok(ini.result.capabilities.tools);
  const L = (await _rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, CH)).result.tools;
  assert.deepEqual(L.map(t => t.name), ['funil_vendas']); assert.equal(L[0].annotations.readOnlyHint, true);
  const fora = await _rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'painel_financeiro', arguments: {} } }, CH);
  assert.equal(fora.error.code, -32602);
  assert.equal(await _rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, CH), null);
  assert.equal((await _rpc({ jsonrpc: '2.0', id: 4, method: 'qualquer/coisa' }, CH)).error.code, -32601);
});
test('resposta compacta: corta listas longas, some com campos de segredo e respeita o teto', () => {
  const c = compactar({ lista: Array.from({ length: 100 }, (_, i) => i), token: 'x', _interno: 1, ok: 'sim' });
  assert.equal(c.lista.length, 81); assert.equal(c.token, undefined); assert.equal(c._interno, undefined); assert.equal(c.ok, 'sim');
  assert.ok(paraTexto({ success: true, t: 'y'.repeat(1000), l: Array.from({ length: 80 }, () => 'z'.repeat(1400)) }).length <= 60200);
});

import test from 'node:test'; import assert from 'node:assert/strict';
import { analisarInvasao, ETAPAS } from '../lib/governanca-invasao.js';
// quarta-feira 16/12/2026 15:00 em São Paulo (18:00 UTC) — dia útil, horário comercial
const BASE = Date.parse('2026-12-16T18:00:00Z'), em = (min) => new Date(BASE + min * 60000).toISOString(), AGORA = BASE + 86400000;
const US = [{ login: 'ana', ativo: true }, { login: 'bruno', ativo: true }, { login: 'caio', ativo: false }];
const et = (R, id) => R.etapas.find(e => e.id === id);

test('sem eventos: nível normal e as cinco etapas em ordem', () => {
  const R = analisarInvasao({ trilha: [], usuarios: US, agora: AGORA });
  assert.equal(R.nivel, 'normal'); assert.deepEqual(R.etapas.map(e => e.id), ETAPAS.map(e => e[0])); assert.ok(R.etapas.every(e => e.estado === 'ok' && !e.achados.length));
});
test('entrou depois de 3 senhas erradas em 30 min: conta comprometida, invasão provável', () => {
  const T = [0, 2, 4].map(m => ({ em: em(m), u: 'ana', o: 'auth:login', t: 'login_falhou' })).concat([{ em: em(6), u: 'ana', o: 'auth:login', t: 'login' }]);
  const R = analisarInvasao({ trilha: T, usuarios: US, agora: AGORA }); assert.equal(R.nivel, 'invasao_provavel'); assert.equal(et(R, 'conta').estado, 'critico');
  assert.match(et(R, 'conta').achados[0].texto, /"ana" entrou depois de 3/); assert.ok(et(R, 'conta').achados[0].fazer); assert.equal(et(R, 'conta').achados[0].quando, '16/12 15:06');
});
test('senhas erradas antigas (mais de 30 min) ou poucas não acusam', () => {
  const T = [-90, -80, -70].map(m => ({ em: em(m), u: 'ana', t: 'login_falhou' })).concat([{ em: em(0), u: 'ana', t: 'login' }, { em: em(10), u: 'bruno', t: 'login_falhou' }, { em: em(11), u: 'bruno', t: 'login' }]);
  assert.equal(et(analisarInvasao({ trilha: T, usuarios: US, agora: AGORA }), 'conta').estado, 'ok');
});
test('quatro logins diferentes errando em 15 min: pulverização de senha; sem entrada é ataque em curso', () => {
  const T = ['ana', 'bruno', 'x1', 'x2'].map((u, i) => ({ em: em(i), u, t: 'login_falhou' }));
  const R = analisarInvasao({ trilha: T, usuarios: US, agora: AGORA }); assert.equal(et(R, 'entrada').estado, 'critico'); assert.equal(R.nivel, 'ataque_em_curso');
});
test('logins que não existem viram reconhecimento; conta desativada tentada vira aviso', () => {
  const T = ['adm', 'root', 'teste'].map((u, i) => ({ em: em(i * 60), u, t: 'login_falhou' })).concat([{ em: em(300), u: 'caio', t: 'login_falhou' }]);
  const R = analisarInvasao({ trilha: T, usuarios: US, agora: AGORA }); assert.equal(et(R, 'reconhecimento').estado, 'atencao'); assert.match(et(R, 'conta').achados[0].titulo, /desativada/);
});
test('mudança de acesso de madrugada é grave; em horário comercial é só informação', () => {
  const noite = analisarInvasao({ trilha: [{ em: em(12 * 60), u: 'bruno', o: 'auth:usuario_salvar', t: 'acesso' }], usuarios: US, agora: AGORA });   // 03:00 de quinta
  assert.equal(et(noite, 'privilegio').estado, 'critico'); assert.equal(noite.nivel, 'invasao_provavel');
  const sab = analisarInvasao({ trilha: [{ em: em(3 * 1440 - 240), u: 'bruno', o: 'auth:usuario_salvar', t: 'acesso' }], usuarios: US, agora: AGORA + 3 * 86400000 });   // sábado 11:00
  assert.equal(et(sab, 'privilegio').estado, 'atencao'); assert.equal(sab.nivel, 'atencao');
  const dia = analisarInvasao({ trilha: [{ em: em(0), u: 'bruno', o: 'auth:usuario_salvar', t: 'acesso' }], usuarios: US, agora: AGORA });
  assert.equal(et(dia, 'privilegio').estado, 'ok'); assert.equal(et(dia, 'privilegio').achados[0].nivel, 'info'); assert.equal(dia.nivel, 'normal');
});
test('cinco exclusões em 10 min pela mesma pessoa: exclusões em série; salvar não conta', () => {
  const ex = [0, 1, 2, 3, 4].map(m => ({ em: em(m), u: 'ana', o: 'vendas:lead_excluir', t: 'acao' })), R = analisarInvasao({ trilha: ex, usuarios: US, agora: AGORA });
  assert.equal(et(R, 'acao').estado, 'critico');
  const sv = [0, 1, 2, 3, 4, 5].map(m => ({ em: em(m), u: 'ana', o: 'vendas:lead_salvar', t: 'acao' })); assert.equal(et(analisarInvasao({ trilha: sv, usuarios: US, agora: AGORA }), 'acao').estado, 'ok');
});
test('volume 3x acima do dia típico da própria pessoa gera aviso', () => {
  const T = []; for (let d = 1; d <= 4; d++) for (let i = 0; i < 10; i++) T.push({ em: new Date(BASE - d * 86400000 + i * 60000).toISOString(), u: 'ana', o: 'todo:salvar', t: 'acao' });
  for (let i = 0; i < 45; i++) T.push({ em: em(i), u: 'ana', o: 'todo:salvar', t: 'acao' });
  assert.match(et(analisarInvasao({ trilha: T, usuarios: US, agora: AGORA }), 'acao').achados[0].titulo, /fora do padrão/);
});
test('reaproveita os achados da análise de ameaças e ignora eventos fora do período', () => {
  const am = { achados: [{ nivel: 'grave', tipo: 'Varredura das APIs', texto: '80 acessos negados', n: 80 }, { nivel: 'grave', tipo: 'Força bruta no login', texto: '12 senhas erradas', n: 12 }] };
  const R = analisarInvasao({ trilha: [{ em: new Date(AGORA - 30 * 86400000).toISOString(), u: 'ana', t: 'login' }], ameacas: am, usuarios: US, agora: AGORA });
  assert.equal(et(R, 'reconhecimento').estado, 'critico'); assert.equal(et(R, 'entrada').estado, 'critico'); assert.equal(R.eventos_lidos, 0); assert.equal(R.nivel, 'ataque_em_curso');
});

// Governança › Privacidade (documentos) — v3.785. Dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTOES, DOCS, ACOES, RISCOS, docMontar, htmlWord, csvMatriz, nomeArquivo, painel, cfgLimpa, cfgCheia, cfgFaltando, acaoLimpa, acoesComEstado, atrasada } from '../lib/governanca-privacidade.js';

const CFG = { empresa: 'Empresa Exemplo Ltda', fantasia: 'Exemplo', cnpj: '00.000.000/0001-00', dpo_nome: 'Maria Exemplo', dpo_email: 'dpo@exemplo.com', canal_email: 'privacidade@exemplo.com' };

test('as 22 perguntas do questionário estão cobertas por documento e ação existentes', () => {
  assert.equal(QUESTOES.length, 22);
  const ids = new Set(DOCS.map(d => d.id)), ac = new Set(ACOES.map(a => a.id));
  for (const q of QUESTOES) { assert.ok(q.docs.length, q.id + ' sem documento'); for (const d of q.docs) assert.ok(ids.has(d), q.id + ' → ' + d); for (const a of q.acoes) assert.ok(ac.has(a), q.id + ' → ' + a); }
  assert.deepEqual(QUESTOES.filter(q => q.resposta === 'pendente').map(q => q.id), ['q07', 'q11']);
  assert.equal(QUESTOES.filter(q => q.resposta === 'andamento').length, 4);
  for (const d of DOCS) if (!['plano', 'respostas'].includes(d.id)) assert.ok(QUESTOES.some(q => q.docs.includes(d.id)), d.id + ' não responde nenhuma pergunta');
});

test('todo documento monta, sai como minuta e marca o que falta preencher', () => {
  for (const d of DOCS) { const m = docMontar(d.id, { hoje: '2026-12-21' }); assert.ok(m.blocos.length >= 2, d.id); assert.match(m.situacao, /MINUTA/); assert.equal(m.aprovado, false);
    const html = htmlWord(m); assert.ok(html.includes('<h1>') && html.includes('MINUTA'), d.id); assert.ok(!html.includes('undefined'), d.id + ' com undefined'); }
  assert.ok(docMontar('dpo', {}).pendencias.some(x => /encarregado/.test(x)));
  assert.throws(() => docMontar('nao_existe'), /desconhecido/);
});

test('dados da empresa entram no documento e reduzem as pendências; aprovação muda a situação', () => {
  const vazio = docMontar('dpo', {}), cheio = docMontar('dpo', { cfg: CFG });
  assert.ok(cheio.pendencias.length < vazio.pendencias.length);
  assert.ok(JSON.stringify(cheio.blocos).includes('Maria Exemplo')); assert.equal(cheio.empresa, 'Exemplo');
  const ap = docMontar('psi', { cfg: CFG, estado: { docs: { psi: { aprovado_em: '2027-01-10', aprovado_por: 'Diretoria' } } } });
  assert.equal(ap.aprovado, true); assert.equal(ap.situacao, 'Aprovado em 10/01/2027 por Diretoria');
});

test('nenhum documento afirma treinamento ou teste de invasão que não foi informado', () => {
  assert.match(JSON.stringify(docMontar('pentest', {}).blocos), /Último teste de invasão: \[preencher/);
  assert.match(JSON.stringify(docMontar('treinamento', {}).blocos), /Último treinamento realizado: \[preencher/);
  assert.match(JSON.stringify(docMontar('pentest', { cfg: { pentest_ultimo: '10/2026, Empresa Teste' } }).blocos), /10\/2026, Empresa Teste/);
});

test('mapeamento usa as atividades cadastradas e marca base legal e retenção em branco', () => {
  const m = docMontar('mapa', { atividades: [{ nome: 'Folha', titulares: 'Colaboradores', dados: 'Nome', finalidade: 'Pagamento', base_legal: 'Obrigação legal', retencao: '' }] });
  const tb = m.blocos.find(b => b[0] === 't')[1]; assert.equal(tb.linhas.length, 1); assert.equal(tb.linhas[0][4], 'Obrigação legal'); assert.match(tb.linhas[0][5], /preencher/);
  assert.match(JSON.stringify(docMontar('mapa', {}).blocos), /cadastre as atividades/);
});

test('matriz de risco: nota = probabilidade × impacto e nível coerente', () => {
  assert.ok(RISCOS.length >= 12);
  for (const r of RISCOS) { assert.equal(r.nota, r.probabilidade * r.impacto); assert.equal(r.nivel, r.nota >= 15 ? 'Alto' : r.nota >= 8 ? 'Médio' : 'Baixo'); }
});

test('Word: escapa HTML, destaca o que falta e põe matriz em paisagem; dossiê junta vários', () => {
  const d = docMontar('dpo', { cfg: { ...CFG, dpo_nome: '<script>x</script>' } }); const html = htmlWord(d);
  assert.ok(!html.includes('<script>x')); assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('background:#fff3a3'));
  assert.ok(htmlWord(docMontar('risco', {})).includes('29.7cm 21cm'));
  const dossie = htmlWord([docMontar('programa', {}), docMontar('psi', {})], 'Dossiê'); assert.equal((dossie.match(/<h1>/g) || []).length, 2); assert.ok(dossie.includes('class="q"'));
});

test('planilha da matriz: BOM, ponto e vírgula e proteção contra fórmula', () => {
  const csv = csvMatriz(docMontar('risco', {})); assert.ok(csv.startsWith('\ufeff')); assert.equal(csv.split('\r\n').length, RISCOS.length + 1); assert.ok(csv.includes('";"'));
  const fake = { blocos: [['t', { cab: ['a'], linhas: [['=1+1'], ['ok "x"']] }]] }; const c2 = csvMatriz(fake); assert.ok(c2.includes(`"'=1+1"`)); assert.ok(c2.includes('"ok ""x"""'));
  assert.throws(() => csvMatriz(docMontar('dpo', {})), /não tem tabela/);
  assert.equal(nomeArquivo({ titulo: 'Política de Retenção e Descarte', versao: '0.1' }, 'doc'), 'Politica-de-Retencao-e-Descarte-v0.1.doc');
});

test('ações: estado salvo vale, status inválido cai em "a fazer" e atraso só conta se não concluída', () => {
  const a = acaoLimpa(ACOES[0], { status: 'xyz', prazo: 'ontem', dono: 'Fulano', obs: 'x'.repeat(999) });
  assert.equal(a.status, 'a fazer'); assert.equal(a.prazo, ACOES[0].prazo); assert.equal(a.dono, 'Fulano'); assert.equal(a.obs.length, 300);
  const l = acoesComEstado({ acoes: { a02: { status: 'concluída', prazo: '2026-01-01' }, a03: { prazo: '2026-01-01' } } });
  assert.equal(atrasada(l.find(x => x.id === 'a02'), '2026-12-21'), false); assert.equal(atrasada(l.find(x => x.id === 'a03'), '2026-12-21'), true);
});

test('painel: contagens batem e a configuração limpa campos desconhecidos', () => {
  const P = painel({ estado: { cfg: { ...CFG, hack: 'x' }, docs: { psi: { aprovado_em: '2027-01-10' } }, acoes: { a01: { status: 'concluída' } } }, hoje: '2026-12-21' });
  assert.equal(P.resumo.perguntas, 22); assert.equal(P.resumo.sim + P.resumo.andamento + P.resumo.pendente + P.resumo.nao_ou_na, 22);
  assert.equal(P.resumo.docs_aprovados, 1); assert.equal(P.resumo.acoes_concluidas, 1); assert.ok(!('hack' in P.cfg));
  assert.deepEqual(P.docs.find(d => d.id === 'risco').formatos, ['doc', 'csv']); assert.deepEqual(P.docs.find(d => d.id === 'psi').formatos, ['doc']);
  assert.ok(cfgFaltando({}).length > cfgFaltando(CFG).length); assert.match(cfgCheia({}).cnpj, /preencher/); assert.deepEqual(cfgLimpa({ cnpj: '  1  ' }), { cnpj: '1' });
});

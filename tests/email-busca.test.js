// Busca de e-mails e Agente de e-mails da Diretoria (v3.783) — regras puras, dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { limparTermo, limparDias, criterio, caixas, paraTelaCaixas, pastasDaBusca, itemLista, juntar, corpoTexto, trecho, partes,
  limparPalavras, cfgLimpa, juntarAchados, marcarVistos, resumoAchados, MAX_PALAVRAS, DIAS_MAX, CRON, HORARIOS } from '../lib/email-busca.js';

const AGORA = new Date('2026-12-20T12:00:00Z');
const msg = (uid, assunto, data, id) => ({ uid, envelope: { subject: assunto, date: data, messageId: id, from: [{ name: 'Maria Exemplo', address: 'maria@exemplo.com' }], to: [{ address: 'caixa@exemplo.com' }] } });

test('termo: limpa espaços e aspas, corta o tamanho e recusa termo curto', () => {
  assert.equal(limparTermo('  proposta   comercial '), 'proposta comercial');
  assert.equal(limparTermo('"nota fiscal"'), 'nota fiscal');
  assert.equal(limparTermo('x'.repeat(500)).length, 120);
  assert.throws(() => limparTermo(' a '), /pelo menos 2/);
  assert.throws(() => limparTermo(null), /pelo menos 2/);
});

test('critério: procura no assunto OU no corpo, a partir da data limite', () => {
  const c = criterio('contrato', 30, AGORA);
  assert.deepEqual(c.or, [{ subject: 'contrato' }, { body: 'contrato' }]);
  assert.equal(c.since.toISOString(), '2026-11-20T12:00:00.000Z');
  assert.equal(limparDias('abc'), 90); assert.equal(limparDias(99999), DIAS_MAX); assert.equal(limparDias(0), 90);
});

test('caixas: lê as duas caixas, avisa a que está sem senha e nunca manda a senha para a tela', () => {
  const l = caixas({ RFP_IMAP_PASS: 'segredo-ficticio', EMAIL_IMAP_USER: 'geral@gmail.com' });
  assert.equal(l.length, 2);
  assert.equal(l[0].id, 'contato'); assert.equal(l[0].host, 'mail.atlanteam.com.br'); assert.equal(l[0].falta, '');
  assert.equal(l[1].id, 'gmail'); assert.equal(l[1].host, 'imap.gmail.com'); assert.match(l[1].falta, /EMAIL_IMAP_PASS/);
  const tela = paraTelaCaixas(l);
  assert.deepEqual(tela.map(c => c.pronta), [true, false]);
  assert.ok(!JSON.stringify(tela).includes('segredo-ficticio'));
  assert.ok(tela.every(c => !('pass' in c) && !('host' in c)));
});

test('caixas: quando as duas variáveis apontam para a mesma conta, vira uma caixa só com a senha dela', () => {
  const l = caixas({ RFP_IMAP_USER: 'geral@gmail.com', EMAIL_IMAP_USER: 'GERAL@gmail.com', EMAIL_IMAP_PASS: 'x-ficticio' });
  assert.equal(l.length, 1); assert.equal(l[0].pass, 'x-ficticio'); assert.equal(l[0].host, 'imap.gmail.com');
  assert.match(caixas({})[0].falta, /RFP_IMAP_PASS/);
});

test('pastas: usa "Todos os e-mails" quando existe; senão Entrada e Enviados', () => {
  assert.deepEqual(pastasDaBusca([{ path: 'INBOX' }, { path: '[Gmail]/Todos os e-mails', specialUse: '\\All' }]), [{ caminho: '[Gmail]/Todos os e-mails', rotulo: 'Todos' }]);
  assert.deepEqual(pastasDaBusca([{ path: 'INBOX' }, { path: 'INBOX.Sent', specialUse: '\\Sent' }]).map(p => p.caminho), ['INBOX', 'INBOX.Sent']);
  assert.deepEqual(pastasDaBusca([{ path: 'INBOX' }, { path: 'INBOX.Enviados' }]).map(p => p.rotulo), ['Entrada', 'Enviados']);
  assert.deepEqual(pastasDaBusca(null), [{ caminho: 'INBOX', rotulo: 'Entrada' }]);
});

test('lista: monta a linha, diz se achou no assunto ou no corpo e junta sem repetir, da mais nova para a mais antiga', () => {
  const a = itemLista(msg(7, 'Proposta de Automação', '2026-12-10T10:00:00Z', '<a1@x>'), { caixa: 'contato', pasta: 'INBOX', rotulo: 'Entrada', termo: 'automacao' });
  assert.equal(a.onde, 'assunto'); assert.equal(a.de, 'Maria Exemplo <maria@exemplo.com>'); assert.equal(a.chave, 'contato|<a1@x>'); assert.equal(a.uid, 7);
  const b = itemLista(msg(9, 'Reunião de quinta', '2026-12-15T10:00:00Z', '<b2@x>'), { caixa: 'contato', pasta: 'INBOX', termo: 'automacao' });
  assert.equal(b.onde, 'corpo');
  const semId = itemLista({ uid: 3, envelope: {} }, { caixa: 'gmail', pasta: 'INBOX' });
  assert.equal(semId.chave, 'gmail|INBOX:3'); assert.equal(semId.assunto, '(sem assunto)'); assert.equal(semId.data, null);
  const j = juntar([[a, b], [{ ...a }]]);
  assert.deepEqual(j.map(x => x.uid), [9, 7]);
  assert.equal(juntar([[a, b]], 1).length, 1);
});

test('abrir: converte HTML em texto sem script, acha a parte certa e lista os anexos', () => {
  const t = corpoTexto('<html><head><style>p{}</style></head><body><p>Ol&aacute; equipe &amp; cliente</p><script>alert(1)</script><div>Segue o <b>contrato</b>.</div></body></html>');
  assert.ok(!/alert|<|style/.test(t)); assert.match(t, /Olá equipe & cliente/); assert.match(t, /Segue o contrato/);
  assert.equal(corpoTexto('linha 1\r\n\r\n\r\n\r\nlinha 2'), 'linha 1\n\nlinha 2');
  const p = partes({ type: 'multipart/mixed', childNodes: [
    { type: 'multipart/alternative', childNodes: [{ type: 'text/plain', part: '1.1' }, { type: 'text/html', part: '1.2' }] },
    { type: 'application/pdf', part: '2', disposition: 'attachment', dispositionParameters: { filename: 'proposta.pdf' }, size: 2048 }] });
  assert.equal(p.parte, '1.2'); assert.deepEqual(p.anexos, [{ nome: 'proposta.pdf', tamanho: 2048 }]);
  assert.equal(partes({ type: 'text/plain' }).parte, '1');
});

test('trecho: acha o termo sem diferenciar acento e maiúscula', () => {
  const t = trecho('Bom dia. Segue a PROPOSTA de automação para avaliação da diretoria.', 'automacao', 30);
  assert.match(t, /automação/); assert.ok(t.startsWith('…'));
  assert.equal(trecho('nada aqui', 'contrato'), '');
});

test('agente: palavras-chave sem repetição (acento e maiúscula), com limite', () => {
  assert.deepEqual(limparPalavras('Licitação; licitacao, a\nnota fiscal'), ['Licitação', 'nota fiscal']);
  assert.equal(limparPalavras(Array.from({ length: 50 }, (_, i) => 'palavra ' + i)).length, MAX_PALAVRAS);
  const c = cfgLimpa({ palavras: ['contrato'], ligado: false, extra: 'x' });
  assert.deepEqual(c, { ligado: false, palavras: ['contrato'] });
  assert.equal(cfgLimpa({}).ligado, true);
});

test('agente: junta achados, conta só os novos e acumula as palavras do mesmo e-mail', () => {
  const e1 = { chave: 'contato|<1>', assunto: 'Edital', data: '2026-12-19T10:00:00.000Z', onde: 'corpo' };
  const e2 = { chave: 'contato|<2>', assunto: 'Contrato novo', data: '2026-12-20T09:00:00.000Z', onde: 'assunto' };
  const r1 = juntarAchados([], [{ ...e1, palavra: 'edital' }, { ...e2, palavra: 'contrato' }, { ...e1, palavra: 'licitação' }], AGORA);
  assert.equal(r1.novos, 2); assert.deepEqual(r1.lista.map(a => a.chave), ['contato|<2>', 'contato|<1>']);
  assert.deepEqual(r1.lista[1].palavras, ['edital', 'licitação']); assert.equal(r1.lista[0].visto, false); assert.ok(!('palavra' in r1.lista[0]));
  const r2 = juntarAchados(r1.lista, [{ ...e1, palavra: 'edital' }], AGORA);
  assert.equal(r2.novos, 0); assert.equal(r2.lista.length, 2);
  assert.equal(juntarAchados(r1.lista, [{ chave: 'contato|<3>', data: '2026-12-21T00:00:00.000Z', palavra: 'x' }], AGORA, 2).lista.length, 2);
});

test('agente: marcar como visto e resumo por palavra', () => {
  const l = [{ chave: 'a', palavras: ['Edital'], visto: false }, { chave: 'b', palavras: ['contrato', 'edital'], visto: false }];
  assert.deepEqual(marcarVistos(l, ['a']).map(x => x.visto), [true, false]);
  assert.deepEqual(marcarVistos(l).map(x => x.visto), [true, true]);
  const r = resumoAchados(l, ['edital', 'contrato', 'pregão']);
  assert.equal(r.total, 2); assert.equal(r.nao_vistos, 2); assert.deepEqual(r.por_palavra.map(p => p.total), [2, 1, 0]);
});

test('agente: quatro rodadas por dia', () => {
  assert.equal(HORARIOS.length, 4); assert.equal(CRON.split(' ')[1].split(',').length, 4);
});

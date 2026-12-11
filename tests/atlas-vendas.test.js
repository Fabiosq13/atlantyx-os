// v3.721: o ATLAS enxerga o dia da Floresta de Vendas e os leads novos (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { blocoVendasDia, blocoLeadsNovos, pedeComercial, diaSP } from '../lib/atlas-vendas.js';

const HOJE = '2026-12-07';
const cache = { gerado_em: '2026-12-07T20:00:00.000Z', cards: [
  { id: 'c1', nome: 'Ana Teste', empresa: 'Indústria Alfa', etapa: 'ligacao', desde: '2026-12-07T13:00:00.000Z' },
  { id: 'c2', nome: 'Bruno Exemplo', empresa: 'Varejo Beta', etapa: 'frio', desde: '2026-11-20T13:00:00.000Z' },
  { id: 'c3', nome: 'Carla Modelo', empresa: 'Serviços Gama', etapa: 'reuniao', desde: '2026-12-08T01:30:00.000Z' }] };   // 22:30 de 07/12 em Brasília

test('dia em Brasília: 01:30 UTC ainda é o dia anterior', () => { assert.equal(diaSP('2026-12-08T01:30:00.000Z'), HOJE); assert.equal(diaSP('lixo'), ''); });
test('lista quem foi abordado hoje por canal e o que mudou no funil', () => {
  const t = blocoVendasDia({ hoje: HOJE, cache,
    toques: { c2: [{ em: '2026-12-07T14:00:00.000Z', canal: 'whatsapp', n: 2 }, { em: '2026-12-01T14:00:00.000Z', canal: 'whatsapp', n: 1 }] },
    lig: { c1: { tentativas: [{ em: '2026-12-07T15:10:00.000Z', resultado: 'nao_atendeu', por: 'vendedor' }] } },
    iara: { c2: { enviado_em: '2026-12-06T15:00:00.000Z' } },
    fila: [{ id: 'f1', nome: 'Ana Teste', email_enviado_em: '2026-12-07T16:00:00.000Z', assunto: 'Conversa de 15 minutos', status: 'aprovada' }, { id: 'f2', status: 'pendente' }],
    movlog: [{ em: '2026-12-07T17:00:00.000Z', nome: 'Ana Teste', de: 'frio', para: 'ligacao', por: 'admin', ok: true }, { em: '2026-12-05T17:00:00.000Z', nome: 'Antigo', de: 'frio', para: 'perdido', ok: true }],
    fq: { historico: [{ data: HOJE, n: 5, tentativa: 1, por: 'rotina' }] } });
  assert.match(t, /Funil agora \(3 cards/);
  assert.match(t, /LEADS ABORDADOS HOJE \(3 contato/);
  assert.match(t, /11:00 Bruno Exemplo \(Varejo Beta\) · whatsapp \(toque 2\)/);
  assert.match(t, /12:10 Ana Teste \(Indústria Alfa\) · ligação: nao_atendeu \(por vendedor\)/);
  assert.match(t, /13:00 Ana Teste · e-mail enviado: "Conversa de 15 minutos"/);
  assert.doesNotMatch(t.split('DOIS DIAS ANTERIORES')[0], /WhatsApp enviado pelo sistema/);           // o envio foi ontem: fora da parte de hoje (v3.742: aparece no bloco dos dias anteriores)
  assert.match(t.split('DOIS DIAS ANTERIORES')[1], /WhatsApp enviado pelo sistema/);
  assert.match(t, /ENTRARAM HOJE NA ETAPA ATUAL \(2\)/); assert.match(t, /Carla Modelo \(Serviços Gama\) → Reunião/);
  assert.match(t, /MOVIMENTAÇÕES DO FUNIL HOJE, feitas na Floresta \(1\):\n- 14:00 Ana Teste: Frio → Abordagem telefônica \(por admin\)/);
  assert.match(t, /LIBERAÇÃO AUTOMÁTICA HOJE: 5 lead\(s\) liberado\(s\) na tentativa 1/);
  assert.match(t, /aguardando aprovação na Floresta: 1/);
});
test('dia sem atividade diz isso com clareza, sem inventar', () => {
  const t = blocoVendasDia({ hoje: HOJE, cache: null, movlog: [], toques: {}, lig: {}, iara: {}, fila: [], fq: null });
  assert.match(t, /sem leitura gravada/); assert.match(t, /LEADS ABORDADOS HOJE: nenhum contato registrado/); assert.match(t, /nenhuma registrada/);
});
test('leads novos da captura: hoje e 14 dias, sem e-mail nem telefone', () => {
  const t = blocoLeadsNovos([{ nome: 'Davi Fictício', empresa: 'Energia Delta', cargo: 'CFO', campanha: 'org-2026-12-07', origem: 'linkedin', status: 'novo', criado_em: '2026-12-07T12:00:00.000Z', email: 'x@exemplo.test', telefone: '000' },
    { nome: 'Eva Fictícia', empresa: 'Banco Épsilon', campanha: '', origem: 'qr', status: 'qualificado', criado_em: '2026-12-03T12:00:00.000Z', reuniao_marcada_em: '2026-12-04T12:00:00.000Z' }], HOJE);
  assert.match(t, /1 hoje, 2 nos últimos 14 dias/);
  assert.match(t, /07\/12 09:00 Davi Fictício \(Energia Delta\), CFO · campanha: org-2026-12-07 · origem: linkedin · situação: novo/);
  assert.match(t, /Eva Fictícia .* REUNIÃO MARCADA/); assert.doesNotMatch(t, /exemplo\.test|000/);
  assert.match(blocoLeadsNovos([], HOJE), /nenhum lead entrou/);
});
test('reconhece pergunta comercial', () => {
  assert.ok(pedeComercial('quais leads foram abordados hoje na floresta de vendas?')); assert.ok(pedeComercial('como estão as campanhas?'));
  assert.ok(!pedeComercial('qual o saldo do caixa?'));
});

test('v3.742: os dois dias anteriores entram com a data em cada linha', () => {
  const hoje = '2026-12-11', cache = { gerado_em: '2026-12-11T12:00:00Z', cards: [{ id: 'c:1', nome: 'Lead Sintético', empresa: 'Empresa Teste', etapa: 'abordado', desde: '2026-12-10T15:00:00Z' }] };
  const t = blocoVendasDia({ cache, hoje, movlog: [{ em: '2026-12-09T14:00:00Z', nome: 'Lead Sintético', de: 'frio', para: 'abordado', por: 'teste' }, { em: '2026-12-05T14:00:00Z', nome: 'Antigo', de: 'frio', para: 'abordado' }], lig: { 'c:1': { tentativas: [{ em: '2026-12-10T13:00:00Z', resultado: 'atendeu' }] } } });
  assert.match(t, /DOIS DIAS ANTERIORES \(09\/12 e 10\/12\)/); assert.match(t, /- 10\/12 10:00 Lead Sintético \(Empresa Teste\) · ligação: atendeu/); assert.match(t, /- 09\/12 11:00 Lead Sintético: .* → /);
  assert.ok(!/Antigo/.test(t), 'mais antigo que 2 dias fica de fora'); assert.match(t, /Entraram na etapa atual nesses dias \(1\)/);
});

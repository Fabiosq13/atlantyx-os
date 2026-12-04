import test from 'node:test'; import assert from 'node:assert/strict';
import * as TV from '../lib/time-vendas.js';
const mk = itens => { const m = new Map([[TV.K_FILA, itens]]); return { get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };
const item = o => ({ id: 'tv_1', agente: 'sdr_email', card_id: 'c:1', canal: 'email', funil: 'padrao', assunto: 'Assunto teste', corpo: 'Olá, texto de teste.', estado: 'aprovado', enviado: false, ...o });
const card = { id: 'c:1', email: 'lead@exemplo.com.br' };
test('envia só item aprovado e marca como enviado pelo sistema', async () => {
  const kv = mk([item()]); let chamado = null;
  const r = await TV.enviarEmailItem({ kv, id: 'tv_1', card, enviar: async x => { chamado = x; return { ok: true }; }, login: 'ceo', admin: true });
  assert.equal(chamado.para, 'lead@exemplo.com.br'); assert.equal(r.item.enviado, true); assert.equal(r.item.enviado_via, 'sistema');
  await assert.rejects(TV.enviarEmailItem({ kv, id: 'tv_1', card, enviar: async () => ({}), login: 'ceo', admin: true }), /já foi enviado/);
});
test('barra pendente, sem e-mail, excluído e limite diário', async () => {
  const env = async () => { throw new Error('não devia enviar'); };
  await assert.rejects(TV.enviarEmailItem({ kv: mk([item({ estado: 'pendente' })]), id: 'tv_1', card, enviar: env, admin: true }), /Aprove/);
  await assert.rejects(TV.enviarEmailItem({ kv: mk([item()]), id: 'tv_1', card: { id: 'c:1', email: '' }, enviar: env, admin: true }), /e-mail válido/);
  await assert.rejects(TV.enviarEmailItem({ kv: mk([item()]), id: 'tv_1', card: { ...card, excluido: true }, enviar: env, admin: true }), /não ser contatado/);
  const hoje = new Date().toISOString(), cheios = Array.from({ length: 20 }, (_, i) => item({ id: 'x' + i, enviado: true, enviado_via: 'sistema', enviado_em: hoje }));
  await assert.rejects(TV.enviarEmailItem({ kv: mk([...cheios, item()]), id: 'tv_1', card, enviar: env, admin: true }), /Limite/);
});
test('e-mail nunca sai com oferta de WhatsApp e sempre tem o convite de 15 minutos', () => {
  const sujo = 'Maria, tudo bem?\n\nSou Ademir, da Atlantyx.\n\nEmpresas de logística têm lidado com um problema parecido. Monto um mapa curto com o caminho entre os dois e te mando no WhatsApp, sem reunião.\n\nAtenciosamente\n\nAdemir Souza';
  const limpo = TV.limparEmail(sujo, 'quartas e quintas, entre 10h30 e 12h');
  assert.ok(!/whats/i.test(limpo)); assert.ok(/15 minutos/.test(limpo)); assert.ok(/quarta ou quinta-feira/.test(limpo)); assert.ok(/Atenciosamente\n\nAdemir Souza$/.test(limpo));
  const ok = 'João, tudo bem?\n\nSe fizer sentido, são 15 minutos, sem compromisso.\n\nAtenciosamente';
  const r2 = TV.limparEmail(ok, 'quartas e quintas, entre 10h30 e 12h'); assert.ok(/quarta ou quinta-feira, entre 10h30 e 12h\?/.test(r2)); assert.ok(/Atenciosamente$/.test(r2));
  const completo = ok.replace('sem compromisso.', 'sem compromisso. Fica melhor para você na quarta ou na quinta, entre 10h30 e 12h?'); assert.equal(TV.limparEmail(completo, 'x'), completo);
});
test('rascunho antigo com WhatsApp e caso de cliente é consertado na fila', async () => {
  const corpo = 'Maria, tudo bem?\n\nSou Ademir, da Atlantyx.\n\nEmpresas de logística têm lidado com dado atrasado.\n\nUm cliente do setor resolveu isso sem trocar de sistema. Posso te mandar um mapa de como eles fizeram no WhatsApp — sem reunião, sem custo.\n\nAtenciosamente\n\nAdemir Souza';
  const kv = mk([item({ estado: 'aprovado', corpo })]); const n = await TV.sanearEmails(kv); assert.equal(n, 1);
  const it = (await kv.get(TV.K_FILA))[0]; assert.ok(!/whats|cliente do setor|sem reuni/i.test(it.corpo)); assert.ok(/15 minutos/.test(it.corpo) && /quarta ou quinta-feira/.test(it.corpo)); assert.equal(it.estado, 'pendente');
  assert.equal(await TV.sanearEmails(kv), 0);
});
test('caixa de vendas: só envia pela contato@ quando há credencial dela', async () => {
  const { caixaVendas } = await import('../lib/floresta-email.js');
  assert.equal(caixaVendas({ EMAIL_SMTP_USER: 'sistema@gmail.com', EMAIL_SMTP_PASS: 'x' }).ok, false);
  const a = caixaVendas({ EMAIL_VENDAS_USER: 'contato@atlanteam.com.br', EMAIL_VENDAS_PASS: 'x' }); assert.ok(a.ok); assert.equal(a.host, 'mail.atlanteam.com.br');
  assert.ok(caixaVendas({ EMAIL_SMTP_USER: 'contato@atlanteam.com.br', EMAIL_SMTP_PASS: 'x' }).ok);
  const c = caixaVendas({ EMAIL_SMTP_USER: 'sistema@gmail.com', EMAIL_SMTP_PASS: 'x', EMAIL_SMTP_HOST: 'smtp.gmail.com', EMAIL_IMAP_USER: 'contato@atlanteam.com.br', EMAIL_IMAP_PASS: 'y' }); assert.ok(c.ok); assert.equal(c.user, 'contato@atlanteam.com.br'); assert.equal(c.host, 'mail.atlanteam.com.br'); assert.equal(c.pass, 'y');
});
test('aprovar e enviar no mesmo clique usa o texto editado na tela', async () => {
  const kv = mk([item({ estado: 'pendente' })]); let env = null;
  const r = await TV.aprovarEnviar({ kv, id: 'tv_1', assunto: 'Novo assunto', corpo: 'Maria, tudo bem?\n\nTexto editado. Se fizer sentido, são 15 minutos, sem compromisso. Fica melhor para você na quarta ou na quinta, entre 10h30 e 12h?\n\nAtenciosamente', card, enviar: async x => { env = x; return { ok: true, de: 'contato@atlanteam.com.br' }; }, login: 'ceo', admin: true });
  assert.equal(env.assunto, 'Novo assunto'); assert.ok(/Texto editado/.test(env.corpo)); assert.equal(r.item.enviado, true); assert.equal(r.item.estado, 'aprovado');
});

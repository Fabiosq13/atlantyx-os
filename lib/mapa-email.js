// v3.701: o Mapa de Oportunidades com IA prometido na página de captura também vai por E-MAIL (além do WhatsApp).
// Converte o texto de WhatsApp do mapa em um e-mail formal: sem asteriscos de negrito, saudação e fecho de correspondência.
export function mapaParaEmail(texto, lead = {}, empresa = '') {
  const pn = String(lead.name || '').trim().split(/\s+/)[0] || '', emp = String(empresa || lead.company || '').trim();
  let t = String(texto || '').replace(/\r/g, '').replace(/\*([^*\n]+)\*/g, '$1').trim();
  t = t.replace(/^Olá[^,\n]*,\s*aqui é da Atlantyx\.\s*/i, '');   // a saudação de WhatsApp sai; entra a de e-mail
  if (!t) return null;
  t = t.replace(/^Segue o seu Mapa/i, 'Conforme solicitado em nosso site, segue o seu Mapa');
  const corpo = [pn ? 'Prezado(a) ' + pn + ',' : 'Prezado(a),', t, 'Para agendar, basta responder a este e-mail.', 'Atenciosamente,', 'Equipe Atlantyx\nwww.atlantyx.io'].join('\n\n').replace(/\n{3,}/g, '\n\n');
  return { assunto: ('Seu Mapa de Oportunidades com IA' + (emp ? ' — ' + emp : '')).slice(0, 120), corpo };
}
export const emailValido = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());

// lib/painel-bi.js — v3.775 · cartões de relatórios Power BI por departamento (puro, sem banco)
// Cada cartão: título, departamento (id do grupo do menu), link do Power BI e descrição. Guardado em kv_store 'painel_bi:cartoes'.
// O link abre DENTRO do sistema quando é link de incorporação (Publicar na Web ou Incorporar); os demais abrem em nova aba,
// porque o Power BI não deixa a página comum do relatório ser exibida dentro de outro site.
const tx = (s, n) => String(s ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().substring(0, n);
export const HOSTS_BI = ['powerbi.com', 'powerbigov.us', 'fabric.microsoft.com'];
export const MAX_CARTOES = 200;

export function analisarLink(url) {
  let u; try { u = new URL(String(url || '').trim()); } catch (_) { return { erro: 'Link inválido. Cole o endereço completo, começando por https://' }; }
  if (u.protocol !== 'https:') return { erro: 'O link precisa começar por https://' };
  const h = u.hostname.toLowerCase();
  if (!HOSTS_BI.some(d => h === d || h.endsWith('.' + d))) return { erro: 'Só aceito links do Power BI (app.powerbi.com ou app.fabric.microsoft.com).' };
  const embutido = /^\/(view|reportEmbed|rdlEmbed|dashboardEmbed)\b/i.test(u.pathname);
  return { url: u.toString(), modo: embutido ? 'embutido' : 'nova_aba', publico: /^\/view\b/i.test(u.pathname) };
}

export function validarCartao(p = {}) {
  const titulo = tx(p.titulo, 80), dep = tx(p.dep, 40), dep_nome = tx(p.dep_nome, 60);
  if (!titulo) return { erro: 'Informe o nome do relatório.' };
  if (!/^[A-Za-z0-9_]+$/.test(dep)) return { erro: 'Escolha o departamento.' };
  const l = analisarLink(p.url); if (l.erro) return { erro: l.erro };
  return { cartao: { titulo, dep, dep_nome: dep_nome || dep, url: l.url, descricao: tx(p.descricao, 160) } };
}

// grava (novo ou edição) e devolve a lista nova; não altera a lista recebida
export function salvarNaLista(lista, p, { por = 'sistema', agora = new Date() } = {}) {
  const v = validarCartao(p); if (v.erro) return { erro: v.erro };
  const L = (Array.isArray(lista) ? lista : []).map(x => ({ ...x })), id = tx(p.id, 24), i = id ? L.findIndex(x => x.id === id) : -1;
  if (id && i < 0) return { erro: 'Cartão não encontrado.' };
  if (i < 0 && L.length >= MAX_CARTOES) return { erro: 'Limite de ' + MAX_CARTOES + ' cartões atingido.' };
  const c = i >= 0 ? { ...L[i], ...v.cartao, alterado_por: por, alterado_em: agora.toISOString() } : { id: 'bi' + agora.getTime().toString(36) + Math.floor(Math.random() * 1296).toString(36), ...v.cartao, criado_por: por, criado_em: agora.toISOString() };
  if (i >= 0) L[i] = c; else L.push(c);
  return { lista: L, cartao: c };
}

export function excluirDaLista(lista, id) { const L = Array.isArray(lista) ? lista : [], n = L.filter(x => x.id !== id); return n.length === L.length ? { erro: 'Cartão não encontrado.' } : { lista: n }; }

// o que vai para a tela: cada cartão com o modo de abertura recalculado (links antigos inválidos saem da lista)
export function paraTela(lista) { return (Array.isArray(lista) ? lista : []).map(c => { const l = analisarLink(c.url); return l.erro ? null : { id: c.id, titulo: c.titulo, dep: c.dep, dep_nome: c.dep_nome, url: l.url, descricao: c.descricao || '', modo: l.modo, publico: l.publico }; }).filter(Boolean); }

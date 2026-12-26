const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (c) => c ? (c / 100).toFixed(2).replace('.', ',') : '';
const cents = (v) => { v = v.trim().replace(/\./g, '').replace(',', '.'); return v ? Math.round(Number(v) * 100) || -1 : null; };
const STATUS = { aguardando_pagamento: 'Aguardando pagamento', pago: 'Pagamento aprovado', processando: 'Em processamento', entregue: 'Entregue', cancelado: 'Cancelado' };
let data, tab = 'orders';
const localDate = (iso) => iso ? new Date(new Date(iso) - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(t.h); t.h = setTimeout(() => (t.hidden = true), 4000); }

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/admin/' + path, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') login();
  if (!r.ok) throw new Error(j.error || 'Erro.');
  return j;
}
function login() {
  $('#app').innerHTML = `<form id="login" class="stack box"><label>Usuário<input name="user" required autocomplete="username"></label>
<label>Senha<input name="password" type="password" required autocomplete="current-password"></label><button class="btn">Entrar</button></form>`;
}
async function load() { try { data = await api('data'); render(); } catch {} }

const productForm = (p = {}) => `<form class="stack" data-product="${p.id || ''}" data-stock="${p.stock ?? ''}">
<label>Nome<input name="name" required value="${esc(p.name)}"></label>
<label>Categoria<select name="category_id">${data.categories.map((c) => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
<label>Preço (R$)<input name="price" inputmode="decimal" value="${money(p.price_cents)}"></label>
<label>Estoque<input name="stock" type="number" min="0" required value="${p.stock ?? 0}"></label>
<label>Preço promocional (vazio = sem promoção)<input name="promo" inputmode="decimal" value="${money(p.promo_cents)}"></label>
<label>Promoção até (opcional)<input name="promo_until" type="datetime-local" value="${localDate(p.promo_until)}"></label>
<label>Descrição<textarea name="description" rows="3">${esc(p.description)}</textarea></label>
<label>Imagem (PNG, JPG ou WEBP, até 2 MB)<input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label>
<input type="hidden" name="image" value="${esc(p.image)}">
<select name="featuredSel" aria-label="Destaque"><option value="">Sem destaque</option><option value="1" ${p.featured ? 'selected' : ''}>Em destaque</option></select>
<select name="active" aria-label="Visibilidade"><option value="1">Visível na loja</option><option value="" ${p.id && !p.active ? 'selected' : ''}>Oculto</option></select>
<div class="row"><button class="btn">Salvar</button>${p.id ? `<button type="button" class="btn ghost" data-del="products/${p.id}">Excluir</button>` : ''}</div></form>`;

const orderActions = (o) => {
  const a = [];
  if (o.status === 'aguardando_pagamento' || (o.status === 'cancelado' && o.payment === 'expirado')) a.push(['pago', 'Confirmar pagamento recebido']);
  if (o.status === 'pago') a.push(['processando', 'Em processamento']);
  if (['pago', 'processando'].includes(o.status)) a.push(['entregue', 'Marcar entregue']);
  if (!['entregue', 'cancelado'].includes(o.status)) a.push(['cancelado', 'Cancelar']);
  return a.map(([k, t]) => `<button class="btn ghost" data-order="${o.id}" data-action="${k}">${t}</button>`).join('');
};

const views = {
  orders: () => data.orders.map((o) => `<div class="box stack"><b>#${o.id} · ${STATUS[o.status]} · R$ ${money(o.total)}</b>
<div>${esc(o.customer)} · Roblox: <b>${esc(o.roblox)}</b><br>${esc(o.contact)}</div>
<div>${o.items.map((i) => `${i.qty}× ${esc(i.name)}`).join('<br>')}</div>
<div class="mut">${new Date(o.createdAt).toLocaleString('pt-BR')} · pagamento: ${esc(o.payment)} · entrega: ${esc(o.delivery)}</div>
${o.note ? `<div class="err">${esc(o.note)}</div>` : ''}<div class="row">${orderActions(o)}</div></div>`).join('') || '<p>Nenhum pedido ainda.</p>',
  products: () => `<details class="box"><summary>➕ Adicionar produto</summary>${productForm()}</details>` + data.products.map((p) =>
    `<details class="box"><summary>${esc(p.name)} — ${p.price_cents ? 'R$ ' + money(p.price_cents) : 'sem preço'} · estoque ${p.stock}${p.active ? '' : ' · oculto'}</summary>${productForm(p)}</details>`).join(''),
  categories: () => [...data.categories, {}].map((c) => `<form class="box row" data-category="${c.id || ''}"><input name="name" required placeholder="Nova categoria" value="${esc(c.name)}">
<button class="btn">${c.id ? 'Renomear' : 'Criar'}</button>${c.id ? `<button type="button" class="btn ghost" data-del="categories/${c.id}">Excluir</button>` : ''}</form>`).join(''),
  settings: () => `<form class="stack box" id="settings">${[['whatsapp', 'Link do WhatsApp (https://wa.me/55DDDNUMERO)'], ['discord', 'Link do Discord (https://discord.gg/…)'], ['banner_title', 'Título do banner'], ['banner_text', 'Texto do banner']]
    .map(([k, t]) => `<label>${t}<input name="${k}" value="${esc(data.settings[k])}"></label>`).join('')}<button class="btn">Salvar</button></form>`,
};
function render() {
  $('#app').innerHTML = `${data.pix ? '' : '<p class="err">PIX desativado: configure PIX_KEY, PIX_NAME e PIX_CITY.</p>'}<div class="row">${[['orders', 'Pedidos'], ['products', 'Produtos'], ['categories', 'Categorias'], ['settings', 'Loja']]
    .map(([k, t]) => `<button class="btn ${k === tab ? '' : 'ghost'}" data-tab="${k}">${t}</button>`).join('')}<button class="btn ghost" data-tab="refresh">↻</button><button class="btn ghost" data-tab="logout">Sair</button></div><h2></h2><div class="stack">${views[tab]()}</div>`;
}
addEventListener('click', async (e) => {
  const t = e.target.closest('[data-tab],[data-del],[data-order]');
  if (!t) return;
  try {
    if (t.dataset.tab === 'logout') { await api('logout', 'POST', {}); return login(); }
    if (t.dataset.tab === 'refresh') return load();
    if (t.dataset.tab) { tab = t.dataset.tab; return render(); }
    if (t.dataset.del) { if (!confirm('Excluir?')) return; await api(t.dataset.del, 'DELETE'); }
    else { if (t.dataset.action === 'pago' && !confirm('Você viu o dinheiro no extrato do banco? Não confie só no comprovante.')) return; if (t.dataset.action === 'cancelado' && !confirm('Cancelar este pedido?')) return; await api('orders/' + t.dataset.order, 'PUT', { action: t.dataset.action }); }
    toast('Feito'); load();
  } catch (err) { toast(err.message); }
});
addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f));
  try {
    if (f.id === 'login') await api('login', 'POST', v);
    else if (f.id === 'settings') await api('settings', 'PUT', v);
    else if (f.dataset.category !== undefined) await api('categories' + (f.dataset.category ? '/' + f.dataset.category : ''), f.dataset.category ? 'PUT' : 'POST', v);
    else {
      const file = f.file.files[0];
      if (file) {
        const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
        v.image = (await api('upload', 'POST', { data: url })).url;
      }
      const id = f.dataset.product;
      const body = { name: v.name, category_id: +v.category_id, price_cents: cents(v.price), promo_cents: cents(v.promo), promo_until: v.promo_until ? new Date(v.promo_until).toISOString() : null, description: v.description, image: v.image, featured: !!v.featuredSel, active: !!v.active };
      if (!id || v.stock !== f.dataset.stock) body.stock = Number(v.stock);
      await api('products' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
    }
    if (f.id !== 'login') toast('Salvo');
    load();
  } catch (err) { toast(err.message); }
});
load();

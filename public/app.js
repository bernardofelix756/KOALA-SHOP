const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const STATUS = { aguardando_pagamento: 'Aguardando pagamento', pago: 'Pagamento aprovado', processando: 'Em processamento', entregue: 'Entregue', cancelado: 'Cancelado' };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let data, cart = store.get('ks_cart', {}), timer, idemKey;
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => b.toString(16).padStart(2, '0')).join('');

async function api(url, body) {
  const r = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Erro de conexão.'), { status: r.status });
  return j;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t.h); t.h = setTimeout(() => (t.hidden = true), 2500); }
const product = (id) => data.products.find((p) => p.id === +id);
const lines = () => Object.entries(cart).map(([id, qty]) => ({ p: product(id), qty }));
const total = () => lines().reduce((s, l) => s + l.p.price * l.qty, 0);
function save() {
  for (const id in cart) { const p = product(id); if (!p || !p.stock) delete cart[id]; else cart[id] = Math.min(cart[id], p.stock, 100); }
  store.set('ks_cart', cart); idemKey = null;
  const n = Object.values(cart).reduce((a, b) => a + b, 0);
  document.querySelectorAll('.count').forEach((e) => (e.textContent = n));
}

const card = (p) => `<article class="card">
<img class="pic" src="${esc(p.image || '/logo.svg')}" alt="${esc(p.name)}" loading="lazy">
<h3>${esc(p.name)}</h3><p class="desc">${esc(p.description)}</p>
<div class="price">${p.oldPrice ? `<s>${brl(p.oldPrice)}</s>` : ''}${brl(p.price)}</div>
<div class="stock ${p.stock ? '' : 'out'}">${p.stock ? `● Disponível — estoque: ${p.stock}` : 'PRODUTO ESGOTADO — estoque: 0'}</div>
<button class="btn" data-add="${p.id}" ${p.stock ? '' : 'disabled'}>${p.stock ? 'Adicionar ao carrinho' : 'PRODUTO ESGOTADO'}</button></article>`;
const section = (title, list) => list.length ? `<h2>${esc(title)}</h2><div class="grid">${list.map(card).join('')}</div>` : '';

function home() {
  const s = data.settings, P = data.products;
  return `<section class="hero"><div><h1>${esc(s.banner_title || 'Seu Blox Fruits no próximo nível')}</h1>
<p>${esc(s.banner_text || 'Frutas, permanentes, skins e gamepasses com pagamento por PIX.')}</p>
<a class="btn" href="#/categoria/${data.categories[0]?.id}">Ver produtos</a></div><img src="/logo.svg" alt="Mascote da KOALA SHOP"></section>
${section('⭐ Produtos em destaque', P.filter((p) => p.featured))}
${section('🔥 Mais vendidos', P.filter((p) => p.sold).sort((a, b) => b.sold - a.sold).slice(0, 8))}
${section('🏷️ Ofertas e promoções', P.filter((p) => p.oldPrice))}
${data.categories.map((c) => section(c.name, P.filter((p) => p.category === c.id))).join('')}`;
}

function cartView() {
  if (!lines().length) return '<h2>Seu carrinho está vazio</h2><a class="btn" href="#/">Continuar comprando</a>';
  return `<h2>Carrinho</h2><div class="stack">${lines().map(({ p, qty }) => `<div class="box line"><img src="${esc(p.image || '/logo.svg')}" alt="">
<div><b>${esc(p.name)}</b><div class="mut">${brl(p.price)} un. · subtotal ${brl(p.price * qty)}</div>
<div class="qty"><button data-q="${p.id}" data-d="-1" aria-label="Diminuir">−</button><b>${qty}</b><button data-q="${p.id}" data-d="1" aria-label="Aumentar">+</button>
<button data-rm="${p.id}" aria-label="Remover">🗑</button></div></div></div>`).join('')}
<div class="box"><div>Subtotal: ${brl(total())}</div><div class="price">Total: ${brl(total())}</div></div>
<a class="btn" href="#/finalizar">Finalizar pedido</a><a class="btn ghost" href="#/">Continuar comprando</a></div>`;
}

function checkout() {
  if (!lines().length) return cartView();
  return `<h2>Finalizar compra</h2><form class="stack" id="checkout">
<div class="box">${lines().map(({ p, qty }) => `<div>${qty}× ${esc(p.name)} — ${brl(p.price * qty)}</div>`).join('')}<div class="price">Total: ${brl(total())}</div></div>
<label>Nome do cliente<input name="customer" required minlength="3" maxlength="80" autocomplete="name"></label>
<label>Usuário do Roblox<input name="roblox" required minlength="3" maxlength="20" pattern="[A-Za-z0-9_]+" autocapitalize="off"></label>
<label>WhatsApp ou Discord para a entrega<input name="contact" required maxlength="60"></label>
<label>Forma de pagamento<select name="payment"><option value="pix">PIX</option></select></label>
<p class="err" id="err">${data.pix ? '' : 'O PIX ainda não está disponível. Fale com o suporte.'}</p>
<button class="btn" ${data.pix ? '' : 'disabled'}>Gerar PIX</button></form>`;
}

async function orderView(token) {
  let o;
  try { o = await api('/api/orders/' + encodeURIComponent(token)); }
  catch (e) { if (location.hash === '#/pedido/' + token) { $('#app').innerHTML = `<p class="err">${esc(e.message)}</p>`; if (e.status !== 404) timer = setTimeout(() => orderView(token), 8000); } return; }
  if (location.hash !== '#/pedido/' + token) return;
  $('#app').innerHTML = `<h2>Pedido #${o.id}</h2><div class="stack"><div class="box">
<div><b>${STATUS[o.status]}</b></div><div>Pagamento: ${esc(o.payment)} · Entrega: ${esc(o.delivery)}</div>
<div class="mut">${new Date(o.createdAt).toLocaleString('pt-BR')} · ${esc(o.customer)} · Roblox: ${esc(o.roblox)}</div>
${o.items.map((i) => `<div>${i.qty}× ${esc(i.name)} — ${brl(i.price_cents * i.qty)}</div>`).join('')}<div class="price">Total: ${brl(o.total)}</div></div>
${o.qrCode ? `<div class="box stack">${o.qrImage ? `<img class="qr" src="${esc(o.qrImage)}" alt="QR Code PIX">` : ''}
<label>PIX copia e cola<textarea id="pix" rows="4" readonly>${esc(o.qrCode)}</textarea></label><button class="btn" id="copy">Copiar código PIX</button>
<p class="mut">Pague até ${new Date(o.expiresAt).toLocaleTimeString('pt-BR')}. O pagamento é conferido manualmente pela loja.</p>
${o.payment === 'em análise' ? '<p><b>Aviso recebido. Estamos conferindo seu pagamento.</b></p>' : `<button class="btn ghost" data-paid="${esc(o.token)}">Já paguei</button>`}</div>` : ''}
<p class="mut">Guarde o endereço desta página para acompanhar seu pedido.</p><button class="btn ghost" data-support>Falar com o suporte</button></div>`;
  if (!['entregue', 'cancelado'].includes(o.status)) timer = setTimeout(() => orderView(token), 15000);
}

function render() {
  clearTimeout(timer);
  const [, page = '', arg] = location.hash.split('/');
  const q = $('#q').value.trim().toLowerCase();
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.hash === location.hash));
  if (page === 'pedido') return orderView(arg);
  $('#app').innerHTML = q ? section(`Resultados para “${q}”`, data.products.filter((p) => p.name.toLowerCase().includes(q))) || '<h2>Nenhum produto encontrado</h2>'
    : page === 'categoria' ? section(data.categories.find((c) => c.id === +arg)?.name || '', data.products.filter((p) => p.category === +arg)) || '<h2>Sem produtos nesta categoria</h2>'
    : page === 'carrinho' ? cartView() : page === 'finalizar' ? checkout() : home();
}

function footer() {
  const s = data.settings;
  const link = (u, t) => u ? `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : '';
  $('#suporte').innerHTML = `<h2>Atendimento e suporte</h2><div class="row">${link(s.whatsapp, 'WhatsApp')}${link(s.discord, 'Discord')}</div>
${s.whatsapp || s.discord ? '' : '<p class="mut">Canais de atendimento em configuração.</p>'}
<p class="mut">KOALA SHOP é uma loja independente, sem vínculo com a Roblox Corporation ou com os criadores de Blox Fruits.</p>`;
}

addEventListener('click', (e) => {
  const t = e.target.closest('[data-add],[data-q],[data-rm],[data-support],[data-paid],#copy');
  if (!t) return;
  if (t.hasAttribute('data-support')) { e.preventDefault(); return $('#suporte').scrollIntoView({ behavior: 'smooth' }); }
  if (t.id === 'copy') { const a = $('#pix'); a.select(); (navigator.clipboard?.writeText(a.value) ?? Promise.reject()).catch(() => document.execCommand('copy')); return toast('Código copiado'); }
  if (t.dataset.paid) { api(`/api/orders/${t.dataset.paid}/paguei`, {}).then(render).catch((x) => toast(x.message)); return; }
  if (t.dataset.add) {
    const p = product(t.dataset.add), n = cart[p.id] || 0;
    if (n >= Math.min(p.stock, 100)) return toast('Limite do estoque atingido');
    cart[p.id] = n + 1; save(); return toast('Adicionado ao carrinho');
  }
  if (t.dataset.rm) delete cart[t.dataset.rm];
  else { cart[t.dataset.q] += +t.dataset.d; if (cart[t.dataset.q] < 1) delete cart[t.dataset.q]; }
  save(); render();
});
addEventListener('submit', async (e) => {
  if (e.target.id !== 'checkout') return;
  e.preventDefault();
  const btn = e.target.querySelector('button'); btn.disabled = true;
  idemKey ||= newKey(); // mesma chave em reenvios = um pedido só
  try {
    const o = await api('/api/orders', { ...Object.fromEntries(new FormData(e.target)), idemKey, expectedTotal: total(), items: lines().map((l) => ({ id: l.p.id, qty: l.qty })) });
    cart = {}; save(); location.hash = '#/pedido/' + o.token;
  } catch (err) {
    $('#err').textContent = err.message; btn.disabled = false;
    if (err.status === 502) idemKey = null;
    if (err.status === 409) { data = await api('/api/catalog'); save(); }
  }
});
$('#q').addEventListener('input', () => { if (location.hash.length > 2) history.replaceState(null, '', '#/'); render(); });
addEventListener('hashchange', async () => {
  $('#q').value = ''; scrollTo(0, 0);
  try { data = await api('/api/catalog'); const k = idemKey; save(); idemKey = k; } catch {}
  render();
});
api('/api/catalog').then((d) => {
  data = d; save(); footer();
  $('#nav').innerHTML = '<a href="#/">Início</a>' + d.categories.map((c) => `<a href="#/categoria/${c.id}">${esc(c.name)}</a>`).join('');
  render();
}).catch((e) => ($('#app').textContent = e.message));

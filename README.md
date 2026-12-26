# KOALA SHOP

Loja de itens de Blox Fruits: vitrine, carrinho, PIX (Mercado Pago), painel em `/admin` e banco SQLite.
Não usa bibliotecas externas: basta o **Node.js 22.13 ou mais novo** (não precisa de `npm install`).

## 1. Rodar no computador
1. Copie `.env.example` para `.env`.
2. Preencha `ADMIN_PASSWORD` (mínimo 10 caracteres).
3. Rode `npm start` e abra http://localhost:3000 (painel: http://localhost:3000/admin).

Testes: `npm test`

## 2. Banco de dados
Não há servidor de banco para instalar. O arquivo `data/koala.db` é criado sozinho, já com o catálogo.
- O catálogo inicial (`src/seed.js`) só é usado quando o banco está vazio. Depois, altere pelo painel.
- **Backup:** pare o site e copie a pasta `data` inteira (banco e imagens enviadas).

## 3. Pagamento PIX
A conta do Mercado Pago recebe o dinheiro. Se você for menor de 18 anos, faça isso com seu responsável.
1. Crie a conta e **cadastre uma chave PIX** nela.
2. Acesse https://www.mercadopago.com.br/developers > Suas integrações > Criar aplicação (pagamentos online).
3. Copie o **Access Token de produção** para `MP_ACCESS_TOKEN`.
4. Depois de publicar, em **Webhooks**, cadastre `https://SEU-SITE/api/webhook/mercadopago`, marque o evento **Pagamentos** e copie a assinatura secreta para `MP_WEBHOOK_SECRET`.
5. Faça uma compra real de valor baixo (crie um produto de R$ 1,00) e confira se o pedido muda para "Pagamento aprovado". Depois oculte o produto.

Nunca envie o token para ninguém nem coloque o `.env` no GitHub.

## 4. Publicar
Precisa de uma hospedagem de Node/Docker **com disco persistente** (Railway, Render em plano com disco, ou uma VPS).
Sem disco persistente, os pedidos e o estoque somem a cada reinício. Sites estáticos (Netlify, GitHub Pages) não servem.

Exemplo com Railway:
1. Envie a pasta para um repositório privado no GitHub.
2. New Project > Deploy from GitHub repo (o `Dockerfile` é detectado).
3. Adicione um Volume montado em `/data`.
4. Em Variables: `ADMIN_USER`, `ADMIN_PASSWORD`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `TRUST_PROXY=1`, `DATA_DIR=/data` e `BASE_URL=https://seu-endereço`.
5. Gere o domínio em Settings > Networking.

Use apenas **uma instância** do site.

## 5. Uso diário (/admin)
- **Loja:** cadastre os links do WhatsApp e Discord.
- **Pedidos:** depois de "Pagamento aprovado", marque "Em processamento" e "Entregue". A entrega no jogo é manual.
- O pagamento só é aprovado pelo sistema; o painel não permite marcar como pago à mão.
- Cancelar um pedido pago **não devolve o dinheiro**: faça o reembolso no Mercado Pago.
- O estoque é reservado ao gerar o PIX e volta se o pedido expirar (cerca de 30 min).
- "Mais vendidos" e "Ofertas" aparecem quando houver vendas pagas e promoções.

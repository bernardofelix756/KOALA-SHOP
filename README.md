# KOALA SHOP

Loja de itens de Blox Fruits: vitrine, carrinho, PIX direto (Nubank), painel em `/admin` e banco SQLite.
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

## 3. Pagamento PIX (Nubank)
1. No app do Nubank, crie uma **chave aleatória** (Área Pix > Minhas chaves).
2. Preencha `PIX_KEY`, `PIX_NAME` (titular) e `PIX_CITY`. Se você for menor de 18, use a conta com seu responsável.
3. Faça um teste de R$ 1,00 e confira no extrato se caiu na conta certa.

**A confirmação é manual.** O cliente paga e toca em "Já paguei"; você confere o extrato e toca em "Confirmar pagamento recebido" no painel. Nunca confie só em print de comprovante.

## 4. Publicar
Precisa de uma hospedagem de Node/Docker **com disco persistente** (Railway, Render em plano com disco, ou uma VPS).
Sem disco persistente, os pedidos e o estoque somem a cada reinício. Sites estáticos (Netlify, GitHub Pages) não servem.

Exemplo com Railway:
1. Envie a pasta para um repositório privado no GitHub.
2. New Project > Deploy from GitHub repo (o `Dockerfile` é detectado).
3. Adicione um Volume montado em `/data`.
4. Em Variables: `ADMIN_USER`, `ADMIN_PASSWORD`, `PIX_KEY`, `PIX_NAME`, `PIX_CITY`, `TRUST_PROXY=1`, `DATA_DIR=/data` e `BASE_URL=https://seu-endereço`.
5. Gere o domínio em Settings > Networking.

Use apenas **uma instância** do site.

## 5. Uso diário (/admin)
- **Loja:** cadastre os links do WhatsApp e Discord.
- **Pedidos:** depois de "Pagamento aprovado", marque "Em processamento" e "Entregue". A entrega no jogo é manual.
- Só confirme um pagamento depois de ver o dinheiro no extrato.
- Cancelar um pedido pago **não devolve o dinheiro**: devolva o PIX pelo app do banco.
- O estoque é reservado ao gerar o PIX e volta se o pedido expirar (1 hora sem o cliente tocar em "Já paguei").
- "Mais vendidos" e "Ofertas" aparecem quando houver vendas pagas e promoções.

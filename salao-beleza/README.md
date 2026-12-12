# Studio Essência — App de Agendamento para Salão de Beleza (white-label)

App de agendamento para salão de beleza feminino, no mesmo modelo do app de
barbearia, pronto para vender a salões trocando nome, cores, serviços e preços
de cada cliente. Demo: **Studio Essência**, Montes Claros/MG.

## Rodar local (demo, sem banco)

```
npm install
npm run dev
```

Abra http://localhost:5173 — sem configurar nada, o app roda em modo demo
local (dados no navegador). O login combinado do painel (config
`testLogin`) funciona neste modo e também com o banco configurado, e
não aparece na tela.

## Publicar de verdade: GitHub → Supabase → Vercel

Siga **nesta ordem**. Você faz tudo nas suas contas; nenhum passo pede senha
para outra pessoa.

### 1) GitHub — subir o código

1. Entre em github.com com a sua conta e clique em **New repository**.
2. Nome sugerido: `salao-beleza` (pode ser privado). **Não** marque
   "Add a README" (o projeto já tem um). Clique em **Create repository**.
3. No VS Code, abra a pasta do projeto (a que tem o `package.json`),
   abra o terminal com Ctrl + ` e rode, um comando de cada vez:

```
git init
git add .
git commit -m "App de agendamento para salao de beleza"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/salao-beleza.git
git push -u origin main
```

   Troque `SEU-USUARIO` pelo seu usuário do GitHub. Se pedir login, use o
   login do GitHub no navegador ou um token (Settings > Developer settings
   > Personal access tokens) — a senha da conta não funciona no terminal.
4. Confira no GitHub se os arquivos subiram. O `.env` **não** sobe (está no
   `.gitignore`) — é assim mesmo, ele é só seu.

### 2) Supabase — criar o banco do salão (projeto novo, separado)

Banco separado por ramo, como você prefere: este é só do salão, não mistura
com barbearia nem lanchonete. Dentro dele, vários salões clientes separados
por `shop_id` — cliente novo não precisa de projeto novo.

1. Entre em supabase.com > **New project**. Nome sugerido: `salao-beleza`.
   Crie uma senha forte para o banco e guarde (não é a senha do app).
   Região: a mais perto do Brasil que aparecer (ex.: South America).
2. Com o projeto aberto, vá em **SQL Editor > New query**.
3. Abra o arquivo `supabase/schema.sql` deste projeto, copie **tudo**,
   cole no SQL Editor e clique em **Run**. Deve terminar sem erro.
   Isso cria as tabelas `shops`, `shop_members`, `services`,
   `professionals`, `appointments`, `schedule_blocks` e `customers`,
   liga a segurança (RLS) e já cadastra a demo Studio Essência com
   33 serviços e 5 profissionais.
4. Crie a usuária da dona: **Authentication > Users > Add user**,
   com o e-mail e uma senha forte para ela entrar no painel.
   Marque para confirmar o e-mail automaticamente, se aparecer a opção.
5. Ligue a dona ao salão: volte ao **SQL Editor**, cole o trecho abaixo
   trocando o e-mail pelo que você acabou de criar, e clique em **Run**:

```sql
insert into public.shop_members (shop_id, user_id, role)
select s.id, u.id, 'owner'
from public.shops s, auth.users u
where s.slug = 'studio-essencia'
  and u.email = 'EMAIL-DA-DONA@exemplo.com'
on conflict (shop_id, user_id) do nothing;
```

   Sem esse passo o painel até loga, mas não enxerga agendamento nenhum.
6. Pegue as chaves: **Settings > API**. Você vai usar duas coisas:
   - **Project URL** (ex.: `https://abcdefgh.supabase.co`)
   - **anon public key** (a chave longa marcada como `anon`/`public`)
   A `service_role` key **não** vai para o app, nem para o GitHub, nem
   para a Vercel — ela ignora toda a segurança do banco.
7. Teste local com banco (opcional, recomendado): copie `.env.example`
   para um arquivo chamado `.env` na raiz do projeto e preencha:

```
VITE_SUPABASE_URL=https://abcdefgh.supabase.co
VITE_SUPABASE_ANON_KEY=cole-a-anon-key-aqui
VITE_SHOP_SLUG=studio-essencia
```

   Salve **sem BOM** (no VS Code: canto inferior direito deve mostrar
   `UTF-8`, não `UTF-8 with BOM` — com BOM o Vite ignora a 1ª variável e
   a página fica em branco). Rode `npm run dev` de novo e faça um
   agendamento de teste: ele tem que aparecer no Supabase em
   **Table Editor > appointments**.

### 3) Vercel — publicar o site

1. Entre em vercel.com com a mesma conta do GitHub > **Add New > Project**.
2. Importe o repositório `salao-beleza` que você criou no passo 1.
   A Vercel reconhece Vite sozinha (build `npm run build`, pasta `dist`):
   não precisa mudar nada aí.
3. Antes de clicar em Deploy, abra **Environment Variables** e cadastre
   as três variáveis, com os mesmos valores do seu `.env`:

   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_SHOP_SLUG` = `studio-essencia`

4. Clique em **Deploy** e espere terminar. A Vercel mostra o link final
   (ex.: `https://salao-beleza-xxxx.vercel.app`).
5. Teste no link final, nesta ordem:
   - Faça um agendamento como cliente e confirme que aparece em
     **Table Editor > appointments** no Supabase.
   - Tente agendar o mesmo horário/profissional de novo: tem que estar
     bloqueado.
   - Entre em **Painel da dona** com o login combinado do config ou
     com o e-mail/senha criados no passo 2.4. A agenda completa do
     banco só aparece no login por e-mail da dona.
   - Bloqueie uma folga no painel e confira se o horário some do site.

Daí em diante, cada `git push` na branch `main` republica o site sozinho.

## Editar por cliente (white-label)

- **Visual e catálogo:** tudo em `src/config/salonConfig.ts` — nome, slogan,
  cores, endereço, WhatsApp, chave PIX, horários, sinal PIX, promoção,
  clube de assinatura, serviços, profissionais e galeria.
- **Banco:** cliente novo = uma linha em `shops` (outro `slug`) + serviços
  e profissionais dele com esse `shop_id`, uma usuária em
  Authentication ligada em `shop_members`, e um site na Vercel com
  `VITE_SHOP_SLUG` igual ao slug dele. Mesmo banco, dados separados.
- **Login do painel:** o login combinado do config (`testLogin`, em
  `src/config/salonConfig.ts`) abre o painel com ou sem Supabase e fica
  salvo até clicar em Sair; troque a senha ali ou desligue com
  `enabled: false`. No mesmo campo também entra o login real da dona
  por e-mail/senha (Supabase Auth). Limite do login combinado com
  banco: ele entra pela chave pública, então lê os bloqueios, mas NÃO
  lê a agenda completa do banco (nome/telefone das clientes ficam
  protegidos pelas políticas) nem atualiza status/cria/apaga bloqueios
  no banco — para isso, entre com o e-mail da dona. Nesse login o
  painel mostra os agendamentos salvos no aparelho e avisa na tela.

## Segurança (resumo)

- RLS ligado em todas as tabelas. Público sem login só vê
  salão/serviços/profissionais, bloqueios e horários ocupados **sem**
  nome/telefone (view `busy_slots`), e cria agendamento.
- Cliente cancela/remarca/avalia só o próprio agendamento, informando
  id + telefone (funções no banco).
- Dona só lê/edita o próprio salão, logada e ligada em `shop_members`.
- A anon key é pública por natureza; quem protege é o RLS.
  A `service_role` key nunca vai para o app.
- Sinal PIX é só registro (a cliente marca que pagou); confirmação
  automática de PIX e lembrete automático no WhatsApp exigiriam
  integração de pagamento e a API oficial do WhatsApp Business.
  Hoje o lembrete abre a conversa com a mensagem pronta (wa.me).

## Funcionalidades

- Agendamento em 4 etapas: serviço → profissional → data/hora
  (ocupados e bloqueios indisponíveis) → dados/pagamento
  (PIX, dinheiro ou cartão, sinal PIX opcional configurável)
- Meus horários: remarcar, cancelar, pontos de fidelidade
  (100 pontos = R$ 20 OFF), avaliação com estrelas
- Painel da dona: agenda, clientes, faturamento hoje/semana/mês,
  relatórios, faltas, lembretes no WhatsApp, folgas/bloqueios,
  promoção editável
- Clube de assinatura mensal, pacotes (dia da noiva, combos), galeria
- Rodapé "Desenvolvido por Nikolas Neves"

## Se o agendamento não chegar no banco

- A tela agora avisa: faixa vermelha = erro de configuração/conexão;
  faixa "Modo demonstração" = `.env` não foi lido (arquivo fora da raiz
  do projeto, do lado do `package.json`, ou dev não reiniciado).
- Erro de permissão (código 42501): rode `supabase/correcao-grants.sql`
  inteiro no SQL Editor do Supabase.
- Nunca use a chave secreta (`sb_secret_...`) no `.env`; use a
  publishable (`sb_publishable_...`). O URL vai sem `/rest/v1` no fim.

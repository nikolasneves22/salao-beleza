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

## Segurança (resumo — correção 13/12/2026)

- **Antes de vender/publicar a versão nova:** rode
  `supabase/seguranca-correcao.sql` inteiro no SQL Editor (depois do
  `schema.sql`) e publique o site novo na mesma sessão. Passo a passo
  completo no guia `salao-aplicar-correcoes.md` entregue junto.
- RLS ligado em todas as tabelas. Público sem login só vê
  salão/serviços/profissionais ativos e horários ocupados/bloqueios
  **sem** nome, telefone ou motivo (views `busy_slots`/`public_blocks`,
  janela de 60 dias). Público **não** insere direto na tabela:
  agendamento só pela função `create_appointment`, que valida tudo no
  servidor (preço/duração do catálogo com promoção, expediente,
  bloqueios, sobreposição por duração, telefone, anti-spam).
- Cliente cancela/remarca/avalia só o próprio agendamento, com o
  **token** recebido ao agendar + telefone, prazo mínimo de 4h e
  limite de tentativas. Avaliação só após atendimento concluído.
- Sinal PIX nasce **aguardando conferência** — a cliente não declara
  "pago". Dona/equipe confirma o recebimento no painel; sem
  conferência em 24h a reserva expira. Pontos só após a conclusão,
  com estorno se o concluído for cancelado depois.
- Papéis: `owner` (dona) altera catálogo/PIX e apaga bloqueio;
  `staff` (equipe) vê agenda, atualiza status e cria bloqueio, sem
  mexer em catálogo/PIX nem apagar dados. Cancelamento não apaga a
  linha: fica registrado com autor/data (auditoria).
- Login simples do config é **só demonstração** (decisão do Nikolas):
  não lê agenda completa nem altera o banco. **Ao vender:** criar o
  e-mail/senha da dona no Supabase Auth, ligar em `shop_members` como
  `owner`, mudar `testLogin.enabled` para `false` e republicar.
- A chave publishable/anon é pública por natureza; quem protege é o
  RLS. Chave secreta (`sb_secret_...` ou `service_role` legada) nunca
  vai para o app — o código confere o papel da chave e recusa rodar.
- Barreira anti-IA: `public/robots.txt` bloqueia rastreadores
  conhecidos de IA (GPTBot, ClaudeBot, CCBot, Google-Extended etc.),
  meta `noai/noimageai` e header `X-Robots-Tag` no `vercel.json`.
  Buscadores normais continuam permitidos. Não é trava absoluta:
  site público pode ser lido por navegador comum (ver guia).
- Headers de segurança no `vercel.json` (CSP, anti-clickjacking etc.).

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
- Erro de permissão (código 42501): rode `supabase/seguranca-correcao.sql`
  inteiro no SQL Editor do Supabase (ele já inclui as permissões
  mínimas corretas; não use versões antigas de grants).
- Nunca use a chave secreta (`sb_secret_...`) no `.env`; use a
  publishable (`sb_publishable_...`). O URL vai sem `/rest/v1` no fim.

## Aplicativo no celular (PWA) — salvar na tela inicial

O site publicado já é um aplicativo instalável (PWA), igual ao da
barbearia: ícone Studio Essência na tela inicial, nome curto, abre em
tela cheia sem barra do navegador, com atalhos Agendar / Meus horários /
Painel (segurar o ícone no Android).

- Android/Chrome: faixa "Salvar na tela inicial" → **Instalar app**, ou
  menu ⋮ → **Instalar aplicativo / Adicionar à tela inicial**.
- iPhone/Safari: **Compartilhar ↑ → Adicionar à Tela de Início**.
- Dona: salvar `https://salao-beleza-ashy.vercel.app/#painel` abre direto
  no login do painel.
- Passo a passo para cliente e dona + mensagem pronta de WhatsApp:
  `INSTALAR-NO-CELULAR.md`.
- Service worker (`public/sw.js`) guarda só o casco do app; agendamento,
  login e Supabase sempre vão pela rede — nada de dado pessoal em cache,
  e atualização publicada chega ao abrir o ícone.

## App nativo Android/iOS (Capacitor) — para as lojas depois

O projeto já vem com Capacitor configurado e as pastas `android/` e
`ios/` geradas, com ícone e nome Studio Essência:

- `capacitor.config.ts`: `appId` `com.nikolasneves.studioessencia`,
  `appName` Studio Essência, `webDir` `dist`. O appId é o identificador
  nas lojas — depois de publicado não muda; troque **antes** de publicar
  se for vender para outro salão.
- Antes de gerar o app, o `.env` precisa estar preenchido (as variáveis
  `VITE_SUPABASE_*` entram no build). Sem isso o app nativo abre em modo
  demonstração.
- Comandos (na pasta do projeto):

```
npm install
npm run cap:sync      # build + copia o site para android/ e ios/
npm run cap:android   # abre no Android Studio
npm run cap:ios       # abre no Xcode (só em Mac)
```

### Android (Google Play)

1. Instale o **Android Studio** no computador.
2. `npm run cap:android`, espere o Gradle terminar.
3. Teste no emulador ou celular USB (botão ▶ Run).
4. Para publicar: **Build → Generate Signed App Bundle**, crie a chave de
   assinatura (keystore) e guarde a senha — sem ela não dá para atualizar
   o app depois. Gera o arquivo `.aab`.
5. Conta de desenvolvedor Google Play: **US$ 25, uma vez só**. Envie o
   `.aab`, ficha da loja (nome, descrição, ícone 512, capturas de tela,
   política de privacidade) e aguarde a revisão.

### iOS (App Store)

1. Precisa de um **Mac com Xcode** (não dá para gerar no Windows).
2. `npm run cap:ios`, selecione a equipe (sua conta Apple) em
   Signing & Capabilities e teste no simulador/iPhone.
3. **Product → Archive → Distribute App** para enviar ao App Store Connect.
4. Conta Apple Developer: **US$ 99 por ano**. Ficha da loja, capturas,
   política de privacidade e revisão da Apple.

### O que ainda falta para publicar nas lojas (nada disso está feito)

- Contas de desenvolvedor pagas (Google Play US$ 25 uma vez; Apple
  US$ 99/ano) — só você pode criar, com seus dados/pagamento.
- Chave de assinatura Android guardada com segurança; certificado iOS.
- Fichas das lojas: descrição, capturas de tela do celular, ícone,
  política de privacidade em uma página pública.
- Trocar o login combinado do painel por login forte antes de vender,
  e revisar as políticas do banco para o app público.
- Enquanto isso, o caminho pronto e grátis é o PWA acima: cliente e dona
  salvam na tela inicial hoje, sem loja.

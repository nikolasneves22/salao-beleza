-- =====================================================================
-- Banco do SALÃO DE BELEZA (projeto Supabase NOVO e separado)
-- Separado da barbearia e da lanchonete, como o Nikolas prefere:
-- um banco por ramo. Dentro deste banco, vários salões clientes
-- separados por shop_id (multi-tenant): cliente novo = 1 linha em
-- shops + serviços/profissionais dele, sem criar projeto novo.
--
-- ⚠️ DEPOIS deste arquivo, rode TAMBÉM supabase/seguranca-correcao.sql
-- (correção de segurança 13/12/2026) antes de divulgar/vender.
--
-- COMO USAR: crie um projeto novo no Supabase (ex.: "salao-beleza"),
-- abra SQL Editor > New query, cole este arquivo inteiro e clique Run.
-- Pode rodar de novo sem duplicar a demo (idempotente no seed).
--
-- SEGURANÇA (RLS ligado em todas as tabelas):
-- * Público sem login (anon): ver salão/serviços/profissionais ativos,
--   ver bloqueios e horários ocupados SEM nome/telefone (view
--   busy_slots) e CRIAR agendamento. Não lê agendamentos de ninguém.
-- * Cliente: cancelar/remarcar/avaliar o PRÓPRIO agendamento só pelas
--   funções cancel_appointment / reschedule_appointment /
--   review_appointment, informando id + telefone do agendamento.
-- * Dona: só usuário logado (Supabase Auth) ligado ao salão em
--   shop_members lê/edita agendamentos, bloqueios e clientes.
-- A anon key é pública por natureza; quem protege os dados é o RLS.
-- NUNCA coloque a service_role key no app, no GitHub ou na Vercel
-- como variável VITE_ (ela ignora o RLS).
-- =====================================================================

-- GUARDA ANTI-REAPLICAÇÃO: se a correção já foi aplicada, aborta
-- para não reabrir insert público nem restaurar seed da demo.
do $$ begin
  if to_regclass('public.rpc_attempts') is not null
     or to_regclass('public.appointment_audit') is not null then
    raise exception 'Correcao ja aplicada: nao rode schema.sql de novo. Use correcao-definitiva.sql';
  end if;
end $$;
create extension if not exists pgcrypto;

-- Salões (tenants): uma linha por salão cliente
create table if not exists public.shops (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique
              check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text not null,
  slogan      text,
  logo_url    text,
  phone       text,
  whatsapp    text,               -- só dígitos com DDI/DDD, ex.: 5538...
  address     text,
  pix_key     text,               -- chave PIX do salão (não é senha)
  pix_receiver text,
  config      jsonb not null default '{}'::jsonb,
  -- config ex.: {"open_hour":8,"close_hour":19,"interval_minutes":30,
  --              "closed_weekdays":[0],"deposit_percent":20}
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Quem é dona/equipe de cada salão (login real, Supabase Auth)
create table if not exists public.shop_members (
  shop_id    uuid not null references public.shops(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'owner'
             check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);

create table if not exists public.services (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid not null references public.shops(id) on delete cascade,
  slug             text not null,
  name             text not null,
  category         text not null,
  price            numeric(10,2) not null check (price >= 0),
  duration_minutes int not null check (duration_minutes > 0),
  description      text,
  sort_order       int not null default 0,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (shop_id, slug)
);

create table if not exists public.professionals (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops(id) on delete cascade,
  slug        text not null,
  name        text not null,
  role        text,
  specialties text[] not null default '{}',
  rating      numeric(2,1) not null default 5.0 check (rating between 0 and 5),
  sort_order  int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (shop_id, slug)
);

-- Clientes e fidelidade (só a dona lê; pontos somados no agendamento)
create table if not exists public.customers (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops(id) on delete cascade,
  name           text not null,
  phone          text not null,   -- só dígitos
  loyalty_points int not null default 0 check (loyalty_points >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (shop_id, phone)
);

create table if not exists public.appointments (
  id                uuid primary key default gen_random_uuid(),
  shop_id           uuid not null references public.shops(id) on delete cascade,
  service_id        uuid references public.services(id) on delete set null,
  service_slug      text,
  service_name      text not null,
  service_price     numeric(10,2) not null check (service_price >= 0),
  service_duration  int not null check (service_duration > 0),
  professional_id   uuid references public.professionals(id) on delete set null,
  professional_name text not null,
  appointment_date  date not null,
  appointment_time  time not null,
  client_name       text not null,
  client_phone      text not null,
  payment_method    text not null default 'PIX'
                    check (payment_method in ('PIX','Dinheiro','Cartão')),
  deposit_amount    numeric(10,2) not null default 0 check (deposit_amount >= 0),
  deposit_paid      boolean not null default false,
  status            text not null default 'confirmado'
                    check (status in ('confirmado','cancelado','falta','concluido')),
  loyalty_points    int not null default 0,
  review            int check (review between 1 and 5),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Não deixa a mesma profissional ter 2 agendamentos confirmados
-- no mesmo dia e horário (proteção no banco, além da tela).
create unique index if not exists appointments_no_double_booking
  on public.appointments (shop_id, professional_id, appointment_date, appointment_time)
  where status = 'confirmado' and professional_id is not null;

create index if not exists appointments_shop_date_idx
  on public.appointments (shop_id, appointment_date);

create table if not exists public.schedule_blocks (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops(id) on delete cascade,
  block_date date not null,
  block_time time,                -- null = dia todo (folga)
  reason     text not null default 'Folga',
  created_at timestamptz not null default now()
);

-- Horários ocupados para a tela pública: SEM nome, SEM telefone.
create or replace view public.busy_slots
with (security_invoker = false) as
  select shop_id, professional_id, professional_name,
         appointment_date, appointment_time, service_duration
  from public.appointments
  where status = 'confirmado';

-- ---------------------------------------------------------------------
-- Funções da cliente (id + telefone do próprio agendamento)
-- ---------------------------------------------------------------------
create or replace function public.cancel_appointment(p_id uuid, p_phone text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.appointments set status='cancelado', updated_at=now()
   where id = p_id
     and regexp_replace(client_phone,'\D','','g') = regexp_replace(p_phone,'\D','','g')
     and status = 'confirmado';
  get diagnostics n = row_count;
  return n > 0;
end $$;

create or replace function public.reschedule_appointment(
  p_id uuid, p_phone text, p_date date, p_time time)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.appointments
     set appointment_date=p_date, appointment_time=p_time,
         status='confirmado', updated_at=now()
   where id = p_id
     and regexp_replace(client_phone,'\D','','g') = regexp_replace(p_phone,'\D','','g')
     and status in ('confirmado','cancelado');
  get diagnostics n = row_count;
  return n > 0;
exception when unique_violation then
  return false; -- horário já ocupado para essa profissional
end $$;

create or replace function public.review_appointment(
  p_id uuid, p_phone text, p_review int)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_review < 1 or p_review > 5 then return false; end if;
  update public.appointments set review=p_review, updated_at=now()
   where id = p_id
     and regexp_replace(client_phone,'\D','','g') = regexp_replace(p_phone,'\D','','g')
     and status <> 'cancelado';
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Fidelidade: soma a cliente/pontos a cada agendamento criado
create or replace function public.tg_appointment_customer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.customers (shop_id, name, phone, loyalty_points)
  values (new.shop_id, new.client_name,
          regexp_replace(new.client_phone,'\D','','g'), new.loyalty_points)
  on conflict (shop_id, phone) do update
    set name = excluded.name,
        loyalty_points = public.customers.loyalty_points + excluded.loyalty_points,
        updated_at = now();
  return new;
end $$;

drop trigger if exists appointments_customer on public.appointments;
create trigger appointments_customer
  after insert on public.appointments
  for each row execute function public.tg_appointment_customer();

-- ---------------------------------------------------------------------
-- RLS + políticas
-- ---------------------------------------------------------------------
alter table public.shops           enable row level security;
alter table public.shop_members    enable row level security;
alter table public.services        enable row level security;
alter table public.professionals   enable row level security;
alter table public.customers       enable row level security;
alter table public.appointments    enable row level security;
alter table public.schedule_blocks enable row level security;

-- É membro (dona/equipe) deste salão?
create or replace function public.is_shop_member(p_shop uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shop_members
                 where shop_id = p_shop and user_id = auth.uid());
$$;

-- Vitrine pública (só leitura do que está ativo)
drop policy if exists shops_public_read on public.shops;
create policy shops_public_read on public.shops
  for select to anon, authenticated using (active);

drop policy if exists services_public_read on public.services;
create policy services_public_read on public.services
  for select to anon, authenticated using (active);

drop policy if exists professionals_public_read on public.professionals;
create policy professionals_public_read on public.professionals
  for select to anon, authenticated using (active);

drop policy if exists blocks_public_read on public.schedule_blocks;
create policy blocks_public_read on public.schedule_blocks
  for select to anon, authenticated using (true);

-- Público cria agendamento (não lê, não edita, não apaga)
drop policy if exists appointments_public_insert on public.appointments;
create policy appointments_public_insert on public.appointments
  for insert to anon, authenticated
  with check (
    status = 'confirmado'
    and exists (select 1 from public.shops s
                where s.id = shop_id and s.active)
  );

-- Dona/equipe logada: acesso completo só ao próprio salão
drop policy if exists shops_member_all on public.shops;
create policy shops_member_all on public.shops
  for all to authenticated
  using (public.is_shop_member(id)) with check (public.is_shop_member(id));

drop policy if exists services_member_all on public.services;
create policy services_member_all on public.services
  for all to authenticated
  using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));

drop policy if exists professionals_member_all on public.professionals;
create policy professionals_member_all on public.professionals
  for all to authenticated
  using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));

drop policy if exists appointments_member_all on public.appointments;
create policy appointments_member_all on public.appointments
  for all to authenticated
  using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));

drop policy if exists blocks_member_all on public.schedule_blocks;
create policy blocks_member_all on public.schedule_blocks
  for all to authenticated
  using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));

drop policy if exists customers_member_all on public.customers;
create policy customers_member_all on public.customers
  for all to authenticated
  using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));

-- Cada usuária vê só os próprios vínculos
drop policy if exists members_self_read on public.shop_members;
create policy members_self_read on public.shop_members
  for select to authenticated using (user_id = auth.uid());

-- Permissões de tabela (GRANT). Política RLS sozinha NÃO basta:
-- sem GRANT a chave publishable (anon) não lê a vitrine nem insere
-- agendamento (erro 42501). Se o banco já foi criado sem isto,
-- rode supabase/correcao-grants.sql.
grant usage on schema public to anon, authenticated;
grant select on public.shops, public.services, public.professionals,
  public.schedule_blocks to anon, authenticated;
grant insert on public.appointments to anon, authenticated;
grant select, insert, update, delete on public.shops, public.services,
  public.professionals, public.appointments, public.schedule_blocks,
  public.customers to authenticated;
grant select on public.shop_members to authenticated;
grant select on public.busy_slots to anon, authenticated;
grant execute on function public.cancel_appointment(uuid, text) to anon, authenticated;
grant execute on function public.reschedule_appointment(uuid, text, date, time) to anon, authenticated;
grant execute on function public.review_appointment(uuid, text, int) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Seed da demo: Studio Essência (dados do Nikolas para demonstração)
-- Troque nome/endereço/telefone/PIX ao vender para um salão real,
-- ou crie outra linha em shops com outro slug para o cliente.
-- ---------------------------------------------------------------------
insert into public.shops (slug, name, slogan, phone, whatsapp, address, pix_key, pix_receiver, config)
values (
  'studio-essencia',
  'Studio Essência',
  'Beleza que realça quem você já é',
  '(38) 98844-9402',
  '5538988449402',
  'Rua Lagoa dos Bagres, 233 - Carmelo, Montes Claros/MG',
  '38988449402',
  'Nikolas Neves',
  '{"open_hour":8,"close_hour":19,"interval_minutes":30,"closed_weekdays":[0],"deposit_percent":20}'::jsonb
)
on conflict (slug) do update set
  name=excluded.name, slogan=excluded.slogan, phone=excluded.phone,
  whatsapp=excluded.whatsapp, address=excluded.address,
  pix_key=excluded.pix_key, pix_receiver=excluded.pix_receiver,
  config=excluded.config, active=true, updated_at=now();

-- Seed: serviços da demo (mesmos do src/config/salonConfig.ts)
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'manicure', 'Manicure completa', 'Unhas', 35, 45, 'Cutilagem, lixamento, hidratação e esmaltação.', 0 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'pedicure', 'Pedicure completa', 'Unhas', 40, 50, 'Cutilagem, esfoliação, hidratação e esmaltação.', 1 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'gel', 'Esmaltação em gel', 'Unhas', 70, 60, 'Brilho espelhado por até 21 dias, sem lascar.', 2 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'along-gel', 'Alongamento em gel', 'Unhas', 150, 120, 'Formato amendoado, o mais pedido do momento.', 3 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'fibra', 'Alongamento fibra de vidro', 'Unhas', 170, 130, 'Leve, fino e resistente, imita a unha natural.', 4 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'manutencao', 'Manutenção de alongamento', 'Unhas', 90, 75, 'Manutenção a cada 21 dias + troca de cor.', 5 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'nailart', 'Nail art premium', 'Unhas', 45, 40, 'Cat eye, cromado, jelly, francesinha reinventada, baby boomer.', 6 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'spa-pes', 'Spa dos pés', 'Unhas', 65, 60, 'Banho relaxante, esfoliação, massagem e hidratação profunda.', 7 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'corte', 'Corte feminino', 'Cabelo', 80, 60, 'Corte personalizado: bob, long bob, curtain bangs, camadas.', 8 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'escova', 'Escova modeladora', 'Cabelo', 60, 50, 'Lavagem, escova e finalização com brilho.', 9 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'coloracao', 'Coloração completa', 'Cabelo', 180, 120, 'Cor uniforme com diagnóstico e proteção dos fios.', 10 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'balayage', 'Balayage / babylights', 'Cabelo', 320, 180, 'Mechas naturais efeito sol, baixo contraste, pouca manutenção.', 11 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'luzes', 'Mechas / luzes', 'Cabelo', 280, 160, 'Iluminação completa com matização e tratamento.', 12 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'progressiva', 'Progressiva / alinhamento', 'Cabelo', 220, 150, 'Alinhamento sem formol, brilho e redução de frizz.', 13 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'hidratacao', 'Hidratação / reconstrução', 'Cabelo', 90, 60, 'Cronograma capilar personalizado após diagnóstico.', 14 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'penteado', 'Penteado para festa', 'Cabelo', 120, 70, 'Preso, semi-preso, ondas glamour ou tranças.', 15 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'make-social', 'Maquiagem social glow', 'Maquiagem', 130, 60, 'Pele natural luminosa, a queridinha de 2026.', 16 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'make-noiva', 'Maquiagem de noiva', 'Maquiagem', 280, 90, 'Teste incluso, produtos de longa duração e retoque.', 17 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'make-formanda', 'Maquiagem formanda', 'Maquiagem', 160, 70, 'Produção completa para fotos e festa.', 18 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'design-sobr', 'Design de sobrancelha', 'Sobrancelha & Cílios', 45, 35, 'Mapeamento facial e design personalizado.', 19 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'brow', 'Brow lamination suave', 'Sobrancelha & Cílios', 110, 60, 'Fios alinhados com movimento natural, sem efeito duro.', 20 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'lash-lift', 'Lash lifting coreano', 'Sobrancelha & Cílios', 120, 60, 'Curvatura natural dos cílios com tratamento nutritivo.', 21 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'cilios', 'Extensão de cílios fio a fio', 'Sobrancelha & Cílios', 160, 110, 'Volume natural ou brasileiro, incluindo cílios marrons.', 22 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'lipblush', 'Lip blush (avaliação + sessão)', 'Sobrancelha & Cílios', 350, 120, 'Cor discreta e natural nos lábios, técnica suave.', 23 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'dep-perna', 'Depilação perna completa (cera)', 'Depilação', 70, 50, 'Cera morna, pele lisinha e hidratada.', 24 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'dep-virilha', 'Depilação virilha', 'Depilação', 60, 40, 'Técnica delicada, produtos para pele sensível.', 25 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'dep-axila', 'Depilação axila + buço', 'Depilação', 35, 25, 'Rápido e prático para o dia a dia.', 26 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'limpeza-pele', 'Limpeza de pele profunda', 'Estética', 140, 80, 'Extração, máscara calmante e hidratação glow.', 27 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'massagem', 'Massagem relaxante', 'Estética', 120, 60, 'Alívio de tensão com óleos essenciais.', 28 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'drenagem', 'Drenagem linfática', 'Estética', 130, 60, 'Reduz inchaço e melhora a circulação.', 29 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'dia-noiva', 'Dia da Noiva completo', 'Pacotes', 690, 300, 'Cabelo, maquiagem, unha, spa dos pés e massagem.', 30 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'combo-festa', 'Combo festa: unha + cabelo + make', 'Pacotes', 290, 180, 'Produção completa em uma única visita.', 31 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;
insert into public.services (shop_id, slug, name, category, price, duration_minutes, description, sort_order) select id, 'combo-semana', 'Combo da semana: mão + pé + sobrancelha', 'Pacotes', 105, 110, 'O trio da manutenção semanal com desconto.', 32 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, category=excluded.category, price=excluded.price, duration_minutes=excluded.duration_minutes, description=excluded.description, sort_order=excluded.sort_order, active=true;

-- Seed: profissionais da demo
insert into public.professionals (shop_id, slug, name, role, specialties, rating, sort_order) select id, 'camila', 'Camila Duarte', 'Hair stylist & colorista', array['Cabelo']::text[], 4.9, 0 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, role=excluded.role, specialties=excluded.specialties, rating=excluded.rating, sort_order=excluded.sort_order, active=true;
insert into public.professionals (shop_id, slug, name, role, specialties, rating, sort_order) select id, 'juliana', 'Juliana Prado', 'Nail designer', array['Unhas']::text[], 5.0, 1 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, role=excluded.role, specialties=excluded.specialties, rating=excluded.rating, sort_order=excluded.sort_order, active=true;
insert into public.professionals (shop_id, slug, name, role, specialties, rating, sort_order) select id, 'beatriz', 'Beatriz Lemos', 'Maquiadora', array['Maquiagem','Sobrancelha & Cílios']::text[], 4.9, 2 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, role=excluded.role, specialties=excluded.specialties, rating=excluded.rating, sort_order=excluded.sort_order, active=true;
insert into public.professionals (shop_id, slug, name, role, specialties, rating, sort_order) select id, 'fernanda', 'Fernanda Rocha', 'Esteticista', array['Estética','Depilação']::text[], 4.8, 3 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, role=excluded.role, specialties=excluded.specialties, rating=excluded.rating, sort_order=excluded.sort_order, active=true;
insert into public.professionals (shop_id, slug, name, role, specialties, rating, sort_order) select id, 'larissa', 'Larissa Mendes', 'Lash & brow designer', array['Sobrancelha & Cílios','Unhas']::text[], 4.9, 4 from public.shops where slug='studio-essencia' on conflict (shop_id, slug) do update set name=excluded.name, role=excluded.role, specialties=excluded.specialties, rating=excluded.rating, sort_order=excluded.sort_order, active=true;

-- ---------------------------------------------------------------------
-- DEPOIS de criar a usuária da dona em Authentication > Users,
-- rode ESTE trecho trocando o e-mail, para ligar a dona ao salão.
-- Sem isso, o painel loga mas não enxerga agendamento nenhum (RLS).
-- ---------------------------------------------------------------------
-- insert into public.shop_members (shop_id, user_id, role)
-- select s.id, u.id, 'owner'
-- from public.shops s, auth.users u
-- where s.slug = 'studio-essencia'
--   and u.email = 'EMAIL-DA-DONA@exemplo.com'
-- on conflict (shop_id, user_id) do nothing;

-- Conferência rápida (deve retornar 1 salão, 33 serviços, 5 profissionais):
-- select (select count(*) from public.shops) as saloes,
--        (select count(*) from public.services) as servicos,
--        (select count(*) from public.professionals) as profissionais;

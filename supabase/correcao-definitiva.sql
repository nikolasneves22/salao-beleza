-- =====================================================================
-- CORREÇÃO DEFINITIVA — SALÃO DE BELEZA (Studio Essência / white-label)
-- Auditoria 13/12/2026. Rode DEPOIS de supabase/schema.sql, inteiro,
-- no SQL Editor do projeto Supabase do salão. Idempotente: pode rodar
-- de novo sem duplicar nada. NÃO apaga agendamentos existentes.
--
-- O que muda:
-- 1. Público NÃO insere mais direto em appointments. O único caminho
--    público de criação é a RPC create_appointment, que valida tudo
--    no servidor: salão/serviço/profissional do mesmo salão, preço e
--    duração do catálogo (com promoção do config), nome/telefone,
--    janela de datas, expediente, folgas/bloqueios, sobreposição por
--    DURAÇÃO (inclusive "qualquer profissional", que atribui uma
--    profissional real livre) e limite anti-spam por telefone.
--    Pontos, avaliação e "sinal pago" vindos do cliente são ignorados.
-- 2. Sinal PIX: nasce "aguardando conferência" (deposit_paid=false).
--    Só a dona/equipe logada confirma o recebimento no painel.
--    Reserva sem conferência expira (config deposit_hold_hours).
-- 3. Cancelar/remarcar/avaliar exigem o TOKEN do agendamento (gerado
--    na criação, guardado só como hash SHA-256) + telefone, com prazo
--    mínimo, limite de tentativas e auditoria. Avaliação só depois do
--    atendimento concluído, uma única vez.
-- 4. Cancelamento é "soft": a linha fica, com autor/motivo/data.
--    Toda mudança relevante entra em appointment_audit.
-- 5. Papéis: owner mexe em catálogo/PIX/salão e apaga bloqueio;
--    staff vê agenda, atualiza status e cria bloqueio, mas NÃO altera
--    catálogo, PIX nem apaga dados. Ninguém apaga agendamento/cliente
--    pela API (sem grant de DELETE nessas tabelas).
-- 6. Leitura pública mínima: busy_slots e public_blocks sem nome,
--    telefone nem motivo do bloqueio, só janela curta de datas.
-- 7. Pontos de fidelidade só são creditados quando o atendimento é
--    CONCLUÍDO, com extrato (loyalty_ledger) e estorno automático se
--    um concluído for cancelado/marcado falta depois.
--
-- IMPORTANTE: depois de rodar este SQL, publique o site novo (zip
-- atualizado) na mesma sessão — o site antigo insere direto na tabela
-- e passa a ser recusado pelo banco (é o comportamento desejado).
-- =====================================================================

begin;
-- Revoga cedo: se algo falhar no meio, transação desfaz tudo.
revoke all on all tables in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from public, anon;
create extension if not exists pgcrypto with schema extensions;

-- ISOLAMENTO: este SQL é só do projeto Supabase do SALÃO
-- (mtvxokgievssrctuwsto). Agenda do salão não lê, não escreve e não
-- depende da agenda da barbearia: projetos, bancos e tabelas separados.

-- Normaliza linhas antigas ANTES das constraints (lição barbearia:
-- NOT VALID ainda é cobrado em UPDATE posterior e quebrava o script).
alter table public.appointments
  drop constraint if exists appointments_client_name_len,
  drop constraint if exists appointments_phone_format,
  drop constraint if exists appointments_duration_range,
  drop constraint if exists appointments_deposit_le_price,
  drop constraint if exists appointments_points_nonneg;
update public.appointments set
  client_name = left(coalesce(nullif(btrim(client_name),''),'Cliente'),80),
  client_phone = regexp_replace(coalesce(client_phone,''),'\D','','g'),
  service_duration = least(600,greatest(5,coalesce(service_duration,30))),
  service_price = greatest(0,coalesce(service_price,0)),
  deposit_amount = least(greatest(0,coalesce(deposit_amount,0)),greatest(0,coalesce(service_price,0))),
  loyalty_points = greatest(0,coalesce(loyalty_points,0))
 where char_length(btrim(coalesce(client_name,''))) not between 2 and 80
    or client_phone ~ '\D' or service_duration not between 5 and 600
    or deposit_amount > service_price or loyalty_points < 0;
update public.appointments set client_phone = substr(client_phone,3)
 where length(client_phone) in (12,13) and left(client_phone,2)='55';

-- Bloqueio pode ser do salão inteiro (professional_id null) ou de
-- uma profissional específica (folga individual).
alter table public.schedule_blocks
  add column if not exists professional_id uuid references public.professionals(id) on delete cascade;
create unique index if not exists schedule_blocks_no_duplicate
  on public.schedule_blocks (shop_id, block_date,
    coalesce(block_time,'00:00'::time), coalesce(professional_id,'00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------------
-- Novas colunas em appointments
-- ---------------------------------------------------------------------
alter table public.appointments
  add column if not exists deposit_status text not null default 'nao_solicitado',
  add column if not exists management_token_hash text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text,
  add column if not exists cancel_reason text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists points_credited boolean not null default false;

-- Status novos: aguardando conferência do PIX e expirado.
do $$ declare c record; begin
  for c in select conname from pg_constraint
            where conrelid = 'public.appointments'::regclass
              and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%status%'
              and pg_get_constraintdef(oid) ilike '%confirmado%'
              and pg_get_constraintdef(oid) not ilike '%deposit%'
  loop
    execute format('alter table public.appointments drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.appointments add constraint appointments_status_check
  check (status in ('aguardando_conferencia_pix','confirmado','cancelado','falta','concluido','expirado'));

alter table public.appointments drop constraint if exists appointments_deposit_status_check;
alter table public.appointments add constraint appointments_deposit_status_check
  check (deposit_status in ('nao_solicitado','aguardando_conferencia','confirmado',
                            'aguardando_reembolso_ou_retencao','reembolsado','retido',
                            'expirado_sem_conferencia'));

-- Agendamentos antigos com sinal "pago" autodeclarado: volta para
-- conferência manual (ninguém perde o horário; a dona confere no painel).
update public.appointments
   set deposit_status = 'aguardando_conferencia', deposit_paid = false
 where deposit_amount > 0 and deposit_status = 'nao_solicitado';

-- Validações de formato (NOT VALID: não quebra linhas antigas, vale
-- para tudo que entrar daqui em diante).
do $$ begin
  alter table public.appointments add constraint appointments_client_name_len
    check (char_length(btrim(client_name)) between 2 and 80) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.appointments add constraint appointments_phone_format
    check (client_phone ~ '^[1-9][0-9][0-9]{8,9}$') not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.appointments add constraint appointments_duration_range
    check (service_duration between 5 and 600) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.appointments add constraint appointments_deposit_le_price
    check (deposit_amount <= service_price) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.appointments add constraint appointments_points_nonneg
    check (loyalty_points >= 0) not valid;
exception when duplicate_object then null; end $$;

-- Índices de apoio (anti-spam, token, agenda)
create index if not exists appointments_shop_phone_created_idx
  on public.appointments (shop_id, client_phone, created_at desc);
create unique index if not exists appointments_token_hash_idx
  on public.appointments (management_token_hash)
  where management_token_hash is not null;
create index if not exists appointments_shop_status_date_idx
  on public.appointments (shop_id, status, appointment_date);

-- Índice único antigo só cobria horário exato e status confirmado;
-- a sobreposição por duração é garantida na RPC com trava por
-- salão+dia. Mantemos um índice único parcial como rede de segurança
-- incluindo reservas aguardando conferência.
drop index if exists public.appointments_no_double_booking;
create unique index if not exists appointments_no_double_booking
  on public.appointments (shop_id, professional_id, appointment_date, appointment_time)
  where status in ('confirmado','aguardando_conferencia_pix') and professional_id is not null;

-- ---------------------------------------------------------------------
-- Auditoria, extrato de pontos e tentativas das RPCs públicas
-- ---------------------------------------------------------------------
create table if not exists public.appointment_audit (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  action         text not null,
  actor          text not null,           -- 'cliente' | 'owner' | 'staff' | 'sistema'
  details        jsonb not null default '{}'::jsonb,  -- sem nome/telefone
  created_at     timestamptz not null default now()
);
create index if not exists appointment_audit_shop_idx
  on public.appointment_audit (shop_id, created_at desc);

create table if not exists public.loyalty_ledger (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  client_phone   text not null,
  entry_type     text not null check (entry_type in ('credito_conclusao','estorno')),
  points         int not null,            -- positivo no crédito, negativo no estorno
  created_at     timestamptz not null default now(),
  unique (appointment_id, entry_type)
);

create table if not exists public.rpc_attempts (
  id             bigint generated always as identity primary key,
  appointment_id uuid,
  action         text not null,
  success        boolean not null,
  created_at     timestamptz not null default now()
);
create index if not exists rpc_attempts_appt_idx
  on public.rpc_attempts (appointment_id, action, created_at desc);

alter table public.appointment_audit enable row level security;
alter table public.loyalty_ledger    enable row level security;
alter table public.rpc_attempts      enable row level security;
-- Sem policies públicas: só funções security definer escrevem;
-- leitura da auditoria/extrato só para a dona (policy mais abaixo).

-- ---------------------------------------------------------------------
-- Config padrão de segurança por salão (só preenche o que falta)
-- ---------------------------------------------------------------------
-- Padrões à esquerda, config atual à direita: chave já ajustada vence.
update public.shops set config = jsonb_build_object(
    'timezone','America/Sao_Paulo',
    'cancel_min_hours',4,
    'max_advance_days',60,
    'min_lead_minutes',30,
    'deposit_hold_hours',24,
    'max_future_per_phone',3,
    'max_created_per_hour_phone',5,'max_created_per_hour_shop',30,
    'open_hour',8,'close_hour',19,'interval_minutes',30,
    'closed_weekdays',jsonb_build_array(0),'deposit_percent',20
  ) || config;

-- Promoção da demo consistente com a tela: 20% OFF nos 3 serviços
-- anunciados, aplicada de verdade no preço calculado pelo servidor.
update public.shops
   set config = config || jsonb_build_object('promotion', jsonb_build_object(
         'active', true, 'percent', 20,
         'service_slugs', jsonb_build_array('gel','brow','hidratacao')))
 where slug = 'studio-essencia' and not (config ? 'promotion');

-- ---------------------------------------------------------------------
-- Helpers internos (sem execute público)
-- ---------------------------------------------------------------------
create or replace function public.normalize_br_phone(p_phone text)
returns text language plpgsql immutable set search_path = public, extensions as $$
declare d text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g');
begin
  if length(d) in (12,13) and left(d,2) = '55' then d := substr(d,3); end if;
  return d;
end $$;

create or replace function public.valid_br_phone(p_phone text)
returns boolean language sql immutable set search_path = public, extensions as $$
  select p_phone ~ '^[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$';
$$;

create or replace function public.shop_role(p_shop uuid)
returns text language sql stable security definer set search_path = public, extensions as $$
  select role from public.shop_members
   where shop_id = p_shop and user_id = auth.uid();
$$;

create or replace function public.is_shop_member(p_shop uuid)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select public.shop_role(p_shop) is not null;
$$;

create or replace function public.is_shop_owner(p_shop uuid)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select public.shop_role(p_shop) = 'owner';
$$;

-- Expira reservas aguardando conferência há mais tempo que o prazo.
create or replace function public.expire_pending_deposits(p_shop uuid)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare n int; v_hours int;
begin
  select coalesce((config->>'deposit_hold_hours')::int, 24) into v_hours
    from public.shops where id = p_shop;
  with expired as (
    update public.appointments
       set status='expirado', deposit_status='expirado_sem_conferencia',
           cancelled_at=now(), cancelled_by='sistema',
           cancel_reason='Sinal PIX não conferido dentro do prazo', updated_at=now()
     where shop_id = p_shop and status='aguardando_conferencia_pix'
       and created_at < now() - make_interval(hours => v_hours)
    returning id, shop_id)
  insert into public.appointment_audit (shop_id, appointment_id, action, actor)
  select shop_id, id, 'expirado_sem_conferencia_pix', 'sistema' from expired;
  get diagnostics n = row_count;
  return n;
end $$;

-- Valida expediente/bloqueios/sobreposição e devolve a profissional
-- (a escolhida, ou uma real livre quando "qualquer profissional").
-- Levanta exceção com código curto e genérico para a tela traduzir.
create or replace function public.pick_professional(
  p_shop public.shops, p_service public.services,
  p_professional_slug text, p_date date, p_time time, p_exclude uuid)
returns public.professionals
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_tz text := coalesce(p_shop.config->>'timezone','America/Sao_Paulo');
  v_now timestamp := (now() at time zone v_tz);
  v_start timestamp := p_date + p_time;
  v_end timestamp := v_start + make_interval(mins => p_service.duration_minutes);
  v_open int := coalesce((p_shop.config->>'open_hour')::int, 8);
  v_close int := coalesce((p_shop.config->>'close_hour')::int, 19);
  v_interval int := coalesce((p_shop.config->>'interval_minutes')::int, 30);
  v_closed int[] := coalesce(
    (select array_agg(x::int) from jsonb_array_elements_text(
       coalesce(p_shop.config->'closed_weekdays','[0]'::jsonb)) x),
    array[]::int[]);
  v_max_days int := coalesce((p_shop.config->>'max_advance_days')::int, 60);
  v_lead int := coalesce((p_shop.config->>'min_lead_minutes')::int, 30);
  pro public.professionals;
begin
  if p_date < v_now::date or p_date > v_now::date + v_max_days then
    raise exception 'data_fora_da_janela';
  end if;
  if extract(dow from p_date)::int = any(v_closed) then
    raise exception 'salao_fechado_nesse_dia';
  end if;
  if v_start < v_now + make_interval(mins => v_lead) then
    raise exception 'horario_no_passado';
  end if;
  if extract(hour from p_time)::int < v_open
     or v_end > p_date + make_time(v_close,0,0)
     or (extract(minute from p_time)::int % v_interval) <> 0
     or extract(second from p_time) <> 0 then
    raise exception 'fora_do_expediente';
  end if;
  -- Folga/bloqueio (dia todo ou horário que cruza o atendimento)
  if exists (select 1 from public.schedule_blocks b
              where b.shop_id = p_shop.id and b.block_date = p_date
                and (b.professional_id is null)
                and (b.block_time is null
                     or (p_date + b.block_time < v_end
                         and p_date + b.block_time
                             + make_interval(mins => v_interval) > v_start))) then
    raise exception 'horario_bloqueado';
  end if;

  for pro in
    select * from public.professionals pr
     where pr.shop_id = p_shop.id and pr.active
       and (p_professional_slug is null or p_professional_slug in ('','any')
            or pr.slug = p_professional_slug)
       and (p_service.category = 'Pacotes'
            or cardinality(pr.specialties) = 0
            or p_service.category = any(pr.specialties))
     order by pr.sort_order, pr.name
  loop
    if exists (select 1 from public.schedule_blocks b
                where b.shop_id = p_shop.id and b.block_date = p_date
                  and b.professional_id = pro.id
                  and (b.block_time is null
                       or (p_date + b.block_time < v_end
                           and p_date + b.block_time
                               + make_interval(mins => v_interval) > v_start))) then
      continue;
    end if;
    if not exists (
      select 1 from public.appointments a
       where a.shop_id = p_shop.id and a.professional_id = pro.id
         and a.appointment_date = p_date
         and a.status in ('confirmado','aguardando_conferencia_pix')
         and (p_exclude is null or a.id <> p_exclude)
         and (a.appointment_date + a.appointment_time) < v_end
         and (a.appointment_date + a.appointment_time
              + make_interval(mins => a.service_duration)) > v_start
    ) then
      return pro;
    end if;
  end loop;

  if p_professional_slug is not null and p_professional_slug not in ('','any')
     and not exists (select 1 from public.professionals pr
                      where pr.shop_id = p_shop.id and pr.active
                        and pr.slug = p_professional_slug) then
    raise exception 'profissional_invalida';
  end if;
  raise exception 'horario_indisponivel';
end $$;

-- Confere token + telefone com limite de tentativas. Retorna a linha
-- do agendamento ou NULL (resposta genérica, sem dizer o que falhou).
create or replace function public.appointment_by_token(
  p_id uuid, p_token text, p_phone text, p_action text)
returns public.appointments
language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; v_fails int;
begin
  perform pg_advisory_xact_lock(hashtext('token:' || p_id::text));
  delete from public.rpc_attempts where created_at < now() - interval '7 days';
  select count(*) into v_fails from public.rpc_attempts
   where appointment_id = p_id and action = p_action and not success
     and created_at > now() - interval '15 minutes';
  if v_fails >= 10 then
    return null; -- não renova o bloqueio a cada nova tentativa
  end if;
  select * into a from public.appointments where id = p_id;
  if a.id is null
     or a.management_token_hash is null
     or p_token is null or length(p_token) < 32
     or encode(digest(p_token,'sha256'),'hex') <> a.management_token_hash
     or public.normalize_br_phone(a.client_phone)
        <> public.normalize_br_phone(p_phone) then
    if a.id is not null then
      insert into public.rpc_attempts (appointment_id, action, success)
      values (p_id, p_action, false);
    end if;
    return null;
  end if;
  delete from public.rpc_attempts
   where appointment_id = p_id and action = p_action and not success;
  insert into public.rpc_attempts (appointment_id, action, success)
  values (p_id, p_action, true);
  return a;
end $$;

-- ---------------------------------------------------------------------
-- RPC PÚBLICA ÚNICA DE CRIAÇÃO
-- O cliente manda só: salão, serviço, profissional (ou 'any'), data,
-- hora, nome, telefone, pagamento e se quer pagar sinal. Preço,
-- duração, pontos, avaliação e status são decididos AQUI.
-- ---------------------------------------------------------------------
create or replace function public.create_appointment(
  p_shop_slug text, p_service_slug text, p_professional_slug text,
  p_date date, p_time time, p_client_name text, p_client_phone text,
  p_payment_method text, p_deposit_requested boolean)
returns table (
  id uuid, management_token text, status text, service_name text,
  service_price numeric, service_duration int, professional_name text,
  deposit_amount numeric, deposit_status text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  shop public.shops; svc public.services; pro public.professionals;
  v_name text := btrim(regexp_replace(coalesce(p_client_name,''), '\s+', ' ', 'g'));
  v_phone text := public.normalize_br_phone(p_client_phone);
  v_price numeric; v_deposit numeric := 0; v_status text; v_dep_status text;
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_id uuid; v_promo jsonb; v_future int; v_recent int;
begin
  select * into shop from public.shops
   where slug = p_shop_slug and active;
  if shop.id is null then raise exception 'salao_invalido'; end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80
     or v_name ~ '[[:cntrl:]<>]' then
    raise exception 'nome_invalido';
  end if;
  if not public.valid_br_phone(v_phone) then
    raise exception 'telefone_invalido';
  end if;
  if p_date is null or p_time is null or p_payment_method is null
     or p_payment_method not in ('PIX','Dinheiro','Cartão') then
    raise exception 'pagamento_invalido';
  end if;

  select * into svc from public.services
   where shop_id = shop.id and slug = p_service_slug and active;
  if svc.id is null then raise exception 'servico_invalido'; end if;

  -- Trava por salão+dia: duas clientes no mesmo instante não furam
  -- a checagem de sobreposição.
  perform pg_advisory_xact_lock(hashtext(shop.id::text || p_date::text));
  perform pg_advisory_xact_lock(hashtext(shop.id::text || ':phone:' || v_phone));
  perform public.expire_pending_deposits(shop.id);

  -- Anti-spam por telefone
  select count(*) into v_future from public.appointments a
   where a.shop_id = shop.id and a.client_phone = v_phone
     and a.status in ('confirmado','aguardando_conferencia_pix')
     and a.appointment_date >= current_date;
  if v_future >= coalesce((shop.config->>'max_future_per_phone')::int, 3) then
    raise exception 'limite_agendamentos_telefone';
  end if;
  select count(*) into v_recent from public.appointments a
   where a.shop_id = shop.id and a.client_phone = v_phone
     and a.created_at > now() - interval '1 hour';
  if v_recent >= coalesce((shop.config->>'max_created_per_hour_phone')::int, 5) then
    raise exception 'muitas_tentativas';
  end if;

  select count(*) into v_recent from public.appointments a
   where a.shop_id = shop.id and a.created_at > now() - interval '1 hour';
  if v_recent >= coalesce((shop.config->>'max_created_per_hour_shop')::int, 30) then
    raise exception 'muitas_tentativas';
  end if;

  pro := public.pick_professional(shop, svc, p_professional_slug,
                                  p_date, p_time, null);

  -- Preço do catálogo, com promoção do config quando aplicável
  v_price := svc.price;
  v_promo := shop.config->'promotion';
  if v_promo is not null and coalesce((v_promo->>'active')::boolean,false)
     and svc.slug in (select jsonb_array_elements_text(
                        coalesce(v_promo->'service_slugs','[]'::jsonb))) then
    v_price := round(svc.price
               * (100 - coalesce((v_promo->>'percent')::numeric,0)) / 100, 2);
  end if;

  if coalesce(p_deposit_requested,false) and p_payment_method = 'PIX' then
    v_deposit := round(v_price
                 * coalesce((shop.config->>'deposit_percent')::numeric,20) / 100, 2);
    v_status := 'aguardando_conferencia_pix';
    v_dep_status := 'aguardando_conferencia';
  else
    v_status := 'confirmado';
    v_dep_status := 'nao_solicitado';
  end if;

  insert into public.appointments (
    shop_id, service_id, service_slug, service_name, service_price,
    service_duration, professional_id, professional_name,
    appointment_date, appointment_time, client_name, client_phone,
    payment_method, deposit_amount, deposit_paid, deposit_status,
    status, loyalty_points, review, management_token_hash)
  values (
    shop.id, svc.id, svc.slug, svc.name, v_price, svc.duration_minutes,
    pro.id, pro.name, p_date, p_time, v_name, v_phone,
    p_payment_method, v_deposit, false, v_dep_status,
    v_status, 0, null, encode(digest(v_token,'sha256'),'hex'))
  returning appointments.id into v_id;

  -- Cliente entra no cadastro SEM pontos e sem sobrescrever nome já
  -- existente (evita envenenar o cadastro com nome de terceiro).
  insert into public.customers (shop_id, name, phone, loyalty_points)
  values (shop.id, v_name, v_phone, 0)
  on conflict (shop_id, phone) do nothing;

  insert into public.appointment_audit (shop_id, appointment_id, action, actor, details)
  values (shop.id, v_id, 'criado', 'cliente',
          jsonb_build_object('status', v_status, 'deposit_status', v_dep_status));

  return query select v_id, v_token, v_status, svc.name, v_price,
                      svc.duration_minutes, pro.name, v_deposit, v_dep_status;
end $$;

-- ---------------------------------------------------------------------
-- Cancelar / remarcar / avaliar com token (substitui as versões
-- fracas id+telefone; as antigas são removidas mais abaixo)
-- ---------------------------------------------------------------------
create or replace function public.cancel_appointment(
  p_id uuid, p_token text, p_phone text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; shop public.shops; v_tz text; v_min int;
begin
  a := public.appointment_by_token(p_id, p_token, p_phone, 'cancelar');
  if a.id is null then return false; end if;
  if a.status not in ('confirmado','aguardando_conferencia_pix') then
    return false;
  end if;
  select * into shop from public.shops where id = a.shop_id;
  v_tz := coalesce(shop.config->>'timezone','America/Sao_Paulo');
  v_min := coalesce((shop.config->>'cancel_min_hours')::int, 4);
  if (a.appointment_date + a.appointment_time)
       < (now() at time zone v_tz) + make_interval(hours => v_min) then
    return false;  -- fora do prazo: falar com o salão no WhatsApp
  end if;
  update public.appointments
     set status='cancelado', cancelled_at=now(), cancelled_by='cliente',
         cancel_reason='Cancelado pela cliente no site',
         deposit_status = case
           when deposit_status='confirmado'
             then 'aguardando_reembolso_ou_retencao'
           when deposit_status='aguardando_conferencia'
             then 'expirado_sem_conferencia'
           else deposit_status end,
         updated_at=now()
   where id = a.id and status in ('confirmado','aguardando_conferencia_pix');
  if not found then return false; end if;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor)
  values (a.shop_id, a.id, 'cancelado', 'cliente');
  return true;
end $$;

create or replace function public.reschedule_appointment(
  p_id uuid, p_token text, p_phone text, p_date date, p_time time)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; shop public.shops; svc public.services;
        pro public.professionals; v_tz text; v_min int;
begin
  a := public.appointment_by_token(p_id, p_token, p_phone, 'remarcar');
  if a.id is null then return false; end if;
  if a.status not in ('confirmado','aguardando_conferencia_pix') then
    return false;  -- cancelado/expirado/concluído não reativa
  end if;
  select * into shop from public.shops where id = a.shop_id;
  v_tz := coalesce(shop.config->>'timezone','America/Sao_Paulo');
  v_min := coalesce((shop.config->>'cancel_min_hours')::int, 4);
  if (a.appointment_date + a.appointment_time)
       < (now() at time zone v_tz) + make_interval(hours => v_min) then
    return false;
  end if;
  -- Serviço "virtual" com a duração já contratada para validar a
  -- nova data/hora com as mesmas regras da criação.
  select * into svc from public.services where id = a.service_id;
  if svc.id is null then
    svc.shop_id := a.shop_id; svc.slug := a.service_slug;
    svc.name := a.service_name; svc.category := 'Pacotes';
    svc.price := a.service_price; svc.duration_minutes := a.service_duration;
    svc.active := true;
  else
    svc.duration_minutes := a.service_duration;
  end if;
  perform pg_advisory_xact_lock(hashtext(shop.id::text || p_date::text));
  perform pg_advisory_xact_lock(hashtext(shop.id::text || ':phone:' || v_phone));
  perform public.expire_pending_deposits(shop.id);
  begin
    pro := public.pick_professional(
      shop, svc,
      (select slug from public.professionals where id = a.professional_id),
      p_date, p_time, a.id);
  exception when others then
    return false;
  end;
  update public.appointments
     set appointment_date=p_date, appointment_time=p_time,
         professional_id=pro.id, professional_name=pro.name, updated_at=now()
   where id = a.id and status in ('confirmado','aguardando_conferencia_pix');
  if not found then return false; end if;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor, details)
  values (a.shop_id, a.id, 'remarcado', 'cliente',
          jsonb_build_object('de', a.appointment_date::text || ' ' || a.appointment_time::text,
                             'para', p_date::text || ' ' || p_time::text));
  return true;
end $$;

create or replace function public.review_appointment(
  p_id uuid, p_token text, p_phone text, p_review int)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments;
begin
  if p_review is null or p_review < 1 or p_review > 5 then return false; end if;
  a := public.appointment_by_token(p_id, p_token, p_phone, 'avaliar');
  if a.id is null then return false; end if;
  if a.status <> 'concluido' or a.review is not null
     or a.appointment_date < current_date - 30 then
    return false;  -- só após concluir, uma vez, em até 30 dias
  end if;
  update public.appointments
     set review=p_review, reviewed_at=now(), updated_at=now()
   where id = a.id;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor, details)
  values (a.shop_id, a.id, 'avaliado', 'cliente',
          jsonb_build_object('nota', p_review));
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Painel da dona/equipe: status e sinal só por RPC com papel checado
-- ---------------------------------------------------------------------
create or replace function public.owner_update_appointment(
  p_id uuid, p_status text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; v_role text;
begin
  select * into a from public.appointments where id = p_id;
  if a.id is null then return false; end if;
  v_role := public.shop_role(a.shop_id);
  if v_role is null then return false; end if;
  if p_status not in ('confirmado','cancelado','falta','concluido') then
    return false;
  end if;
  -- Confirmar reserva com sinal aguardando só conferindo o PIX
  -- (owner_set_deposit), nunca pelo botão genérico de status.
  if p_status = 'confirmado' and a.deposit_status = 'aguardando_conferencia' then
    return false;
  end if;
  if p_status = 'concluido' and a.appointment_date > current_date + 1 then
    return false; -- não conclui atendimento futuro distante (pontos/avaliação)
  end if;
  -- Transições permitidas (correções de concluído/falta só pela dona)
  if not (
       (a.status in ('confirmado','aguardando_conferencia_pix')
          and p_status in ('confirmado','cancelado','falta','concluido'))
    or (v_role = 'owner' and a.status in ('concluido','falta')
          and p_status in ('confirmado','cancelado','falta','concluido'))
  ) then return false; end if;

  update public.appointments set
    status = p_status,
    completed_at = case when p_status='concluido' then now() else completed_at end,
    cancelled_at = case when p_status='cancelado' then now() else cancelled_at end,
    cancelled_by = case when p_status='cancelado' then v_role else cancelled_by end,
    cancel_reason = case when p_status='cancelado'
                    then 'Cancelado pelo salão no painel' else cancel_reason end,
    deposit_status = case
      when p_status='cancelado' and deposit_status='confirmado'
        then 'aguardando_reembolso_ou_retencao'
      else deposit_status end,
    updated_at = now()
  where id = a.id;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor, details)
  values (a.shop_id, a.id, 'status_' || p_status, v_role,
          jsonb_build_object('de', a.status, 'user_id', auth.uid()));
  return true;
end $$;

create or replace function public.owner_set_deposit(
  p_id uuid, p_action text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; v_role text; v_new text;
begin
  select * into a from public.appointments where id = p_id;
  if a.id is null then return false; end if;
  v_role := public.shop_role(a.shop_id);
  if v_role is null then return false; end if;
  -- Confirmar recebimento/reembolsar/reter: só dona (dinheiro).
  if p_action = 'confirmar' then
    if v_role <> 'owner' then return false; end if;
    perform public.expire_pending_deposits(a.shop_id);
    select * into a from public.appointments where id = p_id;
    if a.deposit_status <> 'aguardando_conferencia'
       or a.status <> 'aguardando_conferencia_pix' then return false; end if;
    v_new := 'confirmado';
  elsif p_action in ('reembolsar','reter') then
    if v_role <> 'owner' then return false; end if;
    if a.deposit_status not in ('confirmado','aguardando_reembolso_ou_retencao') then
      return false;
    end if;
    v_new := case p_action when 'reembolsar' then 'reembolsado' else 'retido' end;
  else
    return false;
  end if;
  update public.appointments set
    deposit_status = v_new,
    deposit_paid = (v_new = 'confirmado'),
    status = case when v_new='confirmado'
                   and status='aguardando_conferencia_pix'
                  then 'confirmado' else status end,
    updated_at = now()
  where id = a.id;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor)
  values (a.shop_id, a.id, 'sinal_' || v_new, v_role);
  return true;
end $$;

-- Valida config do salão (dona não quebra expediente/anti-spam sem querer)
create or replace function public.tg_validate_shop_config()
returns trigger language plpgsql set search_path = public, extensions as $$
declare c jsonb := coalesce(new.config,'{}'::jsonb);
begin
  if coalesce((c->>'open_hour')::int,8) not between 0 and 23
     or coalesce((c->>'close_hour')::int,19) not between 1 and 24
     or coalesce((c->>'close_hour')::int,19) <= coalesce((c->>'open_hour')::int,8)
     or coalesce((c->>'interval_minutes')::int,30) not in (10,15,20,30,40,60)
     or coalesce((c->>'deposit_percent')::numeric,20) not between 0 and 100
     or coalesce((c->>'cancel_min_hours')::int,4) not between 0 and 72
     or coalesce((c->>'max_future_per_phone')::int,3) not between 1 and 20
     or coalesce((c->>'max_created_per_hour_phone')::int,5) not between 1 and 50
     or coalesce((c->>'max_created_per_hour_shop')::int,30) not between 1 and 200 then
    raise exception 'config_invalida';
  end if;
  return new;
end $$;
drop trigger if exists shops_validate_config on public.shops;
create trigger shops_validate_config before insert or update of config on public.shops
  for each row execute function public.tg_validate_shop_config();

-- Dona regenera token de gestão (legado sem token / cliente trocou aparelho)
create or replace function public.owner_regenerate_token(p_id uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare a public.appointments; v_token text := encode(gen_random_bytes(32),'hex');
begin
  select * into a from public.appointments where id=p_id;
  if a.id is null or not public.is_shop_owner(a.shop_id) then return null; end if;
  update public.appointments
     set management_token_hash = encode(digest(v_token,'sha256'),'hex'), updated_at=now()
   where id=p_id;
  insert into public.appointment_audit (shop_id, appointment_id, action, actor, details)
  values (a.shop_id, a.id, 'token_regenerado', 'owner', jsonb_build_object('user_id', auth.uid()));
  return v_token;
end $$;

-- ---------------------------------------------------------------------
-- Pontos: crédito só na conclusão, estorno se desfizer a conclusão.
-- Remove o trigger antigo que somava pontos já no agendamento.
-- ---------------------------------------------------------------------
drop trigger if exists appointments_customer on public.appointments;
drop function if exists public.tg_appointment_customer();

create or replace function public.tg_appointment_loyalty()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare v_points int := greatest(0, floor(new.service_price / 5)::int);
begin
  if new.status = 'concluido' and old.status <> 'concluido'
     and not new.points_credited then
    insert into public.loyalty_ledger
      (shop_id, appointment_id, client_phone, entry_type, points)
    values (new.shop_id, new.id, new.client_phone, 'credito_conclusao', v_points)
    on conflict (appointment_id, entry_type) do nothing;
    if found then
      insert into public.customers (shop_id, name, phone, loyalty_points)
      values (new.shop_id, new.client_name, new.client_phone, v_points)
      on conflict (shop_id, phone) do update
        set loyalty_points = public.customers.loyalty_points + v_points,
            updated_at = now();
      new.loyalty_points := v_points;
      new.points_credited := true;
    end if;
  elsif old.status = 'concluido' and new.status <> 'concluido'
        and new.points_credited then
    insert into public.loyalty_ledger
      (shop_id, appointment_id, client_phone, entry_type, points)
    values (new.shop_id, new.id, new.client_phone, 'estorno', -new.loyalty_points)
    on conflict (appointment_id, entry_type) do nothing;
    if found then
      update public.customers
         set loyalty_points = greatest(0, loyalty_points - new.loyalty_points),
             updated_at = now()
       where shop_id = new.shop_id and phone = new.client_phone;
      new.points_credited := false;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists appointments_loyalty on public.appointments;
create trigger appointments_loyalty
  before update of status on public.appointments
  for each row execute function public.tg_appointment_loyalty();

-- ---------------------------------------------------------------------
-- Views públicas mínimas (janela curta, sem dado pessoal nem motivo)
-- ---------------------------------------------------------------------
drop view if exists public.busy_slots;
create view public.busy_slots
with (security_invoker = false) as
  select shop_id, professional_id, appointment_date, appointment_time,
         service_duration
    from public.appointments
   where (status = 'confirmado'
        or (status = 'aguardando_conferencia_pix'
            and created_at > now() - interval '24 hours'))
     and appointment_date between current_date - 1 and current_date + 60;

drop view if exists public.public_blocks;
create view public.public_blocks
with (security_invoker = false) as
  select shop_id, block_date, block_time, professional_id
    from public.schedule_blocks
   where block_date between current_date - 1 and current_date + 60;

-- ---------------------------------------------------------------------
-- RLS por papel + grants mínimos
-- ---------------------------------------------------------------------
alter table public.shops           enable row level security;
alter table public.shop_members    enable row level security;
alter table public.services        enable row level security;
alter table public.professionals   enable row level security;
alter table public.customers       enable row level security;
alter table public.appointments    enable row level security;
alter table public.schedule_blocks enable row level security;

-- Remove TODAS as políticas existentes nas tabelas do salão
-- (inclusive desconhecidas/legadas públicas) e recria só as abaixo.
do $$ declare pol record; begin
  for pol in select policyname, tablename from pg_policies
              where schemaname='public' and tablename in
                ('shops','shop_members','services','professionals',
                 'customers','appointments','schedule_blocks',
                 'appointment_audit','loyalty_ledger','rpc_attempts')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;
drop policy if exists shops_public_read on public.shops;
drop policy if exists services_public_read on public.services;
drop policy if exists professionals_public_read on public.professionals;
drop policy if exists blocks_public_read on public.schedule_blocks;
drop policy if exists appointments_public_insert on public.appointments;
drop policy if exists shops_member_all on public.shops;
drop policy if exists services_member_all on public.services;
drop policy if exists professionals_member_all on public.professionals;
drop policy if exists appointments_member_all on public.appointments;
drop policy if exists blocks_member_all on public.schedule_blocks;
drop policy if exists customers_member_all on public.customers;
drop policy if exists members_self_read on public.shop_members;
drop policy if exists shops_owner_update on public.shops;
drop policy if exists shops_member_read on public.shops;
drop policy if exists services_member_read on public.services;
drop policy if exists services_owner_write on public.services;
drop policy if exists services_owner_update on public.services;
drop policy if exists professionals_member_read on public.professionals;
drop policy if exists professionals_owner_write on public.professionals;
drop policy if exists professionals_owner_update on public.professionals;
drop policy if exists appointments_member_read on public.appointments;
drop policy if exists blocks_member_read on public.schedule_blocks;
drop policy if exists blocks_member_insert on public.schedule_blocks;
drop policy if exists blocks_owner_delete on public.schedule_blocks;
drop policy if exists customers_owner_read on public.customers;
drop policy if exists customers_owner_update on public.customers;
drop policy if exists audit_owner_read on public.appointment_audit;
drop policy if exists ledger_owner_read on public.loyalty_ledger;

-- Vitrine pública (colunas limitadas nos GRANTs abaixo)
create policy shops_public_read on public.shops
  for select to anon, authenticated using (active);
create policy services_public_read on public.services
  for select to anon, authenticated using (active);
create policy professionals_public_read on public.professionals
  for select to anon, authenticated using (active);

-- Salão: equipe lê o próprio; só a dona altera (nome/PIX/config)
create policy shops_member_read on public.shops
  for select to authenticated using (public.is_shop_member(id));
create policy shops_owner_update on public.shops
  for update to authenticated
  using (public.is_shop_owner(id)) with check (public.is_shop_owner(id));

-- Catálogo: equipe lê (inclusive inativos); só a dona cria/altera.
-- Apagar não é permitido pela API: desative (active=false).
create policy services_member_read on public.services
  for select to authenticated using (public.is_shop_member(shop_id));
create policy services_owner_write on public.services
  for insert to authenticated with check (public.is_shop_owner(shop_id));
create policy services_owner_update on public.services
  for update to authenticated
  using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));
create policy professionals_member_read on public.professionals
  for select to authenticated using (public.is_shop_member(shop_id));
create policy professionals_owner_write on public.professionals
  for insert to authenticated with check (public.is_shop_owner(shop_id));
create policy professionals_owner_update on public.professionals
  for update to authenticated
  using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));

-- Agenda: dona/equipe só LEEM direto; escrita só pelas RPCs do painel.
create policy appointments_member_read on public.appointments
  for select to authenticated using (public.is_shop_member(shop_id));

-- Bloqueios: equipe cria; só a dona apaga. Público vê public_blocks.
create policy blocks_member_read on public.schedule_blocks
  for select to authenticated using (public.is_shop_member(shop_id));
create policy blocks_member_insert on public.schedule_blocks
  for insert to authenticated with check (
    public.is_shop_member(shop_id)
    and (professional_id is null or exists (
      select 1 from public.professionals pr
       where pr.id = professional_id and pr.shop_id = schedule_blocks.shop_id)));
create policy blocks_owner_delete on public.schedule_blocks
  for delete to authenticated using (public.is_shop_owner(shop_id));

-- Clientes/pontos e auditoria: só a dona lê.
create policy customers_owner_read on public.customers
  for select to authenticated using (public.is_shop_owner(shop_id));
create policy customers_owner_update on public.customers
  for update to authenticated
  using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));
create policy audit_owner_read on public.appointment_audit
  for select to authenticated using (public.is_shop_owner(shop_id));
create policy ledger_owner_read on public.loyalty_ledger
  for select to authenticated using (public.is_shop_owner(shop_id));

-- Vínculos: cada usuária vê os próprios; dona vê os do salão dela.
-- Criar/remover vínculo continua só pelo SQL Editor (manual).
create policy members_self_read on public.shop_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_shop_owner(shop_id));

-- GRANTs: zera e concede o mínimo
revoke all on public.shops, public.services, public.professionals,
  public.customers, public.appointments, public.schedule_blocks,
  public.shop_members, public.appointment_audit, public.loyalty_ledger,
  public.rpc_attempts, public.busy_slots, public.public_blocks
  from public, anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select (id, slug, name, slogan, logo_url, phone, whatsapp,
              address, active)
  on public.shops to anon;
grant select (id, slug, name, slogan, logo_url, phone, whatsapp,
              address, pix_key, pix_receiver, config, active)
  on public.shops to authenticated;
grant update (name, slogan, logo_url, phone, whatsapp, address,
              pix_key, pix_receiver, config, active, updated_at)
  on public.shops to authenticated;  -- RLS: só dona; id/slug travados
grant select (id, shop_id, slug, name, category, price,
              duration_minutes, description, sort_order, active)
  on public.services to anon, authenticated;
grant select (id, shop_id, slug, name, role, specialties, rating,
              sort_order, active)
  on public.professionals to anon, authenticated;
grant insert, update on public.services, public.professionals
  to authenticated;                              -- RLS: só dona
grant select (id, shop_id, service_id, service_slug, service_name,
              service_price, service_duration, professional_id,
              professional_name, appointment_date, appointment_time,
              client_name, client_phone, payment_method, deposit_amount,
              deposit_paid, deposit_status, status, loyalty_points,
              review, cancelled_at, cancelled_by, cancel_reason,
              reviewed_at, completed_at, points_credited,
              created_at, updated_at)
  on public.appointments to authenticated;
  -- RLS: membro do salão. management_token_hash fica fora de propósito.
grant select, insert, delete on public.schedule_blocks to authenticated;
grant select, update on public.customers to authenticated;  -- RLS: dona
grant select on public.shop_members to authenticated;
grant select on public.appointment_audit, public.loyalty_ledger
  to authenticated;                              -- RLS: dona
grant select on public.busy_slots, public.public_blocks
  to anon, authenticated;
-- anon NÃO tem nenhum grant em appointments/customers/blocks:
-- criar agendamento só pela RPC abaixo.

-- Funções: helpers internos sem execute; RPCs públicas mínimas
revoke all on function public.normalize_br_phone(text) from public, anon, authenticated;
revoke all on function public.valid_br_phone(text) from public, anon, authenticated;
revoke all on function public.shop_role(uuid) from public, anon, authenticated;
revoke all on function public.is_shop_member(uuid) from public, anon, authenticated;
revoke all on function public.is_shop_owner(uuid) from public, anon, authenticated;
revoke all on function public.expire_pending_deposits(uuid) from public, anon, authenticated;
revoke all on function public.pick_professional(public.shops, public.services, text, date, time, uuid)
  from public, anon, authenticated;
revoke all on function public.appointment_by_token(uuid, text, text, text)
  from public, anon, authenticated;
revoke all on function public.tg_appointment_loyalty() from public, anon, authenticated;

grant execute on function public.is_shop_member(uuid) to authenticated;
grant execute on function public.is_shop_owner(uuid) to authenticated;
revoke all on function public.create_appointment(text,text,text,date,time,text,text,text,boolean) from public;
revoke all on function public.cancel_appointment(uuid,text,text) from public;
revoke all on function public.reschedule_appointment(uuid,text,text,date,time) from public;
revoke all on function public.review_appointment(uuid,text,text,int) from public;
revoke all on function public.owner_update_appointment(uuid,text) from public, anon;
revoke all on function public.owner_set_deposit(uuid,text) from public, anon;
revoke all on function public.owner_regenerate_token(uuid) from public, anon;
grant execute on function public.owner_regenerate_token(uuid) to authenticated;
grant execute on function public.create_appointment(
  text, text, text, date, time, text, text, text, boolean)
  to anon, authenticated;
grant execute on function public.cancel_appointment(uuid, text, text)
  to anon, authenticated;
grant execute on function public.reschedule_appointment(uuid, text, text, date, time)
  to anon, authenticated;
grant execute on function public.review_appointment(uuid, text, text, int)
  to anon, authenticated;
grant execute on function public.owner_update_appointment(uuid, text)
  to authenticated;
grant execute on function public.owner_set_deposit(uuid, text)
  to authenticated;

-- Remove as RPCs fracas antigas (id + telefone, sem token/prazo)
drop function if exists public.cancel_appointment(uuid, text);
drop function if exists public.reschedule_appointment(uuid, text, date, time);
drop function if exists public.review_appointment(uuid, text, int);

-- ---------------------------------------------------------------------
-- Conferência rápida (rode e confira os números):
-- select proname from pg_proc where pronamespace='public'::regnamespace
--   and proname like '%appointment%';
-- Deve listar create/cancel/reschedule/review/owner_* e NENHUMA
-- versão antiga de 2 argumentos.
-- ---------------------------------------------------------------------


-- Legado: liga profissional pelo nome quando houver correspondência exata
update public.appointments a set professional_id = pr.id
  from public.professionals pr
 where a.professional_id is null and pr.shop_id = a.shop_id
   and lower(pr.name) = lower(a.professional_name);

-- Conferência final que FALHA alto se sobrar permissão pública perigosa
do $$ begin
  if exists (select 1 from pg_policies where schemaname='public'
              and tablename in ('appointments','customers','schedule_blocks')
              and ('anon' = any(roles) or 'public' = any(roles))) then
    raise exception 'FALHA: politica publica restante em tabela sensivel do salao';
  end if;
end $$;
commit;

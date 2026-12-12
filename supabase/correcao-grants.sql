-- CORREÇÃO: permissões (GRANTs) das tabelas do salão.
-- Rode este arquivo inteiro no SQL Editor do projeto salao-beleza
-- se o agendamento der erro de permissão (código 42501).
-- Política RLS sozinha não basta: sem GRANT, a chave publishable
-- (papel anon) não consegue nem ler a vitrine nem inserir agendamento.
-- Pode rodar mais de uma vez, sem apagar nada.

grant usage on schema public to anon, authenticated;

-- Vitrine pública: leitura do salão, serviços, profissionais e bloqueios
grant select on public.shops, public.services, public.professionals,
  public.schedule_blocks to anon, authenticated;

-- Público cria agendamento (sem ler os dos outros: sem select aqui)
grant insert on public.appointments to anon, authenticated;

-- Dona logada: o RLS limita cada uma ao próprio salão (shop_members)
grant select, insert, update, delete on public.shops, public.services,
  public.professionals, public.appointments, public.schedule_blocks,
  public.customers to authenticated;
grant select on public.shop_members to authenticated;

grant select on public.busy_slots to anon, authenticated;
grant execute on function public.cancel_appointment(uuid, text) to anon, authenticated;
grant execute on function public.reschedule_appointment(uuid, text, date, time) to anon, authenticated;
grant execute on function public.review_appointment(uuid, text, int) to anon, authenticated;

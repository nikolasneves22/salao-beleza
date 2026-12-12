// Camada de dados do salão.
// Com Supabase configurado: agendamentos/bloqueios vão para o banco
// (multi-tenant por shop_id), horários ocupados vêm da view busy_slots
// (sem dados pessoais). O painel aceita o login combinado do config
// (chave pública, leitura limitada pelas políticas) e o login real da
// dona (Supabase Auth, acesso completo ao próprio salão).
// Sem Supabase: nada aqui é chamado e o app segue em demo local.
import { supabase, shopSlug } from "../lib/supabaseClient";

export type Booking = {
  id: string; serviceId: string; serviceName: string; price: number;
  duration: number; professional: string; date: string; time: string;
  client: string; phone: string; payment: string; depositPaid: boolean;
  status: "confirmado" | "cancelado" | "falta" | "concluido";
  points: number; review?: number;
};
export type Block = { id: string; date: string; time: string; reason: string };
export type BusySlot = { date: string; time: string; professional: string };

let shopIdCache: string | null = null;
const proIdByName = new Map<string, string>();
const serviceIdBySlug = new Map<string, string>();

const dbError = (context: string, error: any) => {
  console.error(context, error);
  const code = error?.code ? ` (código ${error.code})` : "";
  if (error?.code === "42501" || /row-level security|permission denied/i.test(error?.message ?? ""))
    return new Error(`O banco recusou o acesso${code}. Rode o arquivo supabase/correcao-grants.sql no SQL Editor do Supabase e tente de novo. O agendamento NÃO foi salvo.`);
  return new Error(`${context}${code}. O agendamento NÃO foi salvo no banco. Tente de novo; se continuar, fale com o salão no WhatsApp.`);
};

export async function getShopId(): Promise<string> {
  if (!supabase) throw new Error("Banco de dados não configurado neste site.");
  if (shopIdCache) return shopIdCache;
  const { data, error } = await supabase
    .from("shops").select("id").eq("slug", shopSlug).eq("active", true).single();
  if (error) throw dbError("Não foi possível localizar o salão no banco", error);
  if (!data) throw new Error(`Salão "${shopSlug}" não encontrado no banco (confira VITE_SHOP_SLUG). O agendamento NÃO foi salvo.`);
  shopIdCache = data.id as string;
  return shopIdCache;
}

async function loadCatalogIds(shopId: string) {
  if (!supabase || (proIdByName.size && serviceIdBySlug.size)) return;
  const [{ data: pros, error: e1 }, { data: svcs, error: e2 }] = await Promise.all([
    supabase.from("professionals").select("id,name").eq("shop_id", shopId),
    supabase.from("services").select("id,slug").eq("shop_id", shopId),
  ]);
  if (e1 || e2) throw dbError("Não foi possível ler serviços/profissionais do banco", e1 ?? e2);
  pros?.forEach((p: any) => proIdByName.set(p.name, p.id));
  svcs?.forEach((s: any) => serviceIdBySlug.set(s.slug, s.id));
}

/** Horários ocupados (sem nome/telefone) + bloqueios, para a tela pública. */
export async function fetchBusyAndBlocks(): Promise<{ busy: BusySlot[]; blocks: Block[] }> {
  if (!supabase) return { busy: [], blocks: [] };
  const shopId = await getShopId();
  const [{ data: busy, error: e1 }, { data: blocks, error: e2 }] = await Promise.all([
    supabase.from("busy_slots")
      .select("professional_name,appointment_date,appointment_time")
      .eq("shop_id", shopId),
    supabase.from("schedule_blocks")
      .select("id,block_date,block_time,reason").eq("shop_id", shopId),
  ]);
  if (e1 || e2) throw dbError("Não foi possível ler os horários do banco", e1 ?? e2);
  return {
    busy: (busy ?? []).map((b: any) => ({
      date: b.appointment_date,
      time: String(b.appointment_time).slice(0, 5),
      professional: b.professional_name,
    })),
    blocks: (blocks ?? []).map((b: any) => ({
      id: b.id, date: b.block_date,
      time: b.block_time ? String(b.block_time).slice(0, 5) : "dia todo",
      reason: b.reason,
    })),
  };
}

/** Cria o agendamento no banco e devolve o registro com o id real.
 *  IMPORTANTE: NÃO usar .insert(...).select() aqui. O público tem
 *  permissão de INSERT em appointments, mas não de SELECT (para não
 *  ler agendamento dos outros). Pedir a linha de volta (RETURNING)
 *  faz o RLS recusar o insert inteiro e nada é gravado. Por isso o
 *  id é gerado aqui e o insert vai sem retorno. */
export async function createAppointment(b: Booking, depositAmount: number): Promise<Booking> {
  if (!supabase) throw new Error("Banco de dados não configurado neste site. O agendamento NÃO foi salvo.");
  const shopId = await getShopId();
  await loadCatalogIds(shopId);
  const id = crypto.randomUUID();
  const { error } = await supabase.from("appointments").insert({
    id,
    shop_id: shopId,
    service_id: serviceIdBySlug.get(b.serviceId) ?? null,
    service_slug: b.serviceId,
    service_name: b.serviceName,
    service_price: b.price,
    service_duration: b.duration,
    professional_id: proIdByName.get(b.professional) ?? null,
    professional_name: b.professional,
    appointment_date: b.date,
    appointment_time: b.time,
    client_name: b.client,
    client_phone: b.phone.replace(/\D/g, ""),
    payment_method: b.payment,
    deposit_amount: b.depositPaid ? depositAmount : 0,
    deposit_paid: b.depositPaid,
    status: "confirmado",
    loyalty_points: b.points,
  });
  if (error) {
    if (error.code === "23505") throw new Error("Esse horário acabou de ser ocupado. Escolha outro, por favor.");
    throw dbError("Não foi possível salvar o agendamento no banco", error);
  }
  return { ...b, id };
}

// Ações da cliente sobre o próprio agendamento (id + telefone, via RPC)
export async function cancelAppointment(id: string, phone: string) {
  if (!supabase) return true;
  const { data, error } = await supabase.rpc("cancel_appointment", { p_id: id, p_phone: phone });
  return !error && data === true;
}
export async function rescheduleAppointment(id: string, phone: string, date: string, time: string) {
  if (!supabase) return true;
  const { data, error } = await supabase.rpc("reschedule_appointment",
    { p_id: id, p_phone: phone, p_date: date, p_time: time });
  return !error && data === true;
}
export async function reviewAppointment(id: string, phone: string, review: number) {
  if (!supabase) return true;
  const { data, error } = await supabase.rpc("review_appointment",
    { p_id: id, p_phone: phone, p_review: review });
  return !error && data === true;
}

// ---- Painel da dona ----
// Login real (Supabase Auth): RLS limita ao próprio salão.
// Login combinado do config: entra sem sessão Auth, só com a chave
// pública; as políticas existentes NÃO deixam a chave pública ler a
// agenda (nome/telefone das clientes), atualizar status nem criar/
// apagar bloqueios. Bloqueios são leitura pública e carregam normal.
export async function ownerSignIn(email: string, password: string) {
  if (!supabase) return { ok: false, error: "Supabase não configurado." };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return error
    ? { ok: false, error: "E-mail ou senha incorretos." }
    : { ok: true, error: "" };
}
export async function ownerSignOut() { await supabase?.auth.signOut(); }
export async function ownerSession() {
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

const rowToBooking = (r: any): Booking => ({
  id: r.id, serviceId: r.service_slug ?? "", serviceName: r.service_name,
  price: Number(r.service_price), duration: r.service_duration,
  professional: r.professional_name, date: r.appointment_date,
  time: String(r.appointment_time).slice(0, 5), client: r.client_name,
  phone: r.client_phone, payment: r.payment_method,
  depositPaid: r.deposit_paid, status: r.status,
  points: r.loyalty_points ?? 0, review: r.review ?? undefined,
});

export async function fetchOwnerData(): Promise<{ bookings: Booking[] | null; blocks: Block[]; agendaError: string }> {
  if (!supabase) return { bookings: [], blocks: [], agendaError: "" };
  const shopId = await getShopId();
  const [{ data: appts, error: e1 }, { data: blocks, error: e2 }] = await Promise.all([
    supabase.from("appointments").select("*").eq("shop_id", shopId)
      .order("appointment_date").order("appointment_time"),
    supabase.from("schedule_blocks").select("*").eq("shop_id", shopId),
  ]);
  // Agenda sem permissão neste login (login combinado/chave pública):
  // não quebra o painel; devolve bookings=null para a tela manter os
  // agendamentos do aparelho e avisar. Bloqueios carregam normalmente.
  return {
    bookings: e1 ? null : (appts ?? []).map(rowToBooking),
    blocks: e2 ? [] : (blocks ?? []).map((b: any) => ({
      id: b.id, date: b.block_date,
      time: b.block_time ? String(b.block_time).slice(0, 5) : "dia todo",
      reason: b.reason,
    })),
    agendaError: e1 ? (e1.message ?? "sem permissão") : "",
  };
}

const ownerError = (context: string, error: any) => {
  console.error(context, error);
  if (error?.code === "42501" || /row-level security|permission denied/i.test(error?.message ?? ""))
    return new Error(`${context}: este login não tem permissão no banco. Entre com o e-mail da dona.`);
  return new Error(`${context}. Tente de novo.`);
};

export async function updateAppointmentStatus(id: string, status: Booking["status"]) {
  if (!supabase) return;
  const { error } = await supabase.from("appointments")
    .update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw ownerError("Não foi possível atualizar o agendamento no banco", error);
}
export async function createBlock(block: Block): Promise<Block> {
  if (!supabase) return block;
  const shopId = await getShopId();
  const id = crypto.randomUUID();
  const { error } = await supabase.from("schedule_blocks").insert({
    id, shop_id: shopId, block_date: block.date,
    block_time: block.time === "dia todo" ? null : block.time,
    reason: block.reason,
  });
  if (error) throw ownerError("Não foi possível criar o bloqueio no banco", error);
  return { ...block, id };
}
export async function deleteBlock(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("schedule_blocks").delete().eq("id", id);
  if (error) throw ownerError("Não foi possível remover o bloqueio no banco", error);
}

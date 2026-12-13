// Camada de dados do salão (correção de segurança 13/12/2026).
// Com Supabase configurado:
// * Criar agendamento SÓ pela RPC create_appointment — o servidor
//   valida e decide preço/duração/status; o navegador não insere
//   direto na tabela nem declara sinal pago/pontos/avaliação.
// * Cancelar/remarcar/avaliar só com o token do agendamento +
//   telefone, via RPC (prazo e regras no banco).
// * Horários ocupados/bloqueios vêm de views mínimas (busy_slots /
//   public_blocks), sem nome, telefone ou motivo, janela de 60 dias.
// * Painel: login real da dona/equipe (Supabase Auth) lê a agenda do
//   próprio salão e muda status/sinal por RPC com papel checado.
//   O login simples de demonstração não tem sessão no banco: não lê
//   agenda completa nem altera nada (RLS), só mostra a demo local.
// Sem Supabase: nada aqui é chamado e o app segue em demo local.
import { supabase, shopSlug } from "../lib/supabaseClient";

export type BookingStatus =
  | "aguardando_conferencia_pix" | "confirmado" | "cancelado"
  | "falta" | "concluido" | "expirado";
export type DepositStatus =
  | "nao_solicitado" | "aguardando_conferencia" | "confirmado"
  | "aguardando_reembolso_ou_retencao" | "reembolsado" | "retido"
  | "expirado_sem_conferencia";

export type Booking = {
  id: string; serviceId: string; serviceName: string; price: number;
  duration: number; professional: string; professionalId?: string;
  date: string; time: string;
  client: string; phone: string; payment: string;
  depositPaid: boolean; depositAmount?: number;
  depositStatus?: DepositStatus;
  status: BookingStatus;
  points: number; review?: number;
  /** Token de gestão (cancelar/remarcar/avaliar). Só existe no
   *  aparelho de quem agendou; no banco fica só o hash. */
  token?: string;
};
export type Block = { id: string; date: string; time: string; reason?: string; professionalId?: string | null; professional?: string };
export type BusySlot = {
  date: string; time: string; duration: number;
  professionalId: string | null; professional: string;
};

export const statusLabel = (b: Booking): string =>
  b.status === "aguardando_conferencia_pix"
    ? "Reserva recebida — aguardando conferência do sinal PIX pelo salão"
    : b.status === "confirmado" ? "Confirmado"
    : b.status === "cancelado" ? "Cancelado"
    : b.status === "falta" ? "Falta"
    : b.status === "concluido" ? "Concluído"
    : "Expirado (sinal não conferido no prazo)";

export const depositLabel = (b: Booking): string =>
  b.depositStatus === "aguardando_conferencia"
    ? `sinal PIX de ${(b.depositAmount ?? 0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})} aguardando conferência do salão`
    : b.depositStatus === "confirmado" ? "sinal PIX conferido pelo salão"
    : b.depositStatus === "aguardando_reembolso_ou_retencao"
      ? "sinal aguardando definição de reembolso/retenção pelo salão"
    : b.depositStatus === "reembolsado" ? "sinal reembolsado"
    : b.depositStatus === "retido" ? "sinal retido conforme as regras de cancelamento"
    : "";

// Erros: mensagem genérica para a cliente, sem detalhe interno.
// No console vai só o código, nunca o erro completo (pode conter dado).
const friendlyRpc: Record<string, string> = {
  horario_indisponivel: "Esse horário não está mais livre para essa profissional. Escolha outro, por favor.",
  horario_bloqueado: "Esse horário está bloqueado pelo salão (folga). Escolha outro, por favor.",
  salao_fechado_nesse_dia: "O salão não abre nesse dia. Escolha outra data.",
  fora_do_expediente: "Esse horário está fora do expediente do salão.",
  horario_no_passado: "Esse horário já passou ou está muito perto. Escolha um horário mais tarde.",
  data_fora_da_janela: "Escolha uma data dentro dos próximos 60 dias.",
  nome_invalido: "Confira seu nome (mínimo 2 letras).",
  telefone_invalido: "Confira seu WhatsApp: DDD + número, ex.: (38) 99999-9999.",
  limite_agendamentos_telefone: "Você já tem o máximo de horários futuros nesse WhatsApp. Cancele um em Meus horários ou fale com o salão.",
  muitas_tentativas: "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.",
  servico_invalido: "Esse serviço não está disponível para agendamento online. Fale com o salão no WhatsApp.",
  profissional_invalida: "Essa profissional não está disponível. Escolha outra opção.",
  salao_invalido: "Não foi possível localizar o salão. Fale com o salão no WhatsApp.",
  pagamento_invalido: "Escolha uma forma de pagamento válida.",
};

const dbError = (context: string, error: any) => {
  console.error(context, error?.code ?? "sem código");
  const msg = String(error?.message ?? "");
  for (const [code, text] of Object.entries(friendlyRpc))
    if (msg.includes(code)) return new Error(text);
  if (error?.code === "PGRST202" || /function .* does not exist/i.test(msg))
    return new Error("O sistema de agendamento está sendo atualizado. Tente de novo em alguns minutos ou fale com o salão no WhatsApp. Nada foi salvo.");
  return new Error("Não foi possível concluir agora. Nada foi salvo — tente de novo; se continuar, fale com o salão no WhatsApp.");
};

let shopIdCache: string | null = null;
const proNameById = new Map<string, string>();
const proSlugById = new Map<string, string>();

export async function getShopId(): Promise<string> {
  if (!supabase) throw new Error("Banco de dados não configurado neste site.");
  if (shopIdCache) return shopIdCache;
  const { data, error } = await supabase
    .from("shops").select("id").eq("slug", shopSlug).eq("active", true).single();
  if (error || !data) throw dbError("localizar salão", error);
  shopIdCache = data.id as string;
  return shopIdCache;
}

const isoDay = (offset: number) => {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
};

/** Horários ocupados (sem dados pessoais) + bloqueios públicos. */
export async function fetchBusyAndBlocks(): Promise<{ busy: BusySlot[]; blocks: Block[] }> {
  if (!supabase) return { busy: [], blocks: [] };
  const shopId = await getShopId();
  const [busyRes, blocksRes, prosRes] = await Promise.all([
    supabase.from("busy_slots")
      .select("professional_id,appointment_date,appointment_time,service_duration")
      .eq("shop_id", shopId)
      .gte("appointment_date", isoDay(0)).lte("appointment_date", isoDay(60)),
    supabase.from("public_blocks")
      .select("block_date,block_time,professional_id")
      .eq("shop_id", shopId)
      .gte("block_date", isoDay(0)).lte("block_date", isoDay(60)),
    supabase.from("professionals").select("id,name,slug")
      .eq("shop_id", shopId).eq("active", true),
  ]);
  if (busyRes.error || blocksRes.error || prosRes.error)
    throw dbError("ler horários", busyRes.error ?? blocksRes.error ?? prosRes.error);
  (prosRes.data ?? []).forEach((p: any) => { proNameById.set(p.id, p.name); proSlugById.set(p.id, p.slug); });
  return {
    busy: (busyRes.data ?? []).map((b: any) => ({
      date: b.appointment_date,
      time: String(b.appointment_time).slice(0, 5),
      duration: b.service_duration ?? 30,
      professionalId: proSlugById.get(b.professional_id) ?? b.professional_id,
      professional: proNameById.get(b.professional_id) ?? "",
    })),
    blocks: (blocksRes.data ?? []).map((b: any) => ({
      id: `${b.block_date}-${b.block_time ?? "dia"}-${b.professional_id ?? "salao"}`,
      date: b.block_date,
      time: b.block_time ? String(b.block_time).slice(0, 5) : "dia todo",
      professionalId: b.professional_id ? (proSlugById.get(b.professional_id) ?? b.professional_id) : null,
      professional: b.professional_id ? proNameById.get(b.professional_id) : undefined,
    })),
  };
}

/** Cria o agendamento pela RPC única. O servidor devolve preço,
 *  duração, profissional real, status e o token de gestão. */
export async function createAppointment(
  b: Booking, depositRequested: boolean,
): Promise<Booking> {
  if (!supabase) throw new Error("Banco de dados não configurado neste site. O agendamento NÃO foi salvo.");
  const { data, error } = await supabase.rpc("create_appointment", {
    p_shop_slug: shopSlug,
    p_service_slug: b.serviceId,
    p_professional_slug: b.professionalId ?? "any",
    p_date: b.date,
    p_time: b.time,
    p_client_name: b.client,
    p_client_phone: b.phone,
    p_payment_method: b.payment,
    p_deposit_requested: depositRequested,
  });
  if (error) throw dbError("criar agendamento", error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw dbError("criar agendamento", null);
  return {
    ...b,
    professionalId: [...proSlugById.entries()].find(([, slug]) =>
      proNameById.get([...proSlugById.keys()].find(id => proSlugById.get(id) === slug) ?? "") === row.professional_name)?.[1] ?? b.professionalId,
    id: row.id,
    token: row.management_token,
    status: row.status,
    serviceName: row.service_name,
    price: Number(row.service_price),
    duration: row.service_duration,
    professional: row.professional_name,
    depositAmount: Number(row.deposit_amount ?? 0),
    depositStatus: row.deposit_status,
    depositPaid: false, // nunca autodeclarado; só após conferência
    points: 0,          // pontos só após atendimento concluído
  };
}

// Ações da cliente sobre o próprio agendamento (token + telefone)
const tokenError = () =>
  new Error("Não foi possível validar este agendamento neste aparelho. Fale com o salão no WhatsApp para cancelar, remarcar ou avaliar.");

export async function cancelAppointment(b: Booking): Promise<boolean> {
  if (!supabase) return true;
  if (!b.token) throw tokenError();
  const { data, error } = await supabase.rpc("cancel_appointment",
    { p_id: b.id, p_token: b.token, p_phone: b.phone });
  if (error) throw dbError("cancelar", error);
  return data === true;
}
export async function rescheduleAppointment(b: Booking, date: string, time: string): Promise<boolean> {
  if (!supabase) return true;
  if (!b.token) throw tokenError();
  const { data, error } = await supabase.rpc("reschedule_appointment",
    { p_id: b.id, p_token: b.token, p_phone: b.phone, p_date: date, p_time: time });
  if (error) throw dbError("remarcar", error);
  return data === true;
}
export async function reviewAppointment(b: Booking, review: number): Promise<boolean> {
  if (!supabase) return true;
  if (!b.token) throw tokenError();
  const { data, error } = await supabase.rpc("review_appointment",
    { p_id: b.id, p_token: b.token, p_phone: b.phone, p_review: review });
  if (error) throw dbError("avaliar", error);
  return data === true;
}

// ---- Painel da dona/equipe (login real, Supabase Auth) ----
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
  depositPaid: r.deposit_paid, depositAmount: Number(r.deposit_amount ?? 0),
  depositStatus: r.deposit_status, status: r.status,
  points: r.loyalty_points ?? 0, review: r.review ?? undefined,
});

const OWNER_COLUMNS =
  "id,service_slug,service_name,service_price,service_duration," +
  "professional_name,appointment_date,appointment_time,client_name," +
  "client_phone,payment_method,deposit_amount,deposit_paid," +
  "deposit_status,status,loyalty_points,review";

/** Agenda do painel: janela limitada e colunas necessárias.
 *  Sem permissão (login de demonstração): bookings=null e a tela
 *  mantém só a demo local, avisando. */
export async function fetchOwnerData(): Promise<{ bookings: Booking[] | null; blocks: Block[]; agendaError: string }> {
  if (!supabase) return { bookings: [], blocks: [], agendaError: "" };
  const shopId = await getShopId();
  const prosRes = await supabase.from("professionals").select("id,name,slug")
    .eq("shop_id", shopId);
  (prosRes.data ?? []).forEach((p: any) => { proNameById.set(p.id, p.name); proSlugById.set(p.id, p.slug); });
  const [apptsRes, blocksRes] = await Promise.all([
    supabase.from("appointments").select(OWNER_COLUMNS).eq("shop_id", shopId)
      .gte("appointment_date", isoDay(-60)).lte("appointment_date", isoDay(90))
      .order("appointment_date").order("appointment_time").limit(1000),
    supabase.from("schedule_blocks")
      .select("id,block_date,block_time,reason,professional_id").eq("shop_id", shopId)
      .gte("block_date", isoDay(-7)).lte("block_date", isoDay(90)),
  ]);
  let blocks: Block[] = [];
  if (!blocksRes.error) {
    blocks = (blocksRes.data ?? []).map((b: any) => ({
      id: b.id, date: b.block_date,
      time: b.block_time ? String(b.block_time).slice(0, 5) : "dia todo",
      reason: b.reason,
      professionalId: b.professional_id ? (proSlugById.get(b.professional_id) ?? b.professional_id) : null,
      professional: b.professional_id ? proNameById.get(b.professional_id) : undefined,
    }));
  } else {
    // Login de demonstração: bloqueios públicos (sem motivo)
    try { blocks = (await fetchBusyAndBlocks()).blocks; } catch { blocks = []; }
  }
  return {
    bookings: apptsRes.error ? null : (apptsRes.data ?? []).map(rowToBooking),
    blocks,
    agendaError: apptsRes.error ? "sem permissão neste login" : "",
  };
}

const ownerError = (context: string, error: any) => {
  console.error(context, error?.code ?? "sem código");
  return new Error(`${context}. Entre com o e-mail da dona/equipe e tente de novo; se continuar, confira as permissões no Supabase.`);
};

export async function updateAppointmentStatus(id: string, status: BookingStatus) {
  if (!supabase) return;
  const { data, error } = await supabase.rpc("owner_update_appointment",
    { p_id: id, p_status: status });
  if (error || data !== true)
    throw ownerError("Não foi possível atualizar o agendamento", error);
}

/** action: 'confirmar' (dona/equipe) | 'reembolsar' | 'reter' (só dona) */
export async function setDeposit(id: string, action: "confirmar" | "reembolsar" | "reter") {
  if (!supabase) return;
  const { data, error } = await supabase.rpc("owner_set_deposit",
    { p_id: id, p_action: action });
  if (error || data !== true)
    throw ownerError("Não foi possível atualizar o sinal PIX", error);
}

export async function createBlock(block: Block): Promise<Block> {
  if (!supabase) return block;
  const shopId = await getShopId();
  const id = crypto.randomUUID();
  let professionalId: string | null = null;
  if (block.professionalId) {
    const { data: pro, error: proErr } = await supabase.from("professionals")
      .select("id").eq("shop_id", shopId).eq("slug", block.professionalId).single();
    if (proErr || !pro) throw ownerError("Profissional do bloqueio não encontrada no banco", proErr);
    professionalId = pro.id;
  }
  const { error } = await supabase.from("schedule_blocks").insert({
    id, shop_id: shopId, professional_id: professionalId, block_date: block.date,
    block_time: block.time === "dia todo" ? null : block.time,
    reason: (block.reason ?? "Folga").slice(0, 120),
  });
  if (error) throw new Error(error.code === "23505" ? "Esse bloqueio já existe para essa data/horário." : "Não foi possível criar o bloqueio. Entre com o e-mail da dona/equipe e tente de novo.");
  return { ...block, id };
}
export async function deleteBlock(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("schedule_blocks").delete().eq("id", id);
  if (error) throw ownerError("Não foi possível remover o bloqueio (só a dona apaga bloqueios)", error);
}

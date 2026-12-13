import { useEffect, useMemo, useState } from "react";
import InstallApp from "./components/InstallApp";
import { salonConfig as C, categories, services, professionals, gallery, money, effectivePrice, type Service } from "./config/salonConfig";
import { isSupabaseConfigured, supabaseConfigError } from "./lib/supabaseClient";
import { fetchBusyAndBlocks, createAppointment, cancelAppointment, rescheduleAppointment, reviewAppointment,
  ownerSignIn, ownerSignOut, ownerSession, fetchOwnerData, updateAppointmentStatus, setDeposit, createBlock, deleteBlock,
  statusLabel, depositLabel,
  type Booking, type Block, type BusySlot } from "./services/salonService";
// Correção de segurança 13/12/2026:
// * Agenda completa da dona NUNCA é salva no aparelho (só memória).
// * "Meus horários": cache mínimo dos agendamentos feitos NESTE
//   aparelho (com o token de gestão), com expiração automática.
// * Logout limpa dados pessoais do aparelho.
// * Sinal PIX nasce "aguardando conferência" — nunca "pago" por
//   autodeclaração. Pontos só após atendimento concluído.
const MY_KEY = "salao-meus-horarios-v2";
const OLD_KEYS = ["salao-bookings", "salao-blocks", "salao-promo"];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const fmtDate = (s: string) => new Date(s + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
const digits = (s: string) => s.replace(/\D/g, "");
export const validBrPhone = (s: string) => {
  let d = digits(s);
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return /^[1-9][0-9](9[0-9]{8}|[2-5][0-9]{7})$/.test(d);
};
const startOf = (b: Booking) => new Date(`${b.date}T${b.time}:00`);
const isLocalHost = ["localhost","127.0.0.1",""].includes(window.location.hostname);
export const bookingBlockedInProduction = !isLocalHost && !isSupabaseConfigured;
const canManage = (b: Booking) =>
  (b.status === "confirmado" || b.status === "aguardando_conferencia_pix") &&
  startOf(b).getTime() - Date.now() >= C.cancellation.minHours * 3600_000;

function loadMine(): Booking[] {
  try {
    OLD_KEYS.forEach(k => localStorage.removeItem(k)); // limpa formato antigo
    const raw = localStorage.getItem(MY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as Booking[];
    const cutoff = Date.now() - 30 * 864e5; // some 30 dias após o horário
    const kept = list.filter(b => startOf(b).getTime() > cutoff).slice(0, 20);
    if (kept.length !== list.length) saveMine(kept); // apaga vencido do aparelho
    return kept;
  } catch { return []; }
}
function saveMine(list: Booking[]) {
  try {
    const minimal = list.slice(0, 20).map(b => ({
      id: b.id, serviceId: b.serviceId, serviceName: b.serviceName,
      price: b.price, duration: b.duration, professional: b.professional,
      professionalId: b.professionalId, date: b.date, time: b.time,
      client: b.client, phone: b.phone, payment: b.payment,
      depositPaid: b.depositPaid, depositAmount: b.depositAmount,
      depositStatus: b.depositStatus, status: b.status,
      points: b.points, review: b.review, token: b.token,
    }));
    localStorage.setItem(MY_KEY, JSON.stringify(minimal));
  } catch { /* aparelho sem espaço: segue sem cache */ }
}

type View = "home" | "book" | "mine" | "admin" | "legal";
const viewFromHash = (): View => { const h = window.location.hash.replace("#", "").toLowerCase();
  return h === "painel" || h === "admin" ? "admin" : h === "agendar" ? "book"
    : h === "meus-horarios" ? "mine" : h === "privacidade" || h === "termos" ? "legal" : "home"; };
const hashFor = (v: View) => v === "admin" ? "#painel" : v === "book" ? "#agendar"
  : v === "mine" ? "#meus-horarios" : v === "legal" ? "#privacidade" : "#inicio";

export default function App() {
  const [view, setView] = useState<View>(() => viewFromHash());
  const go = (v: View) => { setView(v);
    if (window.location.hash !== hashFor(v)) history.pushState(null, "", hashFor(v));
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }); };
  useEffect(() => { const onHash = () => { setView(viewFromHash()); window.scrollTo({ top: 0 }); };
    window.addEventListener("hashchange", onHash); return () => window.removeEventListener("hashchange", onHash); }, []);
  const [cat, setCat] = useState("Todos");
  const [search, setSearch] = useState("");
  const [mine, setMineState] = useState<Booking[]>(loadMine);
  const setMine = (list: Booking[]) => { setMineState(list); saveMine(list); };
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [promo, setPromo] = useState(C.promotion);
  const [busy, setBusy] = useState<BusySlot[]>([]);
  const [dbError, setDbError] = useState(supabaseConfigError ?? "");
  useEffect(() => { if (isSupabaseConfigured) fetchBusyAndBlocks()
    .then(({ busy, blocks }) => { setBusy(busy); setBlocks(blocks); })
    .catch((e: any) => setDbError(e?.message || "Não foi possível conectar ao banco de dados.")); }, []);
  const [toast, setToast] = useState("");
  const notify = (m: string) => { setToast(m); setTimeout(() => setToast(""), 4500); };
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const filtered = services.filter(s => (cat === "Todos" || s.category === cat) && norm(s.name + s.desc).includes(norm(search)));
  const priceTag = (s: Service) => effectivePrice(s) < s.price
    ? <span><s className="oldPrice">{money(s.price)}</s> <strong>{money(effectivePrice(s))}</strong></span>
    : <strong>{money(s.price)}</strong>;

  return <div className="app">
    <a className="skipLink" href="#conteudo">Pular para o conteúdo</a>
    <header className="top">
      <button type="button" className="brand" onClick={() => go("home")} aria-label={`${C.name} — início`}>
        <img className="logoImg" src="/icons/logo-salao.png" alt="" aria-hidden="true" />
        <span><strong>{C.name}</strong><span className="brandSlogan">{C.slogan}</span></span>
      </button>
      <nav aria-label="Principal">
        <button className={view === "home" ? "on" : ""} aria-current={view === "home" ? "page" : undefined} onClick={() => go("home")}>Início</button>
        <button className={view === "book" ? "on" : ""} aria-current={view === "book" ? "page" : undefined} onClick={() => go("book")}>Agendar</button>
        <button className={view === "mine" ? "on" : ""} aria-current={view === "mine" ? "page" : undefined} onClick={() => go("mine")}>Meus horários</button>
        <button className={view === "admin" ? "on" : ""} aria-current={view === "admin" ? "page" : undefined} onClick={() => go("admin")}>Painel da dona</button>
      </nav>
    </header>
    {toast && <div className="toast" role="status">{toast}</div>}
    <InstallApp />
    {dbError && <div className="dbAlert" role="alert">⚠️ {dbError}</div>}
    {bookingBlockedInProduction && <div className="dbAlert" role="alert">Agendamento online temporariamente indisponível: banco de dados não configurado neste site. Nada será reservado só neste aparelho. Fale com o salão no WhatsApp.</div>}
    {!isSupabaseConfigured && !supabaseConfigError && isLocalHost && <div className="demoAlert">Modo demonstração local: agendamentos ficam salvos só neste aparelho, sem banco de dados.</div>}
    {C.isDemo && isSupabaseConfigured && <div className="demoAlert">Site de demonstração: nome, equipe, galeria e endereço são ilustrativos.</div>}
    <main id="conteudo">
    {view === "home" && <>
      <section className="hero">
        <div><p className="eyebrow">{C.city} · Agendamento online em 1 minuto</p>
        <h1>Sua beleza,<br /><em>no seu tempo.</em></h1>
        <p>Unha, cabelo, maquiagem, sobrancelha, cílios, depilação e estética — escolha o serviço, a profissional e o horário, sem precisar ligar.</p>
        <div className="heroBtns"><button className="btn" onClick={() => go("book")}>Agendar agora</button>
        <a className="btn ghost" href={`https://wa.me/${C.whatsapp}`} target="_blank" rel="noopener noreferrer">WhatsApp {C.whatsappDisplay}</a></div>
        <div className="stats"><span><b>+30</b> serviços</span><span><b>Seg–Sáb</b> 8h às 19h</span><span><b>Online</b> sem ligar</span></div></div>
        <div className="heroCard"><div className="heroArt" aria-hidden="true">✿</div><strong>Tendências 2026</strong><p>Cat eye, cromado, balayage natural, brow lamination suave e make glow — já no catálogo.</p></div>
      </section>
      {promo.active && <section className="promo"><strong>{promo.title}</strong>
        <span>{promo.text}<small className="promoCond">{promo.conditions}</small></span>
        <button className="btn small" onClick={() => go("book")}>Aproveitar</button></section>}
      <section className="section"><h2>Serviços</h2>
        <label className="srOnly" htmlFor="busca-servico">Buscar serviço</label>
        <input id="busca-servico" className="search" placeholder="Buscar serviço... ex: balayage, gel, noiva" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="chips" role="group" aria-label="Categorias">{categories.map(c =>
          <button key={c} className={cat === c ? "chip on" : "chip"} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}</div>
        <div className="grid">{filtered.map(s => <article key={s.id} className="card">
          <div className="thumb" style={{ background: s.gradient }} aria-hidden="true"><span>{s.icon}</span>{s.tag && <b>{s.tag}</b>}</div>
          <div className="cardBody"><small>{s.category} · {s.duration} min</small><h3>{s.name}</h3><p>{s.desc}</p>
          <div className="row">{priceTag(s)}<button className="btn small" onClick={() => { sessionStorage.setItem("preService", s.id); go("book"); }}>Agendar</button></div></div>
        </article>)}</div>
      </section>
      <section className="section"><h2>Nossa equipe</h2><div className="grid pros">
        {professionals.slice(1).map(p => <article key={p.id} className="pro">
          <div className="avatar" style={{ background: p.gradient }} aria-hidden="true">{p.name[0]}</div>
          <h3>{p.name}</h3><p>{p.role}</p><span>{p.specialties.join(" · ")}</span></article>)}
      </div></section>
      <section className="section"><h2>Galeria {C.isDemo ? "(exemplos ilustrativos da demonstração)" : "de trabalhos"}</h2><div className="gallery">
        {gallery.map(g => <figure key={g.label} style={{ background: g.gradient }}><span aria-hidden="true">✦</span><figcaption>{g.label}</figcaption></figure>)}
      </div></section>
      <section className="club"><div><p className="eyebrow">Assinatura mensal</p><h2>{C.club.name}</h2>
        <ul>{C.club.perks.map(p => <li key={p}>✓ {p}</li>)}</ul>
        <button type="button" className="link light" onClick={() => go("legal")}>Regras do clube e dos pontos</button></div>
        <div className="clubPrice"><span>por apenas</span><strong>{money(C.club.price)}<small>/mês</small></strong>
        <a className="btn" href={`https://wa.me/${C.whatsapp}?text=${encodeURIComponent("Quero entrar no " + C.club.name)}`} target="_blank" rel="noopener noreferrer">Quero assinar</a>
        <p>Fidelidade: pontos creditados após o atendimento concluído. {C.loyalty.redeemPoints} pontos = {money(C.loyalty.redeemValue)} OFF.</p></div>
      </section>
    </>}
    {view === "book" && <BookingFlow dbError={dbError} mine={mine} blocks={blocks} busy={busy} goLegal={() => go("legal")} onDone={async (b, depositRequested) => {
      if (supabaseConfigError) throw new Error(supabaseConfigError);
      if (bookingBlockedInProduction) throw new Error("Agendamento indisponível: banco não configurado. Nada foi salvo.");
      const saved = isSupabaseConfigured ? await createAppointment(b, depositRequested) : b;
      setMine([saved, ...mine]);
      if (isSupabaseConfigured) setBusy([...busy, { date: saved.date, time: saved.time, duration: saved.duration, professionalId: null, professional: saved.professional }]);
      notify(saved.status === "aguardando_conferencia_pix"
        ? "Reserva recebida! Falta o salão conferir o sinal PIX — envie o comprovante no WhatsApp."
        : "Agendamento confirmado! Te esperamos 💅");
      go("mine");
    }} />}
    {view === "mine" && <Mine mine={mine} setMine={setMine} blocks={blocks} busy={busy} notify={notify} />}
    {view === "admin" && <Admin demoBookings={mine} blocks={blocks} setBlocks={setBlocks}
      promo={promo} setPromo={setPromo} notify={notify}
      clearPersonalData={() => { setMine([]); localStorage.removeItem(MY_KEY); OLD_KEYS.forEach(k => localStorage.removeItem(k)); }} />}
    {view === "legal" && <Legal />}
    </main>
    <footer><strong>{C.name}</strong>
      <span>{C.legal.providerName}{C.legal.providerDocument ? ` · ${C.legal.providerDocument}` : ""}</span>
      <span>{C.legal.providerAddress}</span>
      <span>WhatsApp {C.whatsappDisplay} · {C.instagram}</span>
      <span>Seg a Sáb, 8h às 19h</span>
      <span className="footerLinks">
        <button type="button" className="link light" onClick={() => go("legal")}>Privacidade, termos e cancelamento</button>
        <button type="button" className="footerPanel" onClick={() => go("admin")}>Painel da dona</button>
      </span>
      <small>Desenvolvido por Nikolas Neves</small></footer>
  </div>;
}

// Horários livres considerando DURAÇÃO do serviço escolhido e dos
// atendimentos já marcados, bloqueios e horários passados de hoje.
function timesFor(date: string, opts: {
  duration: number; proId: string; category: string;
  mine: Booking[]; blocks: Block[]; busy: BusySlot[];
}) {
  const out: { time: string; free: boolean }[] = [];
  const eligible = professionals.filter(p => p.id !== "any" &&
    (opts.category === "Pacotes" || p.specialties.includes(opts.category)));
  const targets = opts.proId === "any" ? eligible
    : professionals.filter(p => p.id === opts.proId);
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const overlaps = (aStart: number, aDur: number, bStart: number, bDur: number) =>
    aStart < bStart + bDur && bStart < aStart + aDur;
  const now = new Date();
  for (let h = C.hours.open; h < C.hours.close; h++) for (const m of [0, 30]) {
    const t = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const start = toMin(t);
    const past = date === iso(now) &&
      start < now.getHours() * 60 + now.getMinutes() + 30; // antecedência mínima
    const endsLate = start + opts.duration > C.hours.close * 60;
    const blockHits = (b: Block) => b.date === date &&
      (b.time === "dia todo" || overlaps(start, opts.duration, toMin(b.time), C.hours.intervalMinutes));
    const shopBlocked = opts.blocks.some(b => !b.professionalId && !b.professional && blockHits(b));
    const proFree = (name: string, id?: string) =>
      !opts.blocks.some(b => (b.professionalId === id || b.professional === name) && blockHits(b)) &&
      !opts.busy.some(b => b.date === date && b.professional === name &&
        overlaps(start, opts.duration, toMin(b.time), b.duration)) &&
      !opts.mine.some(b => b.date === date && b.professional === name &&
        (b.status === "confirmado" || b.status === "aguardando_conferencia_pix") &&
        overlaps(start, opts.duration, toMin(b.time), b.duration));
    const demoBusy = !isSupabaseConfigured && (date.charCodeAt(9) + h + m / 30) % 7 === 0;
    out.push({ time: t, free: !past && !endsLate && !shopBlocked && !demoBusy && targets.some(p => proFree(p.name, p.id)) });
  }
  return out;
}
function nextDays() { const out: Date[] = []; const d = new Date();
  while (out.length < 14) { if (!C.hours.closedWeekdays.includes(d.getDay())) out.push(new Date(d)); d.setDate(d.getDate() + 1); } return out; }

function BookingFlow({ mine, blocks, busy, onDone, goLegal, dbError }: {
  mine: Booking[]; blocks: Block[]; busy: BusySlot[]; dbError?: string;
  onDone: (b: Booking, depositRequested: boolean) => Promise<void>;
  goLegal: () => void;
}) {
  const pre = sessionStorage.getItem("preService");
  const [step, setStep] = useState(pre ? 2 : 1);
  const [service, setService] = useState<Service | null>(services.find(s => s.id === pre) || null);
  const [proId, setProId] = useState("any");
  const pro = professionals.find(p => p.id === proId) ?? professionals[0];
  const [date, setDate] = useState(iso(nextDays()[0]));
  const [time, setTime] = useState("");
  const [name, setName] = useState(""); const [phone, setPhone] = useState("");
  const [payment, setPayment] = useState("PIX"); const [deposit, setDeposit] = useState(false);
  const [saving, setSaving] = useState(false); const [formError, setFormError] = useState("");
  const price = service ? effectivePrice(service) : 0;
  const times = useMemo(() => service ? timesFor(date, {
    duration: service.duration, proId, category: service.category, mine, blocks, busy,
  }) : [], [date, service, proId, mine, blocks, busy]);
  const depositValue = Math.round(price * C.depositPercent) / 100;
  const nameOk = name.trim().length >= 2 && name.trim().length <= 80;
  const phoneOk = validBrPhone(phone);
  const confirm = async () => {
    if (!service || !time || saving) return;
    if (!nameOk) { setFormError("Confira seu nome (mínimo 2 letras)."); return; }
    if (!phoneOk) { setFormError("Confira seu WhatsApp: DDD + número, ex.: (38) 99999-9999."); return; }
    setSaving(true); setFormError("");
    try {
      await onDone({
        id: Date.now().toString(), serviceId: service.id, serviceName: service.name,
        price, duration: service.duration, professional: pro.name, professionalId: proId,
        date, time, client: name.trim(), phone, payment,
        depositPaid: false, depositAmount: deposit && payment === "PIX" ? depositValue : 0,
        depositStatus: deposit && payment === "PIX" ? "aguardando_conferencia" : "nao_solicitado",
        status: deposit && payment === "PIX" ? "aguardando_conferencia_pix" : "confirmado",
        points: 0,
      }, deposit && payment === "PIX");
    } catch (e: any) {
      setFormError(e?.message || "Não foi possível salvar o agendamento. Tente de novo.");
    } finally { setSaving(false); }
  };
  if (dbError && isSupabaseConfigured) return <section className="section narrow"><h2>Agendar horário</h2>
    <p className="formError" role="alert">⚠️ Não foi possível carregar os horários do banco. Para não reservar horário errado, o agendamento está pausado. Recarregue a página ou fale com o salão no WhatsApp {C.whatsappDisplay}.</p></section>;
  return <section className="section narrow"><h2>Agendar horário</h2>
    <div className="steps" aria-label="Etapas">{["Serviço", "Profissional", "Data e hora", "Seus dados"].map((s, i) =>
      <span key={s} className={step === i + 1 ? "on" : ""} aria-current={step === i + 1 ? "step" : undefined}>{i + 1}. {s}</span>)}</div>
    {step === 1 && <div className="list">{services.map(s =>
      <button key={s.id} className="item" onClick={() => { setService(s); setStep(2); }}>
        <span className="mini" style={{ background: s.gradient }} aria-hidden="true">{s.icon}</span>
        <span className="grow"><b>{s.name}</b><small>{s.category} · {s.duration} min</small></span>
        {effectivePrice(s) < s.price
          ? <span><s className="oldPrice">{money(s.price)}</s> <strong>{money(effectivePrice(s))}</strong></span>
          : <strong>{money(s.price)}</strong>}
      </button>)}</div>}
    {step === 2 && service && <><p className="chosen">{service.name} · {money(price)} · {service.duration} min</p>
      <div className="list">{professionals.filter(p => p.id === "any" || p.specialties.includes(service.category) || service.category === "Pacotes").map(p =>
        <button key={p.id} className="item" onClick={() => { setProId(p.id); setStep(3); }}>
          <span className="avatar sm" style={{ background: p.gradient }} aria-hidden="true">{p.name[0]}</span>
          <span className="grow"><b>{p.name}</b><small>{p.role}</small></span></button>)}</div>
      <button className="link" onClick={() => setStep(1)}>← Trocar serviço</button></>}
    {step === 3 && service && <><p className="chosen">{service.name} com {pro.name} ({service.duration} min)</p>
      <div className="days" role="group" aria-label="Dia">{nextDays().map(d =>
        <button key={iso(d)} className={date === iso(d) ? "day on" : "day"} aria-pressed={date === iso(d)}
          onClick={() => { setDate(iso(d)); setTime(""); }}>
          <small>{d.toLocaleDateString("pt-BR", { weekday: "short" })}</small><b>{d.getDate()}</b>
          <small>{d.toLocaleDateString("pt-BR", { month: "short" })}</small></button>)}</div>
      {times.every(t => !t.free) && <p className="hint">Nenhum horário livre neste dia para esse serviço/profissional. Escolha outro dia.</p>}
      <div className="times" role="group" aria-label="Horário">{times.map(t =>
        <button key={t.time} disabled={!t.free} className={time === t.time ? "time on" : "time"}
          aria-pressed={time === t.time} onClick={() => setTime(t.time)}>{t.time}</button>)}</div>
      <div className="row"><button className="link" onClick={() => setStep(2)}>← Voltar</button>
        <button className="btn" disabled={!time} onClick={() => setStep(4)}>Continuar</button></div></>}
    {step === 4 && service && <div className="form">
      <p className="chosen">{service.name} · {fmtDate(date)} às {time} · {pro.name} · {money(price)}
        {price < service.price ? ` (promoção aplicada, de ${money(service.price)})` : ""}</p>
      <div><label htmlFor="bk-nome">Seu nome</label>
        <input id="bk-nome" value={name} onChange={e => setName(e.target.value)} placeholder="Nome completo"
          autoComplete="name" maxLength={80} aria-invalid={name.length > 0 && !nameOk} /></div>
      <div><label htmlFor="bk-fone">WhatsApp</label>
        <input id="bk-fone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="(38) 99999-9999"
          inputMode="tel" autoComplete="tel" maxLength={20} aria-invalid={phone.length > 0 && !phoneOk}
          aria-describedby="bk-fone-ajuda" />
        <small id="bk-fone-ajuda" className="hint">DDD + número. Usamos só para confirmar, lembrar e tratar remarcação/cancelamento.</small></div>
      <div><label htmlFor="bk-pag">Pagamento</label>
        <select id="bk-pag" value={payment} onChange={e => setPayment(e.target.value)}>
          <option>PIX</option><option>Dinheiro</option><option>Cartão</option></select></div>
      {payment === "PIX" && <label className="check" htmlFor="bk-sinal">
        <input id="bk-sinal" type="checkbox" checked={deposit} onChange={e => setDeposit(e.target.checked)} />
        <span>Quero pagar o sinal de {C.depositPercent}% ({money(depositValue)}, abatido do valor final).
          <b>Primeiro você reserva o horário;</b> a chave PIX aparece só depois, em Meus horários.
          A reserva fica <b>aguardando a conferência do PIX pelo salão</b> e só é confirmada
          depois dessa conferência — envie o comprovante no WhatsApp do salão.
          Se o sinal não for conferido em até {C.cancellation.depositHoldHours}h, a reserva pode expirar.</span></label>}
      <p className="hint">Fidelidade: {Math.floor(price / 5)} pontos creditados <b>depois</b> que o atendimento for concluído.</p>
      <p className="hint">Ao agendar, você informa nome e WhatsApp para reservarmos seu horário, enviarmos
        confirmação/lembrete e tratarmos remarcação ou cancelamento. Não usaremos seu número para
        propaganda sem sua autorização. Veja a{" "}
        <button type="button" className="link inline" onClick={goLegal}>Política de Privacidade e as regras de sinal/cancelamento</button>{" "}
        antes de confirmar.</p>
      {formError && <p className="formError" role="alert">⚠️ {formError}</p>}
      <div className="row"><button className="link" onClick={() => setStep(3)}>← Voltar</button>
        <button className="btn" disabled={saving || !nameOk || !phoneOk} onClick={confirm}>
          {saving ? "Salvando..." : deposit && payment === "PIX" ? "Reservar e aguardar conferência do PIX" : "Confirmar agendamento"}</button></div>
    </div>}
  </section>;
}

function Mine({ mine, setMine, blocks, busy, notify }: {
  mine: Booking[]; setMine: (b: Booking[]) => void;
  blocks: Block[]; busy: BusySlot[]; notify: (m: string) => void;
}) {
  const [phone, setPhone] = useState(""); const [searched, setSearched] = useState(false); const [confirmCancel,setConfirmCancel]=useState<string|null>(null);
  const list = mine.filter(b => digits(b.phone).slice(-11) === digits(phone).slice(-11) && digits(phone).length >= 10);
  const points = list.filter(b => b.status === "concluido").reduce((a, b) => a + b.points, 0);
  const update = (id: string, patch: Partial<Booking>) =>
    setMine(mine.map(b => b.id === id ? { ...b, ...patch } : b));
  const reschedule = async (b: Booking) => {
    if (!canManage(b)) { notify(`Remarcação online até ${C.cancellation.minHours}h antes. Fale com o salão no WhatsApp.`); return; }
    const svc = services.find(s => s.id === b.serviceId);
    for (const d of nextDays().map(iso).filter(x => x > b.date)) {
      const free = timesFor(d, {
        duration: b.duration, proId: b.professionalId ?? "any",
        category: svc?.category ?? "Pacotes",
        mine: mine.filter(x => x.id !== b.id), blocks, busy,
      }).find(t => t.free);
      if (free) {
        
        try {
          if (isSupabaseConfigured && !(await rescheduleAppointment(b, d, free.time))) {
            notify("Não foi possível remarcar para esse horário. Tente de novo ou fale com o salão."); return;
          }
        } catch (e: any) { notify(e?.message || "Não foi possível remarcar."); return; }
        update(b.id, { date: d, time: free.time });
        notify(`Remarcado para ${fmtDate(d)} às ${free.time}`); return;
      }
    }
    notify("Sem horários livres nos próximos dias. Fale com o salão no WhatsApp.");
  };
  const cancel = async (b: Booking) => {
    if (!canManage(b)) { notify(`Cancelamento online até ${C.cancellation.minHours}h antes. Fale com o salão no WhatsApp.`); return; }
    if(confirmCancel!==b.id){setConfirmCancel(b.id);notify("Toque em Confirmar cancelamento para concluir.");return;}
    try {
      if (isSupabaseConfigured && !(await cancelAppointment(b))) {
        notify("Não foi possível cancelar online. Fale com o salão no WhatsApp."); return;
      }
    } catch (e: any) { notify(e?.message || "Não foi possível cancelar."); return; }
    update(b.id, { status: "cancelado",
      depositStatus: b.depositStatus === "confirmado" ? "aguardando_reembolso_ou_retencao" : b.depositStatus });
    notify("Agendamento cancelado.");
  };
  const review = async (b: Booking, n: number) => {
    if (b.status !== "concluido" || b.review) return;
    try {
      if (isSupabaseConfigured && !(await reviewAppointment(b, n))) {
        notify("Não foi possível registrar a avaliação agora."); return;
      }
    } catch (e: any) { notify(e?.message || "Não foi possível avaliar."); return; }
    update(b.id, { review: n }); notify("Obrigada pela avaliação!");
  };
  return <section className="section narrow"><h2>Meus horários</h2>
    <p className="hint">Por segurança, aqui aparecem os agendamentos feitos neste aparelho.
      Trocou de celular? Fale com o salão no WhatsApp {C.whatsappDisplay}.</p>
    <div className="form">
      <div><label htmlFor="mine-fone">Seu WhatsApp</label>
        <input id="mine-fone" value={phone} onChange={e => setPhone(e.target.value)}
          placeholder="(38) 99999-9999" inputMode="tel" autoComplete="tel" /></div>
      <button className="btn" disabled={!validBrPhone(phone)} onClick={() => setSearched(true)}>Buscar meus agendamentos</button>
    </div>
    {searched && <><p className="chosen">⭐ Pontos de atendimentos concluídos: {points}
      {points >= C.loyalty.redeemPoints
        ? ` — já pode trocar por ${money(C.loyalty.redeemValue)} OFF (avise o salão antes do atendimento)!`
        : ` (faltam ${C.loyalty.redeemPoints - points} para ${money(C.loyalty.redeemValue)} OFF)`}</p>
    {list.length === 0 ? <p>Nenhum agendamento neste aparelho para esse WhatsApp.</p>
      : list.map(b => <article key={b.id} className="booking">
        <div className="grow"><b>{b.serviceName}</b>
          <small>{fmtDate(b.date)} às {b.time} · {b.professional} · {money(b.price)} · {b.payment}
            {depositLabel(b) ? ` · ${depositLabel(b)}` : ""}</small>
          {b.depositStatus === "aguardando_conferencia" && <small className="pixBox">Sinal PIX de {money(b.depositAmount ?? 0)}: chave <b>{C.pixKey}</b> em nome de <b>{C.pixReceiver}</b>. Depois de pagar, envie o comprovante no WhatsApp {C.whatsappDisplay}. A reserva só confirma após a conferência do salão.</small>}
          {b.token && <small>Código: <b>{b.token}</b> <button className="link inline" onClick={()=>navigator.clipboard?.writeText(b.token!)}>Copiar</button></small>}<small>Status: {statusLabel(b)}
            {b.status === "concluido" ? ` · +${b.points} pontos`
              : b.status === "confirmado" || b.status === "aguardando_conferencia_pix"
                ? ` · +${Math.floor(b.price / 5)} pontos após a conclusão` : ""}</small></div>
        {(b.status === "confirmado" || b.status === "aguardando_conferencia_pix") &&
          <div className="actions">
            <button className="btn small ghost" onClick={() => reschedule(b)}>Remarcar</button>
            <button className="btn small danger" onClick={() => cancel(b)}>{confirmCancel===b.id?"Confirmar cancelamento":"Cancelar"}</button>
          </div>}
        {b.status === "concluido" && !b.review &&
          <div className="stars" role="group" aria-label={`Avaliar ${b.serviceName}`}>
            {[1, 2, 3, 4, 5].map(n =>
              <button key={n} className="star" aria-label={`${n} de 5 estrelas`}
                onClick={() => review(b, n)}>★</button>)}
          </div>}
        {b.review && <small aria-label={`Sua avaliação: ${b.review} de 5`}>Sua avaliação: {"★".repeat(b.review)}</small>}
      </article>)}</>}
  </section>;
}

function Legal() {
  const L = C.legal;
  return <section className="section narrow legal">
    <h2>Privacidade, termos e cancelamento</h2>
    {C.isDemo && <p className="demoAlert">Demonstração: os dados do fornecedor abaixo são ilustrativos e devem ser substituídos pelos dados reais do salão antes de vender.</p>}
    <h3>Quem é o fornecedor</h3>
    <p>{L.providerName}{L.providerDocument ? ` · ${L.providerDocument}` : ""}<br />{L.providerAddress}<br />
      Contato: {L.privacyContact}. Sistema de agendamento fornecido por {L.systemProvider}.</p>
    <h3>Política de privacidade (LGPD)</h3>
    <p><b>Quem trata seus dados:</b> o salão acima é o responsável (controlador) pelos dados das
      suas clientes; o fornecedor do sistema trata os dados em nome do salão (operador), só para
      operar a agenda.</p>
    <p><b>Dados coletados:</b> nome, WhatsApp, serviço, profissional, data/hora, forma de
      pagamento, sinal, histórico de agendamentos, avaliações e pontos, quando houver.</p>
    <p><b>Finalidades:</b> reservar, confirmar, lembrar, remarcar/cancelar, conferir sinal,
      atender pedidos e cumprir obrigações legais. Marketing só com autorização separada e
      opção de sair a qualquer tempo.</p>
    <p><b>Compartilhamento:</b> provedores de hospedagem e banco de dados (Vercel e Supabase) e
      WhatsApp/Meta quando você recebe mensagem ou fala com o salão; alguns provedores podem
      processar dados fora do Brasil, com as salvaguardas exigidas pela LGPD. Não vendemos seus dados.</p>
    <p><b>Retenção:</b> mantemos os dados da agenda por até {L.retentionMonths} meses após o
      atendimento para atendimento, histórico e obrigações legais; depois eliminamos ou
      anonimizamos, salvo obrigação de guarda. No seu aparelho, "Meus horários" guarda só os
      agendamentos feitos nele e apaga automaticamente após 30 dias do horário.</p>
    <p><b>Seus direitos:</b> você pode pedir acesso, correção, exclusão, portabilidade e
      informações sobre o tratamento pelo canal {L.privacyContact}, com confirmação de
      identidade. Respondemos nos prazos da LGPD.</p>
    <p><b>Segurança:</b> acesso restrito ao painel da dona/equipe e medidas técnicas e
      administrativas; nenhum sistema é 100% seguro. Em incidente relevante, avisaremos conforme a lei.</p>
    <h3>Termos de uso e regras de sinal/cancelamento</h3>
    <p><b>Reserva:</b> sem sinal, o horário fica confirmado ao agendar. Com sinal PIX, a reserva
      fica <b>aguardando a conferência do pagamento pelo salão</b> e só é confirmada depois dessa
      conferência; envie o comprovante no WhatsApp. Se o sinal não for conferido em até{" "}
      {C.cancellation.depositHoldHours} horas, a reserva pode expirar e o horário ser liberado.</p>
    <p><b>Sinal:</b> quando pedido, o sinal é de {C.depositPercent}% do serviço, abatido do
      valor final. Pague somente para a chave exibida depois da reserva, em Meus horários, em nome de{" "}
      {C.pixReceiver}, e guarde o comprovante.</p>
    <p><b>Cancelar/remarcar e reembolso:</b> {C.cancellation.rules}</p>
    <p><b>Preços e promoções:</b> o valor exibido antes da confirmação é o cobrado.
      {C.promotion.active ? ` Promoção atual: ${C.promotion.text} ${C.promotion.conditions}` : ""}</p>
    <h3>{C.club.name} e pontos de fidelidade</h3>
    <p>{C.club.rules}</p>
    <p>{C.loyalty.rules}</p>
    <p className="hint">Estes textos são um modelo e devem ser revisados por advogado antes da
      venda para clientes reais.</p>
  </section>;
}

function Admin({ demoBookings, blocks, setBlocks, promo, setPromo, notify, clearPersonalData }: any) {
  // Login simples de DEMONSTRAÇÃO (config) + login real da dona/equipe.
  // Sessão simples expira em 8h; logout limpa dados pessoais do aparelho.
  const demoSessionOk = () => {
    if (!C.testLogin.enabled) return false;
    const t = Number(localStorage.getItem("salao-admin-at") || 0);
    return localStorage.getItem("salao-admin") === "1" && Date.now() - t < 8 * 3600_000;
  };
  const [logged, setLogged] = useState(demoSessionOk);
  const [isDemoLogin, setIsDemoLogin] = useState(demoSessionOk);
  const [ownerBookings, setOwnerBookings] = useState<Booking[] | null>(null);
  const [user, setUser] = useState(""); const [pass, setPass] = useState(""); const [err, setErr] = useState("");
  const [dataNotice, setDataNotice] = useState("");
  const bookings: Booking[] = ownerBookings ?? demoBookings;
  const setBookings = (list: Booking[]) => setOwnerBookings(list);

  const loadOwnerData = async () => {
    if (!isSupabaseConfigured) return;
    try {
      const d = await fetchOwnerData();
      // Demo NUNCA vira login real por retorno de consulta: só sessão
      // Auth confirmada (ownerSession/doLogin) muda isDemoLogin.
      if (d.bookings && !isDemoLogin) setOwnerBookings(d.bookings);
      setBlocks(d.blocks);
      setDataNotice(d.agendaError
        ? "Login de demonstração: a agenda completa do banco (nome/telefone das clientes) não abre neste login, por segurança. Mostrando só os agendamentos deste aparelho. Para ver e alterar tudo, entre com o e-mail da dona."
        : "");
    } catch {
      setDataNotice("Não foi possível carregar os dados do banco agora.");
    }
  };
  useEffect(() => { if (!isSupabaseConfigured) return;
    ownerSession().then(ok => {
      if (ok) { // sessão real vence: demo nunca coexiste com ela
        localStorage.removeItem("salao-admin"); localStorage.removeItem("salao-admin-at");
        setLogged(true); setIsDemoLogin(false); loadOwnerData(); return;
      }
      if (demoSessionOk()) loadOwnerData();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const doLogin = async () => {
    setErr("");
    if (C.testLogin.enabled &&
        user.replace(/\s+/g, "").toLowerCase() === C.testLogin.username.toLowerCase() &&
        pass.replace(/\s+/g, "") === C.testLogin.password) {
      await ownerSignOut(); // demo não herda sessão real persistida
      localStorage.setItem("salao-admin", "1");
      localStorage.setItem("salao-admin-at", String(Date.now()));
      setLogged(true); setIsDemoLogin(true); loadOwnerData(); return;
    }
    if (isSupabaseConfigured && user.includes("@")) {
      const r = await ownerSignIn(user.trim(), pass);
      if (!r.ok) { setErr(r.error); return; }
      localStorage.removeItem("salao-admin"); localStorage.removeItem("salao-admin-at");
      setLogged(true); setIsDemoLogin(false); loadOwnerData(); return;
    }
    setErr("Usuário ou senha incorretos. Confira se o teclado não trocou alguma letra.");
  };
  const logout = async () => {
    localStorage.removeItem("salao-admin"); localStorage.removeItem("salao-admin-at");
    await ownerSignOut();
    setOwnerBookings(null); setDataNotice("");
    clearPersonalData(); // apaga dados pessoais guardados neste aparelho
    setLogged(false);
    notify("Você saiu. Os dados pessoais deste aparelho foram apagados.");
  };
  const [tab, setTab] = useState("agenda");
  const [blockDate, setBlockDate] = useState(iso(new Date()));
  const [blockTime, setBlockTime] = useState("dia todo"); const [reason, setReason] = useState("Folga"); const [blockPro, setBlockPro] = useState(""); const [blocking, setBlocking] = useState(false);
  if (!logged) return <section className="section narrow loginSection"><h2>Painel da dona</h2>
    <form className="form loginForm" onSubmit={e => { e.preventDefault(); doLogin(); }}>
      <div><label htmlFor="adm-user">Usuário ou e-mail</label>
        <input id="adm-user" value={user} onChange={e => setUser(e.target.value)} placeholder="Seu usuário ou e-mail"
          autoCapitalize="none" autoCorrect="off" autoComplete="username" spellCheck={false} enterKeyHint="next" /></div>
      <div><label htmlFor="adm-pass">Senha</label>
        <input id="adm-pass" type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="Sua senha"
          autoCapitalize="none" autoCorrect="off" autoComplete="current-password" spellCheck={false} enterKeyHint="go" /></div>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn loginBtn" type="submit">Entrar</button>
    </form></section>;

  const today = iso(new Date());
  const done = bookings.filter(b => b.status === "concluido");
  const expected = bookings.filter(b => b.status === "confirmado");
  const pendingPix = bookings.filter(b => b.depositStatus === "aguardando_conferencia");
  const revenue = (list: Booking[]) => list.reduce((a, b) => a + b.price, 0);
  const inRange = (list: Booking[], from: string, to: string) =>
    list.filter(b => b.date >= from && b.date <= to);
  const weekDone = inRange(done, today, iso(new Date(Date.now() + 6 * 864e5)));
  const monthDone = done.filter(b => b.date.slice(0, 7) === today.slice(0, 7));
  const byService = Object.entries(done.reduce((m: any, b) => {
    m[b.serviceName] = (m[b.serviceName] || 0) + 1; return m;
  }, {} as Record<string, number>)).sort((a: any, b: any) => b[1] - a[1]);
  const noShows = bookings.filter(b => b.status === "falta").length;

  const upd = async (b: Booking, status: Booking["status"]) => {
    if ((status === "cancelado" || status === "falta") &&
        !window.confirm(`${status === "cancelado" ? "Cancelar" : "Marcar falta em"} ${b.client} — ${b.serviceName}, ${fmtDate(b.date)} às ${b.time}?`)) return;
    const before = bookings;
    setBookings(bookings.map(x => x.id === b.id ? { ...x, status } : x));
    if (isSupabaseConfigured && !isDemoLogin) {
      try { await updateAppointmentStatus(b.id, status); }
      catch (e: any) { setBookings(before); notify(e?.message || "Não foi possível atualizar."); }
    } else if (isSupabaseConfigured && isDemoLogin) {
      setBookings(before);
      notify("Login de demonstração não altera a agenda do banco. Entre com o e-mail da dona.");
    }
  };
  const depositAction = async (b: Booking, action: "confirmar" | "reembolsar" | "reter") => {
    const label = action === "confirmar" ? "confirmar o recebimento do sinal"
      : action === "reembolsar" ? "marcar o sinal como reembolsado (faça o PIX de volta antes)"
      : "reter o sinal conforme as regras de cancelamento";
    if (!window.confirm(`Você quer ${label} de ${b.client} (${money(b.depositAmount ?? 0)})?`)) return;
    if (!isSupabaseConfigured || isDemoLogin) {
      notify("Login de demonstração não altera o sinal no banco. Entre com o e-mail da dona."); return;
    }
    try {
      await setDeposit(b.id, action);
      notify("Sinal atualizado."); loadOwnerData();
    } catch (e: any) { notify(e?.message || "Não foi possível atualizar o sinal."); }
  };
  const wa = (b: Booking) => `https://wa.me/55${digits(b.phone).slice(-11)}?text=${encodeURIComponent(`Oi ${b.client}! Passando para lembrar do seu horário no ${C.name}: ${b.serviceName}, ${fmtDate(b.date)} às ${b.time}. Te esperamos!`)}`;

  return <section className="section"><div className="row"><h2>Painel da dona</h2>
    <button className="btn small ghost" onClick={logout}>Sair</button></div>
    {isDemoLogin && <div className="demoAlert">Login de demonstração — ao vender, troque pelo e-mail/senha da dona e desligue este login (guia de correções).</div>}
    {dataNotice && <div className="dbAlert" role="alert">⚠️ {dataNotice}</div>}
    {!C.legal.providerDocument && <div className="dbAlert" role="alert">⚠️ Antes de vender: preencher razão social, CNPJ/CPF, CEP, e-mail/SAC e canal LGPD reais em salonConfig.ts (legal). Campos vazios ficam ocultos para clientes.</div>}
    <div className="kpis">
      <div><span>Hoje (previsto)</span><strong>{expected.filter(b => b.date === today).length} horários</strong>
        <small>{money(revenue(expected.filter(b => b.date === today)))}</small></div>
      <div><span>Semana (realizado)</span><strong>{weekDone.length} atendimentos</strong><small>{money(revenue(weekDone))}</small></div>
      <div><span>Mês (realizado)</span><strong>{monthDone.length} atendimentos</strong><small>{money(revenue(monthDone))}</small></div>
      <div><span>Sinais a conferir</span><strong>{pendingPix.length}</strong>
        <small>{money(pendingPix.reduce((a, b) => a + (b.depositAmount ?? 0), 0))} aguardando conferência</small></div>
      <div><span>Faltas</span><strong>{noShows}</strong><small>{bookings.length ? Math.round(noShows / bookings.length * 100) : 0}% do total</small></div>
    </div>
    <div className="chips" role="group" aria-label="Seções do painel">
      {[["agenda", "Agenda"], ["clientes", "Clientes"], ["relatorios", "Relatórios"], ["lembretes", "Lembretes"], ["bloqueios", "Folgas e bloqueios"], ["promocao", "Promoção"]].map(([id, label]) =>
        <button key={id} className={tab === id ? "chip on" : "chip"} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {(tab === "agenda" || tab === "clientes" || tab === "lembretes") && <div className="list">
      {bookings.length === 0 && <p>Nenhum agendamento ainda. Faça um agendamento de teste na aba Agendar.</p>}
      {[...bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(b =>
        <article key={b.id} className="booking">
          <div className="grow"><b>{b.client}</b> · {b.serviceName}
            <small>{fmtDate(b.date)} às {b.time} · {b.professional} · {money(b.price)} · {b.payment}
              {depositLabel(b) ? ` · ${depositLabel(b)}` : ""} · {statusLabel(b)}</small>
            <small>WhatsApp: {b.phone}{b.review ? ` · avaliação ${b.review}★` : ""}</small></div>
          <div className="actions">
            <a className="btn small" href={wa(b)} target="_blank" rel="noopener noreferrer">Lembrar no WhatsApp</a>
            {b.depositStatus === "aguardando_conferencia" &&
              <button className="btn small" onClick={() => depositAction(b, "confirmar")}>Confirmar PIX recebido</button>}
            {b.depositStatus === "aguardando_reembolso_ou_retencao" && <>
              <button className="btn small ghost" onClick={() => depositAction(b, "reembolsar")}>Sinal reembolsado</button>
              <button className="btn small ghost" onClick={() => depositAction(b, "reter")}>Reter sinal</button></>}
            {(b.status === "confirmado" || b.status === "aguardando_conferencia_pix") && <>
              <button className="btn small ghost" onClick={() => upd(b, "concluido")}>Concluir</button>
              <button className="btn small ghost" onClick={() => upd(b, "falta")}>Falta</button>
              <button className="btn small danger" onClick={() => upd(b, "cancelado")}>Cancelar</button></>}
          </div></article>)}
    </div>}
    {tab === "relatorios" && <div className="report"><h3>Serviços mais vendidos (concluídos)</h3>
      {byService.length === 0 ? <p>Sem atendimentos concluídos ainda.</p>
        : byService.map(([name, n]: any) => <div key={name} className="row"><span>{name}</span><strong>{n}x</strong></div>)}
      <h3>Resumo</h3>
      <p>Faturamento realizado do mês: <b>{money(revenue(monthDone))}</b> · Ticket médio:{" "}
        <b>{monthDone.length ? money(revenue(monthDone) / monthDone.length) : money(0)}</b> · Faltas: <b>{noShows}</b></p>
      <p className="hint">Relatório do painel não substitui documento fiscal (NFS-e/recibo).</p></div>}
    {tab === "bloqueios" && <div className="form blockForm">
      <p className="hint">Bloqueie o salão inteiro (folga geral) ou só uma profissional. Agenda do salão é independente: bloqueio aqui não afeta nenhum outro negócio.</p>
      <div><label htmlFor="blk-pro">Quem fica bloqueada</label>
        <select id="blk-pro" value={blockPro} onChange={e => setBlockPro(e.target.value)}>
          <option value="">Salão inteiro</option>
          {professionals.slice(1).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></div>
      <div><label htmlFor="blk-data">Data</label>
        <input id="blk-data" type="date" value={blockDate} onChange={e => setBlockDate(e.target.value)} /></div>
      <div><label htmlFor="blk-hora">Horário</label>
        <select id="blk-hora" value={blockTime} onChange={e => setBlockTime(e.target.value)}><option>dia todo</option>
          {Array.from({ length: 22 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`).map(t => <option key={t}>{t}</option>)}</select></div>
      <div><label htmlFor="blk-motivo">Motivo (só a equipe vê; não aparece para clientes)</label>
        <input id="blk-motivo" value={reason} maxLength={120} onChange={e => setReason(e.target.value)} /></div>
      <button className="btn blockBtn" disabled={blocking || !blockDate} onClick={async () => {
        if (blocking) return; setBlocking(true);
        const nb = { id: Date.now().toString(), date: blockDate, time: blockTime, reason, professionalId: blockPro || null,
          professional: professionals.find(p => p.id === blockPro)?.name };
        try {
          const saved = isSupabaseConfigured && !isDemoLogin ? await createBlock(nb)
            : isSupabaseConfigured ? (() => { throw new Error("Login de demonstração não cria bloqueio no banco. Entre com o e-mail da dona."); })()
            : nb;
          setBlocks([...blocks, saved]); notify("Bloqueio criado.");
        } catch (e: any) { notify(e?.message || "Não foi possível bloquear."); }
        finally { setBlocking(false); }
      }}>{blocking ? "Bloqueando..." : "Bloquear agenda"}</button>
      {blocks.map((b: Block) => <div key={b.id} className="row">
        <span>{fmtDate(b.date)} · {b.time} · {b.professional || "Salão inteiro"}{b.reason ? ` · ${b.reason}` : ""}</span>
        <button className="btn small danger" onClick={async () => {
          if (!window.confirm("Remover este bloqueio?")) return;
          const before = blocks;
          setBlocks(blocks.filter((x: Block) => x.id !== b.id));
          if (isSupabaseConfigured) {
            if (isDemoLogin) { setBlocks(before); notify("Login de demonstração não remove bloqueio do banco."); return; }
            try { await deleteBlock(b.id); }
            catch (e: any) { setBlocks(before); notify(e?.message || "Não foi possível remover o bloqueio."); }
          }
        }}>Remover</button></div>)}
    </div>}
    {tab === "promocao" && <div className="form">
      <p className="hint">A promoção vale na tela e no preço cobrado pelo servidor. Para mudar
        percentual/serviços de verdade, ajuste também <code>shops.config.promotion</code> no
        Supabase (passo no guia) — esta tela só liga/desliga a exibição nesta sessão.</p>
      <label className="check" htmlFor="promo-ativa">
        <input id="promo-ativa" type="checkbox" checked={promo.active}
          onChange={e => setPromo({ ...promo, active: e.target.checked })} />
        <span>Promoção ativa na página inicial</span></label>
      <div><label htmlFor="promo-titulo">Título</label>
        <input id="promo-titulo" value={promo.title} onChange={e => setPromo({ ...promo, title: e.target.value })} /></div>
      <div><label htmlFor="promo-texto">Texto</label>
        <textarea id="promo-texto" value={promo.text} onChange={e => setPromo({ ...promo, text: e.target.value })} /></div>
      <button className="btn" onClick={() => notify("Promoção atualizada nesta sessão. Para valer no preço, siga o guia.")}>Salvar promoção</button>
    </div>}
  </section>;
}

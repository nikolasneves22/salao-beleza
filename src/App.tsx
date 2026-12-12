import { useEffect, useMemo, useState } from "react";
import InstallApp from "./components/InstallApp";
import { salonConfig as C, categories, services, professionals, gallery, money, type Service } from "./config/salonConfig";
import { isSupabaseConfigured, supabaseConfigError } from "./lib/supabaseClient";
import { fetchBusyAndBlocks, createAppointment, cancelAppointment, rescheduleAppointment, reviewAppointment,
  ownerSignIn, ownerSignOut, ownerSession, fetchOwnerData, updateAppointmentStatus, createBlock, deleteBlock,
  type Booking, type Block, type BusySlot } from "./services/salonService";
// Com Supabase configurado (.env / Vercel): dados no banco; o painel aceita
// o login combinado do config E o login real da dona (Supabase Auth).
// Sem Supabase: demo local em localStorage, como antes.
const load = <T,>(k:string, d:T):T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k:string, v:unknown) => localStorage.setItem(k, JSON.stringify(v));
const iso = (d:Date) => d.toISOString().slice(0,10);
const fmtDate = (s:string) => new Date(s+"T12:00:00").toLocaleDateString("pt-BR",{weekday:"short",day:"2-digit",month:"short"});

type View="home"|"book"|"mine"|"admin";
const viewFromHash=():View=>{ const h=window.location.hash.replace("#","").toLowerCase();
  return h==="painel"||h==="admin"?"admin":h==="agendar"?"book":h==="meus-horarios"?"mine":"home"; };
const hashFor=(v:View)=>v==="admin"?"#painel":v==="book"?"#agendar":v==="mine"?"#meus-horarios":"#inicio";

export default function App(){
  const [view,setView]=useState<View>(()=>viewFromHash());
  // Trocar de tela sempre volta ao topo: no celular, sem isso, tocar em
  // "Painel da dona" depois de rolar a página longa deixava o login fora da tela.
  const go=(v:View)=>{ setView(v);
    if(window.location.hash!==hashFor(v)) history.pushState(null,"",hashFor(v));
    window.scrollTo({top:0,behavior:"instant" as ScrollBehavior}); };
  useEffect(()=>{ const onHash=()=>{ setView(viewFromHash()); window.scrollTo({top:0}); };
    window.addEventListener("hashchange",onHash); return ()=>window.removeEventListener("hashchange",onHash); },[]);
  const [cat,setCat]=useState("Todos");
  const [search,setSearch]=useState("");
  const [bookings,setBookings]=useState<Booking[]>(()=>load("salao-bookings",[]));
  const [blocks,setBlocks]=useState<Block[]>(()=>load("salao-blocks",[]));
  const [promo,setPromo]=useState(()=>load("salao-promo",C.promotion));
  const [busy,setBusy]=useState<BusySlot[]>([]);
  const [dbError,setDbError]=useState(supabaseConfigError??"");
  // Horários ocupados + bloqueios reais do banco (sem dados pessoais).
  // Se o banco estiver configurado mas inacessível, avisa na tela:
  // nada de fingir que está tudo certo salvando só no aparelho.
  useEffect(()=>{ if(isSupabaseConfigured) fetchBusyAndBlocks()
    .then(({busy,blocks})=>{ setBusy(busy); setBlocks(blocks); })
    .catch((e:any)=>setDbError(e?.message||"Não foi possível conectar ao banco de dados.")); },[]);
  const [toast,setToast]=useState("");
  useEffect(()=>save("salao-bookings",bookings),[bookings]);
  useEffect(()=>save("salao-blocks",blocks),[blocks]);
  useEffect(()=>save("salao-promo",promo),[promo]);
  const notify=(m:string)=>{setToast(m); setTimeout(()=>setToast(""),3500);};
  const filtered=services.filter(s=>(cat==="Todos"||s.category===cat)&&(s.name+s.desc).toLowerCase().includes(search.toLowerCase()));

  return <div className="app">
    <header className="top">
      <div className="brand" onClick={()=>go("home")}><div className="logo">E</div><div><strong>{C.name}</strong><span>{C.slogan}</span></div></div>
      <nav>
        <button className={view==="home"?"on":""} onClick={()=>go("home")}>Início</button>
        <button className={view==="book"?"on":""} onClick={()=>go("book")}>Agendar</button>
        <button className={view==="mine"?"on":""} onClick={()=>go("mine")}>Meus horários</button>
        <button className={view==="admin"?"on":""} onClick={()=>go("admin")}>Painel da dona</button>
      </nav>
    </header>
    {toast && <div className="toast">{toast}</div>}
    <InstallApp/>
    {dbError && <div className="dbAlert" role="alert">⚠️ {dbError}</div>}
    {!isSupabaseConfigured && !supabaseConfigError && <div className="demoAlert">Modo demonstração: agendamentos ficam salvos só neste aparelho, sem banco de dados.</div>}
    {view==="home" && <>
      <section className="hero">
        <div><p className="eyebrow">{C.city} · Agendamento online em 1 minuto</p>
        <h1>Sua beleza,<br/><em>no seu tempo.</em></h1>
        <p>Unha, cabelo, maquiagem, sobrancelha, cílios, depilação e estética — escolha o serviço, a profissional e o horário, sem precisar ligar.</p>
        <div className="heroBtns"><button className="btn" onClick={()=>go("book")}>Agendar agora</button>
        <a className="btn ghost" href={`https://wa.me/${C.whatsapp}`} target="_blank">WhatsApp {C.whatsappDisplay}</a></div>
        <div className="stats"><span><b>4,9</b> avaliação</span><span><b>+30</b> serviços</span><span><b>Seg–Sáb</b> 8h às 19h</span></div></div>
        <div className="heroCard"><div className="heroArt">✿</div><strong>Tendências 2026</strong><p>Cat eye, cromado, balayage natural, brow lamination suave e make glow — já no catálogo.</p></div>
      </section>
      {promo.active && <section className="promo"><strong>{promo.title}</strong><span>{promo.text}</span><button className="btn small" onClick={()=>go("book")}>Aproveitar</button></section>}
      <section className="section"><h2>Serviços</h2>
        <input className="search" placeholder="Buscar serviço... ex: balayage, gel, noiva" value={search} onChange={e=>setSearch(e.target.value)}/>
        <div className="chips">{categories.map(c=><button key={c} className={cat===c?"chip on":"chip"} onClick={()=>setCat(c)}>{c}</button>)}</div>
        <div className="grid">{filtered.map(s=><article key={s.id} className="card">
          <div className="thumb" style={{background:s.gradient}}><span>{s.icon}</span>{s.tag&&<b>{s.tag}</b>}</div>
          <div className="cardBody"><small>{s.category} · {s.duration} min</small><h3>{s.name}</h3><p>{s.desc}</p>
          <div className="row"><strong>{money(s.price)}</strong><button className="btn small" onClick={()=>{sessionStorage.setItem("preService",s.id);go("book");}}>Agendar</button></div></div>
        </article>)}</div>
      </section>
      <section className="section"><h2>Nossa equipe</h2><div className="grid pros">
        {professionals.slice(1).map(p=><article key={p.id} className="pro"><div className="avatar" style={{background:p.gradient}}>{p.name[0]}</div><h3>{p.name}</h3><p>{p.role}</p><span>★ {p.rating.toFixed(1).replace(".",",")}</span></article>)}
      </div></section>
      <section className="section"><h2>Galeria de trabalhos</h2><div className="gallery">
        {gallery.map(g=><figure key={g.label} style={{background:g.gradient}}><span>✦</span><figcaption>{g.label}</figcaption></figure>)}
      </div></section>
      <section className="club"><div><p className="eyebrow">Assinatura mensal</p><h2>{C.club.name}</h2>
        <ul>{C.club.perks.map(p=><li key={p}>✓ {p}</li>)}</ul></div>
        <div className="clubPrice"><span>por apenas</span><strong>{money(C.club.price)}<small>/mês</small></strong>
        <a className="btn" href={`https://wa.me/${C.whatsapp}?text=${encodeURIComponent("Quero entrar no "+C.club.name)}`} target="_blank">Quero assinar</a>
        <p>Fidelidade: cada agendamento rende pontos. 100 pontos = R$ 20 OFF.</p></div>
      </section>
    </>}
    {view==="book" && <BookingFlow bookings={bookings} blocks={blocks} busy={busy} onDone={async(b)=>{
      if(supabaseConfigError) throw new Error(supabaseConfigError);
      const saved=isSupabaseConfigured
        ? await createAppointment(b, Math.round(b.price*C.depositPercent)/100) : b;
      setBookings([saved,...bookings]);
      if(isSupabaseConfigured) setBusy([...busy,{date:saved.date,time:saved.time,professional:saved.professional}]);
      notify("Agendamento confirmado! Te esperamos 💅"); go("mine");
    }}/>}
    {view==="mine" && <Mine bookings={bookings} setBookings={setBookings} blocks={blocks} busy={busy} notify={notify}/>}
    {view==="admin" && <Admin bookings={bookings} setBookings={setBookings} blocks={blocks} setBlocks={setBlocks} promo={promo} setPromo={setPromo} notify={notify}/>}
    <footer><strong>{C.name}</strong><span>{C.address}</span><span>WhatsApp {C.whatsappDisplay} · {C.instagram}</span>
      <span>Seg a Sáb, 8h às 19h</span>
      <button className="footerPanel" onClick={()=>go("admin")}>Painel da dona</button>
      <small>Desenvolvido por Nikolas Neves</small></footer>
  </div>;
}

function timesFor(date:string, bookings:Booking[], blocks:Block[], pro:string, busy:BusySlot[]=[]){
  const out:{time:string;free:boolean}[]=[];
  for(let h=C.hours.open;h<C.hours.close;h++) for(const m of [0,30]){
    const t=`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
    const occupied=bookings.some(b=>b.date===date&&b.time===t&&b.status==="confirmado"&&(pro==="Qualquer profissional"||b.professional===pro||b.professional==="Qualquer profissional"))
      || busy.some(b=>b.date===date&&b.time===t&&(pro==="Qualquer profissional"||b.professional===pro||b.professional==="Qualquer profissional"));
    const blocked=blocks.some(b=>b.date===date&&(b.time===t||b.time==="dia todo"));
    // alguns horários demo ocupados, para mostrar o bloqueio funcionando
    const demoBusy=!isSupabaseConfigured&&(date.charCodeAt(9)+h+m/30)%7===0;
    out.push({time:t,free:!occupied&&!blocked&&!demoBusy});
  }
  return out;
}
function nextDays(){ const out:Date[]=[]; const d=new Date(); while(out.length<14){ if(!C.hours.closedWeekdays.includes(d.getDay())) out.push(new Date(d)); d.setDate(d.getDate()+1);} return out; }

function BookingFlow({bookings,blocks,busy,onDone}:{bookings:Booking[];blocks:Block[];busy:BusySlot[];onDone:(b:Booking)=>Promise<void>}){
  const pre=sessionStorage.getItem("preService");
  const [step,setStep]=useState(pre?2:1);
  const [service,setService]=useState<Service|null>(services.find(s=>s.id===pre)||null);
  const [pro,setPro]=useState(professionals[0].name);
  const [date,setDate]=useState(iso(nextDays()[0]));
  const [time,setTime]=useState("");
  const [name,setName]=useState(""); const [phone,setPhone]=useState("");
  const [payment,setPayment]=useState("PIX"); const [deposit,setDeposit]=useState(false);
  const [saving,setSaving]=useState(false); const [formError,setFormError]=useState("");
  const times=useMemo(()=>timesFor(date,bookings,blocks,pro,busy),[date,bookings,blocks,pro,busy]);
  const depositValue=service?service.price*C.depositPercent/100:0;
  const confirm=async()=>{ if(!service||!time||!name||phone.replace(/\D/g,"").length<10||saving) return;
    setSaving(true); setFormError("");
    try{
      await onDone({id:Date.now().toString(),serviceId:service.id,serviceName:service.name,price:service.price,duration:service.duration,professional:pro,date,time,client:name,phone,payment,depositPaid:deposit&&payment==="PIX",status:"confirmado",points:Math.round(service.price/5)});
    }catch(e:any){
      // Erro fica FIXO no formulário até dar certo: nada de toast que some.
      setFormError(e?.message||"Não foi possível salvar o agendamento. Tente de novo.");
    }finally{ setSaving(false); } };
  return <section className="section narrow"><h2>Agendar horário</h2>
    <div className="steps">{["Serviço","Profissional","Data e hora","Seus dados"].map((s,i)=><span key={s} className={step===i+1?"on":""}>{i+1}. {s}</span>)}</div>
    {step===1&&<div className="list">{services.map(s=><button key={s.id} className="item" onClick={()=>{setService(s);setStep(2);}}>
      <span className="mini" style={{background:s.gradient}}>{s.icon}</span><span className="grow"><b>{s.name}</b><small>{s.category} · {s.duration} min</small></span><strong>{money(s.price)}</strong></button>)}</div>}
    {step===2&&service&&<><p className="chosen">{service.name} · {money(service.price)} · {service.duration} min</p>
      <div className="list">{professionals.filter(p=>p.id==="any"||p.specialties.includes(service.category)||service.category==="Pacotes").map(p=>
      <button key={p.id} className="item" onClick={()=>{setPro(p.name);setStep(3);}}><span className="avatar sm" style={{background:p.gradient}}>{p.name[0]}</span>
      <span className="grow"><b>{p.name}</b><small>{p.role} · ★ {p.rating.toFixed(1).replace(".",",")}</small></span></button>)}</div>
      <button className="link" onClick={()=>setStep(1)}>← Trocar serviço</button></>}
    {step===3&&<><p className="chosen">{service?.name} com {pro}</p>
      <div className="days">{nextDays().map(d=><button key={iso(d)} className={date===iso(d)?"day on":"day"} onClick={()=>{setDate(iso(d));setTime("");}}>
        <small>{d.toLocaleDateString("pt-BR",{weekday:"short"})}</small><b>{d.getDate()}</b><small>{d.toLocaleDateString("pt-BR",{month:"short"})}</small></button>)}</div>
      <div className="times">{times.map(t=><button key={t.time} disabled={!t.free} className={time===t.time?"time on":"time"} onClick={()=>setTime(t.time)}>{t.time}</button>)}</div>
      <div className="row"><button className="link" onClick={()=>setStep(2)}>← Voltar</button>
      <button className="btn" disabled={!time} onClick={()=>setStep(4)}>Continuar</button></div></>}
    {step===4&&service&&<div className="form">
      <p className="chosen">{service.name} · {fmtDate(date)} às {time} · {pro} · {money(service.price)}</p>
      <label>Seu nome<input value={name} onChange={e=>setName(e.target.value)} placeholder="Nome completo"/></label>
      <label>WhatsApp<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="(38) 99999-9999" inputMode="tel"/></label>
      <label>Pagamento<select value={payment} onChange={e=>setPayment(e.target.value)}><option>PIX</option><option>Dinheiro</option><option>Cartão</option></select></label>
      {payment==="PIX"&&<label className="check"><input type="checkbox" checked={deposit} onChange={e=>setDeposit(e.target.checked)}/>
        Pagar sinal de {C.depositPercent}% agora ({money(depositValue)}) e garantir meu horário. Chave PIX: {C.pixKey} ({C.pixReceiver})</label>}
      <p className="hint">Você ganha {Math.round(service.price/5)} pontos de fidelidade neste agendamento.</p>
      {formError&&<p className="formError" role="alert">⚠️ {formError}</p>}
      <div className="row"><button className="link" onClick={()=>setStep(3)}>← Voltar</button>
      <button className="btn" disabled={saving||!name||phone.replace(/\D/g,"").length<10} onClick={confirm}>{saving?"Salvando...":"Confirmar agendamento"}</button></div>
    </div>}
  </section>;
}

function Mine({bookings,setBookings,blocks,busy,notify}:{bookings:Booking[];setBookings:(b:Booking[])=>void;blocks:Block[];busy:BusySlot[];notify:(m:string)=>void}){
  const [phone,setPhone]=useState(""); const [searched,setSearched]=useState(false);
  const mine=bookings.filter(b=>b.phone.replace(/\D/g,"")===phone.replace(/\D/g,"")&&phone.length>=8);
  const points=mine.filter(b=>b.status!=="cancelado").reduce((a,b)=>a+b.points,0);
  const update=(id:string,patch:Partial<Booking>)=>setBookings(bookings.map(b=>b.id===id?{...b,...patch}:b));
  const reschedule=async(b:Booking)=>{ const days=nextDays().map(iso).filter(d=>d>b.date);
    for(const d of days){ const free=timesFor(d,bookings.filter(x=>x.id!==b.id),blocks,b.professional,busy).find(t=>t.free);
      if(free){
        if(isSupabaseConfigured && !(await rescheduleAppointment(b.id,b.phone,d,free.time))){
          notify("Não foi possível remarcar nesse horário. Tente de novo."); return; }
        update(b.id,{date:d,time:free.time,status:"confirmado"});
        notify(`Remarcado para ${fmtDate(d)} às ${free.time}`); return; } } };
  const cancel=async(b:Booking)=>{
    if(isSupabaseConfigured && !(await cancelAppointment(b.id,b.phone))){
      notify("Não foi possível cancelar. Fale com o salão no WhatsApp."); return; }
    update(b.id,{status:"cancelado"}); notify("Agendamento cancelado."); };
  const review=async(b:Booking,n:number)=>{
    if(isSupabaseConfigured) await reviewAppointment(b.id,b.phone,n);
    update(b.id,{review:n}); notify("Obrigada pela avaliação!"); };
  return <section className="section narrow"><h2>Meus horários</h2>
    <div className="form"><label>Seu WhatsApp<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="(38) 99999-9999"/></label>
    <button className="btn" onClick={()=>setSearched(true)}>Buscar meus agendamentos</button></div>
    {searched&&<><p className="chosen">⭐ Você tem {points} pontos de fidelidade {points>=100?"— já pode trocar por R$ 20 OFF!":`(faltam ${100-points} para R$ 20 OFF)`}</p>
    {mine.length===0?<p>Nenhum agendamento encontrado para esse WhatsApp.</p>:mine.map(b=><article key={b.id} className="booking">
      <div className="grow"><b>{b.serviceName}</b><small>{fmtDate(b.date)} às {b.time} · {b.professional} · {money(b.price)} · {b.payment}{b.depositPaid?" · sinal pago":""}</small>
      <small>Status: {b.status} · +{b.points} pontos</small></div>
      {b.status==="confirmado"&&<div className="actions">
        <button className="btn small ghost" onClick={()=>reschedule(b)}>Remarcar</button>
        <button className="btn small danger" onClick={()=>cancel(b)}>Cancelar</button></div>}
      {b.status!=="cancelado"&&<div className="stars">{[1,2,3,4,5].map(n=><button key={n} className={(b.review||0)>=n?"star on":"star"} onClick={()=>review(b,n)}>★</button>)}</div>}
    </article>)}</>}
  </section>;
}

function Admin({bookings,setBookings,blocks,setBlocks,promo,setPromo,notify}:any){
  // Login combinado (config) persiste até clicar em Sair, com ou sem Supabase.
  const [logged,setLogged]=useState(()=>C.testLogin.enabled&&localStorage.getItem("salao-admin")==="1");
  const [user,setUser]=useState(""); const [pass,setPass]=useState(""); const [err,setErr]=useState("");
  const [dataNotice,setDataNotice]=useState("");
  // Carrega agenda/bloqueios do banco sem quebrar o painel se o login
  // atual não tiver permissão de leitura da agenda (ex.: login combinado,
  // que entra pela chave pública): mantém os agendamentos deste aparelho
  // e avisa na tela, em vez de mostrar agenda vazia fingindo que está tudo certo.
  const loadOwnerData=async()=>{
    if(!isSupabaseConfigured) return;
    try{
      const d=await fetchOwnerData();
      if(d.bookings) setBookings(d.bookings);
      setBlocks(d.blocks);
      setDataNotice(d.agendaError
        ? "A agenda completa do banco não carregou neste login; mostrando os agendamentos salvos neste aparelho. Para ver todos, entre com o e-mail da dona."
        : "");
    }catch{
      setDataNotice("Não foi possível carregar os dados do banco agora; mostrando os agendamentos salvos neste aparelho.");
    }
  };
  // Sessão persistente: login combinado salvo ou sessão real do Supabase.
  useEffect(()=>{ if(!isSupabaseConfigured) return;
    if(C.testLogin.enabled&&localStorage.getItem("salao-admin")==="1"){ loadOwnerData(); return; }
    ownerSession().then(ok=>{ if(!ok) return; setLogged(true); loadOwnerData(); });
  },[]);
  const doLogin=async()=>{
    setErr("");
    // 1) Login combinado do config: vale também com Supabase configurado.
    if(C.testLogin.enabled&&user.replace(/\s+/g,"").toLowerCase()===C.testLogin.username.toLowerCase()&&pass.replace(/\s+/g,"")===C.testLogin.password){
      localStorage.setItem("salao-admin","1"); setLogged(true); loadOwnerData(); return;
    }
    // 2) Alternativa: login real da dona por e-mail/senha (Supabase Auth).
    if(isSupabaseConfigured&&user.includes("@")){
      const r=await ownerSignIn(user.trim(),pass);
      if(!r.ok){ setErr(r.error); return; }
      localStorage.removeItem("salao-admin");
      setLogged(true); loadOwnerData(); return;
    }
    setErr("Usuário ou senha incorretos. Confira se o teclado não trocou alguma letra.");
  };
  const [tab,setTab]=useState("agenda");
  const [blockDate,setBlockDate]=useState(iso(new Date())); const [blockTime,setBlockTime]=useState("dia todo"); const [reason,setReason]=useState("Folga");
  if(!logged) return <section className="section narrow loginSection"><h2>Painel da dona</h2>
  <form className="form loginForm" onSubmit={e=>{e.preventDefault();doLogin();}}>
    <label>Usuário ou e-mail<input value={user} onChange={e=>setUser(e.target.value)} placeholder="Seu usuário ou e-mail"
      autoCapitalize="none" autoCorrect="off" autoComplete="username" spellCheck={false} enterKeyHint="next"/></label>
    <label>Senha<input type="password" value={pass} onChange={e=>setPass(e.target.value)} placeholder="Sua senha"
      autoCapitalize="none" autoCorrect="off" autoComplete="current-password" spellCheck={false} enterKeyHint="go"/></label>
    {err&&<p className="error" role="alert">{err}</p>}
    <button className="btn loginBtn" type="submit">Entrar</button>
  </form></section>;
  const today=iso(new Date());
  const active=bookings.filter((b:Booking)=>b.status==="confirmado"||b.status==="concluido");
  const revenue=(list:Booking[])=>list.reduce((a,b)=>a+b.price,0);
  const week=active.filter((b:Booking)=>b.date>=today&&b.date<=iso(new Date(Date.now()+6*864e5)));
  const month=active.filter((b:Booking)=>b.date.slice(0,7)===today.slice(0,7));
  const byService=Object.entries(active.reduce((m:any,b:Booking)=>{m[b.serviceName]=(m[b.serviceName]||0)+1;return m;},{} as Record<string,number>)).sort((a:any,b:any)=>b[1]-a[1]);
  const noShows=bookings.filter((b:Booking)=>b.status==="falta").length;
  const upd=async(id:string,patch:Partial<Booking>)=>{
    const before=bookings;
    setBookings(bookings.map((b:Booking)=>b.id===id?{...b,...patch}:b));
    if(isSupabaseConfigured&&patch.status){
      try{ await updateAppointmentStatus(id,patch.status); }
      catch{ setBookings(before);
        notify("Não foi possível atualizar no banco neste login. Entre com o e-mail da dona para concluir, marcar falta ou cancelar."); }
    } };
  const wa=(b:Booking)=>`https://wa.me/55${b.phone.replace(/\D/g,"")}?text=${encodeURIComponent(`Oi ${b.client}! Passando para lembrar do seu horário no ${C.name}: ${b.serviceName}, ${fmtDate(b.date)} às ${b.time}. Te esperamos!`)}`;
  return <section className="section"><div className="row"><h2>Painel da dona</h2>
    <button className="btn small ghost" onClick={async()=>{localStorage.removeItem("salao-admin");await ownerSignOut();setLogged(false);}}>Sair</button></div>
    {dataNotice&&<div className="dbAlert" role="alert">⚠️ {dataNotice}</div>}
    <div className="kpis">
      <div><span>Hoje</span><strong>{active.filter((b:Booking)=>b.date===today).length} horários</strong><small>{money(revenue(active.filter((b:Booking)=>b.date===today)))}</small></div>
      <div><span>Semana</span><strong>{week.length} horários</strong><small>{money(revenue(week))}</small></div>
      <div><span>Mês</span><strong>{month.length} horários</strong><small>{money(revenue(month))}</small></div>
      <div><span>Faltas</span><strong>{noShows}</strong><small>{bookings.length?Math.round(noShows/bookings.length*100):0}% do total</small></div>
    </div>
    <div className="chips">{[["agenda","Agenda"],["clientes","Clientes"],["relatorios","Relatórios"],["lembretes","Lembretes"],["bloqueios","Folgas e bloqueios"],["promocao","Promoção"]].map(([id,label])=>
      <button key={id} className={tab===id?"chip on":"chip"} onClick={()=>setTab(id)}>{label}</button>)}</div>
    {(tab==="agenda"||tab==="clientes"||tab==="lembretes")&&<div className="list">
      {bookings.length===0&&<p>Nenhum agendamento ainda. Faça um agendamento de teste na aba Agendar.</p>}
      {[...bookings].sort((a:Booking,b:Booking)=>(a.date+a.time).localeCompare(b.date+b.time)).map((b:Booking)=><article key={b.id} className="booking">
        <div className="grow"><b>{b.client}</b> · {b.serviceName}<small>{fmtDate(b.date)} às {b.time} · {b.professional} · {money(b.price)} · {b.payment}{b.depositPaid?" · sinal pago":""} · {b.status}</small>
        <small>WhatsApp: {b.phone}{b.review?` · avaliação ${b.review}★`:""}</small></div>
        <div className="actions">
          <a className="btn small" href={wa(b)} target="_blank">Lembrar no WhatsApp</a>
          {b.status==="confirmado"&&<><button className="btn small ghost" onClick={()=>upd(b.id,{status:"concluido"})}>Concluir</button>
          <button className="btn small ghost" onClick={()=>upd(b.id,{status:"falta"})}>Falta</button>
          <button className="btn small danger" onClick={()=>upd(b.id,{status:"cancelado"})}>Cancelar</button></>}
        </div></article>)}
    </div>}
    {tab==="relatorios"&&<div className="report"><h3>Serviços mais vendidos</h3>
      {byService.length===0?<p>Sem dados ainda.</p>:byService.map(([name,n]:any)=><div key={name} className="row"><span>{name}</span><strong>{n}x</strong></div>)}
      <h3>Resumo</h3><p>Faturamento do mês: <b>{money(revenue(month))}</b> · Ticket médio: <b>{month.length?money(revenue(month)/month.length):money(0)}</b> · Faltas: <b>{noShows}</b></p></div>}
    {tab==="bloqueios"&&<div className="form">
      <label>Data<input type="date" value={blockDate} onChange={e=>setBlockDate(e.target.value)}/></label>
      <label>Horário<select value={blockTime} onChange={e=>setBlockTime(e.target.value)}><option>dia todo</option>
        {Array.from({length:22},(_,i)=>`${String(8+Math.floor(i/2)).padStart(2,"0")}:${i%2?"30":"00"}`).map(t=><option key={t}>{t}</option>)}</select></label>
      <label>Motivo<input value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button className="btn" onClick={async()=>{ const nb={id:Date.now().toString(),date:blockDate,time:blockTime,reason};
        try{ const saved=isSupabaseConfigured?await createBlock(nb):nb;
          setBlocks([...blocks,saved]); notify("Bloqueio criado.");
        }catch(e:any){ notify(e?.message||"Não foi possível bloquear."); } }}>Bloquear</button>
      {blocks.map((b:Block)=><div key={b.id} className="row"><span>{fmtDate(b.date)} · {b.time} · {b.reason}</span>
        <button className="btn small danger" onClick={async()=>{ const before=blocks;
          setBlocks(blocks.filter((x:Block)=>x.id!==b.id));
          if(isSupabaseConfigured){ try{ await deleteBlock(b.id); }
            catch{ setBlocks(before); notify("Não foi possível remover o bloqueio no banco neste login. Entre com o e-mail da dona."); } }
        }}>Remover</button></div>)}
    </div>}
    {tab==="promocao"&&<div className="form">
      <label className="check"><input type="checkbox" checked={promo.active} onChange={e=>setPromo({...promo,active:e.target.checked})}/> Promoção ativa na página inicial</label>
      <label>Título<input value={promo.title} onChange={e=>setPromo({...promo,title:e.target.value})}/></label>
      <label>Texto<textarea value={promo.text} onChange={e=>setPromo({...promo,text:e.target.value})}/></label>
      <button className="btn" onClick={()=>notify("Promoção salva!")}>Salvar promoção</button>
    </div>}
  </section>;
}

// ============================================================
// CONFIGURAÇÃO DO SALÃO — edite TUDO por cliente neste arquivo
// Troque nome, cores, serviços, preços, profissionais, horários,
// endereço, WhatsApp e PIX. Nenhum outro arquivo precisa mudar.
// ============================================================
export type Service = { id:string; name:string; category:string; price:number; duration:number; desc:string; tag?:string; gradient:string; icon:string };
export type Professional = { id:string; name:string; role:string; specialties:string[]; rating:number; gradient:string };

export const salonConfig = {
  name: "Studio Essência",
  slogan: "Beleza que realça quem você já é",
  city: "Montes Claros/MG",
  address: "Rua Lagoa dos Bagres, 233 - Carmelo, Montes Claros/MG",
  whatsapp: "5538988449402",
  whatsappDisplay: "(38) 98844-9402",
  pixKey: "38988449402",
  pixReceiver: "Nikolas Neves",
  instagram: "@studioessencia.demo",
  colors: { primary:"#6f4633", accent:"#c6a15b", bg:"#fbf6ef", ink:"#2e201b", sage:"#8fa58c", blush:"#d8a7ad", lilac:"#a99bc2" }, // paleta 2026: mocha/chocolate, bege couture, champagne bronze, sálvia e pastéis suaves
  hours: { open: 8, close: 19, intervalMinutes: 30, closedWeekdays: [0] }, // 0 = domingo
  depositPercent: 20, // sinal PIX opcional no agendamento
  // ⚠️ LOGIN SIMPLES DE DEMONSTRAÇÃO (decisão do Nikolas, 13/12/2026):
  // mantido para demonstrar o painel sem criar conta. NÃO aparece na
  // tela e NÃO lê a agenda completa do banco (RLS protege nome/telefone;
  // status/sinal/bloqueio só mudam no login real por e-mail/senha).
  // AO VENDER para um salão real, OBRIGATÓRIO antes de entregar:
  //   1. Criar a usuária da dona no Supabase Auth (e-mail + senha forte
  //      dela) e ligar em shop_members como 'owner' (ver README/guia).
  //   2. Mudar enabled para false NESTE arquivo e republicar — assim a
  //      credencial de demonstração sai do site entregue.
  //   3. Nunca reutilizar esta credencial em cliente real.
  testLogin: { enabled: true, username: "admin", password: "123456" },
  // Demonstração: nome, equipe, avaliações, galeria e endereço são
  // ilustrativos. Ao vender: isDemo=false + dados reais do salão.
  isDemo: true,
  // Promoção aplicada DE VERDADE no preço (tela e servidor usam a
  // mesma regra; no banco fica em shops.config.promotion — ao trocar
  // aqui, atualize lá também, ver guia de correções).
  promotion: { active: true, title: "Semana da Beleza Natural", percent: 20,
    serviceIds: ["gel","brow","hidratacao"],
    text: "20% OFF em esmaltação em gel, brow lamination e hidratação capilar. Só esta semana!",
    conditions: "Desconto aplicado automaticamente no preço exibido ao agendar, somente nos serviços anunciados e enquanto a promoção estiver ativa. Não acumulável com o Clube Essência nem com resgate de pontos." },
  club: { name: "Clube Essência", price: 149.9, perks: ["2 manicures + 1 pedicure por mês","1 escova modeladora mensal","10% OFF em todos os outros serviços","Prioridade nos horários de sábado","Aniversariante: spa dos pés grátis"],
    rules: "Assinatura mensal sem fidelidade: vale por 30 dias corridos a partir da contratação, renova somente com nova confirmação da cliente e pode ser cancelada a qualquer tempo pelo WhatsApp, sem multa — o acesso continua até o fim do período já pago, sem reembolso proporcional de benefícios já utilizados. Serviços do mês não utilizados não acumulam para o mês seguinte. O desconto de 10% não se acumula com promoções nem resgate de pontos. Preço pode ser reajustado com aviso de 30 dias; quem não aceitar pode cancelar sem custo." },
  loyalty: { pointsPerReal: 0.2, redeemPoints: 100, redeemValue: 20,
    rules: "Pontos são creditados somente depois que o atendimento é concluído (1 ponto a cada R$ 5 do serviço). Cancelamento, falta ou remarcação não geram pontos; se um atendimento concluído for cancelado depois, os pontos são estornados. A cada 100 pontos, a cliente pode resgatar R$ 20 de desconto em um serviço, avisando o salão antes do atendimento. Pontos não têm valor em dinheiro, não são transferíveis e expiram após 12 meses sem novo atendimento concluído." },
  cancellation: { minHours: 4, depositHoldHours: 24,
    rules: "Você pode cancelar ou remarcar sem custo até 4 horas antes do horário, em Meus horários. Depois desse prazo, ou em caso de falta sem aviso, fale com o salão no WhatsApp: o sinal, quando pago e conferido, poderá ser retido até o valor do sinal, porque o horário ficou reservado para você. Se o salão cancelar, você escolhe remarcar ou receber o reembolso integral do sinal em até 5 dias úteis, pelo mesmo meio de pagamento quando possível. Tolerância de atraso: 10 minutos; após isso o salão pode remarcar conforme a disponibilidade." },
  // Identificação do fornecedor e canal LGPD — PREENCHER com os dados
  // reais do salão ao vender (CDC/Decreto 7.962 e LGPD). Enquanto
  // isDemo=true, a tela avisa que é demonstração.
  legal: {
    providerName: "Studio Essência (demonstração)",
    providerDocument: "", // preencher CNPJ/CPF real ao vender; vazio = omitido da tela
    providerAddress: "Rua Lagoa dos Bagres, 233 - Carmelo, Montes Claros/MG",
    privacyContact: "WhatsApp (38) 98844-9402",
    systemProvider: "Nikolas Neves (fornecedor do sistema de agendamento)",
    retentionMonths: 24,
  },
};

// Preço efetivo com promoção — mesma regra do servidor (RPC).
export const effectivePrice = (s: Service): number => {
  const p = salonConfig.promotion;
  return p.active && p.serviceIds.includes(s.id)
    ? Math.round(s.price * (100 - p.percent)) / 100
    : s.price;
};

export const categories = ["Todos","Unhas","Cabelo","Maquiagem","Sobrancelha & Cílios","Depilação","Estética","Pacotes"];

const g = (a:string,b:string)=>`linear-gradient(135deg,${a},${b})`;
export const services: Service[] = [
  // UNHAS — tendências 2026: cat eye, cromado, jelly, baby boomer, amendoado
  {id:"manicure",name:"Manicure completa",category:"Unhas",price:35,duration:45,desc:"Cutilagem, lixamento, hidratação e esmaltação.",gradient:g("#e9bda6","#b9795d"),icon:"✦"},
  {id:"pedicure",name:"Pedicure completa",category:"Unhas",price:40,duration:50,desc:"Cutilagem, esfoliação, hidratação e esmaltação.",gradient:g("#d9a08c","#a85f4c"),icon:"✦"},
  {id:"gel",name:"Esmaltação em gel",category:"Unhas",price:70,duration:60,desc:"Brilho espelhado por até 21 dias, sem lascar.",tag:"Em alta 2026",gradient:g("#f0c9b8","#d18a6d"),icon:"◆"},
  {id:"along-gel",name:"Alongamento em gel",category:"Unhas",price:150,duration:120,desc:"Formato amendoado, o mais pedido do momento.",tag:"Mais pedido",gradient:g("#e5a58f","#b4654f"),icon:"◆"},
  {id:"fibra",name:"Alongamento fibra de vidro",category:"Unhas",price:170,duration:130,desc:"Leve, fino e resistente, imita a unha natural.",gradient:g("#dcae9d","#9c5a47"),icon:"◆"},
  {id:"manutencao",name:"Manutenção de alongamento",category:"Unhas",price:90,duration:75,desc:"Manutenção a cada 21 dias + troca de cor.",gradient:g("#eabfab","#c07a5f"),icon:"◆"},
  {id:"nailart",name:"Nail art premium",category:"Unhas",price:45,duration:40,desc:"Cat eye, cromado, jelly, francesinha reinventada, baby boomer.",tag:"Tendência",gradient:g("#c98a72","#7d4232"),icon:"✿"},
  {id:"spa-pes",name:"Spa dos pés",category:"Unhas",price:65,duration:60,desc:"Banho relaxante, esfoliação, massagem e hidratação profunda.",gradient:g("#b7c4ad","#7d9070"),icon:"❀"},
  // CABELO — naturalidade, babylights, curtain bangs, saúde capilar
  {id:"corte",name:"Corte feminino",category:"Cabelo",price:80,duration:60,desc:"Corte personalizado: bob, long bob, curtain bangs, camadas.",gradient:g("#8a6a58","#54382c"),icon:"✂"},
  {id:"escova",name:"Escova modeladora",category:"Cabelo",price:60,duration:50,desc:"Lavagem, escova e finalização com brilho.",gradient:g("#a67c62","#6b4636"),icon:"✂"},
  {id:"coloracao",name:"Coloração completa",category:"Cabelo",price:180,duration:120,desc:"Cor uniforme com diagnóstico e proteção dos fios.",gradient:g("#7a4a3a","#40251d"),icon:"◐"},
  {id:"balayage",name:"Balayage / babylights",category:"Cabelo",price:320,duration:180,desc:"Mechas naturais efeito sol, baixo contraste, pouca manutenção.",tag:"Em alta 2026",gradient:g("#cda26e","#8a6238"),icon:"◐"},
  {id:"luzes",name:"Mechas / luzes",category:"Cabelo",price:280,duration:160,desc:"Iluminação completa com matização e tratamento.",gradient:g("#d9b47e","#9c6b3d"),icon:"◐"},
  {id:"progressiva",name:"Progressiva / alinhamento",category:"Cabelo",price:220,duration:150,desc:"Alinhamento sem formol, brilho e redução de frizz.",gradient:g("#6e5546","#38271f"),icon:"≋"},
  {id:"hidratacao",name:"Hidratação / reconstrução",category:"Cabelo",price:90,duration:60,desc:"Cronograma capilar personalizado após diagnóstico.",gradient:g("#93a98b","#5d7255"),icon:"❀"},
  {id:"penteado",name:"Penteado para festa",category:"Cabelo",price:120,duration:70,desc:"Preso, semi-preso, ondas glamour ou tranças.",gradient:g("#9a6a7a","#5d3545"),icon:"✿"},
  // MAQUIAGEM — glow natural
  {id:"make-social",name:"Maquiagem social glow",category:"Maquiagem",price:130,duration:60,desc:"Pele natural luminosa, a queridinha de 2026.",tag:"Tendência",gradient:g("#d8a7ad","#9d6470"),icon:"✧"},
  {id:"make-noiva",name:"Maquiagem de noiva",category:"Maquiagem",price:280,duration:90,desc:"Teste incluso, produtos de longa duração e retoque.",gradient:g("#e8cdd2","#b07d89"),icon:"♡"},
  {id:"make-formanda",name:"Maquiagem formanda",category:"Maquiagem",price:160,duration:70,desc:"Produção completa para fotos e festa.",gradient:g("#c98a97","#834552"),icon:"✧"},
  // SOBRANCELHA & CÍLIOS
  {id:"design-sobr",name:"Design de sobrancelha",category:"Sobrancelha & Cílios",price:45,duration:35,desc:"Mapeamento facial e design personalizado.",gradient:g("#a88a6d","#6d5138"),icon:"⌒"},
  {id:"brow",name:"Brow lamination suave",category:"Sobrancelha & Cílios",price:110,duration:60,desc:"Fios alinhados com movimento natural, sem efeito duro.",tag:"Em alta 2026",gradient:g("#bfa07d","#82643f"),icon:"⌒"},
  {id:"lash-lift",name:"Lash lifting coreano",category:"Sobrancelha & Cílios",price:120,duration:60,desc:"Curvatura natural dos cílios com tratamento nutritivo.",tag:"Em alta 2026",gradient:g("#a99bc2","#6f6288"),icon:"⌒"},
  {id:"cilios",name:"Extensão de cílios fio a fio",category:"Sobrancelha & Cílios",price:160,duration:110,desc:"Volume natural ou brasileiro, incluindo cílios marrons.",gradient:g("#6d5570","#3c2a42"),icon:"⌒"},
  {id:"lipblush",name:"Lip blush (avaliação + sessão)",category:"Sobrancelha & Cílios",price:350,duration:120,desc:"Cor discreta e natural nos lábios, técnica suave.",tag:"Novidade",gradient:g("#d48a94","#96414f"),icon:"♡"},
  // DEPILAÇÃO
  {id:"dep-perna",name:"Depilação perna completa (cera)",category:"Depilação",price:70,duration:50,desc:"Cera morna, pele lisinha e hidratada.",gradient:g("#c4a484","#8a6a45"),icon:"✦"},
  {id:"dep-virilha",name:"Depilação virilha",category:"Depilação",price:60,duration:40,desc:"Técnica delicada, produtos para pele sensível.",gradient:g("#b08d67","#73552f"),icon:"✦"},
  {id:"dep-axila",name:"Depilação axila + buço",category:"Depilação",price:35,duration:25,desc:"Rápido e prático para o dia a dia.",gradient:g("#d0b48f","#96754d"),icon:"✦"},
  // ESTÉTICA / BEM-ESTAR
  {id:"limpeza-pele",name:"Limpeza de pele profunda",category:"Estética",price:140,duration:80,desc:"Extração, máscara calmante e hidratação glow.",gradient:g("#a8bfa5","#6f866b"),icon:"❀"},
  {id:"massagem",name:"Massagem relaxante",category:"Estética",price:120,duration:60,desc:"Alívio de tensão com óleos essenciais.",gradient:g("#8fa393","#54685a"),icon:"❀"},
  {id:"drenagem",name:"Drenagem linfática",category:"Estética",price:130,duration:60,desc:"Reduz inchaço e melhora a circulação.",gradient:g("#9db4a0","#5f7a66"),icon:"❀"},
  // PACOTES
  {id:"dia-noiva",name:"Dia da Noiva completo",category:"Pacotes",price:690,duration:300,desc:"Cabelo, maquiagem, unha, spa dos pés e massagem.",tag:"Premium",gradient:g("#e3c3cb","#9c6572"),icon:"♡"},
  {id:"combo-festa",name:"Combo festa: unha + cabelo + make",category:"Pacotes",price:290,duration:180,desc:"Produção completa em uma única visita.",tag:"Economize",gradient:g("#b9795d","#7d4232"),icon:"✧"},
  {id:"combo-semana",name:"Combo da semana: mão + pé + sobrancelha",category:"Pacotes",price:105,duration:110,desc:"O trio da manutenção semanal com desconto.",gradient:g("#d9a08c","#96604c"),icon:"✦"},
];

export const professionals: Professional[] = [
  {id:"any",name:"Qualquer profissional",role:"Primeiro horário livre",specialties:[],rating:5,gradient:g("#c6a15b","#6f4633")},
  {id:"camila",name:"Camila Duarte",role:"Hair stylist & colorista",specialties:["Cabelo"],rating:4.9,gradient:g("#8a6a58","#54382c")},
  {id:"juliana",name:"Juliana Prado",role:"Nail designer",specialties:["Unhas"],rating:5.0,gradient:g("#e9bda6","#b9795d")},
  {id:"beatriz",name:"Beatriz Lemos",role:"Maquiadora",specialties:["Maquiagem","Sobrancelha & Cílios"],rating:4.9,gradient:g("#d8a7ad","#9d6470")},
  {id:"fernanda",name:"Fernanda Rocha",role:"Esteticista",specialties:["Estética","Depilação"],rating:4.8,gradient:g("#a8bfa5","#6f866b")},
  {id:"larissa",name:"Larissa Mendes",role:"Lash & brow designer",specialties:["Sobrancelha & Cílios","Unhas"],rating:4.9,gradient:g("#a99bc2","#6f6288")},
];

export const gallery = [
  {label:"Balayage natural",gradient:g("#cda26e","#8a6238")},{label:"Nail art cat eye",gradient:g("#7d4232","#3c2119")},
  {label:"Make glow",gradient:g("#d8a7ad","#9d6470")},{label:"Brow lamination",gradient:g("#bfa07d","#82643f")},
  {label:"Alongamento amendoado",gradient:g("#e9bda6","#b4654f")},{label:"Penteado de festa",gradient:g("#9a6a7a","#5d3545")},
  {label:"Curtain bangs",gradient:g("#8a6a58","#40251d")},{label:"Spa dos pés",gradient:g("#b7c4ad","#5d7255")},
];
export const money = (v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

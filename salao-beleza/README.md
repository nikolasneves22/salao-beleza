# Studio Essência — App de Agendamento para Salão de Beleza (white-label)

Demo fictícia pronta para vender a salões de beleza femininos, no mesmo modelo do app de barbearia.

## Rodar no VS Code
```
npm install
npm run dev
```
Abra http://localhost:5173

## Editar por cliente (1 arquivo só)
Tudo fica em `src/config/salonConfig.ts`: nome, slogan, cores, endereço, WhatsApp, chave PIX,
horários, sinal PIX, promoção, clube de assinatura, serviços (nome, preço, duração, descrição),
profissionais e galeria. Troque os dados demo pelos do salão cliente.

## Funcionalidades
- Agendamento em 4 etapas: serviço → profissional → data/hora (ocupados bloqueados) → dados/pagamento
- PIX, dinheiro ou cartão, com sinal PIX opcional configurável
- Meus horários: buscar pelo WhatsApp, remarcar, cancelar, pontos de fidelidade, avaliação com estrelas
- Painel da dona com login (usuário/senha de teste em `testLogin` no config, sem aparecer na tela):
  agenda, clientes, faturamento, relatórios, faltas, lembretes com botão WhatsApp,
  bloqueio de folga/horários e promoção editável
- Clube de assinatura mensal, pacotes (dia da noiva, combo festa), galeria, promoções
- Rodapé "Desenvolvido por Nikolas Neves"

## Dados e Supabase (produção)
Nesta demo os dados ficam no navegador (localStorage), sem backend.
Para produção, conectar ao Supabase no mesmo padrão dos outros apps:
criar projeto/tabelas de agendamentos e bloqueios por salão (multi-tenant por `shop_id`),
trocar as funções de leitura/escrita em `src/App.tsx` por chamadas ao Supabase,
usar Supabase Auth para o login real da dona e desativar `testLogin`.
Lembrete automático no WhatsApp exige a API oficial do WhatsApp Business;
hoje o botão abre a conversa com a mensagem pronta (wa.me).

## Segurança
O login de teste é só para demonstração local. Antes de publicar/vender,
troque a senha e use login real. Nunca coloque credenciais reais no código.

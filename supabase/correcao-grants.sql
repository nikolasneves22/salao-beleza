-- ⚠️ ARQUIVO ANTIGO — NÃO RODE MAIS ESTE ARQUIVO.
-- A versão anterior liberava INSERT público direto em appointments,
-- que é exatamente o buraco fechado na correção de 13/12/2026.
-- Rode supabase/seguranca-correcao.sql inteiro: ele já aplica os
-- grants mínimos corretos (público cria agendamento só pela RPC
-- create_appointment, sem insert direto na tabela).
select 'Rode supabase/seguranca-correcao.sql em vez deste arquivo.' as aviso;

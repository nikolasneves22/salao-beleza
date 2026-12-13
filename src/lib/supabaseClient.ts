// Cliente Supabase — só é criado se as variáveis existirem E forem válidas.
// Sem VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY o app roda em modo
// demo local (localStorage). Se só UMA variável existir, ou o valor for
// placeholder/ inválido, isso é ERRO de configuração (supabaseConfigError):
// o app avisa na tela e NÃO finge sucesso salvando só no aparelho.
// Nenhuma credencial no código: valores vêm do .env local ou da Vercel.
// A chave publishable/anon é pública por natureza; quem protege é o RLS.
// NUNCA use a chave secreta (sb_secret_... / service_role) aqui.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const clean = (v: string | undefined) =>
  (v ?? "").trim().replace(/^["']|["']$/g, "").trim();

// Aceita o URL colado com /rest/v1 no fim (erro comum ao copiar do painel)
// e normaliza para o URL do projeto que o supabase-js espera.
const rawUrl = clean(import.meta.env.VITE_SUPABASE_URL as string | undefined);
const url = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
const anonKey = clean(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined);

const placeholder = (v: string) =>
  !v || /cole|exemplo|seu-|sua-|placeholder|xxxx/i.test(v);
const urlOk = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url);
// Chave legada é um JWT: confere o papel (role) dentro dele. Só "anon"
// pode ir para o navegador; "service_role" ignora o RLS e é recusada
// aqui mesmo começando com "eyJ" igual à anon.
const jwtRole = (key: string): string | null => {
  try {
    const payload = key.split(".")[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return (JSON.parse(json) as { role?: string }).role ?? null;
  } catch { return null; }
};
const legacyRole = anonKey.startsWith("eyJ") ? jwtRole(anonKey) : null;
const keyOk =
  !placeholder(anonKey) &&
  (anonKey.startsWith("sb_publishable_") ||
    (anonKey.startsWith("eyJ") && legacyRole === "anon"));
const secretKey =
  anonKey.startsWith("sb_secret_") || legacyRole === "service_role";

export const isSupabaseConfigured = Boolean(url && anonKey && urlOk && keyOk);

// Erro de configuração parcial/inválida: tem que aparecer na tela,
// nunca cair em demo silencioso.
export const supabaseConfigError: string | null =
  !url && !anonKey
    ? null // demo local intencional, sem banco
    : secretKey
      ? "Configuração do banco incorreta: foi usada a chave secreta. Troque pela chave publishable (sb_publishable_...) no arquivo .env e reinicie o site."
      : !url || !anonKey
        ? "Configuração do banco incompleta: falta VITE_SUPABASE_URL ou VITE_SUPABASE_ANON_KEY no arquivo .env. O agendamento NÃO foi salvo no banco."
        : !urlOk
          ? "Configuração do banco incorreta: VITE_SUPABASE_URL deve ser o URL do projeto, ex.: https://abcdefgh.supabase.co (sem /rest/v1). O agendamento NÃO foi salvo no banco."
          : !keyOk
            ? "Configuração do banco incorreta: VITE_SUPABASE_ANON_KEY deve ser a chave publishable (sb_publishable_...) ou anon. O agendamento NÃO foi salvo no banco."
            : null;

// Qual salão este site representa (linha em shops.slug).
// Cliente novo = novo slug aqui + linha no banco, sem projeto novo.
export const shopSlug =
  clean(import.meta.env.VITE_SHOP_SLUG as string | undefined) || "studio-essencia";

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url, anonKey)
  : null;

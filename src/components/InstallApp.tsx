import { useEffect, useState } from "react";

// Botão "Instalar app": aparece quando o navegador permite instalar
// (Android/Chrome). No iPhone o Safari não oferece esse botão, então
// mostramos a instrução de Adicionar à Tela de Início.
// Some sozinho quando já está aberto como aplicativo instalado.
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as any).standalone === true;

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

export default function InstallApp() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone());
  const [showHelp, setShowHelp] = useState(false);
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem("salao-install-dismissed") === "1"
  );

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BeforeInstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setDeferred(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || dismissed) return null;
  const ios = isIOS();
  if (!deferred && !ios) return null; // computador sem instalação: não polui a tela

  const install = async () => {
    if (!deferred) { setShowHelp(true); return; }
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === "accepted") setInstalled(true);
    setDeferred(null);
  };
  const dismiss = () => { localStorage.setItem("salao-install-dismissed", "1"); setDismissed(true); };

  return (
    <section className="installApp" aria-label="Instalar aplicativo">
      <img src="/icons/icon-192.png" alt="" width={52} height={52}/>
      <div className="installText">
        <strong>Salvar na tela inicial</strong>
        <span>Abre igual aplicativo, em tela cheia, sem barra do navegador.</span>
        {showHelp && ios && (
          <span className="installHelp">
            No iPhone: toque em <b>Compartilhar</b> (quadrado com seta ↑) e depois em
            <b> Adicionar à Tela de Início</b>. Pronto: o ícone Studio Essência fica na tela.
          </span>
        )}
        {showHelp && !ios && (
          <span className="installHelp">
            No Android: toque no menu <b>⋮</b> do Chrome e em <b>Instalar aplicativo</b>
            ou <b>Adicionar à tela inicial</b>.
          </span>
        )}
      </div>
      <button className="btn small" onClick={install}>
        {deferred ? "Instalar app" : "Como salvar"}
      </button>
      <button className="installClose" onClick={dismiss} aria-label="Fechar">×</button>
    </section>
  );
}

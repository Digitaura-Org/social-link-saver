import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/sonner";
import { useLanguage } from "@/contexts/LanguageContext";

const INSTALL_DISMISS_KEY = "linknest.pwaInstallDismissedAt";
const VISIT_COUNT_KEY = "linknest.visitCount";
const VISIT_SESSION_KEY = "linknest.visitCounted";
const DISMISS_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_VISITS = 2;

/** Only offer install inside the app itself, never over landing, auth or contact pages. */
function isAppPage(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/") || pathname === "/account";
}

function countVisit(): number {
  try {
    const current = Number(localStorage.getItem(VISIT_COUNT_KEY) || "0");
    if (sessionStorage.getItem(VISIT_SESSION_KEY)) return current;
    sessionStorage.setItem(VISIT_SESSION_KEY, "1");
    localStorage.setItem(VISIT_COUNT_KEY, String(current + 1));
    return current + 1;
  } catch {
    return 0;
  }
}

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || "0");
    return at > 0 && Date.now() - at < DISMISS_FOR_MS;
  } catch {
    return false;
  }
}

function rememberDismissal() {
  try {
    localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

export function PwaInstallPrompt() {
  const { t } = useLanguage();
  const tRef = useRef(t);
  const deferredRef = useRef<BeforeInstallPromptEvent | null>(null);
  const toastShownRef = useRef(false);

  tRef.current = t;

  useEffect(() => {
    const visits = countVisit();
    if (!("serviceWorker" in navigator)) return;
    if (window.matchMedia("(display-mode: standalone)").matches) return;
    if (visits < MIN_VISITS || recentlyDismissed()) return;

    let pollTimer: number | undefined;

    const show = () => {
      if (toastShownRef.current || !deferredRef.current) return;
      if (!isAppPage(window.location.pathname)) return;
      toastShownRef.current = true;
      if (pollTimer) window.clearInterval(pollTimer);

      toast(tRef.current("pwa.installTitle"), {
        id: "pwa-install",
        description: tRef.current("pwa.installDescription"),
        duration: 15000,
        closeButton: true,
        onDismiss: rememberDismissal,
        action: {
          label: tRef.current("pwa.install"),
          onClick: () => {
            const prompt = deferredRef.current;
            if (!prompt) return;
            void prompt.prompt();
            void prompt.userChoice.then((choice) => {
              if (choice.outcome === "dismissed") rememberDismissal();
              deferredRef.current = null;
            });
          },
        },
        cancel: {
          label: tRef.current("pwa.notNow"),
          onClick: rememberDismissal,
        },
      });
    };

    const onBeforeInstall = (e: BeforeInstallPromptEvent) => {
      e.preventDefault();
      deferredRef.current = e;
      show();
      // The SPA may still be on the landing page; offer once the user reaches the app.
      if (!toastShownRef.current && !pollTimer) {
        pollTimer = window.setInterval(show, 2000);
      }
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, []);

  return null;
}

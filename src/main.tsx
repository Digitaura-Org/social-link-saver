import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { bootstrapPendingShareFromWindow, registerShareLaunchQueueNavigation } from "./lib/pendingShare";
import "./index.css";

// Light theme only (kept out of index.html so the CSP can forbid inline scripts).
document.documentElement.classList.remove("dark");
try {
  localStorage.removeItem("theme");
} catch {
  /* ignore */
}

bootstrapPendingShareFromWindow();
registerShareLaunchQueueNavigation();

createRoot(document.getElementById("root")!).render(<App />);

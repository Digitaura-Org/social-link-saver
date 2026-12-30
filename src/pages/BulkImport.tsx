import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ClipboardPaste, FileUp, Layers, Loader2, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useTranslation } from "@/contexts/LanguageContext";
import { useToast } from "@/hooks/use-toast";
import { AppNavbar } from "@/components/app/AppNavbar";
import { AppBottomNav } from "@/components/app/AppBottomNav";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { BulkImportError, parseExportFiles, parsePastedLinks, type FoundLink } from "@/lib/bulkImport";
import { detectPlatformFromUrl } from "@/lib/urlMetadata";
import { cn } from "@/lib/utils";

const CHUNK_SIZE = 200;
const POLL_MS = 4000;

const HELP = [
  { id: "instagram", title: "platforms.instagram", steps: "bulkImport.instagramSteps" },
  { id: "facebook", title: "platforms.facebook", steps: "bulkImport.facebookSteps" },
  { id: "tiktok", title: "platforms.tiktok", steps: "bulkImport.tiktokSteps" },
  { id: "youtube", title: "platforms.youtube", steps: "bulkImport.youtubeSteps" },
] as const;

const cardClass = "rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6";

const BulkImport = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [pasted, setPasted] = useState("");
  const [found, setFound] = useState<FoundLink[] | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);
  const [status, setStatus] = useState<{ pending: number; done: number; failed: number } | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.getBulkImportStatus());
    } catch {
      /* a missed poll is harmless; the next one catches up */
    }
  }, []);

  // Also shows progress when the user comes back while titles are still being added.
  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const pending = status?.pending ?? 0;
  useEffect(() => {
    if (pending === 0) return;
    const timer = window.setInterval(() => void refreshStatus(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [pending, refreshStatus]);

  const byPlatform = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of found ?? []) {
      const platform = detectPlatformFromUrl(link.url);
      counts.set(platform, (counts.get(platform) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [found]);

  const showError = (description: string) =>
    toast({ title: t("common.error"), description, variant: "destructive" });

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setReading(true);
    setResult(null);
    try {
      setFound(await parseExportFiles(files));
    } catch (error) {
      setFound(null);
      const noLinks = error instanceof BulkImportError && error.code === "NO_LINKS";
      showError(t(noLinks ? "bulkImport.noLinksInFile" : "bulkImport.unreadable"));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handlePaste = () => {
    const links = parsePastedLinks(pasted);
    setResult(null);
    if (links.length === 0) {
      showError(t("bulkImport.noLinksPasted"));
      return;
    }
    setFound(links);
  };

  const handleImport = async () => {
    if (!found) return;
    let imported = 0;
    let skipped = 0;
    let done = 0;
    setSent(0);
    try {
      for (; done < found.length; done += CHUNK_SIZE) {
        const chunk = await api.bulkImportLinks(found.slice(done, done + CHUNK_SIZE));
        imported += chunk.imported;
        skipped += chunk.duplicates + chunk.invalid;
        setSent(Math.min(done + CHUNK_SIZE, found.length));
      }
      setFound(null);
      setPasted("");
    } catch (error) {
      // Keep what is left, so pressing Import again carries on from here.
      setFound(found.slice(done));
      showError(error instanceof Error ? error.message : t("library.importFailed"));
    } finally {
      setSent(null);
      if (done > 0) setResult({ imported, skipped });
      void refreshStatus();
    }
  };

  const busy = reading || sent !== null;
  const looked = (status?.done ?? 0) + (status?.failed ?? 0);

  return (
    <div className="landing-page min-h-screen bg-gray-50 text-gray-900">
      <AppNavbar />

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 pb-24 sm:px-6 md:pb-10 lg:px-8 lg:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-gray-900 sm:text-3xl">
              <Layers className="h-7 w-7 text-primary" />
              {t("bulkImport.title")}
            </h1>
            <p className="mt-2 max-w-xl text-sm text-gray-500 sm:text-base">{t("bulkImport.subtitle")}</p>
          </div>
          <Button asChild variant="outline" className="rounded-full border-gray-200">
            <Link to="/app">{t("nav.goToDashboard")}</Link>
          </Button>
        </div>

        {result && (
          <section role="status" className="flex gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">{t("bulkImport.imported", { count: result.imported })}</p>
              {result.skipped > 0 && (
                <p className="text-sm">{t("bulkImport.skipped", { count: result.skipped })}</p>
              )}
            </div>
          </section>
        )}

        {status && pending > 0 && (
          <section className={cardClass}>
            <p className="font-semibold">{t("bulkImport.addingTitles", { count: pending })}</p>
            <p className="mb-3 mt-1 text-sm text-gray-500">{t("bulkImport.canLeave")}</p>
            <Progress value={(looked / (looked + pending)) * 100} aria-label={t("bulkImport.title")} />
          </section>
        )}

        {status && pending === 0 && status.failed > 0 && (
          <p className="text-sm text-gray-500">{t("bulkImport.basicTitles", { count: status.failed })}</p>
        )}

        {found ? (
          <section className={cardClass}>
            <h2 className="text-lg font-bold">{t("bulkImport.found", { count: found.length })}</h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {byPlatform.map(([platform, count]) => (
                <li key={platform} className="rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700">
                  <bdi>{platform}</bdi>: {count}
                </li>
              ))}
            </ul>
            <ul className="mt-4 divide-y divide-gray-100 text-sm text-gray-600">
              {found.slice(0, 5).map((link) => (
                <li key={link.url} className="truncate py-2" dir="auto">
                  {link.title}
                </li>
              ))}
              {found.length > 5 && (
                <li className="py-2 text-gray-500">{t("bulkImport.more", { count: found.length - 5 })}</li>
              )}
            </ul>
            {sent !== null && (
              <Progress
                className="mt-4"
                value={(sent / found.length) * 100}
                aria-label={t("bulkImport.importing")}
              />
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <Button className="rounded-full" disabled={busy} onClick={() => void handleImport()}>
                {sent !== null ? t("bulkImport.importing") : t("bulkImport.importAll", { count: found.length })}
              </Button>
              <Button variant="outline" className="rounded-full" disabled={busy} onClick={() => setFound(null)}>
                {t("common.cancel")}
              </Button>
            </div>
          </section>
        ) : (
          <>
            <section className={cardClass}>
              <h2 className="text-lg font-bold">{t("bulkImport.fileTitle")}</h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  void handleFiles([...e.dataTransfer.files]);
                }}
                className={cn(
                  "mt-3 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 bg-gray-50 px-4 py-10 text-center transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  dragging && "border-primary bg-indigo-50",
                )}
              >
                {reading ? (
                  <Loader2 className="h-7 w-7 animate-spin text-primary" />
                ) : (
                  <FileUp className="h-7 w-7 text-primary" />
                )}
                <span className="font-semibold">
                  {reading ? t("bulkImport.reading") : t("bulkImport.dropFile")}
                </span>
                <span className="text-sm text-gray-500">{t("bulkImport.fileTypes")}</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".zip,.json,.html,.htm,.txt,.csv"
                className="hidden"
                onChange={(e) => void handleFiles([...(e.target.files ?? [])])}
              />
              <p className="mt-3 flex items-start gap-2 text-sm text-gray-500">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                {t("bulkImport.privacy")}
              </p>

              <h3 className="mt-6 font-semibold">{t("bulkImport.howToGet")}</h3>
              <Accordion type="single" collapsible>
                {HELP.map(({ id, title, steps }) => (
                  <AccordionItem key={id} value={id}>
                    <AccordionTrigger>{t(title)}</AccordionTrigger>
                    <AccordionContent className="whitespace-pre-line leading-relaxed text-gray-600">
                      {t(steps)}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </section>

            <section className={cardClass}>
              <Label htmlFor="bulk-paste" className="text-lg font-bold">
                {t("bulkImport.pasteTitle")}
              </Label>
              <Textarea
                id="bulk-paste"
                dir="ltr"
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder={"https://www.tiktok.com/...\nhttps://www.instagram.com/..."}
                className="mt-3 min-h-[140px] rounded-xl border-gray-200 bg-gray-50"
              />
              <Button className="mt-3 gap-2 rounded-full" disabled={busy || !pasted.trim()} onClick={handlePaste}>
                <ClipboardPaste className="h-4 w-4" />
                {t("bulkImport.findLinks")}
              </Button>
            </section>
          </>
        )}
      </main>

      <AppBottomNav />
    </div>
  );
};

export default BulkImport;

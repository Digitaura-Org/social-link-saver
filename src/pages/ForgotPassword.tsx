import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { useTranslation } from "@/contexts/LanguageContext";
import { useToast } from "@/hooks/use-toast";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ForgotPassword = () => {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const { toast } = useToast();
  const { t } = useTranslation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (error: unknown) {
      toast({
        title: t("common.error"),
        description: error instanceof Error ? error.message : t("common.error"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t("auth.forgotTitle")}
      subtitle={t("auth.forgotSubtitle")}
      promoTitle={t("auth.promoLoginTitle")}
      promoHighlight={t("auth.promoLoginHighlight")}
    >
      {sent ? (
        <p role="status" className="rounded-xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-900">
          {t("auth.resetLinkSent")}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-gray-700">
              {t("common.email")}
            </Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder={t("auth.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 rounded-xl border-gray-200 bg-gray-50 focus-visible:ring-indigo-500"
              required
            />
          </div>
          <Button type="submit" className="h-11 w-full rounded-full text-base" disabled={loading}>
            {loading ? t("auth.sending") : t("auth.sendResetLink")}
          </Button>
        </form>
      )}

      <div className="mt-6 text-center text-sm">
        <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline">
          {t("auth.backToLogin")}
        </Link>
      </div>
    </AuthLayout>
  );
};

export default ForgotPassword;

import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useTranslation } from "@/contexts/LanguageContext";
import { useToast } from "@/hooks/use-toast";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PASSWORD_MIN = 8;

const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const { refreshUser } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < PASSWORD_MIN) {
      toast({ title: t("auth.weakPassword"), description: t("auth.passwordMinLength"), variant: "destructive" });
      return;
    }
    if (password !== confirm) {
      toast({ title: t("common.error"), description: t("auth.passwordsDontMatch"), variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      await api.resetPassword(token, password);
      await refreshUser();
      toast({ title: t("common.success"), description: t("auth.resetSuccess") });
      navigate("/app");
    } catch (error: unknown) {
      toast({
        title: t("common.error"),
        description: error instanceof Error ? error.message : t("auth.linkInvalid"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const fieldClass = "h-11 rounded-xl border-gray-200 bg-gray-50 focus-visible:ring-indigo-500";

  return (
    <AuthLayout
      title={t("auth.resetTitle")}
      subtitle={t("auth.resetSubtitle")}
      promoTitle={t("auth.promoLoginTitle")}
      promoHighlight={t("auth.promoLoginHighlight")}
    >
      {!token ? (
        <p className="rounded-xl border border-red-100 bg-red-50 p-4 text-sm text-red-800">{t("auth.linkInvalid")}</p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="password" className="text-gray-700">
              {t("auth.newPassword")}
            </Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldClass}
              required
            />
            <p className="text-xs text-gray-400">{t("auth.passwordHint")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm" className="text-gray-700">
              {t("auth.confirmPassword")}
            </Label>
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={fieldClass}
              required
            />
          </div>
          <Button type="submit" className="h-11 w-full rounded-full text-base" disabled={loading}>
            {loading ? t("common.saving") : t("auth.setNewPassword")}
          </Button>
        </form>
      )}

      <div className="mt-6 flex justify-center gap-4 text-center text-sm">
        <Link to="/forgot-password" className="font-semibold text-indigo-600 hover:underline">
          {t("auth.requestNewLink")}
        </Link>
        <Link to="/login" className="font-semibold text-indigo-600 hover:underline">
          {t("auth.backToLogin")}
        </Link>
      </div>
    </AuthLayout>
  );
};

export default ResetPassword;

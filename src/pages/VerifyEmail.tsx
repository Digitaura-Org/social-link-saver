import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useTranslation } from "@/contexts/LanguageContext";
import { useToast } from "@/hooks/use-toast";
import { AuthLayout } from "@/components/auth/AuthLayout";

/** Landing page for the link in the confirmation email: /verify-email?token=… */
const VerifyEmail = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [failed, setFailed] = useState(!token);
  const startedRef = useRef(false);
  const { refreshUser } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!token || startedRef.current) return;
    startedRef.current = true;
    (async () => {
      try {
        await api.verifyEmail(token);
        await refreshUser();
        toast({ title: t("common.success"), description: t("auth.verifySuccess") });
        navigate("/app", { replace: true });
      } catch {
        setFailed(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <AuthLayout
      title={failed ? t("auth.emailNotVerifiedTitle") : t("auth.verifyingTitle")}
      subtitle={failed ? t("auth.linkInvalid") : ""}
      promoTitle={t("auth.promoSignupTitle")}
      promoHighlight={t("auth.promoSignupHighlight")}
    >
      {failed ? (
        <div className="text-center text-sm">
          <Link to="/login" className="font-semibold text-indigo-600 hover:underline">
            {t("auth.backToLogin")}
          </Link>
        </div>
      ) : (
        <div className="flex justify-center py-6">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
        </div>
      )}
    </AuthLayout>
  );
};

export default VerifyEmail;

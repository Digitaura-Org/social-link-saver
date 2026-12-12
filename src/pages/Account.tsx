import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useTranslation } from "@/contexts/LanguageContext";
import { api } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { AppNavbar } from "@/components/app/AppNavbar";
import { AppBottomNav } from "@/components/app/AppBottomNav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { LogOut, ShieldCheck, Trash2, User } from "lucide-react";
import { SaveFromAppsSheet } from "@/components/SaveFromAppsSheet";

interface UserProfile {
  full_name: string | null;
  avatar_url: string | null;
}

const Account = () => {
  const { user, signOut } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);

  useEffect(() => {
    if (user) {
      fetchProfile();
    }
  }, [user]);

  const fetchProfile = async () => {
    if (!user) return;

    try {
      const { user: userData } = await api.getUserProfile();
      const profileData: UserProfile | null = userData?.profile
        ? {
            full_name: userData.profile.fullName ?? null,
            avatar_url: userData.profile.avatarUrl ?? null,
          }
        : null;

      setFullName(profileData?.full_name || userData?.fullName || "");
    } catch {
      toast({
        title: t("common.error"),
        description: t("account.loadProfileFailed"),
        variant: "destructive",
      });
    }
    setProfileLoading(false);
  };

  const handleUpdateProfile = async () => {
    if (!user) return;

    setLoading(true);

    try {
      await api.updateUserProfile({
        fullName: fullName || undefined,
      });

      toast({
        title: t("common.success"),
        description: t("account.profileUpdated"),
      });

      fetchProfile();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : t("account.updateProfileFailed");
      toast({
        title: t("common.error"),
        description: message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/login");
  };

  const handleSignOutEverywhere = async () => {
    setSigningOutAll(true);
    try {
      await api.logoutAll();
      await signOut();
      toast({ title: t("common.success"), description: t("account.signedOutEverywhere") });
      navigate("/login");
    } catch (error: unknown) {
      toast({
        title: t("common.error"),
        description: error instanceof Error ? error.message : t("common.error"),
        variant: "destructive",
      });
    } finally {
      setSigningOutAll(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletePassword) return;
    setDeleting(true);
    try {
      await api.deleteAccount(deletePassword);
      await signOut();
      toast({ title: t("common.success"), description: t("account.accountDeleted") });
      navigate("/");
    } catch (error: unknown) {
      toast({
        title: t("common.error"),
        description: error instanceof Error ? error.message : t("common.error"),
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  if (profileLoading) {
    return (
      <div className="landing-page min-h-screen bg-gray-50">
        <AppNavbar />
        <div className="flex min-h-[calc(100vh-65px)] items-center justify-center pb-24 md:pb-0">
          <div className="text-center">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
            <p className="text-gray-500">{t("common.loading")}</p>
          </div>
        </div>
        <AppBottomNav />
      </div>
    );
  }

  return (
    <div className="landing-page min-h-screen bg-gray-50 text-gray-900">
      <AppNavbar />

      <main className="mx-auto max-w-3xl px-4 py-8 pb-24 sm:px-6 md:pb-10 lg:px-8 lg:py-10">
        <div
          className="mb-8 animate-fade-in-up opacity-0"
          style={{ animationDelay: "100ms", animationFillMode: "forwards" }}
        >
          <p className="mb-1 text-xs font-bold uppercase tracking-widest text-primary">{t("nav.account")}</p>
          <h1 className="text-2xl font-extrabold text-gray-900 sm:text-3xl">{t("account.title")}</h1>
        </div>

        <div className="space-y-6">
          <section
            className="animate-fade-in-up rounded-2xl border border-gray-100 bg-white p-6 opacity-0 shadow-sm sm:p-8"
            style={{ animationDelay: "200ms", animationFillMode: "forwards" }}
          >
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600">
                <User className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900">{t("account.profile")}</h2>
                <p className="text-sm text-gray-500">{t("account.profileDesc")}</p>
              </div>
            </div>

            <div className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-gray-700">
                  {t("common.email")}
                </Label>
                <Input
                  id="email"
                  type="email"
                  value={user?.email || ""}
                  disabled
                  className="rounded-xl border-gray-200 bg-gray-50"
                />
                <p className="text-xs text-gray-400">{t("account.emailCannotChange")}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="fullName" className="text-gray-700">
                  {t("account.fullName")}
                </Label>
                <Input
                  id="fullName"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={t("account.namePlaceholder")}
                  className="rounded-xl border-gray-200 bg-gray-50 focus-visible:ring-indigo-500"
                />
              </div>
              <Button
                onClick={handleUpdateProfile}
                disabled={loading}
                className="rounded-full px-6"
              >
                {loading ? t("common.saving") : t("common.saveChanges")}
              </Button>
            </div>
          </section>

          <section
            className="animate-fade-in-up rounded-2xl border border-gray-100 bg-white p-6 opacity-0 shadow-sm sm:p-8"
            style={{ animationDelay: "300ms", animationFillMode: "forwards" }}
          >
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-600">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900">{t("account.security")}</h2>
                <p className="text-sm text-gray-500">{t("account.securityDesc")}</p>
              </div>
            </div>

            <div className="space-y-5">
              <Button
                variant="outline"
                onClick={handleSignOutEverywhere}
                disabled={signingOutAll}
                className="rounded-full"
              >
                <LogOut className="me-2 h-4 w-4" />
                {t("account.signOutEverywhere")}
              </Button>

              <div className="rounded-xl border border-red-100 bg-red-50/60 p-4">
                <p className="font-semibold text-red-900">{t("account.deleteAccount")}</p>
                <p className="mt-1 text-sm text-red-800/80">{t("account.deleteAccountDesc")}</p>
                <p className="mt-1 text-xs text-red-800/70">{t("account.exportBeforeDelete")}</p>
                <Button
                  variant="destructive"
                  className="mt-3 rounded-full"
                  onClick={() => {
                    setDeletePassword("");
                    setDeleteOpen(true);
                  }}
                >
                  <Trash2 className="me-2 h-4 w-4" />
                  {t("account.deleteAccount")}
                </Button>
              </div>
            </div>

            <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
              <AlertDialogContent>
                <form onSubmit={handleDeleteAccount} className="space-y-4">
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("account.deleteConfirmTitle")}</AlertDialogTitle>
                    <AlertDialogDescription>{t("account.deleteConfirmDesc")}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <div className="space-y-2">
                    <Label htmlFor="delete-password" className="text-gray-700">
                      {t("auth.password")}
                    </Label>
                    <Input
                      id="delete-password"
                      type="password"
                      autoComplete="current-password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      className="rounded-xl"
                      required
                    />
                  </div>
                  <AlertDialogFooter>
                    <AlertDialogCancel type="button" disabled={deleting}>
                      {t("common.cancel")}
                    </AlertDialogCancel>
                    <Button type="submit" variant="destructive" disabled={deleting || !deletePassword}>
                      {deleting ? t("account.deleting") : t("account.deleteConfirmButton")}
                    </Button>
                  </AlertDialogFooter>
                </form>
              </AlertDialogContent>
            </AlertDialog>
          </section>

          <section
            className="animate-fade-in-up rounded-2xl border border-gray-100 bg-white p-6 opacity-0 shadow-sm sm:p-8"
            style={{ animationDelay: "400ms", animationFillMode: "forwards" }}
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-gray-900">{t("shareFromApps.title")}</h2>
                <p className="text-sm text-gray-500">{t("shareFromApps.subtitle")}</p>
              </div>
              <SaveFromAppsSheet className="rounded-full" />
            </div>
          </section>

          <section
            className="animate-fade-in-up rounded-2xl border border-gray-100 bg-white p-6 opacity-0 shadow-sm"
            style={{ animationDelay: "450ms", animationFillMode: "forwards" }}
          >
            <Button
              variant="destructive"
              onClick={handleSignOut}
              className="h-11 w-full rounded-full"
            >
              <LogOut className="me-2 h-4 w-4" />
              {t("account.signOut")}
            </Button>
          </section>
        </div>
      </main>
      <AppBottomNav />
    </div>
  );
};

export default Account;

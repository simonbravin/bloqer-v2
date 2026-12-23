import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { confirmAccountEmailChange, freshLogin, ServiceError } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { AuthCard } from "@/features/auth/components/auth-card";
import { PreviousSession } from "@/features/auth/components/login-form";
import { Reauthenticate } from "@/features/auth/components/reauthenticate";
import { getSession } from "@/lib/auth";
import { EMAIL_CHANGE_COOKIE, EMAIL_CHANGE_PATH, emailChangeCookieOptions } from "@/lib/email-change-cookie";

export const metadata = { title: "Confirmar correo de acceso — Bloqer" };
const login = `/login?callbackUrl=${EMAIL_CHANGE_PATH}`;

async function confirm(form: FormData) {
  "use server";
  const user = (await getSession())?.user;
  if (!user?.id) redirect(login);
  const jar = await cookies();
  try {
    await confirmAccountEmailChange({
      token: jar.get(EMAIL_CHANGE_COOKIE)?.value, newEmail: form.get("newEmail"),
    }, {
      userId: user.id, pwdAt: user.pwdAt ?? null,
      verifiedLoginAt: user.verifiedLoginAt, loginInstance: user.loginInstance,
    });
  } catch (error) {
    if (error instanceof ServiceError && error.code === "UNAUTHORIZED") redirect(EMAIL_CHANGE_PATH);
    if (error instanceof ServiceError) redirect(`${EMAIL_CHANGE_PATH}?error=invalid`);
    redirect(`${EMAIL_CHANGE_PATH}?error=unknown`);
  }
  jar.set(EMAIL_CHANGE_COOKIE, "", { ...emailChangeCookieOptions, maxAge: 0 });
  redirect("/login?correoActualizado=1");
}

export default async function ConfirmEmailChangePage({
  searchParams,
}: { searchParams: Promise<{ error?: string }> }) {
  const user = (await getSession())?.user;
  if (!user?.id) redirect(login);
  const { error } = await searchParams;
  const hasLink = (await cookies()).has(EMAIL_CHANGE_COOKIE);
  return (
    <AuthCard title="Confirmar correo de acceso" description="Este cambio se aplica a todas tus organizaciones." logoHref={null}>
      <PreviousSession email={user.email} callbackUrl={EMAIL_CHANGE_PATH} />
      {!hasLink ? (
        <AuthAlert variant="error">Abrí el enlace que recibiste en el correo nuevo. Si venció, solicitá otro al administrador.</AuthAlert>
      ) : !freshLogin(user) ? (
        <Reauthenticate email={user.email ?? ""} allowGoogle={false} />
      ) : (
        <form action={confirm} className="space-y-4">
          {error && <AuthAlert variant="error">{error === "invalid"
            ? "Revisá la cuenta y el correo nuevo. Si el enlace venció, se usó o la solicitud cambió, pedí otro."
            : "No pudimos comprobar el resultado. Revisá tu cuenta antes de volver a intentar."}</AuthAlert>}
          <Label htmlFor="newEmail">Escribí el correo donde recibiste el enlace</Label>
          <Input type="email" id="newEmail" name="newEmail" autoComplete="off" required maxLength={320} />
          <p className="text-sm text-muted-foreground">
            Si confirmás, se cerrarán tus sesiones. Volvé a entrar con el correo nuevo y tu contraseña actual.
            Si no pediste el cambio, cerrá esta página.
          </p>
          <Button type="submit" className="w-full">Confirmar cambio de correo</Button>
        </form>
      )}
    </AuthCard>
  );
}

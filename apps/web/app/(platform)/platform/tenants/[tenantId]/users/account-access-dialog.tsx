"use client";

import { useActionState, useId } from "react";
import { KeyRound, Mail } from "lucide-react";
import { requestAccountAccessAction } from "@/app/(platform)/platform-account-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { Reauthenticate } from "@/features/auth/components/reauthenticate";

type Props = {
  tenantId: string;
  membershipId: string;
  userId: string;
  email: string;
  operatorId: string;
  operatorEmail: string;
  fresh: boolean;
  canChangeEmail: boolean;
};

export function AccountAccessDialog(props: Props) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Gestionar acceso de ${props.email}`}>
          <KeyRound className="size-4" aria-hidden /> Gestionar acceso
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Gestionar acceso</DialogTitle>
          <DialogDescription className="break-all">{props.email}</DialogDescription>
        </DialogHeader>
        <AccessForms {...props} />
      </DialogContent>
    </Dialog>
  );
}

function AccessForms({ operatorEmail, fresh, canChangeEmail, ...target }: Props) {
  const id = useId();
  const [result, submit, pending] = useActionState(requestAccountAccessAction.bind(null, target), {});
  if (!fresh || result.reauthenticate) {
    return (
      <div className="space-y-3">
        <p className="break-words text-sm">Verificá tu cuenta de administrador <strong>{operatorEmail}</strong> para continuar.</p>
        <Reauthenticate email={operatorEmail} />
      </div>
    );
  }
  return (
    <div className="space-y-5 text-sm">
      <p className="text-muted-foreground">
        El acceso es el mismo para todas las organizaciones de esta persona. Sus datos y roles se conservan.
      </p>
      {canChangeEmail ? (
        <form action={submit} className="space-y-3">
          <input type="hidden" name="operation" value="change" />
          <Label htmlFor={id}>Nuevo correo de acceso</Label>
          <Input id={id} type="email" name="newEmail" autoComplete="off" required maxLength={320} />
          <p className="text-muted-foreground">
            La persona tiene una hora para confirmar con su correo anterior y su contraseña actual.
            No necesita recibir mensajes en la dirección anterior.
          </p>
          <Button type="submit" disabled={pending}>
            <Mail className="size-4" aria-hidden /> Enviar verificación
          </Button>
        </form>
      ) : (
        <AuthAlert variant="info">El correo está vinculado a un proveedor externo y no se puede cambiar desde acá.</AuthAlert>
      )}
      <form action={submit} className="space-y-3 border-t pt-4">
        <input type="hidden" name="operation" value="reset" />
        <h3 className="font-medium">Restablecer contraseña</h3>
        <p className="text-muted-foreground">
          El enlace se envía al correo vigente, <strong className="break-all">{target.email}</strong>.
          Si cambió, actualizá la lista antes de continuar.
        </p>
        <Button type="submit" className="h-auto whitespace-normal" variant="outline" disabled={pending}>Enviar enlace de restablecimiento</Button>
      </form>
      {pending ? <p role="status">Enviando…</p> : result.error
        ? <AuthAlert variant="error">{result.error}</AuthAlert>
        : result.message && <AuthAlert variant="success">{result.message}</AuthAlert>}
    </div>
  );
}

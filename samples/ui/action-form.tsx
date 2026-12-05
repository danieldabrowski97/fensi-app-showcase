"use client";

import { useRouter } from "next/navigation";
import { type ComponentProps, useRef, useTransition } from "react";
import type { Result } from "@/lib/action";
import { notify } from "@/lib/toast-store";

export function ActionForm({
  action,
  kind,
  success,
  successByIntent,
  redirectTo,
  reset = true,
  children,
  ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit"> & {
  action: (form: FormData) => Promise<Result>;
  kind: "save" | "update";
  success: string;
  successByIntent?: Record<string, string>;
  redirectTo?: string;
  reset?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const sending = useRef(false);
  return (
    <form
      {...props}
      action={action as unknown as (form: FormData) => Promise<void>}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        if (sending.current) return;
        sending.current = true;
        const form = event.currentTarget;
        const data = new FormData(form, (event.nativeEvent as SubmitEvent).submitter);
        start(async () => {
          try {
            if (!(await notify(action(data), kind, successByIntent?.[String(data.get("intent"))] ?? success))) return;
            if (reset) form.reset();
            if (redirectTo) router.push(redirectTo);
          } finally {
            sending.current = false;
          }
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
    </form>
  );
}

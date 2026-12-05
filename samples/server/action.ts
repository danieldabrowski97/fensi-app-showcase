import { unstable_rethrow } from "next/navigation";
import { UserError } from "@fensi/shared";

export type Result = { ok: true } | { ok: false; error: string };

export const GENERIC_ERROR = "Nie udało się zapisać. Spróbuj ponownie.";

export async function attempt(action: () => Promise<unknown>): Promise<Result> {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof UserError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

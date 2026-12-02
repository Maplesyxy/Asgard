import { z } from "zod";
import { ProviderError } from "./providers";
/**
 * The check every IPC call from the page passes before its handler runs.
 *
 * Kept apart from `index.ts` so it can be tested without Electron: the entry
 * point reads three facts off the event and hands them here. A call is served
 * only when it comes from the app's own page, in the main window, from that
 * window's top frame. Anything else -- a frame inside a preview, a second
 * window, a page that navigated somewhere -- is refused before its arguments
 * are even parsed.
 */
export interface Caller {
  /** The URL of the frame that sent the call. */
  frameUrl?: string;
  /** The call came from the main window's own web contents. */
  fromWindow: boolean;
  /** The sending frame is that window's top frame, not one inside it. */
  topFrame: boolean;
}
/** Where the app's page is served from: the dev server, or the built file. */
export interface Origin {
  devURL?: string;
  renderer: string;
}
export function trustedSender(caller: Caller, origin: Origin) {
  const url = caller.frameUrl;
  const page = origin.devURL
    ? url === origin.devURL + "/" || url === origin.devURL
    : url === origin.renderer;
  return page && caller.fromWindow && caller.topFrame;
}
/**
 * Run one handler: refuse an untrusted sender, parse the arguments against
 * the handler's schema, and turn whatever goes wrong into a message that is
 * safe to show (no schema dump, no SQL, no provider payload).
 */
export async function guarded<S extends z.ZodTypeAny>(
  caller: Caller,
  origin: Origin,
  schema: S,
  args: unknown,
  fn: (value: z.infer<S>) => unknown,
) {
  if (!trustedSender(caller, origin)) throw new Error("Untrusted IPC sender.");
  try {
    return await fn(schema.parse(args));
  } catch (e) {
    if (e instanceof z.ZodError)
      throw new Error(
        "Invalid input: " +
          e.issues.map((i) => i.path.join(".") + " " + i.message).join("; "),
      );
    if (e instanceof ProviderError) throw new Error(e.message);
    if (e instanceof Error && /SQLITE|SQL|constraint/i.test(e.message))
      throw new Error("The local database operation could not be completed.");
    throw new Error(e instanceof Error ? e.message : "Operation failed.");
  }
}

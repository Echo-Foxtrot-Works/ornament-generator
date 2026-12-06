import type { Handle } from "@sveltejs/kit/hooks";
import { ATOMM_SDK_URL } from "#lib/atomm/sdk.ts";

// Runs at prerender time. Only the Atomm package loads the platform SDK.
export const handle: Handle = ({ event, resolve }) =>
  resolve(event, {
    transformPageChunk: ({ html }) => html.replace("%ornaments.atomm%", import.meta.env.VITE_SITE_ENV === "atomm" ? `<script async src="${ATOMM_SDK_URL}"></script>` : ""),
  });

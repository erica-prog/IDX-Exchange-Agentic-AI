// Images carried inside the email rather than linked: the web app is not reachable from the internet, so
// nothing can host them. The logo travels as an inline attachment and the HTML refers to it by content ID.

import { fileURLToPath } from "node:url";

export const LOGO_CID = "idx-logo";
/** The logo exported at 2x from the email design: opaque, shown at 197x83. */
export const LOGO_PATH = fileURLToPath(new URL("./assets/idx-exchange-logo-email.png", import.meta.url));

export interface InlineAttachment {
  filename: string;
  path: string;
  cid: string;
  contentType: string;
  contentDisposition: "inline";
}

/** The inline images an email body refers to; none when it refers to none. */
export function inlineAttachments(html: string): InlineAttachment[] {
  return html.includes(`cid:${LOGO_CID}`) ? [{ filename: "idx-exchange-logo.png", path: LOGO_PATH, cid: LOGO_CID, contentType: "image/png", contentDisposition: "inline" }] : [];
}

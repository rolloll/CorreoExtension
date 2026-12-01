// Hands mails over to Sorta (the contract-filing desktop app): each mail is saved as a
// .eml into <Downloads>/Sorta-inbox. Sorta watches that folder, pulls the attachments out
// and files them under its own naming rule, so Correo only has to drop the raw message.
//
// Chrome extensions can only write below the Downloads folder, which is why the folder
// is fixed here and Sorta is the side that is configurable.
import { getRawMessage, mapWithConcurrency, type DayMessage } from "./gmail/api";

export const SORTA_FOLDER = "Sorta-inbox";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// ASCII-only so the name survives any Windows locale; Sorta reads sender / subject / date
// from the message headers, not from this name. The Gmail id keeps re-sending idempotent.
export function sortaFileName(m: Pick<DayMessage, "messageId" | "timeMs">): string {
  const d = new Date(m.timeMs);
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${SORTA_FOLDER}/${stamp}_${m.messageId.replace(/[^A-Za-z0-9]/g, "")}.eml`;
}

export interface SortaResult {
  saved: number;
  failed: string[];
}

export async function sendToSorta(
  messages: DayMessage[],
  opts: { onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean } = {},
): Promise<SortaResult> {
  const result: SortaResult = { saved: 0, failed: [] };
  let done = 0;
  await mapWithConcurrency(messages, 3, async (m) => {
    if (opts.isCancelled?.()) return;
    try {
      const bytes = await getRawMessage(m.messageId);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "message/rfc822" }));
      try {
        // "overwrite": re-sending a mail Sorta has not picked up yet must not pile up copies.
        await chrome.downloads.download({ url, filename: sortaFileName(m), saveAs: false, conflictAction: "overwrite" });
        result.saved++;
      } finally {
        // Chrome reads the blob asynchronously; keep it alive for a while.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (e) {
      result.failed.push(`${m.subject || "(제목 없음)"}: ${e instanceof Error ? e.message : String(e)}`);
    }
    opts.onProgress?.(++done, messages.length);
  });
  return result;
}

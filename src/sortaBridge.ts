// Detects whether Sorta (the contract-filing desktop app) is installed on this PC.
//
// A browser extension cannot see installed programs, so Sorta's installer registers a tiny
// native-messaging host ("com.sorta.bridge", per user, restricted to this extension's id)
// that answers "ping". No answer (not installed, uninstalled, or the browser was never
// told about it) means "not installed" and the Send-to-Sorta buttons stay hidden.
// "nativeMessaging" is already granted in manifest.json (the update helper uses it too).
export const SORTA_HOST = "com.sorta.bridge";

export interface SortaStatus {
  installed: boolean;
  version?: string;
}

interface PingReply {
  ok?: boolean;
  app?: string;
  version?: string;
}

export function checkSortaInstalled(timeoutMs = 4000): Promise<SortaStatus> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (s: SortaStatus) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(s);
    };
    const timer = setTimeout(() => finish({ installed: false }), timeoutMs);
    try {
      chrome.runtime.sendNativeMessage(SORTA_HOST, { type: "ping" }, (reply: PingReply | undefined) => {
        void chrome.runtime.lastError; // must be read, or Chrome logs it ("host not found" is the normal 'not installed' case)
        finish(reply && reply.ok === true && reply.app === "Sorta" ? { installed: true, version: reply.version } : { installed: false });
      });
    } catch {
      finish({ installed: false });
    }
  });
}

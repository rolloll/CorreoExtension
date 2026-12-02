// The one place that talks to the local helper (Chrome native messaging).
//
// Chrome only lets an extension talk to a program the user registered for it;
// install.ps1 registers the helper. It does a fixed, small set of things (update
// this extension, read/write the my-settings folder) and takes no paths or URLs
// from here. See public/helper/host.ps1.
const HELPER_NAME = "com.correo.updater";

export type HelperReply<T extends object = Record<string, unknown>> = { ok: boolean; error?: string } & Partial<T>;

export function callHelper<T extends object = Record<string, unknown>>(message: object): Promise<HelperReply<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(HELPER_NAME, message, (response: HelperReply<T> | undefined) => {
        const err = chrome.runtime.lastError; // must be read, or Chrome logs it
        if (err) resolve({ ok: false, error: err.message } as HelperReply<T>);
        else resolve(response ?? ({ ok: false, error: "도우미가 응답하지 않았습니다." } as HelperReply<T>));
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) } as HelperReply<T>);
    }
  });
}

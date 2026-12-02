import { loadAccountEmail } from "./gmail/auth";

// A link that opens a conversation in the Gmail account Correo is connected
// to. "mail/u/0" always means the FIRST account signed in to the browser, which
// is the wrong mailbox whenever Correo's account isn't that one; naming the
// account with authuser= is stable regardless of sign-in order.
export async function gmailThreadUrl(threadId: string): Promise<string> {
  const email = await loadAccountEmail().catch(() => null);
  return email
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${threadId}`
    : `https://mail.google.com/mail/u/0/#all/${threadId}`;
}

// Recognises both link forms (tasks created before this change carry u/N).
export const THREAD_LINK = /mail\.google\.com\/mail\/(?:u\/\d+\/|\?authuser=[^#\s]*)#all\/([0-9a-zA-Z]+)/;

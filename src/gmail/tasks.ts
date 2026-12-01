import { getAuthToken } from "./auth";

const TASKS_BASE = "https://tasks.googleapis.com/tasks/v1";

async function tasksJson<T>(path: string, context: string, init: RequestInit = {}): Promise<T> {
  const token = await getAuthToken(false);
  const resp = await fetch(`${TASKS_BASE}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`${context} 실패 (${resp.status}): ${text}`);
  }
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new Error(`${context} 응답 해석 실패: ${e} / 응답 내용: ${text.slice(0, 300)}`);
  }
}

interface TaskList {
  id: string;
  title: string;
}

// Most accounts only ever have the one default list ("내 할 일"), so rather
// than making the user pick a list for every email, just file into whichever
// list Google Tasks returns first.
async function getDefaultTaskListId(): Promise<string> {
  const data = await tasksJson<{ items?: TaskList[] }>("/users/@me/lists", "할 일 목록 조회");
  const first = (data.items || [])[0];
  if (!first) {
    throw new Error("Google 할 일 목록이 없습니다. Google Tasks에서 목록을 먼저 만들어주세요.");
  }
  return first.id;
}

const THREAD_LINK = /mail\.google\.com\/mail\/u\/\d+\/#all\/([0-9a-zA-Z]+)/;

// Returns the id of the task it created.
export async function addThreadAsTask(threadId: string, title: string): Promise<string> {
  const taskListId = await getDefaultTaskListId();
  const link = `https://mail.google.com/mail/u/0/#all/${threadId}`;
  const task = await tasksJson<{ id: string }>(`/lists/${taskListId}/tasks`, "할 일 추가", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, notes: link }),
  });
  return task.id;
}

// threadId -> id of the open (not completed) task made from that conversation.
// A task made by addThreadAsTask carries the conversation's link in its notes,
// which is how a mail is recognised as "already a task" after a reload.
export async function loadTaskedThreads(): Promise<Record<string, string>> {
  const listId = await getDefaultTaskListId();
  const out: Record<string, string> = {};
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const params = new URLSearchParams({ maxResults: "100", showCompleted: "false", showHidden: "false" });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await tasksJson<{ items?: { id: string; notes?: string; status?: string }[]; nextPageToken?: string }>(
      `/lists/${listId}/tasks?${params.toString()}`,
      "할 일 목록 조회",
    );
    for (const t of data.items ?? []) {
      const m = (t.notes ?? "").match(THREAD_LINK);
      if (m && t.status !== "completed") out[m[1]] = t.id;
    }
    pageToken = data.nextPageToken;
  } while (pageToken && ++pages < 20);
  return out;
}

export async function removeTask(taskId: string): Promise<void> {
  const listId = await getDefaultTaskListId();
  await tasksJson(`/lists/${listId}/tasks/${taskId}`, "할 일 삭제", { method: "DELETE" });
}

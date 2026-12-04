// Store only a digest and request ID; never store question content in the browser.
export const PROFESSIONAL_SUBMISSION_KEY = "professional-exercise-pending-v1";

export async function pendingSubmission(storage, input, cryptoApi = globalThis.crypto) {
  if (!storage || !cryptoApi?.subtle || typeof cryptoApi.randomUUID !== "function") {
    throw new Error("浏览器无法安全保存本次提交标识，题目尚未发送。请检查浏览器存储后重试。");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const digest = await cryptoApi.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  try {
    const saved = JSON.parse(storage.getItem(PROFESSIONAL_SUBMISSION_KEY) ?? "null");
    if (saved && saved.hash === hash && typeof saved.requestId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.requestId)) return saved.requestId;
    const requestId = cryptoApi.randomUUID();
    storage.setItem(PROFESSIONAL_SUBMISSION_KEY, JSON.stringify({ hash, requestId }));
    return requestId;
  } catch {
    throw new Error("浏览器无法安全保存本次提交标识，题目尚未发送。请检查浏览器存储后重试。");
  }
}

export function clearPendingSubmission(storage, requestId) {
  try {
    const saved = JSON.parse(storage.getItem(PROFESSIONAL_SUBMISSION_KEY) ?? "null");
    if (saved?.requestId === requestId) storage.removeItem(PROFESSIONAL_SUBMISSION_KEY);
    return true;
  } catch { return false; }
}

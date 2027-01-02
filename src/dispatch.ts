export const DISPATCH_EVENT_TYPE = "vault-updated";

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function buildDispatchRequest(params: {
  githubApi: string;
  dispatchRepo?: string;
  token?: string;
  path: string;
}): { url: string; init: RequestInit } | null {
  const repo = params.dispatchRepo?.trim();
  const token = params.token?.trim();
  if (!repo || !token || !REPO_RE.test(repo)) return null;

  return {
    url: `${params.githubApi.replace(/\/+$/, "")}/repos/${repo}/dispatches`,
    init: {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "cerebrum-mcp",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        event_type: DISPATCH_EVENT_TYPE,
        client_payload: { path: params.path, source: "mcp" },
      }),
    },
  };
}

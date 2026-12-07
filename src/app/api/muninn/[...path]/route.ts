// Muninn Analytics' endpoints (src/muninn/api): /api/muninn/<key>. The tracker script and the
// collector are public; the others check their own access (admin session, server key or cron key).
export const dynamic = "force-dynamic";

type Handler = (req: Request) => Promise<Response>;
type Module = { GET?: Handler; POST?: Handler };

const HANDLERS: Record<string, () => Promise<Module>> = {
  "a.js": () => import("@/muninn/api/tracker"),
  collect: () => import("@/muninn/api/collect"),
  postback: () => import("@/muninn/api/postback"),
  live: () => import("@/muninn/api/live"),
  realtime: () => import("@/muninn/api/realtime"),
  import: () => import("@/muninn/api/import"),
  export: () => import("@/muninn/api/export"),
  cron: () => import("@/muninn/api/cron"),
};

async function dispatch(method: "GET" | "POST", req: Request, path: string[]): Promise<Response> {
  const load = HANDLERS[path[0]] as (() => Promise<Module>) | undefined;
  const handler = load && path.length === 1 ? (await load())[method] : undefined;
  if (!handler) return Response.json({ error: "not found" }, { status: 404 });
  return handler(req);
}

export function GET(req: Request, { params }: { params: { path: string[] } }) {
  return dispatch("GET", req, params.path);
}

export function POST(req: Request, { params }: { params: { path: string[] } }) {
  return dispatch("POST", req, params.path);
}

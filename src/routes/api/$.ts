import { createFileRoute } from "@tanstack/react-router";
import { getEngineHandler } from "../../engine/runtime.server";

const handle = async ({ request }: { request: Request }) => (await getEngineHandler())(request);

// Every /api/* path is served by the decision engine's own router (same paths as before).
export const Route = createFileRoute("/api/$")({
  server: { handlers: { GET: handle, POST: handle } },
});

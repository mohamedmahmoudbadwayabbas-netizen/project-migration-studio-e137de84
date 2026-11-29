import { createFileRoute } from "@tanstack/react-router";
import demoHtml from "../engine/demo.html?raw";

export const Route = createFileRoute("/demo")({
  server: {
    handlers: {
      GET: async () =>
        new Response(demoHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } }),
    },
  },
});

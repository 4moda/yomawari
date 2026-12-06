import { serve } from "@hono/node-server";
import { createApp } from "./composition-root";

const port = Number(process.env["PORT"] ?? 3000);

serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`yomawari server listening on http://localhost:${String(info.port)}`);
});

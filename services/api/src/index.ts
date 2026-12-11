import { app } from "./app";

export { CodeWaits } from "./code-waits/object";

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;

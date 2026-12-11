import { app } from "./app";

export { CodeWaits } from "./code-waits/object";
export { FumiOffer } from "./fumi/entrypoint";

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;

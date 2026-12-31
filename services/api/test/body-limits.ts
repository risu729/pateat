import { MAX_SETTINGS_DOCUMENT_BYTES } from "@pateat/contracts";

// The request body limits of `src/app.ts`, stated apart from it so a change of either shows.

/** The largest body of every request that does not write settings. */
export const USUAL_BODY_BYTES = 128 * 1024;
/** The largest body of a settings write: the document and room for the rest of the write. */
export const SETTINGS_BODY_BYTES = MAX_SETTINGS_DOCUMENT_BYTES + 8 * 1024;

import type { PasskeyPageRequest } from "../runtime";

/** A synthetic page's request, for a source that does not look at it. */
export const pageRequest: PasskeyPageRequest = {
  document: {
    tabId: 1,
    documentId: "document",
    origin: "https://synthetic.example.test",
  },
  url: "https://synthetic.example.test/login",
  incognito: false,
  request: {},
  rpId: "synthetic.example.test",
  userActivation: true,
};

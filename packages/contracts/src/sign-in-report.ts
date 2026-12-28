import * as v from "valibot";
import { loginOriginSchema } from "./login/targets";

/**
 * What a device tells `POST /v1/sign-ins` as Pateat signs in to a site (ADR 0095): the page's
 * origin and the login's random ID, which tells the reports of one login from another's. The
 * service takes its own clock's time, and explains the site's sign-in notice with it.
 */
export const signInReportSchema = v.strictObject({
  version: v.literal(1),
  login: v.pipe(v.string(), v.uuid()),
  origin: loginOriginSchema,
});
export type SignInReport = v.InferOutput<typeof signInReportSchema>;

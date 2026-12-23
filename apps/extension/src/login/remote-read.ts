/**
 * A remote source gave no value. A step that would compare this value with the page or a
 * message stops, where a value a local item cannot give is not compared. `expired` when the
 * source took too long, so that the step may be tried again.
 */
export class RemoteReadError extends Error {
  readonly expired: boolean;
  constructor(expired: boolean) {
    super(expired ? "Expired remote read" : "Unavailable remote value");
    this.expired = expired;
  }
}

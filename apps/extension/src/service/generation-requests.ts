import {
  DEVICE_GENERATION_ORIGIN,
  type createDeviceGeneration,
  type DeviceGenerationRequests,
} from "./device-generation";
import type { createDeviceModel } from "./device-model";
import { keepAlive } from "./keep-alive";
import type { ServiceTransport } from "./transport";

/**
 * The generation, logout and judge requests of this device: without a pairing they go to
 * its own routes, on their own origin, and otherwise to the paired service, with the model
 * calls made here while a key is saved (ADR 0040, ADR 0063). A page sample always goes to
 * the paired service. Each keeps the worker up until it is answered.
 */
export function createGenerationRequests(to: {
  device: ReturnType<typeof createDeviceGeneration>;
  service: ReturnType<ReturnType<typeof createDeviceModel>["wrap"]>;
  samplePage: ServiceTransport["samplePage"];
}) {
  const requests = (origin: string) =>
    origin === DEVICE_GENERATION_ORIGIN ? to.device : to.service;
  return {
    generateSso: (origin, credential, request) => {
      const generate = requests(origin).generateSso;
      return generate
        ? keepAlive(generate(origin, credential, request))
        : Promise.resolve({ kind: "failed" as const, error: "unexpected-response" as const });
    },
    generateRecipe: (origin, ...request) =>
      keepAlive(requests(origin).generateRecipe(origin, ...request)),
    generateEntry: (origin, ...request) =>
      keepAlive(requests(origin).generateEntry(origin, ...request)),
    judgeCompletion: (origin, ...request) =>
      keepAlive(requests(origin).judgeCompletion(origin, ...request)),
    generateLogout: (origin, ...request) =>
      keepAlive(requests(origin).generateLogout(origin, ...request)),
    judgeCardForm: (origin, ...request) =>
      keepAlive(requests(origin).judgeCardForm(origin, ...request)),
    judgeCardChoice: (origin, ...request) =>
      keepAlive(requests(origin).judgeCardChoice(origin, ...request)),
    samplePage: (...request) => keepAlive(to.samplePage(...request)),
  } satisfies DeviceGenerationRequests & Pick<ServiceTransport, "samplePage">;
}

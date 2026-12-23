import { derivedId } from "@pateat/contracts/ids";

/** The one device row that every managed browser of the owner uses. */
export const managedDeviceId = (ownerId: string) => derivedId(`lustret:${ownerId}`);

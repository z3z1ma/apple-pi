// Local owner Settings only. Never include launch or device credentials here.
export type DeviceInvite = { id: string; uri: string; expiresAt: number };
export type DeviceList = {
  origin: string | null;
  port: number;
  devices: { id: string; name: string; createdAt: number; lastUsedAt: number }[];
  pending: { id: string; name: string; match: string; expiresAt: number } | null;
};

// Local owner Settings only. Never include launch or device credentials here.
export type DeviceInvite = { id: string; uri: string; expiresAt: number };
export type MobileAccess = {
  addresses: { host: string; label: string }[];
  bind: string | null;
  active: boolean;
  error?: string;
};
export type DeviceList = {
  mobile?: MobileAccess;
  origin: string | null;
  port: number;
  devices: { id: string; name: string; createdAt: number; lastUsedAt: number }[];
  pending: { id: string; name: string; match: string; expiresAt: number } | null;
};

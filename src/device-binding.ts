import { createHmac } from "node:crypto";

// The invitation travels out of band. The phone can inspect a candidate leaf
// without trusting it; neither the key nor an unbound bearer code goes on the wire.
// Separate labels prevent reflecting a request as the host's approval challenge.
export function bindInvitation(origin: string, pin: string | undefined, key: string) {
  if (!pin) return { parameter: "code", code: key, prove: undefined };
  const mac = (input: string) => createHmac("sha256", key).update(input).digest("base64url");
  return {
    parameter: "key",
    code: mac(`apple-pi/request/v2:${origin}:${pin}`),
    prove: (id: string, claim: string, match: string) =>
      mac(`apple-pi/response/v2:${origin}:${pin}:${id}:${claim}:${match}`),
  };
}

// Never interpret a phone's loopback Host as the server's own local origin.
// This synthetic scope can only be minted by a device launch, never by a CLI link.
export function webScope(origin: string, port: number) {
  return `mobile:${origin}/${port}`;
}

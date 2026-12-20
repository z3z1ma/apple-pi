import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";

// The room belongs to the camera, not the composer target. Inspecting another
// agent must never carry a shared prompt or a pointer into their room.
const Center = createContext<{ id: string | null; set: (id: string | null) => void }>({ id: null, set: () => {} });
export function OrbitScope({ children }: { children: ReactNode }) {
  const [id, set] = useState<string | null>(null);
  return <Center.Provider value={{ id, set }}>{children}</Center.Provider>;
}
export function useOrbitCenter() {
  return useContext(Center).id;
}
export function usePublishOrbit(id: string | null) {
  const { set } = useContext(Center);
  useLayoutEffect(() => {
    set(id);
    return () => set(null);
  }, [id, set]);
}

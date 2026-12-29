import type { ElicitationAnswer, ElicitationSpec } from "./elicitation.ts";
import type { Peer } from "./network.ts";

export interface PerspectiveRequest {
  peer: Peer;
  id?: string | undefined;
  canvas?: string | undefined;
  decision?: number | undefined;
  revision?: number | undefined;
  ask?: {
    key: string;
    agents: string[];
    question: string;
    context?: string | undefined;
    attachments?: string[] | undefined;
    spec?: ElicitationSpec | undefined;
  };
}

export interface Perspective {
  id: string;
  agent: string;
  name: string;
  question: string;
  createdAt: string;
  body?: string;
  answer?: ElicitationAnswer;
}

export interface PerspectiveResult {
  agents: { id: string; name: string }[];
  perspectives: Perspective[];
}

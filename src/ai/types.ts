import type { ToolDefinition, ToolCall, ModelContent, ToolExchange } from "../tools/types.js";
export type EducationalTask = "explain" | "quiz" | "dailyfact" | "summarize";
import type { Persona, ResponseMode } from "./profiles/profiles.js";
export type AskOptions = {
  signal?: AbortSignal;
  tools?: readonly ToolDefinition[];
  toolChoice?: "auto" | "none";
  toolExchanges?: readonly ToolExchange[];
  concise?: boolean;
  task?: EducationalTask;
  mode?: ResponseMode;
  persona?: Persona;
  maxAnswerLength?: number;
  history?: readonly ConversationTurn[];
  facts?: readonly string[];
  contextExpiresAt?: number;
};

export type ConversationTurn = { question: string; answer: string };

export type AiRequester = (question: string, options?: AskOptions) => Promise<string | null>;
export type AiGeneration = {
  answer: string | null;
  calls: readonly ToolCall[];
  content?: ModelContent;
};
export type AiProvider = {
  ask: AiRequester;
  generate?: (question: string, options?: AskOptions) => Promise<AiGeneration | null>;
  begin?: () => AiRequester;
};

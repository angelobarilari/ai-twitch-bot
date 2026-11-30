export const toolNames = ["current_time", "bot_commands", "bot_status", "current_weather"] as const;
export type ToolName = (typeof toolNames)[number];
export type ToolData = Record<string, string | number | boolean | readonly string[]>;
export type ToolError =
  | "not_allowed"
  | "invalid_arguments"
  | "budget_exceeded"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "execution_failed"
  | "invalid_result";
export type ToolResult = { ok: true; data: ToolData } | { ok: false; error: ToolError };
export type ToolDefinition = {
  name: ToolName;
  description: string;
  parameters: {
    type: "OBJECT";
    properties: Record<string, { type: "STRING"; enum: readonly string[] }>;
    required: readonly string[];
  };
};
export type Tool = ToolDefinition & {
  run: (args: Readonly<Record<string, string>>, signal: AbortSignal) => Promise<ToolData>;
};
export type ToolCall = { name: string; args: unknown; id?: string };
export type ProtocolPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: ToolCall;
  functionResponse?: { name: string; id?: string; response: ToolResult };
};
export type ModelContent = { role: "model"; parts: readonly ProtocolPart[] };
export type ToolExchange = {
  content: ModelContent;
  responses: readonly { call: ToolCall; result: ToolResult }[];
};
export type ToolSession = {
  execute: (name: string, args: unknown, signal?: AbortSignal) => Promise<ToolResult>;
};

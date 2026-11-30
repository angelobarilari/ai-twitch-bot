import type { AiProvider, AiRequester } from "../types.js";
import type { ToolRegistry } from "../../tools/registry/registry.js";
import type { ToolExchange } from "../../tools/types.js";

/**
 * Wraps a provider in a bounded function-calling loop without parsing executable text.
 * @param provider AI implementation; text-only providers retain their existing behavior.
 * @param registry Application-owned allowlist, quotas, schemas, and deadlines.
 * @returns Provider whose request sessions share tool budgets across concise retries.
 */
export const createToolProvider = (provider: AiProvider, registry: ToolRegistry): AiProvider => {
  /**
   * Creates one question's ephemeral tool budget and provider continuations.
   * @returns Ask operation allowing one tool round and reusing results for concise retry.
   */
  const begin = (): AiRequester => {
    const session = registry.begin();
    const exchanges: ToolExchange[] = [];
    return async (question, options = {}) => {
      if (!provider.generate) return provider.ask(question, options);
      if (options.signal?.aborted) return null;
      const allowCalls = !options.concise && exchanges.length === 0;
      const turn = await provider.generate(question, {
        ...options,
        tools: registry.definitions(),
        toolChoice: allowCalls ? "auto" : "none",
        toolExchanges: exchanges,
      });
      if (!turn || options.signal?.aborted) return null;
      if (!turn.calls.length) return turn.answer;
      if (!allowCalls || turn.calls.length > 2 || !turn.content) return null;
      const responses: ToolExchange["responses"][number][] = [];
      for (const call of turn.calls) {
        const result = await session.execute(call.name, call.args, options.signal);
        if (!result.ok || options.signal?.aborted) return null;
        responses.push({ call, result });
      }
      exchanges.push({ content: turn.content, responses });
      const answer = await provider.generate(question, {
        ...options,
        tools: registry.definitions(),
        toolChoice: "none",
        toolExchanges: exchanges,
      });
      if (!answer || answer.calls.length || options.signal?.aborted) return null;
      return answer.answer;
    };
  };
  return { begin, ask: (question, options) => begin()(question, options) };
};

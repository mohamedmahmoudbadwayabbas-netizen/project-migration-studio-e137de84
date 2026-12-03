import { GatewayError, RateLimitError, generateResponse } from '@lovable.dev/ai-gateway';
import type { LLMProvider } from './ai-bridge.js';
import { LlmApiError } from './llm-provider.js';

export const GATEWAY_MODEL = 'openai/gpt-6-astra';

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  return match?.[1] ? match[1].trim() : trimmed;
}

/** LLMProvider backed by the Lovable AI Gateway (default when no user key is supplied). */
export class GatewayLLMProvider implements LLMProvider {
  private async call(systemPrompt: string, userPrompt: string, jsonMode: boolean, temperature?: number): Promise<string> {
    try {
      const response = await generateResponse({
        model: GATEWAY_MODEL,
        instructions: systemPrompt,
        input: [
          {
            role: 'user',
            content: jsonMode ? `${userPrompt}\n\nRespond with a single JSON object.` : userPrompt,
          },
        ],
        ...(jsonMode ? { text: { format: { type: 'json_object' as const } } } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
      });
      let text = '';
      for (const item of response.output ?? []) {
        if (item.type !== 'message') continue;
        for (const part of item.content ?? []) {
          if (part.type === 'output_text') text += part.text;
        }
      }
      if (!text.trim()) throw new Error('LLM API returned an empty completion');
      return text;
    } catch (err) {
      if (err instanceof RateLimitError) {
        throw new LlmApiError(429, err.message);
      }
      if (err instanceof GatewayError) {
        throw new LlmApiError(err.httpStatus ?? 502, err.message);
      }
      throw err;
    }
  }

  async completeJson(systemPrompt: string, userPrompt: string, options?: { temperature?: number }): Promise<unknown> {
    const content = stripMarkdownFences(await this.call(systemPrompt, userPrompt, true, options?.temperature));
    try {
      return JSON.parse(content) as unknown;
    } catch (err) {
      throw new Error(`LLM returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async completeText(systemPrompt: string, userPrompt: string): Promise<string> {
    return this.call(systemPrompt, userPrompt, false);
  }
}

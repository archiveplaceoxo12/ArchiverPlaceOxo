import { Router } from 'express';
import { z } from 'zod';
import {
  createGroqClient,
  getGroqModels,
  mapGroqError,
  selectGroqAutoModel,
  type GroqTaskCategory,
} from '../services/aiProviders.ts';
import { AppError, sendSafeError } from '../middleware/errorHandler.ts';
import {
  createConcurrencyLimiter,
  createDailyCapLimiter,
  createRateLimiter,
  parsePositiveIntEnv,
} from '../middleware/rateLimit.ts';

export const aiRouter = Router();

const aiChatRpm = parsePositiveIntEnv('AI_CHAT_RATE_LIMIT_RPM', 5, 1, 200);
const aiConcurrencyLimit = parsePositiveIntEnv('AI_CONCURRENCY_PER_IP', 1, 1, 20);

const modelsLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: 'Too many model catalogue requests. Please wait a moment.',
});

const chatLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: aiChatRpm,
  message: `Rate limit reached (${aiChatRpm} requests per minute). Please wait a moment before sending another message.`,
});

const chatDailyCap = createDailyCapLimiter('AI_DAILY_REQUEST_CAP', 'AI chat', 50);

const chatConcurrency = createConcurrencyLimiter(aiConcurrencyLimit);

const chatBodySchema = z.object({
  provider: z
    .literal('groq', { error: 'Only "groq" is supported as the AI provider.' })
    .optional(),
  model: z
    .string()
    .trim()
    .min(1, 'Select a model before sending a message.')
    .max(160, 'Model identifier is too long.')
    .regex(/^[a-zA-Z0-9._:/-]+$/, 'Invalid model identifier format.'),
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z
          .string()
          .trim()
          .min(1, 'Message cannot be empty.')
          .max(24_000, 'Message exceeds the 24,000 character limit.'),
      }),
    )
    .min(1, 'At least one message is required.')
    .max(50, 'Conversation exceeds the 50 message limit per request. Start a new chat to continue.'),
});

aiRouter.get('/models', modelsLimiter, async (req, res, next) => {
  try {
    if (req.query.provider !== undefined && req.query.provider !== 'groq') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Only "groq" is supported as the AI provider.');
    }

    const models = await getGroqModels();
    res.json({
      provider: 'groq',
      models,
    });
  } catch (err) {
    next(err);
  }
});

aiRouter.post(
  '/chat',
  chatLimiter,
  chatConcurrency,
  (req, res, next) => {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid chat request.';
      sendSafeError(res, 400, 'VALIDATION_ERROR', firstIssue);
      return;
    }
    res.locals.validatedChatBody = parsed.data;
    next();
  },
  chatDailyCap,
  async (_req, res, next) => {
    const { model, messages } = res.locals.validatedChatBody as z.infer<typeof chatBodySchema>;

    const abortController = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    try {
      const catalogue = await getGroqModels();
      let targetModelInfo = catalogue.find((m) => m.id === model) ?? null;
      let routingMode: 'auto' | 'manual' = 'manual';
      let routingTask: GroqTaskCategory | null = null;

      if (model === 'auto') {
        const selected = selectGroqAutoModel(messages, catalogue);
        targetModelInfo = selected.model;
        routingMode = 'auto';
        routingTask = selected.task;
      }

      if (!targetModelInfo) {
        throw new AppError(
          400,
          'UNSUPPORTED_MODEL',
          `Model "${model}" is not in the current Groq catalogue. Please select an available model.`,
        );
      }

      const configuredMaxTokens = parsePositiveIntEnv('AI_MAX_COMPLETION_TOKENS', 1024, 64, 32_768);
      const effectiveMaxTokens = targetModelInfo.maxCompletionTokens
        ? Math.min(configuredMaxTokens, targetModelInfo.maxCompletionTokens)
        : configuredMaxTokens;

      const client = createGroqClient();
      const createStream = () =>
        client.chat.completions.create(
          {
            model: targetModelInfo.id,
            messages,
            stream: true,
            max_tokens: effectiveMaxTokens,
          },
          { signal: abortController.signal },
        );

      let stream: Awaited<ReturnType<typeof createStream>>;
      try {
        stream = await createStream();
      } catch (firstErr) {
        const mapped = mapGroqError(firstErr);
        if (!clientClosed && (mapped.code === 'PROVIDER_UNAVAILABLE' || mapped.code === 'TIMEOUT')) {
          stream = await createStream();
        } else {
          throw mapped;
        }
      }

      if (clientClosed) {
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      let returnedModel: string | null = null;
      let returnedUsage: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      } | null = null;

      const sendEvent = (payload: unknown) => {
        if (!res.writableEnded && !clientClosed) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      try {
        for await (const chunk of stream) {
          if (clientClosed) {
            break;
          }

          if (typeof chunk.model === 'string' && chunk.model.trim().length > 0) {
            returnedModel = chunk.model.trim();
          }

          const xGroqUsage =
            chunk && typeof chunk === 'object' && 'x_groq' in chunk
              ? (chunk as {
                  x_groq?: {
                    usage?: {
                      prompt_tokens?: number;
                      completion_tokens?: number;
                      total_tokens?: number;
                    };
                  };
                }).x_groq?.usage
              : undefined;
          const chunkUsage = chunk.usage ?? xGroqUsage;

          if (chunkUsage) {
            returnedUsage = {
              prompt_tokens: chunkUsage.prompt_tokens,
              completion_tokens: chunkUsage.completion_tokens,
              total_tokens: chunkUsage.total_tokens,
            };
          }

          const delta = chunk.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            sendEvent({ type: 'chunk', delta });
          }
        }

        if (!clientClosed) {
          sendEvent({
            type: 'meta',
            provider: 'groq',
            model: returnedModel ?? targetModelInfo.id,
            routingMode,
            routingTask,
            usage: returnedUsage,
          });
          sendEvent({ type: 'done' });
          res.end();
        }
      } catch (streamErr) {
        if (clientClosed) {
          return;
        }
        const mapped = mapGroqError(streamErr);
        sendEvent({
          type: 'error',
          error: {
            code: mapped.code,
            message: mapped.message,
          },
        });
        res.end();
      }
    } catch (err) {
      if (clientClosed) {
        return;
      }
      next(mapGroqError(err));
    }
  },
);

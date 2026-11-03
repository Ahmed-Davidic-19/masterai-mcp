import { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import { isPublicError, toPublicError } from './security/safe-errors';
import { log } from './utils/logger';
import { getContentInput, runGetContent } from './tools/get-content';
import { generateQuizInput, runGenerateQuiz } from './tools/generate-quiz';
import { languagesInput, runListLanguages } from './tools/languages';
import { learningPathInput, runGetLearningPath } from './tools/learning-path';
import { learningStagesInput, runLearningStages } from './tools/learning-stages';
import { searchContentInput, runSearchContent } from './tools/search-content';
import {
  runGetSimulationDetails,
  runGetSimulations,
  simulationDetailsInput,
  simulationsInput,
} from './tools/simulations';
import type { ToolDeps, ToolResponse } from './tools/shared';

/**
 * MCP server definition: eight tools over the real MasterAI Now content.
 *
 * Transport is Streamable HTTP and lives in `src/index.ts`; nothing here knows
 * about HTTP, which keeps the tool layer unit-testable.
 */

export const SERVER_INFO = {
  name: 'masterai-now',
  version: '1.0.0',
  title: 'MasterAI Now - AI & LLM lifecycle curriculum',
} as const;

export const SERVER_INSTRUCTIONS = [
  'MasterAI Now (https://masterainow.com) teaches the machine-learning and LLM lifecycle',
  'in 11 stages, 12 answer-hub explainers, 11 browser simulations and a Guides blog.',
  '',
  'How to use this server well:',
  '1. Call search_content first unless you already know an id or slug.',
  '2. Call get_content with the returned id (e.g. stage:5) for the full lesson text.',
  '3. Use list_learning_stages for the curriculum outline and get_learning_path for a route.',
  '4. generate_quiz returns original MasterAI Now knowledge-check questions with explanations.',
  '5. get_simulations / get_simulation_details describe the interactive playgrounds - they run',
  '   in the browser only, never inside this server.',
  '6. list_supported_languages reports real per-locale coverage; translations are partial, so',
  '   stage text in a non-English locale may fall back to English field by field.',
  '',
  'Always cite the canonical masterainow.com URL returned by the tool. Do not invent lessons,',
  'simulations or quiz questions that the tools did not return.',
].join('\n');

/**
 * Wraps a tool implementation so that:
 *  - expected failures become structured, client-safe MCP errors;
 *  - unexpected failures are logged (safely) and reported without internals;
 *  - every call is timed and counted for observability.
 */
function guarded<TInput>(
  name: string,
  run: (input: TInput) => Promise<ToolResponse>,
): (input: TInput) => Promise<CallToolResult> {
  return async (input: TInput): Promise<CallToolResult> => {
    const startedAt = Date.now();
    try {
      const response = await run(input);
      log('info', 'tool_call', {
        tool: name,
        outcome: 'ok',
        durationMs: Date.now() - startedAt,
      });
      return response as unknown as CallToolResult;
    } catch (error) {
      const safe = toPublicError(error);
      log(isPublicError(error) ? 'info' : 'error', 'tool_error', {
        tool: name,
        outcome: safe.code,
        durationMs: Date.now() - startedAt,
        // A PublicError message is authored for clients; anything else is
        // replaced before it can carry a stack trace or a Postgres detail.
        detail: isPublicError(error) ? error.message : 'unexpected error',
      });
      const text = [
        'Error (' + safe.code + '): ' + safe.message,
        safe.hint ? 'Hint: ' + safe.hint : '',
      ]
        .filter(Boolean)
        .join('\n');
      return {
        isError: true,
        content: [{ type: 'text', text }],
      } satisfies CallToolResult;
    }
  };
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function buildServer(deps: ToolDeps): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions: SERVER_INSTRUCTIONS,
    // Bounded argument payloads: an agent cannot send a huge argument tree.
    maxToolInputElements: 200,
  });

  server.registerTool(
    'search_content',
    {
      title: 'Search MasterAI Now content',
      description: [
        'Search every public MasterAI Now educational resource: curriculum stages, answer-hub',
        'lessons, free AI tools, interactive simulations and published Guides articles.',
        'Returns ids, canonical URLs, types, languages, excerpts and a pagination cursor.',
        'Use an empty query to browse, and pass the returned id to get_content.',
      ].join(' '),
      inputSchema: searchContentInput,
      annotations: { ...READ_ONLY, title: 'Search MasterAI Now content' },
    },
    guarded('search_content', (input: z.infer<typeof searchContentInput>) =>
      runSearchContent(deps, input),
    ),
  );

  server.registerTool(
    'get_content',
    {
      title: 'Get one MasterAI Now item',
      description: [
        'Return the complete public text of one item by stable id (from search_content) or by',
        'slug. Includes title, description, full body, type, language, tags, canonical URL,',
        'source and update date. Drafts and scheduled guides are never returned.',
      ].join(' '),
      inputSchema: getContentInput,
      annotations: { ...READ_ONLY, title: 'Get one MasterAI Now item' },
    },
    guarded('get_content', (input: z.infer<typeof getContentInput>) => runGetContent(deps, input)),
  );

  server.registerTool(
    'list_learning_stages',
    {
      title: 'List the AI lifecycle stages',
      description: [
        'The official MasterAI Now curriculum in authored order: stage number, title, tagline,',
        'level, duration, module, learning objectives (the authored card titles), prerequisite',
        'stage, the interactive simulation and canonical URL.',
      ].join(' '),
      inputSchema: learningStagesInput,
      annotations: { ...READ_ONLY, title: 'List the AI lifecycle stages' },
    },
    guarded('list_learning_stages', (input: z.infer<typeof learningStagesInput>) =>
      runLearningStages(deps, input),
    ),
  );

  server.registerTool(
    'get_learning_path',
    {
      title: 'Build a learning path',
      description: [
        'Assemble an ordered study path from real stages for a difficulty band (and optional',
        'topic). Reports prerequisites, objectives, authored reading time and supporting',
        'answers/tools, and says whether the path follows the official curriculum order.',
      ].join(' '),
      inputSchema: learningPathInput,
      annotations: { ...READ_ONLY, title: 'Build a learning path' },
    },
    guarded('get_learning_path', (input: z.infer<typeof learningPathInput>) =>
      runGetLearningPath(deps, input),
    ),
  );

  server.registerTool(
    'generate_quiz',
    {
      title: 'Quiz on MasterAI Now lessons',
      description: [
        'Return original MasterAI Now knowledge-check questions on a topic, with options, the',
        'correct answer, the published explanation and a citation URL. Questions are selected',
        'deterministically from published stage cards - no model-generated questions are used.',
      ].join(' '),
      inputSchema: generateQuizInput,
      annotations: { ...READ_ONLY, title: 'Quiz on MasterAI Now lessons' },
    },
    guarded('generate_quiz', (input: z.infer<typeof generateQuizInput>) =>
      runGenerateQuiz(deps, input),
    ),
  );

  server.registerTool(
    'get_simulations',
    {
      title: 'List interactive simulations',
      description: [
        'List the browser playgrounds that ship with the curriculum (line fitter, perceptron',
        'gate, gradient flow, MinHash/LSH, BPE tokenizer, 3D vector space, QKV heat-map,',
        'pre-training sandbox, LoRA lab, preference tuner, KV-cache/VRAM sandbox) with the',
        'concepts each one demonstrates and its stage URL.',
      ].join(' '),
      inputSchema: simulationsInput,
      annotations: { ...READ_ONLY, title: 'List interactive simulations' },
    },
    guarded('get_simulations', (input: z.infer<typeof simulationsInput>) =>
      runGetSimulations(deps, input),
    ),
  );

  server.registerTool(
    'get_simulation_details',
    {
      title: 'Get one simulation',
      description: [
        'Details for one simulation: purpose, concepts, controls/parameters, expected learning',
        'outcomes, prerequisite stage, related answers and canonical URL. The playground runs',
        'in the browser; this tool never claims to execute it.',
      ].join(' '),
      inputSchema: simulationDetailsInput,
      annotations: { ...READ_ONLY, title: 'Get one simulation' },
    },
    guarded('get_simulation_details', (input: z.infer<typeof simulationDetailsInput>) =>
      runGetSimulationDetails(deps, input),
    ),
  );

  server.registerTool(
    'list_supported_languages',
    {
      title: 'List supported languages',
      description: [
        'The eight locales MasterAI Now ships (en, zh, hi, es, fr, ar, tr, de) with real',
        'per-locale counts: stages, fully/partially translated stages, average stage coverage,',
        'simulations, English-only lessons and tools, and published Guides per locale.',
      ].join(' '),
      inputSchema: languagesInput,
      annotations: { ...READ_ONLY, title: 'List supported languages' },
    },
    guarded('list_supported_languages', (input: z.infer<typeof languagesInput>) =>
      runListLanguages(deps, input),
    ),
  );

  return server;
}

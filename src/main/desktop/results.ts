import { createParser } from '@openuidev/lang-core';
import { searchWeb } from './actions.ts';
import { quickQuestion } from './gemini.ts';

const string = { type: 'string' };
const parser = createParser(
  {
    properties: { Answer: { $ref: '#/$defs/Answer' }, Fact: { $ref: '#/$defs/Fact' } },
    $defs: {
      Answer: {
        type: 'object',
        properties: { summary: string, facts: { type: 'array', items: { $ref: '#/$defs/Fact' } } },
        required: ['summary', 'facts'],
      },
      Fact: {
        type: 'object',
        properties: { title: string, body: string, source: { type: 'integer' } },
        required: ['title', 'body', 'source'],
      },
    },
  },
  'Answer',
);

type Source = Awaited<ReturnType<typeof searchWeb>>[number];

export function cards(output: string, sources: Source[]) {
  // OpenUI supplies layout and copy only. Never evaluate actions or open a model-provided URL.
  const fallback = {
    text: 'Search results',
    cards: sources.map(({ title, excerpt, url }) => ({ title, body: excerpt, url })),
  };
  if (!output || output.length > 12000) return fallback;
  try {
    const { root, meta } = parser.parse(output.replace(/^\x60{3}\w*\s*|\s*\x60{3}$/g, ''));
    if (
      root?.typeName !== 'Answer' ||
      meta.incomplete ||
      meta.errors?.length ||
      typeof root.props.summary !== 'string' ||
      !Array.isArray(root.props.facts)
    )
      return fallback;
    const items = [];
    for (const fact of root.props.facts.slice(0, 5)) {
      if (fact?.typeName !== 'Fact' || fact.hasDynamicProps) return fallback;
      const { title, body, source } = fact.props;
      if (
        typeof title !== 'string' ||
        typeof body !== 'string' ||
        !Number.isInteger(source) ||
        !sources[source - 1]
      )
        return fallback;
      items.push({
        title: title.slice(0, 160),
        body: body.slice(0, 1000),
        url: sources[source - 1]!.url,
      });
    }
    return items.length ? { text: root.props.summary, cards: items } : fallback;
  } catch {
    return fallback;
  }
}

export async function searchAnswer(query: string, signal: AbortSignal) {
  if (query.length > 300) throw Error('Shorten the search to 300 characters.');
  const sources = await searchWeb(query, signal).catch(() => {
    throw Error('Search unavailable. Try again later.');
  });
  if (!sources.length) return { text: 'No matches. Try a different search.' };
  const output = await quickQuestion(
    'Summarize only the numbered search results in OpenUI Lang. Output only this format with one to five facts, using the corresponding 1-based source number for each:\nroot = Answer("Brief answer", [Fact("Heading", "Short explanation", 1)])\n' +
      JSON.stringify({ query, sources: sources.map((s, i) => ({ number: i + 1, ...s })) }),
    undefined,
    signal,
  ).catch(() => '');
  signal.throwIfAborted();
  return cards(output, sources);
}

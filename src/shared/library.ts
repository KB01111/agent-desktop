import type { Thread } from './chat.ts';

export type Entry = { id: string; kind: 'note' | 'prompt'; title: string; body: string };

export function validEntry(item: Entry): boolean {
  return (
    !!item &&
    typeof item.id === 'string' &&
    /^[a-z0-9-]{1,80}$/.test(item.id) &&
    (item.kind === 'note' || item.kind === 'prompt') &&
    typeof item.title === 'string' &&
    !!item.title.trim() &&
    item.title.length <= 120 &&
    typeof item.body === 'string' &&
    !!item.body.trim() &&
    item.body.length <= (item.kind === 'note' ? 64000 : 24000)
  );
}

export function prepareDraft(entry: Entry, draft: NonNullable<Thread['draft']>) {
  if (entry.kind === 'prompt') {
    const text = draft.text ? draft.text + '\n\n' + entry.body : entry.body;
    if (text.length > 24000) return { error: 'Shorten the draft before inserting this prompt.' };
    return { draft: { ...draft, text } };
  }
  if (draft.file) return { error: 'Remove the current attachment in chat before adding a note.' };
  const name = entry.title.replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim() + '.txt';
  return { draft: { ...draft, file: { name, data: entry.body, image: false } } };
}

import type { Subject } from '../../common/api/types';
import type { BangumiClient } from './client';

export type PreviewSubject = Pick<Subject, 'type' | 'eps' | 'volumes' | 'infobox'>;
const BATCH_SIZE = 10;

interface QueryResult {
	data?: Record<string, {
		id: number; type: number; redirect: number; eps: number; volumes: number;
		infobox: { key: string; values: { v: string }[] }[];
	} | null>;
	errors?: { path?: string[] }[];
}

export function parsePreviewSubjects(json: unknown, ids: number[]): Map<number, PreviewSubject> {
	const result = json as QueryResult;
	const subjects = new Map<number, PreviewSubject>();
	for (const id of ids) {
		const alias = `s${id}`;
		const row = result?.data?.[alias];
		if (!row || row.id !== id || row.redirect !== 0 || result.errors?.some(e => !e.path?.length || e.path[0] === alias)) continue;
		if (![row.eps, row.volumes].every(n => Number.isSafeInteger(n) && n >= 0) || !Array.isArray(row.infobox)
			|| !row.infobox.every(item => typeof item?.key === 'string' && Array.isArray(item.values)
				&& item.values.every(value => typeof value?.v === 'string'))) continue;
		const infobox = row.infobox.map(item => ({ key: item.key, value: item.values.map(value => value.v).join('、') }));
		subjects.set(id, { type: row.type, eps: row.eps, volumes: row.volumes, infobox });
	}
	return subjects;
}

/** Start a batch only when the first worker reaches it; never queue the whole account. */
export function createPreviewReader(client: BangumiClient, ids: number[], cancelled: () => boolean) {
	const pending = new Map<number, () => Promise<Map<number, PreviewSubject>>>();
	let disabled = false;
	for (let start = 0; start < ids.length - 1; start += BATCH_SIZE) {
		const batch = ids.slice(start, start + BATCH_SIZE);
		let result: Promise<Map<number, PreviewSubject>> | undefined;
		const load = () => result ??= client.getPreviewSubjects(batch, cancelled).catch(error => {
			if (cancelled()) throw error;
			return new Map<number, PreviewSubject>();
		});
		for (const id of batch) pending.set(id, load);
	}
	return async (id: number): Promise<PreviewSubject | undefined> => {
		const load = pending.get(id);
		if (!load || disabled) return undefined;
		pending.delete(id);
		const subjects = await load();
		if (!subjects.size) disabled = true;
		return subjects.get(id);
	};
}

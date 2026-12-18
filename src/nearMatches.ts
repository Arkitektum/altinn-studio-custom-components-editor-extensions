import { isAppOnly, packageIdsByText } from "./packageDuplicates.ts";
import type { AppTexts } from "./appTexts.ts";
import type { JsonString } from "./jsonTree.ts";
import type { PackageDuplicate } from "./packageDuplicates.ts";
import { entryIds } from "./resourceCopies.ts";

/**
 * Entries of an app's resource file whose text is close to one the components package already has under an id of its
 * own, in the file's language. Pointing them out while the text is written leads to the package's text instead of
 * another copy of it with other wording. Only a hint: the texts differ, so switching would change what users read, and
 * that is the developer's choice.
 *
 * Close means the same after ignoring case, runs of whitespace and a closing `.`, `:`, `!` or `?`, and then at most one
 * typed character in ten different, rounded down, so a text under ten characters must match exactly.
 *
 * Nothing here reads files. The caller hands over the file's text and the app's merged texts.
 */

/** The most package ids a hint names, closest first. */
export const MAX_NEAR_MATCHES = 3;

export interface NearMatch {
    idNode: JsonString;
    /** The closest package ids and what each shows in the file's language, closest first, then by id. */
    matches: { packageId: string; text: string }[];
}

/**
 * The entries of the file, in `language`, whose app-only id has a close package text. Ids in `duplicates` already have
 * a hint of their own, and ids `fixed` says cannot be switched are left out.
 */
export function findNearMatches(
    text: string,
    language: string,
    texts: AppTexts,
    duplicates: Map<string, PackageDuplicate>,
    fixed: (id: string) => boolean = () => false
): NearMatch[] {
    const candidates = [...(packageIdsByText(texts).get(language) ?? [])].map(([packageText, ids]) => ({
        normalized: normalize(packageText),
        text: packageText,
        ids
    }));
    if (candidates.length === 0) {
        return [];
    }
    const nearest: Map<string, { packageId: string; text: string }[]> = new Map();
    return entryIds(text).flatMap((idNode) => {
        const id = idNode.value;
        const info = texts.get(id);
        const value = info?.values.find((candidate) => candidate.language === language)?.value;
        if (!info || !isAppOnly(info) || duplicates.has(id) || fixed(id) || value === undefined || normalize(value) === "") {
            return [];
        }
        // An id can have more than one entry in a file; they get the same hint.
        const matches = nearest.get(id) ?? closest(normalize(value), candidates);
        nearest.set(id, matches);
        return matches.length > 0 ? [{ idNode, matches }] : [];
    });
}

/** The package texts close to `normalized`, closest first, as up to {@link MAX_NEAR_MATCHES} ids with their texts. */
function closest(normalized: string, candidates: { normalized: string; text: string; ids: string[] }[]): { packageId: string; text: string }[] {
    const limit = Math.floor(normalized.length / 10);
    return candidates
        .flatMap((candidate) => {
            const distance = boundedDistance(normalized, candidate.normalized, limit);
            return distance === undefined ? [] : candidate.ids.map((packageId) => ({ packageId, text: candidate.text, distance }));
        })
        .sort((a, b) => a.distance - b.distance || a.packageId.localeCompare(b.packageId))
        .slice(0, MAX_NEAR_MATCHES)
        .map(({ packageId, text }) => ({ packageId, text }));
}

/** Lower case, runs of whitespace as one space, trimmed, without a closing `.`, `:`, `!` or `?`. */
export function normalize(text: string): string {
    return text
        .toLocaleLowerCase("nb")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\s*[.:!?]+$/, "");
}

/**
 * The edit distance between two strings, counting each inserted, removed or changed character as one, or undefined
 * when it is more than `limit`. Only the band of width `limit` around the diagonal is computed, so a long text costs
 * little.
 */
export function boundedDistance(a: string, b: string, limit: number): number | undefined {
    if (Math.abs(a.length - b.length) > limit) {
        return undefined;
    }
    if (limit === 0) {
        return a === b ? 0 : undefined;
    }
    const outside = limit + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, j) => (j <= limit ? j : outside));
    for (let i = 1; i <= a.length; i++) {
        const current = new Array<number>(b.length + 1).fill(outside);
        current[0] = i <= limit ? i : outside;
        let best = current[0];
        for (let j = Math.max(1, i - limit); j <= Math.min(b.length, i + limit); j++) {
            const change = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
            current[j] = Math.min(change, previous[j]! + 1, current[j - 1]! + 1, outside);
            best = Math.min(best, current[j]!);
        }
        if (best > limit) {
            return undefined;
        }
        previous = current;
    }
    return previous[b.length]! <= limit ? previous[b.length] : undefined;
}

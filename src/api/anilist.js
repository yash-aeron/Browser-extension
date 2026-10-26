// AniList GraphQL adapter (https://graphql.anilist.co — no key, rate limit
// currently 90 req/min, we do a handful of requests every 6h).
// Mappers are pure and exported for unit testing; queries go through
// cache.fetchJson so failures degrade gracefully.

import { fetchJson } from './cache.js';

const API = 'https://graphql.anilist.co';

export async function anilistQuery(query, variables) {
  const res = await fetchJson(API, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
  });
  if (!res.ok) return res;
  if (res.data.errors?.length) {
    return { ok: false, error: res.data.errors[0]?.message || 'AniList GraphQL error' };
  }
  return res;
}

const SEARCH_QUERY = `
query ($search: String) {
  Page(page: 1, perPage: 10) {
    media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
      id
      title { romaji english }
      siteUrl
      coverImage { medium }
      episodes
      status
      nextAiringEpisode { episode airingAt }
    }
  }
}`;

const SCHEDULE_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    nextAiringEpisode { episode airingAt }
  }
}`;

/** Pure: an AniList Media object → the shape our anime items store. */
export function mapMedia(media) {
  if (!media) return null;
  const airing = media.nextAiringEpisode ?? null;
  return {
    anilistId: media.id,
    title: media.title?.english || media.title?.romaji || `AniList #${media.id}`,
    siteUrl: media.siteUrl || `https://anilist.co/anime/${media.id}`,
    coverImage: media.coverImage?.medium || null,
    episodesTotal: media.episodes ?? null,
    status: media.status || null,
    nextEpisode: airing?.episode ?? null,
    nextAiringAt: airing?.airingAt != null ? airing.airingAt * 1000 : null,
  };
}

/** Search — returns {ok, results, error} with results already mapped. */
export async function searchAnime(term) {
  const res = await anilistQuery(SEARCH_QUERY, { search: term });
  if (!res.ok) return { ok: false, error: res.error };
  // anilistQuery returns the fetchJson envelope; the GraphQL payload is one level deeper.
  const results = (res.data?.data?.Page?.media ?? []).map(mapMedia).filter(Boolean);
  return { ok: true, results };
}

/**
 * Next-airing info for one show. Returns {ok, info, error} where info is the
 * mapped shape (null nextAiringAt when the show has finished airing).
 */
export async function fetchNextAiring(anilistId) {
  const res = await anilistQuery(SCHEDULE_QUERY, { id: anilistId });
  if (!res.ok) return res;
  return { ok: true, info: mapMedia(res.data?.data?.Media) };
}

/**
 * Next-airing info for several shows in ONE request (aliased batch keeps us
 * far under the rate limit). AniList rejects the whole batch with HTTP 404 if
 * ANY id is missing (e.g. an entry deleted from AniList), so on failure we
 * fall back to per-id queries and keep the survivors — one bad show must not
 * blind the whole watchlist. Returns {ok, byId, error}.
 */
export async function fetchNextAiringBatch(anilistIds) {
  const ids = [...new Set(anilistIds)].filter(Number.isFinite);
  if (!ids.length) return { ok: true, byId: {} };
  const aliases = ids.map((id, i) => `m${i}: Media(id: ${id}, type: ANIME) { id nextAiringEpisode { episode airingAt } }`);
  const res = await anilistQuery(`query { ${aliases.join('\n')} }`, {});
  if (res.ok) {
    const byId = {};
    for (let i = 0; i < ids.length; i++) {
      const media = res.data?.data?.[`m${i}`];
      if (media) byId[media.id] = mapMedia(media);
    }
    return { ok: true, byId };
  }

  const byId = {};
  let firstError = null;
  for (const id of ids) {
    const single = await fetchNextAiring(id); // eslint-disable-line no-await-in-loop
    if (single.ok) byId[id] = single.info;
    else firstError = firstError || single.error;
  }
  return { ok: true, byId, error: firstError };
}

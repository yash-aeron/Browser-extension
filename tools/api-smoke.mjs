// Live smoke test of the extension's API adapters — the exact code the
// service worker runs. Run: node tools/api-smoke.mjs
// (Node has no CORS, mirroring the extension's host_permissions situation.)
import { searchAnime, fetchNextAiring, fetchNextAiringBatch } from '../src/api/anilist.js';
import { fetchCodeforcesContests } from '../src/api/codeforces.js';
import { fetchLeetcodeContests, fetchLeetcodeSolved, fetchLeetcodeDifficulties } from '../src/api/leetcode.js';
import { fetchCodeforcesSolved } from '../src/api/codeforces.js';
import { fetchGfgSolved } from '../src/api/gfg.js';

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
};

console.log('AniList adapter:');
const search = await searchAnime('frieren');
check('searchAnime ok', search.ok, search.ok ? `${search.results.length} results` : search.error);
const frieren = (search.ok && search.results.find((r) => /frieren/i.test(r.title))) || null;
check('result shape', !!frieren && Number.isFinite(frieren.anilistId) && !!frieren.siteUrl, frieren && `${frieren.title} (#${frieren.anilistId}, status ${frieren.status})`);
const airing = frieren ? await fetchNextAiring(frieren.anilistId) : null;
check('fetchNextAiring ok (finished show → nulls)',
  !!airing && airing.ok && frieren.status === 'FINISHED' && airing.info.nextEpisode === null && airing.info.nextAiringAt === null,
  airing && airing.ok ? `EP ${airing.info.nextEpisode} (${frieren.status})` : (airing ? airing.error : 'no show'));
// One Piece (id 21) is currently airing — must have real schedule numbers.
const airingShow = await fetchNextAiring(21);
check('fetchNextAiring ok (airing show → numbers)',
  airingShow.ok && Number.isFinite(airingShow.info.nextEpisode) && Number.isFinite(airingShow.info.nextAiringAt),
  `EP ${airingShow.info?.nextEpisode} at ${new Date(airingShow.info?.nextAiringAt).toISOString()}`);
// A bogus id must not blind the batch (404 → per-id fallback keeps survivors).
const batch = await fetchNextAiringBatch([21, 154587, 999999999]);
check('fetchNextAiringBatch survives a dead id', batch.ok && 21 in batch.byId && 154587 in batch.byId,
  batch.ok ? `${Object.keys(batch.byId).length}/3 returned (dead id dropped)` : batch.error);

console.log('Codeforces adapter:');
const cf = await fetchCodeforcesContests();
check('fetchCodeforcesContests ok', cf.ok && cf.contests.length > 0, cf.ok ? `${cf.contests.length} upcoming, first: ${cf.contests[0].title}` : cf.error);
check('contest shape', cf.ok && cf.contests.every((c) => c.externalId && c.startAt > 0 && c.durationSeconds > 0 && c.url));

console.log('LeetCode adapter (unofficial, best-effort):');
const lc = await fetchLeetcodeContests();
check('fetchLeetcodeContests ok', lc.ok, lc.ok ? `${lc.contests.length} upcoming weekly/biweekly` : lc.error);
if (lc.ok && lc.contests.length) {
  check('lc contest shape', lc.contests.every((c) => /weekly|biweekly/i.test(c.title) && c.startAt > Date.now() && c.url.includes('leetcode.com/contest/')),
    `first: ${lc.contests[0].title} at ${new Date(lc.contests[0].startAt).toISOString()}`);
}

// ---- solved-problem auto-import ----
// Public handles to read; override with env vars. GfG has no well-known
// public account, so it only runs when SMOKE_GFG_USER is set.
const CF_USER = process.env.SMOKE_CF_USER || 'tourist';
const LC_USER = process.env.SMOKE_LC_USER || 'lee215';
const GFG_USER = process.env.SMOKE_GFG_USER || '';
const BOGUS = 'no-such-user-remindr-zz9';
const solveShape = (s) => s.title && /^https:\/\//.test(s.url) && Number.isFinite(s.solvedAt) && s.solvedAt > 0;

console.log('Solved auto-import adapters:');
const cfSolved = await fetchCodeforcesSolved(CF_USER);
check(`fetchCodeforcesSolved(${CF_USER})`, cfSolved.ok && cfSolved.solves.every(solveShape),
  cfSolved.ok ? `${cfSolved.solves.length} accepted in last 100, newest: ${cfSolved.solves[0]?.title}` : cfSolved.error);
const cfBad = await fetchCodeforcesSolved(BOGUS);
check('fetchCodeforcesSolved(bogus) fails cleanly', !cfBad.ok, cfBad.error);

const lcSolved = await fetchLeetcodeSolved(LC_USER);
check(`fetchLeetcodeSolved(${LC_USER})`, lcSolved.ok && lcSolved.solves.every(solveShape),
  lcSolved.ok ? `${lcSolved.solves.length} recent, newest: ${lcSolved.solves[0]?.title}` : lcSolved.error);
const lcBad = await fetchLeetcodeSolved(BOGUS);
check('fetchLeetcodeSolved(bogus) fails cleanly', !lcBad.ok, lcBad.error);
const diffs = await fetchLeetcodeDifficulties(['two-sum', 'median-of-two-sorted-arrays']);
check('fetchLeetcodeDifficulties', diffs['two-sum'] === 'easy' && diffs['median-of-two-sorted-arrays'] === 'hard', JSON.stringify(diffs));

const gfgBad = await fetchGfgSolved(BOGUS);
check('fetchGfgSolved(bogus) fails cleanly', !gfgBad.ok, gfgBad.error);
if (GFG_USER) {
  const gfg = await fetchGfgSolved(GFG_USER);
  check(`fetchGfgSolved(${GFG_USER})`, gfg.ok && gfg.solves.every(solveShape),
    gfg.ok ? `${gfg.solves.length} solved, e.g. ${gfg.solves[0]?.title} (${gfg.solves[0]?.difficulty})` : gfg.error);
}

console.log(`\napi smoke: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

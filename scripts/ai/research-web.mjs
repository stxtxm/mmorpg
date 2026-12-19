// Recherche publique sans clé : on interroge les index des trois wikis citables.
const indexes = [
  ['https://oldschool.runescape.wiki/api.php', 'player owned house', 'collection log', 'slayer tasks', 'minigames', 'random events', 'transportation', 'gathering skills'],
  ['https://bg3.wiki/w/api.php', 'reputation', 'treasure', 'exploration', 'dialogue', 'companions', 'waypoints', 'alchemy'],
  ['https://en.wikipedia.org/w/api.php', 'player housing online game', 'achievement video games', 'exploration video games', 'quest video games', 'cooperative gameplay', 'fast travel video games', 'crafting video games'],
];
const day = Math.floor(Date.now() / 86_400_000) % 7;
const results = await Promise.allSettled(indexes.map(async ([endpoint, ...topics]) => {
  const url = new URL(endpoint);
  const query = topics[day];
  url.search = new URLSearchParams({
    action: 'query', list: 'search', srsearch: query, srnamespace: '0', srlimit: '4', format: 'json',
  }).toString();
  const res = await fetch(url, {
    headers: { 'user-agent': 'mmorpg-product-research/1.0 (https://github.com/stxtxm/mmorpg)' },
    signal: AbortSignal.timeout(12_000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.query?.search)) throw new Error('réponse de recherche invalide');
  const pages = data.query.search.flatMap(({ pageid, title, snippet }) => {
    if (!Number.isSafeInteger(pageid) || typeof title !== 'string' || typeof snippet !== 'string') return [];
    const slug = encodeURIComponent(title.replaceAll(' ', '_'));
    const articlePath = url.hostname === 'oldschool.runescape.wiki' ? '/w/' : '/wiki/';
    const pageUrl = `${url.origin}${articlePath}${slug}`;
    return [{ title, url: pageUrl, snippet: snippet.replace(/<[^>]*>/g, '').slice(0, 360) }];
  });
  return { host: url.hostname, query, pages };
}));
const searches = results.flatMap((result, i) => {
  if (result.status === 'fulfilled') return [result.value];
  console.error(`${new URL(indexes[i][0]).hostname} : ${result.reason}`);
  return [];
});
if (!searches.some(({ pages }) => pages.length)) {
  throw new Error('Aucune source découverte : la recherche web ne peut pas continuer.');
}
console.log(JSON.stringify(searches, null, 2));

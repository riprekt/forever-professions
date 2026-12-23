export const PROFESSIONS = new Map([
  ['tailoring', 'Tailoring'],
  ['blacksmithing', 'Blacksmithing'],
  ['engineering', 'Engineering'],
  ['alchemy', 'Alchemy'],
  ['enchanting', 'Enchanting'],
  ['leatherworking', 'Leatherworking'],
  ['cooking', 'Cooking'],
]);

// Mining and First Aid supply materials without adding ledger tabs.
const sources = new Map([...PROFESSIONS, ['mining', 'Mining'], ['intermediates', null]]);
const requests = new Map();

function fetchCatalog(id) {
  if (!requests.has(id)) {
    const request = fetch(`./${id}.json`).then(async response => {
      if (!response.ok) throw new Error(`${id} catalog returned HTTP ${response.status}.`);
      const catalog = await response.json();
      if (!Array.isArray(catalog?.recipes)) throw new Error(`${id} catalog is incomplete.`);
      for (const recipe of catalog.recipes) recipe.profession ??= sources.get(id);
      return catalog;
    }).catch(error => {
      requests.delete(id);
      throw error;
    });
    requests.set(id, request);
  }
  return requests.get(id);
}

export async function loadCatalog(selected) {
  // Keep the selected catalog browsable if a supporting catalog fails to load.
  const ids = [selected, ...[...sources.keys()].filter(id => id !== selected)];
  const results = await Promise.allSettled(ids.map(fetchCatalog));
  if (results[0].status === 'rejected') throw results[0].reason;
  return {
    ...results[0].value,
    materialRecipes: results.flatMap(result => result.value?.recipes ?? []),
    incomplete: results.some(result => result.status === 'rejected'),
  };
}

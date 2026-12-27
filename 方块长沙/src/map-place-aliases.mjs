// Only candidates already present in the selected map scope can use these names.
const reviewedAliases = new Map([
  ['cs-prd-70eee17876', ['太平老街', '长沙太平老街', '太平古街']],
  ['cs-prd-713a4d0628', ['坡子街美食街', '长沙坡子街']],
  ['cs-prd-7e7dbeef49', ['岳麓山风景区', '岳麓山景区', '长沙岳麓山']],
  ['cs-prd-04272c9c79', ['橘子洲景区', '橘子洲风景区', '橘洲']],
  ['osm-node-3741318540', ['橘洲头']],
  ['cs-a-2025-0231', ['湖南省科技馆', '湖南科技馆', '省科技馆']],
  ['osm-node-10796263238', ['米粉一条街', '长沙米粉一条街', '长沙米粉街']],
  ['cs-prd-5e5f29b166', ['长沙烈士公园', '湖南烈士公园']],
  ['cs-prd-8fd28c3acb', ['长沙杜甫江阁']],
  ['cs-a-2025-0023', ['湘博', '湖南博物馆']],
  ['scene:amap:B0FFHJ43SA', ['黄兴步行街', '黄兴路步行街', '黄兴南路步行街']],
  ['scene:osm:way/527545435', ['IFS', '长沙IFS', '国金中心', '长沙国金中心']],
].map(([id, names]) => [id, names.map(normalizeMapSearchText)]));

export function normalizeMapSearchText(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().trim()
    .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, '$1');
}

// Higher ranks win. Street service keywords only boost peers within a rank.
export function mapPlaceMatch(place, query, localizedAliases = []) {
  if (!query) return {rank: 0, serviceBoost: 0};
  const street = place.sourceKind === 'street-life' || String(place.id).startsWith('street:');
  const name = normalizeMapSearchText(place.name);
  const category = normalizeMapSearchText(place.category);
  const aliases = (place.aliases ?? []).map(normalizeMapSearchText);
  const serviceBoost = !street ? 0 : aliases.includes(query) ? 2 :
    aliases.some(a => a.includes(query)) || category.includes(query) ? 1 : 0;
  const reviewed = reviewedAliases.get(place.id) ?? [];
  const existing = localizedAliases.length ? aliases.concat(localizedAliases.map(normalizeMapSearchText)) : aliases;
  let rank = 0;
  if (name === query) rank = 5;
  else if (reviewed.includes(query) || (!street && existing.includes(query))) rank = 4;
  else if (!street && name.startsWith(query)) rank = 3;
  else if (name.startsWith(query) || existing.some(a => a.startsWith(query)) ||
    (/\S.*\S/u.test(query) && reviewed.some(a => a.startsWith(query)))) rank = 2;
  else if (name.includes(query) || category.includes(query) || existing.some(a => a.includes(query)) ||
    normalizeMapSearchText(place.serviceNote).includes(query) ||
    normalizeMapSearchText(place.district).includes(query)) rank = 1;
  return {rank, serviceBoost};
}

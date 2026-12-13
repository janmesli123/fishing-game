// Dawnwater's fish: eight species across four rarity tiers. Weight and value are rolled
// per catch; `fight` is how hard the fish pulls during the reel-in, `hue` drives its
// body colour both as an underwater shadow and on the catch card.

export const RARITIES = [
  { name: 'Common',    color: '#b8c4ce', stars: 1 },
  { name: 'Uncommon',  color: '#7fd08c', stars: 2 },
  { name: 'Rare',      color: '#6db3f2', stars: 3 },
  { name: 'Legendary', color: '#f2c14e', stars: 4 },
];

export const SPECIES = [
  { name: 'Bluegill',        rarity: 0, kg: [0.2, 0.9],   coinsPerKg: 14, fight: 0.55, hue: 205, len: 0.62,
    blurb: 'A round little panfish, all cheek and confidence.' },
  { name: 'Yellow Perch',    rarity: 0, kg: [0.3, 1.4],   coinsPerKg: 16, fight: 0.65, hue: 45,  len: 0.72,
    blurb: 'Striped like a tiny tiger, twice as brave.' },
  { name: 'Common Carp',     rarity: 0, kg: [0.8, 3.2],   coinsPerKg: 11, fight: 0.85, hue: 35,  len: 1.0,
    blurb: 'Old, slow and heavier than it looks.' },
  { name: 'Rainbow Trout',   rarity: 1, kg: [0.6, 2.4],   coinsPerKg: 30, fight: 1.05, hue: 330, len: 0.9,
    blurb: 'A ribbon of dawn colours that jumps twice.' },
  { name: 'Channel Catfish', rarity: 1, kg: [1.2, 4.5],   coinsPerKg: 24, fight: 1.15, hue: 230, len: 1.1,
    blurb: 'Whiskers first, questions later.' },
  { name: 'Golden Koi',      rarity: 2, kg: [0.9, 2.8],   coinsPerKg: 70, fight: 1.25, hue: 42,  len: 0.95,
    blurb: 'Said to bring luck to whoever lets it go. You kept it.' },
  { name: 'Lake Sturgeon',   rarity: 2, kg: [3.0, 9.0],   coinsPerKg: 55, fight: 1.5,  hue: 160, len: 1.45,
    blurb: 'A living fossil with a spine like a zip.' },
  { name: 'Moonlit Leviathan', rarity: 3, kg: [6.0, 14.0], coinsPerKg: 160, fight: 1.9, hue: 265, len: 1.8,
    blurb: 'It only surfaces when the lake is perfectly still.' },
];

// Base odds per tier before bait upgrades shift weight toward the rare end.
const TIER_WEIGHTS = [62, 26, 9.5, 2.5];

export function rollFish(rng, baitLevel) {
  const shift = baitLevel * 3.2;
  const weights = [
    Math.max(18, TIER_WEIGHTS[0] - shift * 1.6),
    TIER_WEIGHTS[1] + shift * 0.5,
    TIER_WEIGHTS[2] + shift * 0.75,
    TIER_WEIGHTS[3] + shift * 0.35,
  ];
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  let tier = 0;
  while (roll > weights[tier]) { roll -= weights[tier]; tier++; }
  const pool = SPECIES.filter((s) => s.rarity === tier);
  const species = pool[Math.floor(rng() * pool.length)];
  // Weight skews small: square the roll so trophies stay special.
  const t = rng() ** 1.6;
  const kg = species.kg[0] + t * (species.kg[1] - species.kg[0]);
  const coins = Math.max(3, Math.round(kg * species.coinsPerKg * (0.9 + rng() * 0.25)));
  return { species, kg, coins };
}

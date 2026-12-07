const sum = values => values.reduce((total, value) => total + value, 0);

function assess(criteria, { matrix, weights }) {
  const count = matrix.length;
  const divisors = criteria.map((_, j) => Math.hypot(...matrix.map(row => row[j])));
  const weightTotal = sum(weights);
  const normalized = matrix.map(row => row.map((value, j) => divisors[j] ? value / divisors[j] : 0));
  const weighted = normalized.map(row => row.map((value, j) => value * weights[j] / weightTotal));
  const pairs = matrix.map((row, a) => matrix.map((other, b) => {
    if (a === b) return null;
    const supports = row.map((value, j) => criteria[j].type === 'cost' ? value <= other[j] : value >= other[j]);
    const gaps = weighted[a].map((value, j) => Math.abs(value - weighted[b][j]));
    const largest = Math.max(...gaps);
    return {
      supports,
      concordance: sum(weights.filter((_, j) => supports[j])) / weightTotal,
      discordance: largest ? Math.max(0, ...gaps.filter((_, j) => !supports[j])) / largest : 0
    };
  }));
  const comparisons = pairs.flat().filter(Boolean);
  const average = key => sum(comparisons.map(pair => pair[key])) / comparisons.length;
  const concordance = average('concordance');
  const discordance = average('discordance');
  const dominance = pairs.map(row => row.map(pair => Number(Boolean(pair &&
    pair.concordance >= concordance - 1e-12 && pair.discordance <= discordance + 1e-12))));
  const scores = dominance.map(sum);
  const ranks = scores.map(score => {
    const first = 1 + scores.filter(other => other > score).length;
    const tied = scores.filter(other => other === score).length;
    // Poin posisi yang ditempati bersama dibagi rata antarplatform seri.
    const averageRank = first + (tied - 1) / 2;
    return { first, averageRank, points: count - averageRank, score };
  });
  return { normalized, weighted, pairs, concordance, discordance, dominance, ranks };
}

export function calculate({ criteria, alternatives, judges }) {
  const individuals = judges.map(judge => assess(criteria, judge));
  const totals = alternatives.map((_, i) => sum(individuals.map(result => result.ranks[i].points)));
  const group = totals.map((total, index) => ({
    index, total, rank: 1 + totals.filter(value => value > total).length
  })).sort((a, b) => b.total - a.total);
  const winners = group.filter(row => row.rank === 1);
  const status = winners.length === group.length ? 'no_discrimination' : winners.length > 1 ? 'tie' : 'unique';
  return { individuals, group, status };
}

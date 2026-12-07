import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculate } from '../public/electre.js';

const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url)));
const scenario = { ...demo, judges: demo.decision_makers };

test('seed menghasilkan dua pemenang dan membagi poin posisi seri', () => {
  const result = calculate(scenario);
  assert.equal(result.status, 'tie');
  assert.deepEqual(result.group.map(r => [demo.alternatives[r.index].name, r.total, r.rank]), [
    ['Claude',5,1], ['Perplexity',5,1], ['Gemini',4.5,3], ['ChatGPT',3.5,4]
  ]);
  assert.deepEqual(result.individuals[0].ranks.map(r => r.points), [1.5,0,3,1.5]);
});

test('skor identik dan kolom nol menghasilkan seri tanpa pembagian nol', () => {
  const result = calculate({ criteria:[{type:'benefit'}], alternatives:[{},{}],
    judges:[{weights:[100],matrix:[[0],[0]]}] });
  assert.equal(result.status, 'no_discrimination');
  assert.equal(result.individuals[0].pairs[0][1].discordance, 0);
  assert.deepEqual(result.group.map(r=>r.total), [0.5,0.5]);
});

test('waktu yang lebih singkat memenangkan perbandingan cost', () => {
  const result = calculate({ criteria:[{type:'cost'}], alternatives:[{},{}],
    judges:[{weights:[30],matrix:[[4],[2]]}] });
  assert.equal(result.group[0].index, 1);
  assert.equal(result.status, 'unique');
});

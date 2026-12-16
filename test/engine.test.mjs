import assert from 'node:assert/strict';
import { seedKeys } from '../lib/keys.mjs';
import { engineKeys } from '../lib/keys.mjs';
import { buildIndex, matchKey, key, splitAnswers, processAll, points } from '../lib/engine.mjs';

const keys = engineKeys(seedKeys());
const cat = id => keys.categories.find(c => c.id === id);
const idx = Object.fromEntries(keys.categories.map(c => [c.id, buildIndex(c)]));
const name = (c, id) => cat(c).answers.find(a => a.id === id)?.name;
let fails = 0, passes = 0;
function expect(c, text, want) {
  const r = matchKey(key(text), idx[c]);
  const got = r.kind === 'match' ? name(c, r.answerId) : r.kind;
  const ok = got === want;
  ok ? passes++ : fails++;
  if (!ok) console.log(`FAIL [${c}] "${text}" -> ${got} (${r.reason}${r.candidates ? ': ' + r.candidates.map(x => name(c, x)).join(' / ') : ''})  wanted ${want}`);
}

// Counts
const counts = Object.fromEntries(keys.categories.map(c => [c.id, c.answers.length]));
console.log('answer counts', counts);
assert.equal(counts.states_a, 21); assert.equal(counts.presidents, 40); assert.equal(counts.nba, 30);
assert.equal(counts.holidays, 45); assert.equal(counts.clue, 22); assert.equal(counts.chickfila, 22); assert.equal(counts.monopoly, 28);
assert.equal(counts.na_countries, 23); assert.equal(counts.princesses, 13); assert.equal(counts.pixar, 31); assert.equal(counts.mcu, 17);

// Alias collisions inside a category that were NOT declared ambiguous
for (const c of keys.categories) {
  const declared = new Set((c.ambiguous || []).map(a => key(a.term)));
  for (const [k, ids] of idx[c.id].exact) if (ids.size > 1 && !declared.has(k)) console.log(`WARN collision in ${c.id}: "${k}" -> ${[...ids].join(', ')}`);
}

// Brief's examples
expect('states_a', 'Californa', 'California');
expect('states_a', 'Gergia', 'Georgia');
expect('states_a', 'Louisianna', 'Louisiana');
expect('pixar', 'Ratatouie', 'Ratatouille');


expect('nba', 'Philidelphia 76ers', 'Philadelphia 76ers');
expect('pixar', 'Monstors Inc', 'Monsters, Inc.');
expect('nba', 'LA Lakers', 'Los Angeles Lakers');
// NBA nicknames
for (const [t, w] of [['Lakers', 'Los Angeles Lakers'], ['Sixers', 'Philadelphia 76ers'], ['Cavs', 'Cleveland Cavaliers'], ['Mavs', 'Dallas Mavericks'], ['OKC', 'Oklahoma City Thunder'], ['celtcs', 'Boston Celtics'], ['Golden state warriers', 'Golden State Warriors']]) expect('nba', t, w);
// Sequels / numbers
expect('pixar', 'Cars 4', 'review'); expect('pixar', 'Cars 3', 'Cars 3'); expect('pixar', 'Toy Story Two', 'Toy Story 2');
expect('pixar', 'Toy Story', 'Toy Story'); expect('pixar', 'Incredibles II', 'Incredibles 2'); expect('pixar', 'Inside out 3', 'review');
expect('pixar', 'Frozen', 'incorrect'); expect('pixar', 'Monsters', 'review'); expect('pixar', 'Wall-E', 'WALL-E'); expect('pixar', 'bugs life', "A Bug's Life");
expect('pixar', 'Monsters University', 'Monsters University'); expect('pixar', 'Hoppers', 'Hoppers'); expect('pixar', 'Planes', 'incorrect');
// States traps
expect('states_a', 'Arkansas', 'incorrect'); expect('states_a', 'Arkansaw', 'incorrect'); expect('states_a', 'Kansas', 'incorrect');
expect('states_a', 'Carolina', 'review'); expect('states_a', 'N. Dakota', 'North Dakota'); expect('states_a', 'WV', 'West Virginia');
expect('states_a', 'Ohio', 'incorrect'); expect('states_a', 'Iowa', 'Iowa'); expect('states_a', 'Pensylvania', 'Pennsylvania'); expect('states_a', 'Virgina', 'Virginia');
expect('states_a', 'Missisippi', 'incorrect'); expect('states_a', 'Minnesotta', 'Minnesota');
// Presidents (by last name)
for (const [t, w] of [['Bush', 'Bush'], ['George W Bush', 'Bush'], ['Bush Sr', 'Bush'], ['George Bush', 'Bush'], ['Adams', 'Adams'], ['John Quincy Adams', 'Adams'], ['Roosevelt', 'Roosevelt'], ['FDR', 'Roosevelt'], ['Teddy Roosevelt', 'Roosevelt'], ['Johnson', 'Johnson'], ['LBJ', 'Johnson'], ['Harrison', 'Harrison'], ['JFK', 'Kennedy'], ['Ike', 'Eisenhower'], ['Trump', 'Trump'], ['Grover Cleaveland', 'Cleveland'], ['Eisenhauer', 'Eisenhower'], ['Abe Lincon', 'Lincoln'], ['Barak Obama', 'Barack Obama'.split(' ')[1]], ['Abraham Linkon', 'Lincoln'], ['Regan', 'Reagan'], ['Roosevelet', 'Roosevelt']]) expect('presidents', t, w);
expect('presidents', 'Ben Franklin', 'incorrect');
// Clue
for (const [t, w] of [['Miss Scarlet', 'Miss Scarlet'], ['Scarlett', 'Miss Scarlet'], ['Col. Mustard', 'Colonel Mustard'], ['Reverend Green', 'Mr. Green'], ['Mrs Peacok', 'Mrs. Peacock'], ['Prof. Plum', 'Professor Plum'], ['Dr Orchid', 'Dr. Orchid'], ['Chef White', 'Mrs. White'], ['candle stick', 'Candlestick'], ['lead pipe', 'Lead Pipe'], ['gun', 'Revolver'], ['Wrentch', 'Wrench'], ['Billiards Room', 'Billiard Room'], ['Conservatroy', 'Conservatory'], ['Dining room', 'Dining Room'], ['Libary', 'Library'], ['ballroom', 'Ballroom']]) expect('clue', t, w);
for (const t of ['Mr. Boddy', 'Poison', 'Bathroom', 'Garage']) expect('clue', t, 'incorrect');
expect('clue', 'Mrs', 'review');
// Holidays
expect('holidays', 'July Fourth', 'Independence Day'); expect('holidays', 'MLK Day', 'Martin Luther King Jr. Day'); expect('holidays', 'Chinese New Year', 'Lunar New Year');
expect('holidays', 'Fat Tuesday', 'Mardi Gras'); expect('holidays', '4th of July', 'Independence Day'); expect('holidays', "St. Paddy's Day", "St. Patrick's Day");
expect('holidays', 'Eid', 'review'); expect('holidays', 'Valentines', "Valentine's Day"); expect('holidays', 'Hannukah', 'Hanukkah'); expect('holidays', 'Thanksgving', 'Thanksgiving');
expect('holidays', 'Christmas', 'Christmas'); expect('holidays', 'Christmas Eve', 'Christmas Eve'); expect('holidays', 'my birthday', 'incorrect'); 
// Chick-fil-A
expect('chickfila', 'Chicken Sandwich', 'Chick-fil-A Chicken Sandwich'); expect('chickfila', 'Spicy Chicken Sandwich', 'Spicy Chicken Sandwich');
expect('chickfila', 'Grilled Chicken Sandwich', 'Grilled Chicken Sandwich'); expect('chickfila', 'Chicken Nuggets', 'Chick-fil-A Nuggets');
expect('chickfila', 'Grilled Nuggets', 'Grilled Nuggets'); expect('chickfila', 'Waffle Fries', 'Waffle Potato Fries'); expect('chickfila', 'Cookies & Cream Milkshake', 'incorrect'); expect('chickfila', 'Cobb Salad', 'Salad'); expect('chickfila', 'salads', 'Salad'); expect('chickfila', 'Market salad', 'Salad'); expect('chickfila', 'ice cream cone', 'Icedream'); expect('chickfila', 'icedream cup', 'Icedream'); expect('chickfila', 'Lemonade', 'incorrect'); expect('chickfila', 'Sweet tea', 'incorrect'); expect('chickfila', 'soup', 'Chicken Noodle Soup'); expect('chickfila', 'Tortilla soup', 'incorrect');
expect('chickfila', 'Frosted Lemonade', 'incorrect'); expect('chickfila', 'Chicken Biscuit', 'incorrect'); expect('chickfila', 'Chick-n-Minis', 'incorrect'); expect('chickfila', 'Hashbrowns', 'incorrect'); expect('chickfila', 'Chick fil a sandwich', 'Chick-fil-A Chicken Sandwich');
expect('chickfila', 'chick fil a sauce', 'incorrect'); expect('chickfila', 'Polynesian sauce', 'incorrect'); expect('chickfila', 'Chiken Sandwhich', 'Chick-fil-A Chicken Sandwich');
expect('chickfila', 'Sausage Egg Cheese Biscuit', 'incorrect'); expect('chickfila', 'Spicy Chicken Biscut', 'incorrect'); expect('chickfila', 'chocolate shake', 'incorrect');
// Monopoly
expect('monopoly', 'Boardwalk', 'Boardwalk'); expect('monopoly', 'B&O', 'B&O Railroad'); expect('monopoly', 'Pennsylvania', 'review'); expect('monopoly', 'Free Parking', 'incorrect');
expect('monopoly', 'Marvin Gardens', 'Marvin Gardens'); expect('monopoly', 'St. James Place', 'St. James Place'); expect('monopoly', 'Mediteranean Ave', 'Mediterranean Avenue'); expect('monopoly', 'Jail', 'incorrect');
expect('monopoly', 'Waterworks', 'Water Works'); expect('monopoly', 'Railroad', 'review');
// Countries
expect('na_countries', 'USA', 'United States'); expect('na_countries', 'St Kitts', 'Saint Kitts and Nevis'); expect('na_countries', 'Puerto Rico', 'incorrect');
expect('na_countries', 'Greenland', 'incorrect'); expect('na_countries', 'Dominca', 'Dominica'); expect('na_countries', 'Dominican', 'review'); expect('na_countries', 'Guatamala', 'Guatemala');
expect('na_countries', 'Nicaraugua', 'Nicaragua'); expect('na_countries', 'Trinidad', 'Trinidad and Tobago'); expect('na_countries', 'Mexico', 'Mexico'); expect('na_countries', 'Bahamas', 'Bahamas');
// MCU (by movie series)
for (const [t, w] of [['Endgame', 'Avengers'], ['Avengers', 'Avengers'], ['The Avengers', 'Avengers'], ['Infinity War', 'Avengers'], ['Civil War', 'Captain America'], ['Captain America', 'Captain America'], ['Capt America', 'Captain America'], ['Ragnarok', 'Thor'], ['Hulk', 'Hulk'], ['The Incredible Hulk', 'Hulk'], ['Spiderman', 'Spider-Man'], ['No Way Home', 'Spider-Man'], ['Iron Man 2', 'Iron Man'], ['Iron Man 4', 'review'], ['Guardians of the Galaxy 2', 'Guardians of the Galaxy'], ['Wakanda Forever', 'Black Panther'], ['The Marvels', 'Captain Marvel'], ['Thunderbolts', 'Thunderbolts'], ['Shang Chi', 'Shang-Chi'], ['Dr Strange', 'Doctor Strange'], ['Quantumania', 'Ant-Man'], ['Fantastic Four', 'Fantastic Four']]) expect('mcu', t, w);
for (const t of ['Venom', 'Avengers Doomsday', 'Batman', 'Loki', 'Hawkeye', 'Scarlet Witch', 'Daredevil']) expect('mcu', t, 'incorrect');
for (const [t, w] of [['Tony Stark', 'Iron Man'], ['Groot', 'Guardians of the Galaxy'], ['Star Lord', 'Guardians of the Galaxy'], ['Wolverine', 'Deadpool & Wolverine'], ['Deadpool', 'Deadpool & Wolverine'], ['Shuri', 'Black Panther'], ['Peter Parker', 'Spider-Man'], ['Bucky', 'review'], ['The Wasp', 'Ant-Man'], ['Natasha', 'Black Widow']]) expect('mcu', t, w);
// Princesses
expect('princesses', 'Sleeping Beauty', 'Aurora'); expect('princesses', 'Briar Rose', 'Aurora'); expect('princesses', 'Elsa', 'incorrect'); expect('princesses', 'Anna', 'incorrect');
expect('princesses', 'Pocohontas', 'Pocahontas'); expect('princesses', 'Repunzel', 'Rapunzel'); expect('princesses', 'Little Mermaid', 'review'); expect('princesses', 'Cinderela', 'Cinderella');

// Splitting with commas inside titles
const sp = (c, t) => splitAnswers(t, idx[c]);
assert.deepEqual(sp('pixar', 'Toy Story, Monsters, Inc., Finding Nemo'), ['Toy Story', 'Monsters, Inc.', 'Finding Nemo']);
assert.deepEqual(sp('pixar', 'Up\nCoco; Soul,Luca'), ['Up', 'Coco', 'Soul', 'Luca']);
assert.deepEqual(sp('chickfila', 'Waffle Fries, Chicken, Egg & Cheese Biscuit, Milkshake'), ['Waffle Fries', 'Chicken, Egg & Cheese Biscuit', 'Milkshake']); // still kept whole so it is marked incorrect as one answer
assert.deepEqual(sp('pixar', 'Monstors, Inc, Cars'), ['Monstors, Inc', 'Cars']);
assert.deepEqual(sp('pixar', 'Toy Story\nMonsters\nInc.\nUp'), ['Toy Story', 'Monsters, Inc.', 'Up']);
assert.deepEqual(sp('pixar', '1. Toy Story\n2. Up\n- Cars'), ['Toy Story', 'Up', 'Cars']);

// Run-together answers with no commas get split into known answers
const runTog = processAll({ keys, responses: [{ id: 'a', answers: { states_a: 'Alabama Alaska Arizona North Carolina Florida', pixar: 'toy story up cars 2 ratatouile', presidents: 'Lincoln Washington Obama' } }], questions: [{ catId: 'states_a' }, { catId: 'pixar' }, { catId: 'presidents' }] });
const cnt = (ci, n) => runTog.categories[ci].answers.find(a => a.name === n).count;
for (const n of ['Alabama', 'Alaska', 'Arizona', 'North Carolina', 'Florida']) assert.equal(cnt(0, n), 1, n);
assert.equal(cnt(0, 'South Carolina'), 0);
for (const n of ['Toy Story', 'Up', 'Cars 2', 'Ratatouille']) assert.equal(cnt(1, n), 1, n);
assert.equal(cnt(1, 'Cars'), 0);
for (const n of ['Lincoln', 'Washington', 'Obama']) assert.equal(cnt(2, n), 1, n);
assert.equal(runTog.categories[0].entries.filter(e => e.status === 'review').length, 0);
// a single real multi-word answer is never broken apart
const keep = processAll({ keys, responses: [{ id: 'a', answers: { mcu: 'Spider-Man No Way Home' } }], questions: [{ catId: 'mcu' }] });
assert.equal(keep.categories[0].answers.find(a => a.name === 'Spider-Man').count, 1);

// Small fixes + Chick-fil-A sizes/counts
expect('monopoly', 'Park Ave', 'Park Place'); expect('holidays', 'New Years', "New Year's Day"); expect('clue', 'Parlor', 'incorrect');
const qty = processAll({ keys, responses: [{ id: 'a', answers: { chickfila: '8 count grilled nuggets, 10ct Nugget, Large Waffle Fries, Sandwich, Chicken Sammie' } }], questions: [{ catId: 'chickfila' }] });
const qn = n => qty.categories[0].answers.find(a => a.name === n).count;
assert.equal(qn('Grilled Nuggets'), 1); assert.equal(qn('Chick-fil-A Nuggets'), 1); assert.equal(qn('Waffle Potato Fries'), 1); assert.equal(qn('Chick-fil-A Chicken Sandwich'), 1);
// Same last name typed twice counts once
const bb = processAll({ keys, responses: [{ id: 'a', answers: { presidents: 'Bush, Bush, George W Bush, Adams, John Quincy Adams' } }], questions: [{ catId: 'presidents' }] });
assert.equal(bb.categories[0].answers.find(a => a.name === 'Bush').count, 1); assert.equal(bb.categories[0].answers.find(a => a.name === 'Adams').count, 1);

// Game tiers: five even groups by rank, ties kept together
{ const { gameTiers } = await import('../lib/engine.mjs');
  const ans = Array.from({ length: 20 }, (_, i) => ({ id: 'a' + i, count: 20 - i }));
  const g = gameTiers(ans); const sizes = [1, 2, 3, 4, 5].map(t => [...g.values()].filter(v => v.tier === t).length);
  assert.deepEqual(sizes, [4, 4, 4, 4, 4]); assert.equal(g.get('a0').name, 'Obvious'); assert.equal(g.get('a19').name, 'Deep Cut');
  const tie = gameTiers([{ id: 'x', count: 9 }, ...Array.from({ length: 9 }, (_, i) => ({ id: 'z' + i, count: 0 }))]);
  assert.equal(new Set([...tie.entries()].filter(([k]) => k.startsWith('z')).map(([, v]) => v.tier)).size, 1, 'ties share a tier'); }

// Scoring thresholds
assert.equal(points(81, 100).points, 1); assert.equal(points(80, 100).points, 2); assert.equal(points(61, 100).points, 2);
assert.equal(points(60, 100).points, 3); assert.equal(points(40, 100).points, 4); assert.equal(points(20, 100).points, 5);
assert.equal(points(1, 100).points, 5); assert.equal(points(0, 100).points, 5); assert.equal(points(0, 0).points, null);
assert.equal(points(1, 3).points, 4); // 33%

// Per-participant de-duplication + percentages with non-100 participant counts
const res = processAll({ keys, responses: [
  { id: 'a', answers: { pixar: 'Up, up, UP!, Cars, cars 1' } },
  { id: 'b', answers: { pixar: 'Up' } },
  { id: 'c', answers: { pixar: 'Ratatoullie' } },
], questions: [{ catId: 'pixar' }] });
const px = res.categories[0].answers;
const up = px.find(a => a.name === 'Up'), cars = px.find(a => a.name === 'Cars'), rat = px.find(a => a.name === 'Ratatouille'), soul = px.find(a => a.name === 'Soul');
assert.equal(up.count, 2); assert.equal(up.points, 2); // 66.7%
assert.equal(cars.count, 1); assert.equal(cars.points, 4);
assert.equal(rat.count, 1); assert.equal(soul.points, 5);

// Decisions override + are reused
const res2 = processAll({ keys, decisions: { pixar: { monsters: { t: 'm', a: 'PX-monstersinc' } } }, responses: [{ id: 'a', answers: { pixar: 'Monsters' } }, { id: 'b', answers: { pixar: 'monsters' } }], questions: [{ catId: 'pixar' }] });
assert.equal(res2.categories[0].answers.find(a => a.id === 'PX-monstersinc').count, 2);

console.log(`\n${passes} matching checks passed, ${fails} failed`);
if (fails) process.exit(1);

const assert = require('assert');
const fairness = require('../nyc-fairness.js');
const members = [{ id: 'a' }, { id: 'b', requiresAccessibility: true }, { id: 'c' }];
const candidates = [{ id: 'fair', name: 'Fair' }, { id: 'fast', name: 'Fast' }, { id: 'transfer', name: 'Few transfers' }, { id: 'bad', name: 'Bad', accessible: false }];
const matrix = [
  ['a','fair',30,1,10], ['b','fair',30,1,10], ['c','fair',30,1,10],
  ['a','fast',5,2,5], ['b','fast',5,2,5], ['c','fast',70,2,5],
  ['a','transfer',32,0,20], ['b','transfer',32,0,20], ['c','transfer',32,0,20],
  ['a','bad',40,0,2], ['b','bad',40,0,2], ['c','bad',40,0,2]
].map(([memberId,candidateId,durationMinutes,transfers,walkMinutes]) => ({memberId,candidateId,durationMinutes,transfers,walkMinutes}));
const scored = fairness.rankCandidates({members, candidates, routeMatrix: matrix});
assert.deepStrictEqual(scored.map(x => x.id), ['fair','transfer','fast','bad']);
assert.strictEqual(scored[0].max, 30); assert.strictEqual(scored[0].total, 90); assert.strictEqual(scored[0].mean, 30);
assert.strictEqual(scored[0].spread, 0); assert.strictEqual(scored[0].stdDev, 0); assert.strictEqual(scored[0].maxTransfers, 1); assert.strictEqual(scored[0].maxWalk, 10);
assert.deepStrictEqual(fairness.rankCandidates({members: members.slice(0,2), candidates, routeMatrix: matrix}, {sort:'fastest'}).map(x => x.id), ['fast','fair','transfer','bad']);
assert.deepStrictEqual(fairness.rankCandidates({members, candidates, routeMatrix: matrix}, {sort:'fewestTransfers'}).map(x => x.id), ['transfer','fair','fast','bad']);
const tie = fairness.rankCandidates({members:[{id:'a'}], candidates:[{id:'x'},{id:'y'}], routeMatrix:[{memberId:'a',candidateId:'x',durationMinutes:10},{memberId:'a',candidateId:'y',durationMinutes:10}]});
assert.deepStrictEqual(tie.map(x => x.id), ['x','y']);
const missing = fairness.rankCandidates({members:[{id:'a'},{id:'b'}], candidates:[{id:'x'}], routeMatrix:[{memberId:'a',candidateId:'x',durationMinutes:10}]})[0];
assert.strictEqual(missing.valid, false); assert.deepStrictEqual(missing.missingRoutes, ['b']); assert.match(fairness.summarizeCandidate(missing), /不可用/);
assert.deepStrictEqual(fairness.rankCandidates({members, candidates, routeMatrix: matrix}, {requireAccessible:true}).map(x => x.id), ['fair','transfer','fast']);
const objectMatrix = fairness.rankCandidates({members:[{id:'member'}], candidates:[{id:'candidate'}], routeMatrix:{member:{candidate:{minutes:12}}}});
assert.strictEqual(objectMatrix[0].valid, true); assert.strictEqual(objectMatrix[0].mean, 12);
const paretoMatrix = [{memberId:'member', candidateId:'candidate', durationMinutes:10, transfers:2, walkMinutes:3,
  routeOptions:[{durationMinutes:10, transfers:2, walkMinutes:3, lines:['A','B','C']},{durationMinutes:14, transfers:0, walkMinutes:3, lines:['A']}]}];
const paretoFast = fairness.rankCandidates({members:[{id:'member'}], candidates:[{id:'candidate'}], routeMatrix:paretoMatrix}, {sort:'fastest'})[0];
const paretoEasy = fairness.rankCandidates({members:[{id:'member'}], candidates:[{id:'candidate'}], routeMatrix:paretoMatrix}, {sort:'fewestTransfers'})[0];
assert.strictEqual(paretoFast.mean, 10); assert.strictEqual(paretoFast.maxTransfers, 2);
assert.strictEqual(paretoEasy.mean, 14); assert.strictEqual(paretoEasy.maxTransfers, 0);
assert.deepStrictEqual(paretoEasy.routes.member.lines, ['A']);
assert.deepStrictEqual(fairness.rankCandidates({members:[{id:'member',requiresAccessibility:true}], candidates:[{id:'partial',accessibility:'partial'},{id:'full',accessibility:'full'}], routeMatrix:[{memberId:'member',candidateId:'partial',minutes:5},{memberId:'member',candidateId:'full',minutes:10}]}, {requireAccessible:true}).map(x => x.id), ['full']);
console.log('NYC fairness checks passed.');

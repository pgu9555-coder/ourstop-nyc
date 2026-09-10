/* Run: node scripts/test-nyc.cjs */
const assert=require('assert'); const fs=require('fs'); const vm=require('vm'); const path=require('path'); const {spawnSync}=require('child_process');
const root=path.resolve(__dirname,'..'); const read=name=>fs.readFileSync(path.join(root,name),'utf8'); const html=read('index.html'); const adapter=read('nyc-map-adapter.js'); const roomAdapter=read('nyc-room-adapter.js'); const routeAdapter=read('nyc-route-adapter.js'); const core=require(path.join(root,'nyc-core.js')); const vercelRoute=require(path.join(root,'api','routes','compare.js')); const roomAction=require(path.join(root,'api','rooms','action.js')); const nearbyRoute=require(path.join(root,'api','places','nearby.js'));
const { SITE_ASSETS, loadSiteAssets } = require('./site-assets.cjs');
assert(fs.existsSync(path.join(root,'supabase','migrations','0001_rooms.sql')),'Supabase room schema missing');
assert(/SUPABASE_SECRET_KEY/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'Supabase secret key must stay server-side');
assert(!/cloudbase|roomGateway/i.test(roomAdapter),'CloudBase room gateway remains in client adapter');
assert(/refreshSession/.test(roomAdapter)&&/retried=false/.test(roomAdapter),'room adapter must refresh an expired session once');
assert(/client_request_id/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'room create idempotency is missing');
assert(/revision=eq/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'room updates must use optimistic revision checks');
assert(/previous.*getMembership/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'inactive members must be reactivated on rejoin');
assert(/toolType: row\.tool_type/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'room responses must expose a top-level tool type');
assert(/data\.type\|\|data\.toolType/.test(html),'join flow must resolve room type from the server response');
assert(/data\.room\.toolType/.test(html),'joined rooms must not be stored under an undefined localStorage key');
const vercelConfig=JSON.parse(read('vercel.json')); const packageJson=JSON.parse(read('package.json'));
assert.strictEqual(vercelConfig.version,2); assert(vercelConfig.functions&&vercelConfig.functions['api/routes/compare.js'],'Vercel route configuration missing'); assert(vercelConfig.functions['api/places/nearby.js'],'Nearby places proxy must have a Vercel timeout'); assert(vercelConfig.headers[0].headers.some(header=>header.key==='Content-Security-Policy'&&header.value.includes('*.supabase.co')&&!header.value.includes('cloudbase')),'Vercel CSP must allow Supabase and reject the retired CloudBase dependency'); assert(!/cloudbase/i.test(html),'CloudBase SDK must not load on the migrated site'); assert.strictEqual(packageJson.scripts.test,'node scripts/test-nyc.cjs'); assert.strictEqual(packageJson.scripts['vercel-build'],'node scripts/build-vercel.cjs');
assert(SITE_ASSETS.length > 0 && SITE_ASSETS.every(asset => asset.source && asset.route && asset.type && asset.cache), 'site asset manifest is incomplete');
assert.strictEqual(new Set(SITE_ASSETS.map(asset=>asset.route)).size,SITE_ASSETS.length,'site asset routes must be unique');
assert.throws(()=>loadSiteAssets(root,[SITE_ASSETS[0],{...SITE_ASSETS[0]}]),/Duplicate site asset route/);
assert.throws(()=>loadSiteAssets(root,[{...SITE_ASSETS[0],route:'/nested/../escape'}]),/Invalid site asset route/);
assert.throws(()=>loadSiteAssets(root,[{...SITE_ASSETS[0],source:'../outside.txt'}]),/stay inside the site root/);
assert.throws(()=>loadSiteAssets(root,[{...SITE_ASSETS[0],source:'missing-site-asset.txt'}]),/source does not exist/);
assert(!/AMap|securityJsCode|uri\.amap/i.test(html+adapter),'Chinese map code remains');
assert(/Midlane NYC/.test(html)&&/MidlaneNYCCore/.test(html)&&/MidlaneNYCMap/.test(html)&&/MidlaneNYCRoom/.test(html)&&/MidlaneNYCRoutes/.test(html),'Midlane globals missing');
const newKeys=[...html.matchAll(/midlane_[a-z0-9_]+/g)].map(m=>m[0]); assert(newKeys.length>0&&newKeys.every(k=>k.startsWith('midlane_nyc_')),'new localStorage keys must be namespaced');
assert(/LEGACY_KEYS/.test(html)&&/pintu_nyc_trips_v1/.test(html),'legacy local storage migration missing');
assert(/syncSelected\(h,/.test(html),'selecting a shared meetup address must sync it immediately with the row guard');
assert(/syncSelected\(\{lat:p\.lat,lng:p\.lng,label\},token,label\)/.test(html),'using current location in a shared meetup must sync it immediately');
assert(/dataset\.pointId=seed\.pointId\|\|`draft-/.test(html),'starting point rows must keep a stable client point ID before the first sync');
assert(/dataset\.locationPending/.test(html)&&/locationTimeoutMs/.test(adapter),'location lookup must survive WebView hangs and room refreshes');
assert(/setInterval\(refreshVisibleRoom,2500\)/.test(html),'visible shared rooms must refresh promptly');
assert(/refreshSeq:\{midpoint:0,ledger:0\}/.test(html)&&/sequence!==app\.refreshSeq\[type\]/.test(html),'stale room refresh responses must not overwrite newer state');
assert(/function roomFingerprint\(room\)/.test(html)&&/if\(!changed\)return/.test(html),'unchanged polling responses must not rebuild interactive controls');
assert(/ledgerSyncs:\{\}/.test(html)&&/sync\.pendingPayload=serializeTrip\(\)/.test(html)&&/const session=sync\.session,payload=sync\.pendingPayload,mutation=sync\.mutation/.test(html)&&/sync&&\(sync\.dirty\|\|sync\.inFlight\)/.test(html),'pending shared-ledger edits must be isolated by room and protected from polling overwrites');
assert(/revision: Number\(row\.revision \|\| 0\)/.test(fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8')),'room responses must expose the server revision');
assert(/id="recalculate"[^>]*>Recalculate<\/button><\/div>\s*<div id="decision-card"/.test(html),'shared decision controls must stay visible without a local midpoint calculation');
assert(/en-US/.test(html)&&/currency:'USD'/.test(html),'USD/en-US formatting missing'); assert(/function loadNames\(\)/.test(html)&&/return \[\]/.test(html),'spinner must default empty');
for(const needle of ['Find the middle.','Compare fair subway and taxi arrivals','Add another starting point','id="wheel"','id="save-expense"','data-edit','id="home-join"','id="food-card"','data-route-mode="subway"','data-route-mode="taxi"','joinAny(inviteCode,rememberedName'])assert(html.includes(needle),'missing UI element: '+needle);
for(const needle of ['spinning:false','winnerName=app.names[winner]','t.expenseTombstones[id]','Number.isSafeInteger(cents)','function loadTrip()'])assert(html.includes(needle),'missing regression guard: '+needle);
assert(/1609\.344/.test(html),'shared decision candidates must convert miles to meters before publishing');
assert(/isMall\s*:\s*(?:Boolean\(|!!)/.test(html),'shared decision candidates must publish an explicit isMall boolean');
assert(/isDrink\s*:\s*(?:Boolean\(|!!)/.test(html),'shared decision candidates must publish an explicit isDrink boolean');
assert(/integrity="sha256-p4NxAoJBhIIN\+hmNHrzRCf9tD\/miZyoHS5obTRR9BMY="/.test(html),'Leaflet CSS integrity hash must match 1.9.4');
assert(/integrity="sha256-20nQCchB9co0qIjJZRGuk2\/Z9VM\+kNiyxNV1lvTlZBo="/.test(html),'Leaflet JS integrity hash must match 1.9.4');
assert(!/CONFIG\.overpass/.test(adapter),'browser must not call Overpass directly');
assert(/\/api\/places\/nearby/.test(adapter),'nearby search must use the same-origin proxy');
assert(fs.existsSync(path.join(root,'api','places','nearby.js')),'nearby proxy is missing');
const ledgerPublic=roomAction._test.publicData({id:'room-1',code:'ABC234',tool_type:'ledger',name:'Ledger',state:{}},null,[]); assert.strictEqual(ledgerPublic.type,'ledger'); assert.strictEqual(ledgerPublic.toolType,'ledger'); assert.strictEqual(ledgerPublic.room.toolType,'ledger');
/* One signed-in member may contribute more than one starting point. Replacing that
   member's point set must keep every submitted point and every other member's data. */
const replaceOwnedMeetupPoints=roomAction._test.replaceOwnedMeetupPoints;
assert.strictEqual(typeof replaceOwnedMeetupPoints,'function','room gateway must expose the owned-point replacement seam');
const existingMeetupPoints=[
  {uid:'owner-1',pointId:'point-a',name:'Owner',address:'Times Square',lat:40.758,lng:-73.9855},
  {uid:'guest-1',pointId:'point-g',name:'Guest',address:'Wall Street',lat:40.706,lng:-74.009}
];
const twoOwnerPoints=replaceOwnedMeetupPoints(existingMeetupPoints,'owner-1','Owner',[
  {pointId:'point-a',address:'Times Square',lat:40.758,lng:-73.9855},
  {pointId:'point-b',address:'Flushing',lat:40.759,lng:-73.83}
]);
assert.deepStrictEqual(twoOwnerPoints.filter(point=>point.uid==='owner-1').map(point=>point.address),['Times Square','Flushing'],'adding a second point must not replace the first point');
assert.strictEqual(twoOwnerPoints.filter(point=>point.uid==='guest-1').length,1,'syncing one member must preserve other members\' points');
const afterOwnerDeletesFirst=replaceOwnedMeetupPoints(twoOwnerPoints,'owner-1','Owner',[
  {pointId:'point-b',address:'Flushing',lat:40.759,lng:-73.83}
]);
assert.deepStrictEqual(afterOwnerDeletesFirst.filter(point=>point.uid==='owner-1').map(point=>point.address),['Flushing'],'deleting an owned point must remove it from the shared room');
assert.strictEqual(afterOwnerDeletesFirst.filter(point=>point.uid==='guest-1').length,1,'deleting an owned point must not remove another member\'s point');
assert.throws(()=>replaceOwnedMeetupPoints([], 'owner-1', 'Owner', Array.from({length:9},(_,index)=>({pointId:`point-${index}`,address:`Point ${index}`,lat:40.7,lng:-74}))),/eight|8/i,'a member must not store more than eight starting points');
assert.throws(()=>replaceOwnedMeetupPoints([], 'owner-1', 'Owner', [
  {pointId:'duplicate',address:'First',lat:40.7,lng:-74},
  {pointId:'duplicate',address:'Second',lat:40.71,lng:-74.01}
]),/point|duplicate/i,'duplicate point IDs must be rejected before they can collapse UI rows');
/* Room mutations use the same stale-session, point tombstone, and decision-round
   contracts as the fixed Chinese release. These helpers are also the exact
   transformations used by the public action endpoint. */
const {validateMembershipEpoch,applyMeetupPointMutation,applyMemberLeave,normalizeDecisionCandidates,applyDecisionMutation,publicData}=roomAction._test;
assert.throws(()=>validateMembershipEpoch('', 'epoch-current'),error=>error&&error.code==='MEMBERSHIP_EPOCH_MISMATCH','a mutation without membershipEpoch must be rejected');
assert.throws(()=>validateMembershipEpoch('epoch-old', 'epoch-current'),error=>error&&error.code==='MEMBERSHIP_EPOCH_MISMATCH','a mutation from an old room session must be rejected');
assert.doesNotThrow(()=>validateMembershipEpoch('epoch-current','epoch-current'));
const pointEpoch='epoch-point-owner';
const pointV1=applyMeetupPointMutation({people:[],pointVersions:{}},'owner-1','Owner',pointEpoch,[{pointId:'point-a',address:'Times Square',lat:40.758,lng:-73.9855}],1000);
assert(pointV1.applied&&pointV1.meetup.people.length===1,'a new point set must be stored');
const pointDeleted=applyMeetupPointMutation(pointV1.meetup,'owner-1','Owner',pointEpoch,[],1100);
assert(pointDeleted.applied&&pointDeleted.meetup.people.length===0,'an empty newer point set must be a durable deletion');
const pointLate=applyMeetupPointMutation(pointDeleted.meetup,'owner-1','Owner',pointEpoch,[{pointId:'point-a',address:'Old Times Square',lat:40.758,lng:-73.9855}],1050);
assert(!pointLate.applied&&pointLate.meetup.people.length===0,'a late point save must not resurrect a deleted point');
assert.strictEqual(pointDeleted.currentPointVersion,1100,'a successful point mutation must acknowledge its stored version');
assert.strictEqual(pointLate.currentPointVersion,1100,'a stale point mutation must acknowledge the tombstone version');
const pointRestored=applyMeetupPointMutation(pointDeleted.meetup,'owner-1','Owner',pointEpoch,[{pointId:'point-a',address:'Current Times Square',lat:40.758,lng:-73.9855}],1101);
assert(pointRestored.applied&&pointRestored.currentPointVersion===1101,'a newer point write after a tombstone must be applied and acknowledged');
const pointVersionKey=require('crypto').createHash('sha256').update(`owner-1\n${pointEpoch}`).digest('hex');
const tombstoneSnapshot=publicData({id:'room-1',code:'ABC234',tool_type:'midpoint',revision:2,state:{meetup:{people:[],pointVersions:{[pointVersionKey]:1100}}}},{uid:'owner-1',display_name:'Owner',role:'owner',membership_epoch:pointEpoch},[]);
assert.strictEqual(tombstoneSnapshot.currentPointVersion,1100,'a public room snapshot must expose a member tombstone even with no points');
const leaveState={meetup:{people:[{uid:'owner-1',pointId:'owner-point'},{uid:'guest-1',pointId:'guest-point'}],pointVersions:{},decision:{roundId:'round_leave_contract_1234',revision:4,state:'open',candidates:[],votes:[{uid:'owner-1',candidateId:'one',value:'want'},{uid:'guest-1',candidateId:'one',value:'ok'}],confirmedCandidateId:''}},ledger:{members:[{id:'owner-history',uid:'owner-1'},{id:'guest-history',uid:'guest-1'}],expenses:[]}};
assert.throws(()=>applyMemberLeave(leaveState,{uid:'owner-1',role:'owner',membership_epoch:'epoch-owner'}),error=>error&&error.code==='OWNER_MUST_DISBAND','the owner must disband instead of leaving');
const afterGuestLeave=applyMemberLeave(leaveState,{uid:'guest-1',role:'member',membership_epoch:'epoch-guest'});
assert.deepStrictEqual(afterGuestLeave.meetup.people.map(point=>point.uid),['owner-1'],'leaving must remove every midpoint owned by the member');
assert.deepStrictEqual(afterGuestLeave.meetup.decision.votes.map(vote=>vote.uid),['owner-1'],'leaving must remove the member\'s votes');
assert.strictEqual(afterGuestLeave.ledger.members.length,2,'leaving must preserve ledger history');
const rawCandidates=[{id:'client-controlled',name:'Hudson Coffee',typeStr:'cafe',category:'cafe',address:'10 Hudson Street',lat:40.7321,lng:-73.9973,dist:160,distance:.1,phone:'+1 212 555 0101',rating:4.8,website:'https://hudson.example/',mapsUrl:'https://www.google.com/maps/search/?api=1&query=Hudson',isMall:false,isDrink:true}];
const normalizedCandidates=normalizeDecisionCandidates(rawCandidates,'owner-1',1000,[]);
assert.match(normalizedCandidates[0].id,/^poi_[a-f0-9]{24}$/,'candidate IDs must be server-derived and stable');
assert.notStrictEqual(normalizedCandidates[0].id,'client-controlled');
assert.strictEqual(normalizeDecisionCandidates(rawCandidates,'owner-1',1001,normalizedCandidates)[0].id,normalizedCandidates[0].id,'equivalent candidates must keep a stable server ID');
assert.throws(()=>normalizeDecisionCandidates(Array.from({length:13},(_,index)=>({...rawCandidates[0],name:`Place ${index}`,lat:40.7+index/10000})),'owner-1',1000,[]),error=>error&&error.code==='INVALID_CANDIDATES','a decision round must contain no more than 12 candidates');
assert.throws(()=>normalizeDecisionCandidates([rawCandidates[0],{...rawCandidates[0],id:'other'}],'owner-1',1000,[]),error=>error&&error.code==='INVALID_CANDIDATES','duplicate normalized candidates must be rejected');
assert.throws(()=>normalizeDecisionCandidates([{...rawCandidates[0],website:'javascript:alert(1)'}],'owner-1',1000,[]),error=>error&&error.code==='INVALID_CANDIDATES','unsafe candidate URLs must be rejected');
const emptyDecision={roundId:'',revision:0,state:'open',candidates:[],votes:[],confirmedCandidateId:''};
const published=applyDecisionMutation('publishDecisionCandidates',emptyDecision,{roundId:'',revision:0,candidates:rawCandidates},{uid:'owner-1',isOwner:true},1000);
const roundId=published.roundId,baseRevision=published.revision,candidateId=published.candidates[0].id;
const ownerVote=applyDecisionMutation('setDecisionVote',published,{roundId,revision:baseRevision,candidateId,value:'want'},{uid:'owner-1',isOwner:true},1010);
const guestVote=applyDecisionMutation('setDecisionVote',ownerVote,{roundId,revision:baseRevision,candidateId,value:'ok'},{uid:'guest-1',isOwner:false},1020);
assert.deepStrictEqual(new Set(guestVote.votes.map(vote=>vote.uid)),new Set(['owner-1','guest-1']),'same-round concurrent votes from two sessions must merge');
const confirmed=applyDecisionMutation('confirmDecisionCandidate',guestVote,{roundId,revision:guestVote.revision,candidateId},{uid:'owner-1',isOwner:true},1030);
assert.throws(()=>applyDecisionMutation('setDecisionVote',confirmed,{roundId,revision:confirmed.revision,candidateId,value:'no'},{uid:'guest-1',isOwner:false},1040),error=>error&&error.code==='DECISION_CONFIRMED');
assert.throws(()=>applyDecisionMutation('publishDecisionCandidates',confirmed,{roundId,revision:confirmed.revision,candidates:rawCandidates},{uid:'owner-1',isOwner:true},1040),error=>error&&error.code==='DECISION_CONFIRMED');
const reopened=applyDecisionMutation('reopenDecision',confirmed,{roundId,revision:confirmed.revision},{uid:'owner-1',isOwner:true},1050);
assert.notStrictEqual(reopened.roundId,roundId,'reopening must rotate the decision round ID');
assert.strictEqual(reopened.votes.length,0,'reopening must clear prior-round votes');
assert.throws(()=>applyDecisionMutation('setDecisionVote',reopened,{roundId,revision:reopened.revision,candidateId,value:'want'},{uid:'guest-1',isOwner:false},1060),error=>error&&error.code==='REVISION_CONFLICT','a delayed prior-round vote must be rejected');
/* Shared ledger writes are merge operations, not last-write-wins snapshots. Two
   browsers starting from the same revision must both keep their new expense. */
const mergeLedgers=roomAction._test.mergeLedgers;
assert.strictEqual(typeof mergeLedgers,'function','room gateway must expose the ledger merge seam');
const ledgerBase={name:'NYC Weekend',nameUpdatedAt:100,members:[
  {id:'member-owner',name:'Owner',createdAt:100,updatedAt:100,updatedBy:'owner-uid'},
  {id:'member-guest',name:'Guest',createdAt:100,updatedAt:100,updatedBy:'guest-uid'}
],expenses:[],memberTombstones:{},expenseTombstones:{},nextMemberId:1,nextExpenseId:1,revision:100,updatedAt:100,updatedBy:'owner-uid'};
const ownerWrite={...ledgerBase,expenses:[{id:'expense-owner',desc:'Dinner',amountCents:2400,payerId:'member-owner',splitIds:['member-owner','member-guest'],createdAt:200,updatedAt:200,updatedBy:'owner-uid'}],revision:200,updatedAt:200};
const guestStaleWrite={...ledgerBase,expenses:[{id:'expense-guest',desc:'Taxi',amountCents:1800,payerId:'member-guest',splitIds:['member-guest'],createdAt:210,updatedAt:210,updatedBy:'guest-uid'}],revision:210,updatedAt:210};
const concurrentLedger=mergeLedgers(guestStaleWrite,ownerWrite);
assert.deepStrictEqual(concurrentLedger.expenses.map(expense=>expense.id),['expense-owner','expense-guest'],'two concurrent expense additions must both survive');
assert.deepStrictEqual(concurrentLedger.expenses.find(expense=>expense.id==='expense-guest').splitIds,['member-guest'],'an expense must keep its explicitly selected split members');
const deletedLedger=mergeLedgers({...ledgerBase,expenseTombstones:{'expense-owner':{deletedAt:300,deletedBy:'guest-uid'}},updatedAt:300},concurrentLedger);
assert(!deletedLedger.expenses.some(expense=>expense.id==='expense-owner'),'a newer tombstone must prevent a stale client from restoring a deleted expense');
assert(deletedLedger.expenses.some(expense=>expense.id==='expense-guest'),'deleting one expense must preserve concurrent expenses');
const reconcileLedgerMemberships=roomAction._test.reconcileLedgerMemberships,enforceTrustedLedgerMemberUids=roomAction._test.enforceTrustedLedgerMemberUids,validateLedgerReferences=roomAction._test.validateLedgerReferences;
assert.strictEqual(typeof reconcileLedgerMemberships,'function','ledger rooms must expose their trusted membership reconciliation seam');
const activeMemberships=[
  {uid:'owner-uid',display_name:'Owner',role:'owner'},
  {uid:'guest-uid',display_name:'Guest',role:'member'}
];
const membershipLedger=reconcileLedgerMemberships({...ledgerBase,members:[],expenses:[]},activeMemberships,400,'owner-uid');
assert.deepStrictEqual(new Set(membershipLedger.members.map(member=>member.uid)),new Set(['owner-uid','guest-uid']),'create/join membership rows must automatically become ledger members');
const ownerLedgerMember=membershipLedger.members.find(member=>member.uid==='owner-uid');
const forgedLedger=mergeLedgers({...membershipLedger,members:membershipLedger.members.map(member=>member.uid==='owner-uid'?{...member,name:'Forged Owner',uid:'attacker-uid',updatedAt:500}:member),memberTombstones:{[ownerLedgerMember.id]:{deletedAt:501,deletedBy:'attacker-uid'}}},membershipLedger);
const protectedLedger=enforceTrustedLedgerMemberUids(forgedLedger,membershipLedger,activeMemberships);
assert.equal(protectedLedger.members.find(member=>member.uid==='owner-uid').name,'Owner','whole-ledger snapshots must not rename a room-backed identity');
assert(!Object.hasOwn(protectedLedger.memberTombstones,ownerLedgerMember.id),'whole-ledger snapshots must not tombstone a room-backed identity');
assert(!protectedLedger.members.some(member=>member.uid==='attacker-uid'),'clients must not forge another authentication uid');
assert.throws(()=>validateLedgerReferences({...membershipLedger,expenses:[{id:'bad',desc:'Bad',amountCents:100,payerId:'missing',splitIds:[ownerLedgerMember.id]}]}),/removed member/i,'merged ledgers must reject dangling payer/split references');
const actionSource=fs.readFileSync(path.join(root,'api','rooms','action.js'),'utf8');
assert(/action === 'syncLedger'[\s\S]{0,240}row\.tool_type !== 'ledger'/.test(actionSource),'syncLedger must reject non-ledger rooms before accepting a payload');
assert(/requireMembership\(payload, user, false, MUTATION_ACTIONS\.has\(action\)\)/.test(actionSource),'every room mutation must require the current membership epoch');
assert(/DECISION_ACTIONS\.has\(action\).*executeDecisionMutation/.test(actionSource),'the public decision actions must use the guarded retrying state machine');
assert(/applyMeetupPointMutation\(meetup, user\.uid, member\.display_name, payload\.membershipEpoch/.test(actionSource),'the public midpoint action must use monotonic point versions');
assert(/mutationAt=Math\.max\(Date\.now\(\),app\.meetupMutationAt\+1,serverVersion\+1\)/.test(html)&&/membershipEpoch:viewer\.membershipEpoch,mutationAt,points/.test(html),'a point-sync retry must reuse one monotonic mutation timestamp');
assert(/currentPointVersion/.test(actionSource)&&/applied:\s*false/.test(actionSource),'point actions must acknowledge stale mutations with their current version');
assert(/STALE_POINT_MUTATION/.test(html)&&/applied===false/.test(html),'the client must surface stale point mutations instead of silently treating them as success');
assert(/incomingRevision<currentRevision/.test(html)&&/absorbMeetupMutation/.test(html),'mutation responses must not roll the UI back when applied responses arrive out of order');
assert(/id="expense-splits"/.test(html)&&/data-split-member/.test(html),'ledger UI must let users choose who shares each expense');
assert(/MidlaneNYCRoom\.list\(\)/.test(html),'Trips must load every active room from listMyRooms');
assert(/data-room-doc/.test(html),'Trips room actions must be keyed by docId so multiple ledgers remain distinct');
new vm.Script(adapter); new vm.Script(roomAdapter); new vm.Script(routeAdapter); new vm.Script(read('nyc-core.js')); const inline=html.match(/<script>\s*addEventListener\('DOMContentLoaded',[\s\S]*?<\/script>/);assert(inline,'inline app script missing');new vm.Script(inline[0].replace(/^<script>\s*/,'').replace(/<\/script>$/,''));
assert.strictEqual(typeof core.parseUsdCents,'function','USD parser public seam is missing');
for(const [raw,cents] of [['0.01',1],['1',100],['1.2',120],['1.23',123],['0001.20',120],['10000000000.00',1000000000000]]) assert.strictEqual(core.parseUsdCents(raw),cents,`USD parser should accept ${raw}`);
for(const raw of ['', ' ', '.', '.5', '1.', '1e3', '1E3', '1.234', '-1', '+1', 'NaN', 'Infinity', '1,000', '$1', '0', '0.00', '10000000000.01', '9'.repeat(10000)]) assert.strictEqual(core.parseUsdCents(raw),null,`USD parser should reject ${raw}`);
const shares=core.splitCents(1001,['A','B','C']);assert.deepStrictEqual(shares.map(x=>x.cents),[334,334,333]);assert.strictEqual(shares.reduce((s,x)=>s+x.cents,0),1001);
const lines=core.settlement(['A','B','C'],[{payer:'A',cents:1001,splitMembers:['A','B','C']}]);assert.strictEqual(lines.reduce((s,x)=>s+x.cents,0),667);assert.deepStrictEqual(lines.map(x=>x.cents),[334,333]);
const duplicateNames=core.settlement(['member-alex-1','member-alex-2'],[{payer:'member-alex-1',cents:1000,splitMembers:['member-alex-1','member-alex-2']}]);assert.deepStrictEqual(duplicateNames,[{from:'member-alex-2',to:'member-alex-1',cents:500}],'settlement must use stable member IDs so two people with the same display name stay distinct');
assert(/const memberIds=t\.members\.map\(member=>String\(member\.id\)\)/.test(html)&&/memberById\[item\.from\]/.test(html),'ledger rendering must calculate by member ID and map to display names only at the edge');
assert.strictEqual(core.targetRotation(0,2,0,5)%360,270);assert.strictEqual(core.targetRotation(1,2,0,5)%360,90);assert.strictEqual(core.targetRotation(2,3,725,5)%360,60);
assert.deepStrictEqual(core.routeStats([{minutes:12},null,{minutes:'18'},undefined]),{average:15,worst:18,spread:6,score:21.24});
assert(Number.isFinite(core.scoreCandidate({taxi:[null,{minutes:20}],subway:[{minutes:16}]},'balanced').score),'route ranking tolerates unavailable provider results');
assert.deepStrictEqual(core.taxiEstimate(2,15),{low:Math.round((5.25+2*3.5+15*.32)*.9),high:Math.max(12,Math.round((5.25+2*3.5+15*.32)*1.35+4))});

/* Exercise the shared-room boundary without making a network call. */
(async()=>{const requests=[];const storage={getItem:()=>null,setItem:()=>{}};const context={window:{localStorage:storage,MIDLANE_SUPABASE_URL:'https://supabase.test',MIDLANE_SUPABASE_PUBLISHABLE_KEY:'public-key'},crypto:{getRandomValues:array=>{array.fill(7);return array}},Uint32Array,Promise,setTimeout,clearTimeout,fetch:async(url,init)=>{requests.push({url,init});if(url.includes('/auth/v1/signup'))return {ok:true,json:async()=>({access_token:'anon-token',refresh_token:'refresh',user:{id:'web-test-user'}})};return {ok:true,json:async()=>({ok:true,data:{docId:'room-code-ABC234',room:{code:'ABC234',toolType:'midpoint',name:'Alice meetup',members:[]},viewer:{uid:'web-test-user',isOwner:true,membershipEpoch:'epoch-1'}}})}}};vm.createContext(context);vm.runInContext(roomAdapter,context);const room=context.window.MidlaneNYCRoom;const created=await room.create('midpoint','Alice');assert.strictEqual(created.room.toolType,'midpoint');assert.strictEqual(JSON.parse(requests[1].init.body).action,'create');assert.strictEqual(JSON.parse(requests[1].init.body).room.members[0].name,'Alice');await room.join(' ab234c ','Bob','auto');assert.strictEqual(JSON.parse(requests[2].init.body).action,'join');assert.strictEqual(JSON.parse(requests[2].init.body).code,'AB234C');assert.strictEqual(JSON.parse(requests[2].init.body).name,'Bob');assert.strictEqual(JSON.parse(requests[2].init.body).type,'auto');await room.leave('room-1','epoch-1');assert.deepStrictEqual(JSON.parse(requests[3].init.body),{action:'leave',docId:'room-1',membershipEpoch:'epoch-1'});await room.disband('room-1','epoch-1');assert.deepStrictEqual(JSON.parse(requests[4].init.body),{action:'disband',docId:'room-1',membershipEpoch:'epoch-1'});})().catch(error=>{console.error(error);process.exitCode=1;});
(async()=>{let actionCalls=0,refreshCalls=0;const stored={"midlane_nyc_supabase_session":JSON.stringify({access_token:'expired',refresh_token:'refresh',user:{id:'old-user'}})};const storage={getItem:key=>stored[key]||null,setItem:(key,value)=>{stored[key]=value},removeItem:key=>{delete stored[key]}};const context={window:{localStorage:storage,MIDLANE_SUPABASE_URL:'https://supabase.test',MIDLANE_SUPABASE_PUBLISHABLE_KEY:'public-key'},crypto:{getRandomValues:a=>a},Uint32Array,Promise,setTimeout,clearTimeout,fetch:async(url,init)=>{if(url.includes('/auth/v1/token')){refreshCalls++;return {ok:true,json:async()=>({access_token:'fresh',refresh_token:'fresh-refresh',user:{id:'fresh-user'}})}}if(url==='/api/rooms/action'&&actionCalls++===0)return {status:401,json:async()=>({ok:false,code:'AUTH_EXPIRED'})};return {status:200,json:async()=>({ok:true,data:{ok:true}})}}};vm.createContext(context);vm.runInContext(roomAdapter,context);await context.window.MidlaneNYCRoom.call('listMyRooms',{});assert.strictEqual(actionCalls,2,'expired room session should retry exactly once');assert.strictEqual(refreshCalls,1,'expired room session should refresh once');})().catch(error=>{console.error(error);process.exitCode=1;});
(async()=>{let request;const context={window:{},fetch:async(url,init)=>{request={url,init};return {ok:true,json:async()=>({provider:'test',candidates:[]})}}};vm.createContext(context);vm.runInContext(routeAdapter,context);const result=await context.window.MidlaneNYCRoutes.compare([{lat:40.7,lng:-74}], [{id:'center',lat:40.7,lng:-74}]);assert.deepStrictEqual(result,{provider:'test',candidates:[]});assert.strictEqual(request.url,'/api/routes/compare');assert.strictEqual(JSON.parse(request.init.body).origins[0].lat,40.7);})().catch(error=>{console.error(error);process.exitCode=1;});
const vercelBuild=spawnSync(process.execPath,['scripts/build-vercel.cjs'],{cwd:root,encoding:'utf8'});assert.strictEqual(vercelBuild.status,0,vercelBuild.stderr||vercelBuild.stdout);for(const asset of ['index.html','nyc-core.js','nyc-map-adapter.js','nyc-room-adapter.js','nyc-route-adapter.js']){assert(fs.existsSync(path.join(root,'dist',asset)),`Vercel output missing ${asset}`);assert.strictEqual(fs.readFileSync(path.join(root,'dist',asset),'utf8'),read(asset),`Vercel output differs for ${asset}`);}
require(path.join(root,'scripts','build-site.cjs'));
const worker=read('dist/server/index.js');const hosting=JSON.parse(read('dist/.openai/hosting.json'));
const packageScript=read('scripts/package-site.cjs');assert(!packageScript.includes('--untracked-files=no'),'release packaging must reject untracked source files');
assert.strictEqual(hosting.project_id,'appgprj_6a7dd63c9ef081919ec8309c5a8da971');
for(const needle of ['"/index.html"','nyc-core.js','nyc-map-adapter.js','ROUTE_REQUEST_TOO_LARGE','ROUTE_LIMIT_EXCEEDED','ROUTE_OUTSIDE_NYC_METRO','Method not allowed','geolocation=(self)','content-security-policy','export default'])assert(worker.includes(needle),'missing worker output: '+needle);
for(const asset of SITE_ASSETS){const source=read(asset.source);assert(worker.includes(JSON.stringify(asset.route)),`missing asset route: ${asset.route}`);assert(worker.includes(JSON.stringify(source)),`missing asset body: ${asset.source}`);assert(worker.includes(JSON.stringify(asset.type)),`missing asset content type: ${asset.route}`);assert(worker.includes(JSON.stringify(asset.cache)),`missing asset cache policy: ${asset.route}`);}
const testWorker=worker.replace('const FILES =','const FILES = globalThis.__midlaneFiles =').replace('export default','globalThis.__midlaneWorker =');new vm.Script(testWorker);
// Every public resource is exercised from the same manifest used by the build.
(async()=>{const context={Response,Request,URL};vm.createContext(context);vm.runInContext(testWorker,context);assert.deepStrictEqual(Object.keys(context.__midlaneFiles).sort(),SITE_ASSETS.map(asset=>asset.route).sort());for(const asset of SITE_ASSETS){const response=await context.__midlaneWorker.fetch(new Request(`https://midlane.test${asset.route}`));assert.strictEqual(response.status,200,`asset route failed: ${asset.route}`);assert.strictEqual(response.headers.get('content-type'),asset.type,`asset type failed: ${asset.route}`);assert.strictEqual(response.headers.get('cache-control'),asset.cache,`asset cache failed: ${asset.route}`);assert.strictEqual(await response.text(),read(asset.source),`asset body failed: ${asset.route}`);}})().catch(error=>{console.error(error);process.exitCode=1;});
(async()=>{const workerContext={Response,Request,URL};vm.createContext(workerContext);vm.runInContext(worker.replace('export default','globalThis.__midlaneWorker ='),workerContext);const fetchWorker=(pathname,init)=>workerContext.__midlaneWorker.fetch(new Request(`https://midlane.test${pathname}`,init));const home=await fetchWorker('/');assert.strictEqual(home.status,200);assert((await home.text()).includes('Midlane NYC'));assert(home.headers.get('content-security-policy').includes('geosearch.planninglabs.nyc'));const indexResponse=await fetchWorker('/index.html');assert.strictEqual(indexResponse.headers.get('content-type'),'text/html; charset=utf-8');const coreResponse=await fetchWorker('/nyc-core.js');assert.strictEqual(coreResponse.status,200);assert.strictEqual(coreResponse.headers.get('content-type'),'text/javascript; charset=utf-8');assert((await coreResponse.text()).includes('MidlaneNYCCore'));const adapterResponse=await fetchWorker('/nyc-map-adapter.js');assert.strictEqual(adapterResponse.status,200);assert((await adapterResponse.text()).includes('MidlaneNYCMap'));const routeAdapterResponse=await fetchWorker('/nyc-route-adapter.js');assert.strictEqual(routeAdapterResponse.status,200);assert((await routeAdapterResponse.text()).includes('MidlaneNYCRoutes'));const roomAdapterResponse=await fetchWorker('/nyc-room-adapter.js');assert.strictEqual(roomAdapterResponse.status,200);assert((await roomAdapterResponse.text()).includes('MidlaneNYCRoom'));const unavailableRoutes=await fetchWorker('/api/routes/compare',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.strictEqual(unavailableRoutes.status,503);assert.strictEqual((await unavailableRoutes.json()).code,'ROUTES_NOT_CONFIGURED');const head=await fetchWorker('/',{method:'HEAD'});assert.strictEqual(head.status,200);assert.strictEqual(await head.text(),'');assert.strictEqual((await fetchWorker('/missing')).status,404);assert.strictEqual((await fetchWorker('/',{method:'POST'})).status,405);const responses={autocomplete:{features:[{geometry:{coordinates:[-74.01,40.71]},properties:{label:'120 Broadway, Manhattan',borough:'Manhattan'}}]},search:{features:[{geometry:{coordinates:[-73.99,40.75]},properties:{label:'Times Square, Manhattan',borough:'Manhattan'}}]}};const context={window:{},navigator:{},AbortController,fetch:async url=>({ok:true,json:async()=>url.includes('/autocomplete')?responses.autocomplete:responses.search})};vm.createContext(context);vm.runInContext(adapter,context);const map=context.window.MidlaneNYCMap;const suggestions=await map.autocomplete('120 Bro');assert.strictEqual(suggestions[0].label,'120 Broadway, Manhattan');const point=await map.geocode('Times Square');assert.strictEqual(point.lat,40.75);assert.strictEqual(await map.reverse(40.75,-73.99),'NYC point near 40.75000, -73.99000');const midpoint=map.midpoint([{lat:40,lng:-74},{lat:42,lng:-72}]);assert.deepStrictEqual(JSON.parse(JSON.stringify(midpoint)),{lat:41,lng:-73});console.log('Midlane NYC checks passed.');})().catch(error=>{console.error(error);process.exitCode=1;});
/* Route guard tests run with a configured fake key; no upstream call is reached. */
(async()=>{const context={Response,Request,URL,TextEncoder};vm.createContext(context);vm.runInContext(worker.replace('export default','globalThis.__midlaneWorker ='),context);const call=(body)=>context.__midlaneWorker.fetch(new Request('https://midlane.test/api/routes/compare',{method:'POST',headers:{'content-type':'application/json'},body}),{GOOGLE_MAPS_API_KEY:'test'});const tooLarge=await call('x'.repeat(33000));assert.strictEqual(tooLarge.status,413);const outside=await call(JSON.stringify({origins:[{lat:39,lng:-74},{lat:40.7,lng:-74}],candidates:[{id:'x',lat:40.7,lng:-74}]}));assert.strictEqual(outside.status,400);assert.strictEqual((await outside.json()).code,'ROUTE_OUTSIDE_NYC_METRO');const tooMany=await call(JSON.stringify({origins:Array.from({length:9},()=>({lat:40.7,lng:-74})),candidates:[{id:'x',lat:40.7,lng:-74}]}));assert.strictEqual(tooMany.status,400);assert.strictEqual((await tooMany.json()).code,'ROUTE_LIMIT_EXCEEDED');})().catch(error=>{console.error(error);process.exitCode=1;});
/* Vercel's Node function keeps the same safety contract as the Worker route. */
(async()=>{const invoke=(req)=>new Promise((resolve,reject)=>{const headers={};const res={statusCode:200,setHeader:(key,value)=>{headers[key]=value},end:body=>resolve({status:res.statusCode,headers,body:JSON.parse(body)})};Promise.resolve(vercelRoute(req,res)).catch(reject)});const previous=process.env.GOOGLE_MAPS_API_KEY;delete process.env.GOOGLE_MAPS_API_KEY;const missing=await invoke({method:'POST',headers:{},body:{}});assert.strictEqual(missing.status,503);assert.strictEqual(missing.body.code,'ROUTES_NOT_CONFIGURED');process.env.GOOGLE_MAPS_API_KEY='test';const outside=await invoke({method:'POST',headers:{},body:{origins:[{lat:39,lng:-74},{lat:40.7,lng:-74}],candidates:[{id:'x',lat:40.7,lng:-74}]}});assert.strictEqual(outside.status,400);assert.strictEqual(outside.body.code,'ROUTE_OUTSIDE_NYC_METRO');const tooMany=await invoke({method:'POST',headers:{},body:{origins:Array.from({length:9},()=>({lat:40.7,lng:-74})),candidates:[{id:'x',lat:40.7,lng:-74}]}});assert.strictEqual(tooMany.status,400);assert.strictEqual(tooMany.body.code,'ROUTE_LIMIT_EXCEEDED');const tooLarge=await invoke({method:'POST',headers:{'content-length':String(33*1024)},body:{}});assert.strictEqual(tooLarge.status,413);assert.strictEqual(tooLarge.body.code,'ROUTE_REQUEST_TOO_LARGE');if(previous===undefined)delete process.env.GOOGLE_MAPS_API_KEY;else process.env.GOOGLE_MAPS_API_KEY=previous;})().catch(error=>{console.error(error);process.exitCode=1;});
/* The places proxy owns the geocoding request and rejects out-of-range input. */
(async()=>{const invoke=(req)=>new Promise((resolve,reject)=>{const headers={};const res={statusCode:200,setHeader:(key,value)=>{headers[key]=value},end:body=>resolve({status:res.statusCode,headers,body:JSON.parse(body)})};Promise.resolve(nearbyRoute(req,res)).catch(reject)});const invalid=await invoke({method:'POST',headers:{},body:{lat:39,lng:-74}});assert.strictEqual(invalid.status,400);assert.strictEqual(invalid.body.code,'INVALID_LOCATION');const previousFetch=global.fetch;let upstreamUrl='',upstreamHeaders={};global.fetch=async(url,init)=>{upstreamUrl=String(url);upstreamHeaders=init.headers;return {ok:true,text:async()=>JSON.stringify([{place_id:1,lat:'40.71',lon:'-74',type:'cafe',display_name:'Test Cafe, Manhattan',namedetails:{name:'Test Cafe'}}])};};try{const valid=await invoke({method:'POST',headers:{},body:{lat:40.71,lng:-74,radius:1400}});assert.strictEqual(valid.status,200);assert.strictEqual(valid.body.elements[0].tags.name,'Test Cafe');assert(upstreamUrl.includes('nominatim.openstreetmap.org/search')&&upstreamUrl.includes('bounded=1'));assert(/Midlane-NYC/.test(upstreamHeaders['user-agent']));}finally{global.fetch=previousFetch;}})().catch(error=>{console.error(error);process.exitCode=1;});
require('./test-publish-contract.cjs');

(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.MidlaneNYCCore=api;
})(this,function(){
  'use strict';
  var MAX_USD_CENTS=1000000000000;
  function parseUsdCents(raw){
    if(typeof raw!=='string') return null;
    var value=raw.trim();
    /* Bound work before the regex or integer conversion sees hostile input. */
    if(!value||value.length>64||!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(value)) return null;
    var parts=value.split('.'),whole=parts[0].replace(/^0+/,'')||'0',fraction=(parts[1]||'').padEnd(2,'0');
    if(whole==='0'&&fraction==='00') return null;
    if(whole.length>11) return null;
    var centsBig=BigInt(whole)*100n+BigInt(fraction),cents=Number(centsBig);
    return Number.isSafeInteger(cents)&&cents>=1&&cents<=MAX_USD_CENTS?cents:null;
  }
  function splitCents(cents,members){
    var base=Math.floor(cents/members.length), remainder=cents%members.length;
    return members.map(function(member,index){ return {member:member,cents:base+(index<remainder?1:0)}; });
  }
  function settlement(members,expenses){
    var balance={};
    members.forEach(function(member){ balance[member]=0; });
    expenses.forEach(function(expense){
      var splitMembers=(expense.splitMembers||[]).filter(function(member){ return member in balance; });
      if(!(expense.payer in balance)||!splitMembers.length) return;
      balance[expense.payer]+=expense.cents;
      splitCents(expense.cents,splitMembers).forEach(function(share){ balance[share.member]-=share.cents; });
    });
    var debt=members.filter(function(member){ return balance[member]<0; }).map(function(member){ return {name:member,cents:-balance[member]}; });
    var credit=members.filter(function(member){ return balance[member]>0; }).map(function(member){ return {name:member,cents:balance[member]}; });
    var out=[];
    while(debt.length&&credit.length){
      var debtor=debt[0], creditor=credit[0], cents=Math.min(debtor.cents,creditor.cents);
      out.push({from:debtor.name,to:creditor.name,cents:cents});
      debtor.cents-=cents; creditor.cents-=cents;
      if(!debtor.cents) debt.shift();
      if(!creditor.cents) credit.shift();
    }
    return out;
  }
  function targetRotation(winnerIndex,count,currentRotation,fullTurns){
    if(!Number.isInteger(winnerIndex)||!Number.isInteger(count)||count<1||winnerIndex<0||winnerIndex>=count) throw new Error('Invalid wheel winner.');
    var current=Number(currentRotation)||0, turns=Number.isInteger(fullTurns)?fullTurns:5;
    var segment=360/count;
    var target=((-(winnerIndex+.5)*segment)%360+360)%360;
    var currentMod=((current%360)+360)%360;
    return current+(turns*360)+((target-currentMod+360)%360);
  }
  function mean(values){return values.length?values.reduce(function(sum,value){return sum+value;},0)/values.length:0;}
  function routeStats(minutes){
    /* A provider can legitimately return no route for one origin (for example
       a subway-only destination outside the transit network). Treat that as a
       missing observation instead of throwing while ranking every candidate. */
    var clean=(minutes||[]).map(function(value){
      if(value==null)return NaN;
      if(typeof value==='object')value=value.minutes;
      return Number(value);
    }).filter(Number.isFinite);
    if(!clean.length)return {average:0,worst:0,spread:0,score:Infinity};
    var average=mean(clean),worst=Math.max.apply(Math,clean),spread=worst-Math.min.apply(Math,clean);
    return {average:average,worst:worst,spread:spread,score:Number((average+worst*.22+spread*.38).toFixed(2))};
  }
  function scoreCandidate(candidate,preference){
    var taxi=routeStats((candidate.taxi||[]).map(function(route){return route&&route.minutes;}));
    var subway=routeStats((candidate.subway||[]).map(function(route){return route&&route.minutes;}));
    var taxiReady=isFinite(taxi.score),subwayReady=isFinite(subway.score),score=Infinity;
    if(preference==='taxi')score=taxi.score;
    else if(preference==='subway')score=subway.score;
    else if(taxiReady&&subwayReady)score=taxi.score*.45+subway.score*.55;
    else score=taxiReady?taxi.score:subway.score;
    return {score:score,taxi:taxi,subway:subway};
  }
  function rankCandidates(candidates,preference){
    return (candidates||[]).map(function(candidate){return Object.assign({},candidate,{fairness:scoreCandidate(candidate,preference||'balanced')});})
      .sort(function(a,b){return a.fairness.score-b.fairness.score;});
  }
  /* This is an explicitly labelled planning estimate, not an Uber/Lyft quote.
     The range absorbs traffic, waiting, tolls, tips and provider pricing. */
  function taxiEstimate(distanceMiles,durationMinutes){
    var distance=Math.max(0,Number(distanceMiles)||0),minutes=Math.max(0,Number(durationMinutes)||0);
    var metered=5.25+distance*3.5+minutes*.32;
    return {low:Math.max(8,Math.round(metered*.9)),high:Math.max(12,Math.round(metered*1.35+4))};
  }
  return {parseUsdCents:parseUsdCents,splitCents:splitCents,settlement:settlement,targetRotation:targetRotation,routeStats:routeStats,scoreCandidate:scoreCandidate,rankCandidates:rankCandidates,taxiEstimate:taxiEstimate};
});

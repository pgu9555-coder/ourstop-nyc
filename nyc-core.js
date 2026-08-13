(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.MidlaneNYCCore=api;
})(this,function(){
  'use strict';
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
  return {splitCents:splitCents,settlement:settlement,targetRotation:targetRotation};
});

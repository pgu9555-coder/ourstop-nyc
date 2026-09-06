/* Shared-room boundary backed by the same guarded CloudBase roomGateway used by Pintu. */
(function(global){'use strict';
  var ENV='pintu-d4g77ecn24b674fa0',app=null,auth=null,ready=null;
  var state={connected:false,uid:'',error:''};
  function timeout(promise,ms){return new Promise(function(resolve,reject){var done=false,t=setTimeout(function(){if(!done){done=true;reject(Error('Room service timed out.'));}},ms);Promise.resolve(promise).then(function(v){if(!done){done=true;clearTimeout(t);resolve(v);}}).catch(function(e){if(!done){done=true;clearTimeout(t);reject(e);}});});}
  function ensure(){
    if(ready)return ready;
    ready=Promise.resolve().then(function(){var sdk=global.cloudbase||global.tcb;if(!sdk)throw Error('Room service did not load.');app=sdk.init({env:ENV});auth=app.auth({persistence:'local'});return auth.getLoginState();}).then(function(login){return login||auth.signInAnonymously();}).then(function(){state.connected=true;state.uid=(auth.currentUser&&auth.currentUser.uid)||'';return state;}).catch(function(error){var normalized=error instanceof Error?error:Error(error&&error.message||String(error||'Room service login failed.'));state.error=normalized.message;throw normalized;});
    return ready;
  }
  function call(action,payload){return ensure().then(function(){return timeout(app.callFunction({name:'roomGateway',data:Object.assign({action:action},payload||{})}),15000);}).then(function(response){var result=response&&response.result;if(typeof result==='string')try{result=JSON.parse(result);}catch(_){}if(!result||result.ok!==true){var error=Error(result&&result.message||'Room service is unavailable.');error.code=result&&result.code;throw error;}return result.data;});}
  function requestId(){var a=new Uint32Array(3);try{crypto.getRandomValues(a);return 'nyc_'+Date.now().toString(36)+'_'+Array.from(a).map(function(v){return v.toString(36);}).join('');}catch(_){return 'nyc_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2);}}
  function create(type,name){return call('create',{clientRequestId:requestId(),room:{toolType:type,name:name+'\'s '+(type==='ledger'?'ledger':'meetup'),members:[{name:name}]}});}
  function join(code,name,type){return call('join',{code:String(code||'').trim().toUpperCase(),name:name,type:type||'auto'});}
  global.MidlaneNYCRoom={state:state,ensure:ensure,call:call,create:create,join:join,get:function(docId){return call('getRoom',{docId:docId});},list:function(){return call('listMyRooms',{limit:50});},leave:function(docId){return call('leave',{docId:docId});},disband:function(docId){return call('disband',{docId:docId});},publishDecisionCandidates:function(data){return call('publishDecisionCandidates',data);},setDecisionVote:function(data){return call('setDecisionVote',data);},confirmDecisionCandidate:function(data){return call('confirmDecisionCandidate',data);},reopenDecision:function(data){return call('reopenDecision',data);}};
})(window);

/* Travel-time boundary. The UI never calls a map vendor directly. */
(function(global){'use strict';
  async function compare(origins,candidates){
    var response=await fetch('/api/routes/compare',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({origins:origins,candidates:candidates})});
    var data=await response.json().catch(function(){return {};});
    if(!response.ok)throw Error(data.message||'Live taxi and subway routes are unavailable.');
    return data;
  }
  global.MidlaneNYCRoutes={compare:compare};
})(window);

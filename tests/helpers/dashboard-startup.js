'use strict';

async function installDashboardStartupBarrier(page){
 await page.addInitScript(()=>{
  const original=window.fetch;
  const state=window.__fixtureDashboardStartup={pending:0,completed:0};
  const paths=new Set(['/api/leads','/api/buyers','/api/buyboxes','/api/buyboxes/recommendations']);
  window.fetch=function(input,options){
   let tracked=false;
   try{const url=new URL(typeof input==='string'?input:input.url,location.href);tracked=url.origin===location.origin&&paths.has(url.pathname);}catch(_){}
   if(!tracked)return original.apply(this,arguments);
   state.pending++;let finished=false;
   // Let the caller's JSON/Promise.all hydration callbacks run before settling.
   const finish=()=>{if(finished)return;finished=true;setTimeout(()=>{state.pending--;state.completed++;},0);};
   return original.apply(this,arguments).then(response=>{
    if(!response.ok){finish();return response;}
    const json=response.json.bind(response);
    response.json=()=>json().then(value=>{finish();return value;},error=>{finish();throw error;});
    return response;
   },error=>{finish();throw error;});
  };
 });
}

async function waitForDashboardStartup(page){
 await page.waitForFunction(()=>{
  const state=window.__fixtureDashboardStartup;
  return state&&state.completed>0&&state.pending===0&&window.APP&&APP.currentUser&&!APP._leadsLoading;
 });
}

module.exports={installDashboardStartupBarrier,waitForDashboardStartup};

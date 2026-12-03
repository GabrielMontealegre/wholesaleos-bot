'use strict';
const visibility=require('./buyer-record-visibility');
const MAX_HISTORY=200;
function fail(code,status=409){throw Object.assign(new Error('buyer_test_'+code),{code:'buyer_test_'+code,status});}
function own(row,key){const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function data(row,code='store_invalid',status=503){
 if(!row||typeof row!=='object'||Array.isArray(row)||Object.getOwnPropertyNames(row).some(key=>!Object.hasOwn(Object.getOwnPropertyDescriptor(row,key),'value')))fail(code,status);
 return row;
}
function otherMarkers(row){const descriptors=Object.getOwnPropertyDescriptors(row);descriptors.test={value:false,enumerable:true};return visibility.isTestRecord(Object.create(null,descriptors));}
function text(value,max){return typeof value==='string'&&value.length<=max&&!/[\u0000-\u001f]/.test(value)?value:'';}
function clock(now){
 if(typeof now!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(now)||!Number.isFinite(Date.parse(now)))fail('clock_invalid');
 const canonical=new Date(now).toISOString();if(now!==canonical&&now!==canonical.replace('.000Z','Z'))fail('clock_invalid');return canonical;
}
function review(row,now){
 const marked=own(row,'test')===true,audit=own(row,'test_record_review');
 if(own(row,'test')!==undefined&&typeof own(row,'test')!=='boolean')fail('flag_invalid');
 if(audit===undefined)return {marked,revision:0,history:[]};
 data(audit,'audit_invalid',409);
 if(Object.getOwnPropertyNames(audit).length!==3||Object.getOwnPropertyNames(audit).some(k=>!['version','revision','history'].includes(k))||
    audit.version!==1||!Array.isArray(audit.history)||audit.history.length<1||audit.history.length>MAX_HISTORY||audit.revision!==audit.history.length)fail('audit_invalid');
 let previous=null;
 for(let index=0;index<audit.history.length;index++){
  const entry=own(audit.history,String(index));data(entry,'audit_invalid',409);
  if(Object.getOwnPropertyNames(entry).length!==3||Object.getOwnPropertyNames(entry).some(k=>!['marked','by','at'].includes(k))||typeof entry.marked!=='boolean'||
     !text(entry.by,120).trim()||clock(entry.at)!==entry.at||entry.at>now||previous&&(entry.at<previous.at||entry.marked===previous.marked))fail('audit_invalid');
  previous=entry;
 }
 if(previous.marked!==marked)fail('audit_invalid');
 return {marked,revision:audit.revision,history:audit.history};
}
function rows(store){
 data(store);const buyers=own(store,'buyers');
 if(!Array.isArray(buyers)||Object.getOwnPropertyNames(buyers).some(key=>!Object.hasOwn(Object.getOwnPropertyDescriptor(buyers,key),'value')))fail('store_invalid',503);
 for(const row of buyers)data(row);return buyers;
}
function selected(store,id){
 if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))fail('request_invalid',400);
 const found=rows(store).filter(row=>own(row,'id')===id);
 if(!found.length)fail('not_found',404);if(found.length!==1)fail('identity_conflict');
 return found[0];
}
function view(row,now){
 let state,available=true;try{state=review(row,now);}catch(_){available=false;state={marked:own(row,'test')===true,revision:null,history:[]};}
 const other=otherMarkers(row);
 return {id:own(row,'id'),name:text(own(row,'name'),200)||'Buyer',marked:state.marked,revision:state.revision,
  can_mark:available&&!state.marked&&state.history.length<MAX_HISTORY,can_unmark:available&&state.marked&&!other&&state.history.length<MAX_HISTORY,other_test_markers:other,audit_available:available,
  history:state.history.map(entry=>({...entry}))};
}
function read(store,{now,id,offset=0}){
 now=clock(now);
 if(id!==undefined)return {record:view(selected(store,id),now)};
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)fail('request_invalid',400);
 const retained=rows(store).filter(visibility.isTestRecord);
 return {items:retained.slice(offset,offset+50).map(row=>view(row,now)),total:retained.length,offset,has_more:offset+50<retained.length};
}
function change(store,id,input,{now,operatorId}){
 now=clock(now);if(!text(operatorId,120).trim()||!Array.isArray(own(store,'users'))||!store.users.some(user=>own(user,'id')===operatorId&&own(user,'role')==='admin'))fail('actor_invalid',403);
 data(input,'request_invalid',400);
 if(Object.getOwnPropertyNames(input).length!==2||
    Object.getOwnPropertyNames(input).some(k=>!['test','expected_revision'].includes(k))||typeof own(input,'test')!=='boolean'||
    !Number.isSafeInteger(own(input,'expected_revision'))||input.expected_revision<0)fail('request_invalid',400);
 const row=selected(store,id),state=review(row,now);
 if(state.revision!==input.expected_revision)fail('revision_changed');
 if(input.test===state.marked)return {store,saved:false,record:view(row,now)};
 if(!input.test&&otherMarkers(row))fail('other_markers');
 if(state.history.length>=MAX_HISTORY)fail('history_full');
 const updated={...row,test:input.test,test_record_review:{version:1,revision:state.revision+1,history:state.history.concat({marked:input.test,by:operatorId,at:now})}};
 const buyers=rows(store).map(value=>value===row?updated:value);
 return {store:{...store,buyers},saved:true,record:view(updated,now)};
}
function actionAllowed(req){
 try{const origin=new URL(req.get('origin')),expected=new URL(req.protocol+'://'+req.get('host')).origin;return origin.origin===expected&&origin.href===origin.origin+'/'&&req.get('X-WOS-Buyer-Test-Action')==='1';}catch(_){return false;}
}
function register(app,{db,requireAdmin,requireSignedAdmin,canManage,signInAvailable=()=>false,limiter=(req,res,next)=>next(),now=()=>new Date().toISOString()}){
 const route='/api/dashboard/buyer-test-records',express=require('express');
 const known=new Set(['clock_invalid','flag_invalid','audit_invalid','store_invalid','request_invalid','not_found','identity_conflict','actor_invalid','revision_changed','other_markers','history_full']);
 function error(res,e){const suffix=String(e?.code||'').replace(/^buyer_test_/,'');res.status(known.has(suffix)?e.status||400:503).json({code:known.has(suffix)?e.code:'buyer_test_unavailable'});}
 app.use(route,(req,res,next)=>{
  res.set('Cache-Control','no-store');
  const auth=req.method==='POST'?requireSignedAdmin:requireAdmin;
  auth(req,res,()=>{
   if(!['GET','POST'].includes(req.method))return res.status(405).json({code:'buyer_test_method_invalid'});
   if(req.method==='GET'){
    if(req.get('transfer-encoding')||Number(req.get('content-length')||0)!==0)return res.status(400).json({code:'buyer_test_request_invalid'});
    return limiter(req,res,next);
   }
   if(!actionAllowed(req))return res.status(403).json({code:'buyer_test_origin_required'});
   if(!req.is('application/json'))return res.status(415).json({code:'buyer_test_json_required'});
   limiter(req,res,()=>express.json({strict:true,limit:2048})(req,res,e=>e?res.status(e.type==='entity.too.large'?413:400).json({code:'buyer_test_request_invalid'}):next()));
  });
 });
 app.get(route+'/capabilities/current',(req,res)=>{
  if(Object.keys(req.query).length)return res.status(400).json({code:'buyer_test_request_invalid'});
  res.json({can_manage:canManage(req,res)===true,sign_in_available:signInAvailable()===true});
 });
 app.get(route,(req,res)=>{
  if(!canManage(req,res))return res.json({can_manage:false,items:[],total:null,offset:0,has_more:false});
  try{
   if(Object.keys(req.query).some(k=>k!=='offset')||req.query.offset!==undefined&&!/^(0|[1-9]\d{0,6})$/.test(req.query.offset))fail('request_invalid',400);
   res.json({can_manage:true,...read(db.readDBStrict(),{now:now(),offset:Number(req.query.offset||0)})});
  }catch(e){error(res,e);}
 });
 app.get(route+'/:id',(req,res)=>{
  if(!canManage(req,res))return res.json({can_manage:false,record:null});
  try{if(Object.keys(req.query).length)fail('request_invalid',400);res.json({can_manage:true,...read(db.readDBStrict(),{now:now(),id:req.params.id})});}catch(e){error(res,e);}
 });
 app.post(route+'/:id',(req,res)=>{
  try{
   if(Object.keys(req.query).length)fail('request_invalid',400);
   const at=now(),result=change(db.readDBStrict(),req.params.id,req.body,{now:at,operatorId:req.currentUser.id});
   if(result.saved){
    db.writeDB(result.store);
    const persisted=read(db.readDBStrict(),{now:at,id:req.params.id}).record;
    if(persisted.revision!==result.record.revision||persisted.marked!==result.record.marked)throw Error('persist_failed');
   }
   res.json({ok:true,saved:result.saved,record:result.record});
  }catch(e){error(res,e);}
 });
}
function protectLegacy(req,res,next){
 if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.body&&typeof req.body==='object'&&
    (Object.hasOwn(req.body,'test')||Object.hasOwn(req.body,'test_record_review')))return res.status(400).json({code:'buyer_test_use_admin_action'});
 next();
}
module.exports={MAX_HISTORY,read,change,register,protectLegacy,actionAllowed};

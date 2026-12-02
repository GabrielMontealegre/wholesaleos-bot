'use strict';
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.WOSAssistantFollowUp=api;})(typeof window!=='undefined'?window:null,function(){
  function invalid(){throw Error('assistant_follow_up_read_invalid');}
  function exact(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Reflect.ownKeys(value).length!==keys.length||keys.some(function(key){return !Object.hasOwn(value,key);}))invalid();}
  function text(value,max,nullable){if(nullable&&value===null)return;if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value))invalid();}
  function id(value){if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value))invalid();}
  function time(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))invalid();return Date.parse(value);}
  function list(value,max){if(!Array.isArray(value)||value.length>max||Reflect.ownKeys(value).length!==value.length+1)invalid();for(var i=0;i<value.length;i++)if(!Object.hasOwn(value,i))invalid();return value;}
  function plain(value){var nodes=0;function visit(v,depth){if(++nodes>200000||depth>24)invalid();if(v===null||['string','boolean'].includes(typeof v)||typeof v==='number'&&Number.isFinite(v))return;if(!v||typeof v!=='object'||![Object.prototype,Array.prototype,null].includes(Object.getPrototypeOf(v)))invalid();Reflect.ownKeys(v).forEach(function(key){var d=Object.getOwnPropertyDescriptor(v,key);if(typeof key!=='string'||!Object.hasOwn(d,'value'))invalid();visit(d.value,depth+1);});}visit(value,0);}
  function file(value){if(typeof value!=='string'||value.length>200||!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value)||value.includes('..')||value.split('/').some(function(part){return !part;}))invalid();}
  function equal(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function buyerCounts(value,row,clock){
    exact(value,['source_kind','as_of','available','reason','fit','proof_of_funds','unknown','signed','picked','signed_reason','picked_reason','best_fits','company_dedupe','trust_rank']);
    if(value.source_kind!=='derived_buyer_evidence_counts'||value.as_of!==new Date(clock).toISOString().slice(0,10)||typeof value.available!=='boolean'||value.signed!==null||value.picked!==null||value.signed_reason!=='not_tracked'||value.picked_reason!=='not_tracked'||value.company_dedupe!=='not_tracked'||value.trust_rank!=='not_tracked')invalid();
    list(value.best_fits,4).forEach(function(name){text(name,200);});
    var fields=['fit','proof_of_funds','unknown'];
    if(!value.available){if(value.reason!=='not_available'||fields.some(function(k){return value[k]!==null;})||value.best_fits.length)invalid();return;}
    if(value.reason!==null||!row.property.record_binding||row.contact_readiness?.record?.kind!=='deal'||row.contact_readiness.record.record_ref!==row.property.record_binding.record_ref||row.money_evidence?.visible===false||fields.some(function(k){return !Number.isSafeInteger(value[k])||value[k]<0;})||value.proof_of_funds>value.fit||value.best_fits.length>value.fit)invalid();
  }
  function moneyEvidence(m,row,receipt,clock){
    exact(m,['visible','contract_price','buyer_commitment_price','cost_basis','estimated_profit','reported','missing_reasons']);
    if(typeof m.visible!=='boolean')invalid();
    var reasons=['not_visible','binding_required','no_verified_buyer_commitment_source','costs_reviewed_components_missing','contract_review_required','contract_price_source_missing','contract_price_future_capture','contract_price_review_required','contract_price_conflict','contract_price_invalid','contract_price_missing','estimated_profit_multiple_reports','estimated_profit_source_missing'];
    list(m.missing_reasons,20).forEach(function(r){if(!reasons.includes(r))invalid();});
    var fields=['contract_price','buyer_commitment_price','cost_basis','estimated_profit'];
    if(!m.visible){if(m.reported!==null||fields.some(function(k){return m[k]!==null;})||!equal(m.missing_reasons,['not_visible']))invalid();return;}
    if(m.reported===null)invalid();exact(m.reported,['asking','our_last_offer','buyer_number','closing_costs']);
    function check(v,kind){
      exact(v,['status','amount_cents','currency','source_kind','source_ref','captured_at','reviewed_at','origin'].concat(kind==='estimated_profit'?['label','flags']:[]));
      if(!['verified','reported','missing','conflict','invalid'].includes(v.status)||!['USD',null].includes(v.currency))invalid();
      ['source_kind','source_ref','origin'].forEach(function(k){text(v[k],k==='source_ref'?2500:250,true);});
      if(v.captured_at!==null)time(v.captured_at);if(v.reviewed_at!==null&&(time(v.reviewed_at)>clock||v.captured_at===null||time(v.reviewed_at)<time(v.captured_at)))invalid();
      if(!['verified','reported'].includes(v.status)){if(v.amount_cents!==null)invalid();}
      else {
        if(v.currency!=='USD'||!v.source_kind||!v.source_ref||!v.origin||v.captured_at===null||time(v.captured_at)>clock)invalid();
        if(kind==='estimated_profit'){exact(v.amount_cents,['low','high']);if(!Number.isSafeInteger(v.amount_cents.low)||!Number.isSafeInteger(v.amount_cents.high)||v.amount_cents.low<0||v.amount_cents.high<v.amount_cents.low)invalid();}
        else if(!Number.isSafeInteger(v.amount_cents)||v.amount_cents<0||v.amount_cents===0&&kind!=='closing_costs')invalid();
      }
      if(kind==='buyer_commitment_price'||kind==='cost_basis'){if(v.status!=='missing'||v.amount_cents!==null||v.source_ref!==null)invalid();}
      if(kind==='contract_price'&&v.status==='reported')invalid();
      if(kind==='contract_price'&&v.status==='verified'){if(row.contact_readiness?.record?.kind!=='deal'||v.source_kind!=='operator_submitted_source'||!/^reviewed_deals\.history\.changes\.contract_price:\d+$/.test(v.origin)||v.reviewed_at===null)invalid();var u=new URL(v.source_ref);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)invalid();}
      if(kind==='estimated_profit'){
        if(v.status==='verified'||v.label!=='Estimated profit - reported, not verified')invalid();
        if(v.flags!==null){exact(v.flags,['reported_only','buyer_confirmed','proof_of_funds','costs_basis','estimate_label','missing']);if(v.flags.reported_only!==true||v.flags.buyer_confirmed!==false||v.flags.proof_of_funds!=='Not established'||![null,'reported_total','configured_estimate','not_recorded'].includes(v.flags.costs_basis))invalid();text(v.flags.estimate_label,300,true);list(v.flags.missing,10).forEach(function(k){text(k,80);});}
        if(v.status==='reported'&&(row.contact_readiness?.record?.kind!=='deal'||v.flags===null||v.source_kind!=='derived_workflow'||!/^pipeline_report:[a-f0-9]{64}$/.test(v.source_ref)||v.origin!=='match_profit.our_net'))invalid();
      }
    }
    Object.keys(m.reported).forEach(function(k){var v=m.reported[k];check(v,k);if(v.status==='verified')invalid();if(v.status==='reported'&&(v.source_kind!=='assistant_snapshot_import'||v.source_ref!=='receipt:'+receipt.id+'/row:'+row.canonical_ref||v.origin!=='assistant_snapshot.properties.money.'+k||v.captured_at!==receipt.snapshot.exported_at||typeof row.property.money[k]!=='number'||!/^\d+(?:\.\d{1,2})?$/.test(String(row.property.money[k]))||v.amount_cents!==Math.round(row.property.money[k]*100)))invalid();});
    if(fields.every(function(k){return m[k]===null;})){if(!m.missing_reasons.includes('binding_required'))invalid();return;}
    if(!row.property.record_binding||!row.contact_readiness?.record||fields.some(function(k){return m[k]===null;}))invalid();
    fields.forEach(function(k){check(m[k],k);});
  }
  function read(body,model){try{return build(body,model);}catch(_){invalid();}}
  function build(body,model){
    plain(body);
    if(body.ok!==true||body.capabilities?.can_import_v3!==true||!body.capabilities.supported_versions?.includes(3)||body.v3_requires_signed_session!==false)invalid();
    var receipt=body.latest,source=receipt?.snapshot,dto=body.follow_up_v3,clock=time(body.now);
    if(!source||source.version!==3||!dto||dto.snapshot_id!==receipt.id||dto.exported_at!==source.exported_at||dto.source_kind!=='derived_assistant_follow_up_preview'||time(source.exported_at)>clock+300000||time(source.generated_at)>time(source.exported_at))invalid();
    exact(dto,['source_kind','exported_at','rows','unlinked_events','snapshot_id']);
    var refs=new Set(),coordinates=new Set(),properties=list(source.properties,1000);
    properties.forEach(function(p){
      exact(p,['canonical_ref','source_refs','label','market','owner','contacts','deadline','money'].concat(['record_binding','people','buyer_number_attribution'].filter(function(k){return Object.hasOwn(p,k);})));id(p.canonical_ref);if(refs.has(p.canonical_ref))invalid();refs.add(p.canonical_ref);text(p.label,300);text(p.market,300,true);
      if(Object.hasOwn(p,'record_binding')){exact(p.record_binding,['record_ref','bound_at']);text(p.record_binding.record_ref,128);time(p.record_binding.bound_at);}
      list(p.source_refs,100).forEach(function(s){exact(s,['file','row','captured_at','kind']);file(s.file);text(s.row,128);text(s.kind,80);if(time(s.captured_at)>time(source.exported_at)||time(s.captured_at)>clock+300000)invalid();var key=JSON.stringify([s.file,s.row]);if(coordinates.has(key))invalid();coordinates.add(key);});
      exact(p.owner,['display','deceased','kind']);text(p.owner.display,200,true);text(p.owner.kind,80);if(typeof p.owner.deceased!=='boolean')invalid();
      list(p.contacts,100).forEach(function(c){exact(c,['route','value','source_ref','status','dnc']);if(!['phone','email'].includes(c.route)||c.status!=='possible'||!['yes','no','unknown'].includes(c.dnc))invalid();text(c.value,320,true);if(c.source_ref!==null&&(!Number.isSafeInteger(c.source_ref)||c.source_ref<0||c.source_ref>=p.source_refs.length)||c.value!==null&&c.source_ref===null)invalid();});
      exact(p.money,['asking','our_last_offer','buyer_number','closing_costs']);Object.values(p.money).forEach(function(n){if(n!==null&&(typeof n!=='number'||!Number.isFinite(n)||n<0||n>Number.MAX_SAFE_INTEGER))invalid();});
      var people=Object.hasOwn(p,'people')?list(p.people,20):[],personRefs=new Set();
      function sourceIndex(value){return Number.isSafeInteger(value)&&value>=0&&value<p.source_refs.length;}
      people.forEach(function(person){
        exact(person,['person_ref','display','role','role_source_ref','role_evidence']);text(person.person_ref,64);text(person.display,200);
        if(personRefs.has(person.person_ref)||!['seller','owner_heir','seller_agent','listing_agent','buyer','buyer_agent','title','partner','unknown'].includes(person.role))invalid();personRefs.add(person.person_ref);
        if(!(person.role==='unknown'&&person.role_source_ref===null)&&!sourceIndex(person.role_source_ref))invalid();
        if(!(person.role==='unknown'&&person.role_evidence===''))text(person.role_evidence,1000);
      });
      if(Object.hasOwn(p,'buyer_number_attribution')){var attribution=p.buyer_number_attribution;
        exact(attribution,['person_ref','source_ref','evidence']);text(attribution.person_ref,64);text(attribution.evidence,1000);
        if(p.money.buyer_number===null||!sourceIndex(attribution.source_ref)||!people.some(function(person){return person.person_ref===attribution.person_ref&&person.role==='buyer';}))invalid();
      }
      if(p.deadline!==null){
        exact(p.deadline,['kind','value','source_ref','evidence','resolver_state'].concat(Object.hasOwn(p.deadline,'raw_proof')?['raw_proof']:[]));text(p.deadline.kind,80);text(p.deadline.value,80);text(p.deadline.evidence,4000,true);text(p.deadline.resolver_state,80);
        if(Object.hasOwn(p.deadline,'raw_proof')){var proof=p.deadline.raw_proof;
          exact(proof,['raw_text','raw_field','source_adapter_id','source_kind','source_url','source_ref'].concat(Object.hasOwn(proof,'document_text')?['document_text']:[],Object.hasOwn(proof,'index_sale_date_text')?['index_sale_date_text']:[]));
          ['raw_text','raw_field','source_adapter_id','source_kind'].forEach(function(key){text(proof[key],80);});text(proof.source_url,2048);if(!Number.isSafeInteger(proof.source_ref))invalid();
          if(Object.hasOwn(proof,'document_text'))text(proof.document_text,4000);if(Object.hasOwn(proof,'index_sale_date_text'))text(proof.index_sale_date_text,200);
        }
      }
    });
    var events=list(source.touches,10000),eventIds=new Set(),eventSources=new Set();
    events.forEach(function(e){
      exact(e,['event_id','canonical_ref','channel','direction','at','kind','speaker_role','source'].concat(Object.hasOwn(e,'quote')?['quote']:[]));id(e.event_id);if(eventIds.has(e.event_id))invalid();eventIds.add(e.event_id);if(e.canonical_ref!==null)id(e.canonical_ref);
      if(!['sms','email','call','facebook','other'].includes(e.channel)||!['in','out'].includes(e.direction)||!['touch','reply','refusal'].includes(e.kind)||time(e.at)>time(source.exported_at)||time(e.at)>clock+300000)invalid();text(e.speaker_role,80);
      exact(e.source,['file','line']);file(e.source.file);if(!Number.isSafeInteger(e.source.line)||e.source.line<1)invalid();var key=JSON.stringify([e.source.file,e.source.line]);if(eventSources.has(key))invalid();eventSources.add(key);
      if(Object.hasOwn(e,'quote'))text(e.quote,4000);if(e.kind==='refusal'&&(!e.quote||e.direction!=='in'||e.speaker_role.trim().toLowerCase()==='us'))invalid();
    });
    var rows=list(dto.rows,1000);if(rows.length!==properties.length)invalid();
    rows.forEach(function(row,index){
      exact(row,['canonical_ref','property','status','cadence_status','deadline_resolution','due_at','outbound_step','refusal','contact_commands_allowed','deadline_requires_resolver','spread','spread_reason'].concat(Object.hasOwn(row,'contact_readiness')?['contact_readiness']:[],Object.hasOwn(row,'local_handoff')?['local_handoff']:[],Object.hasOwn(row,'money_evidence')?['money_evidence']:[],Object.hasOwn(row,'buyer_counts')?['buyer_counts']:[]));
      var p=properties[index];if(row.canonical_ref!==p.canonical_ref||!equal(row.property,p)||row.contact_commands_allowed!==false||row.spread!==null||row.deadline_requires_resolver!==(p.deadline!==null)||!Number.isSafeInteger(row.outbound_step)||row.outbound_step<0||row.outbound_step>10000)invalid();
      if(Object.hasOwn(row,'contact_readiness')){
        var r=row.contact_readiness;exact(r,['source_kind','state','binding_state','reason','best_route','record','cautions','contact_commands_allowed']);
        if(r.source_kind!=='derived_assistant_contact_readiness'||r.contact_commands_allowed!==false||!['ready_to_reach_out','not_reachable','reported_only','unlinked','binding_refused'].includes(r.state))invalid();
        if(r.state==='reported_only'){if(r.binding_state!=='reported_only'||r.reason!==null||r.record!==null||r.best_route!==null||r.cautions.length)invalid();}
        else if(!p.record_binding)invalid();
        if(['ready_to_reach_out','not_reachable'].includes(r.state)){if(r.binding_state!=='bound')invalid();exact(r.record,['kind','record_ref']);if(!['lead','deal','buyer','match'].includes(r.record.kind)||r.record.record_ref!==p.record_binding.record_ref||time(p.record_binding.bound_at)>time(source.exported_at)||time(p.record_binding.bound_at)>clock+300000)invalid();}
        else if(r.record!==null||r.best_route!==null)invalid();
        if(r.state==='ready_to_reach_out'&&(r.reason!==null||row.refusal))invalid();
        if(r.state==='unlinked'&&(r.binding_state!=='unlinked'||!['record_not_found','ambiguous_record'].includes(r.reason)))invalid();
        if(r.state==='binding_refused'&&(r.binding_state!=='refused'||r.reason!=='future_time'))invalid();
        if(r.state==='not_reachable'&&(typeof r.reason!=='string'||r.best_route!==null))invalid();
        list(r.cautions,4).forEach(function(s){if(!['confirm_ownership_first','sale_date_unknown','reported_route_restricted','sourced_route_needed'].includes(s))invalid();});
        if(r.best_route!==null){var route=r.best_route;exact(route,['kind','value','source_kind','source_url','evidence_text','captured_at']);if(r.state!=='ready_to_reach_out'||!['phone','email','form','reply_link','mail','mailing'].includes(route.kind))invalid();text(route.value,1000);text(route.source_kind,100);text(route.source_url,2048);text(route.evidence_text,4000);var u=new URL(route.source_url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)invalid();if(route.captured_at!==null)time(route.captured_at);}
      }
      if(Object.hasOwn(row,'local_handoff')&&row.local_handoff!==null){
        var h=row.local_handoff,r=row.contact_readiness;exact(h,['source_kind','number']);
        if(h.source_kind!=='derived_assistant_local_handoff'||typeof h.number!=='string'||!/^\+1\d{10}$/.test(h.number)||r?.state!=='ready_to_reach_out'||r.record?.kind!=='lead'||r.best_route?.kind!=='phone'||r.best_route.value!==h.number||row.refusal)invalid();
      }
      if(Object.hasOwn(row,'money_evidence'))moneyEvidence(row.money_evidence,row,receipt,clock);
      if(Object.hasOwn(row,'buyer_counts'))buyerCounts(row.buyer_counts,row,clock);
      var date=row.deadline_resolution,raw=p.deadline?.raw_proof;
      exact(date,['status','resolved_iso','past_due','reason','today','source','audit']);
      time(date.today+'T00:00:00Z');if(!['UNKNOWN','RESOLVED','AMBIGUOUS','INVALID'].includes(date.status)||typeof date.past_due!=='boolean')invalid();
      var parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mazatlan',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(body.now));
      var get=function(type){return parts.find(function(part){return part.type===type;}).value;};if(date.today!==get('year')+'-'+get('month')+'-'+get('day'))invalid();
      if(date.status==='RESOLVED'){
        time(date.resolved_iso+'T00:00:00Z');if(!raw||p.deadline.kind!=='sale_date'||date.reason!==null||date.past_due!==(date.resolved_iso<date.today)||date.source===null)invalid();
      }else if(date.resolved_iso!==null||date.past_due||typeof date.reason!=='string'||!/^deadline_unproven:[a-z_]+$/.test(date.reason))invalid();
      if(date.source!==null){var s=date.source;
        exact(s,['source_ref','captured_at','source_adapter_id','source_kind','state','raw_field','source_url']);
        if(!raw||!Number.isSafeInteger(s.source_ref)||s.source_ref<0||!p.source_refs[s.source_ref]||s.captured_at!==p.source_refs[s.source_ref].captured_at||time(s.captured_at)>clock||['source_ref','source_adapter_id','source_kind','raw_field','source_url'].some(function(key){return s[key]!==raw[key];}))invalid();text(s.state,2);
      }
      list(date.audit,3).forEach(function(a){exact(a,['field','old_value']);if(!['value','resolver_state','source_ref'].includes(a.field)||!equal(a.old_value,p.deadline?.[a.field]))invalid();});
      if(row.status!==(date.past_due&&!row.refusal&&!p.contacts.some(function(c){return c.dnc==='yes';})?'past_due':row.cadence_status))invalid();
      if(row.spread_reason!==(p.money.closing_costs===null?'closing_costs_missing':'contract_price_and_cost_basis_review_required'))invalid();
      var current=events.filter(function(e){return e.canonical_ref===p.canonical_ref&&time(e.at)<=clock;});
      var refusals=current.filter(function(e){return e.kind==='refusal';});
      if(refusals.length){if(row.cadence_status!=='refusal_reported'||!refusals.some(function(e){return equal(e,row.refusal);})||row.due_at!==null)invalid();}
      else if(row.refusal!==null)invalid();
      if(!refusals.length&&p.contacts.some(function(c){return c.dnc==='yes';})){if(row.cadence_status!=='do_not_contact'||row.due_at!==null)invalid();}
      else if(!refusals.length){
        if(!['reply_owed','first_contact_not_logged','follow_up_due','upcoming'].includes(row.cadence_status)||row.due_at===null)invalid();
        var due=time(row.due_at);if(due>clock+7*86400000)invalid();
        if(row.cadence_status==='first_contact_not_logged'&&(row.outbound_step!==0||due!==clock)||row.cadence_status==='reply_owed'&&(row.outbound_step!==0||!current.some(function(e){return e.kind==='reply'&&e.direction==='in'&&time(e.at)===due;}))||row.cadence_status==='upcoming'&&(row.outbound_step<1||due<=clock)||row.cadence_status==='follow_up_due'&&(row.outbound_step<1||due>clock))invalid();
      }
    });
    if(!equal(dto.unlinked_events,events.filter(function(e){return !refs.has(e.canonical_ref);})))invalid();
    var legacy=Object.assign({},receipt,{snapshot:Object.assign({},source,{version:2})});
    var view=model.project(legacy,{today:body.now.slice(0,10)});
    // New snapshot rows cannot activate the existing v2 decision writer or send controls.
    delete view.decision_desk;
    view.follow_up_v3=JSON.parse(JSON.stringify(Object.assign({},dto,{now:body.now,events:events})));
    return view;
  }
  return {read:read};
});

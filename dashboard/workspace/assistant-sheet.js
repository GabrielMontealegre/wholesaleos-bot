'use strict';
(function(root){
  var c=root.WOSComponents,model=root.WOSAssistantModel,desk=root.WOSDecisionDesk;
  var stageNames={finding_buyer:'Finding buyer',offer_out:'Offer out',under_contract:'Under contract',buyer_assigned:'Buyer assigned',closed:'Closed',dead:'No longer active'};
  var rejection={version_invalid:'This file uses a different version. Ask for a version 1 assistant file.',schema_invalid:'Choose a version 1 assistant snapshot file.',generated_at_invalid:'The file needs a valid generation time that is not in the future.',duplicate_id:'The file contains repeated record identifiers. Ask for a corrected file.',source_file_invalid:'A source reference is not supported. Ask for a corrected file.',source_url_invalid:'A source link is not supported. Ask for a corrected file.',reference_invalid:'A related record reference is missing or invalid. Ask for a corrected file.',money_invalid:'A reported amount is invalid. Use a non-negative number or an unknown value.',date_invalid:'A reported date is invalid. Ask for a corrected file.',field_invalid:'A value has the wrong type or an unsupported category. Ask for a corrected file.',array_invalid:'A list is incomplete or too large. Ask for a corrected file.',rank_invalid:'A call or email priority is invalid. Ask for a corrected file.',file_too_large:'Choose an assistant file smaller than 1 MB.',filename_invalid:'Use a simple JSON filename without folders.',file_invalid:'This is not a readable UTF-8 JSON file.',fields_invalid:'The file has missing or unsupported fields. Ask for a corrected file.'};
  function stamp(value,scheduled){var clock=root.wosCardClock;if(!clock||!value)return 'Not reported';var label=/^\d{4}-\d{2}-\d{2}$/.test(value)?clock.formatDate(value):(scheduled?clock.formatScheduledTime:clock.formatTime)(value,new Date().toISOString());return label==='Unknown'?'Not reported':label;}
  function dollars(value){return value===null?'Not reported':'$'+value.toLocaleString('en-US',{maximumFractionDigits:2});}
  function source(p){return '<small class="ws-assistant-source">From the assistant · '+c.escape(stamp(p.generated_at))+'</small>';}
  function fee(d){var low=d.numbers.fee_estimate_low,high=d.numbers.fee_estimate_high;return (low===null||low===0)&&(high===null||high===0)?'Not estimated yet':low!==null&&high!==null?'You make about '+dollars(low)+'–'+dollars(high)+' (estimate)':'Fee estimate incomplete';}
  function person(name,role){var token=String(role).trim().toLowerCase().split(/[ ,]/)[0];var color=['buyer','seller','holder','partner','title','attorney','lender','agent'].includes(token)?' ws-role--'+token:'';return '<strong>'+c.escape(name)+'</strong><span class="ws-assistant-role'+color+'">'+c.escape(role)+'</span>';}
  function section(title,body){return '<section class="ws-assistant-group"><h3>'+title+'</h3>'+body+'</section>';}
  function empty(){return '<p class="ws-muted">None in this assistant file.</p>';}
  function buyerRow(b,compact){return '<li>'+person(b.name,'Buyer'+(b.company?' · '+b.company:''))+'<p>'+c.escape(b.areas.join(', ')||'Area not reported')+'</p>'+c.badge('Approval reported: '+(b.reported_approval||'Unknown'),'neutral')+' '+c.badge('Proof of funds reported: '+(b.reported_pof===true?'Yes':b.reported_pof===false?'No':'Unknown'),'neutral')+'<p>Reply reported: '+c.escape(stamp(b.last_reply_at))+'</p>'+(compact?'':'<p>'+c.escape(b.buy_box||'Buying criteria not reported')+'</p><p>Last contact: '+c.escape(stamp(b.last_contact))+'</p><p>Phone: '+c.escape(b.phone||'Not reported')+'</p><p>Email: '+c.escape(b.email||'Not reported')+'</p>')+source(b.provenance)+'</li>';}
  async function digest(bytes){var hash=await root.crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(hash)).map(function(b){return b.toString(16).padStart(2,'0');}).join('');}
  function createHandoff(options){
    var pending=null,busy=false,controller=null,disposed=false,generation=0;
    function same(a,b){return a&&b&&['receipt_id','row_key','record_ref','number','scope'].every(function(k){return a[k]===b[k];});}
    function notify(text){options.message(text);options.changed();}
    async function run(target,channel){
      if(disposed||busy||!['call','text'].includes(channel))return;if(!same(target,options.current(target?.row_key))){pending=null;notify('The record changed. Refresh before trying again.');return;}
      if(pending&&(!same(pending.target,target)||pending.input.channel!==channel)){notify('Not confirmed - check the timeline before trying again.');return;}
      if(!pending)pending={target:Object.assign({},target),input:{confirm:true,channel:channel,number:target.number,request_id:root.crypto.randomUUID(),receipt_id:target.receipt_id,row_key:target.row_key,record_ref:target.record_ref}};
      var attempt=pending,epoch=++generation;busy=true;controller=new AbortController();var attemptController=controller,timer=setTimeout(function(){attemptController.abort();},10000);notify('Confirming the local app request...');
      try{
        var response=await (options.fetch||root.fetch)('/api/assistant/v3/contact-handoff',{method:'POST',credentials:'include',cache:'no-store',retry:false,signal:controller.signal,headers:{'Content-Type':'application/json','X-WOS-Contact-Handoff':'1'},body:JSON.stringify(attempt.input)}),data=await response.json();
        if(disposed||epoch!==generation)return;
        if(!response.ok){pending=null;busy=false;if(response.status===401||response.status===403){options.unauthorized();return;}await options.refresh();if(disposed||epoch!==generation)return;notify(response.status===409?'The record changed. Review it before trying again.':response.status===429?'Too many requests. Nothing opened.':'The request could not be confirmed. Nothing opened.');return;}
        if(data.ok!==true||typeof data.duplicate!=='boolean'||typeof data.activity_id!=='string'||!/^LOG-[1-9]\d*$/.test(data.activity_id))throw Error();
        pending=null;busy=false;
        if(!same(attempt.target,options.current(attempt.target.row_key))){notify('The view changed. Nothing opened.');return;}
        try{options.open((attempt.input.channel==='call'?'tel:':'sms:')+attempt.input.number);notify('Local app requested. No contact outcome recorded.');}catch(_){notify('Request recorded. The local app could not be opened.');}
      }catch(_){if(!disposed&&epoch===generation){busy=false;notify('Not confirmed - check the timeline before trying again.');}}
      finally{clearTimeout(timer);if(epoch===generation){controller=null;busy=false;if(!disposed)options.changed();}}
    }
    return {run:run,retry:function(){if(pending)return run(pending.target,pending.input.channel);},busy:function(){return busy;},pending:function(){return !!pending;},destroy:function(){disposed=true;++generation;controller?.abort();controller=null;pending=null;busy=false;}};
  }
  function create(options){
    var host=options.host,active=true,ticket=0,view=null,selected=null,busy=false,uncertain=false,message='',canImport=false,canImportV3=false,loaded=false;
    var checks=new Set(),markVersions=new Map(),drawer=null,buyerDrawer=null,query='',reading=false,controllers=new Set(),viewerScope=null;
    var answerRows=new Map(),notes=new Map(),answerReady=false,answerBusy=false,answerUnknown=false,answerMessage='',deskTab='desk';
    function currentHandoff(key){if(!active||reading||busy||answerBusy||!host.isConnected||!view?.follow_up_v3)return null;var rows=view.follow_up_v3.rows.filter(function(row){return row.canonical_ref===key;});if(rows.length!==1||!rows[0].local_handoff)return null;return {receipt_id:view.receipt_id,row_key:key,record_ref:rows[0].property.record_binding.record_ref,number:rows[0].local_handoff.number,scope:viewerScope};}
    function currentCopyTarget(key){
      var target=currentHandoff(key);if(!target||handoff.busy()||handoff.pending())return null;
      var row=view.follow_up_v3.rows.find(function(r){return r.canonical_ref===key;}),r=row.contact_readiness;
      if(['refusal_reported','do_not_contact'].includes(row.status)||row.refusal||r?.state!=='ready_to_reach_out'||r.record?.kind!=='lead'||r.record.record_ref!==target.record_ref||r.best_route?.kind!=='phone'||r.best_route.value!==target.number)return null;
      return Object.assign({row:row,readiness:r},target);
    }
    function bindOwnerComposers(){
      host.querySelectorAll('[data-owner-composer]').forEach(function(form){
        var key=form.dataset.ownerComposer,target=currentCopyTarget(key),epoch=ticket,text=form.querySelector('textarea'),confirm=form.querySelector('input'),counter=form.querySelector('output'),copy=form.querySelector('button'),copying=false;
        function current(){var next=currentCopyTarget(key);return alive(epoch)&&host.contains(form)&&target&&next&&['receipt_id','row_key','record_ref','number','scope','row','readiness'].every(function(k){return target[k]===next[k];});}
        function update(){
          var valid=current(),count=Array.from(text.value).length;counter.textContent=count+' / 300';
          if(!valid){confirm.checked=false;text.value='';counter.textContent='0 / 300';form.hidden=true;}
          copy.disabled=!valid||copying||!confirm.checked||!text.value.trim()||count>300;
        }
        text.addEventListener('input',update);confirm.addEventListener('change',update);
        copy.addEventListener('click',async function(){
          update();if(copy.disabled)return;var value=text.value;copying=true;update();
          try{if(typeof root.navigator.clipboard?.writeText!=='function')throw Error();await root.navigator.clipboard.writeText(value);if(current())status('Text copied. Nothing was sent.');}
          catch(_){if(current())status('Text could not be copied. Nothing was sent.');}
          finally{copying=false;update();}
        });
        update();
      });
    }
    var handoff=createHandoff({current:currentHandoff,message:status,changed:draw,refresh:refresh,unauthorized:function(){view=null;viewerScope=null;canImport=false;draw();options.onUnauthorized();},open:options.openLocalHandoff||function(href){root.location.assign(href);}});
    rejection.version_invalid='This file uses a different version. Ask for a supported assistant file.';
    rejection.schema_invalid='Choose an assistant snapshot file.';
    rejection.request_conflict='The file or import request is stale. Refresh before importing again.';
    async function request(init,path){var controller=new AbortController();controllers.add(controller);var timer=setTimeout(function(){controller.abort();},30000);try{var response=await root.fetch(path||'/api/dashboard/assistant-snapshots',Object.assign({credentials:'include',cache:'no-store'},init||{},{signal:controller.signal}));return {response:response,data:await response.json()};}finally{clearTimeout(timer);controllers.delete(controller);}}
    function alive(t){return active&&t===ticket&&host.isConnected;}
    function status(text){message=text;var e=host.querySelector('[data-assistant-status]');if(e)e.textContent=text;}
    function actionsDisabled(){var working=busy||answerBusy||handoff.busy(),b=host.querySelector('[data-assistant-import]'),input=host.querySelector('input[type=file]'),choose=host.querySelector('#assistant-choose');if(b){b.disabled=!canImport||!selected||working||uncertain;b.hidden=!selected;}if(input)input.disabled=!canImport||working||uncertain;if(choose)choose.disabled=!canImport||working||uncertain;var refreshButton=host.querySelector('#assistant-refresh');if(refreshButton)refreshButton.disabled=working;host.querySelectorAll('[data-owner-handoff]').forEach(function(b){b.disabled=working||handoff.pending();});var retry=host.querySelector('#assistant-handoff-retry');if(retry)retry.disabled=working;}
    function draw(){
      if(!active||!host.isConnected)return;
      if(drawer){drawer.close();drawer=null;}
      if(buyerDrawer){buyerDrawer.close();buyerDrawer=null;}
      host.innerHTML='<section class="ws-assistant" aria-label="Assistant sheet"><header class="ws-assistant-header"><div><h2>'+(view&&view.follow_up_v3?'Deal Desk':view&&view.decision_desk?'Decision Desk':'Your assistant sheet')+'</h2>'+(view?'<p>Updated '+c.escape(stamp(view.generated_at))+' by the assistant</p>':'')+'</div><div class="ws-assistant-tools">'+c.button({label:'Open recorded work',icon:'list-checks',iconOnly:true,id:'assistant-recorded-open'})+c.button({label:'Refresh assistant sheet',icon:'refresh-cw',iconOnly:true,id:'assistant-refresh'})+'</div></header>'+
        '<form class="ws-assistant-import"><input id="assistant-file" type="file" hidden accept=".json,application/json" aria-label="Assistant JSON file" aria-describedby="assistant-status">'+c.button({label:view?'Import a file instead':'Choose assistant file',icon:'folder',id:'assistant-choose'})+c.button({label:"Import today's assistant file",icon:'arrow-up-right',tone:'green',id:'assistant-import',disabled:true})+'</form><p id="assistant-status" data-assistant-status role="status">'+c.escape(message)+'</p>'+
        (handoff.pending()?c.button({label:'Try again',icon:'refresh-cw',id:'assistant-handoff-retry'}):'')+
        (reading?c.skeleton('Loading assistant sheet'):view?sheet():loaded?'<p class="ws-muted">No assistant file has been imported. Choose today\'s file to see your next moves.</p>':'')+'</section>'+c.drawer('assistant-detail','Assistant-reported deal')+c.drawer('assistant-buyers','Reported buyers');
      drawer=c.bindDialog(host.querySelector('#assistant-detail'));
      buyerDrawer=c.bindDialog(host.querySelector('#assistant-buyers'));
      host.querySelectorAll('dialog').forEach(function(dialog){dialog.addEventListener('keydown',function(event){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dialog.close();}},true);});
      if(view){host.querySelector('#assistant-buyers [data-dialog-body]').innerHTML='<label for="assistant-buyer-search">Search buyers by name or area</label><input id="assistant-buyer-search" type="search" maxlength="200" autocomplete="off"><ul class="ws-list ws-assistant-rows" data-assistant-buyers></ul>';var buyersButton=host.querySelector('#assistant-buyers-open');if(buyersButton)buyersButton.addEventListener('click',buyerDrawer.open);}
      var input=host.querySelector('#assistant-file'),button=host.querySelector('#assistant-import');button.dataset.assistantImport='';
      host.querySelector('#assistant-choose').addEventListener('click',function(){if(!busy&&!uncertain&&canImport)input.click();});
      if(view)host.querySelector('#assistant-choose').classList.add('ws-assistant-secondary');
      host.querySelector('form').addEventListener('submit',function(e){e.preventDefault();});
      input.addEventListener('change',function(){selected=input.files&&input.files[0]||null;status(selected?'File selected. Import it when ready.':'');actionsDisabled();});
      button.addEventListener('click',upload);
      host.querySelector('#assistant-refresh').addEventListener('click',function(){if(!busy)refresh();});
      host.querySelector('#assistant-recorded-open').title='Open recorded work';
      host.querySelector('#assistant-recorded-open').addEventListener('click',function(){if(typeof options.onRecordedWork==='function')options.onRecordedWork();});
      host.querySelectorAll('[data-assistant-deal]').forEach(function(b){b.addEventListener('click',function(){detail(b.dataset.assistantDeal);});});
      var reviewReceipt=view&&view.receipt_id;
      bindOwnerComposers();
      var retry=host.querySelector('#assistant-handoff-retry');if(retry)retry.addEventListener('click',handoff.retry);
      host.querySelectorAll('[data-owner-handoff]').forEach(function(button){var key=button.dataset.ownerHandoff,channel=button.dataset.channel;button.addEventListener('click',function(){
        var target=currentHandoff(key);if(!target||view.receipt_id!==reviewReceipt||!host.contains(button)||button.dataset.ownerHandoff!==key||button.dataset.channel!==channel||handoff.busy()||handoff.pending()||!['call','text'].includes(channel))return;
        var body=host.querySelector('#assistant-detail [data-dialog-body]');body.innerHTML='<h3>'+c.escape(channel==='call'?'Open in Phone':'Open in Messages')+'</h3><p>'+c.escape(target.number)+'</p><p>Your phone app opens; nothing is sent by WholesaleOS.</p>'+c.button({label:'Cancel',icon:'x',id:'handoff-cancel'})+c.button({label:'Confirm',icon:'check',id:'handoff-confirm'});
        body.querySelector('#handoff-cancel').addEventListener('click',drawer.close);body.querySelector('#handoff-confirm').addEventListener('click',function(){if(!host.contains(button)||!currentHandoff(key)||view.receipt_id!==reviewReceipt)return;drawer.close();handoff.run(target,channel);});drawer.open();
      });});
      host.querySelectorAll('[data-follow-up-review]').forEach(function(button){var reviewId=button.dataset.followUpReview;button.addEventListener('click',function(){
        if(!active||reading||busy||!host.isConnected||!host.contains(button)||!view||view.receipt_id!==reviewReceipt||button.dataset.followUpReview!==reviewId)return;
        var rows=view.follow_up_review.filter(function(row){return row.deal.id===reviewId;});
        if(rows.length===1)detail(rows[0].deal.id);
      });});
      host.querySelectorAll('[data-owner-review]').forEach(function(button){var ref=button.dataset.ownerReview;button.addEventListener('click',function(){
        if(!active||reading||busy||answerBusy||!host.isConnected||!host.contains(button)||view?.receipt_id!==reviewReceipt||button.dataset.ownerReview!==ref||!view.follow_up_v3)return;
        var rows=view.follow_up_v3.rows.filter(function(row){return row.canonical_ref===ref;});if(rows.length!==1)return;
        var p=rows[0].property,date=rows[0].deadline_resolution,body=host.querySelector('#assistant-detail [data-dialog-body]');
        body.innerHTML='<h3>'+c.escape(p.label)+'</h3><p>Reported by the assistant · '+c.escape(ownerTime(view.follow_up_v3.exported_at))+'</p><h4>Source references</h4><ul class="ws-list ws-assistant-rows">'+p.source_refs.map(function(s){return '<li><p>'+c.escape(s.kind.replace(/_/g,' '))+'</p><p>'+c.escape(s.file)+' · Row '+c.escape(s.row)+'</p><p>Captured '+c.escape(ownerTime(s.captured_at))+'</p></li>';}).join('')+'</ul><h4>Deadline evidence</h4><p>'+c.escape(deadlineLabel(rows[0]))+'</p>'+(p.deadline?'<p>Reported value: '+c.escape(p.deadline.value)+'</p><blockquote>'+c.escape(p.deadline.evidence||'No raw evidence reported')+'</blockquote>':'<p>No deadline evidence reported.</p>')+'<p>Contact readiness: Not verified</p>';
        var proof=p.deadline?.raw_proof;
        if(proof){body.innerHTML+='<h4>Raw deadline proof</h4><p>'+c.escape(proof.raw_text)+'</p><p>'+c.escape(deadlineLabel(rows[0]))+'</p><p>'+c.escape(deadlineReason(date.reason))+'</p>'+(date.source?'<p>'+c.escape(date.source.source_url)+'</p><p>'+c.escape(date.source.raw_field)+' · '+c.escape(p.source_refs[date.source.source_ref].file)+' · Row '+c.escape(p.source_refs[date.source.source_ref].row)+' · '+c.escape(ownerTime(date.source.captured_at))+'</p>':'')+(date.audit.length?'<h4>Superseded assistant claims</h4><ul>'+date.audit.map(function(a){return '<li>'+c.escape({value:'Reported date',resolver_state:'Reported resolution',source_ref:'Reported source reference'}[a.field])+': '+c.escape(typeof a.old_value==='object'?JSON.stringify(a.old_value):a.old_value)+'</li>';}).join('')+'</ul>':'');}
        if(rows[0].contact_readiness){var ready=rows[0].contact_readiness;body.innerHTML+='<h4>Current record contact review</h4><p>'+c.escape(readinessLabel(rows[0]))+'</p>'+(ready.record?'<p>Saved record reference: '+c.escape(ready.record.record_ref)+'</p>':'')+(ready.best_route?'<p>'+c.escape(ready.best_route.value)+'</p><p>'+c.escape(ready.best_route.evidence_text)+'</p><p>'+c.escape(ready.best_route.source_url)+'</p><p>'+c.escape(ready.best_route.captured_at?ownerTime(ready.best_route.captured_at):'Capture time not reported')+'</p>':'');}
        drawer.open();
      });});
      host.querySelectorAll('[data-assistant-check]').forEach(function(b){b.addEventListener('change',function(){mark(b);});});
      host.querySelectorAll('[data-assistant-copy]').forEach(function(b){b.addEventListener('click',function(){copyText(Number(b.dataset.assistantCopy));});});
      var search=host.querySelector('#assistant-buyer-search');if(search){search.value=query;search.addEventListener('input',function(){query=search.value.slice(0,200);buyers();});}
      if(view&&view.decision_desk)bindDesk();
      actionsDisabled();if(view)buyers();
    }
    function followUpReview(){
      var rows=view.follow_up_review.map(function(row){var d=row.deal,entry=row.last_reported_entry;
        var labels={ask:'Asking',our_offer:'Our offer'};
        var money=Object.keys(labels).map(function(key){return '<div><dt>'+labels[key]+' (reported)</dt><dd>'+c.escape(dollars(d.numbers[key]))+'</dd></div>';}).join('');
        return '<li data-follow-up-row><h4>'+c.escape(d.name)+'</h4><p>'+c.escape(d.people.map(function(p){return p.name+' ('+p.role+')';}).join(' · ')||'People and roles not reported')+'</p><p>Needs follow-up review · Reported stage: '+c.escape(stageNames[d.stage])+'</p>'+
          '<dl class="ws-follow-up-money">'+money+'<div><dt>Buyer number (reported)</dt><dd>'+c.escape(dollars(d.numbers.buyer_number.amount))+' · '+c.escape(d.numbers.buyer_number.buyer||'Buyer not reported')+'</dd></div><div><dt>Fee estimate (reported, costs not confirmed)</dt><dd>'+c.escape(row.reported_fee_floor===null?'Not reported as a complete range':dollars(d.numbers.fee_estimate_low)+' - '+dollars(d.numbers.fee_estimate_high))+'</dd></div></dl>'+
          '<p>Last reported entry: '+c.escape(entry?stamp(entry.at):'Not reported')+'</p>'+(entry?'<blockquote>'+c.escape(entry.text)+'</blockquote>':'')+'<p>Contact channel: Not reported · Next touch due: Not reported</p><p>Next reported move: '+c.escape(d.needs_gabriel||d.next_seller||d.next_buyer||'Not reported')+'</p><p>Updated '+c.escape(stamp(d.updated_at))+'</p>'+source(d.provenance)+'<button type="button" class="ws-button" data-follow-up-review="'+c.escape(d.id)+'">'+c.icon('list-checks')+'<span>Review reported deal</span></button></li>';
      }).join('');
      return '<section class="ws-assistant-group ws-follow-up-review" aria-label="Follow-up review"><h3>Follow-up review</h3>'+(rows?'<ul class="ws-list ws-assistant-rows">'+rows+'</ul>':empty())+'</section>';
    }
    function ownerTime(value){var clock=root.wosCardClock;return value&&clock?clock.formatScheduledTime(value,view.follow_up_v3.now):'Not reported';}
    function deadlineLabel(row){var d=row.deadline_resolution;return d.status==='RESOLVED'?'Sale date: '+stamp(d.resolved_iso)+' (source-resolved)':'Sale date not confirmed';}
    function readinessLabel(row){return {ready_to_reach_out:'Ready to reach out - review the current record',not_reachable:'Not reachable - review the current record',reported_only:'Reported - not verified',unlinked:'Not linked to a saved record',binding_refused:'Record link needs review'}[row.contact_readiness?.state]||'Reported - not verified';}
    function buyerCounts(row){
      var counts=row.buyer_counts;if(!counts)return '';
      var fields=[['fit','Buyers fit','Current recorded buying criteria only; not a commitment.'],['proof_of_funds','Proof of funds','Proof of funds recorded, not verified. Cash funding and a recorded date within 90 days required.'],['signed','Signed','Completed buyer agreements are not tracked yet.'],['picked','Picked','Operator-picked buyers are not tracked yet.']];
      return '<section class="ws-buyer-counts" data-buyer-counts aria-label="Buyer evidence"><dl>'+fields.map(function(field){return '<div title="'+field[2]+'" tabindex="0"><dt>'+field[1]+'</dt><dd>'+(counts[field[0]]===null?c.escape(field[0]==='signed'||field[0]==='picked'?'Not tracked yet':'Not available'):counts[field[0]])+'</dd></div>';}).join('')+'</dl>'+
        (counts.available?'<p>Proof of funds recorded, not verified.</p>'+(counts.unknown?'<p>'+counts.unknown+' buyer'+(counts.unknown===1?'':'s')+' with incomplete or conflicting criteria.</p>':'')+'<p>Best fits: <span data-buyer-best-fits>'+c.escape(counts.best_fits.join(', ')||'None recorded')+'</span></p><small>Recorded buyer criteria · As of '+c.escape(stamp(counts.as_of))+' · Company grouping and trust ranking not recorded.</small>':'<p>Buyer evidence requires a visible linked saved deal.</p>')+'</section>';
    }
    function moneyEvidence(row){
      var evidence=row.money_evidence;if(!evidence)return '';
      var content;
      if(!evidence.visible)content='<p>Money evidence unavailable for this record.</p>';
      else if(evidence.missing_reasons.includes('binding_required'))content='<p>Contract and cost evidence requires a linked saved record. Assistant amounts remain reported, not verified.</p>';
      else {
        var labels={contract_price:'Contract price',buyer_commitment_price:'Buyer commitment price',cost_basis:'Complete reviewed costs',estimated_profit:'Estimated profit - reported, not verified'};
        var missing={contract_price:'Missing: reviewed contract price',buyer_commitment_price:'Missing: verified buyer commitment',cost_basis:'Missing: individually sourced, reviewed cost components',estimated_profit:'Missing: exact buyer and deal price report'};
        content='<dl class="ws-follow-up-money">'+Object.keys(labels).map(function(key){
          var v=evidence[key],supported=v.status==='verified'||v.status==='reported';
          var amount=supported?(key==='estimated_profit'?dollars(v.amount_cents.low/100)+' - '+dollars(v.amount_cents.high/100):dollars(v.amount_cents/100)):'';
          var state={missing:missing[key],conflict:'Conflicting sources - review the evidence',invalid:'Invalid evidence - review the source',verified:'Verified contract evidence',reported:'Reported - not verified'}[v.status];
          var provenance='';
          if(supported){
            provenance='<small>'+c.escape(v.source_kind==='operator_submitted_source'?'Contract price update':'Reported price calculation')+' · Captured '+c.escape(ownerTime(v.captured_at))+'</small>';
            if(v.reviewed_at)provenance+='<small>Reviewed '+c.escape(ownerTime(v.reviewed_at))+'</small>';
            if(key==='contract_price')provenance+='<a href="'+c.escape(v.source_ref)+'" target="_blank" rel="noopener noreferrer">Review contract source</a>';
            if(key==='estimated_profit')provenance+='<small>'+c.escape({reported_total:'Costs: reported total, not a complete reviewed basis',configured_estimate:'Costs: configured estimate, not verified',not_recorded:'Costs: not recorded'}[v.flags.costs_basis]||'Cost basis not verified')+'</small><small>Buyer commitment and proof of funds are not established.</small>';
          }
          return '<div data-money-field="'+key+'"><dt>'+labels[key]+'</dt><dd>'+(amount?'<strong>'+c.escape(amount)+'</strong>':'')+'<span>'+c.escape(state)+'</span>'+provenance+'</dd></div>';
        }).join('')+'</dl>';
      }
      return '<details class="ws-money-evidence" data-owner-money><summary>Money evidence</summary>'+content+'</details>';
    }
    function spreadLabel(row){
      if(row.money_evidence?.visible&&row.money_evidence.contract_price?.status==='verified')return 'Spread unknown - buyer commitment and complete costs not verified';
      return row.spread_reason==='closing_costs_missing'?'Spread unknown - closing costs missing':'Spread unknown - contract price and cost basis not verified';
    }
    function deadlineReason(reason){return {missing_raw_proof:'Raw source proof is missing.',forged_or_wrong_origin:'Source origin or field could not be verified.',two_digit_year:'The source year is incomplete.',date_order_unproven:'Date order is not proven.',conflicting_named_dates:'The source reports conflicting dates.',rule_conflict:'The source date evidence conflicts.',invalid_calendar_date:'The source date is not a valid calendar date.',not_supported_numeric_date:'The source date needs supported raw proof.',only_day_first_is_sale_day:'The source date order is not proven.'}[(reason||'').replace('deadline_unproven:','')]||'';}
    function ownerBoard(){
      var preview=view.follow_up_v3,channels={sms:'Text',email:'Email',call:'Call',facebook:'Facebook',other:'Other'};
      var roles={seller:'Seller',owner_heir:'Owner\'s heir',seller_agent:'Seller\'s agent',listing_agent:'Listing agent',buyer:'Buyer',buyer_agent:'Buyer\'s agent',title:'Title',partner:'Partner',unknown:'Role unknown'};
      function roleState(p,person){
        var name=function(value){return value.trim().replace(/\s+/g,' ').toLowerCase();};
        if(p.people.some(function(other){return name(other.display)===name(person.display)&&other.role!==person.role;}))return 'Conflicting roles in sources';
        if(person.role_source_ref!==null&&Date.parse(p.source_refs[person.role_source_ref].captured_at)>Date.parse(preview.now))return 'Role not confirmed - check source';
        return roles[person.role];
      }
      function personSource(p,index,evidence){var s=p.source_refs[index];return s?'<small>Reported source: '+c.escape(s.file)+' · Row '+c.escape(s.row)+' · Captured '+c.escape(ownerTime(s.captured_at))+'</small>'+(evidence?'<blockquote>'+c.escape(evidence)+'</blockquote>':''):'';}
      function peopleMarkup(p){return p.people?.length?'<ul class="ws-owner-routes" data-reported-people>'+p.people.map(function(person){return '<li><p><span data-reported-person>'+c.escape(person.display)+'</span> - '+c.escape(roleState(p,person))+' (reported)</p>'+personSource(p,person.role_source_ref,person.role_evidence)+'</li>';}).join('')+'</ul>':'<p>Roles not recorded</p>';}
      function buyerAttribution(p){
        var a=p.buyer_number_attribution,person=a&&p.people?.find(function(person){return person.person_ref===a.person_ref;});
        if(!person||roleState(p,person)!==roles.buyer||Date.parse(p.source_refs[a.source_ref].captured_at)>Date.parse(preview.now))return c.escape(dollars(p.money.buyer_number))+'<small class="ws-assistant-source">Buyer not named</small>';
        return '<p data-reported-buyer>Reported buyer number '+c.escape(dollars(p.money.buyer_number))+' - from <span data-reported-person>'+c.escape(person.display)+'</span></p>'+personSource(p,a.source_ref,a.evidence);
      }
      function step(row){if(row.status==='refusal_reported')return 'Do not contact';if(row.status==='do_not_contact')return 'Review the restricted contact route';if(row.status==='past_due')return 'Confirm ownership and the sale outcome';if(row.property.owner.deceased)return 'Find the heirs';if(!row.property.contacts.some(function(route){return route.value!==null;}))return 'Find a sourced contact route';return row.status==='reply_owed'?'Review the reply':row.status==='first_contact_not_logged'?'Review owner and property evidence':'Review the next follow-up';}
      function sourceChip(){return '<small class="ws-assistant-source">Assistant file · '+c.escape(ownerTime(preview.exported_at))+'</small>';}
      function rowMarkup(row){var p=row.property,events=preview.events.filter(function(e){return e.canonical_ref===row.canonical_ref&&Date.parse(e.at)<=Date.parse(preview.now);}).sort(function(a,b){return Date.parse(b.at)-Date.parse(a.at);}),last=events[0];
        if(last&&row.refusal&&last.event_id===row.refusal.event_id)last=Object.assign({},last,{quote:null});
        var status={past_due:'Past due - confirm ownership first',refusal_reported:'Reported refusal - do not contact',do_not_contact:'Restricted contact route reported',reply_owed:'Reply owed',first_contact_not_logged:'First contact not logged',follow_up_due:'Follow-up due',upcoming:'Upcoming follow-up'}[row.status];
        var routes=p.contacts.map(function(route){
          return '<li><span>'+c.escape(route.route==='phone'?'Possible number - not confirmed':'Possible email - not confirmed')+'</span><span>'+c.escape(route.value||'Missing sourced contact')+'</span><small>Do not contact reported: '+c.escape(route.dnc)+'</small>'+(route.source_ref!==null?'<small>'+c.escape(p.source_refs[route.source_ref].file)+' · Row '+c.escape(p.source_refs[route.source_ref].row)+' · '+c.escape(ownerTime(p.source_refs[route.source_ref].captured_at))+'</small>':'')+'</li>';
        }).join('');
        var money=[['asking','Asking'],['our_last_offer','Our last offer'],['buyer_number','Buyer number'],['closing_costs','Closing costs']].map(function(pair){var attributed=pair[0]==='buyer_number';return '<div'+(attributed&&p.buyer_number_attribution?' data-reported-buyer-number':'')+'><dt>'+pair[1]+' (reported)</dt><dd>'+(attributed&&p.buyer_number_attribution?buyerAttribution(p):c.escape(dollars(p.money[pair[0]]))+(attributed?'<small class="ws-assistant-source">Buyer not named</small>':''))+sourceChip()+'</dd></div>';}).join('');
        return '<li data-owner-row><h4>'+c.escape(p.label)+'</h4><p>'+c.escape(p.market||'Market not reported')+'</p><p>'+c.escape(p.owner.display||'Owner not reported')+' (reported owner)</p>'+peopleMarkup(p)+c.badge(status,['refusal_reported','do_not_contact'].includes(row.status)?'red':'neutral')+
          '<button class="ws-button" type="button" data-owner-review="'+c.escape(row.canonical_ref)+'">'+c.icon('list-checks')+'<span>Review reported sources</span></button>'+
          (row.contact_readiness?.record&&['lead','deal'].includes(row.contact_readiness.record.kind)?'<a class="ws-button" href="'+c.escape(root.WOSWorkspaceNavigation.recordHref(row.contact_readiness.record.record_ref))+'">'+c.icon('arrow-up-right')+'<span>'+(row.contact_readiness.record.kind==='lead'?'Open lead':'Open record')+'</span></a>':'')+
          (row.local_handoff?'<div class="ws-assistant-text-actions">'+['call','text'].map(function(channel){return '<button type="button" class="ws-button" data-owner-handoff="'+c.escape(row.canonical_ref)+'" data-channel="'+channel+'">'+c.icon(channel==='call'?'arrow-up-right':'message-circle')+'<span>'+(channel==='call'?'Open in Phone':'Open in Messages')+'</span></button>';}).join('')+'</div>':'')+
          (currentCopyTarget(row.canonical_ref)?'<div class="ws-owner-composer" data-owner-composer="'+c.escape(row.canonical_ref)+'"><label><span>Text for your phone</span><textarea rows="3" autocomplete="off" spellcheck="false" aria-label="Text for your phone"></textarea></label><output aria-live="polite">0 / 300</output><p data-copy-recipient>Phone ending in '+c.escape(row.local_handoff.number.slice(-4))+'</p><label class="ws-assistant-check"><input type="checkbox"><span>I\'m sending this from my own phone to the number shown.</span></label><button type="button" class="ws-button" disabled>'+c.icon('copy')+'<span>Copy text</span></button></div>':'')+
          '<p class="ws-muted">Email draft - not available yet (no confirmed email route)</p>'+
          (p.owner.deceased?'<p>Owner reported deceased - find the heirs.</p>':'')+
          '<p>Next: '+c.escape(step(row))+'</p><p>Contact readiness: '+c.escape(readinessLabel(row))+'</p>'+
          (row.contact_readiness?.best_route?'<p>Current sourced route: '+c.escape(row.contact_readiness.best_route.value)+'</p><small>'+c.escape(row.contact_readiness.best_route.source_url)+' · '+c.escape(row.contact_readiness.best_route.captured_at?ownerTime(row.contact_readiness.best_route.captured_at):'Capture time not reported')+'</small>':'')+
          (row.contact_readiness?.cautions.includes('confirm_ownership_first')?'<p>Sale date passed - confirm ownership first.</p>':'')+
          (row.refusal?'<blockquote>'+c.escape(row.refusal.quote)+'</blockquote><p>'+c.escape(row.refusal.speaker_role)+' · '+c.escape(ownerTime(row.refusal.at))+' · '+c.escape(row.refusal.source.file)+' · Line '+row.refusal.source.line+'</p>':'')+
          buyerCounts(row)+'<dl class="ws-follow-up-money">'+money+'</dl><p>'+c.escape(spreadLabel(row))+'</p>'+moneyEvidence(row)+
          '<p>Last logged touch: '+c.escape(last?ownerTime(last.at)+' · '+channels[last.channel]:'Not reported')+'</p>'+(last?.quote?'<blockquote>'+c.escape(last.quote)+'</blockquote>':'')+
          '<p>Next touch due (derived): '+c.escape(row.due_at?ownerTime(row.due_at):'Not scheduled')+'</p><p>'+c.escape(deadlineLabel(row))+'</p>'+(row.deadline_resolution.reason?'<p>'+c.escape(deadlineReason(row.deadline_resolution.reason))+'</p>':'')+
          '<details data-owner-routes><summary>Possible contact routes ('+p.contacts.length+')</summary>'+(routes?'<ul class="ws-owner-routes">'+routes+'</ul>':'<p>No sourced contact routes reported.</p>')+'</details></li>';
      }
      var groups=[['Follow up today',function(row){return !['refusal_reported','upcoming','past_due'].includes(row.status);}],['Upcoming',function(row){return row.status==='upcoming';}],['Closed (no)',function(row){return row.status==='refusal_reported';}],['Past due',function(row){return row.status==='past_due';}]];
      return groups.map(function(group){var rows=preview.rows.filter(group[1]).sort(function(a,b){return (a.due_at?Date.parse(a.due_at):Infinity)-(b.due_at?Date.parse(b.due_at):Infinity)||(a.canonical_ref<b.canonical_ref?-1:a.canonical_ref>b.canonical_ref?1:0);});return section(group[0],rows.length?'<ul class="ws-list ws-assistant-rows ws-owner-rows">'+rows.map(rowMarkup).join('')+'</ul>':'<p class="ws-muted">No reported properties in this lane.</p>');}).join('')+section('Unlinked',preview.unlinked_events.length?'<ul class="ws-list ws-assistant-rows">'+preview.unlinked_events.map(function(event){return '<li><h4>'+c.escape(channels[event.channel])+' - '+c.escape(event.kind==='refusal'?'reported refusal':event.kind==='reply'?'reply':'logged touch')+'</h4><p>No linked property</p><p>'+c.escape(ownerTime(event.at))+' · '+c.escape(event.speaker_role)+'</p>'+(event.quote?'<blockquote>'+c.escape(event.quote)+'</blockquote>':'')+'<small>'+c.escape(event.source.file)+' · Line '+event.source.line+'</small></li>';}).join('')+'</ul>':'<p class="ws-muted">No unlinked events reported.</p>');
    }
    function sheet(){
      if(view.follow_up_v3)return ownerBoard()+followUpReview();
      if(view.decision_desk)return followUpReview()+desk.markup(view,{answers:answerRows,notes:notes,ready:answerReady,busy:answerBusy,uncertain:answerUnknown,message:answerMessage,tab:deskTab},{c:c,stamp:stamp,dollars:dollars});
      var next=view.needs_next;
      var top=next?'<button class="ws-assistant-next" data-assistant-deal="'+c.escape(next.id)+'"><strong>'+c.escape(next.needs_gabriel)+'</strong><span>'+c.escape(next.name)+'</span>'+source(next.provenance)+'</button>':empty();
      var calls=view.calls.map(function(r){return '<li>'+person(r.name,r.role)+'<p>Why: '+c.escape(r.why)+'</p><p>'+c.escape(r.phone||'Phone not reported')+'</p><ul>'+r.questions.map(function(q){return '<li>'+c.escape(q)+'</li>';}).join('')+'</ul>'+source(r.provenance)+(r.href?'<a class="ws-button" href="'+c.escape(r.href)+'">Call '+c.escape(r.name)+'</a>':'<p class="ws-muted">Phone not reported or not usable.</p>')+'</li>';}).join('');
      var texts=view.texts.map(function(r,index){return '<li>'+person(r.name,r.role)+'<p>Why: Not reported in this file.</p><p>'+c.escape(r.phone||'Phone not reported')+'</p><p class="ws-assistant-copy">'+c.escape(r.text)+'</p><small>Drafted '+c.escape(stamp(r.drafted_at))+'</small>'+source(r.provenance)+'<div class="ws-assistant-text-actions"><button type="button" class="ws-button" data-assistant-copy="'+index+'">'+c.icon('copy')+'<span>Copy text</span></button>'+(r.href?'<a class="ws-button" href="'+c.escape(r.href)+'">Open text in Messages</a>':'<p class="ws-muted">Phone not reported or not usable.</p>')+'</div><label class="ws-assistant-check"><input type="checkbox" data-assistant-check="'+index+'"'+(checks.has(r.device_key)?' checked':'')+'>I sent it (saved on this device)</label></li>';}).join('');
      var emails=view.emails.map(function(r){return '<li>'+person(r.who,r.role)+'<p>'+c.escape(r.subject)+'</p>'+source(r.provenance)+'<a class="ws-button" href="'+r.href+'">Open Email</a></li>';}).join('');
      var deals=view.stages.map(function(group){return '<section class="ws-assistant-stage"><h4>'+stageNames[group.stage]+'</h4>'+(group.deals.length?'<ul class="ws-list ws-assistant-deals">'+group.deals.map(function(d){return '<li><button class="ws-assistant-deal" data-assistant-deal="'+c.escape(d.id)+'"><strong>'+c.escape(d.name)+'</strong><span>'+c.escape(stageNames[d.stage])+'</span><span>'+c.escape(fee(d))+'</span><span>Buyer price: '+c.escape(dollars(d.numbers.buyer_number.amount))+'</span><span>Seller next: '+c.escape(d.next_seller||'Not reported')+'</span><span>Buyer next: '+c.escape(d.next_buyer||'Not reported')+'</span>'+source(d.provenance)+'</button></li>';}).join('')+'</ul>':empty())+'</section>';}).join('');
      var funds=view.buyers.filter(function(b){return b.reported_pof===true;}).length,unknown=view.buyers.filter(function(b){return b.reported_pof===null;}).length;
      var recent=view.recent_replies.length?'<h4>Top 10 buyers by most recent reply</h4><ul class="ws-list ws-assistant-rows" data-assistant-recent-buyers>'+view.recent_replies.map(function(b){return buyerRow(b,true);}).join('')+'</ul>':'<p class="ws-muted">No reply times reported in this assistant file.</p>';
      return followUpReview()+section('Do this next',top)+section('Calls',calls?'<ul class="ws-list ws-assistant-rows">'+calls+'</ul>':empty())+section('Texts to send',texts?'<ul class="ws-list ws-assistant-rows">'+texts+'</ul>':empty())+section('Emails waiting on you',emails?'<ul class="ws-list ws-assistant-rows">'+emails+'</ul>':empty())+section('Deals by stage',deals)+section('Buyers','<p>'+view.reported_approved_buyers+' reported approved · Not independently verified</p>'+c.badge('Proof of funds reported: '+funds+' yes · '+unknown+' unknown','neutral')+source({generated_at:view.generated_at,source_file:view.filename})+recent+c.button({label:'All reported buyers',icon:'users',id:'assistant-buyers-open'}));
    }
    function bindDesk(){
      var items=desk.items(view),tabs=['desk','agents','outreach'];
      function selectTab(tab){deskTab=tab;draw();host.querySelector('#decision-tab-'+tab).focus();}
      host.querySelectorAll('[data-decision-tab]').forEach(function(button){button.addEventListener('click',function(){selectTab(button.dataset.decisionTab);});button.addEventListener('keydown',function(event){var index=tabs.indexOf(deskTab),next=event.key==='ArrowRight'?tabs[(index+1)%3]:event.key==='ArrowLeft'?tabs[(index+2)%3]:event.key==='Home'?tabs[0]:event.key==='End'?tabs[2]:null;if(next){event.preventDefault();selectTab(next);}});});
      host.querySelectorAll('[data-decision-note]').forEach(function(input){input.addEventListener('input',function(){var item=items[Number(input.dataset.decisionNote)];if(item&&!answerBusy)notes.set(item.id,input.value.slice(0,2000));});});
      host.querySelectorAll('[data-decision-choice]').forEach(function(button){button.addEventListener('click',function(){var match=/^(\d+):([ABC])$/.exec(button.dataset.decisionChoice);if(match&&items[Number(match[1])])saveAnswer(items[Number(match[1])],match[2]);});});
    }
    async function loadAnswers(t){
      var result=await request(null,'/api/dashboard/assistant-snapshot-answers?snapshot_id='+encodeURIComponent(view.receipt_id)+'&latest_only=1&limit=1000');
      if(!alive(t))return;
      if(result.response.status===401||result.response.status===403){view=null;answerRows.clear();notes.clear();options.onUnauthorized();return;}
      if(!result.response.ok)throw Error();
      answerRows=new Map(desk.read(result.data,view).map(function(row){return [row.item_id,row];}));answerReady=true;answerUnknown=false;answerMessage='';
    }
    async function saveAnswer(item,choice){
      if(!active||!view||!answerReady||answerBusy||answerUnknown||busy)return;
      var t=ticket,input={snapshot_id:view.receipt_id,item_id:item.id,choice:choice,note:notes.get(item.id)||'',request_id:root.crypto.randomUUID()};
      answerBusy=true;answerMessage='Recording your answer...';draw();
      try{
        var result=await request({method:'POST',headers:{'Content-Type':'application/json','X-WOS-Assistant-Answer':'1'},body:JSON.stringify(input)},'/api/dashboard/assistant-snapshot-answers');
        if(!alive(t))return;
        if(result.response.status===401||result.response.status===403&&result.data.code!=='assistant_answer_origin_required'){view=null;answerRows.clear();notes.clear();options.onUnauthorized();return;}
        if(!result.response.ok){answerUnknown=true;answerMessage=result.response.status===409?'This file or answer changed. Refresh before choosing again.':'The answer could not be verified. Refresh before choosing again.';return;}
        var row=desk.saved(result.data,view,input);answerRows.set(row.item_id,row);answerMessage='Answer recorded.';
      }catch(_){if(alive(t)){answerUnknown=true;answerMessage='The answer may be recorded. Refresh before choosing again.';}}
      finally{if(alive(t)&&view){answerBusy=false;draw();var index=desk.items(view).findIndex(function(row){return row.id===item.id;}),focus=deskTab==='desk'?host.querySelector('[data-decision-choice="'+index+':'+choice+'"]'):host.querySelector('#decision-tab-'+deskTab);if(!focus||focus.disabled)focus=host.querySelector('#assistant-refresh');if(focus)focus.focus();}else answerBusy=false;}
    }
    async function copyText(index){var t=ticket,row=view&&view.texts[index];if(!row)return;try{if(!root.navigator.clipboard||typeof root.navigator.clipboard.writeText!=='function')throw Error();await root.navigator.clipboard.writeText(row.text);if(alive(t))status('Text copied. Nothing was sent.');}catch(_){if(alive(t))status('Text could not be copied. Nothing was sent.');}}
    function buyers(){
      var container=host.querySelector('[data-assistant-buyers]');if(!container||!view)return;
      var needle=query.trim().toLocaleLowerCase(),rows=view.buyers.filter(function(b){return !needle||[b.name,b.company||''].concat(b.areas).join(' ').toLocaleLowerCase().includes(needle);});
      container.innerHTML=rows.length?rows.map(function(b){return buyerRow(b,false);}).join(''):'<li class="ws-muted">No reported buyers match.</li>';
    }
    function detail(id){
      var d=view&&view.stages.flatMap(function(g){return g.deals;}).find(function(d){return d.id===id;});if(!d||!drawer)return;
      var body=host.querySelector('#assistant-detail [data-dialog-body]');
      var labels={ask:'Reported asking price',seller_number:'Reported seller number',our_offer:'Reported our offer',target:'Reported target',value_fixed:'Reported value after repairs',repairs:'Reported repairs',fee_estimate_low:'Fee estimate low',fee_estimate_high:'Fee estimate high'};
      body.innerHTML='<h3>'+c.escape(d.name)+'</h3><p>'+c.escape(stageNames[d.stage])+'</p>'+source(d.provenance)+'<p>'+c.escape(fee(d))+'</p><h4>People</h4><ul class="ws-list ws-assistant-rows">'+d.people.map(function(p){return '<li>'+person(p.name,p.role)+'<p>Phone: '+c.escape(p.phone||'Not reported')+'</p><p>Email: '+c.escape(p.email||'Not reported')+'</p>'+source(d.provenance)+'</li>';}).join('')+'</ul><h4>Reported numbers</h4><dl class="ws-detail">'+Object.keys(labels).map(function(key){return '<div><dt>'+labels[key]+'</dt><dd>'+c.escape(dollars(d.numbers[key]))+'</dd></div>';}).join('')+'<div><dt>Buyer price</dt><dd>'+c.escape(dollars(d.numbers.buyer_number.amount))+' · '+c.escape(d.numbers.buyer_number.buyer||'Buyer not reported')+'</dd></div></dl><h4>Next moves</h4><p>Seller: '+c.escape(d.next_seller||'Not reported')+'</p><p>Buyer: '+c.escape(d.next_buyer||'Not reported')+'</p><h4>Reported log</h4><ul class="ws-list ws-assistant-rows">'+d.log.map(function(e){return '<li>'+c.escape(stamp(e.at))+'<p>'+c.escape(e.text)+'</p>'+source(d.provenance)+'</li>';}).join('')+'</ul>';
      drawer.open();
    }
    async function storageKey(row){if(typeof viewerScope!=='string'||!/^[a-f0-9]{64}$/.test(viewerScope))throw Error('actor_required');return 'wos-assistant-sent:'+await digest(new TextEncoder().encode(JSON.stringify([viewerScope,row.device_key])));}
    async function restoreChecks(t){
      if(!view)return;var rows=view.texts.slice();
      for(var row of rows){try{var key=await storageKey(row);if(!alive(t))return;if(root.localStorage.getItem(key)==='1')checks.add(row.device_key);}catch(_){} }
    }
    async function mark(box){var t=ticket,row=view&&view.texts[Number(box.dataset.assistantCheck)],checked=box.checked;if(!row)return;var version=(markVersions.get(row.device_key)||0)+1;markVersions.set(row.device_key,version);function owned(){return alive(t)&&markVersions.get(row.device_key)===version;}try{var key=await storageKey(row);if(!owned())return;if(checked)root.localStorage.setItem(key,'1');else root.localStorage.removeItem(key);if(checked)checks.add(row.device_key);else checks.delete(row.device_key);}catch(_){if(owned()){box.checked=checks.has(row.device_key);status('This device could not save the check. No message was sent.');}}}
    async function refresh(expected){
      if(!active||busy&&!expected||answerBusy||handoff.busy())return;var previousSource=view&&view.receipt_id,t=++ticket;reading=true;view=null;answerRows.clear();answerReady=false;answerUnknown=false;answerMessage='';checks.clear();markVersions.clear();selected=null;draw();
      try{
        var result=await request(),response=result.response;
        if(!alive(t))return;if(response.status===401||response.status===403){options.onUnauthorized();return;}if(!response.ok)throw Error();
        var data=result.data;if(!alive(t))return;
        var masked=data.v3_requires_signed_session===true&&data.latest===null&&data.capabilities?.can_import===false;
        if(data.ok!==true||data.capabilities?.can_import!==true&&!masked||data.capabilities.schema!=='wos-assistant-snapshot'||data.capabilities.version!==1||data.capabilities.max_bytes!==1048576||typeof data.viewer_scope!=='string'||!/^[a-f0-9]{64}$/.test(data.viewer_scope))throw Error();
        var next=data.latest?.snapshot.version===3?root.WOSAssistantFollowUp.read(data,model):model.project(data.latest,{today:typeof options.today==='function'?options.today():undefined});if(expected&&(!next||next.receipt_id!==expected.id||next.file_sha256!==expected.sha||next.filename!==expected.filename))throw Error();
        view=next;viewerScope=data.viewer_scope;canImport=data.capabilities.can_import===true;canImportV3=data.capabilities.can_import_v3===true;loaded=true;uncertain=false;reading=false;message=expected?'Assistant file imported.':data.v3_requires_signed_session===true?'A signed admin session is required to view the current owner-lead file.':view?'':'No file imported yet.';
        if(!view||view.receipt_id!==previousSource)notes.clear();
        if(view&&view.decision_desk){draw();try{await loadAnswers(t);}catch(_){if(alive(t)){answerReady=false;answerMessage='Recorded answers are unavailable. Refresh to try again.';}}if(!alive(t)||!view)return;}
        if(!view?.follow_up_v3)await restoreChecks(t);if(alive(t)){draw();if(typeof options.onReady==='function')options.onReady();}
      }catch(_){if(!alive(t))return;reading=false;canImport=false;loaded=false;view=null;message=expected?'The import may be saved, but the sheet could not be verified. Refresh before importing again.':'Assistant data is unavailable. Refresh to try again.';draw();if(typeof options.onReady==='function')options.onReady();}
    }
    async function upload(){
      if(!active||busy||answerBusy||handoff.busy()||handoff.pending()||uncertain||!selected||!canImport)return;
      var file=selected,t=++ticket;busy=true;actionsDisabled();status('Importing assistant file...');
      try{
        if(!file.size||file.size>1048576){status('Choose an assistant JSON file smaller than 1 MB.');return;}
        if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/.test(file.name)||file.name.includes('..')){status('Use a simple JSON filename without folders.');return;}
        var bytes=await file.arrayBuffer();if(!alive(t))return;var v3=false;if(canImportV3){try{v3=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).version===3;}catch(_){}}var expectedHash=await digest(bytes);if(!alive(t))return;var requestId=root.crypto.randomUUID();
        uncertain=true;
        var result=await request({method:'POST',headers:Object.assign({'Content-Type':'application/octet-stream','X-WOS-Assistant-Import':'1','X-WOS-Assistant-Filename':file.name,'X-WOS-Assistant-Request':requestId},v3?{'X-WOS-Assistant-Version':'3'}:{}),body:bytes}),response=result.response;bytes=null;
        if(!alive(t))return;if(response.status===401){options.onUnauthorized();return;}
        var data=result.data;if(!alive(t))return;
        if(response.status===403&&data.code!=='assistant_snapshot_origin_required'){options.onUnauthorized();return;}
        if(!response.ok){if(response.status>=500)throw Error();uncertain=false;var code=typeof data.code==='string'?data.code.replace(/^assistant_snapshot_/,''):'';status(rejection[code]||'The file was rejected. Ask for a corrected assistant file.');return;}
        if(data.ok!==true||typeof data.id!=='string'||!/^[a-f0-9]{64}$/.test(data.id)||data.file_sha256!==expectedHash)throw Error();
        busy=false;selected=null;await refresh({id:data.id,sha:expectedHash,filename:file.name});
      }catch(_){if(alive(t)){uncertain=true;selected=null;status('The import outcome is unknown. Refresh before importing again.');}}
      finally{if(active){busy=false;actionsDisabled();}}
    }
    draw();
    return {refresh:refresh,destroy:function(){active=false;++ticket;handoff.destroy();controllers.forEach(function(controller){controller.abort();});controllers.clear();view=null;viewerScope=null;selected=null;checks.clear();markVersions.clear();answerRows.clear();notes.clear();if(drawer)drawer.close();if(buyerDrawer)buyerDrawer.close();host.replaceChildren();}};
  }
  root.WOSAssistantSheet={create:create,createHandoff:createHandoff};
})(window);

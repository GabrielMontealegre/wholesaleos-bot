'use strict';
const records=require('./record-activity');
const money=require('./assistant-money-evidence');
const reports=require('./pipeline-reports');
const matchProfit=require('../deals/match-profit');
const deals=require('../deals/reviewed-deals');
const jv=require('../deals/jv-workflow');
const COLLECTIONS={lead:'leads',deal:'reviewed_deals',buyer:'buyers',match:'record_matches'};
function projectRows(rows,store,{now,receipt,operatorId,canReadMoney}) {
  const authorized=canReadMoney===true&&typeof operatorId==='string'&&operatorId&&Array.isArray(store.users)&&store.users.filter(u=>u&&u.id===operatorId&&u.role==='admin').length===1;
  let reportView,profit;
  function estimates(record,ref) {
    try {
      if(!reportView){reportView=reports.project(store,{now});profit=matchProfit.build(store,{now});}
      const evaluation=deals.evaluate(record,store.buyers,now);
      const items=reportView.items.filter(item=>item.target.kind==='deal'&&item.target.id===record.id&&item.target.ref===ref&&item.buyer&&!item.address_withheld&&item.group!=='closed');
      return items.flatMap(item=>{
        const buyers=(store.buyers||[]).filter(b=>b&&b.id===item.buyer.id);
        const candidates=evaluation.matches.filter(candidate=>candidate.id===item.buyer.id);
        if(buyers.length!==1||records.reference(buyers[0])!==item.buyer.ref||candidates.length!==1)return [];
        return [{deal_id:record.id,record_ref:ref,buyer_id:item.buyer.id,buyer_ref:item.buyer.ref,profit:profit.forMatch(record,candidates[0],evaluation)}];
      });
    } catch(_){return null;}
  }
  return rows.map(row=>{
    const target=row.contact_readiness?.record,ref=row.property.record_binding?.record_ref;
    const found=authorized&&target&&target.record_ref===ref?(store[COLLECTIONS[target.kind]]||[]).filter(r=>r&&records.reference(r)===ref):[];
    const record=found.length===1?found[0]:null;
    const binding={operator_id:receipt.operator_id,receipt_id:receipt.id,row_key:row.canonical_ref,exported_at:receipt.snapshot.exported_at,
      current:!!record,unique:!!record,kind:target?.kind||null,record_id:record?.id||null,record_ref:ref||null};
    const visible=record&&target.kind==='deal'&&record.deal_kind==='jv'?jv.view(record,now).full_package_evidence_ready===true:true;
    return money.project({row,binding,canonical:record?{kind:target.kind,record,visible}:null,
      matchProfit:authorized&&record&&visible&&target.kind==='deal'?estimates(record,ref):null,actor:{id:operatorId,canReadMoney:authorized===true},now});
  });
}
module.exports={projectRows};

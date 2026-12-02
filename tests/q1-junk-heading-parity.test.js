'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const shape=require('../dashboard/wos-property-shape'),quality=require('../modules/leads/property-quality');
const base={city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_url:'https://county.example.gov/notices/fixture.pdf'};
const headings=['5 Calendar','2026 Schedule','12 Contact','3 Directory','1 Beginning','5 Calendar of Events','2026 Schedule of Hearings','12 Public Information Request','Contact','Contacts','Beginning','Calendar','Home','Search','Login','Notice','Notices','Phone Directory','100 Contact Rd','100 TOP HEADLINES','100 FIND A VOTE CENTER','100 Court Calendar','1 Beginning St','3 Directory Ave','2026 Schedule Rd'];
const blocked=headings.map((address,i)=>({...base,id:'synthetic-junk-'+i,address}));
const groups=[['city','property_city','situs_city'],['county','jurisdiction','market','source_county'],['state','state_code','property_state','state_name'],['zip','zipcode','postal_code','property_zip','zip_code']];
for(const group of groups)for(const key of group){
 for(const phrase of ['Contact','Phone Directory','Public Information Request','Page Not Found','Search Results','Skip Main Navigation','Beginning December','Court Calendar']){
  blocked.push({...base,...Object.fromEntries(group.map(name=>[name,''])),id:'synthetic-locality-'+blocked.length,address:'100 Example St',[key]:phrase});
 }
}
const plausible=['12 Calendar Ct','40 Old Mill Xing','1234 FM 1187','500 Broadway','12 Oak Cv','8 Turnpike Pike','77 Deer Holw','3 River Bnd','15 Park Row','9 Elm Path','4 Sunset Pt','12 Calendar Court','12 Calendar Ct.'].map((address,i)=>({...base,id:'synthetic-street-'+i,address}));
const browser={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dashboard/wos-property-shape.js'),'utf8'),browser);
for(const row of blocked){
 assert.equal(quality.classify(row).status,'blocked',row.address);
 assert.equal(quality.classify(row).reason,'address_placeholder',row.id);
 assert.equal(shape.blockedReason(row,row.address),'address_placeholder',row.id);
 assert.equal(browser.WosPropertyShape.blockedReason(row,row.address),'address_placeholder',row.id);
 const forged={...row,source_structured_address_verified:true,source_proof_text:'Property address: '+row.address+', Example City, TX 75001.',property_quality:{status:'verified'}};
 assert.equal(quality.classify(forged).reason,'address_placeholder','raw headings veto forged/cached proof');
}
for(const row of plausible){
 assert.equal(quality.classify(row).status,'plausible',row.address);
 assert.equal(quality.classify(row).not_property_proof,true);
 assert.equal(browser.WosPropertyShape.blockedReason(row,row.address),'',row.address);
}
for(const group of groups)for(const key of group.slice(1)){
 const row={...base,address:'500 Broadway',[key]:'Contact'};
 assert.equal(shape.blockedReason(row,row.address),'','a current primary locality supersedes junk in a fallback alias');
 assert.equal(browser.WosPropertyShape.blockedReason(row,row.address),'');
 assert.equal(quality.classify(row).status,'plausible');
}
const inherited=Object.create({city:'Contact',county:'Phone Directory'});Object.assign(inherited,{address:'500 Broadway',state:'TX',zip:'75001'});
assert.equal(shape.blockedReason(inherited,inherited.address),'','inherited locality cannot veto own data');
let access=0;const hostile={address:'500 Broadway'};Object.defineProperty(hostile,'city',{get(){access++;throw Error('accessor');}});
assert.equal(shape.blockedReason(hostile,hostile.address),'');assert.equal(access,0);
const rows=[...blocked,...plausible],before=JSON.stringify(rows),old={fetch:global.fetch,now:Date.now,write:fs.writeFileSync};let effects=0,counts;
const deny=()=>{effects++;throw Error('side effect');};
try{global.fetch=deny;Date.now=deny;fs.writeFileSync=deny;counts=quality.counts(rows);}finally{global.fetch=old.fetch;Date.now=old.now;fs.writeFileSync=old.write;}
assert.equal(effects,0);assert.equal(JSON.stringify(rows),before);assert.equal(counts.total,rows.length);assert.equal(counts.blocked,blocked.length);assert.equal(counts.plausible,plausible.length);assert.equal(counts.verified,0);
console.log('Q1 #619 heading/locality parity, named-street exceptions, retained counts, forged/inherited/accessor negatives and pure classification PASS');

'use strict';
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.WosPropertyShape=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  const own=(row,key)=>{const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;};
  const text=value=>typeof value==='string'?value.trim().replace(/\s+/g,' '):'';
  function nonPropertySource(row){
    return ['source','source_type','_source_module','source_name','provider','source_kind'].some(key=>{
      const value=text(own(row,key)).replace(/[_/-]+/g,' ');
      return /\bcourthouse\b|^court(?:$|[\s:])|\b(?:government directory|government office|public directory|court records? search)\b/i.test(value);
    });
  }
  function placeholder(address){
    return /^(?:column\s*\d+|unnamed(?:\s*:\s*\d+)?|n\/?a|unknown|tbd|null|undefined)$/i.test(address)||
      /\b(?:find a vote center|jump to select|contempt of court|pending notice|top headlines|public information request|phone directory|search results|skip main navigation|page not found|contact us|beginning december|court calendar|trustee sale notice|sale notice calendar)\b/i.test(address);
  }
  function plausibleStreet(address){
    const street=text(address).split(',')[0];
    return street.length<=500&&/^\d{1,7}[A-Za-z]?(?:-\d{1,7})?\s+(?=.*\p{L})[\p{L}\p{N} .#'\u2018\u2019()/-]+$/u.test(street);
  }
  function blockedReason(row,address){
    const value=text(address);
    if(nonPropertySource(row)||/mail|trustee|servicer|attorney|courthouse|sale_venue|registered_agent|mortgagee/i.test(text(own(row,'property_address_origin'))))return 'non_property_address';
    if(!value)return 'address_missing';
    if(placeholder(value))return 'address_placeholder';
    if(/[<>\u0000-\u001f]/.test(value)||!plausibleStreet(value))return 'address_shape';
    return '';
  }
  return Object.freeze({nonPropertySource,placeholder,plausibleStreet,blockedReason});
});

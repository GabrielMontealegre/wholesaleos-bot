'use strict';
(function(root){
 const profiles=[
  {key:'atlanta_fulton',label:'Atlanta / Fulton, GA',city:'Atlanta',county:'Fulton',state:'GA',source_ids:['ga_fulton_tax_sale_www_fcsoga_org','ga_fulton_code_case_www_atlantapd_org']},
  {key:'atlanta_dekalb',label:'Atlanta / DeKalb, GA',city:'Atlanta',county:'DeKalb',state:'GA',source_ids:['ga_dekalb_tax_sale_publicaccess_dekalbtaxga_gov','ga_dekalb_lis_pendens_deeds_dekalbcountyga_gov','ga_dekalb_tax_delinquent_dekalbtaxga_gov','ga_dekalb_code_case_gis_dekalbcountyga_gov','ga_dekalb_foreclosure_notice_dekalblegalnotices_com']},
  {key:'atlanta_clayton',label:'Atlanta / Clayton, GA',city:'Atlanta',county:'Clayton',state:'GA',source_ids:['ga_clayton_tax_sale_publicaccess_claytoncountyga_gov','ga_clayton_lis_pendens_www_claytoncountyga_gov']},
  {key:'atlanta_gwinnett',label:'Atlanta / Gwinnett, GA',city:'Atlanta',county:'Gwinnett',state:'GA',source_ids:['ga_gwinnett_tax_sale_www_gwinnetttaxcommissioner_com','ga_gwinnett_tax_delinquent_www_gwinnetttaxcommissioner_com','ga_gwinnett_land_bank_services3_arcgis_com','ga_gwinnett_foreclosure_notice_gwinnettcourts_com','ga_gwinnett_probate_gwinnettcourts_com']},
  {key:'atlanta_cobb',label:'Atlanta / Cobb, GA',city:'Atlanta',county:'Cobb',state:'GA',source_ids:['ga_cobb_tax_delinquent_cms9files_revize_com','ga_cobb_tax_sale_www_cobbtax_gov','ga_cobb_trustee_sale_www_cobbsheriff_org','ga_cobb_probate_probateonline_cobbcounty_gov','ga_cobb_code_case_gis_cobbcounty_org']},
  {key:'charlotte_mecklenburg',label:'Charlotte / Mecklenburg, NC',city:'Charlotte',county:'Mecklenburg',state:'NC',source_ids:['nc_mecklenburg_tax_sale_meckags_mecklenburgcountync_gov','nc_mecklenburg_code_case_gis_charlottenc_gov','nc_mecklenburg_code_case_gis_charlottenc_gov_2','nc_mecklenburg_tax_delinquent_tax_mecknc_gov','nc_mecklenburg_lis_pendens_deeds_mecknc_gov']},
  {key:'charlotte_gaston',label:'Charlotte / Gaston, NC',city:'Charlotte',county:'Gaston',state:'NC',source_ids:['nc_gaston_tax_sale_www_gastongov_com','nc_gaston_lis_pendens_gastonnc_courthousecomputersystems_com']},
  {key:'charlotte_union',label:'Charlotte / Union, NC',city:'Charlotte',county:'Union',state:'NC',source_ids:['nc_union_tax_sale_www_unioncountync_gov','nc_union_tax_delinquent_unioncountync_gov']},
  {key:'charlotte_cabarrus',label:'Charlotte / Cabarrus, NC',city:'Charlotte',county:'Cabarrus',state:'NC',source_ids:['nc_cabarrus_tax_sale_foreclosures_cabarruscounty_us','nc_cabarrus_lis_pendens_www_cabarruscounty_us']},
  {key:'indianapolis_marion',label:'Indianapolis / Marion, IN',city:'Indianapolis',county:'Marion',state:'IN',source_ids:['in_marion_code_case_gis_indy_gov','in_marion_tax_sale_www_indy_gov','in_marion_tax_sale_xmaps_indy_gov','in_marion_land_bank_renewindianapolis_org','in_marion_lis_pendens_public_courts_in_gov']}
 ];
 const result=Object.freeze(profiles.map(profile=>Object.freeze({...profile,source_ids:Object.freeze(profile.source_ids),review_only:true})));
 if(typeof module==='object'&&module.exports)module.exports=result;
 else root.WOSSourceMarketProfiles=result;
})(typeof window==='object'?window:globalThis);

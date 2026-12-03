'use strict';
module.exports=function({requireSignedAdmin,limiter}){
 return function(req,res,next){
  if(req.path!=='/'||!Object.hasOwn(req.query||{},'workable_notice'))return next();
  res.set('Cache-Control','no-store');
  requireSignedAdmin(req,res,()=>{
   if(req.method!=='GET')return res.status(405).json({code:'NOTICE_REVIEW_READ_ONLY'});
   if(req.query.workable_notice!=='1')return res.status(400).json({code:'NOTICE_REVIEW_OPTION_INVALID'});
   if(req.get('transfer-encoding')||Number(req.get('content-length')||0)!==0)return res.status(400).json({code:'NOTICE_REVIEW_BODY_INVALID'});
   limiter(req,res,next);
  });
 };
};

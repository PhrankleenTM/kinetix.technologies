(function(root,factory){ if(typeof module==='object'&&module.exports) module.exports=factory(); else root.QuoteSchema=factory(); })(typeof globalThis!=='undefined'?globalThis:this,function(){
  const TYPES=[
    {value:'business',label:'Business / corporate website'},
    {value:'ecommerce',label:'E-commerce website'},
    {value:'portfolio',label:'Portfolio / personal brand'},
    {value:'landing',label:'Landing page / campaign'},
    {value:'webapp',label:'Web application / SaaS'},
    {value:'healthcare',label:'Clinic / hospital / healthcare'},
    {value:'erp',label:'ERP / CRM / internal tool'},
    {value:'other',label:'Other / not sure'}
  ];
  const BUDGETS=['Not sure, advise me','Under NGN 500,000','NGN 500,000 - 2,000,000','NGN 2,000,000 - 5,000,000','Above NGN 5,000,000'];
  const TIMELINES=['ASAP','2-4 weeks','1-2 months','3+ months','Flexible'];
  const yesNo=['Yes','No'];
  function baseFields(){
    return [
      {key:'full_name',label:'Full name',type:'text',required:true,step:'contact'},
      {key:'email',label:'Email address',type:'email',required:true,step:'contact'},
      {key:'phone',label:'Phone / WhatsApp',type:'text',required:false,step:'contact'},
      {key:'company',label:'Business / organisation',type:'text',required:false,step:'contact'},
      {key:'website_type',label:'What do you need?',type:'select',required:true,options:TYPES,step:'project'},
      {key:'project_goal',label:'Project goal',type:'textarea',required:true,step:'project',placeholder:'What should this project achieve?'},
      {key:'target_audience',label:'Target audience',type:'text',required:false,step:'project'},
      {key:'existing_website',label:'Do you have an existing website?',type:'select',required:true,options:yesNo.map(v=>({value:v,label:v})),step:'project'},
      {key:'existing_website_url',label:'Existing website URL',type:'text',required:false,step:'project',showIf:{field:'existing_website',equals:'Yes'}},
      {key:'pages_features',label:'Key pages/features needed',type:'textarea',required:true,step:'details',placeholder:'e.g. Home, About, Services, Contact, booking, payments...'},
      {key:'content_ready',label:'Is content ready (text/images)?',type:'select',required:true,options:[{value:'yes',label:'Yes, mostly ready'},{value:'partial',label:'Some of it is ready'},{value:'no',label:'I need help with content'}],step:'details'},
      {key:'integrations',label:'Integrations needed',type:'multiselect',required:false,options:['Payment gateway','CRM','Email marketing','Booking/calendar','Analytics','Chat/WhatsApp','Custom API','None'].map(v=>({value:v,label:v})),step:'details'},
      {key:'budget_range',label:'Budget range',type:'select',required:true,options:BUDGETS.map(v=>({value:v,label:v})),step:'timeline'},
      {key:'timeline',label:'Desired timeline',type:'select',required:true,options:TIMELINES.map(v=>({value:v,label:v})),step:'timeline'},
      {key:'additional_notes',label:'Anything else we should know?',type:'textarea',required:false,step:'timeline'}
    ];
  }
  function byType(type){
    const extra=[];
    if(type==='ecommerce') extra.push({key:'product_count',label:'Approx. number of products',type:'select',required:true,options:['1-20','21-100','101-500','500+'].map(v=>({value:v,label:v})),step:'details'});
    if(type==='healthcare') extra.push({key:'patient_features',label:'Patient-facing features',type:'multiselect',required:false,options:['Appointment booking','Patient portal','Forms/intake','Telehealth','Insurance info','None'].map(v=>({value:v,label:v})),step:'details'});
    if(type==='webapp'||type==='erp') extra.push({key:'user_roles',label:'User roles/permissions needed?',type:'textarea',required:true,step:'details',placeholder:'Describe roles like admin, staff, customer...'});
    if(type==='landing') extra.push({key:'campaign_goal',label:'Primary campaign goal',type:'select',required:true,options:['Lead generation','Product launch','Event registration','Ad campaign','Other'].map(v=>({value:v,label:v})),step:'details'});
    return extra;
  }
  function fieldsFor(values){ const t=values.website_type||values.websiteType||'business'; const all=baseFields().concat(byType(t)); return all.filter(f=>visible(f, {...values, website_type:t})); }
  function visible(field, values){ if(!field.showIf) return true; return String(values[field.showIf.field]||'')===String(field.showIf.equals); }
  function steps(){ return [{id:'contact',label:'Contact'},{id:'project',label:'Project'},{id:'details',label:'Details'},{id:'timeline',label:'Timeline & Budget'},{id:'review',label:'Review'}]; }
  function validate(values, opts={}){
    const errs={}; const fields=fieldsFor(values);
    for(const f of fields){
      const v=values[f.key];
      const empty = v==null || v==='' || (Array.isArray(v)&&v.length===0);
      if(f.required && empty) errs[f.key]=`${f.label} is required`;
      if(!empty && f.type==='email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))) errs[f.key]='Enter a valid email';
      if(!empty && f.key==='existing_website_url' && !/^https?:\/\//i.test(String(v))) errs[f.key]='URL must start with http:// or https://';
    }
    if(opts.requireContact){ ['full_name','email'].forEach(k=>{ if(!values[k]) errs[k]=errs[k]||'Required'; }); }
    return { valid:Object.keys(errs).length===0, errors:errs, fields };
  }
  return { TYPES, BUDGETS, TIMELINES, steps, fieldsFor, validate, visible };
});

import {recommend, searchKey} from './engine.js';

export function reviewedMatches(catalog, options, reviewedIds){
  const entries=recommend(catalog,options);
  if(!reviewedIds?.length)return entries;
  const allowed=new Set(reviewedIds);
  return entries.filter(item=>allowed.has(item.id));
}

export function closingSoon(items){
  return items.filter(({eligibilityResult:e})=>e.eligibility!=='ineligible'&&e.availability==='open'&&
    e.deadline.days!==null&&e.deadline.days<=14)
    .sort((a,b)=>a.eligibilityResult.deadline.days-b.eligibilityResult.deadline.days);
}

// Compare the same profile, time and selection so only the period filter changes.
export function closedCount(catalog, options, reviewedIds){
  const count=includeClosed=>reviewedMatches(catalog,{...options,includeClosed},reviewedIds).length;
  return count(true)-count(false);
}

export function availableExamples(catalog, profile, exclude=''){
  return ['장학금','일경험','멘토링','대출','생계','장학생'].filter(term=>
    searchKey(term)!==searchKey(exclude) && recommend(catalog,{profile,destination:term}).length
  ).slice(0,3);
}

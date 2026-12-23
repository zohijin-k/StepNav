import {provinceName, studentFacts, REGION_OPTIONS, regionalProfile} from './engine.js';

export function studentProfile(raw, guideEdition){
  // Only legacy Jeonbuk codes identify a province. "outside" cannot identify one.
  const oldRegion=REGION_OPTIONS.find(([code])=>code===raw.residence && code!=='outside');
  const province=Object.hasOwn(raw,'province')?raw.province:oldRegion?'전북특별자치도':'';
  const district=Object.hasOwn(raw,'province')?raw.district:oldRegion&&raw.residence!=='52000'?oldRegion[1]:'';
  const {age,employment}=regionalProfile(raw);
  const profile={schoolId:'national-students',...studentFacts(raw),
    enrollment:['enrolled','leave','graduate'].includes(raw.enrollment)?raw.enrollment:'',
    province:provinceName(province,district),
    age,employment,jobSeeking:raw.jobSeeking===true,interests:[]};
  profile.district=profile.province && typeof district==='string' && /^[가-힣 ]{1,24}$/.test(district)?district.trim():'';
  if(guideEdition){
    // Convert legacy free-text addresses without assuming an unconfigured visitor lives in Jeonbuk.
    const city=profile.district.replaceAll(' ','');
    const local=REGION_OPTIONS.find(([code,name])=>code!=='52000'&&code!=='outside'&&
      (city===name.slice(0,-1)||city.startsWith(name)));
    profile.residence=profile.province==='전북특별자치도'?local?.[0]||'52000':
      (profile.province||raw.residence==='outside'?'outside':'');
  }
  return profile;
}

// Keep unmappable values out of the active profile but preserve them on unrelated saves.
export function storedStudentProfile(profile, preservedProfile){
  const stored={...profile};
  for(const key of Object.keys(preservedProfile)){
    if(!Object.hasOwn(profile,key)||profile[key]===''||profile[key]==null)stored[key]=preservedProfile[key];
  }
  return stored;
}

export function formatBirthday(value){
  const text=value.normalize('NFKC').trim();
  // Keep unexpected input invalid instead of silently saving part of a pasted value.
  if(/[^0-9./\s-]/.test(text))return text;
  const digits=text.replace(/\D/g,'');
  if(digits.length>8)return text;
  return digits.replace(/^(\d{4})(\d{2})/, '$1.$2.').replace(/^(\d{4})(?!\.)/, '$1.');
}

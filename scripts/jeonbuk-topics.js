// Keep the map legend available before any policy or saved record loads.
export const guideTopics=[
  ['learning','일자리',125,['취업','창업','농업','면접']],
  ['academic','교육·직업훈련',54,['장학금','교육비','직업훈련']],
  ['campus','주거',53,['월세','전세','주택']],
  ['aid','금융·복지·문화',125,['생활비','저축','문화','건강']],
  ['activity','참여·기반',61,['청년센터','참여','공간']]
].map(([id,name,count,terms])=>({id,name,count,terms}));

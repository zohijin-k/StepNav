// Only used inside a disposable test checkout. No collected row or real approval.
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sources} from '../demo/rights.mjs';
import {sha256} from '../scripts/public-files.mjs';

// Pin the original authored edition for its isolation and tampering tests.
export function authoredRelease(dir) {
  writeFileSync(join(dir,'demo/release.json'),JSON.stringify({
    edition:'authored',basis:'StepNav 자체 작성 가상 예시',
    sha256:'2bc285e047d56f3a93fd6ccad3daa6c72325e4f4d13758044975a4a60921cd39'
  }));
  writeFileSync(join(dir,'demo/approvals.json'),'{}');
}

export function testRelease(dir, change=()=>{}) {
  const records=['S01','S04'].map((sourceId,i)=>({
    id:'welfare-'+String(i+1).repeat(16),sourceId,rights:{...sources[sourceId]},
    sourceHash:sha256('fixture-'+i),checkedAt:'2026-12-15',collectedAt:'2026-12-13T17:00:00.000Z',
    fields:{title:i?'테스트 일경험':'테스트 장학금',department:'테스트 기관',target:'대학생',
      eligibility:'거주 기준 별도 확인',benefit:'Unknown',documents:'Unknown',procedure:'Unknown',apply:'Unknown',
      period:i?'Unknown':'2026-12-01 ~ 2026-12-10',opensAt:i?'Unknown':'2026-12-01',deadline:i?'Unknown':'2026-12-10'}
  }));
  const approvals=Object.fromEntries(records.map(row=>[row.id,{status:'approved',sha256:sha256(JSON.stringify(row))}]));
  change(records,approvals);
  writeFileSync(join(dir,'demo/release.json'),JSON.stringify({edition:'public-sources',records}));
  writeFileSync(join(dir,'demo/approvals.json'),JSON.stringify(approvals));
  return records;
}

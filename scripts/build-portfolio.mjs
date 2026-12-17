import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {portfolio} from '../pipeline/portfolio.mjs';
import {readJson} from '../pipeline/state.mjs';

const out = 'dist/portfolio';
const approval = '.run/portfolio-approval.json';
// Never leave an older, potentially revoked portfolio available after a failed build.
rmSync(out,{force:true,recursive:true});
try {
  if (!existsSync(approval)) throw Error('로컬 수록 승인 기록이 없습니다 · '+approval);
  const data = portfolio(process.env.STEPNAV_CAPTURE_ROOT || '..',readJson(approval));
  const files = {
    'index.html':'web/portfolio/index.html', 'app.js':'web/portfolio/app.js',
    'style.css':'web/portfolio/style.css', 'lib/portfolio.js':'lib/portfolio.js',
    'favicon.svg':'favicon.svg', 'lib/engine.js':'lib/engine.js', 'lib/navigation.js':'lib/navigation.js'
  };
  for (const [file,src] of Object.entries(files)) {
    mkdirSync(dirname(join(out,file)),{recursive:true});
    writeFileSync(join(out,file),readFileSync(src));
  }
  writeFileSync(join(out,'policies.json'),JSON.stringify(data,null,2)+'\n');
  console.log('로컬 전용 · 온통청년 API '+data.programs.length+'건 · 정책브리핑 HTML 0건 · 대학 자료 0건 → '+out);
} catch (error) {
  rmSync(out,{force:true,recursive:true});
  const reason = error instanceof SyntaxError ? '입력 JSON 형식 오류' :
    error.code === 'ENOENT' ? '필수 원본 또는 정적 파일 누락' : error.message;
  console.error('포트폴리오 빌드 중단 · '+reason);
  process.exitCode = 1;
}

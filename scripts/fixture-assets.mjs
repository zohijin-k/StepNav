import {readFileSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {CHANGELOG_SCHEMA_VERSION, diffCatalogs} from '../lib/changelog.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function replace(source, marker, value) {
  const position = source.indexOf(marker);
  if (position < 0 || source.indexOf(marker, position + marker.length) >= 0) {
    throw Error('Fixture source marker missing or duplicated: ' + marker);
  }
  return source.replace(marker, value);
}

export function fixtureAssetBodies() {
  const catalogText = read('tests/fixtures/synthetic-catalog.json');
  const catalog = assertCatalog(JSON.parse(catalogText));
  const links = catalog.programs.flatMap(program => [program.source, program.apply, ...program.steps.map(step => step.url)]);
  links.push(...catalog.relations.map(relation => relation.source));
  if (catalog.dataset !== 'synthetic' || !catalog.schools.every(school => school.id.startsWith('synthetic-')) ||
      !catalog.programs.every(program => program.synthetic === true && program.id.startsWith('synthetic-')) ||
      !links.every(link => new URL(link).hostname === 'synthetic.invalid')) {
    throw Error('Fixture build requires the fictional catalog and reserved example URLs');
  }

  const html = replace(read('index.html'), '<body>',
    '<body><p role="status">StepNav 로컬 검증용 가상 데이터 · 실제 신청 불가</p>');
  const fixtureGuard = "if(data?.dataset!=='synthetic')throw new Error('Only synthetic data can be shown in fixture preview');";
  const app = replace(read('app.js'), [
    "const localReview=data?.dataset==='staging'&&location.hostname==='127.0.0.1'&&response.headers.get('X-StepNav-Review')==='1';",
    "  if(data?.dataset!=='operational'&&!localReview)throw new Error('Catalog is unavailable for this environment');"
  ].join('\n'), fixtureGuard);
  const fixtureApp = replace(app, "const storageKey='stepnav-v2';", "const storageKey='stepnav-fixture-v1';");
  const changelog = {
    schemaVersion:CHANGELOG_SCHEMA_VERSION,
    entries:[{
      dataVersion:catalog.dataVersion,
      previousVersion:null,
      recordedAt:catalog.updatedAt,
      basis:'자체 작성한 로컬 검증용 가상 자료',
      changes:diffCatalogs(null, catalog)
    }]
  };
  return {
    'index.html':html,
    'app.js':fixtureApp,
    'data/catalog.json':catalogText,
    'data/catalog-changelog.json':JSON.stringify(changelog) + '\n'
  };
}

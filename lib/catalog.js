// Executable catalog contract shared by the authoring pipeline, build and browser.
export const CATALOG_SCHEMA_VERSION = 3;
export const RELATION_TYPES = ['requires','status_effect','exclusive','benefit_limit','lead_time'];
export const DATASETS = ['operational','synthetic','staging'];
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isId = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isList = (value, validator) => Array.isArray(value) && value.every(validator);
const isUnique = values => new Set(values).size === values.length;
const profileDomains = {enrollment:['enrolled','leave','graduate'], year:['1','2','3','4','5']};

function requireField(condition, field) {
  if (!condition) throw new TypeError(`Invalid catalog field: ${field}`);
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function isBoundary(value) {
  return value == null || isDate(value) ||
    (typeof value === 'string' && isDate(value.slice(0,10)) &&
      /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) &&
      Number.isFinite(Date.parse(value)));
}

function isOfficialUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function assertEntities(value, field) {
  requireField(isList(value, item => isId(item?.id)) && value.length > 0, field);
  requireField(isUnique(value.map(item => item.id)), `${field}.id`);
}

export function assertCatalog(catalog, {publicDemo=false} = {}) {
  requireField(catalog?.schemaVersion === CATALOG_SCHEMA_VERSION, 'schemaVersion');
  requireField(typeof catalog.dataVersion === 'string' && /^\d{4}-\d{2}-\d{2}\.[a-f0-9]{12}$/.test(catalog.dataVersion), 'dataVersion');
  requireField(isDate(catalog.updatedAt), 'updatedAt');
  for (const group of ['schools','categories','programs']) assertEntities(catalog[group], group);

  const schools = new Map(catalog.schools.map(school => [school.id,school]));
  const categories = new Set(catalog.categories.map(category => category.id));
  for (const school of catalog.schools) {
    const options = school.profileFields?.major?.options ?? [];
    requireField(isText(school.name) && isText(school.shortName), `${school.id}.name`);
    requireField(isList(options, option => Array.isArray(option) && option.length === 2 &&
      (option[0] === '' || isId(option[0])) && isText(option[1])) &&
      isUnique(options.map(([value]) => value)), `${school.id}.major.options`);
  }
  for (const category of catalog.categories) {
    requireField(isText(category.name) && isList(category.terms, isText), `${category.id}.terms`);
  }
  for (const program of catalog.programs) {
    const context = program.id;
    const school = schools.get(program.schoolId);
    requireField(school && categories.has(program.category), `${context}.schoolId/category`);
    // Welfare Data Pipeline (Phase 3): reviewed retirement and published route revisions.
    requireField(program.retired === undefined || typeof program.retired === 'boolean', `${context}.retired`);
    requireField(program.routeVersion === undefined || typeof program.routeVersion === 'string' && /^[a-f0-9]{16}$/.test(program.routeVersion), `${context}.routeVersion`);
    requireField(program.legacyStepCount === undefined || Number.isSafeInteger(program.legacyStepCount) && program.legacyStepCount > 0,
      `${context}.legacyStepCount`);
    requireField(['application','service','guide'].includes(program.kind), `${context}.kind`);
    for (const field of ['title','summary','publisher','benefit','eligibility','schedule','sourceSummary']) {
      requireField(isText(program[field]), `${context}.${field}`);
    }
    requireField(isOfficialUrl(program.source) && isOfficialUrl(program.apply) &&
      isDate(program.checkedAt) && program.checkedAt <= catalog.updatedAt, `${context}.source/checkedAt`);
    requireField(isBoundary(program.opensAt) && isBoundary(program.deadline), `${context}.period`);
    if (program.opensAt && program.deadline) {
      const start = Date.parse(program.opensAt.includes('T') ? program.opensAt : program.opensAt + 'T00:00:00+09:00');
      const end = Date.parse(program.deadline.includes('T') ? program.deadline : program.deadline + 'T23:59:59.999+09:00');
      requireField(start <= end, `${context}.period`);
    }
    if (program.policy !== undefined) {
      const policy = program.policy ?? {};
      const {age, residence, officialUrl} = policy;
      requireField(['campus','regional','national'].includes(policy.scope) &&
        ['annual-guide','notice','api-record'].includes(policy.documentType) &&
        ['agency','operator','livingArea','enrollment','year','major','employment','income','housing','overlap','applicationMethod','license','version']
          .every(field => isText(policy[field])) &&
        (age === 'Unknown' || age && Number.isInteger(age.min) && Number.isInteger(age.max) && age.min >= 0 && age.min <= age.max && age.max <= 120) &&
        (residence === 'Unknown' || isList(residence, code => typeof code === 'string' && /^\d{5}$/.test(code)) && residence.length > 0) &&
        (officialUrl === 'Unknown' || isOfficialUrl(officialUrl)) && isOfficialUrl(policy.termsUrl), `${context}.policy`);
    }
    if (program.welfare !== undefined) {
      const {fields, references, releaseId, collectedAt} = program.welfare ?? {};
      requireField(program.welfare?.periodKind===undefined || ['reference','campus'].includes(program.welfare.periodKind), `${context}.welfare.periodKind`);
      requireField(fields && ['title','target','eligibility','period','benefit','documents','procedure','department','apply','opensAt','deadline']
        .every(field => isText(fields[field])) && (fields.apply === 'Unknown' || isOfficialUrl(fields.apply)) &&
        isText(releaseId) && isText(collectedAt) && Number.isFinite(Date.parse(collectedAt)) &&
        (references === undefined || isList(references,isOfficialUrl)), `${context}.welfare`);
    }
    requireField(program.documents === undefined || isList(program.documents, isText), `${context}.documents`);
    requireField(isList(program.tags, isText), `${context}.tags`);
    requireField(Array.isArray(program.rules) && (program.reviewNote == null || isText(program.reviewNote)), `${context}.rules/reviewNote`);
    const domains = {...profileDomains, major:(school.profileFields?.major?.options ?? []).map(([value]) => value).filter(Boolean)};
    for (const rule of program.rules) {
      const domain = Object.hasOwn(domains, rule?.field) ? domains[rule.field] : null;
      const groups = [rule?.allowed,rule?.excluded,rule?.uncertain ?? []];
      requireField(domain && groups.every(group => isList(group, value => domain.includes(value))) &&
        isUnique(groups.flat()) && ['question','pass','fail'].every(field => isText(rule[field])),
        `${context}.rules.${rule?.field}`);
    }
    assertEntities(program.steps, `${context}.steps`);
    for (const step of program.steps) {
      requireField(isText(step.title) && isText(step.description) && isText(step.linkLabel) &&
        isOfficialUrl(step.url) && isList(step.checklist, isText), `${context}.steps.${step.id}`);
    }
  }
  assertRelations(catalog, {publicDemo});
  return catalog;
}

// Verification fixtures and operational data must never mix: synthetic IDs are rejected in operational catalogs.
const syntheticId = value => typeof value === 'string' && value.startsWith('synthetic-');

/** Cross-program relations. Each one cites an official source; `unknown` means not confirmed by that source. */
export function assertRelations(catalog, {publicDemo=false} = {}) {
  requireField(DATASETS.includes(catalog.dataset) || (publicDemo && catalog.dataset === 'public-demo' && catalog.demo === true), 'dataset');
  const realPolicies = catalog.dataset !== 'synthetic';
  if (realPolicies) {
    requireField(!catalog.schools.some(s => syntheticId(s.id)) && !catalog.programs.some(p => syntheticId(p.id) || p.synthetic), 'dataset.synthetic');
  }
  const relations = catalog.relations ?? [];
  requireField(Array.isArray(relations), 'relations');
  requireField(isUnique(relations.map(r => r?.id)), 'relations.id');
  const programs = new Map(catalog.programs.map(p => [p.id,p]));
  const sameSchool = ids => ids.every(id => programs.has(id)) && new Set(ids.map(id => programs.get(id).schoolId)).size === 1;
  const confirmedEdges = new Map();
  for (const relation of relations) {
    const context = `relations.${relation?.id}`;
    requireField(isId(relation?.id) && RELATION_TYPES.includes(relation.type) && ['confirmed','unknown'].includes(relation.certainty), context);
    requireField(isOfficialUrl(relation.source) && isText(relation.evidence) && isDate(relation.checkedAt) &&
      relation.checkedAt <= catalog.updatedAt, `${context}.source`);
    if (realPolicies) requireField(!syntheticId(relation.id) && !relation.synthetic, `${context}.synthetic`);
    requireField(relation.note == null || isText(relation.note), `${context}.note`);
    switch (relation.type) {
      case 'requires':
        requireField(relation.from !== relation.to && sameSchool([relation.from,relation.to]), context);
        if (relation.certainty === 'confirmed') {
          if (!confirmedEdges.has(relation.from)) confirmedEdges.set(relation.from, []);
          confirmedEdges.get(relation.from).push(relation.to);
        }
        break;
      case 'status_effect': {
        const school = catalog.schools.find(s => s.id === programs.get(relation.program)?.schoolId);
        const domain = {...profileDomains, major:(school?.profileFields?.major?.options ?? []).map(([value]) => value).filter(Boolean)}[relation.field];
        requireField(sameSchool([relation.program]) && domain?.includes(relation.value) && relation.when === 'official_approval', context);
        break;
      }
      case 'exclusive':
      case 'benefit_limit':
        requireField(isList(relation.programs, isId) && relation.programs.length >= 2 && isUnique(relation.programs) &&
          sameSchool(relation.programs) && (relation.type === 'exclusive' || (isText(relation.note) && isText(relation.title))), context);
        break;
      case 'lead_time':
        requireField(sameSchool([relation.program]) && Number.isInteger(relation.minDays) && relation.minDays >= 0 && relation.minDays <= 60, context);
        break;
    }
  }
  // Operational data may not contain a confirmed dependency cycle; the router still detects cycles in other data.
  if (realPolicies) {
    const state = new Map();
    const visit = id => {
      state.set(id, 'open');
      for (const next of confirmedEdges.get(id) ?? []) {
        requireField(state.get(next) !== 'open', 'relations.cycle');
        if (!state.has(next)) visit(next);
      }
      state.set(id, 'done');
    };
    for (const id of confirmedEdges.keys()) if (!state.has(id)) visit(id);
  }
  return catalog;
}

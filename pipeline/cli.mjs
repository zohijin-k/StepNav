import {existsSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {join, resolve} from 'node:path';
import {Collector} from './collector.mjs';
import {officialApply} from './html.mjs';
import {ingest, validateFields} from './ingest.mjs';
import {compileCatalog, reviewedChanges} from './publish.mjs';
import {readJson, readOriginal, withState, writeJson} from './state.mjs';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {manualCatalog, reviewedPath, catalogPath} from '../scripts/prepare-data.mjs';
import {appendChangelog, changelogPath} from '../scripts/catalog-changelog.mjs';

const commands = 'collect | list [--all] | show ID | approve ID --by NAME --note TEXT [--edit FILE] | reject ID --by NAME --note TEXT | revoke ID --by NAME --note TEXT | publish | verify';
const args = parseArgs({allowPositionals:true, options:{
  all:{type:'boolean'}, by:{type:'string'}, note:{type:'string'}, edit:{type:'string'},
  source:{type:'string'}
}});
const [command, id] = args.positionals;
const options = args.values;
const root = resolve('.run/welfare');
const print = value => console.log(JSON.stringify(value, null, 2));

function findProposal(state) {
  const proposal = state.proposals.find(item => item.id === id);
  if (!proposal) throw Error('Unknown proposal: ' + id);
  return proposal;
}

function verifyOriginal(state, proposal) {
  const observation = state.observations.find(item => item.id === proposal.observationId);
  if (!observation) throw Error('Missing official observation');
  if (observation.rawHash) readOriginal(root, observation.rawHash);
  return observation;
}

async function run(state) {
  switch (command) {
    case 'collect': {
      const config = readJson('data/pipeline/sources.json');
      if (options.source) {
        config.sources = config.sources.filter(source => source.kind === options.source);
        if (!config.sources.length) throw Error('No sources for requested kind');
      }
      const report = await ingest({state, root, seed:manualCatalog(), config, collector:new Collector(config), includeDiscovered:!options.source});
      print(report);
      if (!report.parsed) process.exitCode = 2;
      break;
    }
    case 'list':
      print(state.proposals.filter(item => options.all || !item.decision).map(item => ({
        id:item.id, programId:item.programId, title:item.fields?.title || item.before?.title,
        kinds:item.kinds, status:item.decision?.status || 'pending', createdAt:item.createdAt
      })));
      break;
    case 'show': {
      const proposal = findProposal(state);
      const observation = verifyOriginal(state, proposal);
      print({...proposal, observation, originalPath:observation.rawHash && join(root,'originals',observation.rawHash)});
      break;
    }
    case 'approve':
    case 'reject': {
      const proposal = findProposal(state);
      // A revoked approval may be approved again; every earlier decision stays in decisionHistory.
      const reapproval = command === 'approve' && proposal.decision?.status === 'revoked';
      if (proposal.decision && !reapproval) throw Error('Proposal already resolved: ' + proposal.decision.status);
      if (reapproval) proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision];
      const by = options.by?.trim(), note = options.note?.trim();
      if (!by || !note) throw Error('Review requires --by and --note');
      if (options.edit && (command !== 'approve' || proposal.status === 'removed')) throw Error('This decision cannot include edits');
      verifyOriginal(state,proposal);
      const edit = options.edit ? readJson(options.edit) : {};
      const allowed = ['fields','category','kind','summary','sourceSummary','reviewNote','rules','steps','tags','notice','references'];
      if (!edit || typeof edit !== 'object' || Array.isArray(edit) || Object.keys(edit).some(key => !allowed.includes(key))) {
        throw Error('Invalid review edit');
      }
      if (edit.references && (!Array.isArray(edit.references) || !edit.references.length ||
          edit.references.some(url => typeof url !== 'string' || officialApply(url) === 'Unknown'))) {
        throw Error('Invalid review reference');
      }
      const {fields, ...metadata} = edit;
      if (fields && (!proposal.fields || Object.keys(fields).some(key => !Object.hasOwn(proposal.fields,key)))) {
        throw Error('Unknown normalized field in review edit');
      }
      const normalized = proposal.fields && validateFields({...proposal.fields,...fields});
      proposal.decision = {status:command === 'approve' ? 'approved' : 'rejected', by, note,
        at:new Date().toISOString(), ...(fields ? {fields:normalized} : {}), ...(options.edit ? {edit:metadata} : {})};
      if (command === 'approve') compileCatalog(manualCatalog(), reviewedChanges(state));
      print(proposal.decision);
      break;
    }
    // Rollback of a published review: the approval is withdrawn with a reviewer and a reason, and the next
    // publish rebuilds the catalog without it. Nothing is deleted; the decision moves to decisionHistory.
    case 'revoke': {
      const proposal = findProposal(state);
      if (proposal.decision?.status !== 'approved') throw Error('Only an approved proposal can be revoked');
      const by = options.by?.trim(), note = options.note?.trim();
      if (!by || !note) throw Error('Revocation requires --by and --note');
      proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision];
      proposal.decision = {status:'revoked', by, note, at:new Date().toISOString()};
      compileCatalog(manualCatalog(), reviewedChanges(state));
      print(proposal.decision);
      break;
    }
    case 'publish': {
      const reviewed = reviewedChanges(state);
      const published = existsSync(reviewedPath) ? readJson(reviewedPath).changes : [];
      const approvedIds = new Set(reviewed.changes.map(entry => entry.id));
      const revokedIds = new Set(state.proposals.filter(item => item.decision?.status === 'revoked').map(item => item.id));
      const withdrawn = published.filter(entry => !approvedIds.has(entry.id));
      if (withdrawn.some(entry => !revokedIds.has(entry.id))) throw Error('Published decisions are missing from this state; restore the operator archive before publishing');
      const catalog = compileCatalog(manualCatalog(), reviewed);
      for (const proposal of state.proposals.filter(item => item.decision?.status === 'approved')) verifyOriginal(state,proposal);
      const previous = existsSync(catalogPath) ? readJson(catalogPath) : null;
      writeJson(reviewedPath, reviewed);
      writeJson(catalogPath, catalog);
      // Phase 5: every published version leaves a computed entry in the public change history.
      const history = appendChangelog(changelogPath, previous, catalog, {source:withdrawn.length ? 'pipeline-revoke' : 'pipeline-publish'});
      print({dataVersion:catalog.dataVersion, reviewed:reviewed.changes.length, revoked:withdrawn.length, programs:catalog.programs.filter(p => !p.retired).length, historyRecorded:Boolean(history)});
      break;
    }
    case 'verify': {
      const originals = new Set(state.observations.map(item => item.rawHash).filter(Boolean));
      for (const hash of originals) readOriginal(root, hash);
      const reviewed = reviewedChanges(state);
      const catalog = compileCatalog(manualCatalog(),reviewed);
      const published = readJson(catalogPath);
      const publishedVersion = published.dataVersion;
      const releaseMatches = publishedVersion === catalogVersion(published) && publishedVersion === catalog.dataVersion &&
        (!reviewed.changes.length && !existsSync(reviewedPath) || JSON.stringify(readJson(reviewedPath)) === JSON.stringify(reviewed));
      print({runs:state.runs.length, observations:state.observations.length, originals:originals.size,
        reviewed:reviewed.changes.length, candidateVersion:catalog.dataVersion, publishedVersion, releaseMatches});
      if (!releaseMatches) process.exitCode = 2;
      break;
    }
    default: throw Error('npm run welfare -- ' + commands);
  }
}

try { await withState(root,run); }
catch (error) { console.error(error.message); process.exitCode = 1; }

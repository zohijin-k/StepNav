// Review decisions on change candidates: approve, reject, revoke. Used by the operator CLI; every decision needs a
// reviewer and a note, and nothing is deleted — earlier decisions move to decisionHistory.
import {officialApply} from './html.mjs';
import {validateFields} from './ingest.mjs';
import {decide} from './policy.mjs';
import {compileCatalog, reviewedChanges} from './publish.mjs';
import {readOriginal} from './state.mjs';
import {validateCandidate} from './validate.mjs';

export const EDITABLE = Object.freeze(['fields','category','kind','summary','sourceSummary','reviewNote','rules','steps','tags','notice','references','scope']);

export function findProposal(state, id) {
  const proposal = state.proposals.find(item => item.id === id);
  if (!proposal) throw Error('Unknown proposal: ' + id);
  return proposal;
}

export function verifyOriginal(state, root, proposal) {
  const observation = state.observations.find(item => item.id === proposal.observationId);
  if (!observation) throw Error('Missing official observation');
  if (observation.rawHash) readOriginal(root, observation.rawHash);
  return observation;
}

/**
 * command: 'approve' | 'reject'. edit: the reviewer's corrections (same shape as the --edit file), or null.
 * An approval makes the candidate a publication target, so it is validated with the reviewer's edits applied
 * (Phase 8) and refused when validation fails. registry/policy/hosts are optional for archives without a registry.
 */
export function resolveProposal({state, root, seed, id, command, by, note, edit = null, registry = null, policy = null, hosts = [], now = new Date().toISOString()}) {
  if (!['approve','reject','hold'].includes(command)) throw Error('Unsupported review decision');
  const proposal = findProposal(state, id);
  // A revoked approval may be approved again; every earlier decision stays in decisionHistory.
  const reapproval = command === 'approve' && proposal.decision?.status === 'revoked';
  if (proposal.decision && !reapproval) throw Error('Proposal already resolved: ' + proposal.decision.status);
  by = by?.trim(); note = note?.trim();
  if (!by || !note) throw Error('Review requires --by and --note');
  if (edit && (command !== 'approve' || proposal.status === 'removed')) throw Error('This decision cannot include edits');
  verifyOriginal(state, root, proposal);
  if (command === 'hold') {
    const hold = {status:'held', by, note, at:now};
    proposal.hold = hold;
    (proposal.decisionHistory ||= []).push(hold);
    return hold;
  }
  const changes = edit ?? {};
  if (typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).some(key => !EDITABLE.includes(key))) {
    throw Error('Invalid review edit');
  }
  if (changes.references && (!Array.isArray(changes.references) || !changes.references.length ||
      changes.references.some(url => typeof url !== 'string' || officialApply(url) === 'Unknown'))) {
    throw Error('Invalid review reference');
  }
  if (changes.scope !== undefined && (proposal.details?.policy?.scope !== 'Unknown' ||
      !['regional','national'].includes(changes.scope))) throw Error('Invalid reviewed scope');
  const {fields, ...metadata} = changes;
  if (fields && (!proposal.fields || Object.keys(fields).some(key => !Object.hasOwn(proposal.fields,key)))) {
    throw Error('Unknown normalized field in review edit');
  }
  const normalized = proposal.fields && validateFields({...proposal.fields,...fields});
  const decision = {status:command === 'approve' ? 'approved' : 'rejected', by, note, at:now,
    ...(fields ? {fields:normalized} : {}), ...(edit ? {edit:metadata} : {})};
  if (command === 'approve') {
    const validation = validateCandidate({state, root, seed, proposal, registry, hosts, decision, now});
    proposal.validation = validation;
    if (!validation.ok) throw Error('Validation failed; the candidate was not approved:\n  ' + validation.errors.map(item => `[${item.code}] ${item.message}`).join('\n  '));
    if (policy) proposal.policy = decide(state, proposal, policy);
  }
  if (reapproval) proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision];
  const previous = proposal.decision;
  proposal.decision = decision;
  if (command === 'approve') {
    try { compileCatalog(seed, reviewedChanges(state)); }
    catch (error) { proposal.decision = previous; if (reapproval) proposal.decisionHistory.pop(); throw error; }
  }
  delete proposal.hold;
  return decision;
}

/** Withdraws a published approval. The next publication rebuilds the catalog without it. */
export function revokeProposal({state, seed, id, by, note, now = new Date().toISOString()}) {
  const proposal = findProposal(state, id);
  if (proposal.decision?.status !== 'approved') throw Error('Only an approved proposal can be revoked');
  by = by?.trim(); note = note?.trim();
  if (!by || !note) throw Error('Revocation requires --by and --note');
  proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision];
  proposal.decision = {status:'revoked', by, note, at:now};
  compileCatalog(seed, reviewedChanges(state));
  return proposal.decision;
}

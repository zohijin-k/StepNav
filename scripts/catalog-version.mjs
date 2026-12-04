import {createHash} from 'node:crypto';

export function catalogVersion(catalog) {
  const {dataVersion, ...content} = catalog;
  const fingerprint = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0,12);
  return `${content.updatedAt}.${fingerprint}`;
}

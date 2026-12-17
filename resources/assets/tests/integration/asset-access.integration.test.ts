import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTemporaryD1 } from '../../../../shared/testing/temporary-d1';
import { createProjectWithOwner } from '../../../projects/server/create-project';
import {
  deleteProjectAsset,
  getProjectAsset,
  listProjectAssets,
  renameProjectAsset,
  uploadProjectAsset,
} from '../../server/manage-assets';

const owner = { id: 'asset-owner-subject', email: 'owner@example.test' };
const other = { id: 'asset-other-subject', email: 'other@example.test' };
const unknown = { id: 'asset-unknown-subject', email: 'unknown@example.test' };

let database: D1Database;
let dispose: (() => Promise<void>) | undefined;

/** In-memory stand-in for the R2 bucket; the tests only need its storage calls. */
const objects = new Map<string, ArrayBuffer>();
const files = {
  async put(key: string, value: ArrayBuffer) { objects.set(key, value); },
  async get(key: string) { return objects.has(key) ? { body: objects.get(key) } : null; },
  async delete(key: string) { objects.delete(key); },
} as unknown as R2Bucket;

function png() {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(bytes.buffer).setUint32(16, 4);
  new DataView(bytes.buffer).setUint32(20, 4);
  return new File([bytes], 'retrato.png', { type: 'image/png' });
}

async function createProject(user: typeof owner) {
  const slug = `p-${crypto.randomUUID().slice(0, 8)}`;
  return (await createProjectWithOwner(database, user, { name: 'Proyecto', slug })).projectId;
}

let ownerProject: string;
let otherProject: string;
let assetId: string;

beforeAll(async () => {
  ({ database, dispose } = await createTemporaryD1());
  for (const [id, user] of [['owner-user', owner], ['other-user', other]] as const) {
    await database.prepare('INSERT INTO users (id, auth_subject, email) VALUES (?, ?, ?)').bind(id, user.id, user.email).run();
  }
  ownerProject = await createProject(owner);
  otherProject = await createProject(other);
  assetId = (await uploadProjectAsset(database, files, owner, ownerProject, png())).id;
});

afterAll(async () => {
  await dispose?.();
});

describe('asset access', () => {
  it.each([
    ['a member of another project', other],
    ['a user without a local account', unknown],
  ])('denies %s every operation on the project assets', async (_case, user) => {
    const denied = { code: 'project_access_denied' };
    await expect(listProjectAssets(database, files, user, ownerProject)).rejects.toMatchObject(denied);
    await expect(getProjectAsset(database, user, ownerProject, assetId)).rejects.toMatchObject(denied);
    await expect(renameProjectAsset(database, user, ownerProject, assetId, 'robada.png')).rejects.toMatchObject(denied);
    await expect(deleteProjectAsset(database, files, user, ownerProject, assetId)).rejects.toMatchObject(denied);
    await expect(uploadProjectAsset(database, files, user, ownerProject, png())).rejects.toMatchObject(denied);
  });

  it('does not reach an asset of another project through a project the user owns', async () => {
    expect(await getProjectAsset(database, other, otherProject, assetId)).toBeNull();
    expect(await renameProjectAsset(database, other, otherProject, assetId, 'robada.png')).toBeNull();
    expect(await deleteProjectAsset(database, files, other, otherProject, assetId)).toBeNull();
    expect(await listProjectAssets(database, files, other, otherProject)).toEqual([]);
  });

  it('leaves the asset untouched after the denied attempts', async () => {
    const asset = await getProjectAsset(database, owner, ownerProject, assetId);
    expect(asset).toMatchObject({ id: assetId, projectId: ownerProject, filename: 'retrato.png' });
    expect(objects.has(asset!.r2Key)).toBe(true);
    expect(await listProjectAssets(database, files, owner, ownerProject)).toHaveLength(1);
  });

  it('rejects a file whose bytes do not match its declared type without storing it', async () => {
    const before = objects.size;
    const disguised = new File(['<svg onload="alert(1)"></svg>'], 'foto.png', { type: 'image/png' });
    await expect(uploadProjectAsset(database, files, owner, ownerProject, disguised)).rejects.toMatchObject({ code: 'asset_invalid' });
    expect(objects.size).toBe(before);
    expect(await listProjectAssets(database, files, owner, ownerProject)).toHaveLength(1);
  });
});

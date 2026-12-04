/// <reference types="node" />
// animate（動畫製作的作品與角色）的 Security Rules 測試：需要 Firestore Emulator。
// 執行：npm run test:rules
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, type Firestore } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

const dbAs = (uid: string, token: Record<string, unknown> = {}) =>
  testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, ...token }).firestore() as unknown as Firestore;

const unverifiedDb = (uid: string) =>
  dbAs(uid, { email_verified: false, firebase: { sign_in_provider: 'password', identities: { email: [`${uid}@example.com`] } } });

async function seedUser(uid: string, disabled = false) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), {
      uid,
      email: `${uid}@example.com`,
      displayName: uid,
      photoURL: null,
      role: 'user',
      disabled,
      providers: ['google.com'],
      createdAt: Timestamp.fromDate(new Date('2024-01-01')),
      lastLoginAt: Timestamp.fromDate(new Date('2024-01-01')),
    });
  });
}

const data = (extra: Record<string, unknown> = {}) => ({ json: JSON.stringify([{ title: '雪球大戰' }]), updatedAt: serverTimestamp(), ...extra });
const ref = (db: Firestore, uid: string, kind = 'works') => doc(db, 'animate', uid, 'data', kind);

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-claude-flow',
    firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => {
  await testEnv?.cleanup();
});
beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedUser('alice');
  await seedUser('bob');
  await seedUser('carol', true);
});

describe('動畫製作的作品與角色', () => {
  it('本人可以存、讀、刪自己的作品與角色', async () => {
    const db = dbAs('alice');
    await assertSucceeds(setDoc(ref(db, 'alice', 'works'), data()));
    await assertSucceeds(setDoc(ref(db, 'alice', 'cast'), data()));
    await assertSucceeds(getDoc(ref(db, 'alice', 'works')));
    await assertSucceeds(setDoc(ref(db, 'alice', 'works'), data({ json: '[]' })));
    await assertSucceeds(deleteDoc(ref(db, 'alice', 'works')));
  });

  it('不能讀寫別人的資料', async () => {
    await assertSucceeds(setDoc(ref(dbAs('alice'), 'alice'), data()));
    await assertFails(getDoc(ref(dbAs('bob'), 'alice')));
    await assertFails(setDoc(ref(dbAs('bob'), 'alice'), data()));
    await assertFails(deleteDoc(ref(dbAs('bob'), 'alice')));
  });

  it('未登入、已停用、沒有使用者資料、未驗證信箱的帳號都不能存取', async () => {
    const anon = testEnv.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(setDoc(ref(anon, 'alice'), data()));
    await assertFails(setDoc(ref(dbAs('carol'), 'carol'), data()));
    await assertFails(setDoc(ref(dbAs('nobody'), 'nobody'), data()));
    await seedUser('dave');
    await assertFails(setDoc(ref(unverifiedDb('dave'), 'dave'), data()));
  });

  it('只能存 works 與 cast，欄位、大小、時間都要符合', async () => {
    const db = dbAs('alice');
    await assertFails(setDoc(ref(db, 'alice', 'other'), data()));
    await assertFails(setDoc(ref(db, 'alice'), data({ extra: 1 })));
    await assertFails(setDoc(ref(db, 'alice'), data({ json: '' })));
    await assertFails(setDoc(ref(db, 'alice'), data({ json: 'x'.repeat(300001) })));
    await assertFails(setDoc(ref(db, 'alice'), data({ updatedAt: Timestamp.fromDate(new Date('2020-01-01')) })));
  });
});

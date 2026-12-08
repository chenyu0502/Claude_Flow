/// <reference types="node" />
// animateVoiceUsage（台灣腔配音的每日用量）的 Security Rules 測試：需要 Firestore Emulator。
// 執行：npm run test:rules
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, increment, setDoc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;
const dbAs = (uid: string) => testEnv.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore() as unknown as Firestore;
const DAY = '2026-12-08';
const ref = (db: Firestore, id: string) => doc(db, 'animateVoiceUsage', id);

async function seedUser(uid: string, disabled = false) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), {
      uid, email: `${uid}@example.com`, displayName: uid, photoURL: null, role: 'user', disabled, providers: ['google.com'],
      createdAt: Timestamp.fromDate(new Date('2024-01-01')), lastLoginAt: Timestamp.fromDate(new Date('2024-01-01')),
    });
  });
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-claude-flow',
    firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => { await testEnv?.cleanup(); });
beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedUser('alice'); await seedUser('bob'); await seedUser('carol', true);
});

describe('animateVoiceUsage', () => {
  it('本人可以建立、讀取、往上加', async () => {
    const db = dbAs('alice');
    await assertSucceeds(setDoc(ref(db, `alice_${DAY}`), { uid: 'alice', day: DAY, chars: 30 }));
    await assertSucceeds(updateDoc(ref(db, `alice_${DAY}`), { chars: increment(20) }));
    await assertSucceeds(getDoc(ref(db, `alice_${DAY}`)));
  });
  it('不能減少、不能刪除', async () => {
    const db = dbAs('alice');
    await assertSucceeds(setDoc(ref(db, `alice_${DAY}`), { uid: 'alice', day: DAY, chars: 500 }));
    await assertFails(updateDoc(ref(db, `alice_${DAY}`), { chars: 0 }));
    await assertFails(updateDoc(ref(db, `alice_${DAY}`), { chars: increment(-100) }));
    await assertFails(deleteDoc(ref(db, `alice_${DAY}`)));
  });
  it('不能讀寫別人的、文件名稱要和內容一致、不能多欄位', async () => {
    await assertFails(setDoc(ref(dbAs('bob'), `alice_${DAY}`), { uid: 'alice', day: DAY, chars: 0 }));
    await assertFails(getDoc(ref(dbAs('bob'), `alice_${DAY}`)));
    await assertFails(setDoc(ref(dbAs('alice'), `alice_2026-12-09`), { uid: 'alice', day: DAY, chars: 0 }));
    await assertFails(setDoc(ref(dbAs('alice'), `alice_${DAY}`), { uid: 'alice', day: DAY, chars: 0, extra: 1 }));
    await assertFails(setDoc(ref(dbAs('alice'), `alice_${DAY}`), { uid: 'alice', day: DAY, chars: -5 }));
  });
  it('停用的帳號不能用', async () => {
    await assertFails(setDoc(ref(dbAs('carol'), `carol_${DAY}`), { uid: 'carol', day: DAY, chars: 1 }));
  });
});

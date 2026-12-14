/// <reference types="node" />
// publicTrips（旅遊規劃的免登入連結）的 Security Rules 測試：需要 Firestore Emulator。
// 執行：npm run test:rules
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

const dbAs = (uid: string, token: Record<string, unknown> = {}) =>
  testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, ...token }).firestore() as unknown as Firestore;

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

function trip(uid: string, extra: Record<string, unknown> = {}) {
  return {
    ownerUid: uid,
    ownerName: uid,
    title: '京都 5 日',
    json: JSON.stringify({ title: '京都 5 日', dayPlans: [] }),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

/** 以規則之外的身分建立 alice 的行程 t1 */
async function seedTrip(id = 't1', uid = 'alice') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'trips', id), {
      ...trip(uid),
      createdAt: Timestamp.fromDate(new Date('2026-01-01')),
      updatedAt: Timestamp.fromDate(new Date('2026-01-01')),
    });
  });
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-claude-flow',
    firestore: {
      rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});
afterAll(async () => {
  await testEnv?.cleanup();
});
beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedUser('alice');
  await seedUser('bob');
  await seedUser('carol', true); // 已停用
});

const anonDb = () => testEnv.unauthenticatedContext().firestore() as unknown as Firestore;

function pub(uid: string, tripId = 't1', extra: Record<string, unknown> = {}) {
  return {
    ownerUid: uid,
    ownerName: uid,
    tripId,
    title: '京都 5 日',
    json: JSON.stringify({ title: '京都 5 日', dayPlans: [] }),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

async function seedPublic(id = 'p1', uid = 'alice', tripId = 't1') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'publicTrips', id), {
      ...pub(uid, tripId),
      createdAt: Timestamp.fromDate(new Date('2026-01-01')),
      updatedAt: Timestamp.fromDate(new Date('2026-01-01')),
    });
  });
}

const newPubRef = (db: Firestore) => doc(collection(db, 'publicTrips'));

describe('建立免登入連結', () => {
  beforeEach(async () => {
    await seedTrip('t1', 'alice');
    await seedTrip('t2', 'bob');
  });

  it('行程的建立者可以替自己的行程開啟', async () => {
    await assertSucceeds(setDoc(newPubRef(dbAs('alice')), pub('alice', 't1')));
  });

  it('不能替別人的行程或不存在的行程開啟', async () => {
    await assertFails(setDoc(newPubRef(dbAs('alice')), pub('alice', 't2')));
    await assertFails(setDoc(newPubRef(dbAs('alice')), pub('alice', 'nope')));
    await assertFails(setDoc(newPubRef(dbAs('alice')), pub('bob', 't2')));
  });

  it('未登入、已停用的帳號不能開啟', async () => {
    await assertFails(setDoc(newPubRef(anonDb()), pub('alice', 't1')));
    await seedTrip('t3', 'carol');
    await assertFails(setDoc(newPubRef(dbAs('carol')), pub('carol', 't3')));
  });

  it('欄位、型別、長度與時間受限', async () => {
    const db = dbAs('alice');
    const past = Timestamp.fromDate(new Date('2020-01-01'));
    await assertFails(setDoc(newPubRef(db), pub('alice', 't1', { createdAt: past })));
    await assertFails(setDoc(newPubRef(db), pub('alice', 't1', { extra: 1 })));
    await assertFails(setDoc(newPubRef(db), pub('alice', 't1', { json: 'x'.repeat(300001) })));
    await assertFails(setDoc(newPubRef(db), pub('alice', 't1', { title: '' })));
  });
});

describe('讀取：不必登入，但不能列出', () => {
  beforeEach(async () => {
    await seedTrip('t1', 'alice');
    await seedPublic('p1', 'alice', 't1');
  });

  it('未登入與其他使用者都能用 ID 讀', async () => {
    await assertSucceeds(getDoc(doc(anonDb(), 'publicTrips', 'p1')));
    await assertSucceeds(getDoc(doc(dbAs('bob'), 'publicTrips', 'p1')));
  });

  it('建立者被停用後連結失效', async () => {
    await seedUser('alice', true);
    await assertFails(getDoc(doc(anonDb(), 'publicTrips', 'p1')));
  });

  it('只有建立者能列出自己的副本，未登入與其他人都不能列', async () => {
    await assertSucceeds(getDocs(query(collection(dbAs('alice'), 'publicTrips'), where('ownerUid', '==', 'alice'), where('tripId', '==', 't1'))));
    await assertFails(getDocs(query(collection(dbAs('bob'), 'publicTrips'), where('ownerUid', '==', 'alice'))));
    await assertFails(getDocs(collection(anonDb(), 'publicTrips')));
  });

  it('免登入連結不會讓原本的行程變成公開', async () => {
    await assertFails(getDoc(doc(anonDb(), 'trips', 't1')));
  });
});

describe('更新與刪除：只有建立者', () => {
  beforeEach(async () => {
    await seedTrip('t1', 'alice');
    await seedTrip('t2', 'alice');
    await seedPublic('p1', 'alice', 't1');
  });

  it('建立者可以更新內容與停止公開', async () => {
    await assertSucceeds(updateDoc(doc(dbAs('alice'), 'publicTrips', 'p1'), { title: '京都 6 日', json: '{}', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(dbAs('alice'), 'publicTrips', 'p1')));
  });

  it('不能改指向的行程', async () => {
    await assertFails(updateDoc(doc(dbAs('alice'), 'publicTrips', 'p1'), { tripId: 't2', updatedAt: serverTimestamp() }));
  });

  it('其他人與未登入者不能修改或刪除', async () => {
    await assertFails(updateDoc(doc(dbAs('bob'), 'publicTrips', 'p1'), { title: '改掉', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(dbAs('bob'), 'publicTrips', 'p1')));
    await assertFails(deleteDoc(doc(anonDb(), 'publicTrips', 'p1')));
  });
});

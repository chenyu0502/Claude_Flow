/**
 * 旅遊規劃（/travel/）的登入檢查，由 scripts/fetch-travel.mjs 插進旅遊規劃的 index.html。
 * 檢查流程與其他子網站共用（subsite-gate.ts）。
 *
 * 一般連結（#trip=ID）要求登入：行程含出發日期與住宿地點。
 * 免登入連結（#view=ID）直接放行：建立者自己替這份行程開啟公開後才有，只能看、不能改，
 * 此時提供 window.ClaudeFlowTravelPublic（只能讀 publicTrips 的單一份副本），並發出 'claudeflow:travel-public-ready' 事件。
 *
 * 登入檢查通過後提供行程存取介面給旅遊規劃頁面：
 *   window.ClaudeFlowTravel（TravelBridge，見 travel-store.ts），並發出 'claudeflow:travel-ready' 事件。
 * 旅遊規劃的程式比這段先執行，所以它會先檢查 window 上的介面，沒有再等事件。
 */
import { db } from './lib/firebase';
import { startSubsiteGate } from './subsite-gate';
import {
  createTravelBridge,
  getPublicTrip,
  isPublicTripView,
  type TravelBridge,
  type TravelPublicBridge,
} from './travel-store';

declare global {
  interface Window {
    ClaudeFlowTravel?: TravelBridge;
    ClaudeFlowTravelPublic?: TravelPublicBridge;
  }
}

if (isPublicTripView(window.location)) {
  const bridge: TravelPublicBridge = { getTrip: (shareId) => getPublicTrip(db, shareId) };
  window.ClaudeFlowTravelPublic = bridge;
  window.dispatchEvent(new CustomEvent('claudeflow:travel-public-ready', { detail: bridge }));
}

startSubsiteGate('旅遊規劃', {
  isPublic: () => isPublicTripView(window.location),
  onAllow(user, profile) {
    const bridge = createTravelBridge(
      db,
      { uid: user.uid, name: profile.displayName ?? user.displayName ?? null },
      () => user.getIdToken(),
    );
    window.ClaudeFlowTravel = bridge;
    window.dispatchEvent(new CustomEvent('claudeflow:travel-ready', { detail: bridge }));
  },
});

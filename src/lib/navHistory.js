// Browser-history snapshots for CampConnect's in-app navigation.
// The app switches tabs/pages with React state and never changed the URL,
// so the phone/browser Back button had nothing to go back to. Each
// navigation now pushes one of these snapshots; Back (popstate) restores it.
export const NAV_TABS = ['feed', 'notifications', 'people', 'groups', 'messages', 'saved', 'profile', 'post'];

export function makeNavSnapshot({ tab, viewProfileId, focusPostId, activeGroup, groupView, recipient }) {
  return {
    campconnectNav: true,
    tab: NAV_TABS.includes(tab) ? tab : 'feed',
    viewProfileId: viewProfileId || '',
    focusPostId: focusPostId || '',
    activeGroup: activeGroup || '',
    groupView: groupView === 'thread' ? 'thread' : 'list',
    recipient: recipient || '',
  };
}

export function navSnapshotKey(snapshot) {
  return JSON.stringify(makeNavSnapshot(snapshot));
}

export function parseNavSnapshot(state) {
  if (!state || state.campconnectNav !== true) return null;
  return makeNavSnapshot(state);
}

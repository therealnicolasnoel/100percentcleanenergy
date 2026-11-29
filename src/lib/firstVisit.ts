/**
 * Whether someone is here for the first time, for the onboarding. For now this is
 * remembered in the browser. When accounts arrive, read and write the account's
 * "onboarded" flag here instead (and keep the browser value for signed-out visitors);
 * the onboarding itself doesn't need to change.
 */
const SEEN = 'keystone-onboarded';
const INTEREST = 'keystone-interest';

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: fine */ } };

// Without storage (some private modes) we can't remember, so don't show it on every page.
const canStore = () => { try { localStorage.setItem('keystone-test', '1'); localStorage.removeItem('keystone-test'); return true; } catch { return false; } };
export const isFirstVisit = () => canStore() && !get(SEEN);
export const markOnboarded = () => set(SEEN, new Date().toISOString());
/** What they said they want to do (build, join, fund, research, explore), for later personalising. */
export const saveInterest = (id: string) => set(INTEREST, id);
export const savedInterest = () => get(INTEREST);

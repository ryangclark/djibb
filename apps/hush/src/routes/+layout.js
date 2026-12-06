// Hush renders in the browser only. Every surface needs a signed-in
// account (GH #86), and the credential lives in browser storage, so a
// server render could never know who is asking.
export const ssr = false;
export const prerender = false;

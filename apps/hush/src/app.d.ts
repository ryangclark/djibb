// See https://svelte.dev/docs/kit/types#app
// Hush has no server-side Locals or Platform bindings yet: the app is
// client-rendered and talks to djibb over HTTP with a Bearer token.
declare global {
	namespace App {}
}

export {};

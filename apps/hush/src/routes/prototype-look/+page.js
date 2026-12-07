// PROTOTYPE (GH #200), throwaway: dev builds only.
import { dev } from '$app/environment';
import { error } from '@sveltejs/kit';

export function load() {
	if (!dev) error(404, 'Not found');
}
